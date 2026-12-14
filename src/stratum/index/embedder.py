"""Text embedding providers behind a single :class:`Embedder` protocol.

All implementations return L2-normalised ``float32`` matrices so cosine similarity is a
dot product and stores can use either metric.
"""

from __future__ import annotations

import hashlib
import json
import math
from collections.abc import Sequence
from pathlib import Path
from typing import Any, Protocol, runtime_checkable

import httpx
import numpy as np
import numpy.typing as npt

from stratum.config import EmbedderSettings
from stratum.index.lexical import tokenize_code

Matrix = npt.NDArray[np.float32]


@runtime_checkable
class Embedder(Protocol):
    name: str

    @property
    def dim(self) -> int: ...

    def embed_documents(self, texts: Sequence[str]) -> Matrix: ...

    def embed_query(self, text: str) -> Matrix: ...


def _normalize(matrix: npt.NDArray[Any]) -> Matrix:
    arr = np.asarray(matrix, dtype=np.float32)
    if arr.ndim == 1:
        arr = arr[None, :]
    norms = np.linalg.norm(arr, axis=1, keepdims=True)
    norms[norms == 0] = 1.0
    out: Matrix = (arr / norms).astype(np.float32)
    return out


def _row(matrix: Matrix) -> Matrix:
    row: Matrix = np.asarray(matrix[0], dtype=np.float32)
    return row


class HashingEmbedder:
    """Deterministic feature-hashing embedder over code tokens.

    It needs no model weights or network, which makes it the embedder for tests and for
    air-gapped smoke runs. It captures lexical overlap only and is not a substitute for a
    neural model in real use.
    """

    def __init__(self, dim: int = 256):
        self.name = f"hashing-{dim}"
        self._dim = dim

    @property
    def dim(self) -> int:
        return self._dim

    def _vector(self, text: str) -> npt.NDArray[np.float64]:
        vec = np.zeros(self._dim, dtype=np.float64)
        counts: dict[str, int] = {}
        for tok in tokenize_code(text):
            counts[tok] = counts.get(tok, 0) + 1
        for tok, count in counts.items():
            digest = hashlib.blake2b(tok.encode(), digest_size=8).digest()
            value = int.from_bytes(digest, "little")
            sign = 1.0 if value & 1 else -1.0
            vec[(value >> 1) % self._dim] += sign * (1.0 + math.log(count))
        return vec

    def embed_documents(self, texts: Sequence[str]) -> Matrix:
        if not texts:
            return np.zeros((0, self._dim), dtype=np.float32)
        return _normalize(np.stack([self._vector(t) for t in texts]))

    def embed_query(self, text: str) -> Matrix:
        return _row(_normalize(self._vector(text)))


class FastEmbedEmbedder:
    """ONNX models from the ``fastembed`` catalogue, downloaded on first use."""

    def __init__(self, model: str, batch_size: int = 32, cache_dir: Path | None = None):
        from fastembed import TextEmbedding

        self.name = model
        self._batch = batch_size
        self._model = TextEmbedding(
            model_name=model, cache_dir=str(cache_dir) if cache_dir else None
        )
        self._dim: int | None = None

    @property
    def dim(self) -> int:
        if self._dim is None:
            self._dim = int(self.embed_query("dimension probe").shape[-1])
        return self._dim

    def embed_documents(self, texts: Sequence[str]) -> Matrix:
        vectors = list(self._model.embed(list(texts), batch_size=self._batch))
        return _normalize(np.stack(vectors)) if vectors else np.zeros((0, self.dim), np.float32)

    def embed_query(self, text: str) -> Matrix:
        return _row(_normalize(next(iter(self._model.query_embed(text)))))


class OnnxEmbedder:
    """A sentence-embedding model exported to ONNX, loaded from a local directory.

    The directory needs ``model.onnx`` and ``tokenizer.json``. Pooling is attention-masked
    mean pooling, which matches the sentence-transformers export of most BERT-style models.
    """

    def __init__(
        self,
        model_path: Path,
        name: str | None = None,
        batch_size: int = 32,
        max_length: int = 256,
        query_prefix: str = "",
    ):
        import onnxruntime
        from tokenizers import Tokenizer

        self.name = name or model_path.name
        self._batch = batch_size
        self._prefix = query_prefix
        self._tokenizer = Tokenizer.from_file(str(model_path / "tokenizer.json"))
        self._tokenizer.enable_truncation(max_length=max_length)
        self._tokenizer.enable_padding()
        options = onnxruntime.SessionOptions()
        options.log_severity_level = 3
        self._session = onnxruntime.InferenceSession(
            str(model_path / "model.onnx"), options, providers=["CPUExecutionProvider"]
        )
        self._inputs = {i.name for i in self._session.get_inputs()}
        config = model_path / "config.json"
        self._dim = (
            int(json.loads(config.read_text())["hidden_size"]) if config.exists() else 0
        ) or int(self.embed_query("probe").shape[-1])

    @property
    def dim(self) -> int:
        return self._dim

    def _run(self, texts: Sequence[str]) -> Matrix:
        out: list[npt.NDArray[np.float32]] = []
        for i in range(0, len(texts), self._batch):
            encodings = self._tokenizer.encode_batch(list(texts[i : i + self._batch]))
            ids = np.array([e.ids for e in encodings], dtype=np.int64)
            mask = np.array([e.attention_mask for e in encodings], dtype=np.int64)
            feeds = {"input_ids": ids, "attention_mask": mask}
            if "token_type_ids" in self._inputs:
                feeds["token_type_ids"] = np.zeros_like(ids)
            hidden = self._session.run(None, feeds)[0]
            weights = mask[:, :, None].astype(np.float32)
            pooled = (hidden * weights).sum(axis=1) / np.clip(weights.sum(axis=1), 1e-9, None)
            out.append(pooled.astype(np.float32))
        return _normalize(np.concatenate(out)) if out else np.zeros((0, self._dim), np.float32)

    def embed_documents(self, texts: Sequence[str]) -> Matrix:
        return self._run(texts)

    def embed_query(self, text: str) -> Matrix:
        return _row(self._run([self._prefix + text]))


class SentenceTransformerEmbedder:
    """Any ``sentence-transformers`` model. Requires the ``sentence-transformers`` extra."""

    def __init__(self, model: str, batch_size: int = 32, query_prefix: str = ""):
        from sentence_transformers import SentenceTransformer

        self.name = model
        self._batch = batch_size
        self._prefix = query_prefix
        self._model = SentenceTransformer(model, trust_remote_code=True)

    @property
    def dim(self) -> int:
        return int(self._model.get_sentence_embedding_dimension() or 0)

    def embed_documents(self, texts: Sequence[str]) -> Matrix:
        vectors = self._model.encode(list(texts), batch_size=self._batch, show_progress_bar=False)
        return _normalize(np.asarray(vectors))

    def embed_query(self, text: str) -> Matrix:
        return _row(_normalize(np.asarray(self._model.encode([self._prefix + text]))))


class OpenAIEmbedder:
    """OpenAI-compatible ``/embeddings`` endpoint."""

    def __init__(self, model: str, base_url: str, api_key: str | None, dimensions: int):
        self.name = model
        self._dim = dimensions
        headers = {"Authorization": f"Bearer {api_key}"} if api_key else {}
        self._client = httpx.Client(base_url=base_url.rstrip("/"), headers=headers, timeout=60)

    @property
    def dim(self) -> int:
        return self._dim

    def _embed(self, texts: Sequence[str]) -> Matrix:
        out: list[list[float]] = []
        for i in range(0, len(texts), 128):
            resp = self._client.post(
                "/embeddings",
                json={
                    "model": self.name,
                    "input": list(texts[i : i + 128]),
                    "dimensions": self._dim,
                },
            )
            resp.raise_for_status()
            data = sorted(resp.json()["data"], key=lambda d: d["index"])
            out.extend(d["embedding"] for d in data)
        return _normalize(np.array(out)) if out else np.zeros((0, self._dim), np.float32)

    def embed_documents(self, texts: Sequence[str]) -> Matrix:
        return self._embed(texts)

    def embed_query(self, text: str) -> Matrix:
        return _row(self._embed([text]))


def create_embedder(settings: EmbedderSettings, cache_dir: Path | None = None) -> Embedder:
    """Instantiate the configured embedding provider."""
    if settings.provider == "hashing":
        return HashingEmbedder(settings.dimensions)
    if settings.provider == "onnx":
        if not settings.model_path:
            raise ValueError("embedder.model_path is required for the onnx provider")
        return OnnxEmbedder(
            Path(settings.model_path).expanduser(),
            name=settings.model,
            batch_size=settings.batch_size,
            max_length=settings.max_length,
            query_prefix=settings.query_prefix,
        )
    if settings.provider == "sentence-transformers":
        return SentenceTransformerEmbedder(
            settings.model, settings.batch_size, settings.query_prefix
        )
    if settings.provider == "openai":
        key = settings.api_key.get_secret_value() if settings.api_key else None
        return OpenAIEmbedder(settings.model, settings.base_url, key, settings.dimensions)
    return FastEmbedEmbedder(settings.model, settings.batch_size, cache_dir)
