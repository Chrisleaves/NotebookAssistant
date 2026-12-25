"""Multimodal vision fallback: PyMuPDF DPI rendering, SHA-256 vision_cache reuse, and FTS5 sync."""

from __future__ import annotations

import asyncio
import base64
import io
from dataclasses import dataclass, field
from pathlib import Path
from typing import Any, Awaitable, Callable

import pymupdf
from PIL import Image
from pptx import Presentation
from pptx.enum.shapes import MSO_SHAPE_TYPE

from app.core.envelope import AppError, ErrorCode
from app.core.security import resolve_safe_path
from app.core.token_counter import count_tokens, estimate_cost_usd
from app.providers.gateway import ProviderGateway, ResolvedModelTarget
from app.storage.atomic_io import atomic_write_bytes
from app.storage.job_bus import JobEventBus
from app.storage.sqlite_db import NotebookDB

VISION_TRANSCRIPTION_PROMPT = """你是严谨的文档视觉转写助手。请忠实识别并转写给定页面图像中的全部信息：
1. 完整提取所有可见文字、标题、公式、标注与编号，严禁编造或推测图中不存在的内容；
2. 若存在表格，请严格转换为标准 Markdown 表格（| 列1 | 列2 |）；
3. 若存在折线图、柱状图、架构图或流程图，请用客观简洁的中文列表总结其坐标轴、图例、关键数值和结构关系；
4. 直接输出干净的 Markdown 正文，不要附加开场白或额外解释。"""

VisionOverrideFn = Callable[
    [ResolvedModelTarget, int, bytes],
    Awaitable[tuple[str, int, int]],
]


@dataclass
class VisionFallbackResult:
    document: dict[str, Any]
    processed_pages: list[int] = field(default_factory=list)
    cache_hits: int = 0
    api_calls: int = 0
    prompt_tokens: int = 0
    completion_tokens: int = 0
    estimated_cost_usd: float = 0.0


def render_pdf_page_to_png(
    pdf_path: Path,
    page_no: int,
    output_path: Path,
    *,
    dpi: int = 150,
) -> Path:
    """Render a 1-based PDF page to PNG at the configured DPI and save atomically."""
    safe_dpi = max(72, min(300, int(dpi)))
    try:
        doc = pymupdf.open(str(pdf_path))
    except Exception as exc:
        raise AppError(
            ErrorCode.FILE_PARSE_FAILED,
            f"无法打开 PDF 进行视觉渲染: {pdf_path.name}",
            status_code=422,
            details={"reason": str(exc), "page_no": page_no},
        ) from exc

    try:
        if page_no < 1 or page_no > doc.page_count:
            raise AppError(
                ErrorCode.VALIDATION_ERROR,
                f"页码超出文档范围: {page_no} (共 {doc.page_count} 页)",
                status_code=400,
                details={"page_no": page_no, "page_count": doc.page_count},
            )
        page = doc.load_page(page_no - 1)
        pix = page.get_pixmap(dpi=safe_dpi, alpha=False)
        png_bytes = pix.tobytes("png")
        atomic_write_bytes(output_path, png_bytes, sync=False)
        return output_path
    finally:
        doc.close()
        try:
            pymupdf.TOOLS.store_shrink(100)
        except Exception:
            pass


def render_pptx_slide_image_to_png(
    pptx_path: Path,
    slide_no: int,
    output_path: Path,
    *,
    rendered_pdf_path: Path | None = None,
    dpi: int = 150,
) -> Path | None:
    """Render a 1-based PPTX slide from cached slides.pdf or extract its largest picture/blip shape."""
    if rendered_pdf_path is not None and rendered_pdf_path.is_file():
        try:
            return render_pdf_page_to_png(rendered_pdf_path, slide_no, output_path, dpi=dpi)
        except Exception:
            pass

    from app.parsers.pptx_parser import (
        _extract_shape_image_blob,
        _extract_slide_background_blobs,
        _iter_shapes_recursive,
    )

    try:
        prs = Presentation(str(pptx_path))
    except Exception as exc:
        raise AppError(
            ErrorCode.FILE_PARSE_FAILED,
            f"无法打开 PPTX 进行图示提取: {pptx_path.name}",
            status_code=422,
            details={"reason": str(exc), "page_no": slide_no},
        ) from exc

    if slide_no < 1 or slide_no > len(prs.slides):
        return None

    slide = prs.slides[slide_no - 1]
    best_blob: bytes | None = None
    best_area = -1.0
    for shape in _iter_shapes_recursive(slide.shapes):
        blob = _extract_shape_image_blob(shape)
        if blob is not None:
            area = max(1.0, float(getattr(shape, "width", 0) or 0)) * max(
                1.0, float(getattr(shape, "height", 0) or 0)
            )
            if area > best_area:
                best_area = area
                best_blob = blob

    if not best_blob:
        bg_blobs = _extract_slide_background_blobs(slide)
        if bg_blobs:
            best_blob = bg_blobs[0]

    if not best_blob:
        return None

    with Image.open(io.BytesIO(best_blob)) as img:
        buf = io.BytesIO()
        img.convert("RGB").save(buf, format="PNG")
        atomic_write_bytes(output_path, buf.getvalue(), sync=False)
    return output_path


def _resolve_page_heading(
    tree_nodes: list[dict[str, Any]],
    page_no: int,
    fallback_stem: str,
) -> str:
    if not tree_nodes:
        return f"{fallback_stem} (视觉识别)"
    by_id = {n["id"]: n for n in tree_nodes}
    matching = [n for n in tree_nodes if int(n["page_start"]) <= page_no <= int(n["page_end"])]
    if not matching:
        return f"{fallback_stem} (视觉识别)"
    chosen = max(
        matching,
        key=lambda n: (int(n["page_start"]), int(n["level"]), int(n["sort_order"])),
    )
    chain: list[str] = []
    cur: dict[str, Any] | None = chosen
    while cur is not None:
        chain.append(str(cur["title"]))
        parent_id = cur.get("parent_id")
        cur = by_id.get(parent_id) if parent_id else None
    return " > ".join(reversed(chain))


async def run_vision_fallback(
    *,
    db: NotebookDB,
    gateway: ProviderGateway,
    notebook_id: str,
    notebook_root: Path,
    document_id: str,
    target_pages: list[int],
    dpi: int = 150,
    job_bus: JobEventBus | None = None,
    pricing_overrides: dict[str, dict[str, float]] | None = None,
    vision_override: VisionOverrideFn | None = None,
) -> VisionFallbackResult:
    """Render target scanned pages, check vision_cache, invoke vision slot on miss, and sync SQLite/FTS5."""
    doc = db.get_document(document_id)
    if doc is None:
        raise AppError(
            ErrorCode.SOURCE_NOT_FOUND,
            f"未找到文档: {document_id}",
            status_code=404,
            details={"document_id": document_id},
        )

    abs_path = resolve_safe_path(notebook_root, doc["rel_path"])
    if not abs_path.exists() or not abs_path.is_file():
        raise AppError(
            ErrorCode.SOURCE_NOT_FOUND,
            f"原始文档缺失: {doc['rel_path']}",
            status_code=404,
            details={"document_id": document_id},
        )

    page_count = max(1, int(doc.get("page_count") or 1))
    valid_pages = sorted({int(p) for p in target_pages if 1 <= int(p) <= page_count})
    if not valid_pages:
        if job_bus:
            job_bus.publish(
                notebook_id,
                "index_completed",
                {
                    "document_id": document_id,
                    "rel_path": doc["rel_path"],
                    "index_status": doc["index_status"],
                    "page_count": doc["page_count"],
                    "token_count": doc["token_count"],
                    "scanned_pages": doc["scanned_pages"],
                },
            )
        return VisionFallbackResult(document=doc)

    target = gateway.resolve_target(slot="vision")
    cache_dir = notebook_root / ".notebook" / "cache" / "vision_pages"
    cache_dir.mkdir(parents=True, exist_ok=True)

    file_ext = str(doc.get("file_ext") or abs_path.suffix).lower()
    doc_sha = str(doc["sha256"])
    doc_stem = Path(doc["name"]).stem
    tree_nodes = db.list_tree_nodes(document_id)

    vision_units: list[dict[str, Any]] = []
    processed_pages: list[int] = []
    cache_hits = 0
    api_calls = 0
    total_prompt_tokens = 0
    total_completion_tokens = 0
    total_pages = len(valid_pages)

    for idx, page_no in enumerate(valid_pages, start=1):
        if job_bus:
            job_bus.publish(
                notebook_id,
                "index_progress",
                {
                    "document_id": document_id,
                    "rel_path": doc["rel_path"],
                    "stage": "vision",
                    "page_no": page_no,
                    "progress": round((idx - 1) / total_pages, 4),
                    "detail": f"正在视觉识别《{doc['name']}》第 {page_no} 页 ({idx}/{total_pages})...",
                },
            )

        image_rel_path = f"{doc_sha[:12]}_p{page_no}.png"
        image_abs_path = cache_dir / image_rel_path

        cached = db.get_vision_cache(doc_sha, page_no, target.model)
        if cached is not None:
            cache_hits += 1
            markdown_text = str(cached["markdown_text"]).strip()
        else:
            rendered_path: Path | None = None
            if file_ext == ".pdf":
                rendered_path = await asyncio.to_thread(
                    render_pdf_page_to_png,
                    abs_path,
                    page_no,
                    image_abs_path,
                    dpi=dpi,
                )
            elif file_ext == ".pptx":
                from app.parsers.pptx_renderer import get_cached_pptx_pdf

                cached_pdf = get_cached_pptx_pdf(
                    notebook_root, document_id, expected_sha256=doc_sha
                )
                rendered_path = await asyncio.to_thread(
                    render_pptx_slide_image_to_png,
                    abs_path,
                    page_no,
                    image_abs_path,
                    rendered_pdf_path=cached_pdf.pdf_path if cached_pdf else None,
                    dpi=dpi,
                )
            else:
                raise AppError(
                    ErrorCode.UNSUPPORTED_FILE_FORMAT,
                    f"暂不支持对 {file_ext} 格式执行多模态视觉转写",
                    status_code=400,
                    details={"file_ext": file_ext, "document_id": document_id},
                )

            if rendered_path is None or not rendered_path.exists():
                continue

            png_bytes = rendered_path.read_bytes()
            if vision_override is not None:
                markdown_text, p_tok, c_tok = await vision_override(target, page_no, png_bytes)
            else:
                b64_png = base64.b64encode(png_bytes).decode("ascii")
                data_uri = f"data:image/png;base64,{b64_png}"
                messages: list[dict[str, Any]] = [
                    {"role": "system", "content": VISION_TRANSCRIPTION_PROMPT},
                    {
                        "role": "user",
                        "content": [
                            {
                                "type": "text",
                                "text": f"请忠实转写《{doc['name']}》第 {page_no} 页的全部文字、表格与图表关键数据。",
                            },
                            {
                                "type": "image_url",
                                "image_url": {"url": data_uri},
                            },
                        ],
                    },
                ]
                res = await gateway.complete_chat(
                    target=target,
                    messages=messages,
                    temperature=0.0,
                    timeout=120.0,
                )
                markdown_text = res.content.strip()
                p_tok = res.prompt_tokens
                c_tok = res.completion_tokens

            markdown_text = markdown_text.strip() or f"（第 {page_no} 页视觉识别未检测到有效文本）"
            if p_tok <= 0:
                p_tok = 850
            if c_tok <= 0:
                c_tok = count_tokens(markdown_text)

            api_calls += 1
            total_prompt_tokens += p_tok
            total_completion_tokens += c_tok

            db.put_vision_cache(
                doc_sha256=doc_sha,
                page_no=page_no,
                model_id=target.model,
                image_rel_path=image_rel_path,
                markdown_text=markdown_text,
                prompt_tokens=p_tok,
            )

        heading_path = _resolve_page_heading(tree_nodes, page_no, doc_stem)
        anchor_prefix = f"SL{page_no}" if file_ext == ".pptx" else f"P{page_no}"
        vision_units.append(
            {
                "id": f"u_{document_id}_v_p{page_no}",
                "anchor_code": f"{anchor_prefix}-V1",
                "unit_type": "vision_desc",
                "page_no": page_no,
                "heading_path": heading_path,
                "bbox": [0.02, 0.02, 0.98, 0.98] if file_ext == ".pdf" else None,
                "content": markdown_text,
                "token_count": count_tokens(markdown_text),
            }
        )
        processed_pages.append(page_no)

    updated_doc = db.upsert_vision_units(
        document_id=document_id,
        vision_units=vision_units,
        processed_pages=processed_pages,
    )

    estimated_cost = 0.0
    if api_calls > 0:
        estimated_cost = estimate_cost_usd(
            target.model,
            total_prompt_tokens,
            total_completion_tokens,
            pricing_overrides=pricing_overrides,
        )
        db.log_token_usage(
            task_type="vision",
            provider_id=target.provider_id,
            model_id=target.model,
            prompt_tokens=total_prompt_tokens,
            completion_tokens=total_completion_tokens,
            estimated_cost_usd=estimated_cost,
        )

    if job_bus:
        job_bus.publish(
            notebook_id,
            "index_completed",
            {
                "document_id": document_id,
                "rel_path": updated_doc["rel_path"],
                "index_status": updated_doc["index_status"],
                "page_count": updated_doc["page_count"],
                "token_count": updated_doc["token_count"],
                "scanned_pages": updated_doc["scanned_pages"],
                "vision_processed_pages": processed_pages,
                "vision_cache_hits": cache_hits,
                "vision_api_calls": api_calls,
            },
        )

    return VisionFallbackResult(
        document=updated_doc,
        processed_pages=processed_pages,
        cache_hits=cache_hits,
        api_calls=api_calls,
        prompt_tokens=total_prompt_tokens,
        completion_tokens=total_completion_tokens,
        estimated_cost_usd=estimated_cost,
    )
