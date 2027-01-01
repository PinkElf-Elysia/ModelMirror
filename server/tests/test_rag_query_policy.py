"""Versioned query policy tests independent of index/default wiring."""
import pytest
from dataclasses import replace

from server.rag.lexical_contract import (
    FROZEN_QUERY_POLICY, QUESTION_QUERY_POLICY, lexical_profile, plan_query, tokenize_for_search_v2,
)
from server.rag.lexical_store import LexicalChunk, SqliteLexicalStore


@pytest.mark.parametrize("query", [
    "What is the default row limit and hard maximum for data_table_query?",
    "Which page component is mapped to /rag/:kbId/evaluation?",
    "Is workflow-native the default workflow editor or the experimental entry?",
    'What is the "red blue"?',
])
def test_new_policy_preserves_confidence_and_all_mandatory_clauses(query):
    old = plan_query(query, query_policy=FROZEN_QUERY_POLICY)
    new = plan_query(query, query_policy=QUESTION_QUERY_POLICY)
    assert new.confidence_terms == old.confidence_terms
    assert new.identifier_count == old.identifier_count
    assert new.phrase_count == old.phrase_count
    assert new.required_term_count == 0
    assert new.admission_mode == "mandatory_clauses"
    assert old.required_term_count > 0
    assert " OR " not in new.expression


@pytest.mark.parametrize("query,expected", [
    ("What is the alpha beta?", ("alpha", "beta")),
    ("Could you tell me what is the alpha beta?", ("alpha", "beta")),
    ("请问数据库备份是什么？", ("数据", "据库", "库备", "备份")),
    ("请问数据库备份？", ("数据", "据库", "库备", "备份")),
])
def test_new_wrapper_terms_are_bounded_and_confidence_stays_original(query, expected):
    old = plan_query(query, query_policy=FROZEN_QUERY_POLICY)
    new = plan_query(query, query_policy=QUESTION_QUERY_POLICY)
    assert new.ordinary_terms == expected
    assert new.required_term_count == 2
    assert new.confidence_terms == old.confidence_terms
    assert new.raw_ordinary_term_count == len(old.ordinary_terms)
    assert new.ignored_wrapper_term_count == len(set(old.ordinary_terms).difference(expected))


@pytest.mark.parametrize("query", [
    "alpha beta quasar", "retention not 30 days", "查询不保留30天",
    '"What is the alpha beta"', '"请问数据库是什么"', "owner of the account",
])
def test_policy_does_not_erase_interior_semantics_or_quoted_text(query):
    old = plan_query(query, query_policy=FROZEN_QUERY_POLICY)
    new = plan_query(query, query_policy=QUESTION_QUERY_POLICY)
    assert new.ordinary_terms == old.ordinary_terms
    assert new.confidence_terms == old.confidence_terms
    assert new.ignored_wrapper_term_count == 0


def test_unknown_policy_is_not_treated_as_current():
    with pytest.raises(ValueError, match="rag_lexical_contract_mismatch"):
        plan_query("alpha beta", query_policy="invented")


def test_tokenizer_is_unchanged_and_new_default_is_explicit_in_m2():
    assert tokenize_for_search_v2("Ａlpha 数据库 alpha") == "alpha 数据 据库 alpha"
    question = "What is the alpha beta?"
    assert plan_query(question) == plan_query(question, query_policy=QUESTION_QUERY_POLICY)


@pytest.mark.parametrize("query", [
    "What is the alpha beta?", 'What is ZX-4812 and "red blue"?',
    "请问数据库备份是什么？", "alpha beta unknown",
])
def test_policy_does_not_change_index_tokens_or_absolute_confidence(tmp_path, query):
    store = SqliteLexicalStore(tmp_path / "policies.sqlite3")
    originals = [
        LexicalChunk("exact", "unused", "d", "sample.md", query + " alpha beta red blue ZX-4812 数据库备份", 0),
        LexicalChunk("near", "unused", "d2", "near.md", "alpha beta red blue ZX-4812 数据库备份", 0),
        LexicalChunk("noise", "unused", "d3", "noise.md", "unrelated materials", 0),
    ]
    outcomes = []
    digests = []
    for policy in (FROZEN_QUERY_POLICY, QUESTION_QUERY_POLICY):
        store.add_chunks([replace(chunk, namespace=policy) for chunk in originals], profile=lexical_profile(query_policy=policy))
        outcomes.append({item.chunk_id: item.score for item in store.query(policy, query, 5)})
        digests.append(store.index_receipt(policy)["indexed_tokens_hash"])
    assert digests[0] == digests[1]
    common = outcomes[0].keys() & outcomes[1].keys()
    assert common
    assert all(outcomes[0][key] == outcomes[1][key] for key in common)


@pytest.mark.parametrize("query", ['What is the "red blue', "What is the " + "alpha " * 65])
def test_wrapper_cannot_bypass_syntax_or_original_query_budget(query):
    old = plan_query(query, query_policy=FROZEN_QUERY_POLICY)
    new = plan_query(query, query_policy=QUESTION_QUERY_POLICY)
    assert old.rejection_reason == new.rejection_reason
    assert new.rejection_reason in {"query_syntax_invalid", "query_budget_exceeded"}
    assert not new.expression
