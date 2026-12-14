"""The ablation ladder. Each configuration adds one component to the previous one."""

from __future__ import annotations

from dataclasses import dataclass

from stratum.config import RetrievalSettings
from stratum.models import Intent, QueryPlan


@dataclass(frozen=True)
class Ablation:
    key: str
    label: str
    chunking: str  # "ast" or "fixed": which index the configuration queries
    dense: bool = True
    lexical: bool = False
    expand: bool = False
    rerank: bool = False
    router: bool = False

    def plan(self, settings: RetrievalSettings) -> QueryPlan | None:
        """A fixed plan, or ``None`` when the router decides per question."""
        if self.router:
            return None
        return QueryPlan(
            intent=Intent.CONCEPTUAL,
            use_dense=self.dense,
            use_lexical=self.lexical,
            use_graph_expansion=self.expand,
            use_rerank=self.rerank,
            dense_k=settings.dense_k,
            lexical_k=settings.lexical_k,
            final_k=settings.final_k,
            router="off",
        )


ABLATIONS: dict[str, Ablation] = {
    a.key: a
    for a in [
        Ablation("A", "Fixed 512-token windows, dense", "fixed"),
        Ablation("B", "AST chunks, dense", "ast"),
        Ablation("C", "+ BM25 (RRF)", "ast", lexical=True),
        Ablation("D", "+ graph expansion", "ast", lexical=True, expand=True),
        Ablation("E", "+ rerank", "ast", lexical=True, expand=True, rerank=True),
        Ablation("F", "+ router", "ast", lexical=True, expand=True, rerank=True, router=True),
    ]
}


def select(keys: str | None) -> list[Ablation]:
    """Parse a selection such as ``"A,B,F"``; ``None`` selects every configuration."""
    if not keys:
        return list(ABLATIONS.values())
    out = []
    for key in (k.strip().upper() for k in keys.split(",") if k.strip()):
        if key not in ABLATIONS:
            raise ValueError(f"unknown ablation {key!r}; choose from {', '.join(ABLATIONS)}")
        out.append(ABLATIONS[key])
    return out
