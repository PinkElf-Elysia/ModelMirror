from __future__ import annotations

import re
from typing import Annotated, Any, Literal

from pydantic import (
    BaseModel,
    ConfigDict,
    Field,
    PrivateAttr,
    field_validator,
    model_serializer,
    model_validator,
)

try:
    from server.multimodal.vision_v2 import VisionModelBindingSnapshot
    from server.workflow_native.node_contracts import (
        DataTableWriteGrant,
        WorkflowAgentPlannerConfig,
        WorkflowValueSchema,
        WorkflowValueType,
    )
except ModuleNotFoundError:
    from multimodal.vision_v2 import VisionModelBindingSnapshot
    from workflow_native.node_contracts import (
        DataTableWriteGrant,
        WorkflowAgentPlannerConfig,
        WorkflowValueSchema,
        WorkflowValueType,
    )


class MetaAgentGenerateRequest(BaseModel):
    goal: str = Field(min_length=10, max_length=20_000)
    model_id: str = Field(default="deepseek/deepseek-chat", min_length=1, max_length=256)
    temperature: float = Field(default=0.3, ge=0, le=2)
    max_tasks: int = Field(default=5, ge=1, le=8)


class MetaAgentParameter(BaseModel):
    name: str = Field(min_length=1, max_length=80)
    type: str = Field(default="string", max_length=40)
    description: str = Field(default="", max_length=1000)
    required: bool = True


class MetaAgentGeneratedAgent(BaseModel):
    name: str = Field(default="", max_length=120)
    description: str = Field(default="", max_length=1000)
    prompt: str = Field(default="", max_length=20_000)
    tool_names: list[str] | None = Field(default=None, max_length=16)


class MetaAgentSubTask(BaseModel):
    name: str = Field(min_length=1, max_length=96)
    description: str = Field(min_length=1, max_length=1600)
    reason: str | None = Field(default=None, max_length=1600)
    inputs: list[MetaAgentParameter] = Field(default_factory=list, max_length=16)
    outputs: list[MetaAgentParameter] = Field(default_factory=list, max_length=16)
    agent: MetaAgentGeneratedAgent | None = None
    agents: list[MetaAgentGeneratedAgent] | None = Field(default=None, max_length=4)


class MetaAgentPlan(BaseModel):
    thought: str = Field(default="", max_length=4000)
    sub_tasks: list[MetaAgentSubTask] = Field(default_factory=list, max_length=8)


class ProviderRouteCallReceipt(BaseModel):
    call_sequence: int = Field(ge=1)
    model_id: str
    actual_model: str | None = None
    dispatched: bool = True
    status: Literal["passed", "failed", "uncertain", "cancelled"]
    error_code: str | None = None
    prompt_tokens: int | None = Field(default=None, ge=0)
    completion_tokens: int | None = Field(default=None, ge=0)
    total_tokens: int | None = Field(default=None, ge=0)


class ProviderRouteReceiptSummary(BaseModel):
    contract_version: str
    entry_id: Literal["meta_agent"] = "meta_agent"
    routing_mode: Literal["managed_required"] = "managed_required"
    run_reference: str
    status: Literal["running", "passed", "failed", "uncertain", "cancelled"]
    call_count: int = Field(ge=0)
    reason_codes: list[str] = Field(default_factory=list, max_length=20)
    calls: list[ProviderRouteCallReceipt] = Field(default_factory=list, max_length=8)


class MetaAgentGenerateResponse(BaseModel):
    goal: str
    plan: MetaAgentPlan
    workflow: dict[str, Any]
    warnings: list[str] = Field(default_factory=list)
    validation: dict[str, Any]
    run_id: str | None = None
    provider_route_receipts: ProviderRouteReceiptSummary | None = None


class MetaPlannerScope(BaseModel):
    allowed_node_kinds: list[str] = Field(default_factory=list, max_length=40)
    external_xpert_ids: list[str] = Field(default_factory=list, max_length=20)
    knowledge_base_ids: list[str] = Field(default_factory=list, max_length=20)
    data_table_ids: list[str] = Field(default_factory=list, max_length=20)
    data_table_write_grants: list[DataTableWriteGrant] = Field(default_factory=list, max_length=20)
    toolset_ids: list[str] = Field(default_factory=list, max_length=20)
    plugin_ids: list[str] = Field(default_factory=list, max_length=20)
    prompt_profile_ids: list[str] = Field(default_factory=list, max_length=20)
    middleware_ids: list[str] = Field(default_factory=list, max_length=30)
    agent_ids: list[str] = Field(default_factory=list, max_length=512)

    @model_validator(mode="after")
    def validate_write_grants(self) -> "MetaPlannerScope":
        ids = [grant.table_id for grant in self.data_table_write_grants]
        if len(ids) != len(set(ids)):
            raise ValueError("同一数据表只能声明一份操作授权。")
        self.data_table_write_grants = sorted(self.data_table_write_grants, key=lambda grant: grant.table_id)
        return self


class MetaPlannerGenerateRequest(BaseModel):
    vision_model_id: str | None = Field(default=None, min_length=1, max_length=512)
    goal: str = Field(min_length=10, max_length=20_000)
    mode: Literal["create", "update"] = "create"
    target_xpert_id: str | None = Field(default=None, max_length=160)
    planner_model_id: str = Field(min_length=1, max_length=300)
    default_agent_model_id: str = Field(min_length=1, max_length=300)
    temperature: float = Field(default=0.2, ge=0, le=1)
    max_agents: int = Field(default=5, ge=1, le=8)
    scope: MetaPlannerScope = Field(default_factory=MetaPlannerScope)


class MetaPlannerTask(BaseModel):
    task_id: str = Field(pattern=r"^[a-z][a-z0-9_-]{0,47}$")
    title: str = Field(min_length=1, max_length=120)
    objective: str = Field(min_length=1, max_length=4_000)
    depends_on: list[str] = Field(default_factory=list, max_length=8)
    input_contract: list[str] = Field(default_factory=list, max_length=12)
    output_contract: str = Field(min_length=1, max_length=1_000)
    agent_id: str | None = Field(default=None, min_length=1, max_length=160)
    acceptance: str = Field(default="", max_length=2_000)
    method_skill_ids: list[str] = Field(default_factory=list, max_length=1)
    task_type: Literal["expert", "human_input", "approval"] = "expert"
    interaction_prompt: str = Field(default="", max_length=4_000)
    output_variable: str | None = Field(
        default=None, pattern=r"^[A-Za-z_][A-Za-z0-9_]{0,127}$"
    )

    @field_validator("method_skill_ids")
    @classmethod
    def validate_method_skill_ids(cls, value: list[str]) -> list[str]:
        if len(value) != len(set(value)):
            raise ValueError("method_skill_ids must be unique")
        if any(not re.fullmatch(r"[a-z0-9][a-z0-9-]{0,159}", item) for item in value):
            raise ValueError("method_skill_ids contains an invalid Skill id")
        return value

    @model_validator(mode="after")
    def validate_task_type(self) -> "MetaPlannerTask":
        if self.task_type == "expert":
            if self.interaction_prompt:
                raise ValueError("Expert tasks cannot define interaction_prompt")
            return self
        if self.agent_id:
            raise ValueError("HITL tasks cannot bind agent_id")
        if self.method_skill_ids:
            raise ValueError("HITL tasks cannot bind method Skills")
        if self.acceptance:
            raise ValueError("HITL tasks cannot define acceptance")
        if not self.interaction_prompt.strip():
            raise ValueError("HITL tasks require interaction_prompt")
        if not self.output_variable:
            raise ValueError("HITL tasks require output_variable")
        return self


class GenerationDependencyAlternative(BaseModel):
    model_config = ConfigDict(extra="forbid")

    task_id: str = Field(pattern=r"^[a-z][a-z0-9_-]{0,47}$")
    dependencies: list[str] = Field(min_length=2, max_length=8)


class TaskAlternativeError(ValueError):
    def __init__(self, index: int, reason: str):
        self.group_index = index
        super().__init__(f"TASK_ALTERNATIVE_INVALID：第 {index + 1} 组{reason}")


class GenerationTaskSemantics(BaseModel):
    model_config = ConfigDict(extra="forbid")

    version: Literal[1]
    alternatives: list[GenerationDependencyAlternative] = Field(default_factory=list, max_length=8)

    @field_validator("version", mode="before")
    @classmethod
    def reject_boolean_version(cls, value):
        if isinstance(value, bool):
            raise ValueError("生成语义版本不能使用布尔值。")
        return value


BranchTaskId = Annotated[str, Field(pattern=r"^[a-z][a-z0-9_-]{0,47}$")]
RouterKind = Literal["condition", "multi_route"]


class InputTextCase(BaseModel):
    model_config = ConfigDict(extra="forbid")
    operator: Literal["equals", "contains"]
    text: str = Field(min_length=1, max_length=256)
    task_id: BranchTaskId | None


class InputTextChoice(BaseModel):
    """Ordered requirements on the original input, not executable control edges."""
    model_config = ConfigDict(extra="forbid")
    cases: list[InputTextCase] = Field(min_length=1, max_length=8)
    default_task_id: BranchTaskId | None


class BinaryTextChoice(InputTextChoice):
    cases: list[InputTextCase] = Field(min_length=1, max_length=1)
    default_task_id: BranchTaskId

    @model_validator(mode="after")
    def check_binary(self):
        if self.cases[0].task_id is None or self.cases[0].operator != "contains":
            raise ValueError("独立选择需要两路业务结果及明确的包含条件。")
        return self


IndependentChoices = Annotated[list[BinaryTextChoice], Field(min_length=2, max_length=2)]


def independent_join_delta(choices, task_ids, result_inputs, alternatives):
    """Return the common consumer and its extra/missing alternatives, or no provable join."""
    axes = [frozenset((c.cases[0].task_id, c.default_task_id)) for c in choices]
    refs = axes[0] | axes[1]
    owners = [t for t in task_ids if refs.issubset(result_inputs.get(t, ()))]
    if axes[0] & axes[1] or not refs.issubset(task_ids) or len(owners) != 1:
        return None
    owner, = owners
    expected = {axis for axis in axes if len(axis) == 2}
    actual = {i: frozenset(g.dependencies) for i, g in enumerate(alternatives)
              if g.task_id == owner and not refs.isdisjoint(g.dependencies)}
    return owner, [i for i, pair in actual.items() if pair not in expected], expected.difference(actual.values())


ParsedFieldName = Annotated[str, Field(pattern=r"^[A-Za-z_][A-Za-z0-9_]{0,47}$")]

DUTY_SOURCE_PREFIX = "分支交付依据："
DutyQuote = Annotated[str, Field(min_length=1, max_length=160)]


class BooleanDutySources(BaseModel):
    """Quoted obligations, not a proof that the model understood the goal."""
    model_config = ConfigDict(extra="forbid")
    when_true: DutyQuote
    when_false: DutyQuote

    @field_validator("when_true", "when_false")
    @classmethod
    def single_literal_line(cls, value):
        if (not value.isprintable() or value.strip() != value or
                any(token in value for token in ("{{", "}}", DUTY_SOURCE_PREFIX))):
            raise ValueError("TASK_BRANCH_DUTY_SOURCE：依据须为单行原文，不含模板或依据标记。")
        return value

    def grounded(self, goal):
        spans = [(goal.find(q), goal.rfind(q), len(q)) for q in (self.when_true, self.when_false)]
        return (all(start >= 0 and start == last for start, last, _ in spans)
                and (spans[0][0] + spans[0][2] <= spans[1][0] or spans[1][0] + spans[1][2] <= spans[0][0]))

    def lines(self):
        return [DUTY_SOURCE_PREFIX + q for q in (self.when_true, self.when_false)]


class ParsedBooleanChoice(BaseModel):
    """One assertion about a validated, flat JSON object; not an executable node."""
    model_config = ConfigDict(extra="forbid")
    field: ParsedFieldName
    required_fields: dict[ParsedFieldName, Literal["boolean", "string", "integer", "number"]] = Field(
        min_length=1, max_length=12)
    true_task_id: BranchTaskId
    false_task_id: BranchTaskId
    duty_sources: BooleanDutySources | None = Field(default=None, description=(
        "原需求能定位两侧不同交付时，各摘一段独有、不重叠的原文。when_true/when_false 按布尔值而非连线顺序。"
        "无法逐字定位时不编造，省略后职责归属未验证。"))

    @model_serializer(mode="wrap")
    def omit_absent_sources(self, handler):
        data = handler(self)
        if self.duty_sources is None:
            data.pop("duty_sources", None)
        return data

    @model_validator(mode="after")
    def required_boolean(self):
        if self.required_fields.get(self.field) != "boolean":
            raise ValueError("TASK_PARSED_BOOLEAN_FIELD：条件字段必须是必填布尔值。")
        return self

    def expected_schema(self):
        return {"type": "object", "required": sorted(self.required_fields),
                "properties": {k: {"type": v} for k, v in self.required_fields.items()}}


class GenerationBranchSemantics(GenerationTaskSemantics):
    version: Literal[2]
    required_routers: list[RouterKind] = Field(max_length=2)
    input_choice: InputTextChoice | None = None
    parsed_boolean: ParsedBooleanChoice | None = None
    independent_choices: IndependentChoices | None = None

    @model_serializer(mode="wrap")
    def omit_absent_helper(self, handler):
        # Do not change historical public snapshots or joint-repair checksums.
        data = handler(self)
        if self.parsed_boolean is None:
            data.pop("parsed_boolean", None)
        if self.independent_choices is None:
            data.pop("independent_choices", None)
        return data

    @model_validator(mode="after")
    def check_requirements(self):
        if len(set(self.required_routers)) != len(self.required_routers) or (
            self.version == 2 and not (self.required_routers or self.input_choice or self.parsed_boolean or self.independent_choices)
        ):
            raise ValueError("分支要求不能重复或为空。")
        if self.parsed_boolean and self.input_choice:
            raise ValueError("TASK_PARSED_BOOLEAN_SOURCE：原文字面选择与解析后选择不可混作同一声明。")
        if self.independent_choices and (self.parsed_boolean or self.input_choice):
            raise ValueError("TASK_CHOICE_PRODUCT：独立判断不能同时声明优先选择或解析字段选择。")
        return self


TaskResultRefs = Annotated[list[BranchTaskId], Field(max_length=8)]


class GenerationResultSemantics(GenerationBranchSemantics):
    version: Literal[3]
    result_inputs: dict[BranchTaskId, TaskResultRefs] = Field(min_length=1, max_length=8)


class MetaPlannerTaskPlan(BaseModel):
    summary: str = Field(min_length=1, max_length=4_000)
    assumptions: list[str] = Field(default_factory=list, max_length=12)
    tasks: list[MetaPlannerTask] = Field(min_length=1, max_length=8)
    generation_semantics: GenerationTaskSemantics | GenerationBranchSemantics | GenerationResultSemantics | None = None

    @model_validator(mode="after")
    def validate_generation_semantics(self):
        if self.generation_semantics is None:
            return self
        tasks = {task.task_id: task for task in self.tasks}
        if choices := getattr(self.generation_semantics, "independent_choices", None):
            delta = independent_join_delta(choices, tasks, getattr(self.generation_semantics, "result_inputs", {}),
                                          self.generation_semantics.alternatives)
            if delta is None or delta[1] or delta[2]:
                raise ValueError("TASK_CHOICE_PRODUCT：每组选一项，两组职责不同；共同汇总必须消费两组结果，不能跨组择一。")
        if isinstance(self.generation_semantics, GenerationBranchSemantics) and (typed := self.generation_semantics.parsed_boolean):
            if not {typed.true_task_id, typed.false_task_id} <= tasks.keys():
                raise ValueError("TASK_PARSED_BOOLEAN_TASK：两个布尔出口必须关联已声明的业务职责，解析校验不属于任务。")
        if isinstance(self.generation_semantics, GenerationResultSemantics):
            inputs = self.generation_semantics.result_inputs
            if inputs.keys() != {key for key, task in tasks.items() if task.depends_on}:
                raise ValueError("TASK_RESULT_INPUTS_REQUIRED：须逐一标明有前置职责的任务使用哪些结果。")
            for owner, refs in inputs.items():
                if not _valid_result_inputs(owner, refs, tasks[owner].depends_on) or not set(refs) <= tasks.keys():
                    raise ValueError("TASK_RESULT_INPUTS_INVALID：结果来源须为不重复的已声明直接前置职责。")
        if isinstance(self.generation_semantics, GenerationBranchSemantics) and (choice := self.generation_semantics.input_choice):
            if any(ref is not None and ref not in tasks for ref in [*(case.task_id for case in choice.cases), choice.default_task_id]):
                raise ValueError("TASK_BRANCH_TASK_UNKNOWN：分支交付必须引用计划中的职责，或明确表示错误终点。")
        used: dict[str, set[str]] = {}
        for index, group in enumerate(self.generation_semantics.alternatives):
            dependencies = set(group.dependencies)
            task = tasks.get(group.task_id)
            if task is None or group.task_id in dependencies or not dependencies <= tasks.keys() or not dependencies <= set(task.depends_on):
                raise TaskAlternativeError(index, "只能从消费任务自己的直接前置职责中选择，不能填写后继或其他任务。")
            if len(dependencies) != len(group.dependencies) or dependencies & used.setdefault(group.task_id, set()):
                raise TaskAlternativeError(index, "的前置职责重复，或与该任务已有备选组重叠。")
            used[group.task_id].update(dependencies)
        return self


def _valid_result_inputs(owner, refs, dependencies):
    return owner not in refs and len(refs) == len(set(refs)) and set(refs) <= set(dependencies)


class MetaPlannerResourceBinding(BaseModel):
    task_id: str
    kind: Literal[
        "external_xpert",
        "knowledge_base",
        "toolset_resource",
        "plugin_resource",
    ]
    resource_id: str = Field(min_length=1, max_length=200)
    tool_name: str = Field(default="", max_length=120)
    description: str = Field(default="", max_length=1_000)
    top_k: int = Field(default=5, ge=1, le=50)
    score_threshold: float = Field(default=0.0, ge=0, le=1)


class MetaPlannerMiddlewareBinding(BaseModel):
    task_id: str
    middleware_id: str = Field(min_length=1, max_length=160)
    priority: int = Field(default=100, ge=0, le=10_000)
    config: dict[str, Any] = Field(default_factory=dict)


class MetaPlannerAgentBlueprint(BaseModel):
    task_id: str
    name: str = Field(min_length=1, max_length=120)
    role_prompt: str = Field(min_length=1, max_length=20_000)
    task_input: str = Field(min_length=1, max_length=8_000)
    output_variable: str = Field(pattern=r"^[A-Za-z_][A-Za-z0-9_]{0,127}$")
    model_id: str | None = Field(default=None, max_length=300)
    source_agent_id: str | None = Field(default=None, min_length=1, max_length=160)


class MetaPlannerBlueprint(BaseModel):
    name: str = Field(min_length=1, max_length=120)
    description: str = Field(default="", max_length=2_000)
    tags: list[str] = Field(default_factory=list, max_length=20)
    starters: list[str] = Field(default_factory=list, max_length=8)
    agents: list[MetaPlannerAgentBlueprint] = Field(min_length=1, max_length=8)
    resources: list[MetaPlannerResourceBinding] = Field(
        default_factory=list, max_length=40
    )
    middleware: list[MetaPlannerMiddlewareBinding] = Field(
        default_factory=list, max_length=40
    )
    prompt_profile_ids: list[str] = Field(default_factory=list, max_length=20)


MetaPlannerValueType = WorkflowValueType


class GraphIntentNodeResourceRefV3(BaseModel):
    model_config = ConfigDict(extra="forbid")

    resource_id: str = Field(min_length=1, max_length=200)


class MetaPlannerIRInputBinding(BaseModel):
    port: str = Field(pattern=r"^[A-Za-z_][A-Za-z0-9_-]{0,63}$")
    variable: str = Field(pattern=r"^[A-Za-z_][A-Za-z0-9_]{0,127}$")
    value_type: MetaPlannerValueType = "any"


class MetaPlannerIROutputBinding(BaseModel):
    port: str = Field(pattern=r"^[A-Za-z_][A-Za-z0-9_-]{0,63}$")
    variable: str = Field(pattern=r"^[A-Za-z_][A-Za-z0-9_]{0,127}$")
    value_type: MetaPlannerValueType = "any"


class MetaPlannerIRNode(BaseModel):
    ref: str = Field(pattern=r"^[a-z][a-z0-9_-]{0,63}$")
    kind: str = Field(min_length=1, max_length=80)
    title: str = Field(min_length=1, max_length=120)
    description: str = Field(default="", max_length=2_000)
    task_ids: list[str] = Field(default_factory=list, max_length=8)
    inputs: list[MetaPlannerIRInputBinding] = Field(default_factory=list, max_length=50)
    outputs: list[MetaPlannerIROutputBinding] = Field(
        default_factory=list, max_length=16
    )
    resource_ref: GraphIntentNodeResourceRefV3 | None = None
    config: dict[str, Any] = Field(default_factory=dict)


class MetaPlannerIRControlEdge(BaseModel):
    source_ref: str = Field(pattern=r"^[a-z][a-z0-9_-]{0,63}$")
    target_ref: str = Field(pattern=r"^[a-z][a-z0-9_-]{0,63}$")


class MetaPlannerIRResourceBinding(BaseModel):
    model_config = ConfigDict(extra="forbid")

    target_ref: str = Field(pattern=r"^[a-z][a-z0-9_-]{0,63}$")
    kind: Literal[
        "external_xpert",
        "knowledge_base",
        "toolset_resource",
        "plugin_resource",
    ]
    resource_id: str = Field(min_length=1, max_length=200)
    tool_name: str = Field(default="", max_length=120)
    description: str = Field(default="", max_length=1_000)
    top_k: int = Field(default=5, ge=1, le=50)
    score_threshold: float = Field(default=0.0, ge=0, le=1)


class MetaPlannerIRMiddlewareBinding(BaseModel):
    model_config = ConfigDict(extra="forbid")

    target_ref: str = Field(pattern=r"^[a-z][a-z0-9_-]{0,63}$")
    middleware_id: str = Field(min_length=1, max_length=160)
    priority: int = Field(default=100, ge=0, le=10_000)
    config: dict[str, Any] = Field(default_factory=dict)


class MetaPlannerIRFinalOutput(BaseModel):
    node_ref: str = Field(pattern=r"^[a-z][a-z0-9_-]{0,63}$")
    variable: str = Field(pattern=r"^[A-Za-z_][A-Za-z0-9_]{0,127}$")


MetaPlannerWorkflowAgentConfig = WorkflowAgentPlannerConfig


class MetaPlannerTypedBlueprintV2(BaseModel):
    ir_version: Literal[2] = 2
    name: str = Field(min_length=1, max_length=120)
    description: str = Field(default="", max_length=2_000)
    tags: list[str] = Field(default_factory=list, max_length=20)
    starters: list[str] = Field(default_factory=list, max_length=8)
    nodes: list[MetaPlannerIRNode] = Field(min_length=1, max_length=24)
    control_edges: list[MetaPlannerIRControlEdge] = Field(
        default_factory=list, max_length=40
    )
    resources: list[MetaPlannerIRResourceBinding] = Field(
        default_factory=list, max_length=40
    )
    middleware: list[MetaPlannerIRMiddlewareBinding] = Field(
        default_factory=list, max_length=40
    )
    prompt_profile_ids: list[str] = Field(default_factory=list, max_length=20)
    final_output: MetaPlannerIRFinalOutput


class GraphIntentInputBindingV3(BaseModel):
    model_config = ConfigDict(extra="forbid")

    port: str = Field(pattern=r"^[A-Za-z_][A-Za-z0-9_-]{0,63}$")
    variable: str = Field(pattern=r"^[A-Za-z_][A-Za-z0-9_]{0,127}$")
    source_ref: str = Field(pattern=r"^[a-z][a-z0-9_-]{0,63}$")
    source_port: str = Field(pattern=r"^[A-Za-z_][A-Za-z0-9_-]{0,63}$")
    value_schema: WorkflowValueSchema = Field(default_factory=WorkflowValueSchema)


class GraphIntentOutputBindingV3(BaseModel):
    model_config = ConfigDict(extra="forbid")

    port: str = Field(pattern=r"^[A-Za-z_][A-Za-z0-9_-]{0,63}$")
    variable: str = Field(pattern=r"^[A-Za-z_][A-Za-z0-9_]{0,127}$")
    value_schema: WorkflowValueSchema = Field(default_factory=WorkflowValueSchema)


class GraphIntentNodeV3(BaseModel):
    model_config = ConfigDict(extra="forbid")

    ref: str = Field(pattern=r"^[a-z][a-z0-9_-]{0,63}$")
    kind: str = Field(min_length=1, max_length=80)
    title: str = Field(min_length=1, max_length=120)
    description: str = Field(default="", max_length=2_000)
    task_ids: list[str] = Field(default_factory=list, max_length=8)
    inputs: list[GraphIntentInputBindingV3] = Field(
        default_factory=list, max_length=50
    )
    outputs: list[GraphIntentOutputBindingV3] = Field(
        default_factory=list, max_length=16
    )
    resource_ref: GraphIntentNodeResourceRefV3 | None = None
    config: dict[str, Any] = Field(default_factory=dict)


class GraphIntentControlEdgeV3(BaseModel):
    model_config = ConfigDict(extra="forbid")

    source_ref: str = Field(pattern=r"^[a-z][a-z0-9_-]{0,63}$")
    outcome_ref: str = Field(
        default="success",
        pattern=r"^(?:success|error|matched|unmatched|case_[1-8]|default)$",
    )
    target_ref: str = Field(pattern=r"^[a-z][a-z0-9_-]{0,63}$")

    @model_validator(mode="before")
    @classmethod
    def normalize_legacy_edge(cls, value: Any) -> Any:
        if not isinstance(value, dict):
            return value
        payload = dict(value)
        if "outcome" in payload or "join" in payload:
            if "outcome_ref" in payload:
                raise ValueError("control edge cannot mix outcome_ref with legacy fields")
            outcome = payload.pop("outcome", "success")
            join = payload.pop("join", "all")
            if outcome != "success" or join != "all":
                raise ValueError("only legacy outcome=success/join=all is supported")
            payload["outcome_ref"] = "success"
        return payload


class GraphIntentFinalOutputSourceV3(BaseModel):
    model_config = ConfigDict(extra="forbid")

    node_ref: str = Field(pattern=r"^[a-z][a-z0-9_-]{0,63}$")
    port: str = Field(default="result", pattern=r"^[A-Za-z_][A-Za-z0-9_-]{0,63}$")


class GraphIntentFinalOutputV3(BaseModel):
    model_config = ConfigDict(extra="forbid")

    sources: list[GraphIntentFinalOutputSourceV3] = Field(min_length=1, max_length=8)
    selection_policy: Literal["exactly_one_arrived"] = "exactly_one_arrived"

    @model_validator(mode="before")
    @classmethod
    def normalize_legacy_source(cls, value: Any) -> Any:
        if not isinstance(value, dict):
            return value
        payload = dict(value)
        legacy_keys = {"node_ref", "port", "variable"} & set(payload)
        if legacy_keys:
            if "sources" in payload:
                raise ValueError("final output cannot mix sources with legacy fields")
            node_ref = payload.pop("node_ref", None)
            port = payload.pop("port", "result")
            payload.pop("variable", None)
            payload["sources"] = [{"node_ref": node_ref, "port": port}]
        return payload


class GraphIntentV3(BaseModel):
    _pinned_vision_model: dict[str, Any] | None = PrivateAttr(default=None)
    model_config = ConfigDict(extra="forbid")

    # Trusted decompilation constraints are deliberately absent from the JSON
    # schema, so model output cannot forge immutable resource versions.
    _pinned_resource_versions: dict[tuple[str, str, str], int] = PrivateAttr(
        default_factory=dict
    )
    _pinned_prompt_profile_versions: dict[str, int] = PrivateAttr(
        default_factory=dict
    )
    _pinned_node_resources: dict[tuple[str, str], dict[str, Any]] = PrivateAttr(
        default_factory=dict
    )

    ir_version: Literal[3] = 3
    name: str = Field(min_length=1, max_length=120)
    description: str = Field(default="", max_length=2_000)
    tags: list[str] = Field(default_factory=list, max_length=20)
    starters: list[str] = Field(default_factory=list, max_length=8)
    nodes: list[GraphIntentNodeV3] = Field(min_length=1, max_length=24)
    control_edges: list[GraphIntentControlEdgeV3] = Field(
        default_factory=list, max_length=40
    )
    resources: list[MetaPlannerIRResourceBinding] = Field(
        default_factory=list, max_length=40
    )
    middleware: list[MetaPlannerIRMiddlewareBinding] = Field(
        default_factory=list, max_length=40
    )
    prompt_profile_ids: list[str] = Field(default_factory=list, max_length=20)
    final_output: GraphIntentFinalOutputV3


class ResolvedGraphPortV3(BaseModel):
    name: str
    direction: Literal["input", "output"]
    value_schema: WorkflowValueSchema
    required: bool = False
    cardinality: Literal["one", "many"] = "one"
    binding: Literal["variable", "literal", "resource", "none"] = "variable"


class ResolvedNodeResourceSnapshotV3(BaseModel):
    kind: Literal["knowledge_base", "data_table"]
    resource_id: str
    version_policy: Literal["active", "pinned"]
    observed_version_id: str | None = None
    pinned_schema_version: int | None = None
    schema_checksum: str = ""
    fields: dict[str, WorkflowValueSchema] = Field(default_factory=dict)
    required_fields: tuple[str, ...] = ()
    snapshot_checksum: str
    warnings: list[str] = Field(default_factory=list)


class ResolvedGraphNodeV3(BaseModel):
    ref: str
    node_id: str
    kind: str
    role: Literal["input", "output", "executable", "resource", "metadata"]
    title: str
    description: str = ""
    task_ids: list[str] = Field(default_factory=list)
    config: dict[str, Any] = Field(default_factory=dict)
    ports: list[ResolvedGraphPortV3] = Field(default_factory=list)
    contract_version: int
    contract_checksum: str
    compiler_checksum: str
    execution: dict[str, Any] = Field(default_factory=dict)
    resource_contracts: list[dict[str, Any]] = Field(default_factory=list)
    resource_snapshot: ResolvedNodeResourceSnapshotV3 | None = None
    vision_model_snapshot: VisionModelBindingSnapshot | None = None
    write_grant: DataTableWriteGrant | None = None


class ResolvedGraphEndpointV3(BaseModel):
    node_ref: str
    node_id: str
    port: str | None = None
    handle: str | None = None


class ResolvedGraphEdgeV3(BaseModel):
    ref: str
    mode: Literal["control", "data", "binding", "metadata"]
    source: ResolvedGraphEndpointV3
    target: ResolvedGraphEndpointV3
    variable: str | None = None
    value_schema: WorkflowValueSchema | None = None
    outcome_ref: str | None = None
    join: Literal["all"] | None = None


class ResolvedPromptProfileV3(BaseModel):
    profile_id: str
    pinned_version: int
    checksum: str = ""


class ResolvedGraphIRV3(BaseModel):
    ir_version: Literal[3] = 3
    name: str
    description: str = ""
    tags: list[str] = Field(default_factory=list)
    starters: list[str] = Field(default_factory=list)
    nodes: list[ResolvedGraphNodeV3]
    edges: list[ResolvedGraphEdgeV3]
    prompt_profiles: list[ResolvedPromptProfileV3] = Field(default_factory=list)
    final_output: GraphIntentFinalOutputV3
    control_flow_contract_version: Literal[1, 2] = 2
    control_flow_report: dict[str, Any] = Field(default_factory=dict)
    default_outcome: Literal["success"] = "success"
    join_policy: Literal["all"] = "all"
    terminal_count: int = Field(default=1, ge=1, le=8)
    compensation: dict[str, Any] = Field(
        default_factory=lambda: {"enabled": False}
    )
    contract_version: int
    capability_snapshot_version: str
    capability_snapshot_hash: str
    graph_checksum: str = ""


class MetaPlannerIRCompatibility(BaseModel):
    source_version: Literal[2, 3]
    upgraded: bool = False
    lossy: bool = False
    warnings: list[str] = Field(default_factory=list)


class MetaPlannerCapabilitySnapshot(BaseModel):
    version: str
    ir_version: Literal[2, 3] = 2
    supported_ir_versions: list[Literal[2, 3]] = Field(default_factory=lambda: [2])
    control_flow_contract_version: int = 0
    # Persisted V2 proposals did not carry NodeContract metadata. Keep them
    # readable; newly built snapshots always set the V3 values explicitly.
    contract_version: int = 2
    contract_checksum: str = ""
    snapshot_hash: str
    generated_at: float
    node_registry_version: str
    nodes: list[dict[str, Any]]
    middleware: list[dict[str, Any]]
    external_xperts: list[dict[str, Any]]
    knowledge_bases: list[dict[str, Any]]
    data_tables: list[dict[str, Any]] = Field(default_factory=list)
    toolsets: list[dict[str, Any]]
    plugins: list[dict[str, Any]]
    prompt_profiles: list[dict[str, Any]]
    models: list[dict[str, Any]]
    vision_models: list[dict[str, Any]] = Field(default_factory=list)
    agents: list[dict[str, Any]] = Field(default_factory=list)
    default_scope: MetaPlannerScope
    authoring_protocol_version: int = 0
    authoring_operation_schema: dict[str, Any] = Field(default_factory=dict)
    authoring_adapter_checksums: dict[str, str] = Field(default_factory=dict)
    authoring_limits: dict[str, int] = Field(default_factory=dict)


class MetaPlannerPreviewResponse(BaseModel):
    plan: MetaPlannerTaskPlan
    candidate: dict[str, Any]
    validation: dict[str, Any]
    warnings: list[str] = Field(default_factory=list)
    repair_used: bool = False
    capability_snapshot_version: str
    capability_snapshot_hash: str
    ir_version: Literal[2, 3] = 3
    graph_ir: dict[str, Any] | None = None
    graph_ir_checksum: str = ""
    compatibility: MetaPlannerIRCompatibility = Field(
        default_factory=lambda: MetaPlannerIRCompatibility(source_version=3)
    )


class MetaPlannerGenerateResponse(BaseModel):
    proposal_id: str
    proposal_revision: int
    mode: Literal["create", "update"]
    target_xpert_id: str | None = None
    base_revision: int | None = None
    plan: MetaPlannerTaskPlan
    candidate: dict[str, Any]
    validation: dict[str, Any]
    warnings: list[str] = Field(default_factory=list)
    repair_used: bool = False
    capability_snapshot_version: str
    capability_snapshot_hash: str
    ir_version: Literal[2, 3] = 3
    graph_ir: dict[str, Any] | None = None
    graph_ir_checksum: str = ""
    compatibility: MetaPlannerIRCompatibility = Field(
        default_factory=lambda: MetaPlannerIRCompatibility(source_version=3)
    )
    run_id: str | None = None
    provider_route_receipts: ProviderRouteReceiptSummary | None = None
