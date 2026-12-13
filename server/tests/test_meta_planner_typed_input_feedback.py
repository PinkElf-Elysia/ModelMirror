"""Typed input counterexamples; no provider calls or business records."""
from copy import deepcopy
import json

import pytest

from server.meta_agent.generation_diagnostics import GenerationDiagnostics
from server.meta_agent.generation_harness import prepare_generation_prompt
from server.meta_agent.generation_recipe import lower_generation_recipe, parse_generation_recipe, recipe_node_contracts
from server.meta_agent.meta_planner_v2 import MetaPlannerV2Service
from server.tests.test_meta_planner_entry_repair_consistency import compile_pair
from server.tests.test_meta_planner_generation_harness import ready
from server.tests.test_meta_planner_joint_semantics import make_service
from server.tests.test_meta_planner_planning_consistency import offline_only
from server.tests.test_meta_planner_task_graph_contract import _context, _plan
from server.workflow_native.node_contracts import WorkflowValueSchema


def typed_case():
    request, snapshot = _context()
    request.goal = "输入是 JSON。校验字段后说明其值。"
    request.scope.allowed_node_kinds += ["json_deserialize", "json_serialize"]
    plan = _plan([("describe", [])])
    schema = {"type": "object", "properties": {"label": {"type": "string"},
              "count": {"type": "integer"}, "enabled": {"type": "boolean"}},
              "required": ["label", "count", "enabled"]}
    recipe = parse_generation_recipe({"generation_protocol_version": 1, "name": "类型化输入对照",
        "nodes": [
            {"ref": "decode", "kind": "json_deserialize", "title": "验证输入",
             "inputs": [{"port": "json", "source_ref": "input", "source_port": "user_input"}],
             "config": {"expected_schema": schema}},
            {"ref": "describe", "kind": "workflow_agent", "title": "解释字段", "task_ids": ["describe"],
             "inputs": None, "config": {"role_prompt": "依据已验证的数据说明字段值。", "task_input": "{{decode.value}}"}}],
        "control_flow": [{"type": "node", "node_ref": ref} for ref in ("decode", "describe")],
        "final_output": {"sources": [{"node_ref": "describe"}]}})
    return recipe, plan, request, snapshot


def observe(recipe, request, snapshot):
    observer = GenerationDiagnostics("capability_compile")
    observer.enter("recipe_lowering")
    with pytest.raises(ValueError):
        lower_generation_recipe(recipe, request, snapshot, diagnostics=observer)
    return observer.as_dict()


@pytest.mark.parametrize("port", ["success", "error", "result", "PRIVATE_TOKEN"])
def test_unknown_binding_and_template_errors_are_reported_together_without_a_graph(port):
    recipe, plan, request, snapshot = typed_case()
    recipe.nodes[0].inputs[0].source_port = port
    recipe.nodes[1].config["task_input"] = "{{decode.value.count}}"
    before = recipe.model_dump_json()
    details = observe(recipe, request, snapshot)
    assert {i["code"] for i in details["issues"]} >= {"RECIPE_INPUT_SOURCE_UNKNOWN", "RECIPE_TEMPLATE_REFERENCE_INVALID"}
    binding = next(i for i in details["issues"] if i["code"] == "RECIPE_INPUT_SOURCE_UNKNOWN")
    assert binding["location"] == ["nodes", 0, "inputs", 0, "source_port"]
    assert binding["template_detail"]["available_output_ports"] == ["conversation_history", "user_input"]
    assert details["recipe_preflight"] == {"status": "blocked", "blocked_by": "node_preparation"}
    prompt = json.loads(MetaPlannerV2Service._joint_repair_prompt(request, plan, snapshot, None,
        recipe=recipe, issues=[], recipe_diagnostics=details))
    assert {i["code"] for i in prompt["repair_focus"]["issues"]} >= {"RECIPE_INPUT_SOURCE_UNKNOWN", "RECIPE_TEMPLATE_REFERENCE_INVALID"}
    assert "PRIVATE_TOKEN" not in json.dumps(details)
    assert before == recipe.model_dump_json()


def test_control_outcome_is_not_a_data_output_and_all_bad_bindings_are_reported():
    recipe, _, request, snapshot = typed_case()
    from server.meta_agent.generation_recipe import RecipeInput
    recipe.nodes[1].inputs = [RecipeInput(port="task", source_ref="decode", source_port=port)
                              for port in ("success", "error")]
    details = observe(recipe, request, snapshot)
    errors = [i for i in details["issues"] if i["code"] == "RECIPE_INPUT_SOURCE_UNKNOWN"]
    assert len(errors) == 2
    assert all(i["template_detail"]["available_output_ports"] == ["value"] for i in errors)


def test_unknown_node_keeps_detailed_checks_blocked_and_does_not_echo_the_reference():
    recipe, _, request, snapshot = typed_case()
    recipe.nodes[0].inputs[0].source_ref = "private_unknown_source"
    recipe.nodes[1].config["task_input"] = "{{decode.value.count}}"
    details = observe(recipe, request, snapshot)
    assert [issue["code"] for issue in details["issues"]] == ["RECIPE_INPUT_SOURCE_UNKNOWN"]
    assert details["recipe_preflight"] == {"status": "blocked", "blocked_by": "node_preparation"}
    assert "private_unknown_source" not in json.dumps(details)


@pytest.mark.parametrize("stage", ["task_plan", "capability_compile", "plan_recipe_repair_v1"])
def test_validation_semantics_are_shared_by_plan_recipe_and_joint_feedback(stage):
    recipe, plan, request, snapshot = typed_case()
    if stage == "task_plan":
        prompt = MetaPlannerV2Service._plan_prompt(request, snapshot)
    elif stage == "capability_compile":
        prompt = MetaPlannerV2Service._recipe_prompt(request, plan, snapshot, None)
    else:
        prompt = MetaPlannerV2Service._joint_repair_prompt(request, plan, snapshot, None,
            recipe=recipe, issues=[], recipe_diagnostics={})
    _, prompt = prepare_generation_prompt(stage, "", prompt, request, snapshot)
    payload = json.loads(prompt)
    expected = recipe_node_contracts(request, snapshot)["json_deserialize"]["value_validation"]
    actual = (payload["task_planning_contract"]["typed_input_validation"] if stage == "task_plan"
              else payload["node_contracts"]["json_deserialize"]["value_validation"])
    assert actual == expected
    assert expected["error_semantics"] == "fail_closed" and expected["contract_version"] == 2
    assert expected["data_output"] == "value" and expected["coercion"] is False
    assert "success" in expected["rule"] and "task_ids" in expected["rule"]


def test_whole_typed_value_uses_authorized_serializer_and_full_validation():
    recipe, plan, request, snapshot = typed_case()
    result = compile_pair(recipe, plan, request, snapshot)
    assert result[2]["valid"] and not result[3], result[3]
    graph = result[0]
    assert [n.kind for n in graph.nodes].count("json_serialize") == 1
    native = result[1]["draft"]["workflow"]["nodes"]
    node = next(n for n in native if n["data"].get("kind") == "json_deserialize")
    assert node["data"]["contractVersion"] == 2
    schema = WorkflowValueSchema.model_validate(node["data"]["expectedSchema"])
    schema.assert_value({"label": "", "count": 0, "enabled": False})
    for value in ({"label": "x", "count": "0", "enabled": False}, {"label": "x", "count": 0},
                  {"label": "x", "count": True, "enabled": False}, {"label": "x", "count": 0, "enabled": 0}):
        with pytest.raises(ValueError):
            schema.assert_value(value)
    request.scope.allowed_node_kinds.remove("json_serialize")
    with pytest.raises(ValueError, match="json_serialize"):
        lower_generation_recipe(recipe, request, snapshot)


@pytest.mark.asyncio
@pytest.mark.parametrize("partial", [False, True])
async def test_joint_repair_revalidates_all_typed_sources_in_three_mock_calls(tmp_path, partial):
    recipe, plan, request, snapshot = typed_case()
    recipe.nodes[0].inputs[0].source_port = "value"
    recipe.nodes[1].config["task_input"] = "{{decode.value.count}}"
    calls = []

    async def completion(model, system, prompt, temperature, limit):
        calls.append(json.loads(prompt))
        assert model == request.planner_model_id and len(calls) <= 3
        if len(calls) == 1:
            return json.dumps(ready(plan), ensure_ascii=False)
        if len(calls) == 2:
            return recipe.model_dump_json()
        patch = {"protocol": "plan_recipe_repair_v1", "base_checksum": calls[-1]["joint_contract"]["base_checksum"],
                 "alternatives": [], "operations": [
            {"op": "update_node", "node_ref": "decode", "inputs": [
                {"port": "json", "source_ref": "input", "source_port": "user_input"}]}]}
        if not partial:
            config = deepcopy(recipe.nodes[1].config)
            config["task_input"] = "{{decode.value}}"
            patch["operations"].append({"op": "update_node", "node_ref": "describe", "config": config, "inputs": None})
        return json.dumps(patch)

    service, authoring = make_service(tmp_path, completion)
    service.context_harness_enabled = True
    result = await service.generate(request, snapshot)
    assert len(calls) == 3 and result.validation["valid"] is not partial
    report = authoring.proposal_store.require(result.proposal_id).payload["meta_planner_report"]
    assert report["joint_repair"]["status"] == ("rejected" if partial else "accepted")
    assert authoring.xpert_store.list_xperts() == []
