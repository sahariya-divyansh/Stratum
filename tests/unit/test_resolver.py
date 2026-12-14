from stratum.graph.builder import RawRef
from stratum.graph.resolver import ImportRow, Resolver, resolve_edges
from stratum.models import EdgeKind, Symbol, SymbolKind


def sym(qname: str, kind: SymbolKind, path: str, parent: str | None = None) -> Symbol:
    return Symbol(
        id=qname,
        name=qname.rsplit(".", 1)[-1],
        qualified_name=qname,
        kind=kind,
        language="python",
        path=path,
        start_line=1,
        end_line=2,
        parent_id=parent,
    )


M, C, F, METHOD = SymbolKind.MODULE, SymbolKind.CLASS, SymbolKind.FUNCTION, SymbolKind.METHOD
SYMBOLS = [
    sym("app", M, "app/__init__.py"),
    sym("app.core", M, "app/core.py"),
    sym("app.core.helper", F, "app/core.py", "app.core"),
    sym("app.core.Base", C, "app/core.py", "app.core"),
    sym("app.core.Base.close", METHOD, "app/core.py", "app.core.Base"),
    sym("app.core.Client", C, "app/core.py", "app.core"),
    sym("app.core.Client.send", METHOD, "app/core.py", "app.core.Client"),
    sym("app.core.Client.send.inner", F, "app/core.py", "app.core.Client.send"),
    sym("app.core.Client.retry", METHOD, "app/core.py", "app.core.Client"),
    sym("app.util", M, "app/util.py"),
    sym("app.util.format", F, "app/util.py", "app.util"),
    sym("app.util.Formatter", C, "app/util.py", "app.util"),
    sym("app.util.Formatter.render", METHOD, "app/util.py", "app.util.Formatter"),
    sym("app.other", M, "app/other.py"),
    sym("app.other.Other", C, "app/other.py", "app.other"),
    sym("app.other.Other.retry", METHOD, "app/other.py", "app.other.Other"),
    sym("app.other.lonely", F, "app/other.py", "app.other"),
]
IMPORTS = [
    ImportRow("app", "Client", "app.core.Client", False),
    ImportRow("app.core", "fmt", "app.util.format", False),
    ImportRow("app.core", "util", "app.util", True),
    ImportRow("app.other", "*", "app", True),
]


def resolve(src: str, name: str, receiver: str | None = None, kind: EdgeKind = EdgeKind.CALLS):
    ref = RawRef(src, kind, name, receiver, "x.py", 1)
    resolver = Resolver(SYMBOLS, IMPORTS)
    resolver.register_bases([RawRef("app.core.Client", EdgeKind.INHERITS, "Base", None, "x", 1)])
    return resolver.resolve(ref)


def test_enclosing_scope_wins() -> None:
    edge = resolve("app.core.Client.send", "inner")
    assert (edge.dst_id, edge.confidence) == ("app.core.Client.send.inner", 0.95)


def test_self_resolves_in_class_then_bases() -> None:
    assert resolve("app.core.Client.send", "retry", "self").dst_id == "app.core.Client.retry"
    inherited = resolve("app.core.Client.send", "close", "self")
    assert (inherited.dst_id, inherited.confidence) == ("app.core.Base.close", 0.8)


def test_super_skips_own_class() -> None:
    assert resolve("app.core.Client.send", "close", "super()").dst_id == "app.core.Base.close"


def test_explicit_import_and_module_receiver() -> None:
    imported = resolve("app.core.Client.send", "fmt")
    assert (imported.dst_id, imported.confidence) == ("app.util.format", 0.9)
    via_module = resolve("app.core.Client.send", "format", "util")
    assert via_module.dst_id == "app.util.format"


def test_same_module_name() -> None:
    edge = resolve("app.core.Client.send", "helper")
    assert (edge.dst_id, edge.confidence) == ("app.core.helper", 0.85)


def test_unique_global_name_has_low_confidence() -> None:
    edge = resolve("app.core.Client.send", "lonely")
    assert (edge.dst_id, edge.confidence) == ("app.other.lonely", 0.5)
    method = resolve("app.core.helper", "render", "formatter")
    assert (method.dst_id, method.confidence) == ("app.util.Formatter.render", 0.35)


def test_ambiguous_names_stay_unresolved() -> None:
    edge = resolve("app.util.format", "retry", "obj")
    assert edge.dst_id is None
    assert edge.confidence == 0.0
    assert edge.dst_name == "obj.retry"


def test_reexports_are_followed() -> None:
    resolver = Resolver(SYMBOLS, IMPORTS)
    assert resolver.resolve_qualified("app.Client") is not None
    assert resolver.resolve_qualified("app.other.Client") is not None  # star re-export
    assert resolver.resolve_qualified("app.missing") is None


def test_inherits_and_imports_edges() -> None:
    refs = [
        RawRef("app.core.Client", EdgeKind.INHERITS, "Base", None, "app/core.py", 1),
        RawRef("app.core", EdgeKind.IMPORTS, "app.util.format", None, "app/core.py", 1),
        RawRef("app.core", EdgeKind.IMPORTS, "os.path", None, "app/core.py", 2),
    ]
    edges = resolve_edges(SYMBOLS, refs, IMPORTS)
    assert [(e.kind, e.dst_id) for e in edges] == [
        (EdgeKind.INHERITS, "app.core.Base"),
        (EdgeKind.IMPORTS, "app.util.format"),
        (EdgeKind.IMPORTS, None),
    ]
