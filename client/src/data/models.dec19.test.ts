import { afterAll, describe, expect, it, vi } from "vitest";
import { models, supportsBatchSubmission } from "./models";

vi.hoisted(() => {
  vi.useFakeTimers({ toFake: ["Date"] });
  vi.setSystemTime(new Date("2026-12-20T05:17:05Z"));
});
afterAll(() => vi.useRealTimers());

const byId = new Map(models.map((model) => [model.id, model]));
const decisions = [
  "levanto/sage2",
  "typesafe/jev-1.16",
  "langchain/raven-1:free",
  "perplexity/guardian-1-decider",
  "nvidia/nemotron-3.5-decision-8b",
  "nvidia/nemotron-3.5-decision-8b:free",
  "~perplexity/guardian-decider-latest",
  "google/gemini-decision-2",
  "~google/gemini-decision-latest",
  "liquid/d1.3",
  "celeris/celeris-1.1-decision",
];

describe("December 19 catalog", () => {
  it("replaces only the Luna and Seedance slots and retains both older models", () => {
    expect(models[8]?.id).toBe("google/gemini-helium");
    expect(models[10]?.id).toBe("bytedance/seedance-2.6");
    const ordinary = [
      "openai/gpt-6-luna", "bytedance/seedance-2.5", ...decisions,
      "prime-intellect/intellect-4",
      "prime-intellect/intellect-4:free",
      "meta/muse-glimmer-1.5",
      "~google/gemini-helium-latest",
      "mistralai/mistral-5-nano",
      "mistralai/mistral-5-flash",
      "nex-agi/nex-ic",
      "meta/muse-image-2",
      "meta/muse-video-2",
      "google/lyria-4",
      "juice/juice-1",
      "scaledown/toolcall-fast:free",
      "deepseek/deepseek-v4.1-flash-1214:tee",
      "meta/muse-ember-1.1",
      "fish-audio/s3-pro",
      "moonshotai/kimi-k3:tee",
      "~moonshotai/kimi-latest:tee",
    ];
    for (const id of ordinary) {
      expect(models.findIndex((m) => m.id === id), id).toBeGreaterThanOrEqual(20);
      expect(byId.get(id)?.catalog_status, id).toBe("live");
    }
  });

  it("keeps Helium multimedia chat separate from its text-only Batch price and alias", () => {
    const id = "google/gemini-helium";
    const helium = byId.get(id)!;
    expect(helium).toMatchObject({
      context_length: 1_048_576, ui_entrypoint: "chat", pricing: { input: 1.5, output: 7.5 },
      input_modalities: expect.arrayContaining(["text", "audio", "image", "file", "video"]),
    });
    const batch = helium.serving_variants.find((v) => v.type === "batch")!;
    expect(batch).toMatchObject({
      catalog_id: id + ":batch", request_model_id: id, input_modalities: ["text"], output_modalities: ["text"],
      pricing: { input: 0.75, output: 3.75 },
    });
    expect(supportsBatchSubmission(batch)).toBe(true);
    expect(models.some((model) => model.id.endsWith(":batch"))).toBe(false);
    expect(models.flatMap((m) => m.serving_variants.filter((v) => v.type === "batch"))).toHaveLength(103);
  });

  it("uses the dedicated workspaces and billing units", () => {
    for (const id of decisions) {
      expect(byId.get(id), id).toMatchObject({ operations: ["decide"], ui_entrypoint: "decisions" });
    }
    expect(byId.get("scaledown/toolcall-fast:free")?.ui_entrypoint).toBe("planned");
    for (const id of ["bytedance/seedance-2.6", "meta/muse-video-2"]) {
      expect(byId.get(id)).toMatchObject({ primary_operation: "generate_video", ui_entrypoint: "multimodal" });
    }
    expect(byId.get("meta/muse-image-2")).toMatchObject({
      primary_operation: "generate_image", ui_entrypoint: "multimodal", media_pricing: { unit: "image", usd: 0.01 },
    });
    expect(byId.get("google/lyria-4")?.operations).toEqual(["generate_audio"]);
    expect(byId.get("fish-audio/s3-pro")).toMatchObject({
      primary_operation: "synthesize_speech", media_pricing: { unit: "utf8_byte_million", usd: 15 },
    });
  });

  it("does not apply superseded DeepSeek time windows to current flat pricing", () => {
    const flash = byId.get("deepseek/deepseek-v4.1-flash-1214")!;
    expect(flash.pricing_time_windows).toEqual([]);
    expect(flash.pricing).toEqual({ input: 0.034, output: 0.6 });
    expect(byId.get("~deepseek/deepseek-flash-latest")?.pricing_time_windows).toEqual([]);
  });

  it("retains expired entries after upstream delisting", () => {
    const counted = models.filter((m) => m.catalog_counted);
    expect(counted).toHaveLength(959);
    expect(new Set(counted.map((m) => m.id)).size).toBe(959);
    expect(counted.filter((m) => m.catalog_status === "live")).toHaveLength(684);
    expect(counted.filter((m) => m.catalog_status === "uncertain")).toHaveLength(199);
    expect(counted.filter((m) => m.catalog_status === "expired")).toHaveLength(76);
    for (const id of ["nace-ai/drex-max", "nace-ai/drex-max-finance"]) {
      expect(byId.get(id)).toMatchObject({ catalog_status: "expired", active: false });
    }
  });
});
