"""FastAPI application factory."""

from __future__ import annotations

import os
from collections.abc import AsyncIterator
from contextlib import asynccontextmanager
from pathlib import Path

from fastapi import FastAPI, HTTPException, Request
from fastapi.exceptions import RequestValidationError
from fastapi.responses import JSONResponse
from fastapi.staticfiles import StaticFiles

from stratum import __version__
from stratum.api.routes import router
from stratum.config import load_settings
from stratum.generation.llm import LLMError
from stratum.ingest.source import SourceError
from stratum.logging import configure_logging, get_logger
from stratum.retrieval.pipeline import RepoNotFoundError
from stratum.services import Services

log = get_logger(__name__)
PROBLEM_JSON = "application/problem+json"


def _problem(request: Request, status: int, title: str, detail: str | None) -> JSONResponse:
    return JSONResponse(
        {
            "type": "about:blank",
            "title": title,
            "status": status,
            "detail": detail,
            "instance": request.url.path,
        },
        status_code=status,
        media_type=PROBLEM_JSON,
    )


def create_app(services: Services | None = None) -> FastAPI:
    """Build the app. Pass ``services`` to inject test doubles."""
    if services is None:
        settings = load_settings()
        configure_logging(settings.log_level, settings.json_logs)
        services = Services(settings)
    svc = services

    @asynccontextmanager
    async def lifespan(app: FastAPI) -> AsyncIterator[None]:
        app.state.services = svc
        yield
        svc.close()

    app = FastAPI(
        title="Stratum",
        version=__version__,
        description="Structure-aware retrieval-augmented question answering for codebases.",
        lifespan=lifespan,
    )
    app.state.services = svc
    app.include_router(router)

    @app.exception_handler(HTTPException)
    async def http_error(request: Request, exc: HTTPException) -> JSONResponse:
        titles = {404: "Not Found", 422: "Unprocessable Content", 400: "Bad Request"}
        return _problem(
            request, exc.status_code, titles.get(exc.status_code, "Error"), str(exc.detail)
        )

    @app.exception_handler(RequestValidationError)
    async def validation_error(request: Request, exc: RequestValidationError) -> JSONResponse:
        detail = "; ".join(
            f"{'.'.join(str(p) for p in e['loc'])}: {e['msg']}" for e in exc.errors()
        )
        return _problem(request, 422, "Invalid request", detail)

    @app.exception_handler(RepoNotFoundError)
    async def repo_missing(request: Request, exc: RepoNotFoundError) -> JSONResponse:
        return _problem(request, 404, "Not Found", f"repository {exc} is not indexed")

    @app.exception_handler(SourceError)
    async def source_error(request: Request, exc: SourceError) -> JSONResponse:
        return _problem(request, 400, "Invalid source", str(exc))

    @app.exception_handler(LLMError)
    async def llm_error(request: Request, exc: LLMError) -> JSONResponse:
        return _problem(request, 502, "LLM provider error", str(exc))

    @app.exception_handler(Exception)
    async def unexpected(request: Request, exc: Exception) -> JSONResponse:
        log.exception("api.unhandled", path=request.url.path)
        return _problem(request, 500, "Internal Server Error", None)

    web_dir = Path(os.environ.get("STRATUM_WEB_DIR", "web"))
    if (web_dir / "index.html").is_file():
        app.mount("/", StaticFiles(directory=web_dir, html=True), name="web")
    return app
