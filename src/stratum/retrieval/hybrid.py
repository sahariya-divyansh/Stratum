"""Dense plus lexical retrieval fused with Reciprocal Rank Fusion."""

from __future__ import annotations

import asyncio
from collections.abc import Sequence

from stratum.index.embedder import Embedder
from stratum.index.lexical import LexicalIndex
from stratum.index.vector_store import VectorStore

Ranking = list[tuple[str, float]]


def rrf_fuse(
    rankings: Sequence[Ranking],
    k: int = 60,
    weights: Sequence[float] | None = None,
) -> Ranking:
    """Reciprocal Rank Fusion: ``score(d) = sum_i w_i / (k + rank_i(d))``.

    Ranks are 1-based. Only positions matter, which is why RRF needs no score calibration
    between retrievers (``docs/adr/0003-rrf-fusion.md``). Ties break on id for determinism.
    """
    weights = weights or [1.0] * len(rankings)
    if len(weights) != len(rankings):
        raise ValueError("weights and rankings must have the same length")
    scores: dict[str, float] = {}
    for ranking, weight in zip(rankings, weights, strict=True):
        for rank, (doc_id, _) in enumerate(ranking, start=1):
            scores[doc_id] = scores.get(doc_id, 0.0) + weight / (k + rank)
    return sorted(scores.items(), key=lambda item: (-item[1], item[0]))


class HybridRetriever:
    def __init__(self, embedder: Embedder, vectors: VectorStore, rrf_k: int = 60):
        self.embedder = embedder
        self.vectors = vectors
        self.rrf_k = rrf_k

    def dense(self, repo_id: str, query: str, k: int) -> Ranking:
        return self.vectors.search(repo_id, self.embedder.embed_query(query), k)

    async def search(
        self,
        repo_id: str,
        query: str,
        lexical: LexicalIndex | None,
        dense_k: int,
        lexical_k: int,
        use_dense: bool = True,
        use_lexical: bool = True,
    ) -> tuple[Ranking, dict[str, Ranking]]:
        """Run the enabled retrievers concurrently and fuse their rankings."""
        tasks: dict[str, asyncio.Future[Ranking]] = {}
        if use_dense:
            tasks["dense"] = asyncio.ensure_future(
                asyncio.to_thread(self.dense, repo_id, query, dense_k)
            )
        if use_lexical and lexical is not None:
            tasks["lexical"] = asyncio.ensure_future(
                asyncio.to_thread(lexical.search, query, lexical_k)
            )
        results = dict(zip(tasks, await asyncio.gather(*tasks.values()), strict=True))
        if len(results) == 1:
            only = next(iter(results.values()))
            return only, results
        return rrf_fuse(list(results.values()), k=self.rrf_k), results
