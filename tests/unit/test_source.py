from pathlib import Path

import pytest

from stratum.config import DEFAULT_EXCLUDES
from stratum.ingest.source import SourceError, is_git_url, iter_source_files, resolve_source


def _write(root: Path, rel: str, content: str | bytes = "x = 1\n") -> None:
    path = root / rel
    path.parent.mkdir(parents=True, exist_ok=True)
    if isinstance(content, bytes):
        path.write_bytes(content)
    else:
        path.write_text(content)


def _walk(root: Path, **kw: object) -> list[str]:
    files = iter_source_files(
        root,
        include=kw.get("include", []),  # type: ignore[arg-type]
        exclude=list(DEFAULT_EXCLUDES),
        max_file_bytes=kw.get("max_bytes", 10_000),  # type: ignore[arg-type]
        text_extensions=[".md"],
    )
    return [f.path for f in files]


def test_walk_respects_gitignore_defaults_and_filters(tmp_path: Path) -> None:
    _write(tmp_path, ".gitignore", "secret/\n*.log\n/rootonly.py\n")
    _write(tmp_path, "pkg/a.py")
    _write(tmp_path, "pkg/.gitignore", "local.py\n")
    _write(tmp_path, "pkg/local.py")
    _write(tmp_path, "pkg/sub/rootonly.py")
    _write(tmp_path, "rootonly.py")
    _write(tmp_path, "secret/b.py")
    _write(tmp_path, "debug.log", "log")
    _write(tmp_path, "node_modules/lib/index.js")
    _write(tmp_path, "web/app.min.js")
    _write(tmp_path, "web/app.ts", "export const a = 1;\n")
    _write(tmp_path, "README.md", "# hi\n")
    _write(tmp_path, "data.bin.py", b"\x00\x01binary")
    _write(tmp_path, "empty.py", "")
    _write(tmp_path, "huge.py", "x" * 20_000)
    _write(tmp_path, "image.png", b"\x89PNG")
    assert _walk(tmp_path) == ["README.md", "pkg/a.py", "pkg/sub/rootonly.py", "web/app.ts"]


def test_include_globs_narrow_the_walk(tmp_path: Path) -> None:
    _write(tmp_path, "src/a.py")
    _write(tmp_path, "tests/test_a.py")
    assert _walk(tmp_path, include=["src/**"]) == ["src/a.py"]


def test_source_files_carry_language_and_hash(tmp_path: Path) -> None:
    _write(tmp_path, "a.py", "print(1)\n")
    [f] = iter_source_files(tmp_path, [], [], 1000, [])
    assert f.language == "python" and len(f.content_hash) == 64 and f.size == 9


def test_resolve_local_source(tmp_path: Path) -> None:
    info = resolve_source(str(tmp_path), tmp_path / "cache")
    assert info.root == tmp_path.resolve() and info.commit_sha is None
    with pytest.raises(SourceError):
        resolve_source(str(tmp_path / "missing"), tmp_path / "cache")


def test_git_url_detection(tmp_path: Path) -> None:
    assert is_git_url("https://github.com/encode/httpx")
    assert is_git_url("git@github.com:encode/httpx.git")
    assert not is_git_url(str(tmp_path))
