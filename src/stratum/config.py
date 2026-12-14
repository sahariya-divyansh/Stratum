"""Application settings loaded from defaults, ``stratum.toml``, and ``STRATUM_*`` variables.

Precedence, highest first: explicit init arguments, environment variables (``.env``
included), the TOML file, then the defaults below. Nested fields use ``__`` in variable
names, e.g. ``STRATUM_RETRIEVAL__RRF_K=60``.
"""

from __future__ import annotations

import os
from pathlib import Path
from typing import Literal

from pydantic import BaseModel, Field, SecretStr
from pydantic_settings import (
    BaseSettings,
    PydanticBaseSettingsSource,
    SettingsConfigDict,
    TomlConfigSettingsSource,
)

DEFAULT_EXCLUDES: tuple[str, ...] = (
    "**/node_modules/**",
    "**/dist/**",
    "**/build/**",
    "**/vendor/**",
    "**/third_party/**",
    "**/.venv/**",
    "**/venv/**",
    "**/__pycache__/**",
    "**/*.min.js",
    "**/*.min.css",
    "**/*.map",
    "**/package-lock.json",
    "**/yarn.lock",
    "**/pnpm-lock.yaml",
    "**/poetry.lock",
    "**/uv.lock",
    "**/Cargo.lock",
    "**/*.generated.*",
    "**/*_pb2.py",
    "**/*.d.ts",
)


class IngestSettings(BaseModel):
    include: list[str] = Field(default_factory=list)
    exclude: list[str] = Field(default_factory=lambda: list(DEFAULT_EXCLUDES))
    max_file_bytes: int = 1_000_000
    text_extensions: list[str] = Field(
        default_factory=lambda: [".md", ".rst", ".txt", ".toml", ".yaml", ".yml", ".json", ".cfg"]
    )


class ChunkingSettings(BaseModel):
    strategy: Literal["ast", "fixed"] = "ast"
    max_chunk_tokens: int = 512
    min_chunk_tokens: int = 48
    window_tokens: int = 512
    window_overlap_tokens: int = 64
    text_window_lines: int = 60
    text_overlap_lines: int = 10


class EmbedderSettings(BaseModel):
    provider: Literal["fastembed", "onnx", "sentence-transformers", "openai", "hashing"] = (
        "fastembed"
    )
    model: str = "jinaai/jina-embeddings-v2-base-code"
    model_path: str | None = None
    batch_size: int = 32
    max_length: int = 512
    query_prefix: str = ""
    dimensions: int = 768
    base_url: str = "https://api.openai.com/v1"
    api_key: SecretStr | None = None


class VectorStoreSettings(BaseModel):
    provider: Literal["qdrant"] = "qdrant"
    url: str | None = None
    api_key: SecretStr | None = None


class RetrievalSettings(BaseModel):
    rrf_k: int = 60
    dense_k: int = 30
    lexical_k: int = 30
    final_k: int = 10
    expand_top_n: int = 5
    expand_decay: float = 0.5
    expand_max_neighbors: int = 4
    expand_max_added: int = 5
    rerank: bool = False
    rerank_provider: Literal["fastembed", "sentence-transformers"] = "fastembed"
    rerank_model: str = "BAAI/bge-reranker-base"
    rerank_candidates: int = 30
    lexical_name_boost: int = 3
    context_budget_tokens: int = 6000
    graph_depth: int = 1


class RouterSettings(BaseModel):
    mode: Literal["rules", "llm", "off"] = "rules"


class LLMSettings(BaseModel):
    provider: Literal["openai", "anthropic", "fake"] = "openai"
    model: str = "gpt-4.1-mini"
    base_url: str = "https://api.openai.com/v1"
    api_key: SecretStr | None = None
    max_tokens: int = 2048
    temperature: float | None = 0.0
    timeout_s: float = 120.0
    effort: Literal["low", "medium", "high", "xhigh", "max"] | None = None


class Settings(BaseSettings):
    """Top-level configuration."""

    model_config = SettingsConfigDict(
        env_prefix="STRATUM_",
        env_nested_delimiter="__",
        env_file=".env",
        extra="ignore",
    )

    data_dir: Path = Path(".stratum")
    log_level: str = "INFO"
    json_logs: bool = False
    ingest: IngestSettings = Field(default_factory=IngestSettings)
    chunking: ChunkingSettings = Field(default_factory=ChunkingSettings)
    embedder: EmbedderSettings = Field(default_factory=EmbedderSettings)
    vector_store: VectorStoreSettings = Field(default_factory=VectorStoreSettings)
    retrieval: RetrievalSettings = Field(default_factory=RetrievalSettings)
    router: RouterSettings = Field(default_factory=RouterSettings)
    llm: LLMSettings = Field(default_factory=LLMSettings)

    @classmethod
    def settings_customise_sources(
        cls,
        settings_cls: type[BaseSettings],
        init_settings: PydanticBaseSettingsSource,
        env_settings: PydanticBaseSettingsSource,
        dotenv_settings: PydanticBaseSettingsSource,
        file_secret_settings: PydanticBaseSettingsSource,
    ) -> tuple[PydanticBaseSettingsSource, ...]:
        toml_path = Path(os.environ.get("STRATUM_CONFIG", "stratum.toml"))
        return (
            init_settings,
            env_settings,
            dotenv_settings,
            TomlConfigSettingsSource(settings_cls, toml_file=toml_path),
            file_secret_settings,
        )

    @property
    def db_path(self) -> Path:
        return self.data_dir / "stratum.db"

    @property
    def qdrant_path(self) -> Path:
        return self.data_dir / "qdrant"

    @property
    def repo_cache_dir(self) -> Path:
        return self.data_dir / "repos"


def load_settings(**overrides: object) -> Settings:
    return Settings(**overrides)  # type: ignore[arg-type]
