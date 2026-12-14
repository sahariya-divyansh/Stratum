"""Retrieval and routing metrics.

A retrieved chunk *hits* a gold symbol when both are in the same file and either the chunk
contains the symbol's definition line or the chunk lies entirely inside the symbol's span.
The second case credits parts of a long function and the methods of a gold class
(descendant matching). The rule only uses line ranges, so it treats structure-aware chunks
and fixed-size windows the same way.
"""

from __future__ import annotations

import math
from collections import Counter
from collections.abc import Iterable, Sequence
from dataclasses import dataclass


@dataclass(frozen=True)
class Span:
    path: str
    start: int
    end: int


def hits_symbol(chunk: Span, gold: Span) -> bool:
    if chunk.path != gold.path:
        return False
    if chunk.end < gold.start or chunk.start > gold.end:
        return False
    contains_definition = chunk.start <= gold.start <= chunk.end
    inside = gold.start <= chunk.start and chunk.end <= gold.end
    return contains_definition or inside


def matched_targets(ranked: Sequence[Span], gold: dict[str, list[Span]]) -> list[set[str]]:
    """For each ranked chunk, the gold symbol names it hits."""
    return [
        {name for name, spans in gold.items() if any(hits_symbol(chunk, s) for s in spans)}
        for chunk in ranked
    ]


def matched_files(ranked: Sequence[Span], gold_files: Iterable[str]) -> list[set[str]]:
    wanted = set(gold_files)
    return [{c.path} & wanted for c in ranked]


def recall_at(matches: Sequence[set[str]], n_gold: int, k: int) -> float:
    if n_gold == 0:
        return 0.0
    found: set[str] = set().union(*matches[:k]) if matches[:k] else set()
    return len(found) / n_gold


def reciprocal_rank(matches: Sequence[set[str]]) -> float:
    for rank, m in enumerate(matches, start=1):
        if m:
            return 1.0 / rank
    return 0.0


def ndcg_at(matches: Sequence[set[str]], n_gold: int, k: int) -> float:
    """Binary-gain nDCG where a gold target is credited only the first time it appears."""
    if n_gold == 0:
        return 0.0
    seen: set[str] = set()
    dcg = 0.0
    for rank, m in enumerate(matches[:k], start=1):
        new = m - seen
        if new:
            dcg += 1.0 / math.log2(rank + 1)
            seen |= new
    ideal = sum(1.0 / math.log2(r + 1) for r in range(1, min(n_gold, k) + 1))
    return dcg / ideal


def ranking_metrics(matches: Sequence[set[str]], n_gold: int) -> dict[str, float]:
    return {
        "recall@5": recall_at(matches, n_gold, 5),
        "recall@10": recall_at(matches, n_gold, 10),
        "mrr": reciprocal_rank(matches),
        "ndcg@10": ndcg_at(matches, n_gold, 10),
    }


def percentile(values: Sequence[float], q: float) -> float:
    """Nearest-rank percentile; ``q`` in [0, 100]."""
    if not values:
        return 0.0
    ordered = sorted(values)
    rank = max(1, math.ceil(q / 100 * len(ordered)))
    return ordered[rank - 1]


def mean(values: Iterable[float]) -> float:
    vals = list(values)
    return sum(vals) / len(vals) if vals else 0.0


def confusion(pairs: Iterable[tuple[str, str]], labels: Sequence[str]) -> dict[str, dict[str, int]]:
    """``pairs`` are (expected, predicted)."""
    counts = Counter(pairs)
    return {e: {p: counts[(e, p)] for p in labels} for e in labels}


def accuracy(pairs: Sequence[tuple[str, str]]) -> float:
    return mean(1.0 if e == p else 0.0 for e, p in pairs)


def cohen_kappa(a: Sequence[int], b: Sequence[int]) -> float:
    """Agreement between two raters on the same items, corrected for chance."""
    if len(a) != len(b) or not a:
        raise ValueError("ratings must be non-empty and aligned")
    labels = sorted(set(a) | set(b))
    n = len(a)
    observed = sum(1 for x, y in zip(a, b, strict=True) if x == y) / n
    ca, cb = Counter(a), Counter(b)
    expected = sum(ca[label] * cb[label] for label in labels) / (n * n)
    if expected == 1.0:
        return 1.0
    return (observed - expected) / (1.0 - expected)
