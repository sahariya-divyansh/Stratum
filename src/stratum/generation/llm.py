"""LLM provider adapters behind the :class:`LLMClient` protocol.

``OpenAICompatibleClient`` speaks the Chat Completions wire format, which covers OpenAI,
Ollama, vLLM, LM Studio, and most hosted gateways. ``AnthropicClient`` uses the official
Anthropic SDK (installed with the ``anthropic`` extra). ``FakeLLM`` is deterministic and
offline, for tests and pipeline smoke runs.
"""

from __future__ import annotations

import json
import re
from collections.abc import AsyncIterator
from typing import Any, Protocol

import httpx

from stratum.config import LLMSettings
from stratum.generation.prompts import NOT_FOUND
from stratum.models import Usage


class LLMError(RuntimeError):
    pass


class LLMClient(Protocol):
    model: str

    def stream(self, system: str, user: str) -> AsyncIterator[str | Usage]:
        """Yield text deltas, then a final :class:`Usage`."""
        ...

    async def complete(self, system: str, user: str) -> tuple[str, Usage]: ...


async def collect(stream: AsyncIterator[str | Usage]) -> tuple[str, Usage]:
    parts: list[str] = []
    usage = Usage()
    async for event in stream:
        if isinstance(event, Usage):
            usage = event
        else:
            parts.append(event)
    return "".join(parts), usage


class OpenAICompatibleClient:
    def __init__(self, settings: LLMSettings):
        self.model = settings.model
        self._settings = settings
        headers = {"Content-Type": "application/json"}
        if settings.api_key is not None:
            headers["Authorization"] = f"Bearer {settings.api_key.get_secret_value()}"
        self._client = httpx.AsyncClient(
            base_url=settings.base_url.rstrip("/"), headers=headers, timeout=settings.timeout_s
        )

    def _payload(self, system: str, user: str, stream: bool) -> dict[str, Any]:
        payload: dict[str, Any] = {
            "model": self.model,
            "messages": [
                {"role": "system", "content": system},
                {"role": "user", "content": user},
            ],
            "max_tokens": self._settings.max_tokens,
            "stream": stream,
        }
        if self._settings.temperature is not None:
            payload["temperature"] = self._settings.temperature
        if stream:
            payload["stream_options"] = {"include_usage": True}
        return payload

    async def stream(self, system: str, user: str) -> AsyncIterator[str | Usage]:
        usage = Usage()
        async with self._client.stream(
            "POST", "/chat/completions", json=self._payload(system, user, True)
        ) as resp:
            if resp.status_code >= 400:
                body = (await resp.aread()).decode(errors="replace")[:500]
                raise LLMError(f"LLM request failed ({resp.status_code}): {body}")
            async for line in resp.aiter_lines():
                if not line.startswith("data:"):
                    continue
                data = line[5:].strip()
                if data == "[DONE]":
                    break
                event = json.loads(data)
                if event.get("usage"):
                    usage = Usage(
                        input_tokens=event["usage"].get("prompt_tokens", 0),
                        output_tokens=event["usage"].get("completion_tokens", 0),
                    )
                for choice in event.get("choices", []):
                    delta = choice.get("delta", {}).get("content")
                    if delta:
                        yield delta
        yield usage

    async def complete(self, system: str, user: str) -> tuple[str, Usage]:
        resp = await self._client.post("/chat/completions", json=self._payload(system, user, False))
        if resp.status_code >= 400:
            raise LLMError(f"LLM request failed ({resp.status_code}): {resp.text[:500]}")
        body = resp.json()
        usage = body.get("usage") or {}
        return body["choices"][0]["message"]["content"] or "", Usage(
            input_tokens=usage.get("prompt_tokens", 0),
            output_tokens=usage.get("completion_tokens", 0),
        )


_SERVER_FALLBACK_MODELS = (
    "claude-fable-5",
    "claude-mythos-5",
    "claude-opus-5",
    "claude-sonnet-5-5",
)


class AnthropicClient:
    """Claude via the Messages API.

    For models that support it, requests opt into server-side refusal fallbacks so a
    declined request is retried on a suitable model instead of failing.
    """

    def __init__(self, settings: LLMSettings):
        try:
            import anthropic
        except ImportError as exc:
            raise LLMError("install the 'anthropic' extra to use the Anthropic provider") from exc
        self.model = settings.model
        self._settings = settings
        key = settings.api_key.get_secret_value() if settings.api_key else None
        self._client = anthropic.AsyncAnthropic(api_key=key, timeout=settings.timeout_s)

    def _kwargs(self, system: str, user: str) -> dict[str, Any]:
        kwargs: dict[str, Any] = {
            "model": self.model,
            "max_tokens": self._settings.max_tokens,
            "system": system,
            "messages": [{"role": "user", "content": user}],
        }
        if self._settings.effort is not None:
            kwargs["output_config"] = {"effort": self._settings.effort}
        if self.model.startswith(_SERVER_FALLBACK_MODELS):
            kwargs["betas"] = ["server-side-fallback-2026-07-01"]
            kwargs["fallbacks"] = "default"
        return kwargs

    async def stream(self, system: str, user: str) -> AsyncIterator[str | Usage]:
        async with self._client.beta.messages.stream(**self._kwargs(system, user)) as stream:
            async for text in stream.text_stream:
                yield text
            final = await stream.get_final_message()
        if final.stop_reason == "refusal":
            raise LLMError("the model declined to answer this request")
        yield Usage(input_tokens=final.usage.input_tokens, output_tokens=final.usage.output_tokens)

    async def complete(self, system: str, user: str) -> tuple[str, Usage]:
        return await collect(self.stream(system, user))


_TAG_LINE = re.compile(r"^\[(\d+)\] (\S+)", re.M)


class FakeLLM:
    """Deterministic stand-in that cites the first excerpts it is shown."""

    model = "fake-llm"

    async def stream(self, system: str, user: str) -> AsyncIterator[str | Usage]:
        tags = _TAG_LINE.findall(user)
        if "Classify a developer's question" in system:
            text = json.dumps({"intent": "CONCEPTUAL", "relation": None, "symbols": []})
        elif not tags:
            text = f"The answer is {NOT_FOUND}."
        else:
            cited = "".join(f"[{t}]" for t, _ in tags[:2])
            text = f"The relevant code is in {tags[0][1]} {cited}."
        for word in re.findall(r"\S+\s*", text):
            yield word
        yield Usage(input_tokens=len(user.split()), output_tokens=len(text.split()))

    async def complete(self, system: str, user: str) -> tuple[str, Usage]:
        return await collect(self.stream(system, user))


def create_llm(settings: LLMSettings) -> LLMClient:
    if settings.provider == "fake":
        return FakeLLM()
    if settings.provider == "anthropic":
        return AnthropicClient(settings)
    return OpenAICompatibleClient(settings)
