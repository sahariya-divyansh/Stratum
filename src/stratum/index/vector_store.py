"""Vector storage behind the :class:`VectorStore` protocol, implemented on Qdrant.

Qdrant runs embedded (a local directory, no server) for development and the CLI, or as a
service via ``vector_store.url`` for the Docker Compose deployment.
"""

from __future__ import annotations

import uuid
from collections.abc import Sequence
from pathlib import Path
from typing import Protocol

import numpy as np
import numpy.typing as npt
from qdrant_client import QdrantClient
from qdrant_client.http import models as qm


class VectorStore(Protocol):
    def ensure(self, repo_id: str, dim: int) -> None: ...

    def upsert(
        self, repo_id: str, ids: Sequence[str], vectors: npt.NDArray[np.float32]
    ) -> None: ...

    def delete(self, repo_id: str, ids: Sequence[str]) -> None: ...

    def search(
        self, repo_id: str, vector: npt.NDArray[np.float32], k: int
    ) -> list[tuple[str, float]]: ...

    def count(self, repo_id: str) -> int: ...

    def drop(self, repo_id: str) -> None: ...


def _point_id(chunk_id: str) -> str:
    return str(uuid.UUID(hex=chunk_id[:32].ljust(32, "0")))


class QdrantVectorStore:
    """One Qdrant collection per repository, cosine distance."""

    def __init__(self, client: QdrantClient, prefix: str = "stratum"):
        self._client = client
        self._prefix = prefix

    @classmethod
    def local(cls, path: Path) -> QdrantVectorStore:
        path.mkdir(parents=True, exist_ok=True)
        return cls(QdrantClient(path=str(path)))

    @classmethod
    def remote(cls, url: str, api_key: str | None = None) -> QdrantVectorStore:
        return cls(QdrantClient(url=url, api_key=api_key))

    @classmethod
    def in_memory(cls) -> QdrantVectorStore:
        return cls(QdrantClient(location=":memory:"))

    def _name(self, repo_id: str) -> str:
        return f"{self._prefix}_{repo_id}"

    def ensure(self, repo_id: str, dim: int) -> None:
        name = self._name(repo_id)
        if self._client.collection_exists(name):
            info = self._client.get_collection(name)
            params = info.config.params.vectors
            size = params.size if isinstance(params, qm.VectorParams) else None
            if size == dim:
                return
            self._client.delete_collection(name)
        self._client.create_collection(
            name, vectors_config=qm.VectorParams(size=dim, distance=qm.Distance.COSINE)
        )

    def upsert(self, repo_id: str, ids: Sequence[str], vectors: npt.NDArray[np.float32]) -> None:
        if not ids:
            return
        name = self._name(repo_id)
        for start in range(0, len(ids), 256):
            batch = list(ids[start : start + 256])
            self._client.upsert(
                name,
                points=qm.Batch(
                    ids=[_point_id(i) for i in batch],
                    vectors=vectors[start : start + 256].tolist(),
                    payloads=[{"chunk_id": i} for i in batch],
                ),
                wait=True,
            )

    def delete(self, repo_id: str, ids: Sequence[str]) -> None:
        name = self._name(repo_id)
        if not ids or not self._client.collection_exists(name):
            return
        self._client.delete(
            name, points_selector=qm.PointIdsList(points=[_point_id(i) for i in ids]), wait=True
        )

    def search(
        self, repo_id: str, vector: npt.NDArray[np.float32], k: int
    ) -> list[tuple[str, float]]:
        name = self._name(repo_id)
        if not self._client.collection_exists(name):
            return []
        result = self._client.query_points(name, query=vector.tolist(), limit=k, with_payload=True)
        return [(str(p.payload["chunk_id"]), float(p.score)) for p in result.points if p.payload]

    def count(self, repo_id: str) -> int:
        name = self._name(repo_id)
        if not self._client.collection_exists(name):
            return 0
        return int(self._client.count(name, exact=True).count)

    def drop(self, repo_id: str) -> None:
        name = self._name(repo_id)
        if self._client.collection_exists(name):
            self._client.delete_collection(name)

    def close(self) -> None:
        self._client.close()
