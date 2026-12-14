# Stratum

Structure-aware retrieval-augmented question answering for codebases: it parses code into
symbols and a call graph, routes each question to the retrieval strategy that fits it, and
answers with citations that are checked against the retrieved code.

[![CI](https://github.com/sahariya-divyansh/Stratum/actions/workflows/ci.yml/badge.svg)](https://github.com/sahariya-divyansh/Stratum/actions/workflows/ci.yml)
[![Python 3.12+](https://img.shields.io/badge/python-3.12%2B-blue.svg)](pyproject.toml)
[![License: MIT](https://img.shields.io/badge/license-MIT-green.svg)](LICENSE)

![Indexing the sample repository and asking three kinds of question](docs/assets/demo.gif)

*Recorded from real CLI runs on `tests/fixtures/sample_repo` with the `all-MiniLM-L6-v2`
ONNX embedder: indexing, then a relational question answered from the call graph, a
conceptual question answered by hybrid search plus graph neighbours (`+` rows), and a
direct `callers` lookup.*

## Why

Most code RAG splits files into fixed-size text windows and runs vector search over them.
Windows cut functions in half and lose the class and module a fragment belongs to.
Embeddings match meaning but miss exact identifiers. And the most common developer
questions are not semantic at all: "what calls this?", "where is that defined?", "what
breaks if I change it?" are graph and symbol-table queries that similarity search answers
by luck.

## Highlights

- **Syntax-tree chunking** with tree-sitter for Python, TypeScript and JavaScript: one chunk
  per function or method, class summaries, doc comments kept with their definitions, and a
  header on every chunk naming its file, class and signature.
- **A code graph in SQLite**: definitions, calls, inheritance, imports and decorator
  references, resolved with ranked heuristics and a confidence per edge.
- **Per-question routing**: symbol lookups hit the symbol table, relational questions
  traverse the graph, conceptual and usage questions use hybrid search.
- **Hybrid search**: dense vectors (Qdrant) and a code-aware BM25 (identifier splitting),
  fused with Reciprocal Rank Fusion; optional cross-encoder reranking; graph neighbors of the
  top hits added as extra context.
- **Grounded answers**: streamed, with `[n]` citations validated against the provided
  context; invalid tags are removed and reported.
- **Incremental indexing** by content hash: unchanged functions keep their vectors.
- **Pluggable** embedder, vector store, reranker and LLM (OpenAI-compatible endpoints,
  including local servers, and Anthropic), behind typed protocols.
- **A reproducible benchmark**: three pinned repositories, 117 questions across four
  intents, six-step ablation, generated report.
- CLI, REST API with Server-Sent Events, and a single-page web UI.

## Architecture

```mermaid
flowchart LR
    subgraph Indexing
        SRC[repo path or git URL] --> PARSE[tree-sitter parse]
        PARSE --> CHUNK[AST chunks + headers]
        PARSE --> GRAPH[symbols, refs, imports]
        GRAPH --> RES[resolver: edges + confidence]
        CHUNK --> VEC[(Qdrant vectors)]
        CHUNK --> DB[(SQLite: graph + chunks)]
        RES --> DB
        DB --> BM25[BM25 index]
    end
    subgraph Answering
        Q[question] --> ROUTER{router}
        ROUTER -->|symbol lookup| SYM[symbol table + BM25]
        ROUTER -->|relational| TRAV[graph traversal]
        ROUTER -->|conceptual / usage| HYB[dense + BM25 via RRF]
        HYB --> RERANK[rerank, optional]
        SYM --> TOP[dedupe, top k]
        TRAV --> TOP
        RERANK --> TOP
        TOP --> EXP[+ graph neighbors]
        EXP --> CTX[context: packed by file, tagged]
        CTX --> LLM[LLM, streamed]
        LLM --> VAL[citation validation]
        VAL --> ANS[answer + citations]
    end
    VEC -.-> HYB
    BM25 -.-> HYB
    DB -.-> SYM
    DB -.-> TRAV
```

Components, data flow, the SQL schema and extension points are in
[docs/architecture.md](docs/architecture.md).

## How retrieval works

Take "What calls `apply_tax`?" against the bundled sample repository:

1. **Route.** The rule router matches the callers pattern and extracts `apply_tax`. The plan
   is `RELATIONAL`, relation `callers`: graph traversal instead of similarity search.
2. **Resolve the target.** The symbol table finds `shop.pricing.apply_tax`.
3. **Traverse.** Incoming `CALLS` edges lead to `shop.cart.Cart.total`. The resolver bound
   that call through an explicit `from shop.pricing import apply_tax, format_price`, so the
   edge has confidence 0.9.
4. **Assemble context.** The caller's chunk comes first, then the target's own chunk, each
   tagged `[n] path:start-end`, grouped by file and ordered by line.
5. **Generate and check.** The LLM answers citing `[1]` and `[2]`. Tags not present in the
   context would be stripped and counted against citation validity.

A conceptual question ("How is the tax-inclusive total of a cart computed?") instead runs
dense search and BM25 in parallel, fuses them with RRF, and appends callers and callees of
the top hits as extra context. [docs/retrieval.md](docs/retrieval.md) covers every stage.

## Results

<!-- results:start -->
117 questions over 3 pinned repositories, embedder `all-MiniLM-L6-v2`, run 2026-12-14. Gold labels are generated and not yet human-verified.

| Config | Pipeline | R@10 | MRR | nDCG@10 | Ctx recall | p50 / p95 ms |
|---|---|---|---|---|---|---|
| A | Fixed 512-token windows, dense | 0.609 | 0.347 | 0.395 | 0.609 | 6.9 / 12.2 |
| B | AST chunks, dense | 0.779 | 0.584 | 0.625 | 0.779 | 7.4 / 11.6 |
| C | + BM25 (RRF) | 0.917 | 0.720 | 0.765 | 0.917 | 7.5 / 16.5 |
| D | + graph expansion | 0.917 | 0.720 | 0.765 | 0.955 | 7.6 / 14.1 |
| E | + rerank | not run |  |  |  |  |
| F | + router (rerank unavailable) | 0.985 | 0.903 | 0.924 | 0.985 | 1.1 / 13.8 |

![Symbol recall@10 by configuration](docs/assets/recall_by_config.png)

Symbol-level MRR by intent:

| Config | SYMBOL_LOOKUP | RELATIONAL | CONCEPTUAL | USAGE |
|---|---|---|---|---|
| A | 0.297 | 0.348 | 0.265 | 0.495 |
| B | 0.671 | 0.259 | 0.647 | 0.779 |
| C | 0.917 | 0.324 | 0.808 | 0.843 |
| D | 0.917 | 0.324 | 0.808 | 0.843 |
| F | 1.000 | 0.956 | 0.808 | 0.843 |

![MRR by intent and configuration](docs/assets/mrr_by_intent.png)
<!-- results:end -->

Configurations add one component at a time: A fixed windows with dense search, B AST
chunks, C plus BM25, D plus graph expansion (which adds context after the top 10, so it
changes context recall rather than ranking), E plus reranking, F plus the router. Full
tables by intent, latency per stage, index cost and failure analysis are in
[docs/results.md](docs/results.md); methodology and caveats in
[docs/evaluation.md](docs/evaluation.md).

**Not yet measured:** answer quality (LLM-judge correctness and groundedness, citation
validity and precision on the benchmark) and reranking (configuration E). The published run
had no LLM access and could not download reranker weights. The default embedding model has
not been benchmarked either; the run used `all-MiniLM-L6-v2`
([ADR 0006](docs/adr/0006-default-embedding-model.md)).

## Quickstart

### With uv

```bash
git clone https://github.com/sahariya-divyansh/Stratum && cd Stratum
uv sync --extra anthropic
uv run stratum index tests/fixtures/sample_repo --name sample
uv run stratum ask "What calls apply_tax?"
```

The first `index` downloads the default embedding model. `ask` needs an LLM: set
`STRATUM_LLM__API_KEY` for OpenAI, point `STRATUM_LLM__BASE_URL` at any OpenAI-compatible
server (Ollama, vLLM), or use `STRATUM_LLM__PROVIDER=anthropic` with a Claude model. Without
one, `--retrieve-only` shows what would be sent to the model.

Output of the commands below, recorded with the `all-MiniLM-L6-v2` ONNX embedder:

```text
$ stratum index tests/fixtures/sample_repo --name sample
Indexed sample
┌─────────┬─────────────────────────────────────────────────────────────────────────┐
│ commit  │ -                                                                       │
│ files   │ 10 (10 changed, 0 removed)                                              │
│ chunks  │ 39 (39 embedded, 0 deleted)                                             │
│ symbols │ class=7, function=9, interface=1, method=16, module=9, type=1           │
│ edges   │ CALLS=19/35, DEFINES=34/34, IMPORTS=15/19, INHERITS=2/2, REFERENCES=1/3 │
│ time    │ walk=0.00s, parse_chunk=0.04s, embed=1.00s, resolve=0.00s, total=1.05s  │
└─────────┴─────────────────────────────────────────────────────────────────────────┘

$ stratum ask "What calls apply_tax?" --retrieve-only
intent RELATIONAL  relation=callers  targets=apply_tax
┏━━━┳━━━━━━━━━━━━━━━━━━━━━┳━━━━━━━━━━━━━━━━━━━━━━━━┳━━━━━━━━━━━━━━━┳━━━━━━━━┓
┃ # ┃ location            ┃ symbol                 ┃ source        ┃ score  ┃
┡━━━╇━━━━━━━━━━━━━━━━━━━━━╇━━━━━━━━━━━━━━━━━━━━━━━━╇━━━━━━━━━━━━━━━╇━━━━━━━━┩
│ 1 │ shop/cart.py:21-23  │ shop.cart.Cart.total   │ graph:callers │ 0.9000 │
│ 2 │ shop/pricing.py:1-8 │ shop.pricing.apply_tax │ target        │ 0.0000 │
└───┴─────────────────────┴────────────────────────┴───────────────┴────────┘

$ stratum callers apply_tax
callers of shop.pricing.apply_tax (shop/pricing.py:6)
┏━━━━━━━┳━━━━━━━━━━━━━━━━━━━━━━┳━━━━━━━━━━━━━━━━━┳━━━━━━━━━━━━┓
┃ depth ┃ symbol               ┃ location        ┃ confidence ┃
┡━━━━━━━╇━━━━━━━━━━━━━━━━━━━━━━╇━━━━━━━━━━━━━━━━━╇━━━━━━━━━━━━┩
│ 1     │ shop.cart.Cart.total │ shop/cart.py:21 │ 0.90       │
└───────┴──────────────────────┴─────────────────┴────────────┘
```

> Example answer output pending: it will be recorded once the project is run against a
> real LLM.

### With Docker

```bash
cp .env.example .env            # set STRATUM_LLM__* here
docker compose up --build -d    # API and web UI on http://localhost:8000, Qdrant on :6333
curl -X POST localhost:8000/repos -H 'content-type: application/json' \
     -d '{"source": "/repos/sample_repo", "name": "sample"}'
```

Compose mounts `./tests/fixtures` at `/repos`; set `STRATUM_REPOS_DIR` to mount your own
code instead. Git URLs work too (`{"source": "https://github.com/encode/httpx"}`). The image
runs as a non-root user and has a health check on `/health`.

## Configuration

Settings come from `STRATUM_*` environment variables (a `.env` file is read), then
`stratum.toml`, then defaults. Nested keys use `__`. [.env.example](.env.example) lists
every setting; [stratum.example.toml](stratum.example.toml) shows the file form.

| Setting | Default | Purpose |
|---|---|---|
| `STRATUM_DATA_DIR` | `.stratum` | SQLite database, embedded Qdrant, cloned repositories, models |
| `STRATUM_INGEST__INCLUDE` / `__EXCLUDE` | all / vendored and generated files | gitignore-style globs (JSON list) |
| `STRATUM_CHUNKING__STRATEGY` | `ast` | `ast` or `fixed` (the evaluation baseline) |
| `STRATUM_CHUNKING__MAX_CHUNK_TOKENS` | `512` | split threshold for large functions |
| `STRATUM_EMBEDDER__PROVIDER` | `fastembed` | `fastembed`, `onnx`, `sentence-transformers`, `openai`, `hashing` |
| `STRATUM_EMBEDDER__MODEL` | `jinaai/jina-embeddings-v2-base-code` | embedding model |
| `STRATUM_VECTOR_STORE__URL` | unset (embedded) | Qdrant server URL |
| `STRATUM_RETRIEVAL__FINAL_K` | `10` | ranked chunks returned |
| `STRATUM_RETRIEVAL__RRF_K` | `60` | RRF constant |
| `STRATUM_RETRIEVAL__RERANK` | `false` | enable the cross-encoder |
| `STRATUM_RETRIEVAL__RERANK_MODEL` | `BAAI/bge-reranker-base` | cross-encoder model |
| `STRATUM_RETRIEVAL__EXPAND_MAX_ADDED` | `5` | graph neighbors added as context |
| `STRATUM_RETRIEVAL__CONTEXT_BUDGET_TOKENS` | `6000` | context size sent to the LLM |
| `STRATUM_ROUTER__MODE` | `rules` | `rules`, `llm`, `off` |
| `STRATUM_LLM__PROVIDER` | `openai` | `openai` (any compatible endpoint), `anthropic`, `fake` |
| `STRATUM_LLM__MODEL` | `gpt-4.1-mini` | model name; set a Claude model with `anthropic` |
| `STRATUM_LLM__BASE_URL` | `https://api.openai.com/v1` | OpenAI-compatible endpoint |
| `STRATUM_LLM__API_KEY` | unset | API key (Anthropic falls back to `ANTHROPIC_API_KEY`) |

## CLI and API

```text
stratum index <path-or-url> [--name ID] [--update] [--ref REF] [--chunking ast|fixed]
stratum ask "<question>" [--repo ID] [--retrieve-only] [--show-context] [--no-rerank] [--json]
stratum symbols <query> | callers <symbol> | callees <symbol> | stats
stratum serve [--host 127.0.0.1] [--port 8000]
stratum eval run [--configs A,B,F] | eval report
```

| Method and path | Purpose |
|---|---|
| `GET /health` | liveness, version, repository count |
| `GET /repos`, `POST /repos`, `POST /repos/{id}/reindex` | list, index, incrementally re-index |
| `POST /ask` | answer as JSON, or as Server-Sent Events (`retrieval`, `token`, `answer`, `error`) with `"stream": true` or `Accept: text/event-stream` |
| `GET /symbols?q=` | symbol search |
| `GET /graph/{symbol_id}?direction=callers&depth=2` | callers, callees, subclasses or importers |

Errors use RFC 9457 problem details. OpenAPI docs are served at `/docs`; the web UI at `/`.

```bash
curl -N localhost:8000/ask -H 'content-type: application/json' \
     -d '{"question": "What calls apply_tax?", "repo": "sample", "stream": true}'
```

## Reproducing the evaluation

```bash
uv sync --all-groups
make eval    # clone pinned repos, index twice, run configs A-F, write docs/results.md and charts
```

The harness records the embedder, reranker status, LLM and judge models, prompt versions,
seed and repository SHAs in `eval/results/latest.json`. `python -m eval.harness --answers`
adds answer-quality metrics when an LLM is configured. Benchmark items are generated
candidates (`verified: false`); see [docs/evaluation.md](docs/evaluation.md) for how gold
labels are derived independently of Stratum's resolver and how to verify items.

## Design decisions and tradeoffs

| Decision | Tradeoff |
|---|---|
| [Structure-aware chunking](docs/adr/0001-ast-chunking.md) | Better units for retrieval and citations; each language needs an adapter. |
| [SQLite for the graph](docs/adr/0002-sqlite-graph.md) | No service to run; shallow traversals only. |
| [Reciprocal Rank Fusion](docs/adr/0003-rrf-fusion.md) | No score calibration; fused scores carry no absolute meaning. |
| [Heuristic resolution, not LSP](docs/adr/0004-heuristic-resolution.md) | Indexes any checkout without installing it; misses calls through inferred types. |
| [bm25s](docs/adr/0005-bm25-library.md) | In-process and fast with our own tokenizer; index rebuilt in memory per process. |
| [Default embedding model](docs/adr/0006-default-embedding-model.md) | Code-trained and CPU-friendly; not yet benchmarked here. |
| [Rule-based router first](docs/adr/0007-rule-based-router.md) | Deterministic and free; misses paraphrases it was not written for. |

## Limitations

- **Call resolution is heuristic.** Calls through variables whose type is inferred
  (`client = Client(); client.send()`) resolve only when the method name is unique; dynamic
  dispatch and dependency injection are invisible. The resolved share of call sites per
  repository is in the results.
- **The benchmark is unverified and templated.** Gold labels are generated; questions are
  paraphrased docstrings and templates, which favours docstring-matching retrieval and
  makes router accuracy an upper bound. No item has been reviewed by a person yet.
- **Answer quality has not been measured.** The judge, calibration and citation metrics
  exist but have not been run against an LLM.
- **Three languages.** Other files are indexed as plain text windows without a graph.
- **The BM25 index lives in memory** and is rebuilt per process after each re-index.
- **One repository per question.** Cross-repository references are not modelled.
- **No authentication** on the API; run it on a trusted network.

## Roadmap

- Human-verified benchmark items, hand-written questions, and reference answers.
- Answer-quality evaluation with judge calibration; benchmark of the default embedder and
  of reranking.
- Type-resolved call graphs (LSP or SCIP indexes) as an optional, higher-confidence edge
  source.
- More languages (Java, Go, Rust) via adapters.
- Multi-repository cross-references.
- Authentication and multi-tenancy for the API.

## License

[MIT](LICENSE)
