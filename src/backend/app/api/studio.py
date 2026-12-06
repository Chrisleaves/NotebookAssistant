"""Studio artifacts read-only endpoints (Phase 1 baseline; full generators land in Phase 2)."""

from __future__ import annotations

from fastapi import APIRouter, Depends, Query, Request

from app.api.deps import AppContainer, get_container, get_request_id, require_auth
from app.core.envelope import AppError, ErrorCode, ok

VALID_ARTIFACT_TYPES = {"report", "deck", "cards", "mindmap"}

router = APIRouter(
    prefix="/api/v1/notebooks/{notebook_id}/studio",
    tags=["studio"],
    dependencies=[Depends(require_auth)],
)


@router.get("/artifacts")
async def list_studio_artifacts(
    notebook_id: str,
    request: Request,
    type: str | None = Query(default=None),
    container: AppContainer = Depends(get_container),
):
    if type is not None and type not in VALID_ARTIFACT_TYPES:
        raise AppError(
            ErrorCode.VALIDATION_ERROR,
            f"不支持的 Studio 产物类型: {type}",
            status_code=400,
            details={"type": type, "allowed": sorted(VALID_ARTIFACT_TYPES)},
        )
    _, _, db = container.workspace.get_notebook_db(notebook_id)
    items = db.list_studio_artifacts(artifact_type=type)
    return ok({"items": items}, request_id=get_request_id(request))
