"""Real regressions plus predeclared counterexamples; never call a Provider."""
from __future__ import annotations

import json
import socket
from pathlib import Path

import pytest

from server.rag.lexical_contract import plan_query
from server.rag.lexical_store import LexicalChunk, SqliteLexicalStore


FIXTURE = json.loads((Path(__file__).parent / "fixtures/rag_query_admission.json").read_text(encoding="utf-8"))
NAMESPACE = "admission-regression"


@pytest.fixture(autouse=True)
def forbid_network(monkeypatch):
    def denied(*args, **kwargs):
        raise AssertionError("Query admission must not use a Provider or network")
    monkeypatch.setattr(socket, "create_connection", denied)


def chunk(key: str, text: str) -> LexicalChunk:
    return LexicalChunk(key, NAMESPACE, key, "fixture.md", text, 0)


@pytest.mark.parametrize("case", FIXTURE["cases"], ids=lambda case: case["id"])
def test_real_identifier_question_retains_answer_candidate(tmp_path, case):
    store = SqliteLexicalStore(tmp_path / "index.sqlite3")
    store.add_chunks([chunk("answer", case["text"])])
    assert case["anchor"] in case["text"]
    assert [item.chunk_id for item in store.query(NAMESPACE, case["identifier"], 5)] == ["answer"]
    outcome = store.query_with_receipt(NAMESPACE, case["query"], 5)
    assert [item.chunk_id for item in outcome.results] == ["answer"]
    # A matching identifier is not a claim that all requested facts exist.
    assert 0 < outcome.results[0].score < 1


@pytest.mark.parametrize("question", [
    "What is the alpha beta?",
    "Could you tell me what is the alpha beta?",
    "请问数据库备份是什么？",
    "请问数据库备份？",
])
def test_nonsemantic_question_wrapper_does_not_veto_content(tmp_path, question):
    content = "数据库备份" if "数据库" in question else "alpha beta"
    store = SqliteLexicalStore(tmp_path / "index.sqlite3")
    store.add_chunks([chunk("answer", content), chunk("weak", "数据" if "数据库" in question else "alpha")])
    assert [item.chunk_id for item in store.query(NAMESPACE, question, 5)] == ["answer"]


def test_phrase_is_required_but_question_wrapper_is_not(tmp_path):
    store = SqliteLexicalStore(tmp_path / "index.sqlite3")
    store.add_chunks([chunk("exact", "red blue"), chunk("wrong", "blue red"), chunk("gap", "red green blue")])
    assert [item.chunk_id for item in store.query(NAMESPACE, 'What is the "red blue"?', 5)] == ["exact"]


@pytest.mark.parametrize("question", [
    "What is ZX-4813?",
    "What is ZX-4812 and ZX-4813?",
    'What is ZX-4812 and "blue red"?',
    'What is ZX-4812 and "red green blue"?',
])
def test_missing_mandatory_constraints_cannot_be_dropped(tmp_path, question):
    store = SqliteLexicalStore(tmp_path / "index.sqlite3")
    store.add_chunks([chunk("near", "ZX-4812 red blue"), chunk("parts", "ZX 4813 red blue")])
    assert store.query(NAMESPACE, question, 5) == []


@pytest.mark.parametrize("question", ["的", "请问？", "What is the?", "数据库备份恢复", "alpha beta gamma delta epsilon"])
def test_wrapper_or_insufficient_content_cannot_create_evidence(tmp_path, question):
    store = SqliteLexicalStore(tmp_path / "index.sqlite3")
    store.add_chunks([chunk("weak", "数据 alpha"), chunk("unrelated", "other material")])
    assert store.query(NAMESPACE, question, 5) == []


def test_oov_and_semantic_constraints_remain_in_query_plan():
    plan = plan_query("What is the retention not 30 days quasar?")
    for token in ("retention", "not", "30", "days", "quasar"):
        assert token in plan.ordinary_terms
        assert token in plan.confidence_terms
    chinese = plan_query("请问不保留30天是什么？")
    assert "不保" in chinese.ordinary_terms
    assert "30" in chinese.ordinary_terms


def test_unknown_content_is_not_discarded_to_manufacture_confidence(tmp_path):
    store = SqliteLexicalStore(tmp_path / "index.sqlite3")
    store.add_chunks([chunk("near", "alpha beta")])
    response = store.query(NAMESPACE, "alpha beta quasar", 5)
    assert len(response) == 1
    assert 0 < response[0].score < 1


def test_fixture_is_not_qualification_and_excerpt_still_exists():
    root = Path(__file__).parents[2]
    assert FIXTURE["role"] == "regression_guard"
    for case in FIXTURE["cases"]:
        assert case["text"] in (root / case["file"]).read_text(encoding="utf-8")
