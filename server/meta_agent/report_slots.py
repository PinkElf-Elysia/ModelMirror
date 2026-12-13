"""Attribution of literal named assignments, not a judge of generated report prose."""
import re

_FIELD = re.compile(r"\s*(?:[-*]\s+)?([^=：:|；;，,\n]{1,64}?)\s*[=：:]\s*(.*?)\s*")
_VARIABLE = re.compile(r"\{\{\s*([a-zA-Z_][a-zA-Z_0-9]*)\s*\}\}")
_RECIPE_VARIABLE = re.compile(r"\{\{\s*([A-Za-z_][A-Za-z0-9_]*(?:\.[A-Za-z_][A-Za-z0-9_]*)?)\s*\}\}")
_EXAMPLE = re.compile(r"(?:格式)?(?:示例|例如|举例|反例)\s*[:：]")
_ACTUAL = re.compile(r"(?:实际输入|实际数据|实际栏位)\s*[:：]\s*")


def literal_slot_bindings(config, names, *, recipe=False):
    result = {name: [] for name in names}
    for key in ("role_prompt", "task_input"):
        block_example = False
        text = config.get(key)
        if not isinstance(text, str):
            continue
        for line in text.splitlines():
            line = line.strip()
            if _EXAMPLE.fullmatch(line):
                block_example = True
                continue
            if actual := _ACTUAL.match(line):
                line = line[actual.end():]
                block_example = False
            if block_example:
                continue
            for sentence in line.split("。"):
                for cell in re.split(r"[；;，,|]", sentence):
                    if _EXAMPLE.match(cell.lstrip()):
                        break
                    match = _FIELD.fullmatch(cell)
                    if match and match[1].strip() in names:
                        value = (_RECIPE_VARIABLE if recipe else _VARIABLE).fullmatch(match[2])
                        result[match[1].strip()].append(value[1] if value else None)
    return result


def check_path_slots(specs, template, bindings, available, origins):
    for name, deps, fixed in specs:
        expected = set().union(*(bindings[dep] for dep in deps & available))
        competing = set().union(*(bindings[dep] for other_name, other, _ in specs if other_name != name
                                   for dep in other & available))
        states = []
        for variable in template.get(name, ()):
            refs = origins(variable) if variable else set()
            if deps and refs and refs.isdisjoint(expected):
                states.append("mismatch")
            elif len(refs) == 1 and refs <= expected - competing:
                states.append("proven")
            else:
                states.append("unverified")
        yield ("mismatch" if "mismatch" in states else "proven" if states and all(s == "proven" for s in states)
               else "unverified"), deps, fixed or (bool(deps) and any(template.get(name, ())))


def retained_slot_evidence(before_nodes, after_nodes, replacements, slots):
    """Compare only existing, goal-grounded named inputs of the same inherited responsibility."""
    by_ref = {node.ref: node for node in before_nodes}
    for node in after_nodes:
        if node.kind != "workflow_agent":
            continue
        for owner in node.task_ids:
            names = {name for name, deps, _ in slots.get(owner, ()) if deps}
            if not names:
                continue
            prior = set()
            for ref in replacements.get(node.ref, (node.ref,)):
                old = by_ref.get(ref)
                if old and owner in old.task_ids:
                    prior.update(key for key, values in literal_slot_bindings(old.config, names, recipe=True).items()
                                 if any(values))
            if prior and not all(any(values) for values in literal_slot_bindings(node.config, prior, recipe=True).values()):
                return False
    return True
