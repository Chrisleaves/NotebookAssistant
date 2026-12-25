"""Document parser dispatcher and async indexing orchestrator."""

from __future__ import annotations

import asyncio
import logging
import threading
import weakref
from pathlib import Path
from typing import Any

from app.core.envelope import AppError, ErrorCode
from app.core.security import sha256_file
from app.parsers.base import ParsedDocument
from app.parsers.docx_parser import parse_docx
from app.parsers.md_parser import parse_markdown
from app.parsers.pdf_parser import parse_pdf
from app.parsers.pptx_parser import get_pptx_media_dir, parse_pptx
from app.parsers.pptx_renderer import (
    PptxRenderResult,
    ensure_pptx_rendered_pdf,
    render_batch_pptx_pdfs,
)
from app.providers.gateway import ProviderGateway
from app.retrieval.hybrid_search import EmbedOverrideFn, sync_notebook_embeddings
from app.storage.job_bus import JobEventBus
from app.storage.sqlite_db import NotebookDB

logger = logging.getLogger(__name__)

class _WeakLock:
    __slots__ = ("_lock", "__weakref__")

    def __init__(self) -> None:
        self._lock = threading.Lock()

    def __enter__(self) -> bool:
        return self._lock.acquire()

    def __exit__(self, exc_type: Any, exc: Any, tb: Any) -> None:
        self._lock.release()


_DOC_INDEX_LOCKS_GUARD = threading.Lock()
_DOC_INDEX_LOCKS: weakref.WeakValueDictionary[tuple[str, str], _WeakLock] = weakref.WeakValueDictionary()
_NB_DB_WRITE_LOCKS_GUARD = threading.Lock()
_NB_DB_WRITE_LOCKS: weakref.WeakValueDictionary[str, _WeakLock] = weakref.WeakValueDictionary()
_PARALLEL_PARSE_CONCURRENCY = 4


def _get_doc_index_lock(notebook_root: Path, document_id: str) -> _WeakLock:
    key = (str(notebook_root.resolve()), document_id)
    with _DOC_INDEX_LOCKS_GUARD:
        lock = _DOC_INDEX_LOCKS.get(key)
        if lock is None:
            lock = _WeakLock()
            _DOC_INDEX_LOCKS[key] = lock
        return lock


def _get_nb_db_write_lock(notebook_root: Path) -> _WeakLock:
    key = str(notebook_root.resolve())
    with _NB_DB_WRITE_LOCKS_GUARD:
        lock = _NB_DB_WRITE_LOCKS.get(key)
        if lock is None:
            lock = _WeakLock()
            _NB_DB_WRITE_LOCKS[key] = lock
        return lock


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
    defer_pptx_render: bool = False,
) -> dict[str, Any]:
    """Synchronously parse one file, optionally pre-render PPTX slides, and persist into SQLite."""
    doc_lock = _get_doc_index_lock(notebook_root, document_id)
    db_lock = _get_nb_db_write_lock(notebook_root)

    with doc_lock:
        abs_path = (notebook_root / rel_path).resolve()
        if not abs_path.exists():
            msg = f"文件不存在: {rel_path}"
            with db_lock:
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
            # Keep status='indexing' while PPTX pre-rendering is pending/running so the tree badge stays accurate
            initial_status = "indexing" if will_prerender_pptx else "ready"

            with db_lock:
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

            if will_prerender_pptx and defer_pptx_render:
                if job_bus:
                    job_bus.publish(
                        notebook_id,
                        "index_progress",
                        {
                            "document_id": document_id,
                            "rel_path": rel_path,
                            "stage": "rendering_pptx",
                            "progress": 0.5,
                            "message": f"文本索引已完成，排队渲染幻灯片: {abs_path.name}",
                        },
                    )
                return db.get_document(document_id) or {
                    "id": document_id,
                    "rel_path": rel_path,
                    "sha256": digest,
                    "page_count": parsed.page_count,
                    "token_count": parsed.token_count,
                    "scanned_pages": parsed.scanned_pages,
                    "index_status": "indexing",
                }

            # Pre-render .pptx slides during single-doc upload/reindex so opening preview is instantaneous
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
                with db_lock:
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
            with db_lock:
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
            with db_lock:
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
    """Two-stage background batch indexer:
    Stage 1: Parallel text/structure parsing & SQLite persistence (all files searchable immediately).
    Stage 2: High-speed batch PPTX rendering (single COM instance or parallel host LibreOffice).
    """
    total = max(1, len(items))
    succeeded: list[str] = []
    failed: list[dict[str, str]] = []
    pptx_queue: list[tuple[str, str, Path, str, dict[str, Any]]] = []
    rendered_set: set[str] = set()
    job_finalized = False
    should_prerender_pptx = allow_pptx_prerender or pptx_render_override is not None
    use_two_stage = len(items) >= 2 and should_prerender_pptx and any(
        Path(rp).suffix.lower() == ".pptx" for _, rp in items
    )

    try:
        if len(items) <= 1:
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
                        defer_pptx_render=False,
                    )
                    succeeded.append(doc_id)
                except Exception as exc:
                    failed.append({"document_id": doc_id, "rel_path": rel_path, "error": str(exc)})
        else:
            # Stage 1: Parse text & structure in parallel across up to 4 worker threads
            parse_weight = 0.45 if use_two_stage else 1.0
            sem = asyncio.Semaphore(min(_PARALLEL_PARSE_CONCURRENCY, len(items)))
            parsed_done = 0

            job_bus.update_job(
                job_id,
                status="running",
                progress=0.02,
                message=f"正在并行解析 {len(items)} 份文档文本与目录结构...",
            )

            async def _parse_one(doc_id: str, rel_path: str) -> None:
                nonlocal parsed_done
                async with sem:
                    try:
                        doc_info = await asyncio.to_thread(
                            index_single_document,
                            db=db,
                            notebook_id=notebook_id,
                            notebook_root=notebook_root,
                            document_id=doc_id,
                            rel_path=rel_path,
                            job_bus=job_bus,
                            allow_pptx_prerender=allow_pptx_prerender,
                            pptx_render_override=pptx_render_override,
                            defer_pptx_render=use_two_stage,
                        )
                        succeeded.append(doc_id)
                        if use_two_stage and Path(rel_path).suffix.lower() == ".pptx":
                            abs_p = (notebook_root / rel_path).resolve()
                            digest = str(doc_info.get("sha256") or "") or sha256_file(abs_p)
                            pptx_queue.append((doc_id, rel_path, abs_p, digest, doc_info))
                    except Exception as exc:
                        failed.append({"document_id": doc_id, "rel_path": rel_path, "error": str(exc)})
                    finally:
                        parsed_done += 1
                        prog = round((parsed_done / total) * parse_weight, 4)
                        job_bus.update_job(
                            job_id,
                            status="running",
                            progress=prog,
                            message=f"已解析文本 ({parsed_done}/{total}): {Path(rel_path).name}",
                        )

            await asyncio.gather(*(_parse_one(did, rp) for did, rp in items))

            # Stage 2: High-speed batch PPTX rendering (1 shared Office/WPS COM instance or parallel LibreOffice)
            if pptx_queue:
                db_lock = _get_nb_db_write_lock(notebook_root)
                meta_by_doc = {
                    did: (rp, info) for did, rp, _abs_p, _dig, info in pptx_queue
                }
                render_total = len(pptx_queue)
                render_lock = threading.Lock()

                job_bus.update_job(
                    job_id,
                    status="running",
                    progress=parse_weight,
                    message=f"正在批量渲染 {render_total} 份幻灯片预览...",
                )

                def _mark_pptx_done(did: str, res: PptxRenderResult) -> None:
                    with render_lock:
                        if did in rendered_set:
                            return
                        rendered_set.add(did)
                        done_cnt = len(rendered_set)
                    rp, info = meta_by_doc[did]
                    with db_lock:
                        db.update_document_status(did, "ready", None)
                    prog = round(parse_weight + (done_cnt / render_total) * (1.0 - parse_weight), 4)
                    job_bus.update_job(
                        job_id,
                        status="running",
                        progress=prog,
                        message=f"已渲染幻灯片 ({done_cnt}/{render_total}): {Path(rp).name}",
                    )
                    job_bus.publish(
                        notebook_id,
                        "index_completed",
                        {
                            "document_id": did,
                            "rel_path": rp,
                            "index_status": "ready",
                            "page_count": int(info.get("page_count") or res.page_count or 0),
                            "token_count": int(info.get("token_count") or 0),
                            "scanned_pages": info.get("scanned_pages") or [],
                        },
                    )

                try:
                    await asyncio.to_thread(
                        render_batch_pptx_pdfs,
                        notebook_root,
                        [(did, abs_p, dig) for did, _rp, abs_p, dig, _info in pptx_queue],
                        allow_native=allow_pptx_prerender,
                        pptx_render_override=pptx_render_override,
                        on_item_done=_mark_pptx_done,
                    )
                except Exception as exc:
                    logger.warning("Batch PPTX render stage encountered error: %s", exc)
                finally:
                    # Safety net: guarantee no PPTX remains stuck in 'indexing'
                    for did, _rp, _abs_p, dig, _info in pptx_queue:
                        if did not in rendered_set:
                            _mark_pptx_done(
                                did,
                                PptxRenderResult(pdf_path=None, engine="fallback", sha256=dig),
                            )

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
        job_finalized = True
    finally:
        # Outer safety net on cancellation / unexpected failure: never leave PPTXs 'indexing' or job 'running'
        if pptx_queue:
            db_lock = _get_nb_db_write_lock(notebook_root)
            for did, rp, _abs_p, _dig, info in pptx_queue:
                if did not in rendered_set:
                    try:
                        with db_lock:
                            db.update_document_status(did, "ready", None)
                        job_bus.publish(
                            notebook_id,
                            "index_completed",
                            {
                                "document_id": did,
                                "rel_path": rp,
                                "index_status": "ready",
                                "page_count": int(info.get("page_count") or 0),
                                "token_count": int(info.get("token_count") or 0),
                                "scanned_pages": info.get("scanned_pages") or [],
                            },
                        )
                    except Exception:
                        pass
        if not job_finalized:
            job_bus.update_job(
                job_id,
                status="failed",
                progress=1.0,
                message=f"索引任务中断（已完成 {len(succeeded)}/{len(items)}）",
                result={"succeeded": succeeded, "failed": failed},
            )
