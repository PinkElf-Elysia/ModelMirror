import { describe, expect, it } from "vitest";
import { models } from "./models";

const byId = new Map(models.map((model) => [model.id, model]));

describe("December 10 OpenRouter refresh", () => {
  it.each([
    "google/gemini-nano-banana-3",
    "recraft/recraft-v2",
    "black-forest-labs/flux-3-1-image",
  ])("routes %s through the image workspace", (id) => {
    expect(byId.get(id)).toMatchObject({
      primary_operation: "generate_image",
      ui_entrypoint: "multimodal",
      interaction_status: "ready",
    });
    expect(models.findIndex((model) => model.id === id)).toBeGreaterThanOrEqual(20);
  });

  it.each([
    "openai/gpt-image-2.6-sunburst", "openai/gpt-image-2.6-flare",
    "google/gemini-nano-banana-2.1", "openai/gpt-image-2.5-sunburst",
    "openai/gpt-image-2.5-flare", "x-ai/grok-imagine-image-2.0",
    "google/gemini-3.1-flash-lite-image",
  ])("records %s Batch as image output without a model card", (id) => {
    expect(byId.has(`${id}:batch`)).toBe(false);
    expect(byId.get(id)?.serving_variants.find((variant) => variant.type === "batch")).toMatchObject({
      catalog_id: `${id}:batch`,
      request_model_id: id,
      endpoint: "/v1/images/generations",
      output_modalities: ["image"],
    });
  });

  it.each([
    ["cohere/transcribe-2-nano", 0.029988],
    ["cohere/transcribe-2", 0.09],
    ["microsoft/mai-transcribe-2.5", 0.1],
  ])("keeps %s on audio-hour pricing", (id, usd) => {
    expect(byId.get(id)).toMatchObject({
      primary_operation: "transcribe",
      pricing_basis: "media",
      media_pricing: { unit: "audio_hour", usd },
    });
  });
});
