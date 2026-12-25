"""DOCX parser powered by python-docx: heading hierarchy, paragraphs, and Markdown tables."""

from __future__ import annotations

import re
from pathlib import Path

from docx import Document as DocxDocument
from docx.oxml.table import CT_Tbl
from docx.oxml.text.paragraph import CT_P
from docx.table import Table
from docx.text.paragraph import Paragraph

from app.core.envelope import AppError, ErrorCode, generate_id
from app.core.token_counter import count_tokens
from app.parsers.base import OLE2_MAGIC, ParsedDocument, ParsedUnit, TreeNodeDto

_HEADING_RE = re.compile(r"^(?:heading|标题)\s*(\d+)$", re.IGNORECASE)


def _detect_heading_level(style_name: str | None) -> int | None:
    if not style_name:
        return None
    s = style_name.strip()
    if s.lower() == "title":
        return 1
    m = _HEADING_RE.match(s)
    if m:
        return max(1, min(6, int(m.group(1))))
    return None


def _table_to_markdown(table: Table) -> str:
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


def parse_docx(path: Path, *, document_id: str) -> ParsedDocument:
    """Parse an electronic .docx document preserving headings, paragraphs, and tables."""
    try:
        with path.open("rb") as fh:
            header = fh.read(8)
    except Exception as exc:
        raise AppError(
            ErrorCode.FILE_PARSE_FAILED,
            f"无法读取 Word 文件: {path.name}",
            status_code=422,
            details={"reason": str(exc), "filename": path.name},
        ) from exc

    if header == OLE2_MAGIC:
        raise AppError(
            ErrorCode.ENCRYPTED_DOCUMENT,
            f"Word 文档受密码保护无法解析: {path.name}",
            status_code=422,
            details={"filename": path.name},
        )

    try:
        doc = DocxDocument(str(path))
    except Exception as exc:
        raise AppError(
            ErrorCode.FILE_PARSE_FAILED,
            f"解析 Word 文件失败: {path.name}",
            status_code=422,
            details={"reason": str(exc), "filename": path.name},
        ) from exc

    units: list[ParsedUnit] = []
    tree_nodes: list[TreeNodeDto] = []
    heading_stack: list[tuple[int, TreeNodeDto]] = []

    section_idx = 1
    item_in_section = 0
    unit_counter = 0
    total_tokens = 0
    total_chars = 0

    def current_heading_path() -> str:
        if not heading_stack:
            return path.stem
        return " > ".join(n.title for _, n in heading_stack)

    def current_logical_page() -> int:
        return max(1, (total_chars // 1800) + 1)

    for child in doc.element.body.iterchildren():
        if isinstance(child, CT_P):
            para = Paragraph(child, doc)
            text = para.text.strip()
            if not text:
                continue

            style_name = para.style.name if para.style else None
            heading_level = _detect_heading_level(style_name)
            page_no = current_logical_page()

            if heading_level is not None:
                while heading_stack and heading_stack[-1][0] >= heading_level:
                    heading_stack.pop()
                parent_id = heading_stack[-1][1].id if heading_stack else None
                node = TreeNodeDto(
                    id=generate_id("node"),
                    parent_id=parent_id,
                    title=text,
                    level=heading_level,
                    page_start=page_no,
                    page_end=page_no,
                    sort_order=len(tree_nodes),
                )
                tree_nodes.append(node)
                heading_stack.append((heading_level, node))
                section_idx = len(tree_nodes)
                item_in_section = 0
                continue

            item_in_section += 1
            tok = count_tokens(text)
            total_tokens += tok
            total_chars += len(text)
            if heading_stack:
                for _lvl, anc_node in heading_stack:
                    anc_node.token_count += tok
                    anc_node.page_end = max(anc_node.page_end, page_no)
                top_node = heading_stack[-1][1]
                if not top_node.summary:
                    top_node.summary = text[:160]

            units.append(
                ParsedUnit(
                    id=f"u_{document_id}_{unit_counter:04d}",
                    anchor_code=f"H{section_idx}-P{item_in_section}",
                    unit_index=unit_counter,
                    unit_type="paragraph",
                    page_no=page_no,
                    heading_path=current_heading_path(),
                    bbox=None,
                    content=text,
                    token_count=tok,
                )
            )
            unit_counter += 1

        elif isinstance(child, CT_Tbl):
            tbl = Table(child, doc)
            md_table = _table_to_markdown(tbl)
            if not md_table:
                continue

            page_no = current_logical_page()
            item_in_section += 1
            tok = count_tokens(md_table)
            total_tokens += tok
            total_chars += len(md_table)
            if heading_stack:
                for _lvl, anc_node in heading_stack:
                    anc_node.token_count += tok
                    anc_node.page_end = max(anc_node.page_end, page_no)

            units.append(
                ParsedUnit(
                    id=f"u_{document_id}_{unit_counter:04d}",
                    anchor_code=f"H{section_idx}-P{item_in_section}",
                    unit_index=unit_counter,
                    unit_type="table",
                    page_no=page_no,
                    heading_path=current_heading_path(),
                    bbox=None,
                    content=md_table,
                    token_count=tok,
                )
            )
            unit_counter += 1

    page_count = max(1, (total_chars // 1800) + 1) if total_chars > 0 else 1
    if not tree_nodes:
        tree_nodes.append(
            TreeNodeDto(
                id=generate_id("node"),
                parent_id=None,
                title=path.stem,
                level=1,
                page_start=1,
                page_end=page_count,
                summary=units[0].content[:160] if units else "",
                token_count=total_tokens,
                sort_order=0,
            )
        )

    return ParsedDocument(
        page_count=page_count,
        token_count=total_tokens,
        scanned_pages=[],
        units=units,
        tree_nodes=tree_nodes,
    )
