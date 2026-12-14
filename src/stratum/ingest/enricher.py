"""Structured headers that give each chunk its place in the program.

Embedding a method body alone loses which class and module it belongs to. The header
restores that context for both the dense and the lexical index, while the raw ``text`` of a
chunk stays untouched for display and citation.
"""

from __future__ import annotations

from stratum.models import Symbol, SymbolKind

_DOC_SUMMARY_CHARS = 200


def doc_summary(docstring: str) -> str:
    """First paragraph of a docstring, collapsed to one line."""
    first = docstring.strip().split("\n\n", 1)[0]
    summary = " ".join(first.split())
    if len(summary) > _DOC_SUMMARY_CHARS:
        summary = summary[: _DOC_SUMMARY_CHARS - 3].rstrip() + "..."
    return summary


def symbol_header(
    path: str,
    symbol: Symbol | None,
    parent: Symbol | None = None,
    part: tuple[int, int] | None = None,
) -> str:
    lines = [f"# path: {path}"]
    if symbol is not None and symbol.kind is not SymbolKind.MODULE:
        suffix = f", part {part[0]}/{part[1]}" if part else ""
        lines.append(f"# symbol: {symbol.qualified_name} ({symbol.kind.value}{suffix})")
        if parent is not None and parent.kind in (SymbolKind.CLASS, SymbolKind.INTERFACE):
            parent_doc = doc_summary(parent.docstring)
            lines.append(
                f'# class: {parent.name} - "{parent_doc}"'
                if parent_doc
                else f"# class: {parent.name}"
            )
        if symbol.signature:
            lines.append(f"# signature: {symbol.signature}")
        if symbol.docstring:
            lines.append(f"# doc: {doc_summary(symbol.docstring)}")
    elif symbol is not None:
        lines.append(f"# module: {symbol.qualified_name}")
    return "\n".join(lines)


def enrich(header: str, body: str) -> str:
    return f"{header}\n\n{body}"


def class_summary(
    cls: Symbol,
    attributes: list[str],
    methods: list[Symbol],
    bases: list[str],
) -> str:
    """Compact description of a class: signature, docstring, attributes, method signatures."""
    lines = [f"class {cls.qualified_name}"]
    if bases:
        lines.append(f"bases: {', '.join(bases)}")
    if cls.docstring:
        lines.append(f"doc: {doc_summary(cls.docstring)}")
    if attributes:
        lines.append(f"attributes: {', '.join(attributes)}")
    if methods:
        lines.append("methods:")
        for method in methods:
            doc = doc_summary(method.docstring)
            lines.append(f"  {method.signature}" + (f"  # {doc}" if doc else ""))
    return "\n".join(lines)
