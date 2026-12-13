type Json = Record<string, unknown>;
const record = (value: unknown): value is Json => value !== null && typeof value === "object" && !Array.isArray(value);
const rows = (value: unknown) => Array.isArray(value) ? value.filter(record) : [];
const text = (value: unknown) => typeof value === "string" ? value : "";
const digest = (value: unknown) => typeof value === "string" && /^[a-f0-9]{64}$/.test(value) ? value : "";
const count = (value: unknown) => Number.isSafeInteger(value) && Number(value) >= 0 ? Number(value) : null;
const labels: Record<string, string> = {
  task_plan: "任务规划", task_plan_repair: "计划修正", capability_compile: "Recipe 编译",
  recipe_edits_v1: "语义修复", plan_recipe_repair_v1: "计划与 Recipe 联合修复", graph_patch_v1: "图修复",
  plan_recipe_draft_repair_v1: "计划与 Recipe 草稿联合修复",
};

export function GenerationFeedback({ payload, network = false }: { payload: unknown; network?: boolean }) {
  const value = record(payload) ? payload : {};
  const decision = record(value.planning_decision) ? value.planning_decision : {};
  const receipt = record(value.planning_receipt) ? value.planning_receipt : {};
  const questions = rows(decision.questions);
  const consistent = receipt.version === 1 && decision.version === 1 && receipt.candidate_created === false &&
    receipt.automatic_resume === false && digest(receipt.decision_checksum) && receipt.status === decision.decision &&
    receipt.code === value.code && value.status === decision.decision;
  const clarify = consistent && decision.decision === "needs_clarification" && value.code === "TASK_CLARIFICATION_REQUIRED" &&
    questions.length > 0 && questions.length <= 3 && receipt.question_count === questions.length &&
    questions.every(item => text(item.question) && ["delivery", "branch", "authorization", "resource", "threshold"].includes(text(item.category)));
  const unsupported = consistent && decision.decision === "unsupported" && value.code === "TASK_UNSUPPORTED";
  const route = record(value.provider_route_receipts) ? value.provider_route_receipts : {};
  const uncertain = network || route.status === "uncertain" || rows(route.calls).some(item => item.status === "uncertain");
  const blocked = route.call_count === 0 && route.status === "failed";
  const routeUnavailable = ["provider_workload_meta_agent_degraded_required", "provider_workload_binding_missing"].includes(text(value.code));
  const failedDispatch = rows(route.calls).some(item => item.status === "failed" && item.dispatched === true);
  const completionFailure = ["meta_planner_output_truncated", "meta_planner_completion_incomplete"].includes(text(value.code));
  const retained = text(value.retained_proposal_id);
  const error = text(value.error) || text(value.detail) || (record(value.detail) ? text(value.detail.message) : "");
  const heading = retained ? "候选加载未完成" : clarify ? "需要澄清" : unsupported ? "当前范围不支持" : uncertain ? "调用结果不确定" : routeUnavailable ? "模型路由不可用" : blocked ? "生成在派发前停止" : completionFailure || failedDispatch ? "模型调用失败" : "生成未完成";
  return <section aria-label="本次生成结果" className="min-w-0 space-y-3 border-y border-white/10 py-4 text-sm text-slate-100" role="status">
    <h3 className="font-semibold">{heading}</h3>
    {clarify || unsupported ? <p className="break-words">{text(decision.summary)}</p> : <p className="break-words">{error || "未收到可验证的生成结果，请先核对回执。"}</p>}
    {clarify ? <ol className="list-decimal space-y-2 pl-5">{questions.map((item, i) => <li key={i} className="break-words">{text(item.question)}</li>)}</ol> : null}
    <p className="text-xs text-amber-100">{retained ? `待加载候选：${retained}` : clarify ? "尚未创建候选。补充目标后需显式发起新生成，不会自动续调。" : unsupported ? "尚未创建候选，不会扩展授权或自动更换模型。" : "本次未返回可加载的候选，不展示占位原图，不会自动重试。"}</p>
    {uncertain ? <p className="text-xs text-amber-100">派发及计费结果尚不可验证，新生成可能重复计费。</p> : null}
    {text(value.code) ? <code className="block break-all text-xs">{text(value.code)}</code> : null}
    {text(value.run_id) ? <p className="break-all text-xs">本次运行：{text(value.run_id)}</p> : null}
    {clarify || unsupported ? <p className="break-all text-xs text-slate-300">决定回执：{digest(receipt.decision_checksum)}</p> : null}
    <GenerationCallEvidence value={value} />
  </section>;
}

export function GenerationCallEvidence({ value }: { value: unknown }) {
  const source = record(value) ? value : {};
  const evidence = record(source.generation_evidence) ? source.generation_evidence : {};
  const calls = rows(evidence.calls).slice(0, 3);
  const completions = rows(source.completion_receipts).slice(0, 3);
  const sequences = calls.map(item => item.call_sequence);
  const verified = evidence.version === 1 && evidence.status !== "unavailable" && evidence.omitted_calls === 0 &&
    calls.length > 0 && calls.length === (evidence.calls as unknown[])?.length &&
    sequences.every((value, i) => value === i + 1);
  return <details className="min-w-0 border-t border-white/10 pt-3 text-xs text-slate-200">
    <summary className="cursor-pointer">自动生成安全回执 · {verified ? `${calls.length}/3 次规划尝试` : "次数未验证"}</summary>
    <p className="mt-2">规划尝试不等于已计费调用，实际派发以 Provider 回执为准；人工定向修复单独计数。</p>
    <ul className="mt-2 space-y-2">{calls.map((call, i) => {
      const response = completions.find(item => item.call_sequence === call.call_sequence);
      const request = record(call.request) ? call.request : {};
      return <li key={i} className="break-words">第 {i + 1} 次 · {labels[text(call.stage)] || "阶段未验证"}
        <span> · 实际 Token：{count(response?.total_tokens) ?? "未验证"}</span>
        <span> · 完成状态：{response?.finish_reason === "stop" ? "正常结束（不代表语义通过）" : response ? "未正常结束" : "未验证"}</span>
        {digest(request.request_checksum) ? <code className="block break-all">请求摘要：{digest(request.request_checksum)}</code> : null}
      </li>;
    })}</ul>
  </details>;
}

export function RetainedPlanning({ plan, recipe, reason }: { plan?: unknown; recipe?: unknown; reason?: string }) {
  return <details className="min-w-0 border-t border-white/10 pt-3 text-xs text-slate-200">
    <summary className="cursor-pointer">已保留的任务计划与 Recipe</summary>
    <div className="mt-3 grid min-w-0 gap-4 lg:grid-cols-2">
      {[["任务计划", plan], ["Recipe", recipe]].map(([label, value]) => <div key={String(label)} className="min-w-0">
        <h4 className="mb-2 font-semibold">{String(label)}</h4>
        {record(value) ? <pre className="max-h-80 overflow-auto whitespace-pre-wrap break-all">{JSON.stringify(value, null, 2)}</pre> : <p>未保留可验证的{String(label)}，不会从占位图重建。</p>}
      </div>)}
    </div>
    {reason ? <p className="mt-2 text-amber-100">{reason}</p> : null}
  </details>;
}

const checkLabels: Record<string, string> = {
  task_topology: "任务依赖", agent_limit: "Agent 数量", task_coverage: "任务覆盖", dependency_reachability: "依赖可达性",
  final_sources: "最终交付来源", middleware_targets: "中间件绑定", task_requirements_per_path: "逐路径任务要求",
};
const blockers: Record<string, string> = {
  semantic_contract_not_available: "原产物没有版本化语义契约", not_executed: "尚未执行", control_structure: "控制结构未通过",
  control_proof: "控制流证明未通过", authorization: "授权或节点契约未通过", recipe_lowering: "生成描述尚未展开",
  intent_parse: "结构尚未解析", resolve: "资源与类型尚未解析", compile: "尚未编译",
};
const safeRef = (value: unknown) => typeof value === "string" && /^[A-Za-z_][A-Za-z0-9_-]{0,63}$/.test(value) ? value : "";
const outcomes = new Set(["success", "error", "matched", "unmatched", "default", ...Array.from({ length: 8 }, (_, i) => `case_${i + 1}`)]);

export function PlanningConsistencyEvidence({ value }: { value?: unknown }) {
  if (!record(value) || value.version !== 1 || value.authority !== "diagnostic_only") return null;
  const checks = rows(value.checks).filter(item => Object.hasOwn(checkLabels, text(item.id))).slice(0, 7);
  const counterexamples = rows(value.path_counterexamples).slice(0, 16);
  return <details className="min-w-0 border-t border-white/10 pt-3 text-xs text-slate-200">
    <summary className="cursor-pointer">共同一致性诊断</summary>
    <ul className="mt-2 space-y-1">{checks.map((item, i) => <li key={i} className="break-words">
      {checkLabels[text(item.id)]}：{item.status === "passed" ? "通过" : item.status === "failed" ? "失败" : "未验证"}
      {item.status === "blocked" ? `（${blockers[text(item.blocked_by)] || "前置检查尚未通过"}）` : ""}
    </li>)}</ul>
    {counterexamples.map((item, i) => {
      const witness = record(item.counterexample) ? item.counterexample : {};
      const choices = record(witness.choices) ? Object.entries(witness.choices).slice(0, 64).filter(([ref, outcome]) => safeRef(ref) && outcomes.has(text(outcome))) : [];
      return <div key={i} className="mt-2 break-words border-t border-white/10 pt-2">
        <p>{item.evidence === "proven_counterexample" ? "已证明的路径反例" : "路径反例尚未证明"} · {safeRef(item.code) || "诊断代码未验证"}</p>
        <p>来源：{safeRef(item.source_ref) || "未提供"} · 目标：{safeRef(item.node_ref) || "未提供"}</p>
        {choices.length ? <p>分支：{choices.map(([ref, outcome]) => `${ref}:${outcome}`).join(" · ")}</p> : null}
        {typeof witness.source_value_available === "boolean" ? <p>来源值：{witness.source_value_available ? "可用" : "不可用"}</p> : null}
      </div>;
    })}
    {(count(value.omitted_counterexample_count) ?? 0) > 0 ? <p className="mt-2">还有未展示的反例，当前摘要不代表全部证据。</p> : null}
    <p className="mt-2 text-slate-300">未验证不等于通过或失败；这些检查不证明需求理解正确，也不证明模型路由可用。</p>
  </details>;
}

export function JointRepairEvidence({ diff, receipt }: { diff?: unknown; receipt?: unknown }) {
  const value = record(diff) ? diff : {};
  const plan = record(value.plan) ? value.plan : {};
  const recipe = record(value.recipe) ? value.recipe : {};
  const safe = record(receipt) ? receipt : {};
  const before = record(safe.before) ? safe.before : {};
  const after = record(safe.after) ? safe.after : {};
  const refs = (value: unknown) => Array.isArray(value) ? value.filter(item => typeof item === "string" && /^[a-zA-Z][a-zA-Z0-9_-]{0,63}$/.test(item)).join("、") || "无" : "未验证";
  return <section aria-label="联合修复差异与回执" className="min-w-0 space-y-2 border-t border-white/10 pt-3 text-xs text-slate-200">
    <h4 className="font-semibold">任务关系与 Recipe 联合 Diff</h4>
    {record(diff) ? <>
      <div className="grid min-w-0 gap-3 lg:grid-cols-2">{[["原任务关系", plan.before], ["新任务关系", plan.after]].map(([label, content]) => <div key={String(label)} className="min-w-0"><p>{String(label)}</p><pre className="max-h-40 overflow-auto whitespace-pre-wrap break-all">{record(content) ? JSON.stringify(content, null, 2) : "未验证"}</pre></div>)}</div>
      <p className="break-words">新增节点：{refs(recipe.added_refs)} · 移除节点：{refs(recipe.removed_refs)} · 修改节点：{refs(recipe.changed_refs)}</p>
      <p>控制结构：{recipe.control_flow_changed === true ? "已修改" : recipe.control_flow_changed === false ? "未改" : "未验证"} · 最终来源：{recipe.final_output_changed === true ? "已修改" : recipe.final_output_changed === false ? "未改" : "未验证"}</p>
    </> : <p>未提供联合 Diff，不推断修改内容。</p>}
    <p>{safe.status === "validated_not_applied" ? "联合校验通过，尚未应用" : safe.status === "applied" ? "本次修复已写回候选；此回执不代表已批准或发布" : "未形成可应用的联合修复"}</p>
    {(["plan_checksum", "recipe_checksum"] as const).map(key => <p key={key} className="break-all">{key}：{digest(before[key]) || "未验证"} → {digest(after[key]) || "未验证"}</p>)}
  </section>;
}
