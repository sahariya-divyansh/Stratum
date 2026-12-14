"""Run the retrieval benchmark across the ablation ladder.

Steps:

1. Fetch each pinned repository and index it twice: structure-aware chunks (``<repo>``) and
   fixed token windows (``<repo>-fixed``). Indexes are reused when the commit, embedder,
   and chunking strategy match, so repeated runs only pay for queries.
2. Run every benchmark question through each configuration in ``eval/ablations.py`` and
   score the ranked chunks with ``eval/metrics.py``.
3. Optionally (``--answers``) generate answers with the full system, check citations, and
   ask the judge model to score them.

Metrics use verified items when any exist; otherwise all items are used and the results
are flagged as unverified.

Usage: ``python -m eval.harness [--configs A,B,F] [--limit N] [--answers] [--reindex]``
"""

from __future__ import annotations

import argparse
import asyncio
import json
import os
import platform
import random
import time
from collections.abc import Sequence
from datetime import UTC, datetime
from functools import partial
from pathlib import Path
from typing import Any

import stratum
from eval.ablations import Ablation, select
from eval.common import CACHE, ROOT, RepoSpec, ensure_checkout, load_benchmark, load_repos
from eval.judge import JUDGE_V1, judge_answer
from eval.metrics import (
    Span,
    accuracy,
    confusion,
    matched_files,
    matched_targets,
    mean,
    percentile,
    ranking_metrics,
    recall_at,
)
from stratum.config import Settings, load_settings
from stratum.generation.llm import create_llm
from stratum.generation.prompts import ANSWER_V1
from stratum.logging import configure_logging, get_logger
from stratum.models import Intent, RetrievedChunk
from stratum.retrieval.reranker import Reranker, create_reranker
from stratum.retrieval.router import RuleRouter
from stratum.services import Services

log = get_logger("eval")

SEED = 7
DEFAULT_OUTPUT = ROOT / "eval" / "results" / "latest.json"
INTENTS = [i.value for i in Intent]


def _data_dir(settings: Settings) -> Path:
    override = os.environ.get("STRATUM_EVAL_DATA_DIR")
    if override:
        return Path(override)
    slug = "".join(ch if ch.isalnum() else "-" for ch in settings.embedder.model.lower())
    return CACHE / "data" / f"{settings.embedder.provider}-{slug}"


def _dir_size(path: Path) -> int:
    if not path.exists():
        return 0
    return sum(p.stat().st_size for p in path.rglob("*") if p.is_file())


def _with(settings: Settings, **sections: dict[str, Any]) -> Settings:
    update = {
        name: getattr(settings, name).model_copy(update=values) for name, values in sections.items()
    }
    return settings.model_copy(update=update)


def _load_reranker(settings: Settings) -> tuple[Reranker | None, str]:
    try:
        reranker = create_reranker(settings.retrieval, settings.data_dir / "models")
        reranker.score("probe", ["probe"])
    except Exception as exc:
        return None, f"{type(exc).__name__}: {str(exc).splitlines()[0][:200]}"
    return reranker, "ok"


def _index(services: Services, spec: RepoSpec, chunking: str, reindex: bool) -> dict[str, Any]:
    repo_id = spec.name if chunking == "ast" else f"{spec.name}-fixed"
    existing = services.store.get_repo(repo_id)
    reusable = (
        existing is not None
        and not reindex
        and existing.commit_sha == spec.sha
        and existing.embedder == services.embedder.name
        and existing.chunking == chunking
    )
    if not reusable:
        root = ensure_checkout(spec)
        services.indexer.index(str(root), name=repo_id)
        existing = services.store.get_repo(repo_id)
    assert existing is not None
    stats = dict(existing.stats)
    collection = services.settings.qdrant_path / "collection" / f"stratum_{repo_id}"
    return {
        "repo_id": repo_id,
        "chunking": chunking,
        "reused": reusable,
        "files": stats.get("files"),
        "chunks": stats.get("chunks"),
        "symbols": sum((stats.get("symbols") or {}).values()),
        "edges": stats.get("edges", {}),
        "timings_s": stats.get("timings_s", {}),
        "vector_bytes": _dir_size(collection),
    }


def _gold_spans(services: Services, repo_id: str) -> dict[str, list[Span]]:
    spans: dict[str, list[Span]] = {}
    for s in services.store.symbols(repo_id):
        spans.setdefault(s.qualified_name, []).append(Span(s.path, s.start_line, s.end_line))
    return spans


def _spans(items: Sequence[RetrievedChunk]) -> list[Span]:
    return [Span(r.chunk.path, r.chunk.start_line, r.chunk.end_line) for r in items]


def _summarize(rows: list[dict[str, Any]]) -> dict[str, Any]:
    keys = ["recall@5", "recall@10", "mrr", "ndcg@10"]

    def agg(subset: list[dict[str, Any]]) -> dict[str, Any]:
        return {
            "n": len(subset),
            "symbol": {k: mean(r["symbol"][k] for r in subset) for k in keys},
            "file": {k: mean(r["file"][k] for r in subset) for k in keys},
            "context": {
                "recall": mean(r["context"]["recall"] for r in subset),
                "chunks": mean(r["context"]["chunks"] for r in subset),
            },
        }

    by_intent = {
        intent: agg([r for r in rows if r["intent"] == intent])
        for intent in INTENTS
        if any(r["intent"] == intent for r in rows)
    }
    stages = sorted({s for r in rows for s in r["latency_ms"]})
    latency = {}
    for stage in stages:
        values = [r["latency_ms"][stage] for r in rows if stage in r["latency_ms"]]
        latency[stage] = {"p50": percentile(values, 50), "p95": percentile(values, 95)}
    return {"overall": agg(rows), "by_intent": by_intent, "latency_ms": latency}


async def _run_config(
    services: Services,
    ablation: Ablation,
    items: list[dict[str, Any]],
    gold: dict[str, dict[str, list[Span]]],
) -> list[dict[str, Any]]:
    rows = []
    settings = services.settings.retrieval
    for item in items:
        repo_id = item["repo"] if ablation.chunking == "ast" else f"{item['repo']}-fixed"
        result = await services.pipeline.retrieve(
            item["question"], repo_id, ablation.plan(settings)
        )
        spans = _spans(result.items[: settings.final_k])
        targets = {g: gold[item["repo"]].get(g, []) for g in item["gold_symbols"]}
        sym_matches = matched_targets(spans, targets)
        file_matches = matched_files(spans, item["gold_files"])
        context = _spans(result.context_items)
        context_matches = matched_targets(context, targets)
        first_hit = next((i for i, m in enumerate(sym_matches) if m), None)
        rows.append(
            {
                "id": item["id"],
                "repo": item["repo"],
                "intent": item["intent"],
                "planned_intent": result.plan.intent.value,
                "symbol": ranking_metrics(sym_matches, len(targets)),
                "file": ranking_metrics(file_matches, len(set(item["gold_files"]))),
                "context": {
                    "recall": recall_at(context_matches, len(targets), len(context)),
                    "chunks": len(context),
                },
                "first_hit_rank": None if first_hit is None else first_hit + 1,
                "top": [
                    {
                        "path": r.chunk.path,
                        "lines": [r.chunk.start_line, r.chunk.end_line],
                        "source": r.source,
                    }
                    for r in result.items[:3]
                ],
                "latency_ms": {k: round(v, 3) for k, v in result.timings_ms.items()},
            }
        )
    return rows


def _rounded(value: Any) -> Any:
    if isinstance(value, float):
        return round(value, 4)
    if isinstance(value, dict):
        return {k: _rounded(v) for k, v in value.items()}
    if isinstance(value, list):
        return [_rounded(v) for v in value]
    return value


def _route_all(services: Services, items: list[dict[str, Any]]) -> list[tuple[str, str]]:
    """(expected, predicted) intent for each item under the rule router."""
    router = RuleRouter(services.settings.retrieval)
    pairs = []
    for item in items:
        is_symbol = partial(services.store.has_symbol, item["repo"])
        intent, *_ = router.classify(item["question"], is_symbol)
        pairs.append((item["intent"], intent.value))
    return pairs


async def _run_answers(
    services: Services,
    items: list[dict[str, Any]],
    gold: dict[str, dict[str, list[Span]]],
    judge_model: str | None,
) -> list[dict[str, Any]]:
    judge_llm = create_llm(
        services.settings.llm.model_copy(update={"model": judge_model})
        if judge_model
        else services.settings.llm
    )
    out = []
    for item in items:
        answer = await services.answers.answer(item["question"], item["repo"])
        targets = {g: gold[item["repo"]].get(g, []) for g in item["gold_symbols"]}
        cited = [Span(c.path, c.start_line, c.end_line) for c in answer.citations]
        relevant = [
            bool(m) or c.path in item["gold_files"]
            for m, c in zip(matched_targets(cited, targets), cited, strict=True)
        ]
        context = "\n\n".join(
            f"[{i}] {r.chunk.path}:{r.chunk.start_line}-{r.chunk.end_line}\n{r.chunk.text}"
            for i, r in enumerate(answer.retrieved, start=1)
        )
        record: dict[str, Any] = {
            "id": item["id"],
            "repo": item["repo"],
            "intent": item["intent"],
            "question": item["question"],
            "answer": answer.text,
            "citation_validity": answer.citation_validity,
            "citation_precision": mean(1.0 if r else 0.0 for r in relevant) if relevant else None,
            "latency_ms": answer.latency_ms,
            "usage": answer.usage.model_dump(),
            "model": answer.model,
        }
        try:
            verdict = await judge_answer(
                judge_llm,
                item["question"],
                item["gold_symbols"],
                item.get("reference_answer"),
                context,
                answer.text,
            )
            record["judge"] = {
                "correctness": verdict.correctness,
                "groundedness": verdict.groundedness,
                "rationale": verdict.rationale,
            }
        except Exception as exc:
            record["judge_error"] = f"{type(exc).__name__}: {exc}"
        out.append(record)
    return out


def _answer_summary(records: list[dict[str, Any]]) -> dict[str, Any]:
    def agg(subset: list[dict[str, Any]]) -> dict[str, Any]:
        judged = [r for r in subset if "judge" in r]
        validity = [r["citation_validity"] for r in subset if r["citation_validity"] is not None]
        precision = [r["citation_precision"] for r in subset if r["citation_precision"] is not None]
        return {
            "n": len(subset),
            "judged": len(judged),
            "correctness": mean(r["judge"]["correctness"] for r in judged),
            "groundedness": mean(r["judge"]["groundedness"] for r in judged),
            "citation_validity": mean(validity),
            "citation_precision": mean(precision),
        }

    return {
        "overall": agg(records),
        "by_intent": {
            i: agg([r for r in records if r["intent"] == i])
            for i in INTENTS
            if any(r["intent"] == i for r in records)
        },
    }


def run(
    configs: Sequence[str] | str | None = None,
    output: Path = DEFAULT_OUTPUT,
    *,
    limit: int | None = None,
    repos: Sequence[str] | None = None,
    reindex: bool = False,
    answers: bool = False,
    judge_model: str | None = None,
) -> Path:
    """Run the benchmark and write a results JSON file. Returns the output path."""
    random.seed(SEED)
    base = load_settings()
    configure_logging(base.log_level, base.json_logs)
    base = base.model_copy(update={"data_dir": _data_dir(base)})
    base = _with(base, router={"mode": "rules"})
    selected = select(",".join(configs) if not isinstance(configs, str) and configs else configs)

    specs = [s for s in load_repos() if not repos or s.name in repos]
    items = [i for i in load_benchmark() if i["repo"] in {s.name for s in specs}]
    verified = [i for i in items if i.get("verified")]
    scored = verified or items
    if limit:
        scored = scored[:limit]

    reranker, rerank_status = _load_reranker(base)
    started = time.perf_counter()
    index_info: list[dict[str, Any]] = []
    gold: dict[str, dict[str, list[Span]]] = {}
    configs_out: dict[str, Any] = {}
    answer_records: list[dict[str, Any]] = []
    services = Services(_with(base, retrieval={"rerank": reranker is not None}), reranker=reranker)
    try:
        for spec in specs:
            for chunking in ("ast", "fixed"):
                scoped = _with(
                    base, ingest={"include": spec.include}, chunking={"strategy": chunking}
                )
                indexer = Services(
                    scoped,
                    store=services.store,
                    vectors=services.vectors,
                    embedder=services.embedder,
                )
                index_info.append({"repo": spec.name, **_index(indexer, spec, chunking, reindex)})
            gold[spec.name] = _gold_spans(services, spec.name)

        missing = sorted({g for i in scored for g in i["gold_symbols"] if g not in gold[i["repo"]]})
        for ablation in selected:
            if ablation.rerank and reranker is None and not ablation.router:
                configs_out[ablation.key] = {
                    "label": ablation.label,
                    "skipped": f"no reranker available ({rerank_status})",
                }
                continue
            t0 = time.perf_counter()
            rows = asyncio.run(_run_config(services, ablation, scored, gold))
            label = ablation.label
            if ablation.rerank and reranker is None:
                label += " (rerank unavailable)"
            configs_out[ablation.key] = {
                "label": label,
                "chunking": ablation.chunking,
                "wall_s": round(time.perf_counter() - t0, 2),
                "summary": _summarize(rows),
                "rows": rows,
            }
            log.info("eval.config", config=ablation.key, items=len(rows))

        router_pairs = _route_all(services, scored)
        embedder_name = services.embedder.name
        if answers:
            answer_records = asyncio.run(_run_answers(services, scored, gold, judge_model))
    finally:
        services.close()

    llm_cfg = base.llm
    results: dict[str, Any] = {
        "created_at": datetime.now(UTC).isoformat(timespec="seconds"),
        "stratum_version": stratum.__version__,
        "python": platform.python_version(),
        "seed": SEED,
        "wall_s": round(time.perf_counter() - started, 2),
        "benchmark": {
            "items_total": len(items),
            "items_verified": len(verified),
            "items_scored": len(scored),
            "unverified": not verified,
            "missing_gold_symbols": missing,
            "by_intent": {i: sum(1 for x in scored if x["intent"] == i) for i in INTENTS},
            "by_repo": {s.name: sum(1 for x in scored if x["repo"] == s.name) for s in specs},
        },
        "repos": [
            {
                "name": s.name,
                "url": s.url,
                "sha": s.sha,
                "language": s.language,
                "include": s.include,
            }
            for s in specs
        ],
        "models": {
            "embedder": {
                "provider": base.embedder.provider,
                "model": embedder_name,
                "max_length": base.embedder.max_length,
            },
            "reranker": {
                "model": base.retrieval.rerank_model,
                "status": rerank_status,
            },
            "llm": {"provider": llm_cfg.provider, "model": llm_cfg.model} if answers else None,
            "judge": {"model": judge_model or llm_cfg.model, "prompt": JUDGE_V1.id}
            if answers
            else None,
            "answer_prompt": ANSWER_V1.id if answers else None,
        },
        "retrieval_settings": base.retrieval.model_dump(mode="json"),
        "indexes": index_info,
        "router": {
            "accuracy": accuracy(router_pairs),
            "confusion": confusion(router_pairs, INTENTS),
        },
        "configs": configs_out,
        "answers": _answer_summary(answer_records) if answer_records else None,
    }
    output.parent.mkdir(parents=True, exist_ok=True)
    output.write_text(json.dumps(_rounded(results), indent=1) + "\n")
    if answer_records:
        answers_path = output.with_name("answers.jsonl")
        answers_path.write_text("".join(json.dumps(r) + "\n" for r in answer_records))
    log.info("eval.done", output=str(output), wall_s=results["wall_s"])
    return output


def main() -> None:
    parser = argparse.ArgumentParser(description="Run the Stratum retrieval benchmark.")
    parser.add_argument("--configs", default=None, help="e.g. A,B,F (default: all)")
    parser.add_argument("--output", type=Path, default=DEFAULT_OUTPUT)
    parser.add_argument("--limit", type=int, default=None, help="score only the first N items")
    parser.add_argument("--repos", default=None, help="comma-separated repository names")
    parser.add_argument("--reindex", action="store_true", help="rebuild indexes from scratch")
    parser.add_argument("--answers", action="store_true", help="also generate and judge answers")
    parser.add_argument("--judge-model", default=None)
    args = parser.parse_args()
    run(
        args.configs,
        args.output,
        limit=args.limit,
        repos=args.repos.split(",") if args.repos else None,
        reindex=args.reindex,
        answers=args.answers,
        judge_model=args.judge_model,
    )


if __name__ == "__main__":
    main()
