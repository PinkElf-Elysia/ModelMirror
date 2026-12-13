from __future__ import annotations

import hashlib
import json
import re
from dataclasses import dataclass
from typing import Any, Literal, get_args

from pydantic import BaseModel, ConfigDict, Field, model_validator

try:
    from server.multimodal.vision_v2 import VisionModelBindingSnapshot
except ModuleNotFoundError:
    from multimodal.vision_v2 import VisionModelBindingSnapshot

from .schemas import NativeNodeKind


NODE_CONTRACT_VERSION = 3

WorkflowValueType = Literal[
    "any",
    "null",
    "string",
    "number",
    "integer",
    "boolean",
    "object",
    "array",
]
NodeContractStatus = Literal["complete", "compatibility"]
NodePortDirection = Literal["input", "output"]
NodePortCardinality = Literal["one", "many"]
NodePortBinding = Literal["variable", "literal", "resource", "none"]
NodeEdgeMode = Literal["control", "binding", "metadata"]
NodeSideEffect = Literal[
    "none",
    "read",
    "write",
    "external_read",
    "external_write",
    "code_execution",
    "unknown",
]
NodeErrorSemantics = Literal[
    "exception_strategy",
    "fail_closed",
    "ignored",
    "legacy_inline_error",
    "unknown",
]
NodeAvailabilityState = Literal["allow", "deny", "conditional"]
NodePlannerSupport = Literal[
    "full",
    "binding_only",
    "metadata_only",
    "unsupported",
]
NodePlannerCompilationMode = Literal[
    "adapter",
    "binding",
    "compiler_managed",
    "none",
]
NodePlannerTaskBinding = Literal["required", "optional", "forbidden"]
NodeRetryMode = Literal["none", "transient"]


def canonical_checksum(value: Any) -> str:
    if isinstance(value, BaseModel):
        value = value.model_dump(mode="json", exclude_none=True)
    encoded = json.dumps(
        value,
        ensure_ascii=True,
        sort_keys=True,
        separators=(",", ":"),
    ).encode("utf-8")
    return hashlib.sha256(encoded).hexdigest()


class WorkflowValueSchema(BaseModel):
    model_config = ConfigDict(frozen=True, extra="forbid")

    type: WorkflowValueType = "any"
    nullable: bool = False
    items: "WorkflowValueSchema | None" = None
    properties: dict[str, "WorkflowValueSchema"] = Field(default_factory=dict)
    required: tuple[str, ...] = ()
    any_of: tuple["WorkflowValueSchema", ...] = ()

    @model_validator(mode="after")
    def validate_shape(self) -> "WorkflowValueSchema":
        if self.items is not None and self.type != "array":
            raise ValueError("items is only valid for array schemas")
        if (self.properties or self.required) and self.type != "object":
            raise ValueError("properties and required are only valid for object schemas")
        if any(name not in self.properties for name in self.required):
            raise ValueError("required properties must be declared")
        if len(self.any_of) > 4:
            raise ValueError("any_of supports at most four alternatives")
        return self

    def assert_value(self, value: Any, *, path: str = "$") -> None:
        """Validate a normalized workflow value against this restricted schema."""

        if value is None and (self.nullable or self.type in {"any", "null"}):
            return
        if self.any_of:
            for candidate in self.any_of:
                try:
                    candidate.assert_value(value, path=path)
                    return
                except ValueError:
                    continue
            raise ValueError(
                f"Workflow value at {path} does not match any allowed schema."
            )
        if value is None:
            raise ValueError(f"Workflow value at {path} must not be null.")
        if self.type == "any":
            return
        if self.type == "null":
            raise ValueError(f"Workflow value at {path} must be null.")
        if self.type == "string" and isinstance(value, str):
            return
        if self.type == "boolean" and isinstance(value, bool):
            return
        if self.type == "integer" and isinstance(value, int) and not isinstance(value, bool):
            return
        if (
            self.type == "number"
            and isinstance(value, (int, float))
            and not isinstance(value, bool)
        ):
            return
        if self.type == "array" and isinstance(value, list):
            if self.items is not None:
                for index, item in enumerate(value):
                    self.items.assert_value(item, path=f"{path}[{index}]")
            return
        if self.type == "object" and isinstance(value, dict):
            missing = sorted(set(self.required) - set(value))
            if missing:
                raise ValueError(
                    f"Workflow object at {path} is missing required properties: "
                    + ", ".join(missing)
                )
            for name, property_schema in self.properties.items():
                if name in value:
                    property_schema.assert_value(value[name], path=f"{path}.{name}")
            return
        raise ValueError(f"Workflow value at {path} must have type {self.type}.")


class NodePortContract(BaseModel):
    model_config = ConfigDict(frozen=True)

    name: str = Field(pattern=r"^[A-Za-z_][A-Za-z0-9_-]{0,63}$")
    direction: NodePortDirection
    value_schema: WorkflowValueSchema = Field(default_factory=WorkflowValueSchema)
    required: bool = False
    cardinality: NodePortCardinality = "one"
    binding: NodePortBinding = "variable"


class NodeEdgeContract(BaseModel):
    model_config = ConfigDict(frozen=True)

    modes: tuple[NodeEdgeMode, ...] = ("control",)
    topology_modes: tuple[NodeEdgeMode, ...] = ("control",)
    allowed_source_handles: tuple[str, ...] = ()
    allowed_target_handles: tuple[str, ...] = ()

    @model_validator(mode="after")
    def validate_modes(self) -> "NodeEdgeContract":
        if len(set(self.modes)) != len(self.modes):
            raise ValueError("edge modes must be unique")
        if len(set(self.topology_modes)) != len(self.topology_modes):
            raise ValueError("topology modes must be unique")
        if any(mode not in self.modes for mode in self.topology_modes):
            raise ValueError("topology modes must be supported edge modes")
        return self

    def supports(self, mode: NodeEdgeMode) -> bool:
        return mode in self.modes


class NodeExecutionPolicy(BaseModel):
    model_config = ConfigDict(frozen=True)

    side_effect: NodeSideEffect = "unknown"
    deterministic: bool = False
    idempotent: bool = False
    external_io: bool = False
    can_wait: bool = False
    error_semantics: NodeErrorSemantics = "unknown"
    security_category: str = "legacy"


class NodeRetryPolicy(BaseModel):
    model_config = ConfigDict(frozen=True)

    supported: bool = False
    modes: tuple[NodeRetryMode, ...] = ("none",)
    max_attempts: tuple[int, ...] = ()
    backoff_seconds: tuple[int, ...] = ()

    @model_validator(mode="after")
    def validate_policy(self) -> "NodeRetryPolicy":
        if not self.supported:
            if self.modes != ("none",) or self.max_attempts or self.backoff_seconds:
                raise ValueError("unsupported retry policies cannot declare retry settings")
            return self
        if self.modes != ("none", "transient"):
            raise ValueError("supported retry policies must be transient-only")
        if self.max_attempts != (2, 3):
            raise ValueError("supported retry policies must allow 2 or 3 attempts")
        if self.backoff_seconds != (5, 30):
            raise ValueError("supported retry policies must use fixed 5/30 second backoff")
        return self


class NodeAvailabilityRule(BaseModel):
    model_config = ConfigDict(frozen=True)

    state: NodeAvailabilityState = "conditional"
    code: str = ""
    message: str = ""


class NodeAvailabilityPolicy(BaseModel):
    model_config = ConfigDict(frozen=True)

    workflow: NodeAvailabilityRule = Field(
        default_factory=lambda: NodeAvailabilityRule(state="allow")
    )
    xpert: NodeAvailabilityRule = Field(
        default_factory=lambda: NodeAvailabilityRule(state="allow")
    )
    goal: NodeAvailabilityRule = Field(
        default_factory=lambda: NodeAvailabilityRule(state="allow")
    )
    handoff: NodeAvailabilityRule = Field(
        default_factory=lambda: NodeAvailabilityRule(state="allow")
    )
    app: NodeAvailabilityRule = Field(default_factory=NodeAvailabilityRule)
    evaluation: NodeAvailabilityRule = Field(default_factory=NodeAvailabilityRule)
    evolution: NodeAvailabilityRule = Field(
        default_factory=lambda: NodeAvailabilityRule(state="deny")
    )


class NodeResourceContract(BaseModel):
    model_config = ConfigDict(frozen=True)

    kind: str
    id_field: str
    required: bool = True
    version_policy_field: str | None = None
    pinned_version_field: str | None = None
    dynamic_schema: bool = False


class NodePlannerContract(BaseModel):
    model_config = ConfigDict(frozen=True)

    enabled: bool = False
    support: NodePlannerSupport = "unsupported"
    compilation_mode: NodePlannerCompilationMode = "none"
    ir_version: int = 3
    adapter_version: str = ""
    task_binding: NodePlannerTaskBinding = "forbidden"
    default_data: dict[str, Any] = Field(default_factory=dict)
    config_constraints: dict[str, Any] = Field(default_factory=dict)
    ir_config_schema: dict[str, Any] = Field(default_factory=dict)


class NodeContract(BaseModel):
    model_config = ConfigDict(frozen=True)

    kind: str
    contract_status: NodeContractStatus = "compatibility"
    config_schema: dict[str, Any] = Field(default_factory=dict)
    ports: tuple[NodePortContract, ...] = ()
    edge: NodeEdgeContract = Field(default_factory=NodeEdgeContract)
    execution: NodeExecutionPolicy = Field(default_factory=NodeExecutionPolicy)
    execution_variants: dict[int, NodeExecutionPolicy] = Field(default_factory=dict)
    retry: NodeRetryPolicy = Field(default_factory=NodeRetryPolicy)
    availability: NodeAvailabilityPolicy = Field(default_factory=NodeAvailabilityPolicy)
    resources: tuple[NodeResourceContract, ...] = ()
    planner: NodePlannerContract = Field(default_factory=NodePlannerContract)
    deprecated: bool = False
    replacement_kind: str | None = None

    @model_validator(mode="after")
    def validate_complete_contract(self) -> "NodeContract":
        if self.contract_status == "complete" and not self.config_schema:
            raise ValueError(f"complete node contract {self.kind} needs config_schema")
        if self.planner.enabled and self.contract_status != "complete":
            raise ValueError("planner-enabled nodes need complete contracts")
        if self.planner.enabled and self.planner.support == "unsupported":
            raise ValueError("planner-enabled nodes cannot be unsupported")
        if any(version < 2 for version in self.execution_variants):
            raise ValueError("execution variants require contractVersion 2 or newer")
        return self

    def effective_execution(self, data: dict[str, Any] | None = None) -> NodeExecutionPolicy:
        raw_version = (data or {}).get("contractVersion")
        try:
            version = int(raw_version) if raw_version is not None else 1
        except (TypeError, ValueError):
            version = 0
        return self.execution_variants.get(version, self.execution)

    def compiler_payload(self) -> dict[str, Any]:
        return {
            "kind": self.kind,
            "contract_version": NODE_CONTRACT_VERSION,
            "config_schema": self.config_schema,
            "ports": [port.model_dump(mode="json") for port in self.ports],
            "edge": self.edge.model_dump(mode="json"),
            "retry": self.retry.model_dump(mode="json"),
            "resources": [resource.model_dump(mode="json") for resource in self.resources],
            "planner": {
                "support": self.planner.support,
                "compilation_mode": self.planner.compilation_mode,
                "ir_version": self.planner.ir_version,
                "adapter_version": self.planner.adapter_version,
                "task_binding": self.planner.task_binding,
                "ir_config_schema": self.planner.ir_config_schema,
            },
        }

    @property
    def compiler_checksum(self) -> str:
        return canonical_checksum(self.compiler_payload())

    @property
    def checksum(self) -> str:
        return canonical_checksum(self.model_dump(mode="json", exclude_none=True))

    def to_safe_payload(self) -> dict[str, Any]:
        payload = self.model_dump(mode="json", exclude_none=True)
        payload.update(
            {
                "contract_version": NODE_CONTRACT_VERSION,
                "checksum": self.checksum,
                "compiler_checksum": self.compiler_checksum,
            }
        )
        return payload


class WorkflowAgentPlannerConfig(BaseModel):
    model_config = ConfigDict(extra="forbid")

    role_prompt: str = Field(min_length=1, max_length=20_000)
    task_input: str = Field(min_length=1, max_length=8_000)
    model_id: str | None = Field(default=None, max_length=300)
    source_agent_id: str | None = Field(default=None, min_length=1, max_length=160)
    method_skill_ids: list[str] = Field(default_factory=list, max_length=1)

    @model_validator(mode="after")
    def validate_method_skill_ids(self) -> "WorkflowAgentPlannerConfig":
        if len(self.method_skill_ids) != len(set(self.method_skill_ids)):
            raise ValueError("method_skill_ids must be unique")
        if any(
            not re.fullmatch(r"[a-z0-9][a-z0-9-]{0,159}", item)
            for item in self.method_skill_ids
        ):
            raise ValueError("method_skill_ids contains an invalid Skill id")
        return self


class JsonSerializePlannerConfig(BaseModel):
    model_config = ConfigDict(extra="forbid")

    format: Literal["compact", "pretty"] = "compact"


class JsonDeserializePlannerConfig(BaseModel):
    model_config = ConfigDict(extra="forbid")

    expected_schema: WorkflowValueSchema


class VariableAggregatorPlannerConfig(BaseModel):
    model_config = ConfigDict(extra="forbid")

    output_fields: list[str] = Field(min_length=1, max_length=50)
    selection_policy: Literal["exactly_one_arrived"] | None = Field(default=None, exclude_if=lambda v: v is None)

    @model_validator(mode="after")
    def validate_output_fields(self) -> "VariableAggregatorPlannerConfig":
        pattern = re.compile(r"^[A-Za-z_][A-Za-z0-9_]{0,63}$")
        if any(not pattern.fullmatch(item) for item in self.output_fields):
            raise ValueError("output_fields must contain valid workflow field names")
        if len(self.output_fields) != len(set(self.output_fields)):
            raise ValueError("output_fields must be unique")
        if self.selection_policy and len(self.output_fields) != 2:
            raise ValueError("选择合流只允许同一组的两个出口。")
        return self


class DataAggregatePlannerMeasure(BaseModel):
    model_config = ConfigDict(extra="forbid")

    output_field: str = Field(pattern=r"^[A-Za-z_][A-Za-z0-9_]{0,63}$")
    operation: Literal["count", "sum", "avg", "min", "max"]
    source_field: str = Field(default="", max_length=64)

    @model_validator(mode="after")
    def validate_source_field(self) -> "DataAggregatePlannerMeasure":
        if self.operation == "count" and self.source_field:
            raise ValueError("count measures do not accept source_field")
        if self.operation != "count" and not self.source_field:
            raise ValueError("numeric measures require source_field")
        return self


class DataAggregatePlannerConfig(BaseModel):
    model_config = ConfigDict(extra="forbid")

    group_by_fields: list[str] = Field(default_factory=list, max_length=3)
    measures: list[DataAggregatePlannerMeasure] = Field(min_length=1, max_length=10)

    @model_validator(mode="after")
    def validate_fields(self) -> "DataAggregatePlannerConfig":
        if len(self.group_by_fields) != len(set(self.group_by_fields)):
            raise ValueError("group_by_fields must be unique")
        if any(not item or len(item) > 64 for item in self.group_by_fields):
            raise ValueError("group_by_fields must be non-empty top-level fields")
        output_fields = [item.output_field for item in self.measures]
        if len(output_fields) != len(set(output_fields)):
            raise ValueError("measure output fields must be unique")
        if set(output_fields) & set(self.group_by_fields):
            raise ValueError("measure output fields cannot replace group fields")
        return self


class DatasetComparePlannerConfig(BaseModel):
    model_config = ConfigDict(extra="forbid")

    key_fields: list[str] = Field(min_length=1, max_length=3)
    include_unchanged: bool = False

    @model_validator(mode="after")
    def validate_key_fields(self) -> "DatasetComparePlannerConfig":
        if len(self.key_fields) != len(set(self.key_fields)):
            raise ValueError("key_fields must be unique")
        if any(not item or len(item) > 64 for item in self.key_fields):
            raise ValueError("key_fields must be non-empty top-level fields")
        return self


class KnowledgeRetrievalPlannerConfig(BaseModel):
    model_config = ConfigDict(extra="forbid")

    top_k: int = Field(default=5, ge=1, le=10)
    return_mode: Literal["context", "result"] = "result"
    failure_action: Literal["stop", "error_output"] = "stop"
    retry_mode: Literal["none", "transient"] = "none"
    max_attempts: Literal[2, 3] = 2

    @model_validator(mode="after")
    def validate_retry(self) -> "KnowledgeRetrievalPlannerConfig":
        if self.retry_mode == "none" and self.max_attempts != 2:
            raise ValueError("max_attempts must remain 2 when retry_mode is none")
        return self


class VisionUnderstandingPlannerConfig(BaseModel):
    model_config = ConfigDict(extra="forbid", strict=True)

    pdf_page_strategy: Literal["all", "auto", "scanned_only"] = "all"
    max_pages: int = Field(default=10, ge=1, le=20)
    max_image_edge: int = Field(default=2048, ge=512, le=4096)
    failure_policy: Literal["continue_on_error", "strict"] = "continue_on_error"


def vision_understanding_result_schema() -> WorkflowValueSchema:
    """Return the authoritative typed workflow payload for Vision V2."""

    string_value = WorkflowValueSchema(type="string")
    integer_value = WorkflowValueSchema(type="integer")
    boolean_value = WorkflowValueSchema(type="boolean")
    block_value = WorkflowValueSchema(
        type="object",
        properties={
            "block_id": string_value,
            "kind": string_value,
            "text": string_value,
            "page_number": WorkflowValueSchema(type="integer", nullable=True),
            "source_block_id": string_value,
            "truncated": boolean_value,
        },
        required=(
            "block_id",
            "kind",
            "text",
            "page_number",
            "source_block_id",
            "truncated",
        ),
    )
    block_array = WorkflowValueSchema(type="array", items=block_value)
    asset_value = WorkflowValueSchema(
        type="object",
        properties={
            "asset_id": string_value,
            "filename": string_value,
            "format": string_value,
            "byte_size": integer_value,
            "sha256": string_value,
        },
        required=("asset_id", "filename", "format", "byte_size", "sha256"),
    )
    execution_summary_value = WorkflowValueSchema(
        type="object",
        properties={
            "model_calls": integer_value,
            "known_total_tokens": integer_value,
            "unverified_token_calls": integer_value,
            "token_usage_verified": boolean_value,
            "token_source": string_value,
            "uncertain_calls": integer_value,
        },
        required=(
            "model_calls",
            "known_total_tokens",
            "unverified_token_calls",
            "token_usage_verified",
            "token_source",
            "uncertain_calls",
        ),
    )
    properties = {
        "asset": asset_value,
        "model_id": string_value,
        "page_count": integer_value,
        "selected_page_count": integer_value,
        "processed_page_count": integer_value,
        "failed_page_count": integer_value,
        "block_count": integer_value,
        "blocks": block_array,
        "ocr": block_array,
        "visual_descriptions": block_array,
        "tables": block_array,
        "charts": block_array,
        "warnings": WorkflowValueSchema(type="array", items=string_value),
        "truncated": boolean_value,
        "provider_route_receipts": WorkflowValueSchema(
            type="array", items=WorkflowValueSchema(type="object")
        ),
        "execution_mode": string_value,
        "fallback_reason_codes": WorkflowValueSchema(
            type="array", items=string_value
        ),
        "contract_version": integer_value,
        "execution_summary": execution_summary_value,
    }
    return WorkflowValueSchema(
        type="object",
        properties=properties,
        required=tuple(properties),
    )


DataTableQueryOperator = Literal[
    "eq",
    "ne",
    "gt",
    "gte",
    "lt",
    "lte",
    "in",
    "contains",
    "is_null",
]


class DataTableQueryPredicatePlannerConfig(BaseModel):
    model_config = ConfigDict(extra="forbid")

    kind: Literal["predicate"] = "predicate"
    ref: str = Field(pattern=r"^[a-z][a-z0-9_-]{0,39}$")
    field: str = Field(pattern=r"^[A-Za-z_][A-Za-z0-9_]{0,63}$")
    operator: DataTableQueryOperator
    value_source: Literal["literal", "input", "none"] = "literal"
    value: Any = None

    @model_validator(mode="after")
    def validate_value_source(self) -> "DataTableQueryPredicatePlannerConfig":
        if self.operator == "is_null":
            if self.value_source != "none" or self.value is not None:
                raise ValueError("is_null predicates require value_source=none")
            return self
        if self.value_source == "none":
            raise ValueError("non-is_null predicates require a value source")
        if self.value_source == "input" and self.value is not None:
            raise ValueError("input predicates cannot include a literal value")
        if self.value_source == "literal" and self.value is None:
            raise ValueError("literal predicates require a non-null value")
        return self


class DataTableQueryFilterPlannerConfig(BaseModel):
    model_config = ConfigDict(extra="forbid")

    kind: Literal["group"] = "group"
    logic: Literal["and", "or"] = "and"
    items: list[
        "DataTableQueryFilterPlannerConfig | DataTableQueryPredicatePlannerConfig"
    ] = Field(min_length=1, max_length=20)


class DataTableQuerySortPlannerConfig(BaseModel):
    model_config = ConfigDict(extra="forbid")

    field: str = Field(pattern=r"^[A-Za-z_][A-Za-z0-9_]{0,63}$")
    direction: Literal["asc", "desc"] = "asc"


class DataTableQueryPlannerConfig(BaseModel):
    model_config = ConfigDict(extra="forbid")

    select_fields: list[str] = Field(default_factory=list, max_length=50)
    filter: DataTableQueryFilterPlannerConfig | DataTableQueryPredicatePlannerConfig | None = None
    sort: list[DataTableQuerySortPlannerConfig] = Field(default_factory=list, max_length=5)
    limit: int = Field(default=20, ge=1, le=200)
    return_mode: Literal["list", "first"] = "list"
    failure_action: Literal["stop", "error_output"] = "stop"
    retry_mode: Literal["none", "transient"] = "none"
    max_attempts: Literal[2, 3] = 2

    @model_validator(mode="after")
    def validate_query(self) -> "DataTableQueryPlannerConfig":
        field_pattern = re.compile(r"^[A-Za-z_][A-Za-z0-9_]{0,63}$")
        if any(not field_pattern.fullmatch(item) for item in self.select_fields):
            raise ValueError("select_fields contains an invalid field name")
        if len(self.select_fields) != len(set(self.select_fields)):
            raise ValueError("select_fields must be unique")
        if self.retry_mode == "none" and self.max_attempts != 2:
            raise ValueError("max_attempts must remain 2 when retry_mode is none")
        predicate_refs: list[str] = []

        def visit(
            item: DataTableQueryFilterPlannerConfig | DataTableQueryPredicatePlannerConfig,
            depth: int,
        ) -> None:
            if depth > 3:
                raise ValueError("filter depth cannot exceed 3")
            if isinstance(item, DataTableQueryPredicatePlannerConfig):
                predicate_refs.append(item.ref)
                return
            for child in item.items:
                visit(child, depth + 1)

        if self.filter is not None:
            visit(self.filter, 1)
        if len(predicate_refs) > 20:
            raise ValueError("filter cannot contain more than 20 predicates")
        if len(predicate_refs) != len(set(predicate_refs)):
            raise ValueError("predicate refs must be unique")
        return self

DATA_TABLE_WRITE_KINDS = frozenset({
    "data_table_insert", "data_table_update", "data_table_delete",
})
DATA_TABLE_SYSTEM_FIELDS = frozenset({
    "record_id", "created_at", "updated_at", "revision",
})


class DataTableWriteGrant(BaseModel):
    model_config = ConfigDict(extra="forbid", strict=True)

    table_id: str = Field(min_length=1, max_length=200)
    operations: list[Literal["insert", "update", "delete"]] = Field(min_length=1, max_length=3)
    writable_fields: list[str] = Field(default_factory=list, max_length=50)
    max_affected_rows: int = Field(default=1, ge=1, le=100)

    @model_validator(mode="after")
    def validate_grant(self) -> "DataTableWriteGrant":
        if not self.table_id.strip() or self.table_id != self.table_id.strip():
            raise ValueError("数据表授权必须使用准确的资源 ID。")
        if len(self.operations) != len(set(self.operations)):
            raise ValueError("数据表写入操作授权不得重复。")
        if len(self.writable_fields) != len(set(self.writable_fields)):
            raise ValueError("可写字段不得重复。")
        if any(
            not re.fullmatch(r"[A-Za-z][A-Za-z0-9_]{0,63}", name)
            or name in DATA_TABLE_SYSTEM_FIELDS
            for name in self.writable_fields
        ):
            raise ValueError("可写字段必须为业务字段，不得包含系统字段。")
        if set(self.operations) & {"insert", "update"} and not self.writable_fields:
            raise ValueError("插入或更新授权必须显式选择可写字段。")
        self.operations = sorted(self.operations)
        self.writable_fields = sorted(self.writable_fields)
        return self


class DataTableInsertPlannerConfig(BaseModel):
    model_config = ConfigDict(extra="forbid", strict=True)

    value_source: Literal["input", "literal"] = "input"
    values: dict[str, Any] | None = None

    @model_validator(mode="after")
    def validate_values(self) -> "DataTableInsertPlannerConfig":
        if self.value_source == "input" and self.values is not None:
            raise ValueError("输入对象模式不得夹带固定写入值。")
        if self.value_source == "literal" and self.values is None:
            raise ValueError("固定对象模式必须提供业务值。")
        if self.values is not None:
            if len(self.values) > 50 or any(
                not re.fullmatch(r"[A-Za-z][A-Za-z0-9_]{0,63}", name)
                or name in DATA_TABLE_SYSTEM_FIELDS
                for name in self.values
            ):
                raise ValueError("写入对象包含未知形态字段或系统字段。")
            try:
                encoded = json.dumps(self.values, ensure_ascii=False, allow_nan=False).encode("utf-8")
            except (ValueError, TypeError, UnicodeError):
                raise ValueError("业务值必须为 JSON-safe 对象。") from None
            if len(encoded) > 256 * 1024:
                raise ValueError("业务值超过 256 KiB 上限。")
        return self


class DataTableUpdatePlannerConfig(DataTableInsertPlannerConfig):
    filter: DataTableQueryFilterPlannerConfig | DataTableQueryPredicatePlannerConfig
    max_affected_rows: int = Field(default=1, ge=1, le=100)

    @model_validator(mode="after")
    def validate_update(self) -> "DataTableUpdatePlannerConfig":
        DataTableQueryPlannerConfig(filter=self.filter)
        if self.value_source == "literal" and not self.values:
            raise ValueError("更新业务值不得为空。")
        return self


class DataTableDeletePlannerConfig(BaseModel):
    model_config = ConfigDict(extra="forbid", strict=True)

    filter: DataTableQueryFilterPlannerConfig | DataTableQueryPredicatePlannerConfig
    max_affected_rows: int = Field(default=1, ge=1, le=100)

    @model_validator(mode="after")
    def validate_delete(self) -> "DataTableDeletePlannerConfig":
        DataTableQueryPlannerConfig(filter=self.filter)
        return self


def validate_controlled_write_authority(kind: str, data: dict[str, Any]) -> DataTableWriteGrant:
    """Validate persisted V2 authority without reading records or granting an environment."""
    if kind not in DATA_TABLE_WRITE_KINDS or type(data.get("contractVersion")) is not int or data["contractVersion"] != 2:
        raise ValueError("受控写入必须使用 V2 节点契约。")
    grant = DataTableWriteGrant.model_validate(data.get("writeGrant"))
    operation = kind.removeprefix("data_table_")
    if grant.table_id != data.get("tableId") or operation not in grant.operations:
        raise ValueError("写入操作不在该表的显式授权范围内。")
    version = data.get("pinnedSchemaVersion")
    checksum = data.get("pinnedSchemaChecksum")
    if data.get("versionPolicy") != "pinned" or type(version) is not int or version < 1 or not isinstance(checksum, str) or not re.fullmatch(r"[a-f0-9]{64}", checksum):
        raise ValueError("受控写入必须固定有效的 Schema 版本与校验和。")
    maximum = data.get("maxAffectedRows", 1)
    if type(maximum) is not int or not 1 <= maximum <= grant.max_affected_rows or (operation == "insert" and maximum != 1):
        raise ValueError("写入影响上限超过用户授权。")
    if data.get("failureAction", "stop") != "stop" or data.get("retryMode", "none") != "none" or data.get("maxAttempts") not in {None, ""}:
        raise ValueError("受控写入只允许失败停止，不允许自动重试。")
    if any(key in data for key in ("expectedRecords", "operationId", "isolationContext", "evaluationMode", "valueBindings")):
        raise ValueError("受控写入配置不能夹带记录身份、执行环境或旧式值绑定。")
    if operation != "insert" and not str(data.get("recordsVariable") or "").strip():
        raise ValueError("更新或删除必须绑定可信记录输入。")
    if operation != "delete":
        source = data.get("valueSource")
        if source == "input":
            if not str(data.get("valuesVariable") or "").strip() or data.get("literalValues") is not None:
                raise ValueError("业务值输入必须为唯一的类型化对象变量。")
        elif source == "literal":
            parsed = DataTableInsertPlannerConfig(value_source="literal", values=data.get("literalValues"))
            if set(parsed.values or {}) - set(grant.writable_fields):
                raise ValueError("固定业务值包含未授权字段。")
            if operation == "update" and not parsed.values:
                raise ValueError("更新字段不能为空。")
            if data.get("valuesVariable"):
                raise ValueError("固定业务值不能同时绑定变量。")
        else:
            raise ValueError("业务值来源无效。")
    if operation != "insert" and not isinstance(data.get("filter"), dict):
        raise ValueError("更新或删除必须配置缩小目标范围的条件。")
    return grant


class ConditionPlannerConfig(BaseModel):
    model_config = ConfigDict(extra="forbid")

    field: str = Field(default="", max_length=64)
    operator: Literal[
        "equals",
        "not_equals",
        "gt",
        "gte",
        "lt",
        "lte",
        "contains",
        "in",
        "is_null",
    ]
    value_type: Literal["text", "number", "boolean", "null", "json"] = "null"
    value: Any = None

    @model_validator(mode="after")
    def validate_comparison(self) -> "ConditionPlannerConfig":
        if self.operator != "is_null" and "value" not in self.model_fields_set:
            raise ValueError("non-is_null condition operators require value")
        from .control_data import validate_comparison_rule

        rule: dict[str, Any] = {
            "field": self.field,
            "operator": self.operator,
            "valueType": self.value_type,
        }
        if self.operator != "is_null":
            rule["value"] = self.value
        validate_comparison_rule(rule, allow_field=True)
        return self


class MultiRoutePlannerRule(BaseModel):
    model_config = ConfigDict(extra="forbid")

    label: str = Field(min_length=1, max_length=80)
    operator: Literal[
        "equals",
        "not_equals",
        "gt",
        "gte",
        "lt",
        "lte",
        "contains",
        "in",
        "is_null",
    ]
    value_type: Literal["text", "number", "boolean", "null", "json"] = "null"
    value: Any = None

    @model_validator(mode="after")
    def validate_comparison(self) -> "MultiRoutePlannerRule":
        if self.operator != "is_null" and "value" not in self.model_fields_set:
            raise ValueError("non-is_null route operators require value")
        from .control_data import validate_comparison_rule

        rule: dict[str, Any] = {
            "operator": self.operator,
            "valueType": self.value_type,
        }
        if self.operator != "is_null":
            rule["value"] = self.value
        validate_comparison_rule(rule, allow_field=False)
        return self


class MultiRoutePlannerConfig(BaseModel):
    model_config = ConfigDict(extra="forbid")

    routes: list[MultiRoutePlannerRule] = Field(min_length=2, max_length=8)


class DataMergePlannerConfig(BaseModel):
    model_config = ConfigDict(extra="forbid")

    merge_mode: Literal["append", "keyed_join"] = "append"
    key_fields: list[str] = Field(default_factory=list, max_length=3)

    @model_validator(mode="after")
    def validate_keys(self) -> "DataMergePlannerConfig":
        if len(self.key_fields) != len(set(self.key_fields)):
            raise ValueError("key_fields must be unique")
        if any(not item or len(item) > 64 for item in self.key_fields):
            raise ValueError("key_fields must be non-empty top-level fields")
        if self.merge_mode == "append" and self.key_fields:
            raise ValueError("append mode does not accept key_fields")
        if self.merge_mode == "keyed_join" and not 1 <= len(self.key_fields) <= 3:
            raise ValueError("keyed_join requires one to three key_fields")
        return self


class TerminateErrorPlannerConfig(BaseModel):
    model_config = ConfigDict(extra="forbid")

    error_code: str = Field(pattern=r"^[A-Z][A-Z0-9_]{0,63}$")
    message: str = Field(min_length=1, max_length=2_000)

    @model_validator(mode="after")
    def validate_safe_message(self) -> "TerminateErrorPlannerConfig":
        from .control_data import validate_terminate_error_config

        validate_terminate_error_config(self.error_code, self.message)
        return self


@dataclass(frozen=True, slots=True)
class NodePolicyDecision:
    allowed: bool
    conditional: bool
    code: str = ""
    message: str = ""


class NodeContractRegistry:
    def __init__(self, contracts: list[NodeContract]) -> None:
        self._contracts: dict[str, NodeContract] = {}
        for contract in contracts:
            if contract.kind in self._contracts:
                raise ValueError(f"duplicate node contract: {contract.kind}")
            self._contracts[contract.kind] = contract
        expected = set(get_args(NativeNodeKind))
        missing = expected - set(self._contracts)
        extra = set(self._contracts) - expected
        if missing or extra:
            raise ValueError(
                "node contract coverage mismatch; "
                f"missing={sorted(missing)}, extra={sorted(extra)}"
            )

    def kinds(self) -> set[str]:
        return set(self._contracts)

    def list(self) -> list[NodeContract]:
        return [self._contracts[kind] for kind in sorted(self._contracts)]

    def get(self, kind: str) -> NodeContract | None:
        return self._contracts.get(kind)

    def require(self, kind: str) -> NodeContract:
        contract = self.get(kind)
        if contract is None:
            raise KeyError(f"unknown workflow node kind: {kind}")
        return contract

    @property
    def checksum(self) -> str:
        return canonical_checksum(
            [contract.to_safe_payload() for contract in self.list()]
        )

    def to_safe_payload(self) -> dict[str, Any]:
        return {
            "contract_version": NODE_CONTRACT_VERSION,
            "contract_checksum": self.checksum,
            "items": [contract.to_safe_payload() for contract in self.list()],
        }


class NodePolicyService:
    def __init__(self, registry: NodeContractRegistry) -> None:
        self.registry = registry

    def decision(self, kind: str, entrypoint: str, *, node_data: dict[str, Any] | None = None) -> NodePolicyDecision:
        if entrypoint == "readonly_subworkflow":
            return self._readonly_subworkflow_decision(kind, node_data or {})
        contract = self.registry.get(kind)
        if contract is None:
            return NodePolicyDecision(
                allowed=False,
                conditional=False,
                code="unknown_node_kind",
                message=f"Unknown workflow node kind: {kind}.",
            )
        rule = getattr(contract.availability, entrypoint, None)
        if not isinstance(rule, NodeAvailabilityRule):
            return NodePolicyDecision(
                allowed=False,
                conditional=False,
                code="unknown_node_entrypoint",
                message=f"Unknown node entrypoint: {entrypoint}.",
            )
        if kind == "vision_understanding" and entrypoint == "evaluation":
            data = node_data or {}
            if type(data.get("contractVersion")) is not int or data["contractVersion"] != 2:
                return NodePolicyDecision(
                    allowed=False,
                    conditional=False,
                    code="evaluation_vision_v2_required",
                    message="附件评测仅允许视觉 V2 节点，旧节点不自动升级。",
                )
        if kind in DATA_TABLE_WRITE_KINDS and entrypoint not in {"app", "evolution"}:
            data = node_data or {}
            if data.get("contractVersion") == 2:
                try:
                    validate_controlled_write_authority(kind, data)
                except (ValueError, TypeError) as exc:
                    return NodePolicyDecision(allowed=False, conditional=False, code="controlled_write_contract_invalid", message=str(exc))
                return NodePolicyDecision(
                    allowed=True, conditional=True,
                    code="evaluation_write_isolation_required" if entrypoint == "evaluation" else "controlled_write_preflight_required",
                    message="受控写入需要可信记录、固定 Schema 和执行环境校验；评测仅允许服务端隔离实例。",
                )
            if entrypoint == "evaluation":
                return NodePolicyDecision(allowed=False, conditional=False, code="evaluation_write_v2_required", message="写入评测仅允许受控 V2 节点，旧节点不自动升级。")
        return NodePolicyDecision(
            allowed=rule.state != "deny",
            conditional=rule.state == "conditional",
            code=rule.code,
            message=rule.message,
        )

    def _readonly_subworkflow_decision(self, kind: str, data: dict[str, Any]) -> NodePolicyDecision:
        from jsonschema import Draft202012Validator
        from .retry_policy import effective_can_wait

        def deny(code: str, message: str) -> NodePolicyDecision:
            return NodePolicyDecision(allowed=False, conditional=False, code=code, message=message)

        contract = self.registry.get(kind)
        if contract is None or contract.contract_status != "complete" or contract.deprecated:
            return deny("SUBWORKFLOW_CONTRACT_UNSUPPORTED", "子流程含未知、兼容或已弃用的节点契约。")
        # Check every node, including disconnected bindings. A disabled flag or
        # inactive branch must not turn a potentially effectful body read-only.
        if kind in {"invoke_workflow", "iteration", "external_xpert", "toolset_resource",
                    "plugin_resource", "runtime_middleware", "http_request", "vision_understanding"}:
            return deny("SUBWORKFLOW_CAPABILITY_FORBIDDEN", "本阶段子流程不允许该委托、工具、网络或扩展能力。")
        if "contractVersion" in data and type(data["contractVersion"]) is not int:
            return deny("SUBWORKFLOW_CONFIG_INVALID", "节点执行版本必须是整数。")
        if not Draft202012Validator(contract.config_schema).is_valid(data):
            return deny("SUBWORKFLOW_CONFIG_INVALID", "节点配置不符合当前契约。")
        if data.get("retryMode", "none") not in (None, "", "none") or effective_can_wait(data, contract):
            return deny("SUBWORKFLOW_WAIT_FORBIDDEN", "本阶段子流程不允许等待或持久重试。")
        if kind in {"json_serialize", "json_deserialize", "variable_aggregator"} and data.get("contractVersion") != 2:
            return deny("SUBWORKFLOW_TYPED_V2_REQUIRED", "本阶段子流程要求类型化 V2 配置，不自动升级旧节点。")
        policy = contract.effective_execution(data)
        if policy.can_wait or policy.side_effect not in {"none", "read", "external_read"}:
            return deny("SUBWORKFLOW_EFFECT_FORBIDDEN", "子流程包含写入、等待、代码执行或未知效果。")
        if kind == "workflow_call_entry":
            if policy.side_effect != "none" or policy.external_io or not policy.idempotent or contract.resources:
                return deny("SUBWORKFLOW_EFFECT_FORBIDDEN", "子流程调用入口不再满足无副作用输入契约。")
            return NodePolicyDecision(allowed=True, conditional=True, code="SUBWORKFLOW_FIXED_INPUT_REQUIRED",
                                      message="调用入口只接收固定输入，执行时必须核验发生标识与输入摘要。")
        if kind in {"llm", "workflow_agent"}:
            allowed_fields = {"modelId", "outputVariable"} | (
                {"prompt"} if kind == "llm" else {"rolePrompt", "taskInput"}
            ) | {
                "kind", "title", "description", "toolMode", "maxIterations", "temperature", "maxTokens",
                "plannerRef", "plannerOutcomeMapV1",
            }
            if set(data) - allowed_fields or data.get("toolMode", "none") != "none":
                return deny("SUBWORKFLOW_MODEL_EXTENSION_FORBIDDEN", "模型节点必须关闭工具，且不得夹带未审计的扩展配置。")
            if policy.security_category != "model" or policy.side_effect != "external_read":
                return deny("SUBWORKFLOW_EFFECT_FORBIDDEN", "模型节点效果契约发生变化。")
            model_id = data.get("modelId")
            if not isinstance(model_id, str) or not model_id.strip() or len(model_id) > 256 or "{" in model_id:
                return deny("SUBWORKFLOW_MODEL_INVALID", "子流程必须固定模型身份，不能从输入构造模型。")
            return NodePolicyDecision(allowed=True, conditional=True, code="SUBWORKFLOW_MODEL_BUDGET_REQUIRED",
                                      message="结构许可不授权外发，执行前仍需模型授权及持久根预算。")
        if kind in {"knowledge_retrieval", "knowledge_base", "data_table_query"}:
            if kind == "knowledge_retrieval" and data.get("contractVersion") != 2:
                return deny("SUBWORKFLOW_TYPED_V2_REQUIRED", "子流程知识检索仅允许显式 V2 契约。")
            if kind == "data_table_query" and (
                data.get("versionPolicy") != "pinned"
                or type(data.get("pinnedSchemaVersion")) is not int
                or data["pinnedSchemaVersion"] < 1
            ):
                return deny("SUBWORKFLOW_SCHEMA_PIN_REQUIRED", "子流程查询必须固定具体 Schema 版本。")
            return NodePolicyDecision(allowed=True, conditional=True, code="SUBWORKFLOW_RESOURCE_CHECK_REQUIRED",
                                      message="只读资源必须另经服务端资源授权、版本及 Schema 权威校验。")
        if (policy.side_effect != "none" or policy.external_io or not policy.deterministic
                or contract.resources or policy.security_category not in {
                    "input", "output", "control", "data", "transform", "metadata", "private_subworkflow_entry",
                }):
            return deny("SUBWORKFLOW_EFFECT_UNPROVEN", "无法证明该配置只做受限纯计算。")
        return NodePolicyDecision(allowed=True, conditional=False, code="SUBWORKFLOW_PURE_NODE",
                                  message="节点满足受限纯计算契约。")

    def evolution_control_kinds(self) -> set[str]:
        return {
            contract.kind
            for contract in self.registry.list()
            if contract.contract_status == "complete"
            and contract.planner.enabled
            and contract.planner.support == "full"
            and contract.planner.compilation_mode == "adapter"
            and contract.planner.task_binding == "required"
            and contract.availability.evolution.state == "allow"
        }


def _object_schema(
    properties: dict[str, Any] | None = None,
    *,
    required: list[str] | None = None,
    additional_properties: bool = True,
) -> dict[str, Any]:
    return {
        "type": "object",
        "properties": dict(properties or {}),
        "required": list(required or []),
        "additionalProperties": additional_properties,
    }


def _rule(
    state: NodeAvailabilityState,
    *,
    code: str = "",
    message: str = "",
) -> NodeAvailabilityRule:
    return NodeAvailabilityRule(state=state, code=code, message=message)


def _availability(
    *,
    app: NodeAvailabilityRule | None = None,
    evaluation: NodeAvailabilityRule | None = None,
    evolution: NodeAvailabilityRule | None = None,
) -> NodeAvailabilityPolicy:
    return NodeAvailabilityPolicy(
        app=app or _rule("conditional"),
        evaluation=evaluation or _rule("conditional"),
        evolution=evolution or _rule("deny"),
    )


def _planner(
    *,
    enabled: bool = False,
    support: NodePlannerSupport = "unsupported",
    compilation_mode: NodePlannerCompilationMode = "none",
    adapter_version: str = "",
    task_binding: NodePlannerTaskBinding = "forbidden",
    default_data: dict[str, Any] | None = None,
    constraints: dict[str, Any] | None = None,
    ir_config_schema: dict[str, Any] | None = None,
) -> NodePlannerContract:
    return NodePlannerContract(
        enabled=enabled,
        support=support,
        compilation_mode=compilation_mode,
        adapter_version=adapter_version,
        task_binding=task_binding,
        default_data=dict(default_data or {}),
        config_constraints=dict(constraints or {}),
        ir_config_schema=dict(ir_config_schema or {}),
    )


def _compatibility_contract(kind: str) -> NodeContract:
    return NodeContract(
        kind=kind,
        config_schema=_object_schema(),
        planner=_planner(),
    )


def _complete_contracts() -> dict[str, NodeContract]:
    any_value = WorkflowValueSchema()
    string_value = WorkflowValueSchema(type="string")
    object_value = WorkflowValueSchema(type="object")
    array_object_value = WorkflowValueSchema(type="array", items=object_value)
    planner_adapter_version = "node-contract-v3"
    contracts: dict[str, NodeContract] = {}
    private_file_availability = NodeAvailabilityPolicy(
        workflow=_rule("allow"),
        xpert=_rule("allow"),
        goal=_rule("deny"),
        handoff=_rule("deny"),
        app=_rule(
            "deny",
            code="public_file_node_forbidden",
            message="Public Xpert Apps cannot deploy workflow file nodes.",
        ),
        evaluation=_rule(
            "deny",
            code="evaluation_file_node_forbidden",
            message="Evaluation does not allow workflow file nodes.",
        ),
        evolution=_rule(
            "deny",
            code="evolution_file_node_forbidden",
            message="Evolution does not allow workflow file nodes.",
        ),
    )
    private_content_availability = NodeAvailabilityPolicy(
        workflow=_rule("allow"),
        xpert=_rule("allow"),
        goal=_rule("deny"),
        handoff=_rule("deny"),
        app=_rule(
            "deny",
            code="public_content_parser_forbidden",
            message="Public Xpert Apps cannot deploy content parser nodes.",
        ),
        evaluation=_rule(
            "deny",
            code="evaluation_content_parser_forbidden",
            message="Evaluation does not allow content parser nodes.",
        ),
        evolution=_rule(
            "deny",
            code="evolution_content_parser_forbidden",
            message="Evolution does not allow content parser nodes.",
        ),
    )

    contracts["input"] = NodeContract(
        kind="input",
        contract_status="complete",
        config_schema=_object_schema(
            {
                "variableName": {"type": "string"},
                "historyVariable": {"type": "string"},
            }
        ),
        ports=(
            NodePortContract(
                name="user_input", direction="output", value_schema=string_value
            ),
            NodePortContract(
                name="conversation_history",
                direction="output",
                value_schema=WorkflowValueSchema(
                    type="array", items=WorkflowValueSchema(type="object")
                ),
                required=False,
            ),
        ),
        execution=NodeExecutionPolicy(
            side_effect="none",
            deterministic=True,
            idempotent=True,
            error_semantics="fail_closed",
            security_category="input",
        ),
        planner=_planner(
            enabled=True,
            support="full",
            compilation_mode="compiler_managed",
            default_data={"variableName": "user_input"},
        ),
    )
    deployment_only_availability = NodeAvailabilityPolicy(
        workflow=_rule("allow"),
        xpert=_rule(
            "deny",
            code="deployment_node_xpert_forbidden",
            message="Independent deployment nodes are unavailable in Xpert workflows.",
        ),
        goal=_rule("deny"),
        handoff=_rule("deny"),
        app=_rule("deny"),
        evaluation=_rule("deny"),
        evolution=_rule("deny"),
    )
    event_value = WorkflowValueSchema(type="object")
    contracts["scheduled_start"] = NodeContract(
        kind="scheduled_start",
        contract_status="complete",
        config_schema=_object_schema(
            {
                "scheduleType": {"type": "string", "enum": ["once", "interval", "cron"]},
                "onceAt": {"type": "string"},
                "intervalSeconds": {"type": "integer", "minimum": 30, "maximum": 31_536_000},
                "cronExpression": {"type": "string"},
                "timezone": {"type": "string"},
                "eventVariable": {"type": "string"},
            },
            required=["scheduleType", "timezone", "eventVariable"],
        ),
        ports=(NodePortContract(name="event", direction="output", value_schema=event_value),),
        execution=NodeExecutionPolicy(
            side_effect="none",
            deterministic=False,
            idempotent=True,
            error_semantics="fail_closed",
            security_category="private_trigger",
        ),
        availability=deployment_only_availability,
        planner=_planner(),
    )
    contracts["http_event_entry"] = NodeContract(
        kind="http_event_entry",
        contract_status="complete",
        config_schema=_object_schema(
            {
                "eventVariable": {"type": "string"},
                "bodyVariable": {"type": "string"},
                "acceptedContentType": {
                    "type": "string",
                    "enum": ["both", "json", "text"],
                },
                "maxBodyBytes": {
                    "type": "integer",
                    "minimum": 1_024,
                    "maximum": 1_048_576,
                },
            },
            required=["eventVariable"],
        ),
        ports=(
            NodePortContract(name="event", direction="output", value_schema=event_value),
            NodePortContract(name="body", direction="output", value_schema=any_value),
        ),
        execution=NodeExecutionPolicy(
            side_effect="external_read",
            deterministic=False,
            idempotent=True,
            external_io=True,
            error_semantics="fail_closed",
            security_category="private_webhook",
        ),
        availability=deployment_only_availability,
        planner=_planner(),
    )
    form_option_schema = _object_schema(
        {
            "id": {"type": "string", "pattern": r"^option_[A-Za-z0-9_-]{1,55}$"},
            "value": {"type": "string", "pattern": r"^[A-Za-z0-9][A-Za-z0-9_.:-]{0,63}$"},
            "label": {"type": "string", "minLength": 1, "maxLength": 120},
        },
        required=["id", "value", "label"],
        additional_properties=False,
    )
    form_field_schema = _object_schema(
        {
            "id": {"type": "string", "pattern": r"^field_[A-Za-z0-9_-]{1,56}$"},
            "outputVariable": {"type": "string"},
            "label": {"type": "string", "minLength": 1, "maxLength": 120},
            "helpText": {"type": "string", "maxLength": 500},
            "placeholder": {"type": "string", "maxLength": 200},
            "type": {
                "type": "string",
                "enum": [
                    "short_text",
                    "long_text",
                    "email",
                    "number",
                    "boolean",
                    "date",
                    "single_select",
                    "multi_select",
                ],
            },
            "required": {"type": "boolean"},
            "options": {
                "type": "array",
                "items": form_option_schema,
                "maxItems": 20,
            },
        },
        required=[
            "id",
            "outputVariable",
            "label",
            "helpText",
            "placeholder",
            "type",
            "required",
            "options",
        ],
        additional_properties=False,
    )
    contracts["form_event_entry"] = NodeContract(
        kind="form_event_entry",
        contract_status="complete",
        config_schema=_object_schema(
            {
                "kind": {"type": "string", "const": "form_event_entry"},
                "contractVersion": {"type": "integer", "const": 1},
                "formTitle": {"type": "string", "minLength": 1, "maxLength": 120},
                "formDescription": {"type": "string", "maxLength": 1000},
                "submitLabel": {"type": "string", "minLength": 1, "maxLength": 40},
                "privacyNotice": {"type": "string", "maxLength": 1000},
                "successTitle": {"type": "string", "minLength": 1, "maxLength": 120},
                "successMessage": {"type": "string", "minLength": 1, "maxLength": 1000},
                "theme": {"type": "string", "enum": ["light", "dark"]},
                "eventVariable": {"type": "string"},
                "submissionVariable": {"type": "string"},
                "fields": {
                    "type": "array",
                    "items": form_field_schema,
                    "minItems": 1,
                    "maxItems": 30,
                },
            },
            required=[
                "contractVersion",
                "formTitle",
                "formDescription",
                "submitLabel",
                "privacyNotice",
                "successTitle",
                "successMessage",
                "theme",
                "eventVariable",
                "submissionVariable",
                "fields",
            ],
            additional_properties=False,
        ),
        ports=(
            NodePortContract(name="event", direction="output", value_schema=event_value),
            NodePortContract(name="submission", direction="output", value_schema=object_value),
        ),
        execution=NodeExecutionPolicy(
            side_effect="external_read",
            deterministic=False,
            idempotent=True,
            external_io=True,
            error_semantics="fail_closed",
            security_category="public_form",
        ),
        availability=deployment_only_availability,
        planner=_planner(),
    )
    contracts["rss_event_entry"] = NodeContract(
        kind="rss_event_entry",
        contract_status="complete",
        config_schema=_object_schema(
            {
                "kind": {"type": "string", "const": "rss_event_entry"},
                "title": {"type": "string"},
                "description": {"type": "string"},
                "contractVersion": {"type": "integer", "const": 1},
                "feedUrl": {
                    "type": "string",
                    "minLength": 1,
                    "maxLength": 2048,
                    "pattern": r"^https://",
                },
                "pollIntervalMinutes": {
                    "type": "integer",
                    "minimum": 5,
                    "maximum": 1440,
                },
                "eventVariable": {"type": "string"},
                "itemVariable": {"type": "string"},
            },
            required=[
                "contractVersion",
                "feedUrl",
                "pollIntervalMinutes",
                "eventVariable",
                "itemVariable",
            ],
            additional_properties=False,
        ),
        ports=(
            NodePortContract(name="event", direction="output", value_schema=event_value),
            NodePortContract(name="item", direction="output", value_schema=object_value),
        ),
        execution=NodeExecutionPolicy(
            side_effect="external_read",
            deterministic=False,
            idempotent=True,
            external_io=True,
            error_semantics="fail_closed",
            security_category="public_feed",
        ),
        availability=deployment_only_availability,
        planner=_planner(),
    )
    contracts["email_event_entry"] = NodeContract(
        kind="email_event_entry",
        contract_status="complete",
        config_schema=_object_schema(
            {
                "kind": {"type": "string", "const": "email_event_entry"},
                "title": {"type": "string"},
                "description": {"type": "string"},
                "contractVersion": {"type": "integer", "const": 1},
                "host": {
                    "type": "string",
                    "minLength": 1,
                    "maxLength": 253,
                    "pattern": r"^[A-Za-z0-9.-]+$",
                },
                "credentialId": {
                    "type": "string",
                    "pattern": r"^cred_[0-9a-f]{32}$",
                },
                "pollIntervalMinutes": {
                    "type": "integer",
                    "minimum": 5,
                    "maximum": 1440,
                },
                "eventVariable": {"type": "string"},
                "messageVariable": {"type": "string"},
                "contentVariable": {"type": "string"},
            },
            required=[
                "contractVersion",
                "host",
                "credentialId",
                "pollIntervalMinutes",
                "eventVariable",
                "messageVariable",
                "contentVariable",
            ],
            additional_properties=False,
        ),
        ports=(
            NodePortContract(name="event", direction="output", value_schema=event_value),
            NodePortContract(name="message", direction="output", value_schema=object_value),
            NodePortContract(name="content", direction="output", value_schema=string_value),
        ),
        execution=NodeExecutionPolicy(
            side_effect="external_read",
            deterministic=False,
            idempotent=True,
            external_io=True,
            error_semantics="fail_closed",
            security_category="private_email",
        ),
        availability=deployment_only_availability,
        planner=_planner(),
    )
    contracts["failure_event_entry"] = NodeContract(
        kind="failure_event_entry",
        contract_status="complete",
        config_schema=_object_schema(
            {
                "sourceProjectIds": {
                    "type": "array",
                    "items": {
                        "type": "string",
                        "pattern": r"^wf_[a-f0-9]{32}$",
                    },
                    "minItems": 1,
                    "maxItems": 50,
                    "uniqueItems": True,
                },
                "eventVariable": {"type": "string"},
            },
            required=["sourceProjectIds", "eventVariable"],
        ),
        ports=(NodePortContract(name="event", direction="output", value_schema=event_value),),
        execution=NodeExecutionPolicy(
            side_effect="none",
            deterministic=False,
            idempotent=True,
            error_semantics="fail_closed",
            security_category="private_trigger",
        ),
        availability=deployment_only_availability,
        planner=_planner(),
    )
    contracts["workflow_call_entry"] = NodeContract(
        kind="workflow_call_entry",
        contract_status="complete",
        config_schema=_object_schema(
            {"eventVariable": {"type": "string"}},
            required=["eventVariable"],
        ),
        ports=(NodePortContract(name="event", direction="output", value_schema=event_value),),
        execution=NodeExecutionPolicy(
            side_effect="none",
            deterministic=False,
            idempotent=True,
            error_semantics="fail_closed",
            security_category="private_subworkflow_entry",
        ),
        availability=deployment_only_availability,
        planner=_planner(),
    )
    binding_schema = {
        "type": "object",
        "properties": {
            "source": {"type": "string", "enum": ["literal", "variable"]},
            "value": {},
            "variable": {"type": "string"},
        },
        "required": ["source"],
        "additionalProperties": False,
    }
    contracts["invoke_workflow"] = NodeContract(
        kind="invoke_workflow",
        contract_status="complete",
        config_schema=_object_schema(
            {
                "targetProjectId": {
                    "type": "string",
                    "pattern": r"^wf_[a-f0-9]{32}$",
                },
                "targetVersion": {"type": "integer", "minimum": 1},
                "inputBindings": {
                    "type": "object",
                    "additionalProperties": binding_schema,
                },
                "resultVariable": {"type": "string"},
                "timeoutSeconds": {"type": "integer", "minimum": 1, "maximum": 60},
            },
            required=[
                "targetProjectId",
                "targetVersion",
                "inputBindings",
                "resultVariable",
                "timeoutSeconds",
            ],
        ),
        ports=(
            NodePortContract(name="inputs", direction="input", value_schema=object_value),
            NodePortContract(name="result", direction="output", value_schema=object_value),
        ),
        execution=NodeExecutionPolicy(
            side_effect="external_write",
            deterministic=False,
            idempotent=False,
            external_io=True,
            can_wait=False,
            error_semantics="fail_closed",
            security_category="private_subworkflow_call",
        ),
        availability=deployment_only_availability,
        planner=_planner(),
    )
    contracts["suspend_wait"] = NodeContract(
        kind="suspend_wait",
        contract_status="complete",
        config_schema=_object_schema(
            {
                "waitMode": {"type": "string", "enum": ["duration", "until"]},
                "durationSeconds": {"type": "integer", "minimum": 1, "maximum": 2_592_000},
                "untilTemplate": {"type": "string"},
                "untilInputMode": {"type": "string", "enum": ["fixed", "template"]},
                "untilTimezone": {"type": "string"},
                "outputVariable": {"type": "string"},
            },
            required=["waitMode", "outputVariable"],
        ),
        ports=(
            NodePortContract(name="input", direction="input", value_schema=any_value, required=False),
            NodePortContract(name="resumed", direction="output", value_schema=event_value),
        ),
        execution=NodeExecutionPolicy(
            side_effect="none",
            deterministic=False,
            idempotent=True,
            can_wait=True,
            error_semantics="fail_closed",
            security_category="durable_timer",
        ),
        availability=deployment_only_availability,
        planner=_planner(),
    )
    contracts["http_event_reply"] = NodeContract(
        kind="http_event_reply",
        contract_status="complete",
        config_schema=_object_schema(
            {
                "statusCode": {"type": "integer", "minimum": 200, "maximum": 599},
                "responseBodyType": {"type": "string", "enum": ["text", "json"]},
                "bodyTemplate": {"type": "string"},
            },
            required=["statusCode", "responseBodyType"],
        ),
        ports=(NodePortContract(name="response", direction="input", value_schema=any_value, required=False),),
        execution=NodeExecutionPolicy(
            side_effect="none",
            deterministic=True,
            idempotent=True,
            error_semantics="fail_closed",
            security_category="private_webhook_reply",
        ),
        availability=deployment_only_availability,
        planner=_planner(),
    )
    comparison_rule_properties = {
        "operator": {
            "type": "string",
            "enum": [
                "equals",
                "not_equals",
                "gt",
                "gte",
                "lt",
                "lte",
                "contains",
                "in",
                "is_null",
            ],
        },
        "valueType": {
            "type": "string",
            "enum": ["text", "number", "boolean", "null", "json"],
        },
        "value": {},
    }
    route_rule_schema = _object_schema(
        {
            "id": {"type": "string", "pattern": r"^route_[1-8]$"},
            "label": {"type": "string", "minLength": 1, "maxLength": 80},
            **comparison_rule_properties,
        },
        required=["id", "label", "operator"],
        additional_properties=False,
    )
    filter_rule_schema = _object_schema(
        {
            "field": {"type": "string", "maxLength": 64},
            **comparison_rule_properties,
        },
        required=["operator"],
        additional_properties=False,
    )
    condition_v1_schema = _object_schema(
        {
            "conditionVariable": {"type": "string"},
            "conditionOperator": {"type": "string", "enum": ["equals", "contains"]},
            "conditionValue": {"type": "string"},
        },
        required=["conditionVariable", "conditionOperator", "conditionValue"],
    )
    condition_v2_schema = _object_schema(
        {
            "contractVersion": {"const": 2},
            "inputVariable": {"type": "string"},
            "field": {"type": "string", "maxLength": 64},
            **comparison_rule_properties,
        },
        required=["contractVersion", "inputVariable", "operator"],
    )
    condition_v2_schema["allOf"] = [
        {
            "if": {"properties": {"operator": {"const": "is_null"}}},
            "then": {},
            "else": {"required": ["valueType", "value"]},
        }
    ]
    contracts["condition"] = NodeContract(
        kind="condition",
        contract_status="complete",
        config_schema={
            "type": "object",
            "anyOf": [condition_v1_schema, condition_v2_schema],
        },
        ports=(
            NodePortContract(
                name="value",
                direction="input",
                value_schema=any_value,
                required=True,
            ),
        ),
        edge=NodeEdgeContract(allowed_source_handles=("true", "false")),
        execution=NodeExecutionPolicy(
            side_effect="none",
            deterministic=True,
            idempotent=True,
            error_semantics="fail_closed",
            security_category="control",
        ),
        planner=_planner(
            enabled=True,
            support="full",
            compilation_mode="adapter",
            adapter_version=planner_adapter_version,
            task_binding="forbidden",
            default_data={
                "field": "",
                "operator": "equals",
                "value_type": "text",
                "value": "",
            },
            ir_config_schema=ConditionPlannerConfig.model_json_schema(),
        ),
    )
    code_v2_schema = _object_schema(
        {
            "contractVersion": {"const": 2},
            "operation": {
                "type": "string",
                "enum": ["upper", "lower", "replace", "concat"],
            },
            "inputVariable": {
                "type": "string",
                "pattern": r"^[A-Za-z_][A-Za-z0-9_]{0,63}$",
            },
            "outputVariable": {
                "type": "string",
                "pattern": r"^[A-Za-z_][A-Za-z0-9_]{0,63}$",
            },
            "replaceFrom": {"type": "string", "maxLength": 100_000},
            "replaceTo": {"type": "string", "maxLength": 100_000},
            "concatValue": {"type": "string", "maxLength": 100_000},
        },
        required=["contractVersion", "operation", "inputVariable", "outputVariable"],
    )
    code_v2_schema["allOf"] = [
        {
            "if": {
                "properties": {"operation": {"const": "replace"}},
                "required": ["operation"],
            },
            "then": {"required": ["replaceFrom", "replaceTo"]},
        },
        {
            "if": {
                "properties": {"operation": {"const": "concat"}},
                "required": ["operation"],
            },
            "then": {"required": ["concatValue"]},
        },
    ]
    code_v2_schema["not"] = {
        "anyOf": [
            {"required": [field]}
            for field in (
                "codeOperation",
                "codeInputVariable",
                "codeOutputVariable",
                "pythonCode",
            )
        ]
    }
    contracts["code"] = NodeContract(
        kind="code",
        contract_status="complete",
        config_schema=code_v2_schema,
        ports=(
            NodePortContract(
                name="value",
                direction="input",
                value_schema=any_value,
                required=True,
            ),
            NodePortContract(
                name="result",
                direction="output",
                value_schema=string_value,
            ),
        ),
        execution=NodeExecutionPolicy(
            side_effect="none",
            deterministic=True,
            idempotent=True,
            error_semantics="fail_closed",
            security_category="data",
        ),
        availability=_availability(
            app=_rule("allow"),
            evaluation=_rule("allow"),
            evolution=_rule("deny"),
        ),
        planner=_planner(
            default_data={
                "contractVersion": 2,
                "operation": "upper",
                "inputVariable": "user_input",
                "outputVariable": "code_output",
                "replaceFrom": "",
                "replaceTo": "",
                "concatValue": "",
            }
        ),
    )
    variable_assign_v1_schema = _object_schema(
        {
            "variableName": {"type": "string"},
            "template": {"type": "string"},
        },
        required=["variableName", "template"],
    )
    variable_assign_v2_schema = _object_schema(
        {
            "contractVersion": {"const": 2},
            "outputVariable": {"type": "string"},
            "valueSource": {
                "type": "string",
                "enum": ["literal", "variable", "template"],
            },
            "literalValue": {},
            "sourceVariable": {"type": "string"},
            "template": {"type": "string", "maxLength": 100_000},
        },
        required=["contractVersion", "outputVariable", "valueSource"],
    )
    contracts["variable_assign"] = NodeContract(
        kind="variable_assign",
        contract_status="complete",
        config_schema={
            "type": "object",
            "anyOf": [variable_assign_v1_schema, variable_assign_v2_schema],
        },
        ports=(
            NodePortContract(
                name="value",
                direction="output",
                value_schema=any_value,
            ),
        ),
        execution=NodeExecutionPolicy(
            side_effect="none",
            deterministic=True,
            idempotent=True,
            error_semantics="fail_closed",
            security_category="data",
        ),
        availability=_availability(
            app=_rule("allow"),
            evaluation=_rule("allow"),
            evolution=_rule("deny"),
        ),
        planner=_planner(),
    )
    variable_aggregator_v1_schema = _object_schema(
        {
            "variableNames": {"type": "string"},
            "outputTemplate": {"type": "string"},
            "outputVariable": {"type": "string"},
        },
        required=["variableNames", "outputVariable"],
    )
    variable_pack_binding_schema = _object_schema(
        {
            "id": {
                "type": "string",
                "pattern": r"^[A-Za-z_][A-Za-z0-9_]{0,63}$",
            },
            "sourceVariable": {
                "type": "string",
                "pattern": r"^[A-Za-z_][A-Za-z0-9_]{0,63}$",
            },
            "outputField": {
                "type": "string",
                "pattern": r"^[A-Za-z_][A-Za-z0-9_]{0,63}$",
            },
        },
        required=["id", "sourceVariable", "outputField"],
        additional_properties=False,
    )
    variable_aggregator_v2_schema = _object_schema(
        {
            "contractVersion": {"const": 2},
            "selectionPolicy": {"const": "exactly_one_arrived"},
            "bindings": {
                "type": "array",
                "items": variable_pack_binding_schema,
                "minItems": 1,
                "maxItems": 50,
            },
            "outputVariable": {
                "type": "string",
                "pattern": r"^[A-Za-z_][A-Za-z0-9_]{0,63}$",
            },
        },
        required=["contractVersion", "bindings", "outputVariable"],
    )
    contracts["variable_aggregator"] = NodeContract(
        kind="variable_aggregator",
        contract_status="complete",
        config_schema={
            "type": "object",
            "anyOf": [variable_aggregator_v1_schema, variable_aggregator_v2_schema],
        },
        ports=(
            NodePortContract(
                name="values",
                direction="input",
                value_schema=any_value,
                required=True,
                cardinality="many",
            ),
            NodePortContract(
                name="result",
                direction="output",
                value_schema=object_value,
            ),
        ),
        execution=NodeExecutionPolicy(
            side_effect="none",
            deterministic=True,
            idempotent=True,
            error_semantics="fail_closed",
            security_category="data",
        ),
        availability=_availability(
            app=_rule("allow"),
            evaluation=_rule("allow"),
            evolution=_rule("allow"),
        ),
        planner=_planner(
            enabled=True,
            support="full",
            compilation_mode="adapter",
            adapter_version=planner_adapter_version,
            task_binding="forbidden",
            default_data={"output_fields": ["value"]},
            ir_config_schema=VariableAggregatorPlannerConfig.model_json_schema(),
        ),
    )

    iteration_v1_schema = _object_schema(
        {
            "inputVariable": {"type": "string"},
            "iterationVariable": {"type": "string"},
            "itemTemplate": {"type": "string"},
            "outputVariable": {"type": "string"},
        },
        required=[
            "inputVariable",
            "iterationVariable",
            "itemTemplate",
            "outputVariable",
        ],
    )
    iteration_binding_schema = {
        "type": "object",
        "properties": {
            "source": {
                "type": "string",
                "enum": ["item", "index", "variable", "literal"],
            },
            "variable": {
                "type": "string",
                "pattern": r"^[A-Za-z_][A-Za-z0-9_]{0,63}$",
            },
            "value": {},
        },
        "required": ["source"],
        "additionalProperties": False,
    }
    iteration_v2_schema = _object_schema(
        {
            "contractVersion": {"const": 2},
            "mode": {
                "type": "string",
                "enum": ["template_map", "workflow_map"],
            },
            "inputVariable": {
                "type": "string",
                "pattern": r"^[A-Za-z_][A-Za-z0-9_]{0,63}$",
            },
            "itemVariable": {
                "type": "string",
                "pattern": r"^[A-Za-z_][A-Za-z0-9_]{0,63}$",
            },
            "indexVariable": {
                "type": "string",
                "pattern": r"^[A-Za-z_][A-Za-z0-9_]{0,63}$",
            },
            "outputVariable": {
                "type": "string",
                "pattern": r"^[A-Za-z_][A-Za-z0-9_]{0,63}$",
            },
            "itemTemplate": {
                "type": "string",
                "minLength": 1,
                "maxLength": 20_000,
            },
            "targetProjectId": {
                "type": "string",
                "pattern": r"^wf_[a-f0-9]{32}$",
            },
            "targetVersion": {"type": "integer", "minimum": 1},
            "inputBindings": {
                "type": "object",
                "additionalProperties": iteration_binding_schema,
            },
            "timeoutSeconds": {
                "type": "integer",
                "minimum": 1,
                "maximum": 60,
            },
        },
        required=[
            "contractVersion",
            "mode",
            "inputVariable",
            "itemVariable",
            "indexVariable",
            "outputVariable",
        ],
    )
    iteration_v2_schema["allOf"] = [
        {
            "if": {
                "properties": {"mode": {"const": "template_map"}},
                "required": ["mode"],
            },
            "then": {"required": ["itemTemplate"]},
        },
        {
            "if": {
                "properties": {"mode": {"const": "workflow_map"}},
                "required": ["mode"],
            },
            "then": {
                "required": [
                    "targetProjectId",
                    "targetVersion",
                    "inputBindings",
                    "timeoutSeconds",
                ]
            },
        },
    ]
    contracts["iteration"] = NodeContract(
        kind="iteration",
        contract_status="complete",
        config_schema={
            "type": "object",
            "anyOf": [iteration_v1_schema, iteration_v2_schema],
        },
        ports=(
            NodePortContract(
                name="items",
                direction="input",
                value_schema=WorkflowValueSchema(type="array"),
                required=True,
            ),
            NodePortContract(
                name="results",
                direction="output",
                value_schema=WorkflowValueSchema(type="array"),
            ),
        ),
        execution=NodeExecutionPolicy(
            side_effect="external_write",
            deterministic=False,
            idempotent=False,
            external_io=False,
            can_wait=False,
            error_semantics="fail_closed",
            security_category="private_batch_subworkflow",
        ),
        availability=_availability(
            app=_rule("allow"),
            evaluation=_rule("allow"),
            evolution=_rule("deny"),
        ),
        planner=_planner(),
    )

    agent_task_v1_schema = _object_schema(
        {
            "taskTitle": {"type": "string"},
            "taskInput": {"type": "string"},
            "assignedAgent": {"type": "string"},
            "outputVariable": {"type": "string"},
        },
        required=["taskTitle", "taskInput", "outputVariable"],
    )
    agent_task_v2_schema = _object_schema(
        {
            "contractVersion": {"const": 2},
            "taskTitle": {"type": "string", "minLength": 1, "maxLength": 500},
            "taskInput": {"type": "string", "minLength": 1, "maxLength": 20_000},
            "assignedAgent": {"type": "string", "minLength": 1, "maxLength": 160},
            "outputVariable": {
                "type": "string",
                "pattern": r"^[A-Za-z_][A-Za-z0-9_]{0,63}$",
            },
        },
        required=[
            "contractVersion",
            "taskTitle",
            "taskInput",
            "assignedAgent",
            "outputVariable",
        ],
        additional_properties=False,
    )
    task_receipt_value = WorkflowValueSchema(
        type="object",
        properties={
            "status": string_value,
            "taskId": string_value,
            "runId": string_value,
            "assignedAgent": string_value,
        },
        required=("status", "taskId", "runId", "assignedAgent"),
    )
    collaboration_availability = NodeAvailabilityPolicy(
        workflow=_rule("allow"),
        xpert=_rule("allow"),
        goal=_rule("allow"),
        handoff=_rule("allow"),
        app=_rule(
            "conditional",
            code="app_handoffs_capability_required",
            message="Xpert App Handoffs require allow_handoffs.",
        ),
        evaluation=_rule("deny", code="evaluation_unsafe_node"),
        evolution=_rule("deny"),
    )
    contracts["agent_task"] = NodeContract(
        kind="agent_task",
        contract_status="complete",
        config_schema={"type": "object", "anyOf": [agent_task_v1_schema, agent_task_v2_schema]},
        ports=(
            NodePortContract(name="task", direction="input", value_schema=string_value),
            NodePortContract(name="receipt", direction="output", value_schema=task_receipt_value),
        ),
        execution=NodeExecutionPolicy(
            side_effect="write",
            deterministic=False,
            idempotent=True,
            external_io=False,
            can_wait=False,
            error_semantics="fail_closed",
            security_category="agent_collaboration",
        ),
        availability=collaboration_availability,
        planner=_planner(),
    )

    handoff_target_properties = {
        "targetMode": {"type": "string", "enum": ["inbox", "xpert"]},
        "inboxTarget": {"type": "string", "maxLength": 160},
        "targetXpertId": {"type": "string", "maxLength": 200},
        "targetVersion": {"type": "integer", "minimum": 1},
        "waitForCompletion": {"type": "boolean"},
        "timeoutSeconds": {"type": "integer", "minimum": 5, "maximum": 600},
        "outputVariable": {
            "type": "string",
            "pattern": r"^[A-Za-z_][A-Za-z0-9_]{0,63}$",
        },
        "resultVariable": {
            "type": "string",
            "pattern": r"^[A-Za-z_][A-Za-z0-9_]{0,63}$",
        },
    }
    agent_handoff_v1_schema = _object_schema(
        {
            "taskIdVariable": {"type": "string"},
            "sourceAgent": {"type": "string"},
            "targetAgent": {"type": "string"},
            "executionMode": {"type": "string"},
            "waitForCompletion": {},
            "resultVariable": {"type": "string"},
            "waitTimeoutSeconds": {},
            "reason": {"type": "string"},
            "outputVariable": {"type": "string"},
        },
        required=["taskIdVariable", "targetAgent", "reason", "outputVariable"],
    )
    agent_handoff_v2_schema = _object_schema(
        {
            "contractVersion": {"const": 2},
            "taskVariable": {
                "type": "string",
                "pattern": r"^[A-Za-z_][A-Za-z0-9_]{0,63}$",
            },
            "taskValueKind": {"type": "string", "enum": ["receipt", "task_id"]},
            "sourceAgent": {"type": "string", "minLength": 1, "maxLength": 160},
            "reason": {"type": "string", "minLength": 1, "maxLength": 4000},
            **handoff_target_properties,
        },
        required=[
            "contractVersion",
            "taskVariable",
            "taskValueKind",
            "sourceAgent",
            "targetMode",
            "waitForCompletion",
            "timeoutSeconds",
            "reason",
            "outputVariable",
        ],
        additional_properties=False,
    )
    handoff_receipt_value = WorkflowValueSchema(
        type="object",
        properties={
            "status": string_value,
            "taskId": string_value,
            "handoffId": string_value,
            "runId": string_value,
            "targetKind": string_value,
            "targetId": string_value,
            "targetVersion": WorkflowValueSchema(type="integer", nullable=True),
            "result": WorkflowValueSchema(type="string", nullable=True),
        },
        required=(
            "status",
            "taskId",
            "handoffId",
            "runId",
            "targetKind",
            "targetId",
            "targetVersion",
            "result",
        ),
    )
    contracts["agent_handoff"] = NodeContract(
        kind="agent_handoff",
        contract_status="complete",
        config_schema={"type": "object", "anyOf": [agent_handoff_v1_schema, agent_handoff_v2_schema]},
        ports=(
            NodePortContract(name="task", direction="input", value_schema=task_receipt_value, required=True),
            NodePortContract(name="receipt", direction="output", value_schema=handoff_receipt_value),
        ),
        execution=NodeExecutionPolicy(
            side_effect="external_write",
            deterministic=False,
            idempotent=True,
            external_io=True,
            can_wait=True,
            error_semantics="fail_closed",
            security_category="agent_collaboration",
        ),
        availability=collaboration_availability,
        planner=_planner(),
    )

    handoff_router_v1_schema = _object_schema(
        {
            "sourceVariable": {"type": "string"},
            "taskTitle": {"type": "string"},
            "sourceAgent": {"type": "string"},
            "targetAgent": {"type": "string"},
            "executionMode": {"type": "string"},
            "waitForCompletion": {},
            "resultVariable": {"type": "string"},
            "waitTimeoutSeconds": {},
            "reasonTemplate": {"type": "string"},
            "outputVariable": {"type": "string"},
        },
        required=["sourceVariable", "taskTitle", "targetAgent", "reasonTemplate", "outputVariable"],
    )
    handoff_router_v2_schema = _object_schema(
        {
            "contractVersion": {"const": 2},
            "sourceVariable": {
                "type": "string",
                "pattern": r"^[A-Za-z_][A-Za-z0-9_]{0,63}$",
            },
            "taskTitle": {"type": "string", "minLength": 1, "maxLength": 500},
            "sourceAgent": {"type": "string", "minLength": 1, "maxLength": 160},
            "reasonTemplate": {"type": "string", "minLength": 1, "maxLength": 4000},
            **handoff_target_properties,
        },
        required=[
            "contractVersion",
            "sourceVariable",
            "taskTitle",
            "sourceAgent",
            "targetMode",
            "waitForCompletion",
            "timeoutSeconds",
            "reasonTemplate",
            "outputVariable",
        ],
        additional_properties=False,
    )
    contracts["handoff_router"] = NodeContract(
        kind="handoff_router",
        contract_status="complete",
        config_schema={"type": "object", "anyOf": [handoff_router_v1_schema, handoff_router_v2_schema]},
        ports=(
            NodePortContract(name="source", direction="input", value_schema=any_value, required=True),
            NodePortContract(name="receipt", direction="output", value_schema=handoff_receipt_value),
        ),
        execution=NodeExecutionPolicy(
            side_effect="external_write",
            deterministic=False,
            idempotent=True,
            external_io=True,
            can_wait=True,
            error_semantics="fail_closed",
            security_category="agent_collaboration",
        ),
        availability=collaboration_availability,
        planner=_planner(),
    )
    extractor_v1_schema = _object_schema(
        {
            "contractVersion": {"const": 1},
            "inputVariable": {"type": "string"},
            "schema": {"type": "string"},
            "modelId": {"type": "string"},
            "outputVariable": {"type": "string"},
        },
        required=["inputVariable", "schema", "modelId", "outputVariable"],
    )
    extractor_field_schema = _object_schema(
        {
            "id": {"type": "string", "pattern": r"^field_(?:[1-9]|[1-4][0-9]|50)$"},
            "name": {
                "type": "string",
                "pattern": r"^[A-Za-z_][A-Za-z0-9_]{0,63}$",
            },
            "description": {"type": "string", "maxLength": 500},
            "valueType": {
                "type": "string",
                "enum": [
                    "string",
                    "number",
                    "boolean",
                    "string_array",
                    "number_array",
                ],
            },
            "required": {"type": "boolean"},
            "nullable": {"type": "boolean"},
        },
        required=["id", "name", "description", "valueType", "required", "nullable"],
        additional_properties=False,
    )
    extractor_v2_schema = _object_schema(
        {
            "contractVersion": {"const": 2},
            "inputVariable": {"type": "string"},
            "modelId": {"type": "string"},
            "outputVariable": {"type": "string"},
            "schemaMode": {"type": "string", "enum": ["fields", "json_schema"]},
            "outputShape": {"type": "string", "enum": ["object", "object_list"]},
            "fields": {
                "type": "array",
                "items": extractor_field_schema,
                "minItems": 1,
                "maxItems": 50,
            },
            "jsonSchema": {"type": "object"},
            "repairAttempts": {"type": "integer", "minimum": 0, "maximum": 1},
        },
        required=[
            "contractVersion",
            "inputVariable",
            "modelId",
            "outputVariable",
            "schemaMode",
            "outputShape",
            "repairAttempts",
        ],
    )
    contracts["parameter_extractor"] = NodeContract(
        kind="parameter_extractor",
        contract_status="complete",
        config_schema={
            "type": "object",
            "anyOf": [extractor_v1_schema, extractor_v2_schema],
        },
        ports=(
            NodePortContract(name="text", direction="input", value_schema=string_value, required=True),
            NodePortContract(
                name="result",
                direction="output",
                value_schema=WorkflowValueSchema(
                    any_of=(
                        string_value,
                        object_value,
                        WorkflowValueSchema(type="array"),
                    ),
                ),
            ),
        ),
        execution=NodeExecutionPolicy(
            side_effect="external_read",
            deterministic=False,
            idempotent=True,
            external_io=True,
            error_semantics="fail_closed",
            security_category="model_inference",
        ),
        planner=_planner(),
    )
    classifier_v1_schema = _object_schema(
        {
            "contractVersion": {"const": 1},
            "inputVariable": {"type": "string"},
            "categories": {"type": "string"},
            "outputVariable": {"type": "string"},
            "defaultCategory": {"type": "string"},
            "matchMode": {"type": "string", "enum": ["contains_any", "contains_all"]},
            "caseSensitive": {"type": ["string", "boolean"]},
            "useLlmFallback": {"type": ["string", "boolean"]},
            "modelId": {"type": "string"},
            "llmFallbackPrompt": {"type": "string"},
        },
        required=["inputVariable", "categories", "outputVariable"],
    )
    classifier_category_schema = _object_schema(
        {
            "id": {"type": "string", "pattern": r"^category_[1-8]$"},
            "label": {"type": "string", "minLength": 1, "maxLength": 100},
            "description": {"type": "string", "maxLength": 500},
            "keywords": {
                "type": "array",
                "items": {"type": "string", "minLength": 1, "maxLength": 200},
                "maxItems": 20,
            },
            "matchMode": {"type": "string", "enum": ["contains_any", "contains_all"]},
        },
        required=["id", "label", "description", "keywords", "matchMode"],
        additional_properties=False,
    )
    classifier_v2_schema = _object_schema(
        {
            "contractVersion": {"const": 2},
            "inputVariable": {"type": "string"},
            "outputVariable": {"type": "string"},
            "classificationMode": {
                "type": "string",
                "enum": ["rules_only", "rules_then_model", "model_only"],
            },
            "categoriesV2": {
                "type": "array",
                "items": classifier_category_schema,
                "minItems": 2,
                "maxItems": 8,
            },
            "caseSensitive": {"type": "boolean"},
            "modelId": {"type": "string"},
            "defaultLabel": {"type": "string", "minLength": 1, "maxLength": 100},
        },
        required=[
            "contractVersion",
            "inputVariable",
            "outputVariable",
            "classificationMode",
            "categoriesV2",
            "caseSensitive",
            "defaultLabel",
        ],
    )
    contracts["question_classifier"] = NodeContract(
        kind="question_classifier",
        contract_status="complete",
        config_schema={
            "type": "object",
            "anyOf": [classifier_v1_schema, classifier_v2_schema],
        },
        ports=(
            NodePortContract(name="text", direction="input", value_schema=string_value, required=True),
            NodePortContract(name="category", direction="output", value_schema=string_value),
        ),
        edge=NodeEdgeContract(
            allowed_source_handles=(
                "category_1",
                "category_2",
                "category_3",
                "category_4",
                "category_5",
                "category_6",
                "category_7",
                "category_8",
                "default",
            ),
        ),
        execution=NodeExecutionPolicy(
            side_effect="external_read",
            deterministic=False,
            idempotent=True,
            external_io=True,
            error_semantics="fail_closed",
            security_category="model_inference",
        ),
        planner=_planner(),
    )
    human_v1_schema = _object_schema(
        {
            "prompt": {"type": "string"},
            "outputVariable": {"type": "string"},
            "interactionMode": {"type": "string"},
        },
        required=["prompt", "outputVariable"],
    )
    human_v2_schema = _object_schema(
        {
            "contractVersion": {"const": 2},
            "interactionMode": {
                "type": "string",
                "enum": ["input", "approval"],
            },
            "prompt": {"type": "string", "minLength": 1, "maxLength": 4_000},
            "outputVariable": {"type": "string"},
            "timeoutSeconds": {
                "type": "integer",
                "minimum": 30,
                "maximum": 86_400,
            },
        },
        required=[
            "contractVersion",
            "interactionMode",
            "prompt",
            "outputVariable",
            "timeoutSeconds",
        ],
    )
    contracts["human_intervention"] = NodeContract(
        kind="human_intervention",
        contract_status="complete",
        config_schema={"type": "object", "anyOf": [human_v1_schema, human_v2_schema]},
        ports=(
            NodePortContract(
                name="result",
                direction="output",
                value_schema=string_value,
            ),
        ),
        execution=NodeExecutionPolicy(
            side_effect="write",
            deterministic=False,
            idempotent=True,
            external_io=True,
            can_wait=True,
            error_semantics="fail_closed",
            security_category="human_approval",
        ),
        availability=_availability(
            app=_rule(
                "deny",
                code="app_interactive_hitl_forbidden",
                message="Public Xpert Apps cannot deploy interactive HITL workflows.",
            ),
            evaluation=_rule(
                "deny",
                code="evaluation_unsafe_node",
                message="Evaluation does not allow node kind: human_intervention.",
            ),
            evolution=_rule("deny"),
        ),
        planner=_planner(),
    )
    http_binding_schema = _object_schema(
        {
            "source": {"type": "string", "enum": ["literal", "variable"]},
            "variable": {"type": "string"},
            "valueType": {
                "type": "string",
                "enum": ["text", "number", "boolean", "null", "json"],
            },
            "value": {},
        },
        required=["source"],
        additional_properties=False,
    )
    http_item_schema = _object_schema(
        {
            "id": {"type": "string", "minLength": 1, "maxLength": 64},
            "name": {"type": "string", "minLength": 1, "maxLength": 128},
            "binding": http_binding_schema,
        },
        required=["id", "name", "binding"],
        additional_properties=False,
    )
    http_v1_schema = _object_schema(
        {
            "url": {"type": "string", "minLength": 1, "maxLength": 2_048},
            "method": {"type": "string", "enum": ["GET", "POST"]},
            "headersJson": {"type": "string"},
            "bodyVariable": {"type": "string"},
            "outputVariable": {"type": "string"},
        },
        required=["url", "method", "outputVariable"],
    )
    http_v2_schema = _object_schema(
        {
            "contractVersion": {"const": 2},
            "method": {
                "type": "string",
                "enum": ["GET", "POST", "PUT", "PATCH", "DELETE"],
            },
            "url": {"type": "string", "minLength": 1, "maxLength": 2_048},
            "queryItems": {"type": "array", "items": http_item_schema, "maxItems": 20},
            "headerItems": {"type": "array", "items": http_item_schema, "maxItems": 20},
            "bodyMode": {"type": "string", "enum": ["none", "json", "text", "form"]},
            "bodyBinding": http_binding_schema,
            "formFields": {"type": "array", "items": http_item_schema, "maxItems": 20},
            "authType": {"type": "string", "enum": ["none", "api_key", "bearer", "basic"]},
            "credentialId": {"type": "string", "maxLength": 160},
            "apiKeyLocation": {"type": "string", "enum": ["header", "query"]},
            "apiKeyName": {"type": "string", "maxLength": 128},
            "timeoutSeconds": {"type": "integer", "minimum": 1, "maximum": 60},
            "redirectLimit": {"type": "integer", "minimum": 0, "maximum": 3},
            "responseLimitBytes": {
                "type": "integer",
                "minimum": 1_024,
                "maximum": 2_097_152,
            },
            "responseMode": {"type": "string", "enum": ["auto", "json", "text"]},
            "statusPolicy": {"type": "string", "enum": ["success_only", "capture_all"]},
            "outputVariable": {"type": "string"},
            "failureAction": {"type": "string", "enum": ["stop", "error_output"]},
            "errorVariable": {"type": "string"},
            "retryMode": {"type": "string", "enum": ["none", "transient"]},
            "maxAttempts": {"type": "integer", "enum": [2, 3]},
        },
        required=[
            "contractVersion",
            "method",
            "url",
            "queryItems",
            "headerItems",
            "bodyMode",
            "formFields",
            "authType",
            "timeoutSeconds",
            "redirectLimit",
            "responseLimitBytes",
            "responseMode",
            "statusPolicy",
            "outputVariable",
        ],
    )
    contracts["http_request"] = NodeContract(
        kind="http_request",
        contract_status="complete",
        config_schema={
            "type": "object",
            "anyOf": [http_v1_schema, http_v2_schema],
        },
        ports=(
            NodePortContract(name="response", direction="output", value_schema=object_value),
            NodePortContract(
                name="error",
                direction="output",
                value_schema=object_value,
                required=False,
            ),
        ),
        edge=NodeEdgeContract(allowed_source_handles=("error",)),
        execution=NodeExecutionPolicy(
            side_effect="external_read",
            external_io=True,
            deterministic=False,
            idempotent=False,
            error_semantics="fail_closed",
            security_category="network",
        ),
        retry=NodeRetryPolicy(
            supported=True,
            modes=("none", "transient"),
            max_attempts=(2, 3),
            backoff_seconds=(5, 30),
        ),
        availability=NodeAvailabilityPolicy(
            app=_rule(
                "deny",
                code="app_http_request_forbidden",
                message="Public Xpert Apps cannot deploy HTTP request nodes.",
            ),
            evaluation=_rule(
                "deny",
                code="evaluation_http_request_forbidden",
                message="Evaluation does not allow HTTP request nodes.",
            ),
            evolution=_rule(
                "deny",
                code="evolution_http_request_forbidden",
                message="Evolution does not allow HTTP request nodes.",
            ),
        ),
        planner=_planner(),
    )
    mcp_binding_schema = _object_schema(
        {
            "source": {"type": "string", "enum": ["literal", "variable"]},
            "variable": {"type": "string"},
            "value": {},
        },
        required=["source"],
        additional_properties=False,
    )
    mcp_argument_binding_schema = _object_schema(
        {
            "id": {"type": "string", "minLength": 1, "maxLength": 64},
            "name": {"type": "string", "minLength": 1, "maxLength": 160},
            "binding": mcp_binding_schema,
        },
        required=["id", "name", "binding"],
        additional_properties=False,
    )
    mcp_v1_schema = _object_schema(
        {
            "toolName": {"type": "string"},
            "argumentsJson": {"type": "string"},
            "outputVariable": {"type": "string"},
            "errorMode": {"type": "string"},
        },
        required=["toolName", "argumentsJson", "outputVariable"],
    )
    mcp_v2_schema = _object_schema(
        {
            "contractVersion": {"const": 2},
            "serverId": {"type": "string", "minLength": 1, "maxLength": 300},
            "toolName": {"type": "string", "minLength": 1, "maxLength": 160},
            "inputSchemaChecksum": {
                "type": "string",
                "pattern": r"^[a-f0-9]{64}$",
            },
            "argumentMode": {
                "type": "string",
                "enum": ["fields", "object_variable"],
            },
            "argumentBindings": {
                "type": "array",
                "items": mcp_argument_binding_schema,
                "maxItems": 100,
            },
            "argumentsVariable": {"type": "string"},
            "outputVariable": {"type": "string"},
        },
        required=[
            "contractVersion",
            "serverId",
            "toolName",
            "inputSchemaChecksum",
            "argumentMode",
            "argumentBindings",
            "outputVariable",
        ],
    )
    contracts["mcp_tool"] = NodeContract(
        kind="mcp_tool",
        contract_status="complete",
        config_schema={"type": "object", "anyOf": [mcp_v1_schema, mcp_v2_schema]},
        ports=(
            NodePortContract(
                name="result",
                direction="output",
                value_schema=WorkflowValueSchema(
                    type="object",
                    properties={
                        "status": string_value,
                        "serverId": string_value,
                        "toolName": string_value,
                        "text": string_value,
                        "contentTypes": WorkflowValueSchema(type="array", items=string_value),
                        "fileAssetIds": WorkflowValueSchema(type="array", items=string_value),
                    },
                    required=(
                        "status",
                        "serverId",
                        "toolName",
                        "text",
                        "contentTypes",
                        "fileAssetIds",
                    ),
                ),
            ),
        ),
        execution=NodeExecutionPolicy(
            side_effect="external_write",
            deterministic=False,
            idempotent=False,
            external_io=True,
            can_wait=True,
            error_semantics="fail_closed",
            security_category="tool",
        ),
        availability=NodeAvailabilityPolicy(
            workflow=_rule("allow"),
            xpert=_rule(
                "conditional",
                code="mcp_tools_feature_required",
                message="Private Xpert MCP tools require WORKFLOW_MCP_TOOLS_ENABLED.",
            ),
            goal=_rule("allow"),
            handoff=_rule("allow"),
            app=_rule(
                "deny",
                code="public_mcp_tool_forbidden",
                message="Public Xpert Apps cannot deploy direct MCP tool nodes.",
            ),
            evaluation=_rule(
                "deny",
                code="evaluation_mcp_tool_forbidden",
                message="Evaluation does not allow direct MCP tool nodes.",
            ),
            evolution=_rule("deny"),
        ),
        planner=_planner(),
    )
    contracts["terminate_error"] = NodeContract(
        kind="terminate_error",
        contract_status="complete",
        config_schema=_object_schema(
            {
                "errorCode": {
                    "type": "string",
                    "pattern": r"^[A-Z][A-Z0-9_]{0,63}$",
                },
                "message": {"type": "string", "minLength": 1, "maxLength": 2_000},
            },
            required=["errorCode", "message"],
        ),
        edge=NodeEdgeContract(modes=(), topology_modes=()),
        execution=NodeExecutionPolicy(
            side_effect="none",
            deterministic=True,
            idempotent=True,
            error_semantics="fail_closed",
            security_category="control",
        ),
        planner=_planner(
            enabled=True,
            support="full",
            compilation_mode="adapter",
            adapter_version=planner_adapter_version,
            task_binding="forbidden",
            default_data={
                "error_code": "WORKFLOW_TERMINATED",
                "message": "The workflow stopped on a declared error path.",
            },
            ir_config_schema=TerminateErrorPlannerConfig.model_json_schema(),
        ),
    )
    contracts["multi_route"] = NodeContract(
        kind="multi_route",
        contract_status="complete",
        config_schema=_object_schema(
            {
                "inputVariable": {"type": "string"},
                "routes": {
                    "type": "array",
                    "items": route_rule_schema,
                    "minItems": 2,
                    "maxItems": 8,
                },
            },
            required=["inputVariable", "routes"],
        ),
        ports=(
            NodePortContract(
                name="value",
                direction="input",
                value_schema=any_value,
                required=True,
            ),
        ),
        edge=NodeEdgeContract(
            allowed_source_handles=(
                "route_1",
                "route_2",
                "route_3",
                "route_4",
                "route_5",
                "route_6",
                "route_7",
                "route_8",
                "default",
            ),
        ),
        execution=NodeExecutionPolicy(
            side_effect="none",
            deterministic=True,
            idempotent=True,
            error_semantics="fail_closed",
            security_category="control",
        ),
        planner=_planner(
            enabled=True,
            support="full",
            compilation_mode="adapter",
            adapter_version=planner_adapter_version,
            task_binding="forbidden",
            default_data={
                "routes": [
                    {
                        "label": "Case 1",
                        "operator": "equals",
                        "value_type": "text",
                        "value": "case_1",
                    },
                    {
                        "label": "Case 2",
                        "operator": "equals",
                        "value_type": "text",
                        "value": "case_2",
                    },
                ]
            },
            ir_config_schema=MultiRoutePlannerConfig.model_json_schema(),
        ),
    )
    document_asset_schema = _object_schema(
        {
            "assetIdVariable": {"type": "string"},
            "outputVariable": {"type": "string"},
        },
        required=["assetIdVariable", "outputVariable"],
    )
    document_asset_schema["not"] = {"required": ["contractVersion"]}
    document_legacy_schema = _object_schema(
        {
            "sourcePathVariable": {"type": "string"},
            "outputVariable": {"type": "string"},
        },
        required=["sourcePathVariable", "outputVariable"],
    )
    document_legacy_schema["not"] = {"required": ["contractVersion"]}
    document_v2_schema = _object_schema(
        {
            "contractVersion": {"const": 2},
            "assetIdVariable": {"type": "string"},
            "outputVariable": {"type": "string"},
        },
        required=["contractVersion", "assetIdVariable", "outputVariable"],
    )
    document_v3_http_schema = _object_schema(
        {
            "contractVersion": {"const": 3},
            "sourceMode": {"const": "http_response"},
            "inputVariable": {"type": "string"},
            "format": {
                "type": "string",
                "enum": ["auto", "html", "markdown", "xml"],
            },
            "outputMode": {"type": "string", "enum": ["structured", "text"]},
            "outputVariable": {"type": "string"},
        },
        required=[
            "contractVersion",
            "sourceMode",
            "inputVariable",
            "format",
            "outputMode",
            "outputVariable",
        ],
    )
    document_v3_http_schema["not"] = {
        "anyOf": [
            {"required": ["assetIdVariable"]},
            {"required": ["sourcePathVariable"]},
        ]
    }
    document_v3_file_schema = _object_schema(
        {
            "contractVersion": {"const": 3},
            "sourceMode": {"const": "file_asset"},
            "assetIdVariable": {"type": "string"},
            "format": {"const": "auto"},
            "outputMode": {"type": "string", "enum": ["structured", "text"]},
            "outputVariable": {"type": "string"},
        },
        required=[
            "contractVersion",
            "sourceMode",
            "assetIdVariable",
            "format",
            "outputMode",
            "outputVariable",
        ],
    )
    document_v3_file_schema["not"] = {
        "anyOf": [
            {"required": ["inputVariable"]},
            {"required": ["sourcePathVariable"]},
        ]
    }
    contracts["document_extractor"] = NodeContract(
        kind="document_extractor",
        contract_status="complete",
        config_schema={
            "type": "object",
            "anyOf": [
                document_asset_schema,
                document_legacy_schema,
                document_v2_schema,
                document_v3_http_schema,
                document_v3_file_schema,
            ],
        },
        ports=(
            NodePortContract(name="content", direction="input", value_schema=any_value),
            NodePortContract(name="parsed", direction="output", value_schema=any_value),
        ),
        execution=NodeExecutionPolicy(
            side_effect="read",
            deterministic=True,
            idempotent=True,
            external_io=False,
            error_semantics="fail_closed",
            security_category="file_read",
        ),
        availability=private_content_availability,
        resources=(
            NodeResourceContract(
                kind="file_asset", id_field="assetIdVariable", dynamic_schema=True
            ),
        ),
        planner=_planner(),
    )
    time_v1_schema = _object_schema(
        {
            "operation": {"type": "string", "enum": ["now_iso", "now_epoch", "format"]},
            "formatString": {"type": "string", "maxLength": 200},
            "outputVariable": {"type": "string"},
        },
        required=["operation", "outputVariable"],
    )
    time_v1_schema["not"] = {"required": ["contractVersion"]}
    time_v2_schema = _object_schema(
        {
            "contractVersion": {"const": 2},
            "operation": {
                "type": "string",
                "enum": [
                    "now",
                    "to_iso",
                    "format",
                    "add",
                    "subtract",
                    "difference",
                    "start_of",
                    "end_of",
                ],
            },
            "inputVariable": {"type": "string"},
            "rightVariable": {"type": "string"},
            "outputVariable": {"type": "string"},
            "timezone": {"type": "string", "minLength": 1, "maxLength": 128},
            "formatString": {"type": "string", "minLength": 1, "maxLength": 200},
            "amount": {"type": "number", "minimum": -1_000_000, "maximum": 1_000_000},
            "unit": {
                "type": "string",
                "enum": [
                    "second",
                    "minute",
                    "hour",
                    "day",
                    "week",
                    "month",
                    "year",
                    "seconds",
                    "minutes",
                    "hours",
                    "days",
                    "weeks",
                    "months",
                    "years",
                ],
            },
        },
        required=["contractVersion", "operation", "outputVariable", "timezone"],
    )
    contracts["time_tool"] = NodeContract(
        kind="time_tool",
        contract_status="complete",
        config_schema={"type": "object", "anyOf": [time_v1_schema, time_v2_schema]},
        ports=(
            NodePortContract(name="time", direction="input", value_schema=any_value),
            NodePortContract(name="result", direction="output", value_schema=any_value),
        ),
        execution=NodeExecutionPolicy(
            side_effect="none",
            deterministic=False,
            idempotent=False,
            error_semantics="fail_closed",
            security_category="transform",
        ),
        planner=_planner(),
    )
    object_binding_schema = _object_schema(
        {
            "source": {"type": "string", "enum": ["literal", "variable"]},
            "variable": {"type": "string"},
            "valueType": {
                "type": "string",
                "enum": ["text", "number", "boolean", "null", "json"],
            },
            "value": {},
        },
        required=["source"],
        additional_properties=False,
    )
    object_operation_schema = _object_schema(
        {
            "id": {"type": "string", "minLength": 1, "maxLength": 64},
            "operation": {
                "type": "string",
                "enum": ["set", "set_default", "rename", "remove", "keep_only"],
            },
            "sourceField": {"type": "string", "maxLength": 128},
            "targetField": {"type": "string", "maxLength": 128},
            "fields": {
                "type": "array",
                "items": {"type": "string", "minLength": 1, "maxLength": 128},
                "minItems": 1,
                "maxItems": 50,
                "uniqueItems": True,
            },
            "binding": object_binding_schema,
        },
        required=["id", "operation"],
        additional_properties=False,
    )
    contracts["object_transform"] = NodeContract(
        kind="object_transform",
        contract_status="complete",
        config_schema=_object_schema(
            {
                "inputVariable": {"type": "string"},
                "outputVariable": {"type": "string"},
                "operations": {
                    "type": "array",
                    "items": object_operation_schema,
                    "minItems": 1,
                    "maxItems": 20,
                },
            },
            required=["inputVariable", "outputVariable", "operations"],
        ),
        ports=(
            NodePortContract(name="object", direction="input", value_schema=object_value),
            NodePortContract(name="result", direction="output", value_schema=object_value),
        ),
        execution=NodeExecutionPolicy(
            side_effect="none",
            deterministic=True,
            idempotent=True,
            error_semantics="fail_closed",
            security_category="transform",
        ),
        planner=_planner(),
    )
    file_column_schema = _object_schema(
        {
            "id": {"type": "string", "minLength": 1, "maxLength": 64},
            "field": {"type": "string", "minLength": 1, "maxLength": 128},
            "label": {"type": "string", "minLength": 1, "maxLength": 128},
        },
        required=["id", "field", "label"],
        additional_properties=False,
    )
    contracts["file_output"] = NodeContract(
        kind="file_output",
        contract_status="complete",
        config_schema=_object_schema(
            {
                "inputVariable": {"type": "string"},
                "outputVariable": {"type": "string"},
                "format": {
                    "type": "string",
                    "enum": ["plain_text", "markdown", "json", "csv", "pdf", "docx", "xlsx"],
                },
                "filenameTemplate": {"type": "string", "minLength": 1, "maxLength": 150},
                "titleTemplate": {"type": "string", "maxLength": 500},
                "columns": {
                    "type": "array",
                    "items": file_column_schema,
                    "maxItems": 200,
                },
            },
            required=["inputVariable", "outputVariable", "format", "filenameTemplate"],
        ),
        ports=(
            NodePortContract(name="content", direction="input", value_schema=any_value),
            NodePortContract(name="file", direction="output", value_schema=object_value),
        ),
        execution=NodeExecutionPolicy(
            side_effect="write",
            deterministic=False,
            idempotent=True,
            external_io=False,
            error_semantics="fail_closed",
            security_category="file_write",
        ),
        availability=private_file_availability,
        planner=_planner(),
    )
    contracts["list_operation"] = NodeContract(
        kind="list_operation",
        contract_status="complete",
        config_schema=_object_schema(
            {
                "inputVariable": {"type": "string"},
                "outputVariable": {"type": "string"},
                "operator": {
                    "type": "string",
                    "enum": [
                        "length",
                        "join",
                        "first",
                        "last",
                        "filter",
                        "sort",
                        "deduplicate",
                        "take",
                        "skip",
                        "slice",
                    ],
                },
                "joinSeparator": {"type": "string", "maxLength": 1_000},
                "filterMode": {"type": "string", "enum": ["all", "any"]},
                "filterRules": {
                    "type": "array",
                    "items": filter_rule_schema,
                    "minItems": 1,
                    "maxItems": 10,
                },
                "sortKeys": {
                    "type": "array",
                    "items": _object_schema(
                        {
                            "field": {"type": "string", "maxLength": 64},
                            "direction": {"type": "string", "enum": ["asc", "desc"]},
                            "nulls": {"type": "string", "enum": ["first", "last"]},
                        },
                        required=["field", "direction", "nulls"],
                        additional_properties=False,
                    ),
                    "minItems": 1,
                    "maxItems": 3,
                },
                "deduplicateFields": {
                    "type": "array",
                    "items": {"type": "string", "minLength": 1, "maxLength": 64},
                    "maxItems": 5,
                    "uniqueItems": True,
                },
                "count": {"type": "integer", "minimum": 0, "maximum": 10_000},
                "startIndex": {"type": "integer", "minimum": 0, "maximum": 10_000},
                "endIndex": {"type": "integer", "minimum": 0, "maximum": 10_000},
            },
            required=["inputVariable", "operator", "outputVariable"],
        ),
        ports=(
            NodePortContract(name="list", direction="input", value_schema=any_value),
            NodePortContract(name="result", direction="output", value_schema=any_value),
        ),
        execution=NodeExecutionPolicy(
            side_effect="none",
            deterministic=True,
            idempotent=True,
            error_semantics="fail_closed",
            security_category="transform",
        ),
        planner=_planner(),
    )
    contracts["data_aggregate"] = NodeContract(
        kind="data_aggregate",
        contract_status="complete",
        config_schema=_object_schema(
            {
                "inputVariable": {"type": "string"},
                "outputVariable": {"type": "string"},
                "groupByFields": {
                    "type": "array",
                    "items": {"type": "string", "minLength": 1, "maxLength": 64},
                    "maxItems": 3,
                    "uniqueItems": True,
                },
                "measures": {
                    "type": "array",
                    "items": _object_schema(
                        {
                            "outputField": {
                                "type": "string",
                                "pattern": r"^[A-Za-z_][A-Za-z0-9_]{0,63}$",
                            },
                            "operation": {
                                "type": "string",
                                "enum": ["count", "sum", "avg", "min", "max"],
                            },
                            "sourceField": {"type": "string", "maxLength": 64},
                        },
                        required=["outputField", "operation"],
                        additional_properties=False,
                    ),
                    "minItems": 1,
                    "maxItems": 10,
                },
            },
            required=[
                "inputVariable",
                "outputVariable",
                "groupByFields",
                "measures",
            ],
        ),
        ports=(
            NodePortContract(
                name="rows",
                direction="input",
                value_schema=array_object_value,
                required=True,
            ),
            NodePortContract(
                name="result",
                direction="output",
                value_schema=array_object_value,
            ),
        ),
        execution=NodeExecutionPolicy(
            side_effect="none",
            deterministic=True,
            idempotent=True,
            error_semantics="fail_closed",
            security_category="transform",
        ),
        planner=_planner(
            enabled=True,
            support="full",
            compilation_mode="adapter",
            adapter_version=planner_adapter_version,
            task_binding="forbidden",
            default_data={
                "group_by_fields": [],
                "measures": [
                    {
                        "output_field": "count",
                        "operation": "count",
                        "source_field": "",
                    }
                ],
            },
            ir_config_schema=DataAggregatePlannerConfig.model_json_schema(),
        ),
    )
    contracts["data_merge"] = NodeContract(
        kind="data_merge",
        contract_status="complete",
        config_schema=_object_schema(
            {
                "contractVersion": {"const": 1},
                "mergeMode": {
                    "type": "string",
                    "enum": ["append", "keyed_join"],
                },
                "leftVariable": {
                    "type": "string",
                    "pattern": r"^[A-Za-z_][A-Za-z0-9_]{0,63}$",
                },
                "rightVariable": {
                    "type": "string",
                    "pattern": r"^[A-Za-z_][A-Za-z0-9_]{0,63}$",
                },
                "outputVariable": {
                    "type": "string",
                    "pattern": r"^[A-Za-z_][A-Za-z0-9_]{0,63}$",
                },
                "keyFields": {
                    "type": "array",
                    "items": {
                        "type": "string",
                        "minLength": 1,
                        "maxLength": 64,
                    },
                    "maxItems": 3,
                    "uniqueItems": True,
                },
            },
            required=[
                "contractVersion",
                "mergeMode",
                "leftVariable",
                "rightVariable",
                "outputVariable",
                "keyFields",
            ],
        ),
        ports=(
            NodePortContract(
                name="left",
                direction="input",
                value_schema=WorkflowValueSchema(type="array"),
                required=True,
            ),
            NodePortContract(
                name="right",
                direction="input",
                value_schema=WorkflowValueSchema(type="array"),
                required=True,
            ),
            NodePortContract(
                name="result",
                direction="output",
                value_schema=WorkflowValueSchema(type="array"),
            ),
        ),
        edge=NodeEdgeContract(allowed_target_handles=("left", "right")),
        execution=NodeExecutionPolicy(
            side_effect="none",
            deterministic=True,
            idempotent=True,
            error_semantics="fail_closed",
            security_category="transform",
        ),
        planner=_planner(
            enabled=True,
            support="full",
            compilation_mode="adapter",
            adapter_version=planner_adapter_version,
            task_binding="forbidden",
            default_data={"merge_mode": "append", "key_fields": []},
            ir_config_schema=DataMergePlannerConfig.model_json_schema(),
        ),
    )
    contracts["dataset_compare"] = NodeContract(
        kind="dataset_compare",
        contract_status="complete",
        config_schema=_object_schema(
            {
                "leftVariable": {"type": "string"},
                "rightVariable": {"type": "string"},
                "keyFields": {
                    "type": "array",
                    "items": {"type": "string", "minLength": 1, "maxLength": 64},
                    "minItems": 1,
                    "maxItems": 3,
                    "uniqueItems": True,
                },
                "includeUnchanged": {"type": "boolean"},
                "outputVariable": {"type": "string"},
            },
            required=[
                "leftVariable",
                "rightVariable",
                "keyFields",
                "includeUnchanged",
                "outputVariable",
            ],
        ),
        ports=(
            NodePortContract(
                name="left",
                direction="input",
                value_schema=array_object_value,
                required=True,
            ),
            NodePortContract(
                name="right",
                direction="input",
                value_schema=array_object_value,
                required=True,
            ),
            NodePortContract(
                name="result",
                direction="output",
                value_schema=object_value,
            ),
        ),
        execution=NodeExecutionPolicy(
            side_effect="none",
            deterministic=True,
            idempotent=True,
            error_semantics="fail_closed",
            security_category="transform",
        ),
        planner=_planner(
            enabled=True,
            support="full",
            compilation_mode="adapter",
            adapter_version=planner_adapter_version,
            task_binding="forbidden",
            default_data={
                "key_fields": ["id"],
                "include_unchanged": False,
            },
            ir_config_schema=DatasetComparePlannerConfig.model_json_schema(),
        ),
    )
    contracts["llm"] = NodeContract(
        kind="llm",
        contract_status="complete",
        config_schema=_object_schema(
            {
                "modelId": {
                    "type": "string",
                    "minLength": 1,
                    "maxLength": 256,
                },
                "prompt": {
                    "type": "string",
                    "minLength": 1,
                    "maxLength": 100_000,
                },
                "outputVariable": {
                    "type": "string",
                    "pattern": r"^[A-Za-z_][A-Za-z0-9_]{0,63}$",
                },
            },
            required=["modelId", "prompt", "outputVariable"],
        ),
        ports=(
            NodePortContract(
                name="prompt",
                direction="input",
                value_schema=string_value,
                required=False,
            ),
            NodePortContract(
                name="result",
                direction="output",
                value_schema=string_value,
            ),
        ),
        execution=NodeExecutionPolicy(
            side_effect="external_read",
            deterministic=False,
            idempotent=False,
            external_io=True,
            error_semantics="fail_closed",
            security_category="model",
        ),
        planner=_planner(),
    )
    contracts["output"] = NodeContract(
        kind="output",
        contract_status="complete",
        config_schema={
            "type": "object",
            "anyOf": [
                _object_schema(
                    {
                        "outputVariable": {"type": "string"},
                        "template": {"type": "string"},
                    }
                ),
                _object_schema(
                    {
                        "contractVersion": {"const": 2},
                        "selectionPolicy": {"const": "exactly_one_arrived"},
                        "outputSources": {
                            "type": "array",
                            "minItems": 1,
                            "maxItems": 8,
                            "items": _object_schema(
                                {
                                    "sourceRef": {"type": "string"},
                                    "sourcePort": {"type": "string"},
                                    "variable": {"type": "string"},
                                },
                                required=["sourceRef", "sourcePort", "variable"],
                            ),
                        },
                    },
                    required=[
                        "contractVersion",
                        "selectionPolicy",
                        "outputSources",
                    ],
                ),
            ],
        },
        ports=(
            NodePortContract(
                name="result",
                direction="input",
                value_schema=any_value,
                required=True,
                cardinality="many",
            ),
        ),
        execution=NodeExecutionPolicy(
            side_effect="none",
            deterministic=True,
            idempotent=True,
            error_semantics="fail_closed",
            security_category="output",
        ),
        planner=_planner(
            enabled=True,
            support="full",
            compilation_mode="compiler_managed",
        ),
    )
    contracts["workflow_agent"] = NodeContract(
        kind="workflow_agent",
        contract_status="complete",
        config_schema=_object_schema(
            {
                "modelId": {"type": "string"},
                "rolePrompt": {"type": "string"},
                "taskInput": {"type": "string"},
                "outputVariable": {"type": "string"},
            },
            required=["modelId", "rolePrompt", "taskInput", "outputVariable"],
        ),
        ports=(
            NodePortContract(
                name="task",
                direction="input",
                value_schema=string_value,
                required=True,
                cardinality="many",
            ),
            NodePortContract(
                name="result", direction="output", value_schema=string_value
            ),
        ),
        execution=NodeExecutionPolicy(
            side_effect="external_read",
            external_io=True,
            error_semantics="exception_strategy",
            security_category="model",
        ),
        availability=_availability(evolution=_rule("allow")),
        planner=_planner(
            enabled=True,
            support="full",
            compilation_mode="adapter",
            adapter_version=planner_adapter_version,
            task_binding="required",
            default_data={
                "toolMode": "none",
                "maxIterations": "6",
                "outputVariable": "agent_output",
            },
            constraints={
                "required": ["modelId", "rolePrompt", "taskInput", "outputVariable"]
            },
            ir_config_schema=WorkflowAgentPlannerConfig.model_json_schema(),
        ),
    )

    binding_specs = {
        "external_xpert": (
            "expert-binding",
            "expert",
            "xpert",
            "xpertId",
            "pinnedVersion",
            _rule(
                "deny",
                code="app_external_xpert_forbidden",
                message="Public Xpert Apps cannot deploy external Xpert collaborators.",
            ),
        ),
        "knowledge_base": (
            "knowledge-binding",
            "knowledge",
            "knowledge_base",
            "knowledgeBaseId",
            None,
            _rule("conditional"),
        ),
        "toolset_resource": (
            "toolset-binding",
            "toolset",
            "toolset",
            "toolsetId",
            "pinnedVersion",
            _rule("conditional"),
        ),
        "plugin_resource": (
            "plugin-binding",
            "plugin",
            "plugin",
            "pluginId",
            "pinnedVersion",
            _rule(
                "deny",
                code="app_plugin_resource_forbidden",
                message=(
                    "Public Xpert Apps cannot deploy declarative Plugin resources. "
                    "Bind public-safe Prompt Profiles directly instead."
                ),
            ),
        ),
    }
    for kind, (
        source_handle,
        target_handle,
        resource_kind,
        id_field,
        pinned_field,
        app_rule,
    ) in binding_specs.items():
        properties: dict[str, Any] = {id_field: {"type": "string"}}
        required_fields = [id_field]
        if kind == "external_xpert":
            properties.update(
                {
                    "toolName": {
                        "type": "string",
                        "pattern": r"^[A-Za-z_][A-Za-z0-9_-]{0,63}$",
                    },
                    "description": {"type": "string"},
                }
            )
            required_fields.append("toolName")
        elif kind == "knowledge_base":
            properties.update(
                {
                    "topK": {"type": "integer", "minimum": 1, "maximum": 10},
                    "scoreThreshold": {
                        "type": "number",
                        "minimum": 0,
                        "maximum": 1,
                    },
                    "description": {"type": "string"},
                }
            )
        else:
            properties["description"] = {"type": "string"}
        if pinned_field:
            version_values = (
                ["latest", "pinned"]
                if kind == "plugin_resource"
                else ["current_published", "pinned"]
            )
            properties.update(
                {
                    "versionPolicy": {"enum": version_values},
                    pinned_field: {"type": ["integer", "null"]},
                }
            )
        contracts[kind] = NodeContract(
            kind=kind,
            contract_status="complete",
            config_schema=_object_schema(properties, required=required_fields),
            ports=(),
            edge=NodeEdgeContract(
                modes=("binding",),
                topology_modes=(),
                allowed_source_handles=(source_handle,),
                allowed_target_handles=(target_handle,),
            ),
            execution=NodeExecutionPolicy(
                side_effect="read",
                deterministic=False,
                idempotent=True,
                external_io=kind
                in {"external_xpert", "toolset_resource", "plugin_resource"},
                error_semantics="fail_closed",
                security_category="resource",
            ),
            availability=_availability(app=app_rule),
            resources=(
                NodeResourceContract(
                    kind=resource_kind,
                    id_field=id_field,
                    version_policy_field="versionPolicy" if pinned_field else None,
                    pinned_version_field=pinned_field,
                ),
            ),
            planner=_planner(
                enabled=True,
                support="binding_only",
                compilation_mode="binding",
                default_data=(
                    {"versionPolicy": "pinned", "pinnedVersion": None}
                    if pinned_field
                    else {"topK": "5", "scoreThreshold": "0"}
                ),
                constraints={
                    "required": required_fields,
                    "target_handle": target_handle,
                },
            ),
        )

    workflow_value_schema = WorkflowValueSchema.model_json_schema(
        ref_template="#/$defs/{model}"
    )
    workflow_value_schema_defs = dict(workflow_value_schema.pop("$defs", {}))
    json_serialize_legacy_schema = _object_schema(
        {
            "inputVariable": {"type": "string"},
            "outputVariable": {"type": "string"},
            "format": {"enum": ["compact", "pretty"]},
        },
        required=["inputVariable", "outputVariable"],
    )
    json_serialize_legacy_schema["not"] = {"required": ["contractVersion"]}
    json_serialize_v2_schema = _object_schema(
        {
            "contractVersion": {"const": 2},
            "inputVariable": {"type": "string"},
            "outputVariable": {"type": "string"},
            "format": {"enum": ["compact", "pretty"]},
        },
        required=["contractVersion", "inputVariable", "outputVariable", "format"],
    )
    contracts["json_serialize"] = NodeContract(
        kind="json_serialize",
        contract_status="complete",
        config_schema={
            "type": "object",
            "anyOf": [json_serialize_legacy_schema, json_serialize_v2_schema],
        },
        ports=(
            NodePortContract(name="value", direction="input", value_schema=any_value, required=True),
            NodePortContract(name="json", direction="output", value_schema=string_value),
        ),
        execution=NodeExecutionPolicy(
            side_effect="none",
            deterministic=True,
            idempotent=True,
            error_semantics="legacy_inline_error",
            security_category="transform",
        ),
        execution_variants={
            2: NodeExecutionPolicy(
                side_effect="none",
                deterministic=True,
                idempotent=True,
                error_semantics="fail_closed",
                security_category="transform",
            )
        },
        planner=_planner(
            enabled=True,
            support="full",
            compilation_mode="adapter",
            adapter_version=planner_adapter_version,
            task_binding="forbidden",
            default_data={"format": "compact"},
            constraints={
                "format": ["compact", "pretty"],
            },
            ir_config_schema=JsonSerializePlannerConfig.model_json_schema(),
        ),
    )
    json_deserialize_legacy_schema = _object_schema(
        {
            "inputVariable": {"type": "string"},
            "outputVariable": {"type": "string"},
        },
        required=["inputVariable", "outputVariable"],
    )
    json_deserialize_legacy_schema["not"] = {"required": ["contractVersion"]}
    json_deserialize_v2_schema = _object_schema(
        {
            "contractVersion": {"const": 2},
            "inputVariable": {"type": "string"},
            "outputVariable": {"type": "string"},
            "expectedSchema": workflow_value_schema,
        },
        required=[
            "contractVersion",
            "inputVariable",
            "outputVariable",
            "expectedSchema",
        ],
    )
    contracts["json_deserialize"] = NodeContract(
        kind="json_deserialize",
        contract_status="complete",
        config_schema={
            "type": "object",
            "anyOf": [json_deserialize_legacy_schema, json_deserialize_v2_schema],
            "$defs": workflow_value_schema_defs,
        },
        ports=(
            NodePortContract(name="json", direction="input", value_schema=string_value, required=True),
            NodePortContract(name="value", direction="output", value_schema=any_value),
        ),
        execution=NodeExecutionPolicy(
            side_effect="none",
            deterministic=True,
            idempotent=True,
            error_semantics="legacy_inline_error",
            security_category="transform",
        ),
        execution_variants={
            2: NodeExecutionPolicy(
                side_effect="none",
                deterministic=True,
                idempotent=True,
                error_semantics="fail_closed",
                security_category="transform",
            )
        },
        planner=_planner(
            enabled=True,
            support="full",
            compilation_mode="adapter",
            adapter_version=planner_adapter_version,
            task_binding="forbidden",
            default_data={"expected_schema": {"type": "object"}},
            constraints={"required": ["expected_schema"]},
            ir_config_schema=JsonDeserializePlannerConfig.model_json_schema(),
        ),
    )

    contracts["knowledge_retrieval"] = NodeContract(
        kind="knowledge_retrieval",
        contract_status="complete",
        config_schema=_object_schema(
            {
                "contractVersion": {"const": 2},
                "knowledgeBaseId": {"type": "string"},
                "queryVariable": {"type": "string"},
                "top_k": {"type": ["string", "integer"]},
                "returnMode": {"enum": ["context", "result"]},
                "outputVariable": {"type": "string"},
                "failureAction": {"type": "string", "enum": ["stop", "error_output"]},
                "errorVariable": {"type": "string"},
                "retryMode": {"type": "string", "enum": ["none", "transient"]},
                "maxAttempts": {"type": "integer", "enum": [2, 3]},
            },
            required=["knowledgeBaseId", "queryVariable", "outputVariable"],
        ),
        ports=(
            NodePortContract(name="query", direction="input", value_schema=string_value),
            NodePortContract(
                name="result",
                direction="output",
                value_schema=WorkflowValueSchema(
                    any_of=(string_value, object_value)
                ),
            ),
            NodePortContract(
                name="error",
                direction="output",
                value_schema=object_value,
                required=False,
            ),
        ),
        edge=NodeEdgeContract(allowed_source_handles=("error",)),
        execution=NodeExecutionPolicy(
            side_effect="read",
            idempotent=True,
            external_io=True,
            error_semantics="fail_closed",
            security_category="knowledge",
        ),
        retry=NodeRetryPolicy(
            supported=True,
            modes=("none", "transient"),
            max_attempts=(2, 3),
            backoff_seconds=(5, 30),
        ),
        resources=(
            NodeResourceContract(
                kind="knowledge_base",
                id_field="knowledgeBaseId",
                dynamic_schema=True,
            ),
        ),
        planner=_planner(
            enabled=True,
            support="full",
            compilation_mode="adapter",
            adapter_version=planner_adapter_version,
            task_binding="forbidden",
            default_data={
                "top_k": 5,
                "return_mode": "result",
                "failure_action": "stop",
                "retry_mode": "none",
                "max_attempts": 2,
            },
            constraints={
                "resource_ref": "knowledge_base",
                "required_input": "query",
                "return_mode": ["context", "result"],
            },
            ir_config_schema=KnowledgeRetrievalPlannerConfig.model_json_schema(),
        ),
    )

    contracts["knowledge_write_proposal"] = NodeContract(
        kind="knowledge_write_proposal",
        contract_status="complete",
        config_schema=_object_schema(
            {
                "contractVersion": {"const": 1},
                "knowledgeBaseId": {
                    "type": "string",
                    "minLength": 1,
                    "maxLength": 200,
                    "pattern": r"^[^{}]+$",
                },
                "titleTemplate": {"type": "string", "minLength": 1, "maxLength": 2_000},
                "contentVariable": {
                    "type": "string",
                    "pattern": r"^[A-Za-z_][A-Za-z0-9_]{0,63}$",
                },
                "tags": {
                    "type": "array",
                    "maxItems": 20,
                    "items": {"type": "string", "minLength": 1, "maxLength": 50},
                },
                "outputVariable": {
                    "type": "string",
                    "pattern": r"^[A-Za-z_][A-Za-z0-9_]{0,63}$",
                },
            },
            required=[
                "contractVersion",
                "knowledgeBaseId",
                "titleTemplate",
                "contentVariable",
                "tags",
                "outputVariable",
            ],
        ),
        ports=(
            NodePortContract(
                name="content",
                direction="input",
                value_schema=string_value,
            ),
            NodePortContract(
                name="proposal",
                direction="output",
                value_schema=object_value,
            ),
        ),
        execution=NodeExecutionPolicy(
            side_effect="write",
            deterministic=False,
            idempotent=True,
            external_io=True,
            can_wait=False,
            error_semantics="fail_closed",
            security_category="knowledge_write_proposal",
        ),
        availability=NodeAvailabilityPolicy(
            workflow=_rule("allow"),
            xpert=_rule("allow"),
            goal=_rule("allow"),
            handoff=_rule("allow"),
            app=_rule(
                "deny",
                code="public_knowledge_write_proposal_forbidden",
                message="Public Xpert Apps cannot create Knowledge Inbox proposals.",
            ),
            evaluation=_rule(
                "deny",
                code="evaluation_knowledge_write_proposal_forbidden",
                message="Evaluation cannot create Knowledge Inbox proposals.",
            ),
            evolution=_rule(
                "deny",
                code="evolution_knowledge_write_proposal_forbidden",
                message="Evolution cannot create Knowledge Inbox proposals.",
            ),
        ),
        resources=(
            NodeResourceContract(
                kind="knowledge_base",
                id_field="knowledgeBaseId",
                dynamic_schema=True,
            ),
        ),
        planner=_planner(
            default_data={
                "contractVersion": 1,
                "knowledgeBaseId": "",
                "titleTemplate": "Knowledge proposal",
                "contentVariable": "proposal_content",
                "tags": [],
                "outputVariable": "knowledge_proposal",
            },
            constraints={
                "required": [
                    "knowledgeBaseId",
                    "titleTemplate",
                    "contentVariable",
                    "outputVariable",
                ],
                "tags_max": 20,
            },
        ),
    )

    app_table_denied = _rule(
        "deny",
        code="app_agent_table_forbidden",
        message="Public Xpert Apps cannot deploy private Agent Table nodes.",
    )
    table_specs = {
        "data_table_query": (
            "read",
            WorkflowValueSchema(
                any_of=(
                    array_object_value,
                    WorkflowValueSchema(type="object", nullable=True),
                )
            ),
            {
                "versionPolicy": "latest",
                "selectFields": [],
                "filter": None,
                "sort": [],
                "limit": 20,
                "returnMode": "list",
                "outputVariable": "table_records",
            },
        ),
        "data_table_insert": (
            "write",
            object_value,
            {
                "versionPolicy": "latest",
                "valueBindings": {},
                "outputVariable": "inserted_record",
            },
        ),
        "data_table_update": (
            "write",
            object_value,
            {
                "versionPolicy": "latest",
                "filter": None,
                "valueBindings": {},
                "outputVariable": "update_result",
            },
        ),
        "data_table_delete": (
            "write",
            object_value,
            {
                "versionPolicy": "latest",
                "filter": None,
                "outputVariable": "delete_result",
            },
        ),
    }
    for kind, (side_effect, output_schema, defaults) in table_specs.items():
        contracts[kind] = NodeContract(
            kind=kind,
            contract_status="complete",
            config_schema=_object_schema(
                {
                    "tableId": {"type": "string"},
                    "versionPolicy": {"enum": ["latest", "pinned"]},
                    "pinnedSchemaVersion": {"type": ["integer", "null"]},
                    "selectFields": {
                        "type": "array",
                        "items": {"type": "string"},
                        "maxItems": 50,
                    },
                    "filter": {"type": ["object", "null"]},
                    "sort": {
                        "type": "array",
                        "items": {"type": "object"},
                        "maxItems": 5,
                    },
                    "limit": {
                        "type": "integer",
                        "minimum": 1,
                        "maximum": 200,
                    },
                    "returnMode": {"enum": ["list", "first"]},
                    "valueBindings": {
                        "type": "object",
                        "maxProperties": 50,
                    },
                    "outputVariable": {"type": "string"},
                    **(
                        {
                            "failureAction": {
                                "type": "string",
                                "enum": ["stop", "error_output"],
                            },
                            "errorVariable": {"type": "string"},
                            "retryMode": {
                                "type": "string",
                                "enum": ["none", "transient"],
                            },
                            "maxAttempts": {
                                "type": "integer",
                                "enum": [2, 3],
                            },
                        }
                        if kind == "data_table_query"
                        else {}
                    ),
                },
                required=["tableId", "outputVariable"],
            ),
            ports=(
                *(
                    (
                        NodePortContract(
                            name="predicate",
                            direction="input",
                            value_schema=any_value,
                            required=False,
                            cardinality="many",
                        ),
                    )
                    if kind == "data_table_query"
                    else ()
                ),
                NodePortContract(
                    name="result", direction="output", value_schema=output_schema
                ),
                *(
                    (
                        NodePortContract(
                            name="error",
                            direction="output",
                            value_schema=object_value,
                            required=False,
                        ),
                    )
                    if kind == "data_table_query"
                    else ()
                ),
            ),
            edge=(
                NodeEdgeContract(allowed_source_handles=("error",))
                if kind == "data_table_query"
                else NodeEdgeContract()
            ),
            execution=NodeExecutionPolicy(
                side_effect=side_effect,
                deterministic=True,
                idempotent=True,
                error_semantics="fail_closed",
                security_category="private_data",
            ),
            retry=(
                NodeRetryPolicy(
                    supported=True,
                    modes=("none", "transient"),
                    max_attempts=(2, 3),
                    backoff_seconds=(5, 30),
                )
                if kind == "data_table_query"
                else NodeRetryPolicy()
            ),
            availability=_availability(
                app=app_table_denied,
                evaluation=(
                    _rule(
                        "conditional",
                        code="evaluation_data_table_fixture_required",
                        message=(
                            "Evaluation requires a fixed per-case Agent Table "
                            "query fixture."
                        ),
                    )
                    if kind == "data_table_query"
                    else _rule(
                        "deny",
                        code="evaluation_unsafe_node",
                        message=f"Evaluation does not allow node kind: {kind}.",
                    )
                ),
            ),
            resources=(
                NodeResourceContract(
                    kind="data_table",
                    id_field="tableId",
                    version_policy_field="versionPolicy",
                    pinned_version_field="pinnedSchemaVersion",
                    dynamic_schema=True,
                ),
            ),
            planner=(
                _planner(
                    enabled=True,
                    support="full",
                    compilation_mode="adapter",
                    adapter_version=planner_adapter_version,
                    task_binding="forbidden",
                    default_data={
                        "select_fields": [],
                        "filter": None,
                        "sort": [],
                        "limit": 20,
                        "return_mode": "list",
                        "failure_action": "stop",
                        "retry_mode": "none",
                        "max_attempts": 2,
                    },
                    constraints={
                        "resource_ref": "data_table",
                        "filter_max_depth": 3,
                        "filter_max_predicates": 20,
                        "limit_max": 200,
                    },
                    ir_config_schema=DataTableQueryPlannerConfig.model_json_schema(),
                )
                if kind == "data_table_query"
                else _planner(default_data=defaults)
            ),
        )

    for kind in sorted(DATA_TABLE_WRITE_KINDS):
        legacy = contracts[kind]
        legacy_schema = dict(legacy.config_schema)
        legacy_schema["not"] = {"properties": {"contractVersion": {"const": 2}}, "required": ["contractVersion"]}
        write_properties = {
            "contractVersion": {"const": 2},
            "tableId": {"type": "string", "minLength": 1},
            "versionPolicy": {"const": "pinned"},
            "pinnedSchemaVersion": {"type": "integer", "minimum": 1},
            "pinnedSchemaChecksum": {"type": "string", "pattern": "^[a-f0-9]{64}$"},
            "writeGrant": DataTableWriteGrant.model_json_schema(),
            "maxAffectedRows": {"type": "integer", "minimum": 1, "maximum": 100},
            "failureAction": {"const": "stop"},
            "retryMode": {"const": "none"},
            "outputVariable": {"type": "string", "minLength": 1},
        }
        required = list(write_properties)
        ports = []
        if kind != "data_table_delete":
            write_properties.update({
                "valueSource": {"enum": ["input", "literal"]},
                "valuesVariable": {"type": "string"},
                "literalValues": {"type": ["object", "null"], "maxProperties": 50},
            })
            required.append("valueSource")
            ports.append(NodePortContract(name="values", direction="input", value_schema=object_value))
        if kind != "data_table_insert":
            write_properties.update({
                "recordsVariable": {"type": "string", "minLength": 1},
                "filter": {"type": "object"},
            })
            required.extend(["recordsVariable", "filter"])
            ports.extend([
                NodePortContract(name="records", direction="input", required=True, value_schema=WorkflowValueSchema(any_of=(WorkflowValueSchema(type="object", nullable=True), array_object_value))),
                NodePortContract(name="predicate", direction="input", cardinality="many", value_schema=any_value),
            ])
        ports.append(NodePortContract(name="result", direction="output", value_schema=object_value))
        contracts[kind] = legacy.model_copy(update={
            "config_schema": {"type": "object", "anyOf": [legacy_schema, _object_schema(write_properties, required=required)]},
            "ports": tuple(ports),
            "execution_variants": {2: NodeExecutionPolicy(side_effect="write", deterministic=True, idempotent=True, error_semantics="fail_closed", security_category="controlled_private_write")},
            "planner": _planner(
                enabled=True, support="full", compilation_mode="adapter", adapter_version=planner_adapter_version,
                task_binding="forbidden", default_data=(
                    {} if kind == "data_table_insert" else {
                        "filter": {"kind": "predicate", "ref": "unselected", "field": "record_id", "operator": "is_null", "value_source": "none"},
                        "max_affected_rows": 1,
                    }
                ),
                constraints={"contract_version": 2, "resource_ref": "data_table", "explicit_write_grant": True, "trusted_records_only": True, "failure_action": "stop", "retry_mode": "none"},
                ir_config_schema={
                    "data_table_insert": DataTableInsertPlannerConfig,
                    "data_table_update": DataTableUpdatePlannerConfig,
                    "data_table_delete": DataTableDeletePlannerConfig,
                }[kind].model_json_schema(),
            ),
        })

    vision_legacy_properties = {
        "assetIdVariable": {"type": "string"},
        "visionModelId": {"type": "string"},
        "pdfPageStrategy": {"enum": ["auto", "all", "scanned_only"]},
        "maxPages": {"type": "integer", "minimum": 1, "maximum": 200},
        "maxImageEdge": {"type": "integer", "minimum": 512, "maximum": 4096},
        "failurePolicy": {"enum": ["continue_on_error", "strict"]},
        "outputVariable": {"type": "string"},
    }
    vision_legacy_schema = _object_schema(
        vision_legacy_properties,
        required=["assetIdVariable", "visionModelId", "outputVariable"],
    )
    vision_legacy_schema["not"] = {"required": ["contractVersion"]}
    vision_v1_schema = _object_schema(
        {
            **vision_legacy_properties,
            "contractVersion": {"const": 1},
        },
        required=[
            "contractVersion",
            "assetIdVariable",
            "visionModelId",
            "outputVariable",
        ],
    )
    vision_v2_schema = _object_schema(
        {
            "contractVersion": {"const": 2},
            "assetIdVariable": {"const": "selected_file_asset_id"},
            "visionModelId": {"type": "string", "minLength": 1},
            "visionModelBinding": VisionModelBindingSnapshot.model_json_schema(),
            "plannerVisionModelBindingChecksum": {
                "type": "string",
                "minLength": 64,
                "maxLength": 64,
            },
            "pdfPageStrategy": {"enum": ["all", "auto", "scanned_only"]},
            "maxPages": {"type": "integer", "minimum": 1, "maximum": 20},
            "maxImageEdge": {"type": "integer", "minimum": 512, "maximum": 4096},
            "failurePolicy": {"enum": ["continue_on_error", "strict"]},
            "outputVariable": {"type": "string"},
        },
        required=[
            "contractVersion",
            "assetIdVariable",
            "visionModelId",
            "visionModelBinding",
            "plannerVisionModelBindingChecksum",
            "pdfPageStrategy",
            "maxPages",
            "maxImageEdge",
            "failurePolicy",
            "outputVariable",
        ],
    )
    contracts["vision_understanding"] = NodeContract(
        kind="vision_understanding",
        contract_status="complete",
        config_schema={
            "type": "object",
            "anyOf": [
                vision_legacy_schema,
                vision_v1_schema,
                vision_v2_schema,
            ],
        },
        ports=(
            NodePortContract(
                name="asset_id",
                direction="input",
                value_schema=string_value,
                required=True,
            ),
            NodePortContract(
                name="result",
                direction="output",
                value_schema=object_value,
            ),
        ),
        execution=NodeExecutionPolicy(
            side_effect="external_read",
            external_io=True,
            error_semantics="exception_strategy",
            security_category="private_file",
        ),
        availability=_availability(
            app=_rule(
                "deny",
                code="app_vision_understanding_forbidden",
                message=(
                    "公开 Xpert 应用未启用附件上传，不能部署视觉理解节点。"
                ),
            ),
            evaluation=_rule(
                "conditional",
                code="evaluation_vision_v2_policy_required",
                message=(
                    "评估场景需要 Vision V2 版本策略、固定附件和 Managed 视觉模型绑定。"
                ),
            ),
        ),
        planner=_planner(
            enabled=True,
            support="full",
            compilation_mode="adapter",
            adapter_version=planner_adapter_version,
            task_binding="forbidden",
            default_data={
                "pdf_page_strategy": "all",
                "max_pages": 10,
                "max_image_edge": 2048,
                "failure_policy": "continue_on_error",
            },
            constraints={
                "required_input": "asset_id",
                "input_variable": "selected_file_asset_id",
                "model_binding": "managed",
                "control_outcomes": ["success"],
                "final_output": "forbidden",
            },
            ir_config_schema=VisionUnderstandingPlannerConfig.model_json_schema(),
        ),
    )

    contracts["annotation"] = NodeContract(
        kind="annotation",
        contract_status="complete",
        config_schema=_object_schema({"content": {"type": "string", "maxLength": 20_000}}),
        edge=NodeEdgeContract(
            modes=(),
            topology_modes=(),
        ),
        execution=NodeExecutionPolicy(
            side_effect="none",
            deterministic=True,
            idempotent=True,
            error_semantics="ignored",
            security_category="metadata",
        ),
        planner=_planner(
            support="metadata_only",
            default_data={"content": ""},
        ),
    )
    contracts["runtime_middleware"] = NodeContract(
        kind="runtime_middleware",
        contract_status="complete",
        config_schema=_object_schema(
            {
                "runtimeMiddlewareId": {"type": "string"},
                "runtimeMiddlewareConfig": {"type": "object"},
                "middlewarePriority": {"type": ["string", "integer"]},
                "configVersion": {"type": "integer"},
            },
            required=["runtimeMiddlewareId"],
        ),
        edge=NodeEdgeContract(
            modes=("control", "binding"),
            topology_modes=("control",),
            allowed_source_handles=("middleware-binding",),
            allowed_target_handles=("middleware",),
        ),
        execution=NodeExecutionPolicy(
            side_effect="unknown",
            external_io=True,
            can_wait=True,
            error_semantics="exception_strategy",
            security_category="middleware",
        ),
        planner=_planner(support="binding_only", compilation_mode="binding"),
    )
    return contracts


def build_builtin_node_contract_registry() -> NodeContractRegistry:
    contracts = {
        kind: _compatibility_contract(kind) for kind in get_args(NativeNodeKind)
    }
    contracts.update(_complete_contracts())
    contracts["knowledge_citation"] = contracts["knowledge_citation"].model_copy(
        update={
            "deprecated": True,
            "replacement_kind": "knowledge_retrieval",
        }
    )
    contracts["template_transform"] = contracts["template_transform"].model_copy(
        update={
            "deprecated": True,
            "replacement_kind": "variable_assign",
        }
    )
    contracts["agent"] = contracts["agent"].model_copy(
        update={
            "deprecated": True,
            "replacement_kind": "workflow_agent",
        }
    )

    evaluation_denied = {
        "agent_handoff",
        "handoff_router",
        "human_intervention",
    }
    app_denied = {
        "human_intervention": (
            "app_interactive_hitl_forbidden",
            "Public Xpert Apps cannot deploy interactive HITL workflows.",
        )
    }
    for kind in evaluation_denied | set(app_denied):
        current = contracts[kind]
        availability = current.availability.model_copy(
            update={
                **(
                    {
                        "evaluation": _rule(
                            "deny",
                            code="evaluation_unsafe_node",
                            message=f"Evaluation does not allow node kind: {kind}.",
                        )
                    }
                    if kind in evaluation_denied
                    else {}
                ),
                **(
                    {
                        "app": _rule(
                            "deny",
                            code=app_denied[kind][0],
                            message=app_denied[kind][1],
                        )
                    }
                    if kind in app_denied
                    else {}
                ),
            }
        )
        contracts[kind] = current.model_copy(update={"availability": availability})

    return NodeContractRegistry(list(contracts.values()))


workflow_node_contract_registry = build_builtin_node_contract_registry()
node_policy_service = NodePolicyService(workflow_node_contract_registry)
