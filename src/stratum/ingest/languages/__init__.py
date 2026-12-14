"""Language adapter registry."""

from __future__ import annotations

from functools import cache
from pathlib import PurePosixPath

from stratum.ingest.languages.base import LanguageAdapter, ParsedFile

__all__ = ["LanguageAdapter", "ParsedFile", "get_adapter", "language_for_path", "supported"]

_EXTENSIONS: dict[str, str] = {
    ".py": "python",
    ".pyi": "python",
    ".ts": "typescript",
    ".tsx": "typescript",
    ".mts": "typescript",
    ".cts": "typescript",
    ".js": "javascript",
    ".jsx": "javascript",
    ".mjs": "javascript",
    ".cjs": "javascript",
}


def language_for_path(path: str) -> str | None:
    return _EXTENSIONS.get(PurePosixPath(path).suffix.lower())


def supported() -> list[str]:
    return sorted(set(_EXTENSIONS.values()))


@cache
def get_adapter(language: str) -> LanguageAdapter:
    if language == "python":
        from stratum.ingest.languages.python import PythonAdapter

        return PythonAdapter()
    if language == "typescript":
        from stratum.ingest.languages.typescript import TypeScriptAdapter

        return TypeScriptAdapter()
    if language == "javascript":
        from stratum.ingest.languages.typescript import JavaScriptAdapter

        return JavaScriptAdapter()
    raise KeyError(f"no adapter for language {language!r}")
