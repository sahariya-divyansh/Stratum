# 0001. Structure-aware chunking

- Status: accepted
- Date: 2026-12-14

## Context and problem statement

Retrieval quality is bounded by the unit of retrieval. Fixed token windows cut functions in
half, mix unrelated definitions in one chunk, and give the reader no indication of where a
fragment belongs. A question about a method needs the whole method, plus the knowledge that
it belongs to a given class in a given module.

## Considered options

1. Fixed token windows with overlap (the common default in RAG libraries).
2. Line-based splitting on blank lines or indentation.
3. Syntax-tree chunks: one chunk per function or method, a summary per class, module-level
   code grouped, with oversized units split at statement boundaries.

## Decision outcome

Option 3, using tree-sitter. Each chunk carries an enrichment header (path, qualified name,
kind, enclosing class and its docstring summary, signature, docstring summary) that is
embedded and BM25-indexed but not shown as code. Small adjacent units are merged up to
`min_chunk_tokens` so a file of one-line helpers does not become dozens of tiny vectors.
Oversized units split at top-level statements, and each part repeats the signature in its
header. Doc comments that precede a definition (JSDoc) are part of the definition's range.

Option 1 is kept as `chunking.strategy = "fixed"`: it is the baseline in the ablation study
(configuration A).

### Consequences

- Good: chunks map to symbols, which makes graph expansion, citations by symbol name and
  symbol-level evaluation possible.
- Good: on the benchmark, AST chunks beat fixed windows under the same dense retriever
  (configurations A and B in [results](../results.md)).
- Bad: every language needs an adapter and a query file ([guide](../adding-a-language.md));
  unsupported files fall back to line windows (markdown splits at headings).
- Bad: more chunks per repository than fixed windows, so more vectors to store and embed
  (see the indexing table in results).
