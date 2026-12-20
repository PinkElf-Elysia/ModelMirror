from __future__ import annotations

import hashlib
import importlib.util
import json
from pathlib import Path

import pytest


SCRIPT = Path(__file__).parents[2] / "scripts" / "literature_acceptance.py"
SPEC = importlib.util.spec_from_file_location("literature_acceptance", SCRIPT)
assert SPEC and SPEC.loader
literature_acceptance = importlib.util.module_from_spec(SPEC)
SPEC.loader.exec_module(literature_acceptance)

FIXTURE_SCRIPT = Path(__file__).parents[2] / "scripts" / "acceptance.py"
FIXTURE_SPEC = importlib.util.spec_from_file_location("fixture_acceptance", FIXTURE_SCRIPT)
assert FIXTURE_SPEC and FIXTURE_SPEC.loader
fixture_acceptance = importlib.util.module_from_spec(FIXTURE_SPEC)
FIXTURE_SPEC.loader.exec_module(fixture_acceptance)


def test_collection_acceptance_requires_explicit_upstream_egress_gates(
    monkeypatch: pytest.MonkeyPatch,
) -> None:
    monkeypatch.setenv("AI_RESEARCH_ACCEPTANCE_COLLECTION_ID", "pilot")

    def fake_request(method: str, path: str, payload=None):
        if path.endswith("/zotero/status"):
            return 200, {"config": {"configured": True}}, {}
        if path.endswith("/zotero/sync"):
            return 200, {"success": True}, {}
        if path.endswith("/pilot/index"):
            return 200, {"status": "completed"}, {}
        return 200, {
            "collections": [
                {
                    "id": "pilot",
                    "is_public": False,
                    "agent_enabled": True,
                    "indexed_document_count": 3,
                }
            ]
        }, {}

    monkeypatch.setattr(literature_acceptance, "request", fake_request)
    with pytest.raises(literature_acceptance.AcceptanceFailure, match="egress gates"):
        literature_acceptance.prepare_collection()


def test_output_acceptance_recomputes_every_artifact_hash(
    monkeypatch: pytest.MonkeyPatch,
) -> None:
    content = b"verified artifact"
    digest = hashlib.sha256(content).hexdigest()

    def fake_request(method: str, path: str, payload=None):
        if path.endswith("/sources"):
            return 200, {"integrityStatus": "verified", "sources": [{"url": "https://openalex.org/W1"}]}, {}
        if path.endswith("/review"):
            return 200, {"integrityStatus": "verified", "markdown": "# Review"}, {}
        return 200, content, {"X-Content-SHA256": digest}

    monkeypatch.setattr(literature_acceptance, "request", fake_request)
    hashes = literature_acceptance.verify_outputs("rp_" + "a" * 32)
    assert set(hashes) == literature_acceptance.ARTIFACTS
    assert set(hashes.values()) == {digest}


def test_acceptance_control_url_uses_custom_loopback_port_and_rejects_remote(
    monkeypatch: pytest.MonkeyPatch,
) -> None:
    monkeypatch.delenv("AI_RESEARCH_ACCEPTANCE_CONTROL_URL", raising=False)
    monkeypatch.setenv("AI_RESEARCH_CONTROL_PORT", "8890")
    assert literature_acceptance.loopback_control_url() == "http://127.0.0.1:8890"

    monkeypatch.setenv("AI_RESEARCH_ACCEPTANCE_CONTROL_URL", "https://example.com:8890")
    with pytest.raises(RuntimeError, match="HTTP loopback"):
        literature_acceptance.loopback_control_url()


def test_fixture_acceptance_origin_is_loopback_only(
    monkeypatch: pytest.MonkeyPatch,
) -> None:
    monkeypatch.setenv("AI_RESEARCH_CONTROL_PORT", "8890")
    assert fixture_acceptance.loopback_url(
        "AI_RESEARCH_ACCEPTANCE_CONTROL_URL", "AI_RESEARCH_CONTROL_PORT", 8790
    ) == "http://127.0.0.1:8890"

    monkeypatch.setenv("AI_RESEARCH_ACCEPTANCE_CONTROL_URL", "http://127.0.0.1:8890/path")
    with pytest.raises(RuntimeError, match="HTTP loopback"):
        fixture_acceptance.loopback_url(
            "AI_RESEARCH_ACCEPTANCE_CONTROL_URL", "AI_RESEARCH_CONTROL_PORT", 8790
        )


def _fixture_run(number: int) -> dict:
    case, outcome, inspect = [
        ("success", "success", "success"),
        ("task_error", "task_error", "error"),
        ("long_running_cancel", "cancelled", "error"),
    ][number]
    return {
        "runId": f"ar0_{number:032x}", "mlflowRunId": f"{number + 10:032x}",
        "fixtureId": "inspect-smoke-v1", "caseId": case, "phase": "terminal",
        "evidenceState": "synced", "outcome": outcome, "inspectStatus": inspect,
        "cancelApplied": number == 2, "cancelRequested": number == 2,
        "replayVerified": number == 0,
    }


@pytest.mark.parametrize("change", [
    "empty", "short", "extra", "wrong-length", "duplicate", "invalid-id",
    "wrong-run", "wrong-mlflow", "wrong-case", "wrong-status", "lost-cancel", None,
])
def test_fixture_recovery_requires_three_distinct_bound_runs(
    monkeypatch: pytest.MonkeyPatch, tmp_path: Path, change: str | None
) -> None:
    rows = [_fixture_run(i) for i in range(3)]
    runs = [r["runId"] for r in rows]
    tracking = [r["mlflowRunId"] for r in rows]
    state = tmp_path / "initial.json"
    if change in {"empty", "short", "extra"}:
        size = {"empty": 0, "short": 2, "extra": 4}[change]
        runs = (runs + ["ar0_" + "a" * 32])[:size]
        tracking = (tracking + ["b" * 32])[:size]
    elif change == "wrong-length":
        tracking.append("b" * 32)
    elif change == "duplicate":
        tracking[1] = tracking[0]
    elif change == "invalid-id":
        runs[0] = "../runs"
    elif change == "wrong-run":
        rows[0]["runId"] = runs[1]
    elif change == "wrong-mlflow":
        rows[1]["mlflowRunId"] = tracking[0]
    elif change == "wrong-case":
        rows[1]["caseId"] = "success"
    elif change == "wrong-status":
        rows[2]["outcome"] = "task_error"
    elif change == "lost-cancel":
        rows[2]["cancelApplied"] = False
    state.write_text(json.dumps({"runs": runs, "mlflowRuns": tracking}), encoding="utf-8")
    calls = []

    def request(method: str, url: str):
        calls.append((method, url))
        return 200, rows[len(calls) - 1]

    monkeypatch.setattr(fixture_acceptance, "wait_ready", lambda: None)
    monkeypatch.setattr(fixture_acceptance, "request", request)
    if change is None:
        fixture_acceptance.recovery(state)
        assert calls == [("GET", f"{fixture_acceptance.CONTROL}/api/v1/runs/{r}") for r in runs]
    else:
        with pytest.raises(fixture_acceptance.AcceptanceFailure):
            fixture_acceptance.recovery(state)
        if change in {"empty", "short", "extra", "wrong-length", "duplicate", "invalid-id"}:
            assert not calls


@pytest.mark.parametrize("mode", ["view_degraded", "outbox_recovery", "worker_restart_recovery"])
def test_fixture_secondary_identity_is_saved_only_after_verification(
    monkeypatch: pytest.MonkeyPatch, tmp_path: Path, mode: str
) -> None:
    script = fixture_acceptance
    row = _fixture_run(0)
    if mode == "worker_restart_recovery":
        row.update(caseId="long_running_cancel", outcome="infrastructure_error",
                   inspectStatus="started", errorType="WorkerRestarted")
    state = tmp_path / "secondary.json"
    pending = {"runId": row["runId"]}
    script.write_state(state, pending)
    if mode == "outbox_recovery":
        monkeypatch.setattr(
            script, "wait_terminal_without_sync",
            lambda _: {**row, "evidenceState": "pending", "mlflowRunId": None},
        )
        script.outbox_terminal(state)
        pending = json.loads(state.read_bytes())
    monkeypatch.setattr(script, "wait_ready", lambda: None)
    monkeypatch.setattr(script, "request", lambda *_: (200, {"status": "degraded"}))
    monkeypatch.setattr(script, "create", lambda *_: (201, pending))
    monkeypatch.setattr(script, "wait_run", lambda _: row)
    monkeypatch.setattr(script, "verify_console_evidence", lambda _: None)

    def reject(_):
        raise script.AcceptanceFailure("tracking unavailable")

    monkeypatch.setattr(script, "verify_mlflow_run", reject)
    with pytest.raises(script.AcceptanceFailure, match="tracking unavailable"):
        getattr(script, mode)(state)
    assert json.loads(state.read_bytes()) == pending
    monkeypatch.setattr(script, "verify_mlflow_run", lambda _: None)
    getattr(script, mode)(state)
    result = json.loads(state.read_bytes())
    assert result["status"] == "passed"
    assert result["runId"] == row["runId"]
    assert result["mlflowRunId"] == row["mlflowRunId"]
    if mode == "outbox_recovery":
        assert result["offline"] == {"runId": row["runId"], "evidenceState": "pending"}


@pytest.mark.parametrize("attack", [
    "missing", "another-run", "synced", "early-id", "invalid-id", "wrong-case", "wrong-inspect",
])
def test_fixture_outbox_recovery_needs_offline_observation(
    monkeypatch: pytest.MonkeyPatch, tmp_path: Path, attack: str
) -> None:
    script = fixture_acceptance
    row = _fixture_run(0)
    state = tmp_path / "outbox.json"
    pending = {"runId": row["runId"]}
    if attack in {"another-run", "synced"}:
        pending["offline"] = {
            "runId": _fixture_run(1)["runId"] if attack == "another-run" else row["runId"],
            "evidenceState": "synced" if attack == "synced" else "failed",
        }
    elif attack == "invalid-id":
        pending["runId"] = "../runs"
    script.write_state(state, pending)
    monkeypatch.setattr(script, "wait_ready", lambda: pytest.fail("unexpected probe"))
    with pytest.raises(script.AcceptanceFailure):
        if attack in {"early-id", "wrong-case", "wrong-inspect"}:
            row["evidenceState"] = "failed"
            if attack != "early-id":
                row["mlflowRunId"] = None
                if attack == "wrong-case":
                    row["caseId"] = "task_error"
                else:
                    row["inspectStatus"] = "error"
            monkeypatch.setattr(script, "wait_terminal_without_sync", lambda _: row)
            script.outbox_terminal(state)
        else:
            script.outbox_recovery(state)
    assert json.loads(state.read_bytes()) == pending


@pytest.mark.parametrize("change", ["tracking-id", "control-tag", None])
def test_fixture_checks_actual_tracking_binding(monkeypatch: pytest.MonkeyPatch, change: str | None) -> None:
    row = _fixture_run(0)
    run = {
        "info": {"run_id": "a" * 32 if change == "tracking-id" else row["mlflowRunId"]},
        "data": {
            "params": [{"key": "claim_level", "value": "harness_only"},
                       {"key": "pack_status", "value": "fixture_only"}],
            "tags": [{"key": "modelmirror.run_id", "value":
                      "ar0_" + "b" * 32 if change == "control-tag" else row["runId"]}],
        },
    }
    replies = iter([(200, {"run": run}), (200, {"files": [{"path": "evidence/receipt.json"}]})])
    monkeypatch.setattr(fixture_acceptance, "request", lambda *_: next(replies))
    if change is None:
        fixture_acceptance.verify_mlflow_run(row)
    else:
        with pytest.raises(fixture_acceptance.AcceptanceFailure):
            fixture_acceptance.verify_mlflow_run(row)
