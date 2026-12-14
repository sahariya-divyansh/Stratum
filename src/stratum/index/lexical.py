"""BM25 over a code-aware tokenization.

General-purpose tokenizers treat ``parseHeaderV2`` as one opaque word, so a query for
"parse header" never matches it. The tokenizer here emits the full identifier and its
parts, and the index repeats symbol names and paths to give them a field boost.
"""

from __future__ import annotations

import re
from collections.abc import Iterable, Sequence

import bm25s
import numpy as np

from stratum.models import Chunk, Symbol

_WORD = re.compile(r"[A-Za-z_][A-Za-z0-9_]*(?:-[A-Za-z0-9_]+)*|\d+[A-Za-z]\w*")
_CAMEL = re.compile(r"(?<=[a-z0-9])(?=[A-Z])|(?<=[A-Z])(?=[A-Z][a-z])")
STOPWORDS = frozenset(
    {
        "a",
        "an",
        "and",
        "are",
        "as",
        "async",
        "at",
        "await",
        "be",
        "by",
        "class",
        "cls",
        "const",
        "def",
        "default",
        "do",
        "does",
        "export",
        "false",
        "for",
        "from",
        "function",
        "how",
        "i",
        "if",
        "import",
        "in",
        "is",
        "it",
        "let",
        "new",
        "none",
        "null",
        "of",
        "on",
        "or",
        "private",
        "protected",
        "public",
        "return",
        "self",
        "static",
        "that",
        "the",
        "this",
        "to",
        "true",
        "undefined",
        "var",
        "void",
        "was",
        "what",
        "when",
        "where",
        "which",
        "who",
        "why",
        "with",
    }
)


def split_identifier(token: str) -> list[str]:
    """Split on snake, kebab, camel, and Pascal case boundaries."""
    parts: list[str] = []
    for piece in re.split(r"[_\-]+", token):
        if piece:
            parts.extend(p for p in _CAMEL.split(piece) if p)
    return parts


def tokenize_code(text: str) -> list[str]:
    """Lowercased tokens: each identifier in full, followed by its parts when it has several."""
    tokens: list[str] = []
    for match in _WORD.finditer(text):
        raw = match.group().strip("_-")
        if not raw:
            continue
        whole = raw.lower()
        parts = [p.lower() for p in split_identifier(raw)]
        if len(whole) > 1 and whole not in STOPWORDS:
            tokens.append(whole)
        if len(parts) > 1:
            tokens.extend(p for p in parts if len(p) > 1 and p not in STOPWORDS)
    return tokens


class LexicalIndex:
    """In-memory BM25 index over chunks, rebuilt from the metadata store on load."""

    def __init__(self, k1: float = 1.2, b: float = 0.75):
        self._bm25 = bm25s.BM25(k1=k1, b=b)
        self._ids: list[str] = []

    def __len__(self) -> int:
        return len(self._ids)

    @classmethod
    def build(
        cls,
        chunks: Sequence[Chunk],
        symbols: dict[str, Symbol],
        name_boost: int = 3,
    ) -> LexicalIndex:
        index = cls()
        corpus: list[list[str]] = []
        for chunk in chunks:
            tokens = tokenize_code(chunk.embedding_text)
            fielded = [chunk.path]
            for sid in chunk.symbol_ids:
                sym = symbols.get(sid)
                if sym is not None:
                    fielded.extend((sym.name, sym.qualified_name))
            boost_tokens = tokenize_code(" ".join(fielded))
            corpus.append(tokens + boost_tokens * name_boost or ["\x00empty"])
            index._ids.append(chunk.id)
        if corpus:
            index._bm25.index(corpus, show_progress=False)
        return index

    def search(self, query: str, k: int) -> list[tuple[str, float]]:
        if not self._ids:
            return []
        tokens = tokenize_code(query)
        if not tokens:
            return []
        scores = np.asarray(self._bm25.get_scores(tokens), dtype=np.float64)
        k = min(k, len(self._ids))
        top = np.argpartition(-scores, k - 1)[:k]
        ranked = sorted(top.tolist(), key=lambda i: (-scores[i], self._ids[i]))
        return [(self._ids[i], float(scores[i])) for i in ranked if scores[i] > 0]


def query_identifiers(text: str) -> Iterable[str]:
    return (m.group() for m in _WORD.finditer(text))
