import { afterAll, describe, expect, it, vi } from "vitest";
import {
  DEFAULT_AGENT_BUILDER_MODEL_ID,
  DEFAULT_WORKFLOW_AGENT_MODEL_ID,
} from "./modelOptions";
import { models } from "./models";

vi.hoisted(() => {
  // Project the refreshed catalog onto the fixed November 4 lifecycle clock.
  vi.useFakeTimers({ toFake: ["Date"] });
  vi.setSystemTime(new Date("2026-11-04T08:56:11Z"));
});

afterAll(() => vi.useRealTimers());

const middleModelIds = [
  "sakana/sakana-namazu",
  "upstage/solar-pro4",
  "meta/muse-glimmer-30b",
];

const october13PromotedIds = new Set([
  "google/gemini-4-argon", "openai/gpt-6.2-sol", "anthropic/claude-opus-5.5",
  "anthropic/claude-sonnet-5.5", "openai/gpt-6-luna", "anthropic/claude-haiku-5.5",
]);
function expectRefreshPlacement(modelId: string) {
  const index = models.findIndex((model) => model.id === modelId);
  expect(index).toBeGreaterThanOrEqual(0);
  if (october13PromotedIds.has(modelId)) expect(index).toBeLessThan(20);
  else expect(index).toBeGreaterThanOrEqual(20);
}

const august13ModelIds = [
  "qwen/qwen3-reranker-8b",
  "qwen/qwen3-asr-1.7b",
  "qwen/qwen3-asr-0.6b",
  "x-ai/grok-4.6",
  "bytedance-seed/seedream-5-0-pro",
  "deepgram/flux-tts:free",
  "qwen/qwen3.8-2.4t-a95b",
  "bytedance-seed/seed-2-1-turbo",
  "bytedance-seed/seed-2.0-code",
  "deepseek/deepseek-v4-pro-0813",
  "bytedance/seedance-2.0-mini",
];

const august14ModelIds = [
  "qwen/qwen3-reranker-8b",
  "voyageai/voyage-code-4",
  "google/gemini-3.7-flash",
  "bytedance-seed/seedream-5-0-lite",
  "mistralai/voxtral-mini-3b-2507",
  "mistralai/voxtral-small-24b-2507-stt",
  "nvidia/nemotron-3.5-asr-streaming-multilingual-0.6b",
];

const august16ModelIds = [
  "dots-studio/dots-3-note-preview:free",
  "qwen/qwen3.8-27b",
];

const august20ModelIds = [
  "liquid/lfm-2.5-embedding-350m:free",
  "z-ai/glm-5.3",
  "~z-ai/glm-latest",
];

const august20SecondRefreshModelIds = [
  "stealth/ox-alpha",
  "tencent/hy-mt2-1.8b",
  "tencent/hy-mt2-30b-a3b",
  "black-forest-labs/flux-video-upscale",
];

const august21ModelIds = [
  "meta/muse-spark-1.2-contributor",
  "deepseek/deepseek-v4-flash-vision-exp",
];

const august24VideoModelIds = [
  "alibaba/wan-3.0",
  "heygen/avatar-iv",
];

const august26RecraftStyleModelIds = [
  "recraft/recraft-v4-styles",
  "recraft/recraft-v4-styles-pro-vector",
  "recraft/recraft-v4-styles-vector",
  "recraft/recraft-v4-styles-pro",
];

const august26CatalogDriftModelIds = [
  "z-ai/glm-5.3-flash",
  "tencent/hy-mt2-7b",
  "thinkingmachines/inkling-small:free",
  "thinkingmachines/inkling:free",
  "z-ai/glm-5.2:free",
  "minimax/minimax-m3:free",
  "minimax/minimax-m2.7:free",
];

const august26LatestModelIds = [
  "qwen/qwen3.8-flash",
  "meta/muse-image",
];

const august27LatestModelIds = [
  "alibaba/wan-3.0-prime",
  "inclusionai/ling-3.0-flash-fin:free",
];

const august28LatestModelIds = ["tencent/hy4-preview"];
const august31LatestModelIds = ["ibm-granite/granite-4.2-8b"];
const september1LatestModelIds = [
  "inception/mercury-2.5-preview",
  "anthropic/claude-fable-5.1",
  "minimax/hailuo-3-max",
];

const september3DriftModelIds = [
  "inclusionai/ling-3.0-flash-fin",
  "nvidia/nemotron-3.5-content-safety",
];

const september4ModelIds = [
  "inclusionai/ling-3.0-flash-sante:free",
  "microsoft/mai-image-2.6-flash",
  "microsoft/mai-image-2.6",
  "openai/gpt-6-astra-pro",
  "openai/gpt-6-astra",
];

const september8ModelIds = [
  "openai/gpt-image-2.5-flare",
  "openai/gpt-image-2.5-sunburst",
  "inception/mercury-2.5",
  "nex-agi/nex-n2.5-mini:free",
  "nex-agi/nex-n2.5-pro:free",
  "qwen/qwen3.8-max-0902",
];

const september11ModelIds = [
  "sakana/fugu-ultra-v2",
  "sakana/fugu-max",
  "black-forest-labs/flux-video-edit",
  "inclusionai/ling-3.0-flash-vl:free",
];

const september12ModelIds = [
  "inference-net/schematron-v2-turbo",
  "inference-net/schematron-v2-small",
  "meta/muse-voice-transcribe-1.0",
  "~openai/gpt-astra-latest",
  "~openai/gpt-sol-latest",
  "~openai/gpt-terra-latest",
  "~openai/gpt-luna-latest",
  "inclusionai/ling-3.0-flash-vl",
];

const september17ModelIds = [
  "~deepseek/deepseek-pro-latest",
  "~deepseek/deepseek-flash-latest",
];

const september21ModelIds = [
  "xiaomi/mimo-v2.6-pro-ultraspeed",
  "xiaomi/mimo-v2.6-flash",
  "xiaomi/mimo-v2.6-pro",
  "x-ai/grok-4.7",
  "nex-agi/nex-n2.5-mini",
  "nex-agi/nex-n2.5-pro",
];

const september22ModelIds = [
  "cohere/command-a-plus",
  "openai/gpt-6-luna-pro",
  "openai/gpt-6-luna",
  "openai/gpt-6-sol-pro",
  "openai/gpt-6-sol",
  "inclusionai/ming-image-0.1-design",
  "anthropic/claude-opus-5.5",
  "assemblyai/universal-3-5-pro",
  "qwen/qwen3.8-omni-flash",
];

const september24ModelIds = [
  "upstage/solar-mini4",
  "aion-labs/aion-3.5",
  "aion-labs/aion-3.5-mini",
  "stealth/space-bunny-alpha",
  "recraft/recraft-v4.1-flash",
  "qwen/qwen3.8-max-prime",
  "z-ai/glm-5.3-prime",
  "google/gemini-3.8-flash-tts",
  "google/gemini-3.8-flash-lite-tts",
  "inclusionai/ming-image-0.1-design-layer",
  "fireworks/ember-1",
];

const september30ModelIds = [
  "heygen/heygen-video-1",
  "togethercomputer/tev1-4b-experimental",
  "inception/mercury-decide:free",
  "voyageai/rerank-3-lite",
  "voyageai/rerank-3",
  "openai/gpt-6.1-sol-pro",
  "openai/gpt-6.1-sol",
];

const august28BatchCatalogIds = [
  "mistralai/mistral-medium-3-5:batch",
];

describe("OpenRouter model refresh", () => {
  it("adapts October 8 audio, decisions and Haiku without duplicate Batch cards", () => {
    const tts = ["eleven-flash-v2", "eleven-turbo-v2.5", "eleven-multilingual-v2", "eleven-turbo-v2", "eleven-flash-v2.5", "eleven-v3-conversational", "eleven-v3", "eleven-v4-turbo", "eleven-v4"];
    for (const suffix of tts) {
      const model = models.find((entry) => entry.id === `elevenlabs/${suffix}`);
      expect(model).toMatchObject({ operations: ["synthesize_speech"], pricing_basis: "media", media_pricing: { unit: "character_million" }, catalog_status: "live" });
      expect(models.indexOf(model!)).toBeGreaterThanOrEqual(2 + 6 * 3);
    }
    for (const suffix of ["scribe-v2", "scribe-v2-medical"]) {
      expect(models.find((entry) => entry.id === `elevenlabs/${suffix}`)).toMatchObject({ operations: ["transcribe"], media_pricing: { unit: "audio_hour" } });
    }
    for (const id of ["perplexity/pplx-decider-v1.1-27b", "upstage/solar-decide-flash"]) {
      expect(models.find((entry) => entry.id === id)).toMatchObject({ operations: ["decide"], ui_entrypoint: "decisions" });
    }
    expect(models.some((entry) => entry.id === "anthropic/claude-haiku-5.5")).toBe(true);
    expect(models.some((entry) => entry.id === "anthropic/claude-haiku-5.5:batch")).toBe(false);
  });
  it("reconciles the refreshed counted catalog totals", () => {
    const counted = models.filter((model) => model.catalog_counted);
    expect(counted).toHaveLength(981);
    expect(counted.filter((model) => model.catalog_status === "live")).toHaveLength(740);
    expect(counted.filter((model) => model.catalog_status === "uncertain")).toHaveLength(204);
    expect(counted.filter((model) => model.catalog_status === "expired")).toHaveLength(37);
    expect(counted.filter((model) => model.catalog_status !== "expired")).toHaveLength(944);
  });

  it("keeps October 7 decisions and media off the ordinary text-only route", () => {
    const decisions = ["openai/gpt-6-luna-decisions", "perplexity/pplx-decider-v1-27b", "cloudflare/clef", "cloudflare/clef-flash"];
    const media = ["google/gemini-nano-banana-2.1", "tencent/hy-image-v3.5-preview", "x-ai/grok-imagine-video-1.5-lite"];
    for (const id of decisions) {
      expect(models.find((model) => model.id === id)).toMatchObject({
        operations: ["decide"], ui_entrypoint: "decisions", catalog_status: id === "perplexity/pplx-decider-v1-27b" ? "uncertain" : "live",
      });
    }
    for (const id of media) {
      expect(models.find((model) => model.id === id)).toMatchObject({ pricing_basis: "media", pricing_status: "dynamic" });
    }
    for (const id of [...decisions, ...media, "mistralai/mistral-large-4-0"]) {
      expect(models.filter((model) => model.id === id)).toHaveLength(1);
      expect(models.findIndex((model) => model.id === id)).toBeGreaterThanOrEqual(20);
    }
  });

  it("adapts the September 30 contracts below six rows", () => {
    for (const modelId of september30ModelIds) {
      const model = models.find((candidate) => candidate.id === modelId);
      expect(model).toMatchObject({
        id: modelId,
        active: true,
        catalog_counted: true,
        catalog_status: ["inception/mercury-decide:free", "togethercomputer/tev1-4b-experimental", "voyageai/rerank-3-lite", "voyageai/rerank-3"].includes(modelId) ? "uncertain" : "live",
      });
      expectRefreshPlacement(modelId);
    }

    expect(models.find((model) => model.id === "heygen/heygen-video-1")).toMatchObject({
      canonical_slug: "heygen/heygen-video-1-20260930",
      input_modalities: ["text", "image", "video", "audio"],
      output_modalities: ["video"],
      operations: ["generate_video"],
      primary_operation: "generate_video",
      ui_entrypoint: "multimodal",
    });

    expect(
      models.find((model) => model.id === "togethercomputer/tev1-4b-experimental"),
    ).toMatchObject({
      context_length: 32_768,
      output_modalities: ["decisions"],
      operations: ["decide"],
      primary_operation: "decide",
      ui_entrypoint: "decisions",
    });
    expect(
      models.find((model) => model.id === "togethercomputer/tev1-4b-experimental")
        ?.pricing.input,
    ).toBeCloseTo(0.042);
    expect(models.find((model) => model.id === "inception/mercury-decide:free")).toMatchObject({
      pricing: { input: 0, output: 0 },
      output_modalities: ["decisions"],
      operations: ["decide"],
      primary_operation: "decide",
      ui_entrypoint: "decisions",
    });

    expect(models.find((model) => model.id === "voyageai/rerank-3-lite")).toMatchObject({
      context_length: 32_000,
      pricing: { input: 0.02, output: 0 },
      output_modalities: ["rerank"],
      operations: ["rerank"],
      primary_operation: "rerank",
      ui_entrypoint: "rag",
    });
    expect(models.find((model) => model.id === "voyageai/rerank-3")).toMatchObject({
      context_length: 32_000,
      pricing: { input: 0.05, output: 0 },
      output_modalities: ["rerank"],
      operations: ["rerank"],
      primary_operation: "rerank",
      ui_entrypoint: "rag",
    });

    for (const modelId of ["openai/gpt-6.1-sol-pro", "openai/gpt-6.1-sol"]) {
      expect(models.find((model) => model.id === modelId)).toMatchObject({
        context_length: 1_050_000,
        pricing: { input: 2, output: 10 },
        pricing_overrides: [
          {
            min_prompt_tokens: 272_000,
            pricing: { input: 4, output: 15 },
          },
        ],
        input_modalities: ["file", "image", "text"],
        output_modalities: ["text"],
        primary_operation: "chat",
        ui_entrypoint: "chat",
      });
    }
  });

  it("adapts the September 28 Sonnet and Solar contracts below six rows", () => {
    const sonnet = models.find(
      (model) => model.id === "anthropic/claude-sonnet-5.5",
    );
    const solar = models.find((model) => model.id === "upstage/solar-decide");

    expect(sonnet).toMatchObject({
      canonical_slug: "anthropic/claude-sonnet-5.5-20260928",
      context_length: 1_000_000,
      pricing: { input: 2, output: 10 },
      input_modalities: ["text", "image", "file"],
      output_modalities: ["text"],
      primary_operation: "chat",
      ui_entrypoint: "chat",
      catalog_status: "live",
    });
    expect(
      sonnet?.serving_variants.find(
        (variant) =>
          variant.catalog_id === "anthropic/claude-sonnet-5.5:batch",
      ),
    ).toMatchObject({
      type: "batch",
      request_model_id: "anthropic/claude-sonnet-5.5",
      endpoint: "/v1/chat/completions",
      pricing: { input: 1, output: 5 },
      input_modalities: ["text"],
      output_modalities: ["text"],
      completion_window: "24h",
      data_retention_days: 30,
    });
    expect(solar).toMatchObject({
      canonical_slug: "upstage/solar-decide-20260928",
      context_length: 524_288,
      pricing: { output: 0 },
      input_modalities: ["text"],
      output_modalities: ["decisions"],
      operations: ["decide"],
      primary_operation: "decide",
      interaction_status: "ready",
      ui_entrypoint: "decisions",
      job_capabilities: ["structured_decision"],
      catalog_status: "live",
    });
    expect(solar?.pricing.input).toBeCloseTo(0.05);
    for (const modelId of [
      "anthropic/claude-sonnet-5.5",
      "upstage/solar-decide",
    ]) {
      expectRefreshPlacement(modelId);
    }
  });

  it("adapts the September 24 refresh below the first six rows", () => {
    const byId = new Map(models.map((model) => [model.id, model]));
    for (const modelId of september24ModelIds) {
      expect(models.filter((model) => model.id === modelId)).toHaveLength(1);
      expect(models.findIndex((model) => model.id === modelId)).toBeGreaterThanOrEqual(
        2 + 6 * 3,
      );
      expect(byId.get(modelId)?.catalog_status).toBe(modelId === "stealth/space-bunny-alpha" ? "expired" : modelId === "inclusionai/ming-image-0.1-design-layer" ? "uncertain" : "live");
    }

    expect(byId.get("upstage/solar-mini4")).toMatchObject({
      context_length: 524_288,
      primary_operation: "chat",
      interaction_status: "ready",
    });
    expect(byId.get("upstage/solar-mini4")?.pricing.input).toBeCloseTo(0.049999999999999996);
    expect(byId.get("upstage/solar-mini4")?.pricing.output).toBeCloseTo(0.19999999999999998);
    for (const modelId of ["aion-labs/aion-3.5", "aion-labs/aion-3.5-mini"]) {
      expect(byId.get(modelId)).toMatchObject({
        context_length: 262_144,
        reasoning_declared: true,
        primary_operation: "chat",
        interaction_status: "ready",
      });
    }
    expect(byId.get("stealth/space-bunny-alpha")).toMatchObject({
      context_length: 1_000_000,
      input_modalities: ["text", "image", "video"],
      pricing_status: "dynamic",
      reasoning_declared: true,
    });
    expect(byId.get("qwen/qwen3.8-max-prime")).toMatchObject({
      context_length: 1_000_000,
      pricing: { input: 4, output: 12 },
      input_modalities: ["text", "image", "video"],
      reasoning_declared: true,
    });
    expect(byId.get("z-ai/glm-5.3-prime")).toMatchObject({
      context_length: 1_000_000,
      pricing: { input: 1.68, output: 5.28 },
      reasoning_declared: true,
    });
    expect(byId.get("fireworks/ember-1")).toMatchObject({
      context_length: 1_048_576,
      pricing: { input: 3, output: 15 },
      input_modalities: ["text", "image"],
      reasoning_declared: true,
    });
    expect(byId.get("recraft/recraft-v4.1-flash")).toMatchObject({
      input_modalities: ["text"],
      output_modalities: ["image"],
      pricing_basis: "media",
      media_pricing: { unit: "image", usd: 0.007 },
      supported_parameters: ["aspect_ratio", "n"],
      primary_operation: "generate_image",
      interaction_status: "ready",
      ui_entrypoint: "multimodal",
    });
    expect(byId.get("inclusionai/ming-image-0.1-design-layer")).toMatchObject({
      input_modalities: ["text", "image"],
      output_modalities: ["image"],
      pricing_basis: "media",
      supported_parameters: ["output_format", "n", "input_references"],
      primary_operation: "generate_image",
      interaction_status: "ready",
      ui_entrypoint: "multimodal",
    });
    for (const modelId of [
      "google/gemini-3.8-flash-tts",
      "google/gemini-3.8-flash-lite-tts",
    ]) {
      expect(byId.get(modelId)).toMatchObject({
        input_modalities: ["text"],
        output_modalities: ["speech"],
        primary_operation: "synthesize_speech",
        interaction_status: "planned",
        ui_entrypoint: "planned",
      });
    }
  });

  it("adapts the September 22 refresh below the first six rows", () => {
    const byId = new Map(models.map((model) => [model.id, model]));
    for (const modelId of september22ModelIds) {
      expect(models.filter((model) => model.id === modelId)).toHaveLength(1);
      expectRefreshPlacement(modelId);
      expect(byId.get(modelId)?.catalog_status).toBe(modelId === "inclusionai/ming-image-0.1-design" ? "uncertain" : "live");
    }

    expect(byId.get("cohere/command-a-plus")).toMatchObject({
      context_length: 192_000,
      pricing: { input: 0.3, output: 1.5 },
      input_modalities: ["text", "image"],
      output_modalities: ["text"],
      interaction_status: "ready",
    });
    for (const modelId of [
      "openai/gpt-6-luna-pro",
      "openai/gpt-6-luna",
    ]) {
      expect(byId.get(modelId)).toMatchObject({
        context_length: 1_050_000,
        input_modalities: ["file", "image", "text"],
        reasoning_declared: true,
      });
      expect(byId.get(modelId)?.pricing.input).toBeCloseTo(0.1);
      expect(byId.get(modelId)?.pricing.output).toBeCloseTo(0.5);
      expect(byId.get(modelId)?.pricing_overrides).toHaveLength(1);
      expect(byId.get(modelId)?.pricing_overrides[0]).toMatchObject({
        min_prompt_tokens: 272_000,
      });
      expect(byId.get(modelId)?.pricing_overrides[0].pricing.input).toBeCloseTo(0.2);
      expect(byId.get(modelId)?.pricing_overrides[0].pricing.output).toBeCloseTo(0.75);
    }
    for (const modelId of ["openai/gpt-6-sol-pro", "openai/gpt-6-sol"]) {
      expect(byId.get(modelId)).toMatchObject({
        context_length: 1_050_000,
        pricing: { input: 2, output: 10 },
        input_modalities: ["file", "image", "text"],
        reasoning_declared: true,
      });
      expect(byId.get(modelId)?.pricing_overrides).toEqual([
        expect.objectContaining({
          min_prompt_tokens: 272_000,
          pricing: { input: 4, output: 15 },
        }),
      ]);
    }
    expect(byId.get("anthropic/claude-opus-5.5")).toMatchObject({
      context_length: 1_000_000,
      pricing: { input: 4, output: 20 },
      input_modalities: ["text", "image", "file"],
      reasoning_declared: true,
    });
    expect(byId.get("qwen/qwen3.8-omni-flash")).toMatchObject({
      context_length: 1_000_000,
      input_modalities: ["text", "image", "audio", "video"],
      operations: expect.arrayContaining([
        "chat",
        "analyze_image",
        "analyze_audio",
        "analyze_video",
      ]),
    });
  });

  it("adapts Ming Image and Universal-3.5 Pro media contracts", () => {
    const byId = new Map(models.map((model) => [model.id, model]));
    expect(byId.get("inclusionai/ming-image-0.1-design")).toMatchObject({
      pricing_status: "dynamic",
      pricing_basis: "media",
      input_modalities: ["text"],
      output_modalities: ["image"],
      operations: ["generate_image"],
      primary_operation: "generate_image",
      interaction_status: "ready",
      ui_entrypoint: "multimodal",
      supported_parameters: ["output_format", "n"],
    });
    expect(byId.get("assemblyai/universal-3-5-pro")).toMatchObject({
      pricing_basis: "media",
      media_pricing: { unit: "audio_hour", usd: 0.29999988 },
      input_modalities: ["audio"],
      output_modalities: ["transcription"],
      operations: ["transcribe"],
      primary_operation: "transcribe",
      interaction_status: "ready",
      ui_entrypoint: "chat",
    });
  });

  it("adapts the September 21 chat models below the first six rows", () => {
    const byId = new Map(models.map((model) => [model.id, model]));
    for (const modelId of september21ModelIds) {
      expect(models.filter((model) => model.id === modelId)).toHaveLength(1);
      expect(models.findIndex((model) => model.id === modelId)).toBeGreaterThanOrEqual(
        2 + 6 * 3,
      );
      expect(byId.get(modelId)).toMatchObject({
        catalog_counted: true,
        catalog_status: ["nex-agi/nex-n2.5-mini", "nex-agi/nex-n2.5-pro", "nex-agi/nex-n2.6"].includes(modelId) ? "uncertain" : "live",
        active: true,
        output_modalities: ["text"],
        primary_operation: "chat",
        interaction_status: "ready",
        ui_entrypoint: "chat",
      });
    }

    for (const modelId of [
      "xiaomi/mimo-v2.6-pro-ultraspeed",
      "xiaomi/mimo-v2.6-flash",
      "xiaomi/mimo-v2.6-pro",
    ]) {
      expect(byId.get(modelId)).toMatchObject({
        input_modalities: ["text", "image", "video", "audio"],
        operations: expect.arrayContaining([
          "analyze_audio",
          "analyze_image",
          "analyze_video",
          "chat",
        ]),
        reasoning_declared: true,
      });
    }
    expect(byId.get("xiaomi/mimo-v2.6-pro-ultraspeed")?.context_length).toBe(
      1_048_576,
    );
    expect(byId.get("xiaomi/mimo-v2.6-flash")?.context_length).toBe(
      1_048_576,
    );
    expect(byId.get("xiaomi/mimo-v2.6-pro")?.context_length).toBe(1_048_576);
    expect(byId.get("xiaomi/mimo-v2.6-pro-ultraspeed")?.pricing).toEqual({"input":4.35,"output":8.7});
    expect(byId.get("xiaomi/mimo-v2.6-flash")?.pricing).toEqual({"input":0.14,"output":0.28});
    expect(byId.get("xiaomi/mimo-v2.6-pro")?.pricing).toEqual({"input":0.435,"output":0.87});

    const grok47 = byId.get("x-ai/grok-4.7");
    expect(grok47).toMatchObject({
      context_length: 500_000,
      input_modalities: ["text", "image", "file"],
      operations: expect.arrayContaining(["analyze_image", "chat"]),
      pricing_overrides: [
        expect.objectContaining({
          min_prompt_tokens: 200_000,
          pricing: { input: 4, output: 12 },
        }),
      ],
      reasoning_declared: true,
    });
    expect(grok47?.pricing.input).toBeCloseTo(2);
    expect(grok47?.pricing.output).toBeCloseTo(6);

    expect(byId.get("nex-agi/nex-n2.5-mini")).toMatchObject({
      input_modalities: ["text", "image"],
      pricing: { input: 0.024999999999999998, output: 0.09999999999999999 },
      operations: expect.arrayContaining(["analyze_image", "chat"]),
    });
    expect(byId.get("nex-agi/nex-n2.5-pro")).toMatchObject({
      input_modalities: ["text", "image"],
      pricing: { input: 0.075, output: 0.25 },
      operations: expect.arrayContaining(["analyze_image", "chat"]),
    });
  });

  it("adapts the September 17 text entries below the flagship rows", () => {
    const byId = new Map(models.map((model) => [model.id, model]));
    for (const modelId of september17ModelIds) {
      expect(models.findIndex((model) => model.id === modelId)).toBeGreaterThanOrEqual(20);
      expect(byId.get(modelId)).toMatchObject({
        catalog_counted: true,
        catalog_status: "live",
        active: true,
        output_modalities: ["text"],
        interaction_status: "ready",
        ui_entrypoint: "chat",
      });
    }
    expect(byId.get("stealth/union-alpha")).toMatchObject({
      catalog_status: "uncertain",
      context_length: 262_144,
      input_modalities: ["text", "image"],
      operations: ["analyze_image", "chat"],
      pricing_basis: "dynamic",
    });
    expect(byId.get("~deepseek/deepseek-pro-latest")).toMatchObject({
      context_length: 1_048_576,
      input_modalities: ["text"],
    });
    expect(byId.get("~deepseek/deepseek-pro-latest")?.pricing.input).toBeCloseTo(1.32, 5);
    expect(byId.get("~deepseek/deepseek-pro-latest")?.pricing.output).toBeCloseTo(3.96, 5);
    expect(byId.get("~deepseek/deepseek-flash-latest")).toMatchObject({
      context_length: 1_048_576,
      pricing: { input: 0.012, output: 0.12 },
      input_modalities: ["text", "image"],
      operations: ["analyze_image", "chat"],
    });
  });

  it("adapts the September 12 models below the flagship rows", () => {
    const byId = new Map(models.map((model) => [model.id, model]));
    for (const modelId of september12ModelIds) {
      expect(models.findIndex((model) => model.id === modelId)).toBeGreaterThanOrEqual(20);
      expect(byId.get(modelId)?.catalog_status).toBe("live");
    }
    expect(byId.get("inference-net/schematron-v2-turbo")).toMatchObject({ context_length: 128_000, pricing: { input: 0.03, output: 0.15 }, operations: ["chat"], interaction_status: "ready" });
    expect(byId.get("inference-net/schematron-v2-small")).toMatchObject({ context_length: 128_000, pricing: { input: 0.049999999999999996, output: 0.22999999999999998 }, operations: ["chat"], interaction_status: "ready" });
    expect(byId.get("meta/muse-voice-transcribe-1.0")).toMatchObject({ input_modalities: ["audio"], output_modalities: ["transcription"], pricing_basis: "media", media_pricing: { unit: "audio_hour", usd: 0.18 }, operations: ["transcribe"], primary_operation: "transcribe", interaction_status: "ready", ui_entrypoint: "chat" });
    for (const aliasId of september12ModelIds.filter((id) => id.startsWith("~openai/"))) {
      expect(byId.get(aliasId)).toMatchObject({
        input_modalities: aliasId === "~openai/gpt-astra-latest" ? ["file", "image", "text", "audio"] : ["file", "image", "text"],
        output_modalities: ["text"],
        interaction_status: "ready",
      });
    }
  });

  it("adapts the September 11 models below the flagship rows", () => {
    const byId = new Map(models.map((model) => [model.id, model]));
    for (const modelId of september11ModelIds) {
      expect(models.findIndex((model) => model.id === modelId)).toBeGreaterThanOrEqual(20);
    }
    expect(byId.get("sakana/fugu-ultra-v2")).toMatchObject({ context_length: 1_000_000, pricing: { input: 5, output: 30 }, input_modalities: ["text", "image", "file"], reasoning_declared: true, interaction_status: "ready" });
    expect(byId.get("sakana/fugu-ultra-v2")?.pricing_overrides).toHaveLength(1);
    expect(byId.get("sakana/fugu-max")).toMatchObject({ context_length: 1_000_000, pricing: { input: 2, output: 6 }, reasoning_declared: true, interaction_status: "ready" });
    expect(byId.get("inclusionai/ling-3.0-flash-vl:free")).toMatchObject({ input_modalities: ["text", "image", "video"], output_modalities: ["text"], pricing_status: "free", operations: expect.arrayContaining(["chat", "analyze_image", "analyze_video"]), interaction_status: "ready" });
    expect(byId.get("black-forest-labs/flux-video-edit")).toMatchObject({ input_modalities: ["text", "video"], output_modalities: ["video"], pricing_status: "dynamic", pricing_basis: "media", primary_operation: "generate_video", interaction_status: "ready", ui_entrypoint: "multimodal", supported_parameters: ["input_references", "safety_tolerance"] });
  });

  it("adapts the September 3 drift models as post-six-row chat entries", () => {
    const byId = new Map(models.map((model) => [model.id, model]));

    expect(byId.get("inclusionai/ling-3.0-flash-fin")).toMatchObject({
      canonical_slug: "inclusionai/ling-3.0-flash-fin-20260827",
      catalog_counted: true,
      catalog_status: "uncertain",
      active: true,
      context_length: 262_144,
      input_modalities: ["text"],
      output_modalities: ["text"],
      pricing: { input: 0.041999999999999996, output: 0.12319999999999999 },
      pricing_status: "fixed",
      pricing_basis: "token",
      reasoning_declared: true,
      operations: ["chat"],
      job_capabilities: expect.arrayContaining([
        "text_chat",
        "reasoning",
        "tool_use",
      ]),
      primary_operation: "chat",
      interaction_status: "ready",
      ui_entrypoint: "chat",
      supported_parameters: expect.arrayContaining([
        "reasoning",
        "include_reasoning",
        "temperature",
        "tools",
        "tool_choice",
      ]),
      openrouter_market: {
        series: "Other",
        author: "inclusionai",
        providers: [],
        categories: [],
        discounted: false,
        distillable: false,
        zero_data_retention: false,
        regions: [],
        tool_call_success_rate: null,
      },
    });

    expect(byId.get("nvidia/nemotron-3.5-content-safety")).toMatchObject({
      canonical_slug: "nvidia/nemotron-3.5-content-safety-20260604",
      catalog_counted: true,
      catalog_status: "live",
      active: true,
      context_length: 131_072,
      input_modalities: ["text", "image"],
      output_modalities: ["text"],
      pricing_status: "fixed",
      pricing_basis: "token",
      reasoning_declared: true,
      operations: ["analyze_image", "chat"],
      job_capabilities: expect.arrayContaining([
        "text_chat",
        "reasoning",
        "image_understanding",
        "safety",
      ]),
      primary_operation: "chat",
      interaction_status: "ready",
      ui_entrypoint: "chat",
      openrouter_market: {
        series: "Other",
        author: "nvidia",
        providers: [],
        categories: [],
        discounted: false,
        distillable: false,
        zero_data_retention: false,
        regions: [],
        tool_call_success_rate: null,
      },
    });
    expect(byId.get("nvidia/nemotron-3.5-content-safety")?.pricing.input).toBeCloseTo(0.19999999999999998);
    expect(byId.get("nvidia/nemotron-3.5-content-safety")?.pricing.output).toBeCloseTo(0.19999999999999998);

    for (const modelId of september3DriftModelIds) {
      expect(models.filter((model) => model.id === modelId)).toHaveLength(1);
      expect(models.findIndex((model) => model.id === modelId)).toBeGreaterThanOrEqual(
        2 + 6 * 3,
      );
      expect(
        byId.get(modelId)?.serving_variants.filter((variant) => variant.type === "batch"),
      ).toEqual([]);
    }

    expect(byId.get("inclusionai/ling-3.0-flash-fin:free")?.canonical_slug).toBe(
      byId.get("inclusionai/ling-3.0-flash-fin")?.canonical_slug,
    );
    expect(byId.get("nvidia/nemotron-3.5-content-safety:free")?.canonical_slug).toBe(
      byId.get("nvidia/nemotron-3.5-content-safety")?.canonical_slug,
    );
  });

  it("adapts MAI-Transcribe 2 as a post-six-row hourly-priced STT model", () => {
    const model = models.find(
      (item) => item.id === "microsoft/mai-transcribe-2",
    );

    expect(model).toMatchObject({
      canonical_slug: "microsoft/mai-transcribe-2-20260903",
      catalog_counted: true,
      catalog_status: "live",
      active: true,
      context_length: 0,
      input_modalities: ["audio"],
      output_modalities: ["transcription"],
      operations: ["transcribe"],
      job_capabilities: ["transcription"],
      primary_operation: "transcribe",
      interaction_status: "ready",
      ui_entrypoint: "chat",
      pricing: {
        input: 100_000,
        output: 0,
      },
      pricing_status: "dynamic",
      pricing_basis: "media",
      media_pricing: {
        unit: "audio_hour",
        usd: 0.1,
      },
      supported_parameters: [],
      openrouter_market: {
        series: "Other",
        author: "microsoft",
        providers: ["Azure"],
        categories: [],
        discounted: false,
        distillable: true,
        zero_data_retention: true,
        regions: [],
      },
    });
    expect(model?.note).toContain("$0.10/音频小时");
    expect(model?.media_pricing?.usd).toBe(
      (model?.pricing.input ?? 0) / 1_000_000,
    );
    expect(model?.note).toContain("真实短音频仍待人工验收");
    expect(models.findIndex((item) => item.id === model?.id)).toBeGreaterThanOrEqual(
      2 + 6 * 3,
    );
  });

  it.each([
    [
      "fish-audio/transcribe-1-pro",
      "fish-audio/transcribe-1-pro-20260924",
      "Other",
      "fish-audio",
      ["Fish Audio"],
      false,
    ],
    [
      "google/gemini-3.5-transcribe",
      "google/gemini-3.5-transcribe-20260827",
      "Gemini",
      "google",
      ["Google AI Studio"],
      true,
    ],
  ])(
    "adapts %s as a post-six-row synchronous transcription model",
    (id, slug, series, author, providers, tokenPriced) => {
      const model = models.find((item) => item.id === id);

      expect(model).toMatchObject({
        canonical_slug: slug,
        catalog_counted: true,
        catalog_status: "live",
        active: true,
        input_modalities: ["audio"],
        output_modalities: ["transcription"],
        operations: ["transcribe"],
        job_capabilities: ["transcription"],
        primary_operation: "transcribe",
        interaction_status: "ready",
        ui_entrypoint: "chat",
        supported_parameters: [],
        openrouter_market: {
          series,
          author,
          providers,
          categories: [],
          discounted: false,
          distillable: false,
          zero_data_retention: false,
          regions: [],
        },
      });
      expect(model?.pricing_basis).toBe(tokenPriced ? "token" : "media");
      expect(model?.note).toContain("真实短音频仍待人工验收");
      expect(models.findIndex((item) => item.id === id)).toBeGreaterThanOrEqual(
        2 + 6 * 3,
      );
    },
  );

  it("normalizes Fish Transcribe 1 Pro duration pricing to an audio hour", () => {
    const model = models.find(
      (item) => item.id === "fish-audio/transcribe-1-pro",
    );

    expect(model?.pricing).toEqual({ input: 100, output: 0 });
    expect(model?.pricing_status).toBe("dynamic");
    expect(model?.media_pricing).toEqual({ unit: "audio_hour", usd: 0.36 });
    expect(model?.note).toContain("$0.36/音频小时");
  });

  it("keeps Gemini 3.5 Transcribe on token pricing", () => {
    const model = models.find(
      (item) => item.id === "google/gemini-3.5-transcribe",
    );

    expect(model?.pricing).toEqual({ input: 2, output: 12 });
    expect(model?.pricing_status).toBe("fixed");
    expect(model?.media_pricing).toBeUndefined();
    expect(model?.note).toContain("最多 8 位说话人分离");
  });

  it.each([
    ["google/gemini-3.8-flash", "google/gemini-3.8-flash-20260902", 0.825, 4.125],
    ["meta/muse-spark-1.3", "meta/muse-spark-1.3-20260902", 1.25, 4.25],
    ["meta/muse-spark-1.3-contributor", "meta/muse-spark-1.3-contributor-20260902", 0.1, 0.2],
  ])("adapts %s as a post-six-row multimodal chat snapshot", (id, slug, input, output) => {
    const model = models.find((item) => item.id === id);
    expect(model).toMatchObject({
      canonical_slug: slug,
      catalog_counted: true,
      catalog_status: id === "meta/muse-spark-1.3-contributor" ? "uncertain" : "live",
      active: true,
      context_length: 1_048_576,
      input_modalities:
        id === "google/gemini-3.8-flash"
          ? ["text", "image", "video", "file", "audio"]
          : ["text", "image", "video", "file"],
      output_modalities: ["text"],
      primary_operation: "chat",
      interaction_status: "ready",
      ui_entrypoint: "chat",
      reasoning_declared: true,
    });
    expect(model?.pricing.input).toBeCloseTo(Number(input));
    expect(model?.pricing.output).toBeCloseTo(Number(output));
    expect(model?.operations).toEqual(
      id === "google/gemini-3.8-flash"
        ? ["analyze_image", "analyze_document", "analyze_audio", "analyze_video", "chat"]
        : ["analyze_image", "analyze_document", "analyze_video", "chat"],
    );
    expect(model?.supported_parameters).toEqual(expect.arrayContaining([
      "reasoning", "reasoning_effort", "tools", "tool_choice", "structured_outputs",
    ]));
    expect(models.findIndex((item) => item.id === id)).toBeGreaterThanOrEqual(2 + 6 * 3);
  });

  it("keeps September market metadata and Muse upstream notices", () => {
    expect(models.find((item) => item.id === "google/gemini-3.8-flash")?.openrouter_market).toMatchObject({
      series: "Gemini",
      author: "google",
      providers: ["Google AI Studio"],
      categories: [
        "programming",
        "roleplay",
        "marketing",
        "marketing/seo",
        "technology",
        "science",
        "translation",
        "legal",
        "finance",
        "health",
        "trivia",
        "academia",
      ],
      discounted: true,
      zero_data_retention: false,
      tool_call_success_rate: expect.any(Number),
      artificial_analysis: {
        intelligence_index: expect.any(Number),
        coding_index: expect.any(Number),
        agentic_index: expect.any(Number),
      },
    });
    for (const id of ["meta/muse-spark-1.3", "meta/muse-spark-1.3-contributor"]) {
      const model = models.find((item) => item.id === id);
      expect(model?.openrouter_market).toMatchObject({
        series: "Other",
        author: "meta",
        providers: id === "meta/muse-spark-1.3" ? ["Azure"] : [],
        zero_data_retention: id === "meta/muse-spark-1.3",
      });
      expect(model?.note).toContain("音频理解尚未完整支持");
    }
    expect(models.find((item) => item.id === "meta/muse-spark-1.3-contributor")?.note)
      .toContain("输入与输出可能用于改进 Meta 产品");
    expect(models.find((item) => item.id === "meta/muse-spark-1.3")?.openrouter_market.categories)
      .toEqual([]);
    expect(models.find((item) => item.id === "meta/muse-spark-1.3-contributor")?.openrouter_market.categories)
      .toEqual([]);
  });

  it("attaches Gemini 3.8 Batch with its exact text-only discounted contract", () => {
    const gemini = models.find((item) => item.id === "google/gemini-3.8-flash");
    expect(gemini?.serving_variants.filter((variant) => variant.type === "batch")).toEqual([
      expect.objectContaining({
        catalog_id: "google/gemini-3.8-flash:batch",
        request_model_id: "google/gemini-3.8-flash",
        endpoint: "/v1/chat/completions",
        input_modalities: ["text"],
        output_modalities: ["text"],
        pricing: { input: 0.375, output: 1.875 },
        completion_window: "24h",
        data_retention_days: 30,
      }),
    ]);
    expect(models.some((item) => item.id === "google/gemini-3.8-flash:batch")).toBe(false);
  });

  it("places V4.1 Flash in the former V4 default slot and demotes earlier V4 models", () => {
    expect(models[0]?.id).toBe("anthropic/claude-fable-5.2");
    expect(models[1]?.id).toBe("openai/gpt-6.3-astra");
    expect(models[2]?.id).toBe("openai/gpt-6.2-sol");
    expect(models[3]?.id).toBe("deepseek/deepseek-v4.1-flash-1017");
    expect(models.findIndex(model => model.id === "deepseek/deepseek-v4.1-flash")).toBeGreaterThanOrEqual(20);
    expect(models.findIndex(model => model.id === "openai/gpt-6-astra")).toBeGreaterThanOrEqual(20);
    expect(models.findIndex(model => model.id === "openai/gpt-6.1-sol")).toBeGreaterThanOrEqual(20);
    expect(models[4]?.id).toBe("anthropic/claude-opus-5.5");
    expect(models[7]?.id).toBe("bytedance-seed/seedream-5-0-pro");
    expect(models[17]?.id).toBe("google/gemini-4-neon");
    expect(models.findIndex(model => model.id === "anthropic/claude-fable-5.1")).toBeGreaterThanOrEqual(20);
    for (const legacyId of [
      "deepseek/deepseek-v4-flash-0731",
      "deepseek/deepseek-v4-pro-0813",
    ]) {
      expect(models.findIndex((model) => model.id === legacyId)).toBeGreaterThanOrEqual(
        2 + 6 * 3,
      );
    }
  });

  it("adapts the V4.1 Flash multimodal reasoning contract", () => {
    const model = models.find(
      (candidate) => candidate.id === "deepseek/deepseek-v4.1-flash",
    );

    expect(model).toMatchObject({
      canonical_slug: "deepseek/deepseek-v4.1-flash-20260910",
      catalog_status: "live",
      active: true,
      context_length: 1_048_576,
      pricing: { input: 0.13, output: 0.59 },
      input_modalities: ["text", "image"],
      output_modalities: ["text"],
      reasoning_declared: true,
      operations: ["analyze_image", "chat"],
      primary_operation: "chat",
      interaction_status: "ready",
    });
    expect(model?.supported_parameters).toEqual(
      expect.arrayContaining(["reasoning_effort", "tool_choice", "tools"]),
    );
    // The October 20 catalog no longer advertises time-window prices for the old version.
    expect(model?.pricing_time_windows).toEqual([]);
  });

  it("adapts the September 4 text and image contracts below six rows", () => {
    const byId = new Map(models.map((model) => [model.id, model]));
    for (const modelId of september4ModelIds) {
      expect(models.filter((model) => model.id === modelId)).toHaveLength(1);
      expect(byId.get(modelId)).toMatchObject({
        catalog_counted: true,
        catalog_status: modelId === "inclusionai/ling-3.0-flash-sante:free" ? "uncertain" : "live",
        active: true,
      });
    }
    for (const modelId of september4ModelIds) {
      expect(models.findIndex((model) => model.id === modelId)).toBeGreaterThanOrEqual(
        2 + 6 * 3,
      );
    }

    for (const modelId of [
      "microsoft/mai-image-2.6",
      "microsoft/mai-image-2.6-flash",
    ]) {
      expect(byId.get(modelId)).toMatchObject({
        primary_operation: "generate_image",
        interaction_status: "ready",
        input_modalities: ["text", "image"],
        output_modalities: ["image"],
        supported_parameters: ["aspect_ratio", "n", "input_references"],
      });
    }
    expect(byId.get("inclusionai/ling-3.0-flash-sante:free")).toMatchObject({
      context_length: 262_144,
      pricing: { input: 0, output: 0 },
      operations: ["chat"],
    });

    for (const modelId of ["openai/gpt-6-astra", "openai/gpt-6-astra-pro"]) {
      const model = byId.get(modelId);
      expect(model).toMatchObject({
        context_length: 1_050_000,
        pricing: { input: 10, output: 50 },
        pricing_overrides: [
          expect.objectContaining({
            min_prompt_tokens: 272_000,
            pricing: { input: 20, output: 75 },
          }),
        ],
        input_modalities: ["file", "image", "text"],
        output_modalities: ["text"],
        reasoning_declared: true,
        series: "GPT-6",
      });
      expect(
        model?.serving_variants.find((variant) => variant.type === "batch"),
      ).toMatchObject({
        catalog_id: `${modelId}:batch`,
        request_model_id: modelId,
        endpoint: "/v1/chat/completions",
        pricing: { input: 5, output: 25 },
        pricing_overrides: [
          expect.objectContaining({
            min_prompt_tokens: 272_000,
            pricing: { input: 10, output: 37.5 },
          }),
        ],
        input_modalities: ["text"],
        output_modalities: ["text"],
        completion_window: "24h",
        data_retention_days: 30,
      });
    }
  });

  it("places Seedance 2.5 at the former GPT-4o Mini TTS slot", () => {
    expect(models[10]?.id).toBe("bytedance/seedance-2.5");
    expect(models[11]?.id).toBe("gpt-4o-mini-tts");
  });

  it("preserves September 8 entries and places replacement 2.6 images in row six", () => {
    const byId = new Map(models.map((model) => [model.id, model]));
    for (const modelId of september8ModelIds) {
      expect(models.filter((model) => model.id === modelId)).toHaveLength(1);
      const expired = modelId.startsWith("nex-agi/nex-n2.5-");
      expect(byId.get(modelId)).toMatchObject({
        catalog_counted: true,
        catalog_status: expired ? "expired" : "live",
        active: !expired,
      });
    }
    for (const modelId of [
      "openai/gpt-image-2.6-flare",
      "openai/gpt-image-2.6-sunburst",
    ]) {
      const index = models.findIndex((model) => model.id === modelId);
      expect(index).toBeGreaterThanOrEqual(14);
      expect(index).toBeLessThanOrEqual(16);
      expect(byId.get(modelId)).toMatchObject({
        primary_operation: "generate_image",
        interaction_status: "ready",
        ui_entrypoint: "multimodal",
        input_modalities: ["text", "image"],
        output_modalities: ["image"],
        supported_parameters: [
          "aspect_ratio",
          "output_format",
          "quality",
          "background",
          "n",
          "input_references",
          "output_compression",
        ],
      });
    }
    expect(byId.get("inception/mercury-2.5")).toMatchObject({
      context_length: 260_000,
      pricing: { input: 0.04, output: 0.15 },
      reasoning_declared: true,
      operations: ["chat"],
    });
    expect(byId.get("nex-agi/nex-n2.5-mini:free")).toMatchObject({
      pricing_status: "free",
      input_modalities: ["text", "image"],
      operations: ["analyze_image", "chat"],
    });
    expect(byId.get("nex-agi/nex-n2.5-pro:free")).toMatchObject({
      pricing_status: "free",
      input_modalities: ["text", "image"],
      operations: ["analyze_image", "chat"],
    });
  });

  it("keeps the four general models in the catalog middle", () => {
    const countedModels = models.filter((model) => model.catalog_counted);
    const lowerBound = Math.floor(countedModels.length * 0.25);
    const upperBound = Math.ceil(countedModels.length * 0.75);

    for (const modelId of middleModelIds) {
      const matches = models.filter((model) => model.id === modelId);
      expect(matches).toHaveLength(1);
      const index = countedModels.findIndex((model) => model.id === modelId);
      expect(index).toBeGreaterThan(lowerBound);
      expect(index).toBeLessThan(upperBound);
    }
  });

  it("keeps all August 13 counted snapshots exactly once", () => {
    for (const modelId of august13ModelIds) {
      const matches = models.filter((model) => model.id === modelId);
      expect(matches).toHaveLength(1);
      expect(matches[0]).toMatchObject({
        catalog_status: modelId === "deepgram/flux-tts:free" ? "uncertain" : "live",
        catalog_counted: true,
        active: true,
      });
    }
  });

  it("adds or refreshes all seven August 14 models exactly once", () => {
    for (const modelId of august14ModelIds) {
      const matches = models.filter((model) => model.id === modelId);
      expect(matches).toHaveLength(1);
      expect(matches[0]).toMatchObject({
        catalog_status: modelId === "voyageai/voyage-code-4" ? "uncertain" : "live",
        catalog_counted: true,
        active: true,
      });
      expect(models.findIndex((model) => model.id === modelId)).toBeGreaterThanOrEqual(
        2 + 5 * 3,
      );
    }
  });

  it("adds the two requested August 16 snapshots below the first six rows", () => {
    for (const modelId of august16ModelIds) {
      const matches = models.filter((model) => model.id === modelId);
      expect(matches).toHaveLength(1);
      expect(matches[0]).toMatchObject({
        catalog_status:
          modelId === "dots-studio/dots-3-note-preview:free"
            ? "uncertain"
            : "live",
        catalog_counted: true,
        active: true,
        primary_operation: "chat",
        interaction_status: "ready",
        ui_entrypoint: "chat",
      });
      expect(models.findIndex((model) => model.id === modelId)).toBeGreaterThanOrEqual(
        2 + 6 * 3,
      );
    }
  });

  it("preserves the August 16 multimodal chat contracts", () => {
    expect(
      models.find(
        (model) => model.id === "dots-studio/dots-3-note-preview:free",
      ),
    ).toMatchObject({
      input_modalities: ["text", "image"],
      output_modalities: ["text"],
      operations: expect.arrayContaining(["analyze_image", "chat"]),
      context_length: 512_000,
      pricing_status: "free",
      pricing_basis: "free",
      openrouter_market: {
        series: "Other",
        author: "dots-studio",
        providers: [],
      },
    });

    expect(models.find((model) => model.id === "qwen/qwen3.8-27b")).toMatchObject({
      input_modalities: ["text", "image", "video"],
      output_modalities: ["text"],
      operations: expect.arrayContaining([
        "analyze_image",
        "analyze_video",
        "chat",
      ]),
      context_length: 1_024_000,
      pricing_status: "fixed",
      pricing_basis: "token",
      openrouter_market: {
        series: "Qwen",
        author: "qwen",
        providers: ["Darkbloom"],
      },
    });
    expect(
      models.find((model) => model.id === "qwen/qwen3.8-27b")?.pricing.input,
    ).toBeCloseTo(0.06, 4);
    expect(
      models.find((model) => model.id === "qwen/qwen3.8-27b")?.pricing.output,
    ).toBeCloseTo(1.96, 4);
  });

  it("adds the three August 20 snapshots below the first six rows", () => {
    for (const modelId of august20ModelIds) {
      const matches = models.filter((model) => model.id === modelId);
      expect(matches).toHaveLength(1);
      expect(matches[0]).toMatchObject({
        catalog_status: "live",
        catalog_counted: true,
        active: true,
      });
      expect(models.findIndex((model) => model.id === modelId)).toBeGreaterThanOrEqual(
        2 + 6 * 3,
      );
    }
  });

  it("keeps the August 20 endpoint contracts and current prices", () => {
    const byId = new Map(models.map((model) => [model.id, model]));

    expect(byId.get("liquid/lfm-2.5-embedding-350m:free")).toMatchObject({
      input_modalities: ["text"],
      output_modalities: ["embeddings"],
      primary_operation: "embed",
      interaction_status: "ready",
      ui_entrypoint: "rag",
      context_length: 512,
      pricing: { input: 0, output: 0 },
      pricing_status: "free",
      pricing_basis: "free",
    });
    expect(byId.get("z-ai/glm-5.3")).toMatchObject({
      input_modalities: ["text"],
      output_modalities: ["text"],
      primary_operation: "chat",
      interaction_status: "ready",
      ui_entrypoint: "chat",
      context_length: 1_048_576,
      pricing: { input: 0.07740000000000001, output: 1.554 },
      reasoning_declared: true,
      openrouter_market: { author: "z-ai" },
    });
    expect(byId.get("~z-ai/glm-latest")).toMatchObject({
      input_modalities: ["text", "image", "video"],
      output_modalities: ["text"],
      primary_operation: "chat",
      interaction_status: "ready",
      ui_entrypoint: "chat",
      context_length: 1_048_576,
      pricing: { input: 1.4, output: 4.4 },
      reasoning_declared: true,
      openrouter_market: { author: "z-ai" },
    });
  });

  it("adds the second August 20 refresh below the first six rows", () => {
    for (const modelId of august20SecondRefreshModelIds) {
      const matches = models.filter((model) => model.id === modelId);
      expect(matches).toHaveLength(1);
      expect(matches[0]).toMatchObject({
        catalog_status: modelId === "stealth/ox-alpha" ? "expired" : "live",
        catalog_counted: true,
        active: modelId !== "stealth/ox-alpha",
      });
      expect(models.findIndex((model) => model.id === modelId)).toBeGreaterThanOrEqual(
        2 + 6 * 3,
      );
    }
  });

  it("preserves the second August 20 API contracts and market metadata", () => {
    const byId = new Map(models.map((model) => [model.id, model]));

    expect(byId.get("stealth/ox-alpha")).toMatchObject({
      input_modalities: ["text", "image", "video"],
      output_modalities: ["text"],
      operations: expect.arrayContaining(["analyze_image", "analyze_video", "chat"]),
      context_length: 1_048_576,
      pricing_status: "dynamic",
      reasoning_declared: true,
      openrouter_market: {
        author: "stealth",
        providers: [],
        zero_data_retention: false,
      },
    });
    expect(byId.get("tencent/hy-mt2-1.8b")).toMatchObject({
      input_modalities: ["text"],
      output_modalities: ["text"],
      primary_operation: "chat",
      context_length: 8_192,
      openrouter_market: {
        author: "tencent",
        providers: ["Tencent"],
        zero_data_retention: false,
      },
    });
    expect(byId.get("tencent/hy-mt2-1.8b")?.pricing.input).toBeCloseTo(0.044);
    expect(byId.get("tencent/hy-mt2-1.8b")?.pricing.output).toBeCloseTo(0.17700000000000002);
    expect(byId.get("tencent/hy-mt2-30b-a3b")).toMatchObject({
      input_modalities: ["text"],
      output_modalities: ["text"],
      primary_operation: "chat",
      context_length: 8_192,
      pricing: { input: 0.074, output: 0.295 },
      supported_parameters: expect.arrayContaining([
        "response_format",
        "structured_outputs",
      ]),
    });
    expect(byId.get("black-forest-labs/flux-video-upscale")).toMatchObject({
      input_modalities: ["video", "text"],
      output_modalities: ["video"],
      primary_operation: "generate_video",
      interaction_status: "ready",
      ui_entrypoint: "multimodal",
      pricing_status: "dynamic",
      pricing_basis: "media",
      supported_parameters: [
        "input_references",
        "upscale_factor",
        "creativity",
        "safety_tolerance",
      ],
    });
  });

  it("adds the two August 21 snapshots below the first six rows", () => {
    for (const modelId of august21ModelIds) {
      const matches = models.filter((model) => model.id === modelId);
      expect(matches).toHaveLength(1);
      expect(matches[0]).toMatchObject({
        catalog_status: modelId === "meta/muse-spark-1.2-contributor" ? "uncertain" : "live",
        catalog_counted: true,
        active: true,
        primary_operation: "chat",
        interaction_status: "ready",
        ui_entrypoint: "chat",
      });
      expect(models.findIndex((model) => model.id === modelId)).toBeGreaterThanOrEqual(
        2 + 6 * 3,
      );
    }
  });

  it("preserves the August 21 multimodal, retention, and segmented pricing contracts", () => {
    const byId = new Map(models.map((model) => [model.id, model]));

    expect(byId.get("meta/muse-spark-1.2-contributor")).toMatchObject({
      canonical_slug: "meta/muse-spark-1.2-contributor-20260805",
      input_modalities: ["text", "image", "video", "file"],
      output_modalities: ["text"],
      operations: expect.arrayContaining([
        "analyze_document",
        "analyze_image",
        "analyze_video",
        "chat",
      ]),
      context_length: 1_048_576,
      pricing_status: "fixed",
      pricing_basis: "token",
      reasoning_declared: true,
      openrouter_market: {
        series: "Other",
        author: "meta",
        providers: [],
        distillable: false,
        zero_data_retention: false,
      },
    });
    expect(
      byId.get("meta/muse-spark-1.2-contributor")?.pricing.input,
    ).toBeCloseTo(0.1);
    expect(
      byId.get("meta/muse-spark-1.2-contributor")?.pricing.output,
    ).toBeCloseTo(0.2);
    expect(byId.get("meta/muse-spark-1.2-contributor")?.note).toContain(
      "保留提示词与输出 30 天",
    );

    expect(byId.get("deepseek/deepseek-v4-flash-vision-exp")).toMatchObject({
      canonical_slug: "deepseek/deepseek-v4-flash-vision-exp-20260821",
      input_modalities: ["text", "image"],
      output_modalities: ["text"],
      operations: expect.arrayContaining(["analyze_image", "chat"]),
      context_length: 1_048_576,
      pricing: { input: 0.21559999999999999, output: 0.6468 },
      pricing_status: "fixed",
      pricing_basis: "token",
      reasoning_declared: true,
      openrouter_market: {
        series: "DeepSeek",
        author: "deepseek",
        providers: ["DeepInfra"],
        distillable: true,
        zero_data_retention: true,
      },
    });
    expect(
      byId.get("deepseek/deepseek-v4-flash-vision-exp")?.pricing_time_windows,
    ).toEqual([]);
  });

  it("adds both August 24 video snapshots below the first six rows", () => {
    for (const modelId of august24VideoModelIds) {
      const matches = models.filter((model) => model.id === modelId);
      expect(matches).toHaveLength(1);
      expect(matches[0]).toMatchObject({
        catalog_status: "live",
        catalog_counted: true,
        active: true,
        primary_operation: "generate_video",
        interaction_status: "ready",
        ui_entrypoint: "multimodal",
        pricing_status: "dynamic",
        pricing_basis: "media",
        openrouter_market: { series: "Other" },
      });
      expect(models.findIndex((model) => model.id === modelId)).toBeGreaterThanOrEqual(
        2 + 6 * 3,
      );
    }
  });

  it("preserves the August 24 model-specific video contracts", () => {
    const byId = new Map(models.map((model) => [model.id, model]));

    expect(byId.get("alibaba/wan-3.0")).toMatchObject({
      canonical_slug: "alibaba/wan-3.0-20260824",
      input_modalities: ["text", "image"],
      output_modalities: ["video"],
      supported_parameters: [
        "resolution",
        "aspect_ratio",
        "duration",
        "frame_images",
        "input_references",
        "generate_audio",
        "seed",
      ],
      openrouter_market: {
        author: "alibaba",
        series: "Other",
        providers: ["Alibaba"],
        discounted: true,
        zero_data_retention: false,
      },
    });
    expect(byId.get("alibaba/wan-3.0")?.note).toContain("$0.20/视频秒");

    expect(byId.get("heygen/avatar-iv")).toMatchObject({
      canonical_slug: "heygen/avatar-iv-20260625",
      input_modalities: ["text", "image", "audio"],
      output_modalities: ["video"],
      supported_parameters: [
        "resolution",
        "aspect_ratio",
        "input_references",
      ],
      openrouter_market: {
        author: "heygen",
        series: "Other",
        providers: ["HeyGen"],
        discounted: false,
        zero_data_retention: false,
      },
    });
    expect(byId.get("heygen/avatar-iv")?.note).toContain("本地暂不开放");
  });

  it("adds and routes all four August 26 Recraft style models", () => {
    const byId = new Map(models.map((model) => [model.id, model]));

    for (const modelId of august26RecraftStyleModelIds) {
      expect(byId.get(modelId)).toMatchObject({
        catalog_status: "live",
        catalog_counted: true,
        active: true,
        input_modalities: ["text", "image"],
        output_modalities: ["image"],
        primary_operation: "generate_image",
        pricing_status: "dynamic",
        pricing_basis: "media",
        openrouter_market: {
          series: "Other",
          author: "recraft",
          providers: ["Recraft"],
          zero_data_retention: false,
        },
      });
      expect(models.findIndex((model) => model.id === modelId)).toBeGreaterThanOrEqual(
        2 + 6 * 3,
      );
    }

    expect(byId.get("recraft/recraft-v4-styles")?.supported_parameters).toEqual([
      "aspect_ratio",
      "n",
      "input_references",
    ]);
    expect(
      byId.get("recraft/recraft-v4-styles-pro-vector")?.supported_parameters,
    ).toEqual(["aspect_ratio", "output_format", "n", "input_references"]);
  });

  it("adds all seven August 26 catalog drift snapshots below the first six rows", () => {
    for (const modelId of august26CatalogDriftModelIds) {
      expect(models.find((model) => model.id === modelId)).toMatchObject({
        catalog_status: modelId.startsWith("thinkingmachines/") ? "expired" : [
          "minimax/minimax-m3:free",
          "minimax/minimax-m2.7:free",
          "z-ai/glm-5.2:free",
        ].includes(modelId)
          ? "uncertain"
          : "live",
        catalog_counted: true,
        active: !modelId.startsWith("thinkingmachines/"),
        primary_operation: "chat",
        interaction_status: "ready",
        ui_entrypoint: "chat",
      });
      expect(models.findIndex((model) => model.id === modelId)).toBeGreaterThanOrEqual(
        2 + 6 * 3,
      );
    }
  });

  it("preserves the August 26 catalog drift model contracts", () => {
    const byId = new Map(models.map((model) => [model.id, model]));

    expect(byId.get("z-ai/glm-5.3-flash")).toMatchObject({
      input_modalities: ["text", "image", "video"],
      output_modalities: ["text"],
      context_length: 1_048_576,
      reasoning_declared: true,
      operations: expect.arrayContaining([
        "analyze_image",
        "analyze_video",
        "chat",
      ]),
      supported_parameters: expect.arrayContaining([
        "reasoning_effort",
        "tool_choice",
        "tools",
      ]),
    });
    expect(byId.get("z-ai/glm-5.3-flash")?.pricing.input).toBeCloseTo(0.075, 4);
    expect(byId.get("z-ai/glm-5.3-flash")?.pricing.output).toBeCloseTo(0.25, 4);

    expect(byId.get("tencent/hy-mt2-7b")).toMatchObject({
      input_modalities: ["text"],
      output_modalities: ["text"],
      context_length: 8_192,
      pricing: { input: 0.074, output: 0.295 },
      supported_parameters: expect.arrayContaining([
        "response_format",
        "structured_outputs",
      ]),
    });
    for (const modelId of [
      "thinkingmachines/inkling-small:free",
      "thinkingmachines/inkling:free",
    ]) {
      expect(byId.get(modelId)).toMatchObject({
        input_modalities: ["text", "image", "audio"],
        output_modalities: ["text"],
        context_length: 1_048_576,
        pricing_status: "free",
        pricing_basis: "free",
        reasoning_declared: true,
        operations: expect.arrayContaining([
          "analyze_audio",
          "analyze_image",
          "chat",
        ]),
      });
    }
    expect(byId.get("z-ai/glm-5.2:free")).toMatchObject({
      input_modalities: ["text"],
      output_modalities: ["text"],
      context_length: 32_768,
      pricing_status: "free",
      pricing_basis: "free",
      reasoning_declared: true,
    });
    expect(byId.get("minimax/minimax-m3:free")).toMatchObject({
      input_modalities: ["text", "image", "video"],
      output_modalities: ["text"],
      context_length: 1_048_576,
      pricing_status: "free",
      pricing_basis: "free",
      operations: expect.arrayContaining([
        "analyze_image",
        "analyze_video",
        "chat",
      ]),
    });
    expect(byId.get("minimax/minimax-m2.7:free")).toMatchObject({
      input_modalities: ["text"],
      output_modalities: ["text"],
      context_length: 196_608,
      pricing_status: "free",
      pricing_basis: "free",
      reasoning_declared: true,
    });
    expect(byId.get("mistralai/ministral-8b")).toMatchObject({
      input_modalities: ["text"],
      output_modalities: ["text"],
      context_length: 128_000,
      pricing: { input: 0.11, output: 0.11 },
    });
  });

  it("adds the latest August 26 models below the first six rows", () => {
    for (const modelId of august26LatestModelIds) {
      expect(models.find((model) => model.id === modelId)).toMatchObject({
        catalog_status: "live",
        catalog_counted: true,
        active: true,
      });
      expect(models.findIndex((model) => model.id === modelId)).toBeGreaterThanOrEqual(
        2 + 6 * 3,
      );
    }
  });

  it("preserves Qwen3.8 Flash and Muse Image contracts", () => {
    const byId = new Map(models.map((model) => [model.id, model]));

    expect(byId.get("qwen/qwen3.8-flash")).toMatchObject({
      canonical_slug: "qwen/qwen3.8-flash-20260826",
      input_modalities: ["text", "image", "video"],
      output_modalities: ["text"],
      operations: expect.arrayContaining([
        "analyze_image",
        "analyze_video",
        "chat",
      ]),
      primary_operation: "chat",
      interaction_status: "ready",
      ui_entrypoint: "chat",
      context_length: 1_000_000,
      pricing: { input: 0.15, output: 0.47 },
      reasoning_declared: true,
      openrouter_market: {
        series: "Qwen",
        author: "qwen",
        providers: ["Alibaba"],
        distillable: true,
        zero_data_retention: false,
      },
    });

    expect(byId.get("meta/muse-image")).toMatchObject({
      canonical_slug: "meta/muse-image-1.0-eval-20260824",
      input_modalities: ["text", "image"],
      output_modalities: ["image"],
      operations: ["generate_image"],
      primary_operation: "generate_image",
      pricing_status: "dynamic",
      pricing_basis: "media",
      supported_parameters: [],
      openrouter_market: {
        series: "Other",
        author: "meta",
        providers: ["Meta"],
        zero_data_retention: false,
      },
    });
    expect(byId.get("meta/muse-image")?.note).toContain("$0.01/张");
    expect(byId.get("meta/muse-image")?.note).toContain("暂不开放这些控件");
  });

  it("adds the August 27 models below the first six rows", () => {
    for (const modelId of august27LatestModelIds) {
      expect(models.find((model) => model.id === modelId)).toMatchObject({
        catalog_status:
          modelId === "inclusionai/ling-3.0-flash-fin:free"
            ? "uncertain"
            : "live",
        catalog_counted: true,
        active: true,
      });
      expect(models.findIndex((model) => model.id === modelId)).toBeGreaterThanOrEqual(
        2 + 6 * 3,
      );
    }
  });

  it("preserves Wan 3.0 Prime and Ling 3.0 Flash Fin contracts", () => {
    const byId = new Map(models.map((model) => [model.id, model]));

    expect(byId.get("alibaba/wan-3.0-prime")).toMatchObject({
      canonical_slug: "alibaba/wan-3.0-prime-20260827",
      input_modalities: ["text", "image"],
      output_modalities: ["video"],
      operations: ["generate_video"],
      primary_operation: "generate_video",
      interaction_status: "ready",
      ui_entrypoint: "multimodal",
      pricing_status: "dynamic",
      pricing_basis: "media",
      supported_parameters: [
        "resolution",
        "aspect_ratio",
        "duration",
        "frame_images",
        "generate_audio",
        "seed",
      ],
      openrouter_market: {
        series: "Other",
        author: "alibaba",
        providers: ["Alibaba"],
        discounted: true,
        zero_data_retention: false,
      },
    });
    expect(byId.get("alibaba/wan-3.0-prime")?.note).toContain(
      "$0.068、$0.14、$0.28/视频秒",
    );
    expect(byId.get("alibaba/wan-3.0-prime")?.note).toContain(
      "不开放参考图控件",
    );

    expect(byId.get("inclusionai/ling-3.0-flash-fin:free")).toMatchObject({
      canonical_slug: "inclusionai/ling-3.0-flash-fin-20260827",
      input_modalities: ["text"],
      output_modalities: ["text"],
      context_length: 262_144,
      pricing: { input: 0, output: 0 },
      pricing_status: "free",
      pricing_basis: "free",
      reasoning_declared: true,
      operations: ["chat"],
      supported_parameters: expect.arrayContaining([
        "reasoning",
        "include_reasoning",
        "tools",
        "tool_choice",
      ]),
      openrouter_market: {
        series: "Other",
        author: "inclusionai",
        providers: [],
        discounted: false,
        zero_data_retention: false,
        tool_call_success_rate: null,
      },
    });
  });

  it("adds the August 28 Hy4 snapshot below the first six rows", () => {
    for (const modelId of august28LatestModelIds) {
      expect(models.find((model) => model.id === modelId)).toMatchObject({
        catalog_status: "uncertain",
        catalog_counted: true,
        active: true,
        primary_operation: "chat",
        interaction_status: "ready",
        ui_entrypoint: "chat",
      });
      expect(models.findIndex((model) => model.id === modelId)).toBeGreaterThanOrEqual(
        2 + 6 * 3,
      );
    }
  });

  it("preserves the Hy4 reasoning, tools, pricing, and market contract", () => {
    expect(models.find((model) => model.id === "tencent/hy4-preview")).toMatchObject({
      canonical_slug: "tencent/hy4-preview-20260827",
      input_modalities: ["text"],
      output_modalities: ["text"],
      operations: ["chat"],
      job_capabilities: expect.arrayContaining([
        "text_chat",
        "coding",
        "reasoning",
        "tool_use",
      ]),
      context_length: 1_048_576,
      pricing: { input: 0.834, output: 2.501 },
      pricing_status: "fixed",
      pricing_basis: "token",
      reasoning_declared: true,
      supported_parameters: expect.arrayContaining([
        "reasoning",
        "reasoning_effort",
        "include_reasoning",
        "response_format",
        "structured_outputs",
        "tools",
        "tool_choice",
        "max_completion_tokens",
      ]),
      openrouter_market: {
        series: "Other",
        author: "tencent",
        providers: [],
        discounted: false,
        zero_data_retention: false,
        tool_call_success_rate: null,
      },
    });
  });

  it("adds the August 31 Granite snapshot below the first six rows", () => {
    for (const modelId of august31LatestModelIds) {
      expect(models.find((model) => model.id === modelId)).toMatchObject({
        catalog_status: "live",
        catalog_counted: true,
        active: true,
        primary_operation: "chat",
        interaction_status: "ready",
        ui_entrypoint: "chat",
      });
      expect(models.findIndex((model) => model.id === modelId)).toBeGreaterThanOrEqual(
        2 + 6 * 3,
      );
    }
  });

  it("preserves the Granite text, reasoning, tools, pricing, and market contract", () => {
    const granite = models.find(
      (model) => model.id === "ibm-granite/granite-4.2-8b",
    );

    expect(granite).toMatchObject({
      canonical_slug: "ibm-granite/granite-4.2-8b-20260831",
      input_modalities: ["text"],
      output_modalities: ["text"],
      operations: ["chat"],
      job_capabilities: expect.arrayContaining([
        "text_chat",
        "coding",
        "reasoning",
        "tool_use",
      ]),
      context_length: 131_072,
      pricing: { output: 0.15 },
      pricing_status: "fixed",
      pricing_basis: "token",
      reasoning_declared: true,
      supported_parameters: expect.arrayContaining([
        "reasoning",
        "reasoning_effort",
        "include_reasoning",
        "response_format",
        "structured_outputs",
        "tools",
        "tool_choice",
      ]),
      openrouter_market: {
        series: "Other",
        author: "ibm-granite",
        providers: ["CoreWeave"],
        discounted: false,
        zero_data_retention: true,
        tool_call_success_rate: expect.any(Number),
      },
    });
    expect(granite?.pricing.input).toBeCloseTo(0.06);
  });

  it("adds the September 1 catalog snapshots exactly once", () => {
    for (const modelId of september1LatestModelIds) {
      expect(models.filter((model) => model.id === modelId)).toHaveLength(1);
      expect(models.find((model) => model.id === modelId)).toMatchObject({
        catalog_status:
          modelId === "inception/mercury-2.5-preview" ? "uncertain" : "live",
        catalog_counted: true,
        active: true,
      });
    }
    for (const modelId of [
      "inception/mercury-2.5-preview",
      "minimax/hailuo-3-max",
    ]) {
      expect(models.findIndex((model) => model.id === modelId)).toBeGreaterThanOrEqual(
        2 + 6 * 3,
      );
    }
  });

  it("adds the GLM Flash latest alias as a callable router entry", () => {
    const alias = models.find(
      (model) => model.id === "~z-ai/glm-flash-latest",
    );

    expect(alias).toMatchObject({
      canonical_slug: "~z-ai/glm-flash-latest",
      input_modalities: ["text", "image", "video"],
      output_modalities: ["text"],
      catalog_status: "live",
      catalog_counted: true,
      active: true,
      primary_operation: "chat",
      interaction_status: "ready",
      pricing: { input: 0.075, output: 0.25 },
      openrouter_market: {
        series: "Router",
        author: "z-ai",
        providers: ["Wafer"],
        discounted: false,
        zero_data_retention: true,
      },
    });
    expect(models.findIndex((model) => model.id === alias?.id)).toBeGreaterThanOrEqual(
      2 + 6 * 3,
    );
  });

  it("preserves Mercury 2.5 and Claude Fable 5.1 contracts", () => {
    const byId = new Map(models.map((model) => [model.id, model]));
    const mercury = byId.get("inception/mercury-2.5-preview");
    const fable = byId.get("anthropic/claude-fable-5.1");

    expect(mercury).toMatchObject({
      canonical_slug: "inception/mercury-2.5-preview-20260831",
      input_modalities: ["text"],
      output_modalities: ["text"],
      primary_operation: "chat",
      interaction_status: "ready",
      context_length: 260_000,
      pricing: { input: 0.04, output: 0.15 },
      reasoning_declared: true,
      openrouter_market: {
        series: "Other",
        author: "inception",
        providers: [],
        discounted: false,
        zero_data_retention: false,
        tool_call_success_rate: null,
      },
    });
    expect(fable).toMatchObject({
      canonical_slug: "anthropic/claude-fable-5.1-20260831",
      input_modalities: ["text", "image", "file"],
      output_modalities: ["text"],
      primary_operation: "chat",
      interaction_status: "ready",
      context_length: 1_000_000,
      pricing: { input: 10, output: 50 },
      reasoning_declared: true,
      supported_parameters: expect.arrayContaining([
        "reasoning",
        "reasoning_effort",
        "include_reasoning",
        "response_format",
        "structured_outputs",
        "tools",
        "verbosity",
      ]),
      openrouter_market: {
        series: "Claude",
        author: "anthropic",
        providers: ["Azure"],
        discounted: false,
        zero_data_retention: false,
        tool_call_success_rate: expect.any(Number),
        artificial_analysis: {
          intelligence_index: expect.any(Number),
          coding_index: expect.any(Number),
          agentic_index: expect.any(Number),
        },
      },
    });
  });

  it("routes Hailuo 3 Max to the dedicated video workspace", () => {
    const hailuo = models.find(
      (model) => model.id === "minimax/hailuo-3-max",
    );

    expect(hailuo).toMatchObject({
      canonical_slug: "minimax/hailuo-3-max-20260901",
      input_modalities: ["text", "image"],
      output_modalities: ["video"],
      operations: ["generate_video"],
      primary_operation: "generate_video",
      interaction_status: "ready",
      ui_entrypoint: "multimodal",
      pricing_status: "dynamic",
      pricing_basis: "media",
      supported_parameters: [
        "resolution",
        "aspect_ratio",
        "duration",
        "frame_images",
      ],
      openrouter_market: {
        series: "Other",
        author: "minimax",
        providers: ["Minimax"],
        discounted: false,
        zero_data_retention: false,
      },
    });
    expect(hailuo?.note).toContain("480p $0.05/视频秒");
    expect(hailuo?.note).toContain("768p $0.08/视频秒");
  });

  it("routes the August 14 specialized models by their dedicated contracts", () => {
    for (const modelId of [
      "mistralai/voxtral-mini-3b-2507",
      "mistralai/voxtral-small-24b-2507-stt",
      "nvidia/nemotron-3.5-asr-streaming-multilingual-0.6b",
    ]) {
      expect(models.find((model) => model.id === modelId)).toMatchObject({
        input_modalities: ["audio"],
        output_modalities: ["transcription"],
        primary_operation: "transcribe",
        ui_entrypoint: "chat",
      });
    }

    expect(
      models.find((model) => model.id === "bytedance-seed/seedream-5-0-lite"),
    ).toMatchObject({
      input_modalities: ["text", "image"],
      output_modalities: ["image"],
      primary_operation: "generate_image",
      pricing_basis: "media",
      supported_parameters: [
        "resolution",
        "aspect_ratio",
        "n",
        "input_references",
        "seed",
      ],
    });
    expect(
      models.find((model) => model.id === "voyageai/voyage-code-4"),
    ).toMatchObject({
      input_modalities: ["text"],
      output_modalities: ["embeddings"],
      primary_operation: "embed",
      ui_entrypoint: "rag",
      context_length: 32_000,
      pricing: { input: 0.12, output: 0 },
    });
  });

  it("scatters non-positioned refresh cards below the sixth row", () => {
    for (const modelId of [
      "qwen/qwen3-reranker-8b",
      "qwen/qwen3-asr-1.7b",
      "qwen/qwen3-asr-0.6b",
      "x-ai/grok-4.6",
      "deepgram/flux-tts:free",
      "qwen/qwen3.8-2.4t-a95b",
      "bytedance-seed/seed-2-1-turbo",
      "bytedance-seed/seed-2.0-code",
      "bytedance/seedance-2.0-mini",
    ]) {
      expect(models.findIndex((model) => model.id === modelId)).toBeGreaterThanOrEqual(
        2 + 6 * 3,
      );
    }
  });

  it("adds both Qwen3 ASR snapshots as transcription entries", () => {
    for (const modelId of [
      "qwen/qwen3-asr-1.7b",
      "qwen/qwen3-asr-0.6b",
    ]) {
      expect(models.find((model) => model.id === modelId)).toMatchObject({
        catalog_status: "live",
        catalog_counted: true,
        input_modalities: ["audio"],
        output_modalities: ["transcription"],
        primary_operation: "transcribe",
        ui_entrypoint: "chat",
      });
      expect(
        models.find((model) => model.id === modelId)?.job_capabilities,
      ).not.toEqual(expect.arrayContaining(["coding", "translation"]));
    }
  });

  it("adds the newly discovered Qwen3 Reranker as a request-priced RAG entry", () => {
    expect(
      models.find((model) => model.id === "qwen/qwen3-reranker-8b"),
    ).toMatchObject({
      catalog_status: "live",
      catalog_counted: true,
      input_modalities: ["text"],
      output_modalities: ["rerank"],
      primary_operation: "rerank",
      ui_entrypoint: "rag",
      pricing_status: "dynamic",
      pricing_basis: "request",
      openrouter_market: {
        series: "Qwen3",
        author: "qwen",
      },
    });
  });

  it("keeps OpenRouter market facets separate from capability claims", () => {
    expect(
      models.find((model) => model.id === "xiaomi/mimo-v2.5")
        ?.openrouter_market,
    ).toMatchObject({
      series: "Other",
      author: "xiaomi",
      providers: [],
      categories: [],
    });
    expect(
      models.find((model) => model.id === "deepseek/deepseek-v4-flash")
        ?.openrouter_market,
    ).toMatchObject({
      series: "DeepSeek",
      author: "deepseek",
      providers: ["Cohere"],
      categories: expect.arrayContaining(["translation"]),
    });
    expect(
      models.some(
        (model) =>
          model.categories.includes("math") ||
          model.categories.includes("analysis"),
      ),
    ).toBe(false);
  });

  it("requires structured signals for coding and reasoning classifications", () => {
    expect(
      models.find((model) => model.id === "nvidia/nemotron-3-embed-1b:free")
        ?.job_capabilities,
    ).not.toContain("coding");

    for (const model of models.filter((candidate) =>
      candidate.job_capabilities.includes("reasoning"),
    )) {
      expect(
        model.supported_parameters.some((parameter) =>
          ["reasoning", "include_reasoning", "reasoning_effort"].includes(
            parameter,
          ),
        ) || model.reasoning_declared,
      ).toBe(true);
    }
  });

  it("separates explicit free tiers from non-token billing", () => {
    expect(
      models.find((model) => model.id === "bytedance-seed/seedream-5-0-pro"),
    ).toMatchObject({ pricing_status: "dynamic", pricing_basis: "media" });
    expect(
      models.find((model) => model.id === "bytedance/seedance-2.0-mini"),
    ).toMatchObject({ pricing_status: "dynamic", pricing_basis: "media" });
    expect(
      models.find((model) => model.id === "voyageai/rerank-2.5"),
    ).toMatchObject({ pricing_status: "dynamic", pricing_basis: "request" });
    expect(
      models.find((model) => model.id === "deepgram/flux-tts:free"),
    ).toMatchObject({ pricing_status: "free", pricing_basis: "free" });
    expect(
      models.find((model) => model.id === "openai/gpt-4o-mini-transcribe"),
    ).toMatchObject({ pricing_status: "fixed", pricing_basis: "token" });
    expect(
      models.find((model) => model.id === "openai/gpt-4o-transcribe"),
    ).toMatchObject({ pricing_status: "fixed", pricing_basis: "token" });
  });

  it("preserves normalized provider identities instead of collapsing to other", () => {
    expect(
      models.filter(
        (model) => model.catalog_counted && model.provider === "其他",
      ),
    ).toHaveLength(0);
  });

  it("keeps audited structured metadata aligned with OpenRouter", () => {
    const byId = new Map(models.map((model) => [model.id, model]));

    expect(byId.get("qwen/qwen3.8-2.4t-a95b")?.context_length).toBe(
      1_000_000,
    );
    expect(byId.get("nvidia/nemotron-3.5-lightning")).toMatchObject({
      context_length: 262_144,
      supported_parameters: expect.arrayContaining(["tool_choice", "tools"]),
    });
    expect(
      byId.get("bytedance-seed/seed-2-1-turbo")?.supported_parameters,
    ).not.toEqual(
      expect.arrayContaining(["presence_penalty", "reasoning_effort", "seed"]),
    );
    expect(
      byId.get("deepseek/deepseek-v4-pro-0813")?.supported_parameters,
    ).toEqual(
      expect.arrayContaining([
        "logit_bias",
        "min_p",
        "repetition_penalty",
        "seed",
        "structured_outputs",
        "top_k",
      ]),
    );

    expect(byId.get("~deepseek/deepseek-v4-flash-latest")?.pricing.input).toBeCloseTo(0.06);
    expect(byId.get("~deepseek/deepseek-v4-flash-latest")?.pricing.output).toBeCloseTo(0.18);
    expect(byId.get("z-ai/glm-5.2")?.pricing.input).toBeCloseTo(0.62);
    expect(byId.get("z-ai/glm-5.2")?.pricing.output).toBeCloseTo(2.42);
    expect(byId.get("moonshotai/kimi-k2.7-code")?.pricing).toEqual({"input":0.63,"output":3.5});
    expect(byId.get("deepseek/deepseek-v4-pro-0813")?.pricing).toEqual({ input: 1.32, output: 3.9600000000000004 });
    expect(
      byId.get("deepseek/deepseek-v4-pro-0813")?.openrouter_market,
    ).toMatchObject({
      providers: ["Relace"],
      discounted: false,
      zero_data_retention: true,
    });
    expect(byId.get("deepseek/deepseek-v4-pro")?.pricing.input).toBeCloseTo(0.89, 5);
    expect(byId.get("deepseek/deepseek-v4-pro")?.pricing.output).toBeCloseTo(1.5016, 4);
    expect(byId.get("deepseek/deepseek-v4-pro")?.openrouter_market).toMatchObject({
      providers: ["Relace"],
      discounted: false,
      zero_data_retention: true,
    });
    expect(byId.get("qwen/qwen3.5-9b")?.pricing.input).toBeCloseTo(0.085, 4);
    expect(byId.get("qwen/qwen3.5-9b")?.pricing.output).toBeCloseTo(0.125, 4);
    expect(byId.get("qwen/qwen3.6-35b-a3b")?.pricing.input).toBeCloseTo(0.12, 4);
    expect(byId.get("qwen/qwen3.6-35b-a3b")?.pricing.output).toBeCloseTo(0.9, 4);
    expect(byId.get("tencent/hy3")?.pricing).toEqual({"input":0.13199999999999998,"output":0.5279999999999999});
    expect(byId.get("qwen/qwen3.6-27b")?.pricing).toEqual({"input":0.44999999999999996,"output":3.1999999999999997});
    expect(byId.get("deepseek/deepseek-v4-flash")?.pricing).toEqual({"input":0.09,"output":0.18});
    expect(byId.get("qwen/qwen3.5-122b-a10b")?.pricing).toEqual({"input":0.26,"output":2.08});
    expect(byId.get("deepseek/deepseek-v3.2")?.pricing).toEqual({"input":0.26,"output":0.38});
    expect(byId.get("mistralai/voxtral-small-24b-2507")?.context_length).toBe(
      32_768,
    );
    expect(byId.get("google/gemma-3-27b-it")?.context_length).toBe(131_072);
    for (const modelId of ["z-ai/glm-5.3", "~z-ai/glm-latest"]) {
      expect(byId.get(modelId)?.supported_parameters).toEqual(
        expect.arrayContaining([
          "frequency_penalty",
          "logit_bias",
          "logprobs",
          "min_p",
          "presence_penalty",
          "repetition_penalty",
          "seed",
          "stop",
          "structured_outputs",
          "top_logprobs",
        ]),
      );
    }
    expect(
      byId.get("deepseek/deepseek-v4-pro-0813")?.pricing_time_windows,
    ).toHaveLength(6);
    expect(
      byId.get("deepseek/deepseek-v4-pro")?.pricing_time_windows,
    ).toEqual([]);
    expect(byId.get("qwen/qwen3.5-35b-a3b")?.pricing).toEqual({"input":0.14,"output":1});
    expect(byId.get("qwen/qwen3.5-397b-a17b")?.pricing).toEqual({ input: 0.44999999999999996, output: 3 });
    expect(byId.get("z-ai/glm-4.6")?.pricing).toEqual({"input":0.5,"output":2});
    expect(byId.get("meta/muse-glimmer-30b")?.pricing).toEqual({"input":0.3,"output":1.2});
    expect(byId.get("~moonshotai/kimi-latest")?.pricing).toEqual({ input: 0.192, output: 15.9 });
    expect(byId.get("deepseek/deepseek-chat-v3.1")?.pricing).toEqual({"input":0.25,"output":0.95});
    expect(byId.get("qwen/qwen2.5-vl-72b-instruct")?.pricing).toEqual({"input":0.7999999999999999,"output":1});
    expect(byId.get("deepseek/deepseek-chat")?.pricing).toEqual({"input":0.2574,"output":1.0287});
    expect(byId.get("meta-llama/llama-3.3-70b-instruct")?.pricing).toEqual({"input":0.59,"output":0.7899999999999999});
    expect(byId.get("undi95/remm-slerp-l2-13b")?.pricing).toEqual({"input":0.3,"output":0.5});
    expect(byId.get("ibm-granite/granite-4.2-8b")?.supported_parameters).toEqual(
      expect.arrayContaining([
        "reasoning_effort",
        "structured_outputs",
        "tool_choice",
        "tools",
      ]),
    );
    expect(
      byId.get("deepseek/deepseek-v4-flash-vision-exp")?.supported_parameters,
    ).toEqual(
      expect.arrayContaining([
        "reasoning_effort",
        "structured_outputs",
        "tool_choice",
        "tools",
      ]),
    );
    expect(byId.get("z-ai/glm-4.7-flash")?.catalog_status).toBe("live");
    expect(byId.get("~z-ai/glm-flash-latest")?.catalog_status).toBe("live");
    expect(byId.get("z-ai/glm-5.3")?.catalog_status).toBe("live");
    expect(byId.get("inclusionai/ling-3.0-tiny:free")?.catalog_status).toBe(
      "expired",
    );

    expect(byId.get("bytedance-seed/seed-2.0-code")?.pricing_overrides).toEqual([
      {
        min_prompt_tokens: 128_000,
        pricing: { input: 1, output: 6 },
        price_cny: { input: 6.77, output: 40.62 },
      },
    ]);
    expect(byId.get("x-ai/grok-4.6")?.pricing_overrides).toEqual([
      {
        min_prompt_tokens: 200_000,
        pricing: { input: 4, output: 12 },
        price_cny: { input: 27.08, output: 81.24 },
      },
    ]);
  });

  it("routes the three media snapshots to their dedicated workspaces", () => {
    expect(
      models.find((model) => model.id === "bytedance-seed/seedream-5-0-pro"),
    ).toMatchObject({
      primary_operation: "generate_image",
      output_modalities: ["image"],
    });
    expect(
      models.find((model) => model.id === "deepgram/flux-tts:free"),
    ).toMatchObject({
      primary_operation: "synthesize_speech",
      interaction_status: "ready",
      output_modalities: ["speech"],
    });
    expect(
      models.find((model) => model.id === "bytedance/seedance-2.0-mini"),
    ).toMatchObject({
      primary_operation: "generate_video",
      interaction_status: "ready",
      output_modalities: ["video"],
    });
  });

  it("uses V4.1 Flash for agent builder and workflow-agent defaults", () => {
    expect(DEFAULT_AGENT_BUILDER_MODEL_ID).toBe("deepseek/deepseek-v4.1-flash");
    expect(DEFAULT_WORKFLOW_AGENT_MODEL_ID).toBe("deepseek/deepseek-v4.1-flash");
  });

  it("restores GPT-5.2 Chat as live", () => {
    const model = models.find(
      (candidate) => candidate.id === "openai/gpt-5.2-chat",
    );

    expect(model?.catalog_status).toBe("live");
    expect(model?.active).toBe(true);
  });

  it("keeps uncertain entries callable below clearly available models", () => {
    const uncertain = models.filter(
      (model) => model.catalog_status === "uncertain",
    );
    const ling = uncertain.find(
      (model) => model.id === "inclusionai/ling-3.0-flash:free",
    );
    const lastClearIndex = models.reduce(
      (lastIndex, model, index) =>
        model.catalog_status === "live" ||
        model.catalog_status === "curated"
          ? index
          : lastIndex,
      -1,
    );
    const firstUncertainIndex = models.findIndex(
      (model) => model.catalog_status === "uncertain",
    );
    const firstExpiredIndex = models.findIndex(
      (model) => model.catalog_status === "expired",
    );

    expect(uncertain).toHaveLength(204);
    expect(uncertain.find((model) => model.id === "tencent/hy3")?.active).toBe(true);
    expect(ling?.active).toBe(true);
    expect(
      uncertain.find((model) => model.id === "mistralai/ministral-8b")
        ?.active,
    ).toBe(true);
    expect(
      uncertain.find((model) => model.id === "thedrummer/rocinante-12b")
        ?.active,
    ).toBe(true);
    expect(
      uncertain
        .filter((model) => model.id.startsWith("zyphra/zonos-v0.1-"))
        .map((model) => model.id)
        .sort(),
    ).toEqual([
      "zyphra/zonos-v0.1-hybrid",
      "zyphra/zonos-v0.1-transformer",
    ]);
    for (const modelId of [
      "allenai/olmo-3-32b-think",
      "arcee-ai/virtuoso-large",
      "kwaipilot/kat-coder-air-v2.5",
      "anthropic/claude-opus-4.7-fast",
      "anthropic/claude-opus-4.8-fast",
      "anthropic/claude-opus-5-fast",
    ]) {
      expect(uncertain.find((model) => model.id === modelId)).toMatchObject({
        active: true,
        catalog_status: "uncertain",
      });
    }
    expect(firstUncertainIndex).toBeGreaterThan(lastClearIndex);
    expect(firstExpiredIndex).toBeGreaterThan(firstUncertainIndex);
  });

  it("attaches all batch entries as uncounted serving variants", () => {
    const batchVariants = models.flatMap((model) =>
      model.serving_variants.filter((variant) => variant.type === "batch"),
    );
    const gemini = models.find(
      (model) => model.id === "google/gemini-2.5-flash",
    );
    const geminiBatch = gemini?.serving_variants.find(
      (variant) => variant.type === "batch",
    );

    expect(models.some((model) => model.id.endsWith(":batch"))).toBe(false);
    const gemini37 = models.find(
      (model) => model.id === "google/gemini-3.7-flash",
    );
    const gemini37Batch = gemini37?.serving_variants.find(
      (variant) => variant.type === "batch",
    );

    const geminiEmbedding = models.find(
      (model) => model.id === "google/gemini-embedding-2",
    );
    const geminiEmbeddingBatch = geminiEmbedding?.serving_variants.find(
      (variant) => variant.type === "batch",
    );
    const grok43Batch = models
      .find((model) => model.id === "x-ai/grok-4.3")
      ?.serving_variants.find(
        (variant) => variant.catalog_id === "x-ai/grok-4.3:batch",
      );
    const batchCatalogIds = batchVariants.map((variant) => variant.catalog_id);

    expect(batchVariants).toHaveLength(108);
    expect(batchCatalogIds).toContain("google/gemini-4-neon:batch");
    expect(batchCatalogIds).toContain("google/gemini-4-carbon:batch");
    expect(batchCatalogIds).toContain("google/gemini-4-hydrogen:batch");
    expect(batchCatalogIds).toContain("openai/gpt-6.2-astra:batch");
    expect(batchCatalogIds).toContain("openai/gpt-6.2-sol:batch");
    expect(batchCatalogIds).toContain("moonshotai/kimi-k3.1-pro:batch");
    expect(batchCatalogIds).toContain("openai/gpt-oss-120b:batch");
    expect(batchCatalogIds).toContain("openai/gpt-4o:batch");
    expect(batchCatalogIds).toContain("openai/gpt-5.6-luna:batch");
    expect(batchCatalogIds).toContain("openai/gpt-6-astra:batch");
    expect(batchCatalogIds).toContain("openai/gpt-6-astra-pro:batch");
    expect(batchCatalogIds).toContain("openai/gpt-6-luna:batch");
    expect(batchCatalogIds).toContain("openai/gpt-6-luna-pro:batch");
    expect(batchCatalogIds).toContain("openai/gpt-6-sol:batch");
    expect(batchCatalogIds).toContain("openai/gpt-6-sol-pro:batch");
    expect(batchCatalogIds).toContain("anthropic/claude-fable-5.2:batch");
    expect(batchCatalogIds).toContain("anthropic/claude-opus-5.5:batch");
    expect(batchCatalogIds).toContain("anthropic/claude-sonnet-5.5:batch");
    expect(batchCatalogIds).toContain("x-ai/grok-4.3:batch");
    expect(batchCatalogIds).not.toContain(
      "nvidia/nemotron-3-ultra-550b-a55b:batch",
    );
    expect(batchCatalogIds).not.toContain(
      "moonshotai/kimi-k2.7-code:batch",
    );
    expect(
      batchVariants.filter((variant) => variant.endpoint === "/v1/embeddings"),
    ).toHaveLength(5);
    expect(
      batchVariants.filter((variant) => variant.endpoint === "/v1/images/generations"),
    ).toHaveLength(8);
    expect(batchVariants.filter((v) => v.endpoint === "/v1/audio/transcriptions")).toHaveLength(4);
    expect(batchVariants.filter((v) => v.endpoint === "/v1/chat/completions")).toHaveLength(91);
    for (const variant of batchVariants) {
      const isTranscription = variant.endpoint === "/v1/audio/transcriptions";
      const isEmbedding = variant.endpoint === "/v1/embeddings";
      const isImage = variant.endpoint === "/v1/images/generations";
      expect(variant.catalog_id).toBe(`${variant.request_model_id}:batch`);
      expect(variant.request_model_id).not.toContain(":batch");
      expect(variant.input_modalities).toEqual(isTranscription ? ["audio"] : ["text"]);
      expect(variant.output_modalities).toEqual(
        isTranscription ? ["transcription"] : isImage ? ["image"] : isEmbedding ? ["embeddings"] : ["text"],
      );
      expect(variant.completion_window).toBe("24h");
      expect(variant.data_retention_days).toBe(30);
      expect(variant.endpoint).toBe(
        isTranscription ? "/v1/audio/transcriptions" : isImage ? "/v1/images/generations" : isEmbedding ? "/v1/embeddings" : "/v1/chat/completions",
      );
    }
    for (const catalogId of august28BatchCatalogIds) {
      const requestModelId = catalogId.replace(/:batch$/, "");
      const variant = models
        .find((model) => model.id === requestModelId)
        ?.serving_variants.find((candidate) => candidate.catalog_id === catalogId);
      expect(variant).toMatchObject({
        type: "batch",
        catalog_id: catalogId,
        request_model_id: requestModelId,
        endpoint: "/v1/chat/completions",
        input_modalities: ["text"],
        output_modalities: ["text"],
        completion_window: "24h",
        data_retention_days: 30,
      });
    }
    expect(gemini).toBeDefined();
    expect(geminiBatch).toBeUndefined();
    expect(gemini37Batch).toMatchObject({
      catalog_id: "google/gemini-3.7-flash:batch",
      request_model_id: "google/gemini-3.7-flash",
      endpoint: "/v1/chat/completions",
      input_modalities: ["text"],
      output_modalities: ["text"],
      pricing: { input: 0.375, output: 1.875 },
      completion_window: "24h",
      data_retention_days: 30,
    });
    expect(grok43Batch).toMatchObject({
      type: "batch",
      catalog_id: "x-ai/grok-4.3:batch",
      request_model_id: "x-ai/grok-4.3",
      endpoint: "/v1/chat/completions",
      input_modalities: ["text"],
      output_modalities: ["text"],
      pricing: { input: 1, output: 2 },
      pricing_overrides: [
        expect.objectContaining({
          min_prompt_tokens: 200_000,
          pricing: { input: 2, output: 4 },
        }),
      ],
      completion_window: "24h",
      data_retention_days: 30,
    });
    expect(geminiEmbeddingBatch).toMatchObject({
      catalog_id: "google/gemini-embedding-2:batch",
      request_model_id: "google/gemini-embedding-2",
      endpoint: "/v1/embeddings",
      input_modalities: ["text"],
      output_modalities: ["embeddings"],
      completion_window: "24h",
      data_retention_days: 30,
    });
    expect(
      models
        .find((model) => model.id === "anthropic/claude-fable-5.1")
        ?.serving_variants.find(
          (variant) =>
            variant.catalog_id === "anthropic/claude-fable-5.1:batch",
        ),
    ).toMatchObject({
      type: "batch",
      request_model_id: "anthropic/claude-fable-5.1",
      endpoint: "/v1/chat/completions",
      input_modalities: ["text"],
      output_modalities: ["text"],
      pricing: { input: 5, output: 25 },
      completion_window: "24h",
      data_retention_days: 30,
    });
    expect(
      models
        .find((model) => model.id === "qwen/qwen3.8-2.4t-a95b")
        ?.serving_variants.find(
          (variant) =>
            variant.catalog_id === "qwen/qwen3.8-2.4t-a95b:batch",
        ),
    ).toBeUndefined();
  });

  it("keeps only explicitly expired models inactive", () => {
    expect(
      models
        .filter((model) => model.catalog_status === "expired")
        .map((model) => model.id)
        .sort(),
    ).toEqual([
  "anthropic/claude-sonnet-4",
  "arcee-ai/trinity-large-thinking",
  "baidu/ernie-4.5-vl-424b-a47b",
  "deepseek/deepseek-r1-distill-llama-70b",
  "inclusionai/ling-3.0-tiny:free",
  "nex-agi/nex-n2-mini",
  "nex-agi/nex-n2-pro",
  "nex-agi/nex-n2.5-mini:free",
  "nex-agi/nex-n2.5-pro:free",
  "nousresearch/hermes-3-llama-3.1-405b",
  "nousresearch/hermes-3-llama-3.1-70b",
  "openai/gpt-5.3-chat",
  "perplexity/pplx-decider-v1.1-27b",
  "poolside/laguna-m.1",
  "poolside/laguna-m.1:free",
  "poolside/laguna-s-2.1",
  "poolside/laguna-s-2.1:free",
  "poolside/laguna-xs-2.1",
  "poolside/laguna-xs-2.1:free",
  "qwen/qwen-plus-2025-07-28",
  "qwen/qwen3-235b-a22b",
  "qwen/qwen3-30b-a3b-thinking-2507",
  "qwen/qwen3-8b",
  "qwen/qwen3-asr-flash-2026-02-10",
  "qwen/qwen3-coder-plus",
  "qwen/qwen3-max",
  "qwen/qwen3-max-thinking",
  "qwen/qwen3-vl-235b-a22b-thinking",
  "qwen/qwen3-vl-32b-instruct",
  "qwen/qwen3-vl-8b-thinking",
  "qwen/qwen3.6-max-preview",
  "stealth/ox-alpha",
  "stealth/space-bunny-alpha",
  "tencent/hy3:free",
  "thinkingmachines/inkling-small:free",
  "thinkingmachines/inkling:free",
  "upstage/solar-pro-3"
]);
  });

  it("keeps decision models on their dedicated structured-decision surface", () => {
    for (const modelId of [
      "upstage/solar-decide",
      "jaredpalmer/kev-4b",
      "respan/span-01",
      "respan/span-01-lite",
      "respan/span-01-lite:free",
      "typesafe/jev-1.13",
      "~typesafe/jev-latest",
      "togethercomputer/tev1-4b-experimental",
      "inception/mercury-decide:free",
      "liquid/d1",
    ]) {
      const model = models.find((candidate) => candidate.id === modelId);
      expect(model).toMatchObject({
        id: modelId,
        input_modalities: modelId === "~typesafe/jev-latest" ? ["text", "image"] : ["text"],
        output_modalities: ["decisions"],
        operations: ["decide"],
        primary_operation: "decide",
        ui_entrypoint: "decisions",
        job_capabilities: ["structured_decision"],
      });
      expect(model?.operations).not.toContain("chat");
    }
    expect(models.findIndex((model) => model.id === "jaredpalmer/kev-4b")).toBeGreaterThanOrEqual(
      2 + 6 * 3,
    );
  });

  it("adds the October 1 catalog models with specialized contracts and stable placement", () => {
    const byId = new Map(models.map((model) => [model.id, model]));
    expect(byId.get("bytedance-seed/seedream-5-0-flash")).toMatchObject({
      input_modalities: ["text", "image"],
      output_modalities: ["image"],
      operations: ["generate_image"],
      primary_operation: "generate_image",
      pricing_basis: "media",
      interaction_status: "planned",
      supported_parameters: [
        "resolution",
        "aspect_ratio",
        "n",
        "input_references",
        "seed",
      ],
    });
    expect(byId.get("black-forest-labs/flux-3-image")).toMatchObject({
      context_length: 46_864,
      input_modalities: ["text", "image"],
      output_modalities: ["image"],
      operations: ["generate_image"],
      pricing_basis: "media",
      interaction_status: "planned",
    });
    expect(byId.get("liquid/d1")).toMatchObject({
      context_length: 65_536,
      pricing: { input: 0.04, output: 0 },
      output_modalities: ["decisions"],
      operations: ["decide"],
      ui_entrypoint: "decisions",
    });
    expect(byId.get("apodex/apodex-1.1-mini:free")).toMatchObject({
      context_length: 262_144,
      pricing_status: "free",
      operations: ["chat"],
      reasoning_declared: true,
    });
    for (const [modelId, usd] of [
      ["microsoft/mai-voice-2.1-flash", 15],
      ["microsoft/mai-voice-2.1", 22],
    ] as const) {
      expect(byId.get(modelId)).toMatchObject({
        input_modalities: ["text"],
        output_modalities: ["speech"],
        operations: ["synthesize_speech"],
        pricing_basis: "media",
        media_pricing: { unit: "character_million", usd },
        interaction_status: "planned",
      });
    }
    expect(byId.get("unbiased/pareto-26.10-preview")).toMatchObject({
      context_length: 1_048_576,
      input_modalities: ["text", "image"],
      operations: expect.arrayContaining(["chat", "analyze_image"]),
      interaction_status: "ready",
    });
    expect(byId.get("unbiased/pareto-26.10-preview")?.pricing.input).toBeCloseTo(0.8);
    expect(byId.get("unbiased/pareto-26.10-preview")?.pricing.output).toBeCloseTo(3.2);
    for (const modelId of [
      "bytedance-seed/seedream-5-0-flash",
      "black-forest-labs/flux-3-image",
      "liquid/d1",
      "apodex/apodex-1.1-mini:free",
      "microsoft/mai-voice-2.1-flash",
      "microsoft/mai-voice-2.1",
      "unbiased/pareto-26.10-preview",
    ]) {
      expect(models.findIndex((model) => model.id === modelId)).toBeGreaterThanOrEqual(
        2 + 6 * 3,
      );
    }
  });

  it("adds the October 2 catalog models and adapts the paid Flux TTS route", () => {
    const byId = new Map(models.map((model) => [model.id, model]));
    expect(byId.get("inclusionai/ling-3.1-flash")).toMatchObject({
      context_length: 1_048_576,
      input_modalities: ["text"],
      output_modalities: ["text"],
      pricing: { input: 0.075, output: 0.22499999999999998 },
      pricing_status: "fixed",
      reasoning_declared: true,
      operations: ["chat"],
      interaction_status: "ready",
    });
    expect(byId.get("nvidia/switchyard")).toMatchObject({
      context_length: 1_000_000,
      pricing_status: "dynamic",
      operations: ["chat"],
      interaction_status: "ready",
    });
    expect(byId.get("deepgram/flux-tts")).toMatchObject({
      pricing_basis: "media",
      pricing_status: "dynamic",
      media_pricing: { unit: "character_million", usd: 45 },
      output_modalities: ["speech"],
      operations: ["synthesize_speech"],
      interaction_status: "planned",
    });
    expect(byId.get("deepgram/flux-tts:free")?.catalog_status).toBe("uncertain");
    for (const modelId of [
      "inclusionai/ling-3.1-flash",
      "nvidia/switchyard",
      "deepgram/flux-tts",
    ]) {
      expect(models.findIndex((model) => model.id === modelId)).toBeGreaterThanOrEqual(
        2 + 6 * 3,
      );
    }
  });

  it("adapts Seed Audio pricing and keeps new chat models on compatible surfaces", () => {
    const seedAudio = models.find(
      (model) => model.id === "bytedance-seed/seed-audio-1-0",
    );
    expect(seedAudio).toMatchObject({
      input_modalities: ["text"],
      output_modalities: ["speech"],
      operations: ["synthesize_speech"],
      primary_operation: "synthesize_speech",
      pricing_basis: "media",
      media_pricing: { unit: "audio_hour", usd: 9 },
    });

    expect(models.find((model) => model.id === "typesafe/jev-router")).toMatchObject({
      context_length: 1_000_000,
      input_modalities: ["audio", "file", "image", "text", "video"],
      output_modalities: ["text"],
      primary_operation: "chat",
      ui_entrypoint: "chat",
      pricing_basis: "dynamic",
    });
    expect(
      models.find((model) => model.id === "perceptron/perceptron-mk1.5"),
    ).toMatchObject({
      context_length: 36_864,
      input_modalities: ["text", "image", "video", "audio"],
      output_modalities: ["text"],
      primary_operation: "chat",
      ui_entrypoint: "chat",
    });
  });
});
