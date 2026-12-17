import os
from pydantic import BaseModel


class Settings(BaseModel):
    app_env: str = os.getenv("APP_ENV", "development")
    offline_demo_mode: bool = os.getenv("OFFLINE_DEMO_MODE", "true").lower() == "true"
    service_auth_token: str = os.getenv(
        "SERVICE_AUTH_TOKEN", "agentsphere_internal_service_token_change_me"
    )
    default_provider: str = os.getenv("DEFAULT_MODEL_PROVIDER", "mock")
    default_model: str = os.getenv("DEFAULT_MODEL_ID", "agentsphere-mock-v1")
    gemini_api_key: str = os.getenv("GEMINI_API_KEY", "")
    gemini_default_model: str = os.getenv("GEMINI_DEFAULT_MODEL", "gemini-2.0-flash")
    qdrant_url: str = os.getenv("QDRANT_URL", "")
    qdrant_api_key: str = os.getenv("QDRANT_API_KEY", "")
    qdrant_collection_prefix: str = os.getenv("QDRANT_COLLECTION_PREFIX", "agentsphere")
    require_qdrant: bool = os.getenv("REQUIRE_QDRANT", "false").lower() == "true"
    embedding_provider: str = os.getenv("EMBEDDING_PROVIDER", "local-deterministic")
    embedding_model: str = os.getenv("EMBEDDING_MODEL", "all-MiniLM-L6-v2")
    max_upload_size_bytes: int = int(os.getenv("MAX_UPLOAD_SIZE_MB", "10")) * 1024 * 1024
    provider_timeout_seconds: float = float(os.getenv("PROVIDER_TIMEOUT_SECONDS", "15.0"))
    provider_max_retries: int = int(os.getenv("PROVIDER_MAX_RETRIES", "2"))


settings = Settings()
