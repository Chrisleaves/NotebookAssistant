"""Global settings, Windows Credential Manager API key endpoints, connectivity test, and usage summary."""

from __future__ import annotations

from datetime import datetime, timedelta, timezone
from typing import Any

from fastapi import APIRouter, Depends, Query, Request
from pydantic import BaseModel, ConfigDict

from app.api.deps import AppContainer, get_container, get_request_id, require_auth
from app.core.envelope import ok
from app.storage.sqlite_db import NotebookDB

router = APIRouter(
    prefix="/api/v1",
    tags=["settings"],
    dependencies=[Depends(require_auth)],
)


class SettingsUpdateRequest(BaseModel):
    model_config = ConfigDict(extra="allow")

    workspace_root: str | None = None
    theme: str | None = None
    font_scale: str | None = None
    font_family: str | None = None
    language: str | None = None
    grounding_defaults: dict[str, Any] | None = None
    model_slots: dict[str, Any] | None = None
    providers: list[dict[str, Any]] | None = None


class ProviderSecretRequest(BaseModel):
    api_key: str


class ProviderFetchModelsRequest(BaseModel):
    api_key_override: str | None = None
    base_url_override: str | None = None
    persist: bool = False


class ProviderTestRequest(BaseModel):
    model: str | None = None
    api_key_override: str | None = None
    base_url_override: str | None = None


@router.get("/settings")
def get_settings(
    request: Request,
    container: AppContainer = Depends(get_container),
):
    return ok(container.workspace.get_settings_view(), request_id=get_request_id(request))


@router.put("/settings")
def update_settings(
    payload: SettingsUpdateRequest,
    request: Request,
    container: AppContainer = Depends(get_container),
):
    patch = payload.model_dump(exclude_unset=True)
    updated = container.workspace.update_settings(patch)
    return ok(updated, request_id=get_request_id(request))


@router.put("/providers/{provider_id}/secret")
def set_provider_secret(
    provider_id: str,
    payload: ProviderSecretRequest,
    request: Request,
    container: AppContainer = Depends(get_container),
):
    result = container.workspace.set_provider_secret(provider_id, payload.api_key)
    return ok(result, request_id=get_request_id(request))


@router.delete("/providers/{provider_id}/secret")
def delete_provider_secret(
    provider_id: str,
    request: Request,
    container: AppContainer = Depends(get_container),
):
    result = container.workspace.delete_provider_secret(provider_id)
    return ok(result, request_id=get_request_id(request))


@router.post("/providers/{provider_id}/models/fetch")
async def fetch_provider_models(
    provider_id: str,
    payload: ProviderFetchModelsRequest,
    request: Request,
    container: AppContainer = Depends(get_container),
):
    result = await container.gateway.fetch_models(
        provider_id=provider_id,
        api_key_override=payload.api_key_override,
        base_url_override=payload.base_url_override,
        persist=payload.persist,
    )
    return ok(result, request_id=get_request_id(request))


@router.post("/providers/{provider_id}/test")
async def test_provider(
    provider_id: str,
    payload: ProviderTestRequest,
    request: Request,
    container: AppContainer = Depends(get_container),
):
    result = await container.gateway.test_connectivity(
        provider_id=provider_id,
        model=payload.model,
        api_key_override=payload.api_key_override,
        base_url_override=payload.base_url_override,
    )
    return ok(result, request_id=get_request_id(request))


@router.get("/usage/summary")
def usage_summary(
    request: Request,
    notebook_id: str | None = Query(default=None),
    days: int = Query(default=30, ge=1, le=3650),
    container: AppContainer = Depends(get_container),
):
    since_dt = datetime.now(timezone.utc) - timedelta(days=days)
    since_iso = since_dt.replace(microsecond=0).isoformat().replace("+00:00", "Z")

    by_provider_map: dict[str, dict[str, Any]] = {}

    def _merge_usage(db: NotebookDB) -> None:
        for row in db.query_usage_since(since_iso):
            pid = row["provider_id"]
            if pid not in by_provider_map:
                by_provider_map[pid] = {
                    "provider_id": pid,
                    "prompt_tokens": 0,
                    "completion_tokens": 0,
                    "estimated_cost_usd": 0.0,
                }
            by_provider_map[pid]["prompt_tokens"] += row["prompt_tokens"]
            by_provider_map[pid]["completion_tokens"] += row["completion_tokens"]
            by_provider_map[pid]["estimated_cost_usd"] = round(
                by_provider_map[pid]["estimated_cost_usd"] + row["estimated_cost_usd"], 6
            )

    if notebook_id:
        _, _, db = container.workspace.get_notebook_db(notebook_id)
        _merge_usage(db)
    else:
        for entry in container.workspace.list_notebook_entries(archived=False):
            nb_root = container.workspace.resolve_notebook_root(entry)
            if not nb_root.exists():
                continue
            with container.workspace.borrow_db_no_evict(nb_root) as db:
                if db is not None:
                    _merge_usage(db)

    by_provider = sorted(by_provider_map.values(), key=lambda x: x["provider_id"])
    total_prompt = sum(x["prompt_tokens"] for x in by_provider)
    total_completion = sum(x["completion_tokens"] for x in by_provider)
    total_cost = round(sum(x["estimated_cost_usd"] for x in by_provider), 6)

    return ok(
        {
            "total_prompt_tokens": total_prompt,
            "total_completion_tokens": total_completion,
            "estimated_cost_usd": total_cost,
            "by_provider": by_provider,
        },
        request_id=get_request_id(request),
    )
