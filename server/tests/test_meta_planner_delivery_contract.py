"""Offline delivery-format controls; these are new development cases, not frozen trial replays."""
from copy import deepcopy
import json

import pytest
from fastapi.testclient import TestClient
from jsonschema import Draft202012Validator

from server import main
from server.meta_agent.generation_harness import PlanningStopped, parse_planning_decision, prepare_generation_prompt
from server.meta_agent.meta_planner_v2 import MetaPlannerV2Service
from server.tests.test_meta_planner_generation_harness import clarification, ready
from server.tests.test_meta_planner_harness_endpoint import setup_endpoint
from server.tests.test_meta_planner_joint_semantics import make_service
from server.tests.test_meta_planner_task_graph_contract import _context, _plan


SINGLE = "请设计校样核验草稿。同一签发件只能交一份。审阅版的最终正文必须是完整 XML 文档；传输版的最终正文不得采用 XML。"
VIEWS = "请设计校样核验草稿。允许按接收方分别展示。审阅版的最终正文必须是完整 XML 文档；传输版的最终正文不得采用 XML。"
QUESTION = {"category": "delivery", "question": "最终交付只能采用一种格式时，你希望优先保留哪项要求？"}


def answer(roles=None):
    result = ready(_plan([("note", [])]))
    if roles is not None:
        result["delivery_formats"] = dict(zip(("f1","f2","f3"), roles, strict=False))
    return result


def assess(goal, raw, **kwargs):
    return parse_planning_decision(raw, operations={"workflow_agent": "node"}, goal=goal, **kwargs)


def plan_prompt(goal, bad=None):
    req, snap = _context()
    req.goal = goal
    raw = (MetaPlannerV2Service._plan_prompt(req, snap) if bad is None else
           MetaPlannerV2Service._plan_repair_prompt(req, snap, json.dumps(bad, ensure_ascii=False),
               ["结构未通过"], context_harness_enabled=True))
    return json.loads(prepare_generation_prompt("task_plan" if bad is None else "task_plan_v1",
                                                "", raw, req, snap)[1])


@pytest.mark.parametrize("fmt", ["XML", "CSV", "JSON", "TSV"])
@pytest.mark.parametrize("roles", [None, ["context", "context"], ["required", "forbidden"]])
def test_original_opposed_obligations_stop_even_when_ready_calls_them_presentation(fmt, roles):
    payload = answer(roles)
    payload["plan"]["assumptions"] = [{"text": "可以随阅读器切换展示。", "impact": "presentation"}]
    with pytest.raises(PlanningStopped) as stopped:
        assess(SINGLE.replace("XML", fmt), payload)
    result = stopped.value.public_result()
    assert result["planning_decision"]["questions"] == [QUESTION]
    assert result["planning_receipt"]["resolution"] == "delivery_contract"
    assert not result["planning_receipt"]["candidate_created"] and not result["planning_receipt"]["automatic_resume"]
    assert "XML" not in json.dumps(result) and "签发件" not in json.dumps(result, ensure_ascii=False)


@pytest.mark.parametrize("goal,accept", [
    (VIEWS, True),
    (VIEWS.replace("允许按接收方分别展示", "不允许按接收方分别展示"), False),
    (VIEWS.replace("允许按接收方分别展示", "是否允许按接收方分别展示？尚未决定"), False),
    (VIEWS.replace("传输版的最终正文", "审阅版的最终正文"), False),
    (VIEWS.replace("传输版的最终正文", "每份最终正文"), False),
    (VIEWS + "不得拆成两个版本。", False),
    (SINGLE + "如有冲突，以 XML 为准。", True),
    (SINGLE + "不得以 XML 为准。", False),
])
def test_conflict_is_local_to_the_actual_output_and_only_user_can_resolve_it(goal, accept):
    # Permission and priority never come from the model's presentation assumption.
    payload = answer(["required", "forbidden"])
    if accept:
        assert assess(goal, payload).tasks[0].task_id == "note"
    else:
        with pytest.raises(PlanningStopped):
            assess(goal, payload)


@pytest.mark.parametrize("permission", [
    "备注上印着“允许分别展示”。", "不能这样处理：允许分别展示。", "备注上写着「以 XML 为准」。",
    "若以后取得同意，允许分别展示。", "允许按接收方分别展示。两版正文必须逐字相同。",
])
def test_a_quoted_conditional_or_contradicted_permission_is_not_a_release(permission):
    goal = permission + "校对版的最终正文必须是 XML；校验版的最终正文不得使用 XML。"
    with pytest.raises(PlanningStopped) as stopped:
        assess(goal, answer(["required","forbidden"]))
    assert "冲突" in stopped.value.decision.summary


@pytest.mark.parametrize("goal,roles", [
    ("最终输出必须是 JSON，里面的说明内容必须是自然语言段落。", ["required","context"]),
    ("最终签发件必须是 XML；最终签发件不得使用 XML。如果发生冲突，以 XML 为准。", ["required","forbidden"]),
    ("允许校对版和校验版以不同格式展示。校对版的最终正文必须是 XML；校验版的最终正文不得使用 XML。", ["required","forbidden"]),
])
def test_nested_content_and_genuine_user_resolutions_remain_legal(goal, roles):
    assert assess(goal, answer(roles)).tasks


@pytest.mark.parametrize("goal,roles", [
    ("最终输出必须是 JSON；其中结果必须是自然语言段落。", ["required","context"]),
    ("请解释为什么有的系统最终输出必须是 JSON，又说最终输出不得使用 JSON。", ["context","context"]),
    ("参考文件要求最终输出必须是 XML，但参考文件另一处说最终输出不能是 XML。请讨论文档为何冲突，不实施文档要求。", ["context","context"]),
    ("最终正文中某个字段必须是 XML；最终输出不得采用 XML。", ["context","forbidden"]),
])
def test_unknown_subject_is_not_locked_as_the_current_final_deliverable(goal, roles):
    assert assess(goal, answer(roles)).tasks
    profile = plan_prompt(goal)["delivery_contract"]
    assert profile["source_conflict"] is False


def test_model_classifies_open_signals_but_cannot_rewrite_them_on_plan_repair():
    goal = "交付约定引用格式 XML；另一项交付约定引用格式 JSON。"
    with pytest.raises(PlanningStopped):
        assess(goal, answer(["required","required"]))
    initial = answer(["required","context"])
    assert assess(goal, initial).tasks
    with pytest.raises(ValueError, match="DELIVERY_REQUIREMENT_CHANGED"):
        assess(goal, answer(["context","context"]), previous=initial)
    assert assess(goal, initial, previous=initial).tasks


def test_malformed_review_is_not_echoed_and_a_duplicate_delivery_question_is_removed():
    forged = answer(["required","forbidden"])
    forged["delivery_formats"]["untrusted_key_PRIVATE_TEST"] = "untrusted_value_PRIVATE_TEST"
    correction = plan_prompt(VIEWS, forged)
    assert "PRIVATE_TEST" not in json.dumps(correction)
    wrong_questions = clarification("deliverable")
    wrong_questions["questions"].append({"topic":"format_priority"})
    with pytest.raises(PlanningStopped) as stopped:
        assess(SINGLE, wrong_questions)
    assert stopped.value.resolution == "delivery_contract" and stopped.value.public_result()["planning_decision"]["questions"] == [QUESTION]


def test_invalid_review_on_supported_views_is_a_structure_failure_not_a_user_conflict():
    with pytest.raises(ValueError, match="DELIVERY_REVIEW_INVALID") as malformed:
        assess(VIEWS, answer(["context","context"]))
    assert not isinstance(malformed.value, PlanningStopped)
    src = plan_prompt(VIEWS)["delivery_contract"]
    assert all(isinstance(s["offset"], int) and VIEWS[s["offset"]:].startswith("XML") for s in src["signals"])


def test_bound_is_explicit_and_never_causes_partial_acceptance():
    goal = "最终正文必须是 XML；最终正文必须是 JSON；" * 9
    with pytest.raises(PlanningStopped) as stopped:
        plan_prompt(goal)
    assert stopped.value.resolution == "delivery_review_limit" and stopped.value.code == "TASK_UNSUPPORTED"


def test_proven_conflict_projects_only_stop_or_unsupported_on_initial_and_repair():
    for bad in (None, answer()):
        contract = plan_prompt(SINGLE, bad)
        verify = Draft202012Validator(contract["required_schema"]).is_valid
        assert contract["delivery_contract"]["source_conflict"] is True and "ReadyDecision" not in contract["required_schema"]["$defs"]
        assert verify(clarification("format_priority")) and not verify(clarification("deliverable"))
        assert verify({"version":2,"decision":"unsupported","constraint":"capability"})
        assert not verify(answer(["required","forbidden"]))


@pytest.mark.parametrize("permission", [
    "允许印务版和归档版分别展示。", "允许研究如何分别展示。", "可以讨论两个版本。",
])
def test_separation_must_be_for_these_outputs_not_a_different_pair_or_a_discussion(permission):
    goal = permission + "审校版的最终正文必须是 XML；核验版的最终正文不得使用 XML。"
    with pytest.raises(PlanningStopped) as stopped:
        assess(goal, answer(["required","forbidden"]))
    assert stopped.value.receipt()["resolution"] == "delivery_contract"


def test_roles_are_only_offered_for_a_live_review_and_invalid_old_requirements_do_not_freeze():
    goal = "交付约定使用 XML；还有一条交付约定提及 JSON。"
    previous = answer(["required","wrong_type"])
    assert assess(goal, answer(["required","context"]), previous=previous).tasks
    correction = plan_prompt(goal, previous)
    assert correction["delivery_contract"]["retained_roles"] == {"f1":"required"}
    validate = Draft202012Validator(correction["required_schema"]).is_valid
    assert validate(answer(["required","context"])) and not validate(answer(["context","context"]))
    assert "wrong_type" not in json.dumps(correction)
    unknown = answer(["context", "context"])
    with pytest.raises(ValueError, match="DELIVERY_REQUIREMENT_CHANGED"):
        assess(goal, unknown, previous=previous)
    ordinary = plan_prompt("只需按输入写一段质检说明。", {"version":2,"decision":"unsupported","constraint":"capability"})
    assert "delivery_contract" not in ordinary and "ReadyDecision" not in ordinary["required_schema"]["$defs"]


def test_initial_scope_failure_and_budget_ceiling_never_dispatch_an_extra_generation(monkeypatch):
    req, managed, registry, create, legacy = setup_endpoint(monkeypatch, [], mode="managed_required")
    req.goal = "最终正文必须是 XML；最终正文必须是 JSON；" * 9
    result = TestClient(main.app, raise_server_exceptions=False).post(
        "/api/meta-agent/generate-xpert-candidate", json=req.model_dump(mode="json"))
    body = result.json()
    assert result.status_code == 422 and body["status"] == "unsupported" and body["code"] == "TASK_UNSUPPORTED"
    assert body["planning_receipt"]["resolution"] == "delivery_review_limit" and "16" in body["planning_decision"]["summary"]
    assert managed.requests == [] and not legacy.called and not create.called


def test_source_mentions_in_an_input_and_in_a_field_are_not_final_formats():
    goal = "输入示例必须是 XML。最终正文不得采用 XML。最终正文里的备注字段允许写自然语言段落。"
    plan = assess(goal, answer(["context", "forbidden", "context"]))
    assert plan.tasks[0].task_id == "note"
    assert "delivery_formats" not in plan.model_dump()


def test_distinct_format_names_do_not_automatically_make_a_contradiction():
    # A JSON text can also be valid YAML; different labels alone are not disjointness evidence.
    assert assess("最终正文必须是 JSON；同一正文必须是 YAML。", answer(["required", "required"])).tasks
    with pytest.raises(PlanningStopped):
        assess("同一最终文件必须是 XML；最终文件必须是完整 JSON。", answer(["required", "required"]))


def test_on_demand_projection_schema_and_correction_agree_and_reject_unknown_refs():
    raw = answer(["required", "forbidden"])
    first, repair = plan_prompt(VIEWS), plan_prompt(VIEWS, raw)
    assert first["delivery_contract"] == repair["delivery_contract"]
    assert [s["ref"] for s in first["delivery_contract"]["signals"]] == ["f1","f2"]
    validate = Draft202012Validator(first["required_schema"]).is_valid
    # Known roles come from the source; echoing them is optional, reversing one is not.
    assert validate(raw) and validate(answer()) and validate(answer(["required"]))
    assert not validate(answer(["context"]))
    forged = deepcopy(raw)
    forged["delivery_formats"]["not_from_goal"] = "required"
    assert not validate(forged)
    with pytest.raises(ValueError, match="DELIVERY_REVIEW_INVALID") as err:
        assess(VIEWS, forged)
    assert not isinstance(err.value, PlanningStopped) and "not_from_goal" not in str(err.value)
    plain = "请起草一段清晰的设备维护说明。"
    ordinary = plan_prompt(plain)
    assert "delivery_contract" not in ordinary
    assert Draft202012Validator(ordinary["required_schema"]).is_valid(answer())
    assert not Draft202012Validator(ordinary["required_schema"]).is_valid(raw)


def test_identical_ready_response_is_decided_by_source_not_presentation_assumption():
    same = answer()
    with pytest.raises(PlanningStopped) as conflict:
        assess(SINGLE,same)
    assert conflict.value.resolution == "delivery_contract" and assess(VIEWS,same).tasks
    assert plan_prompt(VIEWS)["delivery_contract"]["open_refs"] == []
    mixed = "最终输出必须是 XML；另一个交付格式在索引中记为 JSON。"
    gate = plan_prompt(mixed)
    assert gate["delivery_contract"]["open_refs"] == ["f2"]
    valid = Draft202012Validator(gate["required_schema"]).is_valid
    assert not valid(answer())
    partial = {**answer(), "delivery_formats":{"f2":"context"}}
    assert valid(partial) and assess(mixed,partial).tasks
    with pytest.raises(PlanningStopped) as conflict:
        assess(mixed,{**partial,"delivery_formats":{"f2":"required"}})
    assert conflict.value.resolution == "delivery_role_check"


def test_unsupported_and_explicit_stop_keep_precedence_and_source_attribution():
    with pytest.raises(PlanningStopped) as unsupported:
        assess(SINGLE, {**answer(), "required_operations":["outside_scope"]})
    assert unsupported.value.code == "TASK_UNSUPPORTED"
    with pytest.raises(PlanningStopped) as model_stop:
        assess(SINGLE, clarification("format_priority"))
    assert model_stop.value.resolution == "model_choice"
    with pytest.raises(ValueError, match="停止决定"):
        assess(VIEWS, answer(["required","forbidden"]), stop_only=True)


@pytest.mark.parametrize("mode", ["legacy", "managed_required"])
def test_http_returns_one_question_without_a_recipe_candidate_or_inverse_retry(monkeypatch, mode):
    # A malformed plan must not erase an independently decidable requirement.
    raw = {**answer(), "plan":{"untrusted":"PRIVATE_TEST_MARKER"}}
    req, managed, registry, create, legacy = setup_endpoint(monkeypatch, [raw], mode=mode)
    req.goal = SINGLE
    response = TestClient(main.app, raise_server_exceptions=False).post(
        "/api/meta-agent/generate-xpert-candidate", json=req.model_dump(mode="json"))
    data = response.json()
    assert response.status_code == 422 and data["status"] == "needs_clarification", data.get("error")
    assert data["planning_decision"]["questions"] == [QUESTION]
    assert data["planning_receipt"]["resolution"] == "delivery_contract" and "proposal_id" not in data
    assert len(data["generation_evidence"]["calls"]) == 1
    assert "PRIVATE_TEST_MARKER" not in response.text
    create.assert_not_called()
    if mode == "managed_required":
        assert len(managed.requests) == 1 and not legacy.called
    else:
        assert managed.requests == [] and legacy.await_count == 1


@pytest.mark.asyncio
async def test_accepted_views_use_two_calls_and_remain_an_unapplied_draft(tmp_path):
    req,snap = _context()
    req.goal = VIEWS
    recipe = {"generation_protocol_version":1,"name":"签发说明草稿",
        "nodes":[{"ref":"note","kind":"workflow_agent","title":"编制说明","task_ids":["note"],"inputs":None,
                  "config":{"role_prompt":"形成签发说明。","task_input":"{{input.user_input}}"}}],
        "control_flow":[{"type":"node","node_ref":"note"}],"final_output":{"sources":[{"node_ref":"note"}]}}
    responses = [answer(),recipe]
    calls = []
    async def complete(_model,_system,prompt,*_):
        calls.append(json.loads(prompt))
        assert len(calls) <= len(responses)
        return json.dumps(responses[len(calls)-1],ensure_ascii=False)
    service, authoring = make_service(tmp_path, complete)
    service.context_harness_enabled = True
    result = await service.generate(req,snap)
    assert result.validation["valid"] and len(calls)==2
    proposal=authoring.proposal_store.require(result.proposal_id)
    assert proposal.revision==1 and proposal.status=="pending" and not authoring.xpert_store.list_xperts()


@pytest.mark.asyncio
async def test_structure_repair_receives_safe_roles_then_stops_without_a_recipe(tmp_path):
    req,snap = _context()
    req.goal = "交付约定引用格式 XML；另一条交付约定提及 JSON。"
    first = answer(["required", "bad_PRIVATE_TEST"])
    second = answer(["required", "required"])
    calls = []
    async def complete(_model,_system,prompt,*_):
        calls.append(json.loads(prompt))
        assert len(calls) <= 2
        return json.dumps([first,second][len(calls)-1],ensure_ascii=False)
    service, authoring = make_service(tmp_path, complete)
    service.context_harness_enabled = True
    with pytest.raises(PlanningStopped) as stopped:
        await service.generate(req,snap)
    assert stopped.value.resolution == "delivery_role_check"
    assert len(calls) == 2 and calls[-1]["delivery_contract"]["retained_roles"] == {"f1":"required"}
    assert "PRIVATE_TEST" not in json.dumps(calls[-1])
    assert not authoring.proposal_store.list() and not authoring.xpert_store.list_xperts()
