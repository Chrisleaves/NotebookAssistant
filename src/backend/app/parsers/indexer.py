"""Document parser dispatcher and async indexing orchestrator."""

from __future__ import annotations

import asyncio
import logging
from pathlib import Path
from typing import Any

from app.core.envelope import AppError, ErrorCode
from app.core.security import sha256_file
from app.parsers.base import ParsedDocument
from app.parsers.docx_parser import parse_docx
from app.parsers.md_parser import parse_markdown
from app.parsers.pdf_parser import parse_pdf
from app.parsers.pptx_parser import get_pptx_media_dir, parse_pptx
from app.parsers.pptx_renderer import PptxRenderResult, ensure_pptx_rendered_pdf
from app.providers.gateway import ProviderGateway
from app.retrieval.hybrid_search import EmbedOverrideFn, sync_notebook_embeddings
from app.storage.job_bus import JobEventBus
from app.storage.sqlite_db import NotebookDB

logger = logging.getLogger(__name__)


def parse_document_file(
    path: Path,
    *,
    document_id: str,
    notebook_root: Path | None = None,
) -> ParsedDocument:
    ext = path.suffix.lower()
    if ext == ".pdf":
        return parse_pdf(path, document_id=document_id)
    if ext == ".docx":
        return parse_docx(path, document_id=document_id)
    if ext == ".pptx":
        media_dir = get_pptx_media_dir(notebook_root, document_id) if notebook_root else None
        return parse_pptx(path, document_id=document_id, media_output_dir=media_dir)
    if ext == ".md":
        return parse_markdown(path, document_id=document_id)
    raise AppError(
        ErrorCode.UNSUPPORTED_FILE_FORMAT,
        f"不支持解析该文件格式: {ext}",
        status_code=400,
        details={"file_ext": ext, "filename": path.name},
    )


def index_single_document(
    *,
    db: NotebookDB,
    notebook_id: str,
    notebook_root: Path,
    document_id: str,
    rel_path: str,
    job_bus: JobEventBus | None = None,
    allow_pptx_prerender: bool = False,
    pptx_render_override: Any | None = None,
) -> dict[str, Any]:
    """Synchronously parse one file, optionally pre-render PPTX slides, and persist into SQLite."""
    abs_path = (notebook_root / rel_path).resolve()
    if not abs_path.exists():
        msg = f"文件不存在: {rel_path}"
        db.mark_document_failed(document_id, msg)
        if job_bus:
            job_bus.publish(
                notebook_id,
                "index_failed",
                {"document_id": document_id, "rel_path": rel_path, "error": msg},
            )
        raise AppError(ErrorCode.SOURCE_NOT_FOUND, msg, status_code=404)

    try:
        parsed = parse_document_file(
            abs_path,
            document_id=document_id,
            notebook_root=notebook_root,
        )
        stat = abs_path.stat()
        digest = sha256_file(abs_path)

        will_prerender_pptx = abs_path.suffix.lower() == ".pptx" and (
            allow_pptx_prerender or pptx_render_override is not None
        )
        # Keep status='indexing' while PPTX pre-rendering is in progress so the tree badge stays accurate
        initial_status = "indexing" if will_prerender_pptx else "ready"

        db.save_parsed_index(
            document_id=document_id,
            sha256=digest,
            size_bytes=stat.st_size,
            mtime_ns=stat.st_mtime_ns,
            page_count=parsed.page_count,
            token_count=parsed.token_count,
            index_status=initial_status,
            scanned_pages=parsed.scanned_pages,
            error_message=None,
            units=[u.to_db_dict() for u in parsed.units],
            tree_nodes=[n.to_db_dict() for n in parsed.tree_nodes],
            wikilinks=[w.to_db_dict() for w in parsed.wikilinks],
        )

        # Pre-render .pptx slides during upload/import indexing so opening preview is instantaneous
        if will_prerender_pptx:
            if job_bus:
                job_bus.publish(
                    notebook_id,
                    "index_progress",
                    {
                        "document_id": document_id,
                        "rel_path": rel_path,
                        "stage": "rendering_pptx",
                        "progress": 0.7,
                        "message": f"正在渲染幻灯片预览: {abs_path.name}",
                    },
                )
            try:
                if pptx_render_override is not None:
                    res: PptxRenderResult = pptx_render_override(
                        notebook_root, document_id, abs_path, digest
                    )
                else:
                    res = ensure_pptx_rendered_pdf(
                        notebook_root,
                        document_id,
                        abs_path,
                        sha256=digest,
                        allow_native=True,
                    )
                logger.info(
                    "Pre-rendered PPTX during indexing: %s (engine=%s, pages=%d)",
                    abs_path.name,
                    res.engine,
                    res.page_count,
                )
            except Exception as render_exc:
                logger.warning(
                    "PPTX pre-render during indexing failed for %s: %s",
                    abs_path.name,
                    render_exc,
                )
            db.update_document_status(document_id, "ready", None)

        status = "ready"

        if job_bus:
            job_bus.publish(
                notebook_id,
                "index_completed",
                {
                    "document_id": document_id,
                    "rel_path": rel_path,
                    "index_status": status,
                    "page_count": parsed.page_count,
                    "token_count": parsed.token_count,
                    "scanned_pages": parsed.scanned_pages,
                },
            )

        return db.get_document(document_id) or {"id": document_id, "index_status": status}
    except AppError as exc:
        db.mark_document_failed(document_id, exc.message)
        if job_bus:
            job_bus.publish(
                notebook_id,
                "index_failed",
                {
                    "document_id": document_id,
                    "rel_path": rel_path,
                    "code": exc.code.value,
                    "error": exc.message,
                },
            )
        raise
    except Exception as exc:
        msg = f"解析异常: {exc}"
        db.mark_document_failed(document_id, msg)
        if job_bus:
            job_bus.publish(
                notebook_id,
                "index_failed",
                {
                    "document_id": document_id,
                    "rel_path": rel_path,
                    "code": ErrorCode.FILE_PARSE_FAILED.value,
                    "error": msg,
                },
            )
        raise AppError(
            ErrorCode.FILE_PARSE_FAILED,
            msg,
            status_code=422,
            details={"reason": str(exc)},
        ) from exc


async def run_batch_index_job(
    *,
    job_id: str,
    notebook_id: str,
    notebook_root: Path,
    db: NotebookDB,
    job_bus: JobEventBus,
    items: list[tuple[str, str]],
    gateway: ProviderGateway | None = None,
    pricing_overrides: dict[str, dict[str, float]] | None = None,
    embed_override: EmbedOverrideFn | None = None,
    allow_pptx_prerender: bool = False,
    pptx_render_override: Any | None = None,
) -> None:
    """Background asyncio task to index a batch of (document_id, rel_path) items."""
    total = max(1, len(items))
    succeeded: list[str] = []
    failed: list[dict[str, str]] = []

    for idx, (doc_id, rel_path) in enumerate(items, start=1):
        job_bus.update_job(
            job_id,
            status="running",
            progress=(idx - 1) / total,
            message=f"正在解析 ({idx}/{total}): {Path(rel_path).name}",
        )
        job_bus.publish(
            notebook_id,
            "index_progress",
            {
                "job_id": job_id,
                "document_id": doc_id,
                "rel_path": rel_path,
                "progress": round((idx - 1) / total, 4),
            },
        )
        try:
            await asyncio.to_thread(
                index_single_document,
                db=db,
                notebook_id=notebook_id,
                notebook_root=notebook_root,
                document_id=doc_id,
                rel_path=rel_path,
                job_bus=job_bus,
                allow_pptx_prerender=allow_pptx_prerender,
                pptx_render_override=pptx_render_override,
            )
            succeeded.append(doc_id)
        except Exception as exc:
            failed.append({"document_id": doc_id, "rel_path": rel_path, "error": str(exc)})

    # Optional cloud embedding sync (zero calls if embedding slot is not configured; never fails indexing)
    if succeeded and gateway is not None and gateway.try_resolve_embedding_target() is not None:
        try:
            await sync_notebook_embeddings(
                db=db,
                gateway=gateway,
                notebook_id=notebook_id,
                document_ids=succeeded,
                force=False,
                pricing_overrides=pricing_overrides,
                job_bus=job_bus,
                embed_override=embed_override,
                require_configured=False,
            )
        except Exception as exc:
            logger.warning("Post-index cloud embedding sync skipped due to error: %s", exc)

    final_status = "completed" if (succeeded or not failed) else "failed"
    job_bus.update_job(
        job_id,
        status=final_status,
        progress=1.0,
        message=f"完成索引 {len(succeeded)}/{len(items)} 份文件",
        result={"succeeded": succeeded, "failed": failed},
    )
