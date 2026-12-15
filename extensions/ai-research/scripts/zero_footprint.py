from __future__ import annotations

import argparse
import hashlib
import json
import os
import re
import subprocess
import sys
import tempfile
from pathlib import Path


MODULE_ROOT = Path(__file__).resolve().parent.parent
RUNTIME_ROOT = MODULE_ROOT / "runtime"
MAX_EVIDENCE_BYTES = 2 * 1024 * 1024  # acceptance_manifest.safe_runtime_file
REPO_ROOT = MODULE_ROOT.parents[1]
MODULE_PREFIX = "extensions/ai-research/"
COMMIT_RE = re.compile(r"^[0-9a-f]{40}$")
TRUST_FILES = (
    "extensions/ai-research/source-lock.json",
    "extensions/ai-research/module-boundary.json",
)


class BaselineFailure(RuntimeError):
    pass


def sha256(path: Path) -> str:
    return hashlib.sha256(path.read_bytes()).hexdigest()


def sha256_bytes(value: bytes) -> str:
    return hashlib.sha256(value).hexdigest()


def run(*args: str, check: bool = True) -> subprocess.CompletedProcess[str]:
    return subprocess.run(
        list(args),
        cwd=REPO_ROOT,
        check=check,
        capture_output=True,
        text=True,
        encoding="utf-8",
    )


def command(*args: str) -> str:
    return run(*args).stdout


def git_paths(*args: str) -> set[str]:
    result = subprocess.run(
        ["git", *args],
        cwd=REPO_ROOT,
        check=True,
        capture_output=True,
    )
    try:
        paths = {item.decode("utf-8") for item in result.stdout.split(b"\0") if item}
    except UnicodeDecodeError as exc:
        raise BaselineFailure("Git paths are not valid UTF-8") from exc
    if any("\\" in path for path in paths):
        raise BaselineFailure("Git paths contain an unsafe backslash")
    return paths


def git_blob(commit: str, relative: str) -> bytes:
    result = subprocess.run(
        ["git", "show", f"{commit}:{relative}"],
        cwd=REPO_ROOT,
        check=True,
        capture_output=True,
    )
    return result.stdout


def client_dist(
    root: Path, *, inventory: list[dict[str, object]] | None = None
) -> dict[str, object]:
    if not root.is_dir() or root.is_symlink() or root.is_junction():
        raise BaselineFailure(f"client dist is missing: {root}")
    entries = list(root.iterdir())
    if len(entries) == 1 and entries[0].name == "dist" and entries[0].is_dir():
        root = entries[0]
        if root.is_symlink() or root.is_junction():
            raise BaselineFailure("linked client dist")
    files: list[tuple[bytes, str, Path]] = []
    canonical_paths: set[str] = set()
    for path in root.rglob("*"):
        if path.is_symlink() or path.is_junction():
            raise BaselineFailure("linked client dist entry")
        if not path.is_file():
            continue
        relative = path.relative_to(root).as_posix()
        if relative in canonical_paths:
            raise BaselineFailure(f"duplicate canonical client dist path: {relative}")
        canonical_paths.add(relative)
        files.append((relative.encode("utf-8"), relative, path))
    if not files:
        raise BaselineFailure("empty client dist")
    files.sort(key=lambda item: item[0])
    aggregate = hashlib.sha256()
    total_bytes = 0
    for encoded, relative, path in files:
        digest = sha256(path)
        size = path.stat().st_size
        aggregate.update(encoded + b"\0" + digest.encode("ascii") + b"\n")
        total_bytes += size
        if inventory is not None:
            inventory.append({"path": relative, "sizeBytes": size, "sha256": digest})
    return {
        "fileCount": len(files),
        "totalBytes": total_bytes,
        "aggregateSha256": aggregate.hexdigest(),
    }


def resolve_commit(reference: str) -> str:
    if not reference.strip() or set(reference.strip()) == {"0"}:
        raise BaselineFailure("Git comparison base is missing or all-zero")
    result = run("git", "rev-parse", "--verify", f"{reference}^{{commit}}", check=False)
    commit = result.stdout.strip().lower()
    if result.returncode != 0 or not COMMIT_RE.fullmatch(commit):
        raise BaselineFailure(f"Git commit cannot be resolved: {reference}")
    return commit


def require_ancestor(ancestor: str, descendant: str, message: str) -> None:
    result = run("git", "merge-base", "--is-ancestor", ancestor, descendant, check=False)
    if result.returncode != 0:
        raise BaselineFailure(message)


def validate_lineage(locked_reference: str, requested_base: str) -> tuple[str, str, str]:
    locked_commit = resolve_commit(locked_reference)
    base_commit = resolve_commit(requested_base)
    head_commit = resolve_commit("HEAD")
    require_ancestor(
        locked_commit,
        base_commit,
        f"requested base {base_commit} diverged from locked source {locked_commit}",
    )
    require_ancestor(
        base_commit,
        head_commit,
        f"requested base {base_commit} is not an ancestor of HEAD {head_commit}",
    )
    return locked_commit, base_commit, head_commit


def load_trusted_configuration(
    base_commit: str,
) -> tuple[dict[str, object], dict[str, object]]:
    try:
        source_lock = json.loads(git_blob(base_commit, TRUST_FILES[0]).decode("utf-8"))
        boundary = json.loads(git_blob(base_commit, TRUST_FILES[1]).decode("utf-8"))
    except (UnicodeDecodeError, subprocess.CalledProcessError, json.JSONDecodeError) as exc:
        raise BaselineFailure("trusted configuration cannot be loaded from caller base") from exc
    if not isinstance(source_lock, dict) or not isinstance(boundary, dict):
        raise BaselineFailure("trusted configuration in caller base must be JSON objects")
    return source_lock, boundary


def validate_trust_files_unchanged(base_commit: str, head_commit: str) -> None:
    for relative in TRUST_FILES:
        try:
            trusted = git_blob(base_commit, relative)
            candidate = git_blob(head_commit, relative)
            workspace = (REPO_ROOT / relative).read_bytes()
        except (OSError, subprocess.CalledProcessError) as exc:
            raise BaselineFailure(f"trusted configuration is missing: {relative}") from exc
        if candidate != trusted or workspace != trusted:
            raise BaselineFailure(f"trusted configuration changed in current batch: {relative}")


def changed_paths(base_commit: str, head_commit: str) -> set[str]:
    return git_paths(
        "diff",
        "--name-only",
        "-z",
        "--no-renames",
        "--diff-filter=ACDMRTUXB",
        base_commit,
        head_commit,
        "--",
    )


def validate_current_scope(
    base_commit: str,
    head_commit: str,
    boundary: dict[str, object],
) -> list[str]:
    allowed_parent_value = boundary.get("allowedParentFiles")
    if not isinstance(allowed_parent_value, list) or not all(
        isinstance(path, str) and path for path in allowed_parent_value
    ):
        raise BaselineFailure("trusted module boundary has invalid allowedParentFiles")
    if any("\\" in path for path in allowed_parent_value):
        raise BaselineFailure("trusted allowedParentFiles contains an unsafe backslash")
    allowed_parent = set(allowed_parent_value)
    changed = changed_paths(base_commit, head_commit)
    forbidden = sorted(
        path
        for path in changed
        if not path.startswith(MODULE_PREFIX) and path not in allowed_parent
    )
    if forbidden:
        raise BaselineFailure(f"forbidden current-batch paths changed: {forbidden}")
    return sorted(changed)


def validate_locked_source(
    source_lock: dict[str, object],
    locked_commit: str,
    source_client_dist: dict[str, object],
) -> None:
    baseline = source_lock.get("coreBaseline")
    if not isinstance(baseline, dict):
        raise BaselineFailure("source-lock coreBaseline evidence is missing or invalid")
    gate = baseline.get("clientDistGate")
    if not isinstance(gate, dict) or gate.get("baseCommit") != locked_commit:
        raise BaselineFailure("locked client proof commit drifted from source-lock provenance")

    tracked_files = baseline.get("trackedFiles")
    if not isinstance(tracked_files, dict) or not tracked_files:
        raise BaselineFailure("source-lock core tracked file evidence is missing")
    for relative, expected in tracked_files.items():
        actual = sha256_bytes(git_blob(locked_commit, str(relative)))
        if actual != expected:
            raise BaselineFailure(f"locked source hash drifted: {relative}")

    expected_client_dist = baseline.get("clientDistReference")
    if source_client_dist != expected_client_dist:
        raise BaselineFailure(
            "locked source client proof drifted: "
            f"expected={json.dumps(expected_client_dist, sort_keys=True)} "
            f"actual={json.dumps(source_client_dist, sort_keys=True)}"
        )


def validate_protected_batch_files(
    source_lock: dict[str, object], base_commit: str, head_commit: str
) -> None:
    baseline = source_lock.get("coreBaseline")
    if not isinstance(baseline, dict):
        raise BaselineFailure("source-lock coreBaseline evidence is missing or invalid")
    protected = baseline.get("trackedFiles")
    if not isinstance(protected, dict) or not protected:
        raise BaselineFailure("source-lock protected core file list is missing")
    for relative in protected:
        before = git_blob(base_commit, str(relative))
        after = git_blob(head_commit, str(relative))
        if before != after:
            raise BaselineFailure(f"protected core file changed in current batch: {relative}")


def render_current_compose() -> tuple[list[str], list[str]]:
    compose_config = json.loads(command("docker", "compose", "config", "--format", "json"))
    if not isinstance(compose_config, dict):
        raise BaselineFailure("current Compose rendering must be a JSON object")
    services = sorted((compose_config.get("services") or {}).keys())
    volumes = sorted((compose_config.get("volumes") or {}).keys())
    if not services:
        raise BaselineFailure("current Compose configuration has no services")
    return services, volumes


def validate_current_compose(
    source_lock: dict[str, object], services: list[str], volumes: list[str]
) -> None:
    baseline = source_lock.get("coreBaseline")
    if not isinstance(baseline, dict):
        raise BaselineFailure("source-lock coreBaseline evidence is missing or invalid")
    expected_services = baseline.get("defaultServices")
    expected_volumes = baseline.get("defaultVolumes")
    if not isinstance(expected_services, list) or not all(
        isinstance(item, str) and item for item in expected_services
    ):
        raise BaselineFailure("locked default Compose services are missing or invalid")
    if not isinstance(expected_volumes, list) or not all(
        isinstance(item, str) and item for item in expected_volumes
    ):
        raise BaselineFailure("locked default Compose volumes are missing or invalid")
    if services != sorted(expected_services):
        raise BaselineFailure(
            "default Compose service set changed: "
            f"expected={sorted(expected_services)} actual={services}"
        )
    if volumes != sorted(expected_volumes):
        raise BaselineFailure(
            "default Compose volume set changed: "
            f"expected={sorted(expected_volumes)} actual={volumes}"
        )


def validate_current_client_proof(
    baseline_client_dist: dict[str, object], current_client_dist: dict[str, object]
) -> None:
    if baseline_client_dist != current_client_dist:
        raise BaselineFailure(
            "root client changed in current batch: "
            f"base={json.dumps(baseline_client_dist, sort_keys=True)} "
            f"head={json.dumps(current_client_dist, sort_keys=True)}"
        )


def verify(args: argparse.Namespace, receipt: dict[str, object]) -> None:
    receipt["stage"] = "git_identity"
    base_commit = resolve_commit(args.base)
    head_commit = resolve_commit("HEAD")
    receipt.update(baseCommit=base_commit, headCommit=head_commit, stage="trusted_configuration")
    source_lock, boundary = load_trusted_configuration(base_commit)
    validate_trust_files_unchanged(base_commit, head_commit)
    locked_reference = source_lock.get("modelMirrorBaseCommit")
    if not isinstance(locked_reference, str) or not COMMIT_RE.fullmatch(
        locked_reference.lower()
    ):
        raise BaselineFailure("source-lock modelMirrorBaseCommit is missing or invalid")
    if boundary.get("baseCommit") != locked_reference:
        raise BaselineFailure("module boundary and source lock disagree on locked source commit")

    receipt["stage"] = "lineage"
    locked_commit, lineage_base, lineage_head = validate_lineage(
        str(locked_reference), args.base
    )
    if lineage_base != base_commit or lineage_head != head_commit:
        raise BaselineFailure("resolved Git identities changed during zero-footprint validation")
    receipt["lockedSourceCommit"] = locked_commit
    inventories: dict[str, list[dict[str, object]]] = {}
    if args.output is not None:
        receipt["clientFiles"] = inventories

    def collect(name: str, root: Path) -> dict[str, object]:
        receipt["stage"] = name
        inventory = inventories.setdefault(name, []) if args.output is not None else None
        proof = client_dist(root, inventory=inventory)
        receipt[name] = proof
        return proof

    source_client_dist = collect("sourceClientDist", args.source_client_dist)
    baseline_client_dist = collect("baselineClientDist", args.baseline_client_dist)
    current_client_dist = collect("clientDist", args.client_dist)

    receipt["stage"] = "locked_source"
    validate_locked_source(source_lock, locked_commit, source_client_dist)
    receipt["stage"] = "current_scope"
    current_paths = validate_current_scope(base_commit, head_commit, boundary)
    validate_protected_batch_files(source_lock, base_commit, head_commit)
    receipt["stage"] = "current_client_proof"
    validate_current_client_proof(baseline_client_dist, current_client_dist)

    receipt["stage"] = "compose_render"
    services, volumes = render_current_compose()
    receipt.update(
        stage="compose_compare", currentComposeServices=services, currentComposeVolumes=volumes,
    )
    validate_current_compose(source_lock, services, volumes)
    receipt.update(
        status="passed", stage="complete", currentBatchPaths=current_paths,
        currentComposeServiceCount=len(services), currentComposeVolumeCount=len(volumes),
    )


def write_diagnostic(path: Path, receipt: dict[str, object]) -> None:
    target = path.absolute()
    if ".." in path.parts or not target.parent.is_relative_to(RUNTIME_ROOT):
        raise BaselineFailure("diagnostic output must be under runtime/")
    current = target
    while True:
        if current.is_symlink() or current.is_junction():
            raise BaselineFailure("linked diagnostic path")
        if current == RUNTIME_ROOT:
            break
        current = current.parent
    target.parent.mkdir(parents=True, exist_ok=True)
    encoded = (json.dumps(receipt, sort_keys=True) + "\n").encode("utf-8")
    oversized = len(encoded) > MAX_EVIDENCE_BYTES
    if oversized:
        # A rejected report must still be readable and must never qualify for Full.
        failure = {
            key: receipt[key] for key in (
                "diagnosticSchemaVersion", "baseCommit", "headCommit", "lockedSourceCommit",
                "sourceClientDist", "baselineClientDist", "clientDist", "stage", "errorType",
            ) if key in receipt
        }
        failure.update(status="failed", evidenceLimitExceeded=True, originalBytes=len(encoded))
        if receipt["status"] == "passed":
            failure.update(stage="diagnostic_size", errorType="BaselineFailure")
        encoded = (json.dumps(failure, sort_keys=True) + "\n").encode("utf-8")
    # The link creates the destination only if absent. Never truncate older evidence.
    handle = tempfile.NamedTemporaryFile(dir=target.parent, delete=False)
    temporary = Path(handle.name)
    try:
        with handle:
            handle.write(encoded)
            handle.flush()
            os.fsync(handle.fileno())
        os.link(temporary, target)
    finally:
        temporary.unlink(missing_ok=True)
    if oversized:
        raise BaselineFailure("diagnostic exceeds the evidence limit")


def main(argv: list[str] | None = None) -> int:
    parser = argparse.ArgumentParser()
    parser.add_argument("--source-client-dist", type=Path, required=True)
    parser.add_argument("--baseline-client-dist", type=Path, required=True)
    parser.add_argument("--client-dist", type=Path, required=True)
    parser.add_argument("--base", required=True)
    parser.add_argument("--output", type=Path)
    args = parser.parse_args(argv)
    receipt: dict[str, object] = {"diagnosticSchemaVersion": 1, "status": "failed"}
    try:
        verify(args, receipt)
    except (Exception, KeyboardInterrupt) as exc:
        # Do not expose paths, subprocess output, or raw exception messages.
        receipt.update(status="failed", errorType=type(exc).__name__)
        if args.output is not None:
            try:
                write_diagnostic(args.output, receipt)
            except (OSError, BaselineFailure) as publication:
                print(f"diagnostic publication failed: {type(publication).__name__}", file=sys.stderr)
        raise
    if args.output is not None:
        write_diagnostic(args.output, receipt)
        # Preserve the small stdout summary used by CLI callers and CI logs.
        receipt.pop("clientFiles", None)
    else:
        del receipt["stage"], receipt["diagnosticSchemaVersion"]
    print(json.dumps(receipt, sort_keys=True))
    return 0


if __name__ == "__main__":
    try:
        raise SystemExit(main())
    except (Exception, KeyboardInterrupt) as exc:
        print(f"zero-footprint validation failed: {type(exc).__name__}", file=sys.stderr)
        raise SystemExit(1)
