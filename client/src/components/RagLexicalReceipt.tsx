/** Only bounded technical counts are displayed; never echo query/identifier text. */
export function lexicalQueryPolicyLabel(value: unknown): string {
  return value === "minimum_should_match_auto_v1" || value === "minimum_should_match_question_v2"
    ? value : "未知（不可验证）";
}

export default function RagLexicalReceipt({ receipt }: { receipt: unknown }) {
  if (!receipt || typeof receipt !== "object") return null;
  const value = receipt as Record<string, unknown>;
  if (value.contract_version === "sqlite-fts5-lexical-v1") {
    return <p className="mt-2 text-xs text-amber-200">历史全文合同：保留原查询规则，仅供兼容读取。</p>;
  }
  const keys = ["candidate_limit", "initial_candidate_count", "minimum_should_match_count", "final_count", "effective_term_count", "required_term_count"] as const;
  const questionPolicy = value.query_policy === "minimum_should_match_question_v2";
  if (value.contract_version !== "sqlite-fts5-lexical-v2"
    || (!questionPolicy && value.query_policy !== "minimum_should_match_auto_v1")
    || (questionPolicy && (
      !["ordinary_msm", "mandatory_clauses"].includes(String(value.admission_mode))
      || ["raw_ordinary_term_count", "ignored_wrapper_term_count"].some((key) => typeof value[key] !== "number" || !Number.isInteger(value[key]) || (value[key] as number) < 0 || (value[key] as number) > 64)
    ))
    || keys.some((key) => typeof value[key] !== "number" || !Number.isInteger(value[key]) || (value[key] as number) < 0 || (value[key] as number) > 500)) {
    return Object.keys(value).length ? <p className="mt-2 text-xs text-amber-200">全文回执不完整，不能据此判断查询规则是否执行。</p> : null;
  }
  const count = (key: typeof keys[number]) => value[key] as number;
  return (
    <div className="mt-2 text-xs leading-5 text-slate-200" aria-label="全文检索回执">
      <p className="break-all">全文 V2 · {lexicalQueryPolicyLabel(value.query_policy)}{questionPolicy ? "" : "（历史查询规则）"}</p>
      <p>初始候选 {count("initial_candidate_count")}/{count("candidate_limit")} · {questionPolicy && value.admission_mode === "mandatory_clauses" ? "完整 ID/短语全部必选；普通词不作否决条件" : `普通词至少命中 ${count("required_term_count")}/${count("effective_term_count")}`} · 规则通过 {count("minimum_should_match_count")} · 送入后续排序 {count("final_count")}</p>
      {questionPolicy ? <p>忽略语法包装 {value.ignored_wrapper_term_count as number} 个普通词；绝对置信度仍按原问题计算，不表示答案存在。</p> : null}
      {value.candidate_pool_saturated === true ? <p className="text-amber-200">候选池已达上限；空结果不代表完整语料没有答案。</p> : null}
    </div>
  );
}
