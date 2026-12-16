import { afterAll, describe, expect, it, vi } from "vitest";
import { models, supportsBatchSubmission } from "./models";

vi.hoisted(() => {
  vi.useFakeTimers({ toFake: ["Date"] });
  vi.setSystemTime(new Date("2026-12-15T09:16:59Z"));
});
afterAll(() => vi.useRealTimers());

const byId = new Map(models.map((model) => [model.id, model]));

describe("December 15 catalog", () => {
  it("replaces 1017 in place while keeping 1214 Batch text-only and independently priced", () => {
    const id = "deepseek/deepseek-v4.1-flash-1214";
    const flash = models[3]!;
    expect(flash).toMatchObject({
      id, context_length: 1_048_576, input_modalities: ["text", "image"],
      ui_entrypoint: "chat", reasoning_declared: true,
      supported_parameters: expect.arrayContaining(["tools", "parallel_tool_calls"]),
    });
    expect(flash.pricing.input).toBeCloseTo(0.018, 6);
    expect(flash.pricing.output).toBeCloseTo(0.38, 6);
    expect(byId.has(id + ":batch")).toBe(false);
    const batch = flash.serving_variants.find((v) => v.type === "batch")!;
    expect(batch).toMatchObject({
      catalog_id: id + ":batch", request_model_id: id, endpoint: "/v1/chat/completions",
      input_modalities: ["text"], output_modalities: ["text"],
    });
    expect(batch.pricing.input).toBeCloseTo(0.05, 6);
    expect(batch.pricing.output).toBeCloseTo(0.2, 6);
    expect(supportsBatchSubmission(batch)).toBe(true);
    expect(models.findIndex((m) => m.id === "deepseek/deepseek-v4.1-flash-1017")).toBeGreaterThanOrEqual(20);
  });

  it.each(["z-ai/glm-5.3:free", "~z-ai/glm-latest:free"])("keeps %s separate from paid GLM", (id) => {
    expect(byId.get(id)).toMatchObject({
      input_modalities: ["text"], ui_entrypoint: "chat", context_length: 1_048_576,
      pricing: { input: 0, output: 0 }, catalog_counted: true,
    });
    expect(byId.get(id.replace(":free", ""))?.pricing.input).toBeGreaterThan(0);
  });

  it("uses dedicated operations and per-unit prices", () => {
    for (const id of ["morph/prism", "nace-ai/drex-max-v2"]) {
      expect(byId.get(id)).toMatchObject({ operations: ["decide"], ui_entrypoint: "decisions" });
    }
    expect(byId.get("recraft/remove-background")).toMatchObject({
      input_modalities: ["image"], primary_operation: "generate_image", ui_entrypoint: "multimodal",
      media_pricing: { unit: "image", usd: 0.01 },
    });
    expect(byId.get("stepfun/stepaudio-3-tts")).toMatchObject({
      primary_operation: "synthesize_speech", media_pricing: { unit: "character_million", usd: 14 },
    });
    expect(byId.get("stepfun/stepaudio-3-asr-max")).toMatchObject({
      primary_operation: "transcribe", media_pricing: { unit: "audio_hour", usd: 0.60012 },
    });
  });

  it("retains Ling VL at expiry even when still listed upstream", () => {
    const counted = models.filter((m) => m.catalog_counted);
    expect(new Set(counted.map((m) => m.id)).size).toBe(929);
    expect(counted.filter((m) => m.catalog_status === "live")).toHaveLength(665);
    expect(counted.filter((m) => m.catalog_status === "uncertain")).toHaveLength(190);
    expect(counted.filter((m) => m.catalog_status === "expired")).toHaveLength(74);
    expect(byId.get("inclusionai/ling-3.0-flash-vl")).toMatchObject({ catalog_status: "expired", active: false });
  });
});
