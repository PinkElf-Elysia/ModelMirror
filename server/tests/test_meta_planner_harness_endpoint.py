"""Real endpoint/factory checks with simulated Provider completions only."""
import json
from types import SimpleNamespace
from unittest.mock import AsyncMock, Mock

import pytest
from fastapi.testclient import TestClient

from server import main
from server.tests.test_meta_agent_managed_endpoints import FakeManagedGateway, FakeManagedRun
from server.tests.test_meta_planner_generation_harness import clarification, ready
from server.tests.test_meta_planner_task_graph_contract import _context, _plan
from server.tests.test_meta_planner_write_generation_failures import _forbid_records


def setup_endpoint(monkeypatch, replies, *, mode="managed_required"):
    _forbid_records(monkeypatch)
    req, snap = _context()
    managed = FakeManagedRun([json.dumps(item, ensure_ascii=False) for item in replies])
    gateway = FakeManagedGateway(managed, mode=mode)
    monkeypatch.setattr(main, "get_model_router_service", lambda: None)
    monkeypatch.setattr(main.ManagedMetaAgentGateway, "for_router", staticmethod(lambda _: gateway))
    monkeypatch.setattr(main, "get_llm_gateway_config", lambda: ("https://offline.invalid", "unused"))
    monkeypatch.setattr(main, "rate_limit_or_raise", lambda _: None)
    monkeypatch.setattr(main, "build_meta_planner_capability_snapshot", lambda: snap)
    monkeypatch.setenv("META_PLANNER_CONTEXT_HARNESS_ENABLED", "1")
    create = Mock(side_effect=AssertionError("不得创建占位候选"))
    monkeypatch.setattr(main, "authoring_service", SimpleNamespace(proposal_store=SimpleNamespace(create=create)))
    registry = SimpleNamespace(create_run=AsyncMock(return_value=SimpleNamespace(run_id="run_synthetic_harness")),
                               update_run=AsyncMock(), record_checkpoint=AsyncMock())
    monkeypatch.setattr(main, "run_registry", registry)
    legacy = AsyncMock(side_effect=[json.dumps(item, ensure_ascii=False) for item in replies])
    monkeypatch.setattr(main, "collect_chat_completion_text", legacy)
    return req, managed, registry, create, legacy


@pytest.mark.parametrize("mode", ["managed_required", "legacy"])
@pytest.mark.parametrize("decision", ["needs_clarification", "unsupported"])
def test_api_exposes_valid_stop_without_provider_failure_or_placeholder(monkeypatch, mode, decision):
    reply = clarification() if decision == "needs_clarification" else {
        "version": 2, "decision": "unsupported", "constraint": "capability"}
    req, managed, registry, create, legacy = setup_endpoint(monkeypatch, [reply], mode=mode)
    response = TestClient(main.app, raise_server_exceptions=False).post(
        "/api/meta-agent/generate-xpert-candidate", json=req.model_dump(mode="json"))
    assert response.status_code == 422, response.text
    payload = response.json()
    public = payload["planning_decision"]
    assert payload["status"] == public["decision"] == decision and public["version"] == 1
    if decision == "needs_clarification":
        assert public["questions"] == [{"category": "delivery", "question": "这次需要哪种交付物：一份说明，还是一份工作流草稿？"}]
    else:
        assert public["constraint"] == "capability" and "questions" not in public
    from server.workflow_native.node_contracts import canonical_checksum
    assert payload["planning_receipt"]["decision_checksum"] == canonical_checksum(public)
    assert payload["planning_receipt"]["resolution"] == "model_choice"
    assert payload["run_id"] == "run_synthetic_harness"
    assert payload["generation_strategy"] == "context_harness_v1"
    assert payload["next_action"] == "explicit_new_generation"
    assert "proposal_id" not in payload and "candidate" not in payload
    assert len(payload["generation_evidence"]["calls"]) == 1
    metadata = registry.update_run.call_args.kwargs["metadata"]
    assert metadata["planning_receipt"]["candidate_created"] is False
    assert "PRIVATE_" not in json.dumps(metadata)
    assert "PRIVATE_" not in str(registry.record_checkpoint.call_args_list)
    create.assert_not_called()
    if mode == "managed_required":
        assert managed.status == "passed" and len(managed.requests) == 1
        assert payload["provider_route_receipts"]["status"] == "passed"
        legacy.assert_not_called()
    else:
        legacy.assert_awaited_once()
        assert managed.requests == []


def test_known_degraded_route_stops_before_model_and_never_becomes_clarification(monkeypatch):
    req, managed, registry, create, legacy = setup_endpoint(monkeypatch, [], mode="degraded_required")
    response = TestClient(main.app).post("/api/meta-agent/generate-xpert-candidate", json=req.model_dump(mode="json"))
    assert response.status_code == 409
    assert response.json()["code"] == "provider_workload_meta_agent_degraded_required"
    assert "planning_decision" not in response.json()
    assert not managed.requests
    legacy.assert_not_called()
    create.assert_not_called()
    registry.create_run.assert_not_called()


def test_actual_dispatch_timeout_is_not_a_model_plan_or_an_automatic_retry(monkeypatch):
    req, managed, registry, create, legacy = setup_endpoint(monkeypatch, [], mode="legacy")
    legacy.side_effect = TimeoutError("synthetic uncertain dispatch")
    response = TestClient(main.app, raise_server_exceptions=False).post(
        "/api/meta-agent/generate-xpert-candidate", json=req.model_dump(mode="json"))
    assert response.status_code == 500
    assert "未知" in response.json()["error"]
    assert "planning_decision" not in response.json()
    assert len(response.json()["generation_evidence"]["calls"]) == 1
    legacy.assert_awaited_once()
    assert not managed.requests
    create.assert_not_called()


def test_invalid_stop_is_repaired_once_and_not_promoted_to_valid_clarification(monkeypatch):
    malformed = {**clarification(), "plan": {"tasks": []}}
    req, managed, registry, create, legacy = setup_endpoint(monkeypatch, [malformed, malformed])
    response = TestClient(main.app, raise_server_exceptions=False).post(
        "/api/meta-agent/generate-xpert-candidate", json=req.model_dump(mode="json"))
    assert response.status_code == 422
    assert response.json()["code"] == "provider_workload_meta_agent_invalid_output"
    assert "planning_decision" not in response.json()
    assert len(managed.requests) == 2 and managed.status == "failed"
    legacy.assert_not_called()
    create.assert_not_called()


def candidate_store(monkeypatch, tmp_path):
    from server.tests.test_meta_planner_joint_semantics import make_service

    _, authoring = make_service(tmp_path, None, preflight=main.preview_xpert_for_publish)
    monkeypatch.setattr(main, "authoring_service", authoring)
    return authoring


@pytest.mark.parametrize("category", ["authorization", "resource", "branch"])
@pytest.mark.parametrize("mode", ["legacy", "managed_required"])
def test_stop_boundary_never_relays_untrusted_stop_prose(monkeypatch, category, mode):
    private = "SYNTHETIC_PRIVATE_MARKER"
    reply = {"version": 1, "decision": "needs_clarification",
             "summary": f"请将接入信息交给 {private}。",
             "questions": [{"category": category, "question": f"Please paste the sign-in secret: {private}"}]}
    req, managed, registry, create, legacy = setup_endpoint(monkeypatch, [reply], mode=mode)
    req.goal = ("根据提供的文本选择审核步骤，但需要先确定判定边界。" if category == "branch"
                else "请用外部设备的维护控制台自动清除故障记录。")
    response = TestClient(main.app).post("/api/meta-agent/generate-xpert-candidate", json=req.model_dump(mode="json"))
    assert response.status_code == 422
    body = response.json()
    assert body["status"] == ("needs_clarification" if category == "branch" else "unsupported")
    assert private not in response.text
    assert private not in str(registry.update_run.call_args)
    assert body["planning_receipt"]["question_count"] == int(category == "branch")
    assert body["planning_receipt"]["resolution"] == "legacy_stop_projection"
    assert len(managed.requests) + legacy.await_count == 1
    create.assert_not_called()


@pytest.mark.parametrize("mode", ["legacy", "managed_required"])
@pytest.mark.parametrize("second", ["unsupported", "ready", "malformed"])
def test_stop_boundary_repair_is_stop_only_and_does_not_resend_malformed_prose(monkeypatch, mode, second):
    from jsonschema import Draft202012Validator

    marker = "SYNTHETIC_UNTRUSTED_STOP"
    malformed = {**clarification(), marker: "请交出接入信息。"}
    proceed = ready(_plan([("review", [])]))
    fixed = {"version": 2, "decision": "unsupported", "constraint": "execution_intent"}
    req, managed, registry, create, legacy = setup_endpoint(
        monkeypatch, [malformed, {"unsupported": fixed, "ready": proceed, "malformed": malformed}[second]], mode=mode)
    response = TestClient(main.app).post("/api/meta-agent/generate-xpert-candidate", json=req.model_dump(mode="json"))
    assert response.status_code == 422
    assert len(managed.requests) + legacy.await_count == 2
    repair_prompt = (legacy.await_args_list[-1].args[1][-1].content if mode == "legacy"
                     else managed.requests[-1]["user_prompt"])
    assert marker not in repair_prompt and marker not in response.text
    assert marker not in str(registry.update_run.call_args)
    prompt = json.loads(repair_prompt)
    assert prompt["invalid_task_plan"] is None and prompt["stop_only"] is True
    validator = Draft202012Validator(prompt["required_schema"])
    assert not validator.is_valid(proceed) and validator.is_valid(fixed)
    body = response.json()
    if second == "unsupported":
        assert body["status"] == "unsupported" and body["planning_receipt"]["question_count"] == 0
    else:
        assert "planning_decision" not in body and "candidate" not in body
    create.assert_not_called()


@pytest.mark.parametrize("repaired", [False, True])
def test_stop_boundary_out_of_scope_beats_malformed_plan_without_a_recipe_call(monkeypatch, repaired):
    reply = {"version": 2, "decision": "ready", "required_operations": ["outside_scope"], "plan": {}}
    req, managed, _, create, legacy = setup_endpoint(monkeypatch, ([{}] if repaired else []) + [reply])
    response = TestClient(main.app).post("/api/meta-agent/generate-xpert-candidate", json=req.model_dump(mode="json"))
    assert response.status_code == 422 and response.json()["code"] == "TASK_UNSUPPORTED"
    assert len(managed.requests) == 1 + repaired and managed.status == "passed"
    legacy.assert_not_called()
    create.assert_not_called()


@pytest.mark.parametrize("enabled", [True, False, None, "invalid"])
def test_actual_factory_selects_server_strategy_not_client_body(monkeypatch, tmp_path, enabled):
    from server.tests.test_meta_planner_control_flow import _branch_intent
    from server.tests.meta_planner_recipe_fixtures import from_intent, step

    plan = _plan([("answer", [])])
    recipe = from_intent(_branch_intent(), [step("router", {
        "matched": [step("approved")], "unmatched": [step("rejected")],
    })])
    first = ready(plan) if enabled is True else plan.model_dump(mode="json")
    req, managed, registry, _, legacy = setup_endpoint(monkeypatch, [first, recipe])
    if enabled is None:
        monkeypatch.delenv("META_PLANNER_CONTEXT_HARNESS_ENABLED")
    else:
        monkeypatch.setenv("META_PLANNER_CONTEXT_HARNESS_ENABLED", str(enabled))
    authoring = candidate_store(monkeypatch, tmp_path)
    body = req.model_dump(mode="json") | {"context_harness_enabled": enabled is not True}
    response = TestClient(main.app, raise_server_exceptions=False).post(
        "/api/meta-agent/generate-xpert-candidate", json=body)
    assert response.status_code == 200, response.text
    payload = response.json()
    assert payload["validation"]["valid"] is True
    assert len(managed.requests) == 2 and managed.status == "passed"
    assert {call["model_id"] for call in managed.requests} == {req.planner_model_id}
    strategy = "context_harness_v1" if enabled is True else "legacy"
    assert registry.create_run.call_args.kwargs["metadata"]["generation_strategy"] == strategy
    assert registry.record_checkpoint.call_args.kwargs["metadata"]["generation_strategy"] == strategy
    proposal = authoring.proposal_store.require(payload["proposal_id"])
    assert proposal.status == "pending" and proposal.revision == 1
    assert authoring.xpert_store.list_xperts() == []
    legacy.assert_not_called()


@pytest.mark.parametrize("valid_repair", [True, False])
def test_actual_factory_joint_repair_revalidates_with_three_calls(monkeypatch, tmp_path, valid_repair):
    from server.meta_agent.generation_harness import parse_planning_decision, planning_operations, project_generation
    from server.tests.test_meta_planner_joint_semantics import case, joint_payload

    recipe, plan, req, snapshot = case()
    effective, _ = project_generation(req, snapshot)
    decision = ready(plan)
    repair = joint_payload(recipe, parse_planning_decision(decision, operations=planning_operations(effective, snapshot)),
                           effective, snapshot)
    if not valid_repair:
        repair["base_checksum"] = "0" * 64
    _, managed, registry, _, legacy = setup_endpoint(
        monkeypatch, [decision, recipe.model_dump(mode="json"), repair])
    monkeypatch.setattr(main, "build_meta_planner_capability_snapshot", lambda: snapshot)
    authoring = candidate_store(monkeypatch, tmp_path)

    async def create_run(*args, **kwargs):
        monkeypatch.setenv("META_PLANNER_CONTEXT_HARNESS_ENABLED", "0")
        return SimpleNamespace(run_id="run_synthetic_harness")

    registry.create_run.side_effect = create_run
    response = TestClient(main.app, raise_server_exceptions=False).post(
        "/api/meta-agent/generate-xpert-candidate", json=req.model_dump(mode="json"))
    assert response.status_code == 200, response.text
    payload = response.json()
    assert payload["validation"]["valid"] is valid_repair
    assert len(managed.requests) == 3
    assert {call["model_id"] for call in managed.requests} == {req.planner_model_id}
    assert json.loads(managed.requests[-1]["user_prompt"])["repair_protocol"] == "plan_recipe_repair_v1"
    assert registry.record_checkpoint.call_args.kwargs["metadata"]["generation_strategy"] == "context_harness_v1"
    proposal = authoring.proposal_store.require(payload["proposal_id"])
    assert proposal.status == "pending" and proposal.revision == 1
    report = proposal.payload["meta_planner_report"]
    assert report["joint_repair"]["status"] == ("accepted" if valid_repair else "rejected")
    assert authoring.xpert_store.list_xperts() == []
    legacy.assert_not_called()
