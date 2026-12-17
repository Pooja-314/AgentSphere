import base64
import io
import zipfile
import pytest
from httpx import ASGITransport, AsyncClient
from app.config import settings
from app.main import app

AUTH_HEADERS = {"X-Service-Token": settings.service_auth_token}


def _make_minimal_docx(text: str) -> bytes:
    """Creates a deterministic, structurally valid OOXML .docx document in memory."""
    buf = io.BytesIO()
    try:
        import docx  # type: ignore

        doc = docx.Document()
        doc.add_paragraph(text)
        doc.save(buf)
        return buf.getvalue()
    except ImportError:
        with zipfile.ZipFile(buf, "w") as zf:
            zf.writestr(
                "[Content_Types].xml",
                '<?xml version="1.0" encoding="UTF-8" standalone="yes"?>'
                '<Types xmlns="http://schemas.openxmlformats.org/package/2006/content-types">'
                '<Default Extension="rels" ContentType="application/vnd.openxmlformats-package.relationships+xml"/>'
                '<Default Extension="xml" ContentType="application/xml"/>'
                '<Override PartName="/word/document.xml" '
                'ContentType="application/vnd.openxmlformats-officedocument.wordprocessingml.document.main+xml"/>'
                "</Types>",
            )
            zf.writestr(
                "_rels/.rels",
                '<?xml version="1.0" encoding="UTF-8" standalone="yes"?>'
                '<Relationships xmlns="http://schemas.openxmlformats.org/package/2006/relationships">'
                '<Relationship Id="rId1" '
                'Type="http://schemas.openxmlformats.org/officeDocument/2006/relationships/officeDocument" '
                'Target="word/document.xml"/>'
                "</Relationships>",
            )
            zf.writestr(
                "word/document.xml",
                f'<?xml version="1.0" encoding="UTF-8" standalone="yes"?>'
                f'<w:document xmlns:w="http://schemas.openxmlformats.org/wordprocessingml/2006/main">'
                f"<w:body><w:p><w:r><w:t>{text}</w:t></w:r></w:p></w:body></w:document>",
            )
        return buf.getvalue()


@pytest.mark.anyio
async def test_ingest_markdown_and_repeatable_reindex():
    content = (
        "# Support SLA\n\n"
        "Priority 1 incidents require a 15-minute response time and immediate SRE escalation. "
        "Refunds above $250 require human approval from an Organization Owner.\n" * 6
    )
    async with AsyncClient(transport=ASGITransport(app=app), base_url="http://test") as client:
        payload = {
            "tenant_id": "tenant-acme",
            "knowledge_source_id": "ks-acme-1",
            "document_id": "doc-policy-1",
            "filename": "acme_policy.md",
            "mime_type": "text/markdown",
            "raw_text": content,
            "chunk_size": 250,
            "chunk_overlap": 40,
        }
        r1 = await client.post("/v1/documents/ingest", headers=AUTH_HEADERS, json=payload)
        assert r1.status_code == 200
        d1 = r1.json()
        assert d1["status"] == "INDEXED"
        assert d1["chunk_count"] >= 2

        # Repeatable re-indexing produces identical deterministic chunk IDs and hash
        r2 = await client.post("/v1/documents/ingest", headers=AUTH_HEADERS, json=payload)
        assert r2.status_code == 200
        d2 = r2.json()
        assert d2["content_hash"] == d1["content_hash"]
        assert [c["chunk_id"] for c in d2["chunks"]] == [c["chunk_id"] for c in d1["chunks"]]


@pytest.mark.anyio
async def test_ingest_docx_extraction():
    docx_bytes = _make_minimal_docx("Synthetic DOCX runbook for AgentSphere workflow automation.")
    async with AsyncClient(transport=ASGITransport(app=app), base_url="http://test") as client:
        res = await client.post(
            "/v1/documents/ingest",
            headers=AUTH_HEADERS,
            json={
                "tenant_id": "tenant-acme",
                "knowledge_source_id": "ks-acme-1",
                "document_id": "doc-docx-1",
                "filename": "runbook.docx",
                "mime_type": "application/vnd.openxmlformats-officedocument.wordprocessingml.document",
                "content_base64": base64.b64encode(docx_bytes).decode("ascii"),
            },
        )
        assert res.status_code == 200
        body = res.json()
        assert body["chunk_count"] == 1
        assert "AgentSphere workflow automation" in body["chunks"][0]["content"]


@pytest.mark.anyio
async def test_reject_unsupported_file_type_and_corrupt_pdf():
    async with AsyncClient(transport=ASGITransport(app=app), base_url="http://test") as client:
        bad_ext = await client.post(
            "/v1/documents/ingest",
            headers=AUTH_HEADERS,
            json={
                "tenant_id": "tenant-acme",
                "knowledge_source_id": "ks-acme-1",
                "document_id": "doc-bad-1",
                "filename": "malware.exe",
                "mime_type": "application/octet-stream",
                "raw_text": "not allowed",
            },
        )
        assert bad_ext.status_code == 400
        assert bad_ext.json()["error"]["code"] == "UNSUPPORTED_FILE_TYPE"

        bad_pdf = await client.post(
            "/v1/documents/ingest",
            headers=AUTH_HEADERS,
            json={
                "tenant_id": "tenant-acme",
                "knowledge_source_id": "ks-acme-1",
                "document_id": "doc-bad-pdf",
                "filename": "fake.pdf",
                "mime_type": "application/pdf",
                "content_base64": base64.b64encode(b"NOT A REAL PDF").decode("ascii"),
            },
        )
        assert bad_pdf.status_code == 400
        assert bad_pdf.json()["error"]["code"] == "CORRUPT_PDF"


@pytest.mark.anyio
async def test_reject_malformed_docx_returns_validation_error():
    """Malformed ZIP archive with .docx extension must return HTTP 400 DOCX_EXTRACTION_FAILED."""
    buf = io.BytesIO()
    with zipfile.ZipFile(buf, "w") as zf:
        zf.writestr("not_a_docx.txt", "missing OOXML package structure")
    malformed_docx = buf.getvalue()

    async with AsyncClient(transport=ASGITransport(app=app), base_url="http://test") as client:
        res = await client.post(
            "/v1/documents/ingest",
            headers=AUTH_HEADERS,
            json={
                "tenant_id": "tenant-acme",
                "knowledge_source_id": "ks-acme-1",
                "document_id": "doc-malformed-docx",
                "filename": "broken.docx",
                "mime_type": "application/vnd.openxmlformats-officedocument.wordprocessingml.document",
                "content_base64": base64.b64encode(malformed_docx).decode("ascii"),
            },
        )
        assert res.status_code == 400
        assert res.json()["error"]["code"] == "DOCX_EXTRACTION_FAILED"
