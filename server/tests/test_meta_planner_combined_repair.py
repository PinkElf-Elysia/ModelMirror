"""Offline combined plan/grammar failures, never a real Provider or holdout run."""
from copy import deepcopy
import json

import pytest
from jsonschema import Draft202012Validator

from server.meta_agent import generation_recipe, joint_repair
from server.meta_agent.generation_diagnostics import GenerationDiagnostics
from server.meta_agent.meta_planner_v2 import MetaPlannerV2Service
from server.tests.test_meta_planner_dependency_evidence import audit_case, parse, sample_recipe
from server.tests.test_meta_planner_headless_authoring import _preflight
from server.tests.test_meta_planner_joint_semantics import make_service
from server.tests.test_meta_planner_planning_consistency import offline_only
from server.tests.test_meta_planner_rejoin_consistency import case


def combined(variant="condition"):
    if variant == "shared_task":
        request, snapshot, decision = audit_case()
        # Preserve the complete arm map. Two distinct responsibilities implemented
        # together are a contradiction only the Recipe/scenario proof can expose.
        origin = deepcopy(decision["plan"]["tasks"][0])
        origin.update(task_id="origin", title="核对出处", objective="核对稿件出处")
        decision["plan"]["tasks"].insert(1, origin)
        consumer = decision["plan"]["tasks"][-1]
        consumer["depends_on"].append("origin")
        consumer["result_inputs"].append("origin")
        plan = parse(request, decision)
        valid = sample_recipe()
        next(node for node in valid["nodes"] if node["ref"] == "dates")["task_ids"].append("origin")
        valid["nodes"] = [node for node in valid["nodes"] if node["ref"] != "select_note"]
        valid["control_flow"][-1] = {"type": "rejoin", "router_ref": "select",
                                     "branches": valid["control_flow"][-1]["branches"]}
    else:
        request, snapshot, plan, _, valid, decision = case(variant)
    wrong = deepcopy(decision)
    if variant == "shared_task":
        wrong["plan"]["generation_semantics"]["alternatives"] = [
            {"task_id": "publish_note", "dependencies": ["date", "origin"]}]
    else:
        wrong["plan"]["generation_semantics"]["alternatives"][0]["dependencies"].append("date")
    broken = deepcopy(valid)
    broken["control_flow"] = [{"type": "parallel", "paths": [broken["control_flow"]]}]
    return request, snapshot, plan, valid, wrong, broken


@pytest.mark.parametrize("variant", ["condition", "multi_route", "reordered", "shared_task"])
def test_advertised_flow_grammar_rejects_nested_and_repeated_rejoin(variant):
    request, snapshot, _, valid, _, broken = combined(variant)
    schema = generation_recipe.recipe_schema(request, snapshot)
    assert Draft202012Validator(schema).is_valid(valid)
    broken["control_flow"][0]["paths"].append([{"type": "node", "node_ref": "dates"}])
    assert not Draft202012Validator(schema).is_valid(broken)
    repeated = deepcopy(valid)
    repeated["control_flow"].append(deepcopy(valid["control_flow"][-1]))
    assert not Draft202012Validator(schema).is_valid(repeated)


def test_syntax_is_retained_before_semantic_expansion():
    request, snapshot, plan, valid, _, broken = combined()
    broken["control_flow"][0]["paths"].append([{"type": "node", "node_ref": "dates"}])
    syntax = generation_recipe.parse_recipe_syntax(broken)
    assert syntax.model_dump(mode="json")["control_flow"][0]["paths"][0][-1]["type"] == "rejoin"
    observer = GenerationDiagnostics("capability_compile")
    result = MetaPlannerV2Service(authoring_service=None, preflight=_preflight)._compile_and_validate(
        request=request, plan=plan, snapshot=snapshot, target=None, raw_blueprint=json.dumps(broken),
        diagnostics=observer, require_recipe=True)
    assert not result[2]["valid"] and observer.parsed_recipe is None
    assert observer.recipe_draft == syntax
    assert broken["control_flow"][0]["paths"][0][-1]["type"] == "rejoin"
    assert generation_recipe.parse_generation_recipe(valid).control_flow[-1].type == "node"


@pytest.mark.asyncio
@pytest.mark.parametrize("variant", ["condition", "multi_route", "reordered", "shared_task"])
@pytest.mark.parametrize("mode", ["joint", "only_recipe", "authority", "checksum", "manual", "unknown",
                                  "missing_result", "branch_changed", "task_injection", "over_budget"])
async def test_combined_failure_has_one_atomic_repair_and_full_revalidation(tmp_path, variant, mode):
    request, snapshot, plan, valid, decision, broken = combined(variant)
    original = deepcopy(decision), deepcopy(broken)
    calls = []

    async def completion(model, system, prompt, *_):
        context = json.loads(prompt)
        calls.append(context)
        assert model == request.planner_model_id and len(calls) <= 3
        if len(calls) == 1:
            return json.dumps(decision, ensure_ascii=False)
        if len(calls) == 2:
            return json.dumps(broken, ensure_ascii=False)
        assert context["repair_protocol"] == "plan_recipe_draft_repair_v1"
        assert context["draft_joint_contract"]["path_proof_status"] == "blocked"
        assert {"SCHEMA_VALIDATION_FAILED", "RECIPE_EFFECTIVE_CONTRACT_INVALID"} <= {
            issue["code"] for issue in context["repair_focus"]["issues"]}
        assert context["draft_joint_contract"]["task_identity"]["direct_predecessors"] == {
            task.task_id: task.depends_on for task in plan.tasks}
        if mode == "unknown":
            raise TimeoutError("synthetic uncertain completion")
        payload = {"protocol": "plan_recipe_draft_repair_v1",
                   "base_checksum": context["draft_joint_contract"]["base_checksum"],
                   "alternatives": [a.model_dump(mode="json") for a in plan.generation_semantics.alternatives],
                   "recipe": deepcopy(valid)}
        if mode == "only_recipe":
            payload["alternatives"] = decision["plan"]["generation_semantics"]["alternatives"]
        if mode == "authority":
            payload["recipe"]["nodes"][0]["config"]["model_id"] = "unapproved/model"
        if mode == "checksum":
            payload["base_checksum"] = "0" * 64
        if mode == "missing_result":
            next(n for n in payload["recipe"]["nodes"] if n["ref"] == "second")["config"]["task_input"] = "{{page.result}}"
        if mode == "branch_changed":
            next(n for n in payload["recipe"]["nodes"] if n["ref"] == "select")["config"]["value"] = "other"
        if mode == "task_injection":
            payload["plan"] = {"tasks": []}
        if mode == "over_budget":
            extra = deepcopy(next(n for n in payload["recipe"]["nodes"] if n["ref"] == "dates"))
            extra["ref"] = "extra"
            payload["recipe"]["nodes"].append(extra)
            payload["recipe"]["control_flow"][0]["paths"][0].insert(0, {"type": "node", "node_ref": "extra"})
        if mode == "manual":
            payload.update(decision="manual_required", recipe=None, alternatives=[])
        if mode in {"joint", "only_recipe", "manual"}:
            assert Draft202012Validator(context["required_schema"]).is_valid(payload)
        return json.dumps(payload, ensure_ascii=False)

    service, authoring = make_service(tmp_path, completion)
    service.context_harness_enabled = True
    if mode == "unknown":
        with pytest.raises(TimeoutError):
            await service.generate(request, snapshot)
        assert len(calls) == 3 and not authoring.proposal_store.list()
        return
    response = await service.generate(request, snapshot)
    assert len(calls) == 3 and response.validation["valid"] is (mode == "joint"), response.validation
    stored = authoring.proposal_store.require(response.proposal_id)
    report = stored.payload["meta_planner_report"]
    assert report["generation_evidence"]["calls"][-1]["stage"] == "plan_recipe_draft_repair_v1"
    assert len(report["generation_evidence"]["calls"]) == 3
    assert stored.status == "pending" and stored.revision == 1 and not authoring.xpert_store.list_xperts()
    assert report["joint_repair"]["status"] == ("accepted" if mode == "joint" else "manual_required" if mode == "manual" else "rejected")
    expected = plan.generation_semantics.alternatives if mode == "joint" else decision["plan"]["generation_semantics"]["alternatives"]
    expected = [a.model_dump(mode="json") if hasattr(a, "model_dump") else a for a in expected]
    assert response.plan.generation_semantics.model_dump(mode="json")["alternatives"] == expected
    assert original == (decision, broken)


@pytest.mark.parametrize("variant", ["condition", "multi_route", "shared_task"])
def test_combined_diagnostics_keep_independent_structure_checks_blocked_paths(variant):
    request, snapshot, plan, _, _, broken = combined(variant)
    observer = GenerationDiagnostics("capability_compile")
    result = MetaPlannerV2Service(authoring_service=None, preflight=_preflight)._compile_and_validate(
        request=request, plan=plan, snapshot=snapshot, target=None, raw_blueprint=json.dumps(broken),
        diagnostics=observer, require_recipe=True)
    assert not result[2]["valid"] and observer.parsed_recipe is None
    evidence = observer.as_dict()
    issues = evidence["issues"]
    assert {"SCHEMA_VALIDATION_FAILED", "RECIPE_EFFECTIVE_CONTRACT_INVALID"} <= {issue["code"] for issue in issues}
    assert any("control_flow" in issue["location"] for issue in issues)
    assert len(issues) >= 2, issues
    assert evidence["planning_consistency"]["checks"][-1]["status"] == "blocked"


@pytest.mark.parametrize("drift", ["input", "request", "scope", "capability", "plan"])
def test_unparsed_joint_binding_rejects_drift_before_accepting_any_pair(drift):
    request, snapshot, plan, valid, _, broken = combined()
    raw = json.dumps(broken)
    payload = {"protocol": "plan_recipe_draft_repair_v1",
               "base_checksum": joint_repair.draft_joint_contract(plan, raw, request, snapshot, target=None)["base_checksum"],
               "recipe": valid, "alternatives": []}
    if drift == "input":
        raw += " "
    elif drift == "request":
        request.max_agents -= 1
    elif drift == "scope":
        request.scope.allowed_node_kinds.remove("condition")
    elif drift == "capability":
        snapshot.version += "-changed"
    else:
        plan.summary += " changed"
    with pytest.raises(ValueError, match="JOINT_REPAIR_BASE_CHANGED"):
        joint_repair.apply_draft_joint_repair(plan, raw, payload, request, snapshot, target=None)


@pytest.mark.asyncio
async def test_plan_repair_leaves_no_fourth_call_for_combined_failure(tmp_path):
    request, snapshot, _, _, decision, broken = combined()
    calls = []

    async def completion(*args):
        calls.append(args)
        assert len(calls) <= 3
        return ["{}", json.dumps(decision), json.dumps(broken)][len(calls) - 1]

    service, authoring = make_service(tmp_path, completion)
    service.context_harness_enabled = True
    response = await service.generate(request, snapshot)
    assert len(calls) == 3 and not response.validation["valid"]
    report = authoring.proposal_store.require(response.proposal_id).payload["meta_planner_report"]
    assert report["repair_protocol"] == "task_plan_v1" and "joint_repair" not in report


@pytest.mark.asyncio
async def test_retained_unexpanded_recipe_remains_readable_without_granting_joint_edits(tmp_path):
    from server.meta_agent.failed_recovery import FailedDraftRecovery
    from server.meta_agent.headless_authoring import HeadlessAuthoringService

    request, snapshot, _, _, decision, broken = combined()
    broken["control_flow"][0]["paths"].append([{"type": "node", "node_ref": "dates"}])
    calls = []

    async def completion(_model, _system, prompt, *_):
        calls.append(json.loads(prompt))
        assert len(calls) <= 3
        if len(calls) < 3:
            return json.dumps(decision if len(calls) == 1 else broken)
        return json.dumps({"protocol": "plan_recipe_draft_repair_v1", "decision": "manual_required",
                           "base_checksum": calls[-1]["draft_joint_contract"]["base_checksum"],
                           "recipe": None, "alternatives": []})

    service, authoring = make_service(tmp_path, completion)
    service.context_harness_enabled = True
    response = await service.generate(request, snapshot)
    before = authoring.proposal_store.require(response.proposal_id)
    headless = HeadlessAuthoringService(authoring_service=authoring, planner_service=service,
                                       capability_snapshot_builder=lambda: snapshot.model_copy(deep=True))
    state = FailedDraftRecovery(headless).state_payload(response.proposal_id)
    assert state["can_approve"] is False and state["validation"]["valid"] is False
    assert state["recovery"]["executable"] is False and state["recovery"]["joint_repair"] is None
    assert state["recovery"]["recipe"]["control_flow"] == generation_recipe.parse_recipe_syntax(broken).model_dump(mode="json")["control_flow"]
    assert authoring.proposal_store.require(response.proposal_id) == before
    assert len(calls) == 3 and not authoring.xpert_store.list_xperts()
