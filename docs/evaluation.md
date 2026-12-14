# Evaluation

The benchmark measures retrieval on real repositories at pinned commits, across the four
question intents, for each step of the ablation ladder. Numbers are in
[results.md](results.md), which `eval/report.py` generates from the results JSON written by
`eval/harness.py`. Nothing on that page is edited by hand.

## Running it

```bash
make eval                       # harness (re-indexes everything) + report
uv run python -m eval.harness --configs B,C,F --limit 40     # a quicker partial run
uv run python -m eval.report    # rewrite docs/results.md, the charts and the README table
```

The harness clones the repositories in `eval/datasets/repos.yaml` at their pinned SHAs into
`.eval-cache/`, indexes each one twice (structure-aware chunks and fixed windows), runs
every question through every configuration, and writes `eval/results/latest.json`. The
embedder, reranker and LLM come from the normal settings (`STRATUM_*` variables or
`stratum.toml`) and are recorded in the results. Without `--reindex`, indexes in
`.eval-cache/` are reused when the commit, embedder and chunking strategy match; `make eval`
always re-indexes so chunker changes are never measured against stale indexes.

Retrieval is deterministic for a fixed index, model and configuration. The dataset
generator and the harness use seed 7.

## Repositories

| Repository | Language | Indexed paths |
|---|---|---|
| [encode/httpx](https://github.com/encode/httpx) | Python | `httpx/**` |
| [pallets/click](https://github.com/pallets/click) | Python | `src/click/**` |
| [sindresorhus/got](https://github.com/sindresorhus/got) | TypeScript | `source/**` |

Only library sources are indexed, so the benchmark measures retrieval over production code
rather than test suites. Exact SHAs are in `eval/datasets/repos.yaml` and in every results
file.

## Dataset

`eval/datasets/benchmark.jsonl` holds one question per line:

```json
{"id": "click-relational-03", "repo": "click", "question": "Which functions call _resolve_incomplete?",
 "intent": "RELATIONAL", "gold_symbols": ["click.shell_completion.ShellComplete.get_completions"],
 "gold_files": ["src/click/shell_completion.py"], "source": "python-calls", "verified": false,
 "reference_answer": null, "relation": "callers"}
```

`python -m eval.build_dataset` generates candidate items from the checkouts:

| Intent | How questions and gold labels are produced |
|---|---|
| `SYMBOL_LOOKUP` | A definition whose name is unique in the repository and looks like code (CamelCase, snake_case); the gold is that definition. |
| `RELATIONAL` | Callers of a unique function (1 to 5 callers), subclasses of a class, or callees of a function; the gold is every matching definition. |
| `USAGE` | The first sentence of a public function's docstring, rewritten as "How do I ...?"; the gold is that function. |
| `CONCEPTUAL` | The same for private helpers ("How does httpx ...?"), or the summary of a class or type docstring when the repository documents types rather than functions; the gold is that definition. |

### Gold labels are derived independently of Stratum's resolver

Grading the graph against labels produced by the same graph would measure nothing. The
generator therefore does not use Stratum's resolver:

- Python repositories are analysed with the standard library `ast` module: definitions,
  base classes and call sites, matched by name.
- TypeScript repositories use the syntax tree from the same tree-sitter grammar, but only
  exact name matches: a call site counts as calling `f` when the callee name is `f` and `f`
  is defined exactly once in the repository. No import, scope or receiver resolution is
  involved.

Both rules are simpler than Stratum's resolver, so they produce some wrong labels: see the
failure analysis below.

### Known biases

- **Docstring wording.** Usage and conceptual questions are paraphrases of docstrings, and
  the enrichment header embeds the docstring summary. Retrievers that match docstring
  wording are favoured. Real questions use the asker's vocabulary, not the author's.
- **Template phrasing.** Questions come from a small set of templates. The rule-based
  router was written for the same phrasings, so its accuracy on this benchmark (100%) is an
  upper bound, not an estimate for real questions.
- **Single gold for duplicated behaviour.** Where several definitions share a docstring
  (sync and async twins, module-level helpers that mirror client methods), the generated
  gold lists only one of them.
- **No answer-quality labels yet.** `reference_answer` is empty for every item.

### Verifying items

Every generated item starts with `"verified": false`. A reviewer checks that the question
reads naturally, that the intent is right, and that the gold symbols and files are correct
and complete (adding equally valid alternatives), then sets `"verified": true`. As soon as
any item is verified, the harness scores verified items only; until then it scores all
items and every report carries an "unverified" banner. The current dataset has no verified
items.

## Metrics

**Hit rule.** A retrieved chunk is relevant to a gold symbol when both are in the same file
and the chunk either contains the symbol's definition line or lies entirely inside the
symbol's line range. The second case credits the parts of a long function and the methods
of a gold class. The rule only uses line ranges, so structure-aware chunks and fixed
windows are judged the same way: a window that contains `def send(` counts, a window that
only contains the end of `send` does not.

| Metric | Definition |
|---|---|
| Recall@k (symbol) | Share of gold symbols hit by at least one of the top k chunks. |
| MRR (symbol) | 1 / rank of the first chunk that hits any gold symbol, 0 if none in the top 10. |
| nDCG@10 (symbol) | Binary gain, each gold symbol credited once at its first hit; ideal DCG assumes min(gold count, 10) hits at the top. |
| File-level R@5, MRR | The same with gold files and chunk paths. |
| Context recall | Share of gold symbols hit anywhere in what the generator receives: the ranked chunks plus graph-expansion neighbors. |
| Latency p50, p95 | Per stage (`route`, `symbol_table`, `graph`, `lexical`, `hybrid`, `rerank`, `graph_expand`, `dedupe`) and `total`, nearest-rank percentiles, measured in-process. Answer generation, when run, is reported separately. |
| Index cost | Files, chunks, symbols, resolved share of call sites, parse/embed/total seconds and vector storage, per repository and chunking strategy. |
| Router accuracy | Rule router intent against the labelled intent, with a confusion matrix. |

### Ablations

| Config | Index | Retrieval |
|---|---|---|
| A | fixed 512-token windows, 64 overlap | dense only |
| B | structure-aware chunks | dense only |
| C | structure-aware chunks | dense + BM25, RRF |
| D | structure-aware chunks | C + graph expansion |
| E | structure-aware chunks | D + cross-encoder reranking |
| F | structure-aware chunks | E + router (per-intent strategies) |

A to E use one fixed plan for every question; F lets the router choose. When no reranker
can be loaded, E is skipped and F runs without reranking; the report says so.

Graph expansion appends neighbors after the ranked results instead of reordering them
(see [retrieval.md](retrieval.md#graph-expansion)), so C and D have identical ranking
metrics by construction. Its effect shows in context recall, and the comparison is not at
an equal chunk budget: D hands the generator about four more chunks than C.

### Answer quality

With `--answers`, the harness also generates an answer for every item with the full
system, and records:

- **citation validity**: share of cited tags that exist in the provided context (invalid
  tags are stripped from the answer, and recorded);
- **citation precision**: share of valid citations whose chunk hits a gold symbol or file;
- **judge scores**: correctness and groundedness from 1 to 5 by an LLM judge
  (`eval/judge.py`, prompt `judge@1`), given the question, gold locations, any reference
  answer, the excerpts and the answer.

Judge scores are only meaningful next to their agreement with people. Put human ratings
for a subset in `eval/datasets/judge_calibration.jsonl` (`id`, `human_correctness`,
`human_groundedness`) and run `python -m eval.judge --calibrate eval/results/answers.jsonl`
for exact agreement, agreement within one point, and Cohen's kappa per axis.

The published results contain no answer-quality numbers: the environment that produced
them had no LLM access, so the report marks the section as not measured. No calibration
ratings exist yet either.

## Environment of the published run

- Embedder: `all-MiniLM-L6-v2` through the local ONNX provider, not the default
  `jina-embeddings-v2-base-code`; the Hugging Face hub was unreachable and the model came
  from a public mirror ([ADR 0006](adr/0006-default-embedding-model.md)).
- Reranker: unavailable for the same reason, so configuration E was not measured.
- LLM: none, so answer quality, citation metrics and judge agreement were not measured.

## Failure analysis

`results.md` lists every item that the full system (F) does not answer at rank 1, grouped by
likely cause, with the top results returned. Reading those cases in the published run:

- **Duplicated behaviour scored as a miss.** The largest group of remaining misses are
  questions where several definitions do the same thing. "How does httpx send a HEAD
  request?" has the gold `httpx._api.head`; `Client.head` and `AsyncClient.head` rank above
  it with near-identical docstrings. "How can I read and return the response content?" has
  the gold `Response.aread`, and `Response.read` ranks first. "How can I return all items in
  the query params?" has the gold `QueryParams.multi_items`, and `QueryParams.items`, whose
  docstring starts with the same sentence, ranks above it. These are labelling gaps, the
  reason verification adds alternatives to the gold.
- **Wrong generated labels.** For "What does `searchParams` call?" in got, the gold includes
  `wrapQuickLruIfNeeded.delete` because the TypeScript rule matched
  `searchParameters.delete(key)` by name. The call is `URLSearchParams.delete`, which is
  not in the repository. Unique-name matching mistakes library methods for local ones.
- **Vague questions.** "How does httpx send an HTTP request?" (gold `httpx._api.request`)
  retrieves `BaseTransport.handle_request` and the client methods, arguably better answers
  than the gold. Docstring-derived questions that are too generic have no single right
  location.
- **A real chunking defect, found here and fixed.** An earlier run missed "Which part of got
  models a function to handle options and returns a Request object?" because the JSDoc
  comment above `HandlerFunction` landed in the previous chunk, separated from the type it
  documents. Doc comments are now part of the definition's range
  (`LanguageAdapter.leading_doc`) and the item ranks first.
- **Relational questions without the graph.** Configurations A to D answer relational
  questions poorly (see the RELATIONAL table): callers rarely mention the callee's
  purpose, so neither embeddings nor BM25 rank them first. Fixed windows do slightly better
  than AST chunks there, plausibly because a window around the definition also contains
  nearby callers in the same file. Graph traversal (F) is what fixes this intent.

## Reproducing a different setup

- Default embedder: unset the `STRATUM_EMBEDDER__*` overrides and run `make eval`.
- With reranking: `STRATUM_RETRIEVAL__RERANK_MODEL=...` (any FastEmbed cross-encoder);
  the harness tries to load it and runs E when it succeeds.
- With answers: set `STRATUM_LLM__PROVIDER`, `STRATUM_LLM__MODEL` and the key, then
  `uv run python -m eval.harness --answers [--judge-model ...]`.
