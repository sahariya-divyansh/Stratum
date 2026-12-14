from collections.abc import Iterator

import pytest

from stratum.graph.store import FileRecord, SQLiteStore
from stratum.models import Edge, EdgeKind, Relation, Symbol, SymbolKind


def _sym(qname: str, kind: SymbolKind = SymbolKind.FUNCTION) -> Symbol:
    return Symbol(
        id=qname,
        name=qname.rsplit(".", 1)[-1],
        qualified_name=qname,
        kind=kind,
        language="python",
        path="m.py",
        start_line=1,
        end_line=1,
    )


def _calls(src: str, dst: str | None, conf: float = 1.0) -> Edge:
    return Edge(
        src_id=src,
        dst_id=dst,
        dst_name=dst or "?",
        kind=EdgeKind.CALLS,
        confidence=conf,
        path="m.py",
        line=1,
    )


def _build() -> SQLiteStore:
    store = SQLiteStore(":memory:")
    symbols = [_sym(n) for n in ("m.a", "m.b", "m.c", "m.d")] + [_sym("m", SymbolKind.MODULE)]
    store.replace_file("r", FileRecord("m.py", "python", "h", 1), symbols, [], [], [], [])
    store.replace_resolved_edges(
        "r",
        [
            _calls("m.a", "m.b"),
            _calls("m.b", "m.c", 0.5),
            _calls("m.d", "m.c"),
            _calls("m.c", None),
        ],
    )
    return store


@pytest.fixture
def store() -> Iterator[SQLiteStore]:
    built = _build()
    yield built
    built.close()


def test_callers_and_callees_with_depth(store: SQLiteStore) -> None:
    assert [h.symbol.id for h in store.traverse("m.c", Relation.CALLERS, 1)] == ["m.d", "m.b"]
    deep = store.traverse("m.c", Relation.CALLERS, 2)
    assert [(h.symbol.id, h.depth, h.confidence) for h in deep] == [
        ("m.d", 1, 1.0),
        ("m.b", 1, 0.5),
        ("m.a", 2, 0.5),
    ]
    assert [h.symbol.id for h in store.traverse("m.a", Relation.CALLEES, 3)] == ["m.b", "m.c"]


def test_find_symbols_ranks_exact_before_partial(store: SQLiteStore) -> None:
    assert [s.id for s in store.find_symbols("r", "a")][:1] == ["m.a"]
    assert [s.id for s in store.find_symbols("r", "m.b")] == ["m.b"]
    assert store.has_symbol("r", "c") and not store.has_symbol("r", "zzz")


def test_replace_resolved_edges_keeps_defines(store: SQLiteStore) -> None:
    store.replace_resolved_edges("r", [])
    assert store.edges("r", [EdgeKind.CALLS]) == []
    assert store.stats("r")["symbols"]["function"] == 4
