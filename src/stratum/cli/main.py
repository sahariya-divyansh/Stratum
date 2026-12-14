"""Command-line interface."""

from __future__ import annotations

import asyncio
import importlib
import json
import os
import sys
from pathlib import Path
from typing import Annotated, Any

import typer
from rich.console import Console
from rich.live import Live
from rich.markdown import Markdown
from rich.table import Table

from stratum.config import Settings, load_settings
from stratum.graph.store import GraphHit
from stratum.logging import configure_logging
from stratum.models import Answer, Relation
from stratum.services import Services

app = typer.Typer(
    name="stratum",
    help="Structure-aware question answering over codebases.",
    no_args_is_help=True,
    add_completion=False,
)
eval_app = typer.Typer(help="Run and report the retrieval benchmark.", no_args_is_help=True)
app.add_typer(eval_app, name="eval")

console = Console()
err = Console(stderr=True)

RepoOption = Annotated[
    str | None, typer.Option("--repo", "-r", help="Repository id (defaults to the only one).")
]


class _State:
    settings: Settings | None = None
    services: Services | None = None


state = _State()


def _services() -> Services:
    if state.services is None:
        state.settings = state.settings or load_settings()
        state.services = Services(state.settings)
    return state.services


def _fail(message: str) -> typer.Exit:
    err.print(f"[red]error:[/red] {message}")
    return typer.Exit(code=1)


def _repo_id(repo: str | None) -> str:
    repos = _services().store.list_repos()
    if repo:
        if not any(r.id == repo for r in repos):
            raise _fail(f"unknown repository {repo!r}; run `stratum stats` to list repositories")
        return repo
    if len(repos) == 1:
        return repos[0].id
    if not repos:
        raise _fail("no repositories indexed yet; run `stratum index <path>` first")
    raise _fail("several repositories are indexed; pass --repo " + "|".join(r.id for r in repos))


def _close_services() -> None:
    if state.services is not None:
        state.services.close()
        state.services = None


@app.callback()
def main(
    ctx: typer.Context,
    config: Annotated[
        Path | None, typer.Option("--config", "-c", help="Path to a stratum.toml file.")
    ] = None,
    data_dir: Annotated[
        Path | None, typer.Option("--data-dir", help="Where indexes are stored.")
    ] = None,
    verbose: Annotated[bool, typer.Option("--verbose", "-v", help="Debug logging.")] = False,
) -> None:
    if config is not None:
        os.environ["STRATUM_CONFIG"] = str(config)
    overrides: dict[str, Any] = {}
    if data_dir is not None:
        overrides["data_dir"] = data_dir
    settings = load_settings(**overrides)
    if verbose:
        settings.log_level = "DEBUG"
    configure_logging(settings.log_level if verbose else "WARNING", settings.json_logs)
    state.settings = settings
    state.services = None
    ctx.call_on_close(_close_services)


@app.command()
def index(
    source: Annotated[str, typer.Argument(help="Local path or git URL.")],
    name: Annotated[str | None, typer.Option(help="Repository id to store it under.")] = None,
    update: Annotated[bool, typer.Option("--update", help="Re-index changed files only.")] = False,
    ref: Annotated[str | None, typer.Option(help="Git ref to check out for URLs.")] = None,
    chunking: Annotated[
        str | None, typer.Option(help="Chunking strategy: ast (default) or fixed.")
    ] = None,
) -> None:
    """Index a repository."""
    services = _services()
    if chunking is not None:
        if chunking not in ("ast", "fixed"):
            raise _fail("--chunking must be 'ast' or 'fixed'")
        services.settings.chunking.strategy = chunking  # type: ignore[assignment]

    from rich.progress import BarColumn, MofNCompleteColumn, Progress, TextColumn

    with Progress(
        TextColumn("{task.description}"),
        BarColumn(),
        MofNCompleteColumn(),
        console=err,
        transient=True,
    ) as progress:
        tasks: dict[str, Any] = {}

        def on_progress(stage: str, done: int, total: int) -> None:
            if stage not in tasks:
                tasks[stage] = progress.add_task(stage, total=total)
            progress.update(tasks[stage], completed=done, total=total)

        report = services.indexer.index(
            source, name=name, update=update, ref=ref, progress=on_progress
        )

    table = Table(title=f"Indexed {report.repo_id}", show_header=False, title_justify="left")
    table.add_row("commit", report.commit_sha or "-")
    table.add_row(
        "files",
        f"{report.files_total} ({report.files_changed} changed, {report.files_removed} removed)",
    )
    table.add_row(
        "chunks",
        f"{report.chunks_total} ({report.chunks_embedded} embedded, "
        f"{report.chunks_deleted} deleted)",
    )
    symbols = report.stats.get("symbols", {})
    table.add_row("symbols", ", ".join(f"{k}={v}" for k, v in sorted(symbols.items())))
    edges = report.stats.get("edges", {})
    table.add_row(
        "edges",
        ", ".join(f"{k}={v['resolved']}/{v['total']}" for k, v in sorted(edges.items())),
    )
    table.add_row("time", ", ".join(f"{k}={v:.2f}s" for k, v in report.timings_s.items()))
    console.print(table)


def _print_context(answer_or_items: Answer) -> None:
    table = Table(title="Retrieved context", title_justify="left")
    for col in ("tag", "location", "symbol", "source", "score"):
        table.add_column(col)
    for i, item in enumerate(answer_or_items.retrieved, start=1):
        c = item.chunk
        table.add_row(
            str(i),
            f"{c.path}:{c.start_line}-{c.end_line}",
            (c.symbol_id and _symbol_name(c.symbol_id)) or "",
            item.source,
            f"{item.score:.4f}",
        )
    console.print(table)


def _symbol_name(symbol_id: str) -> str:
    sym = _services().store.get_symbol(symbol_id)
    return sym.qualified_name if sym else ""


@app.command()
def ask(
    question: Annotated[str, typer.Argument(help="Question about the code.")],
    repo: RepoOption = None,
    show_context: Annotated[
        bool, typer.Option("--show-context", help="Print retrieved chunks.")
    ] = False,
    no_rerank: Annotated[
        bool, typer.Option("--no-rerank", help="Skip cross-encoder reranking.")
    ] = False,
    retrieve_only: Annotated[
        bool,
        typer.Option("--retrieve-only", help="Show retrieval results without calling the LLM."),
    ] = False,
    as_json: Annotated[bool, typer.Option("--json", help="Emit the answer as JSON.")] = False,
) -> None:
    """Answer a question about an indexed repository."""
    services = _services()
    if no_rerank:
        services.settings.retrieval.rerank = False
    repo_id = _repo_id(repo)

    if retrieve_only:
        result = asyncio.run(services.pipeline.retrieve(question, repo_id))
        if as_json:
            console.print_json(
                json.dumps(
                    {
                        "plan": result.plan.model_dump(mode="json"),
                        "items": [
                            r.model_dump(mode="json", exclude={"chunk": {"embedding_text"}})
                            for r in result.items
                        ],
                        "expansion": [
                            r.model_dump(mode="json", exclude={"chunk": {"embedding_text"}})
                            for r in result.expansion
                        ],
                        "latency_ms": result.timings_ms,
                    }
                )
            )
            return
        console.print(
            f"[bold]intent[/bold] {result.plan.intent.value}"
            + (f"  relation={result.plan.relation.value}" if result.plan.relation else "")
            + (
                f"  targets={', '.join(result.plan.target_symbols)}"
                if result.plan.target_symbols
                else ""
            )
        )
        table = Table(title_justify="left")
        for col in ("#", "location", "symbol", "source", "score"):
            table.add_column(col)
        labels = [str(i) for i in range(1, len(result.items) + 1)]
        labels += ["+"] * len(result.expansion)
        for label, item in zip(labels, result.context_items, strict=True):
            c = item.chunk
            table.add_row(
                label,
                f"{c.path}:{c.start_line}-{c.end_line}",
                _symbol_name(c.symbol_id) if c.symbol_id else "",
                item.source,
                f"{item.score:.4f}",
            )
        console.print(table)
        return

    async def run() -> Answer:
        text = ""
        final: Answer | None = None
        with Live(Markdown(""), console=console, refresh_per_second=12, transient=as_json) as live:
            async for event in services.answers.stream(question, repo_id):
                if event["type"] == "token":
                    text += event["text"]
                    live.update(Markdown(text))
                elif event["type"] == "answer":
                    final = event["answer"]
                    live.update(Markdown(final.text))
        assert final is not None
        return final

    answer = asyncio.run(run())
    if as_json:
        console.print_json(
            answer.model_dump_json(
                exclude={"retrieved": {"__all__": {"chunk": {"embedding_text"}}}}
            )
        )
        return
    if answer.citations:
        console.print()
        for cite in answer.citations:
            console.print(
                f"  [{cite.tag}] {cite.label()}" + (f"  {cite.symbol}" if cite.symbol else "")
            )
    if answer.invalid_citations:
        err.print(f"[yellow]removed invalid citations: {answer.invalid_citations}[/yellow]")
    if show_context:
        _print_context(answer)
    timing = ", ".join(f"{k}={v:.0f}ms" for k, v in answer.latency_ms.items())
    err.print(f"[dim]{answer.plan.intent.value} | {answer.model} | {timing}[/dim]")


@app.command()
def symbols(
    query: Annotated[str, typer.Argument(help="Name, qualified name, or fragment.")],
    repo: RepoOption = None,
    limit: Annotated[int, typer.Option(help="Maximum results.")] = 20,
) -> None:
    """Search the symbol table."""
    found = _services().store.find_symbols(_repo_id(repo), query, limit)
    if not found:
        raise _fail(f"no symbol matches {query!r}")
    table = Table(title_justify="left")
    for col in ("kind", "qualified name", "location", "signature"):
        table.add_column(col, overflow="fold")
    for s in found:
        table.add_row(
            s.kind.value, s.qualified_name, f"{s.path}:{s.start_line}-{s.end_line}", s.signature
        )
    console.print(table)


def _graph_command(symbol: str, repo: str | None, depth: int, relation: Relation) -> None:
    services = _services()
    repo_id = _repo_id(repo)
    candidates = services.store.find_symbols(repo_id, symbol, 5)
    target = next((s for s in candidates if s.kind.value != "module"), None) or (
        candidates[0] if candidates else None
    )
    if target is None:
        raise _fail(f"no symbol matches {symbol!r}")
    hits: list[GraphHit] = services.store.traverse(target.id, relation, depth)
    console.print(
        f"[bold]{relation.value} of {target.qualified_name}[/bold] "
        f"({target.path}:{target.start_line})"
    )
    if not hits:
        console.print("  none found")
        return
    table = Table(title_justify="left")
    for col in ("depth", "symbol", "location", "confidence"):
        table.add_column(col)
    for h in hits:
        table.add_row(
            str(h.depth),
            h.symbol.qualified_name,
            f"{h.symbol.path}:{h.symbol.start_line}",
            f"{h.confidence:.2f}",
        )
    console.print(table)


@app.command()
def callers(
    symbol: Annotated[str, typer.Argument(help="Symbol name or qualified name.")],
    repo: RepoOption = None,
    depth: Annotated[int, typer.Option(help="Traversal depth.")] = 1,
) -> None:
    """List functions that call a symbol."""
    _graph_command(symbol, repo, depth, Relation.CALLERS)


@app.command()
def callees(
    symbol: Annotated[str, typer.Argument(help="Symbol name or qualified name.")],
    repo: RepoOption = None,
    depth: Annotated[int, typer.Option(help="Traversal depth.")] = 1,
) -> None:
    """List functions a symbol calls."""
    _graph_command(symbol, repo, depth, Relation.CALLEES)


@app.command()
def stats(repo: RepoOption = None) -> None:
    """Show indexed repositories and their statistics."""
    store = _services().store
    repos = store.list_repos() if repo is None else [r for r in store.list_repos() if r.id == repo]
    if not repos:
        raise _fail("no repositories indexed")
    table = Table(title_justify="left")
    for col in (
        "repo",
        "commit",
        "files",
        "chunks",
        "symbols",
        "resolved calls",
        "embedder",
        "indexed",
    ):
        table.add_column(col)
    for r in repos:
        s = store.stats(r.id)
        calls = s["edges"].get("CALLS", {"resolved": 0, "total": 0})
        table.add_row(
            r.id,
            (r.commit_sha or "-")[:10],
            str(s["files"]),
            str(s["chunks"]),
            str(sum(v for k, v in s["symbols"].items() if k != "module")),
            f"{calls['resolved']}/{calls['total']}",
            r.embedder,
            r.indexed_at,
        )
    console.print(table)


@app.command()
def serve(
    host: Annotated[str, typer.Option(help="Bind address.")] = "127.0.0.1",
    port: Annotated[int, typer.Option(help="Port.")] = 8000,
) -> None:
    """Run the HTTP API and web UI."""
    import uvicorn

    from stratum.api.app import create_app

    uvicorn.run(create_app(_services()), host=host, port=port, log_level="warning")


def _eval_module(name: str) -> Any:
    root = Path.cwd()
    if not (root / "eval" / "harness.py").exists():
        raise _fail("run evaluation commands from the repository root (eval/ not found)")
    if str(root) not in sys.path:
        sys.path.insert(0, str(root))
    return importlib.import_module(f"eval.{name}")


@eval_app.command("run")
def eval_run(
    configs: Annotated[
        str, typer.Option(help="Comma-separated ablation configs to run, e.g. A,B,F.")
    ] = "A,B,C,D,E,F",
    output: Annotated[Path, typer.Option(help="Where to write the results JSON.")] = Path(
        "eval/results/latest.json"
    ),
) -> None:
    """Index the benchmark repositories and run the ablation study."""
    harness = _eval_module("harness")
    harness.run(configs=[c.strip() for c in configs.split(",") if c.strip()], output=output)


@eval_app.command("report")
def eval_report(
    results: Annotated[Path, typer.Option(help="Results JSON from `eval run`.")] = Path(
        "eval/results/latest.json"
    ),
) -> None:
    """Write docs/results.md and charts from a results file."""
    _eval_module("report").write_report(results)


if __name__ == "__main__":
    app()
