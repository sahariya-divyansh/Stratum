"""Checks against real embedding models. Deselected by default; run with ``pytest -m live``.

They use the configured embedder (``STRATUM_EMBEDDER__*``), which downloads weights on
first use unless it points at a local ONNX model.
"""

from pathlib import Path

import pytest

from stratum.config import Settings
from stratum.generation.llm import FakeLLM
from stratum.graph.store import SQLiteStore
from stratum.index.vector_store import QdrantVectorStore
from stratum.services import Services

pytestmark = pytest.mark.live


@pytest.fixture
def live_services(tmp_path: Path) -> Services:
    settings = Settings(data_dir=tmp_path / "data", llm={"provider": "fake"})
    return Services(
        settings,
        store=SQLiteStore(":memory:"),
        vectors=QdrantVectorStore.in_memory(),
        llm=FakeLLM(),
    )


async def test_default_embedder_finds_the_tax_code(
    live_services: Services, sample_repo: Path
) -> None:
    live_services.indexer.index(str(sample_repo), name="sample")
    question = "how is sales tax added to a price"
    plan = await live_services.pipeline.plan(question)
    plan = plan.model_copy(update={"use_lexical": False, "use_graph_expansion": False})
    result = await live_services.pipeline.retrieve(question, "sample", plan)
    assert result.items[0].chunk.path == "shop/pricing.py"
    live_services.close()
