"""Language adapter protocol and the shared tree-sitter extraction engine.

An adapter turns one source file into a :class:`ParsedFile`: the symbols it defines, the
call and reference sites inside each symbol, and its import bindings. Most of the work is
language-neutral and driven by the capture names in ``queries/<language>.scm``:

- ``@definition.<kind>`` with a ``@name`` capture defines a symbol of ``<kind>``
- ``@call`` with ``@call.name`` and optional ``@call.receiver`` records a call site
- ``@import`` marks an import or re-export statement, decoded by the adapter

Subclasses implement the small language-specific hooks (docstrings, signatures, imports).
"""

from __future__ import annotations

import inspect
from abc import ABC, abstractmethod
from dataclasses import dataclass, field
from functools import cached_property
from pathlib import Path
from typing import Protocol

from tree_sitter import Language, Node, Parser, Query, QueryCursor

from stratum.models import EdgeKind, SymbolKind

QUERY_DIR = Path(__file__).parent / "queries"


@dataclass
class ExtractedSymbol:
    name: str
    kind: SymbolKind
    start_line: int
    end_line: int
    header_end_line: int
    signature: str
    docstring: str = ""
    decorators: list[str] = field(default_factory=list)
    parent: int | None = None
    bases: list[str] = field(default_factory=list)
    attributes: list[str] = field(default_factory=list)
    body_statements: list[tuple[int, int]] = field(default_factory=list)
    qualified_name: str = ""


@dataclass(frozen=True)
class CallSite:
    """A use of a name inside ``scope`` (an index into ``ParsedFile.symbols``)."""

    name: str
    receiver: str | None
    line: int
    scope: int | None
    kind: EdgeKind = EdgeKind.CALLS


@dataclass(frozen=True)
class ImportBinding:
    """``local_name`` refers to ``target`` (a dotted qualified name) in this module.

    ``local_name == "*"`` marks a wildcard import or re-export of the module ``target``.
    """

    local_name: str
    target: str
    line: int
    is_module: bool = False


@dataclass
class ParsedFile:
    path: str
    language: str
    module_name: str
    line_count: int
    symbols: list[ExtractedSymbol] = field(default_factory=list)
    calls: list[CallSite] = field(default_factory=list)
    imports: list[ImportBinding] = field(default_factory=list)


class LanguageAdapter(Protocol):
    """What the indexer needs from a language implementation."""

    name: str
    extensions: tuple[str, ...]

    def module_name(self, path: str) -> str: ...

    def parse(self, source: bytes, path: str) -> ParsedFile: ...


def node_text(node: Node | None) -> str:
    if node is None or node.text is None:
        return ""
    return node.text.decode("utf-8", errors="replace")


def line_of(node: Node) -> int:
    return node.start_point.row + 1


def end_line_of(node: Node) -> int:
    row, col = node.end_point.row, node.end_point.column
    return row if col == 0 and row > node.start_point.row else row + 1


def clean_block_comment(raw: str) -> str:
    body = raw.strip()
    body = body.removeprefix("/**").removeprefix("/*").removesuffix("*/")
    lines = [line.strip().removeprefix("*").rstrip() for line in body.splitlines()]
    return inspect.cleandoc("\n".join(lines)).strip()


def collapse_ws(text: str) -> str:
    return " ".join(text.split())


class TreeSitterAdapter(ABC):
    """Shared extraction engine; subclasses supply grammar, query file, and hooks."""

    name: str
    extensions: tuple[str, ...]
    query_file: str

    @abstractmethod
    def language_for(self, path: str) -> Language: ...

    @abstractmethod
    def module_name(self, path: str) -> str: ...

    @abstractmethod
    def outer_node(self, node: Node) -> Node:
        """The node whose range covers decorators, export keywords, and the like."""

    @abstractmethod
    def body_node(self, node: Node) -> Node | None: ...

    @abstractmethod
    def docstring(self, node: Node, outer: Node) -> str: ...

    @abstractmethod
    def decorators(self, outer: Node) -> list[str]: ...

    @abstractmethod
    def bases(self, node: Node) -> list[str]: ...

    @abstractmethod
    def class_attributes(self, node: Node) -> list[str]: ...

    @abstractmethod
    def imports(self, node: Node, module_name: str, path: str) -> list[ImportBinding]: ...

    def leading_doc(self, outer: Node) -> Node | None:
        """A documentation comment directly above ``outer`` that belongs to the symbol.

        Its lines become part of the symbol's range, so chunks never separate a doc comment
        from the definition it documents. Languages with in-body docstrings return None.
        """
        return None

    def refine_kind(self, kind: SymbolKind, parent: ExtractedSymbol | None) -> SymbolKind:
        if kind is SymbolKind.FUNCTION and parent is not None and parent.kind is SymbolKind.CLASS:
            return SymbolKind.METHOD
        return kind

    def signature(self, node: Node, source: bytes) -> str:
        body = self.body_node(node)
        end = body.start_byte if body is not None else node.end_byte
        text = collapse_ws(source[node.start_byte : end].decode("utf-8", errors="replace"))
        for suffix in ("{", "=>"):
            text = text.removesuffix(suffix).rstrip()
        return text

    @cached_property
    def _query_source(self) -> str:
        return (QUERY_DIR / self.query_file).read_text(encoding="utf-8")

    _queries: dict[int, Query]

    def _query(self, language: Language) -> Query:
        cache = self.__dict__.setdefault("_queries", {})
        key = id(language)
        if key not in cache:
            cache[key] = Query(language, self._query_source)
        query: Query = cache[key]
        return query

    def parse(self, source: bytes, path: str) -> ParsedFile:
        language = self.language_for(path)
        tree = Parser(language).parse(source)
        module = self.module_name(path)
        parsed = ParsedFile(
            path=path,
            language=self.name,
            module_name=module,
            line_count=source.count(b"\n") + (0 if source.endswith(b"\n") else 1),
        )
        matches = QueryCursor(self._query(language)).matches(tree.root_node)

        definitions: list[tuple[Node, Node, SymbolKind]] = []
        call_matches: list[tuple[Node, Node, Node | None]] = []
        import_nodes: list[Node] = []
        for _, captures in matches:
            def_key = next((k for k in captures if k.startswith("definition.")), None)
            if def_key is not None and "name" in captures:
                kind = SymbolKind(def_key.split(".", 1)[1])
                definitions.append((captures[def_key][0], captures["name"][0], kind))
            elif "call" in captures and "call.name" in captures:
                receiver = captures.get("call.receiver")
                call_matches.append(
                    (
                        captures["call"][0],
                        captures["call.name"][0],
                        receiver[0] if receiver else None,
                    )
                )
            elif "import" in captures:
                import_nodes.append(captures["import"][0])

        definitions.sort(key=lambda d: (d[0].start_byte, -d[0].end_byte))
        index_by_span: dict[tuple[int, int], int] = {}
        for node, name_node, kind in definitions:
            span = (node.start_byte, node.end_byte)
            if span in index_by_span:
                continue
            parent_idx = self._enclosing(node.parent, index_by_span)
            parent = parsed.symbols[parent_idx] if parent_idx is not None else None
            outer = self.outer_node(node)
            body = self.body_node(node)
            refined = self.refine_kind(kind, parent)
            doc_node = self.leading_doc(outer)
            sym = ExtractedSymbol(
                name=node_text(name_node),
                kind=refined,
                start_line=line_of(doc_node if doc_node is not None else outer),
                end_line=end_line_of(outer),
                header_end_line=max(line_of(node), line_of(body) - 1)
                if body
                else end_line_of(node),
                signature=self.signature(node, source),
                docstring=self.docstring(node, outer),
                decorators=self.decorators(outer),
                parent=parent_idx,
                bases=self.bases(node) if refined is SymbolKind.CLASS else [],
                attributes=self.class_attributes(node)
                if refined in (SymbolKind.CLASS, SymbolKind.INTERFACE)
                else [],
                body_statements=[
                    (line_of(child), end_line_of(child))
                    for child in (body.named_children if body is not None else [])
                    if child.type != "comment"
                ],
            )
            prefix = parsed.symbols[parent_idx].qualified_name if parent_idx is not None else module
            sym.qualified_name = f"{prefix}.{sym.name}" if prefix else sym.name
            index_by_span[span] = len(parsed.symbols)
            parsed.symbols.append(sym)

        for idx, sym in enumerate(parsed.symbols):
            for deco in sym.decorators:
                deco_path = deco.split("(", 1)[0].strip()
                deco_receiver, _, deco_name = deco_path.rpartition(".")
                parsed.calls.append(
                    CallSite(
                        name=deco_name or deco_path,
                        receiver=deco_receiver or None,
                        line=sym.start_line,
                        scope=idx,
                        kind=EdgeKind.REFERENCES,
                    )
                )

        for call_node, name_node, receiver_node in call_matches:
            parsed.calls.append(
                CallSite(
                    name=node_text(name_node),
                    receiver=collapse_ws(node_text(receiver_node)) if receiver_node else None,
                    line=line_of(call_node),
                    scope=self._enclosing(call_node.parent, index_by_span),
                )
            )

        for node in import_nodes:
            parsed.imports.extend(self.imports(node, module, path))
        return parsed

    @staticmethod
    def _enclosing(node: Node | None, index_by_span: dict[tuple[int, int], int]) -> int | None:
        while node is not None:
            idx = index_by_span.get((node.start_byte, node.end_byte))
            if idx is not None:
                return idx
            node = node.parent
        return None
