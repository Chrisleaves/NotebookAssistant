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


def _is_studio_task_type(task_type: str) -> bool:
    lower = (task_type or "").strip().lower()
    return (
        lower.startswith("studio")
        or lower in {"cards", "concept", "flashcard", "compare", "quiz", "mindmap", "report", "deck"}
    )


@router.get("/usage/summary")
def usage_summary(
    request: Request,
    notebook_id: str | None = Query(default=None),
    days: int = Query(default=30, ge=1, le=3650),
    container: AppContainer = Depends(get_container),
):
    now_utc = datetime.now(timezone.utc)
    since_dt = now_utc - timedelta(days=days)
    since_iso = since_dt.replace(microsecond=0).isoformat().replace("+00:00", "Z")

    by_provider_map: dict[str, dict[str, Any]] = {}
    by_notebook_map: dict[str, dict[str, Any]] = {}
    daily_map: dict[str, dict[str, Any]] = {}

    def _new_daily_bucket(day_str: str) -> dict[str, Any]:
        return {
            "date": day_str,
            "chat_prompt_tokens": 0,
            "chat_completion_tokens": 0,
            "chat_tokens": 0,
            "studio_prompt_tokens": 0,
            "studio_completion_tokens": 0,
            "studio_tokens": 0,
            "total_tokens": 0,
            "request_count": 0,
            "by_notebook": {},
        }

    # Pre-seed contiguous date buckets for clean bar-chart display (up to 90 days)
    span = min(days, 90)
    for offset in range(span - 1, -1, -1):
        day_str = (now_utc - timedelta(days=offset)).strftime("%Y-%m-%d")
        daily_map[day_str] = _new_daily_bucket(day_str)

    chat_prompt_total = 0
    chat_completion_total = 0
    studio_prompt_total = 0
    studio_completion_total = 0
    total_request_count = 0

    def _ensure_notebook_bucket(nb_id: str, nb_title: str) -> dict[str, Any]:
        nb_bucket = by_notebook_map.get(nb_id)
        if nb_bucket is None:
            nb_bucket = {
                "notebook_id": nb_id,
                "notebook_title": nb_title,
                "request_count": 0,
                "prompt_tokens": 0,
                "completion_tokens": 0,
                "total_tokens": 0,
                "chat_tokens": 0,
                "studio_tokens": 0,
            }
            by_notebook_map[nb_id] = nb_bucket
        return nb_bucket

    def _merge_usage(db: NotebookDB, nb_id: str, nb_title: str) -> None:
        nonlocal chat_prompt_total, chat_completion_total, studio_prompt_total, studio_completion_total, total_request_count
        nb_bucket = _ensure_notebook_bucket(nb_id, nb_title)

        for row in db.query_usage_since(since_iso):
            pid = row["provider_id"]
            if pid not in by_provider_map:
                by_provider_map[pid] = {
                    "provider_id": pid,
                    "request_count": 0,
                    "prompt_tokens": 0,
                    "completion_tokens": 0,
                    "estimated_cost_usd": 0.0,
                }
            rc = int(row.get("request_count") or 0)
            pt = int(row["prompt_tokens"] or 0)
            ct = int(row["completion_tokens"] or 0)
            by_provider_map[pid]["request_count"] += rc
            by_provider_map[pid]["prompt_tokens"] += pt
            by_provider_map[pid]["completion_tokens"] += ct
            by_provider_map[pid]["estimated_cost_usd"] = round(
                by_provider_map[pid]["estimated_cost_usd"] + row["estimated_cost_usd"], 6
            )
            nb_bucket["request_count"] += rc
            nb_bucket["prompt_tokens"] += pt
            nb_bucket["completion_tokens"] += ct
            nb_bucket["total_tokens"] += pt + ct
            total_request_count += rc

        for drow in db.query_usage_daily_since(since_iso):
            day_str = drow["day"]
            if not day_str:
                continue
            bucket = daily_map.get(day_str)
            if bucket is None:
                bucket = _new_daily_bucket(day_str)
                daily_map[day_str] = bucket

            rc = int(drow.get("request_count") or 0)
            pt = int(drow["prompt_tokens"] or 0)
            ct = int(drow["completion_tokens"] or 0)
            tot = pt + ct
            if _is_studio_task_type(drow["task_type"]):
                bucket["studio_prompt_tokens"] += pt
                bucket["studio_completion_tokens"] += ct
                bucket["studio_tokens"] += tot
                nb_bucket["studio_tokens"] += tot
                studio_prompt_total += pt
                studio_completion_total += ct
            else:
                bucket["chat_prompt_tokens"] += pt
                bucket["chat_completion_tokens"] += ct
                bucket["chat_tokens"] += tot
                nb_bucket["chat_tokens"] += tot
                chat_prompt_total += pt
                chat_completion_total += ct
            bucket["total_tokens"] += tot
            bucket["request_count"] += rc
            if tot > 0:
                bucket["by_notebook"][nb_id] = int(bucket["by_notebook"].get(nb_id, 0)) + tot

    if notebook_id:
        entry, _, db = container.workspace.get_notebook_db(notebook_id)
        _merge_usage(db, str(entry["id"]), str(entry.get("title") or entry["id"]))
    else:
        for entry in container.workspace.list_notebook_entries(archived=False):
            nb_id = str(entry["id"])
            nb_title = str(entry.get("title") or nb_id)
            _ensure_notebook_bucket(nb_id, nb_title)
            nb_root = container.workspace.resolve_notebook_root(entry)
            if not nb_root.exists():
                continue
            with container.workspace.borrow_db_no_evict(nb_root) as db:
                if db is not None:
                    _merge_usage(db, nb_id, nb_title)

    by_provider = sorted(by_provider_map.values(), key=lambda x: x["provider_id"])
    by_notebook = sorted(
        by_notebook_map.values(),
        key=lambda x: (-int(x["total_tokens"]), str(x["notebook_title"])),
    )
    daily = [daily_map[k] for k in sorted(daily_map.keys())]
    total_prompt = sum(x["prompt_tokens"] for x in by_provider)
    total_completion = sum(x["completion_tokens"] for x in by_provider)
    total_cost = round(sum(x["estimated_cost_usd"] for x in by_provider), 6)

    return ok(
        {
            "total_prompt_tokens": total_prompt,
            "total_completion_tokens": total_completion,
            "estimated_cost_usd": total_cost,
            "request_count": total_request_count,
            "chat_prompt_tokens": chat_prompt_total,
            "chat_completion_tokens": chat_completion_total,
            "chat_tokens": chat_prompt_total + chat_completion_total,
            "studio_prompt_tokens": studio_prompt_total,
            "studio_completion_tokens": studio_completion_total,
            "studio_tokens": studio_prompt_total + studio_completion_total,
            "by_provider": by_provider,
            "by_notebook": by_notebook,
            "daily": daily,
        },
        request_id=get_request_id(request),
    )
