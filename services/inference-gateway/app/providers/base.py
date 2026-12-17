from abc import ABC, abstractmethod
from typing import AsyncIterator
from app.schemas import GenerateRequest, GenerateResponse, ProviderHealth, UsageMetrics


class ProviderError(Exception):
    def __init__(
        self,
        message: str,
        code: str = "PROVIDER_ERROR",
        retryable: bool = False,
        status_code: int = 502,
    ):
        super().__init__(message)
        self.message = message
        self.code = code
        self.retryable = retryable
        self.status_code = status_code


class BaseProvider(ABC):
    name: str
    cost_per_1k_input: float = 0.0
    cost_per_1k_output: float = 0.0

    @abstractmethod
    async def generate(self, req: GenerateRequest, request_id: str) -> GenerateResponse:
        ...

    @abstractmethod
    async def stream(self, req: GenerateRequest, request_id: str) -> AsyncIterator[str]:
        ...

    @abstractmethod
    async def health_check(self) -> ProviderHealth:
        ...

    def estimate_usage(
        self, input_text: str, output_text: str, is_estimated: bool = True
    ) -> UsageMetrics:
        in_tokens = max(1, len(input_text.split()) * 4 // 3)
        out_tokens = max(1, len(output_text.split()) * 4 // 3)
        total = in_tokens + out_tokens
        cost = round(
            (in_tokens / 1000.0) * self.cost_per_1k_input
            + (out_tokens / 1000.0) * self.cost_per_1k_output,
            6,
        )
        return UsageMetrics(
            input_tokens=in_tokens,
            output_tokens=out_tokens,
            total_tokens=total,
            estimated_cost_usd=cost,
            is_estimated=is_estimated,
        )
