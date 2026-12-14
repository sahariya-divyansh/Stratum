"""Wiring: build the store, indexes, models, and engines from :class:`Settings`.

Models load lazily so commands that only read the graph (``symbols``, ``callers``) start
instantly and work without embedding weights.
"""

from __future__ import annotations

from functools import cached_property

from stratum.config import Settings
from stratum.generation.answer import AnswerEngine, LLMIntentClassifier
from stratum.generation.llm import LLMClient, create_llm
from stratum.graph.store import SQLiteStore
from stratum.index.embedder import Embedder, create_embedder
from stratum.index.indexer import Indexer
from stratum.index.vector_store import QdrantVectorStore, VectorStore
from stratum.retrieval.pipeline import RetrievalPipeline
from stratum.retrieval.reranker import Reranker, create_reranker
from stratum.retrieval.router import LLMRouter, RuleRouter


class Services:
    def __init__(
        self,
        settings: Settings,
        *,
        store: SQLiteStore | None = None,
        vectors: VectorStore | None = None,
        embedder: Embedder | None = None,
        llm: LLMClient | None = None,
        reranker: Reranker | None = None,
    ):
        self.settings = settings
        if store is not None:
            self.__dict__["store"] = store
        if vectors is not None:
            self.__dict__["vectors"] = vectors
        if embedder is not None:
            self.__dict__["embedder"] = embedder
        if llm is not None:
            self.__dict__["llm"] = llm
        if reranker is not None:
            self.__dict__["reranker"] = reranker

    @cached_property
    def store(self) -> SQLiteStore:
        return SQLiteStore(self.settings.db_path)

    @cached_property
    def vectors(self) -> VectorStore:
        cfg = self.settings.vector_store
        if cfg.url:
            key = cfg.api_key.get_secret_value() if cfg.api_key else None
            return QdrantVectorStore.remote(cfg.url, key)
        return QdrantVectorStore.local(self.settings.qdrant_path)

    @cached_property
    def embedder(self) -> Embedder:
        return create_embedder(self.settings.embedder, self.settings.data_dir / "models")

    @cached_property
    def llm(self) -> LLMClient:
        return create_llm(self.settings.llm)

    @cached_property
    def reranker(self) -> Reranker | None:
        if not self.settings.retrieval.rerank:
            return None
        return create_reranker(self.settings.retrieval, self.settings.data_dir / "models")

    @cached_property
    def indexer(self) -> Indexer:
        return Indexer(self.settings, self.store, self.vectors, self.embedder)

    @cached_property
    def pipeline(self) -> RetrievalPipeline:
        router: RuleRouter | LLMRouter = RuleRouter(self.settings.retrieval)
        if self.settings.router.mode == "llm":
            router = LLMRouter(self.settings.retrieval, LLMIntentClassifier(self.llm))
        return RetrievalPipeline(
            self.settings, self.store, self.vectors, self.embedder, self.reranker, router
        )

    @cached_property
    def answers(self) -> AnswerEngine:
        return AnswerEngine(self.settings, self.pipeline, self.llm)

    def close(self) -> None:
        if "vectors" in self.__dict__ and isinstance(self.vectors, QdrantVectorStore):
            self.vectors.close()
        if "store" in self.__dict__:
            self.store.close()
