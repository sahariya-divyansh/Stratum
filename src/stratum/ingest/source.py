"""Resolve a repository source and enumerate the files worth indexing."""

from __future__ import annotations

import hashlib
import os
import re
import subprocess
from dataclasses import dataclass
from pathlib import Path
from typing import Any

import pathspec

from stratum.ingest.languages import language_for_path

_GIT_URL = re.compile(r"^(https?://|git@|ssh://|git://|file://)|\.git$")
_ALWAYS_SKIP_DIRS = frozenset({".git", ".hg", ".svn", ".stratum"})
_BINARY_SNIFF_BYTES = 8192


@dataclass(frozen=True)
class SourceInfo:
    root: Path
    origin: str
    commit_sha: str | None


@dataclass(frozen=True)
class SourceFile:
    path: str
    abs_path: Path
    language: str | None
    content_hash: str
    size: int


class SourceError(RuntimeError):
    pass


def is_git_url(source: str) -> bool:
    return bool(_GIT_URL.search(source)) and not Path(source).exists()


def _run_git(args: list[str], cwd: Path | None = None) -> str:
    try:
        result = subprocess.run(
            ["git", *args], cwd=cwd, check=True, capture_output=True, text=True, timeout=600
        )
    except FileNotFoundError as exc:
        raise SourceError("git executable not found") from exc
    except subprocess.CalledProcessError as exc:
        raise SourceError(f"git {' '.join(args)} failed: {exc.stderr.strip()}") from exc
    return result.stdout.strip()


def head_commit(root: Path) -> str | None:
    if not (root / ".git").exists():
        return None
    try:
        return _run_git(["rev-parse", "HEAD"], cwd=root)
    except SourceError:
        return None


def changed_paths_between(root: Path, old_sha: str, new_sha: str) -> set[str] | None:
    """Paths changed between two commits, or ``None`` if the diff cannot be computed.

    Shallow clones often lack the old commit; callers then fall back to content hashes.
    """
    try:
        out = _run_git(["diff", "--name-only", old_sha, new_sha], cwd=root)
    except SourceError:
        return None
    return {line for line in out.splitlines() if line}


def resolve_source(source: str, cache_dir: Path, ref: str | None = None) -> SourceInfo:
    """Return a local checkout for ``source``, shallow-cloning git URLs into ``cache_dir``."""
    if not is_git_url(source):
        root = Path(source).expanduser().resolve()
        if not root.is_dir():
            raise SourceError(f"not a directory: {source}")
        return SourceInfo(root=root, origin=str(root), commit_sha=head_commit(root))

    name = re.sub(r"[^A-Za-z0-9_.-]+", "_", source.rstrip("/").removesuffix(".git"))[-80:]
    target = cache_dir / name
    cache_dir.mkdir(parents=True, exist_ok=True)
    if not (target / ".git").exists():
        _run_git(["init", "--quiet", str(target)])
        _run_git(["remote", "add", "origin", source], cwd=target)
    _run_git(["fetch", "--quiet", "--depth", "1", "origin", ref or "HEAD"], cwd=target)
    _run_git(["checkout", "--quiet", "--force", "FETCH_HEAD"], cwd=target)
    return SourceInfo(root=target, origin=source, commit_sha=head_commit(target))


def _looks_binary(path: Path) -> bool:
    with path.open("rb") as fh:
        return b"\x00" in fh.read(_BINARY_SNIFF_BYTES)


def _gitignore_spec(directory: Path, root: Path) -> pathspec.PathSpec[Any] | None:
    ignore_file = directory / ".gitignore"
    if not ignore_file.is_file():
        return None
    prefix = directory.relative_to(root).as_posix()
    lines: list[str] = []
    for raw in ignore_file.read_text(encoding="utf-8", errors="replace").splitlines():
        line = raw.strip()
        if not line or line.startswith("#"):
            continue
        negate = line.startswith("!")
        pattern = line[1:] if negate else line
        if prefix != ".":
            # Re-root a nested .gitignore's patterns at its own directory.
            anchored = pattern.startswith("/") or "/" in pattern.rstrip("/")
            pattern = pattern.lstrip("/")
            pattern = f"/{prefix}/{pattern}" if anchored else f"/{prefix}/**/{pattern}"
        lines.append(("!" if negate else "") + pattern)
    return pathspec.GitIgnoreSpec.from_lines(lines)


def iter_source_files(
    root: Path,
    include: list[str],
    exclude: list[str],
    max_file_bytes: int,
    text_extensions: list[str],
) -> list[SourceFile]:
    """Walk ``root`` honouring nested ``.gitignore`` files and include/exclude globs.

    Files are returned sorted by path so indexing is deterministic.
    """
    include_spec = pathspec.GitIgnoreSpec.from_lines(include) if include else None
    exclude_spec = pathspec.GitIgnoreSpec.from_lines(exclude)
    ignore_specs: list[pathspec.PathSpec[Any]] = []
    results: list[SourceFile] = []
    text_exts = {ext.lower() for ext in text_extensions}

    def ignored(rel: str, is_dir: bool) -> bool:
        probe = f"{rel}/" if is_dir else rel
        if exclude_spec.match_file(probe) or (is_dir and exclude_spec.match_file(f"{rel}/x")):
            return True
        return any(spec.match_file(probe) for spec in ignore_specs)

    for dirpath, dirnames, filenames in os.walk(root):
        current = Path(dirpath)
        spec = _gitignore_spec(current, root)
        if spec is not None:
            ignore_specs.append(spec)
        kept_dirs = []
        for d in sorted(dirnames):
            rel_dir = (current / d).relative_to(root).as_posix()
            if d in _ALWAYS_SKIP_DIRS or ignored(rel_dir, is_dir=True):
                continue
            kept_dirs.append(d)
        dirnames[:] = kept_dirs

        for fname in sorted(filenames):
            abs_path = current / fname
            rel = abs_path.relative_to(root).as_posix()
            if abs_path.is_symlink() or not abs_path.is_file():
                continue
            if include_spec is not None and not include_spec.match_file(rel):
                continue
            if ignored(rel, is_dir=False):
                continue
            language = language_for_path(rel)
            if language is None and abs_path.suffix.lower() not in text_exts:
                continue
            size = abs_path.stat().st_size
            if size == 0 or size > max_file_bytes or _looks_binary(abs_path):
                continue
            digest = hashlib.sha256(abs_path.read_bytes()).hexdigest()
            results.append(
                SourceFile(
                    path=rel,
                    abs_path=abs_path,
                    language=language,
                    content_hash=digest,
                    size=size,
                )
            )
    results.sort(key=lambda f: f.path)
    return results
