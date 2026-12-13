"""Generation-side controls, unrelated to the frozen acceptance corpus."""
import pytest
from jsonschema import Draft202012Validator

from server.meta_agent.generation_harness import PlanningStopped
from server.tests.test_meta_planner_dependency_evidence import parse, prompt
from server.tests.test_meta_planner_router_evidence import validation_case
from server.tests.test_meta_planner_business_branch import branch_context


@pytest.mark.parametrize("repair", [False, True])
def test_capabilities_and_ready_router_evidence_are_not_the_same_list(repair):
    req, snap, wrong, fixed, _ = validation_case("condition")
    req.goal = "请按解析后的布尔字段 sealed 为两种样品分别写交接建议。坏数据终止。"
    packet = prompt(req, snap, wrong if repair else None)
    schema = packet["required_schema"]
    valid = Draft202012Validator(schema).is_valid
    ready_ops = schema["$defs"]["ReadyDecision"]["properties"]["required_operations"]["items"]
    assert "condition" not in ready_ops["enum"] and "multi_route" not in ready_ops["enum"]
    assert "condition" in schema["$defs"]["RequiredOperation"]["enum"]
    assert valid(fixed) and not valid(wrong)
    contract = packet["control_contract"]
    assert contract["execution_graph"] == "dag" and contract["priority_choice"] == "single_ordered_raw_input"
    assert contract["runtime_feedback"] == "unsupported" and contract["typed_value"] == "recipe_after_validation"
    assert contract["independent_choices"] == "prove_each_then_join_required_results"
    assert contract["question_rule"] in schema["$defs"]["ReadyDecision"]["properties"]["input_choice"]["description"]
    assert all(topic in contract["question_rule"] for topic in ("threshold", "branch_priority", "input_contract"))


@pytest.mark.parametrize("repair", [False, True])
def test_topology_stop_uses_existing_public_capability_receipt(repair):
    req, snap, wrong, _, _ = validation_case("condition")
    req.goal = "每次检查结束后把新测量结果交回前一步，直至合格，可重复任意次数。"
    reply = {"version": 2, "decision": "unsupported", "constraint": "workflow_cycle"}
    assert Draft202012Validator(prompt(req, snap, wrong if repair else None)["required_schema"]).is_valid(reply)
    with pytest.raises(PlanningStopped) as stopped:
        parse(req, reply, previous=wrong if repair else None)
    out = stopped.value.public_result()
    assert out["code"] == "TASK_UNSUPPORTED" and out["planning_decision"]["constraint"] == "capability"
    assert "回边" in out["planning_decision"]["summary"] and "生成调用" in out["planning_decision"]["summary"]
    assert out["planning_receipt"]["resolution"] == "model_choice"
    assert not out["planning_receipt"]["candidate_created"]


@pytest.mark.parametrize("goal, bounded", [
    ("当 mass>=3 则作一个判定；当 mass<12 则作另一个判定。", True),
    ("当 mass<12 则作一个判定；当 mass>=3 则作另一个判定。", True),
    ("当 mass>=3 且另一个字段 count<12 时核查。", False),
    ("样例“mass>=3 和 mass<12”。实际规则未给出。", False),
    ("当 mass>=12 或 mass<3 时标记。", False),
    ("当 mass>=3.5e2 或 mass<12 时标记。", False),
    ("当 mass>=3 或 mass<12 或 mass>20 时处理。", False),
    ("当 sensor.mass>=3 或 sensor.mass<12 时处理。", False),
    ("当 ratio * mass>=3 则作一个判定；当 mass<12 则作另一个判定。", False),
    ("当 mass>3 则作一个判定；当 mass<4 则作另一个判定。", False),
])
def test_priority_detail_is_a_bounded_projection_not_an_inferred_decision(goal, bounded):
    req, _, _, _, _ = validation_case()
    req.goal = goal
    initial = {"version": 2, "decision": "needs_clarification", "required_operations": [],
               "questions": [{"topic": "branch_priority"}]}
    with pytest.raises(PlanningStopped) as exc:
        parse(req, initial)
    question = exc.value.decision.questions[0].question
    assert ("数值范围" in question) is bounded
    if bounded:
        assert "3 ≤ mass < 12" in question
    assert len(exc.value.decision.questions) == 1
    _, _, _, ready, _ = validation_case()
    assert parse(req, ready)  # Two compatible predicates alone do not prove a business conflict.


def test_a_named_router_remains_selectable_and_no_extra_permissions_are_granted():
    req, snap, fixed = branch_context(["condition"])
    schema = prompt(req, snap)["required_schema"]
    assert Draft202012Validator(schema).is_valid(fixed)
    assert parse(req, fixed).generation_semantics.required_routers == ["condition"]
