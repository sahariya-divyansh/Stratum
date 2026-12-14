from stratum.generation.answer import parse_citations, strip_invalid, validate_citations
from stratum.models import Chunk, ChunkKind, RetrievedChunk
from stratum.retrieval.context import pack_context


def _bundle(n: int):  # type: ignore[no-untyped-def]
    items = [
        RetrievedChunk(
            chunk=Chunk(
                id=str(i),
                symbol_id=None,
                kind=ChunkKind.SYMBOL,
                path=f"f{i}.py",
                start_line=1,
                end_line=2,
                text="x = 1",
                embedding_text="x = 1",
                token_count=3,
                language="python",
            ),
            score=1.0 / (i + 1),
        )
        for i in range(n)
    ]
    return pack_context(items, budget_tokens=10_000)


def test_parse_citations_handles_grouped_and_repeated_tags() -> None:
    assert parse_citations("A [1]. B [2, 3][1]. C [10]") == [1, 2, 3, 10]
    assert parse_citations("no tags, [a] or [ ] here") == []


def test_validate_flags_tags_outside_context() -> None:
    check = validate_citations("uses [1] and [2] and [7]", _bundle(2))
    assert check.valid == [1, 2]
    assert check.invalid == [7]
    assert check.validity == 2 / 3


def test_validity_is_none_without_citations() -> None:
    assert validate_citations("no citations", _bundle(1)).validity is None


def test_strip_invalid_keeps_valid_tags() -> None:
    text = "First [1]. Second [4]. Both [1, 4]."
    assert strip_invalid(text, [4]) == "First [1]. Second. Both [1]."
    assert strip_invalid(text, []) == text
