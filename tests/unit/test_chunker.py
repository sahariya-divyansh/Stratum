from itertools import pairwise

from stratum.config import ChunkingSettings
from stratum.graph.builder import build_file_graph
from stratum.ingest.chunker import AstChunker, split_lines_by_tokens, text_chunks, window_chunks
from stratum.ingest.languages import get_adapter
from stratum.models import Chunk, ChunkKind
from stratum.tokens import count_tokens


def _chunks(source: str, path: str = "pkg/mod.py", **cfg: int) -> list[Chunk]:
    lines = source.splitlines()
    parsed = get_adapter("python").parse(source.encode(), path)
    graph = build_file_graph("repo", parsed, lines)
    chunker = AstChunker(ChunkingSettings(**cfg))  # type: ignore[arg-type]
    return chunker.chunk("repo", parsed, lines, graph.module, graph.symbols)


LONG_FN = (
    'def big(a, b):\n    """Do a lot."""\n'
    + "".join(
        f"    value_{i} = compute(a, b, {i}) + transform(value_{i - 1} if {i} else 0)\n"
        for i in range(60)
    )
    + "    return value_59\n"
)


def test_oversized_symbol_splits_at_statements_with_signature_on_every_part() -> None:
    chunks = _chunks(LONG_FN, max_chunk_tokens=200, min_chunk_tokens=10)
    parts = [c for c in chunks if c.kind is ChunkKind.SYMBOL]
    assert len(parts) > 2
    for i, part in enumerate(parts, start=1):
        assert f"part {i}/{len(parts)}" in part.embedding_text
        assert "# signature: def big(a, b):" in part.embedding_text
        assert part.token_count <= 200
        assert not part.text.startswith(" " * 5)  # never cut inside a statement
    assert parts[0].start_line == 1
    assert parts[-1].end_line == LONG_FN.count("\n")
    covered = [line for p in parts for line in range(p.start_line, p.end_line + 1)]
    assert covered == list(range(1, LONG_FN.count("\n") + 1))


def test_small_top_level_units_are_merged() -> None:
    source = "import os\n\nX = 1\n\ndef a():\n    return 1\n\ndef b():\n    return 2\n"
    chunks = _chunks(source, min_chunk_tokens=40)
    assert len(chunks) == 1
    assert chunks[0].start_line == 1 and chunks[0].end_line == 9
    assert len(chunks[0].symbol_ids) == 3  # module, a, b


def test_class_produces_summary_and_method_chunks() -> None:
    source = (
        "class Client:\n"
        '    """HTTP client."""\n'
        "    timeout = 5\n\n"
        "    def get(self, url):\n"
        '        """Fetch a URL."""\n'
        "        return self.send('GET', url)\n\n"
        "    def send(self, method, url):\n"
        "        return (method, url)\n"
    )
    chunks = _chunks(source, min_chunk_tokens=1)
    kinds = [c.kind for c in chunks]
    assert kinds == [ChunkKind.CLASS_SUMMARY, ChunkKind.SYMBOL, ChunkKind.SYMBOL]
    summary = chunks[0]
    assert summary.start_line == 1 and summary.end_line == 3
    assert "attributes: timeout" in summary.embedding_text
    assert "def get(self, url):  # Fetch a URL." in summary.embedding_text
    method = chunks[1]
    assert '# class: Client - "HTTP client."' in method.embedding_text
    assert "# symbol: pkg.mod.Client.get (method)" in method.embedding_text
    assert method.text.startswith("    def get")


def test_module_code_becomes_module_chunk() -> None:
    source = (
        "import os\n\n\ndef f():\n"
        + "    x = 1\n" * 30
        + "\n\nif __name__ == '__main__':\n    f()\n"
    )
    chunks = _chunks(source, min_chunk_tokens=1)
    module_chunks = [c for c in chunks if c.kind is ChunkKind.MODULE]
    assert [(c.start_line, c.end_line) for c in module_chunks] == [(1, 1), (37, 38)]


def test_chunk_ids_are_deterministic_and_content_sensitive() -> None:
    first = {c.id for c in _chunks(LONG_FN)}
    assert first == {c.id for c in _chunks(LONG_FN)}
    assert first != {c.id for c in _chunks(LONG_FN.replace("compute", "calc"))}


def test_window_chunks_overlap_and_attach_symbols() -> None:
    lines = LONG_FN.splitlines()
    parsed = get_adapter("python").parse(LONG_FN.encode(), "pkg/mod.py")
    graph = build_file_graph("repo", parsed, lines)
    windows = window_chunks("repo", "pkg/mod.py", "python", lines, graph.symbols, 150, 30)
    assert len(windows) > 3
    for prev, nxt in pairwise(windows):
        assert nxt.start_line <= prev.end_line  # overlap
        assert nxt.start_line > prev.start_line  # progress
    assert windows[0].symbol_ids == (graph.symbols[0].id,)
    assert all(w.kind is ChunkKind.WINDOW for w in windows)


def test_split_lines_by_tokens_respects_budget() -> None:
    lines = [f"line_{i} = {i}" for i in range(100)]
    pieces = split_lines_by_tokens(lines, 1, 100, 40, count_tokens)
    assert pieces[0][0] == 1 and pieces[-1][1] == 100
    for start, end in pieces:
        assert sum(count_tokens(lines[i - 1]) + 1 for i in range(start, end + 1)) <= 40


def test_markdown_splits_at_headings_outside_code_fences() -> None:
    md = "# Title\nintro\n\n## Usage\n```\n# not a heading\n```\ntext\n## API\nmore\n"
    chunks = text_chunks("repo", "README.md", md.splitlines(), 50, 5)
    assert [(c.start_line, c.end_line) for c in chunks] == [(1, 2), (4, 8), (9, 10)]
    assert "# section: Usage" in chunks[1].embedding_text


def test_jsdoc_stays_with_the_definition_it_documents() -> None:
    source = (
        "import { a } from './a';\n"
        "\n"
        "/**\n"
        " * Handle options and return a request.\n"
        " */\n"
        "export type Handler = (options: Options) => Request;\n"
        "\n"
        "/** Not attached: separated by a blank line. */\n"
        "\n"
        "export function run(): void {\n"
        "  a();\n"
        "}\n"
    )
    lines = source.splitlines()
    parsed = get_adapter("typescript").parse(source.encode(), "src/handler.ts")
    graph = build_file_graph("repo", parsed, lines)
    chunks = AstChunker(ChunkingSettings(min_chunk_tokens=1)).chunk(
        "repo", parsed, lines, graph.module, graph.symbols
    )
    handler = next(s for s in parsed.symbols if s.name == "Handler")
    run = next(s for s in parsed.symbols if s.name == "run")
    assert (handler.start_line, handler.docstring) == (3, "Handle options and return a request.")
    assert (run.start_line, run.docstring) == (10, "")
    owner = next(c for c in chunks if c.start_line <= 6 <= c.end_line)
    assert owner.start_line <= 3
