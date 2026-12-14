"""Grounded answer generation and citation validation."""

from __future__ import annotations

import re
import time
from collections.abc import AsyncIterator
from dataclasses import dataclass
from typing import Any

from stratum.config import Settings
from stratum.generation.llm import LLMClient
from stratum.generation.prompts import ANSWER_V1, ROUTER_V1, PromptTemplate
from stratum.models import Answer, Citation, QueryPlan, Usage
from stratum.retrieval.context import ContextBundle, pack_context
from stratum.retrieval.pipeline import RetrievalPipeline, RetrievalResult

_CITATION = re.compile(r"\[(\d+(?:\s*,\s*\d+)*)\]")


@dataclass(frozen=True)
class CitationCheck:
    valid: list[int]
    invalid: list[int]

    @property
    def validity(self) -> float | None:
        total = len(self.valid) + len(self.invalid)
        return len(self.valid) / total if total else None


def parse_citations(text: str) -> list[int]:
    """Tags cited in ``text`` in order of first appearance. Accepts ``[1]`` and ``[1, 2]``."""
    seen: dict[int, None] = {}
    for match in _CITATION.finditer(text):
        for part in match.group(1).split(","):
            seen.setdefault(int(part.strip()), None)
    return list(seen)


def validate_citations(text: str, bundle: ContextBundle) -> CitationCheck:
    known = bundle.by_tag()
    tags = parse_citations(text)
    return CitationCheck(
        valid=[t for t in tags if t in known], invalid=[t for t in tags if t not in known]
    )


def strip_invalid(text: str, invalid: list[int]) -> str:
    """Remove tags that do not map to a context block, keeping valid tags in grouped forms."""
    if not invalid:
        return text
    bad = set(invalid)

    def repl(match: re.Match[str]) -> str:
        keep = [p.strip() for p in match.group(1).split(",") if int(p.strip()) not in bad]
        return f"[{', '.join(keep)}]" if keep else ""

    return re.sub(r"\s+(?=[.,;:])", "", _CITATION.sub(repl, text))


class LLMIntentClassifier:
    """Adapter that lets the LLM router use the configured LLM."""

    def __init__(self, llm: LLMClient):
        self.llm = llm

    async def classify_intent(self, question: str) -> str:
        text, _ = await self.llm.complete(
            ROUTER_V1.system, ROUTER_V1.render_user(question=question)
        )
        match = re.search(r"\{.*\}", text, re.S)
        return match.group(0) if match else text


class AnswerEngine:
    def __init__(
        self,
        settings: Settings,
        pipeline: RetrievalPipeline,
        llm: LLMClient,
        prompt: PromptTemplate = ANSWER_V1,
    ):
        self.settings = settings
        self.pipeline = pipeline
        self.llm = llm
        self.prompt = prompt

    def build_context(self, result: RetrievalResult) -> ContextBundle:
        names = {
            s.id: s.qualified_name
            for s in self.pipeline.store.symbols_by_ids(
                [r.chunk.symbol_id for r in result.context_items if r.chunk.symbol_id]
            ).values()
        }
        return pack_context(
            result.context_items, self.settings.retrieval.context_budget_tokens, names
        )

    async def stream(
        self, question: str, repo_id: str, plan: QueryPlan | None = None
    ) -> AsyncIterator[dict[str, Any]]:
        """Yield ``retrieval``, then ``token`` events, then a final ``answer`` event."""
        result = await self.pipeline.retrieve(question, repo_id, plan)
        t0 = time.perf_counter()
        bundle = self.build_context(result)
        result.timings_ms["context"] = round((time.perf_counter() - t0) * 1000, 3)
        yield {
            "type": "retrieval",
            "plan": result.plan.model_dump(mode="json"),
            "context": [
                {"tag": b.tag, "label": b.label, "symbol": b.symbol, "score": b.item.score}
                for b in bundle.blocks
            ],
        }

        parts: list[str] = []
        usage = Usage()
        t0 = time.perf_counter()
        if bundle.blocks:
            user = self.prompt.render_user(question=question, context=bundle.text)
            async for event in self.llm.stream(self.prompt.system, user):
                if isinstance(event, Usage):
                    usage = event
                else:
                    parts.append(event)
                    yield {"type": "token", "text": event}
        else:
            parts.append(
                "Nothing relevant was retrieved; the answer is not found in the indexed code."
            )
            yield {"type": "token", "text": parts[0]}
        result.timings_ms["generate"] = round((time.perf_counter() - t0) * 1000, 3)
        yield {
            "type": "answer",
            "answer": self._finalize(question, "".join(parts), bundle, result, usage),
        }

    async def answer(self, question: str, repo_id: str, plan: QueryPlan | None = None) -> Answer:
        final: Answer | None = None
        async for event in self.stream(question, repo_id, plan):
            if event["type"] == "answer":
                final = event["answer"]
        assert final is not None
        return final

    def _finalize(
        self,
        question: str,
        raw: str,
        bundle: ContextBundle,
        result: RetrievalResult,
        usage: Usage,
    ) -> Answer:
        check = validate_citations(raw, bundle)
        blocks = bundle.by_tag()
        citations = [
            Citation(
                tag=t,
                path=blocks[t].item.chunk.path,
                start_line=blocks[t].item.chunk.start_line,
                end_line=blocks[t].item.chunk.end_line,
                symbol=blocks[t].symbol,
            )
            for t in check.valid
        ]
        return Answer(
            question=question,
            text=strip_invalid(raw, check.invalid),
            citations=citations,
            invalid_citations=check.invalid,
            citation_validity=check.validity,
            plan=result.plan,
            retrieved=[b.item for b in bundle.blocks],
            latency_ms=result.timings_ms,
            usage=usage,
            model=self.llm.model,
            prompt_version=self.prompt.id,
        )
