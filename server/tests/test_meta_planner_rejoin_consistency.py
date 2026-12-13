"""Synthetic parallel/choice joins. No public holdout payload or Provider call."""
from copy import deepcopy
import json

import pytest
from jsonschema import Draft202012Validator

from server.meta_agent.generation_diagnostics import GenerationDiagnostics
from server.meta_agent.generation_recipe import parse_generation_recipe, recipe_schema
from server.meta_agent.joint_repair import apply_joint_repair, joint_repair_contract, joint_repair_schema
from server.meta_agent.meta_planner_v2 import MetaPlannerV2Service
from server.tests.test_meta_planner_dependency_evidence import audit_case, parse, sample_recipe
from server.tests.test_meta_planner_headless_authoring import _preflight
from server.tests.test_meta_planner_joint_semantics import make_service
from server.tests.test_meta_planner_planning_consistency import offline_only


def case(variant="condition"):
    request, snapshot, decision = audit_case(split=True)
    complete = sample_recipe(split=True)
    complete["nodes"] = [n for n in complete["nodes"] if n["ref"] != "select_note"]
    complete["control_flow"][-1] = {
        "type": "rejoin", "router_ref": "select",
        "branches": complete["control_flow"][-1]["branches"],
    }
    if variant == "multi_route":
        request.max_agents = 7
        request.goal = "请核对稿件日期；有加印字样核签章，否则有彩版字样核对颜色，否则核对版面。总评同时读日期意见与选中意见。"
        extra = deepcopy(decision["plan"]["tasks"][1])
        extra["task_id"] = "colour"
        decision["plan"]["tasks"].insert(-1, extra)
        decision["plan"]["tasks"][-1]["depends_on"].append("colour")
        decision["plan"]["tasks"][-1]["result_inputs"].append("colour")
        decision["plan"]["generation_semantics"]["alternatives"][0]["dependencies"].append("colour")
        decision["input_choice"]["cases"].append({"operator": "contains", "text": "彩版", "task_id": "colour"})
        colour = deepcopy(next(n for n in complete["nodes"] if n["ref"] == "page"))
        colour.update(ref="colour", task_ids=["colour"])
        third = deepcopy(next(n for n in complete["nodes"] if n["ref"] == "second"))
        third["ref"] = "third"
        third["config"]["task_input"] = "{{dates.result}} / {{colour.result}}"
        complete["nodes"] += [colour, third]
        complete["final_output"]["sources"].append({"node_ref": "third"})
        router = next(n for n in complete["nodes"] if n["ref"] == "select")
        router.update(kind="multi_route", config={"routes": [{
            "label": "stamp", "operator": "contains", "value_type": "text", "value": "加印"}, {
            "label": "colour", "operator": "contains", "value_type": "text", "value": "彩版"}]})
        for branches in (complete["control_flow"][0]["paths"][1][0]["branches"],
                         complete["control_flow"][1]["branches"]):
            for branch in branches:
                branch["outcome_ref"] = {"matched": "case_1", "unmatched": "default"}[branch["outcome_ref"]]
        complete["control_flow"][0]["paths"][1][0]["branches"].insert(1, {
            "outcome_ref": "case_2", "steps": [{"type": "node", "node_ref": "colour"}]})
        complete["control_flow"][1]["branches"].insert(1, {
            "outcome_ref": "case_2", "steps": [{"type": "node", "node_ref": "third"}]})
    if variant == "reordered":
        complete["nodes"].reverse()
        complete["control_flow"][0]["paths"].reverse()
        complete["control_flow"][1]["branches"].reverse()
    original = deepcopy(complete)
    summary = deepcopy(next(n for n in complete["nodes"] if n["ref"] == "first"))
    summary["ref"] = "summary"
    summary["config"]["task_input"] = "{{dates.result}} / {{stamp.result}} / {{page.result}}" + (" / {{colour.result}}" if variant == "multi_route" else "")
    original["nodes"] = [n for n in original["nodes"] if n["ref"] not in {"first", "second", "third"}] + [summary]
    original["control_flow"][-1] = {"type": "node", "node_ref": "summary"}
    original["final_output"] = {"sources": [{"node_ref": "summary"}]}
    return request, snapshot, parse(request, decision), original, complete, decision


def compile_recipe(request, snapshot, plan, raw):
    diagnostics = GenerationDiagnostics("capability_compile")
    result = MetaPlannerV2Service(authoring_service=None, preflight=_preflight)._compile_and_validate(
        request=request, snapshot=snapshot, plan=plan,
        raw_blueprint=json.dumps(raw, ensure_ascii=False), target=None,
        diagnostics=diagnostics, require_recipe=True)
    return result, diagnostics.as_dict()


def repair(request, snapshot, plan, original, complete):
    base = parse_generation_recipe(original)
    replacements = [{"source_refs": ["summary"], "ref": n["ref"], "title": n["title"],
                     "task_input": n["config"]["task_input"]}
                    for n in complete["nodes"] if n["ref"] in {"first", "second", "third"}]
    return {"protocol": "plan_recipe_repair_v1",
            "base_checksum": joint_repair_contract(plan, base, request, snapshot, target=None)["base_checksum"],
            "alternatives": [a.model_dump(mode="json") for a in plan.generation_semantics.alternatives],
            "operations": [
                {"op": "replace_agent_group", "source_refs": ["summary"], "replacements": replacements},
                {"op": "replace_control_flow", "control_flow": complete["control_flow"]},
                {"op": "set_final_output", "final_output": complete["final_output"]},
            ]}


@pytest.mark.parametrize("variant", ["condition", "multi_route", "reordered"])
def test_generation_and_joint_repair_share_deterministic_rejoin(variant):
    req, snap, plan, original, complete, _ = case(variant)
    frozen = deepcopy(original), plan.model_dump_json(), req.model_dump_json()
    failed, _ = compile_recipe(req, snap, plan, original)
    assert not failed[2]["valid"] and any("not available in every scenario" in s for s in failed[3])
    assert Draft202012Validator(recipe_schema(req, snap)).is_valid(complete)
    canonical = parse_generation_recipe(complete)
    assert all(step.type != "rejoin" for step in canonical.control_flow)
    helper = next(n for n in canonical.nodes if n.ref not in {n["ref"] for n in complete["nodes"]})
    source = next(n for n in canonical.nodes if n.ref == "select")
    assert helper.config == source.config and helper.inputs == source.inputs and helper.kind == source.kind
    assert canonical == parse_generation_recipe(canonical.model_dump(mode="json"))
    assert len(canonical.nodes) == req.max_agents + 2
    assert sum(n.kind == "workflow_agent" for n in canonical.nodes) == req.max_agents
    generated, diagnostic = compile_recipe(req, snap, plan, complete)
    assert generated[2]["valid"] and generated[4] is not None and generated[3] == [], generated[3]
    assert all(v["status"] == "passed" for v in diagnostic["phase_results"])
    base = parse_generation_recipe(original)
    payload = repair(req, snap, plan, original, complete)
    schema = joint_repair_schema(plan, base, req, snap, target=None)
    assert schema["$defs"]["FlowRejoin"]["properties"]["router_ref"]["enum"] == ["select"]
    assert Draft202012Validator(schema).is_valid(payload)
    fixed_plan, fixed, receipt = apply_joint_repair(plan, base, payload, req, snap, target=None)
    checked, evidence = compile_recipe(req, snap, fixed_plan, fixed.model_dump(mode="json"))
    assert checked[2]["valid"] and checked[4] is not None and checked[3] == [], checked[3]
    assert fixed_plan == plan and fixed.control_flow == canonical.control_flow
    assert receipt["status"] == "prepared" and len(receipt["deterministic_rejoins"]) == 1
    assert "config" not in json.dumps(receipt["deterministic_rejoins"])
    assert fixed.model_dump(mode="json")["control_flow"][0] == base.model_dump(mode="json")["control_flow"][0]
    proof = next(c for c in evidence["planning_consistency"]["checks"] if c["id"] == "task_requirements_per_path")
    assert proof["status"] == "passed" and proof["scenario_count"] == (3 if variant == "multi_route" else 2)
    assert proof["result_consumption"]["status"] == "passed"
    assert (original, plan.model_dump_json(), req.model_dump_json()) == frozen


@pytest.mark.parametrize("attack", ["override", "unknown_router", "not_router", "duplicate_outcome", "missing_outcome",
                                   "nested", "repeat", "bound_router", "extra_branch_work", "collision"])
def test_rejoin_is_not_an_arbitrary_node_or_control_edit(attack):
    req, snap, plan, _, complete, _ = case()
    join = complete["control_flow"][-1]
    if attack == "override":
        join["config"] = {"value": "untrusted"}
    elif attack == "unknown_router":
        join["router_ref"] = "missing"
    elif attack == "not_router":
        join["router_ref"] = "dates"
    elif attack == "duplicate_outcome":
        join["branches"][1]["outcome_ref"] = join["branches"][0]["outcome_ref"]
    elif attack == "missing_outcome":
        join["branches"].pop()
    elif attack == "nested":
        complete["control_flow"] = [{"type": "parallel", "paths": [complete["control_flow"], [{"type": "node", "node_ref": "dates"}]]}]
    elif attack == "repeat":
        complete["control_flow"].append(deepcopy(join))
    elif attack == "bound_router":
        next(n for n in complete["nodes"] if n["ref"] == "select")["task_ids"] = ["date"]
    elif attack == "extra_branch_work":
        join["branches"][0]["steps"].append({"type": "node", "node_ref": "dates"})
    else:
        fixed = parse_generation_recipe(complete)
        helper = next(n for n in fixed.nodes if n.ref.startswith("rejoin_"))
        complete["nodes"].append(helper.model_dump(mode="json"))
    with pytest.raises(ValueError):
        parse_generation_recipe(complete)
    result, _ = compile_recipe(req, snap, plan, complete)
    assert not result[2]["valid"]


@pytest.mark.parametrize("attack", ["predicate", "input", "identity", "budget", "serial", "old_work_in_join", "checksum"])
def test_joint_rejoin_preserves_original_authority_and_work(attack):
    req, snap, plan, original, complete, _ = case()
    if attack == "budget":
        req.max_agents = 4
    base = parse_generation_recipe(original)
    payload = repair(req, snap, plan, original, complete)
    if attack in {"predicate", "input"}:
        router = next(n for n in original["nodes"] if n["ref"] == "select")
        edit = {"op": "update_node", "node_ref": "select"}
        if attack == "predicate":
            edit["config"] = {**router["config"], "value": "其他"}
        else:
            edit["inputs"] = [{"port": "value", "source_ref": "dates", "source_port": "result"}]
        payload["operations"].insert(0, edit)
    elif attack == "identity":
        payload["operations"][0]["replacements"][0]["model_id"] = "different-model"
    elif attack == "serial":
        parallel = payload["operations"][1]["control_flow"][0]
        payload["operations"][1]["control_flow"] = [*parallel["paths"][0], *parallel["paths"][1], complete["control_flow"][1]]
    elif attack == "old_work_in_join":
        payload["operations"][1]["control_flow"][1]["branches"][0]["steps"] = [{"type": "node", "node_ref": "dates"}]
    elif attack == "checksum":
        req.scope.allowed_node_kinds.remove("condition")
    frozen = base.model_dump_json(), plan.model_dump_json()
    with pytest.raises(ValueError):
        apply_joint_repair(plan, base, payload, req, snap, target=None)
    assert frozen == (base.model_dump_json(), plan.model_dump_json())


@pytest.mark.parametrize("attack", ["wrong_branch", "drop_mandatory", "unproven_predicate", "no_permission", "over_budget"])
def test_complete_revalidation_still_rejects_semantic_shortcuts(attack):
    req, snap, plan, _, complete, _ = case()
    if attack in {"wrong_branch", "drop_mandatory"}:
        node = next(n for n in complete["nodes"] if n["ref"] == "second")
        node["config"]["task_input"] = "{{dates.result}} / {{stamp.result}}" if attack == "wrong_branch" else "{{page.result}}"
    elif attack == "unproven_predicate":
        next(n for n in complete["nodes"] if n["ref"] == "select")["config"]["operator"] = "gt"
    elif attack == "no_permission":
        req.scope.allowed_node_kinds.remove("condition")
    else:
        req.max_agents = 4
    result, _ = compile_recipe(req, snap, plan, complete)
    assert not result[2]["valid"] and result[3]


def test_rejoin_is_not_offered_without_an_authorized_router():
    from server.meta_agent.generation_harness import prepare_generation_prompt

    req, snap, plan, original, complete, _ = case()
    req.scope.allowed_node_kinds = ["input", "output", "workflow_agent"]
    schema = recipe_schema(req, snap)
    assert schema["$defs"]["FlowRejoin"] is False
    assert not Draft202012Validator(schema).is_valid(complete)
    raw = MetaPlannerV2Service._recipe_prompt(req, plan, snap, None)
    _, projected = prepare_generation_prompt("capability_compile", "", raw, req, snap)
    assert "rejoin" not in json.loads(projected)["compiler_tools"]
    joint_schema = joint_repair_schema(plan, parse_generation_recipe(original), req, snap, target=None)
    assert joint_schema["$defs"]["FlowRejoin"] is False


@pytest.mark.asyncio
@pytest.mark.parametrize("mode", ["first", "joint", "bad_repair", "manual"])
async def test_service_uses_original_two_or_three_call_budget(tmp_path, mode):
    req, snap, plan, original, complete, decision = case()
    calls = []

    async def completion(model, system, prompt, *_):
        calls.append(json.loads(prompt))
        assert model == req.planner_model_id and len(calls) <= 3
        if len(calls) == 1:
            return json.dumps(decision, ensure_ascii=False)
        assert calls[-1]["compiler_tools"]["rejoin"]["additional_completions"] == 0
        if len(calls) == 2:
            return json.dumps(complete if mode == "first" else original, ensure_ascii=False)
        payload = repair(req, snap, plan, original, complete)
        payload["base_checksum"] = calls[-1]["joint_contract"]["base_checksum"]
        if mode == "manual":
            payload.update(decision="manual_required", operations=[], alternatives=[])
        if mode == "bad_repair":
            payload["operations"][0]["replacements"][1]["task_input"] = "{{dates.result}}"
        return json.dumps(payload, ensure_ascii=False)

    service, authoring = make_service(tmp_path, completion)
    service.context_harness_enabled = True
    result = await service.generate(req, snap)
    assert result.validation["valid"] is (mode in {"first", "joint"}), result.validation
    assert len(calls) == (2 if mode == "first" else 3)
    proposal = authoring.proposal_store.require(result.proposal_id)
    assert proposal.status == "pending" and proposal.revision == 1
    assert not authoring.xpert_store.list_xperts()
    if mode != "first":
        assert proposal.payload["meta_planner_report"]["joint_repair"]["status"] == {
            "joint": "accepted", "bad_repair": "rejected", "manual": "manual_required"}[mode]
    if mode in {"first", "joint"}:
        from server.meta_agent.headless_authoring import HeadlessAuthoringService
        headless = HeadlessAuthoringService(authoring_service=authoring, planner_service=service,
            capability_snapshot_builder=lambda: snap)
        assert headless.proposal_state(result.proposal_id)["can_author"]
        assert authoring.proposal_store.require(result.proposal_id).revision == 1


@pytest.mark.asyncio
async def test_rejoin_recovery_preview_apply_and_stale_revision(tmp_path):
    from server.meta_agent.failed_recovery import FailedDraftRecovery, RecoveryPreviewRequest, RecoveryApplyRequest
    from server.meta_agent.headless_authoring import HeadlessAuthoringService, HeadlessAuthoringError

    req, snap, plan, original, complete, decision = case()
    calls = []

    async def completion(model, system, prompt, *_):
        calls.append(json.loads(prompt))
        assert len(calls) <= 3
        if len(calls) <= 2:
            return json.dumps(decision if len(calls) == 1 else original, ensure_ascii=False)
        return json.dumps({"protocol": "plan_recipe_repair_v1", "decision": "manual_required",
                           "base_checksum": calls[-1]["joint_contract"]["base_checksum"]})

    service, authoring = make_service(tmp_path, completion)
    service.context_harness_enabled = True
    result = await service.generate(req, snap)
    headless = HeadlessAuthoringService(authoring_service=authoring, planner_service=service,
        capability_snapshot_builder=lambda: snap.model_copy(deep=True))
    recovery = FailedDraftRecovery(headless)
    state, artifact, _ = recovery._state(result.proposal_id)
    before = authoring.proposal_store.require(result.proposal_id)
    payload = repair(state.request, state.snapshot, state.plan, original, complete)
    request = RecoveryPreviewRequest.model_validate({"mode": "recovery", "artifact_checksum": artifact["checksum"],
        "patch": {"protocol_version": "plan_recipe_repair_v1", "proposal_revision": 1,
                  "expected_graph_checksum": state.graph_checksum, "expected_candidate_checksum": state.candidate_checksum,
                  **{key: value for key, value in payload.items() if key != "protocol"}}})
    preview = recovery.preview(result.proposal_id, request)
    assert preview["can_apply"], preview["diagnostics"]
    assert preview["repair_receipt"]["status"] == "validated_not_applied"
    assert len(preview["repair_receipt"]["deterministic_rejoins"]) == 1
    assert len(preview["joint_diff"]["recipe"]["added_refs"]) == 3
    assert authoring.proposal_store.require(result.proposal_id) == before
    applied = recovery.apply(result.proposal_id, RecoveryApplyRequest(**request.model_dump(exclude_unset=True),
        preview_checksum=preview["preview_checksum"]))
    assert applied["proposal_revision"] == 2
    with pytest.raises(HeadlessAuthoringError):
        recovery.apply(result.proposal_id, RecoveryApplyRequest(**request.model_dump(exclude_unset=True),
            preview_checksum=preview["preview_checksum"]))
    stored = authoring.proposal_store.require(result.proposal_id)
    assert stored.revision == 2 and stored.status == "pending"
    assert stored.payload["_meta_planner_generation_artifact"] == before.payload["_meta_planner_generation_artifact"]
    assert not authoring.xpert_store.list_xperts() and len(calls) == 3
