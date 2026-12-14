# 0006. Default embedding model

- Status: accepted
- Date: 2026-12-14

## Context and problem statement

The dense retriever needs an embedding model that understands code and natural-language
questions about code, runs on CPU in the default local setup, and has a license that
allows redistribution in a container.

## Considered options

1. Hosted APIs (OpenAI `text-embedding-3-*`, Voyage code models).
2. `jinaai/jina-embeddings-v2-base-code` (768 dimensions, 8k context, Apache-2.0), via
   FastEmbed's ONNX runtime.
3. `sentence-transformers/all-MiniLM-L6-v2` (384 dimensions, general-purpose text).
4. Larger open code models (for example the 1B+ parameter families) on GPU.

## Decision outcome

Option 2 is the default (`embedder.provider = "fastembed"`). It was trained on code and
paired natural language, runs on CPU without PyTorch, and its long context covers large
chunks without truncation. Hosted APIs (option 1, through the OpenAI-compatible provider)
and sentence-transformers models are available by configuration, and a local ONNX export
can be used with `embedder.provider = "onnx"`.

### Benchmark model differs from the default

The published benchmark run used option 3 through the ONNX provider, because the
environment that produced it could not download weights from the Hugging Face hub; the
model was obtained from a public mirror. [results.md](../results.md) names the model used
for every run. The default model has not been benchmarked yet; when it is, this ADR should
be revisited with both runs side by side.

### Consequences

- Good: no API key needed for indexing; deterministic embeddings.
- Bad: CPU embedding is the slowest indexing stage (see the indexing table in results);
  a GPU or a hosted API is faster for large repositories.
- Bad: changing the model requires re-indexing; the model name is stored per repository
  so a mismatch is visible.
