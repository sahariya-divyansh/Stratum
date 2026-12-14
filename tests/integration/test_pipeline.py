import pytest

from stratum.models import Intent, Relation
from stratum.services import Services


def _qnames(services: Services, items) -> list[str]:  # type: ignore[no-untyped-def]
    ids = [r.chunk.symbol_id for r in items if r.chunk.symbol_id]
    by_id = services.store.symbols_by_ids(ids)
    return [by_id[i].qualified_name for i in ids if i in by_id]


def test_index_builds_symbols_chunks_and_graph(indexed: Services) -> None:
    stats = indexed.store.stats("sample")
    assert stats["files"] == 10
    assert stats["languages"] == {"python": 6, "typescript": 3, "text": 1}
    assert stats["symbols"]["class"] == 7
    assert stats["edges"]["INHERITS"] == {"total": 2, "resolved": 2}
    assert indexed.vectors.count("sample") == stats["chunks"]


async def test_symbol_lookup_puts_definition_first(indexed: Services) -> None:
    result = await indexed.pipeline.retrieve("Where is apply_tax defined?", "sample")
    assert result.plan.intent is Intent.SYMBOL_LOOKUP
    assert _qnames(indexed, result.items)[0] == "shop.pricing.apply_tax"


async def test_relational_callers_use_the_graph(indexed: Services) -> None:
    result = await indexed.pipeline.retrieve("What calls apply_tax?", "sample")
    assert result.plan.relation is Relation.CALLERS
    assert result.target is not None and result.target.name == "apply_tax"
    assert _qnames(indexed, result.items)[0] == "shop.cart.Cart.total"


async def test_subclasses_across_files(indexed: Services) -> None:
    result = await indexed.pipeline.retrieve("Which classes inherit from PaymentGateway?", "sample")
    assert "shop.payment.StripeGateway" in _qnames(indexed, result.items)


async def test_typescript_callers_through_imports(indexed: Services) -> None:
    result = await indexed.pipeline.retrieve("Who calls loadCart?", "sample")
    assert _qnames(indexed, result.items)[0] == "web.src.bootstrap"


async def test_conceptual_question_uses_hybrid_and_expansion(indexed: Services) -> None:
    result = await indexed.pipeline.retrieve("how is the tax inclusive total computed", "sample")
    assert result.plan.intent is Intent.CONCEPTUAL
    assert "hybrid" in result.timings_ms and "graph_expand" in result.timings_ms
    assert "shop.cart.Cart.total" in _qnames(indexed, result.items)[:3]


async def test_answer_has_valid_citations(indexed: Services) -> None:
    answer = await indexed.answers.answer("What calls apply_tax?", "sample")
    assert answer.citations, answer.text
    assert answer.invalid_citations == []
    assert answer.citation_validity == 1.0
    assert answer.citations[0].path == "shop/cart.py"
    assert answer.prompt_version == "answer@1"
    assert {"route", "graph", "context", "generate"} <= set(answer.latency_ms)


async def test_stream_emits_retrieval_tokens_and_answer(indexed: Services) -> None:
    events = [e async for e in indexed.answers.stream("Where is format_price defined?", "sample")]
    kinds = [e["type"] for e in events]
    assert kinds[0] == "retrieval" and kinds[-1] == "answer"
    assert "token" in kinds
    assert events[0]["context"][0]["label"].startswith("shop/")


async def test_unknown_repo_raises(indexed: Services) -> None:
    from stratum.retrieval.pipeline import RepoNotFoundError

    with pytest.raises(RepoNotFoundError):
        await indexed.pipeline.retrieve("anything", "nope")


async def test_router_off_forces_hybrid(indexed: Services) -> None:
    indexed.settings.router.mode = "off"
    result = await indexed.pipeline.retrieve("What calls apply_tax?", "sample")
    assert result.plan.router == "off" and result.plan.intent is Intent.CONCEPTUAL


async def test_reranker_reorders_hybrid_candidates(indexed: Services) -> None:
    from tests.unit.test_retrieval_components import FakeReranker

    indexed.pipeline.reranker = FakeReranker()
    indexed.settings.retrieval.rerank = True
    result = await indexed.pipeline.retrieve("how are totals shown to the user", "sample")
    assert "rerank" in result.timings_ms
    assert result.items[0].stage_scores["rerank"] == 1.0
    assert "format_price" in result.items[0].chunk.text


async def test_lookup_falls_back_to_fuzzy_match(indexed: Services) -> None:
    result = await indexed.pipeline.retrieve("Where is apply_taxx defined?", "sample")
    assert _qnames(indexed, result.items)[0] == "shop.pricing.apply_tax"


async def test_unresolvable_target_falls_back_to_hybrid(indexed: Services) -> None:
    result = await indexed.pipeline.retrieve("What calls `does_not_exist_anywhere`?", "sample")
    assert result.plan.intent is Intent.RELATIONAL
    assert result.target is None and "hybrid" in result.timings_ms


async def test_importers_of_a_module(indexed: Services) -> None:
    result = await indexed.pipeline.retrieve("Which modules import shop.models?", "sample")
    names = set(_qnames(indexed, result.items))
    assert {"shop.cart", "shop.models"} <= names


def test_graph_neighbors_supplement_without_reordering(indexed: Services) -> None:
    from stratum.models import RetrievedChunk
    from stratum.retrieval.graph_expand import graph_neighbors

    symbols = {s.qualified_name: s for s in indexed.store.symbols("sample")}
    chunks = indexed.store.chunks_for_symbols(
        [symbols["shop.cart.Cart.total"].id, symbols["shop.pricing.apply_tax"].id]
    )
    seed = RetrievedChunk(chunk=chunks[symbols["shop.cart.Cart.total"].id][0], score=1.0)
    callee = RetrievedChunk(chunk=chunks[symbols["shop.pricing.apply_tax"].id][0], score=0.1)

    out = graph_neighbors(indexed.store, [seed, callee], top_n=1, decay=0.5, max_neighbors=4)
    names = _qnames(indexed, out)
    assert "shop.pricing.apply_tax" not in names  # already retrieved
    assert "shop.cart.Cart" in names
    parent = out[names.index("shop.cart.Cart")]
    assert parent.source == "graph:parent_class"
    assert parent.score == pytest.approx(0.5)
    assert [r.score for r in out] == sorted((r.score for r in out), reverse=True)


async def test_pipeline_appends_expansion_after_ranked_items(indexed: Services) -> None:
    result = await indexed.pipeline.retrieve("how is the tax inclusive total computed", "sample")
    assert result.expansion
    assert len(result.items) <= result.plan.final_k
    assert all(r.source.startswith("graph:") for r in result.expansion)
    ranked = {r.chunk.id for r in result.items}
    assert not ranked & {r.chunk.id for r in result.expansion}
    assert result.context_items == result.items + result.expansion


def test_graph_expansion_without_neighbors_returns_nothing(indexed: Services) -> None:
    from stratum.models import RetrievedChunk
    from stratum.retrieval.graph_expand import graph_neighbors

    readme = next(c for c in indexed.store.chunks("sample") if c.path == "README.md")
    items = [RetrievedChunk(chunk=readme, score=1.0)]
    assert graph_neighbors(indexed.store, items, 5, 0.5, 4) == []
