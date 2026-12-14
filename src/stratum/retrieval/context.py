"""Token-budgeted context assembly with stable citation tags."""

from __future__ import annotations

from collections.abc import Callable
from dataclasses import dataclass, field

from stratum.models import RetrievedChunk
from stratum.tokens import count_tokens

_FENCE_LANG = {"python": "python", "typescript": "typescript", "javascript": "javascript"}


@dataclass(frozen=True)
class ContextBlock:
    tag: int
    item: RetrievedChunk
    symbol: str | None

    @property
    def label(self) -> str:
        c = self.item.chunk
        return f"{c.path}:{c.start_line}-{c.end_line}"

    def render(self) -> str:
        chunk = self.item.chunk
        suffix = f" ({self.symbol})" if self.symbol else ""
        fence = _FENCE_LANG.get(chunk.language, "")
        return f"[{self.tag}] {self.label}{suffix}\n```{fence}\n{chunk.text}\n```"


@dataclass
class ContextBundle:
    blocks: list[ContextBlock] = field(default_factory=list)
    tokens: int = 0
    dropped: int = 0

    @property
    def text(self) -> str:
        return "\n\n".join(block.render() for block in self.blocks)

    def by_tag(self) -> dict[int, ContextBlock]:
        return {block.tag: block for block in self.blocks}


def pack_context(
    items: list[RetrievedChunk],
    budget_tokens: int,
    symbol_names: dict[str, str] | None = None,
    counter: Callable[[str], int] = count_tokens,
) -> ContextBundle:
    """Select chunks by score until the budget is spent, then lay them out by file.

    Selection is greedy over the ranking; a chunk that does not fit is skipped so a smaller
    one further down can still use the remaining budget. Selected chunks are grouped by file
    (files ordered by their best-ranked chunk) and sorted by line within each file, so the
    model reads code in source order. Tags are numbered in that final order.
    """
    symbol_names = symbol_names or {}
    chosen: list[tuple[int, RetrievedChunk, int]] = []
    used = dropped = 0
    for rank, item in enumerate(items):
        cost = counter(item.chunk.text) + 16
        if used + cost > budget_tokens:
            dropped += 1
            continue
        chosen.append((rank, item, cost))
        used += cost

    file_rank: dict[str, int] = {}
    for rank, item, _ in chosen:
        file_rank.setdefault(item.chunk.path, rank)
    chosen.sort(
        key=lambda t: (file_rank[t[1].chunk.path], t[1].chunk.start_line, t[1].chunk.end_line)
    )

    bundle = ContextBundle(tokens=used, dropped=dropped)
    for tag, (_, item, _) in enumerate(chosen, start=1):
        sid = item.chunk.symbol_id
        bundle.blocks.append(ContextBlock(tag, item, symbol_names.get(sid) if sid else None))
    return bundle
