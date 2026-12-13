"""Offline source-backed stops. All inputs are synthetic, independent of the scored corpus."""
import json

import pytest
from jsonschema import Draft202012Validator

from server.meta_agent.generation_harness import PlanningStopped
from server.meta_agent.source_stop import source_stop
from server.tests.test_meta_planner_dependency_evidence import parse, prompt
from server.tests.test_meta_planner_generation_harness import clarification, ready
from server.tests.test_meta_planner_joint_semantics import make_service
from server.tests.test_meta_planner_task_graph_contract import _context, _plan


RULES = "当 load>=4 时必须只输出蓝标；当 load<9 时必须只输出橙标。只能交付一种结果。"
CYCLE = "先校对，再检查；不合格时把意见交回前一步，反复执行直到合格。必须允许任意多轮。"
QUESTION = clarification("branch_priority")
UNSUPPORTED = {"version": 2, "decision": "unsupported", "constraint": "workflow_cycle"}


def case(goal):
    req, snap = _context()
    req.goal = goal
    return req, snap, ready(_plan([("summarize", [])]))


@pytest.mark.parametrize("goal,answer,code", [(RULES, QUESTION, "exclusive_rule_overlap"),
                                               (CYCLE, UNSUPPORTED, "unbounded_feedback")])
@pytest.mark.parametrize("choice", ["agrees", "ready", "wrong_stop"])
def test_same_source_drives_decision_and_receipt(goal, answer, code, choice):
    req, _, valid = case(goal)
    attempted = answer if choice == "agrees" else valid if choice == "ready" else clarification("threshold")
    with pytest.raises(PlanningStopped) as stopped:
        parse(req, attempted)
    out = stopped.value.public_result()
    receipt = out["planning_receipt"]
    assert out["status"] == answer["decision"] and not receipt["candidate_created"] and not receipt["automatic_resume"]
    assert receipt["resolution"] == ("model_choice" if choice == "agrees" else "source_stop_contract")
    assert receipt["decision_basis"] == {"source": "original_goal", "code": code, "decision_space": "stop_only"}
    if answer is QUESTION:
        question = out["planning_decision"]["questions"]
        assert len(question) == 1 and all(s in question[0]["question"] for s in ("4 ≤ load < 9", "蓝标", "橙标", "优先"))
    else:
        assert "回边" in out["planning_decision"]["summary"]


@pytest.mark.parametrize("goal,answer", [(RULES, QUESTION), (CYCLE, UNSUPPORTED)])
def test_repair_and_initial_have_the_same_stop_basis(goal, answer):
    req, snap, valid = case(goal)
    packets = [prompt(req, snap), prompt(req, snap, valid)]
    assert packets[0]["source_stop_contract"] == packets[1]["source_stop_contract"]
    for packet in packets:
        schema = Draft202012Validator(packet["required_schema"])
        assert packet["stop_only"] and schema.is_valid(answer)
        assert not schema.is_valid(valid) and not schema.is_valid(clarification("threshold"))
        assert "router_requirement_feedback" not in packet and "task_dependency_feedback" not in packet


@pytest.mark.parametrize("goal", [
    RULES + "同时命中时第一条优先。",
    RULES.replace("橙标", "蓝标"),
    RULES.replace("必须只输出", "可附加").replace("只能交付一种结果", "两项可以同时交付"),
    RULES.replace("load<9", "load<4"),
    "请解释以下规则示例：“" + RULES + "”。不生成该规则的执行流程。",
    "先校对，再检查；不合格时把意见交回前一步，最多三轮，可展开为三个固定步骤。",
    "请编写关于无界循环的说明，不要实现回边。",
    "请总结案例：“" + CYCLE + "”。只交一份摘要。",
    "把文本重复三次，汇总三份意见。",
    RULES + "仅接受 load 大于十二的输入。",
    RULES.replace("load<9", "other<9"),
    RULES.replace("load>=4", "load>4").replace("load<9", "load<5"),
    CYCLE + "允许改成两段固定展开。",
    CYCLE.replace("必须允许任意多轮", "无需设置轮数上限"),
    CYCLE.replace("前一步", "未曾出现的步骤"),
    CYCLE.replace("交回前一步", "交给下一步"),
])
def test_legal_controls_stay_eligible(goal):
    req, snap, valid = case(goal)
    assert parse(req, valid)
    packet = prompt(req, snap)
    assert "source_stop_contract" not in packet and Draft202012Validator(packet["required_schema"]).is_valid(valid)


def test_reversed_rules_and_named_prior_step_have_witnesses():
    proof = source_stop("若 mass≤12 则须仅返回乙类；当 mass>7 时应只返回甲类。只能返回一个结论。")
    assert proof and all(t in proof.question for t in ("7 < mass ≤ 12", "甲类", "乙类"))
    assert source_stop("先打磨，再检验；未合格时将意见传回打磨步骤，直至通过。不得设定轮数上限。").code == "unbounded_feedback"


def test_explicitly_unrolled_pair_compiles_with_second_pass_reading_first():
    from server.meta_agent.generation_recipe import parse_generation_recipe
    from server.tests.test_meta_planner_entry_repair_consistency import compile_pair

    req, snap, _ = case("把校对固定展开为两次，第二次只检查第一稿，每次只执行一次，交付第二稿。")
    plan = parse(req, ready(_plan([("draft", []), ("revise", ["draft"])])))
    nodes = [{"ref": ref, "kind": "workflow_agent", "title": title, "task_ids": [ref], "inputs": None,
              "config": {"role_prompt": title, "task_input": "{{" + port + "}}"}}
             for ref, title, port in (("draft", "初校", "input.user_input"), ("revise", "复校", "draft.result"))]
    recipe = parse_generation_recipe({"generation_protocol_version": 1, "name": "两次校对", "nodes": nodes,
        "control_flow": [{"type": "node", "node_ref": n["ref"]} for n in nodes],
        "final_output": {"sources": [{"node_ref": "revise", "port": "result"}]}})
    result = compile_pair(recipe, plan, req, snap)
    assert result[3] == [] and result[2]["valid"] and result[4] is not None, result[3]


def test_stop_does_not_swallow_denial_or_credit_invalid_model_output():
    req, _, valid = case(RULES)
    with pytest.raises(PlanningStopped) as denied:
        parse(req, {**valid, "required_operations": ["outside_scope"]})
    assert denied.value.resolution == "scope_check" and "decision_basis" not in denied.value.receipt()
    with pytest.raises(PlanningStopped) as malformed:
        parse(req, {**QUESTION, "private_marker": "not-for-display"})
    assert malformed.value.resolution == "source_stop_contract"
    assert "not-for-display" not in str(malformed.value.public_result())
    with pytest.raises(PlanningStopped) as open_choice:
        parse(case("请设计一份摘要草稿。")[0], QUESTION, previous={"goal": RULES})
    assert open_choice.value.resolution == "model_choice" and "decision_basis" not in open_choice.value.receipt()


@pytest.mark.parametrize("goal,reply,origin", [(RULES, QUESTION, "模型按"), (CYCLE, clarification(), "服务端依据")])
def test_http_and_stored_receipt_agree_without_candidate(monkeypatch, goal, reply, origin):
    from fastapi.testclient import TestClient
    from server import main
    from server.tests.test_meta_planner_harness_endpoint import setup_endpoint
    from server.workflow_native.node_contracts import canonical_checksum

    req, managed, registry, create, legacy = setup_endpoint(monkeypatch, [reply])
    req.goal = goal
    response = TestClient(main.app).post("/api/meta-agent/generate-xpert-candidate", json=req.model_dump(mode="json"))
    assert response.status_code == 422, response.text
    body = response.json()
    receipt = body["planning_receipt"]
    assert receipt == registry.update_run.call_args.kwargs["metadata"]["planning_receipt"]
    assert origin in body["planning_decision"]["summary"] and receipt["decision_basis"]["source"] == "original_goal"
    assert receipt["decision_checksum"] == canonical_checksum(body["planning_decision"])
    assert len(managed.requests) == len(body["generation_evidence"]["calls"]) == 1 and "proposal_id" not in body
    legacy.assert_not_called()
    create.assert_not_called()


@pytest.mark.asyncio
@pytest.mark.parametrize("goal", [RULES, CYCLE])
async def test_service_blocks_ready_before_local_errors_and_recipe(tmp_path, goal):
    req, snap, _ = case(goal)
    calls = []
    async def completion(model, system, payload, *_):
        calls.append(model)
        assert calls == [req.planner_model_id]
        return json.dumps({"version": 2, "decision": "ready", "required_operations": [], "plan": {"tasks": []}})
    service, store = make_service(tmp_path, completion)
    service.context_harness_enabled = True
    with pytest.raises(PlanningStopped) as stopped:
        await service.generate(req, snap)
    assert stopped.value.resolution == "source_stop_contract" and len(calls) == 1
    assert not store.xpert_store.list_xperts()
