"""Offline source-grounded implementation choices, independent of held-out goals."""
from copy import deepcopy
import json

import pytest
from jsonschema import Draft202012Validator

from server.meta_agent.generation_harness import PlanningStopped, prepare_generation_prompt
from server.meta_agent.meta_planner_v2 import MetaPlannerV2Service
from server.tests.test_meta_planner_dependency_evidence import audit_case, parse, prompt, sample_recipe
from server.tests.test_meta_planner_joint_semantics import make_service
from server.tests.test_meta_planner_planning_consistency import offline_only


BUSINESS_QUOTE = "有加印字样另核签章，否则核对版面"


def mistaken_pin():
    req, snap, fixed = audit_case()
    fixed["required_operations"] = ["condition", "multi_route"]
    fixed["router_requirements"] = {}
    wrong = deepcopy(fixed)
    wrong["router_requirements"] = {"condition": BUSINESS_QUOTE}
    return req, snap, wrong, fixed


def validator(req, snap, old=None):
    schema = prompt(req, snap, old)["required_schema"]
    Draft202012Validator.check_schema(schema)
    return Draft202012Validator(schema)


def test_business_choice_is_not_a_source_grounded_fixed_implementation():
    req, snap, wrong, fixed = mistaken_pin()
    with pytest.raises(ValueError, match="TASK_BRANCH_ROUTER_UNGROUNDED"):
        parse(req, wrong)
    for old in (None, wrong):
        check = validator(req, snap, old)
        assert not check.is_valid(wrong)
        assert check.is_valid(fixed)
        assert "InputTextChoice" in check.schema["$defs"]
        field = check.schema["$defs"]["ReadyDecision"]["properties"]["router_requirements"]
        assert field["properties"] == {} and field["additionalProperties"] is False
    corrected = parse(req, fixed, previous=wrong).generation_semantics
    assert corrected.required_routers == []
    assert corrected.input_choice.model_dump(mode="json") == fixed["input_choice"]
    assert corrected.result_inputs == {"publish_note": ["date", "review"]}


def test_correction_feedback_names_the_field_without_discarding_business_work():
    req, snap, wrong, _ = mistaken_pin()
    frozen = deepcopy(wrong)
    body = prompt(req, snap, wrong)
    feedback = body["router_requirement_feedback"]
    assert feedback["issues"] == [{
        "path": ["router_requirements", "condition"], "code": "TASK_BRANCH_ROUTER_UNGROUNDED",
        "quote_grounded": False, "source_name_available": False,
        "operation_declared": True, "operation_authorized": True,
        "correction": "remove_ungrounded_pin",
    }]
    assert feedback["preserve"] == ["input_choice", "plan.tasks", "plan.tasks[].depends_on", "plan.tasks[].result_inputs"]
    assert json.loads(body["invalid_task_plan"])["input_choice"] == wrong["input_choice"]
    assert wrong == frozen
    assert "router_requirement_feedback" not in prompt(req, snap)


@pytest.mark.parametrize("kind,name", [
    ("condition", "condition"), ("condition", "路由"),
    ("multi_route", "multi_route"), ("multi_route", "多路分派"),
])
def test_initial_and_repair_schema_only_offer_names_witnessed_in_the_goal(kind, name):
    req, snap, _, fixed = mistaken_pin()
    req.goal += f"必须使用 {name} 节点。"
    fixed["router_requirements"] = {kind: name}
    for old in (None, fixed):
        check = validator(req, snap, old)
        field = check.schema["$defs"]["ReadyDecision"]["properties"]["router_requirements"]
        assert field["properties"] == {kind: {"type": "string", "enum": [name]}}
        assert check.is_valid(fixed)
        assert parse(req, fixed).generation_semantics.required_routers == [kind]
        forged = {**fixed, "router_requirements": {kind: "伪造原文"}}
        assert not check.is_valid(forged)
        with pytest.raises(ValueError, match="TASK_BRANCH_ROUTER_UNGROUNDED"):
            parse(req, forged)
        undeclared = {**fixed, "required_operations": []}
        assert not check.is_valid(undeclared)
        with pytest.raises(ValueError, match="TASK_BRANCH_ROUTER_UNGROUNDED"):
            parse(req, undeclared)
    assert "router_requirement_feedback" not in prompt(req, snap, fixed)
    with pytest.raises(ValueError, match="TASK_BRANCH_REQUIREMENT_DROPPED"):
        parse(req, {**fixed, "router_requirements": {}}, previous=fixed)


def test_grounded_historical_long_quotes_remain_readable_without_rewriting():
    req, snap, _, fixed = mistaken_pin()
    quote = "此处分支必须使用 condition 节点，不是仅生成建议。"
    req.goal += quote
    fixed["router_requirements"] = {"condition": quote}
    before = deepcopy(fixed)
    assert parse(req, fixed).generation_semantics.required_routers == ["condition"]
    assert "router_requirement_feedback" not in prompt(req, snap, fixed)
    assert fixed == before


@pytest.mark.parametrize("embedded", ["precondition", "condition_value", "xcondition2"])
def test_a_quote_cannot_remove_source_word_boundaries_to_invent_a_node_name(embedded):
    req, snap, _, fixed = mistaken_pin()
    req.goal += f"材料字段 {embedded} 原样保留。"
    fixed["router_requirements"] = {"condition": "condition"}
    assert not validator(req, snap).is_valid(fixed)
    with pytest.raises(ValueError, match="TASK_BRANCH_ROUTER_UNGROUNDED"):
        parse(req, fixed)


@pytest.mark.parametrize("damage", ["choice", "literal", "target", "result"])
def test_removing_an_unproven_pin_cannot_remove_proven_business_requirements(damage):
    req, _, wrong, fixed = mistaken_pin()
    if damage == "choice":
        fixed["input_choice"] = None
    elif damage == "literal":
        fixed["input_choice"]["cases"][0]["text"] = "日期"
    elif damage == "target":
        fixed["input_choice"]["default_task_id"] = "date"
    else:
        fixed["plan"]["tasks"][-1]["result_inputs"] = ["review"]
    with pytest.raises(ValueError, match="TASK_BRANCH_REQUIREMENT_CHANGED|TASK_RESULT_REQUIREMENT_DROPPED"):
        parse(req, fixed, previous=wrong)


def test_required_operation_feedback_preserves_a_grounded_pin():
    req, snap, _, fixed = mistaken_pin()
    req.goal += "必须使用 condition。"
    fixed.update(required_operations=[], router_requirements={"condition": "condition"})
    issue = prompt(req, snap, fixed)["router_requirement_feedback"]["issues"][0]
    assert issue["quote_grounded"] and issue["source_name_available"]
    assert not issue["operation_declared"] and issue["correction"] == "declare_authorized_operation"
    repaired = {**fixed, "required_operations": ["condition"]}
    assert parse(req, repaired, previous=fixed).generation_semantics.required_routers == ["condition"]


def test_projection_does_not_authorize_a_named_but_unavailable_router():
    req, snap, _, fixed = mistaken_pin()
    req.goal += "必须使用 multi_route 节点。"
    req.scope.allowed_node_kinds.remove("multi_route")
    fixed.update(required_operations=[], router_requirements={"multi_route": "multi_route"})
    assert not validator(req, snap).is_valid(fixed)
    with pytest.raises(PlanningStopped) as stopped:
        parse(req, fixed)
    assert stopped.value.receipt()["resolution"] == "scope_check"


@pytest.mark.asyncio
@pytest.mark.parametrize("mode", ["fixed", "missing_result", "repeat_wrong"])
async def test_plan_correction_reaches_full_recipe_validation_without_a_fourth_call(tmp_path, mode):
    req, snap, wrong, fixed = mistaken_pin()
    replies = [wrong, wrong if mode == "repeat_wrong" else fixed, sample_recipe(missing=mode == "missing_result")]
    frozen = deepcopy(replies)
    calls = []

    async def completion(model, system, raw, *_):
        calls.append(json.loads(raw))
        assert model == req.planner_model_id and len(calls) <= 3
        assert "普通分流" in system if len(calls) < 3 else True
        return json.dumps(replies[len(calls)-1], ensure_ascii=False)

    service, authoring = make_service(tmp_path, completion)
    service.context_harness_enabled = True
    if mode == "repeat_wrong":
        with pytest.raises(ValueError, match="Task-plan repair failed.*TASK_BRANCH_ROUTER_UNGROUNDED"):
            await service.generate(req, snap)
        assert len(calls) == 2
    else:
        result = await service.generate(req, snap)
        assert len(calls) == 3
        proposal = authoring.proposal_store.require(result.proposal_id)
        assert proposal.status == "pending" and proposal.revision == 1
        report = proposal.payload["meta_planner_report"]
        assert report["repair_protocol"] == "task_plan_v1" and "joint_repair" not in report
        semantics = calls[2]["task_constraints"]["generation_semantics"]
        assert semantics["required_routers"] == [] and semantics["input_choice"] == fixed["input_choice"]
        assert semantics["result_inputs"] == {"publish_note": ["date", "review"]}
        assert report["plan"]["generation_semantics"] == semantics
        assert result.validation["valid"] is (mode == "fixed")
        proof = report["generation_diagnostics"][-1]["planning_consistency"]["checks"][-1]
        assert proof["result_consumption"]["status"] == ("failed" if mode == "missing_result" else "passed")
    assert calls[1]["router_requirement_feedback"]["issues"][0]["path"] == ["router_requirements", "condition"]
    assert replies == frozen and not authoring.xpert_store.list_xperts()


def test_stop_only_repair_does_not_offer_ready_or_router_corrections():
    req, snap, wrong, _ = mistaken_pin()
    original = json.loads(MetaPlannerV2Service._plan_repair_prompt(req, snap, json.dumps(wrong),
        ["合成错误"], context_harness_enabled=True))
    original["stop_only"] = True
    body = json.loads(prepare_generation_prompt("task_plan_v1", "", json.dumps(original), req, snap)[1])
    assert "router_requirement_feedback" not in body
    assert "ReadyDecision" not in body["required_schema"]["$defs"]
