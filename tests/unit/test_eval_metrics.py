import math

import pytest

from eval.ablations import ABLATIONS, select
from eval.judge import parse_verdict
from eval.metrics import (
    Span,
    accuracy,
    cohen_kappa,
    confusion,
    hits_symbol,
    matched_files,
    matched_targets,
    ndcg_at,
    percentile,
    ranking_metrics,
    reciprocal_rank,
)
from stratum.config import RetrievalSettings

GOLD = Span("a.py", 10, 40)


@pytest.mark.parametrize(
    ("chunk", "expected"),
    [
        (Span("a.py", 1, 12), True),  # window containing the definition line
        (Span("a.py", 20, 30), True),  # part of the symbol (e.g. a method of a gold class)
        (Span("a.py", 35, 60), False),  # overlaps only the tail
        (Span("a.py", 41, 60), False),
        (Span("b.py", 10, 40), False),
    ],
)
def test_hit_rule(chunk: Span, expected: bool) -> None:
    assert hits_symbol(chunk, GOLD) is expected


def test_ranking_metrics_credit_each_target_once() -> None:
    gold = {"f": [GOLD], "g": [Span("b.py", 1, 5)]}
    ranked = [Span("c.py", 1, 5), Span("a.py", 10, 20), Span("a.py", 21, 30), Span("b.py", 1, 5)]
    matches = matched_targets(ranked, gold)
    assert matches == [set(), {"f"}, {"f"}, {"g"}]
    m = ranking_metrics(matches, n_gold=2)
    assert m["recall@5"] == 1.0
    assert m["mrr"] == 0.5
    dcg = 1 / math.log2(3) + 1 / math.log2(5)
    assert m["ndcg@10"] == pytest.approx(dcg / (1 + 1 / math.log2(3)))


def test_edge_cases() -> None:
    assert reciprocal_rank([set(), set()]) == 0.0
    assert ndcg_at([], 0, 10) == 0.0
    assert ranking_metrics([], 0)["recall@10"] == 0.0
    assert matched_files([Span("a.py", 1, 2), Span("z.py", 1, 2)], ["a.py"]) == [{"a.py"}, set()]


def test_percentile_nearest_rank() -> None:
    values = [float(v) for v in range(1, 101)]
    assert percentile(values, 50) == 50.0
    assert percentile(values, 95) == 95.0
    assert percentile([], 50) == 0.0


def test_router_and_agreement_metrics() -> None:
    pairs = [("A", "A"), ("A", "B"), ("B", "B")]
    assert accuracy(pairs) == pytest.approx(2 / 3)
    assert confusion(pairs, ["A", "B"]) == {"A": {"A": 1, "B": 1}, "B": {"A": 0, "B": 1}}
    assert cohen_kappa([1, 2, 3, 4], [1, 2, 3, 4]) == 1.0
    assert cohen_kappa([1, 1, 2, 2], [1, 2, 1, 2]) == 0.0
    with pytest.raises(ValueError):
        cohen_kappa([], [])


def test_ablation_plans() -> None:
    settings = RetrievalSettings()
    a, d, f = ABLATIONS["A"], ABLATIONS["D"], ABLATIONS["F"]
    assert a.chunking == "fixed"
    plan = a.plan(settings)
    assert plan is not None and not plan.use_lexical and not plan.use_graph_expansion
    plan = d.plan(settings)
    assert plan is not None and plan.use_lexical and plan.use_graph_expansion
    assert f.plan(settings) is None  # the router decides
    assert [x.key for x in select("b, F")] == ["B", "F"]
    with pytest.raises(ValueError):
        select("Z")


def test_judge_verdict_parsing() -> None:
    v = parse_verdict('Sure: {"correctness": 4, "groundedness": 5, "rationale": "ok"}')
    assert (v.correctness, v.groundedness) == (4, 5)
    with pytest.raises(ValueError):
        parse_verdict('{"correctness": 9, "groundedness": 1}')
    with pytest.raises(ValueError):
        parse_verdict("no json here")
