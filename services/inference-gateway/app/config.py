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
    # Runtime role only (agentsphere_app). Empty = in-memory vector index (offline/tests).
    database_url: str = os.getenv("DATABASE_URL", "")
    require_pgvector: bool = os.getenv("REQUIRE_PGVECTOR", "false").lower() == "true"
    vector_db_pool_size: int = int(os.getenv("VECTOR_DB_POOL_SIZE", "5"))
    vector_db_connect_timeout_seconds: float = float(os.getenv("VECTOR_DB_CONNECT_TIMEOUT_SECONDS", "15"))
    vector_db_command_timeout_seconds: float = float(os.getenv("VECTOR_DB_COMMAND_TIMEOUT_SECONDS", "30"))
    vector_db_max_retries: int = int(os.getenv("VECTOR_DB_MAX_RETRIES", "2"))
    embedding_provider: str = os.getenv("EMBEDDING_PROVIDER", "local-deterministic")
    embedding_model: str = os.getenv("EMBEDDING_MODEL", "all-MiniLM-L6-v2")
    max_upload_size_bytes: int = int(os.getenv("MAX_UPLOAD_SIZE_MB", "10")) * 1024 * 1024
    provider_timeout_seconds: float = float(os.getenv("PROVIDER_TIMEOUT_SECONDS", "15.0"))
    provider_max_retries: int = int(os.getenv("PROVIDER_MAX_RETRIES", "2"))


settings = Settings()

# The gateway is publicly reachable on Render (free services cannot receive private traffic),
# so the shared service token is its only guard.
if settings.app_env == "production" and (
    len(settings.service_auth_token) < 32
    or settings.service_auth_token == "agentsphere_internal_service_token_change_me"
):
    raise RuntimeError("SERVICE_AUTH_TOKEN must be set to a strong secret (>= 32 chars) in production.")
