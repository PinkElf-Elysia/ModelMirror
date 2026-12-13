"""Bounded original-goal evidence for inputs to a terminal summary.

Recognize adjacent, positive produce/consume clauses. An unrecognized sentence
does not imply that the user's full delivery requirements have been verified.
"""
from __future__ import annotations

import re
from dataclasses import dataclass, replace


_PRODUCE = re.compile(
    r"(?:请)?(?:先|首先|然后|再|另行|另)?(?:(?:用|由|让)[^，,。；;]{1,20}(?:步骤|任务|小组))?"
    r"(?:分别|各自|独立|同时)?(?:生成|出具|产出|编制|形成|制作|输出|提供)\s*(.+)"
)
_CONSUME = re.compile(
    r"(?P<owner>(?:最终|最后)?(?:报告|清单|总评|汇总|总表|结论|交付物))(?:必须|需要|应当|须|应)?"
    r"(?:同时|逐项|分别|完整)?(?:读取|读入|引用|采用|使用|依据|根据|从)\s*(.+)"
)
_GROUP = re.compile(
    r"(?:(?:这|上述|以上|前述)?(?:(?P<n>[两二三四五六七八2-8])(?:份|项|个|组)|全部|所有)|上述|以上|前述)"
    r"(?P<kind>独立|上游|前置)?(?:结果|产物|输出)(?:(?:逐项|分别|同时|共同)?(?:取值|汇总|合并|综合))?"
)
_SEPARATE = re.compile(
    r"(?:请)?(?:先|首先|然后|再|另行|另)?(?:用|由|让)(?P<n>[两二三四五六七八2-8])"
    r"(?:个|项|组)?(?:相互|彼此)?独立(?:的)?(?:步骤|任务|小组)"
)
_COUNT = {**dict(zip("两二三四五六七八", (2, 2, 3, 4, 5, 6, 7, 8))),
          **{str(n): n for n in range(2, 9)}}
_SPLIT = re.compile(r"、|以及|和|与")
_LIST_SLOTS = re.compile(r"(?:并)?(?:(?P<fixed>按固定栏位|按固定列|分栏)|同时|分别)?(?:列出|填写)(.+)")
_NON_LITERAL = re.compile(r"如果|若|否则|任选|任一|其中之一|例如|比如|示例|而非|而不是|不用|无需|不必|不得|禁止")
_HINT = ("这些产物来自原需求而非模型自报。按顺序核对各生产任务的 output_contract 和最终消费任务的 "
         "depends_on/result_inputs；其他纯先后前置不必加入。不明时说明无法对应，不用无关任务凑数。")


class GoalResultError(ValueError):
    def __init__(self, ordinal: int, *, missing: bool):
        self.code = "TASK_GOAL_RESULT_MISSING" if missing else "TASK_GOAL_RESULT_UNPROVEN"
        reason = ("最终消费任务未声明该产物的直接来源；补齐 depends_on 及 result_inputs。"
                  if missing else "产物与生产任务或最终消费职责无法唯一对应；核对输出契约，不能猜测来源。")
        super().__init__(f"{self.code}：原需求必读产物第 {ordinal} 项：{reason}")


@dataclass(frozen=True)
class SummaryRead:
    owner: str
    outputs: tuple[str, ...]
    ambiguous: bool = False
    independent: tuple[tuple[str, ...], ...] = ()
    slots: tuple[str, ...] = ()
    fixed_slots: bool = False

    def slot_output(self, slot):
        if slot in self.outputs:
            return slot
        # A short heading must be the literal unqualified name, not an
        # arbitrary substring, a synonym, or the nth item in a list.
        matches = []
        for label in self.outputs:
            tail = label.rsplit("的", 1)[-1]
            if slot in (tail, re.sub(r"(?:读数|数值)$", "", tail)):
                matches.append(label)
        return matches[0] if len(matches) == 1 else None


def _labels(text):
    parts = tuple(s.strip(" \t《》「」“”") for s in _SPLIT.split(text))
    if len(parts) <= 8 and all(1 < len(p) <= 64 and not _NON_LITERAL.search(p) for p in parts):
        return parts
    return ()


def required_goal_results(goal: str) -> tuple[SummaryRead, ...]:
    produced, separate, reads = [], [], []
    # Punctuation delimits the reference group: never resolve "these results"
    # against arbitrary earlier mentions separated by instructions about other data.
    for sentence in re.split(r"[。；;！？!?\n]", goal):
        adjacent_read = False
        for clause in filter(None, map(str.strip, re.split(r"[,，]", sentence))):
            if adjacent_read:
                listing = _LIST_SLOTS.fullmatch(clause)
                if listing and not _NON_LITERAL.search(clause):
                    slots = _labels(listing[2])
                    if slots:
                        reads[-1] = replace(reads[-1], slots=slots, fixed_slots=bool(listing["fixed"]))
                adjacent_read = False
            if _NON_LITERAL.search(clause):
                produced, separate = [], []
                break
            producer = _PRODUCE.fullmatch(clause)
            if producer:
                labels = _labels(producer[1])
                if not labels or len(produced) + len(labels) > 8:
                    produced, separate = [], []
                    continue
                produced.extend(labels)
                marker = _SEPARATE.match(clause)
                if marker:
                    separate.append((labels, _COUNT[marker["n"]]))
                continue
            consumer = _CONSUME.fullmatch(clause)
            if consumer and produced:
                value = consumer[2].strip().removesuffix("逐项取值").strip()
                group = _GROUP.fullmatch(value)
                if group:
                    n = group["n"]
                    matched = tuple(produced)
                    unresolved = bool(n and _COUNT[n] != len(produced))
                else:
                    named = set(_labels(value))
                    matched = tuple(p for p in produced if p in named)
                    unresolved = False
                if matched:
                    groups = []
                    if group and group["kind"] == "独立" and len(matched) > 1:
                        groups.append(matched)
                    else:
                        for labels, count in separate:
                            subset = tuple(label for label in labels if label in matched)
                            if len(subset) > 1:
                                groups.append(subset)
                                unresolved |= len(labels) != count
                    reads.append(SummaryRead(consumer["owner"], matched, unresolved, tuple(groups)))
                    adjacent_read = True
            produced, separate = [], []
    return tuple(dict.fromkeys(reads))


def goal_result_prompt(reads):
    return {"summaries": [{"consumer": r.owner, "outputs": r.outputs, "reference_unresolved": r.ambiguous,
                           **({"independent_outputs": r.independent} if r.independent else {}),
                           **({"report_slots": [{"name": s, "output": r.slot_output(s)} for s in r.slots],
                               "fixed_slots": r.fixed_slots} if r.slots else {})}
                          for r in reads[:8]], "rule": _HINT + (
        " 独立产物必须在同一路径分别对应可区分的生产节点，并由汇总实际读取；重复引用或转接同一结果不增加来源。"
        if any(r.independent for r in reads) else "") + (
        " 对应关系可确定时，用实际来源填写“栏名={{来源.端口}}”；同一路径的其他引用不能替代本栏。"
        "固定栏位不得省略；自由汇总不强制版式。联合修复须保留原有具名来源并纠正绑定，不能删除栏名代替修复。"
        if any(r.slots for r in reads) else "")}


def check_goal_results(reads, plan, result_inputs):
    tasks = plan.tasks
    independent, slots = {}, {}
    for read in reads:
        if read.ambiguous:
            raise GoalResultError(1, missing=False)
        parents = {ref for task in tasks for ref in task.depends_on}
        terminals = [t for t in tasks if t.task_id not in parents]
        names = {read.owner, "最终" + read.owner}
        owners = terminals if read.owner.startswith(("最终", "最后")) else [
            t for t in tasks if t.title.strip() in names or t.output_contract.strip(" 。") in names
        ]
        if not owners:
            owners = [t for t in terminals if read.owner in t.output_contract]
        if len(owners) != 1:
            raise GoalResultError(1, missing=False)
        alternatives = [set(group.dependencies) for group in getattr(plan.generation_semantics, "alternatives", ())
                        if group.task_id == owners[0].task_id]
        sources = _check_sources(read.outputs, owners[0], tasks, result_inputs, alternatives)
        for group in read.independent:
            independent.setdefault(owners[0].task_id, []).append(tuple(sources[label] for label in group))
        for slot in dict.fromkeys(read.slots or read.outputs):
            slots.setdefault(owners[0].task_id, []).append(
                (slot, sources.get(read.slot_output(slot), frozenset()), read.fixed_slots))
    return independent, slots


def _declares(contract, name):
    # A mention in an exclusion or as an input is not an output declaration.
    heading = re.split(r"[：:，,。；;\n（(]", contract.strip(), maxsplit=1)[0].strip()
    produced = _PRODUCE.fullmatch(heading)
    return name in _labels(produced[1] if produced else heading)


def _check_sources(labels, consumer, tasks, result_inputs, alternatives):
    producers = [t for t in tasks if t.task_id != consumer.task_id]
    sources = {}
    for ordinal, label in enumerate(labels, 1):
        # Prefer the full literal over its unqualified name. Do not infer task
        # identity from graph position, task titles, or how many refs were given.
        names = [label]
        if "的" in label:
            tail = label.rsplit("的", 1)[-1]
            if len(tail) >= 2 and sum(s.rsplit("的", 1)[-1] == tail for s in labels) == 1:
                names.append(tail)
        matches = []
        for name in names:
            matches = [t for t in producers if _declares(t.output_contract, name)]
            if matches:
                break
        refs = {t.task_id for t in matches}
        # An existing exclusive group may deliver the same named artifact on
        # different paths. The control analyzer still proves which path arrives.
        if not refs or (len(refs) != 1 and refs not in alternatives) or any(
            refs & group and refs != group for group in alternatives
        ):
            raise GoalResultError(ordinal, missing=False)
        if not refs.issubset(result_inputs.get(consumer.task_id, ())):
            raise GoalResultError(ordinal, missing=True)
        sources[label] = frozenset(refs)
    return sources


def distinguishable_outputs(options):
    """Use a role-specific output first; interchangeable multi-role clones prove no assignment."""
    remaining = list(options)
    while remaining:
        for index, refs in enumerate(remaining):
            others = remaining[:index] + remaining[index + 1:]
            if refs.difference(*others):
                # This physical output cannot occur in any remaining obligation.
                remaining = others
                break
        else:
            return False
    return True
