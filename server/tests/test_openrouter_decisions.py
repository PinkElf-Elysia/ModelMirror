from __future__ import annotations

import json

import httpx
import pytest
import pytest_asyncio

from server import main as main_module
from server.main import app


def test_december_decision_models_enforce_their_own_question_limits() -> None:
    request = main_module.OpenRouterDecisionRequest
    question = {
        "type": "noul",
        "instructions": "Was this text written by an AI model?",
        "criteria": {"true": "Written by an AI model", "false": "Written by a human"},
    }
    questions = {"is_ai": question}
    text = "word " * 25
    assert request(model="morph/prism", state=text, questions=questions).questions == questions
    with pytest.raises(ValueError, match="25 words"):
        request(model="morph/prism", state="word  " * 24, questions=questions)
    with pytest.raises(ValueError, match="fixed AI text"):
        request(model="morph/prism", state=text, questions={
            "is_ai": {**question, "instructions": "Is it urgent?"},
        })
    group = {f"q{i}": question for i in range(16)}
    assert len(request(model="nace-ai/drex-max-v2", state=text, questions=group).questions) == 16
    with pytest.raises(ValueError, match="16 questions"):
        request(model="nace-ai/drex-max-v2", state=text, questions={**group, "q16": question})


@pytest.mark.parametrize("kind,limit", [("choice", 16), ("score", 10)])
def test_raven_question_limits(kind, limit):
    def request(size):
        levels = [f"level {i}" for i in range(size)]
        return main_module.OpenRouterDecisionRequest(
            model="langchain/raven-1:free", state="An agent attempted a task.",
            questions={"result": {
                "type": kind, "instructions": "Assess the result.",
                "criteria": {str(i): v for i, v in enumerate(levels)} if kind == "choice" else levels,
            }},
        )

    assert request(limit).model == "langchain/raven-1:free"
    with pytest.raises(ValueError, match=f"2 to {limit}"):
        request(limit + 1)


@pytest_asyncio.fixture
async def client():
    async with httpx.AsyncClient(
        transport=httpx.ASGITransport(app=app),
        base_url="http://testserver",
    ) as async_client:
        yield async_client


@pytest.mark.asyncio
@pytest.mark.parametrize("model_id", [
    "levanto/sage2",
    "typesafe/jev-1.16",
    "langchain/raven-1:free",
    "perplexity/guardian-1-decider",
    "nvidia/nemotron-3.5-decision-8b",
    "nvidia/nemotron-3.5-decision-8b:free",
    "~perplexity/guardian-decider-latest",
    "google/gemini-decision-2",
    "~google/gemini-decision-latest",
    "liquid/d1.3",
    "celeris/celeris-1.1-decision",
    "nace-ai/drex-max-v2",
    "heygen/heygen-decision-1",
    "heygen/heygen-decision-1-turbo",
    "nace-ai/drex-max-finance",
    "parallel/decisions-fast:free",
    "parallel/decisions-fast",
    "perplexity/pplx-decider-flash-v1.2",
    "perplexity/pplx-decider-v1.2",
    "~perplexity/pplx-decider-flash-latest",
    "respan/span-02",
    "liquid/d1-ultra",
    "typesafe/jev-1.13",
    "typesafe/jev-1.14",
    "~typesafe/jev-latest",
    "~perplexity/pplx-decider-latest",
])
async def test_decisions_proxy_uses_dedicated_openrouter_contract(
    client: httpx.AsyncClient,
    monkeypatch: pytest.MonkeyPatch,
    model_id: str,
) -> None:
    def handler(request: httpx.Request) -> httpx.Response:
        assert request.url == "https://openrouter.ai/api/alpha/decisions"
        assert request.headers["Authorization"] == "Bearer decisions-secret"
        assert json.loads(request.content) == {
            "model": model_id,
            "state": "A production alert has repeated twice.",
            "questions": {
                "priority": {
                    "type": "choice",
                    "instructions": "How should this alert be handled?",
                    "criteria": {
                        "page": "Immediate human attention is required.",
                        "ticket": "Schedule normal follow-up.",
                        "ignore": "No action is needed.",
                    },
                }
            },
        }
        return httpx.Response(
            200,
            json={
                "model": model_id,
                "answers": {"priority": {"choice": "page", "probability": 0.92}},
                "usage": {"prompt_tokens": 17},
                **({"citations": [{"url": "https://example.com/source"}]} if model_id == "parallel/decisions-fast" else {}),
            },
        )

    monkeypatch.setattr(main_module, "OPENROUTER_API_KEY", "decisions-secret")
    monkeypatch.setattr(main_module, "rate_limit_or_raise", lambda _ip: None)
    monkeypatch.setattr(
        main_module,
        "llm_client_kwargs",
        lambda: {"transport": httpx.MockTransport(handler)},
    )

    response = await client.post(
        "/api/decisions",
        json={
            "model": model_id,
            "state": "A production alert has repeated twice.",
            "questions": {
                "priority": {
                    "type": "choice",
                    "instructions": "How should this alert be handled?",
                    "criteria": {
                        "page": "Immediate human attention is required.",
                        "ticket": "Schedule normal follow-up.",
                        "ignore": "No action is needed.",
                    },
                }
            },
        },
    )

    assert response.status_code == 200
    assert response.json()["answers"]["priority"]["choice"] == "page"
    if model_id == "parallel/decisions-fast":
        assert response.json()["citations"] == [{"url": "https://example.com/source"}]


@pytest.mark.asyncio
@pytest.mark.parametrize(
    "model_id",
    [
        "scaledown/classify-1",
        "nace-ai/drex-v2.0",
        "~perplexity/pplx-decider-27b-latest",
        "microsoft/microsoft-decision-1",
        "baseten/groundhog-1",
        "baseten/bison-1",
        "microsoft/microsoft-decision-1.1",
        "antdigital/lingdt-decision-fast-1.0:free",
        "cloudflare/clef-omni",
        "cloudflare/clef-2",
        "nace-ai/drex-v1.5",
        "inception/mercury-decide",
        "inception/mercury-decide:free",
        "upstage/solar-decide",
        "jaredpalmer/kev-4b",
        "liquid/d1",
        "liquid/d1.2",
        "liquid/d1.2-ultra",
        "liquid/d1.3-ultra",
        "~perplexity/pplx-decider-flash-latest:free",
        "~perplexity/pplx-decider-latest:free",
        "respan/span-01",
        "respan/span-01-lite",
        "respan/span-01-lite:free",
        "~typesafe/jev-latest",
        "openai/gpt-6-luna-decisions",
        "perplexity/pplx-decider-v1-27b",
        "perplexity/pplx-decider-v1.3:free",
        "perplexity/pplx-decider-flash-v1.3:free",
        "google/gemini-decision-1",
        "cloudflare/clef-flash",
        "cloudflare/clef",
    ],
)
async def test_decisions_accepts_supported_models(
    client: httpx.AsyncClient,
    monkeypatch: pytest.MonkeyPatch,
    model_id: str,
) -> None:
    def handler(request: httpx.Request) -> httpx.Response:
        assert json.loads(request.content)["model"] == model_id
        return httpx.Response(200, json={"answers": {"risk": {"score": 0.4}}})

    monkeypatch.setattr(main_module, "OPENROUTER_API_KEY", "decisions-secret")
    monkeypatch.setattr(main_module, "rate_limit_or_raise", lambda _ip: None)
    monkeypatch.setattr(
        main_module,
        "llm_client_kwargs",
        lambda: {"transport": httpx.MockTransport(handler)},
    )

    response = await client.post(
        "/api/decisions",
        json={
            "model": model_id,
            "state": "Candidate evidence",
            "questions": {
                "risk": {
                    "type": "score",
                    "instructions": "How risky is this action?",
                    "criteria": ["Low risk", "High risk"],
                }
            },
        },
    )
    assert response.status_code == 200


def test_luna_decision_question_limit_does_not_expand_other_models() -> None:
    questions = {
        f"q{index}": {"type": "score", "instructions": "Assess risk", "criteria": ["Low", "High"]}
        for index in range(200)
    }
    assert len(main_module.OpenRouterDecisionRequest(
        model="openai/gpt-6-luna-decisions", state="Evidence", questions=questions,
    ).questions) == 200
    with pytest.raises(ValueError):
        main_module.OpenRouterDecisionRequest(model="cloudflare/clef", state="Evidence", questions=questions)
    with pytest.raises(ValueError):
        main_module.OpenRouterDecisionRequest(model="openai/gpt-6-luna-decisions", state="Evidence", questions={**questions, "extra": questions["q0"]})


@pytest.mark.asyncio
async def test_tev_decision_compiles_choice_to_chat_and_maps_label(
    client: httpx.AsyncClient,
    monkeypatch: pytest.MonkeyPatch,
) -> None:
    def handler(request: httpx.Request) -> httpx.Response:
        assert request.url == "https://openrouter.ai/api/v1/chat/completions"
        body = json.loads(request.content)
        assert body["model"] == "togethercomputer/tev1-4b-experimental"
        assert body["temperature"] == 0
        assert body["max_tokens"] == 8
        assert body["reasoning"] == {"enabled": False}
        decision = json.loads(body["messages"][1]["content"])
        assert decision == {
            "state": "A customer requests a refund after a duplicate charge.",
            "question": "Which team should handle this request?",
            "options": [
                {"label": "A", "key": "billing", "description": "Billing support"},
                {"label": "B", "key": "sales", "description": "Sales team"},
            ],
        }
        return httpx.Response(
            200,
            json={
                "id": "gen-test",
                "model": "togethercomputer/tev1-4b-experimental",
                "provider": "Together",
                "choices": [{"message": {"content": "B"}}],
                "usage": {"prompt_tokens": 42, "completion_tokens": 1},
            },
        )

    monkeypatch.setattr(main_module, "OPENROUTER_API_KEY", "decisions-secret")
    monkeypatch.setattr(main_module, "rate_limit_or_raise", lambda _ip: None)
    monkeypatch.setattr(
        main_module,
        "llm_client_kwargs",
        lambda: {"transport": httpx.MockTransport(handler)},
    )

    response = await client.post(
        "/api/decisions",
        json={
            "model": "togethercomputer/tev1-4b-experimental",
            "state": "A customer requests a refund after a duplicate charge.",
            "questions": {
                "owner": {
                    "type": "choice",
                    "instructions": "Which team should handle this request?",
                    "criteria": {
                        "billing": "Billing support",
                        "sales": "Sales team",
                    },
                }
            },
        },
    )

    assert response.status_code == 200
    assert response.json()["answers"]["owner"] == {
        "type": "choice",
        "choice": "sales",
        "label": "B",
    }


@pytest.mark.asyncio
async def test_tev_decision_rejects_an_out_of_range_label(
    client: httpx.AsyncClient,
    monkeypatch: pytest.MonkeyPatch,
) -> None:
    def handler(_request: httpx.Request) -> httpx.Response:
        return httpx.Response(
            200,
            json={"choices": [{"message": {"content": "X"}}]},
        )

    monkeypatch.setattr(main_module, "OPENROUTER_API_KEY", "decisions-secret")
    monkeypatch.setattr(main_module, "rate_limit_or_raise", lambda _ip: None)
    monkeypatch.setattr(
        main_module,
        "llm_client_kwargs",
        lambda: {"transport": httpx.MockTransport(handler)},
    )

    response = await client.post(
        "/api/decisions",
        json={
            "model": "togethercomputer/tev1-4b-experimental",
            "state": "state",
            "questions": {
                "owner": {
                    "type": "choice",
                    "instructions": "Choose one.",
                    "criteria": {"first": "First", "second": "Second"},
                }
            },
        },
    )

    assert response.status_code == 502
    assert response.json() == {"error": "Tev1 returned an invalid option label."}


@pytest.mark.asyncio
async def test_tev_rejects_non_choice_and_multiple_questions(
    client: httpx.AsyncClient,
) -> None:
    for questions in (
        {
            "risk": {
                "type": "score",
                "instructions": "How risky is this?",
                "criteria": ["Low", "High"],
            }
        },
        {
            "first": {
                "type": "choice",
                "instructions": "Pick one.",
                "criteria": {"a": "A", "b": "B"},
            },
            "second": {
                "type": "choice",
                "instructions": "Pick one again.",
                "criteria": {"a": "A", "b": "B"},
            },
        },
    ):
        response = await client.post(
            "/api/decisions",
            json={
                "model": "togethercomputer/tev1-4b-experimental",
                "state": "state",
                "questions": questions,
            },
        )
        assert response.status_code == 422


@pytest.mark.asyncio
async def test_decisions_rejects_chat_models_and_unknown_question_types(
    client: httpx.AsyncClient,
) -> None:
    chat_model = await client.post(
        "/api/decisions",
        json={
            "model": "openai/gpt-6-astra",
            "state": "state",
            "questions": {
                "route": {
                    "type": "choice",
                    "instructions": "Where should this go?",
                    "criteria": {"one": "First route", "two": "Second route"},
                }
            },
        },
    )
    unknown_type = await client.post(
        "/api/decisions",
        json={
            "model": "typesafe/jev-1.13",
            "state": "state",
            "questions": {
                "route": {
                    "type": "chat",
                    "instructions": "Where should this go?",
                    "criteria": {"one": "First route", "two": "Second route"},
                }
            },
        },
    )
    assert chat_model.status_code == 422
    assert unknown_type.status_code == 422


@pytest.mark.asyncio
async def test_decisions_requires_openrouter_credentials(
    client: httpx.AsyncClient,
    monkeypatch: pytest.MonkeyPatch,
) -> None:
    monkeypatch.setattr(main_module, "OPENROUTER_API_KEY", "")
    monkeypatch.setattr(main_module, "rate_limit_or_raise", lambda _ip: None)
    response = await client.post(
        "/api/decisions",
        json={
            "model": "typesafe/jev-1.13",
            "state": "state",
            "questions": {
                "route": {
                    "type": "noul",
                    "instructions": "Is this valid?",
                    "criteria": {"true": "It is valid", "false": "It is invalid"},
                }
            },
        },
    )
    assert response.status_code == 503
    assert "OPENROUTER_API_KEY" in response.json()["error"]
