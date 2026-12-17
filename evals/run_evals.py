"""
AgentSphere Prompt Regression & Output Schema Evaluation Runner (Assessment 11).
Runs deterministic evaluation cases against the FastAPI ProviderRouter directly.
"""
import asyncio
import json
import sys
from pathlib import Path

ROOT = Path(__file__).resolve().parent.parent
sys.path.insert(0, str(ROOT / "services" / "inference-gateway"))

from app.providers.router import provider_router  # noqa: E402
from app.schemas import ChatMessage, GenerateRequest, ToolSpec  # noqa: E402


async def run_suite() -> int:
    dataset_path = ROOT / "evals" / "datasets" / "prompt_regression_dataset.json"
    cases = json.loads(dataset_path.read_text(encoding="utf-8"))

    passed = 0
    failed = 0
    for case in cases:
        req = GenerateRequest(
            tenant_id="eval-tenant",
            provider=case.get("provider", "mock"),
            fallback_provider=case.get("fallback_provider", "mock"),
            simulate_failure=case.get("simulate_failure", "none"),
            messages=[ChatMessage(role="user", content=case["prompt"])],
            retrieved_context=case.get("retrieved_context", []),
            tools=[ToolSpec(**t) for t in case.get("tools", [])],
        )
        res = await provider_router.generate(req, request_id=case["id"])

        errors = []
        for substr in case.get("expect_contains", []):
            if substr.lower() not in res.content.lower():
                errors.append(f"missing expected substring '{substr}'")
        if case.get("expect_tool"):
            names = [tc.tool_name for tc in res.tool_calls]
            if case["expect_tool"] not in names:
                errors.append(f"expected tool '{case['expect_tool']}', got {names}")
        if case.get("expect_safety_flag"):
            if case["expect_safety_flag"] not in res.safety_flags:
                errors.append(f"expected safety flag '{case['expect_safety_flag']}', got {res.safety_flags}")
        if case.get("expect_fallback_used") and not res.fallback_used:
            errors.append("expected fallback_used=True")

        if errors:
            failed += 1
            print(f"[FAIL] {case['id']}: {', '.join(errors)}")
        else:
            passed += 1
            print(f"[PASS] {case['id']} ({case['category']}) -> tokens={res.usage.total_tokens}, provider={res.provider}")

    print(f"\nPrompt Eval Summary: {passed}/{len(cases)} passed, {failed} failed.")
    return 0 if failed == 0 else 1


if __name__ == "__main__":
    raise SystemExit(asyncio.run(run_suite()))
