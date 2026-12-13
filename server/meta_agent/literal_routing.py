"""Source evidence for generation-side branch decisions; never builds executable predicates."""
from decimal import Decimal
from math import ceil, floor
import re


_QUOTED = r'''"[^"\n]*"|'[^'\n]*'|“[^”\n]*”|‘[^’\n]*’|「[^」\n]*」|\x60[^\x60\n]*\x60'''
_SEPARATOR = re.compile(rf"(?P<quoted>{_QUOTED})|(?P<split>[，,。；;：:\n]|\.(?=\s))")
_VALUE = rf"(?P<value>{_QUOTED}|[\w-]{{1,256}}?)"
_SUBJECT = r"(?:原(?:始)?(?:输入|文本)|输入(?:文本|原文)?|原文|正文)"
_OP = r"(?P<op>包含|含有|含|完全等于|等于)"
_ACTION = r"(?=时|则|先|就|便)"
_RULE = re.compile(rf"(?:否则)?(?:若|如果|当)?{_SUBJECT}\s*{_OP}\s*{_VALUE}{_ACTION}")
_IF = re.compile(rf"(?:若|如果|当){_SUBJECT}\s*{_OP}\s*{_VALUE}")
_INHERITED = re.compile(rf"(?:否则)?(?:若|如果)?{_OP}\s*{_VALUE}{_ACTION}")
_MARK = re.compile(rf"(?:否则)?(?:若|如果)?有{_VALUE}字样")
_LIST = re.compile(r"(?:[\w-]{0,16}按(?:原文|原始输入)(?:分拣|分流|路由)|"
                   r"(?:对|针对)(?:同一|这|该)?(?:段|份|条)?[\w-]{0,16}(?:文本|说明|原文)"
                   r"(?:独立|分别)?(?:作|做|进行)?(?:[一二两三四五六七八\d]项)?(?:选择|分流|判断))")
_EN = re.compile(rf'(?:if|when)\s+(?:the\s+)?(?:raw\s+)?(?:input|text)\s+'
                 rf'(?P<op>contains|equals|is exactly)\s+{_VALUE}(?=\s+then\b|\s*$)', re.I)

# Public question detail only. Do not infer a business conflict from numbers,
# evaluate arbitrary expressions, or copy either the goal or the model's prose.
_COMPARISON = re.compile(
    r"(?:^|[，,。；;\n]|(?:当|若|如果|规定|要求|\b(?:when|if)\b)\s*)\s*"
    r"([A-Za-z_][A-Za-z0-9_]{0,31})\s*"
    r"(>=|<=|≥|≤|>|<)\s*([+-]?[0-9]{1,9}(?:\.[0-9]{1,6})?)"
    r"(?=\s*(?:时|则|就|必须|应|且|或|[,，。;；\n]|then\b|$))")


def priority_overlap(goal: str) -> str | None:
    """Render two simple bounds only after a branch-priority question was chosen."""
    source = re.sub(_QUOTED, "\ufffc", goal)
    if len(re.findall(r"[<>≤≥]", source)) != 2:
        return None
    pairs = _COMPARISON.findall(source)
    if len(pairs) != 2 or pairs[0][0] != pairs[1][0]:
        return None
    lower = [p for p in pairs if p[1] in (">", ">=", "≥")]
    upper = [p for p in pairs if p[1] in ("<", "<=", "≤")]
    if not lower or not upper:
        return None
    field, lo_op, lo = lower[0]
    _, hi_op, hi = upper[0]
    # Without a verified input type, avoid claiming a realizable overlap
    # between adjacent open bounds that contains no integer.
    first = floor(Decimal(lo)) + 1 if lo_op == ">" else ceil(Decimal(lo))
    last = ceil(Decimal(hi)) - 1 if hi_op == "<" else floor(Decimal(hi))
    if first > last:
        return None
    return f"{lo} {'<' if lo_op == '>' else '≤'} {field} {'<' if hi_op == '<' else '≤'} {hi}"


def literal_route_witnesses(goal: str) -> set[tuple[str, str]]:
    """Recognize local explicit comparisons. Never infer a threshold from its label."""
    result = set()
    start = 0
    inherit = in_list = opaque = False
    for token in _SEPARATOR.finditer(goal + "。"):
        if token.lastgroup != "split":
            continue
        clause = goal[start:token.start()].strip()
        start = token.end()
        separator = token["split"]
        match = None
        if not opaque:
            match = (_RULE.match(clause) or (_IF.fullmatch(clause) if separator in "，," else None)
                     or (_INHERITED.match(clause) if inherit or in_list else None) or _EN.match(clause))
            if not match and (mark := _MARK.match(clause)):
                if clause[mark.end():].startswith(("则", "时", "就")) or goal.startswith(("否则", "其余"), start):
                    match = mark
        if match:
            value = match["value"]
            if re.fullmatch(_QUOTED, value):
                value = value[1:-1]
            op = match.groupdict().get("op") or "含"
            if 0 < len(value) <= 256:
                result.add(("equals" if op.lower() in {"完全等于", "等于", "equals", "is exactly"} else "contains", value))
        # An omitted subject is meaningful only within the same explicit routing list.
        inherit = bool(match and separator in "，,")
        if separator in "：:":
            in_list = not opaque and _LIST.fullmatch(clause) is not None
            opaque = opaque or not in_list and clause not in {"分流规则", "路由规则", "规则"}
        elif separator in "。.\n":
            in_list = opaque = False
    return result


def required_choice_product(goal: str, witnesses: set[tuple[str, str]]) -> bool:
    """Only an affirmative grouping requirement, not two mentions of literals alone."""
    if len(witnesses) != 2 or any(op != "contains" for op, _ in witnesses):
        return False
    clauses = re.split(r"[。！？；;，,：:\n]", re.sub(_QUOTED, " ", goal))
    return any(re.fullmatch(r"(?:请|须|必须|要求)?(?:两组各(?:自)?(?:取|选)一项|"
                        r"(?:对同一(?:段|份)?(?:文本|原文|输入))?(?:独立(?:做|作|进行)?两项判断|两项判断(?:相互)?独立))",
                        re.split(r"(?:并|后)?(?:汇总|合成|整理成)", c.strip(), maxsplit=1)[0]) for c in clauses)


def explicit_first_match(goal: str) -> bool:
    return any(re.fullmatch(r"(?:仅|只)?(?:首个|第一个|第一条)(?:条件|规则)?命中(?:即|就)(?:结束|停止)", c.strip())
               for c in re.split(r"[。！？；;，,：:\n]", re.sub(_QUOTED, " ", goal)))


# Only recognize an ordered description used to select between two actions.
# Neither a stray number nor a comparison of another field defines that boundary.
_MEASURE = r"(?P<field>[A-Za-z_\u3400-\u9fff][\w]{0,31}?)(?P<degree>(?:偏|较|过|太)?[高低大小长短多少快慢])"
_ARM = re.compile(rf"(?P<intro>若|如果|当)?{_MEASURE}(?:(?:的(?:就|则)?|时|则|就)(?P<action>.*))?")
_OTHER = re.compile(r"(?:否则|其余|其他|其它|不然)")
_DEFINITION = re.compile(rf"{_MEASURE}(?:定义为|是指|指)\s*(?P=field)?\s*"
                         r"(?P<op>>=|<=|≥|≤|>|<|不低于|不高于|大于等于|小于等于|超过|高于|低于|大于|小于)"
                         r"\s*(?P<limit>[+-]?\d+(?:\.\d+)?)\s*(?P<unit>[%°℃/A-Za-z\u3400-\u9fff]{0,12})")


def missing_ordered_branch_boundary(goal: str) -> bool:
    """A bounded source check, independent of a model's router, plan, or numeric fields."""
    needed, definitions = set(), {}
    for match in re.finditer(r"([^。！？?\n]+)([。！？?\n]|$)", re.sub(_QUOTED, "\ufffc", goal)):
        sentence, end = match.groups()
        literal_values = None
        # A standalone definition, not a value inside an example or an action.
        for declaration in re.split(r"[；;]", sentence):
            if end not in ("?", "？") and (definition := _DEFINITION.fullmatch(declaration.strip())):
                if re.search(r"左右|待定|暂定|或|参考|示例|[吗么]", definition["unit"]):
                    continue
                key = definition["field"], definition["degree"]
                definitions.setdefault(key, set()).add(definition.group("op", "limit", "unit"))
        parts = [s.strip() for s in re.split(r"[，,；;]|(?<=\w)(?=否则)", sentence)]
        for index, part in enumerate(parts):
            arm = _ARM.fullmatch(part)
            if not arm or (arm["action"] is None and not arm["intro"]) or arm["field"].endswith(("为", "等于", "标为", "是")):
                continue
            fallback = index + (1 if arm["action"] else 2)
            if fallback >= len(parts) or not _OTHER.match(parts[fallback]) or literal_route_witnesses(part):
                continue
            # An elided raw-input subject must belong to an explicit list in this sentence.
            if implicit := _INHERITED.match(part):
                if literal_values is None:
                    literal_values = {value for _, value in literal_route_witnesses(sentence)}
                if implicit["value"] in literal_values:
                    continue
            needed.add((arm["field"], arm["degree"]))
    return any(len(definitions.get(key, ())) != 1 for key in needed)
