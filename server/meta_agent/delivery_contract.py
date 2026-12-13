"""Bounded, generation-only evidence about the outer representation of a deliverable."""
from __future__ import annotations

from dataclasses import dataclass
from itertools import combinations, product
import re
from typing import Literal, get_args


FormatRole = Literal["required", "forbidden", "context"]
MAX_SIGNALS = 16


class DeliveryReviewLimit(ValueError):
    """The goal exceeds the review envelope; never attribute this to the Provider."""


_FORMAT = re.compile(r"(?<![a-z0-9_])(?:json|xml|yaml|csv|tsv|html|markdown)(?![a-z0-9_])"
                     r"|自然语言段落|叙述性段落|连贯正文|\bprose\b", re.I)
# Only these *whole* representation families are known disjoint. Different format names
# alone do not establish incompatibility (e.g. JSON and YAML, or a field inside either).
_DISJOINT = {"json", "xml", "prose"}
_SENTENCE = re.compile(r"[^。；;！!？?\n.]+[。；;！!？?\n.]?")
_CLAUSE = re.compile(r"[^，,、：:]+")
_QUOTED = re.compile(r'(?P<fence>\x60{1,3})(?P<code>.*?)(?:(?P=fence)|\Z)|“([^”]*)(?:”|$)|「([^」]*)(?:」|$)|"([^"\n]*)(?:"|(?=\n)|$)', re.S)
_ACTION = r"(?:是|为|用|采用|使用|输出|返回|提交|接受|交付|be|use|return|as)?"
_QUALIFIER = r"\s*(?:(?:一个|一份|任何|纯|完整的?|有效的?|严格的?|a[n]?|valid|pure|complete|only)\s*){0,3}"
_DIRECTIVE = re.compile(r"(?:(?P<no>不得|不能|禁止|不准|不允许|不接受|拒绝|must\s+not|shall\s+not)"
                        r"|(?P<yes>必须|只能|只许|务必|只接受|要求|must|shall))\s*" + _ACTION + _QUALIFIER + "$", re.I)
_WHOLE = re.compile(
    r"(?:(?:最终|整份|整个|同一(?:份|个)?|每份|所有|全部|本次)(?:的)?(?:最终)?"
    r"(?:交付物|交付|正文|结果|输出|文档|文件)|(?:最终)?(?:交付物|成品)|"
    r"(?:the\s+)?(?:final\s+(?:output|deliverable|document|file)|deliverable))", re.I)
_CONTEXT = re.compile(r"输入|入参|示例|样例|举例|字段|中间(?:件|数据|结果)|源文件|待解析|嵌入|嵌套|里面的|其中的|"
                      r"\b(?:input|example|sample|field|intermediate)\b", re.I)
_UNCERTAIN = re.compile(r"如果|假设|是否|除非|若|例如|比如|无需|不必|不要求|不一定|未决定|尚未决定|"
                        r"\b(?:if|unless|whether|example|hypothetical|not required)\b", re.I)
_VIEW_NAME = r"[\u4e00-\u9fffA-Za-z0-9_-]{1,12}?(?:版|端|视图)"
_VIEW = re.compile(r"^(?:给|供|面向)?(?P<view>" + _VIEW_NAME + r")"
                   r"(?=的|必须|不得|不能|只|需|要求|使用|采用|输出|返回|$)"
                   r"|^(?:给|供|面向)(?P<audience>[\u4e00-\u9fffA-Za-z0-9_-]{1,12}?)(?:看时|阅读时|使用时)")
_SHARED = re.compile(r"同一|每[份个种]|所有|各[个份]|全部")
_SEPARATE = re.compile(r"分别(?:展示|呈现|渲染|输出|提交|交付|提供)|(?:两|二|多|不同|独立)(?:个|种|套|份)?(?:版本|视图|展示|呈现)|不同格式(?:展示|呈现|交付)|分版")
_NO = re.compile(r"不得|不能|不准|不许|不允许|不接受|拒绝|禁止|不要|未获准|没有允许")
_ALLOW = re.compile(
    r"(?:本次|最终交付|交付物|我)?(?:明确)?(?:允许|可以|同意|请|要求)\s*"
    r"(?:(?:按|针对|根据)(?:不同)?(?:接收方|受众|读者|对象|用户|使用场景|场景|渠道|用途)|"
    r"(?P<left>" + _VIEW_NAME + r")(?:与|和|及)(?P<right>" + _VIEW_NAME + r"))?"
    r"(?:(?:分别|独立|分开)(?:展示|呈现|输出|交付|提供)|(?:以|用|采用)?不同格式(?:展示|呈现|输出|交付)|"
    r"(?:提供|交付|采用)?(?:两|多)(?:种|个|套|份)(?:展示|视图|版本))")
_IDENTICAL = re.compile(r"(?:正文|字节|表示形式|文本)(?:必须|须|要求)(?:保持)?(?:逐字节?|完全)(?:相同|一致)")
_PRIORITY = re.compile(r"以\s*(?P<form>" + _FORMAT.pattern + r")\s*(?:格式)?为准", re.I)
_CONFLICT_INTRO = re.compile(r"^(?:(?:如有|如遇|若有|若遇|如果(?:有|发生|遇到)?|发生|遇到)(?:格式)?冲突(?:时)?|冲突时)[，,]?\s*")


def _mask_quote(m):
    # Keep a quoted format name as a literal; quoted instructions are not permissions.
    for group in ("code", 3, 4, 5):
        value = m[group]
        if value and _FORMAT.fullmatch(value.strip()):
            start = m.start(group) - m.start()
            return " " * start + value + " " * (len(m[0]) - start - len(value))
    return "\ufffc" * len(m[0])


def _layout(sentence):
    text = sentence.strip().rstrip("。；;！!？?.").strip()
    uncertain = bool(_UNCERTAIN.search(text) or sentence.endswith(("?", "？")))
    parts = [p.strip() for p in re.split("[，,]", text)]
    permissions = []
    negated = False
    for part in parts:
        negated |= bool(_NO.search(part))
        grant = _ALLOW.fullmatch(part)
        if grant and not (uncertain or negated):
            # An empty set is an explicit general grant; a named grant covers only its own pair.
            permissions.append(frozenset(filter(None, (grant["left"], grant["right"]))))
    same = not uncertain and any(
        (_NO.search(p) and _SEPARATE.search(p) or _IDENTICAL.search(p)) and not _CONTEXT.search(p) for p in parts)
    # A priority is an instruction in its own right, not a quoted, hypothetical or negated substring.
    direct = _CONFLICT_INTRO.sub("", text).removeprefix("一律").strip()
    priority = None if sentence.endswith(("?", "？")) else _PRIORITY.fullmatch(direct)
    return permissions, same, _form(priority["form"]) if priority else None


@dataclass(frozen=True)
class FormatSignal:
    form: str
    offset: int
    fixed: FormatRole | None
    view: str | None


def _form(token: str) -> str:
    return token.lower() if token.isascii() else "prose"


def _disjoint(a: FormatSignal, ar: str, b: FormatSignal, br: str) -> bool:
    if "context" in (ar, br):
        return False
    if a.form == b.form:
        return ar != br
    return ar == br == "required" and {a.form, b.form} <= _DISJOINT


@dataclass(frozen=True)
class DeliveryProfile:
    signals: tuple[FormatSignal, ...]
    view_groups: tuple[frozenset[str], ...]
    priority: str | None

    def open_refs(self, retained):
        return [ref for ref, sig in self.items() if sig.fixed is None and ref not in retained]

    def roles_schema(self, retained):
        schema = {"type": "object", "properties": {
            ref: ({"const": fixed} if (fixed := sig.fixed or retained.get(ref)) else {"enum": list(get_args(FormatRole))})
            for ref, sig in self.items()}, "required": self.open_refs(retained), "additionalProperties": False,
            "description": "此处仅列 ready 允许的兼容组合。先忠实判读原文，不得为满足 Schema 把硬要求降为 context；"
                           "原文要求无法同时满足时选择 needs_clarification 和 format_priority，不返回计划。"}
        known = {ref: sig.fixed or retained.get(ref) for ref, sig in self.items() if sig.fixed or retained.get(ref)}
        constraints = []
        for pair in self._conflicting_roles():
            if any(ref in known and known[ref] != role for ref, role in pair.items()):
                continue
            pending = {ref: role for ref, role in pair.items() if ref not in known}
            if not pending:
                schema["not"] = {}
                break
            if len(pending) == 1:
                ref, role = next(iter(pending.items()))
                choices = schema["properties"][ref]["enum"]
                if role in choices:
                    choices.remove(role)
            else:
                constraints.append({"not": {"properties": {ref: {"const": role} for ref, role in pending.items()},
                                            "required": list(pending)}})
        if constraints:
            schema["allOf"] = constraints
        return schema

    def items(self):
        return [(f"f{i}", sig) for i, sig in enumerate(self.signals, 1)]

    def projection(self):
        slots = {name: i for i, name in enumerate(dict.fromkeys(s.view for s in self.signals if s.view), 1)}
        groups = sorted({tuple(sorted(slots[n] for n in (group or slots) if n in slots)) for group in self.view_groups})
        return {"version": 1, "source_conflict": self.source_conflict(), "permitted_view_groups": [list(g) for g in groups if len(g) > 1],
                "priority": self.priority,
                "signals": [{"ref": ref, "form": s.form, "offset": s.offset, "fixed_role": s.fixed,
                             "view": slots.get(s.view)} for ref, s in self.items()]}

    def _conflicting_roles(self):
        """One bounded relation feeds both the ready schema and the runtime stop."""
        for (ar, a), (br, b) in combinations(self.items(), 2):
            if a.view and b.view and a.view != b.view and any(not g or {a.view, b.view} <= g for g in self.view_groups):
                continue
            if self.priority and self.priority in (a.form, b.form):
                continue
            for av, bv in product(("required", "forbidden"), repeat=2):
                if _disjoint(a, av, b, bv):
                    yield {ar: av, br: bv}

    def conflicts(self, roles: dict[str, str]) -> bool:
        return any(all(roles.get(ref) == role for ref, role in pair.items()) for pair in self._conflicting_roles())

    def source_conflict(self) -> bool:
        return self.conflicts({ref: sig.fixed for ref, sig in self.items() if sig.fixed})

    def protected_roles(self, previous):
        if not isinstance(previous, dict):
            return {}
        # Fixed source roles are already present in both prompts and schemas.
        return {ref: old for ref, sig in self.items() if sig.fixed is None
                and (old := previous.get(ref)) in ("required", "forbidden")}

    def stop_reason(self, raw, previous=None) -> str | None:
        if self.source_conflict():
            return "delivery_contract"
        signals = dict(self.items())
        retained = self.protected_roles(previous)
        if (not isinstance(raw, dict) or not raw.keys() <= signals.keys() or not set(self.open_refs(retained)) <= raw.keys()
            or any(role not in get_args(FormatRole) or (signals[ref].fixed and role != signals[ref].fixed)
                   for ref, role in raw.items())
        ):
            raise ValueError("DELIVERY_REVIEW_INVALID：请按原文顺序逐项核对最终格式；使用给定引用和类型，不添加解释或新的展示许可。")
        if any(raw.get(ref, old) != old for ref, old in retained.items()):
            raise ValueError("DELIVERY_REQUIREMENT_CHANGED：计划结构修正不能移除或反转已有依据的交付要求。")
        roles = {ref: s.fixed for ref, s in signals.items() if s.fixed} | retained | raw
        return "delivery_role_check" if self.conflicts(roles) else None


def delivery_profile(goal: str) -> DeliveryProfile | None:
    signals = []
    count = 0
    forms = set()
    has_non_context = False
    view_groups = set()
    veto = possible_exclusion = False
    priorities = set()
    source = _QUOTED.sub(_mask_quote, goal)
    for sentence in _SENTENCE.finditer(source):
        text = sentence[0]
        permit, identical, chosen = _layout(text)
        view_groups.update(permit)
        veto |= identical
        if chosen:
            priorities.add(chosen)
        hypothetical = bool(_UNCERTAIN.search(text) or text.endswith(("?", "？")))
        view = None
        in_output = in_context = False
        for part in _CLAUSE.finditer(text):
            fragment = part[0].strip().rstrip("。；;！!？?.").strip()
            if not fragment:
                continue
            priority = _PRIORITY.search(fragment)
            label = _VIEW.match(fragment)
            if label:
                view = label["view"] or label["audience"]
                if _SHARED.search(view):
                    view = None
                in_output, in_context = True, False
            elif _SHARED.match(fragment):
                view = None
            cursor = 0
            for hit in _FORMAT.finditer(part[0]):
                prefix = part[0][cursor:hit.start()]
                cursor = hit.end()
                sign = _DIRECTIVE.search(prefix)
                if priority and hit[0].lower() == priority["form"].lower() and not sign:
                    continue
                subject = prefix[:sign.start()].strip() if sign else prefix.strip()
                current_view = _VIEW.match(subject)
                scoped_subject = subject[current_view.end():].removeprefix("的").strip() if current_view else subject
                # A mere mention of "final output" inside a discussion is not its grammatical subject.
                if _CONTEXT.search(prefix):
                    in_context, in_output = True, False
                elif subject not in ("", "也", "且", "并", "同时"):
                    in_context = False
                    in_output = bool(_WHOLE.fullmatch(scoped_subject) or current_view and scoped_subject in ("", "正文"))
                possible_exclusion |= bool(sign and sign["no"])
                fixed = None
                if in_context:
                    fixed = "context"
                elif sign and in_output and not hypothetical:
                    fixed = "forbidden" if sign["no"] else "required"
                count += 1
                form = _form(hit[0])
                forms.add(form)
                has_non_context |= fixed != "context"
                if count <= MAX_SIGNALS:
                    signals.append(FormatSignal(form, sentence.start()+part.start()+hit.start(), fixed, view))
            # Keep contextual subjects across a colon or a comma, but not across sentences.
            if not _FORMAT.search(part[0]):
                if _CONTEXT.search(fragment):
                    in_context, in_output = True, False
                elif _WHOLE.fullmatch(fragment):
                    in_output, in_context = True, False
                else:
                    in_output = in_context = False
    if count < 2 or not has_non_context or (len(forms) == 1 and not possible_exclusion):
        return None
    if count > MAX_SIGNALS:
        raise DeliveryReviewLimit("DELIVERY_REVIEW_LIMIT")
    return DeliveryProfile(tuple(signals), () if veto else tuple(view_groups), next(iter(priorities)) if len(priorities) == 1 else None)
