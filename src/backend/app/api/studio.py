"""Studio artifacts & generation routes: reports, PPTX decks, cards, mindmaps, and note promotion."""

from __future__ import annotations

import asyncio
import json
from pathlib import Path
from typing import Any

from fastapi import APIRouter, Body, Depends, File, Form, Query, Request, UploadFile
from fastapi.responses import StreamingResponse
from pydantic import BaseModel, Field

from app.api.deps import AppContainer, get_container, get_request_id, require_auth
from app.core.envelope import AppError, ErrorCode, generate_id, ok
from app.core.security import infer_zone, normalize_rel_path, resolve_safe_path, sha256_file
from app.parsers.indexer import index_single_document
from app.storage.atomic_io import atomic_write_text, safe_delete_path
from app.studio.cards_pipeline import VALID_CARD_MODES, generate_cards_or_mindmap_stream
from app.studio.common import (
    register_studio_file_in_documents,
    render_artifact_as_obsidian_markdown,
    resolve_studio_source_ids,
    sanitize_slug,
    sse_frame,
)
from app.studio.deck_pipeline import (
    export_deck_artifact_to_pptx,
    generate_deck_stream,
    regenerate_deck_slide,
    save_edited_deck,
)
from app.studio.report_pipeline import (
    export_report_artifact,
    generate_report_outline,
    generate_report_stream,
)
from app.studio.templates import (
    MAX_TEMPLATE_SIZE_BYTES,
    delete_template,
    import_template_from_path,
    list_templates,
    save_template_from_file,
)

VALID_ARTIFACT_TYPES = {"report", "deck", "cards", "mindmap"}

router = APIRouter(
    prefix="/api/v1/notebooks/{notebook_id}/studio",
    tags=["studio"],
    dependencies=[Depends(require_auth)],
)


# ----------------------------------------------------------------------
# Request Schemas
# ----------------------------------------------------------------------
class PromoteToNoteRequest(BaseModel):
    title: str | None = None
    target_dir: str = "notes"


class ReportOutlineRequest(BaseModel):
    title: str = "深度综合评估报告"
    instruction: str = ""
    source_ids: list[str] | None = None


class ReportGenerateRequest(BaseModel):
    title: str = "深度综合评估报告"
    source_ids: list[str] | None = None
    sections: list[dict[str, Any]] = Field(default_factory=list)
    strict_verify: bool = True


class ReportExportRequest(BaseModel):
    format: str = "docx"


class DeckGenerateRequest(BaseModel):
    title: str = "演示文稿汇报"
    audience: str = ""
    focus: str = ""
    slide_count: int = 10
    theme_preset: str = "clean-editorial"
    source_ids: list[str] | None = None


class RegenerateSlideRequest(BaseModel):
    slide_index: int = Field(ge=1)
    instruction: str = ""


class ExportPptxRequest(BaseModel):
    template_id: str | None = None
    template_path: str | None = None


class ImportTemplateRequest(BaseModel):
    file_path: str
    name: str | None = None


class CardsGenerateRequest(BaseModel):
    mode: str = "flashcard"
    title: str = ""
    focus: str = ""
    count: int | None = None
    question_types: list[str] | None = None
    source_ids: list[str] | None = None


# ----------------------------------------------------------------------
# Helpers
# ----------------------------------------------------------------------
def _load_artifact_or_404(db, artifact_id: str) -> dict[str, Any]:
    artifact = db.get_studio_artifact(artifact_id)
    if artifact is None:
        raise AppError(
            ErrorCode.SOURCE_NOT_FOUND,
            f"未找到 Studio 产物: {artifact_id}",
            status_code=404,
            details={"artifact_id": artifact_id},
        )
    return artifact


def _read_artifact_content(nb_root: Path, artifact: dict[str, Any]) -> tuple[Any, Path]:
    abs_path = resolve_safe_path(nb_root, artifact["rel_path"])
    if not abs_path.exists() or not abs_path.is_file():
        raise AppError(
            ErrorCode.SOURCE_NOT_FOUND,
            f"Studio 产物文件不存在: {artifact['rel_path']}",
            status_code=404,
            details={"artifact_id": artifact["id"], "rel_path": artifact["rel_path"]},
        )
    raw_text = abs_path.read_text(encoding="utf-8")
    if artifact["artifact_type"] == "report":
        return raw_text, abs_path
    try:
        return json.loads(raw_text), abs_path
    except Exception as exc:
        raise AppError(
            ErrorCode.STUDIO_GENERATION_FAILED,
            f"Studio 产物 JSON 文件损坏: {exc}",
            status_code=500,
            details={"artifact_id": artifact["id"]},
        ) from exc


def _sse_response(generator) -> StreamingResponse:
    return StreamingResponse(
        generator,
        media_type="text/event-stream; charset=utf-8",
        headers={
            "Cache-Control": "no-cache",
            "Connection": "keep-alive",
            "X-Accel-Buffering": "no",
        },
    )


# ----------------------------------------------------------------------
# Common Artifact Endpoints
# ----------------------------------------------------------------------
@router.get("/artifacts")
def list_studio_artifacts(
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


@router.get("/artifacts/{artifact_id}")
def get_studio_artifact(
    notebook_id: str,
    artifact_id: str,
    request: Request,
    container: AppContainer = Depends(get_container),
):
    _, nb_root, db = container.workspace.get_notebook_db(notebook_id)
    artifact = _load_artifact_or_404(db, artifact_id)
    content, abs_path = _read_artifact_content(nb_root, artifact)

    export_abs_path: str | None = None
    if artifact.get("export_rel_path"):
        cand = resolve_safe_path(nb_root, artifact["export_rel_path"])
        if cand.exists():
            export_abs_path = str(cand.resolve())

    return ok(
        {
            **artifact,
            "content": content,
            "abs_path": str(abs_path.resolve()),
            "export_abs_path": export_abs_path,
        },
        request_id=get_request_id(request),
    )


@router.delete("/artifacts/{artifact_id}")
def delete_studio_artifact(
    notebook_id: str,
    artifact_id: str,
    request: Request,
    permanent: bool = Query(default=False),
    container: AppContainer = Depends(get_container),
):
    _, nb_root, db = container.workspace.get_notebook_db(notebook_id)
    artifact = _load_artifact_or_404(db, artifact_id)

    for rel_key in ("rel_path", "export_rel_path"):
        rel = artifact.get(rel_key)
        if not rel:
            continue
        try:
            abs_target = resolve_safe_path(nb_root, rel)
            if abs_target.exists():
                safe_delete_path(abs_target, permanent=permanent)
        except AppError:
            pass
        db.delete_documents_by_prefix(rel)

    db.delete_studio_artifact(artifact_id)
    container.workspace.touch_notebook(notebook_id)
    return ok({"id": artifact_id, "deleted": True}, request_id=get_request_id(request))


@router.post("/artifacts/{artifact_id}/promote-to-note")
def promote_artifact_to_note(
    notebook_id: str,
    artifact_id: str,
    request: Request,
    payload: PromoteToNoteRequest | None = Body(default=None),
    container: AppContainer = Depends(get_container),
):
    _, nb_root, db = container.workspace.get_notebook_db(notebook_id)
    artifact = _load_artifact_or_404(db, artifact_id)
    content_payload, _ = _read_artifact_content(nb_root, artifact)

    req_body = payload or PromoteToNoteRequest()
    target_rel_dir = normalize_rel_path(req_body.target_dir or "notes")
    if infer_zone(target_rel_dir, allow_root_as_sources=False) != "notes":
        raise AppError(
            ErrorCode.VALIDATION_ERROR,
            "沉淀笔记的目标目录必须位于 notes/ 下",
            status_code=400,
            details={"target_dir": target_rel_dir},
        )

    note_title = (req_body.title or "").strip() or artifact["title"]
    safe_stem = sanitize_slug(note_title, fallback="studio_note")
    target_dir_abs = resolve_safe_path(nb_root, target_rel_dir)
    target_dir_abs.mkdir(parents=True, exist_ok=True)

    candidate = target_dir_abs / f"{safe_stem}.md"
    idx = 1
    while candidate.exists():
        candidate = target_dir_abs / f"{safe_stem}_{idx}.md"
        idx += 1

    md_text = render_artifact_as_obsidian_markdown(
        artifact,
        content_payload,
        note_title=note_title,
    )
    atomic_write_text(candidate, md_text)
    stat = candidate.stat()
    rel_posix = candidate.relative_to(nb_root.resolve()).as_posix()

    doc = db.upsert_document_placeholder(
        doc_id=generate_id("doc"),
        rel_path=rel_posix,
        zone="notes",
        name=candidate.name,
        file_ext=".md",
        sha256=sha256_file(candidate),
        size_bytes=stat.st_size,
        mtime_ns=stat.st_mtime_ns,
        index_status="indexing",
        selected_in_scope=1,
    )
    index_single_document(
        db=db,
        notebook_id=notebook_id,
        notebook_root=nb_root,
        document_id=doc["id"],
        rel_path=rel_posix,
        job_bus=container.job_bus,
    )
    container.workspace.touch_notebook(notebook_id)

    return ok(
        {
            "document_id": doc["id"],
            "rel_path": rel_posix,
            "title": note_title,
            "source_artifact_id": artifact_id,
        },
        request_id=get_request_id(request),
    )


# ----------------------------------------------------------------------
# 1. Deep Report Endpoints
# ----------------------------------------------------------------------
@router.post("/reports/outline")
async def create_report_outline(
    notebook_id: str,
    payload: ReportOutlineRequest,
    request: Request,
    container: AppContainer = Depends(get_container),
):
    _, _, db = container.workspace.get_notebook_db(notebook_id)
    settings = container.workspace.get_settings_raw()
    limit = int(settings["grounding_defaults"].get("zero_loss_token_limit", 48000))
    source_ids = resolve_studio_source_ids(db, payload.source_ids, zero_loss_limit=limit)

    studio_llm_override = getattr(request.app.state, "studio_llm_override", None)
    outline = await generate_report_outline(
        db=db,
        gateway=container.gateway,
        title=payload.title,
        instruction=payload.instruction,
        source_ids=source_ids,
        pricing_overrides=container.workspace.get_pricing_overrides(),
        studio_llm_override=studio_llm_override,
    )
    return ok(outline, request_id=get_request_id(request))


@router.post("/reports/generate/stream")
async def stream_generate_report(
    notebook_id: str,
    payload: ReportGenerateRequest,
    request: Request,
    container: AppContainer = Depends(get_container),
):
    _, nb_root, db = container.workspace.get_notebook_db(notebook_id)
    settings = container.workspace.get_settings_raw()
    limit = int(settings["grounding_defaults"].get("zero_loss_token_limit", 48000))
    source_ids = resolve_studio_source_ids(db, payload.source_ids, zero_loss_limit=limit)
    if not payload.sections:
        raise AppError(ErrorCode.VALIDATION_ERROR, "报告大纲 sections 不能为空", status_code=400)

    studio_stream_override = getattr(request.app.state, "studio_stream_override", None)
    critic_override = getattr(request.app.state, "critic_override", None)
    pricing_overrides = container.workspace.get_pricing_overrides()

    async def sse_gen():
        try:
            async for ev, data in generate_report_stream(
                db=db,
                notebook_root=nb_root,
                gateway=container.gateway,
                title=payload.title,
                source_ids=source_ids,
                sections=payload.sections,
                strict_verify=payload.strict_verify,
                zero_loss_token_limit=limit,
                pricing_overrides=pricing_overrides,
                studio_stream_override=studio_stream_override,
                critic_override=critic_override,
            ):
                if ev == "done":
                    container.workspace.touch_notebook(notebook_id)
                yield sse_frame(ev, data)
        except asyncio.CancelledError:
            raise
        except AppError as exc:
            yield sse_frame(
                "error",
                {"code": exc.code.value, "message": exc.message, "retryable": exc.retryable},
            )
        except Exception as exc:
            yield sse_frame(
                "error",
                {"code": ErrorCode.INTERNAL_ERROR.value, "message": f"生成中断: {exc}", "retryable": True},
            )

    return _sse_response(sse_gen())


@router.post("/reports/{artifact_id}/export")
async def export_report(
    notebook_id: str,
    artifact_id: str,
    payload: ReportExportRequest,
    request: Request,
    container: AppContainer = Depends(get_container),
):
    _, nb_root, db = container.workspace.get_notebook_db(notebook_id)
    artifact = _load_artifact_or_404(db, artifact_id)
    if artifact["artifact_type"] != "report":
        raise AppError(
            ErrorCode.VALIDATION_ERROR,
            "目标 Studio 产物不是深度报告类型",
            status_code=400,
        )

    export_rel_path, target_abs = await export_report_artifact(
        notebook_root=nb_root,
        artifact=artifact,
        fmt=payload.format,
    )
    db.update_studio_artifact(artifact_id, export_rel_path=export_rel_path)
    register_studio_file_in_documents(db, nb_root, export_rel_path)
    container.workspace.touch_notebook(notebook_id)
    return ok(
        {
            "export_rel_path": export_rel_path,
            "abs_path": str(target_abs.resolve()),
        },
        request_id=get_request_id(request),
    )


# ----------------------------------------------------------------------
# 2. PPTX Deck Endpoints
# ----------------------------------------------------------------------
@router.post("/decks/generate/stream")
async def stream_generate_deck(
    notebook_id: str,
    payload: DeckGenerateRequest,
    request: Request,
    container: AppContainer = Depends(get_container),
):
    _, nb_root, db = container.workspace.get_notebook_db(notebook_id)
    settings = container.workspace.get_settings_raw()
    limit = int(settings["grounding_defaults"].get("zero_loss_token_limit", 48000))
    source_ids = resolve_studio_source_ids(db, payload.source_ids, zero_loss_limit=limit)

    studio_llm_override = getattr(request.app.state, "studio_llm_override", None)
    pricing_overrides = container.workspace.get_pricing_overrides()

    async def sse_gen():
        try:
            async for ev, data in generate_deck_stream(
                db=db,
                notebook_root=nb_root,
                gateway=container.gateway,
                title=payload.title,
                audience=payload.audience,
                focus=payload.focus,
                slide_count=payload.slide_count,
                theme_preset=payload.theme_preset,
                source_ids=source_ids,
                zero_loss_token_limit=limit,
                pricing_overrides=pricing_overrides,
                studio_llm_override=studio_llm_override,
            ):
                if ev == "done":
                    container.workspace.touch_notebook(notebook_id)
                yield sse_frame(ev, data)
        except asyncio.CancelledError:
            raise
        except AppError as exc:
            yield sse_frame(
                "error",
                {"code": exc.code.value, "message": exc.message, "retryable": exc.retryable},
            )
        except Exception as exc:
            yield sse_frame(
                "error",
                {"code": ErrorCode.INTERNAL_ERROR.value, "message": f"生成中断: {exc}", "retryable": True},
            )

    return _sse_response(sse_gen())


@router.put("/decks/{artifact_id}")
def update_deck(
    notebook_id: str,
    artifact_id: str,
    request: Request,
    payload: dict[str, Any] = Body(...),
    container: AppContainer = Depends(get_container),
):
    _, nb_root, db = container.workspace.get_notebook_db(notebook_id)
    artifact = _load_artifact_or_404(db, artifact_id)
    result = save_edited_deck(
        db=db,
        notebook_root=nb_root,
        artifact=artifact,
        deck_payload=payload,
    )
    container.workspace.touch_notebook(notebook_id)
    return ok(result, request_id=get_request_id(request))


@router.post("/decks/{artifact_id}/regenerate-slide")
async def regenerate_slide(
    notebook_id: str,
    artifact_id: str,
    payload: RegenerateSlideRequest,
    request: Request,
    container: AppContainer = Depends(get_container),
):
    _, nb_root, db = container.workspace.get_notebook_db(notebook_id)
    artifact = _load_artifact_or_404(db, artifact_id)
    settings = container.workspace.get_settings_raw()
    limit = int(settings["grounding_defaults"].get("zero_loss_token_limit", 48000))
    studio_llm_override = getattr(request.app.state, "studio_llm_override", None)

    result = await regenerate_deck_slide(
        db=db,
        notebook_root=nb_root,
        gateway=container.gateway,
        artifact=artifact,
        slide_index=payload.slide_index,
        instruction=payload.instruction,
        zero_loss_token_limit=limit,
        pricing_overrides=container.workspace.get_pricing_overrides(),
        studio_llm_override=studio_llm_override,
    )
    container.workspace.touch_notebook(notebook_id)
    return ok(result, request_id=get_request_id(request))


@router.post("/decks/{artifact_id}/export-pptx")
async def export_deck_pptx(
    notebook_id: str,
    artifact_id: str,
    request: Request,
    payload: ExportPptxRequest | None = Body(default=None),
    container: AppContainer = Depends(get_container),
):
    _, nb_root, db = container.workspace.get_notebook_db(notebook_id)
    artifact = _load_artifact_or_404(db, artifact_id)
    req_body = payload or ExportPptxRequest()

    export_rel_path, target_abs, template_meta = await export_deck_artifact_to_pptx(
        db=db,
        notebook_root=nb_root,
        artifact=artifact,
        template_id=req_body.template_id,
        template_path=req_body.template_path,
    )
    container.workspace.touch_notebook(notebook_id)
    return ok(
        {
            "export_rel_path": export_rel_path,
            "abs_path": str(target_abs.resolve()),
            "template_id": template_meta["id"] if template_meta else None,
            "template_name": template_meta["name"] if template_meta else None,
        },
        request_id=get_request_id(request),
    )


# ----------------------------------------------------------------------
# 2-b. Custom PPTX Master Templates (studio/templates/)
# ----------------------------------------------------------------------
@router.get("/templates")
def list_pptx_templates(
    notebook_id: str,
    request: Request,
    container: AppContainer = Depends(get_container),
):
    _, nb_root, _ = container.workspace.get_notebook_db(notebook_id)
    items = list_templates(nb_root)
    return ok({"items": items}, request_id=get_request_id(request))


@router.post("/templates/upload")
async def upload_pptx_template(
    notebook_id: str,
    request: Request,
    file: UploadFile = File(...),
    name: str | None = Form(default=None),
    container: AppContainer = Depends(get_container),
):
    import uuid as _uuid

    _, nb_root, _ = container.workspace.get_notebook_db(notebook_id)
    safe_name = Path(file.filename or "template.pptx").name
    tmp_dir = nb_root / ".notebook" / "cache" / "exports_tmp"
    tmp_dir.mkdir(parents=True, exist_ok=True)
    tmp_path = tmp_dir / f"tpl_upload_{_uuid.uuid4().hex}.pptx"
    total_len = 0
    try:
        with tmp_path.open("wb") as fh:
            while chunk := await file.read(65536):
                total_len += len(chunk)
                if total_len > MAX_TEMPLATE_SIZE_BYTES:
                    raise AppError(
                        ErrorCode.VALIDATION_ERROR,
                        "自定义 .pptx 母版文件过大（上限 50 MB）",
                        status_code=400,
                        details={"filename": safe_name, "size_bytes": total_len},
                    )
                fh.write(chunk)
        saved = await asyncio.to_thread(
            save_template_from_file,
            nb_root,
            staged_path=tmp_path,
            original_filename=safe_name,
            display_name=name,
            move_source=True,
        )
    finally:
        await file.close()
        tmp_path.unlink(missing_ok=True)
    container.workspace.touch_notebook(notebook_id)
    return ok(saved, request_id=get_request_id(request))


@router.post("/templates/import")
def import_pptx_template(
    notebook_id: str,
    payload: ImportTemplateRequest,
    request: Request,
    container: AppContainer = Depends(get_container),
):
    _, nb_root, _ = container.workspace.get_notebook_db(notebook_id)
    saved = import_template_from_path(
        nb_root,
        file_path=payload.file_path,
        display_name=payload.name,
    )
    container.workspace.touch_notebook(notebook_id)
    return ok(saved, request_id=get_request_id(request))


@router.delete("/templates/{template_id}")
def remove_pptx_template(
    notebook_id: str,
    template_id: str,
    request: Request,
    permanent: bool = Query(default=False),
    container: AppContainer = Depends(get_container),
):
    _, nb_root, _ = container.workspace.get_notebook_db(notebook_id)
    res = delete_template(nb_root, template_id=template_id, permanent=permanent)
    container.workspace.touch_notebook(notebook_id)
    return ok(res, request_id=get_request_id(request))


# ----------------------------------------------------------------------
# 3. Knowledge Cards & Mindmap Endpoints
# ----------------------------------------------------------------------
@router.post("/cards/generate/stream")
async def stream_generate_cards(
    notebook_id: str,
    payload: CardsGenerateRequest,
    request: Request,
    container: AppContainer = Depends(get_container),
):
    mode_clean = payload.mode.strip().lower()
    if mode_clean not in VALID_CARD_MODES:
        raise AppError(
            ErrorCode.VALIDATION_ERROR,
            f"不支持的卡片模式: {payload.mode}，支持 {sorted(VALID_CARD_MODES)}",
            status_code=400,
            details={"mode": payload.mode, "allowed": sorted(VALID_CARD_MODES)},
        )

    _, nb_root, db = container.workspace.get_notebook_db(notebook_id)
    settings = container.workspace.get_settings_raw()
    limit = int(settings["grounding_defaults"].get("zero_loss_token_limit", 48000))
    source_ids = resolve_studio_source_ids(db, payload.source_ids, zero_loss_limit=limit)

    studio_llm_override = getattr(request.app.state, "studio_llm_override", None)
    pricing_overrides = container.workspace.get_pricing_overrides()

    async def sse_gen():
        try:
            async for ev, data in generate_cards_or_mindmap_stream(
                db=db,
                notebook_root=nb_root,
                gateway=container.gateway,
                mode=mode_clean,
                title=payload.title,
                focus=payload.focus,
                count=payload.count if payload.count is not None else 12,
                question_types=payload.question_types,
                source_ids=source_ids,
                zero_loss_token_limit=limit,
                pricing_overrides=pricing_overrides,
                studio_llm_override=studio_llm_override,
            ):
                if ev == "done":
                    container.workspace.touch_notebook(notebook_id)
                yield sse_frame(ev, data)
        except asyncio.CancelledError:
            raise
        except AppError as exc:
            yield sse_frame(
                "error",
                {"code": exc.code.value, "message": exc.message, "retryable": exc.retryable},
            )
        except Exception as exc:
            yield sse_frame(
                "error",
                {"code": ErrorCode.INTERNAL_ERROR.value, "message": f"生成中断: {exc}", "retryable": True},
            )

    return _sse_response(sse_gen())
