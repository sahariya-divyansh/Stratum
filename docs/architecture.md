# Architecture

Stratum turns a repository into three linked indexes (a symbol graph, a dense vector index,
and a BM25 index over the same chunks) and answers questions by choosing a retrieval
strategy per question, then generating an answer that cites the chunks it used.

```mermaid
flowchart LR
    subgraph Ingest
        S[source.py<br>walk, .gitignore, git] --> P[languages/*<br>tree-sitter parse]
        P --> C[chunker.py<br>AST chunks]
        C --> E[enricher.py<br>headers]
    end
    subgraph Index
        P --> B[graph/builder.py<br>symbols, refs, imports]
        B --> R[graph/resolver.py<br>edges + confidence]
        R --> G[(SQLite<br>graph + chunks)]
        E --> G
        E --> V[(Qdrant<br>vectors)]
        G --> L[lexical.py<br>BM25, built on demand]
    end
    subgraph Query
        Q[question] --> RT[router.py<br>intent + plan]
        RT -->|symbol lookup| ST[symbol table + BM25]
        RT -->|relational| GT[graph traversal]
        RT -->|conceptual / usage| H[dense + BM25, RRF]
        H --> RR[reranker, optional]
        ST & GT & RR --> D[dedupe, top k]
        D --> X[graph expansion<br>extra context]
        D & X --> CX[context.py<br>pack by file]
        CX --> LLM[generation/<br>stream + cite]
        LLM --> A[answer + validated citations]
    end
```

## Modules and responsibilities

| Module | Responsibility |
|---|---|
| `ingest/source.py` | Resolve a path or git URL (shallow fetch into the data dir), walk files honoring nested `.gitignore`, include/exclude globs, size limits and binary sniffing. Reports the commit SHA and, for updates, the changed paths. |
| `ingest/languages/` | One adapter per language. `base.py` holds the tree-sitter engine driven by capture names in `queries/<language>.scm`; adapters add docstrings, decorators, bases, signatures and import decoding. |
| `ingest/chunker.py` | Structure-aware chunking: one chunk per function or method, a summary chunk per class, module-level code grouped into segments, small neighbors merged, oversized units split at statement boundaries. Also the fixed-window baseline and markdown-aware text chunks. |
| `ingest/enricher.py` | Prepends a header (path, qualified name, kind, enclosing class, signature, docstring summary) to the text that is embedded and BM25-indexed. The raw text is kept for display and citations. |
| `graph/builder.py` | Turns a parsed file into symbols with stable ids, `DEFINES` edges and raw references (calls, decorator references, inheritance, imports). |
| `graph/resolver.py` | Resolves raw references against the repository-wide symbol table with ranked heuristics, recording a confidence per edge; ambiguous references stay unresolved. |
| `graph/store.py` | SQLite persistence for repositories, files, symbols, chunks, references, imports and edges; symbol search; graph traversal. |
| `index/embedder.py` | `Embedder` protocol and implementations: FastEmbed (default), local ONNX, sentence-transformers, OpenAI-compatible APIs, and a hashing embedder for tests. |
| `index/vector_store.py` | `VectorStore` protocol and the Qdrant implementation (embedded, in-memory or server), one collection per repository. |
| `index/lexical.py` | Code-aware tokenizer (camelCase, snake_case, paths) and the BM25 index. |
| `index/indexer.py` | Orchestrates ingestion: full or incremental indexing, embedding only new chunks, re-resolving edges. |
| `retrieval/router.py` | Classifies intent (rules first, optional LLM) and turns it into a `QueryPlan` of retrieval switches. |
| `retrieval/hybrid.py` | Dense and BM25 search in parallel, fused with Reciprocal Rank Fusion. |
| `retrieval/graph_expand.py` | Callers, callees and parent classes of the top hits, appended as extra context. |
| `retrieval/reranker.py` | Optional cross-encoder reranking (`Reranker` protocol). |
| `retrieval/pipeline.py` | Runs a plan: picks the strategy, fuses, reranks, de-duplicates overlapping chunks, expands; records per-stage latency. |
| `retrieval/context.py` | Packs chunks into a token budget, grouped by file and ordered by line, each tagged `[n] path:start-end`. |
| `generation/` | Versioned prompts, `LLMClient` protocol (OpenAI-compatible and Anthropic), streaming answers, citation parsing and validation. |
| `api/`, `cli/` | FastAPI service with SSE streaming and RFC 9457 errors; Typer CLI. Both are thin layers over `services.py`. |
| `services.py` | Builds and caches the store, vector store, embedder, LLM and engines from settings; lets tests inject doubles. |

## Data flow

### Indexing

1. `resolve_source` returns the repository root and commit. URLs are fetched shallowly into
   `<data_dir>/repos/`.
2. `iter_source_files` lists files with a content hash each.
3. With `--update`, files whose hash is unchanged are skipped; deleted files are removed.
   The git diff between the stored and current commit is only logged, because uncommitted
   edits would otherwise be missed.
4. Each changed file is parsed, turned into symbols and raw references, and chunked. The file's
   rows are replaced in one SQLite transaction.
5. Chunk ids include a digest of the chunk text, so an unchanged function keeps its id and
   its vector. Only chunks with new ids are embedded; vectors of vanished ids are deleted.
6. All references in the repository are resolved again. Resolution is cheap compared with
   embedding, and a change in one file can change what names in other files resolve to.

### Answering

1. The router classifies the question as `SYMBOL_LOOKUP`, `RELATIONAL`, `CONCEPTUAL` or
   `USAGE`, extracts identifiers, and builds a plan.
2. The pipeline runs the plan's strategy:
   - lookup: symbol-table matches (exact qualified name, exact name, qualified-name suffix,
     case-insensitive, substring; fuzzy on misspellings) fused with BM25;
   - relational: resolve the target symbol, traverse callers/callees/subclasses/importers in
     the graph, order by edge confidence and depth;
   - conceptual and usage: dense and BM25 search fused with RRF, optionally reranked.
   A lookup or relational plan that finds nothing falls back to hybrid search.
3. Overlapping chunks from the same file are de-duplicated and the top `final_k` kept. For
   hybrid plans, graph neighbors of the top hits are appended after them.
4. The context packer fits chunks into the token budget and tags them.
5. The LLM streams an answer. Citations are parsed, checked against the tags actually
   provided, and invalid ones removed; the answer reports citation validity, the plan,
   per-stage latency, token usage, the model and the prompt version.

## Storage schema

The graph, chunk text and metadata live in SQLite (`<data_dir>/stratum.db`, see
[ADR 0002](adr/0002-sqlite-graph.md)); vectors live in Qdrant with the chunk id as payload.

```sql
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
```

Notes:

- `refs` holds unresolved references as parsed; `edges` holds resolved ones. Keeping both
  lets incremental indexing re-resolve the whole repository without re-parsing.
- An edge with `dst_id IS NULL` is a reference the resolver could not bind; `dst_name` keeps
  the name for display and for lexical fallback.
- `chunk_symbols` maps merged chunks to every symbol they contain.

## Extension points

Each of these is a `typing.Protocol`; implementations are chosen by configuration in
`services.py`.

| Protocol | Module | Implementations | Selected by |
|---|---|---|---|
| `LanguageAdapter` | `ingest/languages/base.py` | Python, TypeScript, JavaScript | file extension ([guide](adding-a-language.md)) |
| `Embedder` | `index/embedder.py` | FastEmbed, ONNX, sentence-transformers, OpenAI-compatible, hashing | `embedder.provider` |
| `VectorStore` | `index/vector_store.py` | Qdrant (embedded, in-memory, server) | `vector_store.url` |
| `Reranker` | `retrieval/reranker.py` | FastEmbed cross-encoder, sentence-transformers | `retrieval.rerank_provider` |
| `LLMClient` | `generation/llm.py` | OpenAI-compatible, Anthropic, fake | `llm.provider` |

Prompts are versioned `PromptTemplate`s in `generation/prompts.py`; the version is stored on
every answer and in evaluation runs.

## Design decisions

- [0001 Structure-aware chunking](adr/0001-ast-chunking.md)
- [0002 SQLite for the code graph](adr/0002-sqlite-graph.md)
- [0003 Reciprocal Rank Fusion](adr/0003-rrf-fusion.md)
- [0004 Heuristic name resolution instead of a language server](adr/0004-heuristic-resolution.md)
- [0005 bm25s for lexical search](adr/0005-bm25-library.md)
- [0006 Default embedding model](adr/0006-default-embedding-model.md)
- [0007 Rule-based router first](adr/0007-rule-based-router.md)
