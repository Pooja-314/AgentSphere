import hmac
from fastapi import Header, HTTPException, status
from app.config import settings


def verify_service_token(x_service_token: str | None = Header(default=None)) -> str:
    """Enforces service-to-service authentication between Core API / Worker and Inference Gateway."""
    if not x_service_token or not hmac.compare_digest(
        x_service_token, settings.service_auth_token
    ):
        raise HTTPException(
            status_code=status.HTTP_401_UNAUTHORIZED,
            detail={
                "code": "SERVICE_AUTH_FAILED",
                "message": "Missing or invalid service authentication token.",
            },
        )
    return x_service_token
