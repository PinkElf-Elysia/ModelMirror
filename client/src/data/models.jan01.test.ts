import { afterAll, describe, expect, it, vi } from "vitest";
import { jobCapabilityOptions } from "./filterOptions";
import { models } from "./models";

vi.hoisted(() => {
  vi.useFakeTimers({ toFake: ["Date"] });
  vi.setSystemTime(new Date("2027-01-01T12:54:27Z"));
});
afterAll(() => vi.useRealTimers());

const byId = new Map(models.map((model) => [model.id, model]));

describe("January 1 2027 OpenRouter snapshot", () => {
  it("replaces Claude Opus 5.5 with Claude Opus 5.6 in the front six rows", () => {
    expect(models[4]?.id).toBe("anthropic/claude-opus-5.6");
    expect(models.filter((m) => m.id === "anthropic/claude-opus-5.6")).toHaveLength(1);
    expect(models.findIndex((m) => m.id === "anthropic/claude-opus-5.5")).toBeGreaterThanOrEqual(20);
    expect(byId.get("anthropic/claude-opus-5.6")?.catalog_status).toBe("live");
    expect(
      byId
        .get("anthropic/claude-opus-5.6")
        ?.serving_variants.some((v) => v.catalog_id === "anthropic/claude-opus-5.6:batch"),
    ).toBe(true);
  });

  it("includes Alpha 3D model tencent/hy-3d-3.6 as an uncounted planned 3D card", () => {
    const hy3d = byId.get("tencent/hy-3d-3.6");
    expect(hy3d).toMatchObject({
      id: "tencent/hy-3d-3.6",
      canonical_slug: "tencent/hy-3d-3.6-20261127",
      provider: "Tencent",
      model_author: "Tencent",
      input_modalities: ["text", "image"],
      output_modalities: ["3d"],
      operations: ["generate_3d"],
      job_capabilities: ["model_3d_generation"],
      primary_operation: "generate_3d",
      interaction_status: "planned",
      ui_entrypoint: "planned",
      pricing_status: "dynamic",
      pricing_basis: "request",
      catalog_status: "live",
      catalog_counted: false,
      openrouter_market: {
        author: "tencent",
        providers: ["Tencent"],
      },
    });
    expect(models.findIndex((m) => m.id === "tencent/hy-3d-3.6")).toBeGreaterThanOrEqual(20);
    expect(jobCapabilityOptions.some((opt) => opt.value === "model_3d_generation")).toBe(true);
  });

  it("adds paid langchain/raven-1 Decisions, new chat/TEE models, and reconciles Jan 1 totals", () => {
    expect(byId.get("langchain/raven-1")).toMatchObject({
      catalog_status: "live",
      catalog_counted: true,
      operations: ["decide"],
      primary_operation: "decide",
      ui_entrypoint: "decisions",
      interaction_status: "ready",
      context_length: 5_000_000,
    });
    expect(byId.get("langchain/raven-1:free")).toMatchObject({
      catalog_status: "uncertain",
      active: true,
    });

    for (const id of [
      "moonshotai/kimi-k3.2-flash",
      "tencent/hy4.1-flash",
      "tencent/hy4.1-flash:tee",
      "meta/muse-glimmer-1.5:tee",
      "z-ai/glm-5.4:tee",
      "qwen/qwen3-coder-next:tee",
      "deepseek/deepseek-v3.2:tee",
      "qwen/qwen3-vl-30b-a3b-instruct:tee",
      "openai/gpt-oss-120b:tee",
      "qwen/qwen3-30b-a3b-instruct-2507:tee",
      "mistralai/mistral-nemo:tee",
    ]) {
      expect(byId.get(id)).toMatchObject({
        catalog_status: "live",
        catalog_counted: true,
        primary_operation: "chat",
        ui_entrypoint: "chat",
      });
      expect(models.findIndex((m) => m.id === id)).toBeGreaterThanOrEqual(20);
    }

    const counted = models.filter((m) => m.catalog_counted);
    expect(counted).toHaveLength(993);
    expect(counted.filter((m) => m.catalog_status === "live")).toHaveLength(693);
    expect(counted.filter((m) => m.catalog_status === "uncertain")).toHaveLength(207);
    expect(counted.filter((m) => m.catalog_status === "expired")).toHaveLength(93);

    const batchIds = models.flatMap((m) =>
      m.serving_variants.filter((v) => v.type === "batch").map((v) => v.catalog_id),
    );
    expect(batchIds).toHaveLength(106);
    expect(batchIds).not.toContain("anthropic/claude-opus-4.1:batch");
    expect(batchIds).not.toContain("mistralai/codestral-2508:batch");
  });
});
