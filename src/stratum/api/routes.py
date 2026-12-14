"""HTTP routes."""

from __future__ import annotations

import json
from collections.abc import AsyncIterator
from typing import Annotated, Any, Literal

from fastapi import APIRouter, Depends, HTTPException, Query, Request
from fastapi.concurrency import run_in_threadpool
from fastapi.responses import StreamingResponse

from stratum import __version__
from stratum.api.schemas import (
    AnswerOut,
    AskRequest,
    GraphNode,
    GraphResponse,
    Health,
    IndexRequest,
    IndexResponse,
    Problem,
    RepoOut,
)
from stratum.graph.store import RepoRecord
from stratum.index.indexer import IndexReport
from stratum.models import Answer, Relation, Symbol
from stratum.services import Services

router = APIRouter()
_PROBLEM: dict[int | str, dict[str, Any]] = {404: {"model": Problem}, 422: {"model": Problem}}


def services(request: Request) -> Services:
    svc: Services = request.app.state.services
    return svc


ServicesDep = Annotated[Services, Depends(services)]


def _repo_out(record: RepoRecord) -> RepoOut:
    return RepoOut(
        id=record.id,
        name=record.name,
        origin=record.origin,
        commit_sha=record.commit_sha,
        chunking=record.chunking,
        embedder=record.embedder,
        indexed_at=record.indexed_at,
        stats=record.stats,
    )


def _index_response(report: IndexReport) -> IndexResponse:
    return IndexResponse(**report.__dict__)


def _resolve_repo(svc: Services, repo: str | None) -> str:
    repos = svc.store.list_repos()
    if repo is not None:
        if not any(r.id == repo for r in repos):
            raise HTTPException(404, f"repository {repo!r} is not indexed")
        return repo
    if len(repos) == 1:
        return repos[0].id
    if not repos:
        raise HTTPException(404, "no repositories are indexed")
    raise HTTPException(422, "several repositories are indexed; specify 'repo'")


def _answer_out(answer: Answer) -> AnswerOut:
    data = answer.model_dump()
    for item in data["retrieved"]:
        item["chunk"]["embedding_text"] = ""
    return AnswerOut.model_validate(data)


@router.get("/health", response_model=Health, tags=["system"])
def health(svc: ServicesDep) -> Health:
    return Health(version=__version__, repos=len(svc.store.list_repos()))


@router.get("/repos", response_model=list[RepoOut], tags=["repositories"])
def list_repos(svc: ServicesDep) -> list[RepoOut]:
    return [_repo_out(r) for r in svc.store.list_repos()]


@router.post(
    "/repos",
    response_model=IndexResponse,
    status_code=201,
    tags=["repositories"],
    responses=_PROBLEM,
)
async def create_repo(body: IndexRequest, svc: ServicesDep) -> IndexResponse:
    report = await run_in_threadpool(svc.indexer.index, body.source, body.name, False, body.ref)
    return _index_response(report)


@router.post(
    "/repos/{repo_id}/reindex",
    response_model=IndexResponse,
    tags=["repositories"],
    responses=_PROBLEM,
)
async def reindex_repo(repo_id: str, svc: ServicesDep) -> IndexResponse:
    record = svc.store.get_repo(repo_id)
    if record is None:
        raise HTTPException(404, f"repository {repo_id!r} is not indexed")
    source = (
        record.root if not record.origin.startswith(("http", "git@", "ssh:")) else record.origin
    )
    report = await run_in_threadpool(svc.indexer.index, source, record.name, True)
    return _index_response(report)


def _sse(event: str, data: object) -> str:
    return f"event: {event}\ndata: {json.dumps(data, default=str)}\n\n"


@router.post(
    "/ask",
    response_model=AnswerOut,
    tags=["question answering"],
    responses={
        **_PROBLEM,
        200: {
            "content": {"text/event-stream": {}},
            "description": "JSON answer, or an SSE stream of `retrieval`, `token`, and "
            "`answer` events when `stream` is true or the client accepts `text/event-stream`.",
        },
    },
)
async def ask(
    body: AskRequest, request: Request, svc: ServicesDep
) -> AnswerOut | StreamingResponse:
    repo_id = _resolve_repo(svc, body.repo)
    if body.rerank is not None:
        svc.settings.retrieval.rerank = body.rerank
    wants_stream = body.stream or "text/event-stream" in request.headers.get("accept", "")
    if not wants_stream:
        return _answer_out(await svc.answers.answer(body.question, repo_id))

    async def events() -> AsyncIterator[str]:
        try:
            async for event in svc.answers.stream(body.question, repo_id):
                if event["type"] == "answer":
                    yield _sse("answer", _answer_out(event["answer"]).model_dump(mode="json"))
                elif event["type"] == "token":
                    yield _sse("token", {"text": event["text"]})
                else:
                    yield _sse(event["type"], {k: v for k, v in event.items() if k != "type"})
        except Exception as exc:  # stream is already open; report the failure in-band
            yield _sse("error", {"title": type(exc).__name__, "detail": str(exc)})

    return StreamingResponse(
        events(), media_type="text/event-stream", headers={"Cache-Control": "no-cache"}
    )


@router.get("/symbols", response_model=list[Symbol], tags=["code graph"], responses=_PROBLEM)
def search_symbols(
    svc: ServicesDep,
    q: Annotated[str, Query(min_length=1, description="Name, qualified name, or fragment.")],
    repo: Annotated[str | None, Query(description="Repository id.")] = None,
    limit: Annotated[int, Query(ge=1, le=200)] = 20,
) -> list[Symbol]:
    return svc.store.find_symbols(_resolve_repo(svc, repo), q, limit)


@router.get(
    "/graph/{symbol_id}", response_model=GraphResponse, tags=["code graph"], responses=_PROBLEM
)
def graph(
    symbol_id: str,
    svc: ServicesDep,
    direction: Annotated[
        Literal["callers", "callees", "subclasses", "importers"], Query()
    ] = "callers",
    depth: Annotated[int, Query(ge=1, le=5)] = 1,
) -> GraphResponse:
    root = svc.store.get_symbol(symbol_id)
    if root is None:
        raise HTTPException(404, f"symbol {symbol_id!r} not found")
    relation = Relation(direction)
    hits = (
        svc.store.importers(root, depth)
        if relation is Relation.IMPORTERS
        else svc.store.traverse(root.id, relation, depth)
    )
    return GraphResponse(
        root=root,
        direction=direction,
        depth=depth,
        nodes=[
            GraphNode(symbol=h.symbol, depth=h.depth, confidence=h.confidence, line=h.line)
            for h in hits
        ],
    )
