"""Synthetic causal controls; no historical payloads or live Provider access."""

from copy import deepcopy
import json

import httpx
import pytest

from server.meta_agent.generation_diagnostics import GenerationDiagnostics
from server.meta_agent.generation_recipe import parse_generation_recipe
from server.meta_agent.meta_planner_v2 import MetaPlannerV2Service, validate_blueprint_authorization, validate_task_plan
from server.meta_agent.recipe_edits import apply_recipe_edits
from server.meta_agent.schemas import (
    GraphIntentControlEdgeV3, GraphIntentFinalOutputSourceV3, MetaPlannerIRMiddlewareBinding,
)
from server.tests.meta_planner_recipe_fixtures import from_intent, step
from server.tests.test_meta_planner_control_flow import _agent, _branch_intent, _input, _merge_intent, _route_error_intent
from server.tests.test_meta_planner_task_graph_contract import _context, _plan
from server.tests.test_meta_planner_write_generation_failures import _forbid_records


@pytest.fixture(autouse=True)
def offline_only(monkeypatch):
    _forbid_records(monkeypatch)

    def forbidden(*args, **kwargs):
        pytest.fail("一致性测试禁止 Provider、HTTP 和业务记录访问")

    monkeypatch.setattr(httpx.Client, "send", forbidden)
    monkeypatch.setattr(httpx.AsyncClient, "send", forbidden)


def observe(graph, plan=None, limit=5):
    request, snapshot = _context()
    request.max_agents = limit
    request.scope.allowed_node_kinds += ["json_deserialize", "json_serialize", "data_merge"]
    plan = plan or _plan([("answer", [])])
    frozen = graph.model_dump(mode="json"), plan.model_dump(mode="json")
    expected = validate_blueprint_authorization(request, plan, graph, snapshot)
    observer = GenerationDiagnostics("capability_compile")
    observer.enter("authorization")
    observer.bind_graph(graph)
    actual = validate_blueprint_authorization(request, plan, graph, snapshot, diagnostics=observer)
    assert actual == expected
    assert frozen == (graph.model_dump(mode="json"), plan.model_dump(mode="json"))
    return observer, actual, request, snapshot, plan


def checks(report):
    return {item["id"]: item for item in report["checks"]}


def common_consumer():
    graph = _branch_intent()
    graph.nodes[1].task_ids = ["accepted"]
    graph.nodes[2].task_ids = ["rejected"]
    final = _agent("answer", variable="answer_result")
    final.inputs = [_input("task", "approved_result", "approved"), _input("task_2", "rejected_result", "rejected")]
    final.config["task_input"] = "{{approved_result}} / {{rejected_result}}"
    graph.nodes.append(final)
    graph.control_edges += [GraphIntentControlEdgeV3(source_ref=ref, target_ref="answer") for ref in ("approved", "rejected")]
    graph.final_output.sources = [GraphIntentFinalOutputSourceV3(node_ref="answer")]
    plan = _plan([("accepted", []), ("rejected", []), ("answer", ["accepted", "rejected"])])
    return graph, plan


def serial_graph():
    graph = _branch_intent()
    graph.nodes = [_agent("extract", variable="extracted"), _agent("answer", variable="result", source_ref="extract", source_port="result", input_variable="extracted")]
    graph.nodes[0].task_ids = ["extract"]
    graph.control_edges = [GraphIntentControlEdgeV3(source_ref="extract", target_ref="answer")]
    graph.final_output.sources = [GraphIntentFinalOutputSourceV3(node_ref="answer")]
    return graph


@pytest.mark.parametrize("factory,entries", [
    (serial_graph, [("extract", []), ("answer", ["extract"])]),
    (_merge_intent, [("answer", [])]),
    (_branch_intent, [("answer", [])]),
    (_route_error_intent, [("answer", [])]),
])
def test_valid_controls_keep_existing_verdict_and_honest_proof_boundary(factory, entries):
    observer, issues, *_ = observe(factory(), _plan(entries))
    assert issues == []
    report = observer.as_dict()["planning_consistency"]
    states = checks(report)
    for name in ("task_topology", "task_coverage", "dependency_reachability", "agent_limit", "final_sources", "control.data_availability", "control.terminal_coverage"):
        assert states[name]["status"] == "passed"
    assert states["task_requirements_per_path"] == {"id": "task_requirements_per_path", "status": "blocked", "blocked_by": "semantic_contract_not_available"}
    assert report["authority"] == "diagnostic_only"
    assert report["path_counterexamples"] == []


def test_common_consumer_exposes_proven_path_not_an_invented_plan_proof():
    graph, plan = common_consumer()
    observer, issues, *_ = observe(graph, plan)
    assert issues
    report = observer.as_dict()["planning_consistency"]
    states = checks(report)
    assert states["task_topology"]["status"] == "passed"
    assert states["dependency_reachability"]["status"] == "passed"
    assert states["control.data_availability"]["status"] == "failed"
    assert states["task_requirements_per_path"]["status"] == "blocked"
    witnesses = report["path_counterexamples"]
    assert {item["source_ref"] for item in witnesses} == {"approved", "rejected"}
    assert all(item["node_ref"] == "answer" and item["task_ids"] == ["answer"] for item in witnesses)
    assert all(item["counterexample"]["target_reached"] and not item["counterexample"]["source_reached"] for item in witnesses)
    assert all(item["evidence"] == "proven_counterexample" for item in witnesses)


@pytest.mark.parametrize("phantom", [False, True])
def test_task_conflict_is_located_without_parsing_error_text(phantom):
    graph = _branch_intent()
    graph.nodes[1].task_ids, graph.nodes[2].task_ids = ["accepted"], ["rejected"]
    plan = _plan([("accepted", []), ("rejected", [] if phantom else ["accepted"])])
    if phantom:
        plan = _plan([("accepted", []), ("rejected", []), ("missing_final", ["accepted", "rejected"])])
    observer, issues, *_ = observe(graph, plan)
    assert issues
    report = observer.as_dict()["planning_consistency"]
    if phantom:
        assert checks(report)["task_coverage"]["missing_task_ids"] == ["missing_final"]
    else:
        missing = checks(report)["dependency_reachability"]["relationships"]
        assert missing == [{"task_id": "rejected", "dependency_id": "accepted", "represented": False}]


def compile_recipe(raw, plan, request, snapshot):
    observer = GenerationDiagnostics("capability_compile")
    service = MetaPlannerV2Service(authoring_service=None, preflight=lambda candidate: ([], candidate.draft.workflow, []))
    result = service._compile_and_validate(request=request, plan=plan, raw_blueprint=json.dumps(raw), snapshot=snapshot, target=None, diagnostics=observer, require_recipe=True)
    return observer, result


def test_clones_over_budget_and_omitted_original_do_not_fake_later_passes():
    request, snapshot = _context()
    graph = _branch_intent()
    raw = from_intent(graph, [step("router", {"matched": [step("approved")], "unmatched": [step("rejected")]})])
    base = parse_generation_recipe(raw)
    edited = apply_recipe_edits(base, {"operations": [
        {"op": "clone_agent", "source_ref": "approved", "ref": "copy", "title": "合成备选", "task_input": "合成输入"},
        {"op": "replace_control_flow", "control_flow": [step("router", {"matched": [step("copy")], "unmatched": [step("rejected")]})]},
    ]}, request, snapshot)
    observer, result = compile_recipe(edited.model_dump(mode="json"), _plan([("answer", [])]), request, snapshot)
    assert result[3] and any(item["code"] == "RECIPE_OMITTED_NODE" for item in observer.as_dict()["issues"])
    report = observer.as_dict()["planning_consistency"]
    assert checks(report)["agent_limit"]["status"] == "failed"
    assert checks(report)["agent_limit"]["observed_count"] == 3
    assert checks(report)["agent_limit"]["basis"] == "parsed_recipe"
    # Declared source identity is local; it does not prove execution or delivery.
    assert checks(report)["final_sources"]["status"] == "passed"
    assert checks(report)["final_sources"]["invalid_node_refs"] == []
    assert not result[2]["valid"]
    for name in ("task_coverage", "dependency_reachability", "control.data_availability", "control.terminal_coverage", "task_requirements_per_path"):
        assert checks(report)[name]["status"] == "blocked"
    assert base.model_dump(mode="json") == parse_generation_recipe(raw).model_dump(mode="json")


def test_final_and_middleware_targets_preserve_separate_failures():
    graph = _merge_intent()
    graph.final_output.sources = [GraphIntentFinalOutputSourceV3(node_ref="encode", port="json")]
    graph.middleware = [MetaPlannerIRMiddlewareBinding(target_ref="merge", middleware_id="context_compression")]
    observer, issues, *_ = observe(graph)
    assert issues
    states = checks(observer.as_dict()["planning_consistency"])
    assert states["final_sources"]["status"] == states["middleware_targets"]["status"] == "failed"
    assert states["final_sources"]["invalid_node_refs"] == ["encode"]
    assert states["middleware_targets"]["invalid_node_refs"] == ["merge"]


def test_repair_uses_identical_common_facts_and_does_not_repair_fixed_plan():
    graph, plan = common_consumer()
    request, snapshot = _context()
    request.max_agents = 4
    raw = from_intent(graph, [step("router", {"matched": [step("approved")], "unmatched": [step("rejected")]}), step("answer")])
    recipe = parse_generation_recipe(raw)
    observer, result = compile_recipe(raw, plan, request, snapshot)
    assert result[3]
    original = recipe.model_dump(mode="json"), plan.model_dump(mode="json")
    prompt = json.loads(MetaPlannerV2Service._recipe_edit_prompt(request, plan, snapshot, None, recipe=recipe, issues=result[3], recipe_diagnostics=observer.as_dict()))
    assert prompt["planning_consistency"] == observer.as_dict()["planning_consistency"]
    assert original == (recipe.model_dump(mode="json"), plan.model_dump(mode="json"))
    assert "task_ids" not in prompt["edit_contract"].get("update_node_fields", [])


def test_unparsed_candidate_has_no_invented_graph_and_is_detached():
    observer = GenerationDiagnostics("capability_compile")
    observer.enter("intent_parse")
    observer.exception(ValueError("PRIVATE_PROMPT_CANARY"))
    first = observer.as_dict()["planning_consistency"]
    assert all(item["status"] == "blocked" for item in first["checks"])
    first["checks"][0]["status"] = "passed"
    assert all(item["status"] == "blocked" for item in observer.as_dict()["planning_consistency"]["checks"])
    assert "PRIVATE_PROMPT_CANARY" not in json.dumps(observer.as_dict())


@pytest.mark.parametrize("entries", [
    [("a", []), ("b", [])], [("a", ["b"]), ("b", ["a"])], [("a", ["unknown"])],
])
def test_plan_validator_and_plan_repair_project_identical_facts(entries):
    request, snapshot = _context()
    plan = _plan(entries)
    observer = GenerationDiagnostics("task_plan")
    issues = validate_task_plan(plan, max_agents=2, diagnostics=observer)
    assert issues
    prompt = json.loads(MetaPlannerV2Service._plan_repair_prompt(request, snapshot, plan.model_dump_json(), issues))
    assert prompt["planning_consistency"] == observer.as_dict()["planning_consistency"]
    assert checks(prompt["planning_consistency"])["task_topology"]["status"] == "failed"


def test_split_graph_is_not_mistaken_for_proof_of_simultaneous_plan_dependencies():
    graph, plan = common_consumer()
    graph.nodes[-1].inputs = [_input("task", "approved_result", "approved")]
    graph.nodes[-1].config["task_input"] = "{{approved_result}}"
    graph.nodes.append(_agent("other_answer", variable="other_result", source_ref="rejected", source_port="result", input_variable="rejected_result"))
    graph.control_edges[-1].target_ref = "other_answer"
    graph.final_output.sources.append(GraphIntentFinalOutputSourceV3(node_ref="other_answer"))
    observer, issues, *_ = observe(graph, plan)
    assert issues == []
    states = checks(observer.as_dict()["planning_consistency"])
    assert states["control.data_availability"]["status"] == "passed"
    assert states["dependency_reachability"]["status"] == "passed"
    assert states["task_requirements_per_path"]["status"] == "blocked"


def test_invalid_control_structure_does_not_claim_dependency_proof():
    graph = serial_graph()
    graph.control_edges.append(GraphIntentControlEdgeV3(source_ref="answer", target_ref="extract"))
    observer, issues, *_ = observe(graph, _plan([("extract", []), ("answer", ["extract"])]))
    assert issues
    states = checks(observer.as_dict()["planning_consistency"])
    assert states["control.structure"]["status"] == "failed"
    assert states["dependency_reachability"]["status"] == "blocked"
    assert states["control.data_availability"]["status"] == "blocked"


def test_failed_edit_keeps_unrechecked_proofs_blocked_and_base_unchanged():
    graph, plan = common_consumer()
    request, snapshot = _context()
    request.max_agents = 4
    raw = from_intent(graph, [step("router", {"matched": [step("approved")], "unmatched": [step("rejected")]}), step("answer")])
    base = parse_generation_recipe(raw)
    original = deepcopy(base.model_dump(mode="json"))
    before, _ = compile_recipe(raw, plan, request, snapshot)
    after = GenerationDiagnostics("recipe_edits_v1")
    after.parsed_recipe = base
    after.enter("patch_apply")
    with pytest.raises(ValueError) as failure:
        apply_recipe_edits(base, {"operations": [
            {"op": "update_node", "node_ref": "unknown", "title": "不应应用"},
        ]}, request, snapshot)
    after.exception(failure.value)
    after.compare_recipe_repair(before)
    report = after.as_dict()
    assert report["issues"][0]["code"] == "RECIPE_EDIT_UNKNOWN_NODE"
    assert report["recipe_repair_progress"]["assessment"] == "not_rechecked"
    assert all(item["status"] == "blocked" for item in report["planning_consistency"]["checks"])
    assert base.model_dump(mode="json") == original


def test_common_projection_redacts_content_sensitive_refs_and_witness_values():
    graph = _branch_intent()
    graph.nodes[1].ref = "ghp_PRIVATE_CANARY"
    graph.nodes[2].ref = "credential_PRIVATE_CANARY"
    graph.nodes[0].config["value"] = "PRIVATE_BUSINESS_CANARY"
    for node in graph.nodes:
        node.title = "PRIVATE_TITLE_CANARY"
        node.task_ids = ["secret_task"] if node.kind == "workflow_agent" else []
    plan = _plan([("secret_task", [])])
    plan.summary = plan.tasks[0].objective = "PRIVATE_OBJECTIVE_CANARY"
    observer, _, *_ = observe(graph, plan)
    encoded = json.dumps(observer.as_dict()["planning_consistency"])
    assert "PRIVATE" not in encoded and "secret_task" not in encoded
    assert len(encoded) < 16_384


def test_counterexamples_are_bounded_and_invalid_domains_are_not_proven():
    from server.meta_agent.planning_consistency import MAX_COUNTEREXAMPLES

    observer, _, *_ = observe(_branch_intent())
    error = {"code": "DATA_PATH_NOT_GUARANTEED", "node_ref": "approved", "source_ref": "rejected",
             "counterexample": {"choices": {"router": "matched"}, "source_reached": False,
                                "target_reached": True, "private_input": "PRIVATE_CANARY"}}
    observer.bind_control_proof([{"id": "predicate_domains", "status": "failed"}], [error] * 100)
    report = observer.as_dict()["planning_consistency"]
    assert len(report["path_counterexamples"]) == MAX_COUNTEREXAMPLES
    assert checks(report)["control.data_availability"]["status"] == "blocked"
    assert report["omitted_counterexample_count"] == 100 - MAX_COUNTEREXAMPLES
    assert all(item["evidence"] == "blocked" for item in report["path_counterexamples"])
    assert "PRIVATE_CANARY" not in json.dumps(report)
    assert len(json.dumps(report)) < 16_384


@pytest.mark.asyncio
async def test_call_failure_stops_without_semantic_candidate_or_retry():
    request, snapshot = _context()
    calls = []

    async def unavailable(*args):
        calls.append(1)
        raise RuntimeError("SYNTHETIC_ROUTE_UNAVAILABLE")

    service = MetaPlannerV2Service(authoring_service=None, preflight=None, completion=unavailable)
    with pytest.raises(RuntimeError, match="SYNTHETIC_ROUTE_UNAVAILABLE"):
        await service.generate(request, snapshot)
    assert calls == [1]
