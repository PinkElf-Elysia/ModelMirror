"""Bounded joint repair and task proofs over the existing control scenarios."""
from __future__ import annotations

from copy import deepcopy
import json
from typing import Annotated, Any, Literal, Union

from pydantic import Field

from .branch_proof import prove_business_branches, result_input_witness
from .control_flow import semantic_outcomes
from .generation_contract import DEPENDENCY_PLANNING_CONTRACT, compact_generation_schema, generation_node_kinds, task_dependency_projection
from .generation_diagnostics import JointRepairError
from .goal_results import GoalResultError, check_goal_results, distinguishable_outputs, required_goal_results
from .report_slots import literal_slot_bindings, check_path_slots, retained_slot_evidence
from .generation_recipe import (BooleanDutyBindings, GenerationRecipeV1, RecipeModel, RecipeInput, REF, _bounded_payload,
    allows_recipe_rejoin, expand_recipe_rejoins, rejoin_contract, parse_generation_recipe, parse_recipe_syntax,
    project_recipe_flow_schema, recipe_schema, validate_recipe_generation_contract, recipe_control_shape,
    MAX_FLOW_DEPTH, MAX_RECIPE_NODES, allows_duty_bindings)
from .node_adapters import get_planner_node_adapter, workflow_node_contract_registry
from .planning_consistency import _ref, _refs
from .recipe_edits import (
    MAX_RECIPE_EDITS, MAX_RECIPE_EDIT_BYTES, UpdateRecipeNode, ReplaceRecipeFlow,
    SetRecipeFinalOutput, merge_recipe_edits, cloneable_agents, recipe_edit_schema,
)
from .schemas import GenerationBranchSemantics, GenerationDependencyAlternative, GenerationResultSemantics, GenerationTaskSemantics, MetaPlannerTaskPlan
try:
    from server.workflow_native.node_contracts import canonical_checksum
except ModuleNotFoundError as exc:
    if exc.name != "server":
        raise
    from workflow_native.node_contracts import canonical_checksum


JOINT_REPAIR_PROTOCOL = "plan_recipe_repair_v1"
DRAFT_JOINT_REPAIR_PROTOCOL = "plan_recipe_draft_repair_v1"
DRAFT_JOINT_REPAIR_SYSTEM_PROMPT = """你在唯一剩余调用中联合修正未通过解析或结构检查的任务关系与 Recipe，只返回给定 Schema。
原始响应不是可信可执行图。按全部已知诊断同时核对计划的依赖分组和 Recipe，不只修最后一个字段。
任务 ID、职责、原 depends_on、result_inputs、业务分支、模型身份及授权固定；仅可修正 alternatives 分组。
共同必需项不得进入择一组；同一职责的分支实现不是两个任务。返回完整 recipe，不返回 Graph Patch 或原生节点。
结构限制以 required_schema 为准；跨节点条件、来源与任务关系仍须完整校验，blocked 不等于通过。
无法在固定职责与授权内修复时返回 manual_required 或 needs_clarification，recipe=null、alternatives=[]。
不得增加第四次调用，不运行、批准或发布。用户文案使用简体中文。
"""
JOINT_REPAIR_SYSTEM_PROMPT = """你为服务端固定的任务计划和 Recipe 提供一次原子联合修复，只输出给定 Schema 的 JSON。
保留任务 ID、职责、输入输出契约、验收要求、全部授权和模型身份，不得删除需求或增加权限。
alternatives 只把同一任务的原 depends_on 成员分成互斥备选组；未分组依赖必须同时满足。
互斥组必须由原业务分支和实际路径证明；不能把并行职责改成可选，不能改业务条件或把分支强制串行。
replace_agent_group 原子替换一组无资源绑定 Agent；每个新实现明确声明 source_refs，服务端继承职责和身份。
node_ref 的重命名不会重命名 task_id；alternatives 仍只引用 joint_contract.task_identity 中固定的任务及其直接前置，不能填新节点名。
同时修正实际需要修改的输入、控制流和最终来源；不需要每次克隆并保留旧公共节点。
公共后缀外提仅限 joint_contract.control_flow_repair 给出的结构等价范围；仍须修完全部重复引用并完整重验。
implicit_continuations 仅列普通节点误写的单一 success 包裹；可显式改成原节点、原 steps 的同层顺序，不是删除业务分支或移动职责。不在清单中的包裹不能据此改动。
汇总形式以本次控制流契约为准，不复制条件或新建路由 ref；其余并行与分支保持原值，仍须通过完整重验。
外提不允许删除固定 input_choice 或用立即合流冒充不同业务分支；若错误任务计划无法在固定职责内实现，返回停止决定。
若契约列出 declarable_read_error_refs，仅在这些技术错误出口确应停止时，用一次 declare_read_error_stops 显式确认全部列出的 ref。服务端只补无数据端口的终止声明，不改连线或查询配置。若需恢复或不能确定，不得用终止代替。
若有不可编辑的未知节点，按 required_schema 返回 manual_required 且 operations/alternatives 均为空；不得改成 Prompt 分支。
无法在固定职责和业务条件内修复时返回 decision=needs_clarification 或 manual_required，不伪造可执行结果。
不会增加第四次调用，不运行、批准或发布。用户可见文本使用简体中文，ID、ref、字段名保持原值。
"""


class AgentReplacement(RecipeModel):
    source_refs: list[str] = Field(min_length=1, max_length=8)
    ref: str = Field(pattern=REF)
    title: str = Field(min_length=1, max_length=120)
    task_input: str = Field(min_length=1, max_length=8000)
    role_prompt: str | None = Field(default=None, min_length=1, max_length=20000)
    inputs: list[RecipeInput] | None = Field(default=None, max_length=50)


class ReplaceAgentGroup(RecipeModel):
    op: Literal["replace_agent_group"]
    source_refs: list[str] = Field(min_length=1, max_length=8)
    replacements: list[AgentReplacement] = Field(min_length=1, max_length=8)


class SetDutyBindings(RecipeModel):
    op: Literal["set_duty_bindings"]
    bindings: BooleanDutyBindings


class DeclareReadErrorStops(RecipeModel):
    op: Literal["declare_read_error_stops"]
    node_refs: list[str] = Field(min_length=1, max_length=MAX_RECIPE_NODES)


JointOperation = Annotated[Union[UpdateRecipeNode, ReplaceRecipeFlow, SetRecipeFinalOutput, ReplaceAgentGroup,
                                 SetDutyBindings, DeclareReadErrorStops], Field(discriminator="op")]


class JointRepairPayload(RecipeModel):
    protocol: Literal["plan_recipe_repair_v1"]
    base_checksum: str = Field(pattern=r"^[a-f0-9]{64}$")
    decision: Literal["repair", "needs_clarification", "manual_required"] = "repair"
    alternatives: list[GenerationDependencyAlternative] = Field(default_factory=list, max_length=8)
    operations: list[JointOperation] = Field(default_factory=list, max_length=MAX_RECIPE_EDITS)


class DraftJointRepairPayload(RecipeModel):
    protocol: Literal["plan_recipe_draft_repair_v1"]
    base_checksum: str = Field(pattern=r"^[a-f0-9]{64}$")
    decision: Literal["repair", "needs_clarification", "manual_required"] = "repair"
    alternatives: list[GenerationDependencyAlternative] = Field(default_factory=list, max_length=8)
    recipe: GenerationRecipeV1 | None


def _repair_binding(plan, recipe_checksum, request, snapshot, target):
    return {
        "plan_checksum": canonical_checksum(plan.model_dump(mode="json")),
        "recipe_checksum": recipe_checksum,
        "request_checksum": canonical_checksum(request.model_dump(mode="json")),
        "scope_checksum": canonical_checksum(request.scope.model_dump(mode="json")),
        "capability_checksum": canonical_checksum(snapshot.model_dump(mode="json", exclude={"generated_at"})),
        "target_checksum": canonical_checksum(target.model_dump(mode="json") if target is not None else None),
    }


def draft_joint_contract(plan, raw_recipe, request, snapshot, *, target):
    binding = _repair_binding(plan, canonical_checksum(raw_recipe), request, snapshot, target)
    return {"protocol": DRAFT_JOINT_REPAIR_PROTOCOL, "base_checksum": canonical_checksum(binding),
            "binding": binding, "path_proof_status": "blocked", "max_agents": request.max_agents,
            "max_bytes": MAX_RECIPE_EDIT_BYTES, "requires_full_revalidation": True,
            "task_identity": {"declared_task_ids": [t.task_id for t in plan.tasks],
                "direct_predecessors": {t.task_id: list(t.depends_on) for t in plan.tasks},
                "dependency_relations": task_dependency_projection(plan)},
            "rule": "仅用于尚无可编译原图的生成修正，不可用于修改已解析原图或人工草稿；原任务身份、依赖集合、结果要求与授权不变。"}


def _project_alternatives(schema, plan):
    alternative = schema["$defs"]["GenerationDependencyAlternative"]
    fields = DEPENDENCY_PLANNING_CONTRACT["fields"]
    known = {task.task_id for task in plan.tasks}
    owners = {task.task_id: sorted(set(task.depends_on) & known - {task.task_id}) for task in plan.tasks}
    owners = {owner: deps for owner, deps in owners.items() if len(deps) >= 2}
    alternative["properties"]["task_id"].update(description=fields["alternative_owner"])
    alternative["properties"]["dependencies"].update(description=fields["alternative_dependencies"], uniqueItems=True)
    if owners:
        alternative["properties"]["task_id"]["enum"] = sorted(owners)
        alternative["allOf"] = [
            {"if": {"properties": {"task_id": {"const": owner}}, "required": ["task_id"]},
             "then": {"properties": {"dependencies": {"items": {"enum": deps}}}}}
            for owner, deps in sorted(owners.items())]
    else:
        schema["properties"]["alternatives"]["maxItems"] = 0


def draft_joint_schema(plan, raw_recipe, request, snapshot, *, target):
    schema = DraftJointRepairPayload.model_json_schema()
    recipe = recipe_schema(request, snapshot, plan=plan)
    if "duty_bindings" not in recipe["properties"]:
        schema["$defs"].pop("BooleanDutyBindings", None)
    schema["$defs"].update(recipe["$defs"])
    schema["$defs"]["GenerationRecipeV1"] = {key: value for key, value in recipe.items() if key != "$defs"}
    schema["properties"]["base_checksum"] = {"const": draft_joint_contract(
        plan, raw_recipe, request, snapshot, target=target)["base_checksum"]}
    _project_alternatives(schema, plan)
    schema["allOf"] = [{"if": {"properties": {"decision": {"enum": ["needs_clarification", "manual_required"]}},
                               "required": ["decision"]},
                         "then": {"properties": {"recipe": {"type": "null"}, "alternatives": {"maxItems": 0}}},
                         "else": {"properties": {"recipe": {"$ref": "#/$defs/GenerationRecipeV1"}}}}]
    return compact_generation_schema(schema)


def apply_draft_joint_repair(plan, raw_recipe, payload, request, snapshot, *, target):
    """Prepare only; the caller atomically accepts the pair after full compilation."""
    _bounded_payload(payload)
    if len(json.dumps(payload, ensure_ascii=False, allow_nan=False).encode()) > MAX_RECIPE_EDIT_BYTES:
        raise JointRepairError("JOINT_REPAIR_TOO_LARGE")
    patch = DraftJointRepairPayload.model_validate(payload)
    contract = draft_joint_contract(plan, raw_recipe, request, snapshot, target=target)
    if patch.base_checksum != contract["base_checksum"]:
        raise JointRepairError("JOINT_REPAIR_BASE_CHANGED")
    receipt = {"protocol": DRAFT_JOINT_REPAIR_PROTOCOL, "base_checksum": contract["base_checksum"],
               "before": contract["binding"], "status": patch.decision}
    if patch.decision != "repair":
        if patch.recipe is not None or patch.alternatives:
            raise JointRepairError("JOINT_REPAIR_DECISION_CONFLICT")
        return plan.model_copy(deep=True), None, receipt
    if patch.recipe is None:
        raise JointRepairError("JOINT_REPAIR_RECIPE_REQUIRED")
    raw = patch.recipe.model_dump(mode="json")
    validate_recipe_generation_contract(raw, request, snapshot, plan=plan)
    semantics = plan.generation_semantics or GenerationTaskSemantics(version=1)
    updated = MetaPlannerTaskPlan.model_validate({**plan.model_dump(mode="json"),
        "generation_semantics": semantics.model_copy(update={"alternatives": patch.alternatives}).model_dump(mode="json")})
    receipt.update(status="prepared", after={"plan_checksum": canonical_checksum(updated.model_dump(mode="json")),
                   "recipe_checksum": canonical_checksum(raw)}, patch_checksum=canonical_checksum(payload))
    return updated, parse_recipe_syntax(raw), receipt


def _implicit_continuation_view(recipe, allowed_kinds):
    """Comparison only: retain the exact order beneath one invalid success wrapper."""
    bound = {binding.target_ref for binding in [*recipe.resources, *recipe.middleware]}
    agents = set(cloneable_agents(recipe))
    eligible = set()
    for node in recipe.nodes:
        adapter = get_planner_node_adapter(node.kind)
        contract = workflow_node_contract_registry.get(node.kind)
        if (node.kind not in allowed_kinds or adapter is None or contract is None
                or adapter.resource_kind or node.resource_ref is not None or node.ref in bound):
            continue
        policy = contract.execution
        pure = policy.side_effect == "none" and policy.deterministic and not policy.external_io and not policy.can_wait
        if (pure or node.ref in agents) and recipe_control_shape(semantic_outcomes(node))["mode"] == "sequence":
            eligible.add(node.ref)
    witnesses = []

    def visit(items, path, depth=0):
        if depth > MAX_FLOW_DEPTH:
            raise JointRepairError("JOINT_REPAIR_FLOW_UNPROVEN")
        result = []
        for index, item in enumerate(items):
            value = deepcopy(item)
            location = [*path, index]
            if value["type"] == "parallel":
                value["paths"] = [visit(parts, [*location, "paths", n], depth + 1)
                                  for n, parts in enumerate(value["paths"])]
            elif value["type"] == "node":
                branches = value["branches"]
                if (value["node_ref"] in eligible and len(branches) == 1
                        and branches[0]["outcome_ref"] == "success"):
                    witnesses.append({"node_ref": value["node_ref"], "outcome_ref": "success",
                                      "location": [*location, "branches"], "step_count": len(branches[0]["steps"])})
                    value["branches"] = []
                    result.append(value)
                    result.extend(visit(branches[0]["steps"], [*location, "branches", 0, "steps"], depth + 1))
                    continue
                for n, branch in enumerate(branches):
                    branch["steps"] = visit(branch["steps"], [*location, "branches", n, "steps"], depth + 1)
            result.append(value)
        return result

    return visit(recipe.model_dump(mode="json")["control_flow"], ["control_flow"]), witnesses


def _common_suffix_view(recipe, eligible, *, flow=None):
    """Comparison-only factoring of flat, complete, resource-free router arms."""
    nodes = {node.ref: node for node in recipe.nodes}
    witnesses = []

    def visit(steps, depth=0):
        result = []
        for item in steps:
            value = deepcopy(item)
            suffix = []
            if depth < 8 and value['type'] == 'parallel':
                value['paths'] = [visit(path, depth + 1) for path in value['paths']]
            elif depth < 8 and value['type'] == 'node':
                branches = value['branches']
                node = nodes.get(value['node_ref'])
                outcomes = [branch['outcome_ref'] for branch in branches]
                flat_agents = all(part['type'] == 'node' and not part['branches']
                                  and part['node_ref'] in eligible
                                  for branch in branches for part in branch['steps'])
                if (node is not None and node.kind in {'condition', 'multi_route'} and len(branches) >= 2
                        and len(set(outcomes)) == len(outcomes)
                        and set(outcomes) == set(semantic_outcomes(node)) and flat_agents):
                    while all(branch['steps'] for branch in branches):
                        last = branches[0]['steps'][-1]
                        if not all(branch['steps'][-1] == last for branch in branches[1:]):
                            break
                        suffix.insert(0, deepcopy(last))
                        for branch in branches:
                            branch['steps'].pop()
                    if suffix:
                        witnesses.append({'router_ref': node.ref, 'node_refs': [part['node_ref'] for part in suffix]})
                else:
                    for branch in branches:
                        branch['steps'] = visit(branch['steps'], depth + 1)
            result.extend([value, *suffix])
        return result

    return visit(recipe.model_dump(mode='json')['control_flow'] if flow is None else flow), witnesses


def joint_task_binding_block(
    plan: MetaPlannerTaskPlan, recipe: GenerationRecipeV1, checks: list[dict[str, Any]],
) -> dict[str, Any] | None:
    if not any(check["id"] == "task_coverage" and check["status"] == "failed" for check in checks):
        return None
    # Replacement nodes inherit a union of source bindings; no joint edit can introduce a new task ID.
    carried = {task_id for node in recipe.nodes for task_id in node.task_ids}
    missing = {task.task_id for task in plan.tasks} - carried
    if not missing:
        return None
    return {"status": "manual_required", "protocol": JOINT_REPAIR_PROTOCOL, "completion_started": False,
            "reason_code": "JOINT_REPAIR_TASK_BINDING_UNAVAILABLE", "missing_task_count": len(missing),
            "missing_task_ids": _refs(missing)}


def joint_repair_contract(plan, recipe, request, snapshot, *, target):
    from .recipe_preflight import recipe_repair_feedback

    binding = _repair_binding(plan, canonical_checksum(recipe.model_dump(mode="json")), request, snapshot, target)
    replaceable = cloneable_agents(recipe)
    bound = {binding.target_ref for binding in [*recipe.resources, *recipe.middleware]}
    kinds = generation_node_kinds(request, snapshot)
    selectable = []
    choice_groups = getattr(plan.generation_semantics, "independent_choices", None)
    if choice_groups and "variable_aggregator" in kinds:
        groups = [{g.cases[0].task_id, g.default_task_id} for g in choice_groups]
        agents = {n.ref: n.task_ids[0] for n in recipe.nodes if n.kind == "workflow_agent" and len(n.task_ids) == 1}
        for node in recipe.nodes:
            if (node.kind != "variable_aggregator" or node.resource_ref or node.ref in bound or node.task_ids
                or set(node.config) != {"output_fields"} or not node.inputs or len(node.inputs) != 2):
                continue
            refs = {b.source_ref for b in node.inputs if b.port == "values" and b.source_port == "result"}
            if len(refs) == 2 and refs <= agents.keys() and {agents[r] for r in refs} in groups:
                selectable.append(node.ref)
    rejoin_sources = sorted(node.ref for node in recipe.nodes
        if node.kind in {"condition", "multi_route"} and node.kind in kinds
        and not node.task_ids and node.resource_ref is None and node.ref not in bound)
    flow, continuations = _implicit_continuation_view(recipe, kinds)
    _, suffixes = _common_suffix_view(recipe, set(replaceable), flow=flow)
    coverage = recipe_repair_feedback(recipe, {}, [], [], {}, {})["control_coverage"]
    unknown = coverage["unknown_node_refs"]
    leaves = coverage.get("sole_read_error_leaf_refs", [])
    count = coverage.get("unknown_node_count", 0)
    can_declare = (count > 0 and len(leaves) == count and "terminate_error" in kinds
                   and not set(leaves).intersection(t.task_id for t in plan.tasks)
                   and len(recipe.nodes) + count <= MAX_RECIPE_NODES)
    if can_declare:
        grants = {"data_table_query": request.scope.data_table_ids, "knowledge_retrieval": request.scope.knowledge_base_ids}
        can_declare = all(n.kind in kinds and n.resource_ref and n.resource_ref.resource_id in grants[n.kind]
                          for n in recipe.nodes if n.kind in grants)
    return {"protocol": JOINT_REPAIR_PROTOCOL, "base_checksum": canonical_checksum(binding), "binding": binding,
            "replaceable_agent_refs": replaceable, "max_agents": request.max_agents,
            "max_operations": MAX_RECIPE_EDITS, "max_bytes": MAX_RECIPE_EDIT_BYTES,
            "task_identity": {"declared_task_ids": [task.task_id for task in plan.tasks],
                "direct_predecessors": {task.task_id: list(task.depends_on) for task in plan.tasks},
                "node_task_bindings": {node.ref: list(node.task_ids) for node in recipe.nodes if node.kind == "workflow_agent"},
                "dependency_relations": task_dependency_projection(plan),
                "replacement_rule": "source_refs 和替换 ref 属于 node_ref；新实现继承原 task_ids，不能把新节点名写成任务依赖。任务 ID、直接前置、结果要求和分支条件固定。"},
            "control_flow_repair": {"authority": "structural_equivalence_only", "common_suffixes": suffixes,
                **({"selectable_pack_refs": sorted(selectable)} if choice_groups else {}),
                "implicit_continuations": continuations,
                **({"rejoin": {**rejoin_contract(), "source_router_refs": rejoin_sources}} if allows_recipe_rejoin(plan) else {}),
                "uneditable_unknown_node_refs": [] if can_declare else unknown,
                **({"declarable_read_error_refs": leaves} if can_declare else {}),
                **({"unknown_nodes_require_manual": True} if count and not can_declare else {}),
                "automatic_rewrite": False, "requires_full_revalidation": True,
                "rule": "公共后缀外提仅允许将完整路由各出口中相同的无资源 Agent 顺序后缀移至原路由之后；该后缀不能同时参与成组替换。"
                        "implicit_continuations 只允许把所列普通节点的单一 success 包裹改为原节点后紧接原 steps 的同层顺序；"
                        "其他出口、终态、资源或写节点不适用，节点配置与真实业务分支仍固定。比较视图不会改写候选，必须显式修正并完整重验。"
                        "不删除路由、不改条件或任务语义，不移动不同支路职责、并行或副作用节点。全部重复引用须消除，输入可达与业务分支仍需完整证明。"}}


def joint_repair_schema(plan, recipe, request, snapshot, *, target):
    schema = JointRepairPayload.model_json_schema()
    old_schema = recipe_edit_schema(recipe, request, snapshot)
    definitions = schema["$defs"]
    definitions.update({key: value for key, value in old_schema["$defs"].items() if key != "CloneRecipeAgent"})
    contract = joint_repair_contract(plan, recipe, request, snapshot, target=target)
    router_refs = contract["control_flow_repair"].get("rejoin", {}).get("source_router_refs", [])
    if not allows_duty_bindings(plan, request, generation_node_kinds(request, snapshot)):
        items = schema["properties"]["operations"]["items"]
        ref = items["discriminator"]["mapping"].pop("set_duty_bindings")
        items["oneOf"].remove({"$ref": ref})
        del definitions["SetDutyBindings"], definitions["BooleanDutyBindings"]
    else:
        schema.setdefault("allOf", []).append({"if": {"properties": {
            "decision": {"enum": ["manual_required", "needs_clarification"]}}, "required": ["decision"]},
            "then": {"properties": {"operations": {"maxItems": 0}, "alternatives": {"maxItems": 0}}}})
    if router_refs:
        definitions["FlowRejoin"]["properties"]["router_ref"]["enum"] = router_refs
    else:
        definitions["FlowRejoin"] = False
    schema["properties"]["base_checksum"] = {"const": contract["base_checksum"]}
    refs = contract["replaceable_agent_refs"]
    for name in ("ReplaceAgentGroup", "AgentReplacement"):
        definitions[name]["properties"]["source_refs"]["items"] = {"enum": refs} if refs else False
    _project_alternatives(schema, plan)
    project_recipe_flow_schema(schema, definitions["ReplaceRecipeFlow"]["properties"]["control_flow"],
                               allow_rejoin=allows_recipe_rejoin(plan))
    control = contract["control_flow_repair"]
    leaves = control.get("declarable_read_error_refs")
    items = schema["properties"]["operations"]["items"]
    if leaves:
        definitions["DeclareReadErrorStops"]["properties"]["node_refs"].update(
            items={"enum": leaves}, minItems=len(leaves), maxItems=len(leaves), uniqueItems=True)
        schema.setdefault("allOf", []).append({
            "if": {"properties": {"decision": {"const": "repair"}}},
            "then": {"required": ["operations"], "properties": {"operations": {
                "contains": {"$ref": "#/$defs/DeclareReadErrorStops"}, "minContains": 1, "maxContains": 1}}},
            "else": {"properties": {"operations": {"maxItems": 0}, "alternatives": {"maxItems": 0}}}})
    else:
        ref = items["discriminator"]["mapping"].pop("declare_read_error_stops")
        items["oneOf"].remove({"$ref": ref})
        del definitions["DeclareReadErrorStops"]
    if control.get("unknown_nodes_require_manual"):
        schema["properties"]["decision"] = {"const": "manual_required"}
        schema["required"] = [*schema["required"], "decision"]
        for field in ("alternatives", "operations"):
            schema["properties"][field]["maxItems"] = 0
    # Reuse Adapter-projected config schemas; the merge additionally freezes business configuration.
    return compact_generation_schema(schema)


def _protected_flow(steps, ignored, rejoins=frozenset()):
    result = []
    for item in steps:
        value = deepcopy(item)
        if value["type"] == "parallel":
            value["paths"] = [_protected_flow(path, ignored, rejoins) for path in value["paths"]]
        else:
            if value["node_ref"] in rejoins:
                if any(_protected_flow(branch["steps"], ignored) for branch in value["branches"]):
                    raise JointRepairError("JOINT_REPAIR_BUSINESS_FLOW_CHANGED")
                continue
            if value["node_ref"] in ignored:
                if value["branches"]:
                    raise JointRepairError("JOINT_REPAIR_FLOW_UNPROVEN")
                continue
            for branch in value["branches"]:
                branch["steps"] = _protected_flow(branch["steps"], ignored, rejoins)
            value["branches"].sort(key=lambda branch: branch["outcome_ref"])
        result.append(value)
    return result


def _placements(steps):
    """Structural edit guard only, not execution paths or a second control graph."""
    result, parallel_count = {}, 0

    def visit(items, context):
        nonlocal parallel_count
        for item in items:
            if item["type"] == "parallel":
                parallel = f"parallel:{parallel_count}"
                parallel_count += 1
                for index, path in enumerate(item["paths"]):
                    visit(path, context | {(parallel, str(index))})
                continue
            ref = item["node_ref"]
            if ref in result:
                raise JointRepairError("JOINT_REPAIR_FLOW_UNPROVEN")
            result[ref] = context
            for branch in sorted(item["branches"], key=lambda branch: branch["outcome_ref"]):
                visit(branch["steps"], context | {(f"branch:{ref}", branch["outcome_ref"])})

    visit(steps, set())
    return result


def apply_joint_repair(plan, recipe, payload, request, snapshot, *, target):
    """Prepare copies only. The service accepts them only after full revalidation."""
    _bounded_payload(payload)
    if len(json.dumps(payload, ensure_ascii=False, allow_nan=False).encode()) > MAX_RECIPE_EDIT_BYTES:
        raise JointRepairError("JOINT_REPAIR_TOO_LARGE")
    patch = JointRepairPayload.model_validate(payload)
    contract = joint_repair_contract(plan, recipe, request, snapshot, target=target)
    if patch.base_checksum != contract["base_checksum"]:
        raise JointRepairError("JOINT_REPAIR_BASE_CHANGED")
    control = contract["control_flow_repair"]
    if control.get("unknown_nodes_require_manual") and patch.decision != "manual_required":
        raise JointRepairError("JOINT_REPAIR_FLOW_UNPROVEN")
    if patch.decision != "repair":
        if patch.operations or patch.alternatives:
            raise JointRepairError("JOINT_REPAIR_DECISION_CONFLICT")
        return plan.model_copy(deep=True), recipe.model_copy(deep=True), {
            "protocol": JOINT_REPAIR_PROTOCOL, "status": patch.decision, "base_checksum": contract["base_checksum"],
        }
    # Task identities are fixed; validate this independent layer before graph edits
    # can mask it with a later structural failure. Nothing is persisted here.
    plan_payload = plan.model_dump(mode="json")
    semantics = plan.generation_semantics or GenerationTaskSemantics(version=1)
    alternatives = patch.alternatives
    if "alternatives" not in patch.model_fields_set and any(isinstance(op, SetDutyBindings) for op in patch.operations):
        alternatives = semantics.alternatives
    plan_payload["generation_semantics"] = semantics.model_copy(update={"alternatives": alternatives}).model_dump(mode="json")
    updated_plan = MetaPlannerTaskPlan.model_validate(plan_payload)
    leaves = control.get("declarable_read_error_refs", [])
    declarations = [op for op in patch.operations if isinstance(op, DeclareReadErrorStops)]
    if (len(declarations) != int(bool(leaves))
            or declarations and sorted(declarations[0].node_refs) != leaves):
        raise JointRepairError("JOINT_REPAIR_FLOW_UNPROVEN")
    original = recipe.model_dump(mode="json")
    originals = {node.ref: node for node in recipe.nodes}
    if len(originals) != len(recipe.nodes):
        raise JointRepairError("JOINT_REPAIR_DUPLICATE_REF")
    groups = [op for op in patch.operations if isinstance(op, ReplaceAgentGroup)]
    removed, replacement_refs = set(), set()
    replacements, mapping, inherited_placements = [], [], []
    for group in groups:
        sources = set(group.source_refs)
        if len(sources) != len(group.source_refs) or sources & removed or not sources <= set(contract["replaceable_agent_refs"]):
            raise JointRepairError("JOINT_REPAIR_GROUP_INVALID")
        used = set()
        for replacement in group.replacements:
            inherited = set(replacement.source_refs)
            if (len(inherited) != len(replacement.source_refs) or not inherited <= sources
                    or replacement.ref == "input" or replacement.ref in replacement_refs
                    or replacement.ref in originals and replacement.ref not in sources):
                raise JointRepairError("JOINT_REPAIR_MAPPING_INVALID")
            source_nodes = [originals[ref] for ref in sorted(inherited)]
            identity = lambda node: {key: value for key, value in node.config.items() if key not in {"role_prompt", "task_input"}}
            if any(identity(node) != identity(source_nodes[0]) for node in source_nodes[1:]):
                raise JointRepairError("JOINT_REPAIR_IDENTITY_CHANGED")
            node = source_nodes[0].model_dump(mode="json")
            node.update(ref=replacement.ref, title=replacement.title,
                        task_ids=sorted({task for source in source_nodes for task in source.task_ids}),
                        inputs=None if replacement.inputs is None else [item.model_dump(mode="json") for item in replacement.inputs])
            node["config"]["task_input"] = replacement.task_input
            if replacement.role_prompt is not None:
                node["config"]["role_prompt"] = replacement.role_prompt
            replacements.append(node)
            inherited_placements.append((inherited, replacement.ref))
            replacement_refs.add(replacement.ref)
            used.update(inherited)
            mapping.append({"source_refs_checksum": canonical_checksum(sorted(inherited)),
                            "target_ref_checksum": canonical_checksum(replacement.ref),
                            "task_ids_checksum": canonical_checksum(node["task_ids"])})
        if used != sources:
            raise JointRepairError("JOINT_REPAIR_RESPONSIBILITY_OMITTED")
        removed.update(sources)
    ordinary = []
    duty_edit = None
    for op in patch.operations:
        if isinstance(op, DeclareReadErrorStops):
            continue
        if isinstance(op, SetDutyBindings):
            if duty_edit is not None:
                raise JointRepairError("JOINT_REPAIR_OVERLAPPING_EDIT")
            if not allows_duty_bindings(plan, request, generation_node_kinds(request, snapshot)):
                raise JointRepairError("JOINT_REPAIR_BUSINESS_CONFIG_CHANGED")
            duty_edit = op
            continue
        if isinstance(op, ReplaceAgentGroup):
            continue
        if isinstance(op, UpdateRecipeNode):
            if op.node_ref in removed:
                raise JointRepairError("JOINT_REPAIR_OVERLAPPING_EDIT")
            node = originals.get(op.node_ref)
            if node is not None and node.kind in {"condition", "multi_route"} and "inputs" in op.model_fields_set:
                inputs = None if op.inputs is None else [item.model_dump(mode="json") for item in op.inputs]
                if inputs != node.model_dump(mode="json")["inputs"]:
                    raise JointRepairError("JOINT_REPAIR_BUSINESS_INPUT_CHANGED")
            if op.config is not None and node is not None:
                protected = lambda config: {key: value for key, value in config.items()
                                            if node.kind != "workflow_agent" or key not in {"role_prompt", "task_input"}}
                select_fixed_pair = (node.ref in contract["control_flow_repair"].get("selectable_pack_refs", ())
                    and op.model_fields_set <= {"op", "node_ref", "config"}
                    and sum(isinstance(item, UpdateRecipeNode) and item.node_ref == node.ref for item in patch.operations) == 1
                    and op.config == {**node.config, "selection_policy": "exactly_one_arrived"})
                if protected(op.config) != protected(node.config) and not select_fixed_pair:
                    raise JointRepairError("JOINT_REPAIR_BUSINESS_CONFIG_CHANGED")
        ordinary.append(op.model_dump(mode="json", exclude_unset=True))
    # Merge Agent replacements before expanding the shared syntax so the helper
    # sees exactly the same complete Recipe as first-pass generation.
    flow_edits = [op for op in ordinary if op["op"] == "replace_control_flow"]
    final_edits = [op for op in ordinary if op["op"] == "set_final_output"]
    merged = merge_recipe_edits(recipe, {"operations": [op for op in ordinary
        if op["op"] not in {"replace_control_flow", "set_final_output"}]}, request, snapshot)
    if len(flow_edits) > 1 or len(final_edits) > 1:
        raise JointRepairError("JOINT_REPAIR_OVERLAPPING_EDIT")
    result = merged.model_dump(mode="json")
    if duty_edit is not None:
        result["duty_bindings"] = duty_edit.bindings.model_dump()
    by_ref = {node["ref"]: node for node in replacements}
    # A same-ref replacement must not manufacture a change by reordering nodes.
    result["nodes"] = [by_ref.get(node["ref"], node) for node in result["nodes"]
                       if node["ref"] not in removed or node["ref"] in by_ref]
    result["nodes"].extend(node for node in replacements if node["ref"] not in originals)
    if replacement_refs.intersection(leaves):
        raise JointRepairError("JOINT_REPAIR_DUPLICATE_REF")
    result["nodes"].extend({"ref": ref, "kind": "terminate_error", "title": "读取失败",
                            "task_ids": [], "inputs": [], "config": {"error_code": "READ_FAILED", "message": "读取失败。"}}
                           for ref in leaves)
    for op in [*flow_edits, *final_edits]:
        field = "control_flow" if op["op"] == "replace_control_flow" else "final_output"
        result[field] = op[field]
    expanded, rejoins = expand_recipe_rejoins(GenerationRecipeV1.model_validate(result))
    result = expanded.model_dump(mode="json")
    for join in rejoins:
        if (not allows_recipe_rejoin(plan) or join["router_ref"] not in originals
                or not set(join["target_refs"]) <= replacement_refs):
            raise JointRepairError("JOINT_REPAIR_BUSINESS_FLOW_CHANGED")
    after = {"plan_checksum": canonical_checksum(updated_plan.model_dump(mode="json")), "recipe_checksum": canonical_checksum(result)}
    if all(after[key] == contract["binding"][key] for key in after):
        raise JointRepairError("JOINT_REPAIR_UNCHANGED")
    flow, _ = _implicit_continuation_view(recipe, generation_node_kinds(request, snapshot))
    comparison, _ = _common_suffix_view(recipe, set(contract['replaceable_agent_refs']) - removed, flow=flow)
    # Never rewrite the proposed Recipe: it must already have unique occurrences.
    before_places, after_places = _placements(comparison), _placements(result["control_flow"])
    if _protected_flow(comparison, removed) != _protected_flow(result["control_flow"], replacement_refs,
                                                              {join["derived_ref"] for join in rejoins}):
        raise JointRepairError("JOINT_REPAIR_BUSINESS_FLOW_CHANGED")
    for inherited, ref in inherited_placements:
        if ref not in after_places or any(source not in before_places or not before_places[source] <= after_places[ref] for source in inherited):
            raise JointRepairError("JOINT_REPAIR_BRANCH_CHANGED")
    updated_recipe = parse_generation_recipe(result)
    validate_recipe_generation_contract(result, request, snapshot, plan=updated_plan)
    if isinstance(updated_plan.generation_semantics, GenerationResultSemantics):
        reads = required_goal_results(request.goal)
        if reads:
            _, slots = check_goal_results(reads, updated_plan, updated_plan.generation_semantics.result_inputs)
            if not retained_slot_evidence(recipe.nodes, updated_recipe.nodes,
                                          {ref: old for old, ref in inherited_placements}, slots):
                raise JointRepairError("JOINT_REPAIR_REPORT_SLOT_DROPPED")
    if sum(node.kind == "workflow_agent" for node in updated_recipe.nodes) > request.max_agents:
        raise JointRepairError("JOINT_REPAIR_AGENT_LIMIT")
    receipt = {"protocol": JOINT_REPAIR_PROTOCOL, "status": "prepared", "base_checksum": contract["base_checksum"],
               "before": contract["binding"], "after": after, "operation_count": len(patch.operations),
               "patch_checksum": canonical_checksum(payload), "responsibility_mapping": mapping}
    if rejoins:
        receipt["deterministic_rejoins"] = [{"version": 1, "predicate_checksum": join["predicate_checksum"],
            "source_ref_checksum": canonical_checksum(join["router_ref"]),
            "derived_ref_checksum": canonical_checksum(join["derived_ref"]),
            "target_refs_checksum": canonical_checksum(sorted(join["target_refs"])),
            "requires_full_revalidation": True} for join in rejoins]
    return updated_plan, updated_recipe, receipt


def task_semantic_proof(plan, intent, control_report, ancestors, *, goal=None):
    """Check declared responsibilities and data against the existing bounded control scenarios."""
    if not getattr(plan.generation_semantics, "independent_choices", None) and any(
        n.kind == "variable_aggregator" and n.config.get("selection_policy") for n in intent.nodes
    ):
        return ["TASK_CHOICE_PRODUCT：选择合流缺少固定的独立判断计划。"], {"status": "failed", "issue_codes": ["TASK_CHOICE_PRODUCT"]}
    if plan.generation_semantics is None:
        return [], None
    if control_report is None or not control_report.get("scenarios") or any(item["status"] != "passed" for item in control_report["proof_checks"]):
        return ["TASK_SEMANTIC_PROOF_BLOCKED：控制路径证明未完成，不能证明任务依赖。"], {
            "status": "blocked", "blocked_by": "control_proof", "scenario_count": 0,
        }
    tasks = {task.task_id: task for task in plan.tasks}
    bindings = {task: {node.ref for node in intent.nodes if node.kind == "workflow_agent" and task in node.task_ids} for task in tasks}
    result_inputs = plan.generation_semantics.result_inputs if isinstance(plan.generation_semantics, GenerationResultSemantics) else {}
    nodes = {n.ref: n for n in intent.nodes}
    sources_of = result_input_witness(nodes) if any(result_inputs.values()) else None
    reads = required_goal_results(goal) if isinstance(plan.generation_semantics, GenerationResultSemantics) and goal else ()
    independent, slots, goal_error = {}, {}, None
    try:
        independent, slots = check_goal_results(reads, plan, result_inputs)
    except GoalResultError as exc:
        goal_error = exc
    checked_groups = 0
    slot_templates = {(task, ref): literal_slot_bindings(nodes[ref].config, {name for name, _, _ in specs})
                      for task, specs in slots.items() for ref in bindings[task]}
    slot_states = []
    slot_owners_seen = set()
    seen_groups = set()
    checked_inputs = unconsumed_inputs = 0
    alternatives = {}
    for group in plan.generation_semantics.alternatives:
        alternatives.setdefault(group.task_id, []).append(set(group.dependencies))
    terminals = set(tasks) - {dep for task in plan.tasks for dep in task.depends_on}
    counterexamples, codes, witnessed = [], set(), set()

    def fail(code, task, scenario, node_ref=None, dependencies=()):
        codes.add(code)
        if len(counterexamples) < 16:
            counterexamples.append({"code": code, "task_id": _ref(task), "node_ref": _ref(node_ref),
                "dependency_ids": _refs(dependencies), "scenario_id": scenario["id"],
                "choices": {ref: outcome for ref, outcome in scenario["choices"].items() if _ref(ref)}})

    for scenario in control_report["scenarios"]:
        reached = set(scenario["reached"])
        for task_id, task in tasks.items():
            groups = alternatives.get(task_id, [])
            optional = set().union(*groups) if groups else set()
            for group_index, group in enumerate(groups):
                present = {dep for dep in group if bindings[dep] & reached}
                if len(present) > 1:
                    fail("TASK_ALTERNATIVES_NOT_EXCLUSIVE", task_id, scenario, dependencies=present)
            for target in bindings[task_id] & reached:
                before = ancestors.get(target, set()) | {target}
                available = {dep for dep in task.depends_on if bindings.get(dep, set()) & reached & before}
                missing = set(task.depends_on) - optional - available
                if missing:
                    fail("TASK_DEPENDENCY_NOT_GUARANTEED", task_id, scenario, target, missing)
                required_results = set(result_inputs.get(task_id, ())) & available
                sources = set()
                if required_results:
                    sources = sources_of(target, scenario, reached)
                    unused = {dep for dep in required_results if not (bindings[dep] & before & sources)}
                    checked_inputs += len(required_results)
                    unconsumed_inputs += len(unused)
                    if unused:
                        fail("TASK_RESULT_NOT_CONSUMED", task_id, scenario, target, unused)
                for index, group in enumerate(independent.get(task_id, ())):
                    checked_groups += 1
                    seen_groups.add((task_id, index))
                    visible = sources & reached & (before - {target})
                    # A workflow_agent has one result port. Carrier nodes and repeated
                    # template references cannot mint another physical producer.
                    options = [set().union(*(bindings[dep] for dep in refs & available)) & visible for refs in group]
                    if not distinguishable_outputs(options):
                        fail("TASK_RESULT_SOURCES_NOT_DISTINCT", task_id, scenario, target, set().union(*group))
                if task_id in slots:
                    slot_owners_seen.add(task_id)
                    def origins(variable):
                        return sources_of(target, scenario, reached, variable=variable) & (before - {target})
                    for state, deps, must_prove in check_path_slots(slots[task_id], slot_templates[task_id, target],
                                                                   bindings, available, origins):
                        slot_states.append(state)
                        if state == "mismatch" or (state == "unverified" and must_prove):
                            fail("TASK_REPORT_SLOT_MISMATCH" if state == "mismatch" else "TASK_REPORT_SLOT_UNPROVEN",
                                 task_id, scenario, target, deps)
                for group_index, group in enumerate(groups):
                    selected = group & available
                    if len(selected) != 1:
                        fail("TASK_ALTERNATIVE_NOT_GUARANTEED", task_id, scenario, target, group)
                    else:
                        witnessed.add((task_id, group_index, next(iter(selected))))
        for source in scenario["success_sources"]:
            if not any(source in bindings[task] for task in terminals):
                fail("TASK_TERMINAL_NOT_DELIVERED", "", scenario, source)
    for task_id, groups in alternatives.items():
        for index, group in enumerate(groups):
            if any((task_id, index, dependency) not in witnessed for dependency in group):
                fail("TASK_ALTERNATIVE_NOT_WITNESSED", task_id, {"id": "unwitnessed", "choices": {}}, dependencies=group)
    for task_id, groups in independent.items():
        for index, group in enumerate(groups):
            if (task_id, index) not in seen_groups:
                fail("TASK_RESULT_SOURCES_NOT_DISTINCT", task_id, {"id": "unwitnessed", "choices": {}}, dependencies=set().union(*group))
    for task_id in slots.keys() - slot_owners_seen:
        slot_states.append("unverified")
        if any(fixed for _, _, fixed in slots[task_id]):
            fail("TASK_REPORT_SLOT_UNPROVEN", task_id, {"id":"unwitnessed","choices":{}})
    messages = {"TASK_DEPENDENCY_NOT_GUARANTEED": "原任务同时依赖未在每条执行路径满足。",
                "TASK_REPORT_SLOT_MISMATCH": "具名报告栏位读取了其他来源。核对该栏变量和实际生产任务；读齐所有产物或只改标题不能修复错位。",
                "TASK_REPORT_SLOT_UNPROVEN": "固定栏位缺少可证明的逐栏来源。用栏名和该路径唯一的实际变量标明对应关系，不按任务顺序猜测。",
                "TASK_RESULT_SOURCES_NOT_DISTINCT": "不能证明该消费路径读取了职责可区分的独立生产节点输出；核对生产任务绑定和实际读取，不能重复计入同一来源。",
                "TASK_RESULT_NOT_CONSUMED": "该路径上消费任务没有通过实际使用的输入读取已声明的前置结果；控制先后不等于数据消费。",
                "TASK_ALTERNATIVES_NOT_EXCLUSIVE": "备选任务在同一场景共同执行，不能声明互斥。",
                "TASK_ALTERNATIVE_NOT_GUARANTEED": "备选组未在目标路径恰好提供一个前置职责。",
                "TASK_ALTERNATIVE_NOT_WITNESSED": "备选职责缺少可验证的目标路径。",
                "TASK_TERMINAL_NOT_DELIVERED": "成功终点未承担原计划的最终交付职责。"}
    issues = [f"{code}：{messages[code]}" for code in sorted(codes)]
    proof = {
        "status": "failed" if codes else "passed", "scenario_count": len(control_report["scenarios"]),
        "proof_scope": "existing_control_scenarios", "counterexamples": counterexamples,
        "semantics_checksum": canonical_checksum(plan.generation_semantics.model_dump(mode="json")),
    }
    if result_inputs:
        declared = sum(map(len, result_inputs.values()))
        proof["result_consumption"] = {
            "status": ("not_applicable" if not declared else "failed" if unconsumed_inputs else
                       "blocked" if codes or not checked_inputs else "passed"),
            "declared_inputs": declared, "checked_path_inputs": checked_inputs, "unconsumed_path_inputs": unconsumed_inputs,
        }
    if isinstance(plan.generation_semantics, GenerationBranchSemantics) and (
        plan.generation_semantics.required_routers or plan.generation_semantics.input_choice or plan.generation_semantics.parsed_boolean
        or plan.generation_semantics.independent_choices
    ):
        branch_issues, branch = prove_business_branches(plan.generation_semantics, intent, control_report, ancestors, goal=goal)
        proof["business_branches"] = branch
        if branch_issues and not issues:
            proof["status"] = branch["status"]
        issues.extend(branch_issues)
    if reads:
        status = "passed"
        if goal_error:
            issues.append(str(goal_error))
            status = "blocked" if goal_error.code == "TASK_GOAL_RESULT_UNPROVEN" else "failed"
            if proof["status"] != "failed":
                proof["status"] = status
        proof["goal_result_coverage"] = {"status": status, "summary_clauses": len(reads)}
        if any(read.slots for read in reads) or any(any(fields.values()) for fields in slot_templates.values()):
            proof["report_slot_binding"] = {
                "status": ("failed" if "mismatch" in slot_states else "unverified"
                           if goal_error or not slot_states or "unverified" in slot_states else "passed"),
                "checked_path_slots": len(slot_states), "proven_path_slots": slot_states.count("proven"),
            }
        if any(read.independent for read in reads):
            proof["independent_result_sources"] = {
                "status": ("blocked" if goal_error else "failed" if "TASK_RESULT_SOURCES_NOT_DISTINCT" in codes
                           else "blocked" if issues else "passed"),
                "checked_path_groups": checked_groups,
            }
    return issues, proof
