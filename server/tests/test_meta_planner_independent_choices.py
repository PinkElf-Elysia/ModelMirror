"""Two independent choices over the same input; no provider or saved sample."""
from copy import deepcopy
from itertools import product
import json

import pytest

from server.meta_agent.branch_proof import canonical_text_router
from server.meta_agent.schemas import InputTextChoice
from server.tests.test_meta_planner_dependency_evidence import parse
from server.tests.test_meta_planner_generation_harness import ready
from server.tests.test_meta_planner_task_graph_contract import _context, _plan
from server.tests.test_meta_planner_rejoin_consistency import compile_recipe
from server.workflow_native.control_data import select_multi_route
from server.workflow_native.r20_nodes import execute_variable_aggregator_v2
from server.tests.test_workflow_agent_task_node import client, _parse_sse_events
from server.tests.test_meta_planner_joint_semantics import make_service


def fixture():
    req, snap = _context()
    req.max_agents = 5
    req.scope.allowed_node_kinds += ["variable_aggregator", "json_serialize"]
    req.goal = "有烫金字样核对色样，否则核对纸样。独立地，有加页字样核对页码，否则核对装订。两组各取一项合成一份核对清单。"
    groups = [("烫金", "colour", "paper"), ("加页", "pages", "spine")]
    deps = [r for _, a, b in groups for r in (a, b)]
    decision = ready(_plan([(r, []) for r in deps] + [("summary", deps)]))
    decision.update(input_choice=None, independent_choices=[
        {"cases": [{"operator": "contains", "text": literal, "task_id": yes}], "default_task_id": no}
        for literal, yes, no in groups])
    decision["plan"]["generation_semantics"] = {"version": 1, "alternatives": [
        {"task_id": "summary", "dependencies": [yes, no]} for _, yes, no in groups]}
    decision["plan"]["tasks"][-1]["result_inputs"] = deps
    return req, snap, decision


def test_ordered_choice_is_not_the_product():
    _, _, decision = fixture()
    left, right = decision["independent_choices"]
    _, cfg = canonical_text_router(InputTextChoice(cases=left["cases"] + right["cases"], default_task_id=None))
    routes = [dict(id=f"route_{i}", label=r["label"], operator=r["operator"], value=r["value"],
                   valueType=r["value_type"]) for i, r in enumerate(cfg["routes"], 1)]
    assert select_multi_route("烫金", routes) == select_multi_route("烫金 加页", routes) == "route_1"


def test_independent_obligations_survive_plan_projection():
    req, _, decision = fixture()
    plan = parse(req, decision)
    assert plan.generation_semantics.model_dump()["independent_choices"] == decision["independent_choices"]


def pack():
    return {"contractVersion": 2, "selectionPolicy": "exactly_one_arrived", "outputVariable": "picked",
            "bindings": [{"id": r, "sourceVariable": r, "outputField": r} for r in ("left", "right")]}


def test_pack_reads_only_the_arrived_branch():
    class Guard(dict):
        def __getitem__(self, key):
            assert key != "right", "read from skipped producer"
            return super().__getitem__(key)
    assert execute_variable_aggregator_v2(pack(), Guard(left="actual", right="stale"), arrived_variables={"left"}) == (
        "picked", {"left": "actual"})


def recipe():
    _, _, decision = fixture()
    nodes, paths = [], []
    def step(ref):
        return {"type": "node", "node_ref": ref}
    def binding(port, ref, out):
        return {"port": port, "source_ref": ref, "source_port": out}
    def node(ref, kind, cfg, inputs, tasks=()):
        nodes.append({"ref": ref, "title": ref, "kind": kind, "task_ids": list(tasks), "config": cfg, "inputs": inputs})
    for i, group in enumerate(decision["independent_choices"]):
        literal = group["cases"][0]["text"]
        yes, no = group["cases"][0]["task_id"], group["default_task_id"]
        gate, pick, encode = f"check_{i}", f"pick_{i}", f"text_{i}"
        node(gate, "condition", {"field": "", "operator": "contains", "value_type": "text", "value": literal},
             [binding("value", "input", "user_input")])
        for ref in (yes, no):
            node(ref, "workflow_agent", {"role_prompt": ref, "task_input": ref + ":{{input.user_input}}"}, None, [ref])
        node(pick, "variable_aggregator", {"output_fields": [yes, no], "selection_policy": "exactly_one_arrived"},
             [binding("values", ref, "result") for ref in (yes, no)])
        node(encode, "json_serialize", {"format": "compact"}, [binding("value", pick, "result")])
        paths.append([{**step(gate), "branches": [{"outcome_ref": arm, "steps": [step(ref)]}
                      for arm, ref in (("matched", yes), ("unmatched", no))]}, step(pick), step(encode)])
    node("summary", "workflow_agent", {"role_prompt": "合成清单", "task_input": "{{text_0.json}} / {{text_1.json}}"}, None, ["summary"])
    return {"name": "两组核对", "generation_protocol_version": 1, "nodes": nodes,
            "control_flow": [{"type": "parallel", "paths": paths}, step("summary")],
            "final_output": {"sources": [{"node_ref": "summary"}]}}


def test_full_compile_proves_four_pairs():
    req, snap, decision = fixture()
    plan = parse(req, decision)
    result, diagnostics = compile_recipe(req, snap, plan, recipe())
    assert result[2]["valid"] and result[4] is not None, result[3]
    proof = next(c for c in diagnostics["planning_consistency"]["checks"] if c["id"] == "task_requirements_per_path")
    assert proof["business_branches"]["independent_combinations"] == 4
    assert proof["result_consumption"]["status"] == "passed"
    assert proof["result_consumption"]["checked_path_inputs"] == 8


def compound_recipe():
    raw = recipe()
    raw["control_flow"][-1] = {"type": "rejoin", "router_ref": "check_0", "branches": [
        {"outcome_ref": outcome, "steps": [{"type": "node", "node_ref": "summary"}]}
        for outcome in ("matched", "unmatched")]}
    for n in raw["nodes"]:
        if n["kind"] == "variable_aggregator":
            n["config"]["output_fields"] = ["selected"]
    return raw


@pytest.mark.asyncio
async def test_compound_recipe_draft_reports_both_packs_and_flow_before_one_repair(tmp_path):
    from jsonschema import Draft202012Validator
    req, snap, dec = fixture()
    bad = compound_recipe()
    calls = []

    async def completion(model, system, prompt, *_):
        payload = json.loads(prompt)
        calls.append(payload)
        assert model == req.planner_model_id and len(calls) <= 3
        if len(calls) == 1:
            return json.dumps(dec)
        assert "rejoin" not in payload["compiler_tools"]
        assert "independent_choices" in payload["compiler_tools"]
        validator = Draft202012Validator(payload["required_schema"])
        if len(calls) == 2:
            assert not validator.is_valid(bad) and validator.is_valid(recipe())
            return json.dumps(bad)
        locs = {tuple(i["location"]): i["code"] for i in payload["lowering_diagnostics"]["issues"]}
        assert locs["control_flow", 1] == "RECIPE_INDEPENDENT_CHOICE_REJOIN"
        assert all(locs["nodes", i, "config", "output_fields"] == "RECIPE_CHOICE_PACK_FIELDS" for i,n in enumerate(bad["nodes"])
                   if n["kind"] == "variable_aggregator")
        from server.meta_agent.joint_repair import DRAFT_JOINT_REPAIR_PROTOCOL
        fix = {"protocol": DRAFT_JOINT_REPAIR_PROTOCOL, "base_checksum": payload["draft_joint_contract"]["base_checksum"],
               "decision": "repair", "alternatives": dec["plan"]["generation_semantics"]["alternatives"],
               "recipe": recipe()}
        assert validator.is_valid(fix) and not validator.is_valid({**fix, "recipe": bad})
        return json.dumps(fix)

    service, store = make_service(tmp_path, completion)
    service.context_harness_enabled = True
    result = await service.generate(req, snap)
    assert len(calls) == 3 and result.validation["valid"], result.validation
    assert store.proposal_store.require(result.proposal_id).status == "pending"
    assert not store.xpert_store.list_xperts()


def test_each_independent_recipe_fault_is_located_before_lowering():
    req, snap, dec = fixture()
    plan = parse(req, dec)
    bad = compound_recipe()
    for redir, left, right in product((False, True), repeat=3):
        r = recipe()
        expected = set()
        if redir:
            r["control_flow"][-1] = bad["control_flow"][-1]
            expected.add(("control_flow", 1))
        for i,n in enumerate(r["nodes"]):
            if (left and n["ref"] == "pick_0") or (right and n["ref"] == "pick_1"):
                n["config"] = bad["nodes"][i]["config"]
                expected.add(("nodes", i, "config", "output_fields"))
        result, diag = compile_recipe(req, snap, plan, r)
        assert result[2]["valid"] == (not expected)
        assert expected <= {tuple(i.get("location", ())) for i in diag["issues"]}


def test_choice_pack_field_bounds_apply_only_when_selecting():
    from jsonschema import Draft202012Validator
    from server.meta_agent.generation_recipe import recipe_schema
    from server.meta_agent.node_adapters import get_planner_node_adapter
    req, snap, _ = fixture()
    defs = recipe_schema(req, snap)["$defs"]
    validate = Draft202012Validator({"$defs": defs, "$ref": "#/$defs/ModelConfig_variable_aggregator"})
    model = get_planner_node_adapter("variable_aggregator").config_model
    for fields in (["x"], ["x", "y"], ["x", "y", "z"], ["x", "x"]):
        for selected in (True, False):
            cfg = {"output_fields": fields, **({"selection_policy": "exactly_one_arrived"} if selected else {})}
            if not selected and fields == ["x", "x"]:
                continue  # Ordinary pack uniqueness is an existing semantic check, outside this projection.
            expected = not selected or fields == ["x", "y"]
            assert validate.is_valid(cfg) == expected
            if expected:
                model.model_validate(cfg)
            else:
                with pytest.raises(ValueError):
                    model.model_validate(cfg)


def test_rejoin_is_offered_only_for_eligible_plan_in_generation_and_joint_repair():
    from jsonschema import Draft202012Validator
    from server.meta_agent.generation_harness import prepare_generation_prompt
    from server.meta_agent.generation_recipe import parse_generation_recipe
    from server.meta_agent.joint_repair import joint_repair_contract, joint_repair_schema
    from server.meta_agent.meta_planner_v2 import MetaPlannerV2Service
    from server.tests.test_meta_planner_rejoin_consistency import case
    req, snap, dec = fixture()
    dual = (req, snap, parse(req, dec), recipe(), compound_recipe(), False)
    req, snap, plan, original, complete, _ = case()
    for req, snap, plan, base, probe, allowed in (dual, (req, snap, plan, original, complete, True)):
        prompt = MetaPlannerV2Service._recipe_prompt(req, plan, snap, None)
        payload = json.loads(prepare_generation_prompt("capability_compile", "", prompt, req, snap)[1])
        assert ("rejoin" in payload["compiler_tools"]) == allowed
        parsed = parse_generation_recipe(base)
        contract = joint_repair_contract(plan, parsed, req, snap, target=None)
        assert ("rejoin" in contract["control_flow_repair"]) == allowed
        joint = joint_repair_schema(plan, parsed, req, snap, target=None)
        flow = {"type": "object", "properties": {"control_flow": joint["$defs"]["ReplaceRecipeFlow"]["properties"]["control_flow"]},
                "$defs": joint["$defs"]}
        assert Draft202012Validator(flow).is_valid({"control_flow": probe["control_flow"]}) == allowed


def test_each_duty_can_have_two_implementations_without_becoming_optional():
    req, snap, dec = fixture()
    raw = recipe()
    renames = {"colour": "surface", "paper": "surface", "pages": "format", "spine": "format"}
    dec["plan"] = ready(_plan([("surface", []), ("format", []), ("summary", ["surface", "format"])]))["plan"]
    for c in dec["independent_choices"]:
        c["cases"][0]["task_id"] = c["default_task_id"] = renames[c["default_task_id"]]
    for n in raw["nodes"]:
        n["task_ids"] = [renames.get(t, t) for t in n["task_ids"]]
    result, diag = compile_recipe(req, snap, parse(req, dec), raw)
    assert result[2]["valid"], result[3]
    proof = next(c for c in diag["planning_consistency"]["checks"] if c["id"] == "task_requirements_per_path")
    assert proof["result_consumption"]["checked_path_inputs"] == 8


def test_correlated_axes_and_changed_grounded_arm_are_rejected():
    req, _, good = fixture()
    wrong = deepcopy(good)
    wrong["independent_choices"][1]["cases"][0]["text"] = "烫金"
    with pytest.raises(ValueError, match="四种独立组合"):
        parse(req, wrong)
    wrong = deepcopy(good)
    wrong["independent_choices"][1]["default_task_id"] = "colour"
    with pytest.raises(ValueError, match="TASK_BRANCH_REQUIREMENT_CHANGED"):
        parse(req, wrong, previous=good)
    old = deepcopy(good)
    old["independent_choices"][1]["default_task_id"] = "undeclared"
    assert parse(req, good, previous=old) == parse(req, good)


@pytest.mark.asyncio
@pytest.mark.parametrize(("left", "right"), list(product((False, True), repeat=2)))
async def test_native_runner_reads_one_result_per_group(client, monkeypatch, left, right):
    import server.main as main
    req, snap, dec = fixture()
    result, _ = compile_recipe(req, snap, parse(req, dec), recipe())
    graph = result[1]["draft"]["workflow"]
    selected = ("colour" if left else "paper", "pages" if right else "spine")
    seen = []
    class Stream:
        token_usage = {}
        def __init__(self, text):
            self.text = text
        def __aiter__(self):
            async def chunks():
                yield self.text
            return chunks()
    def fake(model_id, prompt, *, system_prompt=None):
        seen.append((system_prompt, prompt))
        for key in ("colour", "paper", "pages", "spine"):
            if prompt.startswith(key + ":"):
                return Stream("receipt:" + key)
        return Stream(prompt)
    monkeypatch.setattr(main, "WORKFLOW_AGENT_STRATEGY_V2_ENABLED", False)
    monkeypatch.setattr(main, "get_llm_gateway_config", lambda: ("http://never-dispatched.invalid/", "fixture"))
    monkeypatch.setattr(main, "stream_workflow_llm_text", fake)
    original = "打样" + ("烫金" if left else "") + ("加页" if right else "")
    response = await client.post("/api/workflow/run", json={"workflow": graph, "inputs": {"user_input": original}})
    assert response.status_code == 200, response.text
    events = _parse_sse_events(response.text)
    assert len(seen) == 3, [(e.get("event"), e.get("message")) for e in events]
    delivered = [json.loads(item) for item in seen[-1][1].split(" / ")]
    assert delivered == [{s: "receipt:" + s} for s in selected]
    assert not any(e.get("event") == "error" for e in events)
    assert [e["final_output"] for e in events if e.get("event") == "workflow_end"] == [seen[-1][1]]
    started = {e["node_id"] for e in events if e.get("event") == "node_start"}
    assert {n["data"]["plannerRef"] for n in graph["nodes"] if n["type"] == "workflow_agent" and n["id"] in started} == {
        *selected, "summary"}


@pytest.mark.parametrize("fault", ["missing", "duplicate", "cross", "priority", "budget", "permissions", "both", "unselected"])
def test_rejects_incomplete_or_crossed_products(fault):
    req, snap, dec = fixture()
    plan = parse(req, dec)
    raw = recipe()
    nodes = {n["ref"]: n for n in raw["nodes"]}
    if fault == "missing":
        nodes["summary"]["config"]["task_input"] = "{{text_1.json}}"
    elif fault == "duplicate":
        nodes["pick_0"]["inputs"][1] = deepcopy(nodes["pick_0"]["inputs"][0])
    elif fault == "cross":
        nodes["pick_1"]["inputs"][0]["source_ref"] = "colour"
    elif fault == "priority":
        nodes["check_1"]["config"]["value"] = nodes["check_0"]["config"]["value"]
    elif fault == "budget":
        req.max_agents = 4
    elif fault == "permissions":
        req.scope.allowed_node_kinds.remove("variable_aggregator")
    elif fault == "both":
        nodes["pick_0"]["config"].pop("selection_policy")
    else:
        nodes["summary"]["config"]["task_input"] += " {{paper.result}}"
    result, _ = compile_recipe(req, snap, plan, raw)
    assert not result[2]["valid"] and result[3]


@pytest.mark.parametrize("arrived", [set(), {"left", "right"}, {"foreign"}, None])
def test_unproved_arrivals_do_not_read_prepopulated_values(arrived):
    with pytest.raises(ValueError, match="CHOICE_PACK_ARRIVAL_INVALID"):
        execute_variable_aggregator_v2(pack(), {"left": "cached", "right": "cached"}, arrived_variables=arrived)


def test_priority_collapse_requires_correction_without_changing_duties():
    req, _, good = fixture()
    wrong = deepcopy(good)
    left, right = wrong.pop("independent_choices")
    wrong["input_choice"] = {"cases": left["cases"] + right["cases"], "default_task_id": right["default_task_id"]}
    with pytest.raises(ValueError, match="TASK_CHOICE_PRODUCT"):
        parse(req, wrong)
    assert parse(req, good, previous=wrong) == parse(req, good)
    wrong["input_choice"]["cases"][0]["task_id"] = "summary"
    with pytest.raises(ValueError, match="TASK_BRANCH_REQUIREMENT_CHANGED"):
        parse(req, good, previous=wrong)


def test_read_old_pack_does_not_admit_selection_or_unrelated_drift():
    from server.meta_agent.node_adapters import _decompile_pure_node
    from server.workflow_native.schemas import NativeWorkflowNode
    req, snap, dec = fixture()
    result, _ = compile_recipe(req, snap, parse(req, dec), recipe())
    raw = next(n for n in result[1]["draft"]["workflow"]["nodes"] if n["type"] == "variable_aggregator")
    node = NativeWorkflowNode.model_validate(raw)
    node.data["plannerCompilerChecksum"] = "7ce54890ec4ae9439ee044c18dbf765e52aee71430ac77008c29a8715153a69f"
    with pytest.raises(ValueError, match="drifted"):
        _decompile_pure_node(node, kind=node.type, graph_ir_v3=True)
    node.data.pop("selectionPolicy")
    assert "selection_policy" not in _decompile_pure_node(node, kind=node.type, graph_ir_v3=True).config
    node.data["plannerCompilerChecksum"] = "0" * 64
    with pytest.raises(ValueError, match="drifted"):
        _decompile_pure_node(node, kind=node.type, graph_ir_v3=True)


def test_absent_authority_or_cross_group_plan_is_not_ready():
    from server.meta_agent.generation_harness import PlanningStopped
    from server.tests.test_meta_planner_dependency_evidence import prompt
    from jsonschema import Draft202012Validator
    req, snap, good = fixture()
    assert Draft202012Validator(prompt(req, snap)["required_schema"]).is_valid(good)
    crossed = deepcopy(good)
    crossed["plan"]["generation_semantics"]["alternatives"][0]["dependencies"][1] = "pages"
    crossed["plan"]["generation_semantics"]["alternatives"][1]["dependencies"][0] = "paper"
    with pytest.raises(ValueError, match="TASK_CHOICE_PRODUCT"):
        parse(req, crossed)
    req.scope.allowed_node_kinds.remove("variable_aggregator")
    assert not Draft202012Validator(prompt(req, snap)["required_schema"]).is_valid(good)
    with pytest.raises(PlanningStopped):
        parse(req, good)


def test_ordinary_priority_not_reclassified_and_quoted_grouping_is_not_an_instruction():
    from server.meta_agent.literal_routing import required_choice_product, literal_route_witnesses
    req, _, dec = fixture()
    goal = req.goal.split("两组各取")[0] + "首个命中即结束。附注标题为“请两组各选一项”。"
    witnesses = literal_route_witnesses(goal)
    assert len(witnesses) == 2 and not required_choice_product(goal, witnesses)
    req.goal = goal
    with pytest.raises(ValueError, match="TASK_CHOICE_PRODUCT"):
        parse(req, dec)


def test_ledgerless_fixture_cannot_prefetch_unexecuted_branches():
    from server.evaluations.resource_fixtures import _pure_inputs, EvaluationStateError
    with pytest.raises(EvaluationStateError, match="不能预读"):
        _pure_inputs({"type": "variable_aggregator", "data": pack()})


def test_native_validator_does_not_downgrade_selection_into_legacy_pack():
    from server.workflow_native.schemas import NativeWorkflowNode
    from server.workflow_native.validate import validate_node_configuration
    node = NativeWorkflowNode(id="pack", type="variable_aggregator", data={
        "variableNames": "left,right", "outputVariable": "packed", "selectionPolicy": "exactly_one_arrived"})
    assert [i.code for i in validate_node_configuration(node, node.type)] == ["choice_pack_version_invalid"]
    node.data.pop("selectionPolicy")
    assert not validate_node_configuration(node, node.type)


@pytest.mark.asyncio
@pytest.mark.parametrize("mode", ["first", "repair", "pack", "tamper", "drop", "no_fix"])
async def test_single_model_joint_revalidates_both_axes(tmp_path, mode):
    req, snap, dec = fixture()
    raw = recipe()
    node = raw["nodes"][-1]
    original = deepcopy(node["config"])
    calls = []
    async def completion(model, system, prompt, *_):
        calls.append(json.loads(prompt))
        assert model == req.planner_model_id and len(calls) <= 3
        if len(calls) == 1:
            return json.dumps(dec)
        assert "independent_choices" in calls[-1]["compiler_tools"]
        if len(calls) == 2:
            if mode in ("pack", "tamper"):
                next(n for n in raw["nodes"] if n["ref"] == "pick_0")["config"].pop("selection_policy")
            elif mode != "first":
                node["config"]["task_input"] = "{{text_0.json}}"
            return json.dumps(raw)
        edits = [{"op": "update_node", "node_ref": "summary", "config": node["config"] if mode == "no_fix" else original}]
        if mode in ("pack", "tamper"):
            assert calls[-1]["joint_contract"]["control_flow_repair"]["selectable_pack_refs"] == ["pick_0"]
            edits = [{"op": "update_node", "node_ref": "pick_0", "config": {"selection_policy": "exactly_one_arrived",
                      "output_fields": ["colour", "paper"] if mode == "pack" else ["paper", "colour"]}}]
        return json.dumps({"protocol": "plan_recipe_repair_v1", "base_checksum": calls[-1]["joint_contract"]["base_checksum"],
                           "alternatives": [] if mode == "drop" else dec["plan"]["generation_semantics"]["alternatives"],
                           "operations": edits})
    service, store = make_service(tmp_path, completion)
    service.context_harness_enabled = True
    result = await service.generate(req, snap)
    assert result.validation["valid"] is (mode in ("first", "repair", "pack")), result.validation
    assert len(calls) == (2 if mode == "first" else 3)
    assert store.proposal_store.require(result.proposal_id).status == "pending"
    assert not store.xpert_store.list_xperts()


@pytest.mark.asyncio
async def test_plan_correction_does_not_spend_a_fourth_call(tmp_path):
    req, snap, good = fixture()
    wrong = deepcopy(good)
    left, right = wrong.pop("independent_choices")
    wrong["input_choice"] = {"cases": left["cases"] + right["cases"], "default_task_id": right["default_task_id"]}
    replies = [wrong, good, recipe()]
    calls = []
    async def completion(model, system, prompt, *_):
        assert model == req.planner_model_id
        calls.append(json.loads(prompt))
        return json.dumps(replies[len(calls)-1])
    service, store = make_service(tmp_path, completion)
    service.context_harness_enabled = True
    result = await service.generate(req, snap)
    assert len(calls) == 3 and result.validation["valid"], result.validation
    assert store.proposal_store.require(result.proposal_id).status == "pending"


@pytest.mark.parametrize("shared", [False, True])
def test_product_repair_reports_router_and_join_independently(shared):
    from server.tests.test_meta_planner_dependency_evidence import prompt
    req, snap, good = fixture()
    if shared:
        good["plan"] = ready(_plan([("surface", []), ("format", []), ("summary", ["surface", "format"])]))["plan"]
        for axis, ref in zip(good["independent_choices"], ("surface", "format")):
            axis["cases"][0]["task_id"] = axis["default_task_id"] = ref
        good["plan"]["generation_semantics"] = {"version": 1, "alternatives": []}
    good["required_operations"] = ["condition"]
    bad = deepcopy(good)
    bad["required_operations"].insert(0, "multi_route")
    alternatives = bad["plan"]["generation_semantics"]["alternatives"]
    crossed = [c["cases"][0]["task_id"] for c in bad["independent_choices"]]
    alternatives[:] = [{"task_id": "summary", "dependencies": crossed}]
    if not shared:
        alternatives.append({"task_id": "summary", "dependencies": ["paper", "spine"]})
    before = deepcopy(bad)
    repair = prompt(req, snap, bad)
    router = repair["router_requirement_feedback"]
    assert [i["path"] for i in router["issues"]] == [["required_operations", 0]]
    assert "independent_choices" in router["preserve"]
    issue, = repair["task_dependency_feedback"]["issues"]
    assert issue["code"] == "TASK_CHOICE_PRODUCT" and issue["owner_task_id"] == "summary"
    assert issue["unexpected_indices"] == ([0] if shared else [0, 1])
    assert issue["missing_within_group_pairs"] == ([] if shared else [["colour", "paper"], ["pages", "spine"]])
    assert "control_scenarios" in repair["task_dependency_feedback"]["blocked_checks"]
    assert bad == before
    only_join = deepcopy(good)
    only_join["required_operations"] = list(bad["required_operations"])
    with pytest.raises(ValueError, match="TASK_BRANCH_ROUTER_EVIDENCE_REQUIRED"):
        parse(req, only_join, previous=bad)
    only_router = deepcopy(bad)
    only_router["required_operations"] = ["condition"]
    with pytest.raises(ValueError, match="TASK_CHOICE_PRODUCT"):
        parse(req, only_router, previous=bad)
    assert parse(req, good, previous=bad) == parse(req, good)
    valid_feedback = prompt(req, snap, good)
    assert {"router_requirement_feedback", "task_dependency_feedback"}.isdisjoint(valid_feedback)


@pytest.mark.parametrize("fault", ["unknown_literal", "missing_scope", "ordered", "invalid_shape", "overlap"])
def test_unproved_product_never_supplies_positive_repair_evidence(fault):
    from server.tests.test_meta_planner_dependency_evidence import prompt
    req, snap, bad = fixture()
    if fault == "unknown_literal":
        bad["independent_choices"][1]["cases"][0]["text"] = "无依据字样"
    elif fault == "missing_scope":
        req.scope.allowed_node_kinds.remove("variable_aggregator")
    elif fault == "ordered":
        req.goal = req.goal.split("两组各取")[0] + "首个命中即结束。"
    elif fault == "invalid_shape":
        bad["independent_choices"] = [{}]
    else:
        bad["independent_choices"][1]["cases"][0]["text"] = bad["independent_choices"][0]["cases"][0]["text"]
    bad["required_operations"] = ["condition", "multi_route"]
    repair = prompt(req, snap, bad)
    assert "independent_choices" not in repair.get("router_requirement_feedback", {}).get("preserve", [])
    assert not any(i["code"] == "TASK_CHOICE_PRODUCT" for i in repair.get("task_dependency_feedback", {}).get("issues", []))
    with pytest.raises(ValueError):
        parse(req, bad)


@pytest.mark.asyncio
async def test_compound_correction_uses_one_repair_before_recipe(tmp_path):
    req, snap, good = fixture()
    good["required_operations"] = ["condition"]
    bad = deepcopy(good)
    bad["required_operations"].append("multi_route")
    bad["plan"]["generation_semantics"]["alternatives"].pop()
    calls = []

    async def completion(model, system, packet, *_):
        assert model == req.planner_model_id
        calls.append(json.loads(packet))
        if len(calls) == 1:
            return json.dumps(bad)
        if len(calls) == 2:
            prompt = calls[-1]
            assert "multi_route" in prompt["validation_issues"][0]
            route, = prompt["router_requirement_feedback"]["issues"]
            join, = prompt["task_dependency_feedback"]["issues"]
            assert route["path"] == ["required_operations", 1]
            assert join["unexpected_indices"] == [] and join["missing_within_group_pairs"] == [["pages", "spine"]]
            return json.dumps(good)
        assert len(calls) == 3 and "independent_choices" in calls[-1]["compiler_tools"]
        return json.dumps(recipe())

    service, store = make_service(tmp_path, completion)
    service.context_harness_enabled = True
    result = await service.generate(req, snap)
    assert len(calls) == 3 and result.validation["valid"], result.validation
    assert store.proposal_store.require(result.proposal_id).status == "pending"
