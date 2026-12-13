from __future__ import annotations

import copy
import hashlib
import json
import math
import os
import re
from typing import Any

from jsonschema import Draft202012Validator

from .node_contracts import canonical_checksum
from .values import WorkflowValue, normalize_workflow_value, workflow_value_to_text


VARIABLE_NAME_PATTERN = re.compile(r"^[A-Za-z_][A-Za-z0-9_]{0,63}$")
SCHEMA_CHECKSUM_PATTERN = re.compile(r"^[a-f0-9]{64}$")
MAX_WORKFLOW_NODE_OUTPUT_BYTES = 5 * 1_024 * 1_024
MAX_MCP_BINDINGS = 100
MAX_CODE_LITERAL_CHARS = 100_000
MAX_VARIABLE_PACK_BINDINGS = 50


class WorkflowR20NodeError(ValueError):
    def __init__(self, code: str, safe_message: str) -> None:
        super().__init__(f"{code}: {safe_message}")
        self.code = code
        self.safe_message = safe_message


def contract_version(data: dict[str, Any]) -> int:
    try:
        return int(data.get("contractVersion") or 1)
    except (TypeError, ValueError):
        return 0


def is_r20_v2(data: dict[str, Any]) -> bool:
    return contract_version(data) == 2


def workflow_mcp_tools_enabled() -> bool:
    return os.getenv("WORKFLOW_MCP_TOOLS_ENABLED", "false").strip().lower() in {
        "1",
        "true",
        "yes",
        "on",
    }


def validate_code_v2_config(data: dict[str, Any]) -> None:
    raw_contract_version = data.get("contractVersion")
    if isinstance(raw_contract_version, bool) or raw_contract_version != 2:
        _fail("CODE_CONTRACT_VERSION_INVALID", "Text processing contractVersion must be 2.")
    legacy_fields = (
        "codeOperation",
        "codeInputVariable",
        "codeOutputVariable",
        "pythonCode",
    )
    if any(field in data for field in legacy_fields):
        _fail(
            "CODE_LEGACY_FIELD_FORBIDDEN",
            "Text processing V2 cannot contain legacy code fields.",
        )
    operation_value = data.get("operation")
    operation = operation_value if isinstance(operation_value, str) else ""
    if operation not in {"upper", "lower", "replace", "concat"}:
        _fail(
            "CODE_OPERATION_INVALID",
            "Text processing operation must be upper, lower, replace, or concat.",
        )
    input_variable = data.get("inputVariable")
    if not isinstance(input_variable, str) or input_variable != input_variable.strip():
        _fail(
            "CODE_INPUT_VARIABLE_INVALID",
            "Text processing inputVariable must be a valid identifier.",
        )
    _variable_name(
        input_variable,
        "CODE_INPUT_VARIABLE_INVALID",
        "Text processing inputVariable",
    )
    output_variable = data.get("outputVariable")
    if not isinstance(output_variable, str) or output_variable != output_variable.strip():
        _fail(
            "CODE_OUTPUT_VARIABLE_INVALID",
            "Text processing outputVariable must be a valid identifier.",
        )
    _variable_name(
        output_variable,
        "CODE_OUTPUT_VARIABLE_INVALID",
        "Text processing outputVariable",
    )
    if operation == "replace":
        _bounded_code_literal(data, "replaceFrom")
        _bounded_code_literal(data, "replaceTo")
    elif operation == "concat":
        _bounded_code_literal(data, "concatValue")


def execute_code_v2(
    data: dict[str, Any],
    variables: dict[str, WorkflowValue],
) -> tuple[str, str]:
    validate_code_v2_config(data)
    input_variable = str(data["inputVariable"]).strip()
    output_variable = str(data["outputVariable"]).strip()
    if input_variable not in variables:
        _fail(
            "CODE_INPUT_VARIABLE_UNAVAILABLE",
            "Text processing input variable is unavailable.",
        )
    source = workflow_value_to_text(variables[input_variable])
    operation = str(data["operation"]).strip()
    if operation == "upper":
        output = source.upper()
    elif operation == "lower":
        output = source.lower()
    elif operation == "replace":
        replace_from = str(data["replaceFrom"])
        replace_to = str(data["replaceTo"])
        _ensure_code_replace_size(source, replace_from, replace_to)
        output = source.replace(replace_from, replace_to)
    else:
        output = source + str(data["concatValue"])
    try:
        _ensure_output_size(output, code="CODE_OUTPUT_TOO_LARGE")
    except UnicodeEncodeError:
        _fail(
            "CODE_OUTPUT_INVALID",
            "Text processing output must contain valid Unicode text.",
        )
    return output_variable, output


def validate_human_intervention_v2_config(data: dict[str, Any]) -> None:
    if contract_version(data) != 2:
        _fail("HUMAN_INTERVENTION_CONTRACT_VERSION_INVALID", "Human intervention contractVersion must be 2.")
    mode = str(data.get("interactionMode") or "").strip()
    if mode not in {"input", "approval"}:
        _fail("HUMAN_INTERVENTION_MODE_INVALID", "Human intervention mode must be input or approval.")
    prompt = str(data.get("prompt") or "")
    if not prompt.strip() or len(prompt) > 4_000:
        _fail("HUMAN_INTERVENTION_PROMPT_INVALID", "Human intervention prompt must contain 1 to 4000 characters.")
    _variable_name(data.get("outputVariable"), "HUMAN_INTERVENTION_OUTPUT_VARIABLE_INVALID", "Human intervention outputVariable")
    timeout = _integer(data.get("timeoutSeconds"), "HUMAN_INTERVENTION_TIMEOUT_INVALID")
    if timeout < 30 or timeout > 86_400:
        _fail("HUMAN_INTERVENTION_TIMEOUT_INVALID", "Human intervention timeoutSeconds must be between 30 and 86400.")


def validate_variable_assign_v2_config(data: dict[str, Any]) -> None:
    if contract_version(data) != 2:
        _fail("VARIABLE_ASSIGN_CONTRACT_VERSION_INVALID", "Variable assignment contractVersion must be 2.")
    _variable_name(data.get("outputVariable"), "VARIABLE_ASSIGN_OUTPUT_VARIABLE_INVALID", "Variable assignment outputVariable")
    source = str(data.get("valueSource") or "").strip()
    if source not in {"literal", "variable", "template"}:
        _fail("VARIABLE_ASSIGN_SOURCE_INVALID", "Variable assignment valueSource must be literal, variable, or template.")
    if source == "literal":
        if "literalValue" not in data:
            _fail("VARIABLE_ASSIGN_LITERAL_MISSING", "Variable assignment literalValue is required.")
        value = normalize_workflow_value(data.get("literalValue"), path="$.variableAssign.literalValue")
        _ensure_output_size(value, code="VARIABLE_ASSIGN_OUTPUT_TOO_LARGE")
    elif source == "variable":
        _variable_name(data.get("sourceVariable"), "VARIABLE_ASSIGN_SOURCE_VARIABLE_INVALID", "Variable assignment sourceVariable")
    else:
        if "template" not in data or not isinstance(data.get("template"), str):
            _fail("VARIABLE_ASSIGN_TEMPLATE_MISSING", "Variable assignment template is required.")
        template = str(data["template"])
        if len(template) > 100_000:
            _fail("VARIABLE_ASSIGN_TEMPLATE_TOO_LARGE", "Variable assignment template is too large.")


def execute_variable_assign_v2(
    data: dict[str, Any],
    variables: dict[str, WorkflowValue],
    *,
    render_template: Any,
) -> tuple[str, WorkflowValue]:
    validate_variable_assign_v2_config(data)
    output_variable = str(data["outputVariable"]).strip()
    source = str(data["valueSource"]).strip()
    if source == "literal":
        value = normalize_workflow_value(data.get("literalValue"), path=f"$.variables.{output_variable}")
    elif source == "variable":
        source_variable = str(data["sourceVariable"]).strip()
        if source_variable not in variables:
            _fail("VARIABLE_ASSIGN_SOURCE_UNAVAILABLE", "Variable assignment source variable is unavailable.")
        value = normalize_workflow_value(variables[source_variable], path=f"$.variables.{output_variable}")
    else:
        template = str(data.get("template") or "")
        references = {
            match.group(1).strip()
            for match in re.finditer(r"\{\{\s*([A-Za-z_][A-Za-z0-9_]*)\s*\}\}", template)
        }
        if references - set(variables):
            _fail("VARIABLE_ASSIGN_TEMPLATE_VARIABLE_UNAVAILABLE", "Variable assignment template references an unavailable variable.")
        value = str(render_template(template, variables))
        if "{{" in value or "}}" in value:
            _fail(
                "VARIABLE_ASSIGN_TEMPLATE_INVALID",
                "Variable assignment template contains an unsupported or unresolved reference.",
            )
    _ensure_output_size(value, code="VARIABLE_ASSIGN_OUTPUT_TOO_LARGE")
    return output_variable, value


def validate_variable_aggregator_v2_config(data: dict[str, Any]) -> None:
    raw_contract_version = data.get("contractVersion")
    if isinstance(raw_contract_version, bool) or raw_contract_version != 2:
        _fail(
            "VARIABLE_PACK_CONTRACT_VERSION_INVALID",
            "变量打包合同版本必须为 2。",
        )
    raw_bindings = data.get("bindings")
    if not isinstance(raw_bindings, list) or not (
        1 <= len(raw_bindings) <= MAX_VARIABLE_PACK_BINDINGS
    ):
        _fail(
            "VARIABLE_PACK_BINDINGS_INVALID",
            "变量打包需要配置 1 至 50 个字段。",
        )
    binding_ids: set[str] = set()
    source_variables: set[str] = set()
    output_fields: set[str] = set()
    for binding in raw_bindings:
        if not isinstance(binding, dict):
            _fail(
                "VARIABLE_PACK_BINDING_INVALID",
                "变量打包的每个字段配置都必须是对象。",
            )
        binding_id = _variable_name(
            binding.get("id"),
            "VARIABLE_PACK_BINDING_ID_INVALID",
            "Variable pack binding id",
            "变量打包字段 ID 必须是合法标识符。",
        )
        source_variable = _variable_name(
            binding.get("sourceVariable"),
            "VARIABLE_PACK_SOURCE_VARIABLE_INVALID",
            "Variable pack sourceVariable",
            "变量打包来源变量必须是合法标识符。",
        )
        output_field = _variable_name(
            binding.get("outputField"),
            "VARIABLE_PACK_OUTPUT_FIELD_INVALID",
            "Variable pack outputField",
            "变量打包输出字段必须是合法标识符。",
        )
        if binding_id in binding_ids:
            _fail(
                "VARIABLE_PACK_BINDING_ID_DUPLICATE",
                "变量打包字段 ID 不能重复。",
            )
        if output_field in output_fields:
            _fail(
                "VARIABLE_PACK_OUTPUT_FIELD_DUPLICATE",
                "变量打包输出字段不能重复。",
            )
        binding_ids.add(binding_id)
        source_variables.add(source_variable)
        output_fields.add(output_field)
    output_variable = _variable_name(
        data.get("outputVariable"),
        "VARIABLE_PACK_OUTPUT_VARIABLE_INVALID",
        "Variable pack outputVariable",
        "变量打包输出变量必须是合法标识符。",
    )
    if output_variable in source_variables:
        _fail(
            "VARIABLE_PACK_OUTPUT_OVERLAPS_INPUT",
            "变量打包输出变量不能覆盖任一来源变量。",
        )
    if "selectionPolicy" in data and (data["selectionPolicy"] != "exactly_one_arrived"
        or len(raw_bindings) != 2 or len(source_variables) != 2):
        _fail("CHOICE_PACK_INVALID", "选择合流必须声明同组的两个不同来源。")


def variable_aggregator_v2_references(data: dict[str, Any]) -> set[str]:
    bindings = data.get("bindings")
    if not isinstance(bindings, list):
        return set()
    return {
        str(binding.get("sourceVariable") or "").strip()
        for binding in bindings
        if isinstance(binding, dict)
        and VARIABLE_NAME_PATTERN.fullmatch(
            str(binding.get("sourceVariable") or "").strip()
        )
    }


def choice_pack_arrivals(data, node_id, scheduler, nodes, executed) -> set[str] | None:
    if data.get("selectionPolicy") != "exactly_one_arrived":
        return None
    edges = scheduler.incoming.get(node_id, ()) if scheduler is not None else ()
    if len(edges) != 2 or len({e.source for e in edges}) != 2:
        _fail("CHOICE_PACK_ARRIVAL_INVALID", "缺少两个唯一来源的本次调度记录。")
    available, declared = set(), set()
    for edge in edges:
        producer = nodes[edge.source]
        name = producer.data.get("outputVariable")
        outcome = scheduler.edge_outcomes.get(edge.id)
        if (producer.type != "workflow_agent" or producer.data.get("kind", producer.type) != "workflow_agent"
            or not isinstance(name, str) or not name or outcome not in ("arrived", "skipped")):
            _fail("CHOICE_PACK_ARRIVAL_INVALID", "来源未完成判定，不能读取分支结果。")
        declared.add(name)
        if outcome == "arrived":
            if edge.source not in executed:
                _fail("CHOICE_PACK_ARRIVAL_INVALID", "分支结果尚未执行。")
            available.add(name)
    if len(declared) != 2 or declared != variable_aggregator_v2_references(data):
        _fail("CHOICE_PACK_ARRIVAL_INVALID", "分支到达身份与变量绑定不一致。")
    return available


def execute_variable_aggregator_v2(
    data: dict[str, Any],
    variables: dict[str, WorkflowValue],
    *, arrived_variables: set[str] | None = None,
) -> tuple[str, dict[str, WorkflowValue]]:
    validate_variable_aggregator_v2_config(data)
    bindings = data.get("bindings")
    assert isinstance(bindings, list)
    if data.get("selectionPolicy") == "exactly_one_arrived":
        if not arrived_variables or len(arrived_variables) != 1 or not arrived_variables <= {
            b["sourceVariable"] for b in bindings
        }:
            _fail("CHOICE_PACK_ARRIVAL_INVALID", "本次执行缺少唯一的分支到达记录。")
        bindings = [b for b in bindings if b["sourceVariable"] in arrived_variables]
    missing = [
        str(binding["sourceVariable"])
        for binding in bindings
        if isinstance(binding, dict)
        and str(binding["sourceVariable"]) not in variables
    ]
    if missing:
        _fail(
            "VARIABLE_PACK_SOURCE_UNAVAILABLE",
            "变量打包的来源变量不可用。",
        )
    result: dict[str, WorkflowValue] = {}
    for binding in bindings:
        assert isinstance(binding, dict)
        source_variable = str(binding["sourceVariable"])
        output_field = str(binding["outputField"])
        normalized = normalize_workflow_value(
            variables[source_variable],
            path=f"$.variablePack.{output_field}",
        )
        result[output_field] = copy.deepcopy(normalized)
    _ensure_output_size(
        result,
        code="VARIABLE_PACK_OUTPUT_TOO_LARGE",
        safe_message="变量打包结果超过 5 MiB 上限。",
    )
    return str(data["outputVariable"]), result


def mcp_schema_checksum(schema: Any) -> str:
    if not isinstance(schema, dict):
        _fail("MCP_TOOL_SCHEMA_INVALID", "MCP tool input schema must be an object.")
    try:
        Draft202012Validator.check_schema(schema)
    except Exception as exc:
        raise WorkflowR20NodeError("MCP_TOOL_SCHEMA_INVALID", "MCP tool input schema is invalid.") from exc
    return canonical_checksum(schema)


def validate_mcp_tool_v2_config(
    data: dict[str, Any],
    *,
    input_schema: dict[str, Any] | None = None,
) -> None:
    if contract_version(data) != 2:
        _fail("MCP_TOOL_CONTRACT_VERSION_INVALID", "MCP tool contractVersion must be 2.")
    server_id = str(data.get("serverId") or "").strip()
    tool_name = str(data.get("toolName") or "").strip()
    checksum = str(data.get("inputSchemaChecksum") or "").strip().lower()
    if not server_id or len(server_id) > 300:
        _fail("MCP_TOOL_SERVER_ID_INVALID", "MCP tool serverId is required and must not exceed 300 characters.")
    if not tool_name or len(tool_name) > 160:
        _fail("MCP_TOOL_NAME_INVALID", "MCP tool toolName is required and must not exceed 160 characters.")
    if not SCHEMA_CHECKSUM_PATTERN.fullmatch(checksum):
        _fail("MCP_TOOL_SCHEMA_CHECKSUM_INVALID", "MCP tool inputSchemaChecksum must be a SHA-256 checksum.")
    _variable_name(data.get("outputVariable"), "MCP_TOOL_OUTPUT_VARIABLE_INVALID", "MCP tool outputVariable")
    mode = str(data.get("argumentMode") or "").strip()
    if mode not in {"fields", "object_variable"}:
        _fail("MCP_TOOL_ARGUMENT_MODE_INVALID", "MCP tool argumentMode must be fields or object_variable.")
    if mode == "object_variable":
        _variable_name(data.get("argumentsVariable"), "MCP_TOOL_ARGUMENTS_VARIABLE_INVALID", "MCP tool argumentsVariable")
    else:
        bindings = data.get("argumentBindings")
        if not isinstance(bindings, list) or len(bindings) > MAX_MCP_BINDINGS:
            _fail("MCP_TOOL_BINDINGS_INVALID", "MCP tool argumentBindings must be an array with at most 100 items.")
        seen_ids: set[str] = set()
        seen_names: set[str] = set()
        for item in bindings:
            if not isinstance(item, dict):
                _fail("MCP_TOOL_BINDING_INVALID", "Each MCP tool argument binding must be an object.")
            item_id = str(item.get("id") or "").strip()
            name = str(item.get("name") or "").strip()
            if not item_id or len(item_id) > 64 or item_id in seen_ids:
                _fail("MCP_TOOL_BINDING_ID_INVALID", "MCP tool argument binding IDs must be unique and no longer than 64 characters.")
            if not name or len(name) > 160 or name in seen_names:
                _fail("MCP_TOOL_BINDING_NAME_INVALID", "MCP tool argument names must be unique and no longer than 160 characters.")
            seen_ids.add(item_id)
            seen_names.add(name)
            _validate_binding(item.get("binding"))

    if input_schema is None:
        return
    actual_checksum = mcp_schema_checksum(input_schema)
    if actual_checksum != checksum:
        _fail("MCP_TOOL_SCHEMA_DRIFT", "MCP tool input schema changed; review and republish the node.")
    if mode == "fields":
        if input_schema.get("type") not in {None, "object"} or not isinstance(input_schema.get("properties", {}), dict):
            _fail("MCP_TOOL_FIELDS_UNSUPPORTED", "This MCP tool schema requires object-variable argument mode.")
        properties = dict(input_schema.get("properties") or {})
        binding_names = {str(item.get("name") or "") for item in data.get("argumentBindings", []) if isinstance(item, dict)}
        unknown = binding_names - set(properties)
        if unknown:
            _fail("MCP_TOOL_BINDING_UNKNOWN", "MCP tool bindings reference fields that are not present in the current schema.")
        required = {str(value) for value in input_schema.get("required", []) if isinstance(value, str)}
        if required - binding_names:
            _fail("MCP_TOOL_REQUIRED_BINDING_MISSING", "MCP tool required arguments must all be bound.")


def resolve_mcp_tool_arguments(
    data: dict[str, Any],
    variables: dict[str, WorkflowValue],
    *,
    input_schema: dict[str, Any],
) -> dict[str, WorkflowValue]:
    validate_mcp_tool_v2_config(data, input_schema=input_schema)
    mode = str(data["argumentMode"])
    if mode == "object_variable":
        name = str(data["argumentsVariable"]).strip()
        if name not in variables:
            _fail("MCP_TOOL_ARGUMENTS_UNAVAILABLE", "MCP tool arguments variable is unavailable.")
        raw = normalize_workflow_value(variables[name], path="$.mcpTool.arguments")
        if not isinstance(raw, dict):
            _fail("MCP_TOOL_ARGUMENTS_NOT_OBJECT", "MCP tool arguments variable must contain a JSON object.")
        arguments: dict[str, WorkflowValue] = dict(raw)
    else:
        arguments = {}
        for item in data.get("argumentBindings", []):
            if not isinstance(item, dict):
                continue
            arguments[str(item["name"])] = _resolve_binding(
                item.get("binding"), variables
            )
    errors = sorted(
        Draft202012Validator(input_schema).iter_errors(arguments),
        key=lambda error: list(error.absolute_path),
    )
    if errors:
        _fail("MCP_TOOL_ARGUMENTS_SCHEMA_MISMATCH", "MCP tool arguments do not satisfy the pinned input schema.")
    return arguments


def mcp_arguments_digest(arguments: dict[str, WorkflowValue]) -> str:
    return hashlib.sha256(
        json.dumps(arguments, ensure_ascii=True, sort_keys=True, separators=(",", ":")).encode("utf-8")
    ).hexdigest()


def build_mcp_result(
    *,
    server_id: str,
    tool_name: str,
    text: str,
    content_types: Any,
    file_outputs: Any,
) -> dict[str, WorkflowValue]:
    safe_content_types = sorted(
        {
            str(value)[:80]
            for value in (content_types if isinstance(content_types, list) else [])
            if str(value).strip()
        }
    )
    asset_ids: list[str] = []
    for item in file_outputs if isinstance(file_outputs, list) else []:
        if not isinstance(item, dict) or str(item.get("status") or "") != "completed":
            continue
        asset_id = str(item.get("asset_id") or "").strip()
        if asset_id and asset_id not in asset_ids:
            asset_ids.append(asset_id)
    result: dict[str, WorkflowValue] = {
        "status": "completed",
        "serverId": server_id,
        "toolName": tool_name,
        "text": str(text),
        "contentTypes": safe_content_types,
        "fileAssetIds": asset_ids,
    }
    normalized = normalize_workflow_value(result, path="$.mcpTool.result")
    if not isinstance(normalized, dict):
        raise AssertionError("MCP tool result normalization changed its object shape.")
    _ensure_output_size(normalized, code="MCP_TOOL_RESULT_TOO_LARGE")
    return normalized


def _bounded_code_literal(data: dict[str, Any], field: str) -> str:
    value = data.get(field)
    if not isinstance(value, str):
        _fail(
            "CODE_CONFIG_INVALID",
            f"Text processing {field} must be a string.",
        )
    if len(value) > MAX_CODE_LITERAL_CHARS:
        _fail(
            "CODE_CONFIG_INVALID",
            f"Text processing {field} exceeds the 100000 character limit.",
        )
    return value


def _ensure_code_replace_size(source: str, replace_from: str, replace_to: str) -> None:
    try:
        source_bytes = len(source.encode("utf-8"))
        replace_from_bytes = len(replace_from.encode("utf-8"))
        replace_to_bytes = len(replace_to.encode("utf-8"))
    except UnicodeEncodeError:
        _fail(
            "CODE_CONFIG_INVALID",
            "Text processing values must contain valid Unicode text.",
        )
    occurrences = (
        len(source) + 1
        if replace_from == ""
        else source.count(replace_from)
    )
    projected_bytes = (
        source_bytes
        - (occurrences * replace_from_bytes)
        + (occurrences * replace_to_bytes)
    )
    if projected_bytes > MAX_WORKFLOW_NODE_OUTPUT_BYTES:
        _fail("CODE_OUTPUT_TOO_LARGE", "Workflow node output exceeds the 5 MiB limit.")


def _validate_binding(value: Any) -> None:
    if not isinstance(value, dict):
        _fail("MCP_TOOL_BINDING_INVALID", "MCP tool argument binding must be an object.")
    source = str(value.get("source") or "").strip()
    if source == "literal":
        if "value" not in value:
            _fail("MCP_TOOL_LITERAL_MISSING", "MCP tool literal binding requires value.")
        normalize_workflow_value(value.get("value"), path="$.mcpTool.binding.value")
        return
    if source == "variable":
        _variable_name(value.get("variable"), "MCP_TOOL_BINDING_VARIABLE_INVALID", "MCP tool binding variable")
        return
    _fail("MCP_TOOL_BINDING_SOURCE_INVALID", "MCP tool binding source must be literal or variable.")


def _resolve_binding(value: Any, variables: dict[str, WorkflowValue]) -> WorkflowValue:
    _validate_binding(value)
    assert isinstance(value, dict)
    if value.get("source") == "literal":
        return normalize_workflow_value(value.get("value"), path="$.mcpTool.binding.value")
    name = str(value.get("variable") or "").strip()
    if name not in variables:
        _fail("MCP_TOOL_BINDING_VARIABLE_UNAVAILABLE", "MCP tool binding variable is unavailable.")
    return normalize_workflow_value(variables[name], path=f"$.mcpTool.binding.{name}")


def _ensure_output_size(
    value: WorkflowValue,
    *,
    code: str,
    safe_message: str | None = None,
) -> None:
    encoded = json.dumps(value, ensure_ascii=False, allow_nan=False, separators=(",", ":")).encode("utf-8")
    if len(encoded) > MAX_WORKFLOW_NODE_OUTPUT_BYTES:
        _fail(code, safe_message or "Workflow node output exceeds the 5 MiB limit.")


def _integer(value: Any, code: str) -> int:
    if isinstance(value, bool):
        _fail(code, "Expected an integer value.")
    if isinstance(value, float) and (not math.isfinite(value) or not value.is_integer()):
        _fail(code, "Expected an integer value.")
    try:
        parsed = int(value)
    except (TypeError, ValueError) as exc:
        raise WorkflowR20NodeError(code, "Expected an integer value.") from exc
    return parsed


def _variable_name(
    value: Any,
    code: str,
    label: str,
    invalid_message: str | None = None,
) -> str:
    name = str(value or "").strip()
    if not VARIABLE_NAME_PATTERN.fullmatch(name):
        _fail(code, invalid_message or f"{label} must be a valid identifier.")
    return name


def _fail(code: str, message: str) -> None:
    raise WorkflowR20NodeError(code, message)
