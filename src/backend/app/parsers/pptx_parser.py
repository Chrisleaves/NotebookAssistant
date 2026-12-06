"""PPTX parser powered by python-pptx: slide body, tables, speaker notes, and image-heavy slide flags."""

from __future__ import annotations

import re
from pathlib import Path

from pptx import Presentation
from pptx.enum.shapes import MSO_SHAPE_TYPE

from app.core.envelope import AppError, ErrorCode, generate_id
from app.core.token_counter import count_tokens
from app.parsers.base import OLE2_MAGIC, ParsedDocument, ParsedUnit, TreeNodeDto


def _pptx_table_to_markdown(table) -> str:
    rows_data: list[list[str]] = []
    for row in table.rows:
        cells = [
            " ".join(cell.text.strip().splitlines()).replace("|", "\\|") for cell in row.cells
        ]
        if any(cells):
            rows_data.append(cells)
    if not rows_data:
        return ""
    col_count = max(len(r) for r in rows_data)
    normalized = [r + [""] * (col_count - len(r)) for r in rows_data]
    header = "| " + " | ".join(normalized[0]) + " |"
    sep = "| " + " | ".join("---" for _ in range(col_count)) + " |"
    body = ["| " + " | ".join(r) + " |" for r in normalized[1:]]
    return "\n".join([header, sep, *body])


def parse_pptx(path: Path, *, document_id: str) -> ParsedDocument:
    """Parse an electronic .pptx deck into per-slide text, tables, and speaker-notes units."""
    try:
        header = path.read_bytes()[:8]
    except Exception as exc:
        raise AppError(
            ErrorCode.FILE_PARSE_FAILED,
            f"无法读取 PPT 文件: {path.name}",
            status_code=422,
            details={"reason": str(exc), "filename": path.name},
        ) from exc

    if header == OLE2_MAGIC:
        raise AppError(
            ErrorCode.ENCRYPTED_DOCUMENT,
            f"PPT 文件受密码保护无法解析: {path.name}",
            status_code=422,
            details={"filename": path.name},
        )

    try:
        prs = Presentation(str(path))
    except Exception as exc:
        raise AppError(
            ErrorCode.FILE_PARSE_FAILED,
            f"解析 PPT 文件失败: {path.name}",
            status_code=422,
            details={"reason": str(exc), "filename": path.name},
        ) from exc

    slide_w = float(prs.slide_width or 1)
    slide_h = float(prs.slide_height or 1)
    slide_area = max(slide_w * slide_h, 1.0)

    units: list[ParsedUnit] = []
    tree_nodes: list[TreeNodeDto] = []
    scanned_pages: list[int] = []
    unit_counter = 0
    total_tokens = 0

    for idx, slide in enumerate(prs.slides):
        slide_no = idx + 1
        slide_title = ""
        if slide.shapes.title and slide.shapes.title.has_text_frame:
            slide_title = slide.shapes.title.text.strip()
        heading_label = slide_title or f"Slide {slide_no}"

        body_parts: list[str] = []
        table_markdowns: list[str] = []
        image_area = 0.0

        for shape in slide.shapes:
            if shape.shape_type == MSO_SHAPE_TYPE.PICTURE:
                image_area += max(0.0, float(shape.width or 0)) * max(0.0, float(shape.height or 0))

            if getattr(shape, "has_table", False):
                md_tbl = _pptx_table_to_markdown(shape.table)
                if md_tbl:
                    table_markdowns.append(md_tbl)
            elif getattr(shape, "has_text_frame", False):
                lines = [p.text.strip() for p in shape.text_frame.paragraphs if p.text.strip()]
                if lines:
                    body_parts.append("\n".join(lines))

        slide_text = "\n\n".join(body_parts).strip()
        slide_tok = 0

        if slide_text:
            tok = count_tokens(slide_text)
            total_tokens += tok
            slide_tok += tok
            units.append(
                ParsedUnit(
                    id=f"u_{document_id}_{unit_counter:04d}",
                    anchor_code=f"SL{slide_no}",
                    unit_index=unit_counter,
                    unit_type="slide",
                    page_no=slide_no,
                    heading_path=heading_label,
                    bbox=None,
                    content=slide_text,
                    token_count=tok,
                )
            )
            unit_counter += 1

        for t_idx, md_tbl in enumerate(table_markdowns, start=1):
            tok = count_tokens(md_tbl)
            total_tokens += tok
            slide_tok += tok
            units.append(
                ParsedUnit(
                    id=f"u_{document_id}_{unit_counter:04d}",
                    anchor_code=f"SL{slide_no}-T{t_idx}",
                    unit_index=unit_counter,
                    unit_type="table",
                    page_no=slide_no,
                    heading_path=heading_label,
                    bbox=None,
                    content=md_tbl,
                    token_count=tok,
                )
            )
            unit_counter += 1

        # Extract speaker notes if present
        notes_text = ""
        if slide.has_notes_slide and slide.notes_slide.notes_text_frame:
            notes_text = slide.notes_slide.notes_text_frame.text.strip()

        if notes_text:
            tok = count_tokens(notes_text)
            total_tokens += tok
            slide_tok += tok
            units.append(
                ParsedUnit(
                    id=f"u_{document_id}_{unit_counter:04d}",
                    anchor_code=f"SL{slide_no}-N",
                    unit_index=unit_counter,
                    unit_type="slide_notes",
                    page_no=slide_no,
                    heading_path=f"{heading_label} (演讲者备注)",
                    bbox=None,
                    content=notes_text,
                    token_count=tok,
                )
            )
            unit_counter += 1

        # Detect image-heavy / diagram slide with sparse text
        non_ws_chars = len(re.sub(r"\s+", "", slide_text + " ".join(table_markdowns)))
        image_ratio = min(1.0, image_area / slide_area)
        if non_ws_chars < 30 and image_ratio > 0.35:
            scanned_pages.append(slide_no)

        tree_nodes.append(
            TreeNodeDto(
                id=generate_id("node"),
                parent_id=None,
                title=heading_label,
                level=1,
                page_start=slide_no,
                page_end=slide_no,
                summary=(slide_text or notes_text)[:160].replace("\n", " "),
                token_count=slide_tok,
                sort_order=idx,
            )
        )

    return ParsedDocument(
        page_count=len(prs.slides),
        token_count=total_tokens,
        scanned_pages=scanned_pages,
        units=units,
        tree_nodes=tree_nodes,
    )
