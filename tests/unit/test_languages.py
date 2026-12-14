from stratum.ingest.languages import get_adapter, language_for_path, supported
from stratum.models import EdgeKind, SymbolKind

PY = b'''"""Module doc."""
import os
import pkg.sub as alias
from . import sibling
from ..base import Base as B, other
from .star import *


@decorator
class Client(B):
    """Synchronous client."""

    retries = 3

    def __init__(self, url):
        self.url = url

    @property
    def send(self, request: "Request", *, stream: bool = False) -> "Response":
        """Send a request."""
        def helper():
            return os.path.join("a", "b")
        return self._prepare(helper())


def top() -> int:
    return Client("x").send(1)
'''


def test_language_registry() -> None:
    assert language_for_path("a/b.py") == "python"
    assert language_for_path("x.tsx") == "typescript"
    assert language_for_path("x.mjs") == "javascript"
    assert language_for_path("README.md") is None
    assert supported() == ["javascript", "python", "typescript"]


def test_python_symbols_and_structure() -> None:
    parsed = get_adapter("python").parse(PY, "src/pkg/mod/client.py")
    assert parsed.module_name == "pkg.mod.client"
    by_name = {s.qualified_name: s for s in parsed.symbols}
    client = by_name["pkg.mod.client.Client"]
    assert client.kind is SymbolKind.CLASS
    assert client.docstring == "Synchronous client."
    assert client.decorators == ["decorator"]
    assert client.bases == ["B"]
    assert client.attributes == ["retries", "url"]
    assert client.start_line == 9  # decorator line is part of the symbol

    send = by_name["pkg.mod.client.Client.send"]
    assert send.kind is SymbolKind.METHOD
    assert send.signature == (
        'def send(self, request: "Request", *, stream: bool = False) -> "Response":'
    )
    assert send.docstring == "Send a request."
    assert by_name["pkg.mod.client.Client.send.helper"].kind is SymbolKind.FUNCTION
    assert by_name["pkg.mod.client.top"].parent is None


def test_python_calls_are_scoped() -> None:
    parsed = get_adapter("python").parse(PY, "src/pkg/mod/client.py")
    names = {s.qualified_name: i for i, s in enumerate(parsed.symbols)}
    calls = {(c.name, c.receiver, c.scope) for c in parsed.calls if c.kind is EdgeKind.CALLS}
    assert ("_prepare", "self", names["pkg.mod.client.Client.send"]) in calls
    assert ("join", "os.path", names["pkg.mod.client.Client.send.helper"]) in calls
    assert ("Client", None, names["pkg.mod.client.top"]) in calls
    refs = {(c.name, c.kind) for c in parsed.calls if c.kind is EdgeKind.REFERENCES}
    assert ("decorator", EdgeKind.REFERENCES) in refs
    assert ("property", EdgeKind.REFERENCES) in refs


def test_python_imports_resolve_relative_paths() -> None:
    parsed = get_adapter("python").parse(PY, "src/pkg/mod/client.py")
    bindings = {(b.local_name, b.target, b.is_module) for b in parsed.imports}
    assert ("os", "os", True) in bindings
    assert ("alias", "pkg.sub", True) in bindings
    assert ("sibling", "pkg.mod.sibling", False) in bindings
    assert ("B", "pkg.base.Base", False) in bindings
    assert ("other", "pkg.base.other", False) in bindings
    assert ("*", "pkg.mod.star", True) in bindings


def test_package_init_module_name() -> None:
    parsed = get_adapter("python").parse(b"from .core import x\n", "pkg/__init__.py")
    assert parsed.module_name == "pkg"
    assert parsed.imports[0].target == "pkg.core.x"


TS = b"""import Default, { helper as h } from "./util/helpers";
import * as ns from "../core";
export { thing } from "./thing.js";
export * from "./all";

/** A client. */
export class Client extends Base<T> implements IClient, Other<A, B> {
  timeout = 5;
  private handler = (x: number) => this.go(x);
  /** Send a request. */
  async send(req: Request): Promise<Response> {
    return h(new Builder(req)).then(ns.parse);
  }
}

export interface IClient { send(req: Request): Promise<Response>; timeout: number }
export type Options = { a: string };
export const make = (o: Options): Client => new Client();
"""


def test_typescript_symbols() -> None:
    parsed = get_adapter("typescript").parse(TS, "src/net/client.ts")
    assert parsed.module_name == "net.client"
    by_name = {s.qualified_name: s for s in parsed.symbols}
    client = by_name["net.client.Client"]
    assert client.kind is SymbolKind.CLASS
    assert client.docstring == "A client."
    assert client.bases == ["Base", "IClient", "Other"]
    assert client.attributes == ["timeout"]
    send = by_name["net.client.Client.send"]
    assert send.kind is SymbolKind.METHOD
    assert send.signature == "async send(req: Request): Promise<Response>"
    assert send.docstring == "Send a request."
    assert by_name["net.client.Client.handler"].kind is SymbolKind.METHOD
    assert by_name["net.client.IClient"].kind is SymbolKind.INTERFACE
    assert by_name["net.client.Options"].kind is SymbolKind.TYPE
    assert by_name["net.client.make"].kind is SymbolKind.FUNCTION


def test_typescript_imports_and_reexports() -> None:
    parsed = get_adapter("typescript").parse(TS, "src/net/client.ts")
    bindings = {(b.local_name, b.target, b.is_module) for b in parsed.imports}
    assert ("Default", "net.util.helpers.default", False) in bindings
    assert ("h", "net.util.helpers.helper", False) in bindings
    assert ("ns", "core", True) in bindings
    assert ("thing", "net.thing.thing", False) in bindings
    assert ("*", "net.all", True) in bindings


def test_typescript_default_exports() -> None:
    adapter = get_adapter("typescript")
    for source in (b"export default class Got {}\n", b"class Got {}\nexport default Got;\n"):
        parsed = adapter.parse(source, "src/core/got.ts")
        assert [(b.local_name, b.target) for b in parsed.imports] == [("default", "core.got.Got")]
    assert adapter.parse(b"export const x = 1;\n", "a.ts").imports == []


def test_typescript_calls() -> None:
    parsed = get_adapter("typescript").parse(TS, "src/net/client.ts")
    calls = {(c.name, c.receiver) for c in parsed.calls if c.kind is EdgeKind.CALLS}
    assert {("go", "this"), ("h", None), ("Builder", None), ("Client", None)} <= calls


def test_javascript_adapter() -> None:
    src = b"class A extends B { m() { foo(); } }\nconst f = function () { return new A(); };\n"
    parsed = get_adapter("javascript").parse(src, "lib/a.js")
    kinds = {s.qualified_name: s.kind for s in parsed.symbols}
    assert kinds == {
        "lib.a.A": SymbolKind.CLASS,
        "lib.a.A.m": SymbolKind.METHOD,
        "lib.a.f": SymbolKind.FUNCTION,
    }
    assert parsed.symbols[0].bases == ["B"]
