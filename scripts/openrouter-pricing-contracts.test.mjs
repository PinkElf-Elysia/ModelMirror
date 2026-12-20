import assert from "node:assert/strict";
import test from "node:test";
import { auditAudioHourPricingOverlays } from "./openrouter-pricing-contracts.mjs";

const source = {
  id: "microsoft/mai-transcribe-2",
  pricing: { prompt: "0.1" },
};

test("StepAudio 3 and Fish S3 Pro check duration, character and UTF-8 byte SKUs, not tokens", () => {
  for (const [id, prompt, unit, usd, sku, label, key] of [
    ["stepfun/stepaudio-3-asr-max", "0.0001667", "audio_hour", 0.60012, "Audio Seconds", "/second", "stt:audio_seconds"],
    ["stepfun/stepaudio-3-tts", "0.000014", "character_million", 14, "Characters", "/M characters", "tts:characters"],
    ["fish-audio/s3-pro", "0.000015", "utf8_byte_million", 15, "UTF-8 Bytes", "/M UTF-8 bytes", "fish_audio_tts:utf8_bytes"],
  ]) {
    const model = { id, pricing_basis: "media", media_pricing: { unit, usd } };
    const endpoint = {
      model_variant_slug: id, pricing: { prompt }, pricing_json: { [key]: prompt },
      display_pricing: [{ kind: "unit", sku_label: sku, price: prompt, unitLabel: label }],
    };
    const audit = (local, entry = endpoint) => auditAudioHourPricingOverlays({
      localModels: [local], sourceModels: [{ id, pricing: { prompt } }], marketModels: [{ endpoint: entry }],
    });
    assert.deepEqual(audit(model), []);
    assert.ok(audit({ id })[0].reasons.includes("overlay_missing"));
    assert.ok(audit(model, { ...endpoint, pricing_json: {} })[0].reasons.includes("market_pricing_json_sku_missing"));
    assert.ok(audit(model, { ...endpoint, display_pricing: [{ ...endpoint.display_pricing[0], unitLabel: "/token" }] })[0].reasons.includes("market_unit_label_mismatch"));
  }
});

test("Voxtral 3 audio seconds cannot drift into token pricing", () => {
  for (const [id, prompt] of [["mistralai/voxtral-small-transcribe-3-0", "0.0000666667"], ["mistralai/voxtral-mini-transcribe-3-0", "0.0000583333"], ["x-ai/grok-stt-2.0", "0.0000277777777778"]]) {
    const row = { id, pricing_basis: "media", media_pricing: {unit: "audio_hour", usd: Number(prompt) * 3600} };
    const marketRow = {slug: id, endpoint: {model_variant_slug: id, pricing: {prompt}, display_pricing: [{kind: "unit", sku_label: "Audio Seconds", price: prompt, unitLabel: "/second"}], pricing_json: {"stt:audio_seconds": prompt}}};
    const audit = (local, records = [marketRow]) => auditAudioHourPricingOverlays({localModels: [local], sourceModels: [{id, pricing: {prompt}}], marketModels: records});
    assert.deepEqual(audit(row), []);
    assert.ok(audit({id})[0].reasons.includes("overlay_missing"));
    const wrongUnit = structuredClone(marketRow);
    wrongUnit.endpoint.display_pricing[0].unitLabel = "/M tokens";
    assert.ok(audit(row, [wrongUnit])[0].reasons.includes("market_unit_label_mismatch"));
  }
});

test("HeyGen characters and Drama UTF-8 bytes cannot become token prices", () => {
  for (const [id, unit, prompt, usd] of [
    ["qwen/qwen3-tts-1.7b", "character_million", "0.00002", 20],
    ["speechify/simba-3.5", "character_million", "0.000015", 15],
    ["heygen/heygen-voice-1", "character_million", "0.000015", 15],
    ["heygen/heygen-voice-1-turbo", "character_million", "0.0000075", 7.5],
    ["fish-audio/drama-3", "utf8_byte_million", "0.000002", 2],
  ]) {
    const row = { id, pricing_basis: "media", media_pricing: { unit, usd } };
    const audit = (local) => auditAudioHourPricingOverlays({ localModels: [local], sourceModels: [{ id, pricing: { prompt } }], marketModels: [] });
    assert.deepEqual(audit(row), []);
    assert.ok(audit({ id, pricing_basis: "token" })[0].reasons.includes("overlay_missing"));
    assert.ok(audit({ ...row, media_pricing: { unit: "audio_hour", usd } })[0].reasons.includes("wrong_unit"));
    assert.ok(audit({ ...row, media_pricing: { unit, usd: usd + 1 } })[0].reasons.includes("price_mismatch"));
  }
});

const fishSource = {
  id: "fish-audio/transcribe-1-pro",
  pricing: { prompt: "0.0001" },
};
const fishLocal = {
  id: "fish-audio/transcribe-1-pro",
  pricing_basis: "media",
  media_pricing: { unit: "audio_hour", usd: 0.36 },
};
const fishMarket = {
  slug: "fish-audio/transcribe-1-pro",
  endpoint: {
    model_variant_slug: "fish-audio/transcribe-1-pro",
    pricing: { prompt: "0.0001" },
    display_pricing: [
      {
        kind: "unit",
        sku_label: "Audio Seconds",
        price: "0.0001",
        displayMultiplier: 1,
        unitLabel: "/second",
      },
    ],
    pricing_json: { "fish_audio_stt:audio_seconds": "0.0001" },
  },
};
const local = {
  id: "microsoft/mai-transcribe-2",
  pricing_basis: "media",
  media_pricing: { unit: "audio_hour", usd: 0.1 },
};
const market = {
  slug: "microsoft/mai-transcribe-2",
  endpoint: {
    model_variant_slug: "microsoft/mai-transcribe-2",
    pricing: { prompt: "0.1" },
    display_pricing: [
      {
        kind: "unit",
        sku_label: "Audio Hours",
        price: "0.1",
        displayMultiplier: 1,
        unitLabel: "/hour",
      },
    ],
    pricing_json: { "microsoft_stt:audio_hours": "0.1" },
  },
};

const museSource = {
  id: "meta/muse-voice-transcribe-1.0",
  pricing: { prompt: "0.00005" },
};
const museLocal = {
  id: "meta/muse-voice-transcribe-1.0",
  pricing_basis: "media",
  media_pricing: { unit: "audio_hour", usd: 0.18 },
};
const museMarket = {
  slug: "meta/muse-voice-transcribe-1.0",
  endpoint: {
    model_variant_slug: "meta/muse-voice-transcribe-1.0",
    pricing: { prompt: "0.00005" },
    display_pricing: [
      {
        kind: "unit",
        sku_label: "Audio Seconds",
        price: "0.00005",
        displayMultiplier: 1,
        unitLabel: "/second",
      },
    ],
    pricing_json: { "meta_stt:audio_hours": "0.18" },
  },
};

const assemblySource = {
  id: "assemblyai/universal-3-5-pro",
  pricing: { prompt: "0.000125" },
};
const assemblyLocal = {
  id: "assemblyai/universal-3-5-pro",
  pricing_basis: "media",
  media_pricing: { unit: "audio_hour", usd: 0.45 },
};
const assemblyMarket = {
  slug: "assemblyai/universal-3-5-pro",
  endpoint: {
    model_variant_slug: "assemblyai/universal-3-5-pro",
    pricing: { prompt: "0.000125" },
    display_pricing: [
      {
        kind: "unit",
        sku_label: "Audio Seconds",
        price: "0.000125",
        displayMultiplier: 1,
        unitLabel: "/second",
      },
    ],
    pricing_json: { "assemblyai_stt:audio_seconds": "0.000125" },
  },
};

test("accepts the Universal-3.5 Pro audio-hour overlay", () => {
  assert.deepEqual(
    auditAudioHourPricingOverlays({
      localModels: [assemblyLocal],
      sourceModels: [assemblySource],
      marketModels: [assemblyMarket],
    }),
    [],
  );
});

test("requires Universal-3.6 Pro seconds-to-hour pricing", () => {
  const id = "assemblyai/universal-3-6-pro";
  const source = { id, pricing: { prompt: "0.0000833333" } };
  const local = { id, pricing_basis: "media", media_pricing: { unit: "audio_hour", usd: 0.29999988 } };
  const market = structuredClone(assemblyMarket);
  market.slug = id;
  market.endpoint.model_variant_slug = id;
  market.endpoint.pricing.prompt = source.pricing.prompt;
  market.endpoint.display_pricing[0].price = source.pricing.prompt;
  market.endpoint.pricing_json["assemblyai_stt:audio_seconds"] = source.pricing.prompt;
  assert.deepEqual(auditAudioHourPricingOverlays({ localModels: [local], sourceModels: [source], marketModels: [market] }), []);
  assert.notDeepEqual(auditAudioHourPricingOverlays({ localModels: [{ id }], sourceModels: [source], marketModels: [market] }), []);
  assert.notDeepEqual(auditAudioHourPricingOverlays({ localModels: [{ ...local, media_pricing: { unit: "audio_hour", usd: 83.3333 } }], sourceModels: [source], marketModels: [market] }), []);
});

test("accepts the required Fish Transcribe 1 Pro audio-hour overlay", () => {
  assert.deepEqual(
    auditAudioHourPricingOverlays({
      localModels: [fishLocal],
      sourceModels: [fishSource],
      marketModels: [fishMarket],
    }),
    [],
  );
});

test("accepts the required Muse Voice audio-hour overlay", () => {
  assert.deepEqual(
    auditAudioHourPricingOverlays({
      localModels: [museLocal],
      sourceModels: [museSource],
      marketModels: [museMarket],
    }),
    [],
  );
});

test("accepts the required MAI audio-hour overlay", () => {
  assert.deepEqual(
    auditAudioHourPricingOverlays({
      localModels: [local],
      sourceModels: [source],
      marketModels: [market],
    }),
    [],
  );
});

test("reports a required overlay that was removed", () => {
  const [mismatch] = auditAudioHourPricingOverlays({
    localModels: [{ ...local, media_pricing: undefined }],
    sourceModels: [source],
    marketModels: [market],
  });
  assert.equal(mismatch.id, local.id);
  assert.deepEqual(mismatch.reasons, ["overlay_missing"]);
});

test("reports wrong units, bases, invalid prices, and price drift", () => {
  const [wrongContract] = auditAudioHourPricingOverlays({
    localModels: [
      {
        ...local,
        pricing_basis: "token",
        media_pricing: { unit: "audio_minute", usd: "not-a-price" },
      },
    ],
    sourceModels: [source],
    marketModels: [market],
  });
  assert.deepEqual(wrongContract.reasons, [
    "wrong_unit",
    "pricing_basis_not_media",
    "invalid_overlay_price",
  ]);

  const [sourceMissing] = auditAudioHourPricingOverlays({
    localModels: [local],
    sourceModels: [{ ...source, pricing: { prompt: null } }],
    marketModels: [market],
  });
  assert.deepEqual(sourceMissing.reasons, ["invalid_source_price"]);

  const [drift] = auditAudioHourPricingOverlays({
    localModels: [local],
    sourceModels: [{ ...source, pricing: { prompt: "0.2" } }],
    marketModels: [market],
  });
  assert.deepEqual(drift.reasons, ["price_mismatch"]);
});

test("fails closed when the market unit changes but the numeric price does not", () => {
  const [drift] = auditAudioHourPricingOverlays({
    localModels: [local],
    sourceModels: [source],
    marketModels: [
      {
        ...market,
        endpoint: {
          ...market.endpoint,
          display_pricing: [
            {
              ...market.endpoint.display_pricing[0],
              sku_label: "Audio Minutes",
              unitLabel: "/minute",
            },
          ],
        },
      },
    ],
  });
  assert.deepEqual(drift.reasons, [
    "market_sku_label_mismatch",
    "market_unit_label_mismatch",
  ]);
});

test("fails closed when the market pricing SKU changes", () => {
  const [drift] = auditAudioHourPricingOverlays({
    localModels: [local],
    sourceModels: [source],
    marketModels: [
      {
        ...market,
        endpoint: {
          ...market.endpoint,
          pricing_json: { "microsoft_stt:audio_minutes": "0.1" },
        },
      },
    ],
  });
  assert.deepEqual(drift.reasons, ["market_pricing_json_sku_missing"]);
});

test("fails closed when the market pricing record is absent", () => {
  const [drift] = auditAudioHourPricingOverlays({
    localModels: [local],
    sourceModels: [source],
    marketModels: [],
  });
  assert.deepEqual(drift.reasons, ["market_realtime_record_missing"]);
});

test("does not accept a Batch record as the realtime pricing authority", () => {
  const [drift] = auditAudioHourPricingOverlays({
    localModels: [local],
    sourceModels: [source],
    marketModels: [
      {
        ...market,
        slug: "microsoft/mai-transcribe-2:batch",
        endpoint: {
          ...market.endpoint,
          model_variant_slug: "microsoft/mai-transcribe-2:batch",
        },
      },
    ],
  });
  assert.deepEqual(drift.reasons, ["market_realtime_record_missing"]);
});

test("requires every local audio-hour overlay to register its market contract", () => {
  const unregistered = {
    ...local,
    id: "vendor/future-transcriber",
  };
  const drift = auditAudioHourPricingOverlays({
    localModels: [unregistered],
    sourceModels: [
      {
        ...source,
        id: unregistered.id,
      },
    ],
    marketModels: [
      {
        slug: unregistered.id,
        endpoint: {
          model_variant_slug: unregistered.id,
          pricing: { prompt: "0.1" },
          display_pricing: [
            {
              kind: "unit",
              sku_label: "Audio Minutes",
              price: "0.1",
              unitLabel: "/minute",
            },
          ],
          pricing_json: { "vendor:audio_minutes": "0.1" },
        },
      },
    ],
  }).find((item) => item.id === unregistered.id);
  assert.ok(drift);
  assert.deepEqual(drift.reasons, [
    "pricing_overlay_contract_unregistered",
  ]);
});
