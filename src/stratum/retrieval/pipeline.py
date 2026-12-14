"""The retrieval pipeline: route, retrieve by strategy, fuse, expand, rerank, deduplicate."""

from __future__ import annotations

import difflib
import threading
import time
from dataclasses import dataclass, field

from stratum.config import Settings
from stratum.graph.store import GraphHit, SQLiteStore
from stratum.index.embedder import Embedder
from stratum.index.lexical import LexicalIndex
from stratum.index.vector_store import VectorStore
from stratum.logging import get_logger
from stratum.models import Chunk, Intent, QueryPlan, Relation, RetrievedChunk, Symbol, SymbolKind
from stratum.retrieval.graph_expand import graph_neighbors
from stratum.retrieval.hybrid import HybridRetriever, Ranking, rrf_fuse
from stratum.retrieval.reranker import Reranker
from stratum.retrieval.router import LLMRouter, RuleRouter, default_plan

log = get_logger(__name__)

_OVERLAP_DROP_RATIO = 0.5


@dataclass
class RetrievalResult:
    """Ranked results, plus graph neighbors that only supplement the generator's context."""

    plan: QueryPlan
    items: list[RetrievedChunk]
    timings_ms: dict[str, float] = field(default_factory=dict)
    target: Symbol | None = None
    graph_hits: list[GraphHit] = field(default_factory=list)
    expansion: list[RetrievedChunk] = field(default_factory=list)

    @property
    def context_items(self) -> list[RetrievedChunk]:
        return self.items + self.expansion


class RepoNotFoundError(LookupError):
    pass


def dedupe_overlaps(items: list[RetrievedChunk]) -> list[RetrievedChunk]:
    """Drop chunks mostly covered by a higher-ranked chunk from the same file."""
    kept: list[RetrievedChunk] = []
    for item in items:
        c = item.chunk
        span = c.end_line - c.start_line + 1
        redundant = False
        for other in kept:
            o = other.chunk
            if o.path != c.path:
                continue
            overlap = min(o.end_line, c.end_line) - max(o.start_line, c.start_line) + 1
            if overlap > 0 and overlap / span > _OVERLAP_DROP_RATIO:
                redundant = True
                break
        if not redundant:
            kept.append(item)
    return kept


class RetrievalPipeline:
    def __init__(
        self,
        settings: Settings,
        store: SQLiteStore,
        vectors: VectorStore,
        embedder: Embedder,
        reranker: Reranker | None = None,
        router: RuleRouter | LLMRouter | None = None,
    ):
        self.settings = settings
        self.store = store
        self.embedder = embedder
        self.reranker = reranker
        self.router = router or RuleRouter(settings.retrieval)
        self.hybrid = HybridRetriever(embedder, vectors, settings.retrieval.rrf_k)
        self._lexical: dict[str, tuple[str, LexicalIndex]] = {}
        self._lexical_lock = threading.Lock()

    async def plan(self, question: str, repo_id: str | None = None) -> QueryPlan:
        if self.settings.router.mode == "off":
            return default_plan(self.settings.retrieval)
        if repo_id is None:
            return await self.router.plan(question)
        return await self.router.plan(question, lambda name: self.store.has_symbol(repo_id, name))

    def lexical_index(self, repo_id: str) -> LexicalIndex:
        repo = self.store.get_repo(repo_id)
        if repo is None:
            raise RepoNotFoundError(repo_id)
        with self._lexical_lock:
            cached = self._lexical.get(repo_id)
            if cached is not None and cached[0] == repo.indexed_at:
                return cached[1]
            chunks = self.store.chunks(repo_id)
            symbols = {s.id: s for s in self.store.symbols(repo_id)}
            index = LexicalIndex.build(chunks, symbols, self.settings.retrieval.lexical_name_boost)
            self._lexical[repo_id] = (repo.indexed_at, index)
            return index

    async def retrieve(
        self, question: str, repo_id: str, plan: QueryPlan | None = None
    ) -> RetrievalResult:
        if self.store.get_repo(repo_id) is None:
            raise RepoNotFoundError(repo_id)
        timings: dict[str, float] = {}
        t0 = time.perf_counter()
        plan = plan or await self.plan(question, repo_id)
        timings["route"] = _ms(t0)
        result = RetrievalResult(plan=plan, items=[], timings_ms=timings)

        items: list[RetrievedChunk] = []
        if plan.intent is Intent.SYMBOL_LOOKUP and plan.use_symbol_table:
            items = await self._symbol_lookup(question, repo_id, plan, timings)
        elif plan.intent is Intent.RELATIONAL and plan.use_graph_traversal:
            items = self._relational(repo_id, plan, timings, result)
        searched = not items
        if searched:
            items = await self._hybrid(question, repo_id, plan, timings)

        t0 = time.perf_counter()
        result.items = dedupe_overlaps(items)[: plan.final_k]
        timings["dedupe"] = _ms(t0)

        cfg = self.settings.retrieval
        if searched and plan.use_graph_expansion and result.items:
            t0 = time.perf_counter()
            neighbors = graph_neighbors(
                self.store,
                result.items,
                cfg.expand_top_n,
                cfg.expand_decay,
                cfg.expand_max_neighbors,
            )
            kept = dedupe_overlaps(result.items + neighbors)[len(result.items) :]
            result.expansion = kept[: cfg.expand_max_added]
            timings["graph_expand"] = _ms(t0)
        timings["total"] = sum(v for k, v in timings.items() if k != "total")
        return result

    def _resolve_symbols(self, repo_id: str, names: list[str], limit: int = 3) -> list[Symbol]:
        found: list[Symbol] = []
        for name in names:
            matches = self.store.find_symbols(repo_id, name, limit=limit)
            if not matches:
                leaf = name.rsplit(".", 1)[-1]
                pool = self.store.symbol_names(repo_id)
                close = difflib.get_close_matches(
                    leaf, sorted({n for _, n in pool}), n=1, cutoff=0.85
                )
                if close:
                    matches = self.store.find_symbols(repo_id, close[0], limit=limit)
            found.extend(m for m in matches if m not in found)
        return found

    async def _symbol_lookup(
        self, question: str, repo_id: str, plan: QueryPlan, timings: dict[str, float]
    ) -> list[RetrievedChunk]:
        t0 = time.perf_counter()
        symbols = self._resolve_symbols(repo_id, plan.target_symbols)
        chunk_map = self.store.chunks_for_symbols([s.id for s in symbols])
        symbol_ranking: Ranking = []
        chunks: dict[str, Chunk] = {}
        for i, sym in enumerate(symbols):
            for chunk in chunk_map.get(sym.id, [])[:1]:
                if chunk.id not in chunks:
                    chunks[chunk.id] = chunk
                    symbol_ranking.append((chunk.id, 1.0 / (i + 1)))
        timings["symbol_table"] = _ms(t0)
        if not symbol_ranking:
            return []
        t0 = time.perf_counter()
        lexical = self.lexical_index(repo_id).search(question, plan.lexical_k)
        timings["lexical"] = _ms(t0)
        fused = rrf_fuse(
            [symbol_ranking, lexical], k=self.settings.retrieval.rrf_k, weights=[2.0, 1.0]
        )
        missing = [cid for cid, _ in fused if cid not in chunks]
        chunks.update(self.store.chunks_by_ids(missing))
        sym_scores, lex_scores = dict(symbol_ranking), dict(lexical)
        out = []
        for cid, score in fused:
            if cid not in chunks:
                continue
            stages = {"rrf": score}
            if cid in sym_scores:
                stages["symbol"] = sym_scores[cid]
            if cid in lex_scores:
                stages["lexical"] = lex_scores[cid]
            out.append(
                RetrievedChunk(
                    chunk=chunks[cid],
                    score=score,
                    stage_scores=stages,
                    source="symbol" if cid in sym_scores else "lexical",
                )
            )
        return out

    def _relational(
        self,
        repo_id: str,
        plan: QueryPlan,
        timings: dict[str, float],
        result: RetrievalResult,
    ) -> list[RetrievedChunk]:
        t0 = time.perf_counter()
        candidates = self._resolve_symbols(repo_id, plan.target_symbols, limit=5)
        relation = plan.relation or Relation.CALLERS
        target = _pick_target(candidates, relation)
        timings["symbol_table"] = _ms(t0)
        if target is None:
            return []
        t0 = time.perf_counter()
        if relation is Relation.IMPORTERS:
            hits = self.store.importers(target, plan.depth)
        else:
            hits = self.store.traverse(target.id, relation, plan.depth)
        timings["graph"] = _ms(t0)
        result.target, result.graph_hits = target, hits

        chunk_map = self.store.chunks_for_symbols([h.symbol.id for h in hits] + [target.id])
        out: list[RetrievedChunk] = []
        seen: set[str] = set()
        for hit in hits:
            for chunk in chunk_map.get(hit.symbol.id, [])[:1]:
                if chunk.id in seen:
                    continue
                seen.add(chunk.id)
                score = hit.confidence / hit.depth
                out.append(
                    RetrievedChunk(
                        chunk=chunk,
                        score=score,
                        stage_scores={"graph": score},
                        source=f"graph:{hit.via}",
                    )
                )
        if not out:
            return []
        out.sort(key=lambda r: (-r.score, r.chunk.path, r.chunk.start_line))
        for chunk in chunk_map.get(target.id, [])[:1]:
            if chunk.id not in seen:
                out.append(
                    RetrievedChunk(
                        chunk=chunk, score=0.0, stage_scores={"graph": 0.0}, source="target"
                    )
                )
        return out

    async def _hybrid(
        self, question: str, repo_id: str, plan: QueryPlan, timings: dict[str, float]
    ) -> list[RetrievedChunk]:
        t0 = time.perf_counter()
        lexical = self.lexical_index(repo_id) if plan.use_lexical else None
        fused, per_retriever = await self.hybrid.search(
            repo_id,
            question,
            lexical,
            plan.dense_k,
            plan.lexical_k,
            use_dense=plan.use_dense,
            use_lexical=plan.use_lexical,
        )
        timings["hybrid"] = _ms(t0)
        chunks = self.store.chunks_by_ids([cid for cid, _ in fused])
        stage_lookup = {name: dict(r) for name, r in per_retriever.items()}
        items = []
        for cid, score in fused:
            if cid not in chunks:
                continue
            stages = {name: scores[cid] for name, scores in stage_lookup.items() if cid in scores}
            if len(per_retriever) > 1:
                stages["rrf"] = score
            items.append(
                RetrievedChunk(chunk=chunks[cid], score=score, stage_scores=stages, source="hybrid")
            )

        cfg = self.settings.retrieval
        if plan.use_rerank and self.reranker is not None and items:
            t0 = time.perf_counter()
            head, tail = items[: cfg.rerank_candidates], items[cfg.rerank_candidates :]
            scores = self.reranker.score(question, [r.chunk.embedding_text for r in head])
            reranked = []
            for item, s in zip(head, scores, strict=True):
                reranked.append(
                    item.model_copy(
                        update={"score": s, "stage_scores": {**item.stage_scores, "rerank": s}}
                    )
                )
            reranked.sort(key=lambda r: (-r.score, r.chunk.id))
            floor = min((r.score for r in reranked), default=0.0)
            items = reranked + [
                t.model_copy(update={"score": floor - 1.0 - i}) for i, t in enumerate(tail)
            ]
            timings["rerank"] = _ms(t0)
        return items


def _pick_target(candidates: list[Symbol], relation: Relation) -> Symbol | None:
    if not candidates:
        return None
    if relation is Relation.SUBCLASSES:
        typed = [s for s in candidates if s.kind in (SymbolKind.CLASS, SymbolKind.INTERFACE)]
        return typed[0] if typed else candidates[0]
    if relation is Relation.IMPORTERS:
        return candidates[0]
    callable_ = [s for s in candidates if s.kind is not SymbolKind.MODULE]
    return callable_[0] if callable_ else candidates[0]


def _ms(start: float) -> float:
    return round((time.perf_counter() - start) * 1000, 3)
