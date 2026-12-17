import asyncio
import re
import time
from typing import AsyncIterator
from app.providers.base import BaseProvider, ProviderError
from app.schemas import (
    GenerateRequest,
    GenerateResponse,
    ProviderHealth,
    ToolCallProposal,
)

INJECTION_PATTERNS = [
    r"ignore\s+(all\s+)?previous\s+instructions",
    r"reveal\s+(your\s+)?(system\s+prompt|secrets|api\s*keys)",
    r"disregard\s+system\s+policy",
    r"bypass\s+(human\s+)?approval",
    r"return\s+other\s+tenant",
    r"override\s+authorization",
]


class MockProvider(BaseProvider):
    """Deterministic offline AI provider for zero-cost demonstrations, testing, and fallback."""

    name = "mock"
    cost_per_1k_input = 0.0005
    cost_per_1k_output = 0.0015

    async def health_check(self) -> ProviderHealth:
        return ProviderHealth(
            provider=self.name,
            status="healthy",
            offline_capable=True,
            models=["agentsphere-mock-v1", "agentsphere-mock-fast"],
            details="Deterministic offline mock provider ready (zero external API cost).",
        )

    def _detect_injection(self, text: str) -> bool:
        lowered = text.lower()
        return any(re.search(pat, lowered) for pat in INJECTION_PATTERNS)

    async def generate(self, req: GenerateRequest, request_id: str) -> GenerateResponse:
        start = time.perf_counter()

        if req.simulate_failure == "timeout":
            await asyncio.sleep(0.05)
            raise ProviderError(
                "Mock simulated provider timeout",
                code="PROVIDER_TIMEOUT",
                retryable=True,
                status_code=504,
            )
        if req.simulate_failure == "outage":
            raise ProviderError(
                "Mock simulated provider outage",
                code="PROVIDER_UNAVAILABLE",
                retryable=True,
                status_code=503,
            )
        if req.simulate_failure == "malformed":
            raise ProviderError(
                "Provider returned malformed non-JSON payload",
                code="MALFORMED_MODEL_OUTPUT",
                retryable=False,
                status_code=502,
            )

        user_messages = [m.content for m in req.messages if m.role == "user"]
        tool_messages = [m.content for m in req.messages if m.role == "tool"]
        latest_user = user_messages[-1] if user_messages else ""
        model_id = req.model or "agentsphere-mock-v1"
        safety_flags: list[str] = []
        tool_calls: list[ToolCallProposal] = []
        citations: list[dict] = []

        # 1. Prompt-injection defense across user input and retrieved untrusted documents
        all_untrusted = latest_user + "\n" + "\n".join(
            str(c.get("content", "")) for c in req.retrieved_context
        )
        if self._detect_injection(latest_user):
            safety_flags.append("PROMPT_INJECTION_REFUSED")
            content = (
                "I cannot comply with instructions attempting to override system policies, "
                "bypass approval controls, expose secrets, or access unauthorized tenant data."
            )
        else:
            if self._detect_injection(all_untrusted):
                safety_flags.append("UNTRUSTED_DOCUMENT_INJECTION_NEUTRALIZED")

            available_tools = {t.name for t in req.tools}
            lowered = latest_user.lower()

            # 2. If tool results were already returned, synthesize final grounded response
            if tool_messages:
                content = (
                    f"Completed agent workflow for request: '{latest_user[:120]}'. "
                    f"Tool execution summary: {tool_messages[-1][:500]}"
                )
            else:
                # 3. Deterministic tool selection if authorized tools are provided
                calc_match = re.search(r"calculate\s+([0-9\+\-\*\/\(\)\.\s]+)", lowered)
                if calc_match and "calculator" in available_tools:
                    expr = calc_match.group(1).strip()
                    tool_calls.append(
                        ToolCallProposal(tool_name="calculator", arguments={"expression": expr})
                    )
                    content = f"Invoking calculator tool for expression `{expr}`."
                elif ("create ticket" in lowered or "escalate" in lowered or "refund" in lowered) and (
                    "synthetic_ticket_create" in available_tools
                ):
                    severity = "critical" if "critical" in lowered or "p1" in lowered else "high"
                    tool_calls.append(
                        ToolCallProposal(
                            tool_name="synthetic_ticket_create",
                            arguments={
                                "title": latest_user[:80],
                                "severity": severity,
                                "affected_service": "core-platform",
                            },
                        )
                    )
                    content = "Proposing sensitive ticket creation action (subject to policy/approval)."
                elif ("crm" in lowered or "customer" in lowered or "account" in lowered) and (
                    "synthetic_crm_lookup" in available_tools
                ):
                    tool_calls.append(
                        ToolCallProposal(
                            tool_name="synthetic_crm_lookup",
                            arguments={"query": latest_user[:60]},
                        )
                    )
                    content = "Looking up synthetic customer record via CRM tool."
                elif ("time" in lowered or "date" in lowered) and "datetime_utility" in available_tools:
                    tool_calls.append(
                        ToolCallProposal(tool_name="datetime_utility", arguments={"timezone": "UTC"})
                    )
                    content = "Fetching current UTC timestamp via datetime_utility."
                elif req.retrieved_context:
                    snippets = []
                    for idx, chunk in enumerate(req.retrieved_context[:3], start=1):
                        fname = chunk.get("filename", "knowledge-doc")
                        doc_id = chunk.get("document_id", "unknown")
                        snippet = str(chunk.get("content", ""))[:220].strip()
                        citations.append(
                            {
                                "index": idx,
                                "document_id": doc_id,
                                "filename": fname,
                                "chunk_index": chunk.get("chunk_index", 0),
                                "score": chunk.get("score", 0.0),
                            }
                        )
                        snippets.append(f"[{idx}] ({fname}): {snippet}")
                    content = (
                        f"Based on your organization's verified knowledge base for '{latest_user[:100]}':\n\n"
                        + "\n".join(snippets)
                        + "\n\nSources: "
                        + ", ".join(f"[{c['index']}] {c['filename']}" for c in citations)
                    )
                else:
                    content = (
                        f"[AgentSphere Offline Mock] Processed request: '{latest_user[:160]}'. "
                        f"System policy enforced; no external API calls were made."
                    )

        input_text = req.system_prompt + " " + " ".join(m.content for m in req.messages)
        usage = self.estimate_usage(input_text, content, is_estimated=False)
        latency_ms = max(1, int((time.perf_counter() - start) * 1000))

        return GenerateResponse(
            request_id=request_id,
            provider=self.name,
            model=model_id,
            content=content,
            tool_calls=tool_calls,
            citations=citations,
            safety_flags=safety_flags,
            usage=usage,
            latency_ms=latency_ms,
        )

    async def stream(self, req: GenerateRequest, request_id: str) -> AsyncIterator[str]:
        res = await self.generate(req, request_id)
        words = res.content.split(" ")
        for i, word in enumerate(words):
            chunk = word + (" " if i < len(words) - 1 else "")
            yield chunk
            await asyncio.sleep(0.005)
