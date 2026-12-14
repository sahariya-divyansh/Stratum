# Retrieval

This page describes what happens between a question and the context handed to the LLM. The
code lives in `src/stratum/retrieval/`. Measured effects of each stage are in
[results.md](results.md).

## Chunks and what gets indexed

Every chunk has two texts:

- `text`: the exact source lines, used for display and citations;
- `embedding_text`: the same lines behind a header that places them in the program:

```text
# path: httpx/_client.py
# symbol: httpx._client.Client.send (method)
# class: Client - "An HTTP client, with connection pooling, HTTP/2, redirects, cookie persistence, etc."
# signature: def send( self, request: Request, *, stream: bool = False, auth: AuthTypes | UseClientDefault | None = USE_CLIENT_DEFAULT, follow_redirects: bool | UseClientDefault = USE_CLIENT_DEFAULT, ) -> Response:
# doc: Send a request.

    def send(
        self,
        request: Request,
        ...
```

Both the dense index and BM25 see the header, so a method body that never mentions its
class name can still be found by it. Chunk kinds are `symbol` (a function or method, or a
part of one), `class_summary` (class signature, docstring, attributes and method
signatures, plus the class header lines), `module` (top-level statements), `text`
(markdown and config files, split on headings) and `window` (the fixed-size baseline).
See [ADR 0001](adr/0001-ast-chunking.md).

## Routing

`RuleRouter` (`router.py`) classifies a question with ordered regular expressions and
extracts identifiers (backticked names, `snake_case`, `camelCase`, `Dotted.names`, `call()`
forms). See [ADR 0007](adr/0007-rule-based-router.md).

| Intent | Example phrasings | Plan |
|---|---|---|
| `SYMBOL_LOOKUP` | "where is X defined", "find the definition of X", "which file contains X" | symbol table + BM25, no dense search |
| `RELATIONAL` | "what calls X", "what does X call", "subclasses of X", "who imports X", "what breaks if I change X" (depth 2) | graph traversal from the resolved target |
| `USAGE` | "how do I", "how to", "example of", "configure" | hybrid search + graph expansion |
| `CONCEPTUAL` | everything else | hybrid search + graph expansion |

Plain words count as identifiers only when the question is phrased as a lookup or a relation
and the word is the name of a real symbol in the repository, so "What calls bootstrap?"
routes to the graph while "How does bootstrapping work?" does not.

With `router.mode = "llm"` the configured LLM returns the intent as JSON; any failure (bad
JSON, unknown label, transport error) falls back to the rules. `router.mode = "off"` sends
every question to hybrid search.

## Strategies

**Symbol lookup.** `SQLiteStore.find_symbols` ranks exact qualified name, exact name,
qualified-name suffix, case-insensitive name and substring matches; a name with no match is
retried with the closest symbol name (difflib, cutoff 0.85) to absorb typos. The symbol
ranking is fused with BM25 using RRF weights 2:1, so the definition stays first while BM25
adds related chunks below it.

**Relational.** The target is resolved like a lookup (preferring classes for subclass
questions and non-module symbols otherwise), then `SQLiteStore.traverse` walks resolved
edges breadth-first up to the plan's depth, keeping the best confidence per symbol.
Results are ordered by `confidence / depth`, and the target's own chunk is appended last so
the answer can show both sides of the relation. Importer questions use the `IMPORTS`
edges. If the target cannot be resolved or has no edges, the plan falls back to hybrid
search.

**Hybrid.** Dense search (Qdrant, cosine) and BM25 run concurrently in threads, 30
candidates each by default, and are fused with Reciprocal Rank Fusion
(`score = sum 1 / (60 + rank)`), see [ADR 0003](adr/0003-rrf-fusion.md). RRF only uses
ranks, so it needs no calibration between cosine similarities and BM25 scores.

The BM25 tokenizer (`index/lexical.py`) splits identifiers into their parts and keeps the
whole: `parseHeaderV2` becomes `parseheaderv2 parse header v2`, `apply_tax` becomes
`apply_tax apply tax`. Symbol names and paths are repeated `lexical_name_boost` times in
each document as a field boost. The index is built from SQLite on first query and cached
until the repository is re-indexed. See [ADR 0005](adr/0005-bm25-library.md).

**Reranking.** When enabled (`retrieval.rerank = true`), a cross-encoder rescores the top
`rerank_candidates` fused results; the rest keep their order below them. The default model
is `BAAI/bge-reranker-base` via FastEmbed. The benchmark could not measure reranking in the
environment where it last ran because the weights could not be downloaded there;
`results.md` records that.

## De-duplication

A chunk is dropped when more than half of its lines are covered by a higher-ranked chunk
from the same file. This removes, for example, a method chunk that sits inside an already
selected window, without dropping neighbors that merely touch.

## Graph expansion

After the top `final_k` results are fixed, the callers, callees (resolved edges with
confidence of at least 0.5, at most `expand_max_neighbors` per seed) and enclosing classes
of the top `expand_top_n` results are looked up. Neighbors that are not already in the
results get the score `seed score x expand_decay x edge confidence`, and the best
`expand_max_added` are appended after the ranked results.

Expansion supplements the context; it does not reorder search results. Two ways of mixing
neighbors into the ranking were tried while building the benchmark:

- appending neighbors to the candidate list before the cut: fused scores are compressed
  (RRF rank 1 and rank 10 differ by a few thousandths), so a neighbor at half its seed's
  score never reached the top 10 and expansion changed nothing;
- adding the neighbor score to candidates that search had already found: neighbors
  overtook the chunks that actually answered the question, and MRR dropped sharply.

Neither variant is in the code, so their runs cannot be reproduced from this commit and are
not quoted. The current design is measured by *context recall* in `results.md`: gold-symbol
recall over everything handed to the generator, ranked results plus expansion.

## Context packing

`pack_context` takes chunks in score order until `context_budget_tokens` is spent, skipping
a chunk that does not fit so a smaller one can still use the budget. Selected chunks are
grouped by file (files ordered by their best chunk) and sorted by line within a file, so the
model reads code in source order. Each block is tagged:

````text
[3] httpx/_client.py:880-934 (httpx._client.Client.send)
```python
def send(self, request, ...):
```
````

## Citations

The answer prompt (`answer@1`) requires a tag after every claim and an explicit "not found
in the indexed code" when the context does not contain the answer. After generation, tags
are parsed (`[3]`, `[2][5]` and `[2, 5]` forms), checked against the tags that were in the
context, and invalid tags are removed from the text. The answer reports
`citation_validity` (valid tags / all tags) and keeps the invalid tags for inspection.
