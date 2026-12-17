import io
import re
import zipfile
import xml.etree.ElementTree as ET
from pathlib import Path
from app.documents.validator import DocumentValidationError


def normalize_text(raw: str) -> str:
    text = raw.replace("\r\n", "\n").replace("\r", "\n")
    text = re.sub(r"[\x00-\x08\x0b\x0c\x0e-\x1f\x7f]", "", text)
    text = re.sub(r"\n{3,}", "\n\n", text)
    text = re.sub(r"[ \t]{2,}", " ", text)
    return text.strip()


def extract_text(filename: str, content_bytes: bytes) -> str:
    ext = Path(filename).suffix.lower()

    if ext in {".txt", ".md"}:
        try:
            return normalize_text(content_bytes.decode("utf-8"))
        except UnicodeDecodeError:
            return normalize_text(content_bytes.decode("latin-1", errors="ignore"))

    if ext == ".docx":
        try:
            import docx  # type: ignore
            from docx.opc.exceptions import PackageNotFoundError  # type: ignore
        except ImportError:
            # Pure-stdlib DOCX XML fallback when python-docx is not installed locally
            try:
                with zipfile.ZipFile(io.BytesIO(content_bytes)) as zf:
                    xml_content = zf.read("word/document.xml")
                root = ET.fromstring(xml_content)
                ns = {"w": "http://schemas.openxmlformats.org/wordprocessingml/2006/main"}
                paras = [
                    "".join(t.text or "" for t in p.findall(".//w:t", ns))
                    for p in root.findall(".//w:p", ns)
                ]
                return normalize_text("\n\n".join(p for p in paras if p.strip()))
            except (zipfile.BadZipFile, KeyError, ET.ParseError, ValueError) as exc:
                raise DocumentValidationError(
                    f"Failed to parse DOCX content: {type(exc).__name__}",
                    "DOCX_EXTRACTION_FAILED",
                ) from exc

        parse_errors: tuple[type[BaseException], ...] = (
            PackageNotFoundError,
            zipfile.BadZipFile,
            KeyError,
            ValueError,
            ET.ParseError,
        )
        try:
            from lxml.etree import XMLSyntaxError  # type: ignore

            parse_errors = (*parse_errors, XMLSyntaxError)
        except ImportError:
            pass

        try:
            doc = docx.Document(io.BytesIO(content_bytes))
            paragraphs = [p.text for p in doc.paragraphs if p.text.strip()]
            return normalize_text("\n\n".join(paragraphs))
        except parse_errors as exc:
            raise DocumentValidationError(
                f"Failed to parse DOCX content: {type(exc).__name__}",
                "DOCX_EXTRACTION_FAILED",
            ) from exc

    if ext == ".pdf":
        try:
            import fitz  # PyMuPDF

            with fitz.open(stream=content_bytes, filetype="pdf") as pdf:
                pages = [page.get_text("text") for page in pdf]
            return normalize_text("\n\n".join(pages))
        except ImportError:
            # Lightweight fallback extracting parenthesized PDF text literals
            decoded = content_bytes.decode("latin-1", errors="ignore")
            matches = re.findall(r"\(([^()]{2,500})\)", decoded)
            extracted = normalize_text(" ".join(matches))
            if not extracted:
                raise DocumentValidationError(
                    "PyMuPDF (fitz) is required for compressed PDF extraction.",
                    "PDF_EXTRACTION_FAILED",
                )
            return extracted

    raise DocumentValidationError(f"Unsupported format '{ext}'.", "UNSUPPORTED_FILE_TYPE")
