"""Document parser dispatcher and async indexing orchestrator."""

from __future__ import annotations

import asyncio
from pathlib import Path
from typing import Any

from app.core.envelope import AppError, ErrorCode
from app.core.security import sha256_file
from app.parsers.base import ParsedDocument
from app.parsers.docx_parser import parse_docx
from app.parsers.md_parser import parse_markdown
from app.parsers.pdf_parser import parse_pdf
from app.parsers.pptx_parser import parse_pptx
from app.storage.job_bus import JobEventBus
from app.storage.sqlite_db import NotebookDB


def parse_document_file(path: Path, *, document_id: str) -> ParsedDocument:
    ext = path.suffix.lower()
    if ext == ".pdf":
        return parse_pdf(path, document_id=document_id)
    if ext == ".docx":
        return parse_docx(path, document_id=document_id)
    if ext == ".pptx":
        return parse_pptx(path, document_id=document_id)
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
) -> dict[str, Any]:
    """Synchronously parse one file and persist units/FTS5/tree/wikilinks into SQLite."""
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
        parsed = parse_document_file(abs_path, document_id=document_id)
        stat = abs_path.stat()
        digest = sha256_file(abs_path)
        status = "needs_vision" if parsed.scanned_pages else "ready"

        db.save_parsed_index(
            document_id=document_id,
            sha256=digest,
            size_bytes=stat.st_size,
            mtime_ns=stat.st_mtime_ns,
            page_count=parsed.page_count,
            token_count=parsed.token_count,
            index_status=status,
            scanned_pages=parsed.scanned_pages,
            error_message=None,
            units=[u.to_db_dict() for u in parsed.units],
            tree_nodes=[n.to_db_dict() for n in parsed.tree_nodes],
            wikilinks=[w.to_db_dict() for w in parsed.wikilinks],
        )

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
            if parsed.scanned_pages:
                job_bus.publish(
                    notebook_id,
                    "vision_needed",
                    {
                        "document_id": document_id,
                        "rel_path": rel_path,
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
            )
            succeeded.append(doc_id)
        except Exception as exc:
            failed.append({"document_id": doc_id, "rel_path": rel_path, "error": str(exc)})

    final_status = "completed" if (succeeded or not failed) else "failed"
    job_bus.update_job(
        job_id,
        status=final_status,
        progress=1.0,
        message=f"完成索引 {len(succeeded)}/{len(items)} 份文件",
        result={"succeeded": succeeded, "failed": failed},
    )
