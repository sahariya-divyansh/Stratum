import pytest

from stratum.config import RetrievalSettings
from stratum.models import Intent, Relation
from stratum.retrieval.router import RuleRouter, default_plan, extract_identifiers

ROUTER = RuleRouter(RetrievalSettings())
KNOWN = {"bootstrap", "checkout"}


@pytest.mark.parametrize(
    ("question", "intent", "relation"),
    [
        ("Where is `RetryPolicy` defined?", Intent.SYMBOL_LOOKUP, None),
        ("Find the definition of parse_header_v2", Intent.SYMBOL_LOOKUP, None),
        ("Client.send", Intent.SYMBOL_LOOKUP, None),
        ("What calls `send`?", Intent.RELATIONAL, Relation.CALLERS),
        ("Who uses formatTotal?", Intent.RELATIONAL, Relation.CALLERS),
        ("What does bootstrap call?", Intent.RELATIONAL, Relation.CALLEES),
        ("Which classes inherit from BaseAuth?", Intent.RELATIONAL, Relation.SUBCLASSES),
        ("Which modules import httpx._models?", Intent.RELATIONAL, Relation.IMPORTERS),
        ("What breaks if I change parse_header_v2?", Intent.RELATIONAL, Relation.CALLERS),
        ("How does connection pooling work?", Intent.CONCEPTUAL, None),
        ("How do I configure timeouts?", Intent.USAGE, None),
        ("How can I set up retries for flaky requests?", Intent.USAGE, None),
    ],
)
def test_rule_router(question: str, intent: Intent, relation: Relation | None) -> None:
    got_intent, got_relation, _, _ = ROUTER.classify(question, KNOWN.__contains__)
    assert got_intent is intent
    assert got_relation is relation


def test_impact_questions_traverse_two_hops() -> None:
    plan = ROUTER.plan_sync("What breaks if I change parse_header_v2?")
    assert plan.depth == 2
    assert plan.use_graph_traversal and not plan.use_rerank


def test_plain_words_need_symbol_check() -> None:
    assert ROUTER.classify("What does bootstrap call?")[0] is Intent.CONCEPTUAL
    assert ROUTER.classify("What does bootstrap call?", KNOWN.__contains__)[3] == ["bootstrap"]


def test_identifier_extraction() -> None:
    assert extract_identifiers("Where is `x.y` and parseHeader and HTTPClient used?") == [
        "x.y",
        "parseHeader",
        "HTTPClient",
    ]
    assert extract_identifiers("How does it work?") == []


def test_default_plan_is_hybrid_everything() -> None:
    plan = default_plan(RetrievalSettings(rerank=True))
    assert plan.use_dense and plan.use_lexical and plan.use_graph_expansion and plan.use_rerank
    assert not plan.use_symbol_table and not plan.use_graph_traversal
