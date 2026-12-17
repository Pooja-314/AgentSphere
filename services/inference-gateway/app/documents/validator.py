import hashlib
from pathlib import Path
from app.config import settings

ALLOWED_EXTENSIONS = {".pdf", ".docx", ".txt", ".md"}
ALLOWED_MIME_TYPES = {
    "application/pdf",
    "application/vnd.openxmlformats-officedocument.wordprocessingml.document",
    "text/plain",
    "text/markdown",
    "text/x-markdown",
}


class DocumentValidationError(ValueError):
    def __init__(self, message: str, code: str = "INVALID_DOCUMENT"):
        super().__init__(message)
        self.message = message
        self.code = code


def validate_document(filename: str, mime_type: str, content_bytes: bytes) -> str:
    """Validates extension, MIME type, file size, non-emptiness, and returns SHA-256 content hash."""
    if not filename or len(filename) > 255:
        raise DocumentValidationError("Invalid filename.", "INVALID_FILENAME")

    ext = Path(filename).suffix.lower()
    if ext not in ALLOWED_EXTENSIONS:
        raise DocumentValidationError(
            f"Unsupported file extension '{ext}'. Allowed: {sorted(ALLOWED_EXTENSIONS)}",
            "UNSUPPORTED_FILE_TYPE",
        )

    normalized_mime = mime_type.split(";")[0].strip().lower()
    if normalized_mime not in ALLOWED_MIME_TYPES:
        raise DocumentValidationError(
            f"Unsupported MIME type '{normalized_mime}'.",
            "UNSUPPORTED_MIME_TYPE",
        )

    if len(content_bytes) == 0:
        raise DocumentValidationError("Uploaded file is empty.", "EMPTY_FILE")

    if len(content_bytes) > settings.max_upload_size_bytes:
        raise DocumentValidationError(
            f"File exceeds maximum allowed size of {settings.max_upload_size_bytes} bytes.",
            "FILE_TOO_LARGE",
        )

    # Magic-byte sanity checks for binary formats
    if ext == ".pdf" and not content_bytes.startswith(b"%PDF"):
        raise DocumentValidationError("Invalid PDF header signature.", "CORRUPT_PDF")
    if ext == ".docx" and not content_bytes.startswith(b"PK"):
        raise DocumentValidationError("Invalid DOCX archive signature.", "CORRUPT_DOCX")

    return hashlib.sha256(content_bytes).hexdigest()
