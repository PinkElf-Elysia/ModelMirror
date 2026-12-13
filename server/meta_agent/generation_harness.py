"""Bounded generation-only projection. Existing compilers own execution facts."""
from __future__ import annotations

from copy import deepcopy
import json
import re
from typing import Annotated, Any, Literal, Union, get_args

from pydantic import BaseModel, ConfigDict, Field, TypeAdapter, ValidationError, field_validator, model_validator

from .branch_proof import canonical_text_router
from .entry_contract import ENTRY_RULE, entry_format
from .goal_results import check_goal_results, goal_result_prompt, required_goal_results
from .role_visibility import ROLE_SCOPE_HINT, explicit_role_scopes
from .capabilities import assert_scope_is_authorized
from .delivery_contract import DeliveryProfile, DeliveryReviewLimit, FormatRole, MAX_SIGNALS, delivery_profile
from .generation_contract import (
    DEPENDENCY_PLANNING_CONTRACT, SHARED_BRANCH_TASK_RULE, GenerationTask, GenerationTaskPlan, compact_generation_schema,
    generation_node_kinds, task_dependency_projection,
)
from .graph_ir_v3 import _resolve_immutable_resource_version, resolve_node_resource_snapshot
from .generation_diagnostics import TypedPredecessorError
from .literal_routing import explicit_first_match, literal_route_witnesses, missing_ordered_branch_boundary, priority_overlap, required_choice_product
from .node_adapters import get_planner_node_adapter
from .planner import extract_json_object_text
from .planning_consistency import _ref as _diagnostic_ref
from .resource_generation_contract import resource_generation_contract
from .source_stop import SourceStop, source_stop
from .schemas import BranchTaskId, GraphIntentNodeV3, GenerationTaskSemantics, IndependentChoices, InputTextChoice, MetaPlannerIRResourceBinding, MetaPlannerTaskPlan, ParsedBooleanChoice, RouterKind, TaskResultRefs, _valid_result_inputs, independent_join_delta
from .vision_contract import VISION_ATTACHMENT_CONTRACT, resolve_planner_vision_model
from .write_contract import WRITE_KINDS

try:
    from server.workflow_native.node_contracts import canonical_checksum
    from server.xpert_runtime.workflow_node_registry import workflow_node_registry
except ModuleNotFoundError as exc:
    if exc.name != "server":
        raise
    from workflow_native.node_contracts import canonical_checksum
    from xpert_runtime.workflow_node_registry import workflow_node_registry


class DecisionModel(BaseModel):
    model_config = ConfigDict(extra="forbid")


PRESENTATION_ASSUMPTION_RULE = (
    "展示假设仅限不改变任务验收的标题、排版等细节。不得改变用户指定的交付格式、交付数量、读者对应的交付要求、"
    "业务分支、阈值、资源或授权；这些要求不清晰或互不相容时必须澄清，不能通过假设、分流或格式转换改写。"
    "只可逐字选择本次 Schema 给出的展示默认项，不需要假设时填 []；不能自拟内容再标记 presentation。"
)

PresentationDefault = Literal[
    "使用简体中文标题。",
    "在不改变交付格式和内容要求的前提下，统一标点与段落间距。",
    "在不改变交付要求的前提下，为未命名的步骤补充简短标题。",
]


BRANCH_QUESTION_RULE = (
    "缺少决定业务分支的数值边界才问 threshold；已给边界、互斥结论可同时命中且没有优先级时问 branch_priority。"
    "输入字段或类型不明且影响分流或校验时问 input_contract；已定义且兼容的规则不必追问。"
)


INPUT_CHOICE_RULE = (
    "input_choice 仅表达用户明确要求按原始输入选择不同工作或错误终点的运行时分支。"
    "同次输入中共同提供的章节标题、字段名、材料标签属于 input_contract，不是择一路径的条件；原文出现比较词仅证明词语来源，不证明需要分支。"
    "需要先分析才能判断的情况，不能用输入标题冒充分析结果。"
    "无条件串行、并行或所有出口执行完全相同工作时填 null。不同出口可共享 task_id，但必须有不同的实际职责实现，不能重复引用同一节点或添加无意义路由。"
    "比较方式和完整字面值须成对来自用户对原文的明确比较要求；不可把待判断的业务性质当作输入中要搜索的词。"
    "确有业务选择但未给出判据时选择 needs_clarification，不得以 input_choice=null 省略选择。"
    "task_id=null 仅表示错误终点。"
) + BRANCH_QUESTION_RULE + SHARED_BRANCH_TASK_RULE


ROUTER_REQUIREMENTS_RULE = (
    "router_requirements 默认填 {}。只有用户明确点名必须使用某个节点时，才从本次 Schema 提供的原文名称选项中选择，"
    "并在 required_operations 声明该操作；名称出现只是引用依据，不代表用户要求或新增授权。"
    "普通分流不等于固定节点要求；只有单组、按优先级匹配原文的分流才填 input_choice，不要复制业务条件到 router_requirements。"
    "没有固定实现要求不等于没有业务分支；不能因此删除分支、任务或前置结果。"
)


def final_delivery_contract() -> dict[str, Any]:
    """Guidance shared by planning and repair, not a semantic acceptance check."""
    return {
        "version": 1,
        "authority": "generation_guidance_only",
        "automatic_content_verification": False,
        "planning_rule": (
            "每个任务的 output_contract 描述该步骤产物；终端任务的 output_contract 和 acceptance 还必须覆盖原需求要求对外返回的全部内容。"
            "需要保留的前置明细、依据、引文或其他组成部分，不能因为交给后续任务处理就从最终职责中消失。"
            "以需返回的前置产物、当前新增产物及保留依据分别描述终端职责，不能只在 summary、description 或展示假设中承诺。"
        ),
        "evidence_rule": (
            "前置结果被读取或消费，不等于已经向用户交付。按原需求分别核对处理职责和最终内容保留；"
            "给每项建议引用依据，也不等于返回完整前置明细；用户要求两者时须同时保留，不能只剩结论、编号或指代。仅内部分析材料不应强制展示。"
        ),
        "recipe_rule": (
            "将原需求和计划中的完整最终交付职责写入最终 Agent 的 role_prompt、task_input，并通过真实结果来源传入所需证据。"
            "最终输出按 exactly_one_arrived 选择一个 Agent 结果，不会自动拼接前置节点；多个交付组成部分须由该最终职责组织。"
        ),
        "scope_rule": (
            "仅保留原需求要求返回的内容，不全量转储内部材料、私有记录、隐藏推理或工具输出。"
            "互斥路径只消费实际到达的分支，不能为保留内容读取未执行分支或扩大资源授权。"
            "不新增无职责 Agent，不超出 Agent 上限，不放宽终点选择或类型校验。"
        ),
        "repair_rule": (
            "修复时同时核对任务职责、结果来源、最终提示和终点，不能修正连线后丢失交付组成部分。"
            "遵守当前修复协议与固定 checksum；协议不允许修改的职责不能擅自改写，无法合法修复时保留待人工处理。"
        ),
        "proof_boundary": (
            "静态校验只能证明声明的结构、来源和路径，不验证任意自然语言内容完整性；"
            "通过不能替代需求验收，也不能证明下游模型已完整保留证据。"
        ),
    }


class PresentationAssumption(DecisionModel):
    text: PresentationDefault = Field(description=PRESENTATION_ASSUMPTION_RULE)
    impact: Literal["presentation"]


class AssessedTask(GenerationTask):
    model_config = ConfigDict(json_schema_extra={"if": {"required": ["depends_on"],
        "properties": {"depends_on": {"minItems": 1}}}, "then": {"required": ["result_inputs"]}})
    result_inputs: TaskResultRefs = Field(default_factory=list)

    @model_validator(mode="after")
    def check_result_inputs(self):
        if self.depends_on and "result_inputs" not in self.model_fields_set:
            raise ValueError("TASK_RESULT_INPUTS_REQUIRED：有前置职责时须填写 result_inputs；只有先后要求时填空数组。")
        if not _valid_result_inputs(self.task_id, self.result_inputs, self.depends_on):
            raise ValueError("TASK_RESULT_INPUTS_INVALID：结果来源须为不重复的已声明直接前置职责。")
        return self


class AssessedTaskPlan(GenerationTaskPlan):
    tasks: list[AssessedTask] = Field(min_length=1, max_length=8)
    assumptions: list[PresentationAssumption] = Field(default_factory=list, max_length=12)


class DecisionVersion(DecisionModel):
    version: Literal[1]

    @field_validator("version", mode="before")
    @classmethod
    def strict_version(cls, value):
        if isinstance(value, bool):
            raise ValueError("需求理解协议版本不能使用布尔值。")
        return value


class CriticalQuestion(DecisionModel):
    category: Literal["delivery", "branch", "authorization", "resource", "threshold"]
    question: str = Field(min_length=1, max_length=500)


class ClarificationDecision(DecisionVersion):
    decision: Literal["needs_clarification"]
    summary: str = Field(min_length=1, max_length=600)
    questions: list[CriticalQuestion] = Field(min_length=1, max_length=3)

    @model_validator(mode="after")
    def unique_questions(self):
        if len({item.question.strip() for item in self.questions}) != len(self.questions):
            raise ValueError("关键澄清问题不能重复。")
        return self


class UnsupportedDecision(DecisionVersion):
    decision: Literal["unsupported"]
    summary: str = Field(min_length=1, max_length=600)
    constraint: Literal["capability", "authorization", "execution_intent"]


_LEGACY_STOP = TypeAdapter(Annotated[Union[ClarificationDecision, UnsupportedDecision], Field(discriminator="decision")])

# Private model input is V2. The public stop DTO and its checksum stay V1.
OperationRef = Annotated[str, Field(pattern=r"^[a-z][a-z0-9_.:-]{0,95}$")]
TypedOutputQuote = Annotated[str, Field(min_length=2, max_length=120)]
TYPED_PREDECESSOR_RULE = (
    "解析、必填和类型检查只产生已校验的输入，由 parsed_boolean 表达，不是任务，也没有业务结果 ID。"
    "若真、假职责之前另有独立业务任务，typed_predecessor_outputs 按任务 ID 引用原文明确要求生成、出具等的产物名称，"
    "并在该任务的 output_contract 中写明这份产物。不把字段名、JSON 类型或校验动作当作独立产物。"
    "没有前置业务产物时省略此映射；若 Schema 提供该字段，空对象也表示没有声明。"
    "没有 parsed_boolean 时不能填写非空映射，不为原始输入创建任务、depends_on 或 result_inputs。"
)


class OperationAssessment(DecisionModel):
    version: Literal[2]
    required_operations: list[OperationRef] = Field(max_length=40)


class ReadyDecision(OperationAssessment):
    decision: Literal["ready"]
    plan: AssessedTaskPlan
    input_choice: InputTextChoice | None = Field(description=INPUT_CHOICE_RULE)
    independent_choices: IndependentChoices | None = Field(default=None, description=(
        "同一原文的两个独立包含判断，两组各含一个 case 和一个默认职责，四种组合都应交付两项。"
        "仅同组的不同职责是汇总的备选，不能把两个组列为择一；input_choice 填 null。"))
    parsed_boolean: ParsedBooleanChoice | None = Field(default=None, description=(
        "原始 JSON 经严格校验后，以一个必填布尔字段选择两个业务职责时填写。required_fields 只列原需求的"
        "必填标量字段及真实类型；两个出口引用业务任务，可共用同一职责。解析与校验由辅助节点承担，不在 plan.tasks "
        "中添加任务或前置任务 ID。input_choice 填 null；不要仅为此声明固定路由实现。无效输入在解析处停止，不进入 false。"))
    typed_predecessor_outputs: dict[BranchTaskId, TypedOutputQuote] = Field(
        default_factory=dict, max_length=8, description=TYPED_PREDECESSOR_RULE)
    router_requirements: dict[RouterKind, Annotated[str, Field(min_length=1, max_length=256)]] = Field(
        default_factory=dict, max_length=2, description=ROUTER_REQUIREMENTS_RULE)
    delivery_formats: dict[str, FormatRole] | None = Field(default=None, max_length=MAX_SIGNALS)


class BusinessQuestion(DecisionModel):
    topic: Literal["deliverable", "format_priority", "branch_condition", "branch_priority", "threshold", "input_contract"]


class ScopeQuestion(DecisionModel):
    topic: Literal["resource", "authorization"]
    operation: OperationRef


class ClarificationRequest(OperationAssessment):
    decision: Literal["needs_clarification"]
    questions: list[BusinessQuestion | ScopeQuestion] = Field(min_length=1, max_length=3)


class UnsupportedRequest(DecisionModel):
    version: Literal[2]
    decision: Literal["unsupported"]
    constraint: Literal["capability", "authorization", "execution_intent", "workflow_cycle"]


_DECISION = TypeAdapter(Annotated[Union[ReadyDecision, ClarificationRequest, UnsupportedRequest], Field(discriminator="decision")])
_STOP = TypeAdapter(Annotated[Union[ClarificationRequest, UnsupportedRequest], Field(discriminator="decision")])
_BUSINESS_QUESTIONS = {
    "deliverable": ("delivery", "这次需要哪种交付物：一份说明，还是一份工作流草稿？"),
    "format_priority": ("delivery", "最终交付只能采用一种格式时，你希望优先保留哪项要求？"),
    "branch_condition": ("branch", "要依据什么条件决定走哪条分支？"),
    "branch_priority": ("branch", "多个条件同时满足时，应优先走哪条分支？"),
    "threshold": ("threshold", "判断采用什么阈值和单位？边界值应归入哪一侧？"),
    "input_contract": ("delivery", "运行时会提供哪些输入字段、各自是什么类型和单位？请只说明输入结构，不要提供真实业务数据或凭据。"),
}
_UNSUPPORTED = {
    "capability": "本次可用能力无法覆盖所需操作。补充连接信息不能使该操作可用，未创建草稿。",
    "authorization": "无法在本次已选授权内核实所需操作。不要在对话中补交凭据或授予权限，未创建草稿。",
    "execution_intent": "本入口只生成待审批草稿，不能直接执行或部署这项任务。",
}

_BOUNDARY_TOPICS = ("threshold", "input_contract")
_BOUNDARY_RULE = ("需求按相对程度选择不同处理，但未核实该判据的分界。核对授权后选 needs_clarification，"
                  "确认阈值、单位、边界归属及运行时输入结构。删除路由节点、让 Agent 自行判断或填写数值均不能补足用户依据。")


def planning_operations(request, snapshot):
    """Use the effective (already narrowed) scope; an unrelated grant is not a witness."""
    operations = dict.fromkeys(generation_node_kinds(request, snapshot), "node")
    resources = resource_generation_contract(request, snapshot)
    for group in ("node_owned_resources", "agent_bound_resources"):
        operations.update((item["kind"], "resource") for item in resources[group] if item["resource_ids"])
    operations.update((f"middleware:{mid}", "middleware") for mid in request.scope.middleware_ids)
    return operations


class PlanningStopped(ValueError):
    """A valid planning decision, not a Provider or candidate validation failure."""

    def __init__(self, decision: ClarificationDecision | UnsupportedDecision, *, resolution="preflight",
                 basis: SourceStop | None = None):
        self.decision = decision
        self.resolution = resolution
        self.stop_context: dict[str, Any] = {}
        self.basis = basis
        self.code = "TASK_CLARIFICATION_REQUIRED" if decision.decision == "needs_clarification" else "TASK_UNSUPPORTED"
        self.public_message = "需求存在关键歧义，请补充确认后显式发起新生成。" if decision.decision == "needs_clarification" else "当前授权与能力无法支持该需求，未创建候选。"
        super().__init__(self.public_message)

    def receipt(self) -> dict[str, Any]:
        return {"version": 1, "status": self.decision.decision, "code": self.code,
                "resolution": self.resolution,
                "stop_attribution": {**self.stop_context, "origin": self._origin(),
                                     "reason_basis": ("original_goal" if self.basis else "model_reported"
                                                      if self.resolution == "model_choice" else self.resolution)},
                **({"decision_basis": self.basis.basis()} if self.basis else {}),
                "decision_checksum": canonical_checksum(self.decision.model_dump(mode="json")),
                "question_count": len(self.decision.questions) if isinstance(self.decision, ClarificationDecision) else 0,
                "candidate_created": False, "automatic_resume": False}

    def _origin(self):
        if self.resolution == "legacy_stop_projection":
            return "unverified"
        if self.resolution != "model_choice":
            return "server_intercept"
        if self.stop_context.get("answer_matches_schema") is True:
            return {"open": "model_open_choice", "stop_only": "model_restricted_choice"}.get(
                self.stop_context.get("decision_space"), "unverified")
        return "unverified"

    def public_result(self) -> dict[str, Any]:
        return {"error": self.public_message, "code": self.code, "status": self.decision.decision,
                "planning_decision": self.decision.model_dump(mode="json"),
                "planning_receipt": self.receipt(), "next_action": "explicit_new_generation"}


def _unsupported(constraint, *, resolution="scope_check"):
    if constraint == "workflow_cycle":
        return PlanningStopped(UnsupportedDecision(version=1, decision="unsupported", constraint="capability",
            summary="草稿只支持有向无环图，不能把运行结果沿回边送回前一步并反复执行。生成调用预算不是工作流循环次数；未展开为有限步骤，也未创建候选。"),
            resolution=resolution)
    return PlanningStopped(UnsupportedDecision(version=1, decision="unsupported", constraint=constraint,
                                              summary=_UNSUPPORTED[constraint]), resolution=resolution)


def _question_operations(topic, operations):
    return {op for op, owner in operations.items()
            if owner == "resource" or (topic == "authorization" and owner == "middleware")}


def _public_questions(questions, required, operations, *, resolution="model_choice", goal=""):
    rendered = []
    for question in questions:
        if isinstance(question, ScopeQuestion):
            op = question.operation
            if op not in required or op not in _question_operations(question.topic, operations):
                raise _unsupported("authorization")
            category = question.topic
            text = (f"在已经选定的资源中，{op} 要使用哪一项？只需说明界面中的名称。"
                    if category == "resource" else f"这份草稿是否需要使用已授权的 {op} 操作？此处不能新增权限。")
        else:
            category, text = _BUSINESS_QUESTIONS[question.topic]
            if question.topic == "branch_priority" and (interval := priority_overlap(goal)):
                text = f"两个数值范围在 {interval} 内重叠。若两条规则同时命中且只能交付一种结论，应以哪条为准？"
        rendered.append(CriticalQuestion(category=category, question=text))
    return PlanningStopped(ClarificationDecision(version=1, decision="needs_clarification",
        summary="请确认以下影响草稿的要求，不需要提供登录或连接凭据。", questions=rendered), resolution=resolution)


def is_planning_stop(payload: Any) -> bool:
    return isinstance(payload, dict) and payload.get("decision") in ("needs_clarification", "unsupported")


def _source_decision(proof, payload, operations):
    decision = None
    if is_planning_stop(payload):
        try:
            decision = _STOP.validate_python(payload)
        except ValidationError:
            pass  # Never credit a malformed reply with choosing the stop.
    if isinstance(decision, UnsupportedRequest) and decision.constraint in {"authorization", "capability"}:
        return _unsupported(decision.constraint, resolution="model_choice")
    if isinstance(decision, ClarificationRequest):
        # Preserve the existing rejection of invented authorization/resource identities.
        _public_questions(decision.questions, decision.required_operations, operations)
    matched = (isinstance(decision, ClarificationRequest) and bool(proof.question) and
               [q.topic for q in decision.questions] == ["branch_priority"]) or (
               isinstance(decision, UnsupportedRequest) and not proof.question and decision.constraint == "workflow_cycle")
    origin = "模型按原需求限定的停止类型作答。" if matched else "服务端依据原需求拦截，模型未给出相符的停止决定。"
    if proof.question:
        public = ClarificationDecision(version=1, decision="needs_clarification", summary=origin + "请先确认冲突规则的优先级。",
                                       questions=[CriticalQuestion(category="branch", question=proof.question)])
    else:
        cycle = _unsupported("workflow_cycle").decision
        public = cycle.model_copy(update={"summary": origin + cycle.summary})
    return PlanningStopped(public, resolution="model_choice" if matched else "source_stop_contract", basis=proof)


def _format_question(resolution="delivery_contract"):
    category, question = _BUSINESS_QUESTIONS["format_priority"]
    return PlanningStopped(ClarificationDecision(version=1, decision="needs_clarification",
        summary="同一份最终交付的硬性格式要求存在冲突，尚未创建候选。请先确认哪项要求优先。",
        questions=[CriticalQuestion(category=category, question=question)]), resolution=resolution)


def _unverified_assumption(payload):
    """A model's impact label is not evidence that arbitrary prose is noncritical."""
    if not isinstance(payload, dict) or payload.get("version") != 2 or payload.get("decision") != "ready":
        return False
    plan = payload.get("plan")
    assumptions = plan.get("assumptions") if isinstance(plan, dict) else None
    if not isinstance(assumptions, list):
        return False
    return any(isinstance(item, dict) and isinstance(item.get("text"), str)
               and item["text"] not in get_args(PresentationDefault)
               for item in assumptions[:12])


def _assumption_question():
    return PlanningStopped(ClarificationDecision(version=1, decision="needs_clarification",
        summary="生成结果包含未经确认的自由文本假设，无法证明它只影响展示；未创建候选。",
        questions=[CriticalQuestion(category="delivery", question=
            "请明确尚未确定的业务规则或交付要求；涉及分流时，请给出判定阈值、单位和边界，以及运行时输入字段与类型。")]),
        resolution="assumption_contract")


def _unproven_literal(payload, goal, witnesses):
    if not isinstance(payload, dict) or payload.get("version") != 2 or payload.get("decision") != "ready":
        return False
    choice = payload.get("input_choice")
    cases = choice.get("cases") if isinstance(choice, dict) else None
    if not isinstance(cases, list) or not 1 <= len(cases) <= 8:
        return False
    values = {value for _, value in witnesses}
    return any(isinstance(case, dict) and case.get("operator") in ("contains", "equals")
               and isinstance(text := case.get("text"), str) and 0 < len(text) <= 256
               and (not values or text in goal and text not in values) for case in cases)


def _literal_question():
    return PlanningStopped(ClarificationDecision(version=1, decision="needs_clarification",
        summary="需求没有确认按所声明的字面值匹配原文，尚未创建候选。",
        questions=[CriticalQuestion(category="branch", question="分流要判断哪个业务条件？如为数值，请说明阈值、单位及边界归属；如要匹配原文，请说明是完全等于还是包含哪个字面值。"),
                   CriticalQuestion(category="delivery", question=_BUSINESS_QUESTIONS["input_contract"][1])]),
        resolution="input_choice_contract")


def _boundary_question():
    return _public_questions([BusinessQuestion(topic=topic) for topic in _BOUNDARY_TOPICS],
                             (), {}, resolution="branch_criterion_contract")


def _delivery_profile(goal):
    try:
        return delivery_profile(goal)
    except DeliveryReviewLimit:
        raise PlanningStopped(UnsupportedDecision(version=1, decision="unsupported", constraint="capability",
            summary=f"本次需要核对的格式引用超过 {MAX_SIGNALS} 处，超出单次需求理解上限。未截断需求或创建候选，请缩小核对范围。"),
            resolution="delivery_review_limit") from None


def _router_source_names(text):
    titles = {item.kind: item.title for section in workflow_node_registry.sections() for item in section.items
              if item.kind in get_args(RouterKind)}
    names = {}
    for kind, title in titles.items():
        found = ([kind] if re.search(r"(?<![a-zA-Z0-9_])" + re.escape(kind) + r"(?![a-zA-Z0-9_])", text) else [])
        if title in text and title not in found:
            found.append(title)
        if found:
            names[kind] = found
    return names


def _grounded_router_pins(quotes, goal):
    if not isinstance(quotes, dict):
        return set()
    names = _router_source_names(goal)
    # Check boundaries in the source too, not only in a model-selected substring.
    return {kind for kind, text in quotes.items() if kind in names and isinstance(text, str)
            and 0 < len(text) <= 256 and text in goal
            and set(names[kind]).intersection(_router_source_names(text).get(kind, ()))}


_INDEPENDENT_ROUTER = "condition"


def _routers_without_evidence(declared, pins, choice, independent):
    if choice is not None:
        return set()
    return declared - pins - ({_INDEPENDENT_ROUTER} if independent else set())


def _product_available(goal, operations, witnesses):
    return (not explicit_first_match(goal) and {_INDEPENDENT_ROUTER, "variable_aggregator", "json_serialize"} <= operations.keys()
            and len({text for op, text in witnesses if op == "contains"}) >= 2)


def _independent_literals_disjoint(groups):
    left, right = (c.cases[0].text for c in groups)
    return left not in right and right not in left


def _retained_independent_choices(previous, goal, operations):
    if (not isinstance(previous, dict) or previous.get("independent_choices") is None
        or previous.get("input_choice") is not None or previous.get("parsed_boolean") is not None):
        return None
    witnesses = literal_route_witnesses(goal)
    if not _product_available(goal, operations, witnesses):
        return None
    try:
        groups = TypeAdapter(IndependentChoices).validate_python(previous["independent_choices"])
    except ValidationError:
        return None
    if _independent_literals_disjoint(groups) and all((c.cases[0].operator, c.cases[0].text) in witnesses for c in groups):
        return groups
    return None


def _router_requirement_feedback(previous, goal, operations, independent=None):
    if not isinstance(previous, dict) or previous.get("version") != 2 or previous.get("decision") != "ready":
        return None
    quotes = previous.get("router_requirements")
    if not isinstance(quotes, dict):
        quotes = {}
    names = _router_source_names(goal)
    grounded = _grounded_router_pins(quotes, goal)
    required = previous.get("required_operations")
    declared_kinds = {kind for kind in get_args(RouterKind) if isinstance(required, list) and kind in required}
    unproven = _routers_without_evidence(declared_kinds, grounded, previous.get("input_choice"), independent)
    issues = []
    # Only known fields and booleans enter feedback; do not echo arbitrary model keys or values.
    for kind in get_args(RouterKind):
        declared = kind in declared_kinds
        if kind in unproven and kind in operations and kind not in quotes:
            issues.append({"path": ["required_operations", required.index(kind)],
                           "code": "TASK_BRANCH_ROUTER_EVIDENCE_REQUIRED",
                           "correction": ("remove_unwitnessed_operation" if independent and kind not in names
                                          else "review_business_choice_or_remove_inferred_operation")})
        if kind not in quotes or kind in grounded and declared and kind in operations:
            continue
        correction = ("requires_scope_stop" if kind not in operations else
                      "declare_authorized_operation" if kind in grounded else
                      "select_source_quote_or_remove_unproven_pin" if kind in names else "remove_ungrounded_pin")
        issues.append({"path": ["router_requirements", kind], "code": "TASK_BRANCH_ROUTER_UNGROUNDED",
                       "quote_grounded": kind in grounded, "source_name_available": kind in names,
                       "operation_declared": declared, "operation_authorized": kind in operations,
                       "correction": correction})
    if not issues:
        return None
    return {"issues": issues, "preserve": ["input_choice", "plan.tasks", "plan.tasks[].depends_on", "plan.tasks[].result_inputs",
                                          *(["independent_choices"] if independent else [])],
            **({"independent_rule": "两项有原文依据的独立判断支持 condition；不要改成有优先级的单路选择。"} if independent else {}),
            **({"typed_predicate": "若原需求以经校验的必填布尔字段分流，使用 parsed_boolean 保留字段和出口职责；不为机械校验新增 Agent 任务。"}
               if _offered_boolean_fields(goal, operations) else {}),
            "rule": "先按 control_contract 复核整项需求：运行能力不支持或关键规则冲突时，改为对应的停止决定。"
                    "仅在仍应继续生成时修正标出的固定实现依据：无原文名称依据时移除该标记，不删除业务选择、职责或结果依赖；"
                    "有依据时按本次 Schema 选择原文引用并声明已授权操作。已有合法固定要求不能删除，未授权操作必须停止。"
                    "删除无依据的实现声明不能消除业务选择。判据必须来自用户需求，不能改由 Agent 判断或由修正计划补写数值；"
                    "只有明确按原文比较时才填写 input_choice，业务边界不明时澄清；"
                    "仅为类型校验失败停止而推断的路由须从 required_operations 移除，不把失败停止改成业务分支。"
                    "返回完整修正决定，不原样重交失败字段；之后仍须通过全部语义校验。"}


def _task_reference_feedback(previous):
    if not isinstance(previous, dict) or previous.get("version") != 2 or previous.get("decision") != "ready":
        return None
    plan = previous.get("plan")
    if not isinstance(plan, dict):
        return None
    issues, blocked = [], []

    def rows(value, path):
        if not isinstance(value, list) or len(value) > 8:
            blocked.append(path)
            return []
        return value

    tasks = rows(plan.get("tasks"), ["plan", "tasks"])
    ids = [t.get("task_id") if isinstance(t, dict) else None for t in tasks]
    usable = bool(ids) and all(isinstance(ref, str) for ref in ids) and len(set(ids)) == len(ids)
    if not usable:
        blocked.append(["plan", "tasks"])
        ids = []
    dependencies = {}

    def reference(value, path, owner=None, direct=None):
        if not isinstance(value, str):
            blocked.append(path)
            return
        declared = value in ids
        predecessor = value in direct and value != owner if direct is not None else None
        if declared and predecessor is not False:
            return
        issue = {"path": path, "ref": _diagnostic_ref(value), "declared": declared,
                 "direct_predecessor": predecessor,
                 "code": "TASK_REFERENCE_UNKNOWN" if not declared else "TASK_REFERENCE_NOT_PREDECESSOR"}
        if direct is not None:
            issue.update(owner_task_id=_diagnostic_ref(owner),
                         valid_direct_predecessors=[ref for ref in direct if ref in ids and ref != owner and _diagnostic_ref(ref)])
        issues.append(issue)

    # Only project bounded identity/set membership facts. Existing validators and
    # the control-flow analyzer still own legality, reachability and mutual exclusion.
    if usable:
        for index, task in enumerate(tasks):
            owner, path = task["task_id"], ["plan", "tasks", index]
            raw_direct = task.get("depends_on", [])
            direct = rows(raw_direct, [*path, "depends_on"])
            dependencies[owner] = direct if isinstance(raw_direct, list) and len(raw_direct) <= 8 and all(isinstance(ref, str) for ref in direct) else None
            for offset, ref in enumerate(direct):
                reference(ref, [*path, "depends_on", offset])
            for offset, ref in enumerate(rows(task.get("result_inputs", []), [*path, "result_inputs"])):
                reference(ref, [*path, "result_inputs", offset], owner, dependencies[owner])
        semantics = plan.get("generation_semantics")
        if isinstance(semantics, dict):
            path = ["plan", "generation_semantics", "alternatives"]
            for index, group in enumerate(rows(semantics.get("alternatives", []), path)):
                if not isinstance(group, dict):
                    blocked.append([*path, index])
                    continue
                owner = group.get("task_id")
                reference(owner, [*path, index, "task_id"])
                direct = dependencies.get(owner) if isinstance(owner, str) else None
                for offset, ref in enumerate(rows(group.get("dependencies"), [*path, index, "dependencies"])):
                    reference(ref, [*path, index, "dependencies", offset], owner, direct)
        choices = [(["input_choice"], previous.get("input_choice"))]
        if isinstance(previous.get("independent_choices"), list):
            choices.extend((["independent_choices", i], group) for i, group in enumerate(previous["independent_choices"][:2]))
        for loc, choice in choices:
            if not isinstance(choice, dict):
                continue
            for index, case in enumerate(rows(choice.get("cases"), [*loc, "cases"])):
                path = [*loc, "cases", index, "task_id"]
                if not isinstance(case, dict) or "task_id" not in case:
                    blocked.append(path)
                elif case["task_id"] is not None:
                    reference(case["task_id"], path)
            if "default_task_id" not in choice:
                blocked.append([*loc, "default_task_id"])
            elif choice["default_task_id"] is not None:
                reference(choice["default_task_id"], [*loc, "default_task_id"])
        if isinstance(typed := previous.get("parsed_boolean"), dict):
            for arm in ("true_task_id", "false_task_id"):
                reference(typed.get(arm), ["parsed_boolean", arm])
    if not issues and not blocked:
        return None
    return {"version": 1, "authority": "reference_diagnostics_only", "status": "failed" if issues else "blocked",
            "declared_task_ids": [ref for ref in ids if _diagnostic_ref(ref)], "issues": issues,
            "blocked_paths": blocked, "blocked_checks": ["control_scenarios", "task_requirements_per_path"],
            "rule": DEPENDENCY_PLANNING_CONTRACT["repair_rule"]}


def _shared_branch_task(choice, task_ids):
    if choice is None:
        return None
    targets = [*(case.task_id for case in choice.cases), choice.default_task_id]
    return targets[0] if targets[0] in task_ids and all(ref == targets[0] for ref in targets) else None


def _task_dependency_feedback(previous, independent=None):
    if not isinstance(previous, dict) or previous.get("version") != 2 or previous.get("decision") != "ready":
        return None
    plan = previous.get("plan")
    if not isinstance(plan, dict):
        return None
    tasks, semantics = plan.get("tasks"), plan.get("generation_semantics")
    if independent and semantics is None:
        semantics = {"version": 1, "alternatives": []}
    if not isinstance(tasks, list) or not 1 <= len(tasks) <= 8 or not isinstance(semantics, dict):
        return None
    ids = [task.get("task_id") if isinstance(task, dict) else None for task in tasks]
    if not all(isinstance(ref, str) for ref in ids) or len(set(ids)) != len(ids):
        return None
    groups = semantics.get("alternatives")
    if not isinstance(groups, list) or len(groups) > 8:
        return None
    try:
        choice = InputTextChoice.model_validate(previous["input_choice"]) if previous.get("input_choice") is not None else None
    except ValidationError:
        choice = None
    shared = _shared_branch_task(choice, ids)
    owners, issues = {task["task_id"]: task for task in tasks}, []
    if independent and all(_diagnostic_ref(ref) for ref in ids):
        # Project only declared result edges, independently of other repairable fields.
        try:
            assessed = AssessedTaskPlan.model_validate({**plan, "generation_semantics": None})
            declared = GenerationTaskSemantics.model_validate(semantics)
        except ValidationError:
            pass
        else:
            delta = independent_join_delta(independent, ids, {t.task_id: t.result_inputs for t in assessed.tasks},
                                          declared.alternatives)
            if delta is not None:
                owner, unexpected, missing = delta
                if unexpected or missing:
                    issues.append({"path": ["plan", "generation_semantics", "alternatives"], "code": "TASK_CHOICE_PRODUCT",
                        "owner_task_id": owner, "unexpected_indices": unexpected,
                        "missing_within_group_pairs": sorted(sorted(pair) for pair in missing),
                        "rule": "只移除所列位置的备选组，补齐缺少的同组职责对。组内共享一个职责时不设备选；"
                                "保留两项判断、各出口职责以及汇总的 depends_on 和 result_inputs。"})
    grouped = {}
    for group in groups:
        if isinstance(group, dict) and isinstance(group.get("task_id"), str):
            refs = group.get("dependencies")
            if isinstance(refs, list) and len(refs) <= 8:
                grouped.setdefault(group["task_id"], set()).update(ref for ref in refs if isinstance(ref, str))
    for index, group in enumerate(groups):
        if not isinstance(group, dict) or not isinstance(group.get("task_id"), str):
            continue
        owner, refs = group["task_id"], group.get("dependencies")
        deps = owners.get(owner, {}).get("depends_on")
        if (owner not in owners or not isinstance(refs, list) or len(refs) > 8
                or not all(isinstance(ref, str) for ref in refs)
                or not isinstance(deps, list) or len(deps) > 8 or not all(isinstance(ref, str) for ref in deps)):
            continue
        code = ("TASK_ALTERNATIVE_CARDINALITY" if len(set(refs)) < 2 else
                "TASK_ALTERNATIVE_SHARED_BRANCH_TASK" if shared is not None and shared in refs else None)
        if code:
            issues.append({"path": ["plan", "generation_semantics", "alternatives", index, "dependencies"],
                "code": code, "owner_task_id": _diagnostic_ref(owner),
                "declared_member_ids": [ref for ref in refs if ref in ids and _diagnostic_ref(ref)],
                "declared_required_dependencies": [ref for ref in deps if ref not in grouped.get(owner, ())
                                                   and ref in ids and _diagnostic_ref(ref)]})
    if not issues:
        return None
    return {"version": 1, "authority": "declared_relation_consistency_only", "status": "failed",
            "shared_branch_task_id": _diagnostic_ref(shared), "issues": issues,
            "blocked_checks": ["control_scenarios", "task_requirements_per_path"],
            "rule": SHARED_BRANCH_TASK_RULE + "合法引用不证明互斥。共享职责仍为必需项；移除无意义备选组时保留 depends_on、result_inputs 和真实分支。"
                    "不同职责的备选仍需图中路径证明，不能改名、丢弃职责或拼入其他前置来消除结构错误。"}


def _check_dependency_choice(decision):
    # A contradiction between declarations, not a second path analyzer. Distinct
    # branch tasks and choices not fully described here still require graph proof.
    shared = _shared_branch_task(decision.input_choice, {task.task_id for task in decision.plan.tasks})
    semantics = decision.plan.generation_semantics
    if shared is not None and semantics and any(shared in group.dependencies for group in semantics.alternatives):
        raise ValueError("TASK_ALTERNATIVE_SHARED_BRANCH_TASK：" + SHARED_BRANCH_TASK_RULE)


def _check_revised_branches(previous, routers, choice, goal, witnesses, independent=None):
    if not isinstance(previous, dict) or previous.get("version") != 2 or previous.get("decision") != "ready":
        return
    old = previous.get("input_choice")
    pinned = _grounded_router_pins(previous.get("router_requirements"), goal)
    if not pinned.issubset(routers):
        raise ValueError("TASK_BRANCH_REQUIREMENT_DROPPED：计划修正不能删除原先明确声明的路由。")
    if old is None:
        return
    error = "TASK_BRANCH_REQUIREMENT_CHANGED：计划修正不能删除分流要求或改写已固定的条件和交付。"
    if independent and required_choice_product(goal, witnesses):
        try:
            former = InputTextChoice.model_validate(old)
        except ValueError:
            pass
        else:
            if (len(former.cases) == 2 and all(g.cases[0] in former.cases for g in independent)
                and former.default_task_id in {c.default_task_id for c in independent}):
                return
    if choice is None:
        raise ValueError(error)
    plan = previous.get("plan")
    tasks = plan.get("tasks") if isinstance(plan, dict) else None
    ids = {t["task_id"] for t in (tasks[:8] if isinstance(tasks, list) else [])
           if isinstance(t, dict) and isinstance(t.get("task_id"), str)}

    def changed_target(row, key, after):
        before = row.get(key)
        return key in row and (before is None or isinstance(before, str) and before in ids) and before != after

    if not isinstance(old, dict):
        return
    if changed_target(old, "default_task_id", choice.default_task_id):
        raise ValueError(error)
    cases = old.get("cases")
    if not isinstance(cases, list) or not 1 <= len(cases) <= 8:
        return
    if len(cases) != len(choice.cases):
        raise ValueError(error)
    # Only constrain the correction, never authorize it from a malformed response.
    # An extra or invalid field must not erase otherwise verifiable siblings.
    for row, revised in zip(cases, choice.cases):
        if not isinstance(row, dict):
            continue
        op, text = row.get("operator"), row.get("text")
        if (isinstance(text, str) and any(value == text and (text != revised.text or operator == op != revised.operator)
                                         for operator, value in witnesses)
                or changed_target(row, "task_id", revised.task_id)):
            raise ValueError(error)


_OUTPUT_DIRECTIVE = re.compile(
    r"(?:^|[。；;，,：:\n])\s*(?:(?:请|另需|需要|必须|先|首先|再|然后|分别|单独|独立|同时)\s*)*"
    r"(?:生成|形成|出具|编制|撰写|拟定|整理出|提取出|写出|列出|产出|提供|输出)"
    r"\s*(?:(?:一份|一张|一个)\s*)?[《「“\"']?"
    r"|(?:^|[.;,:\n])\s*(?:(?:please|first|then|separately)\s+)*(?:produce|generate|prepare|write|create)"
    r"\s+(?:(?:an?|the)\s+)?[\"']?", re.I)


def _named_predecessor_output(goal, quote, output, typed):
    if (not isinstance(quote, str) or not 2 <= len(quote) <= 120 or not quote.isprintable() or
            quote != quote.strip() or not isinstance(output, str) or quote not in output or
            quote in typed.required_fields or
            quote.casefold() in {"json", "object", "boolean", "string", "integer", "number", "true", "false"}):
        return False
    # A mention in the input schema (or an already attributed branch duty) is not a producer witness.
    arms = typed.duty_sources
    excluded = [(goal.index(q), goal.index(q) + len(q)) for q in (arms.when_true, arms.when_false)
                ] if arms and arms.grounded(goal) else []
    for directive in _OUTPUT_DIRECTIVE.finditer(goal):
        at = directive.end()
        if goal.startswith(quote, at) and not any(start < at + len(quote) and at < end for start, end in excluded):
            return True
    return False


def _typed_upstream(decision):
    typed = decision.parsed_boolean
    tasks = {task.task_id: task for task in decision.plan.tasks}
    arms = {typed.true_task_id, typed.false_task_id}
    visited, pending = set(), list(arms)
    while pending:
        ref = pending.pop()
        if ref not in visited and ref in tasks:
            visited.add(ref)
            pending.extend(tasks[ref].depends_on)
    return tasks, visited - arms


def _check_typed_predecessor_outputs(decision, goal, previous, operations):
    typed, claims = decision.parsed_boolean, decision.typed_predecessor_outputs
    if not typed:
        if claims or ("typed_predecessor_outputs" in decision.model_fields_set and not _offered_boolean_fields(goal, operations)):
            raise TypedPredecessorError("没有解析后布尔分支时请省略其前置产物映射；已提供该字段时也只能为空对象。")
        return
    tasks, expected = _typed_upstream(decision)
    if claims.keys() != expected:
        raise TypedPredecessorError(TYPED_PREDECESSOR_RULE)
    for ref, quote in claims.items():
        if not _named_predecessor_output(goal, quote, tasks[ref].output_contract, typed):
            raise TypedPredecessorError("未核实独立前置产物：依据须对应原需求明确要求产出的内容及该职责的输出契约，不能只引用输入字段或类型。")
    if isinstance(previous, dict) and previous.get("typed_predecessor_outputs"):
        try:
            prior = ReadyDecision.model_validate(previous)
        except ValidationError:
            return  # The independent result reference lock still applies to malformed plans.
        if prior.parsed_boolean:
            old_tasks, old_refs = _typed_upstream(prior)
            for ref in old_refs:
                old = prior.typed_predecessor_outputs.get(ref)
                if old != claims.get(ref) and _named_predecessor_output(goal, old, old_tasks[ref].output_contract, prior.parsed_boolean):
                    raise TypedPredecessorError("修正不能删除或更换已有依据的前置业务产物。")


def _check_revised_result_inputs(previous, result_inputs, goal):
    plan = previous.get("plan") if isinstance(previous, dict) and previous.get("version") == 2 and previous.get("decision") == "ready" else None
    tasks = plan.get("tasks") if isinstance(plan, dict) else None
    if not isinstance(tasks, list) or len(tasks) > 8:
        return
    ids = {t["task_id"] for t in tasks if isinstance(t, dict) and isinstance(t.get("task_id"), str)}
    for task in tasks:
        if not isinstance(task, dict) or not isinstance(task.get("task_id"), str):
            continue
        refs, deps = task.get("result_inputs"), task.get("depends_on")
        if not isinstance(refs, list) or not isinstance(deps, list):
            continue
        owner = task["task_id"]
        grounded = {ref for ref in refs[:8] if isinstance(ref, str) and ref != owner and ref in ids and ref in deps[:8]}
        if dropped := grounded.difference(result_inputs.get(owner, ())):
            # A valid ID proves the old reference existed, not that it was an Agent result.
            # Keep opaque claims protected without reporting them as verified business obligations.
            if previous.get("parsed_boolean") is not None:
                try:
                    prior = ReadyDecision.model_validate(previous)
                except ValidationError:
                    pass
                else:
                    producers, upstream = _typed_upstream(prior)
                    if any(not _named_predecessor_output(goal, prior.typed_predecessor_outputs.get(ref),
                               producers[ref].output_contract, prior.parsed_boolean) for ref in dropped & upstream):
                        raise TypedPredecessorError("原计划引用了来源未确认的前置结果；不能猜测它仅是输入校验并自动删除。请人工确认后重新规划。", unresolved=True)
            raise ValueError("TASK_RESULT_REQUIREMENT_DROPPED：计划修正不能移除已声明且可核实的前置结果。")


def parse_planning_decision(payload: Any, *, operations: dict[str, str], stop_only: bool = False,
                            goal: str = "", previous: Any = None) -> MetaPlannerTaskPlan:
    stopping = is_planning_stop(payload)
    proof = source_stop(goal) if isinstance(payload, dict) and payload.get("version") == 2 else None
    if stop_only and not stopping and not proof:
        raise ValueError("停止决定只能修正其结构，不能改为继续生成。")
    if not stopping and (not isinstance(payload, dict) or payload.get("decision") != "ready"):
        raise ValueError("需求理解决定无效，请使用本次 Schema 中的决定类型。")
    # Denial is monotonic: a malformed plan/question must not trigger a repair that
    # silently drops an already declared unavailable operation.
    required = payload.get("required_operations")
    if payload.get("version") == 2 and payload["decision"] != "unsupported" and isinstance(required, list) and any(
        isinstance(op, str) and op not in operations for op in required
    ):
        raise _unsupported("capability")
    if payload.get("version") == 2 and payload["decision"] == "ready":
        if payload.get("independent_choices") is not None and not {"condition", "variable_aggregator", "json_serialize"} <= operations.keys():
            raise _unsupported("capability")
        if payload.get("parsed_boolean") is not None and not {"json_deserialize", "condition"} <= operations.keys():
            raise _unsupported("capability")
        available_routers = set(get_args(RouterKind)).intersection(operations)
        grounded = _grounded_router_pins(payload.get("router_requirements"), goal)
        if not grounded.issubset(available_routers) or (
            isinstance(payload.get("input_choice"), dict) and not available_routers
        ):
            raise _unsupported("capability")
    if proof:
        raise _source_decision(proof, payload, operations)
    if payload.get("version") == 2 and payload["decision"] == "ready":
        # A format conflict is not a broken plan: decide it before repairing unrelated fields.
        if isinstance(required, list) and len(required) <= 40 and all(isinstance(op, str) and op in operations for op in required):
            delivery = _delivery_profile(goal)
            prior = previous.get("delivery_formats") if isinstance(previous, dict) and previous.get("version") == 2 and previous.get("decision") == "ready" else None
            if delivery and (reason := delivery.stop_reason(payload.get("delivery_formats", {}), prior)):
                raise _format_question(reason)
            if delivery is None and "delivery_formats" in payload:
                raise ValueError("DELIVERY_REVIEW_INVALID：本次需求没有待核对的格式引用，不能自行添加。")
        if missing_ordered_branch_boundary(goal):
            raise _boundary_question()
        if _unverified_assumption(payload) or _unverified_assumption(previous):
            raise _assumption_question()
        witnesses = literal_route_witnesses(goal)
        if _unproven_literal(previous, goal, witnesses) or previous is None and _unproven_literal(payload, goal, witnesses):
            raise _literal_question()
    try:
        if stopping and payload.get("version") == 1:
            old = _LEGACY_STOP.validate_python(payload)
            if isinstance(old, UnsupportedDecision):
                raise _unsupported(old.constraint, resolution="legacy_stop_projection")
            # V1 had no operation reference. Never use its free text to infer authorization.
            if any(q.category in {"resource", "authorization"} for q in old.questions):
                raise _unsupported("authorization", resolution="legacy_stop_projection")
            topics = {"delivery": "deliverable", "branch": "branch_condition", "threshold": "threshold"}
            raise _public_questions([BusinessQuestion(topic=topic) for topic in
                                     dict.fromkeys(topics[q.category] for q in old.questions)], (), operations,
                                    resolution="legacy_stop_projection")
        decision = _DECISION.validate_python(payload)
        if isinstance(decision, UnsupportedRequest):
            raise _unsupported(decision.constraint, resolution="model_choice")
        if not set(decision.required_operations).issubset(operations):
            raise _unsupported("capability")
        if isinstance(decision, ClarificationRequest):
            topics = [q.topic for q in decision.questions]
            model_stop = _public_questions(decision.questions, decision.required_operations, operations, goal=goal)
            delivery = _delivery_profile(goal)
            if delivery and delivery.source_conflict():
                raise _format_question("model_choice" if topics == ["format_priority"] else "delivery_contract")
            if missing_ordered_branch_boundary(goal) and not set(_BOUNDARY_TOPICS).issubset(topics):
                raise _boundary_question()
            raise model_stop
    except ValidationError:
        if stopping:
            # Locations as well as values may contain arbitrary model prose.
            raise ValueError("停止决定结构无效；请按所给 Schema 选择原因或问题类型，不填写自由文本。") from None
        raise
    plan = decision.plan.model_dump(mode="json", exclude={"tasks": {"__all__": {"result_inputs"}}})
    plan["assumptions"] = [item.text for item in decision.plan.assumptions]
    result_inputs = {t.task_id: t.result_inputs for t in decision.plan.tasks if t.depends_on}
    _check_revised_result_inputs(previous, result_inputs, goal)
    router_kinds = set(get_args(RouterKind))
    declared_routers = router_kinds.intersection(decision.required_operations)
    choice = decision.input_choice
    typed = decision.parsed_boolean
    independent = decision.independent_choices
    if explicit_first_match(goal) and (independent or required_choice_product(goal, witnesses)):
        if required_choice_product(goal, witnesses):
            raise _public_questions([BusinessQuestion(topic="branch_priority")], (), operations, goal=goal,
                                    resolution="input_choice_contract")
        raise ValueError("TASK_CHOICE_PRODUCT：需求要求首个命中即停止，不能改为两组独立执行。")
    if required_choice_product(goal, witnesses) and not independent:
        raise ValueError("TASK_CHOICE_PRODUCT：需求明确要求两组各取一项，请声明 independent_choices 并保留两个结果；不能使用单路优先选择。")
    if independent and any((c.cases[0].operator, c.cases[0].text) not in witnesses for c in independent):
        raise _literal_question()
    if independent and not _independent_literals_disjoint(independent):
        raise ValueError("TASK_CHOICE_PRODUCT：两个字面包含条件相关，无法产生四种独立组合。")
    if isinstance(previous, dict) and isinstance(old_groups := previous.get("independent_choices"), list):
        try:
            old_groups = TypeAdapter(IndependentChoices).validate_python(old_groups)
        except ValidationError:
            pass
        else:
            if all((c.cases[0].operator, c.cases[0].text) in witnesses for c in old_groups):
                for i, old in enumerate(old_groups):
                    _check_revised_branches({**previous, "input_choice": old.model_dump()},
                        sorted(_grounded_router_pins(decision.router_requirements, goal)),
                        independent[i] if independent else None, goal, witnesses)
    if typed and (choice or not typed.required_fields.keys() <= _offered_boolean_fields(goal, operations)):
        raise ValueError("TASK_PARSED_BOOLEAN_SOURCE：字段名称须来自原需求，不能混用原文字面判定。")
    if typed and typed.duty_sources and not typed.duty_sources.grounded(goal):
        raise ValueError("TASK_BRANCH_DUTY_SOURCE：两侧交付依据须分别来自原需求中唯一、不重叠的原文。")
    _check_revised_parsed_boolean(previous, typed, goal)
    _check_typed_predecessor_outputs(decision, goal, previous, operations)
    pins = _grounded_router_pins(decision.router_requirements, goal)
    if pins != decision.router_requirements.keys() or not pins.issubset(declared_routers):
        raise ValueError("TASK_BRANCH_ROUTER_UNGROUNDED：固定实现须属于已声明的必要操作，并引用需求中含该节点名称或 ID 的原文。")
    # A declared operation is permission-checked, but only a source quote pins its implementation.
    routers = sorted(pins)
    if choice and any(case.text not in goal for case in choice.cases):
        raise ValueError("TASK_BRANCH_LITERAL_NOT_GROUNDED：比较词须逐字来自目标，不能用近义词替代；不明确时请澄清。")
    _check_revised_branches(previous, routers, choice, goal, witnesses, independent)
    # On correction, changing a proven requirement is a repair error, not user ambiguity.
    if previous is not None and _unproven_literal(payload, goal, witnesses):
        raise _literal_question()
    if choice and any((case.operator, case.text) not in witnesses for case in choice.cases):
        raise ValueError("TASK_BRANCH_OPERATOR_NOT_GROUNDED：须使用需求明确指定的字面值及其比较方式；业务判据不明时应澄清。")
    if unproven := _routers_without_evidence(declared_routers, pins, choice, independent):
        if independent:
            raise ValueError("TASK_BRANCH_ROUTER_EVIDENCE_REQUIRED：两项独立判断支持 condition，但不能证明 "
                             + "、".join(sorted(unproven)) + "。若没有用户原文指定的实现依据，移除多报的操作，保留两项独立判断。")
        raise ValueError("TASK_BRANCH_ROUTER_EVIDENCE_REQUIRED：路由操作须有 input_choice 业务选择或有原文依据的 router_requirements；"
                         "类型校验失败停止不构成业务分支。只有多报实现时才移除声明；业务判据不明时应澄清，不能转交 Agent 或自拟阈值。")
    _check_dependency_choice(decision)
    if result_inputs or routers or choice or typed or independent:
        plan["generation_semantics"] = {**(plan["generation_semantics"] or {}), "version": 3 if result_inputs else 2,
            "required_routers": routers, "input_choice": choice.model_dump(mode="json") if choice else None}
        if result_inputs:
            plan["generation_semantics"]["result_inputs"] = result_inputs
        if typed:
            plan["generation_semantics"]["parsed_boolean"] = typed.model_dump(mode="json")
        if independent:
            plan["generation_semantics"]["independent_choices"] = [c.model_dump(mode="json") for c in independent]
    validated = MetaPlannerTaskPlan.model_validate(plan)
    check_goal_results(required_goal_results(goal), validated, result_inputs)
    return validated


def _field_names(goal):
    return set(re.findall(r"(?<![A-Za-z0-9_])[A-Za-z_][A-Za-z0-9_]{0,47}(?![A-Za-z0-9_])", goal))


def _entry_field_names(goal):
    return _field_names(goal) if entry_format(goal) == "json" else set()


def _offered_boolean_fields(goal, operations):
    return _entry_field_names(goal) if {"json_deserialize", "condition"} <= operations.keys() else set()


def _retained_parsed_boolean(previous, goal):
    if not isinstance(previous, dict) or previous.get("version") != 2 or previous.get("decision") != "ready":
        return
    old_value = previous.get("parsed_boolean")
    if not isinstance(old_value, dict):
        return
    try:
        # Validate the source separately so one malformed arm cannot erase the other.
        core = {**old_value, "true_task_id": "probe", "false_task_id": "probe"}
        sources = core.pop("duty_sources", None)
        old = ParsedBooleanChoice.model_validate(core)
    except ValueError:
        return
    if not old.required_fields.keys() <= _entry_field_names(goal):
        return
    if sources is not None:
        try:
            claimed = ParsedBooleanChoice.model_validate({**core, "duty_sources": sources})
        except ValueError:
            pass  # An invalid quote cannot unlock the independently validated predicate.
        else:
            if claimed.duty_sources.grounded(goal):
                old = claimed
    prior = previous.get("plan")
    tasks = prior.get("tasks") if isinstance(prior, dict) else None
    ids = {t["task_id"] for t in (tasks[:8] if isinstance(tasks, list) else [])
           if isinstance(t, dict) and isinstance(t.get("task_id"), str)}
    fixed_arms = {arm: old_value[arm] for arm in ("true_task_id", "false_task_id")
                  if isinstance(old_value.get(arm), str) and old_value[arm] in ids}
    return old, fixed_arms


def _check_revised_parsed_boolean(previous, typed, goal):
    binding = _retained_parsed_boolean(previous, goal)
    if binding is None:
        return
    old, fixed_arms = binding
    if old.duty_sources and (not typed or typed.duty_sources != old.duty_sources):
        raise ValueError("TASK_BRANCH_DUTY_SOURCE_DRIFT：不能删除或对调已定位的真、假交付依据。")
    if (not typed or typed.required_fields != old.required_fields or typed.field != old.field
        or any(ref != getattr(typed, arm) for arm, ref in fixed_arms.items())):
        raise ValueError("TASK_PARSED_BOOLEAN_DRIFT：修正不能移除已声明的解析条件、输入要求或已绑定的出口职责。")


def project_generation(request, snapshot, *, required_reads=()):
    """Narrow a copy of scope; never turn readiness into authorization."""
    assert_scope_is_authorized(request.scope, snapshot)
    contract = resource_generation_contract(request, snapshot)
    kinds = set(request.scope.allowed_node_kinds)
    choices: dict[str, set[str]] = {}
    for entry in contract["node_owned_resources"]:
        available = set()
        for resource_id in entry["resource_ids"]:
            try:
                resolve_node_resource_snapshot(GraphIntentNodeV3(
                    ref="availability", kind=entry["kind"], title="资源契约核验",
                    resource_ref={"resource_id": resource_id}, config={},
                ), snapshot)
            except (ValueError, TypeError, KeyError):
                continue
            available.add(resource_id)
        choices[entry["kind"]] = available
    if any(item["resource_id"] not in choices.get(item["node_kind"], set()) for item in required_reads):
        raise PlanningStopped(UnsupportedDecision(version=1, decision="unsupported", constraint="capability",
            summary="需求明确指定的资源读取当前不可用，不能省略该读取或改为普通回答。"))
    for entry in contract["agent_bound_resources"]:
        kind = entry["kind"]
        catalogs = {"external_xpert": snapshot.external_xperts, "knowledge_base": snapshot.knowledge_bases,
                    "toolset_resource": snapshot.toolsets, "plugin_resource": snapshot.plugins}
        catalog = {item["id"]: item for item in catalogs[kind]}
        available = set()
        for resource_id in entry["resource_ids"]:
            try:
                if kind == "knowledge_base":
                    resolve_node_resource_snapshot(GraphIntentNodeV3(
                        ref="availability", kind="knowledge_retrieval", title="知识绑定可用性核验",
                        resource_ref={"resource_id": resource_id}, config={},
                    ), snapshot)
                else:
                    _resolve_immutable_resource_version(catalog[resource_id], expected_version=None, label="绑定资源")
            except (ValueError, TypeError, KeyError):
                continue
            available.add(resource_id)
        choices[kind] = available
    # Update/delete require a same-table source that the existing compiler can trust.
    sources = choices.get("data_table_query", set()) | choices.get("data_table_insert", set())
    for kind in ("data_table_update", "data_table_delete"):
        if kind in choices:
            choices[kind] &= sources
    bound_kinds = set(get_args(MetaPlannerIRResourceBinding.model_fields["kind"].annotation))
    unavailable = []
    for kind in sorted(kinds):
        adapter = get_planner_node_adapter(kind)
        if ((adapter is not None and adapter.resource_kind) or kind in bound_kinds) and not choices.get(kind):
            unavailable.append({"kind": kind, "code": "AUTHORIZED_RESOURCE_UNAVAILABLE"})
        elif kind == "vision_understanding":
            try:
                resolve_planner_vision_model(request.vision_model_id, snapshot.vision_models)
            except ValueError:
                unavailable.append({"kind": kind, "code": "VISION_BINDING_UNAVAILABLE"})
    kinds -= {item["kind"] for item in unavailable}
    scope = request.scope.model_copy(deep=True)
    scope.allowed_node_kinds = sorted(kinds)
    scope.data_table_ids = sorted(choices.get("data_table_query", set()))
    scope.knowledge_base_ids = sorted(choices.get("knowledge_retrieval", set()) | choices.get("knowledge_base", set()))
    for field, kind in (("external_xpert_ids", "external_xpert"), ("toolset_ids", "toolset_resource"), ("plugin_ids", "plugin_resource")):
        setattr(scope, field, sorted(choices.get(kind, set())))
    scope.data_table_write_grants = [grant.model_copy(update={"operations": operations})
        for grant in scope.data_table_write_grants
        if (operations := [op for op in grant.operations if grant.table_id in choices.get(f"data_table_{op}", set())])]
    effective = request.model_copy(update={"scope": scope})
    if "workflow_agent" not in generation_node_kinds(effective, snapshot):
        raise PlanningStopped(UnsupportedDecision(version=1, decision="unsupported", constraint="authorization",
            summary="当前范围未授权承担任务和最终交付的 Agent 节点，不能生成可验证候选。"))
    return effective, {"version": 1, "original_scope_checksum": canonical_checksum(request.scope.model_dump(mode="json")),
        "effective_scope_checksum": canonical_checksum(scope.model_dump(mode="json")),
        "available_node_kinds": sorted(generation_node_kinds(effective, snapshot)), "unavailable": unavailable}


def _reachable_schema(schema: dict[str, Any]) -> dict[str, Any]:
    """Remove only unreachable definitions, never validation keywords."""
    result = deepcopy(schema)
    definitions = result.pop("$defs", {})
    needed: set[str] = set()

    def visit(value):
        if isinstance(value, list):
            for item in value:
                visit(item)
        elif isinstance(value, dict):
            for key, item in value.items():
                if key in {"$ref", "$dynamicRef"} and isinstance(item, str) and item.startswith("#/$defs/"):
                    name = item.split("/")[2]
                    if name not in needed:
                        needed.add(name)
                        visit(definitions[name])
                else:
                    visit(item)
    visit(result)
    if needed:
        result["$defs"] = {name: definitions[name] for name in sorted(needed)}
    return compact_generation_schema(result)


def _decision_schema(operations, *, stop_only, goal="", delivery: DeliveryProfile | None = None, retained_roles=None,
                     missing_boundary=False, proof=None, boolean_binding=None):
    proven_conflict = delivery is not None and delivery.source_conflict()
    stop_only = stop_only or proven_conflict
    schema = (_STOP if stop_only else _DECISION).json_schema()
    definitions = schema["$defs"]
    definitions["RequiredOperation"] = {"type": "string", "enum": [*sorted(operations), "outside_scope"]}
    for decision in (ClarificationRequest,) if stop_only else (ClarificationRequest, ReadyDecision):
        definitions[decision.__name__]["properties"]["required_operations"]["items"] = {"$ref": "#/$defs/RequiredOperation"}
    if not stop_only:
        delivery_guidance = final_delivery_contract()
        # Necessary only: the topology validator still proves the actual terminal count.
        definitions["AssessedTaskPlan"]["properties"]["tasks"].update({
            "if": {"minItems": 2},
            "then": {"contains": {"type": "object", "required": ["depends_on"],
                                  "properties": {"depends_on": {"minItems": 1}}}},
            "description": "多项任务若完全没有依赖就有多个终点。保留真实依赖，不虚构先后关系或汇总职责。",
        })
        fields = definitions["AssessedTask"]["properties"]
        fields["output_contract"]["description"] = delivery_guidance["planning_rule"]
        fields["acceptance"]["description"] = delivery_guidance["evidence_rule"]
        reference_fields = DEPENDENCY_PLANNING_CONTRACT["fields"]
        for definition, field, key in (
            ("AssessedTask", "task_id", "task_id"), ("AssessedTask", "depends_on", "depends_on"),
            ("AssessedTask", "result_inputs", "result_inputs"),
            ("GenerationDependencyAlternative", "task_id", "alternative_owner"),
            ("GenerationDependencyAlternative", "dependencies", "alternative_dependencies"),
            ("InputTextCase", "task_id", "branch_target"), ("InputTextChoice", "default_task_id", "branch_target"),
        ):
            definitions[definition]["properties"][field]["description"] = reference_fields[key]
        ready = definitions["ReadyDecision"]["properties"]
        product_enabled = _product_available(goal, operations, literal_route_witnesses(goal))
        if not product_enabled:
            ready.pop("independent_choices", None)
        else:
            definitions["BinaryTextChoice"]["properties"]["cases"]["items"] = {"allOf": [
                {"$ref": "#/$defs/InputTextCase"}, {"properties": {"operator": {"const": "contains"},
                 "task_id": {"type": "string"}}}]}
            if required_choice_product(goal, literal_route_witnesses(goal)):
                definitions["ReadyDecision"]["required"].append("independent_choices")
                ready["independent_choices"]["type"] = "array"
                ready["input_choice"] = {"type": "null"}
        if names := sorted(_offered_boolean_fields(goal, operations)):
            typed_fields = definitions["ParsedBooleanChoice"]["properties"]
            # Avoid mirroring a long goal into a second catalog; the decoder checks all names.
            if len(names) <= 32:
                typed_fields["field"]["enum"] = names
                typed_fields["required_fields"]["propertyNames"] = {"enum": names}
            ready["parsed_boolean"]["description"] = (
                TYPED_PREDECESSOR_RULE +
                "首次计划中，若交付职责相同、仅按布尔值改变内容，可共享任务 ID，分别说明两臂应交付什么；"
                "不同职责不得强行合并，类型无效不是 false。")
            if boolean_binding is not None:
                old, fixed_arms = boolean_binding
                definitions["ReadyDecision"]["required"].append("parsed_boolean")
                ready["parsed_boolean"]["type"] = "object"
                typed_fields["field"]["const"] = old.field
                typed_fields["required_fields"]["const"] = old.required_fields
                if old.duty_sources:
                    definitions["ParsedBooleanChoice"]["required"].append("duty_sources")
                    typed_fields["duty_sources"]["const"] = old.duty_sources.model_dump()
                for arm, ref in fixed_arms.items():
                    if _diagnostic_ref(ref) and re.fullmatch(typed_fields[arm]["pattern"], ref):
                        typed_fields[arm]["const"] = ref
        else:
            ready.pop("parsed_boolean", None)
            ready.pop("typed_predecessor_outputs", None)
        if delivery:
            ready["delivery_formats"] = delivery.roles_schema(retained_roles or {})
            if ready["delivery_formats"]["required"] or "not" in ready["delivery_formats"]:
                definitions["ReadyDecision"]["required"].append("delivery_formats")
        else:
            ready.pop("delivery_formats", None)
        routers = sorted(set(get_args(RouterKind)).intersection(operations))
        choices = {kind: {"type": "string", "enum": names} for kind, names in _router_source_names(goal).items() if kind in routers}
        ready["router_requirements"] = {"type": "object", "properties": choices, "additionalProperties": False,
                                         "maxProperties": len(choices), "default": {}, "description": ROUTER_REQUIREMENTS_RULE}
        if choices:
            definitions["ReadyDecision"]["allOf"] = [
                {"if": {"required": ["router_requirements"], "properties": {"router_requirements": {"required": [kind]}}},
                 "then": {"properties": {"required_operations": {"contains": {"const": kind}}}}} for kind in choices]
        if routers:
            definitions["ReadyDecision"].setdefault("allOf", []).extend(
                {"if": {"required": ["required_operations"], "properties": {
                    "required_operations": {"contains": {"const": kind}}}},
                 "then": {"anyOf": [
                     {"required": ["input_choice"], "properties": {"input_choice": {"type": "object"}}},
                     {"required": ["router_requirements"], "properties": {"router_requirements": {"required": [kind]}}},
                     *([{"required": ["independent_choices"], "properties": {"independent_choices": {"type": "array"}}}]
                       if product_enabled and kind == _INDEPENDENT_ROUTER else []),
                 ]}} for kind in routers)
        witnesses = literal_route_witnesses(goal) if routers else set()
        # For a ready plan only: an operation can be authorized yet have no way
        # to satisfy either branch of the existing evidence constraint.
        if not witnesses and (unavailable := set(routers) - choices.keys()):
            ready["required_operations"]["items"] = {
                "type": "string", "enum": sorted(set(definitions["RequiredOperation"]["enum"]) - unavailable)}
        if witnesses:
            definitions["InputTextCase"]["anyOf"] = [
                {"properties": {"operator": {"const": op}, "text": {"enum": sorted(values)}}}
                for op in ("contains", "equals") if (values := [v for o, v in witnesses if o == op])]
        else:
            ready["input_choice"] = {"type": "null", "description": INPUT_CHOICE_RULE}
        if "parsed_boolean" in ready:
            definitions["ReadyDecision"].setdefault("allOf", []).append({
                "if": {"required": ["typed_predecessor_outputs"], "properties": {"typed_predecessor_outputs": {"minProperties": 1}}},
                "then": {"required": ["parsed_boolean"], "properties": {"parsed_boolean": {"type": "object"}}}})
            definitions["ReadyDecision"].setdefault("allOf", []).append({
                "if": {"required": ["parsed_boolean"], "properties": {"parsed_boolean": {"type": "object"}}},
                "then": {"properties": {"input_choice": {"type": "null"}}}})
        if product_enabled:
            definitions["ReadyDecision"].setdefault("allOf", []).append({
                "if": {"required": ["independent_choices"], "properties": {"independent_choices": {"type": "array"}}},
                "then": {"properties": {"input_choice": {"type": "null"}, "parsed_boolean": {"type": "null"}}}})
    variants = [
        {"properties": {"topic": {"const": topic}, "operation": {"enum": choices}}}
        for topic in ("resource", "authorization") if (choices := sorted(_question_operations(topic, operations)))
    ]
    if variants:
        definitions["ScopeQuestion"]["oneOf"] = variants
    else:
        definitions["ClarificationRequest"]["properties"]["questions"]["items"] = {"$ref": "#/$defs/BusinessQuestion"}
    if proof:
        constraints = definitions["UnsupportedRequest"]["properties"]["constraint"]["enum"]
        constraints.remove("execution_intent")
        if not proof.question:
            schema = {"$ref": "#/$defs/UnsupportedRequest", "$defs": definitions}
        else:
            definitions["BusinessQuestion"]["properties"]["topic"] = {"const": "branch_priority"}
            definitions["ClarificationRequest"]["properties"]["questions"].update(
                items={"$ref": "#/$defs/BusinessQuestion"}, maxItems=1)
            definitions["UnsupportedRequest"]["properties"]["constraint"]["enum"].remove("workflow_cycle")
    elif proven_conflict:
        definitions["BusinessQuestion"]["properties"]["topic"] = {"type": "string", "const": "format_priority"}
        definitions["ClarificationRequest"]["properties"]["questions"].update(
            items={"$ref": "#/$defs/BusinessQuestion"}, maxItems=1)
    elif missing_boundary:
        definitions["ClarificationRequest"]["properties"]["questions"]["allOf"] = [
            {"contains": {"type": "object", "required": ["topic"], "properties": {"topic": {"const": topic}}}}
            for topic in _BOUNDARY_TOPICS]
    return _reachable_schema(schema)


def _resource_context(request, snapshot):
    contract = resource_generation_contract(request, snapshot)
    tables = []
    table_ids = set(request.scope.data_table_ids) | {grant.table_id for grant in request.scope.data_table_write_grants}
    for item in snapshot.data_tables:
        if item["id"] not in table_ids:
            continue
        resolved = resolve_node_resource_snapshot(GraphIntentNodeV3(
            ref="availability", kind="data_table_query", title="表字段契约",
            resource_ref={"resource_id": item["id"]}, config={},
        ), snapshot)
        tables.append({"id": item["id"], "name": item.get("name", ""),
                       "schema_version": resolved.pinned_schema_version, "schema_checksum": resolved.schema_checksum,
                       "fields": [{"name": name, "type": field.type, "required": name in resolved.required_fields}
                                  for name, field in resolved.fields.items()
                                  if name not in {"record_id", "revision", "created_at", "updated_at"}]})
    return {"resource_contract": contract, "data_tables": tables,
            "knowledge_bases": [{"id": item["id"], "name": item.get("name", ""), "version_policy": "active"}
                                for item in snapshot.knowledge_bases if item["id"] in request.scope.knowledge_base_ids]}


_PLAN_SYSTEM = f"""你是模镜单模型生成的需求理解阶段。只返回 required_schema 规定的一个 JSON 对象，不输出隐藏推理。
先核对必要操作是否可用，再核对交付要求能否同时满足，最后才拆解任务；不要先设计一个折中方案再倒推展示假设。
先区分“讨论某操作”和“草稿必须能执行该操作”。后者若不在本次操作目录中，直接返回 unsupported；
不要把超出能力或授权解释为缺少网址、凭据或同意。绝不索取密码、会话、密钥或其引用，不要求在对话中授权。
ready 和 needs_clarification 的 required_operations 列出需求明确要求实施的操作；仅讨论、纯文本任务可为空。
多个必要操作必须全部可用。目录不能覆盖的必要操作以 outside_scope 表示，不能用 Agent 提示或不相关资源代替。
只有范围内确有交付、业务分支或阈值等关键歧义时，才选择最多三个问题类型，不返回 plan 或自拟问句。
同一交付物的硬格式冲突选 format_priority；不同读者并不等于允许拆成不同表示，不能靠展示假设决定优先级。只在确实需要区分说明和草稿时选 deliverable。
resource 和 authorization 只能询问 required_operations 中已选资源的使用，不是索取新权限。
可以继续时返回 ready 和 plan：summary 表达任务理解，assumptions 仅列 impact=presentation 的非关键展示假设。
{PRESENTATION_ASSUMPTION_RULE}
允许的展示默认项：{json.dumps(get_args(PresentationDefault), ensure_ascii=False)}。
不以“行业常用”“先给草稿”或“稍后说明”为由选定业务值。不要把未确认的假设移到 summary、任务职责或 Recipe 来继续生成。
{INPUT_CHOICE_RULE}
每次 ready 均明确填写 input_choice。按 control_contract 区分条件来源与选择是否独立；只有单组原文优先分流才填写 cases 和 default_task_id。
input_choice 表达行为，不要求为同一行为再指定节点实现；不凭 required_operations 冻结路由实现。
required_operations 声明路由时，须有相应的业务选择或有原文依据的 router_requirements；没有业务分支时不自行推断路由。
当 Schema 提供 independent_choices，两项独立原文字面判断分别声明一个条件和默认职责，组间都必须交付，不编成有序首选。
required_operations 仍逐项检查许可，但不等于必须同时采用这些实现。
{ROUTER_REQUIREMENTS_RULE}
有 depends_on 的任务必须列出 result_inputs：只列本职责实际要读取结果的直接前置任务 ID，仅要求先执行的不列，纯先后关系填 []。互斥组中只消费实际到达的成员。
若存在 final_delivery_contract，按同一契约核对步骤产物与完整最终交付；不得把消费证据当作已向用户交付证据。
仅获授权不等于必须使用。结构修正不可丢弃原分支要求。
不能把业务阈值、条件或权限猜测伪装成展示假设；不添加资源身份，不用 Prompt 冒充未授权执行。
任务仅表示 Agent 判断职责；辅助操作、变量、版本、类型和机械连边由现有确定性编译器负责。
所有面向人的内容用简体中文，ID、字段名和 ref 保持原值；不扩大授权、不执行、不批准或发布。
若收到 validation_issues，只修正本次需求理解；此修正占用第二次调用，之后最多一次 Recipe，不得追加修复。
若有 router_requirement_feedback，先判断是否应停止；仍应生成时再逐项修正固定实现字段，保留业务选择、任务职责及结果依赖。
若有 task_reference_feedback，按 generation_semantics_contract 区分已声明任务与分支节点实现，一并修正所有关联引用；不得只修改错误消息中的第一个字段，或把尚未检查的路径当作通过。
若有 task_dependency_feedback，同时核对依赖关系与 input_choice；成员身份合法不代表可以择一，不能为通过 minItems 将必需项改为互斥项。
stop_only 为真时只返回停止决定，不返回 ready；若有 branch_criterion_contract，按其中的判据来源和问题类型回答。
"""


def prepare_generation_prompt(stage, system, prompt, request, snapshot):
    payload = json.loads(prompt)
    if any(explicit_role_scopes(request.goal)):
        payload["role_read_constraint"] = ROLE_SCOPE_HINT
    kinds = generation_node_kinds(request, snapshot)
    payload["generation_harness_version"] = 1
    if "json_deserialize" in kinds:
        payload["entry_contract"] = {"original_input_format": entry_format(request.goal), "rule": ENTRY_RULE}
    if stage in {"task_plan", "task_plan_v1"}:
        payload["control_contract"] = {
            "execution_graph": "dag", "runtime_feedback": "unsupported",
            "priority_choice": "single_ordered_raw_input", "typed_value": "recipe_after_validation",
            "independent_choices": "prove_each_then_join_required_results",
            "question_rule": BRANCH_QUESTION_RULE,
            "rule": ("先判断请求的运行行为能否由无环图表达。必须沿真实回边继续运行、不能按有限步骤展开时，选 unsupported / workflow_cycle；"
                     "仅讨论循环、下游步骤顺序读取前一步结果，不等于要求回边。"
                     "input_choice 是按优先级只选一路的原文字面比较，不表达解析后字段或多组独立选择。"
                     "类型校验是辅助节点，不单列为 Agent 任务；保留校验成功后基于真实字段的分流，失败不是 false。"
                     "独立选择各取一个结果，汇总同时需要各组交付，不把组与组写成择一。不可用 Agent 猜测替代确定性判断。"),
        }
        stop_only = bool(payload.get("stop_only"))
        operations = planning_operations(request, snapshot)
        proof = source_stop(request.goal)
        if proof:
            stop_only = payload["stop_only"] = True
            payload["source_stop_contract"] = proof.projection()
            # Local topology errors are not repair instructions once the source settles the decision.
            for key in ("invalid_task_plan", "validation_issues", "task_graph_diagnostics", "planning_consistency"):
                payload.pop(key, None)
        payload.pop("router_requirement_feedback", None)
        payload.pop("task_reference_feedback", None)
        payload.pop("task_dependency_feedback", None)
        missing_boundary = not proof and missing_ordered_branch_boundary(request.goal)
        delivery = _delivery_profile(request.goal) if not stop_only or missing_boundary else None
        proven_conflict = delivery is not None and delivery.source_conflict()
        missing_boundary = missing_boundary and not proven_conflict
        if missing_boundary:
            stop_only = payload["stop_only"] = True
            payload["branch_criterion_contract"] = {"source": "goal", "status": "boundary_unverified",
                                                   "topics": list(_BOUNDARY_TOPICS), "rule": _BOUNDARY_RULE}
        retained_roles = {}
        boolean_binding = None
        retained_assumption = False
        if not stop_only and not proven_conflict:
            if required_results := required_goal_results(request.goal):
                payload["goal_result_contract"] = goal_result_prompt(required_results)
            payload["generation_semantics_contract"] = DEPENDENCY_PLANNING_CONTRACT
            payload["final_delivery_contract"] = final_delivery_contract()
        else:
            payload.pop("generation_semantics_contract", None)
            payload.pop("final_delivery_contract", None)
        if delivery:
            payload["delivery_contract"] = {
                **delivery.projection(),
                "rule": ("原文已有不能同时满足的最终格式。核对必要操作后只返回停止决定，不输出计划或格式评估。"
                        if proven_conflict else
                        "引用按用户原文从左到右编号，offset 是字符位置。只对 open_refs 填 delivery_formats；没有待判引用时省略该字段。"
                        "source_conflict=false 仅表示原文规则尚未证明冲突，不表示已兼容；还须按原文核对未定角色。"
                        "选择 required（整份最终表示必须采用）、forbidden（整份不得采用）或 context（输入、中间数据、字段、示例或偏好）。"
                        "没有明确授权的独立视图或格式优先级时，同一份交付物的要求必须同时满足。矛盾时只问格式优先级，不返回计划。"),
            }
        if stage == "task_plan_v1" and isinstance(payload.get("invalid_task_plan"), str):
            # The new assessment can contain arbitrary model keys if it was malformed.
            try:
                retained = json.loads(extract_json_object_text(payload["invalid_task_plan"]))
            except ValueError:
                retained = None
                payload["invalid_task_plan"] = None
            retained_assumption = _unverified_assumption(retained)
            if _unproven_literal(retained, request.goal, literal_route_witnesses(request.goal)):
                payload["input_choice_feedback"] = INPUT_CHOICE_RULE
                stop_only = True
            if retained_assumption or stop_only:
                stop_only = True
                payload["stop_only"] = True
                payload.pop("generation_semantics_contract", None)
                payload.pop("final_delivery_contract", None)
            if not stop_only and not proven_conflict:
                if {"condition", "json_deserialize"} <= operations.keys():
                    boolean_binding = _retained_parsed_boolean(retained, request.goal)
                    if boolean_binding is not None:
                        payload["parsed_boolean_repair_feedback"] = (
                            TYPED_PREDECESSOR_RULE +
                            "若旧计划已声明读取某前置结果，不能静默删除。业务产物补充原文依据；来源无法确定时不要编造依据。"
                            "本次 ready 修正须保留原字段、类型与已绑定的真、假出口职责。仅修正未声明的引用；"
                            "不得对调或归并已固定的任务 ID，也不要为制造唯一终点而虚构依赖或汇总。"
                            "绑定一致不证明各出口实际交付的文案正确。")
                independent = _retained_independent_choices(retained, request.goal, operations)
                feedback = _router_requirement_feedback(retained, request.goal, operations, independent)
                if feedback:
                    payload["router_requirement_feedback"] = feedback
                references = _task_reference_feedback(retained)
                if references:
                    payload["task_reference_feedback"] = references
                dependencies = _task_dependency_feedback(retained, independent)
                if dependencies:
                    payload["task_dependency_feedback"] = dependencies
            if isinstance(retained, dict) and "delivery_formats" in retained:
                old = retained.pop("delivery_formats")
                if delivery and retained.get("version") == 2 and retained.get("decision") == "ready":
                    retained_roles = delivery.protected_roles(old)
                    if retained_roles:
                        payload["delivery_contract"]["retained_roles"] = retained_roles
                payload["invalid_task_plan"] = json.dumps(retained, ensure_ascii=False, separators=(",", ":"))
        if delivery:
            payload["delivery_contract"]["open_refs"] = delivery.open_refs(retained_roles)
        payload["assumption_contract"] = {
            "authority": "presentation_defaults_only", "rule": PRESENTATION_ASSUMPTION_RULE,
            "choices": list(get_args(PresentationDefault)), "unverified_retained": retained_assumption,
            "boundary": "只约束显式假设，不证明任务或 Recipe 中任意自然语言事实已获用户确认；仍须按原需求验收。",
        }
        payload["required_schema"] = _decision_schema(operations, stop_only=stop_only, goal=request.goal,
                                                     delivery=delivery, retained_roles=retained_roles,
                                                     missing_boundary=missing_boundary, proof=proof,
                                                     boolean_binding=boolean_binding)
        payload["authorized_scope"] = request.scope.model_dump(mode="json")
        payload["available_resources"] = _resource_context(request, snapshot)
        contract = payload["task_planning_contract"]
        for item in contract["auxiliary_node_contracts"]:
            item.pop("inputs", None)
            item.pop("outputs", None)
        contract["non_task_examples"] = [item["title"] for item in contract["auxiliary_node_contracts"]]
        contract["rules"] = [
            "任务只表示需要模型判断、理解、提取或综合的独立职责；可用辅助节点所承担的确定性操作不成为任务。",
            "保留真实职责及其依赖，不为命名数据转换而拆出任务，也不为满足终点数而虚构职责。",
            "输入与输出契约描述职责，不得创造辅助节点字段或可信身份；可用输出证据以 output_evidence 为准，完整类型留到 Recipe 阶段。",
        ]
        if "json_deserialize" in kinds:
            from .generation_recipe import recipe_node_contracts
            contract["typed_input_validation"] = recipe_node_contracts(request, snapshot)["json_deserialize"]["value_validation"]
        if kinds & WRITE_KINDS:
            contract["rules"].append("Agent 不构造 record_id/revision；Update/Delete 的可信 records 直接来自同表 Query/Insert。更新回执只有计数，再次操作须重新查询；请求值不等于写后状态。")
        payload["rules"] = [
            ("先核对授权与能力；若无范围阻断，按 source_stop_contract 返回指定的停止决定。不返回计划，不修路由，不更改原需求。"
             if proof else "原文中同一交付物的格式冲突已经成立。必要操作不在范围内时选 unsupported，否则只问 format_priority；不返回计划。"
             if proven_conflict else _BOUNDARY_RULE if missing_boundary else
             "此前已选择停止，只能修正 needs_clarification 或 unsupported 的结构，不返回计划。"
             if stop_only else "依据 required_schema 选择 ready、needs_clarification 或 unsupported；后两者不创建候选且不会自动继续。"),
            "任务职责及依赖必须忠实保留需求；同一职责的互斥实现可共享 task_id，不同职责须分别声明，不能虚构跨分支先后。所有任务引用均须在本次 plan.tasks 声明，不能用 Recipe 节点名代替。",
            "agent_id 仅可使用 authorized_agent_ids；没有绑定时省略或为 null，不能用角色名冒充 ID。",
            "可用目录不是使用指令。授权不等于需求，不能因为允许写入就安排写入；不支持的执行不得降级成口头宣称完成。",
        ]
        if "vision_understanding" in kinds:
            payload["attachment_contract"] = VISION_ATTACHMENT_CONTRACT
            payload["fixed_vision_model_id"] = request.vision_model_id
        return _PLAN_SYSTEM, json.dumps(payload, ensure_ascii=False, separators=(",", ":"))
    payload["final_delivery_contract"] = final_delivery_contract()
    if graph_reads := tuple(r for r in required_goal_results(request.goal) if r.independent or r.slots):
        payload["goal_result_contract"] = goal_result_prompt(graph_reads)
    plan = None
    if isinstance(payload.get("task_plan"), dict):
        plan = MetaPlannerTaskPlan.model_validate(payload["task_plan"])
        if any(task.depends_on for task in plan.tasks):
            payload["generation_semantics_contract"] = DEPENDENCY_PLANNING_CONTRACT
            payload["dependency_relations"] = task_dependency_projection(plan)
    if "node_contracts" in payload:
        # Repairs already restrict this to the original Recipe's kinds.
        contracts = payload["node_contracts"]
        if "workflow_agent" in contracts:
            text_inputs = contracts["workflow_agent"]["text_inputs"]
            if not kinds & WRITE_KINDS:
                text_inputs.pop("write_request_evidence", None)
    context = payload.get("capability_snapshot")
    if context is not None:
        context["models"] = [item for item in context["models"] if item["id"] == request.default_agent_model_id]
        resources = _resource_context(request, snapshot)
        context["resources"]["data_tables"] = resources["data_tables"]
        context["resources"]["knowledge_bases"] = resources["knowledge_bases"]
    if "vision_understanding" in kinds:
        payload["attachment_contract"] = VISION_ATTACHMENT_CONTRACT
        payload["fixed_vision_model_id"] = request.vision_model_id
    payload["compiler_tools"] = {
        "mode": "bounded_local_pipeline", "additional_completions": 0,
        "model_owns": ["business_conditions", "task_bindings", "source_refs", "structured_control_flow", "final_sources"],
        "compiler_owns": ["variables", "output_schemas", "handles", "resource_versions", "checksums", "native_edges"],
        "agent_text_adapter": "authorized_json_serialize" if "json_serialize" in kinds else "strings_only",
        "control_flow_rule": "见 Schema FlowNode.branches 和 node_contracts.recipe_control。",
        "validation": ["schema", "authorization", "types", "control_scenarios", "task_dependencies", "publish_preflight"],
        "rule": "确定性工具不会猜业务阈值或业务分支、重排控制顺序或扩大授权；工具失败不等于可以绕过验证。",
    }
    if plan is not None and (len(plan.tasks) > 1 or getattr(plan.generation_semantics, "input_choice", None)):
        from .generation_recipe import structured_flow_contract
        payload["compiler_tools"]["structured_flow"] = structured_flow_contract()
    from .generation_recipe import allows_duty_bindings, allows_recipe_rejoin, rejoin_contract
    if kinds & {"condition", "multi_route"} and allows_recipe_rejoin(plan):
        payload["compiler_tools"]["rejoin"] = rejoin_contract()
        payload["compiler_tools"]["compiler_owns"].append("same_predicate_rejoin")
    if "repair_protocol" not in payload:
        payload["rules"] = [
            "每个任务必须由 Agent 承担，辅助节点 task_ids 为空；最终来源只能是 Agent result。受限依赖附件由既有场景分析证明。",
            "Agent 使用 inputs=null 与 {{source_ref.source_port}} 表达数据来源；其他节点按 node_contracts 声明命名输入。编译器负责类型与机械连边，不接受属性路径、变量、outputs 或 Handle。",
            "control_flow 是唯一业务拓扑，节点各出现一次；共享步骤写在分支外。普通公共消费者不能直接读取分支独有结果。并行路径不是互斥分支，模板引用不自动建立控制先后。",
            "Recipe branches 以 node_contracts.recipe_control 为准，不能直接照抄底层 outcomes。路由分支必须完整；空分支继续公共步骤，错误终点不再继续；每条成功场景恰好一个最终来源。",
            "保持授权、任务、原业务条件和完整校验。资源版本、Schema 与安全属性由服务端固定，不能通过生成配置替换；不得新增循环、等待或其他能力。",
        ]
        if kinds & {"condition", "multi_route"}:
            payload["rules"].append("is_null 没有比较值，true/false 不反转判空；multi_route 比较整个输入，不按标签选字段；字段比较使用 condition.field。")
        else:
            payload.pop("control_flow_example", None)
        if kinds & WRITE_KINDS:
            payload["rules"].append("Query/Insert 的真实同表整个 result 才能连接 Update/Delete records；filter 仅缩小范围。values 仅为授权业务字段的固定对象或 JSON Deserialize V2 验证结果；不得从文本伪造记录身份。")
    semantics = payload.get("task_constraints", {}).get("generation_semantics") or {}
    if semantics.get("independent_choices"):
        payload["compiler_tools"]["independent_choices"] = {
            "groups": semantics["independent_choices"],
            "rule": "用 parallel 的两条路径各作一次原文 condition，各出口执行选中职责。每组出口紧接一个 variable_aggregator："
                    "selection_policy=exactly_one_arrived，两个 values 分别绑定两个出口 Agent 的 result，output_fields 恰有两个不同字段，按绑定顺序一一对应。"
                    "各组打包结果经 json_serialize 后，在 parallel 之后直接放一个汇总节点，其模板显式引用两项。不再次分派，不按首个条件命中即结束。"
                    "修复时只可为 selectable_pack_refs 内同组来源补上该模式；不可改谓词或伪造到达记录。"}
    if semantics.get("parsed_boolean"):
        typed = ParsedBooleanChoice.model_validate(semantics["parsed_boolean"])
        payload["compiler_tools"]["parsed_boolean"] = {
            "expected_schema": typed.expected_schema(), "parser_input": "input.user_input",
            "condition_input": {"source_kind": "json_deserialize", "source_port": "value", "port": "value"},
            "condition_config": {"field": typed.field, "operator": "equals", "value_type": "boolean", "value": True},
            "matched_task": typed.true_task_id, "unmatched_task": typed.false_task_id, "helper_task_ids": [],
            "invalid_input": "fail_stop_before_business",
            "rule": "唯一入口先解析，条件节点绑定整份 value，由 condition.field 选字段。辅助节点不占用 Agent 职责，不能认领任务 ID。"}
        if allows_duty_bindings(plan, request, kinds):
            payload["compiler_tools"]["parsed_boolean"]["duty_attribution"] = {
                **typed.duty_sources.model_dump(), "recipe_field": "duty_bindings",
                "rule": "Recipe 顶层 duty_bindings.when_true 和 when_false 各填一个承担对应交付的不同 Agent ref。"
                        "按布尔值声明，不按节点顺序或 matched 名称猜测。正文正常描述业务职责，不抄依据标记；"
                        "编译器关联冻结引文并独立核对实际到达路径。"
                        "旧稿手写依据与显式声明不能混用。绑定不证明正文含义或实际效果。"}
            if stage == "plan_recipe_repair_v1":
                payload["compiler_tools"]["parsed_boolean"]["duty_attribution"]["repair_op"] = {
                    "op": "set_duty_bindings", "rule": "在操作的 bindings 中同时声明两个引用；不能改动冻结引文。"}
    if semantics:
        payload["compiler_tools"]["compiler_owns"].append("fixed_task_delivery_context")
        payload["compiler_tools"]["fixed_task_delivery_context"] = (
            "编译器将本节点绑定任务的 output_contract 和 acceptance 作为字面要求保留在执行角色提示中。"
            "模型仍须设计完整职责、输入和实现，不能在 Recipe 中缩减固定要求。"
            "不生成该段原生标记、不自动拼接前置输出、不补业务事实；此机制不证明计划完整或实际交付合格。"
        )
    if semantics.get("version") == 3:
        payload["result_input_rule"] = (
            "按 generation_semantics.result_inputs 让每个实际消费 Agent 的模板引用已到达生产者的 result，"
            "或经已授权的 JSON 转换、变量打包传入。只有控制线、未引用绑定或另一 Agent 的转述均不足以证明。"
            "互斥组只读实际到达的成员；不得靠修复删去已固定的结果要求。"
        )
    if semantics.get("version") in (2, 3) and (semantics.get("required_routers") or semantics.get("input_choice")):
        payload["business_branch_rule"] = (
            "按 task_constraints.generation_semantics 实现已固定的分支。input_choice 比较 input.user_input 原文，"
            "按 cases 顺序首次命中，否则走默认。每个出口的职责须真实执行并参与最终交付，错误出口须真正终止。"
            "共同必需的工作仍须执行，合流只取实际到达的数据；提示词、立即合流或未被消费的支路不能代替分支。"
            "修复不能删除分支要求，也不能借机更改原授权或业务谓词。"
        )
        if stage == "capability_compile" and "repair_protocol" not in payload and semantics.get("input_choice"):
            kind, config = canonical_text_router(InputTextChoice.model_validate(semantics["input_choice"]))
            pinned = semantics["required_routers"]
            if kind in kinds and kind in payload.get("node_contracts", {}) and (not pinned or kind in pinned):
                payload["authorized_router_fragment"] = {
                    "kind": kind, "config": config,
                    "inputs": [{"port": "value", "source_ref": "input", "source_port": "user_input"}],
                }
    payload["required_schema"] = _reachable_schema(payload["required_schema"])
    return system, json.dumps(payload, ensure_ascii=False, separators=(",", ":"))
