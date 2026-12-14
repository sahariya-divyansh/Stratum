"""Split files into retrievable chunks.

Three strategies live here:

- :class:`AstChunker` follows program structure: one chunk per function or method, a
  summary chunk per class, module-level code grouped separately. Oversized symbols are
  split at statement boundaries and every part carries the symbol's signature in its
  header; runs of tiny adjacent top-level units are merged.
- :func:`window_chunks` produces fixed token windows. It exists as the naive baseline for
  the evaluation and ignores structure on purpose.
- :func:`text_chunks` handles Markdown and config files with heading-aware line windows.
"""

from __future__ import annotations

import hashlib
import re
from collections.abc import Callable
from dataclasses import dataclass, field

from stratum.config import ChunkingSettings
from stratum.ingest.enricher import class_summary, enrich, symbol_header
from stratum.ingest.languages.base import ExtractedSymbol, ParsedFile
from stratum.models import Chunk, ChunkKind, Symbol, SymbolKind, stable_id
from stratum.tokens import count_tokens

TokenCounter = Callable[[str], int]
_MD_HEADING = re.compile(r"^#{1,6}\s+\S")


@dataclass
class _Unit:
    start: int
    end: int
    kind: ChunkKind
    symbol: Symbol | None
    covered: list[Symbol] = field(default_factory=list)
    mergeable: bool = False


def _slice(lines: list[str], start: int, end: int) -> str:
    return "\n".join(lines[start - 1 : end])


def _trim_blank(lines: list[str], start: int, end: int) -> tuple[int, int] | None:
    while start <= end and not lines[start - 1].strip():
        start += 1
    while end >= start and not lines[end - 1].strip():
        end -= 1
    return (start, end) if start <= end else None


def _chunk_id(
    repo_id: str, path: str, kind: ChunkKind, start: int, end: int, key: str, text: str
) -> str:
    # The content is part of the id so unchanged chunks keep their vectors on re-index.
    digest = hashlib.sha256(text.encode("utf-8")).hexdigest()[:16]
    return stable_id(repo_id, path, kind.value, str(start), str(end), key, digest)


def split_lines_by_tokens(
    lines: list[str], start: int, end: int, max_tokens: int, counter: TokenCounter
) -> list[tuple[int, int]]:
    """Greedy split of an inclusive 1-based line range into pieces under ``max_tokens``."""
    pieces: list[tuple[int, int]] = []
    piece_start, used = start, 0
    for lineno in range(start, end + 1):
        cost = counter(lines[lineno - 1]) + 1
        if used and used + cost > max_tokens:
            pieces.append((piece_start, lineno - 1))
            piece_start, used = lineno, 0
        used += cost
    pieces.append((piece_start, end))
    return pieces


class AstChunker:
    """Structure-aware chunker for files a language adapter has parsed."""

    def __init__(self, settings: ChunkingSettings, counter: TokenCounter = count_tokens):
        self.settings = settings
        self.count = counter

    def chunk(
        self,
        repo_id: str,
        parsed: ParsedFile,
        lines: list[str],
        module: Symbol,
        symbols: list[Symbol],
    ) -> list[Chunk]:
        extracted = parsed.symbols
        children: dict[int | None, list[int]] = {}
        for idx, ext in enumerate(extracted):
            children.setdefault(ext.parent, []).append(idx)

        units: list[_Unit] = []
        for idx in children.get(None, []):
            units.extend(self._units_for(idx, extracted, symbols, children))
        units.extend(self._module_units(lines, extracted, children.get(None, []), module))
        units.sort(key=lambda u: (u.start, u.end))
        units = self._merge_small(units, lines, module)

        by_id = {s.id: s for s in symbols}
        chunks: list[Chunk] = []
        for unit in units:
            chunks.extend(
                self._materialize(repo_id, parsed, lines, unit, by_id, extracted, symbols)
            )
        return chunks

    def _units_for(
        self,
        idx: int,
        extracted: list[ExtractedSymbol],
        symbols: list[Symbol],
        children: dict[int | None, list[int]],
    ) -> list[_Unit]:
        ext, sym = extracted[idx], symbols[idx]
        kids = children.get(idx, [])
        if ext.kind is SymbolKind.CLASS and kids:
            members = [
                k for k in kids if extracted[k].kind in (SymbolKind.METHOD, SymbolKind.CLASS)
            ]
            first_member = min((extracted[k].start_line for k in members), default=ext.end_line + 1)
            header_end = max(ext.start_line, first_member - 1)
            units = [
                _Unit(
                    ext.start_line,
                    min(header_end, ext.end_line),
                    ChunkKind.CLASS_SUMMARY,
                    sym,
                    [sym],
                )
            ]
            for k in members:
                units.extend(self._units_for(k, extracted, symbols, children))
            return units
        return [
            _Unit(
                ext.start_line,
                ext.end_line,
                ChunkKind.SYMBOL,
                sym,
                [sym],
                mergeable=ext.parent is None,
            )
        ]

    def _module_units(
        self,
        lines: list[str],
        extracted: list[ExtractedSymbol],
        top_level: list[int],
        module: Symbol,
    ) -> list[_Unit]:
        covered = [False] * (len(lines) + 2)
        for idx in top_level:
            for lineno in range(extracted[idx].start_line, extracted[idx].end_line + 1):
                covered[lineno] = True
        units: list[_Unit] = []
        lineno = 1
        while lineno <= len(lines):
            if covered[lineno]:
                lineno += 1
                continue
            start = lineno
            while lineno <= len(lines) and not covered[lineno]:
                lineno += 1
            trimmed = _trim_blank(lines, start, lineno - 1)
            if trimmed is not None:
                units.append(
                    _Unit(
                        trimmed[0], trimmed[1], ChunkKind.MODULE, module, [module], mergeable=True
                    )
                )
        return units

    def _merge_small(self, units: list[_Unit], lines: list[str], module: Symbol) -> list[_Unit]:
        merged: list[_Unit] = []
        for unit in units:
            prev = merged[-1] if merged else None
            if (
                prev is not None
                and prev.mergeable
                and unit.mergeable
                and self.count(_slice(lines, prev.start, prev.end)) < self.settings.min_chunk_tokens
                and self.count(_slice(lines, prev.start, unit.end))
                <= self.settings.max_chunk_tokens
            ):
                covered = prev.covered + [s for s in unit.covered if s not in prev.covered]
                primary = next((s for s in covered if s.kind is not SymbolKind.MODULE), module)
                kind = ChunkKind.MODULE if primary is module else ChunkKind.SYMBOL
                merged[-1] = _Unit(prev.start, unit.end, kind, primary, covered, mergeable=True)
            else:
                merged.append(unit)
        return merged

    def _materialize(
        self,
        repo_id: str,
        parsed: ParsedFile,
        lines: list[str],
        unit: _Unit,
        by_id: dict[str, Symbol],
        extracted: list[ExtractedSymbol],
        symbols: list[Symbol],
    ) -> list[Chunk]:
        sym = unit.symbol
        parent = by_id.get(sym.parent_id) if sym is not None and sym.parent_id else None
        key = sym.qualified_name if sym is not None else ""
        covered_ids = tuple(s.id for s in unit.covered)

        if unit.kind is ChunkKind.CLASS_SUMMARY and sym is not None:
            idx = symbols.index(sym)
            ext = extracted[idx]
            methods = [
                symbols[i]
                for i, e in enumerate(extracted)
                if e.parent == idx and e.kind is SymbolKind.METHOD
            ]
            summary = class_summary(sym, ext.attributes, methods, ext.bases)
            start, end = _trim_blank(lines, unit.start, unit.end) or (unit.start, unit.end)
            pieces = split_lines_by_tokens(
                lines, start, end, self.settings.max_chunk_tokens, self.count
            )
            chunks = []
            for i, (start, end) in enumerate(pieces):
                text = _slice(lines, start, end)
                body = f"{summary}\n\n{text}" if i == 0 else text
                header = symbol_header(parsed.path, sym, parent)
                chunks.append(
                    self._make(
                        repo_id,
                        parsed,
                        ChunkKind.CLASS_SUMMARY,
                        start,
                        end,
                        key,
                        sym.id,
                        covered_ids,
                        text,
                        enrich(header, body),
                    )
                )
            return chunks

        text = _slice(lines, unit.start, unit.end)
        if self.count(text) <= self.settings.max_chunk_tokens or sym is None:
            header = (
                symbol_header(parsed.path, sym, parent)
                if unit.kind is not ChunkKind.MODULE
                else symbol_header(parsed.path, sym)
            )
            if len(unit.covered) > 1:
                names = ", ".join(s.name for s in unit.covered if s.kind is not SymbolKind.MODULE)
                header = f"# path: {parsed.path}\n# symbols: {names}" if names else header
            return [
                self._make(
                    repo_id,
                    parsed,
                    unit.kind,
                    unit.start,
                    unit.end,
                    key,
                    sym.id if sym else None,
                    covered_ids,
                    text,
                    enrich(header, text),
                )
            ]

        ranges = self._split_symbol(lines, unit, extracted, symbols)
        chunks = []
        for i, (start, end) in enumerate(ranges, start=1):
            part_text = _slice(lines, start, end)
            header = symbol_header(parsed.path, sym, parent, part=(i, len(ranges)))
            chunks.append(
                self._make(
                    repo_id,
                    parsed,
                    unit.kind,
                    start,
                    end,
                    f"{key}#{i}",
                    sym.id,
                    covered_ids,
                    part_text,
                    enrich(header, part_text),
                )
            )
        return chunks

    def _split_symbol(
        self,
        lines: list[str],
        unit: _Unit,
        extracted: list[ExtractedSymbol],
        symbols: list[Symbol],
    ) -> list[tuple[int, int]]:
        """Split at statement boundaries; fall back to line windows inside huge statements."""
        max_tokens = self.settings.max_chunk_tokens
        statements: list[tuple[int, int]] = []
        if unit.symbol is not None and unit.symbol in symbols:
            statements = [
                (s, e)
                for s, e in extracted[symbols.index(unit.symbol)].body_statements
                if unit.start <= s and e <= unit.end
            ]
        if not statements:
            return split_lines_by_tokens(lines, unit.start, unit.end, max_tokens, self.count)

        ranges: list[tuple[int, int]] = []
        cur_start, cur_end = unit.start, statements[0][0] - 1
        for _, e in statements:
            candidate = self.count(_slice(lines, cur_start, e))
            if candidate <= max_tokens:
                cur_end = e
                continue
            if cur_end >= cur_start and self.count(_slice(lines, cur_start, cur_end)) > 0:
                ranges.append((cur_start, cur_end))
                cur_start = cur_end + 1
            if self.count(_slice(lines, cur_start, e)) > max_tokens:
                ranges.extend(split_lines_by_tokens(lines, cur_start, e, max_tokens, self.count))
                cur_start = e + 1
            cur_end = e
        if cur_start <= unit.end:
            ranges.append((cur_start, unit.end))
        return [r for r in ranges if _trim_blank(lines, r[0], r[1]) is not None] or [
            (unit.start, unit.end)
        ]

    def _make(
        self,
        repo_id: str,
        parsed: ParsedFile,
        kind: ChunkKind,
        start: int,
        end: int,
        key: str,
        symbol_id: str | None,
        covered: tuple[str, ...],
        text: str,
        embedding_text: str,
    ) -> Chunk:
        return Chunk(
            id=_chunk_id(repo_id, parsed.path, kind, start, end, key, embedding_text),
            symbol_id=symbol_id,
            symbol_ids=covered,
            kind=kind,
            path=parsed.path,
            start_line=start,
            end_line=end,
            text=text,
            embedding_text=embedding_text,
            token_count=self.count(text),
            language=parsed.language,
        )


def window_chunks(
    repo_id: str,
    path: str,
    language: str,
    lines: list[str],
    symbols: list[Symbol],
    window_tokens: int,
    overlap_tokens: int,
    counter: TokenCounter = count_tokens,
) -> list[Chunk]:
    """Fixed-size token windows on line boundaries, with overlap. Structure-blind baseline."""
    costs = [counter(line) + 1 for line in lines]
    chunks: list[Chunk] = []
    start = 1
    n = len(lines)
    while start <= n:
        used, end = 0, start - 1
        while end < n and (used == 0 or used + costs[end] <= window_tokens):
            used += costs[end]
            end += 1
        trimmed = _trim_blank(lines, start, end)
        if trimmed is not None:
            text = _slice(lines, trimmed[0], trimmed[1])
            covered = tuple(s.id for s in symbols if trimmed[0] <= s.start_line <= trimmed[1])
            chunks.append(
                Chunk(
                    id=_chunk_id(repo_id, path, ChunkKind.WINDOW, trimmed[0], trimmed[1], "", text),
                    symbol_id=covered[0] if covered else None,
                    symbol_ids=covered,
                    kind=ChunkKind.WINDOW,
                    path=path,
                    start_line=trimmed[0],
                    end_line=trimmed[1],
                    text=text,
                    embedding_text=text,
                    token_count=counter(text),
                    language=language,
                )
            )
        if end >= n:
            break
        back, next_start = 0, end + 1
        while next_start - 1 > start and back + costs[next_start - 2] <= overlap_tokens:
            back += costs[next_start - 2]
            next_start -= 1
        start = next_start
    return chunks


def text_chunks(
    repo_id: str,
    path: str,
    lines: list[str],
    window_lines: int,
    overlap_lines: int,
    counter: TokenCounter = count_tokens,
) -> list[Chunk]:
    """Chunk non-code text. Markdown splits at headings first, then by line windows."""
    sections: list[tuple[int, int, str]] = []
    if path.lower().endswith((".md", ".markdown", ".rst")):
        start, title = 1, ""
        in_fence = False
        for lineno, line in enumerate(lines, start=1):
            if line.lstrip().startswith("```"):
                in_fence = not in_fence
            if not in_fence and _MD_HEADING.match(line) and lineno > start:
                sections.append((start, lineno - 1, title))
                start = lineno
            if not in_fence and _MD_HEADING.match(line):
                title = line.lstrip("#").strip()
        sections.append((start, len(lines), title))
    else:
        sections.append((1, len(lines), ""))

    chunks: list[Chunk] = []
    step = max(1, window_lines - overlap_lines)
    for sec_start, sec_end, title in sections:
        win_start = sec_start
        while win_start <= sec_end:
            win_end = min(sec_end, win_start + window_lines - 1)
            trimmed = _trim_blank(lines, win_start, win_end)
            if trimmed is not None:
                text = _slice(lines, trimmed[0], trimmed[1])
                header = f"# path: {path}" + (f"\n# section: {title}" if title else "")
                chunks.append(
                    Chunk(
                        id=_chunk_id(
                            repo_id, path, ChunkKind.TEXT, trimmed[0], trimmed[1], title, text
                        ),
                        symbol_id=None,
                        kind=ChunkKind.TEXT,
                        path=path,
                        start_line=trimmed[0],
                        end_line=trimmed[1],
                        text=text,
                        embedding_text=enrich(header, text),
                        token_count=counter(text),
                        language="text",
                    )
                )
            if win_end >= sec_end:
                break
            win_start += step
    return chunks
