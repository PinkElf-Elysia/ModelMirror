import { render, screen } from "@testing-library/react";
import { describe, expect, it } from "vitest";
import RagLexicalReceipt, { lexicalQueryPolicyLabel } from "./RagLexicalReceipt";

describe("RAG lexical query receipt", () => {
  it("labels only the actual recognized policy, never an arbitrary payload", () => {
    expect(lexicalQueryPolicyLabel("minimum_should_match_auto_v1")).toBe("minimum_should_match_auto_v1");
    expect(lexicalQueryPolicyLabel("minimum_should_match_question_v2")).toBe("minimum_should_match_question_v2");
    expect(lexicalQueryPolicyLabel("private-text")).toBe("未知（不可验证）");
  });
  it("shows bounded counts and the saturation caveat without raw identifiers", () => {
    render(<RagLexicalReceipt receipt={{
      contract_version: "sqlite-fts5-lexical-v2",
      query_policy: "minimum_should_match_auto_v1",
      candidate_limit: 40, initial_candidate_count: 40,
      minimum_should_match_count: 3, final_count: 3,
      effective_term_count: 4, required_term_count: 2,
      candidate_pool_saturated: true,
      raw_query: "private-query", identifier: "SECRET-ID-42",
    }} />);
    expect(screen.getByText(/初始候选 40\/40/)).toBeInTheDocument();
    expect(screen.getByText(/至少命中 2\/4/)).toBeInTheDocument();
    expect(screen.getByText(/规则通过 3/)).toBeInTheDocument();
    expect(screen.getByText(/空结果不代表完整语料没有答案/)).toBeInTheDocument();
    expect(screen.queryByText(/private-query|SECRET-ID-42/)).not.toBeInTheDocument();
  });

  it("keeps old receipts readable and rejects malformed counts", () => {
    const { rerender } = render(<RagLexicalReceipt receipt={{ contract_version: "sqlite-fts5-lexical-v1" }} />);
    expect(screen.getByText(/历史全文合同/)).toBeInTheDocument();
    rerender(<RagLexicalReceipt receipt={{ contract_version: "sqlite-fts5-lexical-v2", initial_candidate_count: "private-text" }} />);
    expect(screen.getByText(/全文回执不完整/)).toBeInTheDocument();
    expect(screen.queryByText(/private-text/)).not.toBeInTheDocument();
  });

  it.each(["ordinary_msm", "mandatory_clauses"])("shows actual question-policy admission mode: %s", (mode) => {
    render(<RagLexicalReceipt receipt={{
      contract_version: "sqlite-fts5-lexical-v2",
      query_policy: "minimum_should_match_question_v2",
      candidate_limit: 40, initial_candidate_count: 1,
      minimum_should_match_count: 1, final_count: 1,
      effective_term_count: 2, required_term_count: mode === "ordinary_msm" ? 2 : 0,
      raw_ordinary_term_count: 5, ignored_wrapper_term_count: 3,
      admission_mode: mode, raw_query: "private-query", identifier: "SECRET-ID-42",
    }} />);
    expect(screen.getByText(/minimum_should_match_question_v2/)).toBeInTheDocument();
    expect(screen.getByText(/忽略语法包装 3/)).toBeInTheDocument();
    expect(screen.getByText(mode === "ordinary_msm" ? /普通词至少命中 2\/2/ : /完整 ID\/短语全部必选/)).toBeInTheDocument();
    expect(screen.queryByText(/全文回执不完整|private-query|SECRET-ID-42/)).not.toBeInTheDocument();
  });

  it.each([{ admission_mode: "private-text" }, { ignored_wrapper_term_count: -1 }, { raw_ordinary_term_count: 65 }])("rejects malformed new-policy fields without exposing them", (mutation) => {
    render(<RagLexicalReceipt receipt={{
      contract_version: "sqlite-fts5-lexical-v2",
      query_policy: "minimum_should_match_question_v2",
      candidate_limit: 40, initial_candidate_count: 1,
      minimum_should_match_count: 1, final_count: 1,
      effective_term_count: 2, required_term_count: 2,
      raw_ordinary_term_count: 5, ignored_wrapper_term_count: 3,
      admission_mode: "ordinary_msm", ...mutation,
    }} />);
    expect(screen.getByText(/全文回执不完整/)).toBeInTheDocument();
    expect(screen.queryByText(/private-text/)).not.toBeInTheDocument();
  });
});
