# 0005. bm25s for lexical search

- Status: accepted
- Date: 2026-12-14

## Context and problem statement

Hybrid search needs a lexical retriever that handles code identifiers. Requirements: runs
in-process, rebuilds fast for an index of tens of thousands of chunks, accepts a custom
tokenizer, and has no service to operate.

## Considered options

1. Qdrant sparse vectors (BM25 or SPLADE) stored next to dense vectors.
2. Elasticsearch or OpenSearch.
3. `rank-bm25` (pure Python).
4. `bm25s` (NumPy/SciPy sparse matrices).

## Decision outcome

Option 4. It accepts pre-tokenized input, so the code-aware tokenizer
(`index/lexical.py`: camelCase and snake_case splitting, full identifiers kept, a field
boost for symbol names and paths) stays in our code. Scoring is vectorized and fast enough
to build the index from SQLite on the first query after indexing and cache it in memory.

### Consequences

- Good: no extra service; the index is derived data, so it never needs migrations.
- Good: the tokenizer is testable on its own (`tests/unit/test_tokenizer.py`).
- Bad: the index lives in process memory, one per API worker; for very large monorepos a
  persistent sparse index (option 1) would avoid the rebuild on startup.
- Bad: the library is younger and less widely used than option 3; it is pinned to a minor
  range in `pyproject.toml`.
