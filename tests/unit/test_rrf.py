import pytest
from hypothesis import given
from hypothesis import strategies as st

from stratum.retrieval.hybrid import rrf_fuse


def test_rrf_scores_follow_formula() -> None:
    fused = dict(rrf_fuse([[("a", 9.0), ("b", 1.0)], [("b", 0.5), ("c", 0.1)]], k=60))
    assert fused["a"] == pytest.approx(1 / 61)
    assert fused["b"] == pytest.approx(1 / 62 + 1 / 61)
    assert fused["c"] == pytest.approx(1 / 62)


def test_rrf_ignores_raw_scores_and_orders_by_agreement() -> None:
    fused = rrf_fuse([[("x", 1000.0), ("y", 1.0)], [("y", 0.01), ("z", 0.001)]])
    assert [doc for doc, _ in fused] == ["y", "x", "z"]


def test_rrf_weights_scale_contributions() -> None:
    fused = dict(rrf_fuse([[("a", 1)], [("b", 1)]], k=10, weights=[2.0, 1.0]))
    assert fused["a"] == pytest.approx(2 / 11)
    assert fused["b"] == pytest.approx(1 / 11)
    with pytest.raises(ValueError):
        rrf_fuse([[("a", 1)]], weights=[1.0, 2.0])


@given(
    st.lists(st.lists(st.sampled_from("abcdefgh"), unique=True, max_size=8), min_size=1, max_size=4)
)
def test_rrf_is_deterministic_and_complete(rankings: list[list[str]]) -> None:
    as_scored = [[(d, 1.0) for d in r] for r in rankings]
    fused = rrf_fuse(as_scored)
    assert fused == rrf_fuse(as_scored)
    assert {d for d, _ in fused} == {d for r in rankings for d in r}
    scores = [s for _, s in fused]
    assert scores == sorted(scores, reverse=True)
