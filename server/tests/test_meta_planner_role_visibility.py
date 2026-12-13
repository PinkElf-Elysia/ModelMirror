"""Synthetic field scopes; no blind tasks, records or completions."""
import json

import pytest

from server.meta_agent.generation_diagnostics import GenerationDiagnostics
from server.meta_agent.meta_planner_v2 import MetaPlannerV2Service, compile_xpert_candidate, validate_blueprint_authorization
from server.meta_agent.schemas import GraphIntentControlEdgeV3
from server.tests.test_meta_planner_control_flow import _agent, _input
from server.tests.test_meta_planner_read_resources import (
    _plan, _request, _snapshot, _table_intent,
)


METADATA = "record_id、revision、created_at、updated_at"


def fixture(goal=f"校对员只能读取字段 sku、{METADATA}。"):
    snapshot = _snapshot()
    request = _request(snapshot).model_copy(update={"goal": goal})
    plan = _plan()
    plan.tasks[0].title = "校对员"
    return request, plan, _table_intent(), snapshot


def evaluate(args):
    diagnostics = GenerationDiagnostics("recipe")
    issues = validate_blueprint_authorization(*args, diagnostics=diagnostics)
    return issues, [issue["code"] for issue in diagnostics.issues]


def test_serializing_shared_result_does_not_hide_unselected_information():
    args = fixture()
    args[2].nodes[-1].config["role_prompt"] = "只关注你的字段，忽略其余字段。"
    issues, codes = evaluate(args)
    assert "ROLE_READ_SCOPE_EXCEEDED" in codes, issues


def test_shape_from_authorized_projection_not_model_output_declaration():
    args = fixture()
    args[2].nodes[0].config["select_fields"] = ["sku"]
    assert evaluate(args) == ([], [])
    args[0].scope.data_table_ids.clear()
    assert "ROLE_READ_SCOPE_UNPROVEN" in evaluate(args)[1]


def test_raw_input_in_role_prompt_is_also_visible():
    args = fixture()
    args[2].nodes[0].config["select_fields"] = ["sku"]
    agent = args[2].nodes[-1]
    agent.config["role_prompt"] = "额外背景：{{user_input}}"
    agent.inputs.append(agent.inputs[0].model_copy(update={
        "variable": "user_input", "source_ref": "input", "source_port": "user_input",
    }))
    assert "ROLE_READ_SCOPE_UNPROVEN" in evaluate(args)[1]


@pytest.mark.parametrize("goal", ["校对员只能读取字段 sku。", "校对员只能读取业务字段 sku。"])
def test_native_system_columns_not_silently_exempt_from_strict_scope(goal):
    args = fixture(goal)
    args[2].nodes[0].config["select_fields"] = ["sku"]
    assert "ROLE_READ_SCOPE_EXCEEDED" in evaluate(args)[1]


def test_node_title_does_not_bind_a_recipient():
    args = fixture()
    args[1].tasks[0].title = "润色"
    args[2].nodes[-1].title = "校对员"
    assert "ROLE_READ_SCOPE_UNPROVEN" in evaluate(args)[1]


@pytest.mark.parametrize("goal", [
    "校对员只输出字段 sku。", "校对员和汇总员共同审阅所有记录。", "校对员只关注 sku。", "校对员不只读取字段 sku。",
])
def test_output_preference_or_shared_review_is_not_a_read_restriction(goal):
    assert evaluate(fixture(goal)) == ([], [])


def paired(goal):
    request, plan, graph, snapshot = fixture(goal)
    request.max_agents = 3
    second = plan.tasks[0].model_copy(update={"task_id": "check", "title": "计分员"})
    summary = second.model_copy(update={
        "task_id": "summarize", "title": "汇总员", "depends_on": ["answer", "check"],
    })
    plan.tasks.extend([second, summary])
    lookup, encode, answer = graph.nodes
    lookup.config["select_fields"] = ["sku"]
    query2, encode2, answer2 = [n.model_copy(deep=True) for n in graph.nodes]
    query2.ref, query2.outputs[0].variable = "lookup_two", "rows_two"
    query2.config["select_fields"] = ["score"]
    encode2.ref, encode2.outputs[0].variable = "encode_two", "encoded_two"
    encode2.inputs[0].source_ref, encode2.inputs[0].variable = query2.ref, "rows_two"
    answer2.ref, answer2.task_ids = "other", ["check"]
    answer2.inputs[0].source_ref, answer2.inputs[0].variable = encode2.ref, "encoded_two"
    answer2.config["task_input"] = "{{encoded_two}}"
    answer2.outputs[0].variable = "second_result"
    merged = _agent("merged", source_ref=answer.ref, source_port="result", input_variable="agent_output", variable="final_result")
    merged.task_ids = ["summarize"]
    merged.inputs.append(_input("task", "second_result", answer2.ref))
    merged.config["task_input"] = "{{agent_output}} / {{second_result}}"
    graph.nodes.extend([query2, encode2, answer2, merged])
    graph.control_edges.extend(GraphIntentControlEdgeV3(source_ref=a, target_ref=b) for a, b in (
        (query2.ref, encode2.ref), (encode2.ref, answer2.ref), (answer.ref, merged.ref), (answer2.ref, merged.ref),
    ))
    graph.final_output.sources[0].node_ref = merged.ref
    return request, plan, graph, snapshot


def test_native_recipient_templates_show_distinct_values_and_summary_consumes_both():
    from server.data_tables.models import AgentTableRecord
    from server.data_tables.store import SQLiteAgentTableBackend
    from server.main import render_workflow_template
    from server.workflow_native.values import serialize_workflow_value

    args = paired(f"校对员只能读取字段 sku、{METADATA}，计分员仅可接收字段 score、{METADATA}。")
    assert evaluate(args) == ([], [])
    request, plan, graph, snapshot = args
    native = compile_xpert_candidate(request=request, plan=plan, blueprint=graph, snapshot=snapshot, target=None)
    data = {n["data"].get("plannerRef"): n["data"] for n in native["draft"]["workflow"]["nodes"]}
    record = AgentTableRecord(record_id="fixture", table_id="table-orders", schema_version=1,
                              data={"sku": "PROOF-COBALT", "score": 67831245}, revision=1, created_at=0, updated_at=0)
    def rendered(ref, variables):
        return "\n".join(render_workflow_template(data[ref][key], variables) for key in ("rolePrompt", "taskInput"))

    values = {}
    for ref, encoder in [("lookup", "encode"), ("lookup_two", "encode_two")]:
        projected = SQLiteAgentTableBackend._flatten_record(record, data[ref]["selectFields"])
        values[data[encoder]["outputVariable"]] = serialize_workflow_value([projected])
    first, second = rendered("answer", values), rendered("other", values)
    assert "PROOF-COBALT" in first and "67831245" not in first
    assert "67831245" in second and "PROOF-COBALT" not in second
    summary = rendered("merged", {"agent_output": "FIRST-OPINION", "second_result": "SECOND-OPINION"})
    assert "FIRST-OPINION" in summary and "SECOND-OPINION" in summary

    graph.nodes[0].config["select_fields"] = ["sku", "score"]
    assert "ROLE_READ_SCOPE_EXCEEDED" in evaluate(args)[1]
    request.goal = "两位审阅者均可接收完整记录，最后汇总两份意见。"
    assert evaluate(args) == ([], [])


@pytest.mark.parametrize("mode", ["history", "opaque", "profile", "middleware", "update"])
def test_unproven_extra_channels_are_not_read_grants(mode):
    args = fixture()
    request, plan, graph, _ = args
    graph.nodes[0].config["select_fields"] = ["sku"]
    if mode == "history":
        binding = graph.nodes[-1].inputs[0]
        binding.source_ref, binding.source_port = "input", "conversation_history"
    elif mode == "opaque":
        request.goal = "校对员只看自己的那份材料。"
    elif mode == "profile":
        graph.prompt_profile_ids.append("unavailable")
    elif mode == "middleware":
        from server.meta_agent.schemas import MetaPlannerIRMiddlewareBinding
        graph.middleware.append(MetaPlannerIRMiddlewareBinding(target_ref="answer", middleware_id="context_compression"))
    else:
        request.mode = "update"
    assert "ROLE_READ_SCOPE_UNPROVEN" in evaluate(args)[1]


def test_planning_and_joint_repair_keep_scoped_rule_and_diagnostic():
    from server.meta_agent.generation_harness import prepare_generation_prompt
    from server.meta_agent.generation_recipe import GenerationRecipeV1
    from server.tests.meta_planner_recipe_fixtures import from_intent

    req, plan, graph, snap = fixture()
    recipe = GenerationRecipeV1.model_validate(from_intent(graph))
    issues, codes = evaluate((req, plan, graph, snap))
    assert codes == ["ROLE_READ_SCOPE_EXCEEDED"]
    prepared = {}
    for stage, raw in (
        ("task_plan", MetaPlannerV2Service._plan_prompt(req, snap)),
        ("capability_compile", MetaPlannerV2Service._recipe_prompt(req, plan, snap, None)),
        ("plan_recipe_repair_v1", MetaPlannerV2Service._joint_repair_prompt(
            req, plan, snap, None, recipe=recipe, issues=issues, recipe_diagnostics={})),
    ):
        prepared[stage] = json.loads(prepare_generation_prompt(stage, "", raw, req, snap)[1])
    assert len({payload["role_read_constraint"] for payload in prepared.values()}) == 1
    assert issues[0] in prepared["plan_recipe_repair_v1"]["validation_issues"]


def test_same_graph_two_policies():
    from server.main import render_workflow_template

    args = paired(f"校对员只能读取字段 sku、{METADATA}；计分员只能读取字段 score、{METADATA}。")
    request, plan, graph, snapshot = args
    graph.nodes = [node for node in graph.nodes if node.ref not in {"lookup_two", "encode_two"}]
    graph.control_edges = [edge for edge in graph.control_edges
                           if edge.source_ref not in {"lookup_two", "encode_two"}]
    graph.control_edges.append(GraphIntentControlEdgeV3(source_ref="encode", target_ref="other"))
    by_ref = {node.ref: node for node in graph.nodes}
    by_ref["lookup"].config["select_fields"] = ["sku", "score"]
    other = by_ref["other"]
    other.inputs[0].source_ref = "encode"
    other.inputs[0].variable = "encoded_resource"
    other.config["task_input"] = "{{encoded_resource}}"
    restricted = evaluate(args)
    assert restricted[0] and all("ROLE_READ_SCOPE_EXCEEDED" in msg for msg in restricted[0])
    assert len(restricted[0]) == 2
    assert restricted[1] == ["ROLE_READ_SCOPE_EXCEEDED"] * 2
    request.goal = "两位审阅者均可读取两个字段，各自审阅后把两份意见交给汇总员。"
    assert evaluate(args) == ([], [])
    candidate = compile_xpert_candidate(request=request, plan=plan, blueprint=graph, snapshot=snapshot, target=None)
    data = {n["data"].get("plannerRef"): n["data"] for n in candidate["draft"]["workflow"]["nodes"]}
    for ref in ("answer", "other"):
        rendered = render_workflow_template(data[ref]["taskInput"], {"encoded_resource": '{"sku":"COBALT","score":67831245}'})
        assert "COBALT" in rendered and "67831245" in rendered
