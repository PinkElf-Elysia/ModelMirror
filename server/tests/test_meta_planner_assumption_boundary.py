"""Unverified assumptions cannot authorize business defaults, regardless of wording."""
from copy import deepcopy
import json

from fastapi.testclient import TestClient
import httpx
from jsonschema import Draft202012Validator
import pytest

from server import main
from server.meta_agent.generation_harness import PlanningStopped, parse_planning_decision, prepare_generation_prompt
from server.meta_agent.meta_planner_v2 import MetaPlannerV2Service
from server.meta_agent.schemas import MetaPlannerTaskPlan
from server.tests.test_meta_planner_generation_harness import clarification, ready
from server.tests.test_meta_planner_harness_endpoint import setup_endpoint
from server.tests.test_meta_planner_write_generation_failures import _forbid_records
from server.tests.test_meta_planner_task_graph_contract import _context, _plan


@pytest.fixture(autouse=True)
def offline_only(monkeypatch):
    _forbid_records(monkeypatch)
    def denied(*args, **kwargs):
        pytest.fail("禁止真实 HTTP 和 Provider；只允许内存 ASGI 测试传输。")
    monkeypatch.setattr(httpx.HTTPTransport, "handle_request", denied)
    monkeypatch.setattr(httpx.AsyncHTTPTransport, "handle_async_request", denied)


def assess(payload, **kwargs):
    return parse_planning_decision(payload, operations={"workflow_agent": "node", "condition": "node"}, **kwargs)


def prompt(previous=None):
    request, snapshot = _context()
    request.goal = "按风险强弱选择审核方式，生成工作流草稿。"
    raw = (MetaPlannerV2Service._plan_prompt(request, snapshot) if previous is None else
           MetaPlannerV2Service._plan_repair_prompt(request, snapshot, json.dumps(previous),
                ["输入结构无效"], context_harness_enabled=True))
    system, raw = prepare_generation_prompt("task_plan" if previous is None else "task_plan_v1",
                                           "", raw, request, snapshot)
    return system, json.loads(raw)


def assumption(text):
    payload = ready(_plan([("assess", [])]))
    payload["required_operations"] = ["condition", "workflow_agent"]
    payload["plan"]["assumptions"] = [{"text": text, "impact": "presentation"}]
    return payload


@pytest.mark.parametrize("text", [
    "没有明确分界，以五十公里判断是否升级。",
    "按惯例将折扣确定为百分之十五。",
    "Choose the escalation cutoff as 0.7 by default.",
    "风险分档由系统采用行业常用值。",
    "金额阈值未指定，默认 3200 元。",
    "默认可以发送到另一部门。",
    "输入未指定，假设包含 score:number。",
    "展示时隐藏不符合条件的明细。",
    "PRIVATE_TEST 未确定的假设，不应进入公共回执。",
])
def test_presentation_label_does_not_prove_a_free_text_assumption_is_safe(text):
    raw = assumption(text)
    before = deepcopy(raw)
    with pytest.raises(PlanningStopped) as stopped:
        assess(raw)
    assert stopped.value.resolution == "assumption_contract"
    assert stopped.value.receipt()["candidate_created"] is False
    assert not Draft202012Validator(prompt()[1]["required_schema"]).is_valid(raw)
    assert text not in json.dumps(stopped.value.public_result(), ensure_ascii=False)
    assert raw == before


def test_finite_options_match_runtime_and_do_not_invent_business_values():
    system, payload = prompt()
    schema = payload["required_schema"]
    choices = schema["$defs"]["PresentationAssumption"]["properties"]["text"]["enum"]
    assert 1 <= len(choices) <= 5
    assert all(choice in system for choice in choices)
    for text in choices:
        raw = assumption(text)
        raw["required_operations"] = ["workflow_agent"]
        assert Draft202012Validator(schema).is_valid(raw)
        assert assess(raw).assumptions == [text]
    raw["plan"]["assumptions"] = []
    assert Draft202012Validator(schema).is_valid(raw) and assess(raw).tasks


def test_plan_correction_cannot_erase_an_unverified_assumption():
    previous = assumption("由系统设定一个未确认的业务值。")
    revised = ready(_plan([("assess", [])]))
    with pytest.raises(PlanningStopped):
        assess(revised, previous=previous)
    _, projected = prompt(previous)
    assert not Draft202012Validator(projected["required_schema"]).is_valid(revised)
    assert projected["assumption_contract"]["unverified_retained"] is True


@pytest.mark.parametrize("impact", [None, "threshold", "unrecognized"])
@pytest.mark.parametrize("correction", [False, True])
def test_wrong_or_missing_impact_cannot_turn_unknown_business_text_into_a_format_repair(impact, correction):
    previous = assumption("没有确认依据，默认使用一个行业分档标准。")
    if impact is None:
        previous["plan"]["assumptions"][0].pop("impact")
    else:
        previous["plan"]["assumptions"][0]["impact"] = impact
    with pytest.raises(PlanningStopped) as stopped:
        if correction:
            revised = deepcopy(previous)
            revised["plan"]["assumptions"] = []
            assess(revised, previous=previous)
        else:
            assess(previous)
    assert stopped.value.resolution == "assumption_contract"
    _, projected = prompt(previous)
    assert projected["assumption_contract"]["unverified_retained"] is True
    assert projected["stop_only"] is True


def test_supported_scope_denial_still_precedes_assumption_review():
    raw = assumption("默认允许删除。")
    raw["required_operations"] = ["data_table_delete"]
    with pytest.raises(PlanningStopped) as stopped:
        assess(raw)
    assert stopped.value.code == "TASK_UNSUPPORTED" and stopped.value.resolution == "scope_check"


def test_existing_saved_plan_remains_readable_without_reinterpretation():
    saved = _plan([("assess", [])]).model_dump(mode="json")
    saved["assumptions"] = ["旧版本自由文本假设，保留原记录。"]
    assert MetaPlannerTaskPlan.model_validate(saved).model_dump(mode="json") == saved


def test_threshold_and_input_structure_have_distinct_bounded_questions():
    raw = clarification("threshold")
    raw["questions"].append({"topic": "input_contract"})
    assert Draft202012Validator(prompt()[1]["required_schema"]).is_valid(raw)
    with pytest.raises(PlanningStopped) as stopped:
        assess(raw)
    assert stopped.value.resolution == "model_choice"
    assert stopped.value.receipt()["question_count"] == 2
    assert "单位" in stopped.value.decision.questions[0].question
    assert "字段" in stopped.value.decision.questions[1].question


@pytest.mark.parametrize("mode", ["legacy", "managed_required"])
@pytest.mark.parametrize("model_stops", [False, True])
def test_endpoint_stops_after_one_mock_completion_without_creating_a_candidate(monkeypatch, mode, model_stops):
    raw = clarification("threshold") if model_stops else assumption("边界未确定，按约定俗成的方式处理。")
    request, managed, registry, create, legacy = setup_endpoint(monkeypatch, [raw], mode=mode)
    request.goal = "按风险强弱选择处理方式，先给工作流草稿。"
    result = TestClient(main.app, raise_server_exceptions=False).post(
        "/api/meta-agent/generate-xpert-candidate", json=request.model_dump(mode="json"))
    body = result.json()
    assert result.status_code == 422 and body["status"] == "needs_clarification", body
    assert body["planning_receipt"]["resolution"] == ("model_choice" if model_stops else "assumption_contract")
    assert body["planning_receipt"]["candidate_created"] is False
    assert body["planning_receipt"]["automatic_resume"] is False
    assert len(body["generation_evidence"]["calls"]) == 1
    assert len(managed.requests) + legacy.await_count == 1
    create.assert_not_called()
