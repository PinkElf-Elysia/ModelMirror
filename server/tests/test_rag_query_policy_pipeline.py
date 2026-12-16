"""Policy identity must survive build/query/evaluation without upgrading history."""
import sqlite3

import pytest

from server.rag.evaluation import _lexical_query_receipt_is_current
from server.rag.lexical_contract import FROZEN_QUERY_POLICY, QUESTION_QUERY_POLICY, lexical_profile, safe_query_receipt
from server.rag.lexical_store import LexicalChunk, SqliteLexicalStore
from server.rag.pipeline_executor import KnowledgePipelineExecutor
from server.rag.rag_service import RagRetrievalContractError, PipelineContentContractError
from server.tests.test_rag_chunking_contract import _service


@pytest.mark.asyncio
async def test_new_fulltext_version_binds_question_policy_and_keeps_native_receipt(tmp_path, monkeypatch):
    service = _service(tmp_path)

    async def forbidden(*args, **kwargs):
        pytest.fail("Local fulltext cannot call embedding or rerank")

    monkeypatch.setattr(service.embedder, "embed_texts", forbidden)
    monkeypatch.setattr(service.reranker, "rerank", forbidden)
    kb = service.create_knowledge_base("query admission")
    doc = await service.upload_document(kb["id"], "example.txt", b"ZX-4812 red blue")
    draft = service.update_pipeline_draft(kb["id"], {}, retrieval_profile={"mode": "fulltext", "top_k": 5, "rerank_enabled": False})
    assert draft["index_contract"]["lexical"]["query_policy"] == QUESTION_QUERY_POLICY
    job = service.create_pipeline_job(kb["id"], draft_version=draft["version"], source_document_ids=[doc["id"]])
    await KnowledgePipelineExecutor(service).run_once()
    done = service.get_pipeline_job(job["job_id"])
    assert done["status"] == "succeeded", done.get("error")
    version = service.get_pipeline_version(done["candidate_version_id"])
    assert version["lexical_index_receipt"]["query_policy"] == QUESTION_QUERY_POLICY
    assert service.pipeline_version_evidence(version["version_id"])["lexical_index_receipt_status"] == "current"
    mismatched = {**version, "lexical_index_receipt": {
        **version["lexical_index_receipt"], "query_policy": FROZEN_QUERY_POLICY,
    }}
    assert service.pipeline_version_payload(mismatched)["content_index_contract"]["status"] == "legacy_read_only"
    question = 'What is the ZX-4812 "red blue"?'
    result = await service.query_pipeline_version(version["version_id"], question, generate_answer=False)
    assert result["sources"]
    receipt = result["retrieval"]["lexical_receipt"]
    assert receipt["query_policy"] == QUESTION_QUERY_POLICY
    assert receipt["admission_mode"] == "mandatory_clauses"
    assert _lexical_query_receipt_is_current(receipt, 5, question)
    assert result["execution_mode"] == "local_non_model"
    assert service.get_active_pipeline_version(kb["id"]) is None
    for field, value in [("required_term_count", 2), ("ignored_wrapper_term_count", 0), ("query_policy", FROZEN_QUERY_POLICY)]:
        tampered = {**receipt, field: value}
        assert not _lexical_query_receipt_is_current(tampered, 5, question)
    with sqlite3.connect(service.lexical_store.path) as db:
        db.execute("UPDATE rag_lexical_namespaces_v2 SET query_policy = ?", (FROZEN_QUERY_POLICY,))
    with pytest.raises(RagRetrievalContractError, match="contract"):
        await service.query_pipeline_version(version["version_id"], question, generate_answer=False)


def test_frozen_v2_namespace_is_read_with_its_policy_not_new_default(tmp_path):
    path = tmp_path / "mixed.sqlite3"
    store = SqliteLexicalStore(path)
    store.add_chunks([LexicalChunk("a", "old", "d", "doc.md", "alpha beta ZX-4812", 0)])
    # A test-owned representation of the unchanged, pre-fix v2 format.
    with sqlite3.connect(path) as db:
        db.execute("UPDATE rag_lexical_namespaces_v2 SET query_policy = ?", (FROZEN_QUERY_POLICY,))
        before = db.execute("SELECT * FROM rag_lexical_namespaces_v2").fetchall()
    old = store.query_with_receipt("old", "What is the ZX-4812?", 5)
    assert old.results == []
    assert old.receipt["query_policy"] == FROZEN_QUERY_POLICY
    assert safe_query_receipt(old.receipt)["query_policy"] == FROZEN_QUERY_POLICY
    assert not _lexical_query_receipt_is_current(old.receipt, 5, "What is the ZX-4812?")
    assert store.query("old", "ZX-4812", 5)
    assert store.index_receipt("old")["query_policy"] == FROZEN_QUERY_POLICY
    with pytest.raises(ValueError, match="rag_lexical_contract_mismatch"):
        store.query_with_receipt("old", "ZX-4812", 5, expected_profile=lexical_profile(query_policy=QUESTION_QUERY_POLICY))
    with pytest.raises(ValueError, match="rag_lexical_contract_mismatch"):
        store.add_chunks([LexicalChunk("b", "old", "d", "doc.md", "alpha beta", 1)])
    with sqlite3.connect(path) as db:
        assert db.execute("SELECT * FROM rag_lexical_namespaces_v2").fetchall() == before
    assert SqliteLexicalStore(path).query_with_receipt("old", "What is the ZX-4812?", 5).receipt == old.receipt


@pytest.mark.asyncio
@pytest.mark.parametrize("was_active", [False, True])
async def test_frozen_pipeline_stays_readable_but_not_newly_buildable_or_promotable(tmp_path, monkeypatch, was_active):
    from server.rag import rag_service as service_module

    service = _service(tmp_path)
    # Simulate an index created under the old default; all other code/contracts
    # are identical. Never relabel a published version or mutate shared state.
    with monkeypatch.context() as old_runtime:
        old_runtime.setattr(service_module, "current_lexical_profile", lambda: lexical_profile(query_policy=FROZEN_QUERY_POLICY))
        kb = service.create_knowledge_base("frozen policy")
        doc = await service.upload_document(kb["id"], "frozen.txt", b"ZX-4812 alpha beta")
        draft = service.update_pipeline_draft(kb["id"], {}, retrieval_profile={"mode": "fulltext", "rerank_enabled": False})
        assert draft["index_contract"]["lexical"]["query_policy"] == FROZEN_QUERY_POLICY
        job = service.create_pipeline_job(kb["id"], draft_version=draft["version"], source_document_ids=[doc["id"]])
        await KnowledgePipelineExecutor(service).run_once()
        done = service.get_pipeline_job(job["job_id"])
        assert done["status"] == "succeeded", done.get("error")
        version_id = done["candidate_version_id"]
        if was_active:
            service.activate_pipeline_version(version_id)
    stored_before = service._read_metadata()["pipeline_versions"][version_id]
    # The raw accessor preserves historical labels. API/list use this read-only
    # projection; history itself must not be rewritten during an upgrade.
    version = service.pipeline_version_payload(service.get_pipeline_version(version_id))
    assert version["content_index_contract"]["lexical_contract_version"] == "sqlite-fts5-lexical-v2"
    assert version["content_index_contract"]["status"] == "legacy_read_only"
    assert service.pipeline_version_evidence(version_id)["lexical_index_receipt_status"] == "legacy_read_only"
    result = await service.query_pipeline_version(version_id, "What is the ZX-4812?", generate_answer=False)
    assert result["sources"] == []
    assert result["retrieval"]["lexical_receipt"]["query_policy"] == FROZEN_QUERY_POLICY
    assert (await service.query_pipeline_version(version_id, "ZX-4812", generate_answer=False))["sources"]
    assert service._read_metadata()["pipeline_versions"][version_id] == stored_before
    with pytest.raises(PipelineContentContractError):
        service.create_pipeline_job(kb["id"], draft_version=draft["version"], source_document_ids=[doc["id"]])
    with pytest.raises(PipelineContentContractError):
        service.activate_pipeline_version(version_id, promotion=True)
    if was_active:
        assert service.activate_pipeline_version(version_id)["status"] == "active"
    else:
        with pytest.raises(PipelineContentContractError):
            service.activate_pipeline_version(version_id)
