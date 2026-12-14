"""Request and response bodies for the HTTP API."""

from __future__ import annotations

from typing import Any, Literal

from pydantic import BaseModel, Field

from stratum.models import Answer, Symbol


class Problem(BaseModel):
    """RFC 9457 problem details."""

    type: str = "about:blank"
    title: str
    status: int
    detail: str | None = None
    instance: str | None = None


class IndexRequest(BaseModel):
    source: str = Field(description="Local path (on the server) or git URL.")
    name: str | None = Field(
        default=None, description="Repository id; defaults to the folder name."
    )
    ref: str | None = Field(default=None, description="Git ref to check out for URLs.")


class IndexResponse(BaseModel):
    repo_id: str
    commit_sha: str | None
    files_total: int
    files_changed: int
    files_removed: int
    chunks_total: int
    chunks_embedded: int
    chunks_deleted: int
    timings_s: dict[str, float]
    stats: dict[str, Any]


class RepoOut(BaseModel):
    id: str
    name: str
    origin: str
    commit_sha: str | None
    chunking: str
    embedder: str
    indexed_at: str
    stats: dict[str, Any]


class AskRequest(BaseModel):
    question: str = Field(min_length=1, max_length=4000)
    repo: str | None = Field(
        default=None, description="Repository id; optional if only one exists."
    )
    stream: bool = Field(default=False, description="Stream Server-Sent Events instead of JSON.")
    rerank: bool | None = Field(default=None, description="Override the configured reranking.")


class AnswerOut(Answer):
    """An answer; ``retrieved`` chunks omit their embedding text."""


class GraphNode(BaseModel):
    symbol: Symbol
    depth: int
    confidence: float
    line: int


class GraphResponse(BaseModel):
    root: Symbol
    direction: Literal["callers", "callees", "subclasses", "importers"]
    depth: int
    nodes: list[GraphNode]


class Health(BaseModel):
    status: Literal["ok"] = "ok"
    version: str
    repos: int
