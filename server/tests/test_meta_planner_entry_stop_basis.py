"""Independent synthetic entry and stop counterexamples; no scored requests or dispatch."""
from types import SimpleNamespace as NS
import json

import pytest
from jsonschema import Draft202012Validator

from server.meta_agent.generation_harness import PlanningStopped
from server.meta_agent.graph_ir_v3 import graph_source_contract_issues
from server.meta_agent.source_stop import source_stop
from server.tests.test_meta_planner_dependency_evidence import parse, prompt
from server.tests.test_meta_planner_entry_repair_consistency import compile_pair
from server.tests.test_meta_planner_generation_harness import clarification
from server.tests.test_meta_planner_source_stop import case
from server.tests.test_meta_planner_typed_input_feedback import typed_case


OVERLAP = "当 span>=6 时必须只输出铜签；当 span<12 时必须只输出银签。只能交付一种结果。"
FEEDBACK = "先压印，再抽查；未通过时把样张交回前一步，反复执行直到合格。不得设定轮数上限。"
WRONG = {"version": 2, "decision": "unsupported", "constraint": "execution_intent"}
QUESTION = clarification("branch_priority")


@pytest.mark.parametrize("entry,accepted", [
    ("输入是普通文本。只将最后的摘要输出为 JSON。", False),
    ("输入是 JSON。只将最后的摘要输出为 JSON。", True),
    ("整理随手记下的工序，最终输出 JSON 摘要。", False),
    ("示例是“输入是 JSON”。请整理来信。", False),
    ("例如，输入是 JSON。请整理来信。", False),
    ("输入是 JSON，或者也可以交原文。请整理来信。", False),
    ("输入是 JSON? 请先确认。", False),
])
def test_raw_entry_contract_is_not_output_format(entry, accepted):
    recipe, plan, req, snap = typed_case()
    req.goal = entry
    recipe.nodes[0].config["expected_schema"] = {"type": "object", "properties": {"glaze": {"type": "string"}},
                                                   "required": ["glaze"]}
    result = compile_pair(recipe, plan, req, snap)
    if accepted:
        assert not result[3] and result[2]["valid"], result[3]
    else:
        assert any("ENTRY_JSON_NOT_GROUNDED" in issue for issue in result[3]), result[3]


@pytest.mark.parametrize("kind,port,field,errors", [
    ("workflow_agent", "result", "grade", 1), ("workflow_agent", "result", "", 0),
    ("json_deserialize", "value", "grade", 0),
])
def test_text_result_is_not_a_record(kind, port, field, errors):
    source = NS(ref="upstream", kind=kind, inputs=[], outputs=[NS(port=port, variable="wire")],
                config={"role_prompt": "只返回 JSON。"} if kind == "workflow_agent" else
                       {"expected_schema": {"type": "object", "properties": {"grade": {"type": "string"}}}})
    binding = NS(port="value", variable="wire", source_ref="upstream", source_port=port)
    route = NS(ref="choose", kind="condition", config={"field": field}, inputs=[binding], outputs=[])
    issues = graph_source_contract_issues(NS(nodes=[source, route]))
    assert len([i for i in issues if i["code"] == "MODEL_TEXT_FIELD_UNPARSED"]) == errors


@pytest.mark.parametrize("goal,expected", [("输入是 JSON。" + OVERLAP, "exclusive_rule_overlap"),
                                           ("输入是普通文本。" + FEEDBACK, "unbounded_feedback")])
def test_format_declaration_does_not_mask_the_source(goal, expected):
    proof = source_stop(goal)
    assert proof and proof.code == expected


@pytest.mark.parametrize("goal", [
    "输入是 JSON，但只允许 span=4。" + OVERLAP,
    "输入是 JSON。" + OVERLAP + "重合时铜签优先。",
    "输入是普通文本。" + FEEDBACK.replace("不得设定轮数上限", "最多两轮"),
])
def test_domain_priority_and_finite_limits_still_matter(goal):
    assert source_stop(goal) is None


@pytest.mark.parametrize("goal,code", [(OVERLAP, "exclusive_rule_overlap"), (FEEDBACK, "unbounded_feedback")])
def test_unrelated_unsupported_reason_is_not_source_evidence(goal, code):
    req, snap, _ = case(goal)
    schema = Draft202012Validator(prompt(req, snap)["required_schema"])
    with pytest.raises(PlanningStopped) as stop:
        parse(req, WRONG)
    assert stop.value.resolution == "source_stop_contract"
    assert stop.value.receipt()["decision_basis"]["code"] == code
    assert not schema.is_valid(WRONG)


@pytest.mark.parametrize("goal,reply,origin", [
    ("比较两种磨砂处理，只要草稿。", QUESTION, "model_open_choice"),
    (OVERLAP, QUESTION, "model_restricted_choice"), (FEEDBACK, WRONG, "server_intercept"),
])
def test_http_stop_attribution_and_persisted_receipt(monkeypatch, goal, reply, origin):
    from fastapi.testclient import TestClient
    from server import main
    from server.tests.test_meta_planner_harness_endpoint import setup_endpoint

    req, managed, registry, create, legacy = setup_endpoint(monkeypatch, [reply])
    req.goal = goal
    response = TestClient(main.app).post("/api/meta-agent/generate-xpert-candidate", json=req.model_dump(mode="json"))
    assert response.status_code == 422, response.text
    receipt = response.json()["planning_receipt"]
    assert receipt["stop_attribution"]["origin"] == origin
    assert receipt == registry.update_run.call_args.kwargs["metadata"]["planning_receipt"]
    assert not receipt["candidate_created"] and not receipt["automatic_resume"]
    assert len(managed.requests) == 1 and not create.called and not legacy.called


@pytest.mark.parametrize("decoded", [False, True])
def test_recipe_field_route_needs_typed_model_output(decoded):
    from server.meta_agent.generation_recipe import parse_generation_recipe
    from server.tests.test_meta_planner_task_graph_contract import _context, _plan

    req, snap = _context()
    req.goal = "输入为普通文本。根据上一步给出的等级标记，分别写出复查或归档说明。"
    req.max_agents = 3
    req.scope.allowed_node_kinds.append("json_deserialize")
    def agent(ref, task, wire):
        return {"ref": ref, "kind": "workflow_agent", "title": ref, "task_ids": [task], "inputs": None,
                "config": {"role_prompt": "给出核对结果。", "task_input": "{{" + wire + "}}"}}
    nodes = [agent("measure", "measure", "input.user_input")]
    rule = {"type": "object", "properties": {"grade": {"type": "boolean"}}, "required": ["grade"]}
    if decoded:
        nodes.append({"ref": "decode", "kind": "json_deserialize", "title": "校验分级",
                      "inputs": [{"port": "json", "source_ref": "measure", "source_port": "result"}],
                      "config": {"expected_schema": rule}})
    nodes.append({"ref": "choose", "kind": "condition", "title": "读取等级", "config": {
        "field": "grade", "operator": "equals", "value_type": "boolean", "value": True},
        "inputs": [{"port": "value", "source_ref": "decode" if decoded else "measure",
                    "source_port": "value" if decoded else "result"}]})
    nodes.extend(agent(ref, "report", "measure.result") for ref in ("archive", "review"))
    flow = [{"type": "node", "node_ref": node["ref"]} for node in nodes[:-2]]
    flow[-1]["branches"] = [{"outcome_ref": outcome, "steps": [{"type": "node", "node_ref": ref}]}
                            for outcome, ref in (("matched", "archive"), ("unmatched", "review"))]
    recipe = parse_generation_recipe({"generation_protocol_version": 1, "name": "合成分级",
        "nodes": nodes, "control_flow": flow, "final_output": {"sources": [{"node_ref": ref}
        for ref in ("archive", "review")]}})
    plan = _plan([("measure", []), ("report", ["measure"])])
    result = compile_pair(recipe, plan, req, snap)
    if decoded:
        assert result[2]["valid"] and not result[3], result[3]
    else:
        assert not result[2]["valid"] and any("MODEL_TEXT_FIELD_UNPARSED" in i for i in result[3]), result[3]


@pytest.mark.parametrize("observation", ["prepared", "matched", "drift", "duplicate"])
def test_stop_evidence_never_guesses_from_answer_or_unused_definitions(observation):
    from server.meta_agent.generation_evidence import GenerationEvidenceCall

    req, snap, _ = case(OVERLAP)
    packet = prompt(req, snap)
    call = GenerationEvidenceCall(2, "task_plan_v1", json.dumps(packet))
    if observation != "prepared":
        if observation == "drift":
            packet["required_schema"] = {"type": "object"}
        body = {"messages": [{"role": "user", "content": json.dumps(packet)}]}
        call.request(body, "managed")
        if observation == "duplicate":
            call.request(body, "managed")
    facts = call.stop_context(QUESTION)
    assert facts["stage"] == "task_plan_v1"
    if observation in {"prepared", "matched"}:
        assert facts["decision_space"] == "stop_only" and facts["answer_matches_schema"] is True
        assert facts["schema_source"] == ("observed_request" if observation == "matched" else "prepared_prompt")
        assert call.stop_context(WRONG)["answer_matches_schema"] is False
    else:
        assert facts["decision_space"] == "unknown" and facts["answer_matches_schema"] is None
    assert GenerationEvidenceCall(1, "task_plan", "{}").stop_context(QUESTION)["schema_source"] == "unverified"


def test_correction_that_only_allows_stop_is_not_autonomous(monkeypatch):
    from fastapi.testclient import TestClient
    from server import main
    from server.tests.test_meta_planner_harness_endpoint import setup_endpoint

    malformed = {**QUESTION, "questions": []}
    req, managed, registry, create, legacy = setup_endpoint(monkeypatch, [malformed, QUESTION])
    req.goal = "请准备工艺评议草稿。"
    resp = TestClient(main.app).post("/api/meta-agent/generate-xpert-candidate", json=req.model_dump(mode="json"))
    assert resp.status_code == 422
    receipt = resp.json()["planning_receipt"]
    assert receipt["stop_attribution"]["origin"] == "model_restricted_choice"
    assert receipt["stop_attribution"]["stage"] == "task_plan_v1"
    assert len(managed.requests) == 2 and not create.called and not legacy.called


@pytest.mark.asyncio
async def test_joint_feedback_cannot_fix_the_wire_by_renaming_the_parser(tmp_path):
    from server.tests.test_meta_planner_generation_harness import ready
    from server.tests.test_meta_planner_joint_semantics import make_service

    recipe, plan, req, snap = typed_case()
    req.goal = "输入是普通文本。整理工序摘要。"
    calls = []

    async def completion(model, system, prompt_text, temperature, limit):
        packet = json.loads(prompt_text)
        calls.append(packet)
        assert model == req.planner_model_id and len(calls) <= 3
        assert packet["entry_contract"]["original_input_format"] == "text"
        if len(calls) == 1:
            return json.dumps(ready(plan))
        if len(calls) == 2:
            return recipe.model_dump_json()
        issue = next(i for i in packet["repair_focus"]["issues"] if i["code"] == "ENTRY_JSON_NOT_GROUNDED")
        assert issue["mapping_status"] == "mapped" and issue["source_ref"] == "input"
        assert issue["locations"] == [["nodes", 0, "inputs", 0]]
        return json.dumps({"protocol": "plan_recipe_repair_v1",
            "base_checksum": packet["joint_contract"]["base_checksum"], "alternatives": [],
            "operations": [{"op": "update_node", "node_ref": "decode", "title": "保留原文"}]})

    service, authoring = make_service(tmp_path, completion)
    service.context_harness_enabled = True
    result = await service.generate(req, snap)
    report = authoring.proposal_store.require(result.proposal_id).payload["meta_planner_report"]
    assert not result.validation["valid"] and report["joint_repair"]["status"] == "rejected"
    assert len(calls) == 3 and authoring.xpert_store.list_xperts() == []


def test_unproven_entry_cannot_be_frozen_by_plan_correction():
    from server.tests.test_meta_planner_generation_harness import ready

    _, plan, req, snap = typed_case()
    req.goal = "输入是普通文本。请解释原文中 grade 的含义，给出一份草稿。"
    normal = ready(plan)
    invented = {**normal, "parsed_boolean": {"field": "grade", "required_fields": {"grade": "boolean"},
                "true_task_id": "describe", "false_task_id": "describe"}}
    with pytest.raises(ValueError):
        parse(req, invented)
    revised = prompt(req, snap, invented)
    assert "parsed_boolean_repair_feedback" not in revised
    assert not Draft202012Validator(revised["required_schema"]).is_valid(invented)
    assert parse(req, normal, previous=invented).tasks[0].task_id == "describe"
