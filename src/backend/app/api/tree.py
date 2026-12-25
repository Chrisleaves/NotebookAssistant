"""Level 2 project tree, source import/upload/reindex, scope, preview/raw stream, notes, and node CRUD."""

from __future__ import annotations

import asyncio
import logging
import mimetypes
import os
import re
import shutil
import uuid
from pathlib import Path
from typing import Any, Literal
from urllib.parse import quote

from fastapi import APIRouter, Body, Depends, File, Form, Query, Request, UploadFile
from fastapi.responses import FileResponse
from pydantic import BaseModel, Field

from app.api.deps import AppContainer, get_container, get_request_id, require_auth
from app.core.envelope import AppError, ErrorCode, generate_id, ok
from app.core.security import (
    SUPPORTED_SOURCE_EXTS,
    VALID_ZONES,
    infer_zone,
    normalize_rel_path,
    resolve_safe_path,
    sha256_file,
    validate_supported_extension,
)
from app.parsers.base import format_scoped_anchor
from app.parsers.indexer import index_single_document, run_batch_index_job
from app.parsers.md_parser import extract_frontmatter_and_body, read_markdown_text_safe
from app.parsers.note_pdf_exporter import compile_note_markdown_to_pdf
from app.parsers.pptx_parser import (
    cleanup_pptx_media_cache,
    get_pptx_media_dir,
    load_pptx_media_manifest,
)
from app.parsers.pptx_renderer import (
    PptxRenderResult,
    cleanup_pptx_render_cache,
    ensure_pptx_rendered_pdf,
    get_cached_pptx_pdf,
    get_pptx_render_dir,
)
from app.parsers.vision_fallback import run_vision_fallback
from app.retrieval.hybrid_search import build_embedding_status, sync_notebook_embeddings
from app.storage.atomic_io import (
    atomic_copy_stream,
    atomic_write_text,
    atomic_write_upload,
    os_replace_with_retry,
    safe_delete_path,
)

logger = logging.getLogger(__name__)

router = APIRouter(
    prefix="/api/v1/notebooks/{notebook_id}",
    tags=["tree"],
    dependencies=[Depends(require_auth)],
)


def _pin_bg_task(container: AppContainer, coro: Any) -> asyncio.Task[Any]:
    task = container.track_background_task(coro)

    def _on_done(t: asyncio.Task[Any]) -> None:
        if not t.cancelled():
            exc = t.exception()
            if exc is not None:
                logger.warning("Background index task failed: %s", exc)

    task.add_done_callback(_on_done)
    return task


# ----------------------------------------------------------------------
# Request Schemas
# ----------------------------------------------------------------------
class ImportSourcesRequest(BaseModel):
    file_paths: list[str]
    target_dir: str = "sources"
    copy_into_notebook: bool = True


class ReindexRequest(BaseModel):
    enable_vision: bool = False
    vision_pages: list[int] = Field(default_factory=list)
    skip_vision_confirm: bool = False


class UpdateScopeRequest(BaseModel):
    source_ids: list[str]


class CreateNoteRequest(BaseModel):
    rel_path: str
    content: str = ""


class UpdateNoteRequest(BaseModel):
    content: str
    expected_mtime_ns: int | None = None


class ExportNotePdfRequest(BaseModel):
    content: str | None = None


class CreateFolderRequest(BaseModel):
    rel_path: str


class RenameNodeRequest(BaseModel):
    old_rel_path: str
    new_rel_path: str


class DeleteNodeRequest(BaseModel):
    rel_path: str
    permanent: bool = False


class SyncEmbeddingsRequest(BaseModel):
    source_ids: list[str] | None = None
    force: bool = False


# ----------------------------------------------------------------------
# Helpers
# ----------------------------------------------------------------------
_SAFE_MEDIA_FILENAME_RE = re.compile(r"^[A-Za-z0-9_.-]+\.(png|jpg|jpeg|webp|gif)$", re.IGNORECASE)


def _media_type_for_ext(ext: str) -> str:
    ext = ext.lower()
    mapping = {
        ".pdf": "application/pdf",
        ".docx": "application/vnd.openxmlformats-officedocument.wordprocessingml.document",
        ".pptx": "application/vnd.openxmlformats-officedocument.presentationml.presentation",
        ".md": "text/markdown; charset=utf-8",
        ".json": "application/json; charset=utf-8",
        ".png": "image/png",
        ".jpg": "image/jpeg",
        ".jpeg": "image/jpeg",
        ".webp": "image/webp",
        ".gif": "image/gif",
    }
    if ext in mapping:
        return mapping[ext]
    guessed, _ = mimetypes.guess_type(f"file{ext}")
    return guessed or "application/octet-stream"


def _build_zone_tree(
    *,
    nb_root: Path,
    zone_dir: Path,
    zone_name: str,
    docs_by_rel: dict[str, dict[str, Any]],
    db: Any = None,
    notebook_id: str | None = None,
) -> list[dict[str, Any]]:
    """Recursively build hierarchical folder/file nodes matching 01-API-CONTRACT.md §3.3."""
    if not zone_dir.exists() or not zone_dir.is_dir():
        return []

    folders: list[dict[str, Any]] = []
    files: list[dict[str, Any]] = []

    for child in sorted(zone_dir.iterdir(), key=lambda p: (not p.is_dir(), p.name.lower())):
        if child.name.startswith(".") or ".tmp." in child.name:
            continue
        rel_posix = child.relative_to(nb_root).as_posix()
        # Hide studio/templates/ from ProjectTree (managed via dedicated PPTX template selector)
        if zone_name == "studio" and rel_posix == "studio/templates":
            continue
        if child.is_dir():
            sub_children = _build_zone_tree(
                nb_root=nb_root,
                zone_dir=child,
                zone_name=zone_name,
                docs_by_rel=docs_by_rel,
                db=db,
                notebook_id=notebook_id,
            )
            folders.append(
                {
                    "id": f"dir_{rel_posix.replace('/', '_')}",
                    "name": child.name,
                    "rel_path": rel_posix,
                    "node_type": "folder",
                    "children": sub_children,
                }
            )
        elif child.is_file():
            doc = docs_by_rel.get(rel_posix)
            if doc is not None:
                files.append(
                    {
                        "id": doc["id"],
                        "name": doc["name"],
                        "rel_path": doc["rel_path"],
                        "node_type": "file",
                        "zone": doc["zone"],
                        "file_ext": doc["file_ext"],
                        "size_bytes": doc["size_bytes"],
                        "page_count": doc["page_count"],
                        "token_count": doc["token_count"],
                        "index_status": doc["index_status"],
                        "scanned_pages": doc["scanned_pages"],
                        "error_message": doc["error_message"],
                        "selected_in_scope": doc["selected_in_scope"],
                        "updated_at": doc["updated_at"],
                    }
                )
            else:
                stat = child.stat()
                ext = child.suffix.lower()
                if (
                    db is not None
                    and notebook_id is not None
                    and zone_name in ("sources", "notes")
                    and ext in SUPPORTED_SOURCE_EXTS
                ):
                    # Re-check DB in case concurrent upload/import just registered this file
                    existing_doc = db.get_document_by_rel_path(rel_posix)
                    if existing_doc is not None:
                        doc = existing_doc
                    else:
                        doc = db.upsert_document_placeholder(
                            doc_id=generate_id("doc"),
                            rel_path=rel_posix,
                            zone=zone_name,
                            name=child.name,
                            file_ext=ext,
                            sha256=sha256_file(child),
                            size_bytes=stat.st_size,
                            mtime_ns=stat.st_mtime_ns,
                            index_status="indexing",
                            selected_in_scope=1 if zone_name == "sources" else 0,
                        )
                        try:
                            doc = index_single_document(
                                db=db,
                                notebook_id=notebook_id,
                                notebook_root=nb_root,
                                document_id=doc["id"],
                                rel_path=rel_posix,
                                allow_pptx_prerender=False,
                            )
                        except Exception:
                            doc = db.get_document(doc["id"]) or doc
                    docs_by_rel[rel_posix] = doc
                    files.append(
                        {
                            "id": doc["id"],
                            "name": doc["name"],
                            "rel_path": doc["rel_path"],
                            "node_type": "file",
                            "zone": doc["zone"],
                            "file_ext": doc["file_ext"],
                            "size_bytes": doc["size_bytes"],
                            "page_count": doc["page_count"],
                            "token_count": doc["token_count"],
                            "index_status": doc["index_status"],
                            "scanned_pages": doc["scanned_pages"],
                            "error_message": doc["error_message"],
                            "selected_in_scope": doc["selected_in_scope"],
                            "updated_at": doc["updated_at"],
                        }
                    )
                else:
                    files.append(
                        {
                            "id": f"fs_{rel_posix.replace('/', '_')}",
                            "name": child.name,
                            "rel_path": rel_posix,
                            "node_type": "file",
                            "zone": zone_name,
                            "file_ext": ext,
                            "size_bytes": stat.st_size,
                            "page_count": 0,
                            "token_count": 0,
                            "index_status": "pending",
                            "scanned_pages": [],
                            "error_message": None,
                            "selected_in_scope": False,
                            "updated_at": "",
                        }
                    )

    return [*folders, *files]


def _pick_non_colliding_path(target_dir: Path, filename: str, incoming_sha: str) -> tuple[Path, bool]:
    """Return (dest_path, is_duplicate_identical_file)."""
    candidate = target_dir / filename
    if not candidate.exists():
        return candidate, False
    if candidate.is_file() and sha256_file(candidate) == incoming_sha:
        return candidate, True

    stem = Path(filename).stem
    ext = Path(filename).suffix
    idx = 1
    while True:
        alt = target_dir / f"{stem}_{idx}{ext}"
        if not alt.exists():
            return alt, False
        if alt.is_file() and sha256_file(alt) == incoming_sha:
            return alt, True
        idx += 1


def _require_markdown_note(doc: dict[str, Any] | None, document_id: str) -> dict[str, Any]:
    if doc is None:
        raise AppError(
            ErrorCode.SOURCE_NOT_FOUND,
            f"未找到笔记: {document_id}",
            status_code=404,
            details={"document_id": document_id},
        )
    if doc.get("zone") != "notes" or str(doc.get("file_ext") or "").lower() != ".md":
        raise AppError(
            ErrorCode.VALIDATION_ERROR,
            "目标文档不是可编辑的 Markdown 笔记",
            status_code=400,
            details={
                "document_id": document_id,
                "zone": doc.get("zone"),
                "file_ext": doc.get("file_ext"),
            },
        )
    return doc


def _build_note_response(nb_root: Path, db, doc: dict[str, Any]) -> dict[str, Any]:
    abs_path = resolve_safe_path(nb_root, doc["rel_path"])
    if not abs_path.exists():
        raise AppError(
            ErrorCode.SOURCE_NOT_FOUND,
            f"笔记文件不存在: {doc['rel_path']}",
            status_code=404,
            details={"document_id": doc["id"]},
        )
    content = read_markdown_text_safe(abs_path)
    stat = abs_path.stat()
    frontmatter_dict, _, _ = extract_frontmatter_and_body(content)
    outgoing, backlinks = db.get_note_links(doc["id"])
    return {
        "document_id": doc["id"],
        "rel_path": doc["rel_path"],
        "content": content,
        "frontmatter": frontmatter_dict,
        "mtime_ns": stat.st_mtime_ns,
        "outgoing_links": outgoing,
        "backlinks": backlinks,
    }


# ----------------------------------------------------------------------
# Tree & Scope
# ----------------------------------------------------------------------
@router.get("/tree")
def get_project_tree(
    notebook_id: str,
    request: Request,
    container: AppContainer = Depends(get_container),
):
    entry, nb_root, db = container.workspace.get_notebook_db(notebook_id)
    docs = db.list_documents()
    docs_by_rel = {d["rel_path"]: d for d in docs}

    zones: dict[str, list[dict[str, Any]]] = {
        "sources": _build_zone_tree(
            nb_root=nb_root,
            zone_dir=nb_root / "sources",
            zone_name="sources",
            docs_by_rel=docs_by_rel,
            db=db,
            notebook_id=notebook_id,
        ),
        "notes": _build_zone_tree(
            nb_root=nb_root,
            zone_dir=nb_root / "notes",
            zone_name="notes",
            docs_by_rel=docs_by_rel,
            db=db,
            notebook_id=notebook_id,
        ),
        "studio": _build_zone_tree(
            nb_root=nb_root,
            zone_dir=nb_root / "studio",
            zone_name="studio",
            docs_by_rel=docs_by_rel,
        ),
    }

    # For mounted external folders, surface root-level files/folders outside notes/studio under sources
    if entry.get("storage_mode") == "mounted":
        for child in sorted(nb_root.iterdir(), key=lambda p: (not p.is_dir(), p.name.lower())):
            if child.name.startswith(".") or child.name in VALID_ZONES:
                continue
            rel_posix = child.relative_to(nb_root).as_posix()
            if child.is_dir():
                zones["sources"].append(
                    {
                        "id": f"dir_{rel_posix.replace('/', '_')}",
                        "name": child.name,
                        "rel_path": rel_posix,
                        "node_type": "folder",
                        "children": _build_zone_tree(
                            nb_root=nb_root,
                            zone_dir=child,
                            zone_name="sources",
                            docs_by_rel=docs_by_rel,
                        ),
                    }
                )
            elif child.is_file() and child.suffix.lower() in SUPPORTED_SOURCE_EXTS:
                doc = docs_by_rel.get(rel_posix)
                if doc:
                    zones["sources"].append(
                        {
                            "id": doc["id"],
                            "name": doc["name"],
                            "rel_path": doc["rel_path"],
                            "node_type": "file",
                            "zone": doc["zone"],
                            "file_ext": doc["file_ext"],
                            "size_bytes": doc["size_bytes"],
                            "page_count": doc["page_count"],
                            "token_count": doc["token_count"],
                            "index_status": doc["index_status"],
                            "scanned_pages": doc["scanned_pages"],
                            "error_message": doc["error_message"],
                            "selected_in_scope": doc["selected_in_scope"],
                            "updated_at": doc["updated_at"],
                        }
                    )

    settings = container.workspace.get_settings_raw()
    limit = int(settings["grounding_defaults"].get("zero_loss_token_limit", 48000))
    scope = db.get_scope_summary(zero_loss_token_limit=limit)
    emb_status = build_embedding_status(db, container.gateway)

    return ok(
        {
            "notebook_id": notebook_id,
            "zones": zones,
            "scope_summary": {
                "selected_count": scope["selected_count"],
                "total_tokens": scope["total_tokens"],
                "recommended_mode": scope["recommended_mode"],
            },
            "embedding_status": emb_status,
        },
        request_id=get_request_id(request),
    )


@router.post("/embeddings/sync")
async def sync_embeddings(
    notebook_id: str,
    request: Request,
    payload: SyncEmbeddingsRequest | None = Body(default=None),
    container: AppContainer = Depends(get_container),
):
    _, _, db = container.workspace.get_notebook_db(notebook_id)
    req_body = payload or SyncEmbeddingsRequest()
    embed_override = getattr(request.app.state, "embed_override", None)
    summary = await sync_notebook_embeddings(
        db=db,
        gateway=container.gateway,
        notebook_id=notebook_id,
        document_ids=req_body.source_ids,
        force=req_body.force,
        pricing_overrides=container.workspace.get_pricing_overrides(),
        job_bus=container.job_bus,
        embed_override=embed_override,
        require_configured=True,
    )
    container.workspace.touch_notebook(notebook_id)
    return ok(summary, request_id=get_request_id(request))


@router.patch("/scope")
def update_scope(
    notebook_id: str,
    payload: UpdateScopeRequest,
    request: Request,
    container: AppContainer = Depends(get_container),
):
    _, _, db = container.workspace.get_notebook_db(notebook_id)
    settings = container.workspace.get_settings_raw()
    limit = int(settings["grounding_defaults"].get("zero_loss_token_limit", 48000))
    scope = db.set_scope(payload.source_ids, zero_loss_token_limit=limit)
    return ok(
        {
            "selected_source_ids": scope["selected_source_ids"],
            "total_tokens": scope["total_tokens"],
            "recommended_mode": scope["recommended_mode"],
        },
        request_id=get_request_id(request),
    )


# ----------------------------------------------------------------------
# Source Import, Upload, Reindex, Preview, Raw
# ----------------------------------------------------------------------
def _prepare_native_import_sync(
    src_path: Path,
    nb_root: Path,
    target_dir_abs: Path,
    copy_into_notebook: bool,
) -> tuple[Path, str, str, bool, int, int]:
    """Stream-hash and copy (if needed) an imported file off the asyncio event loop."""
    digest = sha256_file(src_path)
    if copy_into_notebook:
        dest_path, is_dup = _pick_non_colliding_path(target_dir_abs, src_path.name, digest)
        rel_posix = dest_path.relative_to(nb_root).as_posix()
        if not dest_path.exists():
            atomic_copy_stream(src_path, dest_path)
    else:
        if not src_path.is_relative_to(nb_root):
            dest_path, is_dup = _pick_non_colliding_path(target_dir_abs, src_path.name, digest)
            rel_posix = dest_path.relative_to(nb_root).as_posix()
            if not dest_path.exists():
                atomic_copy_stream(src_path, dest_path)
        else:
            dest_path = src_path
            rel_posix = dest_path.relative_to(nb_root).as_posix()
            is_dup = False
    stat = dest_path.stat()
    return dest_path, rel_posix, digest, is_dup, int(stat.st_size), int(stat.st_mtime_ns)


@router.post("/sources/import")
async def import_sources(
    notebook_id: str,
    payload: ImportSourcesRequest,
    request: Request,
    container: AppContainer = Depends(get_container),
):
    _, nb_root, db = container.workspace.get_notebook_db(notebook_id)
    if not payload.file_paths:
        raise AppError(ErrorCode.VALIDATION_ERROR, "导入文件列表不能为空", status_code=400)

    target_rel = normalize_rel_path(payload.target_dir or "sources")
    zone = infer_zone(target_rel, allow_root_as_sources=False)
    target_dir_abs = resolve_safe_path(nb_root, target_rel)
    target_dir_abs.mkdir(parents=True, exist_ok=True)

    imported: list[dict[str, Any]] = []
    skipped: list[dict[str, Any]] = []
    to_index: list[tuple[str, str]] = []

    for raw_fp in payload.file_paths:
        src_path = Path(raw_fp).expanduser().resolve()
        if not src_path.exists() or not src_path.is_file():
            raise AppError(
                ErrorCode.SOURCE_NOT_FOUND,
                f"待导入的源文件不存在: {raw_fp}",
                status_code=404,
                details={"file_path": raw_fp},
            )
        ext = validate_supported_extension(src_path.name)
        dest_path, rel_posix, digest, is_dup, size_bytes, mtime_ns = await asyncio.to_thread(
            _prepare_native_import_sync,
            src_path,
            nb_root,
            target_dir_abs,
            payload.copy_into_notebook,
        )
        if is_dup and db.get_document_by_rel_path(rel_posix) is not None:
            skipped.append({"file_path": raw_fp, "rel_path": rel_posix, "reason": "duplicate"})
            continue

        doc = db.upsert_document_placeholder(
            doc_id=generate_id("doc"),
            rel_path=rel_posix,
            zone=zone,
            name=dest_path.name,
            file_ext=ext,
            sha256=digest,
            size_bytes=size_bytes,
            mtime_ns=mtime_ns,
            index_status="indexing",
            selected_in_scope=1,
        )
        imported.append(
            {
                "document_id": doc["id"],
                "rel_path": doc["rel_path"],
                "index_status": "indexing",
            }
        )
        to_index.append((doc["id"], doc["rel_path"]))

    job = container.job_bus.create_job(
        notebook_id, "import_index", message=f"准备索引 {len(to_index)} 份文件"
    )
    if to_index:
        embed_override = getattr(request.app.state, "embed_override", None)
        is_test_mode = bool(container.config.test_mode)
        render_override = getattr(request.app.state, "pptx_render_override", None)
        _pin_bg_task(
            container,
            run_batch_index_job(
                job_id=job.job_id,
                notebook_id=notebook_id,
                notebook_root=nb_root,
                db=db,
                job_bus=container.job_bus,
                items=to_index,
                gateway=container.gateway,
                pricing_overrides=container.workspace.get_pricing_overrides(),
                embed_override=embed_override,
                allow_pptx_prerender=not is_test_mode,
                pptx_render_override=render_override,
            ),
        )
    else:
        container.job_bus.update_job(
            job.job_id, status="completed", progress=1.0, message="无可索引的新文件", result={"succeeded": [], "failed": []}
        )

    container.workspace.touch_notebook(notebook_id)
    return ok(
        {
            "job_id": job.job_id,
            "imported": imported,
            "skipped": skipped,
        },
        request_id=get_request_id(request),
    )


@router.post("/sources/upload")
async def upload_sources(
    notebook_id: str,
    request: Request,
    files: list[UploadFile] = File(...),
    target_dir: str = Form(default="sources"),
    container: AppContainer = Depends(get_container),
):
    _, nb_root, db = container.workspace.get_notebook_db(notebook_id)
    if not files:
        raise AppError(ErrorCode.VALIDATION_ERROR, "上传文件列表不能为空", status_code=400)

    target_rel = normalize_rel_path(target_dir or "sources")
    zone = infer_zone(target_rel, allow_root_as_sources=False)
    target_dir_abs = resolve_safe_path(nb_root, target_rel)
    target_dir_abs.mkdir(parents=True, exist_ok=True)

    imported: list[dict[str, Any]] = []
    skipped: list[dict[str, Any]] = []
    to_index: list[tuple[str, str]] = []

    for upload in files:
        safe_name = Path(upload.filename or "untitled").name
        ext = validate_supported_extension(safe_name)
        tmp_upload_path = target_dir_abs / f".upload.tmp.{uuid.uuid4().hex}"
        try:
            digest, _size_written = await atomic_write_upload(upload, tmp_upload_path)
            dest_path, is_dup = await asyncio.to_thread(
                _pick_non_colliding_path, target_dir_abs, safe_name, digest
            )
            rel_posix = dest_path.relative_to(nb_root).as_posix()
            if is_dup and db.get_document_by_rel_path(rel_posix) is not None:
                skipped.append({"filename": safe_name, "rel_path": rel_posix, "reason": "duplicate"})
                continue

            if not dest_path.exists():
                os_replace_with_retry(tmp_upload_path, dest_path)
        finally:
            tmp_upload_path.unlink(missing_ok=True)
            await upload.close()

        stat = dest_path.stat()
        doc = db.upsert_document_placeholder(
            doc_id=generate_id("doc"),
            rel_path=rel_posix,
            zone=zone,
            name=dest_path.name,
            file_ext=ext,
            sha256=digest,
            size_bytes=stat.st_size,
            mtime_ns=stat.st_mtime_ns,
            index_status="indexing",
            selected_in_scope=1,
        )
        imported.append(
            {
                "document_id": doc["id"],
                "rel_path": doc["rel_path"],
                "index_status": "indexing",
            }
        )
        to_index.append((doc["id"], doc["rel_path"]))

    job = container.job_bus.create_job(
        notebook_id, "upload_index", message=f"准备索引 {len(to_index)} 份上传文件"
    )
    if to_index:
        embed_override = getattr(request.app.state, "embed_override", None)
        is_test_mode = bool(container.config.test_mode)
        render_override = getattr(request.app.state, "pptx_render_override", None)
        _pin_bg_task(
            container,
            run_batch_index_job(
                job_id=job.job_id,
                notebook_id=notebook_id,
                notebook_root=nb_root,
                db=db,
                job_bus=container.job_bus,
                items=to_index,
                gateway=container.gateway,
                pricing_overrides=container.workspace.get_pricing_overrides(),
                embed_override=embed_override,
                allow_pptx_prerender=not is_test_mode,
                pptx_render_override=render_override,
            ),
        )
    else:
        container.job_bus.update_job(
            job.job_id, status="completed", progress=1.0, message="无新上传文件需要索引", result={"succeeded": [], "failed": []}
        )

    container.workspace.touch_notebook(notebook_id)
    return ok(
        {
            "job_id": job.job_id,
            "imported": imported,
            "skipped": skipped,
        },
        request_id=get_request_id(request),
    )


@router.post("/sources/{document_id}/reindex")
async def reindex_source(
    notebook_id: str,
    document_id: str,
    payload: ReindexRequest,
    request: Request,
    container: AppContainer = Depends(get_container),
):
    _, nb_root, db = container.workspace.get_notebook_db(notebook_id)
    doc = db.get_document(document_id)
    if doc is None:
        raise AppError(
            ErrorCode.SOURCE_NOT_FOUND,
            f"未找到文档: {document_id}",
            status_code=404,
            details={"document_id": document_id},
        )

    need_full_reindex = True
    if payload.enable_vision and doc.get("index_status") in ("ready", "needs_vision"):
        try:
            abs_doc_path = resolve_safe_path(nb_root, doc["rel_path"])
            if (
                abs_doc_path.exists()
                and abs_doc_path.is_file()
                and int(doc.get("page_count") or 0) > 0
                and sha256_file(abs_doc_path) == doc.get("sha256")
            ):
                # Preserve existing electronic & previously transcribed vision_desc units
                need_full_reindex = False
        except AppError:
            need_full_reindex = True

    is_pptx_doc = str(doc.get("file_ext") or "").lower() == ".pptx"
    if need_full_reindex:
        if is_pptx_doc:
            cleanup_pptx_render_cache(nb_root, document_id)
        is_test_mode = bool(container.config.test_mode)
        render_override = getattr(request.app.state, "pptx_render_override", None)
        updated = await asyncio.to_thread(
            index_single_document,
            db=db,
            notebook_id=notebook_id,
            notebook_root=nb_root,
            document_id=document_id,
            rel_path=doc["rel_path"],
            job_bus=None if payload.enable_vision else container.job_bus,
            allow_pptx_prerender=not is_test_mode,
            pptx_render_override=render_override,
        )
    else:
        updated = doc

    settings = container.workspace.get_settings_raw()
    threshold = int(settings["grounding_defaults"].get("vision_confirm_page_threshold", 5))
    vision_dpi = int(settings["grounding_defaults"].get("vision_render_dpi", 150))
    scanned_pages = updated.get("scanned_pages") or []

    # PPTX reindex/re-render (or explicit skip_vision_confirm) succeeds directly without blocking on 409
    if (
        not payload.enable_vision
        and not payload.skip_vision_confirm
        and not is_pptx_doc
        and len(scanned_pages) > threshold
    ):
        raise AppError(
            ErrorCode.VISION_CONFIRMATION_REQUIRED,
            f"检测到 {len(scanned_pages)} 页扫描/图示页（超过阈值 {threshold}），请确认后启用视觉识别",
            status_code=409,
            details={
                "document_id": document_id,
                "scanned_pages": scanned_pages,
                "threshold": threshold,
            },
        )

    vision_processed_pages: list[int] = []
    vision_cache_hits = 0
    vision_api_calls = 0

    if payload.enable_vision:
        target_pages = list(payload.vision_pages) if payload.vision_pages else list(scanned_pages)
        vision_override = getattr(request.app.state, "vision_override", None)
        pricing_overrides = container.workspace.get_pricing_overrides()
        vision_res = await run_vision_fallback(
            db=db,
            gateway=container.gateway,
            notebook_id=notebook_id,
            notebook_root=nb_root,
            document_id=document_id,
            target_pages=target_pages,
            dpi=vision_dpi,
            job_bus=container.job_bus,
            pricing_overrides=pricing_overrides,
            vision_override=vision_override,
        )
        updated = vision_res.document
        scanned_pages = updated.get("scanned_pages") or []
        vision_processed_pages = vision_res.processed_pages
        vision_cache_hits = vision_res.cache_hits
        vision_api_calls = vision_res.api_calls

    container.workspace.touch_notebook(notebook_id)
    return ok(
        {
            "document_id": updated["id"],
            "rel_path": updated["rel_path"],
            "index_status": updated["index_status"],
            "page_count": updated["page_count"],
            "token_count": updated["token_count"],
            "scanned_pages": scanned_pages,
            "vision_processed_pages": vision_processed_pages,
            "vision_cache_hits": vision_cache_hits,
            "vision_api_calls": vision_api_calls,
        },
        request_id=get_request_id(request),
    )


@router.get("/sources/{document_id}/preview")
async def preview_source(
    notebook_id: str,
    document_id: str,
    request: Request,
    units_mode: Literal["full", "page_summary", "none"] = Query(default="full"),
    container: AppContainer = Depends(get_container),
):
    _, nb_root, db = container.workspace.get_notebook_db(notebook_id)
    doc = db.get_document(document_id)
    if doc is None:
        raise AppError(
            ErrorCode.SOURCE_NOT_FOUND,
            f"未找到文档: {document_id}",
            status_code=404,
            details={"document_id": document_id},
        )

    if units_mode == "none":
        units: list[dict[str, Any]] = []
    elif units_mode == "page_summary":
        units = db.list_page_summary_units(document_id)
    else:
        units = db.list_units(document_id)
    formatted_units = [
        {
            "unit_id": u["id"],
            "anchor_code": format_scoped_anchor(1, u["anchor_code"]),
            "unit_type": u["unit_type"],
            "page_no": u["page_no"],
            "heading_path": u["heading_path"],
            "bbox": u["bbox"],
            "content": u["content"],
        }
        for u in units
    ]

    tree_nodes = db.list_tree_nodes(document_id)
    toc_nodes = [
        {
            "id": n["id"],
            "parent_id": n["parent_id"],
            "title": n["title"],
            "level": n["level"],
            "page_start": n["page_start"],
            "page_end": n["page_end"],
            "summary": n["summary"],
        }
        for n in tree_nodes
    ]

    abs_doc_path: Path | None = None
    try:
        cand = resolve_safe_path(nb_root, doc["rel_path"])
        if cand.exists() and cand.is_file():
            abs_doc_path = cand
    except AppError:
        abs_doc_path = None

    media_images: list[dict[str, Any]] = []
    rendered_pdf_url: str | None = None
    render_engine: str | None = None
    render_missing_engine = False

    if str(doc.get("file_ext") or "").lower() == ".pptx":
        raw_media = await asyncio.to_thread(
            load_pptx_media_manifest,
            nb_root,
            document_id,
            pptx_path=abs_doc_path,
        )
        for item in raw_media:
            fname = item["filename"]
            media_images.append(
                {
                    "page_no": item["page_no"],
                    "filename": fname,
                    "media_url": f"/api/v1/notebooks/{notebook_id}/sources/{document_id}/media/{fname}",
                    "width": item["width"],
                    "height": item["height"],
                }
            )

        render_override = getattr(request.app.state, "pptx_render_override", None)
        if abs_doc_path is not None:
            if render_override is not None:
                render_res: PptxRenderResult = await asyncio.to_thread(
                    render_override,
                    nb_root,
                    document_id,
                    abs_doc_path,
                    doc.get("sha256"),
                )
            else:
                render_res = await asyncio.to_thread(
                    ensure_pptx_rendered_pdf,
                    nb_root,
                    document_id,
                    abs_doc_path,
                    sha256=doc.get("sha256") or None,
                    allow_native=not container.config.test_mode,
                )
            render_engine = render_res.engine
            render_missing_engine = bool(render_res.missing_engine)
            if render_res.pdf_path is not None and render_res.pdf_path.is_file():
                pdf_ver = int(render_res.pdf_path.stat().st_mtime_ns)
                rendered_pdf_url = (
                    f"/api/v1/notebooks/{notebook_id}/sources/{document_id}/rendered-pdf?v={pdf_ver}"
                )
        else:
            render_engine = "fallback"

    raw_ver = (doc.get("sha256") or "")[:12] or str(doc.get("mtime_ns") or "")
    raw_url = f"/api/v1/notebooks/{notebook_id}/sources/{document_id}/raw"
    if raw_ver:
        raw_url = f"{raw_url}?v={raw_ver}"

    return ok(
        {
            "document_id": doc["id"],
            "name": doc["name"],
            "file_ext": doc["file_ext"],
            "raw_url": raw_url,
            "abs_path": str(abs_doc_path) if abs_doc_path is not None else None,
            "rendered_pdf_url": rendered_pdf_url,
            "render_engine": render_engine,
            "render_missing_engine": render_missing_engine,
            "page_count": doc["page_count"],
            "scanned_pages": doc["scanned_pages"],
            "units": formatted_units,
            "toc_nodes": toc_nodes,
            "media_images": media_images,
        },
        request_id=get_request_id(request),
    )


@router.get("/sources/{document_id}/rendered-pdf")
async def get_rendered_pptx_pdf(
    notebook_id: str,
    document_id: str,
    request: Request,
    container: AppContainer = Depends(get_container),
):
    _, nb_root, db = container.workspace.get_notebook_db(notebook_id)
    doc = db.get_document(document_id)
    if doc is None:
        raise AppError(
            ErrorCode.SOURCE_NOT_FOUND,
            f"未找到文档: {document_id}",
            status_code=404,
            details={"document_id": document_id},
        )
    if str(doc.get("file_ext") or "").lower() != ".pptx":
        raise AppError(
            ErrorCode.SOURCE_NOT_FOUND,
            "该文档类型不支持高保真幻灯片 PDF 渲染",
            status_code=404,
            details={"document_id": document_id, "file_ext": doc.get("file_ext")},
        )

    render_dir = get_pptx_render_dir(nb_root, document_id).resolve()
    expected_sha = doc.get("sha256") or None
    cached = await asyncio.to_thread(
        get_cached_pptx_pdf, nb_root, document_id, expected_sha256=expected_sha
    )
    pdf_path = cached.pdf_path if cached is not None else None

    if pdf_path is None:
        abs_pptx = resolve_safe_path(nb_root, doc["rel_path"])
        render_override = getattr(request.app.state, "pptx_render_override", None)
        if render_override is not None:
            res = await asyncio.to_thread(
                render_override,
                nb_root,
                document_id,
                abs_pptx,
                expected_sha,
            )
        else:
            res = await asyncio.to_thread(
                ensure_pptx_rendered_pdf,
                nb_root,
                document_id,
                abs_pptx,
                sha256=expected_sha,
                allow_native=not container.config.test_mode,
            )
        pdf_path = res.pdf_path

    if pdf_path is None:
        raise AppError(
            ErrorCode.SOURCE_NOT_FOUND,
            "当前机器未生成该 PPT 的高保真渲染缓存，请使用结构化图文视图",
            status_code=404,
            details={"document_id": document_id},
        )

    resolved_pdf = pdf_path.resolve()
    try:
        resolved_pdf.relative_to(render_dir)
        resolved_pdf.relative_to(nb_root.resolve())
    except ValueError as exc:
        raise AppError(
            ErrorCode.PATH_TRAVERSAL_DENIED,
            "渲染缓存路径越界访问被拒绝",
            status_code=400,
            details={"document_id": document_id},
        ) from exc

    if not resolved_pdf.is_file():
        raise AppError(
            ErrorCode.SOURCE_NOT_FOUND,
            "高保真幻灯片渲染文件不存在",
            status_code=404,
            details={"document_id": document_id},
        )

    return FileResponse(
        path=resolved_pdf,
        media_type="application/pdf",
        filename=f"{Path(doc['name']).stem}.pdf",
        headers={"Cache-Control": "private, max-age=3600"},
    )


@router.get("/sources/{document_id}/media/{filename:path}")
def get_source_media(
    notebook_id: str,
    document_id: str,
    filename: str,
    container: AppContainer = Depends(get_container),
):
    _, nb_root, db = container.workspace.get_notebook_db(notebook_id)
    doc = db.get_document(document_id)
    if doc is None:
        raise AppError(
            ErrorCode.SOURCE_NOT_FOUND,
            f"未找到文档: {document_id}",
            status_code=404,
            details={"document_id": document_id},
        )

    if (
        "/" in filename
        or "\\" in filename
        or ".." in filename
        or Path(filename).name != filename
        or not _SAFE_MEDIA_FILENAME_RE.match(filename)
    ):
        raise AppError(
            ErrorCode.PATH_TRAVERSAL_DENIED,
            f"非法的媒体文件名路径: {filename}",
            status_code=400,
            details={"filename": filename, "document_id": document_id},
        )

    media_dir = get_pptx_media_dir(nb_root, document_id).resolve()
    abs_media = (media_dir / filename).resolve()
    try:
        abs_media.relative_to(media_dir)
        abs_media.relative_to(nb_root.resolve())
    except ValueError as exc:
        raise AppError(
            ErrorCode.PATH_TRAVERSAL_DENIED,
            f"媒体路径越界访问被拒绝: {filename}",
            status_code=400,
            details={"filename": filename},
        ) from exc

    if not abs_media.exists() or not abs_media.is_file():
        raise AppError(
            ErrorCode.SOURCE_NOT_FOUND,
            f"媒体图片不存在: {filename}",
            status_code=404,
            details={"document_id": document_id, "filename": filename},
        )

    return FileResponse(
        path=abs_media,
        media_type=_media_type_for_ext(abs_media.suffix),
        filename=filename,
        headers={"Cache-Control": "private, max-age=3600"},
    )


@router.get("/sources/{document_id}/raw")
def raw_source_stream(
    notebook_id: str,
    document_id: str,
    container: AppContainer = Depends(get_container),
):
    _, nb_root, db = container.workspace.get_notebook_db(notebook_id)
    doc = db.get_document(document_id)
    if doc is None:
        raise AppError(
            ErrorCode.SOURCE_NOT_FOUND,
            f"未找到文档: {document_id}",
            status_code=404,
            details={"document_id": document_id},
        )
    abs_path = resolve_safe_path(nb_root, doc["rel_path"])
    if not abs_path.exists() or not abs_path.is_file():
        raise AppError(
            ErrorCode.SOURCE_NOT_FOUND,
            f"原始文件缺失: {doc['rel_path']}",
            status_code=404,
            details={"document_id": document_id},
        )
    return FileResponse(
        path=abs_path,
        media_type=_media_type_for_ext(doc["file_ext"]),
        filename=doc["name"],
    )


# ----------------------------------------------------------------------
# Markdown Notes CRUD
# ----------------------------------------------------------------------
@router.get("/notes/{document_id}")
def get_note(
    notebook_id: str,
    document_id: str,
    request: Request,
    container: AppContainer = Depends(get_container),
):
    _, nb_root, db = container.workspace.get_notebook_db(notebook_id)
    doc = _require_markdown_note(db.get_document(document_id), document_id)
    return ok(_build_note_response(nb_root, db, doc), request_id=get_request_id(request))


@router.post("/notes")
def create_note(
    notebook_id: str,
    payload: CreateNoteRequest,
    request: Request,
    container: AppContainer = Depends(get_container),
):
    _, nb_root, db = container.workspace.get_notebook_db(notebook_id)
    rel_norm = normalize_rel_path(payload.rel_path)
    if not rel_norm.lower().endswith(".md"):
        rel_norm = f"{rel_norm}.md"
    zone = infer_zone(rel_norm, allow_root_as_sources=False)
    if zone != "notes":
        raise AppError(
            ErrorCode.VALIDATION_ERROR,
            "新建笔记路径必须位于 notes/ 目录下",
            status_code=400,
            details={"rel_path": rel_norm},
        )

    abs_path = resolve_safe_path(nb_root, rel_norm)
    atomic_write_text(abs_path, payload.content)
    stat = abs_path.stat()
    doc = db.upsert_document_placeholder(
        doc_id=generate_id("doc"),
        rel_path=rel_norm,
        zone="notes",
        name=abs_path.name,
        file_ext=".md",
        sha256=sha256_file(abs_path),
        size_bytes=stat.st_size,
        mtime_ns=stat.st_mtime_ns,
        index_status="indexing",
        selected_in_scope=0,
    )
    index_single_document(
        db=db,
        notebook_id=notebook_id,
        notebook_root=nb_root,
        document_id=doc["id"],
        rel_path=rel_norm,
        job_bus=container.job_bus,
    )
    container.workspace.touch_notebook(notebook_id)
    updated_doc = db.get_document(doc["id"]) or doc
    return ok(_build_note_response(nb_root, db, updated_doc), request_id=get_request_id(request))


@router.put("/notes/{document_id}")
def update_note(
    notebook_id: str,
    document_id: str,
    payload: UpdateNoteRequest,
    request: Request,
    container: AppContainer = Depends(get_container),
):
    _, nb_root, db = container.workspace.get_notebook_db(notebook_id)
    doc = _require_markdown_note(db.get_document(document_id), document_id)
    abs_path = resolve_safe_path(nb_root, doc["rel_path"])
    if abs_path.exists() and payload.expected_mtime_ns is not None:
        current_mtime = abs_path.stat().st_mtime_ns
        # Tolerate up to 1024 ns for JS IEEE-754 float64 JSON round-trip rounding (~256 ns ULP at 1.8e18)
        if abs(current_mtime - payload.expected_mtime_ns) > 1024:
            raise AppError(
                ErrorCode.VALIDATION_ERROR,
                "笔记已被外部程序修改，存在写入冲突，请刷新后重试或覆盖保存",
                status_code=409,
                details={
                    "reason": "note_mtime_conflict",
                    "expected_mtime_ns": payload.expected_mtime_ns,
                    "current_mtime_ns": current_mtime,
                },
            )

    atomic_write_text(abs_path, payload.content)
    index_single_document(
        db=db,
        notebook_id=notebook_id,
        notebook_root=nb_root,
        document_id=document_id,
        rel_path=doc["rel_path"],
        job_bus=container.job_bus,
    )
    container.workspace.touch_notebook(notebook_id)
    updated_doc = db.get_document(document_id) or doc
    return ok(_build_note_response(nb_root, db, updated_doc), request_id=get_request_id(request))


_IMAGE_ATTACHMENT_EXTS = {".png", ".jpg", ".jpeg", ".webp", ".gif", ".bmp", ".svg"}
_NOTE_ATTACHMENT_FOLDER_NAME = "附件"
_WIN_RESERVED_STEMS = {
    "con", "prn", "aux", "nul",
    *(f"com{i}" for i in range(1, 10)),
    *(f"lpt{i}" for i in range(1, 10)),
}


def _sanitize_attachment_filename(raw_name: str, content_type: str | None = None) -> str:
    base = Path(raw_name or "attachment").name.strip()
    stem = re.sub(r'[<>:"/\\|?*\x00-\x1f]+', "_", Path(base).stem).strip(" ._")
    raw_ext = Path(base).suffix.lower()
    ext_clean = re.sub(r"[^a-z0-9.]+", "", raw_ext)[:16].rstrip(".")
    ext = ext_clean if ext_clean.startswith(".") and len(ext_clean) > 1 else ""
    if not ext and content_type:
        guessed = mimetypes.guess_extension(content_type.split(";", 1)[0].strip())
        if guessed == ".jpe":
            guessed = ".jpg"
        ext = guessed or ""
    if not stem or stem.lower() in {"image", "blob", "clipboard", "paste"} or stem.lower() in _WIN_RESERVED_STEMS:
        stem = f"paste_{uuid.uuid4().hex[:8]}"
    return f"{stem}{ext}"


@router.post("/notes/{document_id}/attachments")
async def upload_note_attachment(
    notebook_id: str,
    document_id: str,
    request: Request,
    file: UploadFile = File(...),
    container: AppContainer = Depends(get_container),
):
    """Save a pasted image or file into `<note_dir>/附件/` (auto-creating if missing)."""
    _, nb_root, db = container.workspace.get_notebook_db(notebook_id)
    doc = db.get_document(document_id)
    if doc is None or doc.get("zone") != "notes":
        raise AppError(
            ErrorCode.SOURCE_NOT_FOUND,
            f"未找到笔记: {document_id}",
            status_code=404,
            details={"document_id": document_id},
        )

    note_abs = resolve_safe_path(nb_root, doc["rel_path"])
    note_dir = note_abs.parent
    attach_dir = note_dir / _NOTE_ATTACHMENT_FOLDER_NAME
    attach_dir.mkdir(parents=True, exist_ok=True)

    safe_name = _sanitize_attachment_filename(file.filename or "", file.content_type)
    tmp_dir = nb_root / ".notebook" / "cache" / "upload_tmp"
    tmp_dir.mkdir(parents=True, exist_ok=True)
    tmp_file = tmp_dir / f"{uuid.uuid4().hex}_{safe_name}"

    try:
        incoming_sha, size_bytes = await atomic_write_upload(file, tmp_file)
        dest_abs, is_dup = _pick_non_colliding_path(attach_dir, safe_name, incoming_sha)
        if not is_dup:
            os_replace_with_retry(tmp_file, dest_abs)
        else:
            tmp_file.unlink(missing_ok=True)
    finally:
        if tmp_file.exists():
            try:
                tmp_file.unlink()
            except OSError:
                pass
        await file.close()

    nb_resolved = nb_root.resolve()
    rel_posix = dest_abs.resolve().relative_to(nb_resolved).as_posix()
    md_rel_posix = dest_abs.resolve().relative_to(note_dir.resolve()).as_posix()
    ext = dest_abs.suffix.lower()
    is_image = ext in _IMAGE_ATTACHMENT_EXTS
    asset_url = f"/api/v1/notebooks/{notebook_id}/notes/assets/{quote(rel_posix, safe='/')}"
    container.workspace.touch_notebook(notebook_id)

    return ok(
        {
            "filename": dest_abs.name,
            "rel_path": rel_posix,
            "markdown_rel_path": md_rel_posix,
            "is_image": is_image,
            "size_bytes": size_bytes,
            "asset_url": asset_url,
        },
        request_id=get_request_id(request),
    )


@router.get("/notes/assets/{rel_path:path}")
def get_note_asset(
    notebook_id: str,
    rel_path: str,
    container: AppContainer = Depends(get_container),
):
    """Stream an image or file stored inside the notebook's notes/ tree safely."""
    _, nb_root, _ = container.workspace.get_notebook_db(notebook_id)
    rel_norm = normalize_rel_path(rel_path)
    zone = infer_zone(rel_norm, allow_root_as_sources=False)
    if zone != "notes":
        raise AppError(
            ErrorCode.PATH_TRAVERSAL_DENIED,
            "仅允许读取 notes/ 目录内的笔记附件资源",
            status_code=400,
            details={"rel_path": rel_norm},
        )
    abs_path = resolve_safe_path(nb_root, rel_norm)
    if not abs_path.exists() or not abs_path.is_file():
        raise AppError(
            ErrorCode.SOURCE_NOT_FOUND,
            f"笔记附件不存在: {rel_norm}",
            status_code=404,
            details={"rel_path": rel_norm},
        )
    return FileResponse(
        path=abs_path,
        media_type=_media_type_for_ext(abs_path.suffix),
        filename=abs_path.name,
        headers={"Cache-Control": "private, max-age=3600"},
    )


@router.post("/notes/{document_id}/export-pdf")
async def export_note_to_pdf(
    notebook_id: str,
    document_id: str,
    request: Request,
    payload: ExportNotePdfRequest = Body(default_factory=ExportNotePdfRequest),
    container: AppContainer = Depends(get_container),
):
    """Export a Markdown note (including pasted images in 附件/) to a PDF saved in the same notes/ folder."""
    _, nb_root, db = container.workspace.get_notebook_db(notebook_id)
    doc = _require_markdown_note(db.get_document(document_id), document_id)

    note_abs = resolve_safe_path(nb_root, doc["rel_path"])
    if payload.content is not None:
        md_text = payload.content
    elif note_abs.is_file():
        md_text = read_markdown_text_safe(note_abs)
    else:
        raise AppError(
            ErrorCode.SOURCE_NOT_FOUND,
            f"笔记文件缺失: {doc['rel_path']}",
            status_code=404,
        )

    target_pdf_abs = note_abs.with_suffix(".pdf")
    page_count = await asyncio.to_thread(
        compile_note_markdown_to_pdf,
        md_text=md_text,
        note_dir=note_abs.parent,
        notebook_root=nb_root,
        target_pdf_path=target_pdf_abs,
    )

    rel_pdf = target_pdf_abs.resolve().relative_to(nb_root.resolve()).as_posix()
    stat = target_pdf_abs.stat()
    existing_pdf = db.get_document_by_rel_path(rel_pdf)
    pdf_doc_id = existing_pdf["id"] if existing_pdf is not None else generate_id("doc")
    pdf_doc = db.upsert_document_placeholder(
        doc_id=pdf_doc_id,
        rel_path=rel_pdf,
        zone="notes",
        name=target_pdf_abs.name,
        file_ext=".pdf",
        sha256=sha256_file(target_pdf_abs),
        size_bytes=stat.st_size,
        mtime_ns=stat.st_mtime_ns,
        index_status="indexing",
        selected_in_scope=0,
    )
    try:
        pdf_doc = await asyncio.to_thread(
            index_single_document,
            db=db,
            notebook_id=notebook_id,
            notebook_root=nb_root,
            document_id=pdf_doc["id"],
            rel_path=rel_pdf,
            job_bus=container.job_bus,
        )
    except Exception:
        pdf_doc = db.get_document(pdf_doc["id"]) or pdf_doc

    container.workspace.touch_notebook(notebook_id)
    return ok(
        {
            "document_id": pdf_doc["id"],
            "name": target_pdf_abs.name,
            "rel_path": rel_pdf,
            "abs_path": str(target_pdf_abs.resolve()),
            "page_count": max(page_count, int(pdf_doc.get("page_count") or 0)),
            "size_bytes": stat.st_size,
        },
        request_id=get_request_id(request),
    )


@router.get("/nodes/path")
def resolve_node_abs_path(
    notebook_id: str,
    request: Request,
    rel_path: str = Query(..., min_length=1),
    container: AppContainer = Depends(get_container),
):
    """Return the validated absolute OS path for a tree node (used by Reveal in Explorer)."""
    _, nb_root, _ = container.workspace.get_notebook_db(notebook_id)
    rel_norm = normalize_rel_path(rel_path)
    abs_path = resolve_safe_path(nb_root, rel_norm)
    if not abs_path.exists():
        raise AppError(
            ErrorCode.SOURCE_NOT_FOUND,
            f"目标文件或目录不存在: {rel_norm}",
            status_code=404,
            details={"rel_path": rel_norm},
        )
    return ok(
        {
            "rel_path": rel_norm,
            "abs_path": str(abs_path.resolve()),
            "is_dir": abs_path.is_dir(),
        },
        request_id=get_request_id(request),
    )


# ----------------------------------------------------------------------
# Folders & Tree Node Rename / Delete
# ----------------------------------------------------------------------
@router.post("/folders")
def create_folder(
    notebook_id: str,
    payload: CreateFolderRequest,
    request: Request,
    container: AppContainer = Depends(get_container),
):
    _, nb_root, _ = container.workspace.get_notebook_db(notebook_id)
    rel_norm = normalize_rel_path(payload.rel_path)
    infer_zone(rel_norm, allow_root_as_sources=False)
    abs_dir = resolve_safe_path(nb_root, rel_norm)
    abs_dir.mkdir(parents=True, exist_ok=True)
    container.workspace.touch_notebook(notebook_id)
    return ok(
        {
            "id": f"dir_{rel_norm.replace('/', '_')}",
            "name": abs_dir.name,
            "rel_path": rel_norm,
            "node_type": "folder",
        },
        request_id=get_request_id(request),
    )


@router.patch("/nodes/rename")
def rename_node(
    notebook_id: str,
    payload: RenameNodeRequest,
    request: Request,
    container: AppContainer = Depends(get_container),
):
    entry, nb_root, db = container.workspace.get_notebook_db(notebook_id)
    old_norm = normalize_rel_path(payload.old_rel_path)
    new_norm = normalize_rel_path(payload.new_rel_path)

    if old_norm in VALID_ZONES or new_norm in VALID_ZONES:
        raise AppError(
            ErrorCode.VALIDATION_ERROR,
            "禁止重命名根分区目录 (sources/notes/studio)",
            status_code=400,
        )

    is_mounted = entry.get("storage_mode") == "mounted"
    new_zone = infer_zone(new_norm, allow_root_as_sources=is_mounted)
    old_abs = resolve_safe_path(nb_root, old_norm)
    new_abs = resolve_safe_path(nb_root, new_norm)

    if not old_abs.exists():
        raise AppError(
            ErrorCode.SOURCE_NOT_FOUND,
            f"待重命名路径不存在: {old_norm}",
            status_code=404,
            details={"old_rel_path": old_norm},
        )
    if new_norm == old_norm:
        return ok({"old_rel_path": old_norm, "new_rel_path": new_norm}, request_id=get_request_id(request))
    same_prefix = (
        new_norm.lower().startswith(f"{old_norm.lower()}/")
        if os.name == "nt"
        else new_norm.startswith(f"{old_norm}/")
    )
    if same_prefix:
        raise AppError(
            ErrorCode.VALIDATION_ERROR,
            "不能将目录移动到其自身子目录下",
            status_code=400,
            details={"old_rel_path": old_norm, "new_rel_path": new_norm},
        )

    if old_abs.is_file():
        old_ext = old_abs.suffix.lower()
        new_ext = new_abs.suffix.lower()
        if old_ext in SUPPORTED_SOURCE_EXTS and new_ext != old_ext:
            raise AppError(
                ErrorCode.VALIDATION_ERROR,
                f"重命名文件时不能更改扩展名（保持 {old_ext}）",
                status_code=400,
                details={"old_ext": old_ext, "new_ext": new_ext},
            )

    is_case_only_rename = False
    if new_abs.exists():
        try:
            is_case_only_rename = old_abs.samefile(new_abs)
        except OSError:
            is_case_only_rename = False
        if not is_case_only_rename:
            raise AppError(
                ErrorCode.VALIDATION_ERROR,
                f"目标路径已存在: {new_norm}",
                status_code=409,
                details={"new_rel_path": new_norm},
            )

    new_abs.parent.mkdir(parents=True, exist_ok=True)
    try:
        if is_case_only_rename:
            tmp_rename = new_abs.parent / f".rename_tmp_{uuid.uuid4().hex}"
            shutil.move(str(old_abs), str(tmp_rename))
            try:
                shutil.move(str(tmp_rename), str(new_abs))
            except OSError:
                try:
                    shutil.move(str(tmp_rename), str(old_abs))
                except OSError:
                    pass
                raise
        else:
            shutil.move(str(old_abs), str(new_abs))
    except OSError as exc:
        raise AppError(
            ErrorCode.VALIDATION_ERROR,
            f"重命名失败（文件可能正在被占用）: {exc}",
            status_code=409,
            retryable=True,
            details={"old_rel_path": old_norm, "new_rel_path": new_norm},
        ) from exc
    db.rename_paths(old_norm, new_norm, new_zone=new_zone)
    container.workspace.touch_notebook(notebook_id)
    container.job_bus.publish(
        notebook_id,
        "index_completed",
        {"action": "rename", "old_rel_path": old_norm, "new_rel_path": new_norm},
    )

    return ok(
        {
            "old_rel_path": old_norm,
            "new_rel_path": new_norm,
        },
        request_id=get_request_id(request),
    )


@router.delete("/nodes")
def delete_node(
    notebook_id: str,
    request: Request,
    payload: DeleteNodeRequest = Body(...),
    container: AppContainer = Depends(get_container),
):
    _, nb_root, db = container.workspace.get_notebook_db(notebook_id)
    rel_norm = normalize_rel_path(payload.rel_path)
    if rel_norm in VALID_ZONES:
        raise AppError(
            ErrorCode.VALIDATION_ERROR,
            "禁止删除根分区目录 (sources/notes/studio)",
            status_code=400,
        )

    abs_target = resolve_safe_path(nb_root, rel_norm)
    if not abs_target.exists():
        raise AppError(
            ErrorCode.SOURCE_NOT_FOUND,
            f"目标文件或目录不存在: {rel_norm}",
            status_code=404,
            details={"rel_path": rel_norm},
        )

    candidate_shas = db.get_document_shas_by_prefix(rel_norm)
    safe_delete_path(abs_target, permanent=payload.permanent)
    removed_ids = db.delete_documents_by_prefix(rel_norm)
    for did in removed_ids:
        cleanup_pptx_media_cache(nb_root, did)
        cleanup_pptx_render_cache(nb_root, did)

    vision_cache_dir = (nb_root / ".notebook" / "cache" / "vision_pages").resolve()
    dot_nb_root = (nb_root / ".notebook").resolve()
    for sha in candidate_shas:
        for rel_img in db.cleanup_orphan_vision_cache(sha):
            rel_str = str(rel_img).strip()
            if not rel_str:
                continue
            cand_img = (
                (nb_root / rel_str).resolve()
                if "/" in rel_str or "\\" in rel_str
                else (vision_cache_dir / Path(rel_str).name).resolve()
            )
            if (
                cand_img.is_relative_to(dot_nb_root)
                and cand_img.is_relative_to(vision_cache_dir)
                and cand_img.is_file()
            ):
                try:
                    cand_img.unlink(missing_ok=True)
                except OSError:
                    pass

    container.workspace.touch_notebook(notebook_id)
    container.job_bus.publish(
        notebook_id,
        "index_completed",
        {"action": "delete", "rel_path": rel_norm, "removed_document_ids": removed_ids},
    )

    return ok(
        {
            "rel_path": rel_norm,
            "deleted": True,
            "removed_document_ids": removed_ids,
        },
        request_id=get_request_id(request),
    )
