import { describe, expect, it } from "vitest";
import {
  estimateVideoCost,
  estimateVideoUpscaleCost,
  supportedAspectRatiosForResolution,
  videoGenerationUnitRate,
  videoUpscaleUnitRate,
} from "./videoCostEstimate";

const seedance25Profile = {
  supported_resolutions: ["480p", "720p"],
  supported_aspect_ratios: ["16:9", "4:3", "1:1", "3:4", "9:16", "21:9"],
  supported_sizes: [
    "854x480",
    "752x560",
    "640x640",
    "560x752",
    "480x854",
    "992x432",
    "1280x720",
    "1112x834",
    "960x960",
    "834x1112",
    "720x1280",
    "1470x630",
  ],
  pricing_skus: {
    video_tokens: "0.0000107",
    video_tokens_without_audio: "0.0000107",
    video_tokens_with_video_input: "0.0000064",
  },
};

describe("estimateVideoCost", () => {
  it("selects the exact Seedance 2.6 size and token tier, including silent and portrait output", () => {
    const profile = {
      model_id: "bytedance/seedance-2.6",
      supported_resolutions: ["720p", "1080p", "4K"],
      supported_aspect_ratios: seedance25Profile.supported_aspect_ratios,
      supported_sizes: [
        ...seedance25Profile.supported_sizes.slice(6),
        "1920x1080", "1440x1080", "1080x1080", "1080x1440", "1080x1920", "2520x1080",
        "3840x2160", "2880x2160", "2160x2160", "2160x2880", "2160x3840", "5040x2160",
      ],
      pricing_skus: {
        video_tokens: "0.0000117", video_tokens_without_audio: "0.0000117",
        video_tokens_1080p: "0.0000128", video_tokens_4k: "0.0000052",
      },
    };
    for (const [resolution, rate] of [["720p", 0.25272], ["1080p", 0.62208], ["4K", 1.01088]] as const) {
      expect(supportedAspectRatiosForResolution(profile, resolution)).toEqual(profile.supported_aspect_ratios);
      for (const generateAudio of [true, false]) {
        const options = { duration: 4, resolution, aspectRatio: "16:9", generateAudio, imageInputCount: 0 };
        expect(estimateVideoCost(profile, options)).toBeCloseTo(4 * rate, 6);
        expect(estimateVideoCost(profile, { ...options, aspectRatio: "9:16" })).toBeCloseTo(4 * rate, 6);
      }
    }
    for (const resolution of ["4K", "1080p", "720p"]) {
      expect(estimateVideoCost({ ...profile, pricing_skus: { video_tokens: "0.0000117" } }, {
        duration: 4, resolution, aspectRatio: "16:9", generateAudio: false, imageInputCount: 0,
      })).toBeNull();
    }
  });

  it("uses Muse Video 2's output-second price", () => {
    expect(estimateVideoCost({
      model_id: "meta/muse-video-2", supported_resolutions: ["720p"],
      supported_aspect_ratios: ["16:9"], supported_sizes: [],
      pricing_skus: { video_output_seconds_720p: "0.08" },
    }, { duration: 5, resolution: "720p", aspectRatio: "16:9", generateAudio: true, imageInputCount: 0 }))
      .toBeCloseTo(0.40);
  });

  it("prices Grok Lite resolution tiers and the first frame separately", () => {
    const profile = {
      supported_resolutions: ["480p", "720p", "1080p"],
      supported_aspect_ratios: ["16:9"], supported_sizes: [],
      pricing_skus: { cents_per_image_input: "1", cents_per_video_output_second_480p: "2", cents_per_video_output_second_720p: "3", cents_per_video_output_second_1080p: "14" },
    };
    for (const [resolution, price] of [["480p", 0.1], ["720p", 0.15], ["1080p", 0.7]] as const) {
      expect(estimateVideoCost(profile, { duration: 5, resolution, aspectRatio: "16:9", generateAudio: false, imageInputCount: 1 })).toBeCloseTo(price + 0.01);
    }
  });
  it("estimates Seedance 2.5 from its selected size and video-token rate", () => {
    const estimate = estimateVideoCost(seedance25Profile, {
      duration: 4,
      resolution: "480p",
      aspectRatio: "16:9",
      generateAudio: false,
      imageInputCount: 0,
    });

    expect(estimate).toBeCloseTo(0.411201, 6);
  });

  it("keeps existing per-second pricing ahead of the video-token fallback", () => {
    const estimate = estimateVideoCost(
      {
        supported_resolutions: ["720p"],
        supported_aspect_ratios: ["16:9"],
        supported_sizes: ["1280x720"],
        pricing_skus: {
          duration_seconds_without_audio_720p: "0.25",
          video_tokens: "0.0000107",
        },
      },
      {
        duration: 4,
        resolution: "720p",
        aspectRatio: "16:9",
        generateAudio: false,
        imageInputCount: 1,
      },
    );

    expect(estimate).toBe(1);
  });

  it("does not guess a video-token estimate without a matching catalog size", () => {
    const estimate = estimateVideoCost(seedance25Profile, {
      duration: 4,
      resolution: "720p",
      aspectRatio: "2:1",
      generateAudio: false,
      imageInputCount: 0,
    });

    expect(estimate).toBeNull();
  });

  it("maps Seedance Mini sizes by dimensions when a resolution omits one aspect ratio", () => {
    const miniProfile = {
        supported_resolutions: ["480p", "720p"],
        supported_aspect_ratios: ["1:1", "3:4", "9:16", "4:3", "16:9", "21:9", "9:21"],
        supported_sizes: [
          "480x480", "480x640", "480x854", "640x480", "854x480", "1120x480",
          "720x720", "720x960", "720x1280", "720x1680", "960x720", "1280x720", "1680x720",
        ],
        pricing_skus: { video_tokens: "0.0000035" },
      };
    const estimate = estimateVideoCost(
      miniProfile,
      {
        duration: 4,
        resolution: "720p",
        aspectRatio: "16:9",
        generateAudio: true,
        imageInputCount: 0,
      },
    );

    expect(estimate).toBeCloseTo(0.3024, 6);
    expect(supportedAspectRatiosForResolution(miniProfile, "480p")).not.toContain("9:21");
    expect(supportedAspectRatiosForResolution(miniProfile, "720p")).toContain("9:21");
  });

  it("uses Wan 3.0 resolution-specific per-second pricing", () => {
    const wanProfile = {
      supported_resolutions: ["480p", "720p", "1080p"],
      supported_aspect_ratios: ["16:9"],
      supported_sizes: [],
      pricing_skus: {
        duration_seconds_480p: "0.05",
        duration_seconds_720p: "0.1",
        duration_seconds_1080p: "0.2",
      },
    };

    expect(
      videoGenerationUnitRate(wanProfile, {
        resolution: "1080p",
        generateAudio: true,
        imageInputCount: 1,
      }),
    ).toBe(0.2);
    expect(
      estimateVideoCost(wanProfile, {
        duration: 30,
        resolution: "1080p",
        aspectRatio: "16:9",
        generateAudio: true,
        imageInputCount: 1,
      }),
    ).toBe(6);
  });

  it("uses Wan 3.0 Prime's faster tiered per-second pricing", () => {
    const wanPrimeProfile = {
      supported_resolutions: ["480p", "720p", "1080p"],
      supported_aspect_ratios: ["16:9", "4:3", "1:1", "3:4", "9:16"],
      supported_sizes: [],
      pricing_skus: {
        duration_seconds_480p: "0.068",
        duration_seconds_720p: "0.14",
        duration_seconds_1080p: "0.28",
      },
    };

    expect(
      videoGenerationUnitRate(wanPrimeProfile, {
        resolution: "720p",
        generateAudio: true,
        imageInputCount: 1,
      }),
    ).toBe(0.14);
    expect(
      estimateVideoCost(wanPrimeProfile, {
        duration: 12,
        resolution: "720p",
        aspectRatio: "16:9",
        generateAudio: true,
        imageInputCount: 1,
      }),
    ).toBeCloseTo(1.68);
  });

  it("uses Hailuo 3 Max resolution-specific per-second pricing", () => {
    const hailuoProfile = {
      supported_resolutions: ["768p", "480p"],
      supported_aspect_ratios: ["21:9", "16:9", "4:3", "1:1", "3:4", "9:16"],
      supported_sizes: [],
      pricing_skus: {
        duration_seconds: "0.08",
        duration_seconds_480p: "0.05",
        duration_seconds_768p: "0.08",
      },
    };

    expect(
      estimateVideoCost(hailuoProfile, {
        duration: 15,
        resolution: "480p",
        aspectRatio: "21:9",
        generateAudio: false,
        imageInputCount: 0,
      }),
    ).toBeCloseTo(0.75);
    expect(
      estimateVideoCost(hailuoProfile, {
        duration: 15,
        resolution: "768p",
        aspectRatio: "9:16",
        generateAudio: false,
        imageInputCount: 1,
      }),
    ).toBeCloseTo(1.2);
  });

  it("uses HeyGen Video 1 reference pricing for first-frame requests", () => {
    const heygenProfile = {
      supported_resolutions: ["480p", "768p"],
      supported_aspect_ratios: ["16:9"],
      supported_sizes: [],
      pricing_skus: {
        duration_seconds_480p: "0.02",
        duration_seconds_768p: "0.03",
        reference_duration_seconds_480p: "0.04",
        reference_duration_seconds_768p: "0.06",
      },
    };

    expect(
      estimateVideoCost(heygenProfile, {
        duration: 10,
        resolution: "768p",
        aspectRatio: "16:9",
        generateAudio: false,
        imageInputCount: 0,
      }),
    ).toBeCloseTo(0.3);
    expect(
      estimateVideoCost(heygenProfile, {
        duration: 10,
        resolution: "768p",
        aspectRatio: "16:9",
        generateAudio: false,
        imageInputCount: 1,
      }),
    ).toBeCloseTo(0.6);
  });

  it("shows Avatar IV's unit price when script length determines duration", () => {
    const avatarProfile = {
      supported_resolutions: ["720p", "1080p"],
      supported_aspect_ratios: ["16:9", "9:16", "1:1"],
      supported_sizes: [],
      pricing_skus: { duration_seconds: "0.05" },
    };

    expect(
      videoGenerationUnitRate(avatarProfile, {
        resolution: "720p",
        generateAudio: false,
        imageInputCount: 1,
      }),
    ).toBe(0.05);
    expect(
      estimateVideoCost(avatarProfile, {
        duration: null,
        resolution: "720p",
        aspectRatio: "1:1",
        generateAudio: false,
        imageInputCount: 1,
      }),
    ).toBeNull();
  });

  it("prices HeyGen Avatar 6 and Avatar 6 Turbo 1080p and 2K unit rates", () => {
    const avatar6 = {
      supported_resolutions: ["1080p", "2K"],
      supported_aspect_ratios: [],
      supported_sizes: [],
      pricing_skus: {
        duration_seconds_1080p: "0.1",
        duration_seconds_2k: "0.145",
      },
    };
    const avatar6Turbo = {
      supported_resolutions: ["1080p", "2K"],
      supported_aspect_ratios: [],
      supported_sizes: [],
      pricing_skus: {
        duration_seconds_1080p: "0.05",
        duration_seconds_2k: "0.0875",
      },
    };

    expect(
      videoGenerationUnitRate(avatar6, {
        resolution: "1080p",
        generateAudio: false,
        imageInputCount: 1,
      }),
    ).toBe(0.1);
    expect(
      videoGenerationUnitRate(avatar6, {
        resolution: "2K",
        generateAudio: false,
        imageInputCount: 1,
      }),
    ).toBe(0.145);
    expect(
      videoGenerationUnitRate(avatar6Turbo, {
        resolution: "1080p",
        generateAudio: false,
        imageInputCount: 1,
      }),
    ).toBe(0.05);
    expect(
      videoGenerationUnitRate(avatar6Turbo, {
        resolution: "2K",
        generateAudio: false,
        imageInputCount: 1,
      }),
    ).toBe(0.0875);
    expect(
      estimateVideoCost(avatar6, {
        duration: null,
        resolution: "1080p",
        aspectRatio: "",
        generateAudio: false,
        imageInputCount: 1,
      }),
    ).toBeNull();
  });
});

describe("estimateVideoUpscaleCost", () => {
  const profile = {
    supported_resolutions: [],
    supported_aspect_ratios: [],
    supported_sizes: [],
    pricing_skus: {
      cents_per_megapixel_second_precise: "7.5",
      cents_per_megapixel_second_creative: "10.5",
    },
  };

  it("uses output megapixel-seconds and the selected enhancement rate", () => {
    expect(
      estimateVideoUpscaleCost(profile, {
        durationSeconds: 10,
        width: 1280,
        height: 720,
        upscaleFactor: 2,
        creativity: 0,
      }),
    ).toBeCloseTo(2.7648, 6);
    expect(videoUpscaleUnitRate(profile, 1)).toBe(0.105);
  });

  it("returns no estimate when local video metadata is unavailable", () => {
    expect(
      estimateVideoUpscaleCost(profile, {
        durationSeconds: 0,
        width: 0,
        height: 0,
        upscaleFactor: 2,
        creativity: 1,
      }),
    ).toBeNull();
  });
});
