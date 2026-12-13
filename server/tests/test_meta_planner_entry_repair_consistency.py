"""Offline entry-contract and atomic-repair counterexamples, without a Provider."""

from copy import deepcopy
import json

import pytest

from server.meta_agent.generation_diagnostics import GenerationDiagnostics
from server.meta_agent.generation_harness import prepare_generation_prompt
from server.meta_agent.generation_recipe import lower_generation_recipe, parse_generation_recipe
from server.meta_agent.joint_repair import apply_joint_repair, joint_repair_contract
from server.meta_agent.meta_planner_v2 import MetaPlannerV2Service, _validation_report
from server.meta_agent.node_adapters import workflow_node_contract_registry
from server.meta_agent.recipe_edits import apply_recipe_edits
from server.tests.test_meta_planner_generation_harness import ready
from server.tests.test_meta_planner_headless_authoring import _preflight
from server.tests.test_meta_planner_joint_semantics import make_service, versioned
from server.tests.test_meta_planner_planning_consistency import offline_only
from server.tests.test_meta_planner_task_graph_contract import _context, _plan
from server.workflow_native.schemas import NativeWorkflowDefinition
from server.workflow_native.validate import validate_workflow_graph


def entry_case(*, parallel=True, refs=("check_a", "check_b", "summary")):
    request, snapshot = _context()
    request.max_agents = 3
    request.scope.allowed_node_kinds.append("json_serialize")
    a, b, end = refs
    plan = versioned(_plan([(a, []), (b, [] if parallel else [a]), (end, [a, b])]))
    nodes = [{"ref": ref, "kind": "workflow_agent", "title": "合成审查",
              "task_ids": [ref], "inputs": None,
              "config": {"role_prompt": "根据声明的材料给出中文意见。", "task_input": text}}
             for ref, text in ((a, "{{input.value}}"),
                               (b, "{{input.value}}" if parallel else "{{input.value}}\n{{" + a + ".result}}"),
                               (end, "{{" + a + ".result}}\n{{" + b + ".result}}"))]
    steps = [{"type": "node", "node_ref": ref} for ref in refs]
    flow = [{"type": "parallel", "paths": [[steps[0]], [steps[1]]]}, steps[2]] if parallel else steps
    recipe = parse_generation_recipe({"generation_protocol_version": 1, "name": "合成输入契约验证",
        "nodes": nodes, "control_flow": flow, "final_output": {"sources": [{"node_ref": end}]}})
    return recipe, plan, request, snapshot


def entry_patch(recipe, plan, request, snapshot, *, unchanged_tail=True):
    replacements = [{"source_refs": [node.ref], "ref": node.ref, "title": node.title,
                     "task_input": node.config["task_input"].replace("{{input.value}}", "{{input.user_input}}")}
                    for node in recipe.nodes[:2]]
    operations = [{"op": "replace_agent_group", "source_refs": [node.ref for node in recipe.nodes[:2]],
                   "replacements": replacements}]
    if unchanged_tail:
        operations.extend([
            {"op": "replace_control_flow", "control_flow": recipe.model_dump(mode="json")["control_flow"]},
            {"op": "set_final_output", "final_output": recipe.final_output.model_dump(mode="json")},
        ])
    return {"protocol": "plan_recipe_repair_v1",
            "base_checksum": joint_repair_contract(plan, recipe, request, snapshot, target=None)["base_checksum"],
            "alternatives": [], "operations": operations}


def compile_pair(recipe, plan, request, snapshot):
    service = MetaPlannerV2Service(authoring_service=None, preflight=_preflight)
    return service._compile_and_validate(request=request, plan=plan, raw_blueprint=recipe.model_dump_json(),
        snapshot=snapshot, target=None, require_recipe=True)


def test_entry_alias_is_rejected_as_unknown_port_not_missing_node():
    recipe, _, request, snapshot = entry_case()
    diagnostics = GenerationDiagnostics("capability_compile")
    with pytest.raises(ValueError):
        lower_generation_recipe(recipe, request, snapshot, diagnostics=diagnostics)
    issues = diagnostics.as_dict()["issues"]
    assert len(issues) == 2
    for issue in issues:
        assert issue["code"] == "RECIPE_TEMPLATE_SOURCE_UNKNOWN"
        assert issue["template_detail"]["reason"] == "unknown_output_port"
        assert issue["template_detail"]["source_ref"] == "input"
        assert issue["template_detail"]["available_output_ports"] == ["conversation_history", "user_input"]


@pytest.mark.parametrize("parallel", [True, False])
@pytest.mark.parametrize("tail", ["flow", "final", "both"])
def test_joint_repair_judges_change_after_merging_all_operations(parallel, tail):
    recipe, plan, request, snapshot = entry_case(parallel=parallel, refs=("extract", "assess", "deliver"))
    patch = entry_patch(recipe, plan, request, snapshot)
    if tail != "both":
        patch["operations"].pop(2 if tail == "flow" else 1)
    before = recipe.model_dump(mode="json"), plan.model_dump(mode="json")
    updated_plan, updated, receipt = apply_joint_repair(plan, recipe, patch, request, snapshot, target=None)
    result = compile_pair(updated, updated_plan, request, snapshot)
    assert result[3] == [] and result[2]["valid"], result[3]
    assert receipt["status"] == "prepared"
    assert before == (recipe.model_dump(mode="json"), plan.model_dump(mode="json"))


def test_standalone_and_whole_joint_noops_remain_rejected():
    recipe, plan, request, snapshot = entry_case()
    patch = entry_patch(recipe, plan, request, snapshot)
    with pytest.raises(ValueError, match="RECIPE_REPAIR_UNCHANGED"):
        apply_recipe_edits(recipe, {"operations": patch["operations"][1:]}, request, snapshot)
    patch["operations"][0] = {"op": "replace_agent_group", "source_refs": [n.ref for n in recipe.nodes],
        "replacements": [{"source_refs": [n.ref], "ref": n.ref, "title": n.title,
                          "task_input": n.config["task_input"]} for n in recipe.nodes]}
    with pytest.raises(ValueError, match="JOINT_REPAIR_UNCHANGED"):
        apply_joint_repair(plan, recipe, patch, request, snapshot, target=None)


def test_joint_ordinary_part_still_rejects_invalid_targets_before_mutation():
    recipe, plan, request, snapshot = entry_case()
    before = recipe.model_dump(mode="json")
    patch = entry_patch(recipe, plan, request, snapshot)
    patch["operations"].append({"op": "update_node", "node_ref": "unknown", "title": "不得添加节点"})
    with pytest.raises(ValueError):
        apply_joint_repair(plan, recipe, patch, request, snapshot, target=None)
    assert recipe.model_dump(mode="json") == before


@pytest.mark.parametrize("indices", [(0,), (0, 1), (0, 2), (1, 2)])
def test_partial_identical_replacements_cannot_manufacture_a_change(indices):
    recipe, plan, request, snapshot = entry_case()
    before = recipe.model_dump(mode="json")
    patch = entry_patch(recipe, plan, request, snapshot)
    selected = [recipe.nodes[index] for index in indices]
    patch["operations"][0] = {"op": "replace_agent_group", "source_refs": [n.ref for n in selected],
        "replacements": [{"source_refs": [n.ref], "ref": n.ref, "title": n.title,
                          "task_input": n.config["task_input"]} for n in reversed(selected)]}
    with pytest.raises(ValueError, match="JOINT_REPAIR_UNCHANGED"):
        apply_joint_repair(plan, recipe, patch, request, snapshot, target=None)
    assert recipe.model_dump(mode="json") == before


@pytest.mark.asyncio
@pytest.mark.parametrize("invalid_replacement", [False, True])
async def test_real_generation_pipeline_revalidates_joint_input_repair_in_three_mock_calls(tmp_path, invalid_replacement):
    recipe, plan, request, snapshot = entry_case()
    calls = []

    async def completion(model, system, prompt, temperature, limit):
        calls.append(json.loads(prompt))
        assert model == request.planner_model_id and len(calls) <= 3
        if len(calls) == 1:
            return json.dumps(ready(plan), ensure_ascii=False)
        if len(calls) == 2:
            return recipe.model_dump_json()
        patch = entry_patch(recipe, plan, request, snapshot)
        patch["base_checksum"] = calls[-1]["joint_contract"]["base_checksum"]
        if invalid_replacement:
            patch["operations"][0]["replacements"][0]["task_input"] = "{{unknown.result}}"
        return json.dumps(patch, ensure_ascii=False)

    service, authoring = make_service(tmp_path, completion)
    service.context_harness_enabled = True
    result = await service.generate(request, snapshot)
    proposal = authoring.proposal_store.require(result.proposal_id)
    report = proposal.payload["meta_planner_report"]
    assert len(calls) == 3
    assert result.validation["valid"] is not invalid_replacement, result.validation
    assert report["joint_repair"]["status"] == ("rejected" if invalid_replacement else "accepted")
    assert proposal.status == "pending" and proposal.revision == 1
    assert authoring.xpert_store.list_xperts() == []
    assert len(report["generation_evidence"]["calls"]) == 3
    if invalid_replacement:
        assert any(issue["code"] == "RECIPE_TEMPLATE_SOURCE_UNKNOWN"
                   for diagnostic in report["generation_diagnostics"] for issue in diagnostic["issues"])


@pytest.mark.parametrize("stage", ["recipe", "recipe_repair", "edits", "joint"])
@pytest.mark.parametrize("harness", [False, True])
def test_entry_contract_survives_every_prompt_projection(stage, harness):
    recipe, plan, request, snapshot = entry_case()
    observer = GenerationDiagnostics("capability_compile")
    with pytest.raises(ValueError):
        lower_generation_recipe(recipe, request, snapshot, diagnostics=observer)
    if stage == "recipe":
        prompt = MetaPlannerV2Service._recipe_prompt(request, plan, snapshot, None)
    else:
        method = {"recipe_repair": "_recipe_repair_prompt", "edits": "_recipe_edit_prompt",
                  "joint": "_joint_repair_prompt"}[stage]
        prompt = getattr(MetaPlannerV2Service, method)(request, plan, snapshot, None,
            recipe=recipe, issues=[], recipe_diagnostics=observer.as_dict())
    if harness:
        _, prompt = prepare_generation_prompt("capability_compile", "", prompt, request, snapshot)
    payload = json.loads(prompt)
    contract = payload["workflow_input_contract"]
    assert contract["source_ref"] == "input" and contract["compiler_managed"] is True
    assert contract["declare_node"] is False
    ports = {p.name: p.value_schema.model_dump(mode="json", exclude_defaults=True)
             for p in workflow_node_contract_registry.require("input").ports if p.direction == "output"}
    assert {p["port"]: p["type"] for p in contract["outputs"]} == ports
    assert all(p["template"] == "{{input." + p["port"] + "}}" for p in contract["outputs"])
    assert "input" not in payload["node_contracts"]  # Not a model-created executable node.
    if stage != "recipe":
        source_errors = [item for item in payload["repair_focus"]["issues"]
                         if item["code"] == "RECIPE_TEMPLATE_SOURCE_UNKNOWN"]
        assert len(source_errors) == 2
        assert all(item["template_detail"]["available_output_ports"] == sorted(ports) for item in source_errors)


@pytest.mark.parametrize("port", ["user_input", "conversation_history"])
@pytest.mark.parametrize("explicit", [False, True])
def test_projected_entry_ports_match_lowering_and_full_validation(port, explicit):
    recipe, plan, request, snapshot = entry_case()
    for node in recipe.nodes[:2]:
        node.config["task_input"] = "{{input." + port + "}}"
        if explicit:
            from server.meta_agent.generation_recipe import RecipeInput
            node.inputs = [RecipeInput(port="task", source_ref="input", source_port=port)]
    result = compile_pair(recipe, plan, request, snapshot)
    # Legacy explicit task inputs do not silently coerce arrays to text.
    if explicit and port == "conversation_history":
        assert result[3] and not result[2]["valid"]
    else:
        assert result[3] == [] and result[2]["valid"], result[3]
        intent = result[0]
        assert all(node.ref != "input" for node in intent.nodes)
        bindings = [binding for node in intent.nodes for binding in node.inputs if binding.source_ref == "input"]
        assert len(bindings) == 2 and all(binding.source_port == port for binding in bindings)


@pytest.mark.parametrize("reference", ["input.value", "input.result", "input.text", "input.selected_file_asset_id", "unknown.user_input", "input.user_input.field"])
def test_entry_contract_does_not_enable_aliases_attachments_or_property_paths(reference):
    recipe, _, request, snapshot = entry_case()
    for node in recipe.nodes[:2]:
        node.config["task_input"] = "{{" + reference + "}}"
    with pytest.raises(ValueError):
        lower_generation_recipe(recipe, request, snapshot)


def test_history_conversion_still_needs_serializer_authorization():
    recipe, _, request, snapshot = entry_case()
    request.scope.allowed_node_kinds.remove("json_serialize")
    for node in recipe.nodes[:2]:
        node.config["task_input"] = "{{input.conversation_history}}"
    with pytest.raises(ValueError, match="json_serialize"):
        lower_generation_recipe(recipe, request, snapshot)


def test_history_validation_is_scoped_to_xpert_and_rejects_unknown_inputs():
    recipe, plan, request, snapshot = entry_case()
    for node in recipe.nodes[:2]:
        node.config["task_input"] = "{{input.conversation_history}}"
    _, candidate, validation, issues, *_ = compile_pair(recipe, plan, request, snapshot)
    assert validation["valid"] and not issues, issues
    workflow = NativeWorkflowDefinition.model_validate(candidate["draft"]["workflow"])
    standalone = validate_workflow_graph(workflow)
    assert not standalone.valid
    assert any("conversation_history" in issue.message for issue in standalone.issues)
    tampered = deepcopy(candidate)
    serializer = next(node for node in tampered["draft"]["workflow"]["nodes"]
                      if node["data"].get("kind") == "json_serialize")
    serializer["data"]["inputVariable"] = "untrusted_history"
    rejected = _validation_report(tampered, target=None, preflight=_preflight)
    assert all(not stage["valid"] for stage in rejected["stages"])


def test_history_runtime_input_cannot_be_forged_by_a_node_output():
    recipe, plan, request, snapshot = entry_case()
    for node in recipe.nodes[:2]:
        node.config["task_input"] = "{{input.user_input}}"
    _, candidate, validation, issues, *_ = compile_pair(recipe, plan, request, snapshot)
    assert validation["valid"] and not issues, issues
    agent = next(node for node in candidate["draft"]["workflow"]["nodes"]
                 if node["data"].get("kind") == "workflow_agent")
    agent["data"]["outputVariable"] = "conversation_history"
    rejected = _validation_report(candidate, target=None, preflight=_preflight)
    assert not rejected["valid"]
    assert all(any(issue["code"] == "runtime_input_variable_producer_conflict"
                   for issue in stage["issues"]) for stage in rejected["stages"])
