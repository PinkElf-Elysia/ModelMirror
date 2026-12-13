import { fireEvent, render, screen, waitFor, within } from "@testing-library/react";
import { afterEach, expect, it, vi } from "vitest";
import { MemoryRouter } from "react-router-dom";
import { GenerationCallEvidence, GenerationFeedback, JointRepairEvidence, PlanningConsistencyEvidence, RetainedPlanning } from "./PlannerEvidence";
import FailedDraftRepair, { normalizeRecoveryState } from "./FailedDraftRepair";
import MetaPlannerV2 from "./MetaPlannerV2";
import ModelDraftRepair from "./ModelDraftRepair";

vi.mock("../../data/models", () => ({ models: [{ id: "test/model", name: "离线模型" }] }));
vi.mock("../workflow/WorkflowEditor", () => ({ default: () => <div>可执行画布</div> }));
afterEach(() => vi.unstubAllGlobals());
const response = (value: unknown, status = 200) => new Response(JSON.stringify(value), { status });
const hash = "a".repeat(64);
const clarification = { code: "TASK_CLARIFICATION_REQUIRED", status: "needs_clarification", run_id: "run_synthetic",
  planning_receipt: { version: 1, status: "needs_clarification", code: "TASK_CLARIFICATION_REQUIRED", decision_checksum: hash, question_count: 1, candidate_created: false, automatic_resume: false },
  planning_decision: { version: 1, decision: "needs_clarification", summary: "交付目标尚未确定", questions: [{ category: "delivery", question: "需要设计方案还是实际执行？" }] } };

it("renders a bounded clarification with no executable or repair controls", () => {
  const fetcher = vi.fn(); vi.stubGlobal("fetch", fetcher);
  render(<GenerationFeedback payload={clarification} />);
  expect(screen.getByRole("heading", { name: "需要澄清" })).toBeInTheDocument();
  expect(screen.getByText("需要设计方案还是实际执行？")).toBeInTheDocument();
  expect(screen.getByText(/尚未创建候选/)).toBeInTheDocument();
  expect(fetcher).not.toHaveBeenCalled();
});

it("does not promote an unverified error label to a clarification decision", () => {
  render(<GenerationFeedback payload={{ ...clarification, planning_receipt: {} }} />);
  expect(screen.queryByRole("heading", { name: "需要澄清" })).not.toBeInTheDocument();
  expect(screen.getByRole("heading", { name: "生成未完成" })).toBeInTheDocument();
});

it("shows verified unsupported decisions without creating a placeholder", () => {
  render(<GenerationFeedback payload={{ ...clarification, code: "TASK_UNSUPPORTED", status: "unsupported",
    planning_receipt: { ...clarification.planning_receipt, code: "TASK_UNSUPPORTED", status: "unsupported", question_count: 0 },
    planning_decision: { version: 1, decision: "unsupported", summary: "当前授权不包含此操作", questions: [] } }} />);
  expect(screen.getByRole("heading", { name: "当前范围不支持" })).toBeInTheDocument();
  expect(screen.getByText(/不会扩展授权或自动更换模型/)).toBeInTheDocument();
});

it("displays only proven diagnostic fields and keeps blocked checks unverified", () => {
  render(<PlanningConsistencyEvidence value={{ version: 1, authority: "diagnostic_only", checks: [
    { id: "task_coverage", status: "failed", prompt: "SECRET_SENTINEL" },
    { id: "task_requirements_per_path", status: "blocked", blocked_by: "semantic_contract_not_available" },
  ], path_counterexamples: [{ code: "DATA_PATH_NOT_GUARANTEED", source_ref: "approved", node_ref: "answer",
    evidence: "proven_counterexample", counterexample: { choices: { router: "unmatched" }, source_value_available: false, prompt: "PRIVATE_PROMPT" } }] }} />);
  expect(screen.getByText(/任务覆盖：失败/)).toBeInTheDocument();
  expect(screen.getByText(/逐路径任务要求：未验证/)).toBeInTheDocument();
  expect(screen.getByText(/已证明的路径反例/)).toBeInTheDocument();
  expect(screen.getByText("分支：router:unmatched")).toBeInTheDocument();
  expect(document.body.textContent).not.toContain("SECRET_SENTINEL");
  expect(document.body.textContent).not.toContain("PRIVATE_PROMPT");
});

it.each([
  [{ code: "meta_planner_output_truncated" }, "模型调用失败"],
  [{ provider_route_receipts: { status: "uncertain", calls: [] } }, "调用结果不确定"],
  [{ provider_route_receipts: { status: "failed", call_count: 0 } }, "生成在派发前停止"],
  [{ code: "provider_workload_meta_agent_degraded_required" }, "模型路由不可用"],
  [{ code: "provider_workload_binding_missing", provider_route_receipts: { status: "failed", call_count: 0 } }, "模型路由不可用"],
  [{ code: "provider_workload_meta_agent_invalid_output", provider_route_receipts: { status: "failed", call_count: 1, calls: [{ status: "passed", dispatched: true }] } }, "生成未完成"],
  [{ provider_route_receipts: { status: "failed", call_count: 1, calls: [{ status: "failed", dispatched: true }] } }, "模型调用失败"],
])("separates transport, route and uncertain outcomes", (payload, heading) => {
  render(<GenerationFeedback payload={payload} />);
  expect(screen.getByRole("heading", { name: heading })).toBeInTheDocument();
  expect(screen.getByText(/不会自动重试/)).toBeInTheDocument();
});

it("never dumps arbitrary fields in a safe call receipt", () => {
  render(<GenerationCallEvidence value={{ generation_evidence: { version: 1, omitted_calls: 0, calls: [{ call_sequence: 1, stage: "task_plan", request: { request_checksum: hash, credential: "SECRET_SENTINEL" } }] }, completion_receipts: [{ call_sequence: 1, finish_reason: "stop", total_tokens: 18, content: "PRIVATE_PROMPT" }] }} />);
  expect(screen.getByText(/1\/3 次规划尝试/)).toBeInTheDocument();
  expect(screen.getByText(/实际 Token：18/)).toBeInTheDocument();
  expect(document.body.textContent).not.toContain("SECRET_SENTINEL");
  expect(document.body.textContent).not.toContain("PRIVATE_PROMPT");
});

it("never reconstructs a missing Recipe from an available plan", () => {
  render(<RetainedPlanning plan={{ summary: "保留计划" }} />);
  expect(screen.getByText(/未保留可验证的Recipe/)).toBeInTheDocument();
});

it("labels unparsed joint repair without promoting a completion to semantic success", () => {
  const fetcher = vi.fn(); vi.stubGlobal("fetch", fetcher);
  render(<GenerationCallEvidence value={{ generation_evidence: { version: 1, omitted_calls: 0,
    calls: [{ call_sequence: 1, stage: "task_plan" }, { call_sequence: 2, stage: "capability_compile" },
      { call_sequence: 3, stage: "plan_recipe_draft_repair_v1", request: { request_checksum: hash } }] },
    completion_receipts: [{ call_sequence: 3, finish_reason: "stop", total_tokens: 42 }] }} />);
  expect(screen.getByText(/3\/3 次规划尝试/)).toBeInTheDocument();
  expect(screen.getByText(/计划与 Recipe 草稿联合修复/)).toBeInTheDocument();
  expect(screen.getByText(/正常结束（不代表语义通过）/)).toBeInTheDocument();
  expect(screen.queryByText(/阶段未验证/)).not.toBeInTheDocument();
  expect(fetcher).not.toHaveBeenCalled();
});

function jointState(semantics: Record<string, unknown> = { version: 1, alternatives: [] }) {
  return normalizeRecoveryState({ mode: "recovery", proposal_id: "test-proposal", proposal_revision: 1, can_author: true, can_approve: false,
    graph_checksum: hash, candidate_checksum: hash, recovery: { status: "editable", executable: false, selected_attempt_id: 2, artifact_checksum: hash,
      intent: { nodes: [{ ref: "answer", kind: "workflow_agent", title: "结论", config: {} }] }, source_format: "graph_intent_v3",
      plan: { summary: "保留计划", generation_semantics: semantics },
      retained_recipe: { generation_protocol_version: 1, nodes: [{ ref: "answer", kind: "workflow_agent", title: "结论", config: {} }], control_flow: [{ type: "node", node_ref: "answer" }] },
      joint_repair: { contract: { protocol: "plan_recipe_repair_v1", base_checksum: hash, max_operations: 16, max_bytes: 65536 }, schema: { type: "object" } },
      current_diagnostics: { phase_results: [{ id: "authorization", status: "failed" }, { id: "compile", status: "blocked" }] } } })!;
}
const edit = { alternatives: [{ task_id: "answer", dependencies: ["yes", "no"] }], operations: [{ op: "update_node", node_ref: "answer", title: "明确职责" }] };
const diff = { plan: { before: { alternatives: [] }, after: { alternatives: edit.alternatives } }, recipe: { added_refs: [], removed_refs: [], changed_refs: ["answer"], control_flow_changed: false, final_output_changed: false } };

it.each([2, 3])("retains the server-bound joint repair for a known V%i plan", version => {
  const semantics = { version, alternatives: [], required_routers: ["condition"], input_choice: null,
    ...(version === 3 ? { result_inputs: { answer: ["review"] } } : {}) };
  const state = jointState(semantics);
  expect(state.recovery.joint_repair?.contract.base_checksum).toBe(hash);
  render(<FailedDraftRepair state={state} onApplied={vi.fn()} />);
  const editor = screen.getByLabelText("任务关系与 Recipe 修复 JSON") as HTMLTextAreaElement;
  expect(JSON.parse(editor.value)).toEqual({ alternatives: [], operations: [] });
  expect(screen.getByRole("button", { name: "确认应用修复" })).toBeDisabled();
});

it("does not invent joint repair for an unknown or incomplete plan", () => {
  for (const version of [3, 4, "1"]) {
    expect(jointState({ version, alternatives: [], required_routers: [], input_choice: null }).recovery.joint_repair).toBeUndefined();
  }
});

it("previews both plan and Recipe, invalidates on edit and applies only once", async () => {
  const applied = vi.fn(async () => undefined);
  const fetcher = vi.fn(async (url: string) => response(url.endsWith("/apply") ? { proposal_revision: 2 } : {
    preview_checksum: "b".repeat(64), can_apply: true, diagnostics: [], joint_diff: diff,
    repair_receipt: { status: "validated_not_applied", before: { plan_checksum: hash, recipe_checksum: hash }, after: { plan_checksum: hash, recipe_checksum: hash } } }));
  vi.stubGlobal("fetch", fetcher);
  render(<FailedDraftRepair state={jointState()} onApplied={applied} />);
  expect(screen.getByRole("heading", { name: "候选待修复 · 任务计划与 Recipe" })).toBeInTheDocument();
  expect(screen.getByRole("button", { name: "确认应用修复" })).toBeDisabled();
  fireEvent.change(screen.getByLabelText("任务关系与 Recipe 修复 JSON"), { target: { value: JSON.stringify(edit) } });
  expect(fetcher).not.toHaveBeenCalled();
  fireEvent.click(screen.getByRole("button", { name: "校验并预览修复" }));
  await screen.findByText("联合校验通过，尚未应用");
  expect(fetcher).toHaveBeenCalledTimes(1);
  expect(applied).not.toHaveBeenCalled();
  fireEvent.change(screen.getByLabelText("任务关系与 Recipe 修复 JSON"), { target: { value: JSON.stringify(edit, null, 2) } });
  expect(screen.getByRole("button", { name: "确认应用修复" })).toBeDisabled();
  fireEvent.click(screen.getByRole("button", { name: "校验并预览修复" }));
  await screen.findByText("联合校验通过，尚未应用");
  fireEvent.click(screen.getByRole("button", { name: "确认应用修复" }));
  await waitFor(() => expect(applied).toHaveBeenCalledTimes(1));
  expect(screen.getByRole("button", { name: "确认应用修复" })).toBeDisabled();
});

it("shows a version conflict without applying or retrying", async () => {
  const fetcher = vi.fn(async () => response({ detail: { message: "依据已变化" } }, 409));
  vi.stubGlobal("fetch", fetcher);
  render(<FailedDraftRepair state={jointState()} onApplied={vi.fn()} />);
  fireEvent.change(screen.getByLabelText("任务关系与 Recipe 修复 JSON"), { target: { value: JSON.stringify(edit) } });
  fireEvent.click(screen.getByRole("button", { name: "校验并预览修复" }));
  expect(await screen.findByRole("alert")).toHaveTextContent("依据已变化");
  expect(screen.getByRole("button", { name: "确认应用修复" })).toBeDisabled();
  expect(fetcher).toHaveBeenCalledTimes(1);
});

it("does not imply missing joint diff is proof of applied changes", () => {
  render(<JointRepairEvidence receipt={{ status: "applied", before: {}, after: {} }} />);
  expect(screen.getByText("未提供联合 Diff，不推断修改内容。")).toBeInTheDocument();
});

it("loads a retained joint suggestion only into the editor and never executes it", async () => {
  const onLoad = vi.fn(), onLoadJoint = vi.fn();
  const result = { request_id: "repair_offline", status: "suggested", model_id: "test/model", automatically_applied: false,
    patch: { protocol_version: "plan_recipe_repair_v1", proposal_revision: 1, expected_graph_checksum: hash,
      expected_candidate_checksum: hash, base_checksum: hash, ...edit },
    preview_summary: { can_apply: true, joint_diff: diff, repair_receipt: { status: "validated_not_applied" } } };
  const fetcher = vi.fn(async (url: string) => response(url.endsWith("/receipts") ? { attempts: [result] } : result));
  vi.stubGlobal("fetch", fetcher);
  render(<ModelDraftRepair state={jointState()} disabled={false} hasLocalChanges={false} onLoad={onLoad} onLoadJoint={onLoadJoint} onBusyChange={vi.fn()} onConflict={vi.fn()} />);
  fireEvent.click(screen.getByRole("button", { name: "定向模型修复" }));
  expect(fetcher).not.toHaveBeenCalled();
  fireEvent.click(screen.getByRole("button", { name: "刷新调用回执" }));
  fireEvent.click(await screen.findByRole("button", { name: "查看建议与回执" }));
  fireEvent.click(await screen.findByRole("button", { name: "载入人工编辑区" }));
  expect(onLoadJoint).toHaveBeenCalledWith(edit);
  expect(onLoad).not.toHaveBeenCalled();
  expect(fetcher.mock.calls.every(([url]) => url.includes("/receipts"))).toBe(true);
});

it("keeps persisted call evidence after a successful generation response without that evidence", async () => {
  const evidence = { version: 1, omitted_calls: 0, calls: [{ call_sequence: 1, stage: "task_plan" }, { call_sequence: 2, stage: "capability_compile" }] };
  vi.stubGlobal("fetch", vi.fn(async (input: RequestInfo | URL) => {
    const url = String(input);
    if (url === "/api/meta-agent/capabilities") return response({ version: "test", nodes: [], middleware: [], external_xperts: [], toolsets: [], plugins: [], prompt_profiles: [], default_scope: {} });
    if (url.startsWith("/api/xperts?") || url.startsWith("/api/runtime/authoring-proposals?")) return response({ items: [] });
    const candidate = { name: "本次候选", tags: [], starters: [], draft: { workflow: { nodes: [], edges: [] } } };
    if (url === "/api/meta-agent/generate-xpert-candidate") return response({ proposal_id: "new", candidate, validation: { valid: false }, warnings: [], repair_used: false });
    if (url === "/api/runtime/authoring-proposals/new") return response({ proposal_id: "new", revision: 1, kind: "xpert_create", status: "pending", validation: { valid: false }, payload: { ...candidate,
      meta_planner_report: { candidate_origin: "server_synthesized_fallback", validation: { valid: false }, generation_evidence: evidence } } });
    if (url === "/api/meta-agent/authoring/proposals/new") return response({ mode: "recovery", proposal_id: "new", can_author: false, can_approve: false, recovery: { status: "unavailable", executable: false } });
    throw new Error(`Unexpected request ${url}`);
  }));
  render(<MemoryRouter><MetaPlannerV2 /></MemoryRouter>);
  fireEvent.change(screen.getByRole("textbox", { name: "目标" }), { target: { value: "请处理本次合成任务并给出核对结果" } });
  await waitFor(() => expect(screen.getByRole("button", { name: "生成候选智能体" })).toBeEnabled());
  fireEvent.click(screen.getByRole("button", { name: "生成候选智能体" }));
  expect(await screen.findByText(/2\/3 次规划尝试/)).toBeInTheDocument();
  expect(screen.getAllByText(/实际 Token：未验证/)).toHaveLength(2);
});

it("keeps the known call receipt when an explicit candidate reload also fails", async () => {
  const receipt = { contract_version: "modelmirror-provider-workload-routing-v1", entry_id: "meta_agent", routing_mode: "managed_required",
    run_reference: "run_synthetic", status: "passed", call_count: 1, reason_codes: [],
    calls: [{ call_sequence: 1, model_id: "test/model", status: "passed", dispatched: true, total_tokens: 17 }] };
  const fetcher = vi.fn(async (input: RequestInfo | URL) => {
    const url = String(input);
    if (url === "/api/meta-agent/capabilities") return response({ version: "test", nodes: [], middleware: [], external_xperts: [], toolsets: [], plugins: [], prompt_profiles: [], default_scope: {} });
    if (url.startsWith("/api/xperts?") || url.startsWith("/api/runtime/authoring-proposals?")) return response({ items: [] });
    if (url === "/api/meta-agent/generate-xpert-candidate") return response({ proposal_id: "retained", candidate: { name: "本次候选", draft: { workflow: { nodes: [], edges: [] } } }, validation: { valid: true }, warnings: [], provider_route_receipts: receipt });
    if (url === "/api/runtime/authoring-proposals/retained") return response({ detail: "合成加载失败" }, 500);
    throw new Error(`Unexpected request ${url}`);
  });
  vi.stubGlobal("fetch", fetcher);
  render(<MemoryRouter><MetaPlannerV2 /></MemoryRouter>);
  fireEvent.change(screen.getByRole("textbox", { name: "目标" }), { target: { value: "请生成合成任务，用于验证候选重载" } });
  await waitFor(() => expect(screen.getByRole("button", { name: "生成候选智能体" })).toBeEnabled());
  fireEvent.click(screen.getByRole("button", { name: "生成候选智能体" }));
  fireEvent.click(await screen.findByRole("button", { name: "重新加载本次候选" }));
  await waitFor(() => expect(screen.getByRole("button", { name: "重新加载本次候选" })).toBeEnabled());
  expect(screen.getByText("1 次模型调用")).toBeInTheDocument();
  expect(fetcher.mock.calls.filter(([url]) => String(url).includes("generate-xpert"))).toHaveLength(1);
  expect(fetcher.mock.calls.filter(([url]) => String(url).endsWith("/retained"))).toHaveLength(2);
});

it("discards old candidate controls when a new request stops for clarification", async () => {
  const fetcher = vi.fn(async (input: RequestInfo | URL) => {
    const url = String(input);
    if (url === "/api/meta-agent/capabilities") return response({ version: "test", nodes: [], middleware: [], external_xperts: [], toolsets: [], plugins: [], prompt_profiles: [], default_scope: {} });
    if (url.startsWith("/api/xperts?")) return response({ items: [] });
    if (url.startsWith("/api/runtime/authoring-proposals?")) return response({ items: [{ proposal_id: "old" }] });
    if (url === "/api/runtime/authoring-proposals/old") return response({ proposal_id: "old", revision: 1, kind: "xpert_create", status: "pending", validation: { valid: false }, payload: { name: "上次候选", tags: [], starters: [], draft: { workflow: { nodes: [], edges: [] } }, meta_planner_report: { candidate_origin: "server_synthesized_fallback", validation: { valid: false } } } });
    if (url === "/api/meta-agent/authoring/proposals/old") return response({ mode: "recovery", proposal_id: "old", can_author: false, can_approve: false, recovery: { status: "unavailable", executable: false, reason: "旧产物不可恢复" } });
    if (url === "/api/meta-agent/generate-xpert-candidate") return response(clarification, 422);
    throw new Error(`Unexpected request ${url}`);
  });
  vi.stubGlobal("fetch", fetcher);
  render(<MemoryRouter><MetaPlannerV2 /></MemoryRouter>);
  await screen.findByText("旧产物不可恢复");
  fireEvent.change(screen.getByRole("textbox", { name: "目标" }), { target: { value: "请帮我处理业务需求并给出结果" } });
  fireEvent.click(screen.getByRole("button", { name: "生成候选智能体" }));
  const result = await screen.findByLabelText("本次生成结果");
  expect(within(result).getByRole("heading", { name: "需要澄清" })).toBeInTheDocument();
  expect(screen.queryByRole("button", { name: "批准并写入草稿" })).not.toBeInTheDocument();
  expect(screen.queryByText("旧产物不可恢复")).not.toBeInTheDocument();
  expect(screen.getByRole("button", { name: "查看之前的候选（非本次结果）" })).toBeInTheDocument();
  expect(fetcher.mock.calls.filter(([url]) => String(url).includes("generate-xpert"))).toHaveLength(1);
});
