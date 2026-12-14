"""Cross-encoder reranking behind the :class:`Reranker` protocol."""

from __future__ import annotations

from collections.abc import Sequence
from pathlib import Path
from typing import Protocol

from stratum.config import RetrievalSettings


class Reranker(Protocol):
    name: str

    def score(self, query: str, documents: Sequence[str]) -> list[float]: ...


class FastEmbedReranker:
    def __init__(self, model: str, cache_dir: Path | None = None):
        from fastembed.rerank.cross_encoder import TextCrossEncoder

        self.name = model
        self._model = TextCrossEncoder(
            model_name=model, cache_dir=str(cache_dir) if cache_dir else None
        )

    def score(self, query: str, documents: Sequence[str]) -> list[float]:
        return [float(s) for s in self._model.rerank(query, list(documents))]


class SentenceTransformerReranker:
    def __init__(self, model: str):
        from sentence_transformers import CrossEncoder

        self.name = model
        self._model = CrossEncoder(model)

    def score(self, query: str, documents: Sequence[str]) -> list[float]:
        scores = self._model.predict([(query, doc) for doc in documents])
        return [float(s) for s in scores]


def create_reranker(settings: RetrievalSettings, cache_dir: Path | None = None) -> Reranker:
    if settings.rerank_provider == "sentence-transformers":
        return SentenceTransformerReranker(settings.rerank_model)
    return FastEmbedReranker(settings.rerank_model, cache_dir)
