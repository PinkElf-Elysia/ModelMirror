"""Offline controls for a goal's explicit terminal input obligations."""
from copy import deepcopy
import json

import pytest

from server.meta_agent.generation_harness import parse_planning_decision
from server.tests.test_meta_planner_generation_harness import ready
from server.tests.test_meta_planner_joint_semantics import make_service
from server.tests.test_meta_planner_task_graph_contract import _context, _plan

GOAL = "请用两个独立步骤分别生成磁轨的偏移读数与时钟的相位读数。报告必须从这两份独立结果逐项取值，并同时列出偏移和相位。"
NAMES = ("偏移读数", "相位读数")


def case(goal=GOAL, names=NAMES):
    req, snap = _context()
    req.max_agents, req.goal = 4, goal
    p = _plan([("left", []), ("right", []), ("warmup", []), ("summary", ["left", "right", "warmup"])])
    for t, name in zip(p.tasks, [*names, "预热记录", "最终报告"]):
        t.title = t.output_contract = name
    first = ready(p)
    first["plan"]["tasks"][-1]["result_inputs"] = ["left", "right"]
    return req, snap, first


def parse(req, first, previous=None):
    return parse_planning_decision(first, operations=dict.fromkeys(req.scope.allowed_node_kinds, "node"),
                                   goal=req.goal, previous=previous)


@pytest.mark.parametrize("declared", [[], ["left"], ["right","warmup"]])
def test_goal_requires_both_named_outputs_not_just_the_right_count(declared):
    req, _, first = case()
    first["plan"]["tasks"][-1]["result_inputs"] = declared
    with pytest.raises(ValueError, match="TASK_GOAL_RESULT_MISSING"):
        parse(req, first)


def test_correct_plan_keeps_unrelated_order_only_dependency():
    req, _, first = case()
    assert parse(req, first).generation_semantics.result_inputs == {"summary":["left","right"]}


def test_renaming_or_removing_producer_does_not_erase_goal_obligation():
    req, _, first = case()
    last = first["plan"]["tasks"][-1]
    last["result_inputs"] = ["left"]
    changed = deepcopy(first)
    changed["plan"]["tasks"][1].update(title="阶段二", output_contract="普通意见")
    with pytest.raises(ValueError, match="TASK_GOAL_RESULT_UNPROVEN"):
        parse(req, changed, previous=first)
    first["plan"]["tasks"].pop(1)
    last["depends_on"].remove("right")
    with pytest.raises(ValueError, match="TASK_GOAL_RESULT_UNPROVEN"):
        parse(req, first)


def test_named_consumption_can_select_two_of_three_generated_results():
    req, _, first = case("分别生成样张、封签和预热记录。最终报告必须同时读取封签和样张。", ("样张","封签"))
    assert parse(req, first).generation_semantics.result_inputs["summary"] == ["left","right"]
    first["plan"]["tasks"][-1]["result_inputs"] = ["right","warmup"]
    with pytest.raises(ValueError, match="TASK_GOAL_RESULT_MISSING"):
        parse(req, first)


@pytest.mark.parametrize("goal", [
    "分别生成两份预热记录，最后只按原始输入排版空白记录单，不使用前置结果。",
    "输入中已有样张和封签。最终报告必须同时读取样张和封签，不要求上游任务产出。",
    "如果匹配则生成样张，否则生成封签，最终报告只使用实际到达的一份。",
    "分别生成样张和封签。最终报告不必读取样张和封签。",
])
def test_order_only_external_conditional_or_negated_requirements(goal):
    req, _, first = case(goal, ("样张","封签"))
    first["plan"]["tasks"][-1]["result_inputs"] = []
    assert parse(req, first).generation_semantics.result_inputs["summary"] == []


def test_count_without_unique_referents_or_output_contract_is_not_guessed():
    req, _, first = case("分别生成样张、封签和包装。最终报告必须从这两份结果逐项取值。", ("样张","封签"))
    with pytest.raises(ValueError, match="TASK_GOAL_RESULT_UNPROVEN"):
        parse(req, first)
    req.goal = "分别生成样张和封签。最终报告必须使用上述两份结果。"
    first["plan"]["tasks"][1]["output_contract"] = "仅使用封签作为输入"
    with pytest.raises(ValueError, match="TASK_GOAL_RESULT_UNPROVEN"):
        parse(req, first)


def recipe(read_both):
    def step(ref):
        return {"type":"node", "node_ref":ref}

    refs = ["left", "right", "warmup"]
    nodes = [{"ref":ref, "kind":"workflow_agent", "title":ref, "task_ids":[ref], "inputs":None,
              "config":{"role_prompt":"根据实际输入形成独立结果。", "task_input":"{{input.user_input}}"}} for ref in refs]
    nodes.append({"ref":"summary", "kind":"workflow_agent", "title":"最终报告", "task_ids":["summary"], "inputs":None,
                  "config":{"role_prompt":"核对两项读数。", "task_input":"{{left.result}}" + (" / {{right.result}}" if read_both else "")}})
    return {"generation_protocol_version":1, "name":"两项读数", "nodes":nodes,
            "control_flow":[{"type":"parallel", "paths":[[step(ref)] for ref in refs]},step("summary")],
            "final_output":{"sources":[{"node_ref":"summary"}]}}


def test_named_report_keeps_real_alternatives_and_unrelated_order_only_input():
    req, _, first = case("分别生成偏移读数和相位读数。最终报告必须从偏移读数和相位读数逐项取值。")
    tasks = first["plan"]["tasks"]
    tasks.insert(1, {**tasks[0], "task_id":"other"})
    tasks[-1]["depends_on"].append("other")
    tasks[-1]["result_inputs"].append("other")
    first["plan"]["generation_semantics"] = {"version":1, "alternatives":[
        {"task_id":"summary", "dependencies":["left","other"]}]}
    assert set(parse(req, first).generation_semantics.result_inputs["summary"]) == {"left","right","other"}
    tasks[-1]["result_inputs"].remove("left")
    with pytest.raises(ValueError, match="TASK_GOAL_RESULT_MISSING"):
        parse(req, first)


def test_different_required_artifacts_cannot_count_as_one_exclusive_group():
    req, _, first = case()
    first["plan"]["generation_semantics"] = {"version":1, "alternatives":[
        {"task_id":"summary","dependencies":["left","right"]}]}
    with pytest.raises(ValueError, match="TASK_GOAL_RESULT_UNPROVEN"):
        parse(req, first)


def test_stop_only_repair_is_not_prompted_to_build_a_result_graph():
    from server.meta_agent.generation_harness import prepare_generation_prompt
    from server.meta_agent.meta_planner_v2 import MetaPlannerV2Service

    req, snap, _ = case()
    payload = json.loads(MetaPlannerV2Service._plan_prompt(req, snap))
    payload["stop_only"] = True
    _, raw = prepare_generation_prompt("task_plan_v1", "", json.dumps(payload), req, snap)
    assert "goal_result_contract" not in json.loads(raw)


@pytest.mark.asyncio
@pytest.mark.parametrize("fixed, read_both", [(True, True), (True, False), (False, False)])
async def test_underclaim_uses_the_existing_repair_slot(tmp_path, fixed, read_both):
    from server.main import render_workflow_template

    req, snap, good = case()
    bad = deepcopy(good)
    bad["plan"]["tasks"][-1]["result_inputs"] = []
    replies = [bad, good if fixed else bad, recipe(read_both)]
    calls = []

    async def completion(model, system, raw, *_):
        calls.append(json.loads(raw))
        assert model == req.planner_model_id and len(calls) <= 3
        return json.dumps(replies[len(calls)-1], ensure_ascii=False)

    service, authoring = make_service(tmp_path, completion)
    service.context_harness_enabled = True
    if not fixed:
        with pytest.raises(ValueError, match="TASK_GOAL_RESULT_MISSING"):
            await service.generate(req, snap)
        assert len(calls) == 2
    else:
        result = await service.generate(req, snap)
        assert len(calls) == 3 and result.validation["valid"] is read_both
        proposal = authoring.proposal_store.require(result.proposal_id)
        report = proposal.payload["meta_planner_report"]
        assert proposal.revision == 1 and report["repair_protocol"] == "task_plan_v1"
        assert report["generation_diagnostics"][0]["issues"][0]["code"] == "TASK_GOAL_RESULT_MISSING"
        if read_both:
            nodes = {n["data"].get("plannerRef"):n["data"] for n in proposal.payload["draft"]["workflow"]["nodes"]}
            values = {nodes[ref]["outputVariable"]:marker for ref,marker in (("left","PROBE-A-14"),("right","PROBE-B-82"))}
            assert render_workflow_template(nodes["summary"]["taskInput"],values) == "PROBE-A-14 / PROBE-B-82"
    assert calls[0]["goal_result_contract"] == calls[1]["goal_result_contract"]
    assert any("TASK_GOAL_RESULT_MISSING" in message for message in calls[1]["validation_issues"])
    assert not authoring.xpert_store.list_xperts()


def test_v3_revalidation_does_not_treat_declared_subset_as_goal_coverage():
    from server.meta_agent.generation_diagnostics import GenerationDiagnostics
    from server.meta_agent.generation_recipe import lower_generation_recipe
    from server.meta_agent.meta_planner_v2 import validate_blueprint_authorization
    from server.meta_agent.schemas import MetaPlannerTaskPlan

    req, snap, first = case()
    payload = parse(req, first).model_dump(mode="json")
    payload["generation_semantics"]["result_inputs"]["summary"] = ["left"]
    retained = MetaPlannerTaskPlan.model_validate(payload)
    graph = lower_generation_recipe(recipe(False), req, snap, plan=retained)
    observer = GenerationDiagnostics("capability_compile")
    issues = validate_blueprint_authorization(req, retained, graph, snap, diagnostics=observer)
    proof = observer.as_dict()["planning_consistency"]["checks"][-1]
    assert any("TASK_GOAL_RESULT_MISSING" in issue for issue in issues)
    assert proof["result_consumption"]["status"] == "passed"  # True only of the declared subset.
    assert proof["goal_result_coverage"]["status"] == proof["status"] == "failed"
