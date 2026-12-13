"""Compare fixed planning requirements with existing, proven control scenarios."""
from __future__ import annotations

from .control_flow import ControlFlowAnalysisError, _joint_assignments, semantic_outcomes
from .node_adapters import get_planner_node_adapter
from .planning_consistency import _ref as diagnostic_ref
from .schemas import DUTY_SOURCE_PREFIX, GenerationBranchSemantics
from .write_contract import WRITE_KINDS


_MESSAGES = {
    "TASK_BRANCH_ROUTER_MISSING": "计划声明的路由没有在图中实现，Agent 提示不能代替控制路径。",
    "TASK_BRANCH_NO_DISTINCT_WORK": "路由出口没有可区分的交付数据、错误终点或受控写入。",
    "TASK_BRANCH_SOURCE_MISSING": "没有基于原始 user_input 的分流；派生文本不能代替用户指定的来源。",
    "TASK_BRANCH_DOMAIN_UNPROVEN": "现有输入等价类在预算内不能证明此分流，未按少量示例放行。",
    "TASK_BRANCH_INPUT_MISMATCH": "图未区分所要求的字面条件、优先级与默认出口。",
    "TASK_CHOICE_PRODUCT": "同一输入上未证明两个判断的全部四种组合，不能按优先级只选一路。",
    "TASK_BRANCH_ARM_UNWITNESSED": "要求的分支没有可达场景。",
    "TASK_BRANCH_DELIVERY_MISMATCH": "分支没有独有且参与交付的指定职责，或执行了其他出口的职责。",
    "TASK_PARSED_BOOLEAN_BINDING": "须从原始输入经唯一入口的严格 JSON 校验，将整个 value 绑定到必填布尔字段的条件节点；无效输入不能进入业务分支。",
    "TASK_BRANCH_DUTY_SOURCE": "实际参与交付的 Agent 与固定依据不符。按真实布尔值核对 duty_bindings 的两个引用及连线；旧稿另核对依据行。不更改业务条件或任务身份。",
    "TASK_BRANCH_DUTY_SOURCE_UNGROUNDED": "已保存的出口依据不能在当前需求中唯一定位，不应据此验证交付。",
}


def _used_inputs(nodes):
    parents = {}
    agent = get_planner_node_adapter("workflow_agent")
    for n in nodes.values():
        inputs = n.inputs
        if n.kind == "workflow_agent":
            try:
                referenced = agent.referenced_input_variables(agent.config_model.model_validate(n.config))
            except ValueError:
                referenced = set()  # Invalid templates are not evidence of consumption.
            inputs = [b for b in inputs if b.variable in referenced]
        parents[n.ref] = {b.source_ref for b in inputs}
    return parents


def _contributors(parents, scenario, roots):
    reached = set(scenario["reached"])
    pending = list(roots)
    seen = set()
    while pending:
        ref = pending.pop()
        if ref not in seen:
            seen.add(ref)
            pending.extend(parents[ref] & reached)
    return seen


def result_input_witness(nodes):
    """Trace used bindings through value carriers, never through a model's prose or a control edge."""
    parents = _used_inputs(nodes)
    carrier_refs = {ref for ref, n in nodes.items() if n.kind in {"json_serialize", "json_deserialize", "variable_aggregator"}}
    carriers = {ref: parents[ref] if ref in carrier_refs else set() for ref in nodes}

    def sources(target, scenario, reached, *, variable=None):
        roots = parents[target] & reached
        if variable is not None:
            roots = roots & {b.source_ref for b in nodes[target].inputs if b.variable == variable}
        found = _contributors(carriers, scenario, roots) - {target}
        return found if variable is None else found - carrier_refs

    return sources


def _changes_work(router, intent, ancestors, scenarios, contributors):
    outlets = {outcome: set() for outcome in semantic_outcomes(router)}
    for edge in intent.control_edges:
        if edge.source_ref == router.ref:
            outlets[edge.outcome_ref].add(edge.target_ref)
    for outcome, targets in outlets.items():
        others = set().union(*(refs for other, refs in outlets.items() if other != outcome))
        owned = {ref for ref, parents in ancestors.items()
                 if (parents | {ref}) & targets and not (parents | {ref}) & others}
        selected = []
        for s, used in zip(scenarios, contributors):
            taken = s["choices"].get(router.ref)
            if taken == outcome:
                selected.append(used)
            elif taken is not None:
                owned.difference_update(s["reached"])
        # A general routing obligation needs a real effect in at least one context.
        # Explicit per-arm deliveries are checked universally below.
        if any(owned & used for used in selected):
            return True
    return False


def canonical_text_router(choice):
    """One realizable fragment derived from the assertion; no new nodes, refs or edges."""
    rules = [{"operator": case.operator, "value_type": "text", "value": case.text} for case in choice.cases]
    if len(rules) == 1:
        return "condition", {"field": "", **rules[0]}
    return "multi_route", {"routes": [dict(rule, label=f"规则 {i}") for i, rule in enumerate(rules, 1)]}


def _input_arms(choice, direct, nodes, scenarios):
    if not direct:
        return "TASK_BRANCH_SOURCE_MISSING", []
    # An observation in the same input partition, never an executable graph node.
    ref = "proof_choice"
    while ref in nodes:
        ref += "_"
    kind, config = canonical_text_router(choice)
    probe = direct[0].model_copy(update={"ref": ref, "kind": kind, "config": config})
    try:
        assignments = _joint_assignments([*direct, probe], nodes, None)
    except ControlFlowAnalysisError:
        return "TASK_BRANCH_DOMAIN_UNPROVEN", []
    by_outcome = {name: index for index, name in enumerate(semantic_outcomes(probe))}
    arms = []
    for s in scenarios:
        observed = {n.ref: s["choices"][n.ref] for n in direct if n.ref in s["choices"]}
        possible = {by_outcome[a[ref]] for a in assignments if all(a[k] == v for k, v in observed.items())}
        if not possible:
            return "TASK_BRANCH_DOMAIN_UNPROVEN", []
        if len(possible) != 1:
            return "TASK_BRANCH_INPUT_MISMATCH", []
        arms.append(possible.pop())
    if len(set(arms)) != len(by_outcome):
        return "TASK_BRANCH_ARM_UNWITNESSED", []
    return None, arms


def _parsed_boolean_arms(choice, intent, nodes, scenarios):
    # Check the actual adapter config and links, not model-supplied output declarations.
    roots = nodes.keys() - {e.target_ref for e in intent.control_edges if e.source_ref in nodes}
    parser = nodes[next(iter(roots))] if len(roots) == 1 else None
    if not parser or parser.kind != "json_deserialize" or parser.task_ids or [
        (b.port, b.source_ref, b.source_port) for b in parser.inputs] != [("json", "input", "user_input")]:
        return []
    config_model = get_planner_node_adapter(parser.kind).config_model
    try:
        schema = config_model.model_validate(parser.config).expected_schema
        expected = type(schema).model_validate(choice.expected_schema())
    except ValueError:
        return []
    if schema.model_copy(update={"required": tuple(sorted(schema.required))}) != expected:
        return []
    observations = []
    for router in nodes.values():
        cfg = router.config
        if (router.kind != "condition" or router.task_ids or cfg.get("field") != choice.field
            or cfg.get("operator") != "equals" or cfg.get("value_type") != "boolean" or type(cfg.get("value")) is not bool
            or [(b.port, b.source_ref, b.source_port) for b in router.inputs] != [("value", parser.ref, "value")]):
            continue
        outcomes = [s["choices"].get(router.ref) for s in scenarios]
        if set(outcomes) == {"matched", "unmatched"}:
            observations.append((router, [0 if (o == "matched") == cfg["value"] else 1 for o in outcomes]))
    return observations


def prove_business_branches(semantics: GenerationBranchSemantics, intent, control_report, ancestors, *, goal=None):
    scenarios = control_report["scenarios"]
    nodes = {n.ref: n for n in intent.nodes}
    routers = [n for n in intent.nodes if n.kind in {"condition", "multi_route"}]
    parents = _used_inputs(nodes)
    deliveries = [_contributors(parents, s, s["success_sources"]) for s in scenarios]
    contributors = [delivered | _contributors(parents, s, [
        *s["error_sources"], *(ref for ref in s["reached"] if nodes[ref].kind in WRITE_KINDS)])
        for s, delivered in zip(scenarios, deliveries)]
    codes, counterexamples = set(), []
    for kind in semantics.required_routers:
        matching = [n for n in routers if n.kind == kind]
        if not matching:
            codes.add("TASK_BRANCH_ROUTER_MISSING")
        elif not any(_changes_work(n, intent, ancestors, scenarios, contributors) for n in matching):
            codes.add("TASK_BRANCH_NO_DISTINCT_WORK")
    choice = semantics.input_choice
    arm_checks = []
    typed_check = None
    attribution = {}
    if choice:
        direct = [r for r in routers if any((b.port, b.source_ref, b.source_port) == ("value", "input", "user_input")
                                            for b in r.inputs)]
        problem, arms = _input_arms(choice, direct, nodes, scenarios)
        if problem:
            codes.add(problem)
        else:
            arm_checks.append(([*(case.task_id for case in choice.cases), choice.default_task_id], arms, {r.ref for r in direct}))
    lines = []
    if typed := semantics.parsed_boolean:
        if typed.duty_sources:
            if goal and typed.duty_sources.grounded(goal):
                lines = typed.duty_sources.lines()
            else:
                codes.add("TASK_BRANCH_DUTY_SOURCE_UNGROUNDED")
        attribution = {"status": "blocked", "instruction_meaning": "unverified", "runtime_effect": "not_run",
                       "arms": {key: {"status": "blocked", "node_refs": []} for key in ("when_true", "when_false")}}
        observations = _parsed_boolean_arms(typed, intent, nodes, scenarios)
        if len(observations) != 1:
            codes.add("TASK_PARSED_BOOLEAN_BINDING")
        else:
            router, arms = observations[0]
            typed_check = ([typed.true_task_id, typed.false_task_id], arms, {router.ref})
            arm_checks.append(typed_check)
    if groups := semantics.independent_choices:
        direct = [r for r in routers if any((b.port, b.source_ref, b.source_port) == ("value", "input", "user_input")
                                            for b in r.inputs)]
        axes = []
        for group in groups:
            problem, arms = _input_arms(group, direct, nodes, scenarios)
            if problem:
                codes.add(problem)
            else:
                axes.append(arms)
                arm_checks.append(([group.cases[0].task_id, group.default_task_id], arms, {r.ref for r in direct}))
        if len(axes) == 2 and len(set(zip(*axes))) != 4:
            codes.add("TASK_CHOICE_PRODUCT")
    for check in arm_checks:
        targets, arms, direct_refs = check
        reached = [set(s["reached"]) for s in scenarios]
        elsewhere = [set().union(*(refs for refs, a in zip(reached, arms) if a != i)) for i in range(len(targets))]
        choice_tasks = {t for t in targets if t is not None}
        for arm, s, used, visited in zip(arms, scenarios, deliveries, reached):
            task = targets[arm]
            misplaced = any((choice_tasks - {task}).intersection(nodes[n].task_ids) for n in visited)
            if task is None:
                delivered = any(n not in elsewhere[arm] and direct_refs & ancestors[n] for n in s["error_sources"])
            else:
                owners = [n for n in used - elsewhere[arm] if nodes[n].kind == "workflow_agent"
                          and task in nodes[n].task_ids and direct_refs & ancestors[n]]
                delivered = bool(s["success_sources"] and owners)
                if check is typed_check:
                    entry = attribution["arms"][("when_true", "when_false")[arm]]
                    entry["node_refs"] = sorted(set(entry["node_refs"]) | {n for n in owners if diagnostic_ref(n)})
                    state = "unverified"
                    if not delivered or misplaced:
                        state = "path_unproven"
                    elif lines:
                        state = "bound" if all(_bound_duty_line(nodes[n], lines[arm]) for n in owners) else "failed"
                        if state == "failed":
                            codes.add("TASK_BRANCH_DUTY_SOURCE")
                    elif typed.duty_sources:
                        state = "failed"
                    # Each arm must hold in every scenario, not just the last one visited.
                    if entry["status"] != "failed" and (entry["status"] != "path_unproven" or state == "failed"):
                        entry["status"] = state
            if misplaced or not delivered:
                codes.add("TASK_BRANCH_DELIVERY_MISMATCH")
                if len(counterexamples) < 16:
                    counterexamples.append({"arm_index": arm, "scenario_id": s["id"]})
    status = "blocked" if codes == {"TASK_BRANCH_DOMAIN_UNPROVEN"} else "failed" if codes else "passed"
    if typed:
        states = {item["status"] for item in attribution["arms"].values()}
        attribution["status"] = ("failed" if "failed" in states else "blocked" if states & {"blocked", "path_unproven"}
                                 else "bound" if states == {"bound"} else "unverified")
    return [f"{c}：{_MESSAGES[c]}" for c in sorted(codes)], {
        "status": status, "required_routers": semantics.required_routers, "input_choice_declared": choice is not None,
        **({"parsed_boolean_declared": True, "duty_attribution": attribution, "input_validation_coverage":
            {"status": "failed" if "TASK_PARSED_BOOLEAN_BINDING" in codes else "passed",
             "proof": "static_parser_binding", "required_fields": len(semantics.parsed_boolean.required_fields),
             "agent_tasks_credited": 0}} if semantics.parsed_boolean else {}),
        "proof_scope": "declared_static_paths_and_data", "not_evaluated": ["goal_completeness", "agent_output_meaning", "runtime"],
        **({"independent_combinations": len(set(zip(*axes))) if len(axes) == 2 else 0} if groups else {}),
        "issue_codes": sorted(codes), "counterexamples": counterexamples,
    }


def _bound_duty_line(node, expected):
    prompt = node.config.get("role_prompt")
    return isinstance(prompt, str) and [s for s in prompt.splitlines() if s.lstrip().startswith(DUTY_SOURCE_PREFIX)] == [expected]
