import asyncio
import time
from typing import AsyncIterator
from app.config import settings
from app.providers.base import BaseProvider, ProviderError
from app.providers.gemini_provider import GeminiProvider
from app.providers.mock_provider import MockProvider
from app.schemas import GenerateRequest, GenerateResponse, ProviderHealth


class ProviderRouter:
    """Routes inference requests with bounded retries, backoff, circuit breaker, and fallback."""

    def __init__(self) -> None:
        self.providers: dict[str, BaseProvider] = {
            "mock": MockProvider(),
            "gemini": GeminiProvider(),
        }
        self._failure_counts: dict[str, int] = {"mock": 0, "gemini": 0}
        self._circuit_open_until: dict[str, float] = {"mock": 0.0, "gemini": 0.0}

    def get_provider(self, name: str) -> BaseProvider:
        if name not in self.providers:
            raise ProviderError(
                f"Unknown provider '{name}'. Supported: {list(self.providers.keys())}",
                code="UNKNOWN_PROVIDER",
                retryable=False,
                status_code=400,
            )
        return self.providers[name]

    def _is_circuit_open(self, provider_name: str) -> bool:
        return time.monotonic() < self._circuit_open_until.get(provider_name, 0.0)

    def _record_failure(self, provider_name: str) -> None:
        self._failure_counts[provider_name] = self._failure_counts.get(provider_name, 0) + 1
        if self._failure_counts[provider_name] >= 3:
            self._circuit_open_until[provider_name] = time.monotonic() + 30.0

    def _record_success(self, provider_name: str) -> None:
        self._failure_counts[provider_name] = 0
        self._circuit_open_until[provider_name] = 0.0

    async def generate(self, req: GenerateRequest, request_id: str) -> GenerateResponse:
        primary = self.get_provider(req.provider)
        max_attempts = (settings.provider_max_retries + 1) if req.idempotent else 1
        last_error: ProviderError | None = None

        if not self._is_circuit_open(primary.name):
            for attempt in range(max_attempts):
                try:
                    res = await primary.generate(req, request_id)
                    self._record_success(primary.name)
                    return res
                except ProviderError as err:
                    last_error = err
                    self._record_failure(primary.name)
                    if not err.retryable or attempt >= max_attempts - 1:
                        break
                    await asyncio.sleep(0.05 * (2**attempt))
        else:
            last_error = ProviderError(
                f"Circuit breaker open for provider '{primary.name}'",
                code="CIRCUIT_OPEN",
                retryable=False,
                status_code=503,
            )

        # Fallback if configured and distinct from primary
        if req.fallback_provider and req.fallback_provider != primary.name:
            fallback = self.get_provider(req.fallback_provider)
            fallback_req = req.model_copy(
                update={
                    "provider": fallback.name,
                    "model": None,
                    "simulate_failure": "none",
                }
            )
            res = await fallback.generate(fallback_req, request_id)
            res.fallback_used = True
            res.fallback_reason = last_error.code if last_error else "PRIMARY_FAILED"
            return res

        assert last_error is not None
        raise last_error

    async def stream(self, req: GenerateRequest, request_id: str) -> AsyncIterator[str]:
        res = await self.generate(req, request_id)
        words = res.content.split(" ")
        for idx, word in enumerate(words):
            yield word + (" " if idx < len(words) - 1 else "")
            await asyncio.sleep(0.005)

    async def health_all(self) -> list[ProviderHealth]:
        return [await p.health_check() for p in self.providers.values()]


provider_router = ProviderRouter()
