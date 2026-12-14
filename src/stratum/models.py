"""Core data model shared by ingestion, indexing, retrieval, and generation."""

from __future__ import annotations

import hashlib
from enum import StrEnum

from pydantic import BaseModel, ConfigDict, Field


def stable_id(*parts: str, length: int = 32) -> str:
    """Return a deterministic hex id derived from ``parts``."""
    digest = hashlib.sha256("\x1f".join(parts).encode("utf-8")).hexdigest()
    return digest[:length]


class SymbolKind(StrEnum):
    MODULE = "module"
    CLASS = "class"
    FUNCTION = "function"
    METHOD = "method"
    INTERFACE = "interface"
    TYPE = "type"


class ChunkKind(StrEnum):
    SYMBOL = "symbol"
    CLASS_SUMMARY = "class_summary"
    MODULE = "module"
    TEXT = "text"
    WINDOW = "window"


class EdgeKind(StrEnum):
    DEFINES = "DEFINES"
    CALLS = "CALLS"
    IMPORTS = "IMPORTS"
    INHERITS = "INHERITS"
    REFERENCES = "REFERENCES"


class Intent(StrEnum):
    SYMBOL_LOOKUP = "SYMBOL_LOOKUP"
    RELATIONAL = "RELATIONAL"
    CONCEPTUAL = "CONCEPTUAL"
    USAGE = "USAGE"


class Relation(StrEnum):
    CALLERS = "callers"
    CALLEES = "callees"
    SUBCLASSES = "subclasses"
    IMPORTERS = "importers"


class Symbol(BaseModel):
    """A named program entity extracted from source code."""

    model_config = ConfigDict(frozen=True)

    id: str
    name: str
    qualified_name: str
    kind: SymbolKind
    language: str
    path: str
    start_line: int
    end_line: int
    signature: str = ""
    docstring: str = ""
    decorators: tuple[str, ...] = ()
    parent_id: str | None = None
    content_hash: str = ""


class Chunk(BaseModel):
    """A retrievable unit of code or text.

    ``text`` is the raw source used for display and citations; ``embedding_text`` is the
    enriched form (structural header plus code) used for dense and lexical indexing.
    ``symbol_ids`` lists every symbol the chunk covers, which matters for merged chunks.
    """

    model_config = ConfigDict(frozen=True)

    id: str
    symbol_id: str | None
    symbol_ids: tuple[str, ...] = ()
    kind: ChunkKind
    path: str
    start_line: int
    end_line: int
    text: str
    embedding_text: str
    token_count: int
    language: str


class Edge(BaseModel):
    """A directed relation in the code graph. ``dst_id`` is ``None`` when unresolved."""

    model_config = ConfigDict(frozen=True)

    src_id: str
    dst_id: str | None
    dst_name: str
    kind: EdgeKind
    confidence: float = Field(ge=0.0, le=1.0)
    path: str
    line: int


class QueryPlan(BaseModel):
    """The retrieval strategy chosen for a question."""

    intent: Intent
    target_symbols: list[str] = Field(default_factory=list)
    relation: Relation | None = None
    depth: int = 1
    use_symbol_table: bool = False
    use_graph_traversal: bool = False
    use_dense: bool = True
    use_lexical: bool = True
    use_graph_expansion: bool = True
    use_rerank: bool = True
    dense_k: int = 30
    lexical_k: int = 30
    final_k: int = 10
    router: str = "rules"


class RetrievedChunk(BaseModel):
    """A chunk with its final score and the score it received at each stage."""

    chunk: Chunk
    score: float
    stage_scores: dict[str, float] = Field(default_factory=dict)
    source: str = ""


class Citation(BaseModel):
    model_config = ConfigDict(frozen=True)

    tag: int
    path: str
    start_line: int
    end_line: int
    symbol: str | None = None

    def label(self) -> str:
        return f"{self.path}:{self.start_line}-{self.end_line}"


class Usage(BaseModel):
    input_tokens: int = 0
    output_tokens: int = 0


class Answer(BaseModel):
    """A generated answer with validated citations and retrieval diagnostics."""

    question: str
    text: str
    citations: list[Citation] = Field(default_factory=list)
    invalid_citations: list[int] = Field(default_factory=list)
    citation_validity: float | None = None
    plan: QueryPlan
    retrieved: list[RetrievedChunk] = Field(default_factory=list)
    latency_ms: dict[str, float] = Field(default_factory=dict)
    usage: Usage = Field(default_factory=Usage)
    model: str = ""
    prompt_version: str = ""
