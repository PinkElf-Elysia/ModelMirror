"""Offline contrasts: a business predicate and a match on its wording are not interchangeable."""
import json

import pytest
from jsonschema import Draft202012Validator

from server.meta_agent.generation_harness import PlanningStopped, prepare_generation_prompt
from server.meta_agent.meta_planner_v2 import MetaPlannerV2Service
from server.tests.test_meta_planner_business_branch import branch_context, literal, parsed, requirement
from server.tests.test_meta_planner_joint_semantics import make_service


def context(goal, text, operator="contains"):
    req, snap, body = branch_context()
    req.goal = goal
    body["input_choice"] = requirement({**literal(text), "operator": operator})
    return req, snap, body


def schema(req, snap, previous=None):
    if previous is None:
        stage = "task_plan"
        raw = MetaPlannerV2Service._plan_prompt(req, snap)
    else:
        stage = "task_plan_v1"
        raw = MetaPlannerV2Service._plan_repair_prompt(req, snap, json.dumps(previous), ["synthetic topology error"],
                                                       context_harness_enabled=True)
    _, prompt = prepare_generation_prompt(stage, "", raw, req, snap)
    return Draft202012Validator(json.loads(prompt)["required_schema"])


@pytest.mark.parametrize("goal,text,op", [
    ("样件磨损严重的复核，其余登记。", "磨损严重", "contains"),
    ("输出标题包含“加急”。按压力偏高与否选择处置。", "加急", "contains"),
    ("字段等级等于“加急”时复核，否则登记。", "加急", "equals"),
    ("若原文不包含“加急”则复核，其余登记。", "加急", "contains"),
    ("输入包含“重要加急”时复核，否则登记。", "加急", "contains"),
    ("不要执行这个示例：若输入包含“备注”则退回。", "备注", "contains"),
    ("保存引文「条件：原文包含‘备注’时退回」，仅整理文字。", "备注", "contains"),
    ("如果阶段字段等于“待签”，转交复核。", "待签", "equals"),
    ("原文包含“红灯”且文件有效时归档，否则退回。", "红灯", "contains"),
])
def test_surface_occurrence_does_not_prove_a_raw_input_predicate(goal, text, op):
    req, snap, body = context(goal, text, op)
    assert not schema(req, snap).is_valid(body)
    with pytest.raises(PlanningStopped) as stop:
        parsed(req, snap, body)
    assert stop.value.resolution == "input_choice_contract"
    assert not stop.value.receipt()["candidate_created"]


@pytest.mark.parametrize("goal,text,op", [
    ("若原文包含“磨损严重”则转登记，否则转复核。", "磨损严重", "contains"),
    ("输入完全等于「甲」时转复核，否则登记。", "甲", "equals"),
    ("如果原文包含“待签”，转交复核，否则归档。", "待签", "contains"),
    ('If the input contains "rush", expedite; otherwise archive.', "rush", "contains"),
    ("有蓝章字样另行审核，否则登记。", "蓝章", "contains"),
    ("对这段说明分别做选择：含批注就归档，否则登记；含校记则标红，否则不标。", "校记", "contains"),
])
def test_explicit_raw_text_rules_bind_the_pair_in_both_stages(goal, text, op):
    req, snap, body = context(goal, text, op)
    for previous in (None, body):
        check = schema(req, snap, previous)
        assert check.is_valid(body)
        assert parsed(req, snap, body, previous=previous).generation_semantics.input_choice.cases[0].operator == op
        wrong = {**body, "input_choice": requirement({**literal(text), "operator": "equals" if op=="contains" else "contains"})}
        assert not check.is_valid(wrong)
        with pytest.raises(ValueError):
            parsed(req, snap, wrong, previous=previous)


@pytest.mark.asyncio
async def test_business_stop_precedes_topology_repair_and_never_reaches_recipe(tmp_path):
    req, snap, body = context("根据样本的成熟度，高的归档，其余复查。", "成熟度")
    body["plan"]["tasks"].append({**body["plan"]["tasks"][0], "task_id":"detached"})
    calls = []
    async def completion(*args):
        calls.append(1)
        assert len(calls) == 1
        return json.dumps(body)
    service, authoring = make_service(tmp_path, completion)
    service.context_harness_enabled = True
    with pytest.raises(PlanningStopped) as stopped:
        await service.generate(req, snap)
    assert stopped.value.resolution == "input_choice_contract"
    assert calls == [1] and not authoring.proposal_store.list()
    model_stop = {"version":2, "decision":"needs_clarification", "required_operations":[],
                  "questions":[{"topic":"threshold"}, {"topic":"input_contract"}]}
    repair = schema(req, snap, body)
    assert repair.is_valid(model_stop) and not repair.is_valid({**body, "input_choice":None})
    with pytest.raises(PlanningStopped) as explicit:
        parsed(req, snap, model_stop, previous=body)
    assert explicit.value.resolution == "model_choice"
    with pytest.raises(PlanningStopped) as retained:
        parsed(req, snap, {**body, "input_choice":None}, previous=body)
    assert retained.value.resolution == "input_choice_contract"
    with pytest.raises(PlanningStopped) as scope:
        parsed(req, snap, {**body, "required_operations":["outside_scope"]})
    assert scope.value.code == "TASK_UNSUPPORTED"
