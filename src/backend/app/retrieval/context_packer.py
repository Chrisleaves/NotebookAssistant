"""High-density page-level anchor-tagged context packer building the strict citation whitelist."""

from __future__ import annotations

import re
from collections import OrderedDict
from dataclasses import dataclass, field
from typing import Any

from app.retrieval.fts_search import search_scoped_units
from app.retrieval.router import choose_grounding_mode
from app.storage.sqlite_db import NotebookDB

_GENERIC_SLIDE_TITLE_RE = re.compile(r"^(?:slide\s*\d+|第\s*\d+\s*页)$", re.IGNORECASE)
_BOILERPLATE_TITLE_RE = re.compile(
    r"(?:课件说明|免责声明|版权声明|谢谢观看|感谢聆听|thank\s*you|q\s*&\s*a)", re.IGNORECASE
)


def build_doc_outline_summaries(
    db: NotebookDB,
    docs: list[dict[str, Any]],
    *,
    max_titles_per_doc: int = 12,
    max_chars_per_doc: int = 260,
) -> tuple[dict[tuple[str, int], str], dict[str, str]]:
    """Build per-page heading lookup and compact chapter outline strings from doc_tree_nodes."""
    page_headings: dict[tuple[str, int], str] = {}
    doc_outlines: dict[str, str] = {}

    for doc in docs:
        doc_id = doc["id"]
        nodes = db.list_tree_nodes(doc_id)
        if not nodes:
            continue
        picked_titles: list[str] = []
        seen_titles: set[str] = set()
        for node in nodes:
            title = " ".join(str(node.get("title") or "").split()).strip()
            p_start = max(1, int(node.get("page_start") or 1))
            if title and not _GENERIC_SLIDE_TITLE_RE.fullmatch(title):
                page_headings.setdefault((doc_id, p_start), title)
                if (
                    title not in seen_titles
                    and not _BOILERPLATE_TITLE_RE.search(title)
                    and len(picked_titles) < max_titles_per_doc
                ):
                    seen_titles.add(title)
                    picked_titles.append(title)
        if picked_titles:
            joined = " / ".join(picked_titles)
            if len(joined) > max_chars_per_doc:
                joined = joined[: max_chars_per_doc - 1].rstrip() + "…"
            doc_outlines[doc_id] = joined

    return page_headings, doc_outlines


@dataclass
class ExposedUnit:
    scoped_anchor: str
    unit_id: str
    document_id: str
    document_name: str
    file_ext: str
    page_no: int
    heading_path: str
    bbox: list[float] | None
    content: str


@dataclass
class PackedContext:
    grounding_mode: str
    total_tokens: int
    scoped_source_ids: list[str]
    source_manifest: list[dict[str, Any]] = field(default_factory=list)
    exposed_anchors: dict[str, ExposedUnit] = field(default_factory=dict)
    context_text: str = ""


def format_page_anchor(source_ordinal: int, page_no: int, file_ext: str) -> str:
    """Build a concise, page-level scoped anchor: S1-P45 (PDF/DOCX/MD) or S1-SL5 (PPTX)."""
    ext = (file_ext or "").lower()
    safe_page = max(1, int(page_no or 1))
    if ext == ".pptx":
        return f"S{source_ordinal}-SL{safe_page}"
    return f"S{source_ordinal}-P{safe_page}"


def build_packed_context_from_units(
    *,
    docs: list[dict[str, Any]],
    selected_units: list[dict[str, Any]],
    grounding_mode: str,
    include_scanned_page_placeholders: bool = False,
    attached_scanned_pages: set[tuple[str, int]] | None = None,
    page_headings: dict[tuple[str, int], str] | None = None,
    doc_outlines: dict[str, str] | None = None,
) -> PackedContext:
    """Assemble page-aggregated prompt context and strict page-level exposed_anchors whitelist."""
    if not docs:
        return PackedContext(
            grounding_mode="zero_loss",
            total_tokens=0,
            scoped_source_ids=[],
            source_manifest=[],
            exposed_anchors={},
            context_text="",
        )

    valid_ids = [d["id"] for d in docs]
    total_tokens = sum(int(d["token_count"] or 0) for d in docs)

    doc_ordinal: dict[str, int] = {}
    doc_by_id: dict[str, dict[str, Any]] = {}
    source_manifest: list[dict[str, Any]] = []

    for idx, doc in enumerate(docs, start=1):
        doc_ordinal[doc["id"]] = idx
        doc_by_id[doc["id"]] = doc
        source_manifest.append(
            {
                "source_code": f"S{idx}",
                "document_id": doc["id"],
                "document_name": doc["name"],
                "rel_path": doc["rel_path"],
                "page_count": doc["page_count"],
                "token_count": doc["token_count"],
            }
        )

    # Group all units on the same (document_id, page_no) into ONE clean page-level anchor
    grouped_pages: OrderedDict[tuple[str, int], list[dict[str, Any]]] = OrderedDict()
    ordered_units = sorted(
        (u for u in selected_units if u.get("document_id") in doc_ordinal),
        key=lambda u: (doc_ordinal[u["document_id"]], int(u.get("page_no") or 1), int(u.get("unit_index") or 0)),
    )
    for u in ordered_units:
        key = (u["document_id"], max(1, int(u.get("page_no") or 1)))
        grouped_pages.setdefault(key, []).append(u)

    exposed_anchors: dict[str, ExposedUnit] = {}
    blocks_by_doc: dict[str, list[str]] = {d["id"]: [] for d in docs}

    for (doc_id, page_no), page_units in grouped_pages.items():
        doc = doc_by_id[doc_id]
        ord_num = doc_ordinal[doc_id]
        file_ext = str(doc.get("file_ext") or "")
        scoped_anchor = format_page_anchor(ord_num, page_no, file_ext)

        heading_parts: list[str] = []
        seen_headings: set[str] = set()
        content_parts: list[str] = []
        first_unit_id = str(page_units[0]["id"])

        for u in page_units:
            raw_heading = str(u.get("heading_path") or "").strip()
            if raw_heading and raw_heading not in seen_headings and not raw_heading.endswith("(演讲者备注)"):
                seen_headings.add(raw_heading)
                heading_parts.append(raw_heading)
            text = str(u.get("content") or "").strip()
            if not text:
                continue
            if u.get("unit_type") == "slide_notes":
                content_parts.append(f"[演讲者备注] {text}")
            else:
                content_parts.append(text)

        merged_content = "\n\n".join(content_parts).strip()
        if not merged_content:
            continue

        heading_label = heading_parts[0] if heading_parts else str(page_units[0].get("heading_path") or "")

        exposed_anchors[scoped_anchor] = ExposedUnit(
            scoped_anchor=scoped_anchor,
            unit_id=first_unit_id,
            document_id=doc_id,
            document_name=doc["name"],
            file_ext=file_ext,
            page_no=page_no,
            heading_path=heading_label,
            bbox=None,
            content=merged_content,
        )

        page_tag = f"Slide {page_no}" if file_ext.lower() == ".pptx" else f"第 {page_no} 页"
        meta_label = f"{page_tag} | {heading_label}" if heading_label else page_tag
        blocks_by_doc[doc_id].append(f"[{scoped_anchor}] ({meta_label})\n{merged_content}")

    # Optional placeholders for image-only/scanned pages when multimodal main model attaches page images
    if include_scanned_page_placeholders:
        headings_lookup = page_headings or {}
        for doc in docs:
            doc_id = doc["id"]
            ord_num = doc_ordinal[doc_id]
            file_ext = str(doc.get("file_ext") or "")
            for raw_p in doc.get("scanned_pages") or []:
                page_no = max(1, int(raw_p))
                if (
                    attached_scanned_pages is not None
                    and (doc_id, page_no) not in attached_scanned_pages
                ):
                    continue
                scoped_anchor = format_page_anchor(ord_num, page_no, file_ext)
                if scoped_anchor in exposed_anchors:
                    continue
                real_heading = headings_lookup.get((doc_id, page_no)) or ""
                heading_display = real_heading or f"第 {page_no} 页"
                # Keep ExposedUnit.content clean so user-facing CitationPopover never displays boilerplate
                exposed_anchors[scoped_anchor] = ExposedUnit(
                    scoped_anchor=scoped_anchor,
                    unit_id=f"u_{doc_id}_img_p{page_no}",
                    document_id=doc_id,
                    document_name=doc["name"],
                    file_ext=file_ext,
                    page_no=page_no,
                    heading_path=heading_display,
                    bbox=None,
                    content="",
                )
                page_tag = f"Slide {page_no}" if file_ext.lower() == ".pptx" else f"第 {page_no} 页"
                meta_label = f"{page_tag} | {real_heading}" if real_heading else page_tag
                blocks_by_doc[doc_id].append(
                    f"[{scoped_anchor}] ({meta_label})\n（已随附第 {page_no} 页原图供结合阅读）"
                )

    outlines_lookup = doc_outlines or {}
    sections: list[str] = ["=== 已勾选来源文档清单 ==="]
    for item in source_manifest:
        doc_id = item["document_id"]
        outline_str = outlines_lookup.get(doc_id) if grounding_mode == "tree_hybrid" else None
        outline_part = f" | 核心章节：{outline_str}" if outline_str else ""
        sections.append(
            f"- {item['source_code']}: 《{item['document_name']}》 (页数: {item['page_count']}, 路径: {item['rel_path']}){outline_part}"
        )

    sections.append("\n=== 严格限定来源原文（每页开头方括号内为唯一页级溯源锚点，同页切勿重复刷屏标注） ===")
    for item in source_manifest:
        doc_id = item["document_id"]
        doc_blocks = blocks_by_doc.get(doc_id) or []
        doc_meta = doc_by_id[doc_id]
        sections.append(f"\n--- {item['source_code']}: 《{item['document_name']}》 ---")
        if doc_blocks:
            sections.append("\n\n".join(doc_blocks))
        elif int(doc_meta.get("token_count") or 0) > 0:
            outline_str = outlines_lookup.get(doc_id)
            if outline_str:
                sections.append(f"(当前问题未展开该文档正文片段，已索引章节概览：{outline_str})")
            else:
                sections.append("(该文档已完成文本索引，本次检索未命中其具体正文片段)")
        else:
            sections.append("(该文档暂未提取到可检索文本单元)")

    return PackedContext(
        grounding_mode=grounding_mode,
        total_tokens=total_tokens,
        scoped_source_ids=valid_ids,
        source_manifest=source_manifest,
        exposed_anchors=exposed_anchors,
        context_text="\n".join(sections),
    )


def pack_scoped_context(
    *,
    db: NotebookDB,
    scoped_source_ids: list[str],
    query: str,
    zero_loss_token_limit: int = 48000,
    pre_ranked_hits: list[dict[str, Any]] | None = None,
    include_scanned_page_placeholders: bool = False,
    attached_scanned_pages: set[tuple[str, int]] | None = None,
) -> PackedContext:
    """Pack only units belonging to scoped_source_ids into a page-aggregated prompt context."""
    doc_map = db.get_documents_by_ids(scoped_source_ids)
    docs: list[dict[str, Any]] = []
    seen_ids: set[str] = set()
    for doc_id in scoped_source_ids:
        if doc_id in seen_ids:
            continue
        doc = doc_map.get(doc_id)
        if doc is not None:
            seen_ids.add(doc_id)
            docs.append(doc)

    valid_ids = [d["id"] for d in docs]
    total_tokens = sum(int(d["token_count"] or 0) for d in docs)
    mode = choose_grounding_mode(total_tokens, zero_loss_token_limit)

    if not docs:
        return build_packed_context_from_units(docs=[], selected_units=[], grounding_mode="zero_loss")

    doc_ordinal = {doc["id"]: idx for idx, doc in enumerate(docs, start=1)}

    if mode == "zero_loss":
        selected_units = db.list_units_for_documents(valid_ids)
    else:
        hits = (
            [h for h in pre_ranked_hits if h.get("document_id") in doc_ordinal]
            if pre_ranked_hits is not None
            else search_scoped_units(db, query, valid_ids, top_k=24)
        )
        if not hits:
            selected_units = db.list_units_for_documents_budgeted(
                valid_ids, zero_loss_token_limit
            )
        else:
            by_doc_idx: dict[tuple[str, int], dict[str, Any]] = {
                (h["document_id"], int(h["unit_index"])): h for h in hits
            }
            missing_pairs: list[tuple[str, int]] = []
            for h in hits:
                doc_id = h["document_id"]
                u_idx = int(h["unit_index"])
                for offset in (-1, 1):
                    cand_idx = u_idx + offset
                    if cand_idx >= 0 and (doc_id, cand_idx) not in by_doc_idx:
                        missing_pairs.append((doc_id, cand_idx))
            for u in db.list_units_by_doc_indices(missing_pairs):
                by_doc_idx[(u["document_id"], int(u["unit_index"]))] = u

            picked: dict[str, dict[str, Any]] = {}
            used_tokens = 0
            for hit in hits:
                for offset in (0, -1, 1):
                    cand = by_doc_idx.get((hit["document_id"], hit["unit_index"] + offset))
                    if cand is None or cand["id"] in picked:
                        continue
                    if used_tokens + cand["token_count"] > zero_loss_token_limit and picked:
                        continue
                    picked[cand["id"]] = cand
                    used_tokens += cand["token_count"]
            selected_units = sorted(
                picked.values(),
                key=lambda u: (doc_ordinal[u["document_id"]], u["unit_index"]),
            )

    page_headings, doc_outlines = build_doc_outline_summaries(db, docs)
    return build_packed_context_from_units(
        docs=docs,
        selected_units=selected_units,
        grounding_mode=mode,
        include_scanned_page_placeholders=include_scanned_page_placeholders,
        attached_scanned_pages=attached_scanned_pages,
        page_headings=page_headings,
        doc_outlines=doc_outlines,
    )
