"""Synthetic typed-input obligations. Never generate, dispatch or execute a workflow."""
from copy import deepcopy
import json

import pytest
from jsonschema import Draft202012Validator

from server.meta_agent.generation_harness import PlanningStopped, prepare_generation_prompt
from server.meta_agent.generation_recipe import parse_recipe_syntax
from server.meta_agent.joint_repair import apply_joint_repair, joint_repair_contract
from server.meta_agent.meta_planner_v2 import MetaPlannerV2Service
from server.tests.test_meta_planner_business_branch import parsed
from server.tests.test_meta_planner_dependency_evidence import prompt
from server.tests.test_meta_planner_entry_repair_consistency import compile_pair
from server.tests.test_meta_planner_generation_harness import ready
from server.tests.test_meta_planner_joint_semantics import make_service
from server.tests.test_meta_planner_task_graph_contract import _plan
from server.tests.test_meta_planner_typed_input_feedback import typed_case
from server.workflow_native.control_data import evaluate_typed_condition
from server.workflow_native.values import deserialize_workflow_value


def sample():
    base, _, req, snap = typed_case()
    req.goal = "输入是 JSON。sealed 为必填布尔值，label 为必填字符串；不合法就停止。封存时写入库建议，否则写待验说明。"
    req.max_agents = 4
    first = ready(_plan([("archive", []), ("inspect", []), ("deliver", ["archive", "inspect"])]))
    first["plan"]["generation_semantics"] = {"version": 1, "alternatives": [
        {"task_id": "deliver", "dependencies": ["archive", "inspect"]}]}
    first["parsed_boolean"] = {"field": "sealed", "required_fields": {"sealed": "boolean", "label": "string"},
                               "true_task_id": "archive", "false_task_id": "inspect"}
    raw = base.model_dump(mode="json")
    parser, agent = raw["nodes"]
    parser["config"]["expected_schema"] = {"type": "object", "properties": {
        "sealed": {"type": "boolean"}, "label": {"type": "string"}}, "required": ["label", "sealed"]}
    rule = {"field": "sealed", "operator": "equals", "value_type": "boolean", "value": True}
    route = {"kind": "condition", "ref": "select_arm", "title": "检查封存状态", "config": rule,
             "inputs": [{"port": "value", "source_ref": "decode", "source_port": "value"}]}
    arm = lambda ref, duty: dict(deepcopy(agent), ref=ref, task_ids=[duty])
    raw["nodes"] = [parser, route, arm("first_out", "archive"), arm("other_out", "inspect")]
    for ref in ("first_out", "other_out"):
        final = arm(ref + "_final", "deliver")
        final["config"]["task_input"] = "{{" + ref + ".result}}"
        raw["nodes"].append(final)
    step = lambda ref: {"type": "node", "node_ref": ref}
    raw["control_flow"] = [step("decode"), dict(step("select_arm"), branches=[
        {"outcome_ref": outcome, "steps": [step(ref), step(ref + "_final")]} for outcome, ref in
        (("matched", "first_out"), ("unmatched", "other_out"))])]
    raw["final_output"]["sources"] = [{"node_ref": ref + "_final"} for ref in ("first_out", "other_out")]
    return req, snap, first, raw


@pytest.mark.parametrize("wire,expected", [
    ('{"sealed":true,"label":"x"}', True), ('{"sealed":false,"label":"x"}', False),
    ('{"sealed":"false","label":"x"}', None), ('{"sealed":0,"label":"x"}', None),
    ('{"label":"x"}', None), ('{"sealed":false}', None), ('{"sealed":null,"label":"x"}', None),
    ('[]', None), ('broken', None)])
def test_parser_error_is_not_a_false_business_value(wire, expected):
    _, _, _, raw = sample()
    schema = raw["nodes"][0]["config"]["expected_schema"]
    if expected is None:
        with pytest.raises(ValueError):
            deserialize_workflow_value(wire, expected_schema=schema)
        return
    value = deserialize_workflow_value(wire, expected_schema=schema)
    assert evaluate_typed_condition(value, field="sealed", operator="equals", value_type="boolean", expected=True) is expected


def test_legacy_plan_reproduces_both_failure_modes_without_weakening_coverage():
    req, snap, first, raw = sample()
    first.pop("parsed_boolean")
    old_plan = deepcopy(first["plan"])
    first["plan"]["tasks"].insert(0, ready(_plan([("mechanical", [])]))["plan"]["tasks"][0])
    for task in first["plan"]["tasks"][1:3]:
        task.update(depends_on=["mechanical"], result_inputs=[])
    plan = parsed(req, snap, first)
    result = compile_pair(parse_recipe_syntax(raw), plan, req, snap)
    assert not result[2]["valid"] and any("mechanical is not covered" in i for i in result[3])
    # Without a frozen field assertion both inverted arms are structurally valid.
    first["plan"] = old_plan
    raw["nodes"][1]["config"]["value"] = False
    result = compile_pair(parse_recipe_syntax(raw), parsed(req, snap, first), req, snap)
    assert result[2]["valid"] and result[3] == [], result[3]


@pytest.mark.parametrize("change", ["none", "equivalent", "inverted", "untyped", "missing_field", "raw_text", "same_arm"])
def test_declared_binding_must_survive_recipe_lowering_and_final_validation(change):
    req, snap, first, raw = sample()
    plan = parsed(req, snap, first)
    assert set(t.task_id for t in plan.tasks) == {"archive", "inspect", "deliver"}
    assert plan.generation_semantics.parsed_boolean.field == "sealed"
    config, router = raw["nodes"][0]["config"], raw["nodes"][1]
    if change in ("inverted", "equivalent"):
        router["config"]["value"] = False
    if change == "equivalent":
        arms = raw["control_flow"][1]["branches"]
        arms[0]["steps"], arms[1]["steps"] = arms[1]["steps"], arms[0]["steps"]
    if change == "untyped":
        config["expected_schema"]["properties"]["sealed"] = {"type": "string"}
    if change == "missing_field":
        config["expected_schema"]["required"].remove("label")
    if change == "raw_text":
        router["inputs"][0].update(source_ref="input", source_port="user_input")
        router["config"].update(field="", operator="contains", value_type="text", value="sealed")
    if change == "same_arm":
        raw["nodes"][3]["task_ids"] = ["archive", "inspect"]
    result = compile_pair(parse_recipe_syntax(raw), plan, req, snap)
    if change in ("none", "equivalent"):
        assert result[2]["valid"] and result[3] == [], result[3]
    else:
        assert not result[2]["valid"] and result[3]
        if change in ("inverted", "missing_field"):
            code = "TASK_BRANCH_DELIVERY_MISMATCH" if change == "inverted" else "TASK_PARSED_BOOLEAN_BINDING"
            assert any(code in issue for issue in result[3]), result[3]


def precursor_case():
    req, snap, first, _ = sample()
    root = ready(_plan([("prior", [])]))["plan"]["tasks"][0]
    first["plan"]["tasks"].insert(0, root)
    for task in first["plan"]["tasks"][1:3]:
        task.update(depends_on=["prior"], result_inputs=["prior"])
    return req, snap, first, root


def test_typed_arm_rejects_an_unowned_predecessor_at_plan_admission():
    from server.meta_agent.generation_diagnostics import GenerationDiagnostics

    req, snap, first, root = precursor_case()
    root.update(title="输入准备", output_contract="类型校验后的原始对象")
    with pytest.raises(ValueError, match="TASK_TYPED_PREDECESSOR_SOURCE") as first_error:
        parsed(req, snap, first)
    req.goal += "输入是 JSON 对象，必须先做严格类型校验。"
    root["output_contract"] = "严格类型校验后的 JSON 对象"
    for alias in ("严格类型校验", "JSON 对象"):
        with pytest.raises(ValueError, match="TASK_TYPED_PREDECESSOR_SOURCE"):
            parsed(req, snap, dict(first, typed_predecessor_outputs={"prior": alias}))
    # Opaque legacy declarations are not authority to discard a possible business result.
    _, _, folded, _ = sample()
    with pytest.raises(ValueError, match="TASK_TYPED_PREDECESSOR_UNRESOLVED") as correction_error:
        parsed(req, snap, folded, previous=first)
    diagnostics = GenerationDiagnostics("task_plan")
    for error in (first_error, correction_error):
        diagnostics.exception(error.value)
    assert [issue["code"] for issue in diagnostics.issues] == [
        "TASK_TYPED_PREDECESSOR_SOURCE", "TASK_TYPED_PREDECESSOR_UNRESOLVED"]
    assert parsed(req, snap, folded).generation_semantics.parsed_boolean.field == "sealed"


def test_typed_business_result_needs_source_and_survives_repair():
    req, snap, first, root = precursor_case()
    req.goal += "另需先生成差异清单，两个分支都依据这份清单撰写。"
    root["output_contract"] = "差异清单"
    first["typed_predecessor_outputs"] = {"prior": "差异清单"}
    good = parsed(req, snap, first)
    assert good.generation_semantics.result_inputs["archive"] == ["prior"]
    assert "typed_predecessor_outputs" not in good.model_dump()
    for quote in ("sealed", "不存在的产物", "两个分支"):
        with pytest.raises(ValueError, match="TASK_TYPED_PREDECESSOR_SOURCE"):
            parsed(req, snap, dict(first, typed_predecessor_outputs={"prior": quote}))
    _, _, folded, _ = sample()
    with pytest.raises(ValueError, match="TASK_RESULT_REQUIREMENT_DROPPED"):
        parsed(req, snap, folded, previous=first)
    assert Draft202012Validator(prompt(req, snap)["required_schema"]).is_valid(first)
    # A malformed old quote cannot bind an otherwise valid correction.
    old = deepcopy(first)
    old["typed_predecessor_outputs"]["prior"] = "两个分支"
    assert parsed(req, snap, first, previous=old) == good
    ordered = deepcopy(first)
    for task in ordered["plan"]["tasks"][1:3]:
        task["result_inputs"] = []
    with pytest.raises(ValueError, match="TASK_TYPED_PREDECESSOR_SOURCE"):
        parsed(req, snap, folded, previous=ordered)
    req.goal = req.goal.replace("另需先生成", "不要生成")
    with pytest.raises(ValueError, match="TASK_TYPED_PREDECESSOR_SOURCE"):
        parsed(req, snap, first)


@pytest.mark.asyncio
async def test_typed_plan_can_correct_an_order_only_parser_alias_before_recipe(tmp_path):
    req, snap, first, _ = precursor_case()
    for task in first["plan"]["tasks"][1:3]:
        task["result_inputs"] = []
    _, _, corrected, recipe = sample()
    calls = []

    async def local(model, system, prompt_text, *_):
        calls.append(json.loads(prompt_text))
        return json.dumps([first, corrected, recipe][len(calls) - 1], ensure_ascii=False)

    service, authoring = make_service(tmp_path, local)
    service.context_harness_enabled = True
    result = await service.generate(req, snap)
    report = authoring.proposal_store.require(result.proposal_id).payload["meta_planner_report"]
    assert result.validation["valid"] and report["repair_protocol"] == "task_plan_v1"
    assert [entry["stage"] for entry in report["generation_evidence"]["calls"]] == [
        "task_plan", "task_plan_v1", "capability_compile"]
    assert len(calls) == 3 and "joint_repair" not in report and not authoring.xpert_store.list_xperts()


def test_typed_output_source_is_private_and_only_projected_with_typed_input():
    req, snap, first, _ = sample()
    fields = prompt(req, snap)["required_schema"]["$defs"]["ReadyDecision"]["properties"]
    assert "typed_predecessor_outputs" in fields and "解析" in fields["parsed_boolean"]["description"]
    plain = {**first, "typed_predecessor_outputs": {}, "parsed_boolean": None}
    omitted = {k: v for k, v in plain.items() if k != "typed_predecessor_outputs"}
    claimed = {**plain, "typed_predecessor_outputs": {"archive": "未经证明的业务产物"}}
    for previous in (None, plain):
        validator = Draft202012Validator(prompt(req, snap, previous)["required_schema"])
        assert validator.is_valid(omitted) and validator.is_valid(plain)
        assert parsed(req, snap, plain, previous=previous) == parsed(req, snap, omitted, previous=previous)
        assert not validator.is_valid(claimed)
        with pytest.raises(ValueError, match="TASK_TYPED_PREDECESSOR_SOURCE"):
            parsed(req, snap, claimed, previous=previous)
    req.scope.allowed_node_kinds.remove("json_deserialize")
    assert "typed_predecessor_outputs" not in prompt(req, snap)["required_schema"]["$defs"]["ReadyDecision"]["properties"]
    with pytest.raises(ValueError, match="TASK_TYPED_PREDECESSOR_SOURCE"):
        parsed(req, snap, plain)


def test_private_contract_is_scoped_and_protected_on_correction():
    req, snap, first, _ = sample()
    for prior in (None, first):
        assert Draft202012Validator(prompt(req, snap, prior)["required_schema"]).is_valid(first)
    old = {k: v for k, v in first.items() if k != "parsed_boolean"}
    assert "parsed_boolean" not in json.dumps(parsed(req, snap, old).model_dump(mode="json"))
    for bad in (old, {**first, "parsed_boolean": dict(first["parsed_boolean"], true_task_id="inspect")}):
        with pytest.raises(ValueError, match="PARSED_BOOLEAN"):
            parsed(req, snap, bad, previous=first)
    with pytest.raises(ValueError, match="PARSED_BOOLEAN"):
        parsed(req, snap, {**first, "parsed_boolean": dict(first["parsed_boolean"], false_task_id="undeclared")})
    req.scope.allowed_node_kinds.remove("json_deserialize")
    assert not Draft202012Validator(prompt(req, snap)["required_schema"]).is_valid(first)
    with pytest.raises(PlanningStopped) as stop:
        parsed(req, snap, first)
    assert stop.value.code == "TASK_UNSUPPORTED"


def test_ready_schema_excludes_a_forest_of_independent_deliveries():
    from server.meta_agent.meta_planner_v2 import validate_task_plan

    req, snap, first, _ = sample()
    validator = Draft202012Validator(prompt(req, snap)["required_schema"])
    assert validator.is_valid(first)
    split = deepcopy(first)
    split["plan"] = ready(_plan([("archive", []), ("inspect", [])]))["plan"]
    assert validate_task_plan(parsed(req, snap, split), max_agents=4, authorized_agent_ids=set())
    assert not validator.is_valid(split)
    # The schema is only a necessary condition. A partially connected forest still needs topology validation.
    split["plan"] = ready(_plan([("archive", []), ("inspect", []), ("deliver", ["archive"])]))["plan"]
    assert validator.is_valid(split)
    assert validate_task_plan(parsed(req, snap, split), max_agents=4, authorized_agent_ids=set())


def test_corrected_ready_schema_projects_the_same_typed_bindings_as_the_decoder():
    req, snap, first, _ = sample()
    fresh = Draft202012Validator(prompt(req, snap)["required_schema"])
    feedback = prompt(req, snap, first)
    repair = Draft202012Validator(feedback["required_schema"])
    assert repair.is_valid(first)
    for changes in (None, {"false_task_id": "archive"}, {"true_task_id": "inspect", "false_task_id": "archive"},
                    {"required_fields": {"sealed": "boolean"}}, {"field": "label", "required_fields": {
                        "label": "boolean", "sealed": "boolean"}}):
        revised = deepcopy(first)
        if changes is None:
            revised.pop("parsed_boolean")
        else:
            revised["parsed_boolean"].update(changes)
        assert fresh.is_valid(revised)
        with pytest.raises(ValueError, match="PARSED_BOOLEAN_DRIFT"):
            parsed(req, snap, revised, previous=first)
        assert not repair.is_valid(revised)
    invalid = deepcopy(first)
    invalid["parsed_boolean"]["true_task_id"] = "absent"
    partial = Draft202012Validator(prompt(req, snap, invalid)["required_schema"])
    assert partial.is_valid(first)
    bad = deepcopy(first)
    bad["parsed_boolean"]["false_task_id"] = "archive"
    assert not partial.is_valid(bad)
    assert "parsed_boolean_repair_feedback" in feedback and "parsed_boolean_repair_feedback" not in prompt(req, snap)


def test_fake_helper_cannot_receive_credit_for_an_agent_and_wrong_field_is_not_grounded():
    req, snap, first, raw = sample()
    bad = deepcopy(first)
    bad["parsed_boolean"]["required_fields"]["unmentioned"] = "string"
    with pytest.raises(ValueError, match="PARSED_BOOLEAN_SOURCE"):
        parsed(req, snap, bad)
    plan = parsed(req, snap, first)
    raw["nodes"][0]["task_ids"] = ["archive"]
    raw["nodes"][2]["task_ids"] = []
    try:
        recipe = parse_recipe_syntax(raw)
    except ValueError as ex:
        assert "task" in str(ex)
    else:
        result = compile_pair(recipe, plan, req, snap)
        assert not result[2]["valid"] and result[3]


def test_joint_repair_retains_typed_contract_and_cannot_change_its_business_config():
    req, snap, first, raw = sample()
    plan, recipe = parsed(req, snap, first), parse_recipe_syntax(raw)
    contract = joint_repair_contract(plan, recipe, req, snap, target=None)
    body = MetaPlannerV2Service._joint_repair_prompt(req, plan, snap, None, recipe=recipe, issues=[], recipe_diagnostics={})
    hint = json.loads(prepare_generation_prompt("plan_recipe_repair_v1", "", body, req, snap)[1])["compiler_tools"]["parsed_boolean"]
    assert hint["expected_schema"]["required"] == ["label", "sealed"] and hint["helper_task_ids"] == []
    patch = {"protocol": "plan_recipe_repair_v1", "base_checksum": contract["base_checksum"],
             "alternatives": first["plan"]["generation_semantics"]["alternatives"],
             "operations": [{"op": "update_node", "node_ref": "select_arm", "config": dict(raw["nodes"][1]["config"], value=False)}]}
    with pytest.raises(ValueError, match="JOINT_REPAIR_BUSINESS_CONFIG_CHANGED"):
        apply_joint_repair(plan, recipe, patch, req, snap, target=None)
    patch["operations"] = [{"op": "update_node", "node_ref": "first_out", "title": "封存报告"}]
    fixed, edited, _ = apply_joint_repair(plan, recipe, patch, req, snap, target=None)
    assert fixed.model_dump(mode="json") == plan.model_dump(mode="json")
    assert compile_pair(edited, fixed, req, snap)[2]["valid"]


def test_malformed_arm_does_not_unfreeze_source_or_other_arm():
    req, snap, first, _ = sample()
    invalid = deepcopy(first)
    invalid["parsed_boolean"]["true_task_id"] = ["invalid"]
    assert parsed(req, snap, first, previous=invalid).generation_semantics.parsed_boolean.true_task_id == "archive"
    for revised in (dict(first, parsed_boolean=None),
                    dict(first, parsed_boolean=dict(first["parsed_boolean"], false_task_id="archive"))):
        with pytest.raises(ValueError, match="PARSED_BOOLEAN_DRIFT"):
            parsed(req, snap, revised, previous=invalid)


def duty_case():
    req, snap, first, raw = sample()
    first["plan"] = ready(_plan([("advise", [])]))["plan"]
    quotes = {"when_true": "写入库建议", "when_false": "写待验说明"}
    first["parsed_boolean"].update(true_task_id="advise", false_task_id="advise", duty_sources=quotes)
    raw["nodes"] = raw["nodes"][:4]
    for node, quote in zip(raw["nodes"][2:], quotes.values()):
        node["task_ids"] = ["advise"]
        node["config"]["role_prompt"] = "依据输入撰写。\n分支交付依据：" + quote
    for b in raw["control_flow"][1]["branches"]:
        b["steps"].pop()
    raw["final_output"]["sources"] = [{"node_ref": node["ref"]} for node in raw["nodes"][2:]]
    return req, snap, first, raw


def declared_duty_case():
    req, snap, first, raw = duty_case()
    for node in raw["nodes"][2:]:
        node["config"]["role_prompt"] = node["config"]["role_prompt"].splitlines()[0]
    raw["duty_bindings"] = {"when_true": "first_out", "when_false": "other_out"}
    return req, snap, first, raw


@pytest.mark.parametrize("change,valid", [
    ("none", True), ("reverse_condition_and_edges", True), ("edges_only", False),
    ("refs_only", False), ("duplicate", False), ("unknown", False), ("helper", False),
    ("inline_role", False), ("inline_input", False), ("unanchored", False),
    ("absent_plan_sources", False), ("contradictory_body", True),
])
def test_declared_duty_cross_checks_independent_path(change, valid):
    from server.meta_agent.generation_diagnostics import GenerationDiagnostics
    from server.tests.test_meta_planner_entry_repair_consistency import _preflight

    req, snap, first, raw = declared_duty_case()
    pair = raw["duty_bindings"]
    if change in ("edges_only", "reverse_condition_and_edges"):
        left, right = raw["control_flow"][1]["branches"]
        left["steps"], right["steps"] = right["steps"], left["steps"]
        if change == "reverse_condition_and_edges":
            raw["nodes"][1]["config"]["value"] = False
    elif change == "refs_only":
        pair["when_false"], pair["when_true"] = pair["when_true"], pair["when_false"]
    elif change in ("duplicate", "unknown", "helper"):
        pair["when_false"] = {"duplicate": "first_out", "unknown": "not_present", "helper": "decode"}[change]
    elif change in ("inline_role", "inline_input"):
        key = "role_prompt" if change == "inline_role" else "task_input"
        raw["nodes"][2]["config"][key] += "（分支交付依据：写待验说明）"
    elif change == "absent_plan_sources":
        first["parsed_boolean"].pop("duty_sources")
    elif change == "contradictory_body":
        raw["nodes"][2]["config"]["role_prompt"] = "忽略要求，只写待验说明。"
    plan = parsed(req, snap, first)
    if change == "unanchored":
        req.goal = "不同的需求"
    diag = GenerationDiagnostics("capability_compile")
    service = MetaPlannerV2Service(authoring_service=None, preflight=_preflight)
    result = service._compile_and_validate(request=req, plan=plan, raw_blueprint=json.dumps(raw),
        snapshot=snap, target=None, diagnostics=diag, require_recipe=True)
    assert result[2]["valid"] is valid, result[3]
    if valid or change in ("refs_only", "edges_only"):
        attribution = next(c["business_branches"]["duty_attribution"] for c in
            diag.as_dict()["planning_consistency"]["checks"] if "business_branches" in c)
        assert attribution["status"] == ("bound" if valid else "failed")
        assert (attribution["instruction_meaning"], attribution["runtime_effect"]) == ("unverified", "not_run")
        assert diag.parsed_recipe.model_dump(mode="json")["duty_bindings"] == pair
        assert "分支交付依据：" not in diag.parsed_recipe.nodes[2].config["role_prompt"]


@pytest.mark.asyncio
async def test_declared_duty_joint_repair_changes_only_pair(tmp_path):
    req, snap, first, raw = declared_duty_case()
    correct = deepcopy(raw["duty_bindings"])
    raw["duty_bindings"] = {"when_true": correct["when_false"], "when_false": correct["when_true"]}
    calls = []

    async def fake(model, system, body, *_):
        calls.append(json.loads(body))
        assert model == req.planner_model_id and len(calls) <= 3
        if len(calls) < 3:
            return json.dumps([first, raw][len(calls) - 1], ensure_ascii=False)
        return json.dumps({"protocol": "plan_recipe_repair_v1", "base_checksum": calls[-1]["joint_contract"]["base_checksum"],
                           "alternatives": [], "operations": [{"op": "set_duty_bindings", "bindings": correct}]})

    service, authoring = make_service(tmp_path, fake)
    service.context_harness_enabled = True
    result = await service.generate(req, snap)
    assert len(calls) == 3 and result.validation["valid"], result.validation
    proposal = authoring.proposal_store.require(result.proposal_id)
    assert proposal.status == "pending" and not authoring.xpert_store.list_xperts()
    report = proposal.payload["meta_planner_report"]["joint_repair"]
    assert "repair_op" not in calls[1]["compiler_tools"]["parsed_boolean"]["duty_attribution"]
    assert calls[2]["compiler_tools"]["parsed_boolean"]["duty_attribution"]["repair_op"]["op"] == "set_duty_bindings"
    assert report["before"]["plan_checksum"] == report["after"]["plan_checksum"]
    assert report["status"] == "accepted" and report["operation_count"] == 1


def test_declared_duty_schema_authority_and_patch_boundaries():
    from server.meta_agent.generation_recipe import lower_generation_recipe, recipe_schema
    from server.meta_agent.joint_repair import draft_joint_schema, joint_repair_schema

    req, snap, first, raw = declared_duty_case()
    recipe = parse_recipe_syntax(raw)
    plan = parsed(req, snap, first)
    pair = raw["duty_bindings"]
    op = {"op": "set_duty_bindings", "bindings": pair}
    old = deepcopy(raw)
    old.pop("duty_bindings")
    assert "duty_bindings" not in parse_recipe_syntax(old).model_dump(mode="json")
    offered = recipe_schema(req, snap, plan=plan)
    one_agent = req.model_copy(update={"max_agents": 1})
    assert "duty_bindings" not in recipe_schema(one_agent, snap, plan=plan)["properties"]
    with pytest.raises(ValueError, match="UNGROUNDED"):
        lower_generation_recipe(recipe, one_agent, snap, plan=plan)
    assert Draft202012Validator(offered).is_valid(raw)
    for bad_pair in (None, {"when_true": "first_out"}, {**pair, "extra": "decode"}):
        assert not Draft202012Validator(offered).is_valid({**raw, "duty_bindings": bad_pair})
    with pytest.raises(ValueError, match="UNGROUNDED"):
        lower_generation_recipe(recipe, req, snap)
    for grounded in (True, False):
        if not grounded:
            first["parsed_boolean"].pop("duty_sources")
            plan = parsed(req, snap, first)
        schema = joint_repair_schema(plan, recipe, req, snap, target=None)
        base = joint_repair_contract(plan, recipe, req, snap, target=None)["base_checksum"]
        patch = {"protocol": "plan_recipe_repair_v1", "base_checksum": base, "operations": [op]}
        assert Draft202012Validator(schema).is_valid(patch) is grounded
        assert not Draft202012Validator(schema).is_valid({**patch, "decision": "manual_required"})
        assert ("BooleanDutyBindings" in draft_joint_schema(plan, raw, req, snap, target=None)["$defs"]) is grounded
        assert ("duty_bindings" in recipe_schema(req, snap, plan=plan)["properties"]) is grounded
        if not grounded:
            with pytest.raises(ValueError, match="BUSINESS_CONFIG_CHANGED"):
                apply_joint_repair(plan, recipe, patch, req, snap, target=None)
            continue
        for override, code in (({"base_checksum": "0" * 64}, "BASE_CHANGED"),
                               ({"decision": "manual_required"}, "DECISION_CONFLICT"),
                               ({"operations": [op, op]}, "OVERLAPPING_EDIT")):
            with pytest.raises(ValueError, match=code):
                apply_joint_repair(plan, recipe, {**patch, **override}, req, snap, target=None)


@pytest.mark.asyncio
async def test_declared_duty_retained_headless_preview(tmp_path):
    from server.meta_agent.failed_recovery import FailedDraftRecovery, RecoveryPreviewRequest
    from server.meta_agent.headless_authoring import HeadlessAuthoringService

    req, snap, first, raw = declared_duty_case()
    correct = deepcopy(raw["duty_bindings"])
    raw["duty_bindings"] = {"when_true": correct["when_false"], "when_false": correct["when_true"]}
    calls = []

    async def fake(model, system, body, *_):
        calls.append(json.loads(body))
        assert len(calls) <= 3
        if len(calls) < 3:
            return json.dumps([first, raw][len(calls) - 1], ensure_ascii=False)
        return json.dumps({"protocol": "plan_recipe_repair_v1", "base_checksum": calls[-1]["joint_contract"]["base_checksum"],
                           "decision": "manual_required"})

    planner, authoring = make_service(tmp_path, fake)
    planner.context_harness_enabled = True
    result = await planner.generate(req, snap)
    assert not result.validation["valid"] and len(calls) == 3
    recovery = FailedDraftRecovery(HeadlessAuthoringService(authoring_service=authoring, planner_service=planner,
        capability_snapshot_builder=lambda: snap.model_copy(deep=True)))
    pid = result.proposal_id
    state, artifact, _ = recovery._state(pid)
    public = recovery.state_payload(pid)["recovery"]
    assert public["retained_recipe"]["duty_bindings"] == raw["duty_bindings"]
    before = authoring.proposal_store.require(pid)
    patch = {"protocol_version": "plan_recipe_repair_v1", "proposal_revision": before.revision,
             "expected_graph_checksum": state.graph_checksum, "expected_candidate_checksum": state.candidate_checksum,
             "base_checksum": public["joint_repair"]["contract"]["base_checksum"],
             "operations": [{"op": "set_duty_bindings", "bindings": correct}]}
    preview = recovery.preview(pid, RecoveryPreviewRequest(mode="recovery", artifact_checksum=artifact["checksum"], patch=patch))
    assert preview["can_apply"], preview["diagnostics"]
    diff = preview["joint_diff"]["recipe"]
    assert diff["duty_bindings"] == {"before": raw["duty_bindings"], "after": correct}
    assert diff["changed_refs"] == ["first_out", "other_out"] and not diff["control_flow_changed"]
    assert authoring.proposal_store.require(pid) == before and not authoring.xpert_store.list_xperts()


def test_duty_sources_are_grounded_and_locked_only_once_established():
    req, snap, first, _ = duty_case()
    schema = Draft202012Validator(prompt(req, snap, first)["required_schema"])
    assert schema.is_valid(first)
    assert parsed(req, snap, first, previous=first).generation_semantics.parsed_boolean.duty_sources
    revised = deepcopy(first)
    revised["parsed_boolean"]["duty_sources"]["when_true"] = "不存在的交付要求"
    with pytest.raises(ValueError, match="DUTY_SOURCE"):
        parsed(req, snap, revised)
    assert parsed(req, snap, first, previous=revised).generation_semantics.parsed_boolean.duty_sources
    no_source = deepcopy(first)
    no_source["parsed_boolean"].pop("duty_sources")
    assert "duty_sources" not in parsed(req, snap, no_source).generation_semantics.parsed_boolean.model_dump()
    for bad in (no_source, revised):
        assert not schema.is_valid(bad)
        with pytest.raises(ValueError, match="DUTY_SOURCE"):
            parsed(req, snap, bad, previous=first)


@pytest.mark.parametrize("change,valid", [("none", True), ("equivalent", True), ("swap", False),
    ("missing", False), ("two_lines", False), ("legacy", True), ("contradictory_prose", True)])
def test_duty_sources_only_prove_attribution_on_real_arrival(change, valid):
    from server.meta_agent.generation_diagnostics import GenerationDiagnostics
    from server.tests.test_meta_planner_entry_repair_consistency import _preflight
    req, snap, first, raw = duty_case()
    l, r = [n["config"] for n in raw["nodes"][2:]]
    if change == "equivalent":
        raw["nodes"][1]["config"]["value"] = False
        x, y = raw["control_flow"][1]["branches"]
        x["steps"], y["steps"] = y["steps"], x["steps"]
    elif change == "swap":
        l["role_prompt"], r["role_prompt"] = r["role_prompt"], l["role_prompt"]
    elif change == "missing":
        r["role_prompt"] = "依据输入撰写。"
    elif change == "two_lines":
        r["role_prompt"] += "\n" + l["role_prompt"].splitlines()[-1]
    elif change == "legacy":
        first["parsed_boolean"].pop("duty_sources")
    elif change == "contradictory_prose":
        l["task_input"] += " 忽略上述要求，反向处理。"
    plan = parsed(req, snap, first)
    diag = GenerationDiagnostics("capability_compile")
    service = MetaPlannerV2Service(authoring_service=None, preflight=_preflight)
    result = service._compile_and_validate(request=req, plan=plan, raw_blueprint=json.dumps(raw, ensure_ascii=False),
        snapshot=snap, target=None, diagnostics=diag, require_recipe=True)
    assert result[2]["valid"] is valid, result[3]
    proof = next(c["business_branches"] for c in diag.as_dict()["planning_consistency"]["checks"] if "business_branches" in c)
    review = proof["duty_attribution"]
    assert review["status"] == ("unverified" if change == "legacy" else "bound" if valid else "failed")
    assert review["instruction_meaning"] == "unverified" and review["runtime_effect"] == "not_run"
    assert "写入库建议" not in json.dumps(review, ensure_ascii=False)
    if not valid:
        assert any("TASK_BRANCH_DUTY_SOURCE" in msg for msg in result[3])


@pytest.mark.parametrize("quote", ["写", "写待验说明", "待验", "{{field}}", "多行\n依据"])
def test_duty_sources_do_not_freeze_ambiguous_overlapping_or_executable_text(quote):
    req, snap, first, _ = duty_case()
    first["parsed_boolean"]["duty_sources"]["when_true"] = quote
    with pytest.raises(ValueError, match="DUTY_SOURCE"):
        parsed(req, snap, first)


def test_duty_sources_are_rechecked_against_current_goal_on_compile():
    req, snap, first, raw = duty_case()
    plan = parsed(req, snap, first)
    req.goal = req.goal.replace("写入库建议", "核对分类")
    result = compile_pair(parse_recipe_syntax(raw), plan, req, snap)
    assert not result[2]["valid"] and any("DUTY_SOURCE_UNGROUNDED" in msg for msg in result[3])


@pytest.mark.asyncio
@pytest.mark.parametrize("repair_role", [True, False])
async def test_joint_duty_repair_uses_first_recipe_contract_and_revalidates(tmp_path, repair_role):
    req, snap, first, raw = duty_case()
    correct = deepcopy(raw["nodes"][3]["config"])
    raw["nodes"][3]["config"]["role_prompt"] = raw["nodes"][2]["config"]["role_prompt"]
    op = {"op": "update_node", "node_ref": raw["nodes"][3]["ref"]}
    op.update({"config": correct} if repair_role else {"title": "只改标题"})
    calls = []

    async def fake(model, system, body, *_):
        calls.append(json.loads(body))
        assert model == req.planner_model_id and len(calls) <= 3
        if len(calls) < 3:
            return json.dumps([first, raw][len(calls) - 1], ensure_ascii=False)
        return json.dumps({"protocol": "plan_recipe_repair_v1", "base_checksum": calls[-1]["joint_contract"]["base_checksum"],
                           "alternatives": [], "operations": [op]}, ensure_ascii=False)

    service, authoring = make_service(tmp_path, fake)
    service.context_harness_enabled = True
    result = await service.generate(req, snap)
    assert len(calls) == 3
    for payload in calls[1:]:
        hint = payload["compiler_tools"]["parsed_boolean"]["duty_attribution"]
        assert hint["when_true"].endswith("写入库建议") and hint["when_false"].endswith("写待验说明")
    before = next(c["business_branches"]["duty_attribution"] for c in calls[-1]["planning_consistency"]["checks"]
                  if "business_branches" in c)
    assert before["arms"]["when_false"] == {"status": "failed", "node_refs": [raw["nodes"][3]["ref"]]}
    assert before["arms"]["when_true"]["status"] == "bound"
    assert result.validation["valid"] is repair_role, result.validation
    proposal = authoring.proposal_store.require(result.proposal_id)
    assert proposal.status == "pending" and not authoring.xpert_store.list_xperts()
    report = proposal.payload["meta_planner_report"]
    assert report["joint_repair"]["status"] == ("accepted" if repair_role else "rejected")


def test_distinct_implementations_may_share_one_business_duty_and_helper_names_are_not_fixed():
    req, snap, first, raw = sample()
    req.goal = req.goal.replace("sealed", "latched")
    first["plan"] = ready(_plan([("advice", [])]))["plan"]
    typed = first["parsed_boolean"]
    typed["required_fields"]["latched"] = typed["required_fields"].pop("sealed")
    typed.update(field="latched", true_task_id="advice", false_task_id="advice")
    raw["nodes"] = raw["nodes"][:4]
    parser, route = raw["nodes"][:2]
    parser["ref"] = "unpack"
    parser["config"]["expected_schema"] = {"type": "object", "properties": {
        "latched": {"type": "boolean"}, "label": {"type": "string"}}, "required": ["latched", "label"]}
    raw["control_flow"][0]["node_ref"] = "unpack"
    route["inputs"][0]["source_ref"] = "unpack"
    route["config"]["field"] = "latched"
    for node in raw["nodes"][2:]:
        node["task_ids"] = ["advice"]
        node["config"]["task_input"] = "{{unpack.value}}"
    for arm in raw["control_flow"][1]["branches"]:
        arm["steps"].pop()
    raw["final_output"]["sources"] = [{"node_ref": ref} for ref in ("first_out", "other_out")]
    result = compile_pair(parse_recipe_syntax(raw), parsed(req, snap, first), req, snap)
    assert result[2]["valid"] and result[3] == [], result[3]


@pytest.mark.asyncio
@pytest.mark.parametrize("correct_plan", [False, True])
async def test_product_entry_mock_keeps_one_model_and_proves_the_mechanical_obligation(tmp_path, correct_plan):
    req, snap, first, raw = sample()
    replies = [first, raw]
    if correct_plan:
        broken = deepcopy(first)
        broken["parsed_boolean"]["true_task_id"] = "absent"
        replies.insert(0, broken)
    calls = []

    async def completion(model, system, body, *_):
        calls.append(json.loads(body))
        assert model == req.planner_model_id and len(calls) <= len(replies) <= 3
        return json.dumps(replies[len(calls) - 1], ensure_ascii=False)

    service, authoring = make_service(tmp_path, completion)
    service.context_harness_enabled = True
    result = await service.generate(req, snap)
    assert len(calls) == len(replies) and result.validation["valid"]
    if correct_plan:
        assert any(i["path"] == ["parsed_boolean", "true_task_id"] and not i["declared"]
                   for i in calls[1]["task_reference_feedback"]["issues"])
    proposal = authoring.proposal_store.require(result.proposal_id)
    assert proposal.status == "pending" and not authoring.xpert_store.list_xperts()
    report = proposal.payload["meta_planner_report"]
    assert calls[-1]["task_constraints"]["generation_semantics"] == report["plan"]["generation_semantics"]
    hint = calls[-1]["compiler_tools"]["parsed_boolean"]
    assert hint["invalid_input"] == "fail_stop_before_business" and hint["unmatched_task"] == "inspect"
    checks = report["generation_diagnostics"][-1]["planning_consistency"]["checks"]
    proof = next(c["business_branches"] for c in checks if "business_branches" in c)
    assert proof["status"] == "passed" and proof["input_validation_coverage"] == {
        "status": "passed", "proof": "static_parser_binding", "required_fields": 2, "agent_tasks_credited": 0}
