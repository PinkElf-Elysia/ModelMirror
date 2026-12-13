"""Fresh offline controls; no held-out prompt, Provider or workflow execution."""
from copy import deepcopy
import json

import pytest
from jsonschema import Draft202012Validator

from server.meta_agent.generation_diagnostics import GenerationDiagnostics
from server.meta_agent.generation_harness import PlanningStopped, parse_planning_decision, planning_operations, project_generation
from server.meta_agent.meta_planner_v2 import MetaPlannerV2Service, validate_blueprint_authorization
from server.meta_agent.schemas import GraphIntentControlEdgeV3, GraphIntentFinalOutputSourceV3, MetaPlannerTaskPlan
from server.tests.meta_planner_recipe_fixtures import from_intent, step
from server.tests.test_meta_planner_control_flow import _agent, _branch_intent, _condition, _input
from server.tests.test_meta_planner_generation_harness import ready
from server.tests.test_meta_planner_joint_semantics import make_service
from server.tests.test_meta_planner_planning_consistency import offline_only
from server.tests.test_meta_planner_task_graph_contract import _context, _plan


def branch_context(required=()):
    req, snap = _context()
    req.goal = "档案按原文分拣：含铜印先专审，否则含蓝签则复核，其余另行编目。"
    req, _ = project_generation(req, snap)
    first = ready(_plan([("answer", [])]))
    first["required_operations"] = list(required)
    if required:
        req.goal += " 指定节点：" + "、".join(required) + "。"
        first["router_requirements"] = {kind: kind for kind in required}
    return req, snap, first


def linear():
    graph = _branch_intent()
    graph.nodes = [graph.nodes[1]]
    graph.nodes[0].config["role_prompt"] = "请自行决定是专审还是另行编目。"
    graph.control_edges = []
    graph.final_output.sources = graph.final_output.sources[:1]
    return graph


def decorative():
    graph = _branch_intent()
    graph.nodes.pop()
    graph.final_output.sources.pop()
    graph.control_edges[1].target_ref = graph.control_edges[0].target_ref
    return graph


@pytest.mark.parametrize("factory", [linear, decorative])
def test_a_declared_route_cannot_be_replaced_by_prompt_or_by_reconvergence(factory):
    req, snap, first = branch_context(["condition"])
    graph = factory()
    plan = parse_planning_decision(first, operations=planning_operations(req, snap), goal=req.goal)
    assert validate_blueprint_authorization(req, plan, _branch_intent(), snap) == []
    assert any("TASK_BRANCH_" in issue for issue in validate_blueprint_authorization(req, plan, graph, snap))


def test_an_available_router_does_not_require_every_draft_to_branch():
    req, snap, first = branch_context()
    req.goal = "根据给出的资料拟定一段连续的说明，只要一个文本草稿。"
    plan = parse_planning_decision(first, operations=planning_operations(req, snap))
    assert validate_blueprint_authorization(req, plan, linear(), snap) == []


@pytest.mark.parametrize("available", [False, True])
def test_ready_requires_an_explicit_choice_assessment_without_exposing_unauthorized_options(available):
    from server.meta_agent.generation_harness import prepare_generation_prompt
    req, snap, first = branch_context()
    if not available:
        req.scope.allowed_node_kinds = ["input", "output", "workflow_agent"]
    _, prompt = prepare_generation_prompt("task_plan", "", MetaPlannerV2Service._plan_prompt(req, snap), req, snap)
    schema = json.loads(prompt)["required_schema"]
    check = Draft202012Validator(schema).is_valid
    assert check(first) and not check({k: v for k, v in first.items() if k != "input_choice"})
    choice = requirement(literal("铜印"))
    assert check({**first, "input_choice": choice}) is available
    assert ("InputTextChoice" in schema["$defs"]) is available
    assert not check({**first, "plan": {**first["plan"], "generation_semantics":
                     {"version": 2, "required_routers": [], "input_choice": choice}}})
    legacy = MetaPlannerTaskPlan.model_validate({**_plan([("answer", [])]).model_dump(mode="json"),
                                               "generation_semantics": {"version": 1, "alternatives": []}})
    assert legacy.model_dump(mode="json")["generation_semantics"] == {"version": 1, "alternatives": []}


def literal(value, task="answer"):
    return {"operator": "contains", "text": value, "task_id": task}


def requirement(*cases, fallback="answer"):
    return {"cases": list(cases), "default_task_id": fallback}


def edge(source, outcome, target):
    return GraphIntentControlEdgeV3(source_ref=source, outcome_ref=outcome, target_ref=target)


def text_router(ref, text):
    node = _condition(ref)
    node.config.update(operator="contains", value=text)
    return node


def filing_graph(cascade=False):
    graph = _branch_intent()
    route = text_router("ink", "铜印")
    agents = [_agent(ref, variable=ref + "_result") for ref in ("verify", "review", "index")]
    if cascade:
        graph.nodes = [route, text_router("tag", "蓝签"), *agents]
        graph.control_edges = [edge("ink", "matched", "verify"), edge("ink", "unmatched", "tag"),
                               edge("tag", "matched", "review"), edge("tag", "unmatched", "index")]
    else:
        route.kind = "multi_route"
        route.config = {"routes": [{"label": str(i), "operator": "contains", "value_type": "text", "value": text}
                                    for i, text in enumerate(("铜印", "蓝签"), 1)]}
        graph.nodes = [route, *agents]
        graph.control_edges = [edge("ink", arm, node.ref) for arm, node in zip(("case_1", "case_2", "default"), agents)]
    graph.final_output.sources = [GraphIntentFinalOutputSourceV3(node_ref=n.ref) for n in agents]
    return graph


def parsed(req, snap, first, **kwargs):
    return parse_planning_decision(first, operations=planning_operations(req, snap), goal=req.goal, **kwargs)


def inspect(graph, *, choice=None, required=(), first=None):
    req, snap, base = branch_context(required)
    req.max_agents = 8
    base = deepcopy(first or base)
    if choice:
        base["input_choice"] = choice
    plan = parsed(req, snap, base)
    observer = GenerationDiagnostics("capability_compile")
    issues = validate_blueprint_authorization(req, plan, graph, snap, diagnostics=observer)
    check = next(c for c in observer.as_dict()["planning_consistency"]["checks"] if c["id"] == "task_requirements_per_path")
    return issues, check


@pytest.mark.parametrize("cascade", [False, True])
@pytest.mark.parametrize("change", ["none", "order", "operator", "synonym"])
def test_literal_priority_default_and_equivalent_topologies(cascade, change):
    graph = filing_graph(cascade)
    rules = [graph.nodes[0].config, graph.nodes[1].config] if cascade else graph.nodes[0].config["routes"]
    if change == "order":
        rules[0]["value"], rules[1]["value"] = rules[1]["value"], rules[0]["value"]
    elif change == "operator":
        rules[0]["operator"] = "equals"
    elif change == "synonym":
        rules[1]["value"] = "蓝色签条"
    issues, proof = inspect(graph, choice=requirement(literal("铜印"), literal("蓝签")))
    branch = proof["business_branches"]
    if change == "none":
        assert issues == [] and branch["status"] == "passed" and proof["scenario_count"] == 3
    else:
        assert "TASK_BRANCH_INPUT_MISMATCH" in branch["issue_codes"]
    assert not any(text in json.dumps(proof, ensure_ascii=False) for text in ("铜印", "蓝签", "蓝色签条"))


@pytest.mark.parametrize("change", ["none", "swap_arms", "unused", "unused_binding", "classifier_input"])
def test_specific_branch_responsibility_must_contribute_to_its_reached_delivery(change):
    _, _, first = branch_context()
    first["plan"] = ready(_plan([("check", []), ("file", []), ("deliver", ["check", "file"])]))["plan"]
    first["plan"]["generation_semantics"] = {"version": 1, "alternatives": [{"task_id": "deliver", "dependencies": ["check", "file"]}]}
    graph = _branch_intent()
    graph.nodes[0] = text_router("router", "铜印")
    for node, task in zip(graph.nodes[1:3], ("check", "file")):
        node.task_ids = [task]
        end = _agent(task + "_end", variable=task + "_delivery", source_ref=node.ref,
                     source_port="result", input_variable=node.outputs[0].variable)
        end.task_ids = ["deliver"]
        graph.nodes.append(end)
        graph.control_edges.append(edge(node.ref, "success", end.ref))
    graph.final_output.sources = [GraphIntentFinalOutputSourceV3(node_ref=n.ref) for n in graph.nodes[-2:]]
    if change == "swap_arms":
        graph.control_edges[0].target_ref, graph.control_edges[1].target_ref = graph.control_edges[1].target_ref, graph.control_edges[0].target_ref
    elif change == "unused":
        graph.nodes[-1].inputs = [_input("task", "user_input", "input", "user_input")]
        graph.nodes[-1].config["task_input"] = "{{user_input}}"
    elif change == "unused_binding":
        graph.nodes[-1].config["task_input"] = "写一段固定的编目收条。"
    elif change == "classifier_input":
        prep = _agent("classify", variable="classified")
        prep.task_ids = ["deliver"]
        graph.nodes.insert(0, prep)
        graph.nodes[1].inputs = [_input("value", "classified", "classify")]
        graph.control_edges.append(edge("classify", "success", "router"))
    issues, proof = inspect(graph, first=first, choice=requirement(literal("铜印", "check"), fallback="file"))
    if change == "none":
        assert issues == []
    else:
        code = "TASK_BRANCH_SOURCE_MISSING" if change == "classifier_input" else "TASK_BRANCH_DELIVERY_MISMATCH"
        assert code in proof["business_branches"]["issue_codes"]


def test_a_guarded_error_is_not_a_default_success():
    graph = _branch_intent()
    graph.nodes[0] = text_router("router", "铜印")
    choice = requirement(literal("铜印"), fallback=None)
    assert "TASK_BRANCH_DELIVERY_MISMATCH" in inspect(graph, choice=choice)[1]["business_branches"]["issue_codes"]
    from server.tests.test_meta_planner_control_flow import _route_error_intent
    graph.nodes[-1] = _route_error_intent().nodes[-1]
    graph.control_edges[-1].target_ref = graph.nodes[-1].ref
    graph.final_output.sources.pop()
    assert inspect(graph, choice=choice)[0] == []


def test_a_real_conditional_effect_need_not_run_in_every_nested_scenario():
    graph = filing_graph()
    graph.nodes = [graph.nodes[0], text_router("seal", "封条"), graph.nodes[1], graph.nodes[3]]
    graph.control_edges = [edge("ink", "case_1", "seal"), edge("ink", "case_2", "index"),
                           edge("ink", "default", "index"), edge("seal", "matched", "verify"),
                           edge("seal", "unmatched", "index")]
    graph.final_output.sources = [GraphIntentFinalOutputSourceV3(node_ref=n) for n in ("verify", "index")]
    assert inspect(graph, required=("multi_route",))[0] == []
    issues, _ = inspect(graph, choice=requirement(literal("铜印"), literal("蓝签")))
    assert any("TASK_BRANCH_DELIVERY_MISMATCH" in issue for issue in issues)


@pytest.mark.parametrize("cross_arm", [False, True])
def test_parallel_required_work_and_only_reached_branch_feed_the_final_answer(cross_arm):
    req, snap, first = branch_context(["condition"])
    req.max_agents = 5
    first["plan"] = ready(_plan([("count", []), ("filing", []), ("deliver", ["count", "filing"])]))["plan"]
    first["input_choice"] = requirement(literal("铜印", "filing"), fallback="filing")
    graph = _branch_intent()
    graph.nodes[0] = text_router("router", "铜印")
    sides = graph.nodes[1:3]
    for side in sides:
        side.task_ids = ["filing"]
    count = _agent("index_count", variable="total")
    count.task_ids = ["count"]
    graph.nodes.extend([count, text_router("select_result", "铜印")])
    graph.control_edges.extend(edge(n.ref, "success", "select_result") for n in [count, *sides])
    graph.final_output.sources = []
    for i, side in enumerate(sides):
        source = sides[0] if cross_arm else side
        end = _agent("final_" + str(i), variable="report_" + str(i), source_ref=source.ref,
                     source_port="result", input_variable=source.outputs[0].variable)
        end.task_ids = ["deliver"]
        end.inputs.append(_input("task_2", "total", count.ref))
        end.config["task_input"] += " / {{total}}"
        graph.nodes.append(end)
        graph.control_edges.append(edge("select_result", ("matched", "unmatched")[i], end.ref))
        graph.final_output.sources.append(GraphIntentFinalOutputSourceV3(node_ref=end.ref))
    plan = parsed(req, snap, first)
    observer = GenerationDiagnostics("capability_compile")
    issues = validate_blueprint_authorization(req, plan, graph, snap, diagnostics=observer)
    proof = observer.as_dict()["planning_consistency"]["checks"][-1]
    if cross_arm:
        assert issues and proof["status"] == "blocked"
    else:
        assert issues == [] and proof["business_branches"]["status"] == "passed"
        assert proof["scenario_count"] == 2


def test_exhausted_domain_is_blocked_not_sampled():
    req, snap, first = branch_context()
    long_text = "档" * 256
    req.goal += f"若原文包含“{long_text}”则转专审，否则归档。"
    first["input_choice"] = requirement(literal(long_text))
    plan = parsed(req, snap, first)
    observer = GenerationDiagnostics("capability_compile")
    issues = validate_blueprint_authorization(req, plan, _branch_intent(), snap, diagnostics=observer)
    check = observer.as_dict()["planning_consistency"]["checks"][-1]
    assert any("TASK_BRANCH_DOMAIN_UNPROVEN" in msg for msg in issues)
    assert check["status"] == check["business_branches"]["status"] == "blocked"


@pytest.mark.parametrize("one,allow_multi,pinned,expect", [
    (True, True, [], "condition"), (False, True, [], "multi_route"),
    (False, False, [], None), (False, True, ["condition"], None),
])
def test_compiler_fragment_uses_the_same_ordered_rules_and_only_offers_an_authorized_implementation(one, allow_multi, pinned, expect):
    from server.meta_agent.generation_harness import prepare_generation_prompt
    from server.meta_agent.generation_recipe import parse_generation_recipe
    from server.meta_agent.node_adapters import get_planner_node_adapter
    req, snap, first = branch_context(pinned)
    if not allow_multi:
        req.scope.allowed_node_kinds.remove("multi_route")
    first["input_choice"] = requirement(*([literal("铜印")] if one else [literal("铜印"), literal("蓝签")]))
    plan = parsed(req, snap, first)
    _, text = prepare_generation_prompt("capability_compile", "", MetaPlannerV2Service._recipe_prompt(req, plan, snap, None), req, snap)
    body = json.loads(text)
    fragment = body.get("authorized_router_fragment")
    if expect is None:
        assert fragment is None
    else:
        assert fragment["kind"] == expect and expect in body["node_contracts"]
        config = get_planner_node_adapter(expect).config_model.model_validate(fragment["config"])
        assert fragment["inputs"] == [{"port": "value", "source_ref": "input", "source_port": "user_input"}]
        assert ([config.value] if one else [rule.value for rule in config.routes]) == [case["text"] for case in first["input_choice"]["cases"]]
    recipe = parse_generation_recipe(from_intent(linear()))
    raw = MetaPlannerV2Service._joint_repair_prompt(req, plan, snap, None, recipe=recipe, issues=[], recipe_diagnostics={})
    _, text = prepare_generation_prompt("plan_recipe_repair_v1", "", raw, req, snap)
    assert "authorized_router_fragment" not in json.loads(text)


def test_choice_is_grounded_authorized_and_not_downgradable_by_plan_repair():
    req, snap, first = branch_context(["condition"])
    first["input_choice"] = requirement(literal("铜印"))
    with pytest.raises(ValueError, match="TASK_BRANCH_LITERAL_NOT_GROUNDED"):
        parsed(req, snap, {**first, "input_choice": requirement(literal("替换词"))})
    with pytest.raises(ValueError, match="TASK_BRANCH_TASK_UNKNOWN"):
        parsed(req, snap, {**first, "input_choice": requirement(literal("铜印", "invented"))})
    with pytest.raises(ValueError, match="TASK_BRANCH_REQUIREMENT_DROPPED"):
        parsed(req, snap, {**first, "required_operations": [], "router_requirements": {}}, previous=first)
    with pytest.raises(ValueError, match="TASK_BRANCH_REQUIREMENT_CHANGED"):
        parsed(req, snap, {**first, "input_choice": requirement(literal("蓝签"))}, previous=first)
    with pytest.raises(PlanningStopped) as stop:
        parse_planning_decision({**first, "required_operations": []}, operations={}, goal=req.goal)
    assert stop.value.code == "TASK_UNSUPPORTED"
    restored = MetaPlannerTaskPlan.model_validate_json(parsed(req, snap, first).model_dump_json())
    assert restored.generation_semantics.version == 2 and restored.generation_semantics.input_choice is not None


@pytest.mark.parametrize("broken", ["ungrounded", "unknown_task", "extra_field"])
def test_plan_correction_can_fix_only_the_unproven_part_of_a_choice(broken):
    req, snap, first = branch_context(["multi_route"])
    valid = {**first, "input_choice": requirement(literal("铜印"), literal("蓝签"))}
    previous = deepcopy(valid)
    previous["input_choice"]["cases"][1].update({
        "ungrounded": {"text": "原文没有的词"}, "unknown_task": {"task_id": "unknown"},
        "extra_field": {"unexpected": True},
    }[broken])
    with pytest.raises(ValueError):
        parsed(req, snap, previous)
    assert parsed(req, snap, valid, previous=previous).generation_semantics.input_choice.cases[1].text == "蓝签"
    tampered = deepcopy(valid)
    tampered["input_choice"]["cases"][0]["operator"] = "equals"
    with pytest.raises(ValueError, match="TASK_BRANCH_REQUIREMENT_CHANGED"):
        parsed(req, snap, tampered, previous=previous)


@pytest.mark.asyncio
@pytest.mark.parametrize("mode", ["linear", "valid", "repair", "fake_repair"])
async def test_candidate_path_binds_original_requirement_through_generation_and_repair(tmp_path, mode):
    from server.meta_agent.generation_recipe import parse_generation_recipe
    from server.meta_agent.joint_repair import joint_repair_contract

    req, snap, first = branch_context(["condition"])
    first["input_choice"] = requirement(literal("铜印"))
    graph = linear() if mode == "linear" else _branch_intent() if mode == "valid" else decorative()
    if mode != "linear":
        graph.nodes[0] = text_router("router", "铜印")
    flow = ([step("approved")] if mode == "linear" else
            [step("router", {"matched": [step("approved")], "unmatched": [step("rejected")]})] if mode == "valid"
            else [step("router", {"matched": [], "unmatched": []}), step("approved")])
    recipe = from_intent(graph, flow)
    plan = parsed(req, snap, first)
    calls = []
    async def completion(model, system, raw, *_):
        assert model == req.planner_model_id
        body = json.loads(raw)
        calls.append(body)
        if len(calls) == 1:
            assert Draft202012Validator(body["required_schema"]).is_valid(first)
            return json.dumps(first)
        assert body["task_constraints"]["generation_semantics"] == plan.generation_semantics.model_dump(mode="json")
        assert "business_branch_rule" in body
        if len(calls) == 2:
            assert body["authorized_router_fragment"]["config"]["value"] == "铜印"
            return json.dumps(recipe)
        assert mode in {"repair", "fake_repair"} and len(calls) == 3
        contract = joint_repair_contract(plan, parse_generation_recipe(recipe), req, snap, target=None)
        ops = [{"op": "update_node", "node_ref": "approved", "title": "改名仍未分流"}] if mode == "fake_repair" else [
            {"op": "replace_agent_group", "source_refs": ["approved"], "replacements": [
                {"source_refs": ["approved"], "ref": ref, "title": title, "task_input": "{{input.user_input}}"}
                for ref, title in (("approved", "专审"), ("other", "编目"))]},
            {"op": "replace_control_flow", "control_flow": [step("router", {"matched": [step("approved")], "unmatched": [step("other")]})]},
            {"op": "set_final_output", "final_output": {"sources": [{"node_ref": ref, "port": "result"} for ref in ("approved", "other")]}},
        ]
        return json.dumps({"protocol": "plan_recipe_repair_v1", "base_checksum": contract["base_checksum"], "operations": ops})
    service, authoring = make_service(tmp_path, completion)
    service.context_harness_enabled = True
    result = await service.generate(req, snap)
    proposal = authoring.proposal_store.require(result.proposal_id)
    report = proposal.payload["meta_planner_report"]
    assert result.validation["valid"] is (mode in {"valid", "repair"}), result.validation
    assert report["plan"]["generation_semantics"] == plan.generation_semantics.model_dump(mode="json")
    assert len(calls) == (2 if mode in {"linear", "valid"} else 3)
    assert proposal.revision == 1 and proposal.status == "pending" and not authoring.xpert_store.list_xperts()
    if mode == "linear":
        assert report["repair_preparation"] == {"status": "manual_required", "protocol": "plan_recipe_repair_v1",
            "completion_started": False, "reason_code": "TASK_BRANCH_ROUTER_MISSING"}
        assert not report["repair_used"] and "failure_artifact" in report
        from server.meta_agent.failed_recovery import FailedDraftRecovery
        from server.meta_agent.headless_authoring import HeadlessAuthoringService
        from server.xpert_runtime.authoring_store import AuthoringProposalStore
        authoring.proposal_store = AuthoringProposalStore(authoring.proposal_store.storage_dir)
        recovery = FailedDraftRecovery(HeadlessAuthoringService(authoring_service=authoring, planner_service=service,
            capability_snapshot_builder=lambda: snap.model_copy(deep=True)))
        public = recovery.state_payload(result.proposal_id)
        assert not public["can_approve"]
        assert public["recovery"]["plan"]["generation_semantics"] == report["plan"]["generation_semantics"]
        assert public["recovery"]["current_diagnostics"]["planning_consistency"]["checks"][-1]["status"] == "failed"
        assert len(calls) == 2 and authoring.proposal_store.require(result.proposal_id).revision == 1
    elif mode != "valid":
        assert report["joint_repair"]["status"] == ("accepted" if mode == "repair" else "rejected")
