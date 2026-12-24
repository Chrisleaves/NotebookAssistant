"""Level 1 Notebook Home Hub CRUD and cross-notebook global search."""

from __future__ import annotations

import asyncio
from pathlib import Path

from fastapi import APIRouter, Depends, Query, Request
from pydantic import BaseModel, Field

from app.api.deps import AppContainer, get_container, get_request_id, require_auth
from app.core.envelope import generate_id, ok
from app.core.security import SUPPORTED_SOURCE_EXTS, infer_zone, sha256_file
from app.parsers.indexer import run_batch_index_job
from app.retrieval.fts_search import search_notebook_all
from app.retrieval.hybrid_search import build_embedding_status

router = APIRouter(
    prefix="/api/v1",
    tags=["notebooks"],
    dependencies=[Depends(require_auth)],
)

_BACKGROUND_TASKS: set[asyncio.Task[Any]] = set()


def _pin_bg_task(coro: Any) -> asyncio.Task[Any]:
    task = asyncio.create_task(coro)
    _BACKGROUND_TASKS.add(task)

    def _on_done(t: asyncio.Task[Any]) -> None:
        _BACKGROUND_TASKS.discard(t)
        if not t.cancelled():
            t.exception()

    task.add_done_callback(_on_done)
    return task


class CreateNotebookRequest(BaseModel):
    title: str
    description: str = ""
    icon: str = "book-open"
    accent_color: str = "#47728A"
    cover_image: str | None = None
    tags: list[str] = Field(default_factory=list)
    mount_path: str | None = None


class UpdateNotebookRequest(BaseModel):
    title: str | None = None
    description: str | None = None
    icon: str | None = None
    accent_color: str | None = None
    cover_image: str | None = None
    tags: list[str] | None = None
    pinned: bool | None = None
    archived: bool | None = None


@router.get("/notebooks")
def list_notebooks(
    request: Request,
    q: str = Query(default=""),
    tag: str = Query(default=""),
    archived: bool = Query(default=False),
    container: AppContainer = Depends(get_container),
):
    items = container.workspace.list_notebooks(q=q, tag=tag, archived=archived)
    return ok({"items": items}, request_id=get_request_id(request))


def _scan_mount_dir(nb_root: Path, db: Any) -> list[tuple[str, str]]:
    to_index: list[tuple[str, str]] = []
    for file_path in sorted(nb_root.rglob("*")):
        if not file_path.is_file():
            continue
        rel_parts = file_path.relative_to(nb_root).parts
        if any(p.startswith(".") for p in rel_parts):
            continue
        ext = file_path.suffix.lower()
        if ext not in SUPPORTED_SOURCE_EXTS:
            continue
        rel_posix = "/".join(rel_parts)
        zone = infer_zone(rel_posix, allow_root_as_sources=True)
        stat = file_path.stat()
        doc = db.upsert_document_placeholder(
            doc_id=generate_id("doc"),
            rel_path=rel_posix,
            zone=zone,
            name=file_path.name,
            file_ext=ext,
            sha256=sha256_file(file_path),
            size_bytes=stat.st_size,
            mtime_ns=stat.st_mtime_ns,
            index_status="indexing",
            selected_in_scope=1,
        )
        to_index.append((doc["id"], rel_posix))
    return to_index


@router.post("/notebooks")
async def create_notebook(
    payload: CreateNotebookRequest,
    request: Request,
    container: AppContainer = Depends(get_container),
):
    card, nb_root, db = container.workspace.create_notebook(
        title=payload.title,
        description=payload.description,
        icon=payload.icon,
        accent_color=payload.accent_color,
        cover_image=payload.cover_image,
        tags=payload.tags,
        mount_path=payload.mount_path,
    )

    # If mounting an existing folder, scan supported files off the event loop and index in background
    if payload.mount_path:
        to_index = await asyncio.to_thread(_scan_mount_dir, nb_root, db)

        if to_index:
            job = container.job_bus.create_job(
                card["id"], "mount_scan", message=f"正在索引挂载目录 ({len(to_index)} 份文件)"
            )
            _pin_bg_task(
                run_batch_index_job(
                    job_id=job.job_id,
                    notebook_id=card["id"],
                    notebook_root=nb_root,
                    db=db,
                    job_bus=container.job_bus,
                    items=to_index,
                    gateway=container.gateway,
                    pricing_overrides=container.workspace.get_pricing_overrides(),
                    embed_override=getattr(request.app.state, "embed_override", None),
                )
            )
            card["stats"] = db.get_stats()

    return ok(card, request_id=get_request_id(request))


@router.get("/notebooks/{notebook_id}")
def get_notebook_detail(
    notebook_id: str,
    request: Request,
    container: AppContainer = Depends(get_container),
):
    detail = container.workspace.get_notebook_detail(notebook_id)
    _, _, db = container.workspace.get_notebook_db(notebook_id)
    detail["embedding_status"] = build_embedding_status(db, container.gateway)
    return ok(detail, request_id=get_request_id(request))


@router.patch("/notebooks/{notebook_id}")
def update_notebook(
    notebook_id: str,
    payload: UpdateNotebookRequest,
    request: Request,
    container: AppContainer = Depends(get_container),
):
    patch = payload.model_dump(exclude_unset=True)
    updated = container.workspace.update_notebook(notebook_id, patch)
    return ok(updated, request_id=get_request_id(request))


@router.delete("/notebooks/{notebook_id}")
def delete_notebook(
    notebook_id: str,
    request: Request,
    delete_files: bool = Query(default=False),
    container: AppContainer = Depends(get_container),
):
    res = container.workspace.delete_notebook(notebook_id, delete_files=delete_files)
    return ok(res, request_id=get_request_id(request))


@router.get("/search/global")
def global_search(
    request: Request,
    q: str = Query(default=""),
    limit: int = Query(default=30, ge=1, le=100),
    container: AppContainer = Depends(get_container),
):
    if not q.strip():
        return ok({"items": []}, request_id=get_request_id(request))

    aggregated: list[dict] = []
    entries = container.workspace.list_notebook_entries(archived=False)
    for entry in entries:
        nb_root = container.workspace.resolve_notebook_root(entry)
        if not nb_root.exists():
            continue
        db = container.workspace.get_db_for_root(nb_root)
        hits = search_notebook_all(db, q, limit=limit - len(aggregated))
        for h in hits:
            aggregated.append(
                {
                    "notebook_id": entry["id"],
                    "notebook_title": entry["title"],
                    "document_id": h["document_id"],
                    "zone": h["zone"],
                    "rel_path": h["rel_path"],
                    "title": h["title"],
                    "snippet": h["snippet"],
                    "page_no": h["page_no"],
                }
            )
            if len(aggregated) >= limit:
                break
        if len(aggregated) >= limit:
            break

    return ok({"items": aggregated[:limit]}, request_id=get_request_id(request))
