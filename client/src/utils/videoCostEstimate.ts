export interface VideoPricingProfile {
  model_id?: string;
  supported_resolutions: string[];
  supported_aspect_ratios: string[];
  supported_sizes: string[];
  pricing_skus: Record<string, string>;
}

export interface VideoUpscaleCostSelection {
  durationSeconds: number;
  width: number;
  height: number;
  upscaleFactor: number;
  creativity: number;
}

export interface VideoCostSelection {
  duration: number | null;
  resolution: string;
  aspectRatio: string;
  generateAudio: boolean;
  imageInputCount: number;
}

export interface VideoGenerationRateSelection {
  resolution: string;
  generateAudio: boolean;
  imageInputCount: number;
}

function pricingNumber(profile: VideoPricingProfile, key: string) {
  const raw = profile.pricing_skus[key];
  if (raw === undefined) return null;
  const value = Number(raw);
  return Number.isFinite(value) && value >= 0 ? value : null;
}

export function videoUpscaleUnitRate(
  profile: VideoPricingProfile,
  creativity: number,
) {
  const cents = pricingNumber(
    profile,
    creativity === 1
      ? "cents_per_megapixel_second_creative"
      : "cents_per_megapixel_second_precise",
  );
  return cents === null ? null : cents / 100;
}

export function estimateVideoUpscaleCost(
  profile: VideoPricingProfile,
  {
    durationSeconds,
    width,
    height,
    upscaleFactor,
    creativity,
  }: VideoUpscaleCostSelection,
) {
  const rate = videoUpscaleUnitRate(profile, creativity);
  if (
    rate === null ||
    durationSeconds <= 0 ||
    width <= 0 ||
    height <= 0 ||
    upscaleFactor <= 0
  ) {
    return null;
  }
  const outputMegapixels =
    (width * height * upscaleFactor * upscaleFactor) / 1_000_000;
  return outputMegapixels * durationSeconds * rate;
}

function selectedDimensions(
  profile: VideoPricingProfile,
  resolution: string,
  aspectRatio: string,
) {
  if (profile.model_id === "bytedance/seedance-2.6") {
    // Each resolution has a complete block in aspect-ratio order. For example,
    // 720p 1:1 is 960x960, so comparing the short edge to 720 loses valid sizes.
    const row = profile.supported_resolutions.indexOf(resolution);
    const column = profile.supported_aspect_ratios.indexOf(aspectRatio);
    const columns = profile.supported_aspect_ratios.length;
    if (row < 0 || column < 0 || profile.supported_sizes.length !== columns * profile.supported_resolutions.length) return null;
    const size = profile.supported_sizes[row * columns + column]?.match(/^(\d+)x(\d+)$/);
    if (!size) return null;
    const [x, y] = aspectRatio.split(":").map(Number);
    const width = Number(size[1]), height = Number(size[2]);
    return width > 0 && height > 0 && Math.abs(width / height - x / y) <= 0.02 ? { width, height } : null;
  }
  const resolutionMatch = resolution.trim().toLowerCase().match(/^(\d+)p$/);
  const ratioMatch = aspectRatio.trim().match(/^(\d+(?:\.\d+)?):(\d+(?:\.\d+)?)$/);
  if (!resolutionMatch || !ratioMatch) return null;
  const shortEdge = Number(resolutionMatch[1]);
  const selectedRatio = Number(ratioMatch[1]) / Number(ratioMatch[2]);

  for (const size of profile.supported_sizes) {
    const match = size.trim().toLowerCase().match(/^(\d+)x(\d+)$/);
    if (!match) continue;
    const width = Number(match[1]);
    const height = Number(match[2]);
    if (
      width > 0 &&
      height > 0 &&
      Math.min(width, height) === shortEdge &&
      Math.abs(width / height - selectedRatio) <= 0.02
    ) {
      return { width, height };
    }
  }
  return null;
}

export function supportedAspectRatiosForResolution(
  profile: VideoPricingProfile,
  resolution: string,
) {
  if (!resolution || profile.supported_sizes.length === 0) {
    return profile.supported_aspect_ratios;
  }
  const matched = profile.supported_aspect_ratios.filter((aspectRatio) =>
    Boolean(selectedDimensions(profile, resolution, aspectRatio)),
  );
  return matched.length > 0 ? matched : profile.supported_aspect_ratios;
}

export function estimateVideoCost(
  profile: VideoPricingProfile,
  {
    duration,
    resolution,
    aspectRatio,
    generateAudio,
    imageInputCount,
  }: VideoCostSelection,
) {
  if (duration === null || duration <= 0 || !resolution) return null;
  const perSecond = videoGenerationUnitRate(profile, {
    resolution,
    generateAudio,
    imageInputCount,
  });
  if (perSecond !== null) {
    const imageInputCents =
      imageInputCount > 0
        ? (pricingNumber(profile, "cents_per_image_input") ?? 0)
        : 0;
    return perSecond * duration + (imageInputCents * imageInputCount) / 100;
  }

  const dimensions = selectedDimensions(profile, resolution, aspectRatio);
  const baseKey = generateAudio ? "video_tokens" : "video_tokens_without_audio";
  const videoTokenRate = profile.model_id === "bytedance/seedance-2.6"
    ? pricingNumber(profile, resolution === "720p" ? baseKey : `video_tokens_${resolution.toLowerCase()}`)
    : pricingNumber(profile, baseKey) ?? pricingNumber(profile, "video_tokens");
  if (!dimensions || videoTokenRate === null) return null;

  const videoTokens =
    (dimensions.width * dimensions.height * duration * 24) / 1024;
  return videoTokens * videoTokenRate;
}

export function videoGenerationUnitRate(
  profile: VideoPricingProfile,
  {
    resolution,
    generateAudio,
    imageInputCount,
  }: VideoGenerationRateSelection,
) {
  if (!resolution) return null;
  const resolutionKey = resolution.toLowerCase();
  const mode = imageInputCount > 0 ? "image_to_video" : "text_to_video";
  const dollarKeys = [
    `video_output_seconds_${resolutionKey}`,
    generateAudio
      ? `duration_seconds_with_audio_${resolutionKey}`
      : `duration_seconds_without_audio_${resolutionKey}`,
    imageInputCount > 0 ? `reference_duration_seconds_${resolutionKey}` : "",
    `${mode}_duration_seconds_${resolutionKey}`,
    `duration_seconds_${resolutionKey}`,
    generateAudio
      ? "duration_seconds_with_audio"
      : "duration_seconds_without_audio",
    imageInputCount > 0 ? "reference_duration_seconds" : "",
    `${mode}_duration_seconds`,
    "duration_seconds",
  ];
  let perSecond: number | null = null;
  for (const key of dollarKeys) {
    const value = pricingNumber(profile, key);
    if (value !== null) {
      perSecond = value;
      break;
    }
  }
  if (perSecond === null) {
    const cents =
      pricingNumber(
        profile,
        `cents_per_video_output_second_${resolutionKey}`,
      ) ??
      pricingNumber(profile, `cents_per_second_output_${resolutionKey}`) ??
      pricingNumber(profile, "cents_per_video_output_second") ??
      pricingNumber(profile, "cents_per_second_output");
    if (cents !== null) perSecond = cents / 100;
  }
  return perSecond;
}
