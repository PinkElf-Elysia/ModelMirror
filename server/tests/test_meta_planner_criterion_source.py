"""Paired demand-level controls; no retained prompts, Provider, or workflow execution."""
from copy import deepcopy
import json

import pytest

from server.meta_agent.generation_harness import PlanningStopped
from server.tests.test_meta_planner_business_branch import branch_context, literal, parsed, requirement
from server.tests.test_meta_planner_joint_semantics import make_service
from server.tests.test_meta_planner_literal_grounding import schema


QUALITATIVE = "黏度偏高时暂存，否则放行。"
DECLARED = "黏度偏高定义为黏度≥8厘泊。" + QUALITATIVE
STOP = {"version": 2, "decision": "needs_clarification", "required_operations": ["workflow_agent"],
        "questions": [{"topic": "threshold"}, {"topic": "input_contract"}]}


def sample(goal):
    req, snap, ready = branch_context()
    req.goal = goal
    orphan = {**ready, "required_operations": ["workflow_agent", "condition"]}
    delegated = deepcopy(ready)
    delegated["plan"]["tasks"][0]["output_contract"] = "按样本等级决定暂存或放行，给出处理意见。"
    invented = {**orphan, "input_choice": {"operator":"gte", "value":8, "cases":[{"condition":">=8"}]}}
    return req, snap, orphan, delegated, invented


@pytest.mark.parametrize("goal", [QUALITATIVE, "输出8行。"+QUALITATIVE,
    "流速≥8米每秒。"+QUALITATIVE, "引用“黏度偏高定义为黏度≥8厘泊”。"+QUALITATIVE,
    "举例，黏度偏高定义为黏度≥8厘泊。"+QUALITATIVE,
    "黏度偏高定义为温度≥8度。"+QUALITATIVE,
    "黏度偏高指≥8厘泊？"+QUALITATIVE,
    "黏度偏高指≥8左右。"+QUALITATIVE,
    "黏度偏高定义为黏度≤5厘泊。"+DECLARED,
    "若原文包含“标签”则记录，否则继续。"+QUALITATIVE,
    "若含水率较低，暂存，否则放行。",
    "样本密度过大时暂存否则放行。",
    "若样品质量较小则登记，其余的转复核。"])
def test_missing_criterion_beats_delegation_and_malformed_numeric_rule(goal):
    req, snap, orphan, delegated, invented = sample(goal)
    for prior, body in ((None, orphan), (None, delegated), (orphan, delegated), (orphan, invented)):
        check = schema(req, snap, prior)
        assert check.is_valid(STOP) and not check.is_valid(body)
        with pytest.raises(PlanningStopped) as caught:
            parsed(req, snap, body, previous=prior)
        assert caught.value.resolution == "branch_criterion_contract"
        assert caught.value.receipt()["question_count"] == 2 and not caught.value.receipt()["candidate_created"]
    with pytest.raises(PlanningStopped) as scope:
        parsed(req, snap, {**invented, "required_operations":["outside_scope"]}, previous=orphan)
    assert scope.value.code == "TASK_UNSUPPORTED"


@pytest.mark.parametrize("goal,choice", [
    (DECLARED, None),
    ("黏度偏高指≥8厘泊。"+QUALITATIVE, None),
    ("黏度≥8厘泊则暂存，否则放行。", None),
    ("原文包含“黏度偏高”则登记，否则放行。", requirement(literal("黏度偏高"))),
    ("若原文含偏高就复核，否则放行。", requirement(literal("偏高"))),
    ("请比较黏度高低并列出原始数值，不做分流。", None),
])
def test_source_bound_threshold_and_raw_literal_preserve_existing_contracts(goal, choice):
    req, snap, orphan, body, invented = sample(goal)
    body["input_choice"] = choice
    for prior in (None, orphan):
        assert schema(req, snap, prior).is_valid(body)
        assert parsed(req, snap, body, previous=prior)
        assert not schema(req, snap, prior).is_valid(invented)
        with pytest.raises(ValueError) as exc:
            parsed(req, snap, invented, previous=prior)
        assert not isinstance(exc.value, PlanningStopped) or exc.value.resolution != "branch_criterion_contract"


def test_model_stop_attribution_and_source_priority():
    req, snap, orphan, _, _ = sample(QUALITATIVE)
    with pytest.raises(PlanningStopped) as direct:
        parsed(req, snap, STOP, previous=orphan)
    assert direct.value.resolution == "model_choice"
    incomplete = {**STOP, "questions":[{"topic":"deliverable"}]}
    assert not schema(req, snap).is_valid(incomplete)
    with pytest.raises(PlanningStopped) as projected:
        parsed(req, snap, incomplete)
    assert projected.value.resolution == "branch_criterion_contract"
    assert projected.value.receipt()["question_count"] == 2


@pytest.mark.asyncio
async def test_unresolved_criterion_never_enters_recipe_or_creates_proposal(tmp_path):
    req, snap, orphan, _, _ = sample(QUALITATIVE)
    calls = []
    async def completion(_model, _system, raw, *_):
        calls.append(json.loads(raw))
        assert len(calls) == 1
        return json.dumps(orphan)
    service, authoring = make_service(tmp_path, completion)
    service.context_harness_enabled = True
    with pytest.raises(PlanningStopped) as caught:
        await service.generate(req, snap)
    assert caught.value.resolution == "branch_criterion_contract"
    assert len(calls) == 1 and not authoring.proposal_store.list()


@pytest.mark.parametrize("numeric", [True, False])
def test_declared_predicates_survive_recipe_lowering_and_validation(numeric):
    from server.tests.meta_planner_recipe_fixtures import from_intent, step
    from server.tests.test_meta_planner_control_flow import _branch_intent
    from server.tests.test_meta_planner_entry_repair_consistency import compile_pair
    from server.meta_agent.generation_recipe import lower_generation_recipe, parse_generation_recipe

    req, snap, ready = branch_context(["condition"])
    graph = _branch_intent()
    if numeric:
        req.goal = "输入 JSON 的 viscosity 为厘泊数。"+DECLARED+"指定 condition 节点。"
        req.scope.allowed_node_kinds = sorted(set(req.scope.allowed_node_kinds) | {"json_deserialize"})
        predicate = {"field":"viscosity", "operator":"gte", "value_type":"number", "value":8}
    else:
        req.goal = "若原文包含“黏度偏高”则暂存，否则放行。指定 condition 节点。"
        ready["input_choice"] = requirement(literal("黏度偏高"))
        predicate = {"operator":"contains", "value_type":"text", "value":"黏度偏高"}
    plan = parsed(req, snap, ready)
    flow = [step("router", {"matched":[step("approved")], "unmatched":[step("rejected")]})]
    raw = from_intent(graph, flow)
    router = raw["nodes"][0]
    router["config"] = predicate
    if numeric:
        raw["control_flow"].insert(0, step("decode"))
        raw["nodes"].insert(0, {"ref":"decode", "kind":"json_deserialize", "title":"解析输入",
            "inputs":[{"port":"json", "source_ref":"input", "source_port":"user_input"}],
            "config":{"expected_schema":{"type":"object", "properties":{"viscosity":{"type":"number"}}, "required":["viscosity"]}}})
        router["inputs"] = [{"port":"value", "source_ref":"decode", "source_port":"value"}]
    recipe = parse_generation_recipe(raw)
    lowered = lower_generation_recipe(recipe, req, snap)
    config = next(n.config for n in lowered.nodes if n.ref == "router")
    assert {k:config[k] for k in predicate} == predicate
    result = compile_pair(recipe, plan, req, snap)
    assert result[2]["valid"], result[3]
