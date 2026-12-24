import { describe, expect, it } from "vitest";
import { models } from "./models";

describe("December 24 catalog refresh", () => {
  const byId = new Map(models.map((model) => [model.id, model]));

  it("places December 24 additions below the first six rows with specialized contracts", () => {
    for (const id of [
      "anthropic/claude-opus-5.6",
      "anthropic/claude-sonnet-5.6",
      "google/gemini-helium",
      "deepseek/deepseek-v4.1-flash-1214",
      "sourceful/riverflow-v2.7-pro",
      "meta/muse-image-2",
      "recraft/remove-background",
      "bytedance/seedance-2.6",
      "bytedance/seedance-2.6-flash",
      "tbc/mischief-2",
      "meta/muse-video-2",
      "google/lyria-4",
      "scaledown/toolcall-fast",
      "inworld/inworld-stt-1.5",
      "mistralai/voxtral-small-transcribe-3-1",
      "mistralai/voxtral-mini-transcribe-3-1",
      "stepfun/stepaudio-3-asr-max",
      "elevenlabs/scribe-v3",
      "resembleai/chatterbox-multilingual",
      "inworld/inworld-tts-2-flash",
      "mistralai/voxtral-mini-tts-3-1",
      "stepfun/stepaudio-3-tts",
      "fish-audio/s3-pro",
      "google/gemini-decision-2",
      "typesafe/jev-1.16",
    ]) {
      expect(models.filter((m) => m.id === id)).toHaveLength(1);
      expect(models.findIndex((m) => m.id === id)).toBeGreaterThanOrEqual(20);
    }

    expect(byId.get("sourceful/riverflow-v2.7-pro")).toMatchObject({
      primary_operation: "generate_image",
      ui_entrypoint: "multimodal",
      interaction_status: "ready",
      pricing_basis: "media",
    });

    expect(byId.get("meta/muse-image-2")).toMatchObject({
      primary_operation: "generate_image",
      ui_entrypoint: "multimodal",
      interaction_status: "ready",
      pricing_basis: "media",
      media_pricing: { unit: "image", usd: 0.01 },
    });

    expect(byId.get("recraft/remove-background")).toMatchObject({
      primary_operation: "generate_image",
      ui_entrypoint: "planned",
      interaction_status: "planned",
      pricing_basis: "media",
      media_pricing: { unit: "image", usd: 0.01 },
    });

    for (const id of [
      "bytedance/seedance-2.6",
      "bytedance/seedance-2.6-flash",
      "tbc/mischief-2",
      "meta/muse-video-2",
    ]) {
      expect(byId.get(id)).toMatchObject({
        primary_operation: "generate_video",
        ui_entrypoint: "planned",
        interaction_status: "planned",
        pricing_basis: "media",
      });
    }

    expect(byId.get("google/lyria-4")).toMatchObject({
      primary_operation: "generate_audio",
      ui_entrypoint: "planned",
      interaction_status: "planned",
      pricing_basis: "media",
    });

    expect(byId.get("scaledown/toolcall-fast")).toMatchObject({
      ui_entrypoint: "planned",
      interaction_status: "planned",
    });

    expect(byId.get("fish-audio/s3-pro")).toMatchObject({
      primary_operation: "synthesize_speech",
      interaction_status: "planned",
      pricing_basis: "media",
      media_pricing: { unit: "utf8_byte_million", usd: 15 },
    });

    for (const id of [
      "mistralai/voxtral-small-transcribe-3-1",
      "mistralai/voxtral-mini-transcribe-3-1",
    ]) {
      expect(byId.get(id)?.serving_variants).toEqual(
        expect.arrayContaining([
          expect.objectContaining({
            type: "batch",
            catalog_id: `${id}:batch`,
            endpoint: "/v1/audio/transcriptions",
            media_pricing: expect.objectContaining({ unit: "audio_hour" }),
          }),
        ]),
      );
    }

    expect(
      byId.get("morph/morph-v3-fast")?.serving_variants.some((v) => v.type === "batch"),
    ).toBe(false);
  });
});
