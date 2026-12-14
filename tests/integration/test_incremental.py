"""Incremental re-indexing must produce exactly the index a fresh full run produces."""

from collections.abc import Callable, Iterator
from pathlib import Path
from typing import Any

import pytest

from stratum.config import Settings
from stratum.generation.llm import FakeLLM
from stratum.graph.store import SQLiteStore
from stratum.index.embedder import HashingEmbedder
from stratum.index.vector_store import QdrantVectorStore
from stratum.models import Relation
from stratum.services import Services


@pytest.fixture
def fresh(settings: Settings) -> Iterator[Callable[[], Services]]:
    made: list[Services] = []

    def make() -> Services:
        svc = Services(
            settings,
            store=SQLiteStore(":memory:"),
            vectors=QdrantVectorStore.in_memory(),
            embedder=HashingEmbedder(256),
            llm=FakeLLM(),
        )
        made.append(svc)
        return svc

    yield make
    for svc in made:
        svc.close()


def _snapshot(svc: Services, repo: str) -> dict[str, Any]:
    store = svc.store
    return {
        "files": {p: r.content_hash for p, r in store.file_records(repo).items()},
        "symbols": sorted(s.model_dump_json() for s in store.symbols(repo)),
        "chunks": sorted(c.model_dump_json() for c in store.chunks(repo)),
        "edges": sorted(e.model_dump_json() for e in store.edges(repo)),
        "vectors": svc.vectors.count(repo),
    }


def _modify(repo: Path) -> None:
    pricing = repo / "shop" / "pricing.py"
    pricing.write_text(
        pricing.read_text()
        .replace(
            "def format_price",
            "def round_cents(amount: float) -> float:\n"
            "    return round(amount, 2)\n\n\ndef format_price",
        )
        .replace('return f"{amount:.2f} {currency}"', 'return f"{round_cents(amount)} {currency}"')
    )
    (repo / "shop" / "cli.py").unlink()
    (repo / "shop" / "refunds.py").write_text(
        '"""Refunds."""\n\nfrom shop.pricing import apply_tax\n\n\n'
        "def refund(amount: float) -> float:\n    return -apply_tax(amount)\n"
    )
    api = repo / "web" / "src" / "api.ts"
    api.write_text(api.read_text().replace("async get<T>", "async fetchJson<T>"))


def test_update_matches_full_reindex(fresh: Callable[[], Services], sample_repo: Path) -> None:
    incremental = fresh()
    first = incremental.indexer.index(str(sample_repo), name="sample")
    _modify(sample_repo)
    report = incremental.indexer.index(str(sample_repo), name="sample", update=True)

    assert report.files_changed == 3  # pricing.py, refunds.py, api.ts
    assert report.files_removed == 1
    assert 0 < report.chunks_embedded < first.chunks_embedded

    full = fresh()
    full.indexer.index(str(sample_repo), name="sample")
    assert _snapshot(incremental, "sample") == _snapshot(full, "sample")


def test_update_without_changes_is_a_no_op(
    fresh: Callable[[], Services], sample_repo: Path
) -> None:
    svc = fresh()
    svc.indexer.index(str(sample_repo), name="sample")
    before = _snapshot(svc, "sample")
    report = svc.indexer.index(str(sample_repo), name="sample", update=True)
    assert (report.files_changed, report.chunks_embedded, report.chunks_deleted) == (0, 0, 0)
    assert _snapshot(svc, "sample") == before


def test_edges_into_changed_files_are_re_resolved(
    fresh: Callable[[], Services], sample_repo: Path
) -> None:
    svc = fresh()
    svc.indexer.index(str(sample_repo), name="sample")
    _modify(sample_repo)
    svc.indexer.index(str(sample_repo), name="sample", update=True)
    callers = {
        h.symbol.qualified_name
        for target in svc.store.find_symbols("sample", "shop.pricing.apply_tax", 1)
        for h in svc.store.traverse(target.id, Relation.CALLERS)
    }
    assert callers == {"shop.cart.Cart.total", "shop.refunds.refund"}
