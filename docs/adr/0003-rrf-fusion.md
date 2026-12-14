# 0003. Reciprocal Rank Fusion for hybrid search

- Status: accepted
- Date: 2026-12-14

## Context and problem statement

Dense search finds code by meaning; BM25 finds exact identifiers and rare tokens. Their
scores live on different scales (cosine similarity in [-1, 1], BM25 unbounded and
query-dependent), so combining them needs either calibration or a rank-based method.

## Considered options

1. Weighted sum of min-max normalized scores.
2. Learned fusion (a model trained on labelled queries).
3. Reciprocal Rank Fusion: `score(d) = sum_i w_i / (k + rank_i(d))` with `k = 60`.

## Decision outcome

Option 3. It needs no calibration and no training data, is stable under changes of
embedding model, and has one parameter with a well-known default. Weights are used in one
place: symbol lookup fuses the symbol-table ranking with BM25 at 2:1 so the definition
stays first.

### Consequences

- Good: adding BM25 to dense search through RRF raises every ranking metric in the
  ablation (configurations B and C in [results](../results.md)).
- Bad: fused scores are compressed and carry no absolute meaning. Anything mixed into the
  ranking afterwards has to account for that; graph expansion therefore appends neighbors
  after the ranked results instead of competing with them (see
  [retrieval.md](../retrieval.md#graph-expansion)).
- Bad: a retriever that is confidently right cannot express it; rank 1 counts the same
  whether it won by a wide margin or not.
