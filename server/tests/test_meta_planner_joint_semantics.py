"""Synthetic joint plan/Recipe repair controls; never dispatch a Provider."""

from copy import deepcopy
import json

import pytest

from server.meta_agent.generation_diagnostics import GenerationDiagnostics
from server.meta_agent.generation_recipe import parse_generation_recipe
from server.meta_agent.meta_planner_v2 import MetaPlannerV2Service, validate_blueprint_authorization
from server.meta_agent.recipe_edits import apply_recipe_edits
from server.meta_agent.schemas import GraphIntentFinalOutputSourceV3, MetaPlannerTaskPlan
from server.tests.meta_planner_recipe_fixtures import from_intent, step
from server.tests.test_meta_planner_control_flow import _agent, _input
from server.tests.test_meta_planner_planning_consistency import common_consumer, offline_only
from server.tests.test_meta_planner_task_graph_contract import _context
from server.tests.test_meta_planner_headless_authoring import _preflight


def versioned(plan, alternatives=None):
    payload = plan.model_dump(mode="json")
    payload["generation_semantics"] = {"version": 1, "alternatives": alternatives or []}
    return MetaPlannerTaskPlan.model_validate(payload)


def choice():
    return [{"task_id": "answer", "dependencies": ["accepted", "rejected"]}]


def case():
    graph, plan = common_consumer()
    request, snapshot = _context()
    request.max_agents = 4
    flow = [step("router", {"matched": [step("approved")], "unmatched": [step("rejected")]}), step("answer")]
    return parse_generation_recipe(from_intent(graph, flow)), versioned(plan), request, snapshot


def split_graph():
    graph, plan = common_consumer()
    graph.nodes[-1].inputs = [_input("task", "approved_result", "approved")]
    graph.nodes[-1].config["task_input"] = "{{approved_result}}"
    graph.nodes.append(_agent("other_answer", variable="other_result", source_ref="rejected", source_port="result", input_variable="rejected_result"))
    graph.control_edges[-1].target_ref = "other_answer"
    graph.final_output.sources.append(GraphIntentFinalOutputSourceV3(node_ref="other_answer"))
    return graph, plan


def joint_payload(base, plan, request, snapshot):
    from server.meta_agent.joint_repair import joint_repair_contract

    contract = joint_repair_contract(plan, base, request, snapshot, target=None)
    return {"protocol": "plan_recipe_repair_v1", "base_checksum": contract["base_checksum"],
            "alternatives": choice(), "operations": [
        {"op": "replace_agent_group", "source_refs": ["answer"], "replacements": [
            {"source_refs": ["answer"], "ref": "answer", "title": "通过结论", "task_input": "根据通过结果形成结论：{{approved.result}}"},
            {"source_refs": ["answer"], "ref": "other_answer", "title": "拒绝结论", "task_input": "根据拒绝结果形成结论：{{rejected.result}}"},
        ]},
        {"op": "replace_control_flow", "control_flow": [step("router", {
            "matched": [step("approved"), step("answer")],
            "unmatched": [step("rejected"), step("other_answer")],
        })]},
        {"op": "set_final_output", "final_output": {"sources": [
            {"node_ref": "answer", "port": "result"}, {"node_ref": "other_answer", "port": "result"}]}},
    ]}


def test_graph_only_fix_cannot_prove_frozen_simultaneous_dependencies():
    graph, plan = split_graph()
    request, snapshot = _context()
    request.max_agents = 4
    assert validate_blueprint_authorization(request, plan, graph, snapshot) == []  # Legacy counterexample.
    issues = validate_blueprint_authorization(request, versioned(plan), graph, snapshot)
    assert any("TASK_DEPENDENCY_NOT_GUARANTEED" in issue for issue in issues)


def test_versioned_alternatives_are_retained_and_proven_on_existing_scenarios():
    graph, plan = split_graph()
    request, snapshot = _context()
    request.max_agents = 4
    plan = versioned(plan, choice())
    assert plan.model_dump(mode="json")["generation_semantics"]["alternatives"] == choice()
    observer = GenerationDiagnostics("capability_compile")
    assert validate_blueprint_authorization(request, plan, graph, snapshot, diagnostics=observer) == []
    check = next(item for item in observer.as_dict()["planning_consistency"]["checks"] if item["id"] == "task_requirements_per_path")
    assert check["status"] == "passed" and check["scenario_count"] == 2


def test_legacy_edit_cannot_change_plan_or_replace_group():
    base, plan, request, snapshot = case()
    frozen = base.model_dump(mode="json"), plan.model_dump(mode="json")
    for payload in ({"operations": [], "alternatives": choice()},
                    {"operations": [{"op": "replace_agent_group", "source_refs": ["answer"], "replacements": []}]}):
        with pytest.raises(ValueError):
            apply_recipe_edits(base, payload, request, snapshot)
    assert frozen == (base.model_dump(mode="json"), plan.model_dump(mode="json"))


def test_joint_replacement_repairs_plan_and_recipe_then_fully_revalidates():
    from server.meta_agent.joint_repair import apply_joint_repair

    base, plan, request, snapshot = case()
    frozen = deepcopy(base.model_dump(mode="json")), deepcopy(plan.model_dump(mode="json"))
    updated_plan, updated_recipe, receipt = apply_joint_repair(plan, base, joint_payload(base, plan, request, snapshot), request, snapshot, target=None)
    service = MetaPlannerV2Service(authoring_service=None, preflight=_preflight)
    result = service._compile_and_validate(request=request, plan=updated_plan, raw_blueprint=updated_recipe.model_dump_json(), snapshot=snapshot, target=None, require_recipe=True)
    assert result[3] == [], result[3]
    assert result[2]["valid"] is True and result[4] is not None
    assert len(updated_recipe.nodes) == 5
    assert {n.ref for n in updated_recipe.nodes} == {"router", "approved", "rejected", "answer", "other_answer"}
    assert receipt["status"] == "prepared"  # Preparation is never acceptance.
    assert frozen == (base.model_dump(mode="json"), plan.model_dump(mode="json"))


@pytest.mark.parametrize("attack", ["checksum", "scope", "budget", "model", "snapshot", "plan", "recipe"])
def test_joint_binding_refuses_drift_before_any_mutation(attack):
    from server.meta_agent.joint_repair import apply_joint_repair

    base, plan, request, snapshot = case()
    payload = joint_payload(base, plan, request, snapshot)
    if attack == "checksum":
        payload["base_checksum"] = "0" * 64
    elif attack == "scope":
        request.scope.agent_ids.append("foreign")
    elif attack == "budget":
        request.max_agents = 5
    elif attack == "model":
        request.planner_model_id = "different"
    elif attack == "snapshot":
        snapshot.nodes[0]["title"] = "新契约"
    elif attack == "plan":
        plan.tasks[-1].acceptance = "更改验收要求"
    else:
        base.nodes[-1].title = "另一版本"
    frozen = plan.model_dump_json(), base.model_dump_json()
    with pytest.raises(ValueError, match="JOINT_REPAIR_BASE_CHANGED"):
        apply_joint_repair(plan, base, payload, request, snapshot, target=None)
    assert frozen == (plan.model_dump_json(), base.model_dump_json())


def test_joint_rejection_preserves_trusted_code_without_echoing_payload():
    from server.meta_agent.joint_repair import apply_joint_repair

    base, plan, request, snapshot = case()
    payload = joint_payload(base, plan, request, snapshot)
    payload["base_checksum"] = "0" * 64
    payload["operations"][0]["replacements"][0]["task_input"] = "PRIVATE_SYNTHETIC_INPUT"
    observer = GenerationDiagnostics("plan_recipe_repair_v1")
    observer.enter("patch_apply")
    with pytest.raises(ValueError) as caught:
        apply_joint_repair(plan, base, payload, request, snapshot, target=None)
    observer.exception(caught.value)
    report = observer.as_dict()
    assert report["issues"][0]["code"] == "JOINT_REPAIR_BASE_CHANGED"
    assert "PRIVATE_SYNTHETIC_INPUT" not in json.dumps(report)
    spoofed = GenerationDiagnostics("plan_recipe_repair_v1")
    spoofed.exception(ValueError("JOINT_REPAIR_BASE_CHANGED: PRIVATE_SYNTHETIC_INPUT"))
    assert spoofed.as_dict()["issues"][0]["code"] == "CONTRACT_CHECK_FAILED"


@pytest.mark.parametrize("attack", ["missing_responsibility", "extra_task", "resource", "native_handle", "business_condition", "condition_input", "identity", "over_limit", "business_flow", "duplicate", "overlapping", "whole_plan"])
def test_joint_repair_rejects_authority_loss_and_local_shortcuts_atomically(attack):
    from server.meta_agent.joint_repair import apply_joint_repair

    base, plan, request, snapshot = case()
    if attack == "over_limit":
        request.max_agents = 3
    payload = joint_payload(base, plan, request, snapshot)
    group = payload["operations"][0]
    if attack == "missing_responsibility":
        group["source_refs"].append("approved")
    elif attack in {"extra_task", "resource", "native_handle"}:
        group["replacements"][0][{"extra_task": "task_ids", "resource": "resource_ref", "native_handle": "sourceHandle"}[attack]] = ["forged"]
    elif attack == "business_condition":
        config = deepcopy(base.nodes[0].config)
        config["value"] = "reinterpreted"
        payload["operations"].insert(0, {"op": "update_node", "node_ref": "router", "config": config})
    elif attack == "condition_input":
        payload["operations"].insert(0, {"op": "update_node", "node_ref": "router", "inputs": [
            {"port": "value", "source_ref": "approved", "source_port": "result"}]})
    elif attack == "identity":
        config = deepcopy(base.nodes[1].config)
        config["model_id"] = "another-model"
        payload["operations"].insert(0, {"op": "update_node", "node_ref": "approved", "config": config})
    elif attack == "business_flow":
        payload["operations"][1]["control_flow"][0]["branches"][0]["steps"], payload["operations"][1]["control_flow"][0]["branches"][1]["steps"] = (
            payload["operations"][1]["control_flow"][0]["branches"][1]["steps"], payload["operations"][1]["control_flow"][0]["branches"][0]["steps"])
    elif attack == "duplicate":
        group["replacements"][1]["ref"] = "answer"
    elif attack == "overlapping":
        payload["operations"].append({"op": "update_node", "node_ref": "answer", "title": "冲突修改"})
    elif attack == "whole_plan":
        payload["plan"] = {"tasks": []}
    frozen = plan.model_dump_json(), base.model_dump_json()
    with pytest.raises(ValueError):
        apply_joint_repair(plan, base, payload, request, snapshot, target=None)
    assert frozen == (plan.model_dump_json(), base.model_dump_json())


def test_parallel_dependencies_cannot_be_downgraded_to_mutually_exclusive():
    from server.meta_agent.schemas import GraphIntentControlEdgeV3

    graph, plan = common_consumer()
    graph.nodes = graph.nodes[1:]
    graph.control_edges = [GraphIntentControlEdgeV3(source_ref=ref, target_ref="answer") for ref in ("approved", "rejected")]
    request, snapshot = _context()
    request.max_agents = 4
    assert validate_blueprint_authorization(request, versioned(plan), graph, snapshot) == []
    issues = validate_blueprint_authorization(request, versioned(plan, choice()), graph, snapshot)
    assert any("TASK_ALTERNATIVES_NOT_EXCLUSIVE" in issue for issue in issues)


@pytest.mark.parametrize("alternatives", [
    [{"task_id": "unknown", "dependencies": ["accepted", "rejected"]}],
    [{"task_id": "answer", "dependencies": ["accepted", "accepted"]}],
    [{"task_id": "answer", "dependencies": ["accepted", "foreign"]}],
    choice() * 2,
])
def test_alternative_relationships_cannot_forge_or_drop_dependencies(alternatives):
    _, plan = common_consumer()
    with pytest.raises(ValueError, match="TASK_ALTERNATIVE_INVALID"):
        versioned(plan, alternatives)


def test_control_proof_failure_stays_blocked_not_false_semantic_success():
    graph, plan = common_consumer()
    request, snapshot = _context()
    request.max_agents = 4
    observer = GenerationDiagnostics("capability_compile")
    issues = validate_blueprint_authorization(request, versioned(plan, choice()), graph, snapshot, diagnostics=observer)
    assert any("TASK_SEMANTIC_PROOF_BLOCKED" in issue for issue in issues)
    check = next(item for item in observer.as_dict()["planning_consistency"]["checks"] if item["id"] == "task_requirements_per_path")
    assert check["status"] == "blocked"


def test_joint_schema_prompt_and_kernel_share_fixed_contract():
    from jsonschema import Draft202012Validator
    from server.meta_agent.joint_repair import joint_repair_schema, joint_repair_contract

    base, plan, request, snapshot = case()
    schema = joint_repair_schema(plan, base, request, snapshot, target=None)
    Draft202012Validator.check_schema(schema)
    Draft202012Validator(schema).validate(joint_payload(base, plan, request, snapshot))
    context = json.loads(MetaPlannerV2Service._joint_repair_prompt(request, plan, snapshot, None, recipe=base, issues=[], recipe_diagnostics={}))
    assert context["required_schema"] == schema
    assert context["joint_contract"] == joint_repair_contract(plan, base, request, snapshot, target=None)
    assert "clone_agent" not in schema["properties"]["operations"]["items"]["discriminator"]["mapping"]
    guidance = json.dumps({key: value for key, value in context.items() if key not in {"required_schema", "invalid_generation", "node_contracts"}}, ensure_ascii=False)
    assert "保留原 Agent 并克隆" not in guidance and "不能通过新 ref 替换节点" not in guidance
    assert "suggested_task_groups" not in context["task_constraints"]


@pytest.mark.parametrize("repair", [False, True])
def test_plan_system_prompt_does_not_forbid_its_versioned_schema(repair):
    from jsonschema import Draft202012Validator
    from server.meta_agent.meta_planner_v2 import TASK_PLAN_SYSTEM_PROMPT, TASK_PLAN_REPAIR_SYSTEM_PROMPT

    _, plan, request, snapshot = case()
    payload = versioned(plan, choice()).model_dump(mode="json")
    prompt = (MetaPlannerV2Service._plan_repair_prompt(request, snapshot, "{}", [])
              if repair else MetaPlannerV2Service._plan_prompt(request, snapshot))
    Draft202012Validator(json.loads(prompt)["required_schema"]).validate(payload)
    system = TASK_PLAN_REPAIR_SYSTEM_PROMPT if repair else TASK_PLAN_SYSTEM_PROMPT
    assert "generation_semantics" in system
    assert "exactly summary, assumptions, and tasks" not in system
    assert "exactly the task-plan fields" not in system


def test_equivalent_branch_presentation_order_is_not_a_business_change():
    from server.meta_agent.joint_repair import apply_joint_repair

    base, plan, request, snapshot = case()
    payload = joint_payload(base, plan, request, snapshot)
    payload["operations"][1]["control_flow"][0]["branches"].reverse()
    updated_plan, updated_recipe, _ = apply_joint_repair(plan, base, payload, request, snapshot, target=None)
    service = MetaPlannerV2Service(authoring_service=None, preflight=_preflight)
    result = service._compile_and_validate(request=request, plan=updated_plan, raw_blueprint=updated_recipe.model_dump_json(), snapshot=snapshot, target=None, require_recipe=True)
    assert result[3] == []


def make_service(tmp_path, completion, *, enabled=True, preflight=_preflight):
    from server.skills.draft_store import WorkspaceSkillDraftStore
    from server.xpert_runtime.authoring_service import AuthoringService
    from server.xpert_runtime.authoring_store import AuthoringProposalStore
    from server.xperts.store import XpertStore

    authoring = AuthoringService(AuthoringProposalStore(tmp_path / "runtime"), XpertStore(tmp_path / "xperts"),
        WorkspaceSkillDraftStore(tmp_path / "skills"), xpert_preflight=preflight)
    return MetaPlannerV2Service(authoring_service=authoring, preflight=preflight, completion=completion, joint_repair_enabled=enabled), authoring


def test_joint_binding_stop_needs_failed_coverage_and_a_missing_original_binding():
    from server.meta_agent.joint_repair import joint_task_binding_block

    base, plan, _, _ = case()
    extra = plan.tasks[0].model_copy(update={"task_id": "other_duty"})
    unbound = plan.model_copy(update={"tasks": [*plan.tasks, extra]})
    for status in ("blocked", "passed"):
        assert joint_task_binding_block(unbound, base, [{"id": "task_coverage", "status": status}]) is None
    assert joint_task_binding_block(unbound, base, []) is None
    assert joint_task_binding_block(plan, base, [
        {"id": "task_coverage", "status": "failed", "missing_task_ids": ["other_duty"]},
    ]) is None


@pytest.mark.asyncio
@pytest.mark.parametrize("missing_id", ["review_evidence", "credential_review"])
async def test_unbound_plan_task_stops_before_joint_completion(tmp_path, missing_id):
    from server.meta_agent.failed_artifacts import load_failed_generation_artifact
    from server.tests.test_meta_planner_task_graph_contract import _plan

    base, _, request, snapshot = case()
    plan = versioned(_plan([(missing_id, []), ("accepted", [missing_id]), ("rejected", []),
                            ("answer", ["accepted", "rejected"])]))
    calls = []

    async def completion(model, system, prompt, *_):
        calls.append(json.loads(prompt))
        if len(calls) == 1:
            return plan.model_dump_json()
        if len(calls) == 2:
            return base.model_dump_json()
        return json.dumps({"protocol": "plan_recipe_repair_v1",
                           "base_checksum": calls[-1]["joint_contract"]["base_checksum"], "decision": "manual_required"})

    service, authoring = make_service(tmp_path, completion)
    result = await service.generate(request, snapshot)
    proposal = authoring.proposal_store.require(result.proposal_id)
    report = proposal.payload["meta_planner_report"]
    assert len(calls) == len(report["generation_evidence"]["calls"]) == 2
    assert not result.validation["valid"] and not report["repair_used"] and "joint_repair" not in report
    assert report["repair_preparation"] == {
        "status": "manual_required", "protocol": "plan_recipe_repair_v1", "completion_started": False,
        "reason_code": "JOINT_REPAIR_TASK_BINDING_UNAVAILABLE", "missing_task_count": 1,
        "missing_task_ids": [] if missing_id == "credential_review" else [missing_id],
    }
    assert any("任务绑定" in warning for warning in result.warnings)
    attempts = load_failed_generation_artifact(proposal)["attempts"]
    assert len(attempts) == 1 and attempts[0]["source_recipe"] == base.model_dump(mode="json")
    assert proposal.status == "pending" and proposal.revision == 1 and not authoring.xpert_store.list_xperts()


@pytest.mark.asyncio
@pytest.mark.parametrize("mode", ["joint", "graph_only", "plan_only", "title_only", "invalid_source", "clarify", "manual", "bad_checksum"])
async def test_generation_joint_repair_has_three_calls_and_accepts_only_whole_valid_pair(tmp_path, mode):
    base, plan, request, snapshot = case()
    calls = []

    async def completion(model, system, prompt, temperature, limit):
        calls.append(json.loads(prompt))
        assert model == request.planner_model_id and len(calls) <= 3
        if len(calls) == 1:
            return plan.model_dump_json()
        if len(calls) == 2:
            return base.model_dump_json()
        payload = joint_payload(base, plan, request, snapshot)
        if mode == "graph_only":
            payload["alternatives"] = []
        elif mode == "plan_only":
            payload["operations"] = []
        elif mode == "title_only":
            payload.update(alternatives=[], operations=[{"op": "update_node", "node_ref": "answer", "title": "仅换标题"}])
        elif mode == "invalid_source":
            payload["operations"][0]["replacements"][1]["task_input"] = "{{approved.result}}"
        elif mode in {"clarify", "manual"}:
            payload.update(alternatives=[], operations=[], decision="needs_clarification" if mode == "clarify" else "manual_required")
        elif mode == "bad_checksum":
            payload["base_checksum"] = "0" * 64
        assert calls[-1]["joint_contract"]["base_checksum"] == joint_payload(base, plan, request, snapshot)["base_checksum"]
        return json.dumps(payload, ensure_ascii=False)

    service, authoring = make_service(tmp_path, completion)
    result = await service.generate(request, snapshot)
    assert len(calls) == 3 and result.validation["valid"] is (mode == "joint"), result.validation
    proposal = authoring.proposal_store.require(result.proposal_id)
    report = proposal.payload["meta_planner_report"]
    assert proposal.status == "pending" and proposal.revision == 1
    assert authoring.xpert_store.list_xperts() == []
    assert report["repair_protocol"] == "plan_recipe_repair_v1"
    assert len(report["generation_evidence"]["calls"]) == 3
    assert report["generation_evidence"]["calls"][-1]["stage"] == "plan_recipe_repair_v1"
    assert report["plan"]["generation_semantics"]["alternatives"] == (choice() if mode == "joint" else [])
    if mode == "joint":
        assert report["joint_repair"]["status"] == "accepted"
    else:
        from server.meta_agent.failed_artifacts import load_failed_generation_artifact
        artifact = load_failed_generation_artifact(proposal)
        assert artifact["attempts"][-1]["diagnostic_subject"] == "repair_input"
        assert artifact["attempts"][-1]["source_recipe"] == base.model_dump(mode="json")
        assert report["joint_repair"]["status"] == {"clarify": "needs_clarification", "manual": "manual_required"}.get(mode, "rejected")
    # No prompts or business values in the new safe receipt.
    safe_receipt = json.dumps(report["joint_repair"], ensure_ascii=False)
    assert "task_input" not in safe_receipt and plan.tasks[0].objective not in safe_receipt


@pytest.mark.asyncio
async def test_plan_repair_consumes_second_call_and_joint_repair_cannot_get_fourth(tmp_path):
    base, plan, request, snapshot = case()
    calls = []

    async def completion(*args):
        calls.append(args)
        return ["{}", plan.model_dump_json(), base.model_dump_json()][len(calls) - 1]

    service, authoring = make_service(tmp_path, completion)
    result = await service.generate(request, snapshot)
    assert len(calls) == 3 and not result.validation["valid"]
    report = authoring.proposal_store.require(result.proposal_id).payload["meta_planner_report"]
    assert report["repair_protocol"] == "task_plan_v1" and "joint_repair" not in report


@pytest.mark.asyncio
async def test_unknown_joint_call_result_is_not_automatically_redispatched(tmp_path):
    base, plan, request, snapshot = case()
    calls = []

    async def completion(*args):
        calls.append(args)
        if len(calls) == 3:
            raise RuntimeError("SYNTHETIC_RESULT_UNKNOWN")
        return plan.model_dump_json() if len(calls) == 1 else base.model_dump_json()

    service, authoring = make_service(tmp_path, completion)
    with pytest.raises(RuntimeError, match="SYNTHETIC_RESULT_UNKNOWN"):
        await service.generate(request, snapshot)
    assert len(calls) == 3 and authoring.xpert_store.list_xperts() == []


@pytest.mark.parametrize("kind", ["serial", "parallel", "branch", "error"])
def test_versioned_semantics_preserve_legal_controls(kind):
    from server.tests.test_meta_planner_control_flow import _branch_intent, _merge_intent, _route_error_intent
    from server.tests.test_meta_planner_planning_consistency import serial_graph
    from server.tests.test_meta_planner_task_graph_contract import _plan

    graph = {"serial": serial_graph, "parallel": _merge_intent, "branch": _branch_intent, "error": _route_error_intent}[kind]()
    plan = _plan([("extract", []), ("answer", ["extract"])]) if kind == "serial" else _plan([("answer", [])])
    request, snapshot = _context()
    request.scope.allowed_node_kinds += ["json_deserialize", "json_serialize", "data_merge"]
    observer = GenerationDiagnostics("capability_compile")
    assert validate_blueprint_authorization(request, versioned(plan), graph, snapshot, diagnostics=observer) == []
    proof = next(item for item in observer.as_dict()["planning_consistency"]["checks"] if item["id"] == "task_requirements_per_path")
    assert proof["status"] == "passed"
    observer.bind_control_proof([{"id": "structure", "status": "failed"}])
    proof = next(item for item in observer.as_dict()["planning_consistency"]["checks"] if item["id"] == "task_requirements_per_path")
    assert proof["status"] == "blocked", "新控制检查不能保留旧语义通过状态"


def test_replaced_agents_cannot_escape_their_original_business_branches():
    from server.meta_agent.joint_repair import apply_joint_repair, joint_repair_contract
    from server.tests.test_meta_planner_control_flow import _branch_intent
    from server.tests.test_meta_planner_task_graph_contract import _plan

    request, snapshot = _context()
    plan = versioned(_plan([("answer", [])]))
    base = parse_generation_recipe(from_intent(_branch_intent(), [step("router", {
        "matched": [step("approved")], "unmatched": [step("rejected")],
    })]))
    payload = {"protocol": "plan_recipe_repair_v1",
        "base_checksum": joint_repair_contract(plan, base, request, snapshot, target=None)["base_checksum"],
        "operations": [
            {"op": "replace_agent_group", "source_refs": ["approved", "rejected"], "replacements": [
                {"source_refs": ["approved", "rejected"], "ref": "common", "title": "偷换分支", "task_input": "{{input.user_input}}"}]},
            {"op": "replace_control_flow", "control_flow": [step("router", {"matched": [], "unmatched": []}), step("common")]},
            {"op": "set_final_output", "final_output": {"sources": [{"node_ref": "common"}]}},
        ]}
    with pytest.raises(ValueError, match="JOINT_REPAIR_BRANCH_CHANGED"):
        apply_joint_repair(plan, base, payload, request, snapshot, target=None)


@pytest.mark.asyncio
async def test_joint_failure_keeps_plan_semantics_in_existing_recovery_store(tmp_path):
    from server.meta_agent.failed_recovery import FailedDraftRecovery
    from server.meta_agent.headless_authoring import HeadlessAuthoringService

    base, plan, request, snapshot = case()
    calls = []

    async def completion(*args):
        calls.append(args)
        payload = joint_payload(base, plan, request, snapshot)
        payload["alternatives"] = []
        return [plan.model_dump_json(), base.model_dump_json(), json.dumps(payload)][len(calls) - 1]

    service, authoring = make_service(tmp_path, completion)
    result = await service.generate(request, snapshot)
    headless = HeadlessAuthoringService(authoring_service=authoring, planner_service=service, capability_snapshot_builder=lambda: snapshot)
    recovery = FailedDraftRecovery(headless)
    state, _, selected = recovery._state(result.proposal_id)
    assert state.plan.generation_semantics == plan.generation_semantics
    assert selected["diagnostic_subject"] == "repair_input"
    graph, _ = split_graph()
    candidate, _, validation, diagnostics = recovery._validate(state, graph)
    assert not validation["valid"] and not candidate
    assert any(item["code"] == "TASK_DEPENDENCY_NOT_GUARANTEED" for item in diagnostics["issues"])
    assert authoring.proposal_store.require(result.proposal_id).revision == 1 and len(calls) == 3


@pytest.mark.asyncio
async def test_successful_joint_candidate_reloads_semantics_in_headless(tmp_path):
    from server.meta_agent.headless_authoring import HeadlessAuthoringService

    base, plan, request, snapshot = case()
    replies = [plan.model_dump_json(), base.model_dump_json(), json.dumps(joint_payload(base, plan, request, snapshot))]

    async def completion(*args):
        return replies.pop(0)

    service, authoring = make_service(tmp_path, completion)
    result = await service.generate(request, snapshot)
    assert result.validation["valid"]
    headless = HeadlessAuthoringService(authoring_service=authoring, planner_service=service, capability_snapshot_builder=lambda: snapshot)
    state = headless._state(result.proposal_id)
    assert state.plan.generation_semantics.model_dump(mode="json")["alternatives"] == choice()
    assert validate_blueprint_authorization(state.request, state.plan, state.intent, state.snapshot) == []
    assert authoring.proposal_store.require(result.proposal_id).revision == 1


@pytest.mark.asyncio
async def test_disabled_strategy_keeps_old_repair_protocol_readable(tmp_path):
    base, plan, request, snapshot = case()
    plan = plan.model_copy(update={"generation_semantics": None})
    calls = []

    async def completion(*args):
        calls.append(json.loads(args[2]))
        return [plan.model_dump_json(), base.model_dump_json(), json.dumps({"operations": [
            {"op": "update_node", "node_ref": "answer", "title": "旧协议修复"}]})][len(calls) - 1]

    service, authoring = make_service(tmp_path, completion, enabled=False)
    result = await service.generate(request, snapshot)
    report = authoring.proposal_store.require(result.proposal_id).payload["meta_planner_report"]
    assert len(calls) == 3 and report["repair_protocol"] == "recipe_edits_v1"
    assert report["plan"]["generation_semantics"] is None
    assert "joint_repair" not in report and not result.validation["valid"]


@pytest.mark.parametrize("version", [True, 2])
def test_unknown_or_boolean_semantics_version_is_not_silently_downgraded(version):
    _, plan, _, _ = case()
    payload = plan.model_dump(mode="json")
    payload["generation_semantics"]["version"] = version
    with pytest.raises(ValueError):
        MetaPlannerTaskPlan.model_validate(payload)


@pytest.mark.asyncio
@pytest.mark.parametrize("failure", ["exception", "empty_issues"])
async def test_publish_preflight_failure_cannot_accept_half_repaired_plan(tmp_path, failure):
    base, plan, request, snapshot = case()
    replies = [plan.model_dump_json(), base.model_dump_json(), json.dumps(joint_payload(base, plan, request, snapshot))]

    async def completion(*args):
        return replies.pop(0)

    seen = []

    def reject(candidate):
        seen.append(candidate.id)
        if failure == "empty_issues":
            verdict, workflow, warnings = _preflight(candidate)
            return verdict.model_copy(update={"valid": False, "issues": []}), workflow, warnings
        raise ValueError("SYNTHETIC_PUBLISH_PREFLIGHT_REJECTED")

    service, authoring = make_service(tmp_path, completion)
    service.preflight = reject
    # Fallback preflight uses the same callback; allow that existing diagnostic path.
    fallback = service._fallback_candidate

    def bounded_fallback(**kwargs):
        result = fallback(**kwargs)
        service.preflight = _preflight
        return result

    service._fallback_candidate = bounded_fallback
    result = await service.generate(request, snapshot)
    report = authoring.proposal_store.require(result.proposal_id).payload["meta_planner_report"]
    assert seen and not result.validation["valid"]
    assert report["joint_repair"]["status"] == "rejected"
    assert report["plan"] == plan.model_dump(mode="json")
