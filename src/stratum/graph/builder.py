"""Turn a parsed file into symbols, ``DEFINES`` edges, and unresolved references.

Cross-file edges (calls, imports, inheritance) cannot be resolved one file at a time, so
the builder records them as :class:`RawRef` rows. The resolver turns refs into edges once
every file's symbols are known, and can redo that cheaply after an incremental update.
"""

from __future__ import annotations

import hashlib
from collections import Counter
from dataclasses import dataclass, field

from stratum.ingest.languages.base import ImportBinding, ParsedFile
from stratum.models import Edge, EdgeKind, Symbol, SymbolKind, stable_id


@dataclass(frozen=True)
class RawRef:
    src_id: str
    kind: EdgeKind
    name: str
    receiver: str | None
    path: str
    line: int


@dataclass
class FileGraph:
    module: Symbol
    symbols: list[Symbol]
    refs: list[RawRef] = field(default_factory=list)
    imports: list[ImportBinding] = field(default_factory=list)
    defines: list[Edge] = field(default_factory=list)


def symbol_id(repo_id: str, path: str, qualified_name: str, occurrence: int = 0) -> str:
    return stable_id(repo_id, path, qualified_name, str(occurrence))


def _hash_lines(lines: list[str], start: int, end: int) -> str:
    return hashlib.sha256("\n".join(lines[start - 1 : end]).encode("utf-8")).hexdigest()[:16]


def build_file_graph(repo_id: str, parsed: ParsedFile, lines: list[str]) -> FileGraph:
    """Create symbols and per-file graph facts for one parsed file."""
    module_qname = parsed.module_name or parsed.path
    module = Symbol(
        id=symbol_id(repo_id, parsed.path, module_qname),
        name=module_qname.rsplit(".", 1)[-1],
        qualified_name=module_qname,
        kind=SymbolKind.MODULE,
        language=parsed.language,
        path=parsed.path,
        start_line=1,
        end_line=max(1, parsed.line_count),
        content_hash=_hash_lines(lines, 1, len(lines)),
    )

    seen: Counter[str] = Counter()
    symbols: list[Symbol] = []
    for ext in parsed.symbols:
        occurrence = seen[ext.qualified_name]
        seen[ext.qualified_name] += 1
        parent_id = symbols[ext.parent].id if ext.parent is not None else module.id
        symbols.append(
            Symbol(
                id=symbol_id(repo_id, parsed.path, ext.qualified_name, occurrence),
                name=ext.name,
                qualified_name=ext.qualified_name,
                kind=ext.kind,
                language=parsed.language,
                path=parsed.path,
                start_line=ext.start_line,
                end_line=ext.end_line,
                signature=ext.signature,
                docstring=ext.docstring,
                decorators=tuple(ext.decorators),
                parent_id=parent_id,
                content_hash=_hash_lines(lines, ext.start_line, ext.end_line),
            )
        )

    graph = FileGraph(module=module, symbols=symbols, imports=list(parsed.imports))
    for sym in symbols:
        graph.defines.append(
            Edge(
                src_id=sym.parent_id or module.id,
                dst_id=sym.id,
                dst_name=sym.qualified_name,
                kind=EdgeKind.DEFINES,
                confidence=1.0,
                path=parsed.path,
                line=sym.start_line,
            )
        )
    for call in parsed.calls:
        src = symbols[call.scope].id if call.scope is not None else module.id
        graph.refs.append(RawRef(src, call.kind, call.name, call.receiver, parsed.path, call.line))
    for ext, sym in zip(parsed.symbols, symbols, strict=True):
        for base in ext.bases:
            receiver, _, name = base.rpartition(".")
            graph.refs.append(
                RawRef(
                    sym.id, EdgeKind.INHERITS, name, receiver or None, parsed.path, sym.start_line
                )
            )
    for binding in parsed.imports:
        graph.refs.append(
            RawRef(module.id, EdgeKind.IMPORTS, binding.target, None, parsed.path, binding.line)
        )
    return graph
