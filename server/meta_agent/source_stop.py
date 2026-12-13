"""Positive, generation-only proofs. No match means unknown, not permission."""
from dataclasses import dataclass
import re

from .entry_contract import format_clause
from .literal_routing import priority_overlap


@dataclass(frozen=True)
class SourceStop:
    code: str
    question: str = ""

    @property
    def decision(self):
        return "needs_clarification" if self.question else "unsupported"

    def basis(self):
        return {"source": "original_goal", "code": self.code, "decision_space": "stop_only"}

    def projection(self):
        if self.question:
            return {**self.basis(), "decision": self.decision, "topic": "branch_priority", "detail": self.question}
        return {**self.basis(), "decision": self.decision, "constraint": "workflow_cycle",
                "detail": "需求要求把本轮产物送回已执行步骤，直到满足条件，且不设固定轮数。"}


# Both clauses must prescribe a single named outcome, not merely compare numbers.
_RULE = re.compile(
    r"(?:(?:规则|条款)[一二两甲乙AB12](?:规定|要求)?)?(?:若|当|如果)?\s*"
    r"(?P<bound>[A-Za-z_][A-Za-z0-9_]{0,31}\s*(?:>=|<=|[<>≥≤])\s*[+-]?\d{1,9}(?:\.\d{1,6})?)"
    r"\s*(?:时|则|就)?(?:必须|应当|应|须)(?:只|仅)(?:能)?(?:交付|交|输出|返回|给出)"
    r"(?P<label>[\u4e00-\u9fff]{1,16}?|[A-Za-z][A-Za-z0-9_-]{0,23})(?:并结束|后结束)?")
_EXCLUSIVE = re.compile(r"(?:只(?:能|可)(?:交付|交|输出|返回)(?:一项|一种|一个)(?:结果|结论)|"
                        r"不能同时(?:交付|交|输出|返回)(?:两项|两种|两个)(?:结果|结论))")
_CONTEXT = re.compile(r"(?:只(?:设计|生成)(?:工作流)?草稿|不要(?:现在)?执行|不执行|"
                      r"输入是含(?:整数|数值|数字)\s*[A-Za-z_][A-Za-z0-9_]{0,31}\s*的\s*JSON|"
                      r"(?:这)?两条(?:都)?是硬规则|边界不能改|(?:也)?(?:没(?:有)?|未)(?:规定|指定|约定)(?:谁优先|优先级)|"
                      r"请(?:安排|设计|生成)(?:这个|该)?(?:工作流|流程)(?:草稿)?)")
_QUALIFIED_LABEL = re.compile(r"优先|除外|否则|除非|或者|并且|同时|而非|如果|仅当|或")


def _overlap(clauses):
    labels, bounds = [], []
    exclusive = False
    for clause in clauses:
        if match := _RULE.fullmatch(clause):
            if _QUALIFIED_LABEL.search(match["label"]):
                return None
            labels.append(match["label"])
            bounds.append(match["bound"])
        elif _EXCLUSIVE.fullmatch(clause):
            exclusive = True
        elif not _CONTEXT.fullmatch(clause):
            # An unknown qualification may settle priority or restrict the input domain.
            return None
    if exclusive and len(labels) == 2 and labels[0] != labels[1] and (interval := priority_overlap("；".join(bounds))):
        return SourceStop("exclusive_rule_overlap", f"在 {interval} 内两条规则同时命中，但只能交付一种结果。"
                          f"“{labels[0]}”和“{labels[1]}”应以哪项为优先？")
    return None


_BACK = re.compile(
    r"(?:(?:若|如果)?(?:未|不|没|失败|低于)[\w .-]{0,30}?(?:时|则|就))?"
    r"(?:把|将)[\w -]{1,32}?(?:送回|交回|传回|反馈给)"
    r"(?P<target>前一步|上一步|[\u4e00-\u9fff]{1,8}步骤)")
_UNTIL = re.compile(r"(?:反复|重复|循环)?(?:进行|执行|处理)?(?:直到|直至)[\w .-]{1,20}")
_UNCAPPED = re.compile(r"(?:(?:必须|须)(?:允许|支持)|允许|可(?:以)?重复)(?:任意多轮|任意轮数|任意次数)|"
                       r"(?:不能|不得)(?:设置|设定)(?:次数|轮数)上限")
_STEP = re.compile(r"(?:先|再|接着|(?:我(?:要|需要))?(?:把|将))[\w -]{1,40}")
_FINISH = re.compile(r"[\w -]{1,12}后(?:才)?(?:交付|交|返回|输出)[\w -]{1,20}")
_ANTI_SUBSTITUTE = re.compile(r"(?:也)?(?:不能|不得|不要)(?:展开成固定[\w]{1,4}步|改成(?:人工|手动)操作)")
_QUALIFIER = re.compile(r"示例|举例|解释|描述|讨论|假设|假如|可选|或者|备选|最多|至多|有限|上限|优先|除非|否则|[0-9一二两三四五六七八九十]+轮")


def _cycle(clauses):
    # A scan of isolated words (e.g. “无限”) proves neither an actual backedge
    # nor that finite unrolling is forbidden. Require all three direct clauses.
    steps = []
    back = until = unbounded = False
    for clause in clauses:
        if m := _BACK.fullmatch(clause):
            target = m["target"]
            if back or not steps or target not in {"前一步", "上一步"} and not any(target[:-2] in p for p in steps):
                return None
            back = True
        elif _UNTIL.fullmatch(clause):
            until = back and not _QUALIFIER.search(clause)
        elif _UNCAPPED.fullmatch(clause):
            unbounded = True
        elif _STEP.fullmatch(clause) and not back and not _QUALIFIER.search(clause):
            steps.append(clause)
        elif not (_CONTEXT.fullmatch(clause) or _ANTI_SUBSTITUTE.fullmatch(clause) or
                  _FINISH.fullmatch(clause) and not _QUALIFIER.search(clause)):
            return None  # May permit a finite fallback or describe a different process.
    return SourceStop("unbounded_feedback") if back and until and unbounded else None


def source_stop(goal: str) -> SourceStop | None:
    if not goal or len(goal) > 4096 or any(c in goal for c in "\"'`“”‘’「」"):
        return None
    clauses = [c.strip() for c in re.split(r"[，,。；;\n]", goal) if c.strip()]
    formats = {form for clause in clauses if (form := format_clause(clause))}
    if len(formats) > 1:
        return None
    business = [clause for clause in clauses if not format_clause(clause)]
    return _overlap(business) or _cycle(business)
