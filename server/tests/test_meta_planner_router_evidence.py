"""Separate validation failure from witnessed business routing, without a Provider."""
from copy import deepcopy
import json

import pytest
from jsonschema import Draft202012Validator

from server.meta_agent.generation_harness import PlanningStopped, prepare_generation_prompt
from server.meta_agent.meta_planner_v2 import MetaPlannerV2Service
from server.meta_agent.schemas import MetaPlannerTaskPlan
from server.tests.test_meta_planner_business_branch import branch_context, literal, requirement
from server.tests.test_meta_planner_dependency_evidence import parse, prompt
from server.tests.test_meta_planner_generation_harness import ready
from server.tests.test_meta_planner_joint_semantics import make_service
from server.tests.test_meta_planner_planning_consistency import offline_only
from server.tests.test_meta_planner_typed_input_feedback import typed_case


ERROR = "TASK_BRANCH_ROUTER_EVIDENCE_REQUIRED"


def validation_case(*routers):
    recipe, plan, req, snap = typed_case()
    req.goal = "Validate the supplied JSON fields and describe the values. Invalid types must stop, not select another business task."
    fixed = ready(plan)
    fixed.update(required_operations=["json_deserialize", "workflow_agent"], router_requirements={})
    wrong = deepcopy(fixed)
    wrong["required_operations"].extend(routers)
    return req, snap, wrong, fixed, recipe


@pytest.mark.parametrize("routers", [("condition",), ("multi_route",), ("condition", "multi_route")])
def test_unwitnessed_router_operations_are_rejected_before_becoming_fixed_requirements(routers):
    req, _, wrong, _, _ = validation_case(*routers)
    frozen = deepcopy(wrong)
    with pytest.raises(ValueError, match=ERROR):
        parse(req, wrong)
    assert wrong == frozen


@pytest.mark.parametrize("kind", ["condition", "multi_route"])
@pytest.mark.parametrize("has_previous", [False, True])
def test_initial_and_correction_schema_enforce_the_same_router_evidence(kind, has_previous):
    req, snap, wrong, fixed, _ = validation_case(kind)
    schema = prompt(req, snap, wrong if has_previous else None)["required_schema"]
    Draft202012Validator.check_schema(schema)
    check = Draft202012Validator(schema)
    assert not check.is_valid(wrong)
    assert check.is_valid(fixed)


@pytest.mark.parametrize("kind", ["condition", "multi_route"])
@pytest.mark.parametrize("quotes", [{}, None])
def test_plan_correction_can_remove_only_an_unwitnessed_implementation(kind, quotes):
    req, _, wrong, fixed, _ = validation_case(kind)
    if quotes is None:
        wrong.pop("router_requirements")
    corrected = parse(req, fixed, previous=wrong)
    semantics = corrected.generation_semantics
    assert semantics is None or not getattr(semantics, "required_routers", [])
    assert corrected.tasks[0].task_id == fixed["plan"]["tasks"][0]["task_id"]


def test_feedback_identifies_all_unwitnessed_operations_without_guessing_business_intent():
    req, snap, wrong, _, _ = validation_case("condition", "multi_route")
    wrong.pop("router_requirements")
    before = deepcopy(wrong)
    feedback = prompt(req, snap, wrong)["router_requirement_feedback"]
    assert {i["code"] for i in feedback["issues"]} == {ERROR}
    assert [i["path"] for i in feedback["issues"]] == [["required_operations", 2], ["required_operations", 3]]
    assert all(i["correction"] == "review_business_choice_or_remove_inferred_operation" for i in feedback["issues"])
    assert "input_choice" in feedback["preserve"] and "plan.tasks" in feedback["preserve"]
    assert wrong == before


@pytest.mark.parametrize("kind", ["condition", "multi_route"])
def test_named_fixed_router_without_an_input_choice_remains_enforced(kind):
    req, snap, fixed = branch_context([kind])
    assert Draft202012Validator(prompt(req, snap)["required_schema"]).is_valid(fixed)
    assert parse(req, fixed).generation_semantics.required_routers == [kind]
    changed = deepcopy(fixed)
    changed.update(router_requirements={}, required_operations=[])
    with pytest.raises(ValueError, match="TASK_BRANCH_REQUIREMENT_DROPPED"):
        parse(req, changed, previous=fixed)


@pytest.mark.parametrize("routers", [[], ["condition"], ["condition", "multi_route"]])
def test_business_choice_is_protected_without_requiring_a_specific_implementation(routers):
    req, snap, fixed = branch_context()
    fixed["required_operations"] = routers
    fixed["input_choice"] = requirement(literal("铜印"), fallback=None)
    assert Draft202012Validator(prompt(req, snap)["required_schema"]).is_valid(fixed)
    plan = parse(req, fixed)
    assert plan.generation_semantics.input_choice.default_task_id is None
    assert plan.generation_semantics.required_routers == []
    dropped = deepcopy(fixed)
    dropped.update(input_choice=None, required_operations=[])
    with pytest.raises(ValueError, match="TASK_BRANCH_REQUIREMENT_CHANGED"):
        parse(req, dropped, previous=fixed)


def test_scope_denial_precedes_an_unwitnessed_router_correction():
    req, _, wrong, _, _ = validation_case("multi_route")
    req.scope.allowed_node_kinds.remove("multi_route")
    with pytest.raises(PlanningStopped) as stop:
        parse(req, wrong)
    assert stop.value.receipt()["resolution"] == "scope_check"


def test_frozen_legacy_semantics_are_not_reinterpreted_or_migrated():
    _, plan, _, _ = typed_case()
    raw = {**plan.model_dump(mode="json"), "generation_semantics": {
        "version": 2, "alternatives": [], "required_routers": ["condition"], "input_choice": None}}
    frozen = deepcopy(raw)
    restored = MetaPlannerTaskPlan.model_validate(raw)
    assert restored.generation_semantics.required_routers == ["condition"] and raw == frozen


@pytest.mark.parametrize("stage", ["task_plan", "capability_compile", "plan_recipe_repair_v1"])
def test_all_stages_share_the_validation_not_business_routing_rule(stage):
    req, snap, _, fixed, recipe = validation_case()
    plan = parse(req, fixed)
    raw = (MetaPlannerV2Service._plan_prompt(req, snap) if stage == "task_plan" else
           MetaPlannerV2Service._recipe_prompt(req, plan, snap, None) if stage == "capability_compile" else
           MetaPlannerV2Service._joint_repair_prompt(req, plan, snap, None, recipe=recipe, issues=[], recipe_diagnostics={}))
    system, payload = prepare_generation_prompt(stage, "", raw, req, snap)
    body = json.loads(payload)
    contract = (body["task_planning_contract"]["typed_input_validation"] if stage == "task_plan" else
                body["node_contracts"]["json_deserialize"]["value_validation"])
    assert contract["error_semantics"] == "fail_closed" and contract["coercion"] is False
    assert "业务分支" in contract["rule"] and "required_operations" in contract["rule"]
    if stage == "task_plan":
        assert "不凭 required_operations 冻结" in system
        assert "其他明确要求实际路由的场合在 required_operations 声明相应路由" not in system


@pytest.mark.asyncio
@pytest.mark.parametrize("mode", ["fixed", "unchanged", "invalid_recipe"])
async def test_plan_correction_then_recipe_is_bounded_and_completely_revalidated(tmp_path, mode):
    req, snap, wrong, fixed, recipe = validation_case("condition")
    if mode == "invalid_recipe":
        recipe.nodes[1].config["task_input"] = "{{decode.value.count}}"
    calls = []

    async def completion(model, system, payload, *_):
        body = json.loads(payload)
        calls.append(body)
        assert model == req.planner_model_id and len(calls) <= 3
        if len(calls) == 1:
            return json.dumps(wrong)
        if len(calls) == 2:
            assert ERROR in {i["code"] for i in body["router_requirement_feedback"]["issues"]}
            return json.dumps(wrong if mode == "unchanged" else fixed)
        semantics = body["task_constraints"]["generation_semantics"]
        assert not semantics.get("required_routers") and not semantics.get("input_choice")
        return recipe.model_dump_json()

    service, authoring = make_service(tmp_path, completion)
    service.context_harness_enabled = True
    if mode == "unchanged":
        with pytest.raises(ValueError, match="Task-plan repair failed.*" + ERROR):
            await service.generate(req, snap)
        assert len(calls) == 2
    else:
        result = await service.generate(req, snap)
        assert len(calls) == 3 and result.validation["valid"] is (mode == "fixed")
        proposal = authoring.proposal_store.require(result.proposal_id)
        assert proposal.status == "pending" and proposal.revision == 1
        report = proposal.payload["meta_planner_report"]
        assert report["repair_protocol"] == "task_plan_v1" and "joint_repair" not in report
        assert not report.get("repair_preparation")
    assert not authoring.xpert_store.list_xperts()
