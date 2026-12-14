from stratum.models import Chunk, ChunkKind, RetrievedChunk
from stratum.retrieval.context import pack_context


def _item(cid: str, path: str, start: int, score: float, size: int = 10) -> RetrievedChunk:
    text = "\n".join(["value = compute(value)"] * size)
    return RetrievedChunk(
        chunk=Chunk(
            id=cid,
            symbol_id=None,
            kind=ChunkKind.SYMBOL,
            path=path,
            start_line=start,
            end_line=start + size - 1,
            text=text,
            embedding_text=text,
            token_count=size * 6,
            language="python",
        ),
        score=score,
    )


def test_blocks_are_grouped_by_file_and_ordered_by_line() -> None:
    items = [
        _item("1", "b.py", 50, 0.9),
        _item("2", "a.py", 30, 0.8),
        _item("3", "b.py", 10, 0.7),
        _item("4", "a.py", 5, 0.6),
    ]
    bundle = pack_context(items, budget_tokens=10_000)
    assert [b.label for b in bundle.blocks] == [
        "b.py:10-19",
        "b.py:50-59",
        "a.py:5-14",
        "a.py:30-39",
    ]
    assert [b.tag for b in bundle.blocks] == [1, 2, 3, 4]
    assert bundle.text.startswith("[1] b.py:10-19\n```python\n")


def test_budget_skips_large_chunks_but_keeps_smaller_ones() -> None:
    items = [_item("big", "a.py", 1, 0.9, size=200), _item("small", "b.py", 1, 0.5, size=3)]
    bundle = pack_context(items, budget_tokens=200)
    assert [b.item.chunk.id for b in bundle.blocks] == ["small"]
    assert bundle.dropped == 1
    assert bundle.tokens <= 200


def test_empty_input_produces_empty_bundle() -> None:
    bundle = pack_context([], budget_tokens=100)
    assert bundle.blocks == [] and bundle.text == ""
