import { fireEvent, render, screen, waitFor } from "@testing-library/react";
import { MemoryRouter, Route, Routes } from "react-router-dom";
import { afterEach, describe, expect, it, vi } from "vitest";
import { models } from "../data/models";
import DecisionPage from "./DecisionPage";
import ImageGenerationWorkspace from "../components/ImageGenerationWorkspace";

afterEach(() => vi.unstubAllGlobals());

function renderDecision(id: string) {
  render(
    <MemoryRouter initialEntries={[`/decisions/${encodeURIComponent(id)}`]}>
      <Routes>
        <Route path="/decisions/:modelId" element={<DecisionPage />} />
      </Routes>
    </MemoryRouter>,
  );
}

describe("December dedicated workspaces", () => {
  it("separates Sage 2's output charge from the input estimate", () => {
    renderDecision("levanto/sage2");
    expect(screen.getByText(/输入约 \$/)).toBeInTheDocument();
    expect(screen.getByText(/输出另按 \$1\.000 \/ M 计费/)).toBeInTheDocument();
    expect(screen.queryByText(/输出定价为 \$0/)).toBeNull();
  });

  it("shows the Raven trajectory format and concrete limits", () => {
    renderDecision("langchain/raven-1:free");
    expect(screen.getByText(/智能体运行轨迹.*16 项.*10 级/)).toBeInTheDocument();
  });

  it("quotes Muse Image 2 per output even with reference images", async () => {
    const model = models.find((m) => m.id === "meta/muse-image-2")!;
    vi.stubGlobal("fetch", vi.fn().mockResolvedValue(Response.json({ profiles: [{
      model_id: model.id, operation: "generate_image", interaction_status: "ready",
      supported_parameters: { n: { min: 1, max: 10 }, input_references: { min: 0, max: 10 } },
      pricing: [{ billable: "output_image", unit: "image", cost_usd: 0.01 }],
    }] })));
    render(<MemoryRouter><ImageGenerationWorkspace model={model} /></MemoryRouter>);
    expect(await screen.findByRole("button", { name: "生成图片 · 预计 $0.01" })).toBeDisabled();
    fireEvent.change(screen.getByLabelText("生成数量"), { target: { value: "3" } });
    fireEvent.change(screen.getByLabelText("选择图片"), {
      target: { files: [new File(["image"], "reference.png", { type: "image/png" })] },
    });
    expect(screen.getByText(/reference\.png/)).toBeInTheDocument();
    expect(screen.getByRole("button", { name: "生成图片 · 预计 $0.03" })).toBeInTheDocument();
  });

  it("binds Prism to a fixed detection question and checks the input length", async () => {
    const fetchMock = vi.fn().mockResolvedValue(Response.json({ answers: { is_ai: true } }));
    vi.stubGlobal("fetch", fetchMock);
    renderDecision("morph/prism");
    const input = screen.getByLabelText("待检测文本");
    const submit = screen.getByRole("button", { name: "提交决策" });
    expect(screen.getAllByRole("textbox")).toHaveLength(1);
    fireEvent.change(input, { target: { value: "test   ".repeat(24) } });
    expect(submit).toBeDisabled();
    const state = "test ".repeat(25);
    fireEvent.change(input, { target: { value: state } });
    fireEvent.click(submit);
    await screen.findByText("类型化结果");
    expect(fetchMock.mock.calls[0][0]).toBe("/api/decisions");
    expect(JSON.parse(fetchMock.mock.calls[0][1].body)).toEqual({
      model: "morph/prism", state,
      questions: { is_ai: {
        type: "noul", instructions: "Was this text written by an AI model?",
        criteria: { true: "Written by an AI model", false: "Written by a human" },
      } },
    });
  });

  it("limits Drex Max v2 to 16 questions", () => {
    renderDecision("nace-ai/drex-max-v2");
    fireEvent.change(screen.getByLabelText("状态"), { target: { value: "测试" } });
    const questions = screen.getByLabelText(/类型化问题/);
    const submit = screen.getByRole("button", { name: "提交决策" });
    const example = JSON.parse((questions as HTMLTextAreaElement).value).priority;
    const setCount = (count: number) => fireEvent.change(questions, {
      target: { value: JSON.stringify(Object.fromEntries(Array.from({ length: count }, (_, i) => [i, example]))) },
    });
    setCount(17);
    expect(submit).toBeDisabled();
    setCount(16);
    expect(submit).toBeEnabled();
  });

  it.each([
    { pricing: [], estimate: "$0.01" },
    { pricing: [{ billable: "output_image", unit: "image", cost_usd: 0.02 }], estimate: "$0.02" },
  ])("quotes Recraft at $estimate and submits just the original", async ({ pricing, estimate }) => {
    const model = models.find((m) => m.id === "recraft/remove-background")!;
    const fetchMock = vi.fn()
      .mockResolvedValueOnce(Response.json({ profiles: [{
        model_id: model.id, operation: "generate_image", interaction_status: "ready",
        supported_parameters: { input_references: { min: 1, max: 1 } }, pricing,
      }] }))
      .mockResolvedValueOnce(Response.json({ error: "测试响应" }, { status: 422 }));
    vi.stubGlobal("fetch", fetchMock);
    render(<MemoryRouter><ImageGenerationWorkspace model={model} /></MemoryRouter>);
    const submit = await screen.findByRole("button", { name: `移除背景 · 预计 ${estimate}` });
    expect(screen.queryByRole("textbox")).toBeNull();
    expect(submit).toBeDisabled();
    const input = screen.getByLabelText("选择图片");
    expect(input).not.toHaveAttribute("multiple");
    const file = new File(["image"], "original.png", { type: "image/png" });
    fireEvent.change(input, { target: { files: [file] } });
    fireEvent.click(submit);
    await waitFor(() => expect(screen.getByText("测试响应")).toBeInTheDocument());
    expect(fetchMock.mock.calls[1][0]).toBe("/api/multimodal/image/generations");
    const form = fetchMock.mock.calls[1][1].body as FormData;
    expect([...form.keys()]).toEqual(["model_id", "reference_images"]);
    expect(form.get("model_id")).toBe(model.id);
    expect(form.get("reference_images")).toBe(file);
  });
});
