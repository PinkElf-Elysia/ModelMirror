"""Private generation syntax lowered to the existing GraphIntent/Adapter boundary."""
from __future__ import annotations

from copy import deepcopy
from itertools import islice
import json
import re
from typing import Annotated, Any, Callable, Literal, Union

from jsonschema import Draft202012Validator
from pydantic import BaseModel, ConfigDict, Field, ValidationError, field_validator, model_validator

from .capabilities import assert_scope_is_authorized
from .control_flow import model_control_contract, semantic_outcomes
from .generation_contract import (
    _install_config, compact_generation_schema, generation_node_kinds,
)
from .generation_diagnostics import (
    GenerationDiagnostics, RecipeControlFlowError, RecipeEffectiveContractError,
    RecipeFinalSourceError, RecipeInputModeError, RecipeTemplateError,
)
from .resource_generation_contract import scope_resource_schema
from .graph_ir_v3 import graph_final_output_contract, graph_final_source_issues, graph_input_type_issue, resolve_node_resource_snapshot
from .node_adapters import PlannerResourceContractError, get_planner_node_adapter, planner_capability_metadata, workflow_node_contract_registry
from .schemas import (
    DUTY_SOURCE_PREFIX, GraphIntentNodeResourceRefV3, GraphIntentNodeV3,
    GraphIntentV3, MetaPlannerIRMiddlewareBinding, MetaPlannerIRResourceBinding,
)
try:
    from server.workflow_native.node_contracts import WorkflowValueSchema, canonical_checksum
except ModuleNotFoundError as exc:
    if exc.name != "server":
        raise
    from workflow_native.node_contracts import WorkflowValueSchema, canonical_checksum


GENERATION_PROTOCOL_VERSION = 1
MAX_FLOW_DEPTH = 8
MAX_RECIPE_NODES = 24
REF = r"^[a-z][a-z0-9_-]{0,63}$"
PORT = r"^[A-Za-z_][A-Za-z0-9_-]{0,63}$"
OUTCOME = r"^(?:success|error|matched|unmatched|case_[1-8]|default)$"
PARALLEL_RULE = (
    "parallel.paths 是同时执行的独立路径，每条路径非空。至少两条，不能把一个路由的多个出口算作多条路径，"
    "也不能用单路径包装串行步骤。需要并行的共同工作与条件分支应放在同一个 parallel 的不同 paths 中；"
    "不能把共同工作提前移出并行来凑合结构。"
)
RECIPE_CONTROL_RULE = (
    "control_contract.outcomes 是底层控制出口，不等于 Recipe branches。按 recipe_control 的配置分型："
    "sequence 的 branches 必须为空，后续节点写在当前步骤列表的同层；branches 完整声明 branch_outcomes；"
    "terminal 没有后续。所有层级的 node_ref 都须在 nodes 中声明一次，错误分支也不例外。"
    "读取失败仅需停止时可用 failure_action=stop 的顺序形式；显式 error 出口若选择终止，须声明获授权的 terminate_error 节点。"
    "不能为单一 success 套分支；success 连边由编译器生成，不新增错误出口。"
)


def recipe_control_shape(outcomes: tuple[str, ...] | list[str]) -> dict[str, Any]:
    branches = list(outcomes) if len(outcomes) > 1 else []
    return {"mode": "branches" if branches else "sequence" if outcomes else "terminal",
            "branch_outcomes": branches}


class RecipeModel(BaseModel):
    model_config = ConfigDict(extra="forbid")


class RecipeInput(RecipeModel):
    port: str = Field(pattern=PORT)
    source_ref: str = Field(pattern=REF)
    source_port: str = Field(pattern=PORT)


def recipe_input_contract(kind: str) -> dict[str, Any]:
    template_sources = kind == "workflow_agent"
    return {
        "mode": "template_or_explicit" if template_sources else "explicit",
        "null_allowed": template_sources,
        "no_bindings": [],
        "required_ports_still_apply": True,
    }


def _workflow_input_schemas() -> dict[str, WorkflowValueSchema]:
    return {port.name: port.value_schema for port in workflow_node_contract_registry.require("input").ports
            if port.direction == "output"}


def recipe_workflow_input_contract() -> dict[str, Any]:
    """Project the compiler-owned namespace, which is not a selectable Recipe node."""
    return {
        "source_ref": "input", "compiler_managed": True, "declare_node": False,
        "outputs": [{"port": name, "type": schema.model_dump(mode="json", exclude_defaults=True),
                     "template": "{{input." + name + "}}"}
                    for name, schema in _workflow_input_schemas().items()],
        "rules": "入口由编译器创建，不列入 nodes 或 control_flow，不可重命名。仅引用已列出的端口，不猜别名或属性路径。数组不是字符串，文本适配仍需授权。附件使用独立授权契约，不能由文本构造。",
    }


class RecipeNode(RecipeModel):
    ref: str = Field(pattern=REF)
    kind: str = Field(min_length=1, max_length=80)
    title: str = Field(min_length=1, max_length=120)
    description: str = Field(default="", max_length=2_000)
    task_ids: list[str] = Field(default_factory=list, max_length=8)
    inputs: list[RecipeInput] | None = Field(default_factory=list, max_length=50)
    config: dict[str, Any]
    resource_ref: GraphIntentNodeResourceRefV3 | None = None

    @model_validator(mode="after")
    def validate_input_mode(self):
        if self.inputs is None and not recipe_input_contract(self.kind)["null_allowed"]:
            raise RecipeInputModeError()
        return self


class FlowBranch(RecipeModel):
    outcome_ref: str = Field(pattern=OUTCOME)
    steps: list["FlowItem"] = Field(max_length=24)


class FlowNode(RecipeModel):
    type: Literal["node"] = "node"
    node_ref: str = Field(pattern=REF)
    branches: list[FlowBranch] = Field(default_factory=list, max_length=9, description=RECIPE_CONTROL_RULE)


class FlowParallel(RecipeModel):
    type: Literal["parallel"]
    paths: list[list["FlowItem"]] = Field(min_length=2, max_length=8, description=PARALLEL_RULE)


class FlowRejoin(RecipeModel):
    """A bounded compiler instruction, never a new Runtime node or predicate."""
    type: Literal["rejoin"]
    router_ref: str = Field(pattern=REF, description="紧前并行中的原路由 ref；条件、输入和新节点身份由服务端继承。")
    branches: list[FlowBranch] = Field(min_length=2, max_length=9,
        description="完整原出口；每个出口一个不同的最终汇总 Agent，同时读取必需结果与该出口结果。")


FlowItem = Annotated[Union[FlowNode, FlowParallel, FlowRejoin], Field(discriminator="type")]
FlowBranch.model_rebuild()
FlowNode.model_rebuild()
FlowParallel.model_rebuild()
FlowRejoin.model_rebuild()


class RecipeFinalSource(RecipeModel):
    node_ref: str = Field(pattern=REF)
    port: str = Field(default="result", pattern=PORT)


class RecipeFinalOutput(RecipeModel):
    # Annotation only: cross-node semantics are checked by the common validator.
    model_config = ConfigDict(extra="forbid", json_schema_extra=lambda schema: schema.update(
        {"x-final-output-contract": graph_final_output_contract()}))
    sources: list[RecipeFinalSource] = Field(min_length=1, max_length=8)
    selection_policy: Literal["exactly_one_arrived"] = "exactly_one_arrived"


class BooleanDutyBindings(RecipeModel):
    when_true: str = Field(pattern=REF)
    when_false: str = Field(pattern=REF)

    @model_validator(mode="after")
    def distinct_agents(self):
        if self.when_true == self.when_false:
            raise ValueError("真、假交付必须声明两个不同的 Agent 实现。")
        return self


def allows_duty_bindings(plan, request, kinds):
    typed = getattr(getattr(plan, "generation_semantics", None), "parsed_boolean", None)
    return bool(typed and typed.duty_sources and typed.duty_sources.grounded(request.goal) and request.max_agents >= 2
                and {"json_deserialize", "condition", "workflow_agent"} <= kinds)


class GenerationRecipeV1(RecipeModel):
    generation_protocol_version: Literal[1]
    ir_version: Literal[3] = 3
    name: str = Field(min_length=1, max_length=120)
    description: str = Field(default="", max_length=2_000)
    tags: list[str] = Field(default_factory=list, max_length=20)
    starters: list[str] = Field(default_factory=list, max_length=8)
    nodes: list[RecipeNode] = Field(min_length=1, max_length=MAX_RECIPE_NODES)
    duty_bindings: BooleanDutyBindings | None = Field(default=None, exclude_if=lambda value: value is None)
    control_flow: list[FlowItem] = Field(min_length=1, max_length=24)
    resources: list[MetaPlannerIRResourceBinding] = Field(default_factory=list, max_length=40)
    middleware: list[MetaPlannerIRMiddlewareBinding] = Field(default_factory=list, max_length=40)
    prompt_profile_ids: list[str] = Field(default_factory=list, max_length=20)
    final_output: RecipeFinalOutput

    @field_validator("duty_bindings")
    @classmethod
    def reject_null_binding(cls, value):
        if value is None:
            raise ValueError("未声明真、假实现时省略 duty_bindings，不能填 null。")
        return value

    @field_validator("generation_protocol_version", mode="before")
    @classmethod
    def reject_boolean_protocol(cls, value):
        if isinstance(value, bool):
            raise ValueError("生成协议版本不能使用布尔值。")
        return value


def allows_recipe_rejoin(plan) -> bool:
    return not getattr(getattr(plan, "generation_semantics", None), "independent_choices", None)


def project_recipe_flow_schema(schema: dict, flow: dict | None = None, *, allow_rejoin: bool = True) -> None:
    """One structural grammar for generation, repair and pre-expansion checks."""
    definitions = schema["$defs"]
    ordinary = {"oneOf": [{"$ref": "#/$defs/FlowNode"}, {"$ref": "#/$defs/FlowParallel"}]}
    definitions["FlowOrdinary"] = ordinary
    definitions["FlowBranch"]["properties"]["steps"]["items"] = {"$ref": "#/$defs/FlowOrdinary"}
    path = definitions["FlowParallel"]["properties"]["paths"]["items"]
    path.update(minItems=1, items={"$ref": "#/$defs/FlowOrdinary"})
    target = flow if flow is not None else schema["properties"]["control_flow"]
    if not allow_rejoin:
        definitions["FlowRejoin"] = False
        target.clear()
        target.update(type="array", minItems=1, maxItems=24, items={"$ref": "#/$defs/FlowOrdinary"})
        return
    definitions["FlowLeafNode"] = {"allOf": [{"$ref": "#/$defs/FlowNode"},
        {"properties": {"branches": {"maxItems": 0}}}]}
    leaf_steps = {"type": "array", "minItems": 1, "items": {"$ref": "#/$defs/FlowLeafNode"}}
    definitions["FlowFlatNode"] = {"allOf": [{"$ref": "#/$defs/FlowNode"},
        {"properties": {"branches": {"items": {"properties": {"steps": leaf_steps}}}}}]}
    definitions["FlowFlatParallel"] = {"allOf": [{"$ref": "#/$defs/FlowParallel"},
        {"properties": {"paths": {"items": {"items": {"$ref": "#/$defs/FlowFlatNode"}}}}}]}
    rejoin = definitions.get("FlowRejoin")
    if isinstance(rejoin, dict):
        rejoin["properties"]["branches"]["items"] = {"allOf": [{"$ref": "#/$defs/FlowBranch"},
            {"properties": {"steps": {**leaf_steps, "maxItems": 1}}}]}
    normal = {"items": {"$ref": "#/$defs/FlowOrdinary"}}
    # JSON Schema has no relative last-item reference. Bounded tuples express
    # the existing 24-step limit without a second permissive flow grammar.
    choices = [normal, *({"minItems": size,
        "prefixItems": [{}] * (size - 2)
            + [{"$ref": "#/$defs/FlowFlatParallel"}, {"$ref": "#/$defs/FlowRejoin"}],
        "items": False} for size in range(2, 25))]
    target.clear()
    target.update(type="array", minItems=1, maxItems=24,
        items={"anyOf": [{"$ref": "#/$defs/FlowOrdinary"}, {"$ref": "#/$defs/FlowRejoin"}]},
        contains={"$ref": "#/$defs/FlowRejoin"}, minContains=0, maxContains=1, anyOf=choices)


def recipe_schema(request: Any, snapshot: Any, *, plan=None) -> dict[str, Any]:
    """Use the same Adapter config schemas, not a second configuration language."""
    schema = GenerationRecipeV1.model_json_schema()
    definitions = schema["$defs"]
    kinds = generation_node_kinds(request, snapshot)
    if allows_duty_bindings(plan, request, kinds):
        schema["properties"]["duty_bindings"] = {"$ref": "#/$defs/BooleanDutyBindings",
            "description": "两个不同的 Agent 节点引用，按解析后的真、假值指定实际交付者；依据引文由服务端关联。"}
    else:
        del schema["properties"]["duty_bindings"], definitions["BooleanDutyBindings"]
    base = definitions.pop("RecipeNode")
    definitions["ModelRecipeNodeBase"] = base
    alternatives = []
    for kind in sorted(kinds):
        adapter = get_planner_node_adapter(kind)
        node = {"properties": {"kind": {"const": kind},
                "config": _install_config(definitions, kind, kinds)}, "required": []}
        if not recipe_input_contract(kind)["null_allowed"]:
            node["properties"]["inputs"] = {"type": "array"}
        metadata = planner_capability_metadata(kind)
        if metadata["task_binding"] == "forbidden":
            node["properties"]["task_ids"] = {"maxItems": 0}
        else:
            node["properties"]["task_ids"] = {"minItems": 1}
            node["required"] = sorted(set(node["required"]) | {"task_ids"})
        if adapter.resource_kind:
            node["properties"]["resource_ref"] = {"$ref": "#/$defs/GraphIntentNodeResourceRefV3"}
            node["required"] = sorted(set(node["required"]) | {"resource_ref"})
        else:
            node["properties"]["resource_ref"] = {"type": "null"}
        definitions[f"ModelNode_{kind}"] = {"required": ["config"],
            "allOf": [{"$ref": "#/$defs/ModelRecipeNodeBase"}, node]}
        alternatives.append({"$ref": f"#/$defs/ModelNode_{kind}"})
    schema["properties"]["nodes"]["items"] = {"oneOf": alternatives} if alternatives else False
    project_recipe_flow_schema(schema, allow_rejoin=allows_recipe_rejoin(plan))
    if not kinds & {"condition", "multi_route"}:
        definitions["FlowRejoin"] = False
    scope_resource_schema(schema, request, snapshot)
    return compact_generation_schema(schema)


def validate_recipe_generation_contract(payload: dict[str, Any], request: Any, snapshot: Any, *, plan=None) -> None:
    """Enforce the offered schema without changing the legacy Recipe reader."""
    _bounded_payload(payload)
    schema = recipe_schema(request, snapshot, plan=plan)
    validator = Draft202012Validator(schema)
    choices = schema["properties"]["nodes"]["items"]
    allowed_refs = {item["$ref"] for item in choices.get("oneOf", [])} if isinstance(choices, dict) else set()
    errors, seen = [], set()

    def add(error, prefix=()):
        location = (*prefix, *error.absolute_path)
        locations = [location]
        if error.validator == "required" and isinstance(error.instance, dict):
            locations = [(*location, name) for name in error.validator_value if name not in error.instance]
        for path in locations:
            constraint = error.validator or "false_schema"
            if (path, constraint) in seen or len(errors) >= 64:
                continue
            seen.add((path, constraint))
            # Do not copy validator messages, enum values, Schema bodies or input data.
            code = "RECIPE_EFFECTIVE_CONTRACT_INVALID"
            if (len(path) == 2 and path[0] == "control_flow" and not allows_recipe_rejoin(plan)
                    and isinstance(error.instance, dict) and error.instance.get("type") == "rejoin"):
                code = "RECIPE_INDEPENDENT_CHOICE_REJOIN"
            elif (len(path) == 4 and path[0] == "nodes" and path[2:] == ("config", "output_fields")
                    and constraint in {"minItems", "maxItems", "uniqueItems"}):
                node = payload["nodes"][path[1]]
                if node.get("kind") == "variable_aggregator" and node["config"].get("selection_policy") == "exactly_one_arrived":
                    code = "RECIPE_CHOICE_PACK_FIELDS"
            errors.append({"type": "value_error", "loc": path,
                           "ctx": {"error": RecipeEffectiveContractError(constraint, code=code)}})

    for error in islice(validator.iter_errors(payload), 64):
        location = tuple(error.absolute_path)
        if (location == ("control_flow",) and isinstance(payload.get("control_flow"), list)
                and "anyOf" in schema["properties"]["control_flow"]):
            flow = payload["control_flow"]
            structure = schema["properties"]["control_flow"]
            options = structure["anyOf"]
            top_rejoin = any(isinstance(step, dict) and step.get("type") == "rejoin" for step in flow)
            selected = options[len(flow) - 1] if top_rejoin and 2 <= len(flow) <= 24 else options[0]
            local = Draft202012Validator({"$defs": schema["$defs"], "allOf": [
                {key: value for key, value in structure.items() if key != "anyOf"}, selected]})
            for issue in islice(local.iter_errors(flow), 64):
                add(issue, location)
            continue
        if error.validator == "oneOf" and len(location) == 2 and location[0] == "nodes" and isinstance(error.instance, dict):
            ref = f"#/$defs/ModelNode_{error.instance.get('kind')}"
            if ref in allowed_refs:
                # Diagnose the declared kind, not every unrelated oneOf alternative.
                selected = Draft202012Validator({"$defs": schema["$defs"], "$ref": ref})
                for issue in islice(selected.iter_errors(error.instance), 64):
                    add(issue, location)
                continue
        add(error)
    if errors:
        raise ValidationError.from_exception_data("GenerationRecipeContract", errors)


def recipe_node_contracts(request: Any, snapshot: Any) -> dict[str, Any]:
    """Only semantic choices and port descriptions are shown to the generator."""
    result = {}
    for kind in sorted(generation_node_kinds(request, snapshot)):
        adapter = get_planner_node_adapter(kind)
        control = model_control_contract(kind, adapter.config_model.model_json_schema())
        result[kind] = {
            "task_binding": planner_capability_metadata(kind)["task_binding"],
            "input_mode": recipe_input_contract(kind),
            "inputs": [{"port": port.name, "type": port.value_schema.model_dump(mode="json", exclude_defaults=True),
                        "required": port.required, "cardinality": port.cardinality}
                       for port in adapter.intent_port_contracts("input")],
            "outputs": [{"port": port.name, "type": port.value_schema.model_dump(mode="json", exclude_defaults=True)}
                        for port in adapter.intent_port_contracts("output")],
            "resource_kind": adapter.resource_kind,
            "control_contract": control,
            "recipe_control": {
                **{key: control[key] for key in ("selector", "config_field", "default_value")},
                "variants": [{"config_value": variant["config_value"], **recipe_control_shape(variant["outcomes"])}
                             for variant in control["variants"]],
            },
        }
        if kind == "json_deserialize":
            result[kind]["value_validation"] = {
                "contract_version": 2,
                "error_semantics": workflow_node_contract_registry.require(kind).effective_execution(
                    {"contractVersion": 2}).error_semantics,
                "schema_config": "expected_schema", "data_output": "value", "coercion": False,
                "rule": "expected_schema 在 JSON 解析后严格校验必需字段与类型；0、false 不等于缺失，不自动转换或补值。"
                        "格式或类型不符时节点失败停止，不产出 success/error 布尔数据，也不走可修复的失败分支。"
                        "该失败停止不是业务分支，不因此在 required_operations 增加 condition、multi_route 或 terminate_error，"
                        "也不生成 input_choice；真实业务分流仍须单独表达和验证。"
                        "这些确定性检查由本节点完成，task_ids=[]，不单独建 Agent 校验任务；Agent 只承担校验通过后的业务判断。"
                        "Agent 用 inputs=null 和 {{来源ref.value}} 消费整个已验证值，由获授权的 json_serialize 转为文本。"
                        "不得使用 {{来源ref.value.字段}}，也不需要再用判空条件重复 required 或类型检查。",
            }
        binding = adapter.model_binding_contract(available_kinds=generation_node_kinds(request, snapshot))
        if binding:
            # Port selection is semantic; variable and Schema declarations are not.
            contract = binding["input_binding_contract"]
            result[kind]["configured_inputs"] = {
                key: value for key, value in contract.items() if key not in {"rules", "records_schema_from"}
            }
            result[kind]["output_binding_contract"] = binding["output_binding_contract"]
        if kind == "workflow_agent":
            result[kind]["text_inputs"] = {
                "mode": "template_sources", "selector": {"inputs": None},
                "source_syntax": "{{source_ref.source_port}}",
                "fields": ["role_prompt", "task_input"],
                "rules": "推荐 inputs=null：模板来源自动去重；非字符串经已授权的 JSON Serialize V2 转为紧凑 JSON。数组形式保持严格显式绑定。",
                "write_request_evidence": {
                    "trigger": "显式消费 Update result，可经过 JSON Serialize。",
                    "literal": "编译器附带同一 Update 的固定请求值，不必在 Prompt 中手工抄写。",
                    "input": "只标记已显式接入的同一 JSON Deserialize V2 来源；未接入时明确缺失，不新增连线。",
                    "limits": "请求值不是写后状态证据；不扩大回执、不添加查询，仍受原 Prompt 长度限制。",
                },
            }
    return result


def _bounded_payload(payload: Any) -> None:
    pending = [(payload, 0)]
    while pending:
        value, depth = pending.pop()
        if depth > 32:
            raise ValueError("生成描述嵌套超过 32 层。")
        if isinstance(value, dict):
            pending.extend((item, depth + 1) for item in value.values())
        elif isinstance(value, list):
            pending.extend((item, depth + 1) for item in value)
    if len(json.dumps(payload, ensure_ascii=False, allow_nan=False).encode("utf-8")) > 1024 * 1024:
        raise ValueError("生成描述超过 1 MiB。")


def _output_variable(ref: str, port: str) -> str:
    return "v_" + canonical_checksum([ref, port])[:32]


def _template_source(expression: str, sources: set[tuple[str, str]], *,
                     node_ref: str, location: list[str | int], reference_index: int | None = None,
                     node_outputs: dict[str, tuple[str, tuple[str, ...]]] | None = None) -> tuple[str, str]:
    parts = expression.split(".")
    source = (parts[0], parts[1]) if len(parts) == 2 else None
    if source is None or source not in sources:
        code = "RECIPE_TEMPLATE_REFERENCE_INVALID" if source is None else "RECIPE_TEMPLATE_SOURCE_UNKNOWN"
        known = (node_outputs or {}).get(parts[0])
        reason = "invalid_reference_syntax" if source is None else "unknown_source" if known is None else (
            "source_has_no_data_outputs" if not known[1] else "unknown_output_port")
        raise RecipeTemplateError(code, node_ref, location, expression, reference_index=reference_index,
                                  known_source=(parts[0], *known) if known else None, reason=reason)
    return source


def _template(template: str, bindings: dict[tuple[str, str], str], sources: set[tuple[str, str]], *,
              node_ref: str, location: list[str | int], on_error: Callable[[RecipeTemplateError], None],
              node_outputs: dict[str, tuple[str, tuple[str, ...]]]) -> str:
    reference_index = -1
    def replace(match: re.Match[str]) -> str:
        nonlocal reference_index
        reference_index += 1
        expression = match.group(1).strip()
        try:
            source = _template_source(expression, sources, node_ref=node_ref, location=location,
                                      reference_index=reference_index, node_outputs=node_outputs)
            if source not in bindings:
                raise RecipeTemplateError("RECIPE_TEMPLATE_INPUT_MISSING", node_ref, location, expression,
                                          source=source, reference_index=reference_index)
            return "{{" + bindings[source] + "}}"
        except RecipeTemplateError as error:
            on_error(error)
        return match.group(0)

    return re.sub(r"\{\{\s*(.*?)\s*\}\}", replace, template, flags=re.DOTALL)


def agent_template_expressions(item: RecipeNode):
    for field in ("role_prompt", "task_input"):
        value = item.config.get(field, "")
        if isinstance(value, str):
            for match in re.finditer(r"\{\{\s*(.*?)\s*\}\}", value, flags=re.DOTALL):
                yield field, match.group(1).strip()


def _derived_agent_inputs(item: RecipeNode, index: int, sources: set[tuple[str, str]]) -> list[RecipeInput]:
    unique: dict[tuple[str, str], RecipeInput] = {}
    for field, expression in agent_template_expressions(item):
        try:
            source = _template_source(expression, sources, node_ref=item.ref, location=["nodes", index, "config", field])
        except RecipeTemplateError:
            # The common template pass reports unresolved references after preparation.
            continue
        unique.setdefault(source, RecipeInput(port="task", source_ref=source[0], source_port=source[1]))
        if len(unique) > 50:
            raise ValueError(f"节点 {item.ref} 的模板输入超过 50 个。")
    return list(unique.values())


def _recipe_input_origins(recipe: GenerationRecipeV1, nodes: dict[str, GraphIntentNodeV3]) -> dict:
    origins = {}
    for index, item in enumerate(recipe.nodes):
        template_locations: dict[tuple[str, str], list] = {}
        if item.inputs is None:
            for field, expression in agent_template_expressions(item):
                source = tuple(expression.split("."))
                location = ["nodes", index, "config", field]
                locations = template_locations.setdefault(source, [])
                if location not in locations:
                    locations.append(location)
        for input_index, binding in enumerate(nodes[item.ref].inputs):
            origins[(item.ref, input_index)] = {
                "node_ref": item.ref, "source_ref": binding.source_ref, "source_port": binding.source_port,
                "locations": template_locations.get((binding.source_ref, binding.source_port), [])
                    if item.inputs is None else [["nodes", index, "inputs", input_index]],
            }
    return origins


def _adapt_agent_text_inputs(recipe: GenerationRecipeV1, nodes: dict[str, GraphIntentNodeV3],
                             request: Any, snapshot: Any, input_origins: dict | None = None):
    """Insert branch-local, authorized native serializers, never business decisions."""
    adapted, chains = dict(nodes), {}
    allowed = generation_node_kinds(request, snapshot)
    for index, item in enumerate(recipe.nodes):
        if item.inputs is not None:
            continue
        node = nodes[item.ref]
        target = next(port.value_schema for port in get_planner_node_adapter(node.kind).intent_port_contracts("input")
                      if port.name == "task")
        inputs, replacements, chain = [], {}, []
        for input_index, binding in enumerate(node.inputs):
            if graph_input_type_issue(index, input_index, node.ref, binding, binding.value_schema, target) is None:
                inputs.append(binding)
                continue
            if "json_serialize" not in allowed:
                raise ValueError(f"节点 {node.ref} 的文本适配需要显式授权 json_serialize。")
            ref = "text_" + canonical_checksum([node.ref, binding.source_ref, binding.source_port])[:24]
            if ref in adapted:
                raise ValueError(f"节点 {node.ref} 的编译器文本适配 ref 冲突。")
            if len(adapted) >= 24:
                raise ValueError("文本适配后超过 24 个节点。")
            adapter = get_planner_node_adapter("json_serialize")
            config = adapter.config_model.model_validate({"format": "compact"})
            schema = adapter.authoritative_output_schema("json", config, None)
            variable = _output_variable(ref, "json")
            adapted[ref] = GraphIntentNodeV3(
                ref=ref, kind="json_serialize", title="结果转为文本",
                description="将声明的上游结果转为紧凑 JSON，供下游智能体消费。",
                inputs=[binding.model_copy(update={"port": "value"})],
                outputs=[{"port": "json", "variable": variable, "value_schema": schema}],
                config=config.model_dump(mode="json"),
            )
            if input_origins is not None:
                input_origins[(ref, 0)] = deepcopy(input_origins[(node.ref, input_index)])
            inputs.append(binding.model_copy(update={"source_ref": ref, "source_port": "json",
                                                     "variable": variable, "value_schema": schema}))
            replacements[(binding.source_ref, binding.source_port)] = ref
            chain.append(ref)
        config = deepcopy(node.config)
        for field in ("role_prompt", "task_input"):
            def replace(match: re.Match[str]) -> str:
                ref = replacements.get(tuple(match.group(1).strip().split(".")))
                return "{{" + ref + ".json}}" if ref else match.group(0)
            config[field] = re.sub(r"\{\{\s*(.*?)\s*\}\}", replace, config[field], flags=re.DOTALL)
        adapted[node.ref] = node.model_copy(update={"inputs": inputs, "config": config})
        if chain:
            chains[node.ref] = chain
    return adapted, chains


def _bridge_control_edges(edges: list[dict[str, str]], chains: dict[str, list[str]]) -> list[dict[str, str]]:
    # Preserve incoming semantic outcomes; the normal analyzer proves data availability.
    bridged = {(edge["source_ref"], edge["outcome_ref"],
                chains[edge["target_ref"]][0] if edge["target_ref"] in chains else edge["target_ref"])
               for edge in edges}
    for consumer, helpers in chains.items():
        bridged.update((left, "success", right) for left, right in zip(helpers, [*helpers[1:], consumer]))
    if len(bridged) > 40:
        raise ValueError("文本适配后超过 40 条控制边。")
    return [{"source_ref": source, "outcome_ref": outcome, "target_ref": target}
            for source, outcome, target in sorted(bridged)]


def _lower_recipe_templates(nodes: dict[str, GraphIntentNodeV3], diagnostics: GenerationDiagnostics | None):
    sources = {(node.ref, output.port) for node in nodes.values() for output in node.outputs}
    sources.update(("input", name) for name in _workflow_input_schemas())
    sources.update((item.source_ref, item.source_port) for node in nodes.values() for item in node.inputs)
    node_outputs = {node.ref: (node.kind, tuple(output.port for output in node.outputs)) for node in nodes.values()}
    node_outputs["input"] = ("input", tuple(sorted(port for ref, port in sources if ref == "input")))
    first_error, count = None, 0

    def report(error: RecipeTemplateError) -> None:
        nonlocal first_error, count
        first_error = first_error or error
        count += 1
        if diagnostics is not None:
            diagnostics.exception(error)

    lowered = dict(nodes)
    for index, node in enumerate(nodes.values()):
        if node.kind != "workflow_agent":
            continue
        config = deepcopy(node.config)
        bindings = {(item.source_ref, item.source_port): item.variable for item in node.inputs}
        for field in ("role_prompt", "task_input"):
            config[field] = _template(config[field], bindings, sources, node_ref=node.ref,
                location=["nodes", index, "config", field], on_error=report, node_outputs=node_outputs)
        lowered[node.ref] = node.model_copy(update={"config": config})
    return lowered, first_error, count


def _control_edges(recipe: GenerationRecipeV1, nodes: dict[str, GraphIntentNodeV3]) -> list[dict[str, str]]:
    seen: dict[str, list[str | int]] = {}
    edges: set[tuple[str, str, str]] = set()

    def connect(tails: list[tuple[str, str]], ref: str) -> None:
        edges.update((source, outcome, ref) for source, outcome in tails)
        if len(edges) > 40:
            raise ValueError("结构化控制流编译超过 40 条边。")

    def sequence(steps: list[FlowItem], incoming: list[tuple[str, str]], depth: int, path: list[str | int]) -> list[tuple[str, str]]:
        if depth > MAX_FLOW_DEPTH:
            raise ValueError("结构化控制流超过 8 层。")
        tails = incoming
        for index, step in enumerate(steps):
            location = [*path, index]
            if index and not tails:
                raise RecipeControlFlowError("RECIPE_AFTER_TERMINAL",
                    step.node_ref if isinstance(step, FlowNode) else "", location)
            if isinstance(step, FlowParallel):
                if any(not path for path in step.paths):
                    raise ValueError("并行路径不能为空。")
                tails = [tail for branch_index, branch in enumerate(step.paths)
                         for tail in sequence(branch, tails, depth + 1, [*location, "paths", branch_index])]
                continue
            ref = step.node_ref
            ref_location = [*location, "node_ref"]
            if ref not in nodes:
                raise RecipeControlFlowError("RECIPE_UNKNOWN_NODE", ref, ref_location)
            if ref in seen:
                raise RecipeControlFlowError("RECIPE_REPEATED_NODE", ref, ref_location, first_location=seen[ref])
            seen[ref] = ref_location
            connect(tails, ref)
            outcomes = semantic_outcomes(nodes[ref])
            branch_outcomes = recipe_control_shape(outcomes)["branch_outcomes"]
            if branch_outcomes:
                declared = [branch.outcome_ref for branch in step.branches]
                if len(declared) != len(set(declared)) or set(declared) != set(branch_outcomes):
                    raise RecipeControlFlowError("RECIPE_BRANCH_OUTCOMES_MISMATCH", ref,
                        [*location, "branches"], expected_outcomes=branch_outcomes, actual_outcomes=declared)
                tails = [tail for branch_index, branch in enumerate(step.branches)
                         for tail in sequence(branch.steps, [(ref, branch.outcome_ref)], depth + 1,
                                              [*location, "branches", branch_index, "steps"])]
            else:
                if step.branches:
                    raise RecipeControlFlowError("RECIPE_BRANCH_OUTCOMES_MISMATCH", ref,
                        [*location, "branches"], expected_outcomes=[],
                        actual_outcomes=[branch.outcome_ref for branch in step.branches])
                tails = [(ref, outcome) for outcome in outcomes]
        return tails

    tails = sequence(recipe.control_flow, [], 1, ["control_flow"])
    for index, node in enumerate(recipe.nodes):
        if node.ref not in seen:
            raise RecipeControlFlowError("RECIPE_OMITTED_NODE", node.ref, ["nodes", index, "ref"])
    # An empty branch is a declared bypass, not permission to omit an outcome.
    for ref, outcome in tails:
        if len(semantic_outcomes(nodes[ref])) > 1:
            raise ValueError(f"分支 {ref}:{outcome} 缺少后续节点或终点。")
    return [{"source_ref": source, "outcome_ref": outcome, "target_ref": target}
            for source, outcome, target in sorted(edges)]


def structured_flow_contract() -> dict[str, Any]:
    paths = FlowParallel.model_json_schema()["$defs"]["FlowParallel"]["properties"]["paths"]
    return {
        "version": 1, "authority": "recipe_structure_only", "fragments_only": True,
        "sequence": [{"type": "node", "node_ref": "first"}, {"type": "node", "node_ref": "next"}],
        "parallel": {"min_paths": paths["minItems"], "max_paths": paths["maxItems"], "rule": paths["description"],
            "example": {"type": "parallel", "paths": [[{"type": "node", "node_ref": "independent_a"}],
                                                       [{"type": "node", "node_ref": "independent_b"}]]}},
        "rule": "ref 仅为结构示意，须替换为真实节点；不要补造独立工作。只需顺序执行时直接列步骤，不套单路径 parallel。"
                "编译器不会自动去壳、移动任务或推断业务并行；仍须通过全部场景、依赖、数据与终点校验。",
    }


def rejoin_contract() -> dict[str, Any]:
    return {
        "version": 1, "additional_completions": 0, "max_per_recipe": 1,
        "syntax": {"type": "rejoin", "router_ref": "原路由 ref", "branches": "原语义出口到最终汇总 Agent"},
        "rule": "仅顶层末项，紧随包含原 Condition/Multi Route 的平坦并行；原并行不变。"
                "紧前 parallel 必须仍含至少两条独立路径，路由的不同出口不能代替独立路径。"
                "各出口一个不同的无资源最终汇总 Agent，分别消费共同必需结果和选中结果。"
                "服务端派生新 ref，逐字继承原条件及输入；不重新生成谓词，不自动拆 Agent 或改 Prompt。"
                "生成和联合修复使用同一展开器，仍须完整授权、场景、任务、数据和发布预检。",
    }


def validate_recipe_rejoins(recipe: GenerationRecipeV1):
    """Check before expansion; reachability remains owned by ControlFlowAnalyzer."""
    rejoins = []

    def inspect(steps, depth=0):
        if depth > MAX_FLOW_DEPTH:
            raise ValueError("合流表达控制树超过允许深度。")
        for step in steps:
            if isinstance(step, FlowRejoin):
                rejoins.append(step)
            if isinstance(step, FlowParallel):
                for path in step.paths:
                    inspect(path, depth + 1)
            else:
                for branch in step.branches:
                    inspect(branch.steps, depth + 1)

    inspect(recipe.control_flow)
    if not rejoins:
        return None

    shape = GenerationRecipeV1.model_json_schema()
    project_recipe_flow_schema(shape)
    flow_schema = {"$defs": shape["$defs"], **shape["properties"]["control_flow"]}
    require_shape = Draft202012Validator(flow_schema)
    if not require_shape.is_valid(recipe.model_dump(mode="json")["control_flow"]):
        raise ValueError("合流结构不符合生成与修复共用的结构契约；只允许顶层末项及紧前平坦并行。")

    def require(condition):
        if not condition:
            raise ValueError("合流复用仅允许顶层平坦并行后的最终分派；须固定原纯路由、完整出口和无资源汇总，不可新增业务条件。")

    join = rejoins[0]
    flow = recipe.control_flow
    require(len(rejoins) == 1 and len(flow) >= 2 and flow[-1] is join and isinstance(flow[-2], FlowParallel))
    nodes = {node.ref: node for node in recipe.nodes}
    source = nodes.get(join.router_ref)
    bound = {binding.target_ref for binding in [*recipe.resources, *recipe.middleware]}
    require(len(nodes) == len(recipe.nodes) and source is not None)
    require(source.kind in {"condition", "multi_route"} and not source.task_ids
            and source.resource_ref is None and source.ref not in bound)
    outcomes = semantic_outcomes(source)
    declared = [branch.outcome_ref for branch in join.branches]
    require(len(declared) == len(set(declared)) and set(declared) == set(outcomes))
    source_steps = []

    def agent_step(step):
        node = nodes.get(step.node_ref) if isinstance(step, FlowNode) else None
        return (node is not None and node.kind == "workflow_agent" and not step.branches
                and node.resource_ref is None and node.ref not in bound)

    for path in flow[-2].paths:
        require(bool(path))
        for index, step in enumerate(path):
            if isinstance(step, FlowNode) and step.node_ref == source.ref:
                require(index == len(path) - 1)
                source_steps.append(step)
                require(len(step.branches) == len(outcomes)
                        and {b.outcome_ref for b in step.branches} == set(outcomes)
                        and all(branch.steps and all(agent_step(s) for s in branch.steps) for branch in step.branches))
            else:
                require(agent_step(step))
    require(len(source_steps) == 1)
    targets = []
    for branch in join.branches:
        require(len(branch.steps) == 1 and isinstance(branch.steps[0], FlowNode) and not branch.steps[0].branches)
        ref = branch.steps[0].node_ref
        # Joint replacement refs may be pending in the atomic merge. Missing refs
        # are not synthesized and must still pass the ordinary full validator.
        require(ref not in nodes or agent_step(branch.steps[0]))
        targets.append(ref)
    require(len(set(targets)) == len(targets)
            and {s.node_ref for s in recipe.final_output.sources} == set(targets))
    ref = "rejoin_" + canonical_checksum(["recipe_rejoin_v1", source.ref, len(flow) - 1])[:24]
    require(ref not in nodes and len(recipe.nodes) < 24)
    return join, source, targets, ref


def expand_recipe_rejoins(recipe: GenerationRecipeV1) -> tuple[GenerationRecipeV1, list[dict]]:
    checked = validate_recipe_rejoins(recipe)
    if checked is None:
        return recipe, []
    join, source, targets, ref = checked
    helper = source.model_copy(update={"ref": ref, "title": "合流复用原路由"}, deep=True)
    expanded = recipe.model_copy(update={
        "nodes": [*recipe.nodes, helper],
        "control_flow": [*recipe.control_flow[:-1], FlowNode(node_ref=ref, branches=deepcopy(join.branches))],
    }, deep=True)
    return expanded, [{"router_ref": source.ref, "derived_ref": ref,
                       "target_refs": targets, "predicate_checksum": canonical_checksum({
                           "kind": source.kind, "config": source.config,
                           "inputs": [i.model_dump(mode="json") for i in source.inputs or []]})}]


def parse_recipe_syntax(payload: Any) -> GenerationRecipeV1:
    _bounded_payload(payload)
    return GenerationRecipeV1.model_validate(payload)


def parse_generation_recipe(payload: Any) -> GenerationRecipeV1:
    """Compatibility reader; new generation retains syntax before lowering."""
    recipe, _ = expand_recipe_rejoins(parse_recipe_syntax(payload))
    return recipe


def _prepare_recipe_nodes(recipe: GenerationRecipeV1, request: Any, snapshot: Any,
                          source_errors: list[RecipeTemplateError]) -> dict[str, GraphIntentNodeV3]:
    """Resolve trusted config, resource and port facts before Prompt lowering."""
    assert_scope_is_authorized(request.scope, snapshot)
    allowed_kinds = generation_node_kinds(request, snapshot)
    refs = [item.ref for item in recipe.nodes]
    if len(refs) != len(set(refs)) or {"input", "output"} & set(refs):
        raise ValueError("节点 ref 必须唯一且不能占用编译器 input/output。")
    nodes: dict[str, GraphIntentNodeV3] = {}
    authority: dict[str, tuple[Any, Any, Any]] = {}
    variables = {("input", name): (name, schema) for name, schema in _workflow_input_schemas().items()}
    if any(item.kind == "vision_understanding" for item in recipe.nodes):
        from .vision_contract import ATTACHMENT_INPUT_PORT
        variables[("input", ATTACHMENT_INPUT_PORT)] = (ATTACHMENT_INPUT_PORT, WorkflowValueSchema(type="string"))
    for item in recipe.nodes:
        if item.kind not in allowed_kinds:
            raise ValueError(f"节点 {item.ref} 的类型未获授权或没有可用 Adapter。")
        adapter = get_planner_node_adapter(item.kind)
        parsed = adapter.config_model.model_validate(item.config)
        if item.resource_ref:
            resource_id = item.resource_ref.resource_id
            allowed_ids = set(request.scope.knowledge_base_ids) if adapter.resource_kind == "knowledge_base" else set(request.scope.data_table_ids)
            if item.kind in {"data_table_insert", "data_table_update", "data_table_delete"}:
                operation = item.kind.removeprefix("data_table_")
                allowed_ids = {grant.table_id for grant in request.scope.data_table_write_grants if operation in grant.operations}
            if not adapter.resource_kind or resource_id not in allowed_ids:
                raise ValueError(f"节点 {item.ref} 的资源未获对应操作授权。")
        node = GraphIntentNodeV3(**item.model_dump(exclude={"inputs"}))
        resource = resolve_node_resource_snapshot(node, snapshot)
        resource_payload = resource.model_dump(mode="json") if resource else None
        authority[item.ref] = (adapter, parsed, resource_payload)
        outputs = []
        for port in adapter.intent_port_contracts("output"):
            schema = adapter.authoritative_output_schema(port.name, parsed, resource_payload)
            variable = _output_variable(item.ref, port.name)
            variables[(item.ref, port.name)] = (variable, schema)
            outputs.append({"port": port.name, "variable": variable, "value_schema": schema})
        nodes[item.ref] = GraphIntentNodeV3(**item.model_dump(exclude={"inputs"}), outputs=outputs)
    node_outputs = {ref: (node.kind, tuple(port.port for port in node.outputs)) for ref, node in nodes.items()}
    node_outputs["input"] = ("input", tuple(sorted(port for ref, port in variables if ref == "input")))
    for index, item in enumerate(recipe.nodes):
        inputs = []
        bindings = item.inputs if item.inputs is not None else _derived_agent_inputs(item, index, set(variables))
        unresolved = False
        for input_index, binding in enumerate(bindings):
            source = variables.get((binding.source_ref, binding.source_port))
            if source is None:
                known = node_outputs.get(binding.source_ref)
                source_errors.append(RecipeTemplateError("RECIPE_INPUT_SOURCE_UNKNOWN", item.ref,
                    ["nodes", index, "inputs", input_index, "source_port"],
                    binding.source_ref + "." + binding.source_port,
                    known_source=(binding.source_ref, *known) if known else None,
                    reason="unknown_output_port" if known else "unknown_source"))
                unresolved = True
                continue
            inputs.append({**binding.model_dump(), "variable": source[0], "value_schema": source[1]})
        nodes[item.ref] = GraphIntentNodeV3(**item.model_dump(exclude={"inputs"}),
            inputs=inputs, outputs=nodes[item.ref].outputs)
        # Keep the same resource validator, after its typed predicate inputs exist.
        adapter, parsed, resource_payload = authority[item.ref]
        if not unresolved:
            try:
                adapter.validate_resolved_resource(nodes[item.ref], parsed, resource_payload)
            except PlannerResourceContractError as exc:
                exc.recipe_node_index = index
                raise
    return nodes


def _with_declared_duties(recipe, plan, request, snapshot):
    bindings = recipe.duty_bindings
    if bindings is None:
        return recipe
    if not allows_duty_bindings(plan, request, generation_node_kinds(request, snapshot)):
        raise ValueError("TASK_BRANCH_DUTY_SOURCE_UNGROUNDED：当前计划、需求或能力不支持分支职责声明。")
    typed = plan.generation_semantics.parsed_boolean
    nodes = {node.ref: node for node in recipe.nodes}
    for node in recipe.nodes:
        if node.kind == "workflow_agent" and any(isinstance(value, str) and DUTY_SOURCE_PREFIX in value
                for value in (node.config.get("role_prompt"), node.config.get("task_input"))):
            raise ValueError("TASK_BRANCH_DUTY_SOURCE：显式声明与手写依据标记不能混用；修正声明或正文后重验。")
    # Only the declared refs choose the annotations. The existing scenario proof
    # independently checks the actual agents delivering each boolean result.
    replacements = {}
    for ref, task, line in zip((bindings.when_true, bindings.when_false),
                               (typed.true_task_id, typed.false_task_id), typed.duty_sources.lines()):
        node = nodes.get(ref)
        if node is None or node.kind != "workflow_agent" or task not in node.task_ids:
            raise ValueError("TASK_BRANCH_DUTY_SOURCE：声明的引用必须是承担对应固定任务的 Agent。")
        role = node.config.get("role_prompt")
        if not isinstance(role, str) or not role.strip():
            raise ValueError("TASK_BRANCH_DUTY_SOURCE：依据不能代替 Agent 的角色职责。")
        replacements[ref] = node.model_copy(update={"config": {**node.config, "role_prompt": role + "\n" + line}})
    return recipe.model_copy(update={"nodes": [replacements.get(node.ref, node) for node in recipe.nodes]})


def lower_generation_recipe(payload: Any, request: Any, snapshot: Any, *, plan=None,
                            diagnostics: GenerationDiagnostics | None = None,
                            input_origins: dict | None = None) -> GraphIntentV3:
    """Derive mechanics only. Callers must still run every existing semantic gate."""
    from .recipe_preflight import known_recipe_source_dependencies, local_recipe_facts, recipe_occurrence_dependencies

    # Provenance is regenerated from this strict Recipe, never supplied by the model.
    origins = input_origins if input_origins is not None else {}
    origins.clear()
    recipe = parse_generation_recipe(payload.model_dump(mode="python") if isinstance(payload, GenerationRecipeV1) else payload)
    if diagnostics is not None:
        diagnostics.recipe_preflight = {"status": "blocked", "blocked_by": "node_preparation"}
    source_errors: list[RecipeTemplateError] = []
    recipe = _with_declared_duties(recipe, plan, request, snapshot)
    base_nodes = _prepare_recipe_nodes(recipe, request, snapshot, source_errors)
    for error in source_errors:
        if diagnostics is not None:
            diagnostics.exception(error)
    if any(error.reason == "unknown_source" for error in source_errors):
        raise source_errors[0]
    # Validate the original namespace before introducing compiler-only helpers.
    # Rendering happens later, but unknown references can never acquire authority.
    _, first_error, invalid_references = _lower_recipe_templates(base_nodes, diagnostics)
    if source_errors:
        # Inspect independent syntax only. The partial binding map is never a graph
        # or a proof input, and is not eligible for serializer insertion.
        try:
            _control_edges(recipe, base_nodes)
        except ValueError as error:
            if diagnostics is not None:
                diagnostics.exception(error)
        raise source_errors[0]
    origins.update(_recipe_input_origins(recipe, base_nodes))
    final_issues = graph_final_source_issues(list(base_nodes.values()), recipe.final_output)
    for issue in final_issues:
        error = RecipeFinalSourceError(issue)
        first_error = first_error or error
        if diagnostics is not None:
            diagnostics.exception(error)
    if diagnostics is not None:
        diagnostics.planning.bind_targets("final_sources", [source.node_ref for source in recipe.final_output.sources],
                                          [issue["node_ref"] for issue in final_issues])
    nodes, text_chains = _adapt_agent_text_inputs(recipe, base_nodes, request, snapshot, origins)
    if diagnostics is not None:
        diagnostics.recipe_preflight = local_recipe_facts(list(nodes.values()))
        if recipe.duty_bindings is not None:
            diagnostics.recipe_preflight["duty_bindings"] = {"basis": "recipe_declared_refs",
                "requires_path_proof": True, "instruction_meaning": "unverified", "runtime_effect": "not_run"}
        diagnostics.recipe_preflight["text_input_lowering"] = {
            "derived_agent_count": sum(item.inputs is None for item in recipe.nodes),
            "serializer_count": sum(len(chain) for chain in text_chains.values()),
        }
    if first_error is None:
        nodes, first_error, invalid_references = _lower_recipe_templates(nodes, diagnostics)
    # Structural checks do not depend on successful Prompt interpolation.
    try:
        control_edges = _bridge_control_edges(_control_edges(recipe, base_nodes), text_chains)
        control_status = "passed"
    except ValueError as error:
        control_status = "failed"
        first_error = first_error or error
        if diagnostics is not None:
            diagnostics.exception(error)
    if diagnostics is not None:
        diagnostics.recipe_preflight.update(
            template_bindings_status="failed" if invalid_references else "passed",
            invalid_template_reference_count=invalid_references,
            control_structure_status=control_status,
        )
    if first_error is not None:
        if diagnostics is not None and final_issues:
            diagnostics.recipe_preflight["path_proof_status"] = "blocked"
        if diagnostics is not None and control_status == "failed":
            diagnostics.recipe_preflight["occurrence_dependencies"] = recipe_occurrence_dependencies(
                recipe, base_nodes, origins, diagnostics.recipe_preflight)
        if diagnostics is not None and invalid_references:
            diagnostics.recipe_preflight["path_proof_status"] = "blocked"
            if control_status == "passed":
                diagnostics.recipe_preflight["known_source_dependencies"] = known_recipe_source_dependencies(
                    recipe, nodes, control_edges, origins, diagnostics.recipe_preflight)
        raise first_error
    return GraphIntentV3(**recipe.model_dump(exclude={"generation_protocol_version", "nodes", "control_flow", "duty_bindings"}),
        nodes=list(nodes.values()), control_edges=control_edges)
