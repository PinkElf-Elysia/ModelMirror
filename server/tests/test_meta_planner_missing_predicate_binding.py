"""Resource validation and the bounded repair path, with synthetic completions only."""
from copy import deepcopy
import json

import pytest

from server.meta_agent.generation_recipe import lower_generation_recipe
from server.meta_agent.node_adapters import PlannerResourceContractError
from server.tests.meta_planner_recipe_fixtures import from_intent
from server.tests.test_meta_planner_controlled_writes import _plan, intent, request, snapshot
from server.tests.test_meta_planner_write_generation_failures import _forbid_records


def missing_binding(operation, target=None):
    raw = from_intent(intent(operation))
    node = next(n for n in raw["nodes"] if n["ref"] == (target or "write"))
    node["config"]["filter"] = {"ref": "lookup_key", "field": "sku", "operator": "eq", "value_source": "input"}
    return raw, node


@pytest.mark.parametrize("operation,target", [("update", "lookup"), ("update", "write"), ("delete", "write")])
def test_missing_predicate_input_is_a_resource_error_not_an_unhandled_key(operation, target):
    snap = snapshot()
    req = request(snap, operation)
    raw, node = missing_binding(operation, target)
    original = deepcopy(raw)
    with pytest.raises(PlannerResourceContractError, match="TABLE_PREDICATE_INPUT_MISSING") as err:
        lower_generation_recipe(raw, req, snap)
    assert err.value.detail["expected_type"] == "string" and err.value.detail["predicate_index"] == 0
    assert raw == original
    node.setdefault("inputs", []).append({"port": "predicate_lookup_key", "source_ref": "input", "source_port": "user_input"})
    lower_generation_recipe(raw, req, snap)


def test_nested_missing_predicate_retains_position_and_redacts_private_ref():
    from server.meta_agent.generation_recipe import parse_generation_recipe
    from server.meta_agent.meta_planner_v2 import MetaPlannerV2Service

    snap = snapshot()
    req = request(snap, "update")
    raw, write = missing_binding("update")
    private = dict(write["config"]["filter"], ref="sk-private", operator="in")
    write["config"]["filter"] = {"kind": "group", "items": [
        {"ref": "fixed", "field": "sku", "operator": "eq", "value": "neutral"},
        {"kind": "group", "items": [private]},
    ]}
    recipe = parse_generation_recipe(raw)
    prompt = json.loads(MetaPlannerV2Service._recipe_edit_prompt(req, _plan(), snap, None, recipe=recipe))
    code = "TABLE_PREDICATE_INPUT_MISSING"
    detail = next(i for i in prompt["lowering_diagnostics"]["issues"] if i["code"] == code)
    assert detail["resource_detail"]["predicate_index"] == 1
    issue = next(i for i in prompt["repair_focus"]["issues"] if i["code"] == code)
    assert issue["expected_type"] == "array" and issue["location"] == ["nodes", raw["nodes"].index(write), "inputs"]
    assert len(issue["target_port_checksum"]) == 64 and "target_port" not in issue
    assert "sk-private" not in json.dumps([detail, issue]) and "source_ref" not in issue


@pytest.mark.asyncio
@pytest.mark.parametrize("wrong_type", [False, True])
async def test_missing_predicate_enters_joint_repair_and_revalidates(tmp_path, monkeypatch, wrong_type):
    from server.meta_agent.meta_planner_v2 import MetaPlannerV2Service
    from server.tests.test_meta_planner_write_headless import fixture

    _forbid_records(monkeypatch)
    headless, authoring, _, snap = fixture(tmp_path, monkeypatch, "update")
    req = request(snap, "update")
    req.goal = "输入是要查询和更新的 SKU 字符串，更新后汇总。"
    raw, write = missing_binding("update")
    supplied = {"port": "predicate_lookup_key", "source_ref": "lookup" if wrong_type else "input",
                "source_port": "result" if wrong_type else "user_input"}
    calls = []

    async def offline(_model, _system, prompt_text, *_):
        calls.append(json.loads(prompt_text))
        assert len(calls) <= 3
        if len(calls) == 1:
            return _plan().model_dump_json()
        if len(calls) == 2:
            return json.dumps(raw)
        return json.dumps({"protocol": "plan_recipe_repair_v1", "base_checksum": calls[-1]["joint_contract"]["base_checksum"],
                           "operations": [{"op": "update_node", "node_ref": "write",
                                           "inputs": [*write["inputs"], supplied]}]})

    service = MetaPlannerV2Service(authoring_service=authoring, preflight=headless.planner_service.preflight,
                                   completion=offline, joint_repair_enabled=True)
    result = await service.generate(req, snap)
    assert len(calls) == 3
    issue = next(i for i in calls[-1]["repair_focus"]["issues"] if i["code"] == "TABLE_PREDICATE_INPUT_MISSING")
    assert issue["node_ref"] == "write" and issue["target_port"] == "predicate_lookup_key"
    assert issue["expected_type"] == "string" and "source_ref" not in issue
    assert result.validation["valid"] is (not wrong_type), result.validation
    proposal = authoring.proposal_store.require(result.proposal_id)
    assert proposal.status == "pending" and proposal.revision == 1
    assert not authoring.xpert_store.list_xperts()


@pytest.mark.asyncio
@pytest.mark.parametrize("edit", ["use_feedback", "repeat", "wrong_source"])
async def test_dynamic_operand_ref_is_not_the_port(tmp_path, monkeypatch, edit):
    from server.meta_agent.meta_planner_v2 import MetaPlannerV2Service
    from server.tests.test_meta_planner_write_headless import fixture

    _forbid_records(monkeypatch)
    headless, authoring, _, snap = fixture(tmp_path, monkeypatch, "update")
    req = request(snap, "update")
    req.goal = "按输入的样品编号查找、更新样品并整理摘要。"
    raw, write = missing_binding("update")
    ref = "predicate_specimen"
    write["config"]["filter"]["ref"] = ref
    idx = len(write["inputs"])
    write["inputs"].append({"port": ref, "source_ref": "lookup" if edit == "wrong_source" else "input",
                            "source_port": "result" if edit == "wrong_source" else "user_input"})
    original = deepcopy(raw)
    calls = []

    async def offline(_model, _system, prompt_text, *_):
        calls.append(json.loads(prompt_text))
        if len(calls) == 1:
            return _plan().model_dump_json()
        if len(calls) == 2:
            return json.dumps(raw)
        assert len(calls) == 3
        issue = next(i for i in calls[-1]["repair_focus"]["issues"] if i["code"] == "TABLE_PREDICATE_INPUT_MISSING")
        bindings = deepcopy(write["inputs"])
        if edit != "repeat":
            observed = issue["observed_binding"]
            assert observed == {"location": ["nodes", raw["nodes"].index(write), "inputs", idx, "port"], "port": ref}
            assert issue["target_port"] == "predicate_predicate_specimen"
            bindings[observed["location"][3]]["port"] = issue["target_port"]
        return json.dumps({"protocol": "plan_recipe_repair_v1", "base_checksum": calls[-1]["joint_contract"]["base_checksum"],
                           "operations": [{"op": "update_node", "node_ref": write["ref"], "inputs": bindings}]})

    service = MetaPlannerV2Service(authoring_service=authoring, preflight=headless.planner_service.preflight,
                                   completion=offline, joint_repair_enabled=True)
    result = await service.generate(req, snap)
    assert len(calls) == 3
    assert result.validation["valid"] is (edit == "use_feedback"), result.validation
    if edit == "repeat":
        assert "JOINT_REPAIR_UNCHANGED" in json.dumps(result.validation)
    if edit == "wrong_source":
        assert "TABLE_PREDICATE_INPUT_TYPE_MISMATCH" in json.dumps(result.validation)
    for prompt in calls[1:]:
        contract = prompt["node_contracts"]["data_table_update"]["configured_inputs"]
        example = contract["filter_input_example"]
        assert example["ref"].startswith("predicate_")
        assert example["port"] == contract["filter_input_port_template"].format(ref=example["ref"])
    assert raw == original
    assert authoring.proposal_store.require(result.proposal_id).status == "pending"


def test_legitimate_sibling_port_is_not_a_rename_candidate():
    from server.meta_agent.generation_recipe import parse_generation_recipe
    from server.meta_agent.meta_planner_v2 import MetaPlannerV2Service

    snap = snapshot()
    req = request(snap, "update")
    raw, node = missing_binding("update", "lookup")
    pred = node["config"]["filter"]
    node["config"]["filter"] = {"kind": "group", "items": [dict(pred, ref="hue"), dict(pred, ref="predicate_hue")]}
    node.setdefault("inputs", []).append({"port": "predicate_hue", "source_ref": "input", "source_port": "user_input"})
    prompt = json.loads(MetaPlannerV2Service._recipe_edit_prompt(req, _plan(), snap, None, recipe=parse_generation_recipe(raw)))
    issue = next(i for i in prompt["repair_focus"]["issues"] if i["code"] == "TABLE_PREDICATE_INPUT_MISSING")
    assert issue["target_port"] == "predicate_predicate_hue" and "observed_binding" not in issue
