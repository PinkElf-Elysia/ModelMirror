"""Named report slots are not an unordered set of consumed variables."""
import json

import pytest

from server.tests.test_meta_planner_independent_results import NAMES, verify
from server.tests.test_meta_planner_required_results import case, parse, recipe

PREFIX = "生成色差读数与纹理读数。最终报告必须读取上述两份结果，"
FREE = PREFIX + "并同时列出色差和纹理。"
FIXED = PREFIX + "按固定栏位列出色差和纹理。"
SWAP = "色差={{right.result}}；纹理={{left.result}}。"
GOOD = "纹理={{right.result}}；色差={{left.result}}。"
WRONG = "TASK_REPORT_SLOT_MISMATCH"
UNKNOWN = "TASK_REPORT_SLOT_UNPROVEN"


def draft(text):
    raw = recipe(True)
    raw["nodes"][-1]["config"]["task_input"] = text
    return raw


@pytest.mark.parametrize("goal", [FREE, FIXED])
def test_swapped_bindings_fail_despite_reading_both_sources(goal):
    issues, proof = verify(goal, draft(SWAP))
    assert any(WRONG in item for item in issues), (issues, proof)
    assert proof["report_slot_binding"]["status"] == "failed"


def test_correct_bindings_in_reverse_display_order_pass():
    issues, proof = verify(FIXED, draft(GOOD))
    assert issues == []
    assert proof["report_slot_binding"]["status"] == "passed"


def test_free_summary_and_fixed_layout_do_not_mean_the_same_thing():
    text = "{{left.result}} / {{right.result}}"
    issues, proof = verify(FREE, draft(text))
    assert not issues and proof["report_slot_binding"]["status"] == "unverified"
    assert any(UNKNOWN in issue for issue in verify(FIXED, draft(text))[0])


def test_grounded_full_names_do_not_require_a_separate_format_clause():
    goal = "生成色差读数与纹理读数。最终报告必须读取上述两份结果。"
    issues, _ = verify(goal, draft("纹理读数={{left.result}}；色差读数={{right.result}}"))
    assert any(WRONG in s for s in issues)
    assert not verify(goal, recipe(True))[0]


@pytest.mark.parametrize("text", [
    "色差=0；纹理={{right.result}}。其他输入：{{left.result}}",
    "格式示例：色差={{left.result}}；纹理={{right.result}}",
    "格式示例：\n色差={{left.result}}\n纹理={{right.result}}",
    "来源甲={{left.result}}；来源乙={{right.result}}",
    "色差={{left.result}} / {{right.result}}；纹理={{right.result}}",
])
def test_examples_constants_unknown_headings_or_mixed_values_do_not_prove_fixed_slots(text):
    assert any(UNKNOWN in issue for issue in verify(FIXED, draft(text))[0])


def test_every_occurrence_matters_and_role_prompt_is_a_real_input():
    raw = draft(GOOD)
    raw["nodes"][-1]["config"]["role_prompt"] = "色差={{right.result}}；示例：纹理=0。"
    issues, _ = verify(FIXED, raw)
    assert any(WRONG in issue for issue in issues)
    raw = draft("据实撰写。")
    raw["nodes"][-1]["config"]["role_prompt"] = GOOD
    assert not verify(FIXED, raw)[0]


def test_multiline_example_does_not_override_the_actual_section():
    assert not verify(FIXED, draft("格式示例：\n"+SWAP+"\n实际输入：\n"+GOOD))[0]


def test_mixed_carrier_or_unresolved_operand_is_never_a_proven_literal_slot():
    from server.meta_agent.report_slots import check_path_slots

    bindings = {"a":{"left"}, "b":{"right"}}
    states = list(check_path_slots([("甲栏",{"a"},True),("乙栏",{"b"},True)],
                  {"甲栏":["pack"],"乙栏":["missing"]}, bindings, set(bindings),
                  lambda name: {"left","right"} if name == "pack" else set()))
    assert [state for state, _, _ in states] == ["unverified","unverified"]


def test_competing_sources_with_same_short_name_are_not_resolved_by_position():
    from server.meta_agent.goal_results import required_goal_results

    read, = required_goal_results("生成甲表的温度读数和乙表的温度读数。报告必须读取这两份结果，按固定列列出温度和乙表的温度读数。")
    assert read.fixed_slots and read.slot_output("温度") is None
    assert read.slot_output("乙表的温度读数") == "乙表的温度读数"


def test_claimed_slots_cannot_attribute_a_joint_producers_untyped_result_to_two_roles():
    raw = draft(GOOD)
    for node in raw["nodes"][:2]:
        node["task_ids"] = ["left", "right"]
    issues, proof = verify(FIXED, raw)
    assert any(UNKNOWN in s for s in issues) and proof["report_slot_binding"]["proven_path_slots"] == 0


@pytest.mark.parametrize("swapped", [False, True])
def test_slot_resolves_through_value_carrier_not_both_consumer_inputs(swapped):
    from server.meta_agent.generation_diagnostics import GenerationDiagnostics
    from server.meta_agent.generation_recipe import lower_generation_recipe
    from server.meta_agent.meta_planner_v2 import validate_blueprint_authorization

    req, snap, first = case(FIXED, NAMES)
    req.scope.allowed_node_kinds.append("json_serialize")
    raw = draft((SWAP if swapped else GOOD).replace("right.result", "packed.json"))
    raw["nodes"].append({"ref":"packed","kind":"json_serialize","title":"编码","inputs":[
        {"port":"value","source_ref":"right","source_port":"result"}],"config":{"format":"compact"}})
    raw["control_flow"][0]["paths"][1].append({"type":"node","node_ref":"packed"})
    plan = parse(req, first)
    graph = lower_generation_recipe(raw, req, snap, plan=plan)
    issues = validate_blueprint_authorization(req, plan, graph, snap, diagnostics=GenerationDiagnostics("capability_compile"))
    assert (any(WRONG in s for s in issues) if swapped else not issues)


@pytest.mark.parametrize("bad_second", [False, True])
def test_wrong_slot_is_rejected_only_on_the_reached_exclusive_path(bad_second):
    from server.tests.test_meta_planner_dependency_evidence import audit_case, check, sample_recipe

    req, snap, first = audit_case(split=True)
    req.goal += "生成日期意见和选中意见。总评必须读取上述两份结果，按固定栏位列出日期意见和选中意见。"
    for task, name in zip(first["plan"]["tasks"], ["日期意见","选中意见","选中意见","总评"]):
        task["output_contract"] = name
    raw = sample_recipe(split=True)
    for node, arm in zip(raw["nodes"][-2:], ("stamp","page")):
        a, b = (arm, "dates") if node["ref"] == "second" and bad_second else ("dates", arm)
        node["config"]["task_input"] = "日期意见={{"+a+".result}}；选中意见={{"+b+".result}}"
    issues, proof = check(req, snap, parse(req, first), raw)
    assert bool(issues) is bad_second
    assert proof["report_slot_binding"]["checked_path_slots"] == 4
    assert {w["node_ref"] for w in proof["counterexamples"] if w["code"] == WRONG} == ({"second"} if bad_second else set())


@pytest.mark.asyncio
@pytest.mark.parametrize("text,accepted", [(GOOD,True), (SWAP,False), ("{{left.result}} / {{right.result}}",False)])
async def test_single_joint_correction_must_fix_the_actual_slots(tmp_path, text, accepted):
    from server.tests.test_meta_planner_joint_semantics import make_service
    from server.main import render_workflow_template

    req, snap, first = case(FREE, NAMES)
    raw, calls = draft(SWAP), []

    async def completion(model, system, prompt, *_):
        calls.append(json.loads(prompt))
        assert model == req.planner_model_id and len(calls) <= 3
        if len(calls) < 3:
            return json.dumps([first, raw][len(calls)-1], ensure_ascii=False)
        return json.dumps({"protocol":"plan_recipe_repair_v1","base_checksum":calls[-1]["joint_contract"]["base_checksum"],
                           "operations":[{"op":"update_node","node_ref":"summary","title":"合成报告",
                                          "config":{**raw["nodes"][-1]["config"],"task_input":text}}]}, ensure_ascii=False)

    service, authoring = make_service(tmp_path, completion)
    service.context_harness_enabled = True
    result = await service.generate(req, snap)
    assert len(calls) == 3 and result.validation["valid"] is accepted, result.validation
    assert all(c["goal_result_contract"]["summaries"][0]["report_slots"] == [
        {"name":"色差","output":NAMES[0]}, {"name":"纹理","output":NAMES[1]}] for c in calls)
    assert WRONG in json.dumps(calls[-1])
    proposal = authoring.proposal_store.require(result.proposal_id)
    report = proposal.payload["meta_planner_report"]
    assert report["joint_repair"]["status"] == ("accepted" if accepted else "rejected")
    assert proposal.revision == 1 and proposal.status == "pending" and not authoring.xpert_store.list_xperts()
    if accepted:
        data = {n["data"].get("plannerRef"):n["data"] for n in proposal.payload["draft"]["workflow"]["nodes"]}
        values = {data[ref]["outputVariable"]:marker for ref, marker in (("left","MARK-A"),("right","MARK-B"))}
        assert render_workflow_template(data["summary"]["taskInput"], values) == "纹理=MARK-B；色差=MARK-A。"
    elif text != SWAP:
        assert "JOINT_REPAIR_REPORT_SLOT_DROPPED" in str(result.validation)
