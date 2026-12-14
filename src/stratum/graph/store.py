"""SQLite persistence for repositories, files, symbols, chunks, and the code graph.

One database holds every indexed repository. The graph is a plain edge table; traversals
are breadth-first walks issued as indexed SQL lookups, which stays fast at the scale of a
single codebase (see ``docs/adr/0002-sqlite-graph.md``).
"""

from __future__ import annotations

import json
import sqlite3
import threading
from collections.abc import Iterable, Iterator, Sequence
from contextlib import contextmanager
from dataclasses import dataclass, field
from pathlib import Path
from typing import Any

from stratum.graph.builder import RawRef
from stratum.graph.resolver import ImportRow
from stratum.models import Chunk, ChunkKind, Edge, EdgeKind, Relation, Symbol, SymbolKind

SCHEMA = """
CREATE TABLE IF NOT EXISTS repos (
    id          TEXT PRIMARY KEY,
    name        TEXT NOT NULL,
    origin      TEXT NOT NULL,
    root        TEXT NOT NULL,
    commit_sha  TEXT,
    chunking    TEXT NOT NULL,
    embedder    TEXT NOT NULL,
    indexed_at  TEXT NOT NULL,
    stats       TEXT NOT NULL DEFAULT '{}'
);

CREATE TABLE IF NOT EXISTS files (
    repo_id       TEXT NOT NULL,
    path          TEXT NOT NULL,
    language      TEXT,
    content_hash  TEXT NOT NULL,
    size          INTEGER NOT NULL,
    PRIMARY KEY (repo_id, path)
);

CREATE TABLE IF NOT EXISTS symbols (
    id              TEXT PRIMARY KEY,
    repo_id         TEXT NOT NULL,
    name            TEXT NOT NULL,
    qualified_name  TEXT NOT NULL,
    kind            TEXT NOT NULL,
    language        TEXT NOT NULL,
    path            TEXT NOT NULL,
    start_line      INTEGER NOT NULL,
    end_line        INTEGER NOT NULL,
    signature       TEXT NOT NULL DEFAULT '',
    docstring       TEXT NOT NULL DEFAULT '',
    decorators      TEXT NOT NULL DEFAULT '[]',
    parent_id       TEXT,
    content_hash    TEXT NOT NULL DEFAULT ''
);
CREATE INDEX IF NOT EXISTS idx_symbols_name  ON symbols (repo_id, name COLLATE NOCASE);
CREATE INDEX IF NOT EXISTS idx_symbols_qname ON symbols (repo_id, qualified_name);
CREATE INDEX IF NOT EXISTS idx_symbols_path  ON symbols (repo_id, path);

CREATE TABLE IF NOT EXISTS chunks (
    id              TEXT PRIMARY KEY,
    repo_id         TEXT NOT NULL,
    symbol_id       TEXT,
    symbol_ids      TEXT NOT NULL DEFAULT '[]',
    kind            TEXT NOT NULL,
    path            TEXT NOT NULL,
    start_line      INTEGER NOT NULL,
    end_line        INTEGER NOT NULL,
    text            TEXT NOT NULL,
    embedding_text  TEXT NOT NULL,
    token_count     INTEGER NOT NULL,
    language        TEXT NOT NULL
);
CREATE INDEX IF NOT EXISTS idx_chunks_path ON chunks (repo_id, path);

CREATE TABLE IF NOT EXISTS chunk_symbols (
    chunk_id   TEXT NOT NULL,
    symbol_id  TEXT NOT NULL,
    repo_id    TEXT NOT NULL,
    PRIMARY KEY (chunk_id, symbol_id)
);
CREATE INDEX IF NOT EXISTS idx_chunk_symbols_symbol ON chunk_symbols (symbol_id);

CREATE TABLE IF NOT EXISTS refs (
    repo_id   TEXT NOT NULL,
    src_id    TEXT NOT NULL,
    kind      TEXT NOT NULL,
    name      TEXT NOT NULL,
    receiver  TEXT,
    path      TEXT NOT NULL,
    line      INTEGER NOT NULL
);
CREATE INDEX IF NOT EXISTS idx_refs_path ON refs (repo_id, path);

CREATE TABLE IF NOT EXISTS imports (
    repo_id     TEXT NOT NULL,
    path        TEXT NOT NULL,
    module      TEXT NOT NULL,
    local_name  TEXT NOT NULL,
    target      TEXT NOT NULL,
    is_module   INTEGER NOT NULL
);
CREATE INDEX IF NOT EXISTS idx_imports_path ON imports (repo_id, path);

CREATE TABLE IF NOT EXISTS edges (
    repo_id     TEXT NOT NULL,
    src_id      TEXT NOT NULL,
    dst_id      TEXT,
    dst_name    TEXT NOT NULL,
    kind        TEXT NOT NULL,
    confidence  REAL NOT NULL,
    path        TEXT NOT NULL,
    line        INTEGER NOT NULL
);
CREATE INDEX IF NOT EXISTS idx_edges_src      ON edges (src_id, kind);
CREATE INDEX IF NOT EXISTS idx_edges_dst      ON edges (dst_id, kind);
CREATE INDEX IF NOT EXISTS idx_edges_dst_name ON edges (repo_id, dst_name);
CREATE INDEX IF NOT EXISTS idx_edges_path     ON edges (repo_id, path);
"""

_RELATION_EDGES: dict[Relation, tuple[EdgeKind, bool]] = {
    Relation.CALLERS: (EdgeKind.CALLS, False),
    Relation.CALLEES: (EdgeKind.CALLS, True),
    Relation.SUBCLASSES: (EdgeKind.INHERITS, False),
    Relation.IMPORTERS: (EdgeKind.IMPORTS, False),
}


@dataclass(frozen=True)
class RepoRecord:
    id: str
    name: str
    origin: str
    root: str
    commit_sha: str | None
    chunking: str
    embedder: str
    indexed_at: str
    stats: dict[str, Any] = field(default_factory=dict)


@dataclass(frozen=True)
class FileRecord:
    path: str
    language: str | None
    content_hash: str
    size: int


@dataclass(frozen=True)
class GraphHit:
    """A symbol reached by a traversal, with its distance and path confidence."""

    symbol: Symbol
    depth: int
    confidence: float
    via: str
    line: int


def _symbol(row: sqlite3.Row) -> Symbol:
    return Symbol(
        id=row["id"],
        name=row["name"],
        qualified_name=row["qualified_name"],
        kind=SymbolKind(row["kind"]),
        language=row["language"],
        path=row["path"],
        start_line=row["start_line"],
        end_line=row["end_line"],
        signature=row["signature"],
        docstring=row["docstring"],
        decorators=tuple(json.loads(row["decorators"])),
        parent_id=row["parent_id"],
        content_hash=row["content_hash"],
    )


def _chunk(row: sqlite3.Row) -> Chunk:
    return Chunk(
        id=row["id"],
        symbol_id=row["symbol_id"],
        symbol_ids=tuple(json.loads(row["symbol_ids"])),
        kind=ChunkKind(row["kind"]),
        path=row["path"],
        start_line=row["start_line"],
        end_line=row["end_line"],
        text=row["text"],
        embedding_text=row["embedding_text"],
        token_count=row["token_count"],
        language=row["language"],
    )


def _edge(row: sqlite3.Row) -> Edge:
    return Edge(
        src_id=row["src_id"],
        dst_id=row["dst_id"],
        dst_name=row["dst_name"],
        kind=EdgeKind(row["kind"]),
        confidence=row["confidence"],
        path=row["path"],
        line=row["line"],
    )


def _placeholders(n: int) -> str:
    return ",".join("?" * n)


def _batched(items: Sequence[str], size: int = 500) -> Iterator[Sequence[str]]:
    for i in range(0, len(items), size):
        yield items[i : i + size]


class SQLiteStore:
    """Thread-safe access to the metadata and graph database."""

    def __init__(self, path: Path | str):
        self.path = str(path)
        if self.path != ":memory:":
            Path(self.path).parent.mkdir(parents=True, exist_ok=True)
        self._conn = sqlite3.connect(self.path, check_same_thread=False, isolation_level=None)
        self._conn.row_factory = sqlite3.Row
        self._lock = threading.RLock()
        with self._lock:
            self._conn.execute("PRAGMA journal_mode=WAL")
            self._conn.execute("PRAGMA synchronous=NORMAL")
            self._conn.executescript(SCHEMA)

    def close(self) -> None:
        with self._lock:
            self._conn.close()

    @contextmanager
    def transaction(self) -> Iterator[sqlite3.Connection]:
        with self._lock:
            self._conn.execute("BEGIN")
            try:
                yield self._conn
            except BaseException:
                self._conn.execute("ROLLBACK")
                raise
            self._conn.execute("COMMIT")

    def _query(self, sql: str, params: Sequence[Any] | dict[str, Any] = ()) -> list[sqlite3.Row]:
        with self._lock:
            return self._conn.execute(sql, params).fetchall()

    def upsert_repo(self, repo: RepoRecord) -> None:
        with self.transaction() as conn:
            conn.execute(
                "INSERT OR REPLACE INTO repos VALUES (?,?,?,?,?,?,?,?,?)",
                (
                    repo.id,
                    repo.name,
                    repo.origin,
                    repo.root,
                    repo.commit_sha,
                    repo.chunking,
                    repo.embedder,
                    repo.indexed_at,
                    json.dumps(repo.stats, sort_keys=True),
                ),
            )

    def get_repo(self, repo_id: str) -> RepoRecord | None:
        rows = self._query("SELECT * FROM repos WHERE id = ?", (repo_id,))
        return self._repo(rows[0]) if rows else None

    def list_repos(self) -> list[RepoRecord]:
        return [self._repo(r) for r in self._query("SELECT * FROM repos ORDER BY name")]

    @staticmethod
    def _repo(row: sqlite3.Row) -> RepoRecord:
        return RepoRecord(
            id=row["id"],
            name=row["name"],
            origin=row["origin"],
            root=row["root"],
            commit_sha=row["commit_sha"],
            chunking=row["chunking"],
            embedder=row["embedder"],
            indexed_at=row["indexed_at"],
            stats=json.loads(row["stats"]),
        )

    def delete_repo(self, repo_id: str) -> None:
        with self.transaction() as conn:
            conn.execute("DELETE FROM repos WHERE id = ?", (repo_id,))
            for table in (
                "files",
                "symbols",
                "chunks",
                "chunk_symbols",
                "refs",
                "imports",
                "edges",
            ):
                conn.execute(f"DELETE FROM {table} WHERE repo_id = ?", (repo_id,))

    def file_records(self, repo_id: str) -> dict[str, FileRecord]:
        rows = self._query("SELECT * FROM files WHERE repo_id = ?", (repo_id,))
        return {
            r["path"]: FileRecord(r["path"], r["language"], r["content_hash"], r["size"])
            for r in rows
        }

    def remove_file(self, repo_id: str, path: str) -> list[str]:
        """Delete everything derived from ``path``; returns the removed chunk ids."""
        with self.transaction() as conn:
            return self._remove_file(conn, repo_id, path)

    @staticmethod
    def _remove_file(conn: sqlite3.Connection, repo_id: str, path: str) -> list[str]:
        chunk_ids = [
            r[0]
            for r in conn.execute(
                "SELECT id FROM chunks WHERE repo_id = ? AND path = ?", (repo_id, path)
            )
        ]
        for batch in _batched(chunk_ids):
            conn.execute(
                f"DELETE FROM chunk_symbols WHERE chunk_id IN ({_placeholders(len(batch))})",
                list(batch),
            )
        for table in ("files", "symbols", "chunks", "refs", "imports", "edges"):
            conn.execute(f"DELETE FROM {table} WHERE repo_id = ? AND path = ?", (repo_id, path))
        return chunk_ids

    def replace_file(
        self,
        repo_id: str,
        file: FileRecord,
        symbols: Iterable[Symbol],
        chunks: Iterable[Chunk],
        refs: Iterable[RawRef],
        imports: Iterable[ImportRow],
        edges: Iterable[Edge],
    ) -> list[str]:
        """Atomically replace all rows for one file; returns the chunk ids it removed."""
        with self.transaction() as conn:
            removed = self._remove_file(conn, repo_id, file.path)
            conn.execute(
                "INSERT INTO files VALUES (?,?,?,?,?)",
                (repo_id, file.path, file.language, file.content_hash, file.size),
            )
            conn.executemany(
                "INSERT OR REPLACE INTO symbols VALUES (?,?,?,?,?,?,?,?,?,?,?,?,?,?)",
                [
                    (
                        s.id,
                        repo_id,
                        s.name,
                        s.qualified_name,
                        s.kind.value,
                        s.language,
                        s.path,
                        s.start_line,
                        s.end_line,
                        s.signature,
                        s.docstring,
                        json.dumps(list(s.decorators)),
                        s.parent_id,
                        s.content_hash,
                    )
                    for s in symbols
                ],
            )
            chunk_list = list(chunks)
            conn.executemany(
                "INSERT OR REPLACE INTO chunks VALUES (?,?,?,?,?,?,?,?,?,?,?,?)",
                [
                    (
                        c.id,
                        repo_id,
                        c.symbol_id,
                        json.dumps(list(c.symbol_ids)),
                        c.kind.value,
                        c.path,
                        c.start_line,
                        c.end_line,
                        c.text,
                        c.embedding_text,
                        c.token_count,
                        c.language,
                    )
                    for c in chunk_list
                ],
            )
            conn.executemany(
                "INSERT OR IGNORE INTO chunk_symbols VALUES (?,?,?)",
                [(c.id, sid, repo_id) for c in chunk_list for sid in c.symbol_ids],
            )
            conn.executemany(
                "INSERT INTO refs VALUES (?,?,?,?,?,?,?)",
                [
                    (repo_id, r.src_id, r.kind.value, r.name, r.receiver, r.path, r.line)
                    for r in refs
                ],
            )
            conn.executemany(
                "INSERT INTO imports VALUES (?,?,?,?,?,?)",
                [
                    (repo_id, file.path, i.module, i.local_name, i.target, int(i.is_module))
                    for i in imports
                ],
            )
            self._insert_edges(conn, repo_id, edges)
        return removed

    @staticmethod
    def _insert_edges(conn: sqlite3.Connection, repo_id: str, edges: Iterable[Edge]) -> None:
        conn.executemany(
            "INSERT INTO edges VALUES (?,?,?,?,?,?,?,?)",
            [
                (
                    repo_id,
                    e.src_id,
                    e.dst_id,
                    e.dst_name,
                    e.kind.value,
                    e.confidence,
                    e.path,
                    e.line,
                )
                for e in edges
            ],
        )

    def replace_resolved_edges(self, repo_id: str, edges: Iterable[Edge]) -> None:
        """Swap all non-``DEFINES`` edges of a repository for a freshly resolved set."""
        with self.transaction() as conn:
            conn.execute(
                "DELETE FROM edges WHERE repo_id = ? AND kind != ?",
                (repo_id, EdgeKind.DEFINES.value),
            )
            self._insert_edges(conn, repo_id, edges)

    def symbols(self, repo_id: str) -> list[Symbol]:
        return [
            _symbol(r) for r in self._query("SELECT * FROM symbols WHERE repo_id = ?", (repo_id,))
        ]

    def refs(self, repo_id: str) -> list[RawRef]:
        rows = self._query("SELECT * FROM refs WHERE repo_id = ? ORDER BY rowid", (repo_id,))
        return [
            RawRef(r["src_id"], EdgeKind(r["kind"]), r["name"], r["receiver"], r["path"], r["line"])
            for r in rows
        ]

    def imports(self, repo_id: str) -> list[ImportRow]:
        rows = self._query("SELECT * FROM imports WHERE repo_id = ? ORDER BY rowid", (repo_id,))
        return [
            ImportRow(r["module"], r["local_name"], r["target"], bool(r["is_module"])) for r in rows
        ]

    def chunks(self, repo_id: str) -> list[Chunk]:
        rows = self._query(
            "SELECT * FROM chunks WHERE repo_id = ? ORDER BY path, start_line, id", (repo_id,)
        )
        return [_chunk(r) for r in rows]

    def chunks_by_ids(self, ids: Sequence[str]) -> dict[str, Chunk]:
        out: dict[str, Chunk] = {}
        for batch in _batched(list(ids)):
            rows = self._query(
                f"SELECT * FROM chunks WHERE id IN ({_placeholders(len(batch))})", list(batch)
            )
            out.update({r["id"]: _chunk(r) for r in rows})
        return out

    def chunks_for_symbols(self, symbol_ids: Sequence[str]) -> dict[str, list[Chunk]]:
        """Chunks covering each symbol, ordered by position."""
        out: dict[str, list[Chunk]] = {}
        for batch in _batched(list(symbol_ids)):
            rows = self._query(
                f"""SELECT cs.symbol_id AS covered, c.* FROM chunk_symbols cs
                    JOIN chunks c ON c.id = cs.chunk_id
                    WHERE cs.symbol_id IN ({_placeholders(len(batch))})
                    ORDER BY c.path, c.start_line""",
                list(batch),
            )
            for r in rows:
                out.setdefault(r["covered"], []).append(_chunk(r))
        return out

    def get_symbol(self, symbol_id: str) -> Symbol | None:
        rows = self._query("SELECT * FROM symbols WHERE id = ?", (symbol_id,))
        return _symbol(rows[0]) if rows else None

    def symbols_by_ids(self, ids: Sequence[str]) -> dict[str, Symbol]:
        out: dict[str, Symbol] = {}
        for batch in _batched(list(ids)):
            rows = self._query(
                f"SELECT * FROM symbols WHERE id IN ({_placeholders(len(batch))})", list(batch)
            )
            out.update({r["id"]: _symbol(r) for r in rows})
        return out

    def find_symbols(self, repo_id: str, query: str, limit: int = 20) -> list[Symbol]:
        """Exact name, then qualified-name suffix, then substring matches."""
        q = query.strip().strip("`").removesuffix("()")
        if not q:
            return []
        rows = self._query(
            """SELECT *, CASE
                   WHEN qualified_name = :q THEN 0
                   WHEN name = :q THEN 1
                   WHEN qualified_name LIKE '%.' || :q THEN 2
                   WHEN name = :q COLLATE NOCASE THEN 3
                   ELSE 4 END AS rank
               FROM symbols
               WHERE repo_id = :repo AND (
                   name = :q COLLATE NOCASE
                   OR qualified_name = :q
                   OR qualified_name LIKE '%.' || :q
                   OR name LIKE '%' || :q || '%')
               ORDER BY rank,
                   CASE kind WHEN 'module' THEN 1 ELSE 0 END,
                   length(qualified_name), qualified_name
               LIMIT :limit""",
            {"q": q, "repo": repo_id, "limit": limit},
        )
        return [_symbol(r) for r in rows]

    def has_symbol(self, repo_id: str, name: str) -> bool:
        rows = self._query(
            "SELECT 1 FROM symbols WHERE repo_id = ? AND name = ? AND kind != 'module' LIMIT 1",
            (repo_id, name),
        )
        return bool(rows)

    def symbol_names(self, repo_id: str) -> list[tuple[str, str]]:
        rows = self._query(
            "SELECT id, name FROM symbols WHERE repo_id = ? AND kind != 'module'", (repo_id,)
        )
        return [(r["id"], r["name"]) for r in rows]

    def edges(self, repo_id: str, kinds: Sequence[EdgeKind] | None = None) -> list[Edge]:
        sql = "SELECT * FROM edges WHERE repo_id = ?"
        params: list[Any] = [repo_id]
        if kinds:
            sql += f" AND kind IN ({_placeholders(len(kinds))})"
            params.extend(k.value for k in kinds)
        return [_edge(r) for r in self._query(sql + " ORDER BY rowid", params)]

    def edges_from(self, src_ids: Sequence[str], kind: EdgeKind) -> list[Edge]:
        out: list[Edge] = []
        for batch in _batched(list(src_ids)):
            out.extend(
                _edge(r)
                for r in self._query(
                    f"SELECT * FROM edges WHERE kind = ? "
                    f"AND src_id IN ({_placeholders(len(batch))})",
                    [kind.value, *batch],
                )
            )
        return out

    def edges_to(self, dst_ids: Sequence[str], kind: EdgeKind) -> list[Edge]:
        out: list[Edge] = []
        for batch in _batched(list(dst_ids)):
            out.extend(
                _edge(r)
                for r in self._query(
                    f"SELECT * FROM edges WHERE kind = ? "
                    f"AND dst_id IN ({_placeholders(len(batch))})",
                    [kind.value, *batch],
                )
            )
        return out

    def traverse(self, symbol_id: str, relation: Relation, depth: int = 1) -> list[GraphHit]:
        """Breadth-first walk along one relation, keeping the best confidence per symbol."""
        kind, forward = _RELATION_EDGES[relation]
        best: dict[str, tuple[int, float, int]] = {}
        frontier = {symbol_id: 1.0}
        for level in range(1, depth + 1):
            if not frontier:
                break
            ids = list(frontier)
            edges = self.edges_from(ids, kind) if forward else self.edges_to(ids, kind)
            nxt: dict[str, float] = {}
            for edge in edges:
                other = edge.dst_id if forward else edge.src_id
                origin = edge.src_id if forward else edge.dst_id
                if other is None or other == symbol_id or origin is None:
                    continue
                conf = frontier[origin] * edge.confidence
                if other not in best or conf > best[other][1]:
                    best[other] = (level, conf, edge.line)
                    nxt[other] = max(nxt.get(other, 0.0), conf)
            frontier = nxt
        symbols = self.symbols_by_ids(list(best))
        hits = [
            GraphHit(symbols[sid], lvl, conf, relation.value, line)
            for sid, (lvl, conf, line) in best.items()
            if sid in symbols
        ]
        hits.sort(key=lambda h: (h.depth, -h.confidence, h.symbol.qualified_name))
        return hits

    def importers(self, symbol: Symbol, depth: int = 1) -> list[GraphHit]:
        """Modules importing ``symbol`` or, for a module, any of its members."""
        targets = [symbol.id]
        if symbol.kind is SymbolKind.MODULE:
            rows = self._query(
                "SELECT id FROM symbols WHERE path = ? AND repo_id = "
                "(SELECT repo_id FROM symbols WHERE id = ?)",
                (symbol.path, symbol.id),
            )
            targets = [r["id"] for r in rows]
        seen: dict[str, GraphHit] = {}
        for target in targets:
            for hit in self.traverse(target, Relation.IMPORTERS, depth):
                if hit.symbol.id not in seen and hit.symbol.path != symbol.path:
                    seen[hit.symbol.id] = hit
        return sorted(seen.values(), key=lambda h: (h.depth, h.symbol.qualified_name))

    def stats(self, repo_id: str) -> dict[str, Any]:
        def scalar(sql: str, *params: Any) -> int:
            return int(self._query(sql, params)[0][0])

        kinds = {
            r["kind"]: r["n"]
            for r in self._query(
                "SELECT kind, COUNT(*) AS n FROM symbols WHERE repo_id = ? GROUP BY kind",
                (repo_id,),
            )
        }
        edge_rows = self._query(
            """SELECT kind, COUNT(*) AS n, SUM(dst_id IS NOT NULL) AS resolved
               FROM edges WHERE repo_id = ? GROUP BY kind""",
            (repo_id,),
        )
        languages = {
            (r["language"] or "text"): r["n"]
            for r in self._query(
                "SELECT language, COUNT(*) AS n FROM files WHERE repo_id = ? GROUP BY language",
                (repo_id,),
            )
        }
        return {
            "files": scalar("SELECT COUNT(*) FROM files WHERE repo_id = ?", repo_id),
            "languages": languages,
            "symbols": kinds,
            "chunks": scalar("SELECT COUNT(*) FROM chunks WHERE repo_id = ?", repo_id),
            "edges": {
                r["kind"]: {"total": r["n"], "resolved": int(r["resolved"] or 0)} for r in edge_rows
            },
        }
