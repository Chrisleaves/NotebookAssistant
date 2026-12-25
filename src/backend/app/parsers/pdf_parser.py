"""PDF parser powered by PyMuPDF (fitz): text blocks, normalized bboxes, TOC tree, scanned-page detection."""

from __future__ import annotations

import re
from pathlib import Path

import pymupdf

from app.core.envelope import AppError, ErrorCode, generate_id
from app.core.token_counter import count_tokens
from app.parsers.base import ParsedDocument, ParsedUnit, TreeNodeDto

_WHITESPACE_RE = re.compile(r"[ \t]+")
_ALL_WS_RE = re.compile(r"\s+")


def _clean_text(text: str) -> str:
    lines = [_WHITESPACE_RE.sub(" ", line).strip() for line in text.splitlines()]
    return "\n".join(line for line in lines if line).strip()


def _clamp_bbox(bx0: float, by0: float, bx1: float, by1: float, width: float, height: float) -> list[float]:
    w = max(width, 1.0)
    h = max(height, 1.0)
    x0 = max(0.0, min(1.0, bx0 / w))
    y0 = max(0.0, min(1.0, by0 / h))
    x1 = max(0.0, min(1.0, bx1 / w))
    y1 = max(0.0, min(1.0, by1 / h))
    if x1 <= x0:
        x1 = min(1.0, x0 + 0.002)
        if x1 <= x0:
            x0 = max(0.0, x1 - 0.002)
    if y1 <= y0:
        y1 = min(1.0, y0 + 0.002)
        if y1 <= y0:
            y0 = max(0.0, y1 - 0.002)
    return [round(x0, 4), round(y0, 4), round(x1, 4), round(y1, 4)]


def _build_pdf_toc_tree(
    toc: list[list],
    page_count: int,
    doc_title: str,
) -> tuple[list[TreeNodeDto], dict[int, str]]:
    """Convert PyMuPDF TOC entries into TreeNodeDto hierarchy and page->heading_path lookup."""
    if not toc:
        root = TreeNodeDto(
            id=generate_id("node"),
            parent_id=None,
            title=doc_title,
            level=1,
            page_start=1,
            page_end=max(1, page_count),
            sort_order=0,
        )
        return [root], {p: doc_title for p in range(1, max(1, page_count) + 1)}

    nodes: list[TreeNodeDto] = []
    stack: list[tuple[int, TreeNodeDto]] = []

    for idx, entry in enumerate(toc):
        level = max(1, min(6, int(entry[0])))
        title = str(entry[1]).strip() or f"Section {idx + 1}"
        page_start = max(1, min(max(1, page_count), int(entry[2]) if entry[2] else 1))

        while stack and stack[-1][0] >= level:
            stack.pop()
        parent_id = stack[-1][1].id if stack else None

        node = TreeNodeDto(
            id=generate_id("node"),
            parent_id=parent_id,
            title=title,
            level=level,
            page_start=page_start,
            page_end=max(1, page_count),
            sort_order=idx,
        )
        nodes.append(node)
        stack.append((level, node))

    # Compute page_end in O(T) via monotonic stack tracking open heading nodes
    end_stack: list[TreeNodeDto] = []
    for node in nodes:
        while end_stack and end_stack[-1].level >= node.level:
            prev = end_stack.pop()
            prev.page_end = max(prev.page_start, node.page_start)
        end_stack.append(node)

    # Build breadcrumb strings once in O(T) and map page -> deepest/latest heading in O(T + P)
    breadcrumb_by_id: dict[str, str] = {}
    for n in nodes:
        if n.parent_id and n.parent_id in breadcrumb_by_id:
            breadcrumb_by_id[n.id] = f"{breadcrumb_by_id[n.parent_id]} > {n.title}"
        else:
            breadcrumb_by_id[n.id] = n.title

    best_per_page: dict[int, tuple[int, int, int, str]] = {}
    for n in nodes:
        key_tuple = (n.page_start, n.level, n.sort_order, breadcrumb_by_id[n.id])
        for p in range(n.page_start, min(max(1, page_count), n.page_end) + 1):
            prev_best = best_per_page.get(p)
            if prev_best is None or key_tuple[:3] > prev_best[:3]:
                best_per_page[p] = key_tuple

    page_headings: dict[int, str] = {
        p: best_per_page[p][3] if p in best_per_page else doc_title
        for p in range(1, max(1, page_count) + 1)
    }

    return nodes, page_headings


def parse_pdf(path: Path, *, document_id: str) -> ParsedDocument:
    """Parse an electronic PDF into normalized-bbox units, TOC tree, and scanned-page flags."""
    try:
        doc = pymupdf.open(str(path))
    except Exception as exc:
        raise AppError(
            ErrorCode.FILE_PARSE_FAILED,
            f"无法打开 PDF 文件: {path.name}",
            status_code=422,
            details={"reason": str(exc), "filename": path.name},
        ) from exc

    try:
        if doc.needs_pass:
            raise AppError(
                ErrorCode.ENCRYPTED_DOCUMENT,
                f"PDF 文件受密码保护无法解析: {path.name}",
                status_code=422,
                details={"filename": path.name},
            )

        page_count = doc.page_count
        toc = doc.get_toc() or []
        tree_nodes, page_headings = _build_pdf_toc_tree(toc, page_count, path.stem)

        units: list[ParsedUnit] = []
        scanned_pages: list[int] = []
        unit_counter = 0
        total_tokens = 0
        page_tokens: dict[int, int] = {}

        for page_idx in range(page_count):
            page_no = page_idx + 1
            page = doc.load_page(page_idx)
            rect = page.rect
            page_w = max(float(rect.width), 1.0)
            page_h = max(float(rect.height), 1.0)
            page_area = page_w * page_h

            raw_blocks = page.get_text("blocks", sort=True) or []
            page_char_count = 0
            block_seq = 0
            image_area = 0.0

            # Measure embedded image coverage using image info bboxes
            try:
                img_infos = page.get_image_info(xrefs=False) or []
            except Exception:
                img_infos = []

            for info in img_infos:
                bbox = info.get("bbox")
                if bbox and len(bbox) == 4:
                    iw = max(0.0, float(bbox[2]) - float(bbox[0]))
                    ih = max(0.0, float(bbox[3]) - float(bbox[1]))
                    image_area += iw * ih

            heading_path = page_headings.get(page_no, path.stem)
            page_tok = 0

            for blk in raw_blocks:
                bx0, by0, bx1, by1, text_or_img, _blk_no, blk_type = blk[:7]
                if blk_type == 1:
                    if not img_infos:
                        image_area += max(0.0, float(bx1) - float(bx0)) * max(0.0, float(by1) - float(by0))
                    continue
                if blk_type != 0:
                    continue

                cleaned = _clean_text(str(text_or_img))
                if not cleaned:
                    continue

                page_char_count += len(_ALL_WS_RE.sub("", cleaned))
                block_seq += 1
                tok = count_tokens(cleaned)
                total_tokens += tok
                page_tok += tok

                units.append(
                    ParsedUnit(
                        id=f"u_{document_id}_{unit_counter:04d}",
                        anchor_code=f"P{page_no}-B{block_seq}",
                        unit_index=unit_counter,
                        unit_type="paragraph",
                        page_no=page_no,
                        heading_path=heading_path,
                        bbox=_clamp_bbox(float(bx0), float(by0), float(bx1), float(by1), page_w, page_h),
                        content=cleaned,
                        token_count=tok,
                    )
                )
                unit_counter += 1

            page_tokens[page_no] = page_tok
            image_area_ratio = min(1.0, image_area / page_area) if page_area > 0 else 0.0
            if page_char_count < 30 and image_area_ratio > 0.35:
                scanned_pages.append(page_no)

        # Populate tree node token estimates & first-line summaries in O(U + T)
        first_unit_by_page: dict[int, str] = {}
        for u in units:
            if u.page_no not in first_unit_by_page:
                first_unit_by_page[u.page_no] = u.content[:160].replace("\n", " ")

        prefix_tok = [0] * (page_count + 2)
        for p in range(1, page_count + 1):
            prefix_tok[p] = prefix_tok[p - 1] + page_tokens.get(p, 0)

        for node in tree_nodes:
            p_s = max(1, min(page_count, node.page_start))
            p_e = max(p_s, min(page_count, node.page_end))
            node.token_count = prefix_tok[p_e] - prefix_tok[p_s - 1]
            for p in range(p_s, p_e + 1):
                if p in first_unit_by_page:
                    node.summary = first_unit_by_page[p]
                    break

        return ParsedDocument(
            page_count=page_count,
            token_count=total_tokens,
            scanned_pages=scanned_pages,
            units=units,
            tree_nodes=tree_nodes,
        )
    except AppError:
        raise
    except Exception as exc:
        raise AppError(
            ErrorCode.FILE_PARSE_FAILED,
            f"解析 PDF 失败: {path.name}",
            status_code=422,
            details={"reason": str(exc), "filename": path.name},
        ) from exc
    finally:
        doc.close()
        try:
            pymupdf.TOOLS.store_shrink(100)
        except Exception:
            pass
