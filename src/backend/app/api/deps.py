"""FastAPI dependency injection: application container and Bearer token authentication."""

from __future__ import annotations

import hmac
from dataclasses import dataclass

from fastapi import Depends, Request

from app.config import AppConfig
from app.core.envelope import AppError, ErrorCode
from app.core.secrets import SecretStore
from app.providers.gateway import ProviderGateway
from app.storage.job_bus import JobEventBus
from app.storage.registry import WorkspaceManager


@dataclass
class AppContainer:
    config: AppConfig
    secret_store: SecretStore
    workspace: WorkspaceManager
    job_bus: JobEventBus
    gateway: ProviderGateway


def get_container(request: Request) -> AppContainer:
    return request.app.state.container


def get_request_id(request: Request) -> str | None:
    return getattr(request.state, "request_id", None)


def require_auth(
    request: Request,
    container: AppContainer = Depends(get_container),
) -> None:
    expected = container.config.api_token
    auth_header = request.headers.get("Authorization", "")
    if not expected or not auth_header.startswith("Bearer "):
        raise AppError(
            ErrorCode.UNAUTHORIZED,
            "缺少有效的 Bearer 鉴权令牌",
            status_code=401,
        )
    provided = auth_header[7:].strip()
    if not provided or not hmac.compare_digest(provided, expected):
        raise AppError(
            ErrorCode.UNAUTHORIZED,
            "Bearer 鉴权令牌无效或已过期",
            status_code=401,
        )
