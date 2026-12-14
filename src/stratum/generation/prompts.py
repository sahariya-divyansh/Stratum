"""Versioned prompt templates.

Prompt changes alter answer quality as much as retrieval changes do, so every template has
a version that is recorded on each answer and in evaluation runs.
"""

from __future__ import annotations

from dataclasses import dataclass


@dataclass(frozen=True)
class PromptTemplate:
    name: str
    version: str
    system: str
    user: str

    @property
    def id(self) -> str:
        return f"{self.name}@{self.version}"

    def render_user(self, **values: str) -> str:
        return self.user.format(**values)


NOT_FOUND = "not found in the indexed code"

ANSWER_V1 = PromptTemplate(
    name="answer",
    version="1",
    system=(
        "You answer questions about a codebase using only the numbered code excerpts you are "
        "given. Every excerpt starts with a tag like [3] followed by its file path and line "
        "range.\n\n"
        "Rules:\n"
        "- Support every factual claim with at least one tag, placed right after the claim, "
        "e.g. 'Retries are handled in send() [2].' Cite several tags as [2][5].\n"
        "- Cite only tags that appear in the excerpts. Never invent paths, line numbers, or "
        "tags.\n"
        f"- If the excerpts do not contain the answer, say it is {NOT_FOUND} and stop. Do not "
        "answer from general knowledge.\n"
        "- Refer to code by its real names and keep identifiers in backticks.\n"
        "- Be concise: lead with the direct answer, then the supporting detail."
    ),
    user="Question: {question}\n\nCode excerpts:\n\n{context}\n\nAnswer with citations:",
)

ROUTER_V1 = PromptTemplate(
    name="router",
    version="1",
    system=(
        "Classify a developer's question about a codebase. Reply with one JSON object and "
        "nothing else, with keys:\n"
        '- "intent": one of "SYMBOL_LOOKUP" (where something is defined), "RELATIONAL" '
        '(callers, callees, subclasses, importers, impact of a change), "CONCEPTUAL" (how or '
        'why something works), "USAGE" (how to use or configure something)\n'
        '- "relation": for RELATIONAL only, one of "callers", "callees", "subclasses", '
        '"importers"; otherwise null\n'
        '- "symbols": list of code identifiers mentioned in the question'
    ),
    user="Question: {question}",
)
