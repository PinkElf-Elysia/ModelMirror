"""Passive, bounded projection of existing validators, never another graph analyzer."""

from copy import deepcopy
import hashlib
import json
import re
from typing import Any

from .control_flow import CONTROL_PROOF_CHECKS


MAX_FACTS = 64
MAX_COUNTEREXAMPLES = 16
_TOKEN = re.compile(r"^[A-Za-z_][A-Za-z0-9_-]{0,63}$")
_PRIVATE = re.compile(r"(?:^sk[-_]|^gh[pousr]_|secret|password|credential|token|api[-_]?key)", re.I)
_OUTCOMES = {"success", "error", "matched", "unmatched", "default", *(f"case_{i}" for i in range(1, 9))}
_PLAN_CODES = {"TASK_DEPENDENCY_UNKNOWN", "TASK_DEPENDENCY_SELF", "TASK_DEPENDENCY_GRAPH_INVALID", "TASK_TERMINAL_COUNT_INVALID"}
_CHECKS = (
    "task_topology", "agent_limit", "task_coverage", "dependency_reachability",
    "final_sources", "middleware_targets", *(f"control.{name}" for name in CONTROL_PROOF_CHECKS),
    "task_requirements_per_path",
)


def _ref(value: Any) -> str | None:
    return value if isinstance(value, str) and _TOKEN.fullmatch(value) and not _PRIVATE.search(value) else None


def _refs(values) -> list[str]:
    return sorted({value for value in values if _ref(value)})[:MAX_FACTS]


def _checksum(value: Any) -> str:
    return hashlib.sha256(json.dumps(value, sort_keys=True, ensure_ascii=True, separators=(",", ":")).encode()).hexdigest()


class PlanningConsistency:
    """Only accepts structural facts already established by the existing gates."""

    def __init__(self) -> None:
        self._checks: dict[str, dict[str, Any]] = {}
        self._node_tasks: dict[str, list[str]] = {}
        self._nodes: dict[str, Any] | None = None
        self._counterexamples: list[dict[str, Any]] = []
        self._counterexample_count = 0

    def _record(self, name: str, status: str, **facts: Any) -> None:
        self._checks[name] = {"id": name, "status": status, **facts}

    def bind_plan(self, facts: dict[str, Any]) -> None:
        dependencies = [
            {"task_id": _ref(item["task_id"]), "depends_on": _refs(item["depends_on"])}
            for item in facts["dependencies"][:MAX_FACTS]
        ]
        self._record(
            "task_topology", "failed" if facts["issue_codes"] else "passed",
            task_count=facts["task_count"], terminal_task_count=facts["terminal_task_count"],
            terminal_task_ids=_refs(facts["terminal_task_ids"]), dependencies=dependencies,
            issue_codes=sorted(set(facts["issue_codes"]) & _PLAN_CODES),
            omitted_unknown_dependency_count=facts["omitted_unknown_dependency_count"],
            structure_checksum=_checksum(facts),
        )

    def bind_nodes(self, nodes, limit: int, *, basis: str) -> None:
        self._node_tasks = {node.ref: _refs(node.task_ids) for node in nodes[:MAX_FACTS] if _ref(node.ref)}
        self._nodes = {
            "basis": basis, "node_count": len(nodes),
            "bindings": [{"node_ref": ref, "task_ids": tasks} for ref, tasks in sorted(self._node_tasks.items())],
            "omitted_node_count": len(nodes) - len(self._node_tasks),
        }
        count = sum(node.kind == "workflow_agent" for node in nodes)
        self._record("agent_limit", "failed" if count > limit else "passed", observed_count=count, limit=limit, basis=basis)

    def bind_coverage(self, task_nodes, missing: list[str]) -> None:
        self._record(
            "task_coverage", "failed" if missing else "passed", missing_task_ids=_refs(missing),
            bindings=[{"task_id": _ref(task), "node_refs": _refs(node.ref for node in nodes)}
                      for task, nodes in sorted(task_nodes.items())[:MAX_FACTS]],
        )

    def bind_dependencies(self, relationships: list[dict[str, Any]], *, graph_valid: bool) -> None:
        structure = self._checks.get("control.structure")
        if not graph_valid or (structure is not None and structure["status"] != "passed"):
            self._record("dependency_reachability", "blocked", blocked_by="control_structure")
            return
        self._record(
            "dependency_reachability", "failed" if any(not item["represented"] for item in relationships) else "passed",
            proof_scope="existential_control_ancestry_only",
            relationships=[{"task_id": _ref(item["task_id"]), "dependency_id": _ref(item["dependency_id"]),
                            "represented": item["represented"]} for item in relationships[:MAX_FACTS]],
            omitted_relationship_count=max(0, len(relationships) - MAX_FACTS),
        )

    def bind_targets(self, check: str, refs: list[str], invalid: list[str]) -> None:
        self._record(check, "failed" if invalid else "passed", node_refs=_refs(refs), invalid_node_refs=_refs(invalid))

    def bind_task_semantics(self, proof: dict[str, Any] | None) -> None:
        self._checks.pop("task_requirements_per_path", None)
        if proof is not None:
            self._checks["task_requirements_per_path"] = {"id": "task_requirements_per_path", **deepcopy(proof)}

    def bind_control(self, checks: list[dict[str, Any]], issues) -> None:
        self._checks.pop("task_requirements_per_path", None)
        for name in CONTROL_PROOF_CHECKS:
            self._checks.pop(f"control.{name}", None)
        for item in checks:
            self._record(f"control.{item['id']}", item["status"], blocked_by=item.get("blocked_by"))
        statuses = {item["id"]: item["status"] for item in checks}
        domains_proven = all(statuses.get(name) == "passed" for name in ("structure", "predicate_domains"))
        self._counterexamples = []
        relevant = [item for item in issues if item.get("code") in {"DATA_PATH_NOT_GUARANTEED", "CONTROL_TERMINAL_COUNT"}]
        self._counterexample_count = len(relevant)
        for item in relevant[:MAX_COUNTEREXAMPLES]:
            witness = item.get("counterexample") or {}
            refs = _refs([item.get("node_ref"), item.get("source_ref"), *item.get("node_refs", [])])
            projected = {
                "code": item["code"], "node_ref": _ref(item.get("node_ref")),
                "source_ref": _ref(item.get("source_ref")), "node_refs": refs,
                "task_ids": self._node_tasks.get(item.get("node_ref"), []),
                "involved_task_ids": _refs(task for ref in refs for task in self._node_tasks.get(ref, [])),
                "evidence": "proven_counterexample" if domains_proven and statuses.get(
                    "data_availability" if item["code"] == "DATA_PATH_NOT_GUARANTEED" else "terminal_coverage"
                ) == "failed" else "blocked",
                "issue_checksum": _checksum(item),
                "counterexample": {
                    "choices": {ref: outcome for ref, outcome in sorted(witness.get("choices", {}).items())[:MAX_FACTS]
                                if ref in self._node_tasks and outcome in _OUTCOMES},
                    **{key: witness[key] for key in ("source_reached", "target_reached", "source_value_available")
                       if isinstance(witness.get(key), bool)},
                    **{key: _refs(witness[key]) for key in ("success_sources", "error_sources", "reached_roots") if key in witness},
                },
            }
            for key in ("target_scenario_count", "violating_scenario_count"):
                if isinstance(item.get(key), int):
                    projected[key] = item[key]
            if isinstance(item.get("input_index"), int) and 0 <= item["input_index"] < MAX_FACTS:
                projected["input_index"] = item["input_index"]
            self._counterexamples.append(projected)

    def as_dict(self, *, blocked_by: str | None = None) -> dict[str, Any]:
        checks = [self._checks.get(name, {"id": name, "status": "blocked", "blocked_by": blocked_by or "not_executed"})
                  for name in _CHECKS]
        # Control/data reachability is not a proof of each business responsibility.
        if "task_requirements_per_path" not in self._checks:
            checks[-1] = {"id": "task_requirements_per_path", "status": "blocked", "blocked_by": "semantic_contract_not_available"}
        result = {
            "version": 1, "authority": "diagnostic_only", "checks": checks,
            "interpretation": "blocked 表示未执行或当前契约无法证明，不等于候选有错；诊断不授权修改任务、业务条件或资源。",
            "path_counterexamples": self._counterexamples,
            "omitted_counterexample_count": max(0, self._counterexample_count - len(self._counterexamples)),
            "not_evaluated": ["provider_route", "user_intent"],
        }
        if self._nodes is not None:
            result["nodes"] = self._nodes
        return deepcopy(result)
