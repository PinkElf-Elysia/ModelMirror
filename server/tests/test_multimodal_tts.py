from __future__ import annotations

import json
from pathlib import Path
from typing import Any

import httpx
import pytest

from server.main import app
from server.model_router.repository import SQLiteRouterRepository
from server.model_router.schemas import RouterConnectionCreate
from server.model_router.service import ModelRouterService
from server.multimodal.api import configure_speech_service
from server.multimodal.audio_catalog import (
    OPENROUTER_AUDIO_CONTRACTS,
    AudioCatalogService,
)
from server.multimodal.stt import MultimodalServiceError, OpenRouterTarget
from server.multimodal.tts import (
    ALLOWED_SPEECH_PROFILES,
    DEEPGRAM_FLUX_TTS_MODEL_ID,
    DEEPGRAM_FLUX_TTS_PAID_MODEL_ID,
    DEEPGRAM_FLUX_TTS_VOICES,
    FISH_AUDIO_PUBLIC_VOICES,
    GEMINI_38_FLASH_LITE_TTS_MODEL_ID,
    GEMINI_38_FLASH_TTS_MODEL_ID,
    GEMINI_38_TTS_VOICES,
    GEMINI_PCM_TTS_MODEL_ID,
    MAX_SPEECH_INPUT_CHARS,
    MICROSOFT_MAI_VOICE_21_FLASH_MODEL_ID,
    MICROSOFT_MAI_VOICE_21_FLASH_VOICES,
    MICROSOFT_MAI_VOICE_21_MODEL_ID,
    MICROSOFT_MAI_VOICE_21_VOICES,
    MINIMAX_SYSTEM_SPEECH_VOICES,
    OPENAI_SPEECH_PROFILES,
    SEED_AUDIO_MODEL_ID,
    SEED_AUDIO_PROMPT_VOICE,
    OpenRouterTtsAdapter,
    SpeechResult,
    SpeechService,
    speech_request_payload,
    speech_output_format,
)


MP3_BYTES = b"ID3" + b"\x04\x00\x00" + b"\x00" * 64
PCM_BYTES = b"\x00\x01" * 256
MODEL_ID = "microsoft/mai-voice-2"
VOICE = "en-US-Harper:MAI-Voice-2"


def test_verified_speech_profiles_cover_multiple_providers() -> None:
    assert {
        "fish-audio/s1",
        "fish-audio/s2-pro",
        "fish-audio/s2.1-pro-free:free",
        "fish-audio/s2.1-pro",
        "minimax/speech-2.8-hd",
        "minimax/speech-2.8-turbo",
        "microsoft/mai-voice-2",
        MICROSOFT_MAI_VOICE_21_MODEL_ID,
        MICROSOFT_MAI_VOICE_21_FLASH_MODEL_ID,
        "mistralai/voxtral-mini-tts-2603",
        "qwen/qwen-audio-3.0-tts-flash",
        "x-ai/grok-voice-tts-1.0",
        "deepgram/aura-2",
        DEEPGRAM_FLUX_TTS_MODEL_ID,
        "zyphra/zonos-v0.1-transformer",
        "zyphra/zonos-v0.1-hybrid",
        "canopylabs/orpheus-3b-0.1-ft",
        "sesame/csm-1b",
        "hexgrad/kokoro-82m",
        "speechify/simba-3.5",
        "google/gemini-2.5-pro-tts",
        "google/gemini-2.5-flash-tts",
        "qwen/qwen3-tts-1.7b",
        "resembleai/chatterbox-multilingual",
        "resembleai/chatterbox-turbo",
        "inworld/inworld-tts-2-flash",
        "inworld/inworld-tts-2",
        "mistralai/voxtral-mini-tts-3-1",
        "stepfun/stepaudio-3-tts",
        GEMINI_PCM_TTS_MODEL_ID,
    } <= ALLOWED_SPEECH_PROFILES.keys()
    assert len(ALLOWED_SPEECH_PROFILES["speechify/simba-3.5"]) == 20
    assert "geffen_32" in ALLOWED_SPEECH_PROFILES["speechify/simba-3.5"]
    assert OPENROUTER_AUDIO_CONTRACTS["speechify/simba-3.5"].manual_verification_required is True
    assert len(ALLOWED_SPEECH_PROFILES["qwen/qwen3-tts-1.7b"]) == 9
    assert "vivian" in ALLOWED_SPEECH_PROFILES["qwen/qwen3-tts-1.7b"]
    assert speech_output_format("qwen/qwen3-tts-1.7b") == "mp3"
    assert OPENROUTER_AUDIO_CONTRACTS["qwen/qwen3-tts-1.7b"].manual_verification_required is True
    assert OPENROUTER_AUDIO_CONTRACTS["google/gemini-helium"].operations == ("analyze_audio",)
    assert OPENROUTER_AUDIO_CONTRACTS["google/gemini-helium"].chat_modes == ("direct_audio_input",)
    assert len(ALLOWED_SPEECH_PROFILES["stepfun/stepaudio-3-tts"]) == 7
    assert "speed" not in speech_request_payload(
        model_id="resembleai/chatterbox-turbo",
        text="hello",
        voice="default",
        response_format="mp3",
        speed=1.0,
    )
    assert "speed" not in speech_request_payload(
        model_id="mistralai/voxtral-mini-tts-3-1",
        text="hello",
        voice="en_paul_neutral",
        response_format="mp3",
        speed=1.0,
    )
    for gemini_tts_id in ("google/gemini-2.5-pro-tts", "google/gemini-2.5-flash-tts"):
        assert len(ALLOWED_SPEECH_PROFILES[gemini_tts_id]) == 30
        assert "Zephyr" in ALLOWED_SPEECH_PROFILES[gemini_tts_id]
        assert speech_output_format(gemini_tts_id) == "wav"
        assert OPENROUTER_AUDIO_CONTRACTS[gemini_tts_id].manual_verification_required is True
    assert OPENROUTER_AUDIO_CONTRACTS["google/gemini-4-hydrogen"].operations == ("analyze_audio",)
    assert OPENROUTER_AUDIO_CONTRACTS["google/gemini-4-hydrogen"].chat_modes == ("direct_audio_input",)
    assert OPENROUTER_AUDIO_CONTRACTS["google/gemini-4-hydrogen"].interaction_adapted is True
    assert all(ALLOWED_SPEECH_PROFILES.values())
    assert speech_output_format(MODEL_ID) == "mp3"
    assert speech_output_format(GEMINI_PCM_TTS_MODEL_ID) == "wav"
    assert "marin" in OPENAI_SPEECH_PROFILES["gpt-4o-mini-tts"]


def test_mai_voice_21_contracts_use_all_catalog_voices_and_manual_gate(
    monkeypatch: pytest.MonkeyPatch,
) -> None:
    monkeypatch.delenv("MULTIMODAL_VERIFICATION_MODEL_IDS", raising=False)
    assert len(MICROSOFT_MAI_VOICE_21_VOICES) == 97
    assert len(MICROSOFT_MAI_VOICE_21_FLASH_VOICES) == 97
    assert MICROSOFT_MAI_VOICE_21_VOICES[15] == (
        "en-US-Harper:MAI-Voice-2.1"
    )
    assert MICROSOFT_MAI_VOICE_21_FLASH_VOICES[15] == (
        "en-US-Harper:MAI-Voice-2.1-Flash"
    )
    for model_id, voices in (
        (MICROSOFT_MAI_VOICE_21_MODEL_ID, MICROSOFT_MAI_VOICE_21_VOICES),
        (
            MICROSOFT_MAI_VOICE_21_FLASH_MODEL_ID,
            MICROSOFT_MAI_VOICE_21_FLASH_VOICES,
        ),
    ):
        assert ALLOWED_SPEECH_PROFILES[model_id] == voices
        assert speech_output_format(model_id) == "mp3"
        contract = OPENROUTER_AUDIO_CONTRACTS[model_id]
        assert contract.output_formats == ("mp3",)
        assert contract.manual_verification_required is True
        with pytest.raises(MultimodalServiceError) as captured:
            SpeechService._model_id(model_id)
        assert captured.value.code == "speech_model_verification_required"


def test_gemini_38_tts_contracts_are_pcm_wav_and_manually_gated(
    monkeypatch: pytest.MonkeyPatch,
) -> None:
    monkeypatch.delenv("MULTIMODAL_VERIFICATION_MODEL_IDS", raising=False)
    assert len(GEMINI_38_TTS_VOICES) == 30
    for model_id in (
        GEMINI_38_FLASH_TTS_MODEL_ID,
        GEMINI_38_FLASH_LITE_TTS_MODEL_ID,
    ):
        assert ALLOWED_SPEECH_PROFILES[model_id] == GEMINI_38_TTS_VOICES
        assert speech_output_format(model_id) == "wav"
        with pytest.raises(MultimodalServiceError) as captured:
            SpeechService._model_id(model_id)
        assert captured.value.code == "speech_model_verification_required"

    monkeypatch.setenv(
        "MULTIMODAL_VERIFICATION_MODEL_IDS",
        GEMINI_38_FLASH_TTS_MODEL_ID,
    )
    assert (
        SpeechService._model_id(GEMINI_38_FLASH_TTS_MODEL_ID)
        == GEMINI_38_FLASH_TTS_MODEL_ID
    )


def test_gemini_38_tts_catalog_is_adapted_but_waits_for_manual_verification(
    monkeypatch: pytest.MonkeyPatch,
) -> None:
    monkeypatch.delenv("MULTIMODAL_VERIFICATION_MODEL_IDS", raising=False)
    service = object.__new__(AudioCatalogService)
    for model_id in (
        GEMINI_38_FLASH_TTS_MODEL_ID,
        GEMINI_38_FLASH_LITE_TTS_MODEL_ID,
    ):
        contract = OPENROUTER_AUDIO_CONTRACTS[model_id]
        assert contract.interaction_adapted is True
        assert contract.manual_verification_required is True
        profile = service._profile_from_item(
            "openrouter",
            "connection-test",
            {
                "id": model_id,
                "name": model_id,
                "architecture": {
                    "input_modalities": ["text"],
                    "output_modalities": ["speech"],
                },
                "supported_voices": list(GEMINI_38_TTS_VOICES),
            },
            chat_enabled=True,
            streaming_enabled=False,
            generation_enabled=False,
            realtime_enabled=False,
        )
        assert profile is not None
        assert profile.interaction_status == "planned"
        assert profile.chat_modes == []
        assert profile.output_formats == ["wav"]
        assert profile.voices == sorted(GEMINI_38_TTS_VOICES)
        assert profile.operation_readiness[0].verification_status == (
            "manual_required"
        )


def test_seed_audio_uses_prompt_driven_voice_and_waits_for_manual_verification(
    monkeypatch: pytest.MonkeyPatch,
) -> None:
    monkeypatch.delenv("MULTIMODAL_VERIFICATION_MODEL_IDS", raising=False)
    assert ALLOWED_SPEECH_PROFILES[SEED_AUDIO_MODEL_ID] == (
        SEED_AUDIO_PROMPT_VOICE,
    )
    assert speech_output_format(SEED_AUDIO_MODEL_ID) == "mp3"
    assert speech_request_payload(
        model_id=SEED_AUDIO_MODEL_ID,
        text="温暖而克制地朗读：欢迎使用模镜。",
        voice=SEED_AUDIO_PROMPT_VOICE,
        response_format="mp3",
        speed=1.0,
    ) == {
        "model": SEED_AUDIO_MODEL_ID,
        "input": "温暖而克制地朗读：欢迎使用模镜。",
        "response_format": "mp3",
    }

    service = object.__new__(AudioCatalogService)
    profile = service._profile_from_item(
        "openrouter",
        "connection-test",
        {
            "id": SEED_AUDIO_MODEL_ID,
            "name": SEED_AUDIO_MODEL_ID,
            "architecture": {
                "input_modalities": ["text"],
                "output_modalities": ["speech"],
            },
        },
        chat_enabled=True,
        streaming_enabled=False,
        generation_enabled=False,
        realtime_enabled=False,
    )
    assert profile is not None
    assert profile.interaction_status == "planned"
    assert profile.output_formats == ["mp3"]
    assert profile.voices == [SEED_AUDIO_PROMPT_VOICE]
    assert profile.operation_readiness[0].verification_status == (
        "manual_required"
    )


def test_deepgram_flux_tts_uses_the_live_openrouter_voice_contract() -> None:
    assert len(DEEPGRAM_FLUX_TTS_VOICES) == 36
    assert DEEPGRAM_FLUX_TTS_VOICES[0] == "flux-alexis-en"
    assert DEEPGRAM_FLUX_TTS_VOICES[-1] == "flux-wes-en"
    assert (
        ALLOWED_SPEECH_PROFILES[DEEPGRAM_FLUX_TTS_MODEL_ID]
        == DEEPGRAM_FLUX_TTS_VOICES
    )
    assert speech_output_format(DEEPGRAM_FLUX_TTS_MODEL_ID) == "mp3"
    assert SpeechService._voice(
        DEEPGRAM_FLUX_TTS_MODEL_ID,
        "flux-alexis-en",
    ) == "flux-alexis-en"


def test_paid_deepgram_flux_tts_reuses_voices_but_waits_for_route_verification(
    monkeypatch: pytest.MonkeyPatch,
) -> None:
    monkeypatch.delenv("MULTIMODAL_VERIFICATION_MODEL_IDS", raising=False)
    assert (
        ALLOWED_SPEECH_PROFILES[DEEPGRAM_FLUX_TTS_PAID_MODEL_ID]
        == DEEPGRAM_FLUX_TTS_VOICES
    )
    assert speech_output_format(DEEPGRAM_FLUX_TTS_PAID_MODEL_ID) == "mp3"
    contract = OPENROUTER_AUDIO_CONTRACTS[DEEPGRAM_FLUX_TTS_PAID_MODEL_ID]
    assert contract.interaction_adapted is True
    assert contract.manual_verification_required is True
    with pytest.raises(MultimodalServiceError) as captured:
        SpeechService._model_id(DEEPGRAM_FLUX_TTS_PAID_MODEL_ID)
    assert captured.value.code == "speech_model_verification_required"


def test_fish_audio_profiles_use_documented_public_voice_ids() -> None:
    assert FISH_AUDIO_PUBLIC_VOICES == (
        "8ef4a238714b45718ce04243307c57a7",
        "802e3bc2b27e49c2995d23ef70e6ac89",
    )
    for model_id in (
        "fish-audio/s1",
        "fish-audio/s2-pro",
        "fish-audio/s2.1-pro-free:free",
        "fish-audio/s2.1-pro",
    ):
        assert ALLOWED_SPEECH_PROFILES[model_id] == FISH_AUDIO_PUBLIC_VOICES
        assert speech_output_format(model_id) == "mp3"


@pytest.mark.parametrize(
    ("model_id", "input_modalities", "output_modalities", "chat_mode"),
    [
        ("fish-audio/transcribe-1", ["audio"], ["transcription"], "transcribe"),
        ("fish-audio/s1", ["text"], ["speech"], "synthesize_speech"),
        ("fish-audio/s2-pro", ["text"], ["speech"], "synthesize_speech"),
        (
            "fish-audio/s2.1-pro-free:free",
            ["text"],
            ["speech"],
            "synthesize_speech",
        ),
        (
            "fish-audio/s2.1-pro",
            ["text"],
            ["speech"],
            "synthesize_speech",
        ),
    ],
)
def test_fish_audio_catalog_profiles_are_ready(
    model_id: str,
    input_modalities: list[str],
    output_modalities: list[str],
    chat_mode: str,
) -> None:
    service = object.__new__(AudioCatalogService)
    profile = service._profile_from_item(
        "openrouter",
        "connection-test",
        {
            "id": model_id,
            "name": model_id,
            "architecture": {
                "input_modalities": input_modalities,
                "output_modalities": output_modalities,
            },
        },
        chat_enabled=True,
        streaming_enabled=False,
        generation_enabled=False,
        realtime_enabled=False,
    )

    assert profile is not None
    assert profile.interaction_status == "ready"
    assert chat_mode in profile.chat_modes
    if chat_mode == "synthesize_speech":
        assert tuple(profile.voices) == tuple(sorted(FISH_AUDIO_PUBLIC_VOICES))


@pytest.mark.parametrize(
    ("model_id", "voice"),
    [
        ("microsoft/mai-voice-2", "fr-FR-Soleil:MAI-Voice-2"),
        ("fish-audio/s2.1-pro", FISH_AUDIO_PUBLIC_VOICES[0]),
        (
            "minimax/speech-2.8-hd",
            "Chinese (Mandarin)_News_Anchor",
        ),
        (
            "minimax/speech-2.8-turbo",
            "English_expressive_narrator",
        ),
        ("mistralai/voxtral-mini-tts-2603", "en_paul_neutral"),
        ("qwen/qwen-audio-3.0-tts-flash", "longanhuan_v3.6"),
        ("x-ai/grok-voice-tts-1.0", "ara"),
        ("deepgram/aura-2", "aura-2-amalthea-en"),
        (DEEPGRAM_FLUX_TTS_MODEL_ID, "flux-alexis-en"),
        ("zyphra/zonos-v0.1-transformer", "american_female"),
        ("zyphra/zonos-v0.1-hybrid", "american_female"),
        ("canopylabs/orpheus-3b-0.1-ft", "dan"),
        ("sesame/csm-1b", "conversational_a"),
        ("hexgrad/kokoro-82m", "af_alloy"),
    ],
)
def test_speech_service_accepts_only_registered_model_voice_pairs(
    model_id: str,
    voice: str,
) -> None:
    assert SpeechService._model_id(model_id) == model_id
    assert SpeechService._voice(model_id, voice) == voice


def test_minimax_profiles_only_allow_curated_system_voices() -> None:
    assert len(MINIMAX_SYSTEM_SPEECH_VOICES) == 8
    assert set(
        ALLOWED_SPEECH_PROFILES["minimax/speech-2.8-hd"]
    ) == set(MINIMAX_SYSTEM_SPEECH_VOICES)
    assert (
        ALLOWED_SPEECH_PROFILES["minimax/speech-2.8-turbo"]
        == MINIMAX_SYSTEM_SPEECH_VOICES
    )
    with pytest.raises(MultimodalServiceError) as captured:
        SpeechService._voice(
            "minimax/speech-2.8-hd",
            "user-created-or-cloned-voice",
        )
    assert captured.value.code == "unsupported_voice"


def openrouter_service(tmp_path: Path) -> ModelRouterService:
    repository = SQLiteRouterRepository.open(tmp_path)
    service = ModelRouterService(repository)
    connection = repository.create_connection(
        "local",
        RouterConnectionCreate(
            name="OpenRouter",
            kind="openrouter",
            base_url="https://openrouter.ai/api/v1",
            api_key="test-secret-key",
        ),
    )
    repository.save_test_result(
        "local",
        connection.id,
        health="online",
        model_count=1,
        checked_at="2026-07-28T00:00:00+00:00",
        error_code=None,
        error_hint=None,
    )
    return service


def openai_audio_service(tmp_path: Path) -> ModelRouterService:
    repository = SQLiteRouterRepository.open(tmp_path)
    service = ModelRouterService(repository)
    connection = repository.create_connection(
        "local",
        RouterConnectionCreate(
            name="OpenAI Audio",
            kind="openai",
            base_url="https://api.openai.com/v1",
            api_key="direct-openai-secret",
        ),
    )
    repository.save_test_result(
        "local",
        connection.id,
        health="online",
        model_count=1,
        checked_at="2026-08-06T00:00:00+00:00",
        error_code=None,
        error_hint=None,
    )
    return service


@pytest.mark.asyncio
async def test_speech_service_records_bytes_without_text_or_secret(
    tmp_path: Path,
) -> None:
    router_service = openrouter_service(tmp_path)
    captured: dict[str, Any] = {}

    class FakeAdapter:
        async def synthesize(self, target, **kwargs):
            captured["target"] = target
            captured["kwargs"] = kwargs
            return MP3_BYTES, "generation-test", "mp3"

    service = SpeechService(
        router_service,
        adapter=FakeAdapter(),  # type: ignore[arg-type]
    )
    result = await service.synthesize(
        model_id=MODEL_ID,
        text="不要把这段文字写入审计",
        voice=VOICE,
        response_format="mp3",
        speed=1.0,
    )

    assert result.content == MP3_BYTES
    assert result.request_id.startswith("decision_")
    assert result.output_bytes == len(MP3_BYTES)
    assert captured["target"].api_key == "test-secret-key"
    assert captured["kwargs"]["voice"] == VOICE
    diagnostics = router_service.diagnostics()
    decision = diagnostics["recent_decisions"][0]
    assert decision["operation"] == "synthesize_speech"
    assert decision["input_bytes"] == len(
        "不要把这段文字写入审计".encode("utf-8")
    )
    assert decision["output_bytes"] == len(MP3_BYTES)
    assert decision["outcome"] == "success"
    assert decision["budget"]["status"] == "unavailable"
    serialized = json.dumps(diagnostics, ensure_ascii=False)
    assert "test-secret-key" not in serialized
    assert "不要把这段文字写入审计" not in serialized


@pytest.mark.asyncio
async def test_tts_adapter_posts_json_and_caches_speech_catalog() -> None:
    requests: list[httpx.Request] = []

    async def handler(request: httpx.Request) -> httpx.Response:
        requests.append(request)
        if request.url.path.endswith("/models"):
            assert request.url.params["output_modalities"] == "speech"
            return httpx.Response(
                200,
                json={
                    "data": [
                        {
                            "id": MODEL_ID,
                            "architecture": {
                                "input_modalities": ["text"],
                                "output_modalities": ["speech"],
                            },
                        }
                    ]
                },
            )
        payload = json.loads((await request.aread()).decode("utf-8"))
        assert request.url.path.endswith("/audio/speech")
        assert request.headers["authorization"] == "Bearer test-key"
        assert payload == {
            "model": MODEL_ID,
            "input": "Hello",
            "voice": VOICE,
            "response_format": "mp3",
            "speed": 1.25,
        }
        return httpx.Response(
            200,
            content=MP3_BYTES,
            headers={
                "content-type": "audio/mpeg",
                "x-generation-id": "generation-123",
            },
        )

    adapter = OpenRouterTtsAdapter(
        client_factory=lambda: httpx.AsyncClient(
            transport=httpx.MockTransport(handler)
        ),
    )
    target = OpenRouterTarget(
        base_url="https://openrouter.ai/api/v1",
        api_key="test-key",
        connection_id=None,
        cache_key="test",
    )

    first = await adapter.synthesize(
        target,
        model_id=MODEL_ID,
        text="Hello",
        voice=VOICE,
        speed=1.25,
    )
    second = await adapter.synthesize(
        target,
        model_id=MODEL_ID,
        text="Hello",
        voice=VOICE,
        speed=1.25,
    )

    assert first == (MP3_BYTES, "generation-123", "mp3")
    assert second[0] == MP3_BYTES
    assert sum(request.url.path.endswith("/models") for request in requests) == 1
    assert sum(
        request.url.path.endswith("/audio/speech") for request in requests
    ) == 2


@pytest.mark.asyncio
async def test_direct_openai_tts_uses_standard_contract_and_safe_headers() -> None:
    requests: list[httpx.Request] = []

    async def handler(request: httpx.Request) -> httpx.Response:
        requests.append(request)
        assert request.headers["authorization"] == "Bearer direct-key"
        assert "x-title" not in request.headers
        if request.url.path.endswith("/models"):
            return httpx.Response(
                200,
                json={"data": [{"id": "gpt-4o-mini-tts"}]},
            )
        payload = json.loads((await request.aread()).decode("utf-8"))
        assert payload == {
            "model": "gpt-4o-mini-tts",
            "input": "你好",
            "voice": "marin",
            "response_format": "mp3",
            "speed": 1.0,
        }
        return httpx.Response(
            200,
            content=MP3_BYTES,
            headers={"content-type": "audio/mpeg"},
        )

    adapter = OpenRouterTtsAdapter(
        client_factory=lambda: httpx.AsyncClient(
            transport=httpx.MockTransport(handler)
        ),
    )
    result = await adapter.synthesize(
        OpenRouterTarget(
            base_url="https://api.openai.com/v1",
            api_key="direct-key",
            connection_id="connection-openai",
            cache_key="direct-openai",
        ),
        model_id="gpt-4o-mini-tts",
        text="你好",
        voice="marin",
        speed=1.0,
        provider="openai",
    )

    assert result == (MP3_BYTES, None, "mp3")
    assert len(requests) == 2


@pytest.mark.asyncio
async def test_speech_service_routes_gpt_tts_only_to_openai_audio_connection(
    tmp_path: Path,
) -> None:
    captured: dict[str, Any] = {}

    class FakeAdapter:
        async def synthesize(self, target, **kwargs):
            captured["target"] = target
            captured["kwargs"] = kwargs
            return MP3_BYTES, None, "mp3"

    router_service = openai_audio_service(tmp_path)
    service = SpeechService(
        router_service,
        adapter=FakeAdapter(),  # type: ignore[arg-type]
    )
    result = await service.synthesize(
        model_id="gpt-4o-mini-tts",
        text="直接 OpenAI 朗读",
        voice="marin",
        response_format="mp3",
        speed=1.0,
    )

    assert result.provider == "openai"
    assert captured["target"].api_key == "direct-openai-secret"
    assert captured["kwargs"]["provider"] == "openai"
    decision = router_service.diagnostics()["recent_decisions"][0]
    assert decision["engine"] == "openai"
    assert "直接 OpenAI 朗读" not in json.dumps(
        router_service.diagnostics(), ensure_ascii=False
    )


@pytest.mark.asyncio
async def test_gemini_tts_wraps_verified_pcm_as_wav() -> None:
    async def handler(request: httpx.Request) -> httpx.Response:
        if request.url.path.endswith("/models"):
            return httpx.Response(
                200,
                json={"data": [{"id": GEMINI_PCM_TTS_MODEL_ID}]},
            )
        payload = json.loads((await request.aread()).decode("utf-8"))
        assert payload["model"] == GEMINI_PCM_TTS_MODEL_ID
        assert payload["voice"] == "Kore"
        assert payload["response_format"] == "pcm"
        return httpx.Response(
            200,
            content=PCM_BYTES,
            headers={
                "content-type": "audio/pcm;rate=24000;channels=1",
                "x-generation-id": "generation-gemini",
            },
        )

    adapter = OpenRouterTtsAdapter(
        client_factory=lambda: httpx.AsyncClient(
            transport=httpx.MockTransport(handler)
        ),
    )
    target = OpenRouterTarget(
        base_url="https://openrouter.ai/api/v1",
        api_key="test-key",
        connection_id=None,
        cache_key="gemini-pcm",
    )

    content, generation_id, response_format = await adapter.synthesize(
        target,
        model_id=GEMINI_PCM_TTS_MODEL_ID,
        text="Hello",
        voice="Kore",
        speed=1.0,
    )

    assert response_format == "wav"
    assert generation_id == "generation-gemini"
    assert content[:4] == b"RIFF"
    assert content[8:12] == b"WAVE"
    assert content[44:] == PCM_BYTES
    assert len(content) == len(PCM_BYTES) + 44


@pytest.mark.parametrize(
    ("content", "content_type", "expected_code"),
    [
        (b"", "audio/pcm;rate=24000;channels=1", "empty_speech"),
        (b"\x00", "audio/pcm;rate=24000;channels=1", "invalid_speech_audio"),
        (PCM_BYTES, "audio/pcm;rate=16000;channels=1", "invalid_audio_mime"),
        (PCM_BYTES, "audio/mpeg", "invalid_audio_mime"),
    ],
)
def test_gemini_tts_rejects_invalid_pcm(
    content: bytes,
    content_type: str,
    expected_code: str,
) -> None:
    response = httpx.Response(
        200,
        content=content,
        headers={"content-type": content_type},
    )

    with pytest.raises(MultimodalServiceError) as captured:
        OpenRouterTtsAdapter._pcm_response_to_wav(response)

    assert captured.value.code == expected_code


@pytest.mark.parametrize(
    ("status", "expected_status", "expected_code"),
    [
        (401, 502, "provider_credentials_invalid"),
        (402, 402, "provider_quota_exceeded"),
        (429, 429, "provider_rate_limited"),
        (503, 502, "provider_unavailable"),
    ],
)
@pytest.mark.asyncio
async def test_tts_upstream_errors_do_not_leak_body(
    status: int,
    expected_status: int,
    expected_code: str,
) -> None:
    async def handler(_request: httpx.Request) -> httpx.Response:
        return httpx.Response(
            status,
            json={"error": {"message": "secret upstream account detail"}},
        )

    adapter = OpenRouterTtsAdapter(
        client_factory=lambda: httpx.AsyncClient(
            transport=httpx.MockTransport(handler)
        ),
    )
    target = OpenRouterTarget(
        base_url="https://openrouter.ai/api/v1",
        api_key="test-key",
        connection_id=None,
        cache_key=f"error-{status}",
    )

    with pytest.raises(MultimodalServiceError) as captured:
        await adapter.synthesize(
            target,
            model_id=MODEL_ID,
            text="Hello",
            voice=VOICE,
            speed=1.0,
        )

    assert captured.value.status_code == expected_status
    assert captured.value.code == expected_code
    assert "secret upstream" not in captured.value.message


@pytest.mark.parametrize(
    ("content", "content_type", "expected_code"),
    [
        (b"", "audio/mpeg", "empty_speech"),
        (b'{"error":"not audio"}', "application/json", "invalid_audio_mime"),
        (b"not-an-mp3", "audio/mpeg", "invalid_speech_audio"),
    ],
)
@pytest.mark.asyncio
async def test_tts_rejects_empty_or_corrupt_audio(
    content: bytes,
    content_type: str,
    expected_code: str,
) -> None:
    async def handler(request: httpx.Request) -> httpx.Response:
        if request.url.path.endswith("/models"):
            return httpx.Response(
                200,
                json={"data": [{"id": MODEL_ID}]},
            )
        return httpx.Response(
            200,
            content=content,
            headers={"content-type": content_type},
        )

    adapter = OpenRouterTtsAdapter(
        client_factory=lambda: httpx.AsyncClient(
            transport=httpx.MockTransport(handler)
        ),
    )
    target = OpenRouterTarget(
        base_url="https://openrouter.ai/api/v1",
        api_key="test-key",
        connection_id=None,
        cache_key=f"invalid-{expected_code}",
    )

    with pytest.raises(MultimodalServiceError) as captured:
        await adapter.synthesize(
            target,
            model_id=MODEL_ID,
            text="Hello",
            voice=VOICE,
            speed=1.0,
        )

    assert captured.value.code == expected_code


@pytest.mark.asyncio
async def test_speech_endpoint_validates_profile_and_returns_safe_headers(
    tmp_path: Path,
) -> None:
    class FakeAdapter:
        async def synthesize(self, _target, **_kwargs):
            return MP3_BYTES, "generation-safe", "mp3"

    service = SpeechService(
        openrouter_service(tmp_path),
        adapter=FakeAdapter(),  # type: ignore[arg-type]
    )
    configure_speech_service(service)
    transport = httpx.ASGITransport(app=app)
    try:
        async with httpx.AsyncClient(
            transport=transport,
            base_url="http://testserver",
        ) as client:
            invalid_model = await client.post(
                "/api/multimodal/speech",
                json={
                    "model_id": "example/unverified-tts",
                    "input": "Hello",
                    "voice": VOICE,
                    "response_format": "mp3",
                    "speed": 1.0,
                },
            )
            invalid_voice = await client.post(
                "/api/multimodal/speech",
                json={
                    "model_id": MODEL_ID,
                    "input": "Hello",
                    "voice": "unverified-voice",
                    "response_format": "mp3",
                    "speed": 1.0,
                },
            )
            success = await client.post(
                "/api/multimodal/speech",
                json={
                    "model_id": MODEL_ID,
                    "input": "Hello",
                    "voice": VOICE,
                    "response_format": "mp3",
                    "speed": 1.0,
                },
            )
    finally:
        configure_speech_service(None)

    assert invalid_model.status_code == 422
    assert (
        invalid_model.json()["detail"]["code"]
        == "unsupported_speech_model"
    )
    assert invalid_voice.status_code == 422
    assert invalid_voice.json()["detail"]["code"] == "unsupported_voice"
    assert success.status_code == 200
    assert success.headers["content-type"] == "audio/mpeg"
    assert success.headers["x-modelmirror-actual-model"] == MODEL_ID
    assert success.headers["x-modelmirror-provider"] == "openrouter"
    assert success.headers["x-modelmirror-cost-kind"] == "unavailable"
    assert success.headers["x-modelmirror-execution-mode"] == "legacy"
    assert success.headers["x-modelmirror-generation-id"] == "generation-safe"
    assert "x-modelmirror-provider-dispatch-state" not in success.headers
    assert success.headers["x-modelmirror-fallback-reason-codes"] == "[]"
    assert success.content == MP3_BYTES


@pytest.mark.asyncio
async def test_speech_endpoint_never_exposes_managed_generation_id() -> None:
    class FakeManagedSpeechService:
        async def synthesize(self, **_kwargs: Any) -> SpeechResult:
            return SpeechResult(
                content=MP3_BYTES,
                requested_model=MODEL_ID,
                actual_model=MODEL_ID,
                provider="openrouter",
                request_id="managed-run-safe",
                generation_id="generation-sensitive-upstream",
                output_bytes=len(MP3_BYTES),
                response_format="mp3",
                execution_mode="managed",
                provider_route_receipts=[],
            )

    configure_speech_service(FakeManagedSpeechService())  # type: ignore[arg-type]
    transport = httpx.ASGITransport(app=app)
    try:
        async with httpx.AsyncClient(
            transport=transport,
            base_url="http://testserver",
        ) as client:
            response = await client.post(
                "/api/multimodal/speech",
                headers={"Idempotency-Key": "managed-generation-header-test"},
                json={
                    "model_id": MODEL_ID,
                    "input": "Hello",
                    "voice": VOICE,
                    "response_format": "mp3",
                    "speed": 1.0,
                },
            )
    finally:
        configure_speech_service(None)

    assert response.status_code == 200
    assert response.headers["x-modelmirror-execution-mode"] == "managed"
    assert "x-modelmirror-generation-id" not in response.headers
    assert "generation-sensitive-upstream" not in json.dumps(dict(response.headers))


@pytest.mark.asyncio
async def test_speech_endpoint_returns_gemini_wav_with_safe_headers(
    tmp_path: Path,
) -> None:
    wav_bytes = OpenRouterTtsAdapter._pcm_response_to_wav(
        httpx.Response(
            200,
            content=PCM_BYTES,
            headers={"content-type": "audio/pcm;rate=24000;channels=1"},
        )
    )

    class FakeAdapter:
        async def synthesize(self, _target, **_kwargs):
            return wav_bytes, "generation-wav", "wav"

    service = SpeechService(
        openrouter_service(tmp_path),
        adapter=FakeAdapter(),  # type: ignore[arg-type]
    )
    configure_speech_service(service)
    transport = httpx.ASGITransport(app=app)
    try:
        async with httpx.AsyncClient(
            transport=transport,
            base_url="http://testserver",
        ) as client:
            response = await client.post(
                "/api/multimodal/speech",
                json={
                    "model_id": GEMINI_PCM_TTS_MODEL_ID,
                    "input": "Hello",
                    "voice": "Kore",
                    "response_format": "wav",
                    "speed": 1.0,
                },
            )
    finally:
        configure_speech_service(None)

    assert response.status_code == 200
    assert response.headers["content-type"] == "audio/wav"
    assert "modelmirror-speech.wav" in response.headers[
        "content-disposition"
    ]
    assert response.content == wav_bytes


@pytest.mark.asyncio
async def test_speech_service_rejects_text_length_speed_and_format(
    tmp_path: Path,
) -> None:
    service = SpeechService(openrouter_service(tmp_path))
    cases = [
        (
            {
                "model_id": MODEL_ID,
                "text": " ",
                "voice": VOICE,
                "response_format": "mp3",
                "speed": 1.0,
            },
            "empty_speech_input",
        ),
        (
            {
                "model_id": MODEL_ID,
                "text": "a" * (MAX_SPEECH_INPUT_CHARS + 1),
                "voice": VOICE,
                "response_format": "mp3",
                "speed": 1.0,
            },
            "speech_input_too_long",
        ),
        (
            {
                "model_id": MODEL_ID,
                "text": "Hello",
                "voice": VOICE,
                "response_format": "pcm",
                "speed": 1.0,
            },
            "unsupported_speech_format",
        ),
        (
            {
                "model_id": MODEL_ID,
                "text": "Hello",
                "voice": VOICE,
                "response_format": "mp3",
                "speed": 2.1,
            },
            "invalid_speech_speed",
        ),
    ]

    for payload, expected_code in cases:
        with pytest.raises(MultimodalServiceError) as captured:
            await service.synthesize(**payload)
        assert captured.value.code == expected_code
