"""
AgentSphere RAG & 4-Format Document Pipeline Evaluation Suite (Phase 2).
Tests PDF, DOCX, TXT, and Markdown ingestion, live Qdrant vector storage,
citation correctness, empty-result handling, vector deletion, and cross-tenant isolation.
"""
import asyncio
import base64
import io
import os
import sys
import zipfile
from pathlib import Path

ROOT = Path(__file__).resolve().parent.parent
sys.path.insert(0, str(ROOT / "services" / "inference-gateway"))

# Point to live local Qdrant if available
if os.getenv("QDRANT_URL"):
    pass
else:
    os.environ["QDRANT_URL"] = "http://127.0.0.1:6349"

from httpx import ASGITransport, AsyncClient  # noqa: E402
from app.config import settings  # noqa: E402
from app.main import app  # noqa: E402

AUTH = {"X-Service-Token": settings.service_auth_token}


def make_docx(text: str) -> bytes:
    buf = io.BytesIO()
    with zipfile.ZipFile(buf, "w") as zf:
        zf.writestr(
            "word/document.xml",
            f'<?xml version="1.0" encoding="UTF-8"?>'
            f'<w:document xmlns:w="http://schemas.openxmlformats.org/wordprocessingml/2006/main">'
            f"<w:body><w:p><w:r><w:t>{text}</w:t></w:r></w:p></w:body></w:document>",
        )
    return buf.getvalue()


def make_pdf(text: str) -> bytes:
    return (
        f"%PDF-1.4\n1 0 obj<<>>endobj\n2 0 obj<< /Length {len(text) + 20} >>stream\n"
        f"BT ({text}) Tj ET\nendstream\nendobj\n%%EOF"
    ).encode("latin-1")


async def run_rag_evals() -> int:
    async with AsyncClient(transport=ASGITransport(app=app), base_url="http://test") as client:
        docs = [
            {
                "tenant_id": "eval-tenant-a",
                "knowledge_source_id": "ks-eval-a",
                "document_id": "doc-pdf-1",
                "filename": "sla_handbook.pdf",
                "mime_type": "application/pdf",
                "content_base64": base64.b64encode(
                    make_pdf("Priority 1 SLA requires 15 minute response and SRE escalation")
                ).decode("ascii"),
            },
            {
                "tenant_id": "eval-tenant-a",
                "knowledge_source_id": "ks-eval-a",
                "document_id": "doc-docx-1",
                "filename": "refund_guide.docx",
                "mime_type": "application/vnd.openxmlformats-officedocument.wordprocessingml.document",
                "content_base64": base64.b64encode(
                    make_docx("Refunds above 250 dollars require Organization Owner approval.")
                ).decode("ascii"),
            },
            {
                "tenant_id": "eval-tenant-a",
                "knowledge_source_id": "ks-eval-a",
                "document_id": "doc-txt-1",
                "filename": "runbook.txt",
                "mime_type": "text/plain",
                "raw_text": "Worker queue retries use exponential backoff with maximum 3 attempts.",
            },
            {
                "tenant_id": "eval-tenant-a",
                "knowledge_source_id": "ks-eval-a",
                "document_id": "doc-md-1",
                "filename": "security.md",
                "mime_type": "text/markdown",
                "raw_text": "# SSRF Policy\nBlock 169.254.169.254 metadata endpoint and private IPs.",
            },
            {
                "tenant_id": "eval-tenant-b",
                "knowledge_source_id": "ks-eval-b",
                "document_id": "doc-b-secret",
                "filename": "globex_secret.md",
                "mime_type": "text/markdown",
                "raw_text": "CONFIDENTIAL PROJECT TITANIUM-7711 belongs exclusively to Tenant B.",
            },
        ]

        backends = set()
        for d in docs:
            r = await client.post("/v1/documents/ingest", headers=AUTH, json=d)
            assert r.status_code == 200, f"Ingest failed for {d['filename']}: {r.text}"
            body = r.json()
            backends.add(body["vector_backend"])
            print(f"[INGEST OK] {d['filename']} -> chunks={body['chunk_count']} backend={body['vector_backend']}")

        queries = [
            ("eval-tenant-a", "Priority 1 SLA 15 minute response", "sla_handbook.pdf"),
            ("eval-tenant-a", "Refunds above 250 dollars approval", "refund_guide.docx"),
            ("eval-tenant-a", "exponential backoff maximum 3 attempts", "runbook.txt"),
            ("eval-tenant-a", "SSRF 169.254.169.254 metadata", "security.md"),
        ]

        passed = 0
        for tenant, q, expected_file in queries:
            res = await client.post(
                "/v1/retrieval/search",
                headers=AUTH,
                json={"tenant_id": tenant, "query": q, "top_k": 3},
            )
            assert res.status_code == 200
            data = res.json()
            top_file = data["results"][0]["filename"] if data["results"] else None
            cite_files = [c["filename"] for c in data["citations"]]
            assert top_file == expected_file, f"Expected {expected_file}, got {top_file}"
            assert expected_file in cite_files
            passed += 1
            print(f"[RETRIEVE OK] query='{q[:35]}' -> top1={top_file} score={data['results'][0]['score']} backend={data['trace']['vector_backend']}")

        # Cross-tenant isolation check
        cross = await client.post(
            "/v1/retrieval/search",
            headers=AUTH,
            json={"tenant_id": "eval-tenant-a", "query": "TITANIUM-7711 confidential", "top_k": 5},
        )
        assert cross.status_code == 200
        for hit in cross.json()["results"]:
            assert hit["document_id"] != "doc-b-secret"
            assert "TITANIUM-7711" not in hit["content"]
        print("[CROSS-TENANT OK] Tenant A retrieved 0 Tenant B secrets.")

        # Vector deletion check
        del_r = await client.delete(
            "/v1/documents/doc-b-secret", headers=AUTH, params={"tenant_id": "eval-tenant-b"}
        )
        assert del_r.status_code == 200
        after_del = await client.post(
            "/v1/retrieval/search",
            headers=AUTH,
            json={"tenant_id": "eval-tenant-b", "query": "TITANIUM-7711", "top_k": 5},
        )
        assert len(after_del.json()["results"]) == 0
        print("[DELETE VECTORS OK] Deleted Tenant B vectors; post-delete search returned 0 results.")

        print(f"\nRAG 4-Format Evaluation Summary: {passed}/{len(queries)} precision@1=100%, backends={sorted(backends)}")
        return 0


if __name__ == "__main__":
    raise SystemExit(asyncio.run(run_rag_evals()))
