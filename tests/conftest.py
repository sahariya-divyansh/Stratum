from __future__ import annotations

import shutil
from collections.abc import Iterator
from pathlib import Path

import pytest

from stratum.config import Settings
from stratum.generation.llm import FakeLLM
from stratum.graph.store import SQLiteStore
from stratum.index.embedder import HashingEmbedder
from stratum.index.vector_store import QdrantVectorStore
from stratum.services import Services

FIXTURE_REPO = Path(__file__).parent / "fixtures" / "sample_repo"


@pytest.fixture
def settings(tmp_path: Path) -> Settings:
    return Settings(
        data_dir=tmp_path / "data",
        embedder={"provider": "hashing", "dimensions": 256},
        llm={"provider": "fake"},
    )


@pytest.fixture
def services(settings: Settings) -> Iterator[Services]:
    svc = Services(
        settings,
        store=SQLiteStore(":memory:"),
        vectors=QdrantVectorStore.in_memory(),
        embedder=HashingEmbedder(256),
        llm=FakeLLM(),
    )
    yield svc
    svc.close()


@pytest.fixture
def sample_repo(tmp_path: Path) -> Path:
    target = tmp_path / "sample_repo"
    shutil.copytree(FIXTURE_REPO, target)
    return target


@pytest.fixture
def indexed(services: Services, sample_repo: Path) -> Services:
    services.indexer.index(str(sample_repo), name="sample")
    return services
