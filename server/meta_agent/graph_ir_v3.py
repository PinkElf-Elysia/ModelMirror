from __future__ import annotations

import hashlib
import json
import re
from collections import defaultdict, deque
from copy import deepcopy
from dataclasses import dataclass
from typing import Any, get_args

try:
    from server.workflow_native.node_contracts import (
        NODE_CONTRACT_VERSION,
        WorkflowValueSchema,
        WorkflowValueType,
        canonical_checksum,
        workflow_node_contract_registry,
    )
except ModuleNotFoundError:
    from workflow_native.node_contracts import (
        NODE_CONTRACT_VERSION,
        WorkflowValueSchema,
        WorkflowValueType,
        canonical_checksum,
        workflow_node_contract_registry,
    )

from .schemas import (
    GraphIntentControlEdgeV3,
    GraphIntentFinalOutputV3,
    GraphIntentFinalOutputSourceV3,
    GraphIntentInputBindingV3,
    GraphIntentNodeV3,
    GraphIntentOutputBindingV3,
    GraphIntentV3,
    MetaPlannerCapabilitySnapshot,
    MetaPlannerIRCompatibility,
    MetaPlannerIRControlEdge,
    MetaPlannerIRFinalOutput,
    MetaPlannerIRInputBinding,
    MetaPlannerIRMiddlewareBinding,
    MetaPlannerIRNode,
    MetaPlannerIROutputBinding,
    MetaPlannerIRResourceBinding,
    MetaPlannerTypedBlueprintV2,
    ResolvedGraphEdgeV3,
    ResolvedGraphEndpointV3,
    ResolvedGraphIRV3,
    ResolvedGraphNodeV3,
    ResolvedGraphPortV3,
    ResolvedNodeResourceSnapshotV3,
    ResolvedPromptProfileV3,
)


GRAPH_IR_VERSION = 3
SUPPORTED_GRAPH_IR_VERSIONS = (2, 3)


def graph_final_output_contract() -> dict[str, Any]:
    from .node_adapters import get_planner_node_adapter

    kind = "workflow_agent"
    return {
        "source_kind": kind,
        "source_ports": [port.name for port in get_planner_node_adapter(kind).intent_port_contracts("output")],
        "selection_policy": GraphIntentFinalOutputV3.model_fields["selection_policy"].default,
        "rule": "最终来源只能引用已声明 Agent 的输出端口；序列化、聚合、查询、写入及其他辅助节点不能交付。输出格式由承担最终职责的 Agent 生成；转换结果如需用于交付，须由该 Agent 显式消费。不得擅自增加 Agent 或改写业务分支。",
        "proof_boundary": "来源身份和端口可独立核对；通过不代表任务交付、路径或编译通过。最终来源不能有后续控制边，其他节点不能成为无终点死路。每个成功场景仍须恰好到达一个承担最终任务的来源，错误终点不能伪装为成功。",
    }


def graph_final_source_issues(nodes: list[GraphIntentNodeV3], final_output: GraphIntentFinalOutputV3) -> list[dict[str, Any]]:
    """Shared local eligibility check; never claims reachability or task delivery."""
    contract = graph_final_output_contract()
    grouped: dict[str, list[GraphIntentNodeV3]] = defaultdict(list)
    for node in nodes:
        grouped[node.ref].append(node)
    issues = []
    for index, source in enumerate(final_output.sources):
        matches = grouped.get(source.node_ref, [])
        node = matches[0] if len(matches) == 1 else None
        field = "node_ref"
        if not matches:
            code, message = "FINAL_SOURCE_UNKNOWN", "最终来源节点不存在。"
        elif len(matches) != 1:
            code, message = "FINAL_SOURCE_AMBIGUOUS", "最终来源节点身份不唯一。"
        elif node.kind != contract["source_kind"]:
            code, message = "FINAL_SOURCE_FORBIDDEN", "最终来源必须是 workflow_agent，不能使用辅助节点。"
        elif source.port not in contract["source_ports"] or source.port not in {item.port for item in node.outputs}:
            code, message = "FINAL_PORT_UNKNOWN", "最终来源必须使用该 Agent 的已声明契约输出端口。"
            field = "port"
        else:
            continue
        issues.append({"code": code, "message": message, "node_ref": source.node_ref,
                       "source_kind": node.kind if node is not None else None,
                       "location": ["final_output", "sources", index, field]})
    return issues


def graph_source_identity_issue(
    node_index: int, input_index: int, node_ref: str, binding: GraphIntentInputBindingV3,
    source_variables: list[str], *, source_exists: bool,
) -> dict[str, Any] | None:
    """Check identity only; declared types and resource contents are never trusted."""
    if not source_exists:
        code, message = "DATA_UNKNOWN_SOURCE_REF", f"节点 {node_ref} 的输入来源不存在。"
    elif not source_variables:
        code, message = "DATA_UNKNOWN_SOURCE_PORT", f"Node {node_ref} input {binding.variable} has an unknown source port."
    elif len(source_variables) != 1:
        code, message = "DATA_AMBIGUOUS_SOURCE_PORT", f"节点 {node_ref} 的输入来源端口不唯一。"
    elif source_variables[0] != binding.variable:
        code, message = "DATA_SOURCE_VARIABLE_MISMATCH", f"Node {node_ref} input variable does not match its source output."
    else:
        return None
    return {
        "code": code, "message": message, "node_index": node_index, "input_index": input_index,
        "node_ref": node_ref, "port": binding.port, "source_ref": binding.source_ref,
        "source_port": binding.source_port,
    }


def graph_source_contract_issues(intent: GraphIntentV3, *, input_format: str | None = None,
                                 require_entry_evidence: bool = False) -> list[dict[str, Any]]:
    from .vision_contract import ATTACHMENT_INPUT_PORT
    from .write_contract import write_value_input_issue

    outputs: dict[tuple[str, str], list[str]] = defaultdict(list)
    for name in ("user_input", "conversation_history"):
        outputs[("input", name)].append(name)
    if any(node.kind == "vision_understanding" for node in intent.nodes):
        outputs[("input", ATTACHMENT_INPUT_PORT)].append(ATTACHMENT_INPUT_PORT)
    for node in intent.nodes:
        for output in node.outputs:
            outputs[(node.ref, output.port)].append(output.variable)
    refs = {"input", *(node.ref for node in intent.nodes)}
    nodes = {node.ref: node for node in intent.nodes}
    issues = []
    for node_index, node in enumerate(intent.nodes):
        for input_index, binding in enumerate(node.inputs):
            issue = graph_source_identity_issue(node_index, input_index, node.ref, binding,
                outputs.get((binding.source_ref, binding.source_port), []), source_exists=binding.source_ref in refs)
            if issue:
                issues.append(issue)
            source = nodes.get(binding.source_ref)
            if not issue:
                reason = None
                if (node.kind == "json_deserialize" and binding.port == "json" and
                        (binding.source_ref, binding.source_port) == ("input", "user_input") and
                        (input_format == "text" or require_entry_evidence and input_format == "unconfirmed")):
                    reason = ("ENTRY_JSON_NOT_GROUNDED", "缺少原需求的 JSON 入口依据；保留原文或请用户确认，不能强制改变输入格式。")
                elif (source and source.kind == "workflow_agent" and binding.source_port == "result" and
                      node.kind == "condition" and binding.port == "value" and str(node.config.get("field") or "").strip()):
                    reason = ("MODEL_TEXT_FIELD_UNPARSED", "Agent.result 是文本；按字段分流前须严格解析并绑定解析后的对象。")
                if reason:
                    code, message = reason
                    issues.append({"code": code, "message": f"{code}: {node.ref} 输入 {input_index}：{message}", "node_index": node_index,
                                   "input_index": input_index, "node_ref": node.ref, "port": binding.port,
                                   "source_ref": binding.source_ref, "source_port": binding.source_port})
            value_issue = write_value_input_issue(node, binding, source)
            if value_issue:
                issues.append({**value_issue, "node_index": node_index, "input_index": input_index})
    return issues


@dataclass(frozen=True)
class GraphInputTypeIssue:
    node_index: int
    input_index: int
    node_ref: str
    binding: GraphIntentInputBindingV3
    source_schema: WorkflowValueSchema
    target_schema: WorkflowValueSchema

    @property
    def source_matches_declaration(self) -> bool:
        return _schemas_compatible(self.source_schema, self.binding.value_schema)

    @property
    def message(self) -> str:
        if not self.source_matches_declaration:
            return f"Node {self.node_ref} input {self.binding.variable} has an incompatible type."
        return f"Node {self.node_ref} input port {self.binding.port} rejects its value type."

    @property
    def summary(self) -> str:
        reason = "声明类型不接受上游的真实类型" if not self.source_matches_declaration else "声明类型不符合目标端口契约"
        return f"节点 {self.node_ref} 的输入 {self.binding.port}（第 {self.input_index + 1} 项）{reason}。"

    def repair_detail(self) -> dict[str, Any]:
        def shape(schema: WorkflowValueSchema) -> dict[str, Any]:
            return {
                "type": schema.type, "nullable": schema.nullable,
                **({"items": shape(schema.items)} if schema.items else {}),
                **({"any_of": [shape(item) for item in schema.any_of]} if schema.any_of else {}),
            }

        return {
            "node_index": self.node_index, "input_index": self.input_index,
            "node_ref": self.node_ref, "source_ref": self.binding.source_ref,
            "source_port": self.binding.source_port, "target_port": self.binding.port,
            "source_schema": shape(self.source_schema),
            "declared_schema": shape(self.binding.value_schema),
            "target_schema": shape(self.target_schema),
            "source_matches_declaration": self.source_matches_declaration,
            "source_assignable": _schemas_compatible(self.source_schema, self.target_schema),
        }


class GraphInputTypeError(ValueError):
    def __init__(self, issues: list[GraphInputTypeIssue]) -> None:
        self.issues = tuple(issues)
        # Keep the first error text compatible for existing resolver callers.
        super().__init__(self.issues[0].message)


def graph_input_type_issue(
    node_index: int, input_index: int, node_ref: str,
    binding: GraphIntentInputBindingV3, source_schema: WorkflowValueSchema,
    target_schema: WorkflowValueSchema, *, source_is_resource: bool = False,
) -> GraphInputTypeIssue | None:
    """Shared local type check; callers must first authorize both node facts."""
    if (_schemas_compatible(source_schema, binding.value_schema)
            and _schemas_compatible(
                graph_input_value_schema(binding, source_schema, source_is_resource=source_is_resource),
                target_schema,
            )):
        return None
    return GraphInputTypeIssue(node_index, input_index, node_ref, binding, source_schema, target_schema)


def graph_input_value_schema(
    binding: GraphIntentInputBindingV3, source_schema: WorkflowValueSchema,
    *, source_is_resource: bool,
) -> WorkflowValueSchema:
    # Resource declarations constrain the source; they never replace its trusted type.
    # Non-resource inputs keep the existing declaration-based contract.
    return source_schema if source_is_resource else binding.value_schema

_TEMPLATE_PATTERN = re.compile(r"\{\{\s*(.*?)\s*\}\}", re.DOTALL)
_SENSITIVE_CONFIG_KEY = re.compile(
    r"(?:^|[_-])(?:authorization|cookie|credential|password|passwd|secret|"
    r"api[_-]?key|access[_-]?token|refresh[_-]?token|auth[_-]?token|"
    r"client[_-]?secret|private[_-]?key)"
    r"(?:$|[_-])",
    re.IGNORECASE,
)
_SENSITIVE_CONFIG_VALUE = re.compile(
    r"(?:Bearer\s+\S+|sk-[A-Za-z0-9_-]{12,}|gh[pousr]_[A-Za-z0-9_]{12,}|"
    r"-----BEGIN\s+(?:RSA\s+)?PRIVATE\s+KEY-----)",
    re.IGNORECASE,
)


def _safe_identifier(value: str, fallback: str) -> str:
    normalized = re.sub(r"[^A-Za-z0-9_]", "_", str(value or "").strip())
    normalized = re.sub(r"_+", "_", normalized).strip("_")
    if not normalized or normalized[0].isdigit():
        normalized = f"{fallback}_{normalized}" if normalized else fallback
    return normalized[:120]


def _stable_ref(prefix: str, *parts: str) -> str:
    payload = "\x1f".join(str(item) for item in parts)
    digest = hashlib.sha256(payload.encode("utf-8")).hexdigest()[:16]
    return f"{prefix}_{digest}"


def _template_variables(template: str) -> set[str]:
    moustache: set[str] = set()
    for match in _TEMPLATE_PATTERN.finditer(template):
        expression = match.group(1).strip()
        if not re.fullmatch(r"[A-Za-z_][A-Za-z0-9_]*", expression):
            raise ValueError("Template contains an unsupported template expression.")
        moustache.add(expression)
    return moustache


def _contains_sensitive_config(value: Any) -> bool:
    if isinstance(value, dict):
        return any(
            _SENSITIVE_CONFIG_KEY.search(
                re.sub(r"(?<=[a-z0-9])(?=[A-Z])", "_", str(key))
            )
            or _contains_sensitive_config(item)
            for key, item in value.items()
        )
    if isinstance(value, list):
        return any(_contains_sensitive_config(item) for item in value)
    return isinstance(value, str) and bool(_SENSITIVE_CONFIG_VALUE.search(value))


def resolve_middleware_config(
    middleware: dict[str, Any], supplied: dict[str, Any]
) -> dict[str, Any]:
    fields = {
        str(field.get("name") or ""): field
        for field in middleware.get("fields") or []
        if isinstance(field, dict) and field.get("name")
    }
    unknown = sorted(set(supplied) - set(fields))
    if unknown:
        raise ValueError(
            "Middleware config fields are not declared: " + ", ".join(unknown)
        )
    if _contains_sensitive_config(supplied):
        raise ValueError("Middleware config contains credential material.")
    resolved = dict(middleware.get("default_config") or {})
    resolved.update(supplied)
    for name, field in fields.items():
        if field.get("required") and name not in resolved:
            raise ValueError(f"Middleware config field {name} is required.")
        if name not in resolved:
            continue
        value = resolved[name]
        field_type = str(field.get("type") or "")
        valid = (
            (
                field_type in {"text", "textarea", "select"}
                and isinstance(value, str)
            )
            or (field_type == "boolean" and isinstance(value, bool))
            or (
                field_type == "number"
                and isinstance(value, (int, float))
                and not isinstance(value, bool)
            )
            or field_type == "json"
        )
        if not valid:
            raise ValueError(
                f"Middleware config field {name} does not match type {field_type}."
            )
        options = field.get("options")
        if options and value not in options:
            raise ValueError(
                f"Middleware config field {name} has an invalid option."
            )
        if field_type == "number":
            minimum = field.get("min_value")
            maximum = field.get("max_value")
            if minimum is not None and value < minimum:
                raise ValueError(
                    f"Middleware config field {name} is below its minimum."
                )
            if maximum is not None and value > maximum:
                raise ValueError(
                    f"Middleware config field {name} exceeds its maximum."
                )
    return resolved


def graph_ir_checksum(graph_ir: ResolvedGraphIRV3 | dict[str, Any]) -> str:
    payload = (
        graph_ir.model_dump(mode="json")
        if isinstance(graph_ir, ResolvedGraphIRV3)
        else deepcopy(graph_ir)
    )
    payload.pop("graph_checksum", None)
    for node in payload.get("nodes") or []:
        if node.get("vision_model_snapshot") is None:
            node.pop("vision_model_snapshot", None)
    payload["tags"] = sorted(set(payload.get("tags") or []))
    payload["starters"] = sorted(set(payload.get("starters") or []))
    payload["nodes"] = sorted(
        payload.get("nodes") or [], key=lambda item: str(item.get("ref") or "")
    )
    payload["edges"] = sorted(
        payload.get("edges") or [], key=lambda item: str(item.get("ref") or "")
    )
    payload["prompt_profiles"] = sorted(
        payload.get("prompt_profiles") or [],
        key=lambda item: (
            str(item.get("profile_id") or ""),
            int(item.get("pinned_version") or 0),
        ),
    )
    return canonical_checksum(payload)


def graph_authoring_checksum(
    graph_ir: ResolvedGraphIRV3 | dict[str, Any]
) -> str:
    """Hash graph-relevant resolved facts without global Snapshot identity."""

    payload = (
        graph_ir.model_dump(mode="json")
        if isinstance(graph_ir, ResolvedGraphIRV3)
        else deepcopy(graph_ir)
    )
    payload.pop("graph_checksum", None)
    payload.pop("capability_snapshot_version", None)
    payload.pop("capability_snapshot_hash", None)
    for node in payload.get("nodes") or []:
        if node.get("vision_model_snapshot") is None:
            node.pop("vision_model_snapshot", None)
        resource = node.get("resource_snapshot")
        if not isinstance(resource, dict) or resource.get("version_policy") != "active":
            continue
        resource["observed_version_id"] = None
        resource["warnings"] = []
        resource["snapshot_checksum"] = canonical_checksum(
            {
                "kind": resource.get("kind"),
                "resource_id": resource.get("resource_id"),
                "version_policy": "active",
            }
        )
    payload["tags"] = sorted(set(payload.get("tags") or []))
    payload["starters"] = sorted(set(payload.get("starters") or []))
    payload["nodes"] = sorted(
        payload.get("nodes") or [], key=lambda item: str(item.get("ref") or "")
    )
    payload["edges"] = sorted(
        payload.get("edges") or [], key=lambda item: str(item.get("ref") or "")
    )
    payload["prompt_profiles"] = sorted(
        payload.get("prompt_profiles") or [],
        key=lambda item: (
            str(item.get("profile_id") or ""),
            int(item.get("pinned_version") or 0),
        ),
    )
    return canonical_checksum(payload)


def workflow_semantic_checksum(candidate: dict[str, Any]) -> str:
    workflow = dict(candidate.get("draft", {}).get("workflow") or {})
    payload = {
        "id": workflow.get("id"),
        "version": workflow.get("version"),
        "nodes": sorted(
            [
                {
                    "id": node.get("id"),
                    "type": node.get("type"),
                    "data": node.get("data") or {},
                }
                for node in workflow.get("nodes") or []
            ],
            key=lambda item: str(item["id"]),
        ),
        "edges": sorted(
            [
                {
                    key: edge.get(key)
                    for key in (
                        "id",
                        "source",
                        "target",
                        "sourceHandle",
                        "targetHandle",
                    )
                    if edge.get(key) is not None
                }
                for edge in workflow.get("edges") or []
            ],
            key=lambda item: str(item["id"]),
        ),
        "prompt_profiles": sorted(
            candidate.get("draft", {}).get("prompt_profiles") or [],
            key=lambda item: (
                str(item.get("profile_id") or ""),
                int(item.get("pinned_version") or 0),
            ),
        ),
    }
    return canonical_checksum(payload)


def workflow_authoring_checksum(candidate: dict[str, Any]) -> str:
    """Checksum the complete candidate, including deterministic editor layout."""

    payload = deepcopy(candidate)
    draft = payload.get("draft")
    if isinstance(draft, dict):
        workflow = draft.get("workflow")
        if isinstance(workflow, dict):
            workflow["nodes"] = sorted(
                list(workflow.get("nodes") or []),
                key=lambda item: str(item.get("id") or ""),
            )
            workflow["edges"] = sorted(
                list(workflow.get("edges") or []),
                key=lambda item: str(item.get("id") or ""),
            )
        draft["prompt_profiles"] = sorted(
            list(draft.get("prompt_profiles") or []),
            key=lambda item: (
                str(item.get("profile_id") or ""),
                int(item.get("pinned_version") or 0),
            ),
        )
    return canonical_checksum(payload)


def _value_schema(value_type: str) -> WorkflowValueSchema:
    normalized = value_type if value_type in get_args(WorkflowValueType) else "any"
    return WorkflowValueSchema(type=normalized)


def _control_graph(
    refs: list[str],
    edges: list[GraphIntentControlEdgeV3],
) -> tuple[dict[str, set[str]], dict[str, set[str]], list[str], list[str]]:
    children = {ref: set() for ref in refs}
    parents = {ref: set() for ref in refs}
    indegree = {ref: 0 for ref in refs}
    for edge in edges:
        if edge.source_ref not in children or edge.target_ref not in children:
            continue
        if edge.target_ref not in children[edge.source_ref]:
            children[edge.source_ref].add(edge.target_ref)
            parents[edge.target_ref].add(edge.source_ref)
            indegree[edge.target_ref] += 1
    queue = deque(sorted(ref for ref, count in indegree.items() if count == 0))
    order: list[str] = []
    while queue:
        current = queue.popleft()
        order.append(current)
        for child in sorted(children[current]):
            indegree[child] -= 1
            if indegree[child] == 0:
                queue.append(child)
    sinks = sorted(ref for ref in refs if not children[ref])
    return children, parents, order, sinks


def _ancestors(
    refs: list[str], parents: dict[str, set[str]], order: list[str]
) -> dict[str, set[str]]:
    result = {ref: set() for ref in refs}
    for ref in order:
        for parent in parents[ref]:
            result[ref].add(parent)
            result[ref].update(result[parent])
    return result


def v2_to_graph_intent(
    blueprint: MetaPlannerTypedBlueprintV2,
) -> tuple[GraphIntentV3 | None, MetaPlannerIRCompatibility]:
    refs = [node.ref for node in blueprint.nodes]
    _, parents, order, _ = _control_graph(
        refs,
        [
            GraphIntentControlEdgeV3(
                source_ref=edge.source_ref,
                target_ref=edge.target_ref,
            )
            for edge in blueprint.control_edges
        ],
    )
    ancestors = _ancestors(refs, parents, order)
    producers: dict[str, list[tuple[str, str, str]]] = defaultdict(list)
    for node in blueprint.nodes:
        for output in node.outputs:
            producers[output.variable].append(
                (node.ref, output.port, output.value_type)
            )
    external = {
        "user_input": ("input", "user_input", "string"),
        "conversation_history": ("input", "conversation_history", "array"),
    }
    warnings: list[str] = []
    reserved_collisions = sorted(set(producers) & set(external))
    if reserved_collisions:
        warnings.append(
            "lossy_conversion: node outputs collide with reserved external "
            "variables: "
            + ", ".join(reserved_collisions)
            + "."
        )
    converted_nodes: list[GraphIntentNodeV3] = []
    for node in blueprint.nodes:
        converted_inputs: list[GraphIntentInputBindingV3] = []
        for binding in node.inputs:
            candidates = producers.get(binding.variable, [])
            if binding.variable in external:
                source_ref, source_port, source_type = external[binding.variable]
            elif len(candidates) == 1 and candidates[0][0] in ancestors.get(node.ref, set()):
                source_ref, source_port, source_type = candidates[0]
            else:
                reason = "ambiguous" if len(candidates) > 1 else "unreachable"
                warnings.append(
                    "lossy_conversion: input variable "
                    f"{binding.variable} for {node.ref} has {reason} provenance."
                )
                continue
            converted_inputs.append(
                GraphIntentInputBindingV3(
                    port="task",
                    variable=binding.variable,
                    source_ref=source_ref,
                    source_port=source_port,
                    value_schema=_value_schema(binding.value_type or source_type),
                )
            )
        converted_nodes.append(
            GraphIntentNodeV3(
                ref=node.ref,
                kind=node.kind,
                title=node.title,
                description=node.description,
                task_ids=node.task_ids,
                inputs=converted_inputs,
                outputs=[
                    GraphIntentOutputBindingV3(
                        port=item.port,
                        variable=item.variable,
                        value_schema=_value_schema(item.value_type),
                    )
                    for item in node.outputs
                ],
                resource_ref=node.resource_ref,
                config=node.config,
            )
        )
    compatibility = MetaPlannerIRCompatibility(
        source_version=2,
        upgraded=not warnings,
        lossy=bool(warnings),
        warnings=warnings,
    )
    if warnings:
        return None, compatibility
    return (
        GraphIntentV3(
            name=blueprint.name,
            description=blueprint.description,
            tags=blueprint.tags,
            starters=blueprint.starters,
            nodes=converted_nodes,
            control_edges=[
                GraphIntentControlEdgeV3(
                    source_ref=edge.source_ref,
                    target_ref=edge.target_ref,
                )
                for edge in blueprint.control_edges
            ],
            resources=blueprint.resources,
            middleware=blueprint.middleware,
            prompt_profile_ids=blueprint.prompt_profile_ids,
            final_output=GraphIntentFinalOutputV3(
                sources=[
                    GraphIntentFinalOutputSourceV3(
                        node_ref=blueprint.final_output.node_ref,
                        port="result",
                    )
                ],
            ),
        ),
        compatibility,
    )


def _graph_intent_inputs_to_v2(
    node: GraphIntentNodeV3,
) -> list[MetaPlannerIRInputBinding]:
    totals: dict[str, int] = defaultdict(int)
    for item in node.inputs:
        totals[item.port] += 1
    seen: dict[str, int] = defaultdict(int)
    converted: list[MetaPlannerIRInputBinding] = []
    for item in node.inputs:
        seen[item.port] += 1
        legacy_port = (
            f"{item.port}_{seen[item.port]}"
            if totals[item.port] > 1
            else item.port
        )
        converted.append(
            MetaPlannerIRInputBinding(
                port=legacy_port,
                variable=item.variable,
                value_type=item.value_schema.type,
            )
        )
    return converted


def graph_intent_to_v2(intent: GraphIntentV3) -> MetaPlannerTypedBlueprintV2:
    if len(intent.final_output.sources) != 1 or any(
        edge.outcome_ref != "success" for edge in intent.control_edges
    ):
        raise ValueError(
            "Graph Intent uses control-flow semantics that cannot be represented in V2."
        )
    final_source = intent.final_output.sources[0]
    final_node = next(
        (node for node in intent.nodes if node.ref == final_source.node_ref), None
    )
    if final_node is None:
        raise ValueError("Graph Intent final output references an unknown node.")
    final_binding = next(
        (item for item in final_node.outputs if item.port == final_source.port), None
    )
    if final_binding is None:
        raise ValueError("Graph Intent final output references an unknown port.")
    return MetaPlannerTypedBlueprintV2(
        name=intent.name,
        description=intent.description,
        tags=intent.tags,
        starters=intent.starters,
        nodes=[
            MetaPlannerIRNode(
                ref=node.ref,
                kind=node.kind,
                title=node.title,
                description=node.description,
                task_ids=node.task_ids,
                inputs=_graph_intent_inputs_to_v2(node),
                outputs=[
                    MetaPlannerIROutputBinding(
                        port=item.port,
                        variable=item.variable,
                        value_type=item.value_schema.type,
                    )
                    for item in node.outputs
                ],
                resource_ref=node.resource_ref,
                config=node.config,
            )
            for node in intent.nodes
        ],
        control_edges=[
            MetaPlannerIRControlEdge(
                source_ref=edge.source_ref,
                target_ref=edge.target_ref,
            )
            for edge in intent.control_edges
        ],
        resources=intent.resources,
        middleware=intent.middleware,
        prompt_profile_ids=intent.prompt_profile_ids,
        final_output=MetaPlannerIRFinalOutput(
            node_ref=final_source.node_ref,
            variable=final_binding.variable,
        ),
    )


def _schemas_compatible(
    source: WorkflowValueSchema, target: WorkflowValueSchema
) -> bool:
    def variants(schema: WorkflowValueSchema) -> list[WorkflowValueSchema]:
        resolved = (
            list(schema.any_of)
            if schema.any_of
            else [schema.model_copy(update={"nullable": False, "any_of": ()})]
        )
        if schema.nullable:
            resolved.append(WorkflowValueSchema(type="null"))
        return resolved

    if source.any_of or source.nullable or target.any_of or target.nullable:
        return all(
            any(_schemas_compatible(item, accepted) for accepted in variants(target))
            for item in variants(source)
        )

    if target.type == "any":
        return True
    if source.type == "any":
        return False
    if source.type == "null" or target.type == "null":
        return source.type == target.type
    if source.type == "integer" and target.type == "number":
        return True
    if source.type != target.type:
        return False
    if source.type == "array":
        if target.items is None:
            return True
        if source.items is None:
            return False
        return _schemas_compatible(source.items, target.items)
    if source.type == "object":
        source_required = set(source.required)
        target_required = set(target.required)
        if not target_required.issubset(source_required):
            return False
        for name, target_property in target.properties.items():
            source_property = source.properties.get(name)
            if source_property is None:
                if name in target_required:
                    return False
                continue
            if not _schemas_compatible(source_property, target_property):
                return False
    return True


def _resolved_node(
    *,
    ref: str,
    node_id: str,
    kind: str,
    role: str,
    title: str,
    description: str = "",
    task_ids: list[str] | None = None,
    config: dict[str, Any] | None = None,
    execution_version: int | None = None,
    resource_snapshot: ResolvedNodeResourceSnapshotV3 | None = None,
) -> ResolvedGraphNodeV3:
    contract = workflow_node_contract_registry.require(kind)
    execution_data = (
        {"contractVersion": execution_version}
        if execution_version is not None
        else config
    )
    return ResolvedGraphNodeV3(
        ref=ref,
        node_id=node_id,
        kind=kind,
        role=role,
        title=title,
        description=description,
        task_ids=list(task_ids or []),
        config=dict(config or {}),
        ports=[ResolvedGraphPortV3.model_validate(port.model_dump(mode="json")) for port in contract.ports],
        contract_version=NODE_CONTRACT_VERSION,
        contract_checksum=contract.checksum,
        compiler_checksum=contract.compiler_checksum,
        execution=contract.effective_execution(execution_data).model_dump(mode="json"),
        resource_contracts=[item.model_dump(mode="json") for item in contract.resources],
        resource_snapshot=resource_snapshot,
    )


def _resolve_immutable_resource_version(
    resource: dict[str, Any],
    *,
    expected_version: int | None,
    label: str,
) -> tuple[int, str]:
    """Resolve an exact immutable version independently from the latest pointer."""

    latest = resource.get("published_version")
    if not latest:
        raise ValueError(f"{label} has no published version.")
    target = int(expected_version or latest)
    available = list((resource.get("metadata") or {}).get("available_versions") or [])
    if available:
        match = next(
            (
                item
                for item in available
                if isinstance(item, dict) and int(item.get("version") or 0) == target
            ),
            None,
        )
        if match is None:
            raise ValueError(f"{label} pinned version {target} is unavailable.")
        checksum = str(match.get("checksum") or "").strip()
        return target, checksum or canonical_checksum(
            {"id": resource.get("id"), "version": target}
        )
    if target != int(latest):
        raise ValueError(
            f"{label} drifted from pinned version {target} to {int(latest)}."
        )
    return target, canonical_checksum(resource)


def _table_field_schema(field: dict[str, Any]) -> WorkflowValueSchema:
    data_type = str(field.get("type") or "")
    value_type = {
        "string": "string",
        "integer": "integer",
        "number": "number",
        "boolean": "boolean",
        "datetime": "string",
        "json": "any",
    }.get(data_type)
    if value_type is None:
        raise ValueError(f"Agent Table field has unsupported type {data_type}.")
    return WorkflowValueSchema(
        type=value_type,
        nullable=not bool(field.get("required")),
    )


def resolve_node_resource_snapshot(
    node: GraphIntentNodeV3,
    snapshot: MetaPlannerCapabilitySnapshot,
    *,
    pinned: dict[str, Any] | None = None,
) -> ResolvedNodeResourceSnapshotV3 | None:
    from .node_adapters import get_planner_node_adapter

    adapter = get_planner_node_adapter(node.kind)
    if adapter is None:
        return None
    if adapter.resource_kind is None:
        if node.resource_ref is not None:
            raise ValueError(
                f"Node kind {node.kind} cannot carry a node resource reference."
            )
        return None
    if node.resource_ref is None:
        raise ValueError(f"Node kind {node.kind} requires a resource reference.")
    resource_id = node.resource_ref.resource_id
    if adapter.resource_kind == "knowledge_base":
        resource = next(
            (
                item
                for item in snapshot.knowledge_bases
                if str(item.get("id") or "") == resource_id
            ),
            None,
        )
        if resource is None:
            raise ValueError(f"Knowledge base {resource_id} is unavailable.")
        observed = str(
            (resource.get("metadata") or {}).get("active_version_id") or ""
        ).strip()
        if not observed:
            raise ValueError(
                f"Knowledge base {resource_id} has no active index version."
            )
        warnings: list[str] = []
        previous = str((pinned or {}).get("observed_version_id") or "").strip()
        if previous and previous != observed:
            warnings.append(
                f"Knowledge base {resource_id} active index changed from "
                f"{previous} to {observed}."
            )
        checksum = canonical_checksum(
            {
                "kind": "knowledge_base",
                "resource_id": resource_id,
                "version_policy": "active",
                "observed_version_id": observed,
            }
        )
        return ResolvedNodeResourceSnapshotV3(
            kind="knowledge_base",
            resource_id=resource_id,
            version_policy="active",
            observed_version_id=observed,
            snapshot_checksum=checksum,
            warnings=warnings,
        )
    if adapter.resource_kind != "data_table":
        raise ValueError(
            f"Node kind {node.kind} has unsupported resource kind "
            f"{adapter.resource_kind}."
        )
    resource = next(
        (
            item
            for item in snapshot.data_tables
            if str(item.get("id") or "") == resource_id
        ),
        None,
    )
    if resource is None:
        raise ValueError(f"Agent Table {resource_id} is unavailable.")
    expected_version = int(
        (pinned or {}).get("pinned_schema_version")
        or resource.get("active_schema_version")
        or 0
    )
    from .write_contract import WRITE_KINDS
    if node.kind in WRITE_KINDS and (resource.get("status") == "archived" or expected_version != int(resource.get("active_schema_version") or 0)):
        raise ValueError("受控写入需要当前活动 Schema，归档或 Schema 漂移时禁止编译。")
    versions = list(resource.get("schema_versions") or [])
    version = next(
        (
            item
            for item in versions
            if isinstance(item, dict)
            and int(item.get("version") or 0) == expected_version
        ),
        None,
    )
    if version is None and int(resource.get("active_schema_version") or 0) == expected_version:
        version = {
            "version": expected_version,
            "checksum": resource.get("schema_checksum"),
            "fields": resource.get("fields"),
        }
    if version is None:
        raise ValueError(
            f"Agent Table {resource_id} pinned SchemaVersion "
            f"{expected_version} is unavailable."
        )
    schema_checksum = str(version.get("checksum") or "").strip()
    expected_checksum = str((pinned or {}).get("schema_checksum") or "").strip()
    if not schema_checksum or (
        expected_checksum and expected_checksum != schema_checksum
    ):
        raise ValueError(
            f"Agent Table {resource_id} SchemaVersion checksum does not match."
        )
    fields: dict[str, WorkflowValueSchema] = {
        "record_id": WorkflowValueSchema(type="string"),
        "created_at": WorkflowValueSchema(type="number"),
        "updated_at": WorkflowValueSchema(type="number"),
        "revision": WorkflowValueSchema(type="integer"),
    }
    required_fields = ["record_id", "created_at", "updated_at", "revision"]
    for field in list(version.get("fields") or []):
        if not isinstance(field, dict):
            continue
        name = str(field.get("name") or "").strip()
        if not name or name in fields:
            raise ValueError(
                f"Agent Table {resource_id} has an invalid field schema."
            )
        fields[name] = _table_field_schema(field)
        if bool(field.get("required")):
            required_fields.append(name)
    snapshot_payload = {
        "kind": "data_table",
        "resource_id": resource_id,
        "version_policy": "pinned",
        "pinned_schema_version": expected_version,
        "schema_checksum": schema_checksum,
        "fields": {
            name: schema.model_dump(mode="json")
            for name, schema in sorted(fields.items())
        },
    }
    resolved = ResolvedNodeResourceSnapshotV3(
        **snapshot_payload,
        required_fields=tuple(required_fields),
        snapshot_checksum=canonical_checksum(snapshot_payload),
    )
    expected_snapshot = str((pinned or {}).get("snapshot_checksum") or "").strip()
    if expected_snapshot and expected_snapshot != resolved.snapshot_checksum:
        raise ValueError(
            f"Agent Table {resource_id} fixed resource snapshot has drifted."
        )
    return resolved


def resolve_graph_intent(
    intent: GraphIntentV3,
    snapshot: MetaPlannerCapabilitySnapshot,
    *,
    default_agent_model_id: str | None = None,
    vision_model_id: str | None = None,
    data_table_write_grants: list[Any] | None = None,
) -> ResolvedGraphIRV3:
    from .vision_contract import ATTACHMENT_INPUT_PORT, VISION_ATTACHMENT_CONTRACT, resolve_planner_vision_model, vision_result_is_consumed
    from .write_contract import DataTableWriteGrant, WRITE_KINDS, resolve_write_grant, validate_write_graph

    write_grants = [DataTableWriteGrant.model_validate(item) for item in (data_table_write_grants or [])]
    if len({grant.table_id for grant in write_grants}) != len(write_grants):
        raise ValueError("同一数据表不能有重复写入授权。")

    vision_nodes = [node for node in intent.nodes if node.kind == "vision_understanding"]
    vision_binding = None
    if vision_nodes:
        vision_binding = resolve_planner_vision_model(
            vision_model_id or (intent._pinned_vision_model or {}).get("model_id"),
            snapshot.vision_models, pinned=intent._pinned_vision_model,
        )
        for vision_node in vision_nodes:
            if len(vision_node.inputs) != 1 or any(
                item.port != "asset_id" or item.source_ref != "input"
                or item.source_port != ATTACHMENT_INPUT_PORT or item.variable != ATTACHMENT_INPUT_PORT
                for item in vision_node.inputs
            ):
                raise ValueError("视觉节点只能直接消费编译器管理的单附件端口。")
            if not vision_result_is_consumed(vision_node.ref, intent.nodes):
                raise ValueError("视觉结果必须由下游工作流智能体实际消费。")
    refs = [node.ref for node in intent.nodes]
    if len(refs) != len(set(refs)):
        raise ValueError("Graph IR node refs must be unique.")
    compiled_ids = [f"node_{_safe_identifier(ref, 'node')}" for ref in refs]
    if len(compiled_ids) != len(set(compiled_ids)):
        raise ValueError(
            "Graph IR node refs collide after identifier normalization."
        )
    snapshot_nodes = {
        str(item.get("kind") or ""): item for item in snapshot.nodes
    }
    available_models = {
        str(item.get("id") or "")
        for item in snapshot.models
        if item.get("safe") is True and item.get("id")
    }
    if default_agent_model_id:
        available_models.add(default_agent_model_id)
    try:
        from .node_adapters import (
            get_planner_node_adapter,
            planner_capability_metadata,
        )
    except ImportError:  # pragma: no cover - package fallback
        from meta_agent.node_adapters import (  # type: ignore
            get_planner_node_adapter,
            planner_capability_metadata,
        )
    for node in intent.nodes:
        projection = snapshot_nodes.get(node.kind)
        current = planner_capability_metadata(node.kind)
        planner = dict((projection or {}).get("planner") or {})
        if (
            projection is None
            or current is None
            or current.get("support") != "full"
            or not planner.get("compilable")
            or any(
                planner.get(field) != current.get(field)
                for field in (
                    "ir_version",
                    "contract_version",
                    "contract_checksum",
                    "compiler_checksum",
                    "adapter_checksum",
                )
            )
        ):
            raise ValueError(
                f"Node kind {node.kind} is not an authoritative Planner capability."
            )
        if get_planner_node_adapter(node.kind) is None:
            raise ValueError(f"Node kind {node.kind} has no Planner adapter.")
    known_refs = set(refs)
    edge_keys: set[tuple[str, str, str]] = set()
    for edge in intent.control_edges:
        if edge.source_ref not in known_refs or edge.target_ref not in known_refs:
            raise ValueError("Graph IR control edge references an unknown node.")
        key = (edge.source_ref, edge.outcome_ref, edge.target_ref)
        if edge.source_ref == edge.target_ref or key in edge_keys:
            raise ValueError("Graph IR control edges must be unique and non-reflexive.")
        edge_keys.add(key)
    _, parents, order, _sinks = _control_graph(refs, intent.control_edges)
    if len(order) != len(refs):
        raise ValueError("Graph IR control edges must form an acyclic graph.")
    ancestors = _ancestors(refs, parents, order)

    nodes: list[ResolvedGraphNodeV3] = [
        _resolved_node(
            ref="input",
            node_id="input",
            kind="input",
            role="input",
            title="对话输入",
            config={
                "variableName": "user_input",
                "historyVariable": "conversation_history",
            },
        )
    ]
    resolved_by_ref = {"input": nodes[0]}
    if vision_nodes:
        attachment_port = ResolvedGraphPortV3(
            name=ATTACHMENT_INPUT_PORT, direction="output",
            value_schema=WorkflowValueSchema(type="string"),
            required=True, cardinality="one", binding="variable",
        )
        nodes[0] = nodes[0].model_copy(update={
            "ports": [*nodes[0].ports, attachment_port],
            "config": {**nodes[0].config, "plannerAttachmentInputV1": dict(VISION_ATTACHMENT_CONTRACT)},
        })
        resolved_by_ref["input"] = nodes[0]
    declared_outputs: dict[tuple[str, str], tuple[str, WorkflowValueSchema]] = {
        ("input", "user_input"): (
            "user_input",
            WorkflowValueSchema(type="string"),
        ),
        ("input", "conversation_history"): (
            "conversation_history",
            WorkflowValueSchema(
                type="array", items=WorkflowValueSchema(type="object")
            ),
        ),
    }
    producer_by_variable: dict[str, str] = {
        "user_input": "input",
        "conversation_history": "input",
    }
    if vision_nodes:
        declared_outputs[("input", ATTACHMENT_INPUT_PORT)] = (
            ATTACHMENT_INPUT_PORT, WorkflowValueSchema(type="string")
        )
        producer_by_variable[ATTACHMENT_INPUT_PORT] = "input"
    for node in intent.nodes:
        resolved_config = dict(node.config)
        if (
            node.kind == "workflow_agent"
            and not resolved_config.get("model_id")
            and default_agent_model_id
        ):
            resolved_config["model_id"] = default_agent_model_id
        adapter = get_planner_node_adapter(node.kind)
        assert adapter is not None
        effective_node = node.model_copy(update={"config": resolved_config})
        parsed_config = adapter.validate_intent_node(effective_node)
        resolved_config = parsed_config.model_dump(mode="json")
        resource_snapshot = resolve_node_resource_snapshot(
            effective_node,
            snapshot,
            pinned=intent._pinned_node_resources.get(
                (
                    effective_node.ref,
                    (
                        effective_node.resource_ref.resource_id
                        if effective_node.resource_ref is not None
                        else ""
                    ),
                )
            ),
        )
        resource_payload = (
            resource_snapshot.model_dump(mode="json")
            if resource_snapshot is not None
            else None
        )
        adapter.validate_resolved_resource(
            effective_node,
            parsed_config,
            resource_payload,
        )
        contract = workflow_node_contract_registry.require(node.kind)
        if len(node.task_ids) != len(set(node.task_ids)):
            raise ValueError(f"Node {node.ref} task IDs must be unique.")
        if contract.planner.task_binding == "required" and not node.task_ids:
            raise ValueError(f"Node {node.ref} must cover at least one plan task.")
        if contract.planner.task_binding == "forbidden" and node.task_ids:
            raise ValueError(f"Node {node.ref} cannot cover plan tasks.")
        model_id = str(resolved_config.get("model_id") or "")
        if model_id and model_id not in available_models:
            raise ValueError(
                f"Agent model {model_id} is unavailable in the Capability Snapshot."
            )
        declared_inputs = {binding.variable for binding in node.inputs}
        referenced = adapter.referenced_input_variables(parsed_config)
        missing_bindings = sorted(referenced - declared_inputs)
        if missing_bindings:
            raise ValueError(
                f"Node {node.ref} template variables need explicit data bindings: "
                + ", ".join(missing_bindings)
            )
        resolved = _resolved_node(
            ref=node.ref,
            node_id=f"node_{_safe_identifier(node.ref, 'node')}",
            kind=node.kind,
            role="executable",
            title=node.title,
            description=node.description,
            task_ids=node.task_ids,
            config=resolved_config,
            execution_version=(
                2
                if node.kind in {
                    "json_serialize",
                    "json_deserialize",
                    "knowledge_retrieval",
                    "vision_understanding",
                    "data_table_insert",
                    "data_table_update",
                    "data_table_delete",
                }
                else None
            ),
            resource_snapshot=resource_snapshot,
        )
        if node.kind == "vision_understanding":
            resolved = resolved.model_copy(update={"vision_model_snapshot": vision_binding})
        if node.kind in WRITE_KINDS:
            resolved = resolved.model_copy(update={"write_grant": resolve_write_grant(effective_node, write_grants)})
        contract_outputs = {
            port.name: port for port in resolved.ports if port.direction == "output"
        }
        for output in node.outputs:
            contract_port = contract_outputs.get(output.port)
            if contract_port is None:
                raise ValueError(
                    f"Node {node.ref} declares unknown output port {output.port}."
                )
            authoritative_schema = adapter.authoritative_output_schema(
                output.port,
                parsed_config,
                resource_payload,
            )
            schema_matches = canonical_checksum(
                output.value_schema.model_dump(mode="json")
            ) == canonical_checksum(authoritative_schema.model_dump(mode="json"))
            if not schema_matches and adapter.resource_kind is None:
                raise ValueError(
                    f"Node {node.ref} output {output.port} does not match its "
                    "authoritative Adapter type."
                )
            key = (node.ref, output.port)
            if key in declared_outputs:
                raise ValueError(f"Node {node.ref} output port {output.port} is duplicated.")
            previous_producer = producer_by_variable.get(output.variable)
            if previous_producer is not None:
                raise ValueError(
                    f"Variable {output.variable} is produced by multiple nodes."
                )
            producer_by_variable[output.variable] = node.ref
            declared_outputs[key] = (output.variable, authoritative_schema)
            resolved = resolved.model_copy(
                update={
                    "ports": [
                        port.model_copy(update={"value_schema": authoritative_schema})
                        if port.direction == "output" and port.name == output.port
                        else port
                        for port in resolved.ports
                    ]
                }
            )
        nodes.append(resolved)
        resolved_by_ref[node.ref] = resolved

    edges: list[ResolvedGraphEdgeV3] = []
    roots = sorted(ref for ref in refs if not parents[ref])
    for target_ref in roots:
        edges.append(
            ResolvedGraphEdgeV3(
                ref=_stable_ref("control", "input", target_ref),
                mode="control",
                source=ResolvedGraphEndpointV3(node_ref="input", node_id="input"),
                target=ResolvedGraphEndpointV3(
                    node_ref=target_ref,
                    node_id=resolved_by_ref[target_ref].node_id,
                ),
                outcome_ref="success",
                join="all",
            )
        )
    for edge in intent.control_edges:
        edges.append(
            ResolvedGraphEdgeV3(
                ref=_stable_ref(
                    "control", edge.source_ref, edge.outcome_ref, edge.target_ref
                ),
                mode="control",
                source=ResolvedGraphEndpointV3(
                    node_ref=edge.source_ref,
                    node_id=resolved_by_ref[edge.source_ref].node_id,
                ),
                target=ResolvedGraphEndpointV3(
                    node_ref=edge.target_ref,
                    node_id=resolved_by_ref[edge.target_ref].node_id,
                ),
                outcome_ref=edge.outcome_ref,
                join="all",
            )
        )

    input_type_issues: list[GraphInputTypeIssue] = []
    for node_index, node in enumerate(intent.nodes):
        target_ports = {
            port.name: port
            for port in resolved_by_ref[node.ref].ports
            if port.direction == "input"
        }
        counts: dict[str, int] = defaultdict(int)
        for input_index, binding in enumerate(node.inputs):
            if binding.source_ref == "input" and binding.source_port == ATTACHMENT_INPUT_PORT and node.kind != "vision_understanding":
                raise ValueError("附件资产标识不得作为普通文本或纯节点输入。")
            target_port = target_ports.get(binding.port)
            if target_port is None:
                target_port = next(
                    (
                        port
                        for name, port in target_ports.items()
                        if binding.port.startswith(f"{name}_")
                    ),
                    None,
                )
            if target_port is None:
                raise ValueError(
                    f"Node {node.ref} declares unknown input port {binding.port}."
                )
            counts[target_port.name] += 1
            if (
                counts[target_port.name] > 1
                and target_port.cardinality != "many"
            ):
                raise ValueError(
                    f"Node {node.ref} input port {binding.port} exceeds cardinality."
                )
            source = declared_outputs.get((binding.source_ref, binding.source_port))
            identity_issue = graph_source_identity_issue(node_index, input_index, node.ref, binding,
                [source[0]] if source else [], source_exists=binding.source_ref in resolved_by_ref)
            if identity_issue:
                raise ValueError(identity_issue["message"])
            assert source is not None
            source_variable, source_schema = source
            if binding.source_ref != "input" and binding.source_ref not in ancestors[node.ref]:
                raise ValueError(
                    f"Node {node.ref} input {binding.variable} is not control-reachable."
                )
            type_issue = graph_input_type_issue(
                node_index, input_index, node.ref, binding, source_schema, target_port.value_schema,
                source_is_resource=resolved_by_ref[binding.source_ref].resource_snapshot is not None,
            )
            if type_issue is not None:
                input_type_issues.append(type_issue)
                continue
            edges.append(
                ResolvedGraphEdgeV3(
                    ref=_stable_ref(
                        "data",
                        binding.source_ref,
                        binding.source_port,
                        node.ref,
                        binding.port,
                        binding.variable,
                    ),
                    mode="data",
                    source=ResolvedGraphEndpointV3(
                        node_ref=binding.source_ref,
                        node_id=resolved_by_ref[binding.source_ref].node_id,
                        port=binding.source_port,
                    ),
                    target=ResolvedGraphEndpointV3(
                        node_ref=node.ref,
                        node_id=resolved_by_ref[node.ref].node_id,
                        port=binding.port,
                    ),
                    variable=binding.variable,
                    value_schema=graph_input_value_schema(
                        binding, source_schema,
                        source_is_resource=resolved_by_ref[binding.source_ref].resource_snapshot is not None,
                    ),
                )
            )
        missing_required = sorted(
            port.name
            for port in target_ports.values()
            if port.required and not counts[port.name]
        )
        if missing_required:
            raise ValueError(
                f"Node {node.ref} is missing required input ports: "
                + ", ".join(missing_required)
            )

    if input_type_issues:
        raise GraphInputTypeError(input_type_issues)

    resources = {
        "external_xpert": {item["id"]: item for item in snapshot.external_xperts},
        "knowledge_base": {item["id"]: item for item in snapshot.knowledge_bases},
        "toolset_resource": {item["id"]: item for item in snapshot.toolsets},
        "plugin_resource": {item["id"]: item for item in snapshot.plugins},
    }
    seen_resources: set[tuple[str, str, str]] = set()
    seen_external_tools: set[tuple[str, str]] = set()
    for binding in intent.resources:
        target = resolved_by_ref.get(binding.target_ref)
        if target is None:
            raise ValueError(f"Resource {binding.resource_id} targets an unknown node.")
        if target.kind != "workflow_agent" or target.role != "executable":
            raise ValueError(
                f"Resource {binding.resource_id} must target a workflow_agent."
            )
        resource_key = (binding.kind, binding.resource_id, binding.target_ref)
        if resource_key in seen_resources:
            raise ValueError("Graph IR cannot bind a duplicate resource.")
        seen_resources.add(resource_key)
        resource = resources[binding.kind].get(binding.resource_id)
        if resource is None:
            raise ValueError(f"Resource {binding.resource_id} is unavailable.")
        ref = _stable_ref("resource", binding.kind, binding.resource_id, binding.target_ref)
        contract = workflow_node_contract_registry.require(binding.kind)
        config: dict[str, Any] = {
            "resource_id": binding.resource_id,
            "version_policy": "active" if binding.kind == "knowledge_base" else "pinned",
        }
        if binding.kind == "knowledge_base":
            config["observed_active_version_id"] = (resource.get("metadata") or {}).get(
                "active_version_id"
            )
            config["top_k"] = binding.top_k
            config["score_threshold"] = binding.score_threshold
        else:
            expected_version = intent._pinned_resource_versions.get(
                (binding.kind, binding.resource_id, binding.target_ref)
            )
            version, version_checksum = _resolve_immutable_resource_version(
                resource,
                expected_version=expected_version,
                label=f"Resource {binding.resource_id}",
            )
            config["pinned_version"] = version
        if binding.kind == "external_xpert":
            tool_name = _safe_identifier(
                binding.tool_name or f"xpert_{binding.resource_id[:12]}",
                "external_xpert",
            )
            tool_key = (binding.target_ref, tool_name)
            if tool_key in seen_external_tools:
                raise ValueError(
                    f"External Xpert tool name {tool_name} is duplicated for "
                    f"node {binding.target_ref}."
                )
            seen_external_tools.add(tool_key)
            config["tool_name"] = tool_name
        config["resource_checksum"] = (
            version_checksum
            if binding.kind != "knowledge_base"
            else canonical_checksum(resource)
        )
        resolved_resource = _resolved_node(
            ref=ref,
            node_id=ref,
            kind=binding.kind,
            role="resource",
            title=str(resource.get("name") or binding.kind),
            description=binding.description or str(resource.get("description") or ""),
            config=config,
        )
        nodes.append(resolved_resource)
        resolved_by_ref[ref] = resolved_resource
        source_handle = contract.edge.allowed_source_handles[0]
        target_handle = contract.edge.allowed_target_handles[0]
        edges.append(
            ResolvedGraphEdgeV3(
                ref=_stable_ref("binding", ref, binding.target_ref),
                mode="binding",
                source=ResolvedGraphEndpointV3(
                    node_ref=ref, node_id=ref, handle=source_handle
                ),
                target=ResolvedGraphEndpointV3(
                    node_ref=binding.target_ref,
                    node_id=resolved_by_ref[binding.target_ref].node_id,
                    handle=target_handle,
                ),
            )
        )

    middleware_lookup = {item["id"]: item for item in snapshot.middleware}
    seen_middleware: set[tuple[str, str]] = set()
    for binding in sorted(
        intent.middleware,
        key=lambda item: (item.priority, item.middleware_id, item.target_ref),
    ):
        key = (binding.target_ref, binding.middleware_id)
        if key in seen_middleware:
            raise ValueError("Graph IR cannot bind duplicate middleware.")
        seen_middleware.add(key)
        middleware = middleware_lookup.get(binding.middleware_id)
        target = resolved_by_ref.get(binding.target_ref)
        if middleware is None or target is None:
            raise ValueError(f"Middleware {binding.middleware_id} is unavailable.")
        if target.kind != "workflow_agent" or target.role != "executable":
            raise ValueError(
                f"Middleware {binding.middleware_id} must target a workflow_agent."
            )
        defaults = resolve_middleware_config(middleware, binding.config)
        ref = _stable_ref("middleware", binding.middleware_id, binding.target_ref)
        resolved_middleware = _resolved_node(
            ref=ref,
            node_id=ref,
            kind="runtime_middleware",
            role="metadata",
            title=str(middleware.get("title") or binding.middleware_id),
            description=str(middleware.get("description") or ""),
            config={
                "middleware_id": binding.middleware_id,
                "priority": binding.priority,
                "config": defaults,
                "config_version": middleware.get("config_version"),
                "definition_checksum": canonical_checksum(middleware),
            },
        )
        nodes.append(resolved_middleware)
        resolved_by_ref[ref] = resolved_middleware
        edges.append(
            ResolvedGraphEdgeV3(
                ref=_stable_ref("metadata", ref, binding.target_ref),
                mode="metadata",
                source=ResolvedGraphEndpointV3(
                    node_ref=ref,
                    node_id=ref,
                    handle="middleware-binding",
                ),
                target=ResolvedGraphEndpointV3(
                    node_ref=binding.target_ref,
                    node_id=resolved_by_ref[binding.target_ref].node_id,
                    handle="middleware",
                ),
            )
        )

    final_issues = graph_final_source_issues(intent.nodes, intent.final_output)
    if final_issues:
        raise ValueError(final_issues[0]["message"])
    final_sources: list[tuple[GraphIntentFinalOutputSourceV3, str, WorkflowValueSchema]] = []
    for source in intent.final_output.sources:
        final_source = declared_outputs.get((source.node_ref, source.port))
        if final_source is None:
            raise ValueError("Graph IR final output does not match its source port.")
        final_sources.append((source, final_source[0], final_source[1]))
    output_sources = [
        {
            "sourceRef": source.node_ref,
            "sourcePort": source.port,
            "variable": variable,
        }
        for source, variable, _schema in final_sources
    ]
    output_node = _resolved_node(
        ref="output",
        node_id="output",
        kind="output",
        role="output",
        title="最终回答",
        config={
            "contractVersion": 2,
            "selectionPolicy": "exactly_one_arrived",
            "outputSources": output_sources,
        },
    )
    nodes.append(output_node)
    resolved_by_ref["output"] = output_node
    for source, variable, schema in final_sources:
        edges.append(
            ResolvedGraphEdgeV3(
                ref=_stable_ref("control", source.node_ref, "success", "output"),
                mode="control",
                source=ResolvedGraphEndpointV3(
                    node_ref=source.node_ref,
                    node_id=resolved_by_ref[source.node_ref].node_id,
                ),
                target=ResolvedGraphEndpointV3(node_ref="output", node_id="output"),
                outcome_ref="success",
                join="all",
            )
        )
        edges.append(
            ResolvedGraphEdgeV3(
                ref=_stable_ref(
                    "data",
                    source.node_ref,
                    source.port,
                    "output",
                    "result",
                    variable,
                ),
                mode="data",
                source=ResolvedGraphEndpointV3(
                    node_ref=source.node_ref,
                    node_id=resolved_by_ref[source.node_ref].node_id,
                    port=source.port,
                ),
                target=ResolvedGraphEndpointV3(
                    node_ref="output", node_id="output", port="result"
                ),
                variable=variable,
                value_schema=schema,
            )
        )

    prompt_lookup = {item["id"]: item for item in snapshot.prompt_profiles}
    prompt_profiles: list[ResolvedPromptProfileV3] = []
    if len(intent.prompt_profile_ids) != len(set(intent.prompt_profile_ids)):
        raise ValueError("Graph IR cannot bind duplicate Prompt Profiles.")
    for profile_id in dict.fromkeys(intent.prompt_profile_ids):
        resource = prompt_lookup.get(profile_id)
        if resource is None or not resource.get("published_version"):
            raise ValueError(f"Prompt Profile {profile_id} is unavailable.")
        expected_version = intent._pinned_prompt_profile_versions.get(profile_id)
        version, version_checksum = _resolve_immutable_resource_version(
            resource,
            expected_version=expected_version,
            label=f"Prompt Profile {profile_id}",
        )
        prompt_profiles.append(
            ResolvedPromptProfileV3(
                profile_id=profile_id,
                pinned_version=version,
                checksum=version_checksum,
            )
        )

    from .control_flow import analyze_control_flow

    control_flow_report = analyze_control_flow(
        intent, output_schemas={key: schema for key, (_variable, schema) in declared_outputs.items()},
    )
    validate_write_graph(intent, resolved_by_ref, declared_outputs, ancestors, control_flow_report["scenarios"], _schemas_compatible)
    graph = ResolvedGraphIRV3(
        name=intent.name,
        description=intent.description,
        tags=list(dict.fromkeys(intent.tags)),
        starters=list(dict.fromkeys(intent.starters)),
        nodes=sorted(nodes, key=lambda item: item.ref),
        edges=sorted(edges, key=lambda item: item.ref),
        prompt_profiles=prompt_profiles,
        final_output=intent.final_output,
        control_flow_report=control_flow_report,
        terminal_count=len(intent.final_output.sources),
        contract_version=NODE_CONTRACT_VERSION,
        capability_snapshot_version=snapshot.version,
        capability_snapshot_hash=snapshot.snapshot_hash,
    )
    return graph.model_copy(update={"graph_checksum": graph_ir_checksum(graph)})


def annotate_candidate_with_graph_ir(
    candidate: dict[str, Any],
    intent: GraphIntentV3,
    graph_ir: ResolvedGraphIRV3,
) -> None:
    workflow = candidate.get("draft", {}).get("workflow") or {}
    resolved_by_id = {node.node_id: node for node in graph_ir.nodes}
    intent_by_ref = {node.ref: node for node in intent.nodes}
    resolved_inputs = {
        (edge.target.node_ref, edge.target.port, edge.source.node_ref, edge.source.port, edge.variable): edge.value_schema
        for edge in graph_ir.edges if edge.mode == "data"
    }
    for node in workflow.get("nodes") or []:
        resolved = resolved_by_id.get(str(node.get("id") or ""))
        if resolved is None:
            continue
        data = node.setdefault("data", {})
        data["plannerIRVersion"] = GRAPH_IR_VERSION
        data["plannerRef"] = resolved.ref
        data["plannerContractVersion"] = resolved.contract_version
        data["plannerCompilerChecksum"] = resolved.compiler_checksum
        source = intent_by_ref.get(resolved.ref)
        if source is not None:
            resolved_outputs = {
                port.name: port.value_schema
                for port in resolved.ports
                if port.direction == "output"
            }
            normalized_inputs = [
                item.model_copy(update={"value_schema": resolved_inputs[
                    (source.ref, item.port, item.source_ref, item.source_port, item.variable)
                ]}) for item in source.inputs
            ]
            data["plannerInputsV3"] = [item.model_dump(mode="json") for item in normalized_inputs]
            data["plannerInputs"] = [
                item.model_dump(mode="json") for item in _graph_intent_inputs_to_v2(
                    source.model_copy(update={"inputs": normalized_inputs})
                )
            ]
            data["plannerOutputsV3"] = [
                item.model_copy(
                    update={
                        "value_schema": resolved_outputs.get(
                            item.port,
                            item.value_schema,
                        )
                    }
                ).model_dump(mode="json")
                for item in source.outputs
            ]
            if source.kind == "data_merge":
                data["plannerControlInputMapV1"] = {
                    item.port: item.source_ref for item in source.inputs
                }


def decompile_candidate_to_graph_intent_compat(
    candidate: dict[str, Any],
) -> tuple[GraphIntentV3 | None, MetaPlannerIRCompatibility]:
    from .node_adapters import (
        META_PLANNER_ADAPTER_KINDS,
        decompile_planner_node,
        decompile_planner_node_v3,
    )

    try:
        from server.workflow_native.schemas import NativeWorkflowNode
    except ModuleNotFoundError:
        from workflow_native.schemas import NativeWorkflowNode

    draft = candidate.get("draft") or {}
    workflow = draft.get("workflow") or {}
    raw_nodes = list(workflow.get("nodes") or [])
    node_by_id = {str(node.get("id") or ""): node for node in raw_nodes}
    if len(node_by_id) != len(raw_nodes) or "" in node_by_id:
        raise ValueError("Compiled candidate node IDs must be present and unique.")
    kind_by_id = {
        node_id: str(
            (node.get("data") or {}).get("kind") or node.get("type") or ""
        )
        for node_id, node in node_by_id.items()
    }
    supported_kinds = {
        "input",
        "output",
        "external_xpert",
        "knowledge_base",
        "toolset_resource",
        "plugin_resource",
        "runtime_middleware",
        *META_PLANNER_ADAPTER_KINDS,
    }
    unsupported = sorted(
        f"{node_id}:{kind or '<missing>'}"
        for node_id, kind in kind_by_id.items()
        if kind not in supported_kinds
    )
    if unsupported:
        raise ValueError(
            "Compiled candidate contains nodes outside the recoverable Planner graph: "
            + ", ".join(unsupported)
        )
    input_ids = sorted(
        node_id for node_id, kind in kind_by_id.items() if kind == "input"
    )
    output_ids = sorted(
        node_id for node_id, kind in kind_by_id.items() if kind == "output"
    )
    if input_ids != ["input"] or output_ids != ["output"]:
        raise ValueError(
            "Compiled candidate must contain the canonical input and output nodes exactly once."
        )
    planner_nodes = [
        raw_node
        for raw_node in raw_nodes
        if kind_by_id[str(raw_node.get("id") or "")] in META_PLANNER_ADAPTER_KINDS
    ]
    if not any(
        kind_by_id[str(raw_node.get("id") or "")] == "workflow_agent"
        for raw_node in planner_nodes
    ):
        raise ValueError("Compiled candidate has no Workflow Agent node.")
    marker_versions = {
        int((raw_node.get("data") or {}).get("plannerIRVersion") or 0)
        for raw_node in planner_nodes
    }
    if not marker_versions.issubset({0, GRAPH_IR_VERSION}):
        raise ValueError("Compiled candidate carries an unknown Graph IR marker.")
    if len(marker_versions) != 1:
        raise ValueError(
            "Compiled candidate mixes Graph IR V2 and V3 Workflow Agent markers."
        )
    use_v3 = marker_versions == {GRAPH_IR_VERSION}
    ref_by_id: dict[str, str] = {}
    business_nodes: list[GraphIntentNodeV3] = []
    legacy_nodes: list[MetaPlannerIRNode] = []
    pinned_node_resources: dict[tuple[str, str], dict[str, Any]] = {}
    pinned_vision_model = None
    for raw_node in planner_nodes:
        native_node = NativeWorkflowNode.model_validate(raw_node)
        restored = (
            decompile_planner_node_v3(native_node)
            if use_v3
            else decompile_planner_node(native_node)
        )
        node_id = str(raw_node.get("id") or "")
        ref_by_id[node_id] = restored.ref
        raw_data = raw_node.get("data") or {}
        if restored.kind == "vision_understanding":
            from .schemas import VisionModelBindingSnapshot

            binding = VisionModelBindingSnapshot.model_validate(raw_data.get("visionModelBinding"))
            if binding.model_id != raw_data.get("visionModelId"):
                raise ValueError("视觉节点的模型与固定 Binding 不一致。")
            payload = binding.model_dump(mode="json")
            if pinned_vision_model is not None and pinned_vision_model != payload:
                raise ValueError("同一候选只能使用用户固定的一个视觉模型。")
            pinned_vision_model = payload
        if restored.kind == "knowledge_retrieval":
            resource_id = str(raw_data.get("knowledgeBaseId") or "").strip()
            observed_version_id = str(
                raw_data.get("observedActiveVersionId") or ""
            ).strip()
            snapshot_checksum = str(
                raw_data.get("plannerResourceSnapshotChecksum") or ""
            ).strip()
            if not resource_id or not observed_version_id or not snapshot_checksum:
                raise ValueError(
                    "Compiled knowledge retrieval resource metadata is incomplete."
                )
            expected_snapshot_checksum = canonical_checksum(
                {
                    "kind": "knowledge_base",
                    "resource_id": resource_id,
                    "version_policy": "active",
                    "observed_version_id": observed_version_id,
                }
            )
            if snapshot_checksum != expected_snapshot_checksum:
                raise ValueError(
                    "Compiled knowledge retrieval resource metadata has drifted."
                )
            pinned_node_resources[(restored.ref, resource_id)] = {
                "observed_version_id": observed_version_id,
                "snapshot_checksum": snapshot_checksum,
            }
        elif restored.kind in {"data_table_query", "data_table_insert", "data_table_update", "data_table_delete"}:
            resource_id = str(raw_data.get("tableId") or "").strip()
            schema_checksum = str(
                raw_data.get("pinnedSchemaChecksum") or ""
            ).strip()
            snapshot_checksum = str(
                raw_data.get("plannerResourceSnapshotChecksum") or ""
            ).strip()
            try:
                schema_version = int(raw_data.get("pinnedSchemaVersion"))
            except (TypeError, ValueError):
                schema_version = 0
            if (
                not resource_id
                or schema_version < 1
                or not schema_checksum
                or not snapshot_checksum
            ):
                raise ValueError(
                    "Compiled Agent Table resource metadata is incomplete."
                )
            pinned_node_resources[(restored.ref, resource_id)] = {
                "pinned_schema_version": schema_version,
                "schema_checksum": schema_checksum,
                "snapshot_checksum": snapshot_checksum,
            }
        if use_v3:
            business_nodes.append(restored)
        else:
            legacy_nodes.append(restored)
    business_by_ref = {
        node.ref: node for node in business_nodes
    } if use_v3 else {}

    control_edges: list[GraphIntentControlEdgeV3] = []
    resources: list[MetaPlannerIRResourceBinding] = []
    pinned_resource_versions: dict[tuple[str, str, str], int] = {}
    middleware: list[MetaPlannerIRMiddlewareBinding] = []
    consumed_node_ids = {"input", "output", *ref_by_id}
    input_root_refs: set[str] = set()
    input_root_edges: list[str] = []
    terminal_edges: list[dict[str, Any]] = []
    seen_edge_ids: set[str] = set()
    for raw_edge in workflow.get("edges") or []:
        edge_id = str(raw_edge.get("id") or "")
        if not edge_id or edge_id in seen_edge_ids:
            raise ValueError("Compiled candidate edge IDs must be present and unique.")
        seen_edge_ids.add(edge_id)
        source_id = str(raw_edge.get("source") or "")
        target_id = str(raw_edge.get("target") or "")
        if source_id not in node_by_id or target_id not in node_by_id:
            raise ValueError(f"Compiled edge {edge_id} has an unknown endpoint.")
        source_ref = ref_by_id.get(source_id)
        target_ref = ref_by_id.get(target_id)
        source_handle = str(raw_edge.get("sourceHandle") or "")
        target_handle = str(raw_edge.get("targetHandle") or "")
        source_kind = kind_by_id[source_id]
        target_kind = kind_by_id[target_id]
        if source_kind == "input" and target_ref and not source_handle and not target_handle:
            input_root_edges.append(target_ref)
            input_root_refs.add(target_ref)
            continue
        if source_ref and target_kind == "output" and not source_handle and not target_handle:
            terminal_edges.append(raw_edge)
            continue
        if source_ref and target_ref:
            if not use_v3:
                if source_handle or target_handle:
                    raise ValueError(
                        f"Legacy control edge {edge_id} cannot carry Handles."
                    )
                semantic_outcome = "success"
            else:
                from .control_flow import native_outcome_map

                source_intent = business_by_ref[source_ref]
                expected_outcomes = native_outcome_map(source_intent)
                source_data = node_by_id[source_id].get("data") or {}
                raw_outcomes = (
                    source_data.get("plannerOutcomeMapV2")
                    if "plannerOutcomeMapV2" in source_data
                    else source_data.get("plannerOutcomeMapV1")
                )
                if raw_outcomes != expected_outcomes:
                    raise ValueError(
                        f"Compiled node {source_ref} outcome mapping has drifted."
                    )
                matches = [
                    semantic
                    for semantic, native in expected_outcomes.items()
                    if native == source_handle
                ]
                if len(matches) != 1:
                    raise ValueError(
                        f"Compiled control edge {edge_id} has an invalid source Handle."
                    )
                semantic_outcome = matches[0]
                target_intent = business_by_ref[target_ref]
                if target_intent.kind == "data_merge":
                    expected_inputs = (node_by_id[target_id].get("data") or {}).get(
                        "plannerControlInputMapV1"
                    )
                    if not isinstance(expected_inputs, dict) or expected_inputs.get(
                        target_handle
                    ) != source_ref:
                        raise ValueError(
                            f"Compiled data merge edge {edge_id} has an invalid target Handle."
                        )
                elif target_handle:
                    raise ValueError(
                        f"Compiled control edge {edge_id} has an unexpected target Handle."
                    )
            control_edges.append(
                GraphIntentControlEdgeV3(
                    source_ref=source_ref,
                    outcome_ref=semantic_outcome,
                    target_ref=target_ref,
                )
            )
            continue
        if not target_ref:
            raise ValueError(
                f"Compiled binding edge {edge_id} must target a Workflow Agent."
            )
        if target_kind != "workflow_agent":
            raise ValueError(
                f"Compiled binding edge {edge_id} must target a Workflow Agent."
            )
        source_node = node_by_id.get(source_id) or {}
        source_data = source_node.get("data") or {}
        expected_handles = {
            "external_xpert": ("expert-binding", "expert"),
            "knowledge_base": ("knowledge-binding", "knowledge"),
            "toolset_resource": ("toolset-binding", "toolset"),
            "plugin_resource": ("plugin-binding", "plugin"),
            "runtime_middleware": ("middleware-binding", "middleware"),
        }.get(source_kind)
        if expected_handles != (source_handle, target_handle):
            raise ValueError(
                f"Compiled binding edge {edge_id} has invalid source/target Handles."
            )
        if source_id in consumed_node_ids:
            raise ValueError(
                f"Compiled resource node {source_id} is bound more than once."
            )
        consumed_node_ids.add(source_id)
        if source_kind == "runtime_middleware":
            middleware_id = str(source_data.get("runtimeMiddlewareId") or "")
            if not middleware_id:
                raise ValueError("Compiled middleware binding has no middleware ID.")
            middleware.append(
                MetaPlannerIRMiddlewareBinding(
                    target_ref=target_ref,
                    middleware_id=middleware_id,
                    priority=int(source_data.get("middlewarePriority") or 100),
                    config=dict(source_data.get("runtimeMiddlewareConfig") or {}),
                )
            )
            continue
        id_fields = {
            "external_xpert": "xpertId",
            "knowledge_base": "knowledgeBaseId",
            "toolset_resource": "toolsetId",
            "plugin_resource": "pluginId",
        }
        resource_id = str(source_data.get(id_fields[source_kind]) or "")
        if not resource_id:
            raise ValueError(f"Compiled {source_kind} binding has no resource ID.")
        if source_kind != "knowledge_base":
            try:
                pinned_version = int(source_data.get("pinnedVersion"))
            except (TypeError, ValueError):
                raise ValueError(
                    f"Compiled {source_kind} resource has no pinned version."
                ) from None
            pin_key = (source_kind, resource_id, target_ref)
            previous_pin = pinned_resource_versions.get(pin_key)
            if previous_pin is not None and previous_pin != pinned_version:
                raise ValueError(
                    "Compiled resource carries conflicting pinned versions."
                )
            pinned_resource_versions[pin_key] = pinned_version
        resources.append(
            MetaPlannerIRResourceBinding(
                target_ref=target_ref,
                kind=source_kind,
                resource_id=resource_id,
                tool_name=str(source_data.get("toolName") or ""),
                description=str(source_data.get("description") or ""),
                top_k=int(source_data.get("topK") or 5),
                score_threshold=float(source_data.get("scoreThreshold") or 0),
            )
        )

    unconsumed_nodes = sorted(set(node_by_id) - consumed_node_ids)
    if unconsumed_nodes:
        raise ValueError(
            "Compiled candidate contains unbound or unconsumed nodes: "
            + ", ".join(unconsumed_nodes)
        )
    parents = {ref: set() for ref in ref_by_id.values()}
    for edge in control_edges:
        parents[edge.target_ref].add(edge.source_ref)
    expected_roots = {ref for ref, values in parents.items() if not values}
    if len(input_root_edges) != len(input_root_refs) or input_root_refs != expected_roots:
        raise ValueError(
            "Compiled input edges do not match the semantic control roots."
        )
    output_node = next(
        (
            node
            for node in raw_nodes
            if str((node.get("data") or {}).get("kind") or node.get("type"))
            == "output"
        ),
        None,
    )
    if output_node is None:
        raise ValueError("Compiled candidate has no output node.")
    output_data = output_node.get("data") or {}
    final_output_v3: GraphIntentFinalOutputV3 | None = None
    legacy_terminal_ref = ""
    legacy_output_variable = ""
    if use_v3 and output_data.get("contractVersion") == 2:
        if output_data.get("selectionPolicy") != "exactly_one_arrived":
            raise ValueError("Compiled Output V2 selection policy has drifted.")
        raw_output_sources = output_data.get("outputSources")
        if not isinstance(raw_output_sources, list) or not 1 <= len(
            raw_output_sources
        ) <= 8:
            raise ValueError("Compiled Output V2 must contain 1-8 output sources.")
        restored_sources: list[GraphIntentFinalOutputSourceV3] = []
        expected_terminal_ids: list[str] = []
        seen_sources: set[tuple[str, str]] = set()
        business_node_by_id = {
            node_id: business_by_ref[ref]
            for node_id, ref in ref_by_id.items()
        }
        for raw_source in raw_output_sources:
            if not isinstance(raw_source, dict) or set(raw_source) != {
                "sourceRef",
                "sourcePort",
                "variable",
            }:
                raise ValueError("Compiled Output V2 source metadata is invalid.")
            source_ref = str(raw_source.get("sourceRef") or "")
            source_port = str(raw_source.get("sourcePort") or "")
            variable = str(raw_source.get("variable") or "")
            source_node_id = next(
                (node_id for node_id, ref in ref_by_id.items() if ref == source_ref),
                "",
            )
            source_node = business_node_by_id.get(source_node_id)
            if (
                not source_node_id
                or source_node is None
                or source_node.kind != "workflow_agent"
            ):
                raise ValueError(
                    "Compiled Output V2 sources must use Workflow Agent nodes."
                )
            output_binding = next(
                (item for item in source_node.outputs if item.port == source_port),
                None,
            )
            if output_binding is None or output_binding.variable != variable:
                raise ValueError(
                    "Compiled Output V2 source port or variable has drifted."
                )
            source_key = (source_ref, source_port)
            if source_key in seen_sources:
                raise ValueError("Compiled Output V2 sources must be unique.")
            seen_sources.add(source_key)
            expected_terminal_ids.append(source_node_id)
            restored_sources.append(
                GraphIntentFinalOutputSourceV3(
                    node_ref=source_ref,
                    port=source_port,
                )
            )
        actual_terminal_ids = [
            str(edge.get("source") or "") for edge in terminal_edges
        ]
        if sorted(actual_terminal_ids) != sorted(expected_terminal_ids):
            raise ValueError(
                "Compiled Output V2 terminal edges do not match its output sources."
            )
        final_output_v3 = GraphIntentFinalOutputV3(sources=restored_sources)
    else:
        if len(terminal_edges) != 1:
            raise ValueError(
                "Legacy compiled candidate must contain exactly one terminal edge."
            )
        legacy_output_variable = str(output_data.get("outputVariable") or "")
        terminal_edge = terminal_edges[0]
        legacy_terminal_ref = ref_by_id.get(
            str(terminal_edge.get("source") or ""), ""
        )
        terminal_node_id = str(terminal_edge.get("source") or "")
        if not legacy_terminal_ref or not legacy_output_variable:
            raise ValueError("Compiled candidate final output metadata is incomplete.")
        if kind_by_id.get(terminal_node_id) != "workflow_agent":
            raise ValueError(
                "Compiled candidate final output must use a Workflow Agent."
            )
        if use_v3:
            terminal_node = business_by_ref[legacy_terminal_ref]
            matches = [
                item
                for item in terminal_node.outputs
                if item.variable == legacy_output_variable
            ]
            if len(matches) != 1:
                raise ValueError(
                    "Legacy compiled final output cannot be mapped to one Adapter port."
                )
            final_output_v3 = GraphIntentFinalOutputV3(
                sources=[
                    GraphIntentFinalOutputSourceV3(
                        node_ref=legacy_terminal_ref,
                        port=matches[0].port,
                    )
                ]
            )
    prompt_items = [
        item
        for item in draft.get("prompt_profiles") or []
        if item.get("enabled", True) and item.get("profile_id")
    ]
    prompt_ids = [
        str(item.get("profile_id") or "")
        for item in prompt_items
    ]
    pinned_prompt_versions: dict[str, int] = {}
    for item in prompt_items:
        profile_id = str(item.get("profile_id") or "")
        try:
            pinned_prompt_versions[profile_id] = int(item.get("pinned_version"))
        except (TypeError, ValueError):
            raise ValueError(
                f"Compiled Prompt Profile {profile_id} has no pinned version."
            ) from None
    metadata = {
        "name": str(candidate.get("name") or workflow.get("title") or "Xpert"),
        "description": str(candidate.get("description") or ""),
        "tags": list(candidate.get("tags") or []),
        "starters": list(candidate.get("starters") or []),
    }
    if use_v3:
        compatibility = MetaPlannerIRCompatibility(source_version=3)
        intent = GraphIntentV3(
            **metadata,
            nodes=sorted(business_nodes, key=lambda item: item.ref),
            control_edges=sorted(
                control_edges,
                key=lambda item: (
                    item.source_ref,
                    item.outcome_ref,
                    item.target_ref,
                ),
            ),
            resources=resources,
            middleware=middleware,
            prompt_profile_ids=prompt_ids,
            final_output=final_output_v3,
        )
    else:
        blueprint = MetaPlannerTypedBlueprintV2(
            **metadata,
            nodes=sorted(legacy_nodes, key=lambda item: item.ref),
            control_edges=[
                MetaPlannerIRControlEdge(
                    source_ref=edge.source_ref,
                    target_ref=edge.target_ref,
                )
                for edge in sorted(
                    control_edges,
                    key=lambda item: (item.source_ref, item.target_ref),
                )
            ],
            resources=resources,
            middleware=middleware,
            prompt_profile_ids=prompt_ids,
            final_output=MetaPlannerIRFinalOutput(
                node_ref=legacy_terminal_ref,
                variable=legacy_output_variable,
            ),
        )
        intent, compatibility = v2_to_graph_intent(blueprint)
        if intent is None:
            return None, compatibility
    intent._pinned_resource_versions = pinned_resource_versions
    intent._pinned_prompt_profile_versions = pinned_prompt_versions
    intent._pinned_node_resources = pinned_node_resources
    intent._pinned_vision_model = pinned_vision_model
    from .vision_contract import VISION_ATTACHMENT_CONTRACT

    attachment_input = (node_by_id["input"].get("data") or {}).get("plannerAttachmentInputV1")
    if pinned_vision_model is not None:
        if attachment_input != VISION_ATTACHMENT_CONTRACT:
            raise ValueError("编译器管理的附件槽位契约缺失或已变化。")
    elif attachment_input is not None:
        raise ValueError("无视觉节点的候选不能声明附件输入。")
    return intent, compatibility


def decompile_candidate_to_graph_intent(
    candidate: dict[str, Any],
) -> GraphIntentV3:
    intent, compatibility = decompile_candidate_to_graph_intent_compat(candidate)
    if intent is None:
        raise ValueError("; ".join(compatibility.warnings))
    return intent


def resolved_behavior_projection(graph_ir: ResolvedGraphIRV3) -> dict[str, Any]:
    return {
        "nodes": [
            {
                "ref": node.ref,
                "kind": node.kind,
                "role": node.role,
                "config": node.config,
                **({
                    "vision_model_snapshot": node.vision_model_snapshot.model_dump(mode="json")
                } if node.vision_model_snapshot is not None else {}),
            }
            for node in graph_ir.nodes
        ],
        "edges": [
            {
                "mode": edge.mode,
                "source": edge.source.node_ref,
                "target": edge.target.node_ref,
                "source_handle": edge.source.handle,
                "target_handle": edge.target.handle,
                "variable": edge.variable,
            }
            for edge in graph_ir.edges
            if edge.mode != "data"
        ],
        "final_output": graph_ir.final_output.model_dump(mode="json"),
        "prompt_profiles": [
            item.model_dump(mode="json") for item in graph_ir.prompt_profiles
        ],
    }
