"""FastAPI dependency injection: application container and Bearer token authentication."""

from __future__ import annotations

import asyncio
import hmac
from dataclasses import dataclass, field
from typing import Any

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
    background_tasks: set[asyncio.Task[Any]] = field(default_factory=set)

    def track_background_task(self, coro: Any) -> asyncio.Task[Any]:
        task = asyncio.create_task(coro)
        self.background_tasks.add(task)
        task.add_done_callback(self.background_tasks.discard)
        return task

    async def shutdown_background_tasks(self, timeout: float = 3.0) -> None:
        pending = [t for t in list(self.background_tasks) if not t.done()]
        if not pending:
            return
        for t in pending:
            t.cancel()
        try:
            await asyncio.wait(pending, timeout=timeout)
        except Exception:
            pass
        self.background_tasks.clear()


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
