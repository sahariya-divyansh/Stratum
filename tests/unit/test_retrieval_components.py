import json
from collections.abc import Sequence

from stratum.config import RetrievalSettings
from stratum.models import Chunk, ChunkKind, Intent, Relation, RetrievedChunk
from stratum.retrieval.pipeline import dedupe_overlaps
from stratum.retrieval.router import LLMRouter


def _item(cid: str, path: str, start: int, end: int, score: float) -> RetrievedChunk:
    return RetrievedChunk(
        chunk=Chunk(
            id=cid,
            symbol_id=None,
            kind=ChunkKind.SYMBOL,
            path=path,
            start_line=start,
            end_line=end,
            text="x",
            embedding_text="x",
            token_count=1,
            language="python",
        ),
        score=score,
    )


def test_dedupe_drops_mostly_covered_ranges() -> None:
    items = [
        _item("a", "f.py", 1, 40, 1.0),
        _item("b", "f.py", 10, 20, 0.9),  # fully inside a
        _item("c", "f.py", 35, 80, 0.8),  # small overlap, kept
        _item("d", "g.py", 10, 20, 0.7),  # other file
    ]
    assert [i.chunk.id for i in dedupe_overlaps(items)] == ["a", "c", "d"]


class _Classifier:
    def __init__(self, reply: str):
        self.reply = reply

    async def classify_intent(self, question: str) -> str:
        return self.reply


async def test_llm_router_uses_model_label() -> None:
    reply = json.dumps({"intent": "RELATIONAL", "relation": "callees", "symbols": ["run"]})
    plan = await LLMRouter(RetrievalSettings(), _Classifier(reply)).plan("tell me about run")
    assert plan.intent is Intent.RELATIONAL
    assert plan.relation is Relation.CALLEES
    assert plan.target_symbols == ["run"] and plan.router == "llm"


async def test_llm_router_falls_back_to_rules_on_bad_output() -> None:
    plan = await LLMRouter(RetrievalSettings(), _Classifier("not json")).plan("What calls `x`?")
    assert plan.intent is Intent.RELATIONAL and plan.relation is Relation.CALLERS


class FakeReranker:
    name = "fake-reranker"

    def score(self, query: str, documents: Sequence[str]) -> list[float]:
        return [float("format_price" in d) for d in documents]
