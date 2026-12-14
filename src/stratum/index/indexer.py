"""Index orchestration: source files to chunks, graph, vectors, and metadata.

Full and incremental indexing share one path. Each file's content hash decides whether it
is re-parsed; chunk ids include a content digest, so only chunks whose text changed are
re-embedded. After files are written, every reference in the repository is re-resolved:
resolution is pure dictionary work over stored rows and takes a fraction of the time that
parsing or embedding does, and it guarantees edges into changed files are correct.
"""

from __future__ import annotations

import re
import time
from collections.abc import Callable
from dataclasses import dataclass, field
from datetime import UTC, datetime
from typing import Any

from stratum.config import Settings
from stratum.graph.builder import build_file_graph
from stratum.graph.resolver import ImportRow, resolve_edges
from stratum.graph.store import FileRecord, RepoRecord, SQLiteStore
from stratum.index.embedder import Embedder
from stratum.index.vector_store import VectorStore
from stratum.ingest.chunker import AstChunker, text_chunks, window_chunks
from stratum.ingest.languages import get_adapter
from stratum.ingest.source import (
    SourceFile,
    changed_paths_between,
    iter_source_files,
    resolve_source,
)
from stratum.logging import get_logger
from stratum.models import Chunk

log = get_logger(__name__)

ProgressCallback = Callable[[str, int, int], None]


def repo_slug(name: str) -> str:
    slug = re.sub(r"[^a-z0-9_-]+", "-", name.lower()).strip("-")
    return slug or "repo"


@dataclass
class IndexReport:
    repo_id: str
    commit_sha: str | None
    files_total: int = 0
    files_changed: int = 0
    files_removed: int = 0
    chunks_total: int = 0
    chunks_embedded: int = 0
    chunks_deleted: int = 0
    timings_s: dict[str, float] = field(default_factory=dict)
    stats: dict[str, Any] = field(default_factory=dict)


class Indexer:
    def __init__(
        self,
        settings: Settings,
        store: SQLiteStore,
        vectors: VectorStore,
        embedder: Embedder,
    ):
        self.settings = settings
        self.store = store
        self.vectors = vectors
        self.embedder = embedder
        self.chunker = AstChunker(settings.chunking)

    def index(
        self,
        source: str,
        name: str | None = None,
        update: bool = False,
        ref: str | None = None,
        progress: ProgressCallback | None = None,
    ) -> IndexReport:
        """Index ``source`` (path or git URL). With ``update`` only changed files are redone."""
        timings: dict[str, float] = {}
        started = time.perf_counter()
        info = resolve_source(source, self.settings.repo_cache_dir, ref)
        repo_id = repo_slug(name or info.root.name)
        previous = self.store.get_repo(repo_id)
        strategy = self.settings.chunking.strategy

        if previous is not None and update and previous.chunking != strategy:
            update = False
        if previous is not None and not update:
            self.store.delete_repo(repo_id)
            self.vectors.drop(repo_id)
            previous = None

        t0 = time.perf_counter()
        ingest = self.settings.ingest
        files = iter_source_files(
            info.root, ingest.include, ingest.exclude, ingest.max_file_bytes, ingest.text_extensions
        )
        timings["walk"] = time.perf_counter() - t0
        known = self.store.file_records(repo_id) if previous is not None else {}
        current = {f.path for f in files}
        changed = [
            f for f in files if f.path not in known or known[f.path].content_hash != f.content_hash
        ]
        removed = sorted(set(known) - current)
        git_changed: int | None = None
        if previous is not None and previous.commit_sha and info.commit_sha:
            diff = changed_paths_between(info.root, previous.commit_sha, info.commit_sha)
            git_changed = len(diff) if diff is not None else None

        report = IndexReport(repo_id=repo_id, commit_sha=info.commit_sha, files_total=len(files))
        report.files_changed, report.files_removed = len(changed), len(removed)
        log.info(
            "index.plan",
            repo=repo_id,
            files=len(files),
            changed=len(changed),
            removed=len(removed),
            git_changed=git_changed,
            mode="update" if previous is not None else "full",
        )

        t0 = time.perf_counter()
        stale_ids: set[str] = set()
        fresh: dict[str, Chunk] = {}
        for i, file in enumerate(changed, start=1):
            old_ids, new_chunks = self._index_file(repo_id, file)
            stale_ids.update(old_ids)
            fresh.update({c.id: c for c in new_chunks})
            if progress:
                progress("parse", i, len(changed))
        for path in removed:
            stale_ids.update(self.store.remove_file(repo_id, path))
        timings["parse_chunk"] = time.perf_counter() - t0

        to_delete = sorted(stale_ids - set(fresh))
        to_embed = [c for cid, c in fresh.items() if cid not in stale_ids]
        self.vectors.delete(repo_id, to_delete)

        t0 = time.perf_counter()
        self.vectors.ensure(repo_id, self.embedder.dim)
        batch = max(1, self.settings.embedder.batch_size * 4)
        for start in range(0, len(to_embed), batch):
            part = to_embed[start : start + batch]
            vectors = self.embedder.embed_documents([c.embedding_text for c in part])
            self.vectors.upsert(repo_id, [c.id for c in part], vectors)
            if progress:
                progress("embed", min(start + batch, len(to_embed)), len(to_embed))
        timings["embed"] = time.perf_counter() - t0
        report.chunks_embedded, report.chunks_deleted = len(to_embed), len(to_delete)

        t0 = time.perf_counter()
        edges = resolve_edges(
            self.store.symbols(repo_id), self.store.refs(repo_id), self.store.imports(repo_id)
        )
        self.store.replace_resolved_edges(repo_id, edges)
        timings["resolve"] = time.perf_counter() - t0
        timings["total"] = time.perf_counter() - started

        stats = self.store.stats(repo_id)
        report.chunks_total = int(stats["chunks"])
        report.timings_s = {k: round(v, 3) for k, v in timings.items()}
        report.stats = stats
        self.store.upsert_repo(
            RepoRecord(
                id=repo_id,
                name=name or info.root.name,
                origin=info.origin,
                root=str(info.root),
                commit_sha=info.commit_sha,
                chunking=strategy,
                embedder=self.embedder.name,
                indexed_at=datetime.now(UTC).isoformat(timespec="seconds"),
                stats={**stats, "timings_s": report.timings_s},
            )
        )
        log.info("index.done", repo=repo_id, **report.timings_s)
        return report

    def _index_file(self, repo_id: str, file: SourceFile) -> tuple[list[str], list[Chunk]]:
        text = file.abs_path.read_text(encoding="utf-8", errors="replace")
        lines = text.splitlines()
        record = FileRecord(file.path, file.language, file.content_hash, file.size)
        cfg = self.settings.chunking

        if file.language is None:
            chunks = text_chunks(
                repo_id, file.path, lines, cfg.text_window_lines, cfg.text_overlap_lines
            )
            removed = self.store.replace_file(repo_id, record, [], chunks, [], [], [])
            return removed, chunks

        parsed = get_adapter(file.language).parse(text.encode("utf-8"), file.path)
        graph = build_file_graph(repo_id, parsed, lines)
        symbols = [graph.module, *graph.symbols]
        if cfg.strategy == "fixed":
            chunks = window_chunks(
                repo_id,
                file.path,
                file.language,
                lines,
                graph.symbols,
                cfg.window_tokens,
                cfg.window_overlap_tokens,
            )
        else:
            chunks = self.chunker.chunk(repo_id, parsed, lines, graph.module, graph.symbols)
        imports = [
            ImportRow(parsed.module_name, b.local_name, b.target, b.is_module)
            for b in graph.imports
        ]
        removed = self.store.replace_file(
            repo_id, record, symbols, chunks, graph.refs, imports, graph.defines
        )
        return removed, chunks
