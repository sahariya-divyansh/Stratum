"""Query intent classification.

The rule-based router looks for identifiers and a small set of phrasings. It is fast,
deterministic, and explainable; an LLM router can replace it behind a flag when queries are
too free-form for rules (see ``docs/adr/0007-rule-based-router.md``).
"""

from __future__ import annotations

import json
import re
from collections.abc import Callable
from typing import Protocol

from stratum.config import RetrievalSettings
from stratum.logging import get_logger
from stratum.models import Intent, QueryPlan, Relation

log = get_logger(__name__)

_BACKTICK = re.compile(r"`([^`]+)`")
_IDENT = re.compile(r"\b[A-Za-z_][A-Za-z0-9_]*(?:\.[A-Za-z_][A-Za-z0-9_]*)*(?:\(\))?")
_CODE_SHAPED = re.compile(
    r"^(?:[a-z0-9]+_[a-z0-9_]+|_+[A-Za-z0-9_]+|[a-z]+[A-Z][A-Za-z0-9]*|[A-Z][a-z0-9]+[A-Z][A-Za-z0-9]*"
    r"|[A-Za-z_]\w*\.[A-Za-z_][\w.]*|[A-Za-z_]\w*\(\))$"
)
_COMMON_CAPITALISED = frozenset(
    {
        "A",
        "An",
        "Are",
        "Can",
        "Do",
        "Does",
        "Explain",
        "Find",
        "How",
        "I",
        "If",
        "In",
        "Is",
        "List",
        "Of",
        "Should",
        "Show",
        "The",
        "What",
        "When",
        "Where",
        "Which",
        "Who",
        "Why",
    }
)

# Order matters: the first matching pattern wins, so specific phrasings come first.
_RELATIONAL: list[tuple[re.Pattern[str], Relation, int]] = [
    (
        re.compile(
            r"\b(what|which)\b[^?]*\b(does|do)\b[^?]*\b(call|invoke|use|depend\s+on)\b", re.I
        ),
        Relation.CALLEES,
        1,
    ),
    (re.compile(r"\b(callees|calls\s+made\s+by|dependencies\s+of)\b", re.I), Relation.CALLEES, 1),
    (
        re.compile(
            r"\b(subclass(es)?|inherit(s|ing)?\s+from|extends?|derived\s+from"
            r"|implement(s|ations)?\s+of)\b",
            re.I,
        ),
        Relation.SUBCLASSES,
        1,
    ),
    (re.compile(r"\b(imports?|imported\s+by)\b", re.I), Relation.IMPORTERS, 1),
    (
        re.compile(r"\b(breaks?|affect(s|ed)?|impact(s|ed)?)\b.*\b(chang|modif|renam|remov)", re.I),
        Relation.CALLERS,
        2,
    ),
    (re.compile(r"\b(what|which|who)\b[^?]*\b(calls?|invokes?|uses)\b", re.I), Relation.CALLERS, 1),
    (
        re.compile(r"\b(callers?|call\s+sites?|usages?|references?)\s+(of|to|for)\b", re.I),
        Relation.CALLERS,
        1,
    ),
    (re.compile(r"\b(is|are|gets?)\s+(called|invoked|used)\b", re.I), Relation.CALLERS, 1),
    (re.compile(r"\bcalled\s+(by|from)\b", re.I), Relation.CALLERS, 1),
]
_PLAIN_WORD = re.compile(r"\b[A-Za-z_][A-Za-z0-9_]*\b")
_QUESTION_WORDS = frozenset(
    {
        "what",
        "which",
        "who",
        "where",
        "how",
        "why",
        "when",
        "does",
        "the",
        "calls",
        "call",
        "called",
        "uses",
        "use",
        "used",
        "defined",
        "function",
        "functions",
        "method",
        "methods",
        "class",
        "classes",
        "module",
        "modules",
        "import",
        "imports",
        "from",
        "inherit",
        "inherits",
        "subclasses",
        "and",
        "for",
        "are",
        "this",
        "that",
        "with",
    }
)
SymbolCheck = Callable[[str], bool]

_LOOKUP = re.compile(
    r"\b(where\s+(is|are)\b.*\b(defined|declared|implemented|located)|"
    r"(find|show|locate|open)\s+(me\s+)?(the\s+)?(definition|declaration|source|implementation|class|function|method)|"
    r"definition\s+of|where\s+(is|are|does|do)\s+.*\blive|which\s+file)\b",
    re.I,
)
_USAGE = re.compile(
    r"\b(how\s+(do|can|should|would)\s+(i|you|we)|how\s+to|example\s+of|usage\s+of|"
    r"configure|set\s*up|enable|disable|customi[sz]e|pass(ing)?\s+.*\s+to)\b",
    re.I,
)


def extract_identifiers(question: str) -> list[str]:
    """Names in the question that look like code: backticked, dotted, or cased identifiers."""
    found: list[str] = [m.strip().removesuffix("()") for m in _BACKTICK.findall(question)]
    stripped = _BACKTICK.sub(" ", question)
    for match in _IDENT.finditer(stripped):
        token = match.group()
        if token in _COMMON_CAPITALISED:
            continue
        is_pascal = token[0].isupper() and len(token) > 2 and not token.isupper()
        if _CODE_SHAPED.match(token) or (is_pascal and match.start() > 0):
            found.append(token.removesuffix("()"))
    return list(dict.fromkeys(t for t in found if t))


class RuleRouter:
    """Keyword and identifier heuristics mapped to retrieval strategies."""

    name = "rules"

    def __init__(self, settings: RetrievalSettings):
        self.settings = settings

    def classify(
        self, question: str, is_symbol: SymbolCheck | None = None
    ) -> tuple[Intent, Relation | None, int, list[str]]:
        identifiers = extract_identifiers(question)
        relational = next(
            ((rel, depth) for pattern, rel, depth in _RELATIONAL if pattern.search(question)),
            None,
        )
        lookup = bool(_LOOKUP.search(question))
        if not identifiers and is_symbol is not None and (relational or lookup):
            # Plain words such as "bootstrap" only count as identifiers when the question
            # is phrased as a lookup or relation and the word names a real symbol.
            identifiers = [
                w
                for w in _PLAIN_WORD.findall(question)
                if len(w) > 2 and w.lower() not in _QUESTION_WORDS and is_symbol(w)
            ]
        if identifiers:
            if relational is not None:
                return Intent.RELATIONAL, relational[0], relational[1], identifiers
            if lookup or len(question.split()) <= 3:
                return Intent.SYMBOL_LOOKUP, None, 1, identifiers
        if _USAGE.search(question):
            return Intent.USAGE, None, 1, identifiers
        return Intent.CONCEPTUAL, None, 1, identifiers

    async def plan(self, question: str, is_symbol: SymbolCheck | None = None) -> QueryPlan:
        return self.plan_sync(question, is_symbol)

    def plan_sync(self, question: str, is_symbol: SymbolCheck | None = None) -> QueryPlan:
        intent, relation, depth, identifiers = self.classify(question, is_symbol)
        return build_plan(intent, identifiers, relation, depth, self.settings, self.name)


class LLMClassifier(Protocol):
    async def classify_intent(self, question: str) -> str: ...


class LLMRouter:
    """Asks an LLM for a JSON intent label; falls back to rules on any failure."""

    name = "llm"

    def __init__(self, settings: RetrievalSettings, classifier: LLMClassifier):
        self.settings = settings
        self.classifier = classifier
        self.rules = RuleRouter(settings)

    async def plan(self, question: str, is_symbol: SymbolCheck | None = None) -> QueryPlan:
        intent, relation, depth, identifiers = self.rules.classify(question, is_symbol)
        try:
            payload = json.loads(await self.classifier.classify_intent(question))
            intent = Intent(payload["intent"])
            if payload.get("relation"):
                relation = Relation(payload["relation"])
            identifiers = [str(s) for s in payload.get("symbols", [])] or identifiers
        except (ValueError, KeyError, TypeError, RuntimeError) as exc:
            log.warning("router.llm_fallback", error=str(exc))
        if intent is Intent.RELATIONAL and relation is None:
            relation = Relation.CALLERS
        return build_plan(intent, identifiers, relation, depth, self.settings, self.name)


def build_plan(
    intent: Intent,
    identifiers: list[str],
    relation: Relation | None,
    depth: int,
    settings: RetrievalSettings,
    router: str,
) -> QueryPlan:
    """Translate an intent into retrieval switches."""
    plan = QueryPlan(
        intent=intent,
        target_symbols=identifiers,
        dense_k=settings.dense_k,
        lexical_k=settings.lexical_k,
        final_k=settings.final_k,
        use_rerank=settings.rerank,
        router=router,
    )
    if intent is Intent.SYMBOL_LOOKUP:
        return plan.model_copy(
            update={
                "use_symbol_table": True,
                "use_dense": False,
                "use_graph_expansion": False,
                "use_rerank": False,
            }
        )
    if intent is Intent.RELATIONAL:
        return plan.model_copy(
            update={
                "relation": relation or Relation.CALLERS,
                "depth": max(depth, settings.graph_depth),
                "use_symbol_table": True,
                "use_graph_traversal": True,
                "use_graph_expansion": False,
                "use_rerank": False,
            }
        )
    return plan


def default_plan(settings: RetrievalSettings) -> QueryPlan:
    """The plan used when routing is disabled: hybrid search for every question."""
    return QueryPlan(
        intent=Intent.CONCEPTUAL,
        dense_k=settings.dense_k,
        lexical_k=settings.lexical_k,
        final_k=settings.final_k,
        use_rerank=settings.rerank,
        router="off",
    )
