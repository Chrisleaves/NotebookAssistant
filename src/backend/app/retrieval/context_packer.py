"""High-density anchor-tagged context packer building the strict citation whitelist."""

from __future__ import annotations

from dataclasses import dataclass, field
from typing import Any

from app.parsers.base import format_scoped_anchor
from app.retrieval.fts_search import search_scoped_units
from app.retrieval.router import choose_grounding_mode
from app.storage.sqlite_db import NotebookDB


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


def build_packed_context_from_units(
    *,
    docs: list[dict[str, Any]],
    selected_units: list[dict[str, Any]],
    grounding_mode: str,
) -> PackedContext:
    """Assemble anchor-annotated prompt context and strict exposed_anchors whitelist from selected units."""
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

    exposed_anchors: dict[str, ExposedUnit] = {}
    blocks_by_doc: dict[str, list[str]] = {d["id"]: [] for d in docs}

    for u in selected_units:
        doc_id = u["document_id"]
        if doc_id not in doc_ordinal:
            continue
        doc = doc_by_id[doc_id]
        ord_num = doc_ordinal[doc_id]
        scoped_anchor = format_scoped_anchor(ord_num, u["anchor_code"])

        # Ensure absolute uniqueness even if duplicate local anchors ever occurred
        if scoped_anchor in exposed_anchors:
            scoped_anchor = f"{scoped_anchor}-{u['unit_index']}"

        exposed_anchors[scoped_anchor] = ExposedUnit(
            scoped_anchor=scoped_anchor,
            unit_id=u["id"],
            document_id=doc_id,
            document_name=doc["name"],
            file_ext=doc["file_ext"],
            page_no=int(u["page_no"]),
            heading_path=u["heading_path"],
            bbox=u["bbox"],
            content=u["content"],
        )

        meta_label = f"Page {u['page_no']}"
        if u["heading_path"]:
            meta_label = f"{meta_label} | {u['heading_path']}"
        blocks_by_doc[doc_id].append(f"[{scoped_anchor}] ({meta_label})\n{u['content']}")

    sections: list[str] = ["=== 已勾选来源文档清单 ==="]
    for item in source_manifest:
        sections.append(
            f"- {item['source_code']}: 《{item['document_name']}》 (页数: {item['page_count']}, 路径: {item['rel_path']})"
        )

    sections.append("\n=== 严格限定来源原文（每段开头方括号内为唯一溯源锚点） ===")
    for item in source_manifest:
        doc_id = item["document_id"]
        doc_blocks = blocks_by_doc.get(doc_id) or []
        sections.append(f"\n--- {item['source_code']}: 《{item['document_name']}》 ---")
        if doc_blocks:
            sections.append("\n\n".join(doc_blocks))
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
) -> PackedContext:
    """Pack only units belonging to scoped_source_ids into an anchor-annotated prompt context."""
    docs: list[dict[str, Any]] = []
    seen_ids: set[str] = set()
    for doc_id in scoped_source_ids:
        if doc_id in seen_ids:
            continue
        doc = db.get_document(doc_id)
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
            selected_units = []
            budget = zero_loss_token_limit
            for u in db.list_units_for_documents(valid_ids):
                if budget - u["token_count"] < 0 and selected_units:
                    break
                selected_units.append(u)
                budget -= u["token_count"]
        else:
            all_scoped = db.list_units_for_documents(valid_ids)
            by_doc_idx: dict[tuple[str, int], dict[str, Any]] = {
                (u["document_id"], u["unit_index"]): u for u in all_scoped
            }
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

    return build_packed_context_from_units(
        docs=docs,
        selected_units=selected_units,
        grounding_mode=mode,
    )
