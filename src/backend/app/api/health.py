"""Health check endpoint (unauthenticated)."""

from __future__ import annotations

import platform

from fastapi import APIRouter, Depends, Request

from app import __version__
from app.api.deps import AppContainer, get_container, get_request_id
from app.core.envelope import ok

router = APIRouter(prefix="/api/v1", tags=["health"])


@router.get("/health")
async def health_check(
    request: Request,
    container: AppContainer = Depends(get_container),
):
    return ok(
        {
            "status": "ok",
            "version": __version__,
            "python_version": platform.python_version(),
            "dev_mode": container.config.dev_mode,
            "workspace_root": container.workspace.get_settings_raw()["workspace_root"],
        },
        request_id=get_request_id(request),
    )
