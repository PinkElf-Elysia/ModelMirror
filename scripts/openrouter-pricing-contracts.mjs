export const REQUIRED_AUDIO_HOUR_PRICING_OVERLAYS = new Map([
  ["x-ai/grok-stt-2.0", Object.freeze({
    unit: "audio_hour", pricingBasis: "media", sourcePricingField: "prompt",
    normalizedPricingField: "input", normalizedPriceDivisor: 1_000_000,
    normalizedPriceMultiplier: 3_600, sourcePriceMultiplier: 3_600,
    marketPricing: Object.freeze({pricingField: "prompt", displayKind: "unit", skuLabel: "Audio Seconds", unitLabel: "/second", priceMultiplier: 3_600, pricingJsonKey: "stt:audio_seconds", pricingJsonMultiplier: 3_600}),
  })],
  ["moondream/parakeet-ultra", Object.freeze({
    unit: "audio_hour", pricingBasis: "media", sourcePricingField: "prompt",
    normalizedPricingField: "input", normalizedPriceDivisor: 1_000_000,
    normalizedPriceMultiplier: 3_600, sourcePriceMultiplier: 3_600,
    marketPricing: Object.freeze({pricingField: "prompt", displayKind: "unit", skuLabel: "Audio Seconds", unitLabel: "/second", priceMultiplier: 3_600, pricingJsonKey: "stt:audio_seconds", pricingJsonMultiplier: 3_600}),
  })],
  ["nvidia/nemotron-3.5-transcribe", Object.freeze({
    unit: "audio_hour", pricingBasis: "media", sourcePricingField: "prompt",
    normalizedPricingField: "input", normalizedPriceDivisor: 1_000_000,
    normalizedPriceMultiplier: 3_600, sourcePriceMultiplier: 3_600,
    marketPricing: Object.freeze({pricingField: "prompt", displayKind: "unit", skuLabel: "Audio Seconds", unitLabel: "/second", priceMultiplier: 3_600, pricingJsonKey: "stt:audio_seconds", pricingJsonMultiplier: 3_600}),
  })],
  ...["mistralai/voxtral-small-transcribe-3-0", "mistralai/voxtral-mini-transcribe-3-0"].map((id) => [id, Object.freeze({
    unit: "audio_hour", pricingBasis: "media", sourcePricingField: "prompt",
    normalizedPricingField: "input", normalizedPriceDivisor: 1_000_000,
    normalizedPriceMultiplier: 3_600, sourcePriceMultiplier: 3_600,
    marketPricing: Object.freeze({
      pricingField: "prompt", displayKind: "unit", skuLabel: "Audio Seconds",
      unitLabel: "/second", priceMultiplier: 3_600,
      pricingJsonKey: "stt:audio_seconds", pricingJsonMultiplier: 3_600,
    }),
  })]),
  ...["elevenlabs/scribe-v2", "elevenlabs/scribe-v2-medical"].map((id) => [
    id,
    Object.freeze({
      unit: "audio_hour", pricingBasis: "media",
      sourcePricingField: "prompt", normalizedPricingField: "input",
      normalizedPriceDivisor: 1_000_000, normalizedPriceMultiplier: 3_600,
      sourcePriceMultiplier: 3_600,
    }),
  ]),
  [
    "bytedance-seed/seed-audio-1-0",
    Object.freeze({
      unit: "audio_hour",
      pricingBasis: "media",
      sourcePricingField: "completion",
      normalizedPricingField: "output",
      normalizedPriceDivisor: 1_000_000,
      normalizedPriceMultiplier: 3_600,
      sourcePriceMultiplier: 3_600,
    }),
  ],
  [
    "fish-audio/transcribe-1-pro",
    Object.freeze({
      unit: "audio_hour",
      pricingBasis: "media",
      sourcePricingField: "prompt",
      normalizedPricingField: "input",
      normalizedPriceDivisor: 1_000_000,
      normalizedPriceMultiplier: 3_600,
      sourcePriceMultiplier: 3_600,
      marketPricing: Object.freeze({
        pricingField: "prompt",
        displayKind: "unit",
        skuLabel: "Audio Seconds",
        unitLabel: "/second",
        priceMultiplier: 3_600,
        pricingJsonKey: "fish_audio_stt:audio_seconds",
        pricingJsonMultiplier: 3_600,
      }),
    }),
  ],
  ...["assemblyai/universal-3-5-pro", "assemblyai/universal-3-6-pro"].map((id) => [
    id,
    Object.freeze({
      unit: "audio_hour",
      pricingBasis: "media",
      sourcePricingField: "prompt",
      normalizedPricingField: "input",
      normalizedPriceDivisor: 1_000_000,
      normalizedPriceMultiplier: 3_600,
      sourcePriceMultiplier: 3_600,
      marketPricing: Object.freeze({
        pricingField: "prompt",
        displayKind: "unit",
        skuLabel: "Audio Seconds",
        unitLabel: "/second",
        priceMultiplier: 3_600,
        pricingJsonKey: "assemblyai_stt:audio_seconds",
        pricingJsonMultiplier: 3_600,
      }),
    }),
  ]),
  [
    "meta/muse-voice-transcribe-1.0",
    Object.freeze({
      unit: "audio_hour",
      pricingBasis: "media",
      sourcePricingField: "prompt",
      normalizedPricingField: "input",
      normalizedPriceDivisor: 1_000_000,
      normalizedPriceMultiplier: 3_600,
      sourcePriceMultiplier: 3_600,
      marketPricing: Object.freeze({
        pricingField: "prompt",
        displayKind: "unit",
        skuLabel: "Audio Seconds",
        unitLabel: "/second",
        priceMultiplier: 3_600,
        pricingJsonKey: "meta_stt:audio_hours",
      }),
    }),
  ],
  ...["cohere/transcribe-2", "cohere/transcribe-2-nano"].map((id) => [id, Object.freeze({
    unit: "audio_hour", pricingBasis: "media", sourcePricingField: "prompt",
    normalizedPricingField: "input", normalizedPriceDivisor: 1_000_000,
    normalizedPriceMultiplier: 3_600, sourcePriceMultiplier: 3_600,
    marketPricing: Object.freeze({pricingField: "prompt", displayKind: "unit", skuLabel: "Audio Seconds", unitLabel: "/second", priceMultiplier: 3_600, pricingJsonKey: "stt:audio_seconds", pricingJsonMultiplier: 3_600}),
  })]),
  ...["microsoft/mai-transcribe-2", "microsoft/mai-transcribe-2.5", "microsoft/azure-llm-speech"].map((id) => [
    id,
    Object.freeze({
      unit: "audio_hour",
      pricingBasis: "media",
      sourcePricingField: "prompt",
      normalizedPricingField: "input",
      normalizedPriceDivisor: 1_000_000,
      marketPricing: Object.freeze({
        pricingField: "prompt",
        displayKind: "unit",
        skuLabel: "Audio Hours",
        unitLabel: "/hour",
        pricingJsonKey: "microsoft_stt:audio_hours",
      }),
    }),
  ]),
  ...[
    "inworld/inworld-stt-1.5",
    "mistralai/voxtral-small-transcribe-3-1",
    "mistralai/voxtral-mini-transcribe-3-1",
    "stepfun/stepaudio-3-asr-max",
    "elevenlabs/scribe-v3",
  ].map((id) => [
    id,
    Object.freeze({
      unit: "audio_hour",
      pricingBasis: "media",
      sourcePricingField: "prompt",
      normalizedPricingField: "input",
      normalizedPriceDivisor: 1_000_000,
      normalizedPriceMultiplier: 3_600,
      sourcePriceMultiplier: 3_600,
      marketPricing: Object.freeze({
        pricingField: "prompt",
        displayKind: "unit",
        skuLabel: "Audio Seconds",
        unitLabel: "/second",
        priceMultiplier: 3_600,
        pricingJsonKey: "stt:audio_seconds",
        pricingJsonMultiplier: 3_600,
      }),
    }),
  ]),
]);

// Speech units must never silently fall back to token prices.
export const REQUIRED_UNIT_PRICING_OVERLAYS = new Map([
  ...REQUIRED_AUDIO_HOUR_PRICING_OVERLAYS,
  ...[
    ["resembleai/chatterbox-multilingual", "character_million"],
    ["resembleai/chatterbox-turbo", "character_million"],
    ["inworld/inworld-tts-2-flash", "character_million"],
    ["inworld/inworld-tts-2", "character_million"],
    ["mistralai/voxtral-mini-tts-3-1", "character_million"],
    ["stepfun/stepaudio-3-tts", "character_million"],
    ["fish-audio/s3-pro", "utf8_byte_million"],
    ["qwen/qwen3-tts-1.7b", "character_million"],
    ["speechify/simba-3.5", "character_million"],
    ["assemblyai/assemblyai-tts-1-1", "character_million"],
    ["qwen/qwen-audio-3.1-tts-plus", "character_million"],
    ["bytedance-seed/seed-tts-3-0", "character_million"],
    ["mistralai/voxtral-mini-tts-3-0", "character_million"],
    ["heygen/heygen-voice-1", "character_million"],
    ["heygen/heygen-voice-1-turbo", "character_million"],
    ["fish-audio/drama-3", "utf8_byte_million"],
  ].map(([id, unit]) => [id, Object.freeze({
    unit, pricingBasis: "media", sourcePricingField: "prompt",
    normalizedPricingField: "input", normalizedPriceDivisor: 1,
    sourcePriceMultiplier: 1_000_000,
  })]),
]);

function finiteNumber(value) {
  if (value === null || value === undefined || value === "") return null;
  const number = Number(value);
  return Number.isFinite(number) ? number : null;
}

export function normalizedCatalogPricePerUnit(model, contract) {
  const value = finiteNumber(
    model?.pricing?.[contract.normalizedPricingField],
  );
  const divisor = finiteNumber(contract.normalizedPriceDivisor);
  if (value === null || divisor === null || divisor <= 0) return null;
  return (value / divisor) * finiteNumber(contract.normalizedPriceMultiplier ?? 1);
}

function stripBatchSuffix(value) {
  return String(value ?? "").replace(/:batch$/, "");
}

function marketModelIdentity(record) {
  const variantId = String(
    record?.endpoint?.model_variant_slug || record?.slug || "",
  );
  return {
    id: stripBatchSuffix(variantId),
    isBatch: variantId.endsWith(":batch"),
  };
}

function auditMarketPricingRecord(record, contract, expectedPrice) {
  const endpoint = record?.endpoint;
  const marketContract = contract.marketPricing;
  const reasons = [];
  const endpointPrice = finiteNumber(
    endpoint?.pricing?.[marketContract.pricingField],
  );
  const marketPriceMultiplier = finiteNumber(marketContract.priceMultiplier ?? 1) ?? 1;
  if (endpointPrice === null) {
    reasons.push("market_endpoint_price_invalid");
  } else if (
    expectedPrice !== null &&
    Math.abs(endpointPrice * marketPriceMultiplier - expectedPrice) > 1e-12
  ) {
    reasons.push("market_endpoint_price_mismatch");
  }

  const displayPricing = Array.isArray(endpoint?.display_pricing)
    ? endpoint.display_pricing
    : Array.isArray(endpoint?.pricing?.display_pricing)
      ? endpoint.pricing.display_pricing
      : [];
  const displayEntry =
    displayPricing.find((entry) => entry?.sku_label === marketContract.skuLabel) ??
    displayPricing[0];
  if (!displayEntry) {
    reasons.push("market_display_pricing_missing");
  } else {
    if (displayEntry.kind !== marketContract.displayKind) {
      reasons.push("market_display_kind_mismatch");
    }
    if (displayEntry.sku_label !== marketContract.skuLabel) {
      reasons.push("market_sku_label_mismatch");
    }
    if (displayEntry.unitLabel !== marketContract.unitLabel) {
      reasons.push("market_unit_label_mismatch");
    }
    const displayPrice = finiteNumber(displayEntry.price);
    if (displayPrice === null) {
      reasons.push("market_display_price_invalid");
    } else if (
      expectedPrice !== null &&
      Math.abs(displayPrice * marketPriceMultiplier - expectedPrice) > 1e-12
    ) {
      reasons.push("market_display_price_mismatch");
    }
  }

  if (endpoint?.pricing_json != null) {
    const pricingJsonValue = finiteNumber(
      endpoint?.pricing_json?.[marketContract.pricingJsonKey],
    );
    const pricingJsonMultiplier =
      finiteNumber(marketContract.pricingJsonMultiplier ?? 1) ?? 1;
    if (pricingJsonValue === null) {
      reasons.push("market_pricing_json_sku_missing");
    } else if (
      expectedPrice !== null &&
      Math.abs(pricingJsonValue * pricingJsonMultiplier - expectedPrice) > 1e-12
    ) {
      reasons.push("market_pricing_json_price_mismatch");
    }
  }
  return reasons;
}

export function auditAudioHourPricingOverlays({
  localModels,
  sourceModels,
  marketModels,
}) {
  const localById = new Map(localModels.map((model) => [model.id, model]));
  const sourceById = new Map(sourceModels.map((model) => [model.id, model]));
  const marketRecordsById = new Map();
  for (const record of marketModels ?? []) {
    const { id, isBatch } = marketModelIdentity(record);
    if (!id || isBatch) continue;
    const records = marketRecordsById.get(id) ?? [];
    records.push(record);
    marketRecordsById.set(id, records);
  }
  const candidateIds = new Set(
    [...REQUIRED_UNIT_PRICING_OVERLAYS.keys()].filter(
      (id) =>
        localById.has(id) ||
        sourceById.has(id) ||
        marketRecordsById.has(id),
    ),
  );
  for (const model of localModels) {
    if (model.media_pricing?.unit === "audio_hour") candidateIds.add(model.id);
  }

  return [...candidateIds]
    .sort((left, right) => left.localeCompare(right))
    .map((id) => {
      const registeredContract = REQUIRED_UNIT_PRICING_OVERLAYS.get(id);
      const contract = registeredContract ?? {
        unit: "audio_hour",
        pricingBasis: "media",
        sourcePricingField: "prompt",
        normalizedPricingField: "input",
        normalizedPriceDivisor: 1_000_000,
      };
      const local = localById.get(id);
      const source = sourceById.get(id);
      const sourcePrice = finiteNumber(
        source?.pricing?.[contract.sourcePricingField],
      );
      const normalizedSourcePrice =
        sourcePrice === null
          ? null
          : sourcePrice * (finiteNumber(contract.sourcePriceMultiplier ?? 1) ?? 1);
      const overlayPrice = finiteNumber(local?.media_pricing?.usd);
      const reasons = [];

      if (!registeredContract) {
        reasons.push("pricing_overlay_contract_unregistered");
      }
      if (!local) reasons.push("local_model_missing");
      if (local && !local.media_pricing) reasons.push("overlay_missing");
      if (
        local?.media_pricing &&
        local.media_pricing.unit !== contract.unit
      ) {
        reasons.push("wrong_unit");
      }
      if (local && local.pricing_basis !== contract.pricingBasis) {
        reasons.push("pricing_basis_not_media");
      }
      if (normalizedSourcePrice === null) reasons.push("invalid_source_price");
      if (local?.media_pricing && overlayPrice === null) {
        reasons.push("invalid_overlay_price");
      }
      if (
        normalizedSourcePrice !== null &&
        overlayPrice !== null &&
        Math.abs(normalizedSourcePrice - overlayPrice) > 1e-12
      ) {
        reasons.push("price_mismatch");
      }
      const marketRecords = marketRecordsById.get(id) ?? [];
      if (contract.marketPricing) {
        if (marketRecords.length === 0) {
          reasons.push("market_realtime_record_missing");
        } else {
          const expectedPrice = overlayPrice ?? normalizedSourcePrice;
          const marketAudits = marketRecords.map((record) =>
            auditMarketPricingRecord(record, contract, expectedPrice),
          );
          if (!marketAudits.some((auditReasons) => auditReasons.length === 0)) {
            marketAudits.sort((left, right) => left.length - right.length);
            reasons.push(...marketAudits[0]);
          }
        }
      }

      return {
        id,
        reasons,
        source_usd_per_audio_hour: normalizedSourcePrice,
        overlay_usd_per_audio_hour: overlayPrice,
        pricing_basis: local?.pricing_basis ?? null,
        pricing_unit: local?.media_pricing?.unit ?? null,
        market_record_count: marketRecords.length,
      };
    })
    .filter((item) => item.reasons.length > 0);
}
