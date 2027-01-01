export interface ImagePricingItem {
  billable: "input_text" | "input_image" | "input_reference" | "output_image";
  unit: "image" | "request" | "token";
  cost_usd: number;
  variant?: string | null;
}

export interface ImageCostEstimateInput {
  outputCount: number;
  referenceCount: number;
  resolution?: string;
  quality?: string;
}

export interface ImageCostEstimate {
  minUsd: number;
  maxUsd: number;
  inputUsd: number;
  exact: boolean;
}

// Verified against OpenRouter's dedicated image endpoint on 2026-08-12.
// Live profile pricing takes precedence; this keeps the snapshot usable when
// the optional pricing-detail request is temporarily unavailable.
export const GROK_IMAGINE_IMAGE_2_PRICING: ImagePricingItem[] = [
  { billable: "input_image", unit: "image", cost_usd: 0.01 },
  { billable: "output_image", unit: "image", cost_usd: 0.04, variant: "low_1k" },
  { billable: "output_image", unit: "image", cost_usd: 0.06, variant: "low_2k" },
  { billable: "output_image", unit: "image", cost_usd: 0.06, variant: "medium_1k" },
  { billable: "output_image", unit: "image", cost_usd: 0.08, variant: "medium_2k" },
];

// Verified against the dedicated Seedream endpoint on 2026-08-13. The live
// endpoint profile still takes precedence when OpenRouter updates its pricing.
export const SEEDREAM_5_PRO_PRICING: ImagePricingItem[] = [
  { billable: "input_image", unit: "image", cost_usd: 0.003 },
  { billable: "output_image", unit: "image", cost_usd: 0.045 },
  {
    billable: "output_image",
    unit: "image",
    cost_usd: 0.09,
    variant: "high_resolution",
  },
];

// Frozen from the dedicated Seedream 5.5 endpoint on 2026-11-12. Live endpoint
// profiles still take precedence when OpenRouter updates its pricing.
export const SEEDREAM_5_5_PRICING: ImagePricingItem[] = [
  { billable: "input_image", unit: "image", cost_usd: 0.008 },
  { billable: "output_image", unit: "image", cost_usd: 0.02 },
  {
    billable: "output_image",
    unit: "image",
    cost_usd: 0.035,
    variant: "high_resolution",
  },
];

// Verified against the dedicated Seedream endpoint on 2026-08-14. The Lite
// endpoint currently charges a flat rate per output image for both 2K and 4K.
export const SEEDREAM_5_LITE_PRICING: ImagePricingItem[] = [
  { billable: "output_image", unit: "image", cost_usd: 0.035 },
];

// Frozen from the dedicated Images endpoint on 2026-10-01. Live endpoint
// profiles still take precedence; these values keep the estimator useful when
// the optional pricing-detail request is unavailable.
export const SEEDREAM_5_FLASH_PRICING: ImagePricingItem[] = [
  { billable: "input_image", unit: "image", cost_usd: 0 },
  { billable: "output_image", unit: "image", cost_usd: 0.018 },
];

export const FLUX_3_IMAGE_PRICING: ImagePricingItem[] = [
  { billable: "output_image", unit: "image", cost_usd: 0.041, variant: "768" },
  { billable: "output_image", unit: "image", cost_usd: 0.048, variant: "1k" },
  { billable: "output_image", unit: "image", cost_usd: 0.07, variant: "1.5k" },
  { billable: "output_image", unit: "image", cost_usd: 0.1, variant: "2k" },
  { billable: "output_image", unit: "image", cost_usd: 0.607, variant: "4k" },
];

// Verified against the Muse Image model page and dedicated Images catalog on
// 2026-08-26. The endpoint-detail feed is currently empty, so this fallback is
// used only when no live structured pricing item is available.
export const MUSE_IMAGE_PRICING: ImagePricingItem[] = [
  { billable: "output_image", unit: "image", cost_usd: 0.01 },
];

// Frozen from the dedicated Riverflow V2.7 Pro endpoint on 2026-12-24.
export const RIVERFLOW_2_7_PRO_PRICING: ImagePricingItem[] = [
  { billable: "output_image", unit: "image", cost_usd: 0.13, variant: "1k" },
  { billable: "output_image", unit: "image", cost_usd: 0.15, variant: "2k" },
  { billable: "output_image", unit: "image", cost_usd: 0.17, variant: "4k" },
];

// Verified against OpenRouter's dedicated Images endpoint profiles on
// 2026-09-04. These models are billed per token, so the UI shows catalog rates
// without pretending that the final image-token count is known before a run.
export const MAI_IMAGE_TOKEN_PRICING_BY_MODEL_ID: Record<
  string,
  ImagePricingItem[]
> = {
  "microsoft/mai-image-2.7-flash": [
    { billable: "input_text", unit: "token", cost_usd: 0.00000175 },
    { billable: "input_image", unit: "token", cost_usd: 0.0000025 },
    { billable: "output_image", unit: "token", cost_usd: 0.00001 },
  ],
  "microsoft/mai-image-2.7": [
    { billable: "input_text", unit: "token", cost_usd: 0.000005 },
    { billable: "input_image", unit: "token", cost_usd: 0.000008 },
    { billable: "output_image", unit: "token", cost_usd: 0.000034 },
  ],
  "microsoft/mai-image-2.6-flash": [
    { billable: "input_text", unit: "token", cost_usd: 0.00000175 },
    { billable: "input_image", unit: "token", cost_usd: 0.0000025 },
    { billable: "output_image", unit: "token", cost_usd: 0.000019 },
  ],
  "microsoft/mai-image-2.6": [
    { billable: "input_text", unit: "token", cost_usd: 0.000005 },
    { billable: "input_image", unit: "token", cost_usd: 0.000008 },
    { billable: "output_image", unit: "token", cost_usd: 0.000038 },
  ],
};

// Verified against OpenRouter's dedicated Images endpoint profiles on
// 2026-09-08 for 2.5, and the dedicated 2.6 endpoint profiles on this refresh.
// Both generations currently publish the same dedicated image token rates.
export const GPT_IMAGE_2_5_TOKEN_PRICING_BY_MODEL_ID: Record<
  string,
  ImagePricingItem[]
> = Object.fromEntries(
  ["openai/gpt-image-2.5-flare", "openai/gpt-image-2.5-sunburst", "openai/gpt-image-2.6-flare", "openai/gpt-image-2.6-sunburst"].map(
    (modelId) => [
      modelId,
      [
        { billable: "input_text", unit: "token", cost_usd: 0.000005 },
        { billable: "input_image", unit: "token", cost_usd: 0.000008 },
        { billable: "output_image", unit: "token", cost_usd: 0.00003 },
      ] satisfies ImagePricingItem[],
    ],
  ),
);

export const MINIMAX_H3_IMAGE_TOKEN_PRICING_BY_MODEL_ID: Record<
  string,
  ImagePricingItem[]
> = {
  "minimax/minimax-h3-image": [
    { billable: "input_text", unit: "token", cost_usd: 0.0000023 },
    { billable: "input_image", unit: "token", cost_usd: 0.0000015 },
    { billable: "output_image", unit: "token", cost_usd: 0.0000038 },
  ],
  "minimax/minimax-h3-image-highspeed": [
    { billable: "input_text", unit: "token", cost_usd: 0.0000023 },
    { billable: "input_image", unit: "token", cost_usd: 0.000003 },
    { billable: "output_image", unit: "token", cost_usd: 0.0000076 },
  ],
};

// Verified against the four Recraft Styles endpoint profiles on 2026-08-26.
// Style creation is billed once per request, not once per reference image.
export const RECRAFT_V4_STYLES_PRICING_BY_MODEL_ID: Record<
  string,
  ImagePricingItem[]
> = {
  "recraft/recraft-v4-styles": [
    { billable: "input_reference", unit: "request", cost_usd: 0.005 },
    { billable: "output_image", unit: "image", cost_usd: 0.035 },
  ],
  "recraft/recraft-v4-styles-pro": [
    { billable: "input_reference", unit: "request", cost_usd: 0.005 },
    { billable: "output_image", unit: "image", cost_usd: 0.1 },
  ],
  "recraft/recraft-v4-styles-vector": [
    { billable: "input_reference", unit: "request", cost_usd: 0.005 },
    { billable: "output_image", unit: "image", cost_usd: 0.05 },
  ],
  "recraft/recraft-v4-styles-pro-vector": [
    { billable: "input_reference", unit: "request", cost_usd: 0.005 },
    { billable: "output_image", unit: "image", cost_usd: 0.12 },
  ],
};

function normalized(value?: string) {
  return value?.trim().toLowerCase() ?? "";
}

export function imageTokenPricingSummary(
  pricing: ImagePricingItem[],
): string | null {
  const labels: Partial<Record<ImagePricingItem["billable"], string>> = {
    input_text: "文本输入",
    input_image: "图片输入",
    output_image: "图片输出",
  };
  const items = pricing
    .filter((item) => item.unit === "token" && labels[item.billable])
    .map((item) => {
      const perMillion = item.cost_usd * 1_000_000;
      const amount = Number.isInteger(perMillion)
        ? perMillion.toFixed(0)
        : perMillion.toFixed(2);
      return `${labels[item.billable]} $${amount}/M Token`;
    });
  return items.length ? items.join(" · ") : null;
}

export function estimateImageCost(
  pricing: ImagePricingItem[],
  input: ImageCostEstimateInput,
): ImageCostEstimate | null {
  const outputCount = Math.max(1, Math.floor(input.outputCount));
  const referenceCount = Math.max(0, Math.floor(input.referenceCount));
  const resolution = normalized(input.resolution);
  const quality = normalized(input.quality);
  const hasHighResolutionVariant = pricing.some(
    (item) => normalized(item.variant ?? undefined) === "high_resolution",
  );
  const inputCosts = pricing
    .filter(
      (item) =>
        (item.billable === "input_image" && item.unit === "image") ||
        (item.billable === "input_reference" && item.unit === "request"),
    )
    .map((item) =>
      item.unit === "request"
        ? item.cost_usd
        : referenceCount * item.cost_usd,
    )
    .filter((value) => Number.isFinite(value) && value >= 0);
  let outputRates = pricing
    .filter(
      (item) => item.billable === "output_image" && item.unit === "image",
    )
    .filter((item) => {
      const variant = normalized(item.variant ?? undefined);
      if (!variant) {
        return !(resolution === "2k" && hasHighResolutionVariant);
      }
      if (variant === "high_resolution") {
        return !resolution || resolution === "2k";
      }
      if (resolution && variant === resolution) return true;
      if (quality && !variant.startsWith(`${quality}_`)) return false;
      if (resolution && !variant.endsWith(`_${resolution}`)) return false;
      return true;
    })
    .map((item) => item.cost_usd)
    .filter((value) => Number.isFinite(value) && value >= 0);

  if (!outputRates.length && (quality || resolution)) {
    outputRates = pricing
      .filter(
        (item) =>
          item.billable === "output_image" &&
          item.unit === "image" &&
          !normalized(item.variant ?? undefined),
      )
      .map((item) => item.cost_usd)
      .filter((value) => Number.isFinite(value) && value >= 0);
  }
  if (!outputRates.length || (referenceCount > 0 && !inputCosts.length)) {
    return null;
  }

  const inputUsd =
    referenceCount > 0 && inputCosts.length ? Math.max(...inputCosts) : 0;
  const minUsd = inputUsd + outputCount * Math.min(...outputRates);
  const maxUsd = inputUsd + outputCount * Math.max(...outputRates);
  return {
    minUsd,
    maxUsd,
    inputUsd,
    exact: Math.abs(minUsd - maxUsd) < 1e-9,
  };
}
