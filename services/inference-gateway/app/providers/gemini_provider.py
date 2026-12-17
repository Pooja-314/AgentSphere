import time
from typing import AsyncIterator
import httpx
from app.config import settings
from app.providers.base import BaseProvider, ProviderError
from app.schemas import GenerateRequest, GenerateResponse, ProviderHealth, UsageMetrics


class GeminiProvider(BaseProvider):
    """Google Gemini REST API adapter. Strictly optional and disabled in offline mode."""

    name = "gemini"
    cost_per_1k_input = 0.0001
    cost_per_1k_output = 0.0004
    base_url = "https://generativelanguage.googleapis.com/v1beta/models"

    async def health_check(self) -> ProviderHealth:
        if settings.offline_demo_mode:
            return ProviderHealth(
                provider=self.name,
                status="unconfigured",
                offline_capable=False,
                models=["gemini-2.0-flash", "gemini-1.5-pro"],
                details="Offline demo mode active; external Gemini calls disabled by policy.",
            )
        if not settings.gemini_api_key:
            return ProviderHealth(
                provider=self.name,
                status="unconfigured",
                offline_capable=False,
                models=["gemini-2.0-flash", "gemini-1.5-pro"],
                details="GEMINI_API_KEY not configured (optional zero-cost setup).",
            )
        return ProviderHealth(
            provider=self.name,
            status="healthy",
            offline_capable=False,
            models=["gemini-2.0-flash", "gemini-1.5-pro"],
            details="Gemini API key configured via environment.",
        )

    async def generate(self, req: GenerateRequest, request_id: str) -> GenerateResponse:
        start = time.perf_counter()

        if req.simulate_failure == "timeout":
            raise ProviderError(
                "Simulated Gemini provider timeout",
                code="PROVIDER_TIMEOUT",
                retryable=True,
                status_code=504,
            )
        if req.simulate_failure == "outage":
            raise ProviderError(
                "Simulated Gemini provider outage",
                code="PROVIDER_UNAVAILABLE",
                retryable=True,
                status_code=503,
            )

        if settings.offline_demo_mode or not settings.gemini_api_key:
            raise ProviderError(
                "Gemini provider is unavailable in offline mode or missing GEMINI_API_KEY.",
                code="PROVIDER_UNAVAILABLE",
                retryable=False,
                status_code=503,
            )

        model_id = req.model or settings.gemini_default_model
        url = f"{self.base_url}/{model_id}:generateContent"
        contents = [
            {
                "role": "model" if m.role == "assistant" else "user",
                "parts": [{"text": m.content}],
            }
            for m in req.messages
        ]
        payload: dict = {
            "contents": contents,
            "generationConfig": {
                "temperature": req.temperature,
                "maxOutputTokens": req.max_output_tokens,
            },
        }
        if req.system_prompt:
            payload["systemInstruction"] = {"parts": [{"text": req.system_prompt}]}

        timeout = req.timeout_seconds or settings.provider_timeout_seconds
        try:
            async with httpx.AsyncClient(timeout=timeout) as client:
                resp = await client.post(
                    url,
                    params={"key": settings.gemini_api_key},
                    json=payload,
                )
        except httpx.TimeoutException as exc:
            raise ProviderError(
                f"Gemini request timed out after {timeout}s",
                code="PROVIDER_TIMEOUT",
                retryable=True,
                status_code=504,
            ) from exc
        except httpx.HTTPError as exc:
            raise ProviderError(
                f"Gemini network error: {type(exc).__name__}",
                code="PROVIDER_UNAVAILABLE",
                retryable=True,
                status_code=503,
            ) from exc

        if resp.status_code >= 500 or resp.status_code == 429:
            raise ProviderError(
                f"Gemini upstream error HTTP {resp.status_code}",
                code="PROVIDER_UPSTREAM_ERROR",
                retryable=True,
                status_code=503,
            )
        if resp.status_code >= 400:
            raise ProviderError(
                f"Gemini rejected request HTTP {resp.status_code}",
                code="PROVIDER_BAD_REQUEST",
                retryable=False,
                status_code=400,
            )

        try:
            data = resp.json()
            candidates = data.get("candidates", [])
            parts = candidates[0]["content"]["parts"]
            text = "".join(p.get("text", "") for p in parts)
        except Exception as exc:
            raise ProviderError(
                "Malformed response payload from Gemini",
                code="MALFORMED_MODEL_OUTPUT",
                retryable=False,
                status_code=502,
            ) from exc

        usage_meta = data.get("usageMetadata")
        if usage_meta and "promptTokenCount" in usage_meta:
            in_tok = int(usage_meta.get("promptTokenCount", 0))
            out_tok = int(usage_meta.get("candidatesTokenCount", 0))
            tot_tok = int(usage_meta.get("totalTokenCount", in_tok + out_tok))
            cost = round(
                (in_tok / 1000.0) * self.cost_per_1k_input
                + (out_tok / 1000.0) * self.cost_per_1k_output,
                6,
            )
            usage = UsageMetrics(
                input_tokens=in_tok,
                output_tokens=out_tok,
                total_tokens=tot_tok,
                estimated_cost_usd=cost,
                is_estimated=False,
            )
        else:
            input_text = req.system_prompt + " " + " ".join(m.content for m in req.messages)
            usage = self.estimate_usage(input_text, text, is_estimated=True)

        latency_ms = max(1, int((time.perf_counter() - start) * 1000))
        return GenerateResponse(
            request_id=request_id,
            provider=self.name,
            model=model_id,
            content=text,
            usage=usage,
            latency_ms=latency_ms,
        )

    async def stream(self, req: GenerateRequest, request_id: str) -> AsyncIterator[str]:
        res = await self.generate(req, request_id)
        for token in res.content.split(" "):
            yield token + " "
