"""Prove explicit recipient field bounds, not the contents of arbitrary text."""
from __future__ import annotations

import re
from dataclasses import dataclass

from .schemas import GraphIntentV3
from .write_contract import SYSTEM_FIELDS


# Deliberately limited to direct read restrictions, not output preferences.
_READ = r"(?<!不)(?:只能|仅能|只允许|仅允许|只可|仅可|只|仅)(?:读取|接收|查看|看到|看)"
_ROLE = r"[\w\-]{1,48}"
_CLAUSE = re.compile(rf"^({_ROLE})\s*{_READ}\s*(.+)$")
_NEXT = re.compile(rf"[,，]\s*(?={_ROLE}\s*{_READ})")
_NAME = r"[A-Za-z_][A-Za-z0-9_]*"
_FIELDS = re.compile(rf"(?:业务)?字段\s*[:：]?\s*({_NAME}(?:\s*[,，、]\s*{_NAME})*)")
ROLE_SCOPE_HINT = (
    "有明确角色读取边界时，任务标题保留角色名。必须验证每个角色实际接收的整份输入；"
    "重命名、提示词、并行或 JSON 序列化不会裁剪字段。不能证明隔离时说明缺口，不得取消原限制。"
    "表查询同时返回记录标识、版本及时间字段；没有明确允许时不能把这些字段交给角色。"
)


@dataclass(frozen=True)
class ReadScope:
    recipient: str
    allowed: frozenset[str] | None


def explicit_role_scopes(goal: str):
    for sentence in re.split(r"[。；;！？!?\n]", goal):
        for clause in _NEXT.split(sentence):
            match = _CLAUSE.fullmatch(clause.strip().rstrip(".").strip())
            if match:
                fields = _FIELDS.fullmatch(match[2].strip())
                allowed = frozenset(re.findall(_NAME, fields[1])) if fields else None
                yield ReadScope(match[1], allowed)


def _visible_fields(binding, nodes, schemas):
    ref, port = binding.source_ref, binding.source_port
    visited = set()
    while ref in nodes and ref not in visited and (ref, port) in schemas:
        visited.add(ref)
        node = nodes[ref]
        if node.kind == "json_serialize" and port == "json" and len(node.inputs) == 1:
            value = node.inputs[0]
            if value.port != "value":
                return None
            ref, port = value.source_ref, value.source_port
            continue
        if node.kind == "data_table_query" and port == "result":
            schema = schemas[ref, port]
            row = schema.items if schema.type == "array" else schema
            if row and row.type == "object" and SYSTEM_FIELDS <= row.properties.keys() and all(
                item.type in {"string", "integer", "number", "boolean"} for item in row.properties.values()
            ):
                return set(row.properties)
        break
    return None


def role_read_issues(request, plan, graph, schemas):
    """Yield safe diagnostics; only validated producer schemas can prove a bound."""
    graph_nodes = graph.nodes if isinstance(graph, GraphIntentV3) else ()
    nodes = {n.ref: n for n in graph_nodes}
    for ordinal, scope in enumerate(explicit_role_scopes(request.goal), start=1):
        tasks = [t.task_id for t in plan.tasks if scope.recipient in (t.title.strip(), t.task_id)]
        agents = [(i, n) for i, n in enumerate(graph_nodes)
                  if n.kind == "workflow_agent" and set(tasks).intersection(n.task_ids)]
        if scope.allowed is None or len(tasks) != 1 or not agents or request.mode != "create":
            yield None, "ROLE_READ_SCOPE_UNPROVEN", f"第 {ordinal} 条读取限制无法对应到可证明的角色输入。"
            continue
        for index, agent in agents:
            if (agent.task_ids != tasks or not agent.inputs or graph.prompt_profile_ids
                    or agent.config.get("method_skill_ids") or agent.config.get("source_agent_id")
                    or any(b.target_ref == agent.ref for b in (*graph.middleware, *graph.resources))):
                yield index, "ROLE_READ_SCOPE_UNPROVEN", "无法证明角色的全部上下文均来自受限输入。"
                continue
            for binding in agent.inputs:
                visible = _visible_fields(binding, nodes, schemas)
                if visible is None:
                    yield index, "ROLE_READ_SCOPE_UNPROVEN", "角色输入来源不具备可核验的字段投影。"
                    break
                if visible - scope.allowed:
                    yield index, "ROLE_READ_SCOPE_EXCEEDED", "角色实际接收的字段超过原需求允许的范围。"
                    break
