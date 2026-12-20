from __future__ import annotations

import sqlite3
from collections.abc import AsyncIterator
from pathlib import Path
from typing import Any, Literal

import pytest
from fastapi import FastAPI
import httpx
from httpx import (
    ASGITransport,
    AsyncClient,
    MockTransport,
    Request,
    Response,
)

from server.model_router.egress import ProviderEgressPolicy
from server.model_router.repository import SCHEMA_VERSION, SQLiteRouterRepository
from server.model_router.schemas import RouterConnectionCreate
from server.model_router.service import ModelRouterService
from server.multimodal.api import configure_video_job_service, router
from server.multimodal.stt import MultimodalServiceError, OpenRouterTarget
from server.multimodal.video_catalog import (
    VideoCatalogService,
    VideoModelCatalogResponse,
    VideoModelProfile,
    VideoProviderOption,
    VideoUpscaleFactorRange,
)
from server.multimodal.video_jobs import (
    OpenRouterVideoJobAdapter,
    VideoContent,
    VideoJobService,
)


PNG = b"\x89PNG\r\n\x1a\n" + b"safe-image"
VIDEO = b"\x00\x00\x00\x18ftypmp42safe-video"


@pytest.mark.asyncio
@pytest.mark.parametrize("model_id", ["google/gemini-omni-1.1-flash", "google/gemini-omni-1.2-flash"])
async def test_omni_rejects_unpriced_no_audio_request(tmp_path: Path, model_id: str):
    router_instance = router_service(tmp_path)
    adapter = FakeAdapter()
    service = VideoJobService(router_instance, StubCatalog(router_instance, model_id=model_id), adapter=adapter)
    with pytest.raises(MultimodalServiceError) as caught:
        await service.create(model_id=model_id, prompt="Public fixture", duration=5, resolution="720p", idempotency_key="omni-no-audio-0001")
    assert caught.value.code == "native_audio_required"
    assert adapter.submit_calls == []


def router_service(
    storage: Path, *, tenant_id: str = "local"
) -> ModelRouterService:
    repository = SQLiteRouterRepository.open(storage)
    connection = repository.create_connection(
        tenant_id,
        RouterConnectionCreate(
            name="OpenRouter",
            kind="openrouter",
            base_url="https://openrouter.ai/api/v1",
            api_key="video-job-secret",
        ),
    )
    repository.save_test_result(
        tenant_id,
        connection.id,
        health="online",
        model_count=1,
        checked_at="2026-07-29T00:00:00+00:00",
        error_code=None,
        error_hint=None,
    )
    return ModelRouterService(repository, tenant_id=tenant_id)


class StubCatalog:
    def __init__(
        self,
        router: ModelRouterService,
        *,
        supports_first_frame: bool = True,
        supports_generated_audio: bool = True,
        supports_seed: bool = True,
        model_id: str = "google/veo-test",
        supports_last_frame: bool = True,
        supports_reference_images: bool = False,
        max_reference_images: int | None = None,
        provider_options: list[VideoProviderOption] | None = None,
        verification_entry_enabled: bool = True,
        verification_requires_cost_estimate: bool = False,
        pricing_skus: dict[str, str] | None = None,
        requires_source_video: bool = False,
        source_video_task: Literal["edit", "upscale"] | None = None,
        requires_reference_audio: bool = False,
        supports_reference_video: bool = False,
        upscale_factor: tuple[float, float] | None = None,
        creativity: list[int] | None = None,
        catalog_status: Literal[
            "online", "stale", "offline", "disabled"
        ] = "online",
    ) -> None:
        self.router = router
        self.force_requests: list[bool] = []
        self.catalog_status = catalog_status
        self.profile = VideoModelProfile(
            model_id=model_id,
            operation="generate_video",
            supported_resolutions=["720p", "1080p"],
            supported_aspect_ratios=["16:9", "9:16"],
            supported_durations=[5, 8],
            supported_frame_types=[
                *(
                    ["first_frame"]
                    if supports_first_frame
                    else []
                ),
                *(
                    ["last_frame"]
                    if supports_last_frame
                    else []
                ),
            ],
            supports_first_frame=supports_first_frame,
            supports_reference_images=supports_reference_images,
            max_reference_images=max_reference_images,
            supports_generated_audio=supports_generated_audio,
            supports_seed=supports_seed,
            supported_input_sources=(
                ["file", "url"]
                if (requires_source_video or requires_reference_audio)
                else []
            ),
            requires_source_video=requires_source_video,
            source_video_task=(
                source_video_task
                or ("upscale" if requires_source_video else None)
            ),
            requires_reference_audio=requires_reference_audio,
            supports_reference_video=supports_reference_video,
            upscale_factor=(
                VideoUpscaleFactorRange(
                    min=upscale_factor[0], max=upscale_factor[1]
                )
                if upscale_factor
                else None
            ),
            creativity=creativity or [],
            provider_options=provider_options or [],
            pricing_skus=pricing_skus or {},
            interaction_status="planned",
            verification_entry_enabled=verification_entry_enabled,
            verification_requires_cost_estimate=(
                verification_requires_cost_estimate
            ),
        )

    @staticmethod
    def _enabled(_: str) -> bool:
        return True

    async def get_catalog(
        self,
        *,
        force: bool = False,
    ) -> VideoModelCatalogResponse:
        self.force_requests.append(force)
        return VideoModelCatalogResponse(
            source="openrouter",
            status=self.catalog_status,
            stale=self.catalog_status == "stale",
            synced_at="2026-07-29T00:00:00+00:00",
            profiles=[self.profile],
        )

    def resolve_target(self) -> OpenRouterTarget:
        connection = self.router.list_connections()[0]
        return OpenRouterTarget(
            base_url=connection.base_url,
            api_key=self.router.repository.resolve_api_key(
                self.router.tenant_id, connection.id
            ),
            connection_id=connection.id,
            cache_key=connection.id,
        )


class FakeAdapter:
    def __init__(self) -> None:
        self.submit_calls: list[dict[str, object]] = []
        self.poll_calls: list[str] = []
        self.poll_responses: list[dict[str, Any] | Exception] = []
        self.content_calls: list[tuple[str, int]] = []

    async def submit(
        self,
        _: OpenRouterTarget,
        payload: dict[str, object],
    ) -> dict[str, Any]:
        self.submit_calls.append(payload)
        return {
            "id": "upstream_private_1",
            "status": "pending",
        }

    async def poll(
        self,
        _: OpenRouterTarget,
        upstream_job_id: str,
    ) -> dict[str, Any]:
        self.poll_calls.append(upstream_job_id)
        result = self.poll_responses.pop(0)
        if isinstance(result, Exception):
            raise result
        return result

    async def content(
        self,
        _: OpenRouterTarget,
        upstream_job_id: str,
        *,
        index: int,
    ) -> VideoContent:
        self.content_calls.append((upstream_job_id, index))

        async def chunks() -> AsyncIterator[bytes]:
            yield VIDEO[:8]
            yield VIDEO[8:]

        return VideoContent(
            chunks=chunks(),
            media_type="video/mp4",
            content_length=len(VIDEO),
        )


def job_service(
    storage: Path,
    *,
    adapter: FakeAdapter | None = None,
    tenant_id: str = "local",
) -> tuple[VideoJobService, FakeAdapter]:
    router_instance = router_service(storage, tenant_id=tenant_id)
    fake = adapter or FakeAdapter()
    return (
        VideoJobService(
            router_instance,
            StubCatalog(router_instance),
            adapter=fake,
        ),
        fake,
    )


@pytest.mark.asyncio
async def test_unverified_model_requires_explicit_local_allowlist(
    tmp_path: Path,
) -> None:
    router_instance = router_service(tmp_path)
    adapter = FakeAdapter()
    service = VideoJobService(
        router_instance,
        StubCatalog(
            router_instance,
            verification_entry_enabled=False,
        ),
        adapter=adapter,
    )

    with pytest.raises(MultimodalServiceError) as caught:
        await service.create(
            model_id="google/veo-test",
            prompt="This request must stop before the paid endpoint",
            duration=5,
            resolution="720p",
            idempotency_key="blocked-verification-0001",
        )

    assert caught.value.code == "video_verification_required"
    assert caught.value.status_code == 422
    assert adapter.submit_calls == []
    assert (
        router_instance.repository.list_video_jobs("local", limit=10) == []
    )


@pytest.mark.asyncio
async def test_high_cost_verification_requires_reliable_estimate(
    tmp_path: Path,
) -> None:
    router_instance = router_service(tmp_path)
    adapter = FakeAdapter()
    blocked = VideoJobService(
        router_instance,
        StubCatalog(
            router_instance,
            verification_requires_cost_estimate=True,
        ),
        adapter=adapter,
    )

    with pytest.raises(MultimodalServiceError) as caught:
        await blocked.create(
            model_id="google/veo-test",
            prompt="Do not create an unpriced paid task",
            duration=5,
            resolution="720p",
            idempotency_key="unpriced-high-cost-0001",
        )

    assert caught.value.code == "video_verification_cost_unavailable"
    assert adapter.submit_calls == []
    assert (
        router_instance.repository.list_video_jobs("local", limit=10) == []
    )

    priced = VideoJobService(
        router_instance,
        StubCatalog(
            router_instance,
            verification_requires_cost_estimate=True,
            pricing_skus={"duration_seconds_720p": "0.30"},
        ),
        adapter=adapter,
    )
    job = await priced.create(
        model_id="google/veo-test",
        prompt="A priced minimum-spec verification task",
        duration=5,
        resolution="720p",
        idempotency_key="priced-high-cost-0001",
    )

    assert job.status == "queued"
    assert len(adapter.submit_calls) == 1


@pytest.mark.asyncio
async def test_submit_claims_idempotency_before_single_upstream_call(
    tmp_path: Path,
) -> None:
    service, adapter = job_service(tmp_path)

    first = await service.create(
        model_id="google/veo-test",
        prompt="A paper boat crossing a quiet lake",
        duration=5,
        resolution="720p",
        aspect_ratio="16:9",
        generate_audio=True,
        seed=42,
        first_frame_filename="frame.png",
        first_frame_content_type="image/png",
        first_frame_content=PNG,
        idempotency_key="submission-0001",
    )
    duplicate = await service.create(
        model_id="google/veo-test",
        prompt="This changed prompt must not trigger another paid call",
        duration=5,
        resolution="720p",
        aspect_ratio="16:9",
        generate_audio=True,
        seed=42,
        first_frame_filename="frame.png",
        first_frame_content_type="image/png",
        first_frame_content=PNG,
        idempotency_key="submission-0001",
    )

    assert first.job_id == duplicate.job_id
    assert first.status == "queued"
    assert len(adapter.submit_calls) == 1
    payload = adapter.submit_calls[0]
    assert payload["model"] == "google/veo-test"
    assert payload["duration"] == 5
    frame = payload["frame_images"][0]  # type: ignore[index]
    assert frame["frame_type"] == "first_frame"
    assert frame["image_url"]["url"].startswith("data:image/png;base64,")

    with sqlite3.connect(
        service.router_service.repository.database_path
    ) as connection:
        dump = "\n".join(connection.iterdump())
        operation = connection.execute(
            "SELECT operation FROM router_decisions"
        ).fetchone()[0]
    assert "paper boat" not in dump
    assert "changed prompt" not in dump
    assert "data:image" not in dump
    assert "upstream_private_1" in dump
    assert operation == "generate_video"


@pytest.mark.asyncio
async def test_flux_upscale_maps_source_video_without_persisting_media(
    tmp_path: Path,
) -> None:
    router_instance = router_service(tmp_path)
    adapter = FakeAdapter()
    catalog = StubCatalog(
        router_instance,
        model_id="black-forest-labs/flux-video-upscale",
        supports_first_frame=False,
        supports_last_frame=False,
        supports_generated_audio=False,
        supports_seed=False,
        requires_source_video=True,
        upscale_factor=(1.5, 3),
        creativity=[0, 1],
        pricing_skus={
            "cents_per_megapixel_second_precise": "7.5",
            "cents_per_megapixel_second_creative": "10.5",
        },
    )
    service = VideoJobService(
        router_instance,
        catalog,
        adapter=adapter,
    )

    job = await service.create(
        model_id="black-forest-labs/flux-video-upscale",
        prompt="",
        source_type="file",
        source_video_filename="source.mp4",
        source_video_content_type="video/mp4",
        source_video_content=VIDEO,
        upscale_factor=2,
        creativity=0,
        idempotency_key="flux-upscale-0001",
    )

    payload = adapter.submit_calls[0]
    assert payload["model"] == "black-forest-labs/flux-video-upscale"
    assert "prompt" not in payload
    assert payload["upscale_factor"] == 2
    assert payload["creativity"] == 0
    references = payload["input_references"]
    assert isinstance(references, list)
    assert references[0]["type"] == "video_url"
    assert references[0]["video_url"]["url"].startswith(
        "data:video/mp4;base64,"
    )
    assert job.parameters.task_type == "upscale"
    assert job.parameters.has_source_video is True
    assert job.parameters.upscale_factor == 2
    assert job.parameters.creativity == 0
    assert job.parameters.provider_option_keys == []
    assert catalog.force_requests == [True]

    with sqlite3.connect(
        service.router_service.repository.database_path
    ) as connection:
        dump = "\n".join(connection.iterdump())
    assert "data:video" not in dump
    assert "safe-video" not in dump


@pytest.mark.asyncio
async def test_flux_upscale_rejects_missing_source_and_generation_parameters(
    tmp_path: Path,
) -> None:
    router_instance = router_service(tmp_path)
    adapter = FakeAdapter()
    service = VideoJobService(
        router_instance,
        StubCatalog(
            router_instance,
            model_id="black-forest-labs/flux-video-upscale",
            requires_source_video=True,
            upscale_factor=(1.5, 3),
            creativity=[0, 1],
        ),
        adapter=adapter,
    )

    with pytest.raises(MultimodalServiceError) as caught:
        await service.create(
            model_id="black-forest-labs/flux-video-upscale",
            prompt="",
            upscale_factor=2,
            creativity=0,
            idempotency_key="flux-upscale-no-source-0001",
        )
    assert caught.value.code == "source_video_required"

    with pytest.raises(MultimodalServiceError) as caught:
        await service.create(
            model_id="black-forest-labs/flux-video-upscale",
            prompt="",
            source_type="url",
            source_video_url="https://example.com/source.mp4",
            upscale_factor=2,
            creativity=1,
            duration=5,
            idempotency_key="flux-upscale-generation-param-0001",
        )
    assert caught.value.code == "upscale_generation_parameters_unsupported"
    assert adapter.submit_calls == []


@pytest.mark.asyncio
async def test_flux_video_edit_maps_source_and_requires_edit_prompt(
    tmp_path: Path,
) -> None:
    router_instance = router_service(tmp_path)
    adapter = FakeAdapter()
    service = VideoJobService(
        router_instance,
        StubCatalog(
            router_instance,
            model_id="black-forest-labs/flux-video-edit",
            requires_source_video=True,
            source_video_task="edit",
            supports_first_frame=False,
            supports_last_frame=False,
            supports_generated_audio=False,
            supports_seed=False,
            pricing_skus={"cents_per_second_output": "3"},
        ),
        adapter=adapter,
    )

    job = await service.create(
        model_id="black-forest-labs/flux-video-edit",
        prompt="Replace the background with a sunrise beach",
        source_type="file",
        source_video_filename="source.mp4",
        source_video_content_type="video/mp4",
        source_video_content=VIDEO,
        idempotency_key="flux-video-edit-0001",
    )

    payload = adapter.submit_calls[0]
    assert payload["prompt"] == "Replace the background with a sunrise beach"
    assert payload["input_references"][0]["type"] == "video_url"
    assert "upscale_factor" not in payload
    assert "creativity" not in payload
    assert job.parameters.task_type == "edit"

    with pytest.raises(MultimodalServiceError) as caught:
        await service.create(
            model_id="black-forest-labs/flux-video-edit",
            prompt="",
            source_type="url",
            source_video_url="https://example.com/source.mp4",
            idempotency_key="flux-video-edit-empty-0001",
        )
    assert caught.value.code == "invalid_prompt"


@pytest.mark.asyncio
async def test_submit_maps_first_and_last_frames_without_persisting_media(
    tmp_path: Path,
) -> None:
    service, adapter = job_service(tmp_path)

    job = await service.create(
        model_id="google/veo-test",
        prompt="Keep the subject between these exact endpoints",
        first_frame_filename="first.png",
        first_frame_content_type="image/png",
        first_frame_content=PNG,
        last_frame_filename="last.png",
        last_frame_content_type="image/png",
        last_frame_content=PNG + b"-last",
        idempotency_key="first-last-0001",
    )

    frames = adapter.submit_calls[0]["frame_images"]
    assert isinstance(frames, list)
    assert [frame["frame_type"] for frame in frames] == [
        "first_frame",
        "last_frame",
    ]
    assert job.parameters.has_first_frame is True
    assert job.parameters.has_last_frame is True
    with sqlite3.connect(
        service.router_service.repository.database_path
    ) as connection:
        dump = "\n".join(connection.iterdump())
    assert "exact endpoints" not in dump
    assert "data:image" not in dump


def test_dec19_video_rates_and_size_blocks() -> None:
    profile = VideoModelProfile(
        model_id="bytedance/seedance-2.6", operation="generate_video",
        supported_resolutions=["720p", "1080p", "4K"],
        supported_aspect_ratios=["16:9", "1:1"],
        supported_sizes=["1280x720", "960x960", "1920x1080", "1080x1080", "3840x2160", "2160x2160"],
        pricing_skus={"video_tokens": "0.0000117", "video_tokens_without_audio": "0.0000117",
                      "video_tokens_1080p": "0.0000128", "video_tokens_4k": "0.0000052"},
    )
    for resolution, ratio, price in [
        ("720p", "1:1", 0.25272), ("1080p", "16:9", 0.62208), ("4K", "16:9", 1.01088),
    ]:
        assert VideoJobService._supports_size_combination(profile, resolution=resolution, aspect_ratio=ratio)
        assert VideoJobService._estimated_cost_usd(
            profile, duration=4, resolution=resolution, aspect_ratio=ratio, generate_audio=False, image_input_count=0,
        ) == pytest.approx(4 * price)
    profile.supported_sizes.pop()
    assert not VideoJobService._supports_size_combination(profile, resolution="4K", aspect_ratio="1:1")
    muse = VideoModelProfile(
        model_id="meta/muse-video-2", operation="generate_video",
        pricing_skus={"video_output_seconds_720p": "0.08", "video_input_seconds": "0.08"},
    )
    assert VideoJobService._estimated_cost_usd(
        muse, duration=6, resolution="720p", generate_audio=True, image_input_count=1,
    ) == pytest.approx(0.48)


@pytest.mark.parametrize("model_id", ["bytedance/seedance-2.0-fast", "bytedance/seedance-2.6", "meta/muse-video-2"])
@pytest.mark.asyncio
async def test_submit_maps_three_audited_reference_images(
    tmp_path: Path, model_id: str,
) -> None:
    router_instance = router_service(tmp_path)
    adapter = FakeAdapter()
    service = VideoJobService(
        router_instance,
        StubCatalog(
            router_instance,
            model_id=model_id,
            supports_reference_images=True,
            max_reference_images=3,
        ),
        adapter=adapter,
    )

    job = await service.create(
        model_id=model_id,
        prompt="Preserve these three character references",
        reference_image_filenames=["one.png", "two.png", "three.png"],
        reference_image_content_types=[
            "image/png",
            "image/png",
            "image/png",
        ],
        reference_image_contents=[
            PNG + b"-one",
            PNG + b"-two",
            PNG + b"-three",
        ],
        idempotency_key="three-references-0001",
    )

    references = adapter.submit_calls[0]["input_references"]
    assert isinstance(references, list)
    assert len(references) == 3
    assert all(
        reference["image_url"]["url"].startswith(
            "data:image/png;base64,"
        )
        for reference in references
    )
    assert job.parameters.reference_image_count == 3

    with pytest.raises(MultimodalServiceError) as caught:
        await service.create(
            model_id=model_id,
            prompt="This must not be submitted",
            reference_image_filenames=[f"{index}.png" for index in range(4)],
            reference_image_content_types=["image/png"] * 4,
            reference_image_contents=[PNG] * 4,
            idempotency_key="four-references-0001",
        )
    assert caught.value.code == "too_many_reference_images"
    assert len(adapter.submit_calls) == 1


@pytest.mark.asyncio
async def test_avatar_iv_submits_script_and_single_reference_without_duration(
    tmp_path: Path,
) -> None:
    router_instance = router_service(tmp_path)
    adapter = FakeAdapter()
    catalog = StubCatalog(
        router_instance,
        model_id="heygen/avatar-iv",
        supports_first_frame=False,
        supports_last_frame=False,
        supports_generated_audio=False,
        supports_seed=False,
        supports_reference_images=True,
        max_reference_images=1,
        pricing_skus={"duration_seconds": "0.05"},
    )
    catalog.profile.supported_durations = []
    catalog.profile.supported_aspect_ratios = ["16:9", "9:16", "1:1"]
    service = VideoJobService(router_instance, catalog, adapter=adapter)

    job = await service.create(
        model_id="heygen/avatar-iv",
        prompt="请用自然语气讲解今天的产品更新",
        resolution="720p",
        aspect_ratio="1:1",
        reference_image_filenames=["avatar.png"],
        reference_image_content_types=["image/png"],
        reference_image_contents=[PNG],
        idempotency_key="avatar-iv-reference-0001",
    )

    payload = adapter.submit_calls[0]
    assert payload["model"] == "heygen/avatar-iv"
    assert payload["resolution"] == "720p"
    assert payload["aspect_ratio"] == "1:1"
    assert "duration" not in payload
    assert "generate_audio" not in payload
    references = payload["input_references"]
    assert isinstance(references, list)
    assert len(references) == 1
    assert references[0]["type"] == "image_url"
    assert job.parameters.duration is None
    assert job.parameters.reference_image_count == 1


@pytest.mark.asyncio
async def test_wan_30_maps_frame_reference_audio_seed_and_resolution_price(
    tmp_path: Path,
) -> None:
    router_instance = router_service(tmp_path)
    adapter = FakeAdapter()
    catalog = StubCatalog(
        router_instance,
        model_id="alibaba/wan-3.0",
        supports_first_frame=True,
        supports_last_frame=False,
        supports_generated_audio=True,
        supports_seed=True,
        supports_reference_images=True,
        max_reference_images=1,
        pricing_skus={
            "duration_seconds_480p": "0.05",
            "duration_seconds_720p": "0.1",
            "duration_seconds_1080p": "0.2",
        },
    )
    catalog.profile.supported_resolutions = ["480p", "720p", "1080p"]
    catalog.profile.supported_durations = list(range(2, 31))
    service = VideoJobService(router_instance, catalog, adapter=adapter)

    job = await service.create(
        model_id="alibaba/wan-3.0",
        prompt="让首帧人物沿海边慢跑，保持角色和服装一致",
        duration=30,
        resolution="1080p",
        aspect_ratio="16:9",
        generate_audio=True,
        seed=20260824,
        first_frame_filename="first.png",
        first_frame_content_type="image/png",
        first_frame_content=PNG,
        reference_image_filenames=["reference.png"],
        reference_image_content_types=["image/png"],
        reference_image_contents=[PNG + b"-reference"],
        idempotency_key="wan-30-contract-0001",
    )

    payload = adapter.submit_calls[0]
    assert payload["model"] == "alibaba/wan-3.0"
    assert payload["duration"] == 30
    assert payload["resolution"] == "1080p"
    assert payload["generate_audio"] is True
    assert payload["seed"] == 20260824
    assert payload["frame_images"][0]["frame_type"] == "first_frame"
    assert len(payload["input_references"]) == 1
    assert job.usage.cost_kind == "unavailable"
    assert job.usage.cost_usd is None
    assert VideoJobService._estimated_cost_usd(
        catalog.profile,
        duration=30,
        resolution="1080p",
        generate_audio=True,
        image_input_count=2,
    ) == pytest.approx(6.0)


@pytest.mark.asyncio
async def test_wan_30_prime_maps_first_frame_audio_seed_and_rejects_references(
    tmp_path: Path,
) -> None:
    router_instance = router_service(tmp_path)
    adapter = FakeAdapter()
    catalog = StubCatalog(
        router_instance,
        model_id="alibaba/wan-3.0-prime",
        supports_first_frame=True,
        supports_last_frame=False,
        supports_generated_audio=True,
        supports_seed=True,
        supports_reference_images=False,
        pricing_skus={
            "duration_seconds_480p": "0.068",
            "duration_seconds_720p": "0.14",
            "duration_seconds_1080p": "0.28",
        },
    )
    catalog.profile.supported_resolutions = ["480p", "720p", "1080p"]
    catalog.profile.supported_durations = list(range(2, 31))
    service = VideoJobService(router_instance, catalog, adapter=adapter)

    job = await service.create(
        model_id="alibaba/wan-3.0-prime",
        prompt="让首帧中的帆船快速驶向夕阳，保持镜头稳定",
        duration=12,
        resolution="720p",
        aspect_ratio="16:9",
        generate_audio=True,
        seed=20260827,
        first_frame_filename="first.png",
        first_frame_content_type="image/png",
        first_frame_content=PNG,
        idempotency_key="wan-30-prime-contract-0001",
    )

    payload = adapter.submit_calls[0]
    assert payload["model"] == "alibaba/wan-3.0-prime"
    assert payload["duration"] == 12
    assert payload["resolution"] == "720p"
    assert payload["generate_audio"] is True
    assert payload["seed"] == 20260827
    assert payload["frame_images"][0]["frame_type"] == "first_frame"
    assert "input_references" not in payload
    assert job.usage.cost_kind == "unavailable"
    assert VideoJobService._estimated_cost_usd(
        catalog.profile,
        duration=12,
        resolution="720p",
        generate_audio=True,
        image_input_count=1,
    ) == pytest.approx(1.68)

    with pytest.raises(MultimodalServiceError) as caught:
        await service.create(
            model_id="alibaba/wan-3.0-prime",
            prompt="This request must stop before the paid endpoint",
            reference_image_filenames=["reference.png"],
            reference_image_content_types=["image/png"],
            reference_image_contents=[PNG],
            idempotency_key="wan-30-prime-reference-block-0001",
        )

    assert caught.value.code == "reference_images_unsupported"
    assert len(adapter.submit_calls) == 1


def test_heygen_video_1_uses_reference_rate_for_first_frame() -> None:
    profile = VideoModelProfile(
        model_id="heygen/heygen-video-1",
        operation="generate_video",
        supported_resolutions=["480p", "768p"],
        pricing_skus={
            "duration_seconds_480p": "0.02",
            "duration_seconds_768p": "0.03",
            "reference_duration_seconds_480p": "0.04",
            "reference_duration_seconds_768p": "0.06",
        },
    )

    assert VideoJobService._estimated_cost_usd(
        profile,
        duration=10,
        resolution="768p",
        generate_audio=False,
        image_input_count=0,
    ) == pytest.approx(0.3)
    assert VideoJobService._estimated_cost_usd(
        profile,
        duration=10,
        resolution="768p",
        generate_audio=False,
        image_input_count=1,
    ) == pytest.approx(0.6)


@pytest.mark.asyncio
async def test_provider_options_require_fresh_audited_capability(
    tmp_path: Path,
) -> None:
    router_instance = router_service(tmp_path)
    adapter = FakeAdapter()
    catalog = StubCatalog(
        router_instance,
        model_id="google/veo-3.1-lite",
        provider_options=[
            VideoProviderOption(
                key="negativePrompt",
                label="排除内容",
                type="text",
            ),
            VideoProviderOption(
                key="enhancePrompt",
                label="自动增强提示词",
                type="boolean",
            ),
        ],
    )
    service = VideoJobService(
        router_instance,
        catalog,
        adapter=adapter,
    )

    job = await service.create(
        model_id="google/veo-3.1-lite",
        prompt="A clean studio product shot",
        provider_options={
            "negativePrompt": "watermark-secret-value",
            "enhancePrompt": True,
        },
        idempotency_key="provider-options-0001",
    )

    assert catalog.force_requests == [True]
    assert adapter.submit_calls[0]["provider"] == {
        "options": {
            "google-vertex": {
                "parameters": {
                    "negativePrompt": "watermark-secret-value",
                    "enhancePrompt": True,
                }
            }
        }
    }
    assert job.parameters.provider_option_keys == [
        "enhancePrompt",
        "negativePrompt",
    ]
    with sqlite3.connect(
        service.router_service.repository.database_path
    ) as connection:
        dump = "\n".join(connection.iterdump())
    assert "watermark-secret-value" not in dump
    assert "clean studio" not in dump.lower()
    assert "negativePrompt" in dump

    with pytest.raises(MultimodalServiceError) as caught:
        await service.create(
            model_id="google/veo-3.1-lite",
            prompt="No paid request",
            provider_options={"arbitrary": {"nested": True}},
            idempotency_key="invalid-provider-options-0001",
        )
    assert caught.value.code == "provider_option_unavailable"
    assert len(adapter.submit_calls) == 1


@pytest.mark.asyncio
async def test_provider_options_reject_stale_capability_before_submit(
    tmp_path: Path,
) -> None:
    router_instance = router_service(tmp_path)
    adapter = FakeAdapter()
    catalog = StubCatalog(
        router_instance,
        model_id="google/veo-3.1-lite",
        provider_options=[
            VideoProviderOption(
                key="enhancePrompt",
                label="自动增强提示词",
                type="boolean",
            )
        ],
        catalog_status="stale",
    )
    service = VideoJobService(
        router_instance,
        catalog,
        adapter=adapter,
    )

    with pytest.raises(MultimodalServiceError) as caught:
        await service.create(
            model_id="google/veo-3.1-lite",
            prompt="Do not create a paid task",
            provider_options={"enhancePrompt": True},
            idempotency_key="stale-provider-options-0001",
        )

    assert caught.value.code == "provider_options_not_verified"
    assert catalog.force_requests == [True]
    assert adapter.submit_calls == []


@pytest.mark.asyncio
async def test_refresh_survives_service_restart_and_maps_statuses(
    tmp_path: Path,
) -> None:
    first_service, first_adapter = job_service(tmp_path)
    created = await first_service.create(
        model_id="google/veo-test",
        prompt="A lantern floating above a city",
        idempotency_key="restart-job-0001",
    )
    assert len(first_adapter.submit_calls) == 1

    first_service.router_service.repository.close()
    restarted_router = ModelRouterService(
        SQLiteRouterRepository.open(tmp_path)
    )
    restarted_adapter = FakeAdapter()
    restarted_adapter.poll_responses = [
        {
            "id": "upstream_private_1",
            "status": "in_progress",
            "model": "google/veo-actual",
            "generation_id": "generation-safe-id",
        },
        {
            "id": "upstream_private_1",
            "status": "completed",
            "model": "google/veo-actual",
            "generation_id": "generation-safe-id",
            "unsigned_urls": ["https://private.invalid/signed-output"],
            "usage": {"cost": 0.75},
        },
    ]
    restarted = VideoJobService(
        restarted_router,
        StubCatalog(restarted_router),
        adapter=restarted_adapter,
    )

    running = await restarted.refresh(created.job_id)
    complete = await restarted.refresh(created.job_id)

    assert running.status == "running"
    assert complete.status == "succeeded"
    assert complete.actual_model == "google/veo-actual"
    assert complete.generation_id == "generation-safe-id"
    assert complete.output_count == 1
    assert complete.usage.cost_usd == 0.75
    assert complete.usage.cost_kind == "actual"
    assert "private.invalid" not in complete.model_dump_json()


@pytest.mark.asyncio
async def test_temporary_poll_error_does_not_change_local_status(
    tmp_path: Path,
) -> None:
    service, adapter = job_service(tmp_path)
    created = await service.create(
        model_id="google/veo-test",
        prompt="A slow dolly shot through a library",
        idempotency_key="poll-error-0001",
    )
    adapter.poll_responses = [
        MultimodalServiceError(
            "upstream_timeout",
            "safe timeout",
            status_code=504,
        )
    ]

    with pytest.raises(MultimodalServiceError) as caught:
        await service.refresh(created.job_id)

    assert caught.value.code == "upstream_timeout"
    assert service.get(created.job_id).status == "queued"


@pytest.mark.asyncio
@pytest.mark.parametrize(
    ("upstream", "expected_status", "expected_code"),
    [
        ("failed", "failed", "provider_generation_failed"),
        ("cancelled", "cancelled", "provider_generation_cancelled"),
        ("expired", "expired", "provider_generation_expired"),
    ],
)
async def test_terminal_statuses_have_safe_errors(
    tmp_path: Path,
    upstream: str,
    expected_status: str,
    expected_code: str,
) -> None:
    service, adapter = job_service(tmp_path)
    job = await service.create(
        model_id="google/veo-test",
        prompt="A studio product shot",
        idempotency_key=f"terminal-{upstream}-0001",
    )
    adapter.poll_responses = [
        {
            "id": "upstream_private_1",
            "status": upstream,
            "error": "secret provider stack trace",
        }
    ]

    result = await service.refresh(job.job_id)

    assert result.status == expected_status
    assert result.error is not None
    assert result.error.code == expected_code
    assert "secret provider stack trace" not in result.model_dump_json()


@pytest.mark.asyncio
async def test_parameters_are_cross_checked_before_submit(
    tmp_path: Path,
) -> None:
    service, adapter = job_service(tmp_path)

    with pytest.raises(MultimodalServiceError) as caught:
        await service.create(
            model_id="google/veo-test",
            prompt="A test",
            duration=12,
            idempotency_key="bad-duration-0001",
        )
    assert caught.value.code == "unsupported_duration"
    assert adapter.submit_calls == []

    service.catalog_service.profile.supported_sizes = [
        "854x480",
        "1280x720",
    ]
    service.catalog_service.profile.supported_aspect_ratios.append("9:21")
    with pytest.raises(MultimodalServiceError) as caught:
        await service.create(
            model_id="google/veo-test",
            prompt="A test",
            duration=5,
            resolution="720p",
            aspect_ratio="9:21",
            idempotency_key="bad-size-combination-0001",
        )
    assert caught.value.code == "unsupported_video_size"
    assert adapter.submit_calls == []

    no_frame_router = router_service(tmp_path / "no-frame")
    no_frame = VideoJobService(
        no_frame_router,
        StubCatalog(no_frame_router, supports_first_frame=False),
        adapter=adapter,
    )
    with pytest.raises(MultimodalServiceError) as caught:
        await no_frame.create(
            model_id="google/veo-test",
            prompt="A test",
            first_frame_filename="frame.png",
            first_frame_content_type="image/png",
            first_frame_content=PNG,
            idempotency_key="bad-frame-0001",
        )
    assert caught.value.code == "first_frame_unsupported"
    assert adapter.submit_calls == []


@pytest.mark.asyncio
async def test_invalid_first_frame_magic_is_rejected(
    tmp_path: Path,
) -> None:
    service, adapter = job_service(tmp_path)
    with pytest.raises(MultimodalServiceError) as caught:
        await service.create(
            model_id="google/veo-test",
            prompt="A test",
            first_frame_filename="frame.png",
            first_frame_content_type="image/png",
            first_frame_content=b"<html>not an image</html>",
            idempotency_key="bad-magic-0001",
        )
    assert caught.value.code == "invalid_first_frame"
    assert adapter.submit_calls == []


@pytest.mark.asyncio
async def test_api_accepts_last_frame_and_repeated_reference_images(
    tmp_path: Path,
) -> None:
    router_instance = router_service(tmp_path)
    adapter = FakeAdapter()
    service = VideoJobService(
        router_instance,
        StubCatalog(
            router_instance,
            model_id="bytedance/seedance-2.0-fast",
            supports_reference_images=True,
            max_reference_images=3,
        ),
        adapter=adapter,
    )
    configure_video_job_service(service)
    app = FastAPI()
    app.include_router(router)
    try:
        async with AsyncClient(
            transport=ASGITransport(app=app),
            base_url="http://test",
        ) as client:
            created = await client.post(
                "/api/multimodal/video/jobs",
                data={
                    "model_id": "bytedance/seedance-2.0-fast",
                    "prompt": "Animate between frames and references",
                    "idempotency_key": "api-enhanced-video-0001",
                },
                files=[
                    (
                        "last_frame",
                        ("last.png", PNG + b"-last", "image/png"),
                    ),
                    (
                        "reference_images",
                        ("one.png", PNG + b"-one", "image/png"),
                    ),
                    (
                        "reference_images",
                        ("two.png", PNG + b"-two", "image/png"),
                    ),
                ],
            )
            malformed = await client.post(
                "/api/multimodal/video/jobs",
                data={
                    "model_id": "bytedance/seedance-2.0-fast",
                    "prompt": "Do not submit",
                    "idempotency_key": "api-invalid-options-0001",
                    "provider_options": "[\"arbitrary\"]",
                },
            )
    finally:
        configure_video_job_service(None)

    assert created.status_code == 200
    assert created.json()["parameters"]["has_last_frame"] is True
    assert created.json()["parameters"]["reference_image_count"] == 2
    payload = adapter.submit_calls[0]
    assert payload["frame_images"][0]["frame_type"] == "last_frame"
    assert len(payload["input_references"]) == 2
    assert malformed.status_code == 422
    assert (
        malformed.json()["detail"]["code"]
        == "invalid_provider_options"
    )
    assert len(adapter.submit_calls) == 1


@pytest.mark.asyncio
async def test_api_accepts_flux_upscale_multipart_contract(
    tmp_path: Path,
) -> None:
    router_instance = router_service(tmp_path)
    adapter = FakeAdapter()
    service = VideoJobService(
        router_instance,
        StubCatalog(
            router_instance,
            model_id="black-forest-labs/flux-video-upscale",
            requires_source_video=True,
            upscale_factor=(1.5, 3),
            creativity=[0, 1],
        ),
        adapter=adapter,
    )
    configure_video_job_service(service)
    app = FastAPI()
    app.include_router(router)
    try:
        async with AsyncClient(
            transport=ASGITransport(app=app),
            base_url="http://test",
        ) as client:
            response = await client.post(
                "/api/multimodal/video/jobs",
                data={
                    "model_id": "black-forest-labs/flux-video-upscale",
                    "idempotency_key": "api-flux-upscale-0001",
                    "source_type": "file",
                    "upscale_factor": "2.5",
                    "creativity": "1",
                },
                files={
                    "source_video": (
                        "source.mp4",
                        VIDEO,
                        "video/mp4",
                    )
                },
            )
    finally:
        configure_video_job_service(None)

    assert response.status_code == 200
    assert response.json()["parameters"] == {
        "task_type": "upscale",
        "duration": None,
        "resolution": None,
        "aspect_ratio": None,
        "generate_audio": False,
        "has_first_frame": False,
        "has_last_frame": False,
        "reference_image_count": 0,
        "has_reference_audio": False,
        "has_source_video": True,
        "upscale_factor": 2.5,
        "creativity": 1,
        "provider_option_keys": [],
    }
    assert adapter.submit_calls[0]["upscale_factor"] == 2.5


@pytest.mark.asyncio
async def test_api_lists_streams_and_removes_only_local_record(
    tmp_path: Path,
) -> None:
    service, adapter = job_service(tmp_path)
    adapter.poll_responses = [
        {
            "id": "upstream_private_1",
            "status": "completed",
            "unsigned_urls": ["https://private.invalid/video.mp4"],
        }
    ]
    configure_video_job_service(service)
    app = FastAPI()
    app.include_router(router)
    try:
        async with AsyncClient(
            transport=ASGITransport(app=app),
            base_url="http://test",
        ) as client:
            created = await client.post(
                "/api/multimodal/video/jobs",
                data={
                    "model_id": "google/veo-test",
                    "prompt": "A cinematic sunrise",
                    "idempotency_key": "api-create-0001",
                    "duration": "5",
                    "resolution": "720p",
                },
            )
            job_id = created.json()["job_id"]
            refreshed = await client.post(
                f"/api/multimodal/video/jobs/{job_id}/refresh"
            )
            listed = await client.get("/api/multimodal/video/jobs")
            content = await client.get(
                f"/api/multimodal/video/jobs/{job_id}/content?index=0"
            )
            removed = await client.delete(
                f"/api/multimodal/video/jobs/{job_id}"
            )
            missing = await client.get(
                f"/api/multimodal/video/jobs/{job_id}"
            )
    finally:
        configure_video_job_service(None)

    assert created.status_code == 200
    assert refreshed.json()["status"] == "succeeded"
    assert listed.json()["jobs"][0]["job_id"] == job_id
    assert content.status_code == 200
    assert content.headers["content-type"].startswith("video/mp4")
    assert content.content == VIDEO
    assert "private.invalid" not in content.text
    assert adapter.content_calls == [("upstream_private_1", 0)]
    assert removed.json() == {
        "removed": True,
        "upstream_cancelled": False,
    }
    assert missing.status_code == 404


def test_repository_enforces_video_job_tenant_isolation(
    tmp_path: Path,
) -> None:
    repository = SQLiteRouterRepository.open(tmp_path)
    row, created = repository.create_video_job_if_absent(
        "tenant-a",
        job_id="local_a",
        idempotency_key_hash="same-hash",
        connection_id=None,
        requested_model="provider/video",
        provider="openrouter",
        duration=None,
        resolution=None,
        aspect_ratio=None,
        generate_audio=False,
        seed=None,
        has_first_frame=False,
    )
    other, other_created = repository.create_video_job_if_absent(
        "tenant-b",
        job_id="local_b",
        idempotency_key_hash="same-hash",
        connection_id=None,
        requested_model="provider/video",
        provider="openrouter",
        duration=None,
        resolution=None,
        aspect_ratio=None,
        generate_audio=False,
        seed=None,
        has_first_frame=False,
    )

    assert created is True and other_created is True
    assert row["id"] == "local_a"
    assert other["id"] == "local_b"
    assert repository.get_video_job("tenant-a", "local_b") is None
    assert repository.delete_video_job("tenant-b", "local_a") is False
    assert repository.count_schema_tenant_columns()["video_jobs"] is True


def test_repository_migrates_existing_video_jobs_without_data_loss(
    tmp_path: Path,
) -> None:
    tmp_path.mkdir(parents=True, exist_ok=True)
    database_path = tmp_path / "router.sqlite3"
    with sqlite3.connect(database_path) as connection:
        connection.executescript(
            """
            CREATE TABLE video_jobs (
                id TEXT NOT NULL,
                tenant_id TEXT NOT NULL,
                idempotency_key_hash TEXT NOT NULL,
                decision_id TEXT,
                connection_id TEXT,
                requested_model TEXT NOT NULL,
                actual_model TEXT,
                provider TEXT NOT NULL DEFAULT 'openrouter',
                upstream_job_id TEXT,
                generation_id TEXT,
                status TEXT NOT NULL,
                duration INTEGER,
                resolution TEXT,
                aspect_ratio TEXT,
                generate_audio INTEGER NOT NULL DEFAULT 0,
                seed INTEGER,
                has_first_frame INTEGER NOT NULL DEFAULT 0,
                cost_usd REAL,
                cost_kind TEXT NOT NULL DEFAULT 'unavailable',
                error_code TEXT,
                output_count INTEGER NOT NULL DEFAULT 0,
                created_at TEXT NOT NULL,
                updated_at TEXT NOT NULL,
                PRIMARY KEY (tenant_id, id),
                UNIQUE (tenant_id, idempotency_key_hash)
            );
            INSERT INTO video_jobs (
                id, tenant_id, idempotency_key_hash, requested_model,
                provider, status, has_first_frame, created_at, updated_at
            ) VALUES (
                'local_existing', 'local', 'existing-hash',
                'provider/video', 'openrouter', 'queued', 1,
                '2026-07-29T00:00:00+00:00',
                '2026-07-29T00:00:00+00:00'
            );
            PRAGMA user_version = 6;
            """
        )

    repository = SQLiteRouterRepository.open(tmp_path)
    row = repository.get_video_job("local", "local_existing")
    assert row is not None
    assert row["has_first_frame"] == 1
    assert row["has_last_frame"] == 0
    assert row["reference_image_count"] == 0
    assert row["provider_option_keys"] == "[]"
    with sqlite3.connect(database_path) as connection:
        assert (
            connection.execute("PRAGMA user_version").fetchone()[0]
            == SCHEMA_VERSION
        )


@pytest.mark.asyncio
@pytest.mark.parametrize(
    ("status", "expected_http", "expected_code"),
    [
        (401, 502, "provider_credentials_invalid"),
        (402, 402, "provider_quota_exceeded"),
        (429, 429, "provider_rate_limited"),
        (503, 502, "provider_unavailable"),
    ],
)
async def test_adapter_translates_upstream_errors_without_raw_body(
    status: int,
    expected_http: int,
    expected_code: str,
) -> None:
    def handler(_: Request) -> Response:
        return Response(status, text="secret upstream stack and signed URL")

    adapter = OpenRouterVideoJobAdapter(
        client_factory=lambda: httpx.AsyncClient(
            transport=MockTransport(handler)
        )
    )
    target = OpenRouterTarget(
        base_url="https://openrouter.ai/api/v1",
        api_key="never-expose-this",
        connection_id=None,
        cache_key="test",
    )

    with pytest.raises(MultimodalServiceError) as caught:
        await adapter.submit(
            target,
            {"model": "provider/video", "prompt": "safe prompt"},
        )

    assert caught.value.status_code == expected_http
    assert caught.value.code == expected_code
    assert "secret upstream" not in caught.value.message
    assert "never-expose-this" not in caught.value.message


@pytest.mark.asyncio
async def test_adapter_content_uses_authenticated_derived_endpoint() -> None:
    requests: list[Request] = []

    def handler(request: Request) -> Response:
        requests.append(request)
        return Response(
            200,
            content=VIDEO,
            headers={
                "content-type": "video/mp4",
                "content-length": str(len(VIDEO)),
            },
        )

    adapter = OpenRouterVideoJobAdapter(
        client_factory=lambda: httpx.AsyncClient(
            transport=MockTransport(handler)
        )
    )
    target = OpenRouterTarget(
        base_url="https://openrouter.ai/api/v1",
        api_key="content-proxy-secret",
        connection_id=None,
        cache_key="test",
    )

    content = await adapter.content(target, "upstream_123", index=0)
    received = b"".join([chunk async for chunk in content.chunks])

    assert received == VIDEO
    assert content.media_type == "video/mp4"
    assert content.content_length == len(VIDEO)
    assert requests[0].url.path == (
        "/api/v1/videos/upstream_123/content"
    )
    assert requests[0].url.params["index"] == "0"
    assert requests[0].headers["authorization"] == (
        "Bearer content-proxy-secret"
    )


WAV_AUDIO = b"RIFF\x24\x00\x00\x00WAVEfmt \x10\x00\x00\x00"


@pytest.mark.asyncio
@pytest.mark.parametrize(
    ("model_id", "rate_1080p", "rate_2k"),
    [
        ("heygen/heygen-avatar-6", "0.1", "0.145"),
        ("heygen/heygen-avatar-6-turbo", "0.05", "0.0875"),
    ],
)
async def test_heygen_avatar_6_catalog_and_submission_contract(
    tmp_path: Path,
    monkeypatch: pytest.MonkeyPatch,
    model_id: str,
    rate_1080p: str,
    rate_2k: str,
) -> None:
    monkeypatch.delenv("MULTIMODAL_VIDEO_ANALYSIS_ENABLED", raising=False)
    monkeypatch.setenv("MULTIMODAL_VIDEO_GENERATION_ENABLED", "true")
    monkeypatch.setenv("OPENROUTER_API_KEY", "test-key")
    router_instance = router_service(tmp_path)
    router_instance.egress_policy = ProviderEgressPolicy(
        resolver=lambda _host, _port: ["8.8.8.8"]
    )

    def handler(request: Request) -> Response:
        assert request.url.path.endswith("/videos/models")
        return Response(
            200,
            json={
                "data": [
                    {
                        "id": model_id,
                        "supported_resolutions": ["1080p", "2K"],
                        "supported_aspect_ratios": None,
                        "supported_sizes": None,
                        "supported_durations": None,
                        "supported_frame_images": None,
                        "generate_audio": False,
                        "seed": False,
                        "pricing_skus": {
                            "duration_seconds_1080p": rate_1080p,
                            "duration_seconds_2k": rate_2k,
                        },
                        "allowed_passthrough_parameters": [
                            "motion_expressiveness"
                        ],
                    }
                ]
            },
        )

    catalog = VideoCatalogService(
        router_instance,
        client_factory=lambda: httpx.AsyncClient(
            transport=MockTransport(handler)
        ),
    )
    response = await catalog.get_catalog(force=True)
    assert len(response.profiles) == 1
    profile = response.profiles[0]
    assert profile.model_id == model_id
    assert profile.interaction_status == "ready"
    assert profile.requires_reference_audio is True
    assert profile.supports_reference_video is True
    assert profile.supports_reference_images is True
    assert profile.max_reference_images == 1
    assert profile.supported_input_sources == ["file", "url"]
    assert len(profile.provider_options) == 1
    assert profile.provider_options[0].key == "motion_expressiveness"
    assert profile.provider_options[0].type == "select"
    assert profile.provider_options[0].options == ["default", "less"]

    adapter = FakeAdapter()
    service = VideoJobService(router_instance, catalog, adapter=adapter)

    # 1) Driving audio file + reference photo + motion_expressiveness + empty motion prompt
    job = await service.create(
        model_id=model_id,
        prompt="",
        resolution="1080p",
        reference_audio_source_type="file",
        reference_audio_filename="speech.wav",
        reference_audio_content_type="audio/wav",
        reference_audio_content=WAV_AUDIO,
        reference_image_filenames=["avatar.png"],
        reference_image_content_types=["image/png"],
        reference_image_contents=[PNG],
        provider_options={"motion_expressiveness": "less"},
        idempotency_key=f"{model_id.replace('/', '-')}-audio-photo-0001",
    )

    payload = adapter.submit_calls[0]
    assert payload["model"] == model_id
    assert payload["resolution"] == "1080p"
    assert "prompt" not in payload
    assert "duration" not in payload
    assert payload["provider"] == {
        "options": {"heygen": {"motion_expressiveness": "less"}}
    }
    references = payload["input_references"]
    assert isinstance(references, list)
    assert [ref["type"] for ref in references] == ["audio_url", "image_url"]
    assert references[0]["audio_url"]["url"].startswith("data:audio/wav;base64,")
    assert references[1]["image_url"]["url"].startswith("data:image/png;base64,")
    assert job.parameters.task_type == "generate"
    assert job.parameters.has_reference_audio is True
    assert job.parameters.reference_image_count == 1
    assert job.parameters.has_source_video is False
    assert job.parameters.provider_option_keys == ["motion_expressiveness"]

    # 2) Driving audio URL + same-person photo + reference video + motion prompt
    combined_job = await service.create(
        model_id=model_id,
        prompt="Keep head movement calm and natural.",
        resolution="2K",
        reference_audio_source_type="url",
        reference_audio_url="https://example.com/driving-track.mp3",
        reference_image_filenames=["avatar.png"],
        reference_image_content_types=["image/png"],
        reference_image_contents=[PNG],
        source_type="file",
        source_video_filename="clip.mp4",
        source_video_content_type="video/mp4",
        source_video_content=VIDEO,
        idempotency_key=f"{model_id.replace('/', '-')}-combined-0002",
    )

    combined_payload = adapter.submit_calls[1]
    assert combined_payload["resolution"] == "2K"
    assert combined_payload["prompt"] == "Keep head movement calm and natural."
    combined_refs = combined_payload["input_references"]
    assert isinstance(combined_refs, list)
    assert [ref["type"] for ref in combined_refs] == [
        "audio_url",
        "image_url",
        "video_url",
    ]
    assert combined_refs[0]["audio_url"]["url"] == (
        "https://example.com/driving-track.mp3"
    )
    assert combined_job.parameters.task_type == "generate"
    assert combined_job.parameters.has_reference_audio is True
    assert combined_job.parameters.reference_image_count == 1
    assert combined_job.parameters.has_source_video is True

    # Ensure raw media, URLs, and prompt text are never stored in SQLite
    with sqlite3.connect(
        service.router_service.repository.database_path
    ) as connection:
        dump = "\n".join(connection.iterdump())
    assert "driving-track.mp3" not in dump
    assert "Keep head movement" not in dump
    assert "WAVEfmt" not in dump


@pytest.mark.asyncio
async def test_heygen_avatar_6_validation_guards(tmp_path: Path) -> None:
    router_instance = router_service(tmp_path)
    adapter = FakeAdapter()
    catalog = StubCatalog(
        router_instance,
        model_id="heygen/heygen-avatar-6",
        supports_first_frame=False,
        supports_last_frame=False,
        supports_generated_audio=False,
        supports_seed=False,
        supports_reference_images=True,
        max_reference_images=1,
        requires_reference_audio=True,
        supports_reference_video=True,
        provider_options=[
            VideoProviderOption(
                key="motion_expressiveness",
                label="动作表现力",
                type="select",
                options=["default", "less"],
                default="default",
            )
        ],
    )
    catalog.profile.supported_resolutions = ["1080p", "2K"]
    catalog.profile.supported_aspect_ratios = []
    catalog.profile.supported_durations = []
    service = VideoJobService(router_instance, catalog, adapter=adapter)

    with pytest.raises(MultimodalServiceError) as missing_audio:
        await service.create(
            model_id="heygen/heygen-avatar-6",
            prompt="",
            resolution="1080p",
            reference_image_filenames=["avatar.png"],
            reference_image_content_types=["image/png"],
            reference_image_contents=[PNG],
            idempotency_key="avatar6-missing-audio-0001",
        )
    assert missing_audio.value.code == "reference_audio_required"

    with pytest.raises(MultimodalServiceError) as missing_subject:
        await service.create(
            model_id="heygen/heygen-avatar-6",
            prompt="",
            resolution="1080p",
            reference_audio_source_type="url",
            reference_audio_url="https://example.com/audio.mp3",
            idempotency_key="avatar6-missing-subject-0001",
        )
    assert missing_subject.value.code == "avatar_subject_required"

    with pytest.raises(MultimodalServiceError) as bad_option:
        await service.create(
            model_id="heygen/heygen-avatar-6",
            prompt="",
            resolution="1080p",
            reference_audio_source_type="url",
            reference_audio_url="https://example.com/audio.mp3",
            reference_image_filenames=["avatar.png"],
            reference_image_content_types=["image/png"],
            reference_image_contents=[PNG],
            provider_options={"motion_expressiveness": "extreme"},
            idempotency_key="avatar6-bad-option-0001",
        )
    assert bad_option.value.code == "invalid_provider_option_value"

    with pytest.raises(MultimodalServiceError) as bad_audio:
        await service.create(
            model_id="heygen/heygen-avatar-6",
            prompt="",
            resolution="1080p",
            reference_audio_source_type="file",
            reference_audio_filename="fake.wav",
            reference_audio_content_type="audio/wav",
            reference_audio_content=b"not-a-real-wav-file",
            reference_image_filenames=["avatar.png"],
            reference_image_content_types=["image/png"],
            reference_image_contents=[PNG],
            idempotency_key="avatar6-bad-audio-0001",
        )
    assert bad_audio.value.code == "invalid_audio_file"

    # Non-avatar model rejects driving audio upload
    standard_catalog = StubCatalog(router_instance, model_id="google/veo-test")
    standard_service = VideoJobService(
        router_instance, standard_catalog, adapter=adapter
    )
    with pytest.raises(MultimodalServiceError) as unsupported_audio:
        await standard_service.create(
            model_id="google/veo-test",
            prompt="A sunrise over the ocean",
            resolution="720p",
            duration=5,
            reference_audio_source_type="url",
            reference_audio_url="https://example.com/audio.mp3",
            idempotency_key="veo-unsupported-audio-0001",
        )
    assert unsupported_audio.value.code == "reference_audio_unsupported"
    assert len(adapter.submit_calls) == 0


@pytest.mark.asyncio
async def test_api_accepts_heygen_avatar_6_multipart_contract(
    tmp_path: Path,
) -> None:
    router_instance = router_service(tmp_path)
    adapter = FakeAdapter()
    catalog = StubCatalog(
        router_instance,
        model_id="heygen/heygen-avatar-6-turbo",
        supports_first_frame=False,
        supports_last_frame=False,
        supports_generated_audio=False,
        supports_seed=False,
        supports_reference_images=True,
        max_reference_images=1,
        requires_reference_audio=True,
        supports_reference_video=True,
        provider_options=[
            VideoProviderOption(
                key="motion_expressiveness",
                label="动作表现力",
                type="select",
                options=["default", "less"],
                default="default",
            )
        ],
    )
    catalog.profile.supported_resolutions = ["1080p", "2K"]
    catalog.profile.supported_aspect_ratios = []
    catalog.profile.supported_durations = []
    service = VideoJobService(router_instance, catalog, adapter=adapter)
    configure_video_job_service(service)
    app = FastAPI()
    app.include_router(router)
    try:
        async with AsyncClient(
            transport=ASGITransport(app=app),
            base_url="http://test",
        ) as client:
            response = await client.post(
                "/api/multimodal/video/jobs",
                data={
                    "model_id": "heygen/heygen-avatar-6-turbo",
                    "idempotency_key": "api-avatar-6-turbo-0001",
                    "resolution": "1080p",
                    "reference_audio_source_type": "file",
                    "source_type": "file",
                    "provider_options": '{"motion_expressiveness": "less"}',
                },
                files=[
                    ("reference_audio", ("speech.wav", WAV_AUDIO, "audio/wav")),
                    ("reference_images", ("avatar.png", PNG, "image/png")),
                    ("source_video", ("ref.mp4", VIDEO, "video/mp4")),
                ],
            )
    finally:
        configure_video_job_service(None)

    assert response.status_code == 200
    assert response.json()["parameters"] == {
        "task_type": "generate",
        "duration": None,
        "resolution": "1080p",
        "aspect_ratio": None,
        "generate_audio": False,
        "has_first_frame": False,
        "has_last_frame": False,
        "reference_image_count": 1,
        "has_reference_audio": True,
        "has_source_video": True,
        "upscale_factor": None,
        "creativity": None,
        "provider_option_keys": ["motion_expressiveness"],
    }
    submitted = adapter.submit_calls[0]
    assert [ref["type"] for ref in submitted["input_references"]] == [
        "audio_url",
        "image_url",
        "video_url",
    ]
    assert submitted["provider"] == {
        "options": {"heygen": {"motion_expressiveness": "less"}}
    }
