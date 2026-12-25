"""PageIndex-inspired hierarchical document tree navigator for over-budget (tree_hybrid) retrieval."""

from __future__ import annotations

import json
import re
from dataclasses import dataclass, field
from typing import Any, Awaitable, Callable

from pydantic import BaseModel, Field

from app.parsers.base import format_scoped_anchor
from app.providers.gateway import ProviderGateway, ResolvedModelTarget
from app.retrieval.fts_search import search_scoped_units
from app.retrieval.hybrid_search import EmbedOverrideFn, hybrid_search_scoped_units
from app.storage.sqlite_db import NotebookDB

MAX_PAGES_PER_READ = 8
_QUERY_SPLIT_RE = re.compile(r"[\s,，。；;、！？?!：:()（）\[\]【】\"'`]+")
_JSON_FENCE_RE = re.compile(r"```(?:json)?\s*(\{.*?\})\s*```", re.DOTALL)
_BOILERPLATE_UNIT_RE = re.compile(
    r"(?:课件说明|本课件供教师|免责声明|版权声明|谢谢观看|感谢聆听|thank\s*you\s*for\s*watching)",
    re.IGNORECASE,
)
_OVERVIEW_QUERY_RE = re.compile(
    r"(?:整个|全部|所有|总体|概览|概括|总结|梳理|主要讲|讲了什么|讲什么|大纲|目录|框架|每章|各章|全书|课程|overview|summary|summarize|outline|all\s+chapters|what\s+does\s+this\s+cover)",
    re.IGNORECASE,
)

TREE_NAVIGATOR_SYSTEM_PROMPT = """你是文档目录树多步检索引导器（借鉴 PageIndex 思路）。
你将看到当前已勾选文档的章节目录树以及初步关键词检索摘要。
请像专业研究员一样，判断为精准回答用户问题应当翻阅哪些文档的哪些页码范围，并严格输出 JSON：
{
  "reasoning": "简要说明为什么选择这些章节和页码",
  "reads": [
    {"document_id": "doc_xxx", "page_start": 1, "page_end": 4, "reason": "查看对应章节指标"}
  ],
  "search_queries": ["补充关键词（可选，最多2个）"],
  "done": true
}
严格约束：
1. document_id 必须严格来自提供的已勾选文档清单，严禁编造或跨文档引用；
2. 单次 read 的页码跨度（page_end - page_start + 1）不得超过 8 页，最多返回 12 个 read 区间；遇到全课程/多文档总结或概览类问题时，请尽量覆盖每一份已勾选文档的核心内容页（避开末尾“课件说明”等版权页）；
3. 只输出合法 JSON 对象，不要附加额外解释。"""


def _is_boilerplate_unit(u: dict[str, Any]) -> bool:
    heading = str(u.get("heading_path") or "")
    head_text = str(u.get("content") or "")[:120]
    return bool(_BOILERPLATE_UNIT_RE.search(heading) or _BOILERPLATE_UNIT_RE.search(head_text))


def _is_overview_query(query: str) -> bool:
    return bool(_OVERVIEW_QUERY_RE.search(query or ""))


class PageReadRequest(BaseModel):
    document_id: str
    page_start: int = Field(ge=1)
    page_end: int = Field(ge=1)
    reason: str = ""


class TreeNavigationPlan(BaseModel):
    reasoning: str = ""
    reads: list[PageReadRequest] = Field(default_factory=list)
    search_queries: list[str] = Field(default_factory=list)
    done: bool = True


TreeNavigatorOverrideFn = Callable[
    [str, str, list[dict[str, Any]]],
    Awaitable[TreeNavigationPlan | dict[str, Any]],
]


@dataclass
class TreeNavigationResult:
    units: list[dict[str, Any]] = field(default_factory=list)
    trace_steps: list[dict[str, str]] = field(default_factory=list)
    selected_ranges: list[dict[str, Any]] = field(default_factory=list)
    used_llm_navigator: bool = False
    used_vector_rrf: bool = False
    prompt_tokens: int = 0
    completion_tokens: int = 0


def _extract_json_object(raw: str) -> dict[str, Any] | None:
    text = raw.strip()
    if not text:
        return None
    fenced = _JSON_FENCE_RE.search(text)
    if fenced:
        text = fenced.group(1)
    else:
        first = text.find("{")
        last = text.rfind("}")
        if first != -1 and last > first:
            text = text[first : last + 1]
    try:
        parsed = json.loads(text)
        return parsed if isinstance(parsed, dict) else None
    except Exception:
        return None


def get_scoped_doc_tree(
    db: NotebookDB,
    scoped_source_ids: list[str],
    document_id: str,
) -> list[dict[str, Any]]:
    """Return hierarchical doc_tree_nodes ONLY if document_id is in scoped_source_ids."""
    if document_id not in scoped_source_ids:
        return []
    return db.list_tree_nodes(document_id)


def read_scoped_source_pages(
    db: NotebookDB,
    scoped_source_ids: list[str],
    document_id: str,
    page_start: int,
    page_end: int,
    *,
    source_ordinal: int | None = None,
) -> list[dict[str, Any]]:
    """Read continuous pages (strictly capped at 8 pages) ONLY inside scoped_source_ids."""
    if document_id not in scoped_source_ids:
        return []
    start = max(1, int(page_start))
    end = min(start + MAX_PAGES_PER_READ - 1, max(start, int(page_end)))
    units = db.list_units_by_page_range(document_id, start, end)
    if source_ordinal is not None:
        for u in units:
            u["scoped_anchor"] = format_scoped_anchor(source_ordinal, u["anchor_code"])
    return units


def serialize_doc_tree(
    db: NotebookDB,
    document_id: str,
    *,
    source_code: str = "",
    document_name: str = "",
    max_nodes: int = 60,
    nodes: list[dict[str, Any]] | None = None,
) -> str:
    """Serialize doc_tree_nodes into a compact PageIndex-style indented chapter tree."""
    if nodes is None:
        nodes = db.list_tree_nodes(document_id)
    header_prefix = f"[{source_code} | {document_id}]" if source_code else f"[{document_id}]"
    title_label = f"《{document_name}》" if document_name else document_id
    lines = [f"{header_prefix} {title_label} 目录树:"]
    if not nodes:
        lines.append("  (无目录树节点)")
        return "\n".join(lines)

    for node in nodes[:max_nodes]:
        level = max(1, int(node.get("level") or 1))
        indent = "  " * level
        p_start = int(node.get("page_start") or 1)
        p_end = int(node.get("page_end") or p_start)
        page_span = f"第 {p_start} 页" if p_start == p_end else f"第 {p_start}-{p_end} 页"
        tok = int(node.get("token_count") or 0)
        summary = " ".join(str(node.get("summary") or "").split())[:90]
        summary_part = f" :: {summary}" if summary else ""
        lines.append(
            f"{indent}- [{node['id']}] {node['title']} ({page_span}, ~{tok} tok){summary_part}"
        )
    if len(nodes) > max_nodes:
        lines.append(f"  ... (其余 {len(nodes) - max_nodes} 个章节节点已省略)")
    return "\n".join(lines)


def _extract_scoring_tokens(query: str) -> list[str]:
    tokens: list[str] = []
    seen: set[str] = set()
    for part in _QUERY_SPLIT_RE.split(query.strip()):
        p = part.strip().lower()
        if not p:
            continue
        if p not in seen:
            seen.add(p)
            tokens.append(p)
        # Generate CJK bigrams for Chinese queries without spaces
        if any("\u4e00" <= ch <= "\u9fff" for ch in p) and len(p) >= 2:
            for i in range(len(p) - 1):
                bg = p[i : i + 2]
                if bg not in seen:
                    seen.add(bg)
                    tokens.append(bg)
    return tokens[:32]


def rank_tree_nodes_locally(
    nodes: list[dict[str, Any]],
    query: str,
) -> list[tuple[float, dict[str, Any]]]:
    """Deterministically rank chapter tree nodes by lexical relevance to query."""
    tokens = _extract_scoring_tokens(query)
    if not tokens:
        return [(0.0, n) for n in nodes]

    scored: list[tuple[float, dict[str, Any]]] = []
    for node in nodes:
        title_lower = str(node.get("title") or "").lower()
        summary_lower = str(node.get("summary") or "").lower()
        score = 0.0
        for tok in tokens:
            weight = 1.5 if len(tok) >= 3 else 1.0
            if tok in title_lower:
                score += 3.0 * weight
            if tok in summary_lower:
                score += 1.0 * weight
        if score > 0:
            # Slight preference for more specific (deeper) matching chapter nodes
            score += 0.1 * min(4, int(node.get("level") or 1))
            scored.append((score, node))

    scored.sort(key=lambda pair: (-pair[0], int(pair[1].get("sort_order") or 0)))
    return scored


async def navigate_scoped_trees(
    *,
    db: NotebookDB,
    scoped_source_ids: list[str],
    query: str,
    token_budget: int = 48000,
    gateway: ProviderGateway | None = None,
    target: ResolvedModelTarget | None = None,
    use_llm: bool = True,
    navigator_override: TreeNavigatorOverrideFn | None = None,
    max_rounds: int = 2,
    pricing_overrides: dict[str, dict[str, float]] | None = None,
    embed_override: EmbedOverrideFn | None = None,
) -> TreeNavigationResult:
    """Multi-step PageIndex chapter-tree + FTS5 hybrid navigator strictly inside scoped_source_ids."""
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

    if not docs:
        return TreeNavigationResult()

    valid_ids = [d["id"] for d in docs]
    valid_id_set = set(valid_ids)
    doc_by_id = {d["id"]: d for d in docs}
    doc_ordinal = {d["id"]: idx for idx, d in enumerate(docs, start=1)}

    trace_steps: list[dict[str, str]] = []
    selected_ranges: list[dict[str, Any]] = []
    picked_units: dict[str, dict[str, Any]] = {}
    used_tokens = 0
    total_prompt_tokens = 0
    total_completion_tokens = 0
    used_llm_nav = False

    def _add_unit(u: dict[str, Any], *, max_budget: int | None = None) -> bool:
        nonlocal used_tokens
        if u["document_id"] not in valid_id_set:
            return False
        uid = u["id"]
        if uid in picked_units:
            return True
        u_tok = int(u.get("token_count") or 0)
        cap = token_budget if max_budget is None else min(token_budget, max_budget)
        if used_tokens + u_tok > cap and picked_units:
            return False
        picked_units[uid] = u
        used_tokens += u_tok
        return True

    def _add_page_units_prioritized(
        page_units: list[dict[str, Any]],
        *,
        body_cap: int | None = None,
    ) -> None:
        """Add slide/body units before verbose speaker notes so notes never starve multi-doc slides."""
        body = [u for u in page_units if u.get("unit_type") != "slide_notes"]
        notes = [u for u in page_units if u.get("unit_type") == "slide_notes"]
        for u in body:
            _add_unit(u, max_budget=body_cap)
        # In multi-doc mode, keep 35% of budget reserved for body coverage across all scoped docs
        notes_cap = int(token_budget * 0.65) if len(docs) > 1 else token_budget
        for u in notes:
            _add_unit(u, max_budget=notes_cap)

    initial_body_cap = int(token_budget * 0.80) if len(docs) > 1 else token_budget
    max_reads = min(12, max(4, len(docs)))

    # Step 1: Serialize scoped document chapter trees & perform initial FTS5 probe
    trees_sections: list[str] = []
    nodes_by_doc: dict[str, list[dict[str, Any]]] = {}
    for d in docs:
        doc_nodes = db.list_tree_nodes(d["id"])
        nodes_by_doc[d["id"]] = doc_nodes
        sc = f"S{doc_ordinal[d['id']]}"
        trees_sections.append(
            serialize_doc_tree(
                db,
                d["id"],
                source_code=sc,
                document_name=d["name"],
                nodes=doc_nodes,
            )
        )

    trees_text = "\n\n".join(trees_sections)
    doc_label = "、".join(f"《{d['name']}》" for d in docs[:3])
    if len(docs) > 3:
        doc_label += f" 等 {len(docs)} 份文档"
    trace_steps.append(
        {
            "stage": "reading_tree",
            "detail": f"正在检索 {doc_label} 的章节目录树与索引...",
        }
    )

    hybrid_res = await hybrid_search_scoped_units(
        db=db,
        query=query,
        scoped_source_ids=valid_ids,
        gateway=gateway,
        top_k=16,
        pricing_overrides=pricing_overrides,
        embed_override=embed_override,
    )
    fts_hits = hybrid_res.units
    if hybrid_res.used_vector:
        trace_steps.append(
            {
                "stage": "retrieving",
                "detail": (
                    f"已启用目录树 + FTS5 + 云端向量 RRF 混合召回"
                    f"（模型：{hybrid_res.model_id}，关键词 {hybrid_res.fts_count} 条 / 语义 {hybrid_res.vector_count} 条）"
                ),
            }
        )
    fts_preview = [
        {
            "document_id": h["document_id"],
            "document_name": h["document_name"],
            "page_no": h["page_no"],
            "heading_path": h["heading_path"],
            "snippet": h["content"][:180],
        }
        for h in fts_hits[:10]
    ]

    # Step 2: LLM / Override PageIndex multi-step navigation
    planned_reads: list[PageReadRequest] = []
    extra_queries: list[str] = []

    if navigator_override is not None or (use_llm and gateway is not None and target is not None):
        collected_preview = ""
        for round_idx in range(1, max(1, max_rounds) + 1):
            plan: TreeNavigationPlan | None = None
            if navigator_override is not None:
                raw_plan = await navigator_override(query, trees_text, fts_preview)
                if isinstance(raw_plan, TreeNavigationPlan):
                    plan = raw_plan
                elif isinstance(raw_plan, dict):
                    plan = TreeNavigationPlan.model_validate(raw_plan)
                used_llm_nav = True
            elif gateway is not None and target is not None:
                user_msg_parts = [
                    f"=== 用户问题 ===\n{query}",
                    f"=== 已勾选文档目录树 ===\n{trees_text}",
                ]
                if fts_preview:
                    user_msg_parts.append(
                        "=== FTS5 初步命中片段 ===\n"
                        + json.dumps(fts_preview, ensure_ascii=False)
                    )
                if collected_preview:
                    user_msg_parts.append(
                        f"=== 第 {round_idx - 1} 轮已精读页摘要 ===\n{collected_preview}"
                    )
                try:
                    comp = await gateway.complete_chat(
                        target=target,
                        messages=[
                            {"role": "system", "content": TREE_NAVIGATOR_SYSTEM_PROMPT},
                            {"role": "user", "content": "\n\n".join(user_msg_parts)},
                        ],
                        temperature=0.0,
                        json_mode=True,
                        timeout=45.0,
                    )
                    total_prompt_tokens += comp.prompt_tokens
                    total_completion_tokens += comp.completion_tokens
                    parsed_dict = _extract_json_object(comp.content)
                    if parsed_dict is not None:
                        plan = TreeNavigationPlan.model_validate(parsed_dict)
                        used_llm_nav = True
                except Exception:
                    plan = None

            if plan is None:
                break

            round_snippets: list[str] = []
            for req in plan.reads[:max_reads]:
                if req.document_id not in valid_id_set:
                    continue
                doc_meta = doc_by_id[req.document_id]
                max_p = max(1, int(doc_meta.get("page_count") or 1))
                p_start = max(1, min(max_p, req.page_start))
                p_end = max(p_start, min(max_p, p_start + MAX_PAGES_PER_READ - 1, req.page_end))
                planned_reads.append(
                    PageReadRequest(
                        document_id=req.document_id,
                        page_start=p_start,
                        page_end=p_end,
                        reason=req.reason,
                    )
                )
                page_units = read_scoped_source_pages(
                    db,
                    valid_ids,
                    req.document_id,
                    p_start,
                    p_end,
                    source_ordinal=doc_ordinal[req.document_id],
                )
                _add_page_units_prioritized(page_units, body_cap=initial_body_cap)
                for u in page_units:
                    if u.get("unit_type") != "slide_notes" and len(round_snippets) < 12:
                        round_snippets.append(
                            f"[{doc_meta['name']} P{u['page_no']}] {u['content'][:160]}"
                        )
                selected_ranges.append(
                    {
                        "document_id": req.document_id,
                        "document_name": doc_meta["name"],
                        "page_start": p_start,
                        "page_end": p_end,
                        "reason": req.reason or "目录树定位精读",
                    }
                )
                page_desc = (
                    f"第 {p_start} 页" if p_start == p_end else f"第 {p_start}~{p_end} 页"
                )
                trace_steps.append(
                    {
                        "stage": "reading_tree",
                        "detail": f"正在阅读《{doc_meta['name']}》{page_desc}...",
                    }
                )

            for sq in plan.search_queries[:2]:
                sq_clean = sq.strip()
                if sq_clean and sq_clean not in extra_queries:
                    extra_queries.append(sq_clean)
                    for h in search_scoped_units(db, sq_clean, valid_ids, top_k=8):
                        _add_unit(h)

            if plan.done or navigator_override is not None or used_tokens >= int(token_budget * 0.8):
                break
            collected_preview = "\n".join(round_snippets)

    # Step 3: Local PageIndex chapter ranking + FTS5 hybrid fallback/enrichment
    if not planned_reads:
        # Rank chapter nodes across all scoped documents once per document
        ranked_global: list[tuple[float, str, dict[str, Any]]] = []
        for doc_id, doc_nodes in nodes_by_doc.items():
            for score, node in rank_tree_nodes_locally(doc_nodes, query):
                if score > 0:
                    ranked_global.append((score, doc_id, node))
        ranked_global.sort(key=lambda t: (-t[0], int(t[2].get("sort_order") or 0)))

        visited_page_spans: set[tuple[str, int, int]] = set()
        for _score, doc_id, node in ranked_global[:max_reads]:
            doc_meta = doc_by_id[doc_id]
            max_p = max(1, int(doc_meta.get("page_count") or 1))
            p_start = max(1, min(max_p, int(node.get("page_start") or 1)))
            p_end = max(
                p_start,
                min(max_p, p_start + MAX_PAGES_PER_READ - 1, int(node.get("page_end") or p_start)),
            )
            span_key = (doc_id, p_start, p_end)
            if span_key in visited_page_spans:
                continue
            visited_page_spans.add(span_key)
            page_units = read_scoped_source_pages(
                db,
                valid_ids,
                doc_id,
                p_start,
                p_end,
                source_ordinal=doc_ordinal[doc_id],
            )
            _add_page_units_prioritized(page_units, body_cap=initial_body_cap)
            selected_ranges.append(
                {
                    "document_id": doc_id,
                    "document_name": doc_meta["name"],
                    "page_start": p_start,
                    "page_end": p_end,
                    "reason": f"匹配章节：{node['title']}",
                }
            )
            page_desc = f"第 {p_start} 页" if p_start == p_end else f"第 {p_start}~{p_end} 页"
            trace_steps.append(
                {
                    "stage": "reading_tree",
                    "detail": f"正在按目录树阅读《{doc_meta['name']}》{page_desc}（{node['title']}）...",
                }
            )

    # Always merge FTS5 hits (preferring body units over verbose speaker notes) if budget allows
    if fts_hits:
        hit_pages_by_doc: dict[str, set[int]] = {}
        body_hits = [h for h in fts_hits if h.get("unit_type") != "slide_notes"]
        note_hits = [h for h in fts_hits if h.get("unit_type") == "slide_notes"]
        for hit in body_hits:
            _add_unit(hit, max_budget=initial_body_cap)
            hit_pages_by_doc.setdefault(hit["document_id"], set()).add(int(hit["page_no"]))
        notes_cap = int(token_budget * 0.65) if len(docs) > 1 else token_budget
        for hit in note_hits:
            _add_unit(hit, max_budget=notes_cap)
            hit_pages_by_doc.setdefault(hit["document_id"], set()).add(int(hit["page_no"]))
        for doc_id, pages in hit_pages_by_doc.items():
            for p in sorted(pages)[:3]:
                page_units = read_scoped_source_pages(
                    db, valid_ids, doc_id, p, p, source_ordinal=doc_ordinal[doc_id]
                )
                _add_page_units_prioritized(page_units, body_cap=initial_body_cap)

    # Multi-document balanced coverage pass:
    # Ensure every scoped document with text gets core non-boilerplate body coverage
    # (especially vital for multi-chapter PPTX sets or overview queries so no chapter is falsely missed).
    overview_mode = _is_overview_query(query)
    if len(docs) > 1 or overview_mode or not picked_units:
        meaningful_body_counts: dict[str, int] = {d["id"]: 0 for d in docs}
        for u in picked_units.values():
            if u.get("unit_type") != "slide_notes" and not _is_boilerplate_unit(u):
                meaningful_body_counts[u["document_id"]] = (
                    meaningful_body_counts.get(u["document_id"], 0) + 1
                )

        target_balance_docs = [
            d
            for d in docs
            if int(d.get("token_count") or 0) > 0
            and (
                meaningful_body_counts.get(d["id"], 0) == 0
                or (overview_mode and meaningful_body_counts.get(d["id"], 0) < 4)
            )
        ]

        if target_balance_docs and used_tokens < token_budget:
            remaining_budget = max(0, token_budget - used_tokens)
            per_doc_budget = max(800, remaining_budget // max(1, len(target_balance_docs)))
            balanced_count = 0

            for d in target_balance_docs:
                if used_tokens >= token_budget:
                    break
                doc_id = d["id"]
                all_doc_meta = db.list_unit_metadata(doc_id)
                body_meta = [u for u in all_doc_meta if u.get("unit_type") != "slide_notes"]
                if not body_meta:
                    body_meta = all_doc_meta
                non_boiler = [u for u in body_meta if not _is_boilerplate_unit(u)]
                candidates = non_boiler if non_boiler else body_meta
                if not candidates:
                    continue

                total_c = len(candidates)
                selected_indices: list[int] = []
                for i in range(min(3, total_c)):
                    selected_indices.append(i)
                if total_c > 3:
                    step = max(1.0, (total_c - 3) / 10.0)
                    pos = 3.0
                    while int(pos) < total_c and len(selected_indices) < 18:
                        idx_int = int(pos)
                        if idx_int not in selected_indices:
                            selected_indices.append(idx_int)
                        pos += step
                    for i in range(total_c):
                        if i not in selected_indices:
                            selected_indices.append(i)

                planned_ids: list[str] = []
                doc_planned_tok = 0
                for idx_c in selected_indices:
                    meta_u = candidates[idx_c]
                    if meta_u["id"] in picked_units:
                        continue
                    u_tok = int(meta_u.get("token_count") or 0)
                    if planned_ids and doc_planned_tok + u_tok > per_doc_budget:
                        continue
                    if used_tokens + doc_planned_tok + u_tok > token_budget and (
                        picked_units or planned_ids
                    ):
                        if token_budget - (used_tokens + doc_planned_tok) < 64:
                            break
                        continue
                    planned_ids.append(meta_u["id"])
                    doc_planned_tok += u_tok

                if not planned_ids:
                    continue
                hydrated_map = db.list_units_by_ids(planned_ids)
                doc_added_any = False
                for uid in planned_ids:
                    full_u = hydrated_map.get(uid)
                    if full_u is None:
                        continue
                    if _add_unit(full_u):
                        doc_added_any = True
                    elif token_budget - used_tokens < 64:
                        break
                if doc_added_any:
                    balanced_count += 1

            if balanced_count > 0:
                trace_steps.append(
                    {
                        "stage": "reading_tree",
                        "detail": f"已为 {balanced_count} 份已勾选文档补充均衡核心章节内容...",
                    }
                )

    # Final fallback: if still empty, load opening pages per scoped doc
    if not picked_units:
        for d in docs:
            max_p = max(1, min(4, int(d.get("page_count") or 1)))
            for u in read_scoped_source_pages(
                db, valid_ids, d["id"], 1, max_p, source_ordinal=doc_ordinal[d["id"]]
            ):
                if not _add_unit(u) and picked_units:
                    break

    ordered_units = sorted(
        picked_units.values(),
        key=lambda u: (
            doc_ordinal.get(u["document_id"], 9999),
            int(u.get("page_no") or 1),
            int(u.get("unit_index") or 0),
        ),
    )

    return TreeNavigationResult(
        units=ordered_units,
        trace_steps=trace_steps,
        selected_ranges=selected_ranges,
        used_llm_navigator=used_llm_nav,
        used_vector_rrf=hybrid_res.used_vector,
        prompt_tokens=total_prompt_tokens,
        completion_tokens=total_completion_tokens,
    )
