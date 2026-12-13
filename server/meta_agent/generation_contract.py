"""Model-facing schemas; semantic validators remain authoritative at execution."""
from __future__ import annotations

from copy import deepcopy
from typing import Any, Literal

from pydantic import ConfigDict, Field

from .node_adapters import get_planner_node_adapter, planner_capability_metadata
from .schemas import GenerationResultSemantics, GenerationTaskSemantics, GraphIntentV3, MetaPlannerTask, MetaPlannerTaskPlan
from .write_contract import write_value_source_contract
from .resource_generation_contract import scope_resource_schema
try:
    from server.workflow_native.node_contracts import WorkflowValueSchema
except ModuleNotFoundError as exc:
    if exc.name != "server":
        raise
    from workflow_native.node_contracts import WorkflowValueSchema


SHARED_BRANCH_TASK_RULE = (
    "同一已声明任务若覆盖 input_choice 的全部出口，分支选择的是它的实现，不是是否需要它；"
    "该任务不能与其他前置职责放入 alternatives。单成员组不是待补齐的名单，不能通过加入共同必需项满足数量。"
)


DEPENDENCY_PLANNING_CONTRACT = {
    "version": 1, "default": "all_dependencies_required",
    "rule": "alternatives 的 task_id 是消费方；每组至少含两个来自该任务 depends_on 的不同前置职责，只取实际到达的一项。未分组项必须同时到达。"
            "同一职责由不同出口分别实现时可共享已声明 task_id，不等于它有两个前置职责；此时不建备选组。"
            "原需求确有不同职责时分别声明任务，再在实际消费方声明前置及备选组。不能虚构职责或先后关系满足数量要求。"
            "必需集合与每个择一组之间仍是同时满足，不能把共同必需职责与择一职责放进同一组来凑够两个成员。",
    "fields": {
        "task_id": "在 plan.tasks 中声明的业务职责 ID，不是 Recipe 的 node_ref。一个职责可以由不同分支节点实现，节点名称不自动成为任务。",
        "depends_on": "仅引用本次 plan.tasks 中已声明、不同于本任务的直接前置职责 ID；不填写实现节点名或后继。默认全部必需，互斥前置另在消费方声明 alternatives。",
        "result_inputs": "从本任务 depends_on 中选择确实需要读取结果的已声明任务 ID；仅要求先执行时填 []。互斥组只读取实际到达成员，其余所选结果必须同时保留。",
        "alternative_owner": "引用 plan.tasks 中已声明的消费方任务 ID，不是待选择的分支职责或路由节点名。",
        "alternative_dependencies": "至少两个不同的已声明任务 ID，且均为该消费方 depends_on 的成员，真实业务路径只会提供其中一项。共同必需项不能进入该组；同一职责的不同节点实现不是两个任务。" + SHARED_BRANCH_TASK_RULE,
        "branch_target": "仅引用本次 plan.tasks 中已声明的业务职责 ID；null 仅表示错误终点。若多个出口是同一职责的不同实现，引用同一 task_id，待 Recipe 用不同 node_ref 实现。",
    },
    "examples": {
        "shared_task": {"depends_on": ["common", "choice"], "alternatives": [],
                        "meaning": "common 始终必需；不同出口分别实现同一 choice 职责，消费方仍同时需要 common 与 choice。"},
        "distinct_tasks": {"depends_on": ["common", "option_a", "option_b"],
                           "alternatives": [{"task_id": "consumer", "dependencies": ["option_a", "option_b"]}],
                           "meaning": "共同必需的 common 加上两个不同职责中的一项，不是三者择一。"},
    },
    "proof_rule": "dependency_relations 只展开计划声明，不证明它符合需求或已互斥；实际场景中同组成员共同到达必须拒绝。不得用并行或 Prompt 条件替代真实分支。",
    "repair_rule": "逐项核对 issues.path，并连同该 ID 在 depends_on、result_inputs、alternatives 和 input_choice 的所有引用一起修正。"
                   "若把分支实现节点误写成任务，改为引用真实已声明职责，不为同一职责的两个实现建立备选依赖。"
                   "仅任务规划修正阶段可一并修正完整任务分解；联合修复阶段任务 ID、原依赖、结果要求及业务条件已经固定，不能补造任务。"
                   "保留共同职责、分支和授权；按本阶段协议返回修正，不原样重交失败引用，也不把声明或 blocked 当作路径证明。",
}


def task_dependency_projection(plan: MetaPlannerTaskPlan) -> dict[str, Any]:
    """Expand existing declarations only; ControlFlowAnalyzer owns path proof."""
    semantics = plan.generation_semantics
    groups: dict[str, list[list[str]]] = {}
    if semantics:
        for group in semantics.alternatives:
            groups.setdefault(group.task_id, []).append(list(group.dependencies))
    rows = []
    for task in plan.tasks:
        choices = groups.get(task.task_id, [])
        optional = {ref for group in choices for ref in group}
        rows.append({"task_id": task.task_id, "all_of": [ref for ref in task.depends_on if ref not in optional],
                     "exactly_one_of": choices,
                     "result_inputs": list(semantics.result_inputs.get(task.task_id, []))
                     if isinstance(semantics, GenerationResultSemantics) else None})
    return {"authority": "declared_plan_only", "path_proof_status": "blocked", "tasks": rows,
            "rule": DEPENDENCY_PLANNING_CONTRACT["proof_rule"]}


class GenerationTask(MetaPlannerTask):
    model_config = ConfigDict(extra="forbid")

    task_type: Literal["expert"] = "expert"
    interaction_prompt: Literal[""] = ""
    output_variable: None = None


class GenerationTaskPlan(MetaPlannerTaskPlan):
    model_config = ConfigDict(extra="forbid")

    tasks: list[GenerationTask] = Field(min_length=1, max_length=8)
    # The persisted V2 attachment is assembled by the harness, never supplied wholesale.
    generation_semantics: GenerationTaskSemantics | None = None


def parse_generation_task_plan(payload: Any) -> MetaPlannerTaskPlan:
    parsed = GenerationTaskPlan.model_validate(payload)
    return MetaPlannerTaskPlan.model_validate(parsed.model_dump(mode="json"))


def generation_task_plan_schema() -> dict[str, Any]:
    return compact_generation_schema(GenerationTaskPlan.model_json_schema())


def compact_generation_schema(schema: dict[str, Any]) -> dict[str, Any]:
    """Drop display-only titles without altering validation or authoring rules.

    Recurse through Schema positions only: a property named `title`, defaults,
    examples and user constants must not be edited as if they were annotations.
    """
    result = deepcopy(schema)
    result.pop("title", None)
    for key in ("$defs", "properties", "patternProperties", "dependentSchemas"):
        if isinstance(result.get(key), dict):
            result[key] = {name: compact_generation_schema(value) if isinstance(value, dict) else value
                           for name, value in result[key].items()}
    for key in ("allOf", "anyOf", "oneOf", "prefixItems"):
        if isinstance(result.get(key), list):
            result[key] = [compact_generation_schema(value) if isinstance(value, dict) else value for value in result[key]]
    for key in ("items", "additionalProperties", "contains", "if", "then", "else", "not"):
        if isinstance(result.get(key), dict):
            result[key] = compact_generation_schema(result[key])
    return result


def config_schema_ref(kind: str) -> dict[str, str]:
    return {"$ref": f"#/$defs/ModelConfig_{kind}"}


def _install_config(definitions: dict[str, Any], kind: str, available_kinds: set[str]) -> dict[str, str]:
    adapter = get_planner_node_adapter(kind)
    if adapter is None:
        raise ValueError("生成契约缺少节点 Adapter。")
    schema = deepcopy(adapter.config_model.model_json_schema())
    if kind == "variable_aggregator":
        # The Adapter validates this conditional shape after parsing; ordinary packs keep their original bounds.
        schema.setdefault("allOf", []).append({
            "if": {"required": ["selection_policy"], "properties": {"selection_policy": {"const": "exactly_one_arrived"}}},
            "then": {"properties": {"output_fields": {"minItems": 2, "maxItems": 2, "uniqueItems": True}}},
        })
    value_contract = write_value_source_contract(kind, available_kinds)
    if value_contract and not value_contract["input_available"]:
        schema["properties"]["value_source"] = {"type": "string", "const": "literal", "default": "literal"}
        # JSON Schema defaults do not change the legacy config parser's input default.
        schema["required"] = sorted(set(schema.get("required", [])) | {"value_source", "values"})
    nested = schema.pop("$defs", {})
    prefix = f"ModelConfig_{kind}"

    def relocate(value: Any) -> Any:
        if isinstance(value, list):
            return [relocate(item) for item in value]
        if not isinstance(value, dict):
            return value
        result = {key: relocate(item) for key, item in value.items()}
        ref = result.get("$ref")
        if isinstance(ref, str) and ref.startswith("#/$defs/"):
            result["$ref"] = f"#/$defs/{prefix}__{ref.removeprefix('#/$defs/')}"
        return result

    for name, value in nested.items():
        definitions[f"{prefix}__{name}"] = relocate(value)
    definitions[prefix] = relocate(schema)
    return config_schema_ref(kind)


def _adapters(request: Any, snapshot: Any) -> list[Any]:
    available = {item["kind"] for item in snapshot.nodes}
    return [adapter for kind in sorted(set(request.scope.allowed_node_kinds) & available)
            if (adapter := get_planner_node_adapter(kind)) is not None
            and planner_capability_metadata(kind) is not None]


def generation_node_kinds(request: Any, snapshot: Any) -> set[str]:
    return {adapter.kind for adapter in _adapters(request, snapshot)}


def _task_binding(adapter: Any) -> str:
    metadata = planner_capability_metadata(adapter.kind)
    if metadata is None:
        raise ValueError("生成契约的 Adapter 与 NodeContract 不一致。")
    return str(metadata["task_binding"])


def _binding(port_schema: dict[str, Any], direction: str, value_type: str = "any") -> dict[str, Any]:
    properties: dict[str, Any] = {"port": port_schema}
    if value_type != "any":
        properties["value_schema"] = {
            "properties": {"type": {"const": value_type}}, "required": ["type"],
        }
    return {"allOf": [
        {"$ref": f"#/$defs/GraphIntent{'Input' if direction == 'input' else 'Output'}BindingV3"},
        {"properties": properties, "required": ["value_schema"] if value_type != "any" else []},
    ]}


def _port_occurrence(name: str, *, required: bool, many: bool = False) -> dict[str, Any]:
    return {
        "contains": {"properties": {"port": {"const": name}}, "required": ["port"]},
        "minContains": int(required),
        **({} if many else {"maxContains": 1}),
    }


def _declared_type_envelope(
    definitions: dict[str, Any], name: str, target: WorkflowValueSchema,
) -> dict[str, str]:
    """Project declaration types; properties and source identity remain semantic gates."""
    ref = {"$ref": f"#/$defs/{name}"}
    if name in definitions:
        return ref
    definitions[name] = {"type": "object"}

    def variants(schema: WorkflowValueSchema) -> list[WorkflowValueSchema]:
        values = [item for member in schema.any_of for item in variants(member)] if schema.any_of else [schema]
        return [*values, WorkflowValueSchema(type="null")] if schema.nullable else values

    targets = variants(target)
    if any(item.type == "any" for item in targets):
        return ref
    alternatives = []
    for index, item in enumerate(targets):
        properties: dict[str, Any] = {
            "type": {"const": item.type}, "any_of": {"maxItems": 0},
        }
        required = ["type"]
        if item.type == "array" and item.items is not None:
            properties["items"] = _declared_type_envelope(definitions, f"{name}_items_{index}", item.items)
            required.append("items")
        alternatives.append({"properties": properties, "required": required})
    alternatives.append({
        "properties": {"any_of": {"type": "array", "minItems": 1, "items": ref}},
        "required": ["any_of"],
    })
    definitions[name] = {
        "type": "object",
        "anyOf": alternatives,
        **({} if any(item.type == "null" for item in targets) else {
            "properties": {"nullable": {"const": False}},
        }),
    }
    return ref


def _ports(adapter: Any, direction: str, definitions: dict[str, Any], available_kinds: set[str] | None = None) -> dict[str, Any]:
    ports = adapter.intent_port_contracts(direction)
    contract = adapter.model_binding_contract(available_kinds=available_kinds) if direction == "input" else None
    if contract:
        rule = contract["input_binding_contract"]
        names = [*rule["always"], *rule["when_value_source_input"]]
        choices: list[dict[str, Any]] = [{"enum": names}] if names else []
        if rule["filter_input_port_template"]:
            # Use the predicate ref pattern from the Adapter's own configuration schema.
            config_definitions = adapter.config_model.model_json_schema().get("$defs", {})
            predicate = config_definitions["DataTableQueryPredicatePlannerConfig"]
            pattern = predicate["properties"]["ref"]["pattern"]
            choices.append({"pattern": "^predicate_" + pattern.removeprefix("^")})
        result = {
            "type": "array", "maxItems": 50,
            "items": _binding({"anyOf": choices}, direction) if choices else False,
        }
        if rule["always"]:
            result["allOf"] = [_port_occurrence(name, required=True) for name in rule["always"]]
            for port in ports:
                if port.name not in rule["always"]:
                    continue
                declaration = _declared_type_envelope(
                    definitions, f"ModelInput_{adapter.kind}_{port.name}", port.value_schema,
                )
                result["allOf"].append({"items": {
                    "if": {"properties": {"port": {"const": port.name}}, "required": ["port"]},
                    "then": {"properties": {"value_schema": declaration}, "required": ["value_schema"]},
                }})
        return result
    if not ports:
        return {"type": "array", "maxItems": 0}
    result: dict[str, Any] = {
        "type": "array", "maxItems": 50 if direction == "input" else 16,
        "items": {"anyOf": [
            _binding({"const": port.name}, direction, port.value_schema.type if direction == "output" else "any")
            for port in ports
        ]},
        "allOf": (
            [_port_occurrence(name, required=minimum > 0, many=maximum is None)
             for name, (minimum, maximum) in adapter.input_port_counts().items()]
            if direction == "input" else
            [_port_occurrence(port.name, required=True, many=port.cardinality == "many") for port in ports]
        ),
    }
    if direction == "input":
        for port in ports:
            declaration = _declared_type_envelope(
                definitions, f"ModelInput_{adapter.kind}_{port.name}", port.value_schema,
            )
            result["allOf"].append({"items": {
                "if": {"properties": {"port": {"const": port.name}}, "required": ["port"]},
                "then": {"properties": {"value_schema": declaration}, "required": ["value_schema"]},
            }})
    return result


def graph_generation_schema(request: Any, snapshot: Any) -> dict[str, Any]:
    schema = deepcopy(GraphIntentV3.model_json_schema())
    definitions = schema["$defs"]
    base = deepcopy(definitions["GraphIntentNodeV3"])
    definitions["ModelGraphNodeBase"] = base
    variants = []
    adapters = _adapters(request, snapshot)
    available_kinds = {adapter.kind for adapter in adapters}
    for adapter in adapters:
        props: dict[str, Any] = {}
        node: dict[str, Any] = {"properties": props}
        props["kind"] = {"const": adapter.kind}
        props["ref"] = {"not": {"enum": ["input", "output"]}}
        props["config"] = _install_config(definitions, adapter.kind, available_kinds)
        props["inputs"] = _ports(adapter, "input", definitions, available_kinds)
        props["outputs"] = _ports(adapter, "output", definitions, available_kinds)
        binding = _task_binding(adapter)
        if binding == "forbidden":
            props["task_ids"] = {"maxItems": 0}
        elif binding == "required":
            props["task_ids"] = {"minItems": 1}
        if not adapter.resource_kind:
            props["resource_ref"] = {"type": "null"}
        required = {"config"}
        if adapter.resource_kind:
            props["resource_ref"] = {"$ref": "#/$defs/GraphIntentNodeResourceRefV3"}
            required.add("resource_ref")
        if binding == "required":
            required.add("task_ids")
        if adapter.intent_port_contracts("output"):
            required.add("outputs")
        table = adapter.model_binding_contract(available_kinds=available_kinds)
        if (table and table["input_binding_contract"]["always"]) or (
            not table and any(minimum for minimum, _ in adapter.input_port_counts().values())
        ):
            required.add("inputs")
        node["required"] = sorted(required)
        if table and table["input_binding_contract"]["when_value_source_input"]:
            values_required = {"properties": {"inputs": _port_occurrence("values", required=True)}, "required": ["inputs"]}
            values_forbidden = {"properties": {"inputs": {"not": {"contains": {"properties": {"port": {"const": "values"}}, "required": ["port"]}}}}}
            node["allOf"] = [{
                "if": {"properties": {"config": {"properties": {"value_source": {"const": "literal"}}, "required": ["value_source"]}}},
                "then": values_forbidden, "else": values_required,
            }]
        name = f"ModelNode_{adapter.kind}"
        definitions[name] = {"allOf": [{"$ref": "#/$defs/ModelGraphNodeBase"}, node]}
        variants.append({"$ref": f"#/$defs/{name}"})
    definitions["GraphIntentNodeV3"] = {"oneOf": variants} if variants else {"not": {}}
    scope_resource_schema(schema, request, snapshot)
    return compact_generation_schema(schema)


def patch_generation_schema(base_schema: dict[str, Any], request: Any, snapshot: Any, graph: Any) -> dict[str, Any]:
    schema = deepcopy(base_schema)
    definitions = schema["$defs"]
    add_base = deepcopy(definitions["AddNodeOperation"])
    update_base = deepcopy(definitions["UpdateNodeOperation"])
    definitions["ModelAddBase"] = add_base
    definitions["ModelUpdateBase"] = update_base
    adapters = _adapters(request, snapshot)
    available_kinds = {adapter.kind for adapter in adapters}
    configs = {adapter.kind: _install_config(definitions, adapter.kind, available_kinds) for adapter in adapters}
    add_variants = []
    for adapter in adapters:
        add: dict[str, Any] = {"properties": {}}
        add["properties"]["kind"] = {"const": adapter.kind}
        add["properties"]["config"] = configs[adapter.kind]
        if _task_binding(adapter) == "forbidden":
            add["properties"]["task_ids"] = {"maxItems": 0}
        name = f"ModelAdd_{adapter.kind}"
        definitions[name] = {"allOf": [{"$ref": "#/$defs/ModelAddBase"}, add]}
        add_variants.append({"$ref": f"#/$defs/{name}"})
    definitions["AddNodeOperation"] = {"oneOf": add_variants} if add_variants else {"not": {}}
    # Existing refs keep their kind; newly added refs still require an authorized config.
    updates = []
    for node in graph.nodes:
        if node.kind not in configs:
            continue
        update: dict[str, Any] = {"properties": {}}
        update["properties"]["ref"] = {"const": node.ref}
        update["properties"]["config"] = {"anyOf": [configs[node.kind], {"type": "null"}]}
        if _task_binding(get_planner_node_adapter(node.kind)) == "forbidden":
            update["properties"]["task_ids"] = {"anyOf": [{"type": "array", "maxItems": 0}, {"type": "null"}]}
        updates.append({"allOf": [{"$ref": "#/$defs/ModelUpdateBase"}, update]})
    future: dict[str, Any] = {"properties": {}}
    if graph.nodes:
        future["properties"]["ref"] = {"not": {"enum": [node.ref for node in graph.nodes]}}
    future["properties"]["config"] = {"anyOf": [*configs.values(), {"type": "null"}]}
    updates.append({"allOf": [{"$ref": "#/$defs/ModelUpdateBase"}, future]})
    definitions["UpdateNodeOperation"] = {"oneOf": updates}
    return compact_generation_schema(schema)
