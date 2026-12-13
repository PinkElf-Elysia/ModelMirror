"""Offline retained-pair recovery, using the existing Headless commit boundary."""
from copy import deepcopy
from functools import partial
import json

import httpx
import pytest

from server.meta_agent.failed_recovery import FailedDraftRecovery, RecoveryApplyRequest, RecoveryPreviewRequest
from server.meta_agent.headless_authoring import HeadlessAuthoringError, HeadlessAuthoringService
from server.tests.test_meta_planner_joint_semantics import case, choice, joint_payload, make_service
from server.tests.test_meta_planner_planning_consistency import offline_only

_HTTPX_SEND = httpx.Client.send


async def setup_pair(tmp_path, *, recipe_ready=False):
    recipe, plan, request, snapshot = case()
    if recipe_ready:
        from server.meta_agent.joint_repair import apply_joint_repair
        _, recipe, _ = apply_joint_repair(plan, recipe, joint_payload(recipe, plan, request, snapshot), request, snapshot, target=None)
    responses = iter([plan.model_dump_json(), recipe.model_dump_json(), json.dumps({
        **joint_payload(recipe, plan, request, snapshot), "operations": [], "alternatives": [],
        "decision": "manual_required",
    })])

    async def completion(*_):
        return next(responses)

    planner, authoring = make_service(tmp_path, completion)
    generated = await planner.generate(request, snapshot)
    headless = HeadlessAuthoringService(authoring_service=authoring, planner_service=planner,
        capability_snapshot_builder=lambda: snapshot.model_copy(deep=True))
    return headless, authoring, generated.proposal_id


def patch_request(headless, proposal_id):
    recovery = FailedDraftRecovery(headless)
    state, artifact, _ = recovery._state(proposal_id)
    public = recovery.state_payload(proposal_id)
    from server.meta_agent.generation_recipe import parse_generation_recipe
    recipe = parse_generation_recipe(public["recovery"]["retained_recipe"])
    payload = joint_payload(recipe, state.plan, state.request, state.snapshot)
    return RecoveryPreviewRequest.model_validate({"mode": "recovery", "artifact_checksum": artifact["checksum"], "patch": {
        "protocol_version": "plan_recipe_repair_v1", "proposal_revision": state.proposal.revision,
        "expected_graph_checksum": state.graph_checksum, "expected_candidate_checksum": state.candidate_checksum,
        **{key: value for key, value in payload.items() if key != "protocol"},
    }})


@pytest.mark.asyncio
async def test_retained_pair_available_without_a_fake_recipe_or_write(tmp_path):
    headless, authoring, proposal_id = await setup_pair(tmp_path)
    before = authoring.proposal_store.require(proposal_id)
    state = headless.proposal_state(proposal_id)
    assert state["recovery"]["joint_repair"]["contract"]["protocol"] == "plan_recipe_repair_v1"
    assert state["recovery"]["retained_recipe"]["generation_protocol_version"] == 1
    assert state["recovery"]["plan"]["generation_semantics"]["alternatives"] == []
    assert authoring.proposal_store.require(proposal_id) == before
    assert authoring.xpert_store.list_xperts() == []


@pytest.mark.asyncio
async def test_joint_preview_apply_restart_keeps_pair_and_safe_receipts(tmp_path):
    from server.xpert_runtime.authoring_store import AuthoringProposalStore
    headless, authoring, proposal_id = await setup_pair(tmp_path)
    recovery = FailedDraftRecovery(headless)
    request = patch_request(headless, proposal_id)
    before = authoring.proposal_store.require(proposal_id)
    preview = recovery.preview(proposal_id, request)
    assert preview["can_apply"], preview["diagnostics"]
    assert preview["joint_diff"]["plan"]["after"]["alternatives"] == choice()
    assert preview["joint_diff"]["recipe"]["added_refs"] == ["other_answer"]
    assert preview["repair_receipt"]["status"] == "validated_not_applied"
    assert authoring.proposal_store.require(proposal_id) == before
    result = recovery.apply(proposal_id, RecoveryApplyRequest(**request.model_dump(exclude_unset=True), preview_checksum=preview["preview_checksum"]))
    assert result["proposal_revision"] == 2
    authoring.proposal_store = AuthoringProposalStore(authoring.proposal_store.storage_dir)
    stored = authoring.proposal_store.require(proposal_id)
    report = stored.payload["meta_planner_report"]
    assert stored.status == "pending" and stored.revision == 2
    assert report["plan"]["generation_semantics"]["alternatives"] == choice()
    assert report["human_joint_repair"]["status"] == "applied"
    assert report["human_joint_repair_diff"] == preview["joint_diff"]
    assert report["authoring_patch_receipts"][-1]["protocol_version"] == "plan_recipe_repair_v1"
    assert "task_input" not in json.dumps(report["human_joint_repair"])
    assert stored.payload["_meta_planner_generation_artifact"] == before.payload["_meta_planner_generation_artifact"]
    assert headless.proposal_state(proposal_id)["can_author"]
    assert authoring.xpert_store.list_xperts() == []
    with pytest.raises(HeadlessAuthoringError):
        recovery.apply(proposal_id, RecoveryApplyRequest(**request.model_dump(exclude_unset=True), preview_checksum=preview["preview_checksum"]))


@pytest.mark.asyncio
@pytest.mark.parametrize("omit_operations", [False, True])
async def test_relation_only_repair_still_requires_full_recipe_proof(tmp_path, omit_operations):
    headless, authoring, proposal_id = await setup_pair(tmp_path, recipe_ready=True)
    recovery = FailedDraftRecovery(headless)
    request = patch_request(headless, proposal_id)
    request.patch.operations = []
    if omit_operations:
        raw = request.model_dump(mode="json", exclude_unset=True)
        del raw["patch"]["operations"]
        request = RecoveryPreviewRequest.model_validate(raw)
    preview = recovery.preview(proposal_id, request)
    assert preview["can_apply"], preview["diagnostics"]
    assert preview["diff"]["operations"] == [] and preview["diff"]["operation_count"] == 0
    assert preview["repair_receipt"]["before"]["recipe_checksum"] == preview["repair_receipt"]["after"]["recipe_checksum"]
    result = recovery.apply(proposal_id, RecoveryApplyRequest(**request.model_dump(exclude_unset=True), preview_checksum=preview["preview_checksum"]))
    assert result["proposal_revision"] == 2
    assert authoring.proposal_store.require(proposal_id).payload["meta_planner_report"]["plan"]["generation_semantics"]["alternatives"] == choice()


@pytest.mark.asyncio
@pytest.mark.parametrize("failure", ["drift", "validation", "storage"])
async def test_joint_pair_remains_unchanged_at_final_commit_failure(tmp_path, monkeypatch, failure):
    headless, authoring, proposal_id = await setup_pair(tmp_path)
    recovery = FailedDraftRecovery(headless)
    request = patch_request(headless, proposal_id)
    preview = recovery.preview(proposal_id, request)
    assert preview["can_apply"]
    before = authoring.proposal_store.require(proposal_id)
    validate = authoring._validate_payload

    def final_check(detached, **kwargs):
        result = validate(detached, **kwargs)
        if failure == "drift":
            snapshot = headless.capability_snapshot_builder()
            snapshot.nodes[0]["title"] = "提交期间契约漂移"
            headless.capability_snapshot_builder = lambda: snapshot
        elif failure == "validation":
            result["creator_quality"] = {"ready": False, "issues": ["最终校验拒绝"]}
        return result

    monkeypatch.setattr(authoring, "_validate_payload", final_check)
    if failure == "storage":
        def disk_full():
            raise OSError("synthetic disk full")
        monkeypatch.setattr(authoring.proposal_store, "_save_unlocked", disk_full)
    with pytest.raises(HeadlessAuthoringError):
        recovery.apply(proposal_id, RecoveryApplyRequest(**request.model_dump(exclude_unset=True), preview_checksum=preview["preview_checksum"]))
    assert authoring.proposal_store.require(proposal_id) == before
    from server.xpert_runtime.authoring_store import AuthoringProposalStore
    assert AuthoringProposalStore(authoring.proposal_store.storage_dir).require(proposal_id) == before
    assert authoring.xpert_store.list_xperts() == []


@pytest.mark.asyncio
async def test_joint_envelope_round_trips_through_existing_http_routes(tmp_path, monkeypatch):
    import server.main as main
    from fastapi.testclient import TestClient
    headless, authoring, proposal_id = await setup_pair(tmp_path)
    monkeypatch.setattr(main, "get_headless_authoring_service", lambda: headless)
    client = TestClient(main.app)
    monkeypatch.setattr(client, "send", partial(_HTTPX_SEND, client))
    url = f"/api/meta-agent/authoring/proposals/{proposal_id}/patch"
    raw = patch_request(headless, proposal_id).model_dump(mode="json", exclude_unset=True)
    preview = client.post(url + "/preview", json=raw)
    assert preview.status_code == 200 and preview.json()["can_apply"], preview.text
    assert authoring.proposal_store.require(proposal_id).revision == 1
    applied = client.post(url + "/apply", json={**raw, "preview_checksum": preview.json()["preview_checksum"]})
    assert applied.status_code == 200, applied.text
    assert applied.json()["proposal_revision"] == 2
    assert authoring.xpert_store.list_xperts() == []


@pytest.mark.asyncio
@pytest.mark.parametrize("decision", ["needs_clarification", "manual_required", "uncertain"])
async def test_joint_model_stop_or_unknown_result_is_never_applied_or_resent(tmp_path, decision):
    from server.meta_agent.model_repair import ExplicitModelRepairService, ModelRepairCallError, ModelRepairPreflightRequest
    from server.tests.test_meta_planner_model_repair import ROUTE, consent
    from server.xpert_runtime.authoring_store import AuthoringProposalStore
    headless, authoring, proposal_id = await setup_pair(tmp_path)
    state = headless.proposal_state(proposal_id)
    calls = []

    async def completion(*args):
        args[-1]()
        calls.append(args)
        if decision == "uncertain":
            raise ModelRepairCallError({"provider_dispatched": True, "response_received": False})
        return {"text": json.dumps({"protocol": "plan_recipe_repair_v1", "decision": decision,
            "base_checksum": state["recovery"]["joint_repair"]["contract"]["base_checksum"]}),
            "receipt": {"provider_dispatched": True, "response_received": True}}

    service = ExplicitModelRepairService(headless, route_projection=lambda _: deepcopy(ROUTE), completion=completion)
    request = ModelRepairPreflightRequest(proposal_revision=1, artifact_checksum=state["recovery"]["artifact_checksum"],
        expected_graph_checksum=state["graph_checksum"], expected_candidate_checksum=state["candidate_checksum"], model_id="test/repair")
    approved = consent(request, service.preflight(proposal_id, request))
    result = await service.execute(proposal_id, approved)
    assert result["status"] == ("uncertain" if decision == "uncertain" else "invalid")
    assert result["reason_code"] == ("repair_call_failed" if decision == "uncertain" else "repair_" + decision)
    if decision == "uncertain":
        assert result["receipt"]["provider_dispatched"] is True
        assert result["receipt"]["response_received"] is False
    assert "patch" not in result and not result["automatically_applied"]
    authoring.proposal_store = AuthoringProposalStore(authoring.proposal_store.storage_dir)
    restarted = ExplicitModelRepairService(headless, route_projection=lambda _: deepcopy(ROUTE), completion=completion)
    assert await restarted.execute(proposal_id, approved) == result and len(calls) == 1
    assert authoring.proposal_store.require(proposal_id).revision == 1


@pytest.mark.asyncio
async def test_snapshot_clock_is_not_semantic_drift(tmp_path):
    headless, _, proposal_id = await setup_pair(tmp_path)
    request = patch_request(headless, proposal_id)
    recovery = FailedDraftRecovery(headless)
    first = recovery.preview(proposal_id, request)
    snapshot = headless.capability_snapshot_builder()
    snapshot.generated_at += 500
    headless.capability_snapshot_builder = lambda: snapshot.model_copy(deep=True)
    second = recovery.preview(proposal_id, request)
    assert first["can_apply"] and second["can_apply"], second["diagnostics"]
    assert first["preview_checksum"] == second["preview_checksum"]


@pytest.mark.asyncio
@pytest.mark.parametrize("attack", ["plan_only", "graph_only", "identity", "branch", "checksum", "snapshot", "revision"])
async def test_joint_recovery_never_applies_partial_or_stale_pair(tmp_path, attack):
    headless, authoring, proposal_id = await setup_pair(tmp_path)
    recovery = FailedDraftRecovery(headless)
    request = patch_request(headless, proposal_id)
    good = recovery.preview(proposal_id, request)
    assert good["can_apply"]
    raw = request.model_dump(mode="json", exclude_unset=True)
    if attack == "plan_only":
        raw["patch"]["operations"] = []
    elif attack == "graph_only":
        raw["patch"]["alternatives"] = []
    elif attack == "identity":
        raw["patch"]["operations"].append({"op": "update_node", "node_ref": "approved", "config": {"model_id": "forged"}})
    elif attack == "branch":
        raw["patch"]["operations"][0]["replacements"][1]["task_input"] = "{{approved.result}}"
    elif attack == "checksum":
        raw["patch"]["base_checksum"] = "0" * 64
    elif attack == "snapshot":
        snapshot = headless.capability_snapshot_builder()
        snapshot.nodes[0]["title"] = "契约发生变化"
        headless.capability_snapshot_builder = lambda: snapshot
    else:
        authoring.update_pending(proposal_id, revision=1, title="其他窗口修改")
    before = authoring.proposal_store.require(proposal_id)
    with pytest.raises(HeadlessAuthoringError):
        recovery.apply(proposal_id, RecoveryApplyRequest(**raw, preview_checksum=good["preview_checksum"]))
    assert authoring.proposal_store.require(proposal_id) == before
    assert authoring.xpert_store.list_xperts() == []


@pytest.mark.asyncio
@pytest.mark.parametrize("relation_only", [False, True])
async def test_explicit_model_joint_suggestion_uses_same_preview_without_auto_apply(tmp_path, relation_only):
    from server.meta_agent.model_repair import ExplicitModelRepairService, ModelRepairPreflightRequest
    from server.tests.test_meta_planner_model_repair import ROUTE, consent
    headless, authoring, proposal_id = await setup_pair(tmp_path, recipe_ready=relation_only)
    state = headless.proposal_state(proposal_id)
    calls = []

    async def completion(*args):
        args[-1]()
        calls.append(args)
        raw = patch_request(headless, proposal_id).patch.model_dump(mode="json", exclude_unset=True)
        payload = {key: raw[key] for key in ("base_checksum", "alternatives", "operations")}
        if relation_only:
            del payload["operations"]
        return {"text": json.dumps({"protocol": "plan_recipe_repair_v1", **payload}),
                "receipt": {"provider_dispatched": True, "response_received": True}}

    service = ExplicitModelRepairService(headless, route_projection=lambda _: deepcopy(ROUTE), completion=completion)
    request = ModelRepairPreflightRequest(proposal_revision=1, artifact_checksum=state["recovery"]["artifact_checksum"],
        expected_graph_checksum=state["graph_checksum"], expected_candidate_checksum=state["candidate_checksum"], model_id="test/repair")
    preflight = service.preflight(proposal_id, request)
    assert preflight["repair_protocol"] == "plan_recipe_repair_v1" and not calls
    approved = consent(request, preflight)
    result = await service.execute(proposal_id, approved)
    assert result["status"] == "suggested", result
    assert result["preview_summary"]["joint_diff"]["plan"]["after"]["alternatives"] == choice()
    assert not result["automatically_applied"]
    assert await service.execute(proposal_id, approved) == result and len(calls) == 1
    assert authoring.proposal_store.require(proposal_id).revision == 1
    assert authoring.xpert_store.list_xperts() == []
