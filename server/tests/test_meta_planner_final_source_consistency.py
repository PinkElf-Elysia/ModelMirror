"""Offline final-source contract counterexamples; no historical text or Provider."""

import json

import pytest

from server.meta_agent.generation_diagnostics import GenerationDiagnostics
from server.meta_agent.generation_harness import prepare_generation_prompt
from server.meta_agent.generation_recipe import lower_generation_recipe, parse_generation_recipe
from server.meta_agent.graph_ir_v3 import resolve_graph_intent
from server.meta_agent.meta_planner_v2 import MetaPlannerV2Service, validate_blueprint_authorization
from server.tests.test_meta_planner_entry_repair_consistency import compile_pair
from server.tests.test_meta_planner_generation_harness import ready
from server.tests.test_meta_planner_joint_semantics import make_service, versioned
from server.tests.test_meta_planner_planning_consistency import offline_only
from server.tests.test_meta_planner_task_graph_contract import _context, _plan


def final_case(*, bad_template=True, helper_final=True, refs=("extract", "deliver", "encode")):
    request, snapshot = _context()
    request.scope.allowed_node_kinds.append("json_serialize")
    first, final, helper = refs
    plan = versioned(_plan([(first, []), (final, [first])]))
    recipe = parse_generation_recipe({
        "generation_protocol_version": 1, "name": "合成终点契约核对",
        "nodes": [
            {"ref": first, "kind": "workflow_agent", "title": "提取", "task_ids": [first], "inputs": None,
             "config": {"role_prompt": "依据合成输入提取信息。", "task_input": "{{input.user_input}}"}},
            {"ref": final, "kind": "workflow_agent", "title": "交付", "task_ids": [final], "inputs": None,
             "config": {"role_prompt": "依据输入形成最终交付。", "task_input": "{{unbound_value}}" if bad_template else "{{" + helper + ".json}}"}},
            {"ref": helper, "kind": "json_serialize", "title": "格式转换", "task_ids": [],
             "inputs": [{"port": "value", "source_ref": first, "source_port": "result"}], "config": {"format": "pretty"}},
        ],
        "control_flow": [{"type": "node", "node_ref": ref} for ref in (first, helper, final)],
        "final_output": {"sources": [{"node_ref": helper if helper_final else final, "port": "json" if helper_final else "result"}]},
    })
    return recipe, plan, request, snapshot


def diagnose(recipe, request, snapshot):
    observer = GenerationDiagnostics("capability_compile")
    observer.enter("recipe_lowering")
    with pytest.raises(ValueError) as caught:
        lower_generation_recipe(recipe, request, snapshot, diagnostics=observer)
    observer.exception(caught.value)
    return observer.as_dict()


@pytest.mark.parametrize("refs", [("extract", "deliver", "encode"), ("read_note", "conclude", "format_note")])
def test_first_diagnostic_collects_final_source_failure_without_claiming_path_proof(refs):
    recipe, _, request, snapshot = final_case(refs=refs)
    before = recipe.model_dump_json()
    report = diagnose(recipe, request, snapshot)
    assert {item["code"] for item in report["issues"]} >= {
        "RECIPE_TEMPLATE_REFERENCE_INVALID", "RECIPE_FINAL_SOURCE_FORBIDDEN"}
    final = next(item for item in report["issues"] if item["code"] == "RECIPE_FINAL_SOURCE_FORBIDDEN")
    assert final["location"] == ["final_output", "sources", 0, "node_ref"]
    assert final["node_ref"] == refs[2]
    assert final["recipe_detail"]["source_kind"] == "json_serialize"
    states = {item["id"]: item for item in report["planning_consistency"]["checks"]}
    assert states["final_sources"]["status"] == "failed"
    assert states["control.terminal_coverage"]["status"] == "blocked"
    assert states["task_requirements_per_path"]["status"] == "blocked"
    assert report["recipe_preflight"]["path_proof_status"] == "blocked"
    assert recipe.model_dump_json() == before


@pytest.mark.parametrize("source,port,code", [
    ("encode", "json", "RECIPE_FINAL_SOURCE_FORBIDDEN"),
    ("input", "user_input", "RECIPE_FINAL_SOURCE_UNKNOWN"),
    ("not_declared", "result", "RECIPE_FINAL_SOURCE_UNKNOWN"),
    ("deliver", "json", "RECIPE_FINAL_PORT_UNKNOWN"),
])
def test_recipe_lowering_rejects_invalid_final_sources_even_without_an_observer(source, port, code):
    recipe, _, request, snapshot = final_case(bad_template=False)
    recipe.final_output.sources[0].node_ref = source
    recipe.final_output.sources[0].port = port
    with pytest.raises(ValueError) as caught:
        lower_generation_recipe(recipe, request, snapshot)
    assert getattr(caught.value, "code", None) == code
    assert code in {item["code"] for item in diagnose(recipe, request, snapshot)["issues"]}


def test_final_source_pass_is_local_not_a_terminal_delivery_proof():
    recipe, _, request, snapshot = final_case(helper_final=False)
    report = diagnose(recipe, request, snapshot)
    states = {item["id"]: item for item in report["planning_consistency"]["checks"]}
    assert states["final_sources"]["status"] == "passed"
    assert states["control.terminal_coverage"]["status"] == "blocked"
    assert states["task_requirements_per_path"]["status"] == "blocked"


def test_final_source_diagnostics_do_not_disclose_private_refs_or_prompt_text():
    recipe, _, request, snapshot = final_case()
    recipe.final_output.sources[0].node_ref = "secret_unknown"
    recipe.nodes[1].config["task_input"] = "PRIVATE_PROMPT_CANARY {{unbound_value}}"
    encoded = json.dumps(diagnose(recipe, request, snapshot))
    assert "secret_unknown" not in encoded and "PRIVATE_PROMPT_CANARY" not in encoded


@pytest.mark.parametrize("stage", ["recipe", "recipe_repair", "edits", "joint"])
@pytest.mark.parametrize("harness", [False, True])
def test_final_contract_survives_all_prompt_projections(stage, harness):
    from server.meta_agent.graph_ir_v3 import graph_final_output_contract

    recipe, plan, request, snapshot = final_case()
    if stage == "recipe":
        prompt = MetaPlannerV2Service._recipe_prompt(request, plan, snapshot, None)
    else:
        method = {"recipe_repair": "_recipe_repair_prompt", "edits": "_recipe_edit_prompt", "joint": "_joint_repair_prompt"}[stage]
        prompt = getattr(MetaPlannerV2Service, method)(request, plan, snapshot, None,
            recipe=recipe, issues=[], recipe_diagnostics={})
    if harness:
        _, prompt = prepare_generation_prompt("capability_compile", "", prompt, request, snapshot)
    payload = json.loads(prompt)
    assert payload["final_output_contract"] == graph_final_output_contract()
    assert payload["required_schema"]["$defs"]["RecipeFinalOutput"]["x-final-output-contract"] == graph_final_output_contract()
    if stage != "recipe":
        assert any(item["code"] == "RECIPE_FINAL_SOURCE_FORBIDDEN" for item in payload["repair_focus"]["issues"])
        assert payload["repair_focus"]["path_proof_status"] == "blocked"


@pytest.mark.parametrize("repair_final", [False, True])
@pytest.mark.asyncio
async def test_three_mock_calls_revalidate_atomic_template_and_final_repair(tmp_path, repair_final):
    recipe, plan, request, snapshot = final_case()
    calls = []

    async def completion(model, system, prompt, temperature, limit):
        calls.append(json.loads(prompt))
        assert model == request.planner_model_id and len(calls) <= 3
        if len(calls) == 1:
            return json.dumps(ready(plan), ensure_ascii=False)
        if len(calls) == 2:
            return recipe.model_dump_json()
        assert any(item["code"] == "RECIPE_FINAL_SOURCE_FORBIDDEN" for item in calls[-1]["repair_focus"]["issues"])
        config = {**recipe.nodes[1].config, "task_input": "{{encode.json}}"}
        operations = [{"op": "update_node", "node_ref": "deliver", "config": config}]
        if repair_final:
            operations.append({"op": "set_final_output", "final_output": {"sources": [{"node_ref": "deliver", "port": "result"}]}})
        return json.dumps({"protocol": "plan_recipe_repair_v1", "base_checksum": calls[-1]["joint_contract"]["base_checksum"],
                           "alternatives": [], "operations": operations})

    service, authoring = make_service(tmp_path, completion)
    service.context_harness_enabled = True
    result = await service.generate(request, snapshot)
    proposal = authoring.proposal_store.require(result.proposal_id)
    report = proposal.payload["meta_planner_report"]
    assert len(calls) == 3
    assert result.validation["valid"] is repair_final, result.validation
    assert report["joint_repair"]["status"] == ("accepted" if repair_final else "rejected")
    assert proposal.status == "pending" and proposal.revision == 1
    assert authoring.xpert_store.list_xperts() == []
    assert len(report["generation_evidence"]["calls"]) == 3


def test_declared_fake_agent_port_cannot_override_the_adapter_contract():
    recipe, plan, request, snapshot = final_case(bad_template=False, helper_final=False)
    graph = lower_generation_recipe(recipe, request, snapshot)
    graph.nodes[1].outputs[0].port = "forged"
    graph.final_output.sources[0].port = "forged"
    assert validate_blueprint_authorization(request, plan, graph, snapshot)
    with pytest.raises(ValueError):
        resolve_graph_intent(graph, snapshot, default_agent_model_id=request.default_agent_model_id)


def test_valid_final_still_requires_path_coverage():
    recipe, plan, request, snapshot = final_case(bad_template=False, helper_final=False)
    recipe.final_output.sources[0].node_ref = "extract"
    result = compile_pair(recipe, plan, request, snapshot)
    assert not result[2]["valid"]
    assert any("must not have outgoing edges" in issue for issue in result[3])
    assert any("TASK_SEMANTIC_PROOF_BLOCKED" in issue for issue in result[3])


def test_valid_final_still_requires_terminal_task_responsibility():
    recipe, plan, request, snapshot = final_case(bad_template=False, helper_final=False)
    recipe.nodes[1].task_ids = ["extract"]
    result = compile_pair(recipe, plan, request, snapshot)
    assert not result[2]["valid"]
    assert any("TASK_TERMINAL_NOT_DELIVERED" in issue for issue in result[3]), result[3]


def test_legal_mutually_exclusive_agent_finals_remain_valid():
    from server.tests.meta_planner_recipe_fixtures import from_intent, step
    from server.tests.test_meta_planner_control_flow import _branch_intent

    request, snapshot = _context()
    graph = _branch_intent()
    plan = versioned(_plan([("answer", [])]))
    for node in graph.nodes:
        if node.kind == "workflow_agent":
            node.task_ids = ["answer"]
    recipe = parse_generation_recipe(from_intent(graph, [step("router", {
        "matched": [step("approved")], "unmatched": [step("rejected")],
    })]))
    result = compile_pair(recipe, plan, request, snapshot)
    assert result[2]["valid"] and not result[3], result[3]


@pytest.mark.parametrize("kind", ["json_serialize", "json_deserialize", "variable_aggregator", "condition",
                                 "multi_route", "terminate_error", "data_table_insert", "data_table_query", "vision_understanding"])
def test_all_helper_categories_remain_ineligible_even_with_a_result_port(kind):
    from server.meta_agent.graph_ir_v3 import graph_final_source_issues

    recipe, _, request, snapshot = final_case(bad_template=False, helper_final=False)
    graph = lower_generation_recipe(recipe, request, snapshot)
    # Local identity test only: this does not authorize or instantiate a resource.
    graph.nodes[1].kind = kind
    issues = graph_final_source_issues(graph.nodes, graph.final_output)
    assert [item["code"] for item in issues] == ["FINAL_SOURCE_FORBIDDEN"]


def test_duplicate_identity_cannot_become_a_valid_final_source():
    from server.meta_agent.graph_ir_v3 import graph_final_source_issues

    recipe, _, request, snapshot = final_case(bad_template=False, helper_final=False)
    graph = lower_generation_recipe(recipe, request, snapshot)
    graph.nodes.append(graph.nodes[1].model_copy(deep=True))
    assert [item["code"] for item in graph_final_source_issues(graph.nodes, graph.final_output)] == ["FINAL_SOURCE_AMBIGUOUS"]
