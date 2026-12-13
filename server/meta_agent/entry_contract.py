"""Bounded original-input facts for generation, not a runtime format detector."""
import re

_ENTRY = re.compile(
    r"(?:用户|原始|用户提供的)?输入(?:格式)?\s*(?:是|为|为一段|是一段|为一个|是一个|[:：])\s*"
    r"(?P<form>普通文本|纯文本|自由文本|非结构化文本|JSON(?:\s*(?:对象|数组|文本))?)",
    re.IGNORECASE,
)


def format_clause(clause):
    match = _ENTRY.fullmatch(clause.strip())
    if match:
        return "json" if match["form"].lower().startswith("json") else "text"
    return None


def entry_format(goal):
    if not goal or len(goal) > 8192:
        return "unconfirmed"
    # Quoted examples and output descriptions are not input declarations.
    clean = re.sub(r'''“[^”]*”|「[^」]*」|"[^"]*"|'[^']*'|\x60[^\x60]*\x60''', " ", goal)
    facts = set()
    for sentence in re.split(r"[。；;.!\n]", clean):
        if re.search(r"示例|举例|例如|假设|假如|可选|或者|也可|未确认|不保证|[?？]|\b(if|example|optional|either)\b",
                     sentence, re.I):
            continue
        # A comma may introduce an example or a qualifier; only the head can bind the entry.
        clause = re.split(r"[，,]", sentence, maxsplit=1)[0].strip()
        if form := format_clause(clause):
            facts.add(form)
        if re.match(r"(?:输入\s*JSON\s*的|输入(?:是|为)含[^。；，]{1,60}的\s*JSON(?:对象)?$|"
                    r"validate the (?:supplied|input) JSON fields\b)", clause, re.I):
            facts.add("json")
    if len(facts) == 1:
        return facts.pop()
    return "unconfirmed"


ENTRY_RULE = ("入口 user_input 与 workflow_agent.result 都是文本。输出格式、示例或角色提示不证明输入是 JSON。"
              "原始文本保持原样；需要结构化字段时先确认来源，再经已授权的严格解析器绑定 value。"
              "比较整段文本不读取字段；解析失败不是业务 false。")
