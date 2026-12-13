"""Synthetic nested read failures: node declarations, not inferred handlers."""
from copy import deepcopy
import json

import pytest
from jsonschema import Draft202012Validator

from server.meta_agent.generation_recipe import lower_generation_recipe, parse_generation_recipe
from server.meta_agent.joint_repair import apply_joint_repair, joint_repair_schema
from server.tests.meta_planner_recipe_fixtures import from_intent, step
from server.tests.test_meta_planner_joint_semantics import make_service
from server.tests.test_meta_planner_read_resources import _plan, _request, _snapshot, _table_intent


LEAVES = ["cold", "warm"]


def example():
    snap = _snapshot()
    req = _request(snap)
    req.goal = "顺序读取两份合成测量清单，查询失败即停止，成功后汇总。"
    raw = from_intent(_table_intent())
    first, encode, _ = raw["nodes"]
    first["config"]["failure_action"] = "error_output"
    second = dict(deepcopy(first), ref="resample")
    raw["nodes"].insert(1, second)
    encode["inputs"][0]["source_ref"] = "resample"
    inner = step("resample", {"success": [step("encode"), step("answer")], "error": [step("cold")]})
    raw["control_flow"] = [step("lookup", {"success": [inner], "error": [step("warm")]})]
    return raw, req, snap


def declare(ref):
    return {"ref": ref, "kind": "terminate_error", "title": "读取失败", "inputs": [], "task_ids": [],
            "config": {"error_code": "READ_FAILED", "message": "读取失败。"}}


@pytest.mark.asyncio
@pytest.mark.parametrize("declared", [True, False])
async def test_nested_read_errors_have_an_explicit_bounded_repair(tmp_path, declared):
    raw, req, snap = example()
    if declared:
        raw["nodes"].extend(declare(ref) for ref in LEAVES)
        lower_generation_recipe(raw, req, snap)
    else:
        with pytest.raises(ValueError) as caught:
            lower_generation_recipe(raw, req, snap)
        assert caught.value.code == "RECIPE_UNKNOWN_NODE" and caught.value.node_ref == "cold"
    calls = []

    async def complete(_model, _system, prompt, *_):
        body = json.loads(prompt)
        calls.append(body)
        if len(calls) == 1:
            return _plan().model_dump_json()
        if len(calls) == 2:
            return json.dumps(raw)
        assert not declared and len(calls) == 3
        flow = body["joint_contract"]["control_flow_repair"]
        assert body["repair_focus"]["control_coverage"]["unknown_node_refs"] == LEAVES
        assert flow["uneditable_unknown_node_refs"] == [] and flow["declarable_read_error_refs"] == LEAVES
        patch = {"protocol": "plan_recipe_repair_v1", "decision": "repair", "alternatives": [],
                 "base_checksum": body["joint_contract"]["base_checksum"],
                 "operations": [{"op": "declare_read_error_stops", "node_refs": LEAVES}]}
        Draft202012Validator(body["required_schema"]).validate(patch)
        recipe, plan = parse_generation_recipe(raw), _plan()
        schema = joint_repair_schema(plan, recipe, req, snap, target=None)
        unit_patch = {**patch, "base_checksum": schema["properties"]["base_checksum"]["const"]}
        _, repaired, _ = apply_joint_repair(plan, recipe, unit_patch, req, snap, target=None)
        assert repaired.control_flow == recipe.control_flow and repaired.nodes[:-2] == recipe.nodes
        assert [(n.ref, n.kind) for n in repaired.nodes[-2:]] == [(ref, "terminate_error") for ref in LEAVES]
        with pytest.raises(ValueError, match="JOINT_REPAIR_BASE_CHANGED"):
            apply_joint_repair(plan, recipe, {**unit_patch, "base_checksum": "0" * 64}, req, snap, target=None)
        for refs in (["cold"], ["cold", "cold"], ["cold", "answer"]):
            forged = {**unit_patch, "operations": [{"op": "declare_read_error_stops", "node_refs": refs}]}
            assert not Draft202012Validator(schema).is_valid(forged)
            with pytest.raises(ValueError):
                apply_joint_repair(plan, recipe, forged, req, snap, target=None)
        return json.dumps(patch)

    service, authoring = make_service(tmp_path, complete)
    result = await service.generate(req, snap)
    assert len(calls) == (2 if declared else 3) and result.validation["valid"], result.validation
    assert authoring.proposal_store.require(result.proposal_id).status == "pending"
    assert not authoring.xpert_store.list_xperts()


def test_declarable_control_position_does_not_force_error_semantics():
    raw, req, snap = example()
    recipe, plan = parse_generation_recipe(raw), _plan()
    schema = joint_repair_schema(plan, recipe, req, snap, target=None)
    stop = {"protocol": "plan_recipe_repair_v1", "base_checksum": schema["properties"]["base_checksum"]["const"],
            "decision": "manual_required", "operations": []}
    Draft202012Validator(schema).validate(stop)
    _, kept, receipt = apply_joint_repair(plan, recipe, stop, req, snap, target=None)
    assert kept == recipe and receipt["status"] == "manual_required"


@pytest.mark.parametrize("case", ["denied", "read_denied", "success", "consumed", "template", "shared",
                                  "final", "non_leaf", "stop_mode"])
def test_ambiguous_or_unauthorized_leaf_cannot_be_declared(case):
    raw, req, snap = example()
    branches = raw["control_flow"][0]["branches"]
    if case == "denied":
        req.scope.allowed_node_kinds.remove("terminate_error")
    elif case == "read_denied":
        req.scope.data_table_ids.clear()
    elif case == "success":
        branches[0]["steps"], branches[1]["steps"] = branches[1]["steps"], branches[0]["steps"]
    elif case == "consumed":
        raw["nodes"][2]["inputs"][0]["source_ref"] = "cold"
    elif case == "template":
        raw["nodes"][-1].update(inputs=None)
        raw["nodes"][-1]["config"]["task_input"] = "{{cold.result}}"
    elif case == "shared":
        branches[1]["steps"][0]["node_ref"] = "cold"
    elif case == "final":
        raw["final_output"]["sources"][0]["node_ref"] = "cold"
    elif case == "non_leaf":
        branches[1]["steps"].append(step("other"))
    else:
        raw["nodes"][0]["config"]["failure_action"] = "stop"
    recipe = parse_generation_recipe(raw)
    schema = joint_repair_schema(_plan(), recipe, req, snap, target=None)
    assert schema["properties"]["decision"]["const"] == "manual_required"
    forged = {"protocol": "plan_recipe_repair_v1", "base_checksum": schema["properties"]["base_checksum"]["const"],
              "operations": [{"op": "declare_read_error_stops", "node_refs": LEAVES}]}
    assert not Draft202012Validator(schema).is_valid(forged)
    with pytest.raises(ValueError):
        apply_joint_repair(_plan(), recipe, forged, req, snap, target=None)
    wrong_stop = {**forged, "decision": "needs_clarification", "operations": []}
    assert not Draft202012Validator(schema).is_valid(wrong_stop)
    with pytest.raises(ValueError, match="JOINT_REPAIR_FLOW_UNPROVEN"):
        apply_joint_repair(_plan(), recipe, wrong_stop, req, snap, target=None)
