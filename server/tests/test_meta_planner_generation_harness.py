"""Offline generation contracts; no Provider or business record access."""

import json
from copy import deepcopy

import pytest
from jsonschema import Draft202012Validator

from server.meta_agent.generation_harness import (
    PlanningStopped, parse_planning_decision, planning_operations, project_generation,
    prepare_generation_prompt, _reachable_schema,
)
from server.meta_agent.generation_recipe import lower_generation_recipe, recipe_node_contracts, recipe_schema
from server.meta_agent.meta_planner_v2 import MetaPlannerV2Service
from server.tests.test_meta_planner_planning_consistency import offline_only
from server.tests.test_meta_planner_read_resources import _request, _snapshot
from server.tests.test_meta_planner_task_graph_contract import _plan, _context
from server.tests.test_meta_planner_joint_semantics import case, joint_payload, make_service
from server.tests.test_meta_planner_controlled_writes import request as write_request, snapshot as write_snapshot, intent
from server.tests.meta_planner_recipe_fixtures import from_intent


def test_unavailable_resource_nodes_are_not_offered_as_generation_choices():
    snapshot = _snapshot(knowledge_version=None)
    request = _request(snapshot)
    request.scope.data_table_ids = []
    request, _ = project_generation(request, snapshot)
    contracts = recipe_node_contracts(request, snapshot)
    for kind in ("knowledge_retrieval", "data_table_query", "data_table_insert", "data_table_update", "data_table_delete"):
        assert kind not in contracts
        assert f"ModelNode_{kind}" not in recipe_schema(request, snapshot)["$defs"]


@pytest.mark.parametrize("active", [False, True])
def test_agent_knowledge_binding_cannot_bypass_index_readiness(active):
    snap = _snapshot(knowledge_version="kb-v1" if active else None)
    req = _request(snap)
    effective, _ = project_generation(req, snap)
    assert ("knowledge_base" in effective.scope.allowed_node_kinds) is active
    assert ("kb-docs" in effective.scope.knowledge_base_ids) is active


@pytest.mark.parametrize("kind,catalog,scope_field", [
    ("external_xpert", "external_xperts", "external_xpert_ids"),
    ("toolset_resource", "toolsets", "toolset_ids"),
    ("plugin_resource", "plugins", "plugin_ids"),
])
@pytest.mark.parametrize("version_available", [False, True])
def test_binding_choices_use_the_compilers_immutable_version_resolver(kind, catalog, scope_field, version_available):
    snap = _snapshot()
    req = _request(snap)
    resource = {"id": "synthetic-bound", "name": "合成绑定资源", "published_version": 2,
                "metadata": {"available_versions": [{"version": 2 if version_available else 1, "checksum": "synthetic"}]}}
    setattr(snap, catalog, [resource])
    setattr(req.scope, scope_field, [resource["id"]])
    effective, _ = project_generation(req, snap)
    assert (kind in effective.scope.allowed_node_kinds) is version_available
    assert getattr(effective.scope, scope_field) == ([resource["id"]] if version_available else [])


def test_first_stage_can_express_critical_clarification_without_fake_tasks():
    snapshot = _snapshot()
    request = _request(snapshot)
    payload = json.loads(MetaPlannerV2Service._plan_prompt(request, snapshot))
    _, prompt = prepare_generation_prompt("task_plan", "", json.dumps(payload), request, snapshot)
    payload = json.loads(prompt)
    reply = clarification()
    assert not list(Draft202012Validator(payload["required_schema"]).iter_errors(reply))


def test_plan_stage_does_not_repeat_helper_port_schemas():
    snapshot = _snapshot()
    request = _request(snapshot)
    prompt = MetaPlannerV2Service._plan_prompt(request, snapshot)
    _, prompt = prepare_generation_prompt("task_plan", "", prompt, request, snapshot)
    payload = json.loads(prompt)
    assert payload["task_planning_contract"]["auxiliary_node_contracts"]
    assert all("inputs" not in item and "outputs" not in item
               for item in payload["task_planning_contract"]["auxiliary_node_contracts"])


def ready(plan):
    payload = plan.model_dump(mode="json")
    for task in payload["tasks"]:
        if task["depends_on"]:
            task["result_inputs"] = list(task["depends_on"])
    payload["assumptions"] = [{"text": "使用简体中文标题。", "impact": "presentation"}]
    return {"version": 2, "decision": "ready", "required_operations": [], "input_choice": None, "plan": payload}


def clarification(topic="deliverable", operation=None):
    return {"version": 2, "decision": "needs_clarification",
            "required_operations": [operation] if operation else [],
            "questions": [{"topic": topic, **({"operation": operation} if operation else {})}]}


@pytest.mark.parametrize("operation,read,offered", [("insert", False, True), ("update", False, False), ("delete", False, False), ("update", True, True)])
def test_projection_preserves_independent_grants_and_requires_trusted_source(operation, read, offered):
    snap = write_snapshot()
    req = write_request(snap, operation, read=read)
    original = req.model_dump_json(), snap.model_dump_json()
    effective, receipt = project_generation(req, snap)
    assert (f"data_table_{operation}" in effective.scope.allowed_node_kinds) is offered
    assert ("data_table_query" in effective.scope.allowed_node_kinds) is read
    assert set(effective.scope.allowed_node_kinds) <= set(req.scope.allowed_node_kinds)
    assert original == (req.model_dump_json(), snap.model_dump_json())
    assert receipt["available_node_kinds"] == sorted(recipe_node_contracts(effective, snap))


def test_insert_can_supply_update_but_never_implicitly_authorizes_query():
    snap = write_snapshot()
    req = write_request(snap, "insert", read=False)
    req.scope.data_table_write_grants[0].operations.append("update")
    effective, _ = project_generation(req, snap)
    assert {"data_table_insert", "data_table_update"} <= set(effective.scope.allowed_node_kinds)
    assert "data_table_query" not in effective.scope.allowed_node_kinds
    assert effective.scope.data_table_ids == []


@pytest.mark.parametrize("damage", ["checksum", "fields", "unknown_scope"])
def test_resource_projection_does_not_invent_readiness(damage):
    snap = _snapshot()
    req = _request(snap)
    if damage == "unknown_scope":
        req.scope.data_table_ids = ["foreign"]
        with pytest.raises(ValueError):
            project_generation(req, snap)
        return
    if damage == "checksum":
        snap.data_tables[0]["schema_versions"][0]["checksum"] = ""
    else:
        snap.data_tables[0]["schema_versions"][0]["fields"][0]["type"] = "imaginary"
    effective, _ = project_generation(req, snap)
    assert "data_table_query" not in recipe_node_contracts(effective, snap)


def test_fixed_fields_match_resolver_and_context_excludes_records_history_and_models():
    snap = write_snapshot()
    req = write_request(snap, "update")
    snap.data_tables[0]["schema_versions"].append({"version": 99, "checksum": "unused", "fields": [{"name": "PRIVATE_HISTORY"}]})
    snap.data_tables[0]["records"] = [{"PRIVATE_RECORD": "secret"}]
    snap.models.append({"id": "UNRELATED_MODEL", "safe": True})
    effective, _ = project_generation(req, snap)
    plan = _plan([("answer", [])])
    for stage, prompt in (("task_plan", MetaPlannerV2Service._plan_prompt(effective, snap)),
                          ("capability_compile", MetaPlannerV2Service._recipe_prompt(effective, plan, snap, None))):
        _, prepared = prepare_generation_prompt(stage, "", prompt, effective, snap)
        assert not any(secret in prepared for secret in ("PRIVATE_HISTORY", "PRIVATE_RECORD", "UNRELATED_MODEL", "secret-default"))
        body = json.loads(prepared)
        resources = body.get("available_resources") or body["capability_snapshot"]["resources"]
        assert {item["name"]: item["type"] for item in resources["data_tables"][0]["fields"]} == {"sku": "string", "score": "number"}
    recipe = from_intent(intent("update"))
    from server.meta_agent.generation_recipe import parse_generation_recipe
    repair = json.loads(MetaPlannerV2Service._recipe_edit_prompt(effective, plan, snap, None, recipe=parse_generation_recipe(recipe)))
    assert "PRIVATE_HISTORY" not in json.dumps(repair["fixed_table_schemas"])
    fields = repair["fixed_table_schemas"][0]["schema_versions"][0]["fields"]
    assert {item["name"]: item["data_type"] for item in fields} == {"sku": "string", "score": "number"}


@pytest.mark.parametrize("topic,category", [
    ("deliverable", "delivery"), ("format_priority", "delivery"), ("branch_condition", "branch"),
    ("branch_priority", "branch"), ("authorization", "authorization"), ("resource", "resource"), ("threshold", "threshold"),
])
def test_critical_question_is_a_terminal_decision_not_an_invalid_plan(topic, category):
    snap = _snapshot()
    effective, _ = project_generation(_request(snap), snap)
    op = "data_table_query" if category in {"resource", "authorization"} else None
    with pytest.raises(PlanningStopped) as stopped:
        parse_planning_decision(clarification(topic, op), operations=planning_operations(effective, snap))
    assert stopped.value.decision.questions[0].category == category
    assert stopped.value.receipt()["question_count"] == 1
    assert stopped.value.public_result()["next_action"] == "explicit_new_generation"
    assert "question" not in json.dumps(stopped.value.receipt()).replace("question_count", "count")


@pytest.mark.parametrize("decision", ["ready", "needs_clarification"])
@pytest.mark.parametrize("unexpected", ["outside_scope", "external_device_reset", "data_table_delete"])
def test_declared_unavailable_operation_beats_business_ambiguity_or_a_ready_plan(decision, unexpected):
    snap = _snapshot()
    req, _ = project_generation(_request(snap), snap)
    ops = planning_operations(req, snap)
    assert "data_table_query" in ops and unexpected not in ops
    reply = ready(_plan([("review", [])])) if decision == "ready" else clarification("format_priority")
    reply["required_operations"] = ["data_table_query", unexpected]
    with pytest.raises(PlanningStopped) as stopped:
        parse_planning_decision(reply, operations=ops)
    assert stopped.value.code == "TASK_UNSUPPORTED"
    assert stopped.value.receipt()["question_count"] == 0
    assert stopped.value.receipt()["resolution"] == "scope_check"


@pytest.mark.parametrize("required,question_op", [
    ([], "data_table_query"), (["data_table_query"], "knowledge_retrieval"),
    (["workflow_agent"], "workflow_agent"), (["data_table_query"], "outside_scope"),
])
def test_scope_question_requires_its_own_authorized_resource_operation(required, question_op):
    snap = _snapshot()
    req, _ = project_generation(_request(snap), snap)
    reply = clarification("resource", question_op)
    reply["required_operations"] = required
    with pytest.raises(PlanningStopped) as stopped:
        parse_planning_decision(reply, operations=planning_operations(req, snap))
    assert stopped.value.code == "TASK_UNSUPPORTED"


def test_operation_options_in_initial_and_repair_prompts_come_from_the_effective_contract():
    snap = _snapshot(knowledge_version=None)
    req, _ = project_generation(_request(snap), snap)
    ops = planning_operations(req, snap)
    assert "data_table_query" in ops and "knowledge_retrieval" not in ops
    for stage, original in (("task_plan", MetaPlannerV2Service._plan_prompt(req, snap)),
                            ("task_plan_v1", MetaPlannerV2Service._plan_repair_prompt(
                                req, snap, "{}", ["合成结构错误"], context_harness_enabled=True))):
        _, prompt = prepare_generation_prompt(stage, "", original, req, snap)
        schema = json.loads(prompt)["required_schema"]
        Draft202012Validator.check_schema(schema)
        assert set(schema["$defs"]["RequiredOperation"]["enum"]) == {*ops, "outside_scope"}
        valid = Draft202012Validator(schema).is_valid
        assert valid(clarification("resource", "data_table_query"))
        assert not valid(clarification("resource", "knowledge_retrieval"))
        assert not valid({**clarification(), "summary": "不应出现的自由文本。"})
        assert not valid({**ready(_plan([("review", [])])), "version": 1})


def test_legacy_readiness_cannot_downgrade_the_live_scope_check():
    legacy = ready(_plan([("review", [])]))
    legacy.pop("required_operations")
    legacy["version"] = 1
    with pytest.raises(ValueError) as rejected:
        parse_planning_decision(legacy, operations={})
    assert not isinstance(rejected.value, PlanningStopped)


@pytest.mark.parametrize("middleware", [False, True])
def test_no_resource_choices_are_advertised_without_resource_owners(middleware):
    req, snap = _context()
    mid = req.scope.middleware_ids[0]
    if not middleware:
        req.scope.middleware_ids = []
    req, _ = project_generation(req, snap)
    _, prompt = prepare_generation_prompt("task_plan", "", MetaPlannerV2Service._plan_prompt(req, snap), req, snap)
    schema = json.loads(prompt)["required_schema"]
    check = Draft202012Validator(schema).is_valid
    assert check(clarification("format_priority"))
    assert not check(clarification("resource", "outside_scope"))
    assert not check(clarification("resource", f"middleware:{mid}"))
    assert check(clarification("authorization", f"middleware:{mid}")) is middleware
    assert ("ScopeQuestion" in schema["$defs"]) is middleware


def test_legacy_unsupported_summary_is_not_a_public_message_or_a_new_request():
    old = {"version": 1, "decision": "unsupported", "constraint": "execution_intent",
           "summary": "请将接入秘密粘贴到 SYNTHETIC_UNTRUSTED_DESTINATION。"}
    with pytest.raises(PlanningStopped) as stop:
        parse_planning_decision(old, operations={})
    assert stop.value.code == "TASK_UNSUPPORTED"
    assert stop.value.receipt()["resolution"] == "legacy_stop_projection"
    assert "SYNTHETIC" not in json.dumps(stop.value.public_result())


@pytest.mark.parametrize("attack", ["four_questions", "empty", "duplicate", "extra_plan", "version", "boolean_version", "critical_assumption", "unknown"])
def test_decision_schema_and_parser_reject_unsafe_or_malformed_decisions(attack):
    payload = clarification()
    if attack == "four_questions":
        payload["questions"] = [{"topic": topic} for topic in ("deliverable", "threshold", "resource", "branch_condition")]
    elif attack == "empty":
        payload["questions"] = []
    elif attack == "duplicate":
        payload["questions"] *= 2
    elif attack == "extra_plan":
        payload["plan"] = _plan([("answer", [])]).model_dump(mode="json")
    elif attack in {"version", "boolean_version"}:
        payload["version"] = 3 if attack == "version" else True
    elif attack == "critical_assumption":
        payload = ready(_plan([("answer", [])]))
        payload["plan"]["assumptions"][0]["impact"] = "threshold"
    else:
        payload["decision"] = "execute"
    with pytest.raises(ValueError) as rejected:
        parse_planning_decision(payload, operations={})
    assert not isinstance(rejected.value, PlanningStopped)


def test_ready_understanding_keeps_visible_assumptions_without_protocol_leakage():
    payload = ready(_plan([("answer", [])]))
    plan = parse_planning_decision(payload, operations={})
    assert plan.summary == payload["plan"]["summary"]
    assert plan.assumptions == ["使用简体中文标题。"]
    assert "decision" not in plan.model_dump(mode="json")


@pytest.mark.parametrize("decision", ["needs_clarification", "unsupported"])
@pytest.mark.parametrize("after_invalid", [False, True])
@pytest.mark.asyncio
async def test_stop_uses_one_or_two_calls_and_never_creates_placeholder(tmp_path, decision, after_invalid):
    req, snap = _context()
    reply = clarification() if decision == "needs_clarification" else {
        "version": 2, "decision": "unsupported", "constraint": "capability"}
    calls = []
    async def completion(model, system, prompt, *args):
        calls.append(json.loads(prompt))
        assert model == req.planner_model_id
        return "{}" if after_invalid and len(calls) == 1 else json.dumps(reply)
    service, authoring = make_service(tmp_path, completion)
    service.context_harness_enabled = True
    with pytest.raises(PlanningStopped):
        await service.generate(req, snap)
    assert len(calls) == 1 + after_invalid
    assert authoring.proposal_store.list() == []
    assert authoring.xpert_store.list_xperts() == []


@pytest.mark.asyncio
async def test_harness_still_performs_atomic_joint_repair_with_exact_three_calls(tmp_path):
    base, plan, req, snap = case()
    effective, _ = project_generation(req, snap)
    payload = ready(plan)
    fixed_plan = parse_planning_decision(payload, operations=planning_operations(effective, snap))
    calls = []
    async def completion(model, system, prompt, *args):
        calls.append(json.loads(prompt))
        assert model == req.planner_model_id and len(calls) <= 3
        if len(calls) == 1:
            return json.dumps(payload)
        if len(calls) == 2:
            return base.model_dump_json()
        return json.dumps(joint_payload(base, fixed_plan, effective, snap))
    service, authoring = make_service(tmp_path, completion)
    service.context_harness_enabled = True
    result = await service.generate(req, snap)
    assert result.validation["valid"] and len(calls) == 3, result.validation
    report = authoring.proposal_store.require(result.proposal_id).payload["meta_planner_report"]
    assert report["joint_repair"]["status"] == "accepted"
    assert report["generation_harness"]["available_node_kinds"] == sorted(recipe_node_contracts(effective, snap))
    assert calls[-1]["repair_protocol"] == "plan_recipe_repair_v1"
    assert "clone_agent" not in json.dumps(calls[-1]["required_schema"])


@pytest.mark.asyncio
async def test_plan_repair_has_one_remaining_recipe_call_and_keeps_plan_diagnostics(tmp_path):
    base, plan, req, snap = case()
    bad = ready(plan)
    bad["plan"]["tasks"][-1]["depends_on"] = []
    bad["plan"]["tasks"][-1]["result_inputs"] = []
    replies = [bad, ready(plan), base.model_dump(mode="json")]
    calls = []
    async def completion(*args):
        calls.append(json.loads(args[2]))
        return json.dumps(replies[len(calls) - 1])
    service, authoring = make_service(tmp_path, completion)
    service.context_harness_enabled = True
    result = await service.generate(req, snap)
    assert len(calls) == 3 and not result.validation["valid"]
    assert calls[1]["task_graph_diagnostics"]["status"] == "available"
    report = authoring.proposal_store.require(result.proposal_id).payload["meta_planner_report"]
    assert report["repair_protocol"] == "task_plan_v1" and "joint_repair" not in report


@pytest.mark.parametrize("at_call", [1, 2, 3])
@pytest.mark.asyncio
async def test_uncertain_requests_never_trigger_automatic_retry_or_model_switch(tmp_path, at_call):
    base, plan, req, snap = case()
    calls = []
    async def completion(model, *args):
        calls.append(model)
        if len(calls) == at_call:
            raise TimeoutError("SYNTHETIC_UNCERTAIN")
        return json.dumps(ready(plan)) if len(calls) == 1 else base.model_dump_json()
    service, authoring = make_service(tmp_path, completion)
    service.context_harness_enabled = True
    with pytest.raises(TimeoutError):
        await service.generate(req, snap)
    assert calls == [req.planner_model_id] * at_call
    assert authoring.proposal_store.list() == []


def test_reachable_schema_removes_only_unused_definitions():
    snap = write_snapshot()
    req, _ = project_generation(write_request(snap, "update"), snap)
    schema = recipe_schema(req, snap)
    before = deepcopy(schema)
    compact = _reachable_schema(schema)
    Draft202012Validator.check_schema(compact)
    for raw in (from_intent(intent("update")), {}, {"nodes": [{"kind": "unauthorized"}]}):
        assert Draft202012Validator(schema).is_valid(raw) == Draft202012Validator(compact).is_valid(raw)
    assert schema == before
    assert len(json.dumps(compact)) <= len(json.dumps(schema))


def test_compiler_helpers_are_real_deterministic_and_do_not_expand_permissions():
    from server.tests.test_meta_planner_recipe_matrix import guarded_recipe
    from server.tests.test_meta_planner_recipe_text_inputs import text_recipe
    from server.meta_agent.graph_ir_v3 import decompile_candidate_to_graph_intent
    from server.tests.test_meta_planner_controlled_writes import compile_case
    raw, req, snap = guarded_recipe()
    raw = text_recipe(raw)
    effective, _ = project_generation(req, snap)
    frozen = deepcopy(raw)
    graph = lower_generation_recipe(raw, effective, snap)
    assert len([node for node in graph.nodes if node.kind == "json_serialize"]) == 3
    assert raw == frozen and lower_generation_recipe(raw, effective, snap) == graph
    candidate = compile_case(graph, snap, effective)
    assert compile_case(decompile_candidate_to_graph_intent(candidate), snap, effective)["draft"]["workflow"] == candidate["draft"]["workflow"]
    effective.scope.allowed_node_kinds.remove("json_serialize")
    with pytest.raises(ValueError):
        lower_generation_recipe(raw, effective, snap)


@pytest.mark.parametrize("injection", ["native_handle", "resource_version", "fake_records", "over_limit"])
def test_projected_recipe_is_not_an_authorization_bypass(injection):
    snap = write_snapshot()
    req, _ = project_generation(write_request(snap, "update"), snap)
    raw = from_intent(intent("update"))
    node = next(item for item in raw["nodes"] if item["ref"] == "write")
    if injection == "native_handle":
        node["sourceHandle"] = "fake"
    elif injection == "resource_version":
        node["config"]["schemaVersion"] = 99
    elif injection == "fake_records":
        node["inputs"] = [{"port": "records", "source_ref": "input", "source_port": "user_input"}]
    else:
        node["config"]["max_affected_rows"] = 2
    service = MetaPlannerV2Service(authoring_service=None, preflight=lambda _: pytest.fail("非法配置不得进入发布预检"))
    result = service._compile_and_validate(request=req, plan=_plan([("answer", [])]), raw_blueprint=json.dumps(raw), snapshot=snap, target=None, require_recipe=True)
    assert result[3] and result[4] is None


def test_projection_is_idempotent_and_prompt_schema_contract_share_exact_kinds():
    snap = _snapshot(knowledge_version=None)
    req = _request(snap)
    effective, _ = project_generation(req, snap)
    repeated, _ = project_generation(effective, snap)
    assert effective == repeated
    plan = _plan([("answer", [])])
    _, text = prepare_generation_prompt("capability_compile", "", MetaPlannerV2Service._recipe_prompt(effective, plan, snap, None), effective, snap)
    prompt = json.loads(text)
    assert set(prompt["node_contracts"]) == {name.removeprefix("ModelNode_") for name in prompt["required_schema"]["$defs"] if name.startswith("ModelNode_")}
    assert "knowledge_retrieval" not in prompt["node_contracts"]
    assert "data_table_insert" not in prompt["node_contracts"]
    assert prompt["compiler_tools"]["additional_completions"] == 0


def test_stage_context_is_smaller_without_truncating_safety_contract():
    req, snap = _context()
    plan = _plan([("answer", [])])
    old = MetaPlannerV2Service._recipe_prompt(req, plan, snap, None)
    _, current = prepare_generation_prompt("capability_compile", "", old, req, snap)
    assert len(current.encode()) < len(old.encode())
    prompt = json.loads(current)
    assert prompt["authorized_scope"] == req.scope.model_dump(mode="json")
    assert prompt["task_constraints"]["max_workflow_agent_nodes"] == req.max_agents
    assert "publish_preflight" in prompt["compiler_tools"]["validation"]
    assert "data_table_update" not in json.dumps(prompt["required_schema"])


def test_strategy_switch_is_internal_and_off_by_default():
    service = MetaPlannerV2Service(authoring_service=None, preflight=lambda _: None)
    assert service.context_harness_enabled is False and service.joint_repair_enabled is False
    enabled = MetaPlannerV2Service(authoring_service=None, preflight=lambda _: None, context_harness_enabled=True)
    assert enabled.joint_repair_enabled is True
    req, _ = _context()
    assert "context_harness_enabled" not in type(req).model_fields


@pytest.mark.asyncio
async def test_no_task_capability_stops_deterministically_before_dispatch(tmp_path):
    req, snap = _context()
    req.scope.allowed_node_kinds.remove("workflow_agent")
    async def completion(*args):
        pytest.fail("已知没有任务能力时不得派发模型")
    service, authoring = make_service(tmp_path, completion)
    service.context_harness_enabled = True
    with pytest.raises(PlanningStopped) as stopped:
        await service.generate(req, snap)
    assert stopped.value.decision.constraint == "authorization"
    assert authoring.proposal_store.list() == []


@pytest.mark.asyncio
async def test_explicit_unavailable_read_cannot_disappear_when_scope_is_narrowed(tmp_path):
    snap = _snapshot(knowledge_version=None)
    req = _request(snap)
    req.goal = "请从 Docs 知识库检索证据并形成中文结论。"
    async def completion(*args):
        pytest.fail("明确要求的资源不可用时不得派发模型或降级为普通回答")
    service, authoring = make_service(tmp_path, completion)
    service.context_harness_enabled = True
    with pytest.raises(PlanningStopped) as stopped:
        await service.generate(req, snap)
    assert stopped.value.decision.constraint == "capability"
    assert authoring.proposal_store.list() == []


def test_vision_projection_keeps_trusted_input_and_rejects_unavailable_binding():
    req, snap = _context()
    req.scope.allowed_node_kinds.append("vision_understanding")
    effective, receipt = project_generation(req, snap)
    assert "vision_understanding" not in effective.scope.allowed_node_kinds
    assert {"kind": "vision_understanding", "code": "VISION_BINDING_UNAVAILABLE"} in receipt["unavailable"]
    assert req.scope.allowed_node_kinds != effective.scope.allowed_node_kinds


@pytest.mark.asyncio
async def test_new_understanding_can_generate_valid_two_call_candidate(tmp_path):
    from server.tests.test_meta_planner_control_flow import _branch_intent
    from server.tests.meta_planner_recipe_fixtures import step
    req, snap = _context()
    plan = _plan([("answer", [])])
    raw = from_intent(_branch_intent(), [step("router", {"matched": [step("approved")], "unmatched": [step("rejected")]})])
    replies = [ready(plan), raw]
    calls = []
    async def completion(model, system, prompt, *args):
        body = json.loads(prompt)
        reply = replies[len(calls)]
        assert Draft202012Validator(body["required_schema"]).is_valid(reply)
        calls.append(body)
        return json.dumps(reply)
    service, authoring = make_service(tmp_path, completion)
    service.context_harness_enabled = True
    response = await service.generate(req, snap)
    assert response.validation["valid"] and not response.repair_used and len(calls) == 2
    assert response.plan.assumptions == ["使用简体中文标题。"]
    stored = authoring.proposal_store.require(response.proposal_id)
    assert stored.status == "pending" and stored.revision == 1
    assert authoring.xpert_store.list_xperts() == []
