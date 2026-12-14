"""One-hop graph expansion around the strongest retrieval hits.

Search finds the function that matches the question; the code that explains it often
lives next door in the call graph. Expansion looks at the callers, callees, and enclosing
class of the top hits and returns the ones search did not already return, scored
``seed score x decay x edge confidence``.

Neighbors supplement the ranked results instead of being merged into them: the pipeline
appends them after the top ``final_k`` so they reach the generator's context without
displacing search hits. Merging was measured both ways on the benchmark (appending into
the ranked list never reached the top 10; adding the neighbor score to candidates pushed
neighbors above the real hits), see ``docs/retrieval.md``.
"""

from __future__ import annotations

from stratum.graph.store import SQLiteStore
from stratum.models import EdgeKind, RetrievedChunk, SymbolKind

MIN_EDGE_CONFIDENCE = 0.5


def graph_neighbors(
    store: SQLiteStore,
    items: list[RetrievedChunk],
    top_n: int,
    decay: float,
    max_neighbors: int,
) -> list[RetrievedChunk]:
    """Chunks of graph neighbors of ``items[:top_n]`` that are not in ``items``, best first."""
    present = {item.chunk.id for item in items}
    covered = {sid for item in items for sid in item.chunk.symbol_ids}
    seeds = items[:top_n]
    seed_symbols = {sid: item for item in seeds for sid in item.chunk.symbol_ids}
    symbols = store.symbols_by_ids(list(seed_symbols))
    neighbor_scores: dict[str, tuple[float, str]] = {}

    def offer(symbol_id: str | None, score: float, why: str) -> None:
        if symbol_id is None or symbol_id in covered:
            return
        if symbol_id not in neighbor_scores or neighbor_scores[symbol_id][0] < score:
            neighbor_scores[symbol_id] = (score, why)

    outgoing = store.edges_from(list(seed_symbols), EdgeKind.CALLS)
    incoming = store.edges_to(list(seed_symbols), EdgeKind.CALLS)
    per_seed: dict[str, int] = {}
    for edge in sorted(outgoing + incoming, key=lambda e: -e.confidence):
        if edge.confidence < MIN_EDGE_CONFIDENCE or edge.dst_id is None:
            continue
        seed_id = edge.src_id if edge.src_id in seed_symbols else edge.dst_id
        other = edge.dst_id if seed_id == edge.src_id else edge.src_id
        if per_seed.get(seed_id, 0) >= max_neighbors:
            continue
        per_seed[seed_id] = per_seed.get(seed_id, 0) + 1
        direction = "callee" if seed_id == edge.src_id else "caller"
        offer(other, seed_symbols[seed_id].score * decay * edge.confidence, direction)

    for sid, sym in symbols.items():
        if sym.kind is SymbolKind.METHOD and sym.parent_id:
            offer(sym.parent_id, seed_symbols[sid].score * decay, "parent_class")

    if not neighbor_scores:
        return []
    chunk_map = store.chunks_for_symbols(list(neighbor_scores))
    added: list[RetrievedChunk] = []
    for sid, (score, why) in neighbor_scores.items():
        chunks = chunk_map.get(sid)
        if not chunks or chunks[0].id in present:
            continue
        present.add(chunks[0].id)
        added.append(
            RetrievedChunk(
                chunk=chunks[0], score=score, stage_scores={"graph": score}, source=f"graph:{why}"
            )
        )
    return sorted(added, key=lambda r: (-r.score, r.chunk.id))
