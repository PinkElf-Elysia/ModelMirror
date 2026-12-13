"""Offline evidence of physical producer identity for explicit independent deliverables."""
import json

import pytest

from server.meta_agent.generation_diagnostics import GenerationDiagnostics
from server.meta_agent.generation_recipe import lower_generation_recipe
from server.meta_agent.meta_planner_v2 import validate_blueprint_authorization
from server.tests.test_meta_planner_required_results import case, parse, recipe

NAMES = ("色差读数", "纹理读数")
EXPLICIT = "请用两个独立步骤分别生成色差读数和纹理读数。最终报告必须读取上述两份结果。"
SHARED = "生成色差读数和纹理读数。最终报告必须读取上述两份结果。"
ERROR = "TASK_RESULT_SOURCES_NOT_DISTINCT"


def merged():
    raw = recipe(True)
    raw["nodes"][0]["task_ids"].append("right")
    del raw["nodes"][1]
    del raw["control_flow"][0]["paths"][1]
    raw["nodes"][-1]["config"]["task_input"] = "{{left.result}} / {{left.result}}"
    return raw


def verify(goal, raw):
    req, snap, first = case(goal, NAMES)
    plan = parse(req, first)
    graph = lower_generation_recipe(raw, req, snap, plan=plan)
    observer = GenerationDiagnostics("capability_compile")
    issues = validate_blueprint_authorization(req, plan, graph, snap, diagnostics=observer)
    return issues, observer.as_dict()["planning_consistency"]["checks"][-1]


@pytest.mark.parametrize("goal", [EXPLICIT, SHARED.replace("两份结果", "两份独立结果")])
def test_one_physical_output_cannot_discharge_two_independent_obligations(goal):
    issues, proof = verify(goal, merged())
    assert any(ERROR in issue for issue in issues), (issues, proof)
    assert proof["independent_result_sources"]["status"] == "failed"


def test_shared_result_allowed_without_independence_requirement():
    assert verify(SHARED, merged())[0] == []


def test_two_distinct_sources_consumed_on_the_same_path():
    issues, proof = verify(EXPLICIT, recipe(True))
    assert issues == []
    assert proof["independent_result_sources"]["status"] == "passed"


def test_duplicating_a_multi_role_agent_does_not_prove_which_output_is_which():
    raw = recipe(True)
    for node in raw["nodes"][:2]:
        node["task_ids"] = ["left", "right"]
    assert any(ERROR in issue for issue in verify(EXPLICIT, raw)[0])


def test_only_the_explicit_subset_needs_distinct_sources():
    from server.meta_agent.goal_results import required_goal_results

    need = "用两个独立任务生成样张和封签；另生成总数；最终报告必须读取上述三份结果。"
    read, = required_goal_results(need)
    assert read.outputs == ("样张", "封签", "总数")
    assert read.independent == (("样张", "封签"),)
    assert required_goal_results(need.replace("两个独立任务", "一个独立任务"))[0].independent == ()
    assert required_goal_results(need.replace("样张和封签", "样张、封签和图注").replace("三份结果", "四份结果"))[0].ambiguous


def test_source_assignment_does_not_depend_on_role_order_or_only_count_total_nodes():
    from server.meta_agent.goal_results import distinguishable_outputs

    assert distinguishable_outputs([{"a", "b"}, {"b"}])
    assert distinguishable_outputs([{"b"}, {"a", "b"}])
    assert not distinguishable_outputs([{"a"}, {"a"}, {"b", "c"}])


def test_reading_one_result_and_its_encoded_copy_cannot_create_independence():
    req, snap, first = case(EXPLICIT, NAMES)
    req.scope.allowed_node_kinds.append("json_serialize")
    raw = merged()
    raw["nodes"].append({"ref":"encoded","kind":"json_serialize","title":"编码","inputs":[
        {"port":"value","source_ref":"left","source_port":"result"}],"config":{"format":"compact"}})
    raw["control_flow"][0]["paths"][0].append({"type":"node","node_ref":"encoded"})
    raw["nodes"][-2]["config"]["task_input"] = "{{left.result}} / {{encoded.json}}"
    plan = parse(req, first)
    graph = lower_generation_recipe(raw, req, snap, plan=plan)
    assert any(ERROR in issue for issue in validate_blueprint_authorization(req, plan, graph, snap))


@pytest.mark.parametrize("missing", [False, True])
def test_each_exclusive_path_must_read_both_real_sources(missing):
    from server.tests.test_meta_planner_dependency_evidence import audit_case, check, sample_recipe

    req, snap, first = audit_case(split=True)
    req.goal += "用两个独立步骤生成日期意见和选中意见；总评必须读取上述两份结果。"
    for task, name in zip(first["plan"]["tasks"], ["日期意见","选中意见","选中意见","总评"]):
        task["output_contract"] = name
    issues, proof = check(req, snap, parse(req, first), sample_recipe(split=True, missing=missing))
    assert proof["independent_result_sources"] == {
        "status":"failed" if missing else "passed", "checked_path_groups":2}
    assert [x["node_ref"] for x in proof["counterexamples"] if x["code"] == ERROR] == (["second"] if missing else [])
    assert bool(issues) == missing


@pytest.mark.asyncio
@pytest.mark.parametrize("repair_binding", [True, False])
async def test_only_real_rebinding_passes_joint_revalidation(tmp_path, repair_binding):
    from server.tests.test_meta_planner_joint_semantics import make_service

    req, snap, first = case(EXPLICIT, NAMES)
    raw = recipe(False)
    raw["nodes"][0]["task_ids"].append("right")
    calls = []

    async def completion(model, system, prompt, *_):
        calls.append(json.loads(prompt))
        assert model == req.planner_model_id and len(calls) <= 3
        if len(calls) < 3:
            return json.dumps([first, raw][len(calls)-1], ensure_ascii=False)
        op = {"op":"update_node", "node_ref":"summary", "title":"核对各项结果"}
        if repair_binding:
            op["config"] = {**raw["nodes"][-1]["config"], "task_input":"{{left.result}} / {{right.result}}"}
        return json.dumps({"protocol":"plan_recipe_repair_v1","base_checksum":calls[-1]["joint_contract"]["base_checksum"],
                           "decision":"repair","operations":[op]}, ensure_ascii=False)

    service, authoring = make_service(tmp_path, completion)
    service.context_harness_enabled = True
    result = await service.generate(req, snap)
    assert len(calls) == 3 and result.validation["valid"] is repair_binding
    assert all(c["goal_result_contract"]["summaries"][0]["independent_outputs"] == [list(NAMES)] for c in calls)
    assert ERROR in json.dumps(calls[2], ensure_ascii=False)
    proposal = authoring.proposal_store.require(result.proposal_id)
    assert proposal.revision == 1 and proposal.status == "pending"
    assert proposal.payload["meta_planner_report"]["joint_repair"]["status"] == ("accepted" if repair_binding else "rejected")
    assert not authoring.xpert_store.list_xperts()
