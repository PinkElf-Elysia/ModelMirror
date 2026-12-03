import { describe, expect, it } from "vitest";
import { models } from "./models";

describe("December 1 catalog refresh", () => {
  const byId = new Map(models.map((model) => [model.id, model]));

  it("keeps specialist contracts separate from ordinary chat", () => {
    expect(byId.get("scaledown/toolcall:free")).toMatchObject({
      interaction_status: "planned", ui_entrypoint: "planned",
    });
    expect(byId.get("liquid/d1.3-ultra")).toMatchObject({
      primary_operation: "decide", ui_entrypoint: "decisions",
      pricing: { input: expect.closeTo(0.042, 9), output: 0 },
    });
    expect(byId.get("microsoft/azure-llm-speech")).toMatchObject({
      primary_operation: "transcribe", pricing_basis: "media",
      media_pricing: { unit: "audio_hour", usd: 0.36 },
    });
  });

  it("does not attach withdrawn serving IDs or treat aliases as Batch", () => {
    for (const id of ["z-ai/glm-5.2", "anthropic/claude-sonnet-4.5"]) {
      expect(byId.has(id)).toBe(true);
      expect(byId.get(id)?.serving_variants.some((variant) => variant.catalog_id === `${id}:batch`)).toBe(false);
    }
    for (const id of [
      "~google/gemini-hydrogen-latest", "~google/gemini-carbon-latest",
      "~google/gemini-neon-latest", "~moonshotai/kimi-pro-latest",
    ]) {
      expect(byId.get(id)).toMatchObject({ catalog_counted: true, ui_entrypoint: "chat" });
      expect(byId.get(id)?.serving_variants).toMatchObject([
        { type: "realtime", catalog_id: id, request_model_id: id },
      ]);
    }
  });
});
