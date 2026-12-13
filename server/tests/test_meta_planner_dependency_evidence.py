"""Offline dependency evidence controls. The public retest corpus is not a fixture."""
from copy import deepcopy
import json

import pytest
from jsonschema import Draft202012Validator
from pydantic import ValidationError

from server.meta_agent.generation_harness import PlanningStopped, parse_planning_decision, prepare_generation_prompt
from server.meta_agent.generation_diagnostics import GenerationDiagnostics
from server.meta_agent.generation_recipe import lower_generation_recipe
from server.meta_agent.meta_planner_v2 import MetaPlannerV2Service, _plan_error, validate_blueprint_authorization
from server.meta_agent.schemas import MetaPlannerTaskPlan
from server.tests.test_meta_planner_generation_harness import ready
from server.tests.test_meta_planner_task_graph_contract import _context, _plan


def audit_case(*, split=False):
    req, snap = _context()
    req.max_agents = 5
    req.goal = "请核对稿件的日期；有加印字样另核签章，否则核对版面。总评必须同时读日期意见与选中意见。"
    sources = ["seal", "layout"] if split else ["review"]
    first = ready(_plan([("date", []), *((name, []) for name in sources), ("publish_note", ["date", *sources])]))
    first["input_choice"] = {"cases": [{"operator": "contains", "text": "加印", "task_id": sources[0]}],
                             "default_task_id": sources[-1]}
    first["plan"]["tasks"][-1]["result_inputs"] = ["date", *sources]
    first["plan"]["generation_semantics"] = {"version": 1, "alternatives":
        [{"task_id": "publish_note", "dependencies": sources}] if split else []}
    return req, snap, first


def parse(req, first, **kwargs):
    return parse_planning_decision(first, operations=dict.fromkeys(req.scope.allowed_node_kinds, "node"),
                                   goal=req.goal, **kwargs)


def prompt(req, snap, first=None):
    stage = "task_plan" if first is None else "task_plan_v1"
    raw = (MetaPlannerV2Service._plan_prompt(req, snap) if first is None else
           MetaPlannerV2Service._plan_repair_prompt(req, snap, json.dumps(first, ensure_ascii=False),
                                                  ["关系未证明"], context_harness_enabled=True))
    return json.loads(prepare_generation_prompt(stage, "", raw, req, snap)[1])


def sample_recipe(*, split=False, missing=False, cross=False):
    def agent(ref, task, title, inputs):
        return {"ref": ref, "kind": "workflow_agent", "title": title, "task_ids": [task], "inputs": None,
                "config": {"role_prompt": title, "task_input": " / ".join("{{"+v+"}}" for v in inputs)}}

    def router(ref):
        return {"ref": ref, "kind": "condition", "title": "判断加印", "inputs": [
            {"port": "value", "source_ref": "input", "source_port": "user_input"}],
            "config": {"field": "", "operator": "contains", "value_type": "text", "value": "加印"}}

    def step(ref, **arms):
        result = {"type": "node", "node_ref": ref}
        if arms:
            result["branches"] = [{"outcome_ref": k, "steps": [step(v)]} for k, v in arms.items()]
        return result

    original = ["input.user_input"]
    nodes = [agent("dates", "date", "核对日期", original), router("select"),
             agent("stamp", "seal" if split else "review", "核对签章", original),
             agent("page", "layout" if split else "review", "核对版面", original), router("select_note")]
    for ref, channel in (("first", "stamp"), ("second", "stamp" if cross else "page")):
        values = ([channel+".result"] if missing and ref == "second" else ["dates.result", channel+".result"])
        nodes.append(agent(ref, "publish_note", "合成总评", values))
    return {"generation_protocol_version": 1, "name": "印稿核对",
            "nodes": nodes, "control_flow": [{"type": "parallel", "paths": [[step("dates")],
                [step("select", matched="stamp", unmatched="page")]]}, step("select_note", matched="first", unmatched="second")],
            "final_output": {"sources": [{"node_ref": "first"}, {"node_ref": "second"}]}}


def check(req, snap, plan, recipe):
    graph = lower_generation_recipe(recipe, req, snap)
    diagnostic = GenerationDiagnostics("capability_compile")
    issues = validate_blueprint_authorization(req, plan, graph, snap, diagnostics=diagnostic)
    return issues, diagnostic.as_dict()["planning_consistency"]["checks"][-1]


def test_invalid_group_does_not_erase_evidence_about_its_owner():
    req, snap, first = audit_case()
    first["plan"]["generation_semantics"]["alternatives"] = [{"task_id": "review", "dependencies": []}]
    with pytest.raises(ValidationError) as empty:
        parse(req, first)
    assert "消费任务 review，已声明的有效直接前置：[]" in _plan_error(empty.value, first)
    initial, repair = prompt(req, snap), prompt(req, snap, first)
    assert initial["generation_semantics_contract"] == repair["generation_semantics_contract"]
    facts = repair["task_graph_diagnostics"]
    assert facts["status"] == "partial" and facts["evidence_scope"] == "declared_task_topology_only"
    assert {"task_id":"review", "depends_on":[]} in facts["dependencies"]
    assert {"task_id":"publish_note", "depends_on":["date","review"]} in facts["dependencies"]
    first["plan"]["generation_semantics"]["alternatives"][0]["dependencies"] = ["date", "publish_note"]
    with pytest.raises(ValidationError, match="TASK_ALTERNATIVE_INVALID.*直接前置") as bad:
        parse(req, first)
    assert "消费任务 review，已声明的有效直接前置：[]" in _plan_error(bad.value, first)
    assert repair["planning_consistency"]["checks"][-1]["status"] == "blocked"


def test_behavior_is_not_a_pin_on_two_implementations_and_correction_cannot_drop_it():
    req, snap, first = audit_case()
    first["required_operations"] = ["condition", "multi_route"]
    plan = parse(req, first)
    assert plan.generation_semantics.required_routers == []
    assert check(req, snap, plan, sample_recipe())[0] == []
    repaired = {**first, "required_operations": []}
    assert parse(req, repaired, previous=first).generation_semantics.input_choice is not None
    with pytest.raises(ValueError, match="TASK_BRANCH_REQUIREMENT_CHANGED"):
        parse(req, {**repaired, "input_choice": None}, previous=first)
    req.scope.allowed_node_kinds.remove("multi_route")
    with pytest.raises(PlanningStopped):
        parse(req, first)


def test_explicit_router_pin_is_grounded_and_survives_repair():
    req, snap, first = audit_case()
    req.goal += "另要求使用 multi_route 节点。"
    first.update(required_operations=["condition", "multi_route"], router_requirements={"multi_route":"使用 multi_route 节点"})
    plan = parse(req, first)
    assert plan.generation_semantics.required_routers == ["multi_route"]
    assert any("TASK_BRANCH_ROUTER_MISSING" in s for s in check(req,snap,plan,sample_recipe())[0])
    with pytest.raises(ValueError, match="TASK_BRANCH_REQUIREMENT_DROPPED"):
        parse(req, {**first, "router_requirements":{}}, previous=first)
    with pytest.raises(ValueError, match="TASK_BRANCH_ROUTER_UNGROUNDED"):
        parse(req, {**first, "router_requirements":{"multi_route":"加印"}})


@pytest.mark.parametrize("split", [False, True])
def test_required_result_is_used_on_every_reached_arm(split):
    req, snap, first = audit_case(split=split)
    plan = parse(req, first)
    assert MetaPlannerTaskPlan.model_validate_json(plan.model_dump_json()) == plan
    issues, proof = check(req, snap, plan, sample_recipe(split=split))
    assert issues == [] and proof["scenario_count"] == 2
    assert proof["result_consumption"]["status"] == "passed" and proof["result_consumption"]["checked_path_inputs"] == 4
    issues, proof = check(req, snap, plan, sample_recipe(split=split, missing=True))
    assert any("TASK_RESULT_NOT_CONSUMED" in issue for issue in issues)
    assert proof["result_consumption"]["unconsumed_path_inputs"] == 1
    witnesses = [v for v in proof["counterexamples"] if v["code"] == "TASK_RESULT_NOT_CONSUMED"]
    assert len(witnesses) == 1 and witnesses[0]["node_ref"] == "second" and witnesses[0]["dependency_ids"] == ["date"]
    assert check(req, snap, plan, sample_recipe(split=split, cross=True))[0]


def test_order_only_is_legal_but_a_repair_cannot_silently_weaken_result_inputs():
    req, snap, first = audit_case()
    order_only = deepcopy(first)
    order_only["plan"]["tasks"][-1]["result_inputs"].remove("date")
    assert check(req, snap, parse(req, order_only), sample_recipe(missing=True))[0] == []
    with pytest.raises(ValueError, match="TASK_RESULT_REQUIREMENT_DROPPED"):
        parse(req, order_only, previous=first)
    raw = deepcopy(first)
    del raw["plan"]["tasks"][-1]["result_inputs"]
    assert not Draft202012Validator(prompt(req,snap)["required_schema"]).is_valid(raw)
    with pytest.raises(ValueError, match="TASK_RESULT_INPUTS_REQUIRED"):
        parse(req, raw)


@pytest.mark.parametrize("values", [["review","review"], ["publish_note"], ["not_a_task"]])
def test_result_sources_cannot_be_forged(values):
    req, _, first = audit_case()
    first["plan"]["tasks"][-1]["result_inputs"] = values
    with pytest.raises(ValueError, match="TASK_RESULT_INPUTS_INVALID"):
        parse(req, first)


def test_older_semantic_versions_keep_their_shape_and_meaning():
    req, snap, first = audit_case()
    plain = _plan([("date", []), ("review", []), ("publish_note", ["date","review"])]).model_dump(mode="json")
    for sem in ({"version":1,"alternatives":[]},
                {"version":2,"alternatives":[],"required_routers":["condition"],"input_choice":first["input_choice"]}):
        legacy = MetaPlannerTaskPlan.model_validate({**plain, "generation_semantics":sem})
        assert legacy.model_dump(mode="json")["generation_semantics"] == sem
        assert check(req,snap,legacy,sample_recipe(missing=True))[0] == []


def test_binding_unused_in_the_template_is_not_a_witness():
    req, snap, first = audit_case()
    plan = parse(req, first)
    graph = lower_generation_recipe(sample_recipe(), req, snap)
    consumer = next(n for n in graph.nodes if n.ref == "second")
    template = consumer.config["task_input"]
    date = next(b.variable for b in consumer.inputs if b.source_ref == "dates")
    consumer.config["task_input"] = template.replace("{{"+date+"}}", "")
    assert any("TASK_RESULT_NOT_CONSUMED" in s for s in validate_blueprint_authorization(req, plan, graph, snap))


def test_value_carrier_forwards_evidence_but_an_intervening_agent_does_not_prove_it():
    req, snap, first = audit_case()
    req.scope.allowed_node_kinds.append("json_serialize")
    plan = parse(req, first)
    recipe = sample_recipe()
    recipe["nodes"].append({"ref":"encode","kind":"json_serialize","title":"编码意见","inputs":[
        {"port":"value","source_ref":"dates","source_port":"result"}],"config":{"format":"compact"}})
    recipe["control_flow"][0]["paths"][0].append({"type":"node","node_ref":"encode"})
    for n in recipe["nodes"]:
        if n["ref"] in ("first","second"):
            n["config"]["task_input"] = n["config"]["task_input"].replace("dates.result","encode.json")
    assert check(req,snap,plan,recipe)[0] == []
    # Keep five Agents: the existing two channel Agents see the common result, but their
    # own independent conclusions are not evidence that the final Agent saw it.
    graph = lower_generation_recipe(sample_recipe(missing=True), req, snap)
    common = next(n for n in graph.nodes if n.ref == "dates")
    side = next(n for n in graph.nodes if n.ref == "page")
    side.inputs.append(side.inputs[0].model_copy(update={"port":"task_2","source_ref":common.ref,
        "source_port":"result","variable":common.outputs[0].variable}))
    side.config["task_input"] += " {{" + common.outputs[0].variable + "}}"
    graph.control_edges.append(graph.control_edges[0].model_copy(update={"source_ref":"dates",
        "outcome_ref":"success","target_ref":"select"}))
    assert any("TASK_RESULT_NOT_CONSUMED" in s for s in validate_blueprint_authorization(req,plan,graph,snap))


@pytest.mark.parametrize("scope", ["private", "stop"])
def test_partial_diagnostics_do_not_echo_private_ids_or_stop_payload(scope):
    req,snap,first = audit_case()
    task = first["plan"]["tasks"][0]
    task["task_id"] = "secret_private"
    first["plan"]["tasks"][-1]["depends_on"][0] = "secret_private"
    first["plan"]["generation_semantics"]["alternatives"] = [{"task_id": "review", "dependencies": []}]
    if scope == "stop":
        first["decision"] = "unsupported"
    payload = prompt(req,snap,first)
    assert "secret_private" not in json.dumps(payload["task_graph_diagnostics"])
    if scope == "stop":
        assert payload["invalid_task_plan"] is None and "generation_semantics_contract" not in payload


def test_unauthorized_grounded_pin_stops_even_when_the_rest_is_malformed():
    req, snap, first = audit_case()
    req.goal += "必须使用多路分派。"
    req.scope.allowed_node_kinds.remove("multi_route")
    first.update(plan={}, router_requirements={"multi_route":"必须使用多路分派"})
    with pytest.raises(PlanningStopped) as denied:
        parse(req,first)
    assert denied.value.receipt()["resolution"] == "scope_check"
    schema = prompt(req,snap)["required_schema"]
    field = schema["$defs"]["ReadyDecision"]["properties"]["router_requirements"]
    assert field["properties"] == {} and field["additionalProperties"] is False
    assert "InputTextChoice" in schema["$defs"]  # Available behavior is not a fixed implementation requirement.


@pytest.mark.asyncio
@pytest.mark.parametrize("missing", [False, True])
async def test_real_generation_pipeline_keeps_three_call_budget_and_fixed_evidence(tmp_path, missing):
    from server.tests.test_meta_planner_joint_semantics import make_service
    req, snap, fixed = audit_case()
    wrong = deepcopy(fixed)
    wrong["plan"]["generation_semantics"]["alternatives"] = [{"task_id":"review", "dependencies":[]}]
    wrong["required_operations"] = ["condition","multi_route"]
    replies = [wrong, fixed, sample_recipe(missing=missing)]
    calls = []

    async def completion(model, system, raw, *_):
        calls.append(json.loads(raw))
        assert model == req.planner_model_id and len(calls) <= 3
        return json.dumps(replies[len(calls)-1], ensure_ascii=False)

    service, authoring = make_service(tmp_path, completion)
    service.context_harness_enabled = True
    result = await service.generate(req, snap)
    assert len(calls) == 3 and calls[0]["generation_semantics_contract"] == calls[1]["generation_semantics_contract"]
    assert "消费任务 review，已声明的有效直接前置：[]" in json.dumps(calls[1]["validation_issues"],ensure_ascii=False)
    fixed_semantics = calls[2]["task_constraints"]["generation_semantics"]
    assert fixed_semantics["result_inputs"] == {"publish_note":["date","review"]}
    proposal = authoring.proposal_store.require(result.proposal_id)
    report = proposal.payload["meta_planner_report"]
    assert report["plan"]["generation_semantics"] == fixed_semantics and proposal.revision == 1
    assert report["repair_protocol"] == "task_plan_v1" and "joint_repair" not in report
    assert result.validation["valid"] is (not missing)
    proof = report["generation_diagnostics"][-1]["planning_consistency"]["checks"][-1]
    assert proof["result_consumption"]["status"] == ("failed" if missing else "passed")
    assert not authoring.xpert_store.list_xperts()
