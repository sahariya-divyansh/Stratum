from hypothesis import given
from hypothesis import strategies as st

from stratum.index.lexical import LexicalIndex, split_identifier, tokenize_code
from stratum.models import Chunk, ChunkKind
from stratum.tokens import count_tokens


def test_split_identifier_handles_all_cases() -> None:
    assert split_identifier("parseHeaderV2") == ["parse", "Header", "V2"]
    assert split_identifier("HTTPServerError") == ["HTTP", "Server", "Error"]
    assert split_identifier("parse_header_v2") == ["parse", "header", "v2"]
    assert split_identifier("max-retries") == ["max", "retries"]
    assert split_identifier("Client") == ["Client"]


def test_tokenize_keeps_original_identifier_and_parts() -> None:
    tokens = tokenize_code("def parseHeaderV2(raw): return raw")
    assert tokens[:4] == ["parseheaderv2", "parse", "header", "v2"]
    assert "raw" in tokens
    assert "def" not in tokens and "return" not in tokens


def test_tokenize_drops_single_characters_and_stopwords() -> None:
    assert tokenize_code("a = b + the_value") == ["the_value", "value"]


@given(st.from_regex(r"[a-z]{2,6}(_[a-z]{2,6}){1,3}", fullmatch=True))
def test_snake_identifier_round_trips(identifier: str) -> None:
    tokens = tokenize_code(identifier)
    assert tokens[0] == identifier
    assert "_".join(split_identifier(identifier)) == identifier


@given(st.text(max_size=200))
def test_tokenizer_never_crashes_and_lowercases(text: str) -> None:
    assert all(t == t.lower() for t in tokenize_code(text))


def test_count_tokens_is_monotonic_in_length() -> None:
    assert count_tokens("") == 0
    assert count_tokens("x = 1") < count_tokens("x = 1\ny = 2")
    assert count_tokens("averyveryverylongidentifier") > count_tokens("short")


def _chunk(cid: str, text: str) -> Chunk:
    return Chunk(
        id=cid,
        symbol_id=None,
        kind=ChunkKind.SYMBOL,
        path=f"{cid}.py",
        start_line=1,
        end_line=1,
        text=text,
        embedding_text=text,
        token_count=1,
        language="python",
    )


def test_lexical_index_matches_identifier_parts() -> None:
    index = LexicalIndex.build(
        [_chunk("a", "def parseHeaderV2(raw): ..."), _chunk("b", "def send_request(): ...")], {}
    )
    assert index.search("parse header", 5)[0][0] == "a"
    assert index.search("send request", 5)[0][0] == "b"
    assert index.search("zzz unknown", 5) == []
