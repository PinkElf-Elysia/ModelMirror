import { afterAll, describe, expect, it, vi } from "vitest";
import { models, supportsBatchSubmission } from "./models";

vi.hoisted(() => {
  vi.useFakeTimers({ toFake: ["Date"] });
  vi.setSystemTime(new Date("2026-12-12T03:48:08Z"));
});
afterAll(() => vi.useRealTimers());

const byId = new Map(models.map((model) => [model.id, model]));
const batchFor = (id: string) => byId.get(id)?.serving_variants.find((v) => v.type === "batch");

describe("December 11 OpenRouter snapshot", () => {
  it("promotes Astra 6.3 while keeping its previous version and Batch out of the flagship row", () => {
    const id = "openai/gpt-6.3-astra";
    expect(models[1]).toMatchObject({
      id, context_length: 1_050_000, catalog_status: "live", ui_entrypoint: "chat",
      input_modalities: ["file", "image", "text", "audio"], output_modalities: ["text"],
      reasoning_declared: true, pricing: { input: 8, output: 40 },
      pricing_overrides: [{ min_prompt_tokens: 272_000, pricing: { input: 16, output: 60 } }],
    });
    expect(models.filter((m) => m.id === id)).toHaveLength(1);
    expect(models.findIndex((m) => m.id === "openai/gpt-6.2-astra")).toBeGreaterThanOrEqual(20);
    expect(byId.has(id + ":batch")).toBe(false);
    const batch = batchFor(id)!;
    expect(batch).toMatchObject({
      catalog_id: id + ":batch", request_model_id: id, endpoint: "/v1/chat/completions",
      input_modalities: ["text"], output_modalities: ["text"], pricing: { input: 4, output: 20 },
      pricing_overrides: [{ min_prompt_tokens: 272_000, pricing: { input: 8, output: 30 } }],
    });
    expect(supportsBatchSubmission(batch)).toBe(true);
  });

  it.each([
    ["cloudflare/clef-2", "decide", "decisions", 0.24],
    ["nvidia/nemotron-3.5-embed-1b", "embed", "rag", 0.015],
    ["nvidia/nemotron-3.5-rerank-8b", "rerank", "rag", 0.05],
  ] as const)("keeps %s in its dedicated workflow", (id, operation, entrypoint, price) => {
    expect(models.findIndex((m) => m.id === id)).toBeGreaterThanOrEqual(20);
    expect(byId.get(id)).toMatchObject({
      primary_operation: operation, ui_entrypoint: entrypoint, catalog_status: "live",
      input_modalities: ["text", "image"], pricing_basis: "token", pricing: { output: 0 },
    });
    expect(byId.get(id)?.pricing.input).toBeCloseTo(price, 6);
    if (id.startsWith("nvidia/")) expect(byId.get(id + ":free")?.pricing_basis).toBe("free");
  });

  it.each([["small", 0.12], ["mini", 0.105]] as const)(
    "prices Voxtral %s Batch by audio hour without allowing text submission",
    (size, usd) => {
      const id = "mistralai/voxtral-" + size + "-transcribe-3-0";
      const batch = batchFor(id)!;
      expect(batch).toMatchObject({
        catalog_id: id + ":batch", request_model_id: id, endpoint: "/v1/audio/transcriptions",
        input_modalities: ["audio"], output_modalities: ["transcription"],
        media_pricing: { unit: "audio_hour", usd }, pricing: { input: 0, output: 0 },
      });
      expect(supportsBatchSubmission(batch)).toBe(false);
    },
  );

  it("separates expired records, delistings and withdrawn Batch tiers at capture time", () => {
    const counted = models.filter((m) => m.catalog_counted);
    expect(counted).toHaveLength(921);
    expect(counted.filter((m) => m.catalog_status === "live")).toHaveLength(658);
    expect(counted.filter((m) => m.catalog_status === "uncertain")).toHaveLength(190);
    expect(counted.filter((m) => m.catalog_status === "expired")).toHaveLength(73);
    expect(byId.get("tencent/hy3")).toMatchObject({ active: true, catalog_status: "uncertain" });
    for (const id of ["openai/gpt-5", "openai/gpt-5-mini", "openai/gpt-5-nano"]) {
      expect(byId.get(id)).toMatchObject({ active: true, catalog_status: "live" });
      expect(batchFor(id)).toBeUndefined();
    }
    for (const id of ["liquid/d1.2-ultra", "openai/gpt-5-image", "openai/gpt-5-pro", "openai/o3", "openai/o3-pro"]) {
      expect(byId.get(id)).toMatchObject({ active: false, catalog_status: "expired" });
      expect(batchFor(id)).toBeUndefined();
    }
  });
});
