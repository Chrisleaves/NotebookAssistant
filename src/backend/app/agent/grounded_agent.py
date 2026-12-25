"""Strict-grounding Agent: Zero-Loss injection, scoped read-only tools, and refusal guardrails."""

from __future__ import annotations

import asyncio
import base64
import io
import logging
from dataclasses import dataclass
from pathlib import Path
from typing import Any, AsyncIterator, Callable

import pymupdf
from PIL import Image

from app.agent.citation_verifier import StreamingCitationRewriter
from app.agent.critic_node import CriticOverrideFn, run_critic_verification
from app.core.envelope import AppError
from app.core.security import resolve_safe_path
from app.core.token_counter import count_tokens, estimate_cost_usd
from app.parsers.pptx_parser import get_pptx_media_dir, load_pptx_media_manifest
from app.parsers.pptx_renderer import get_cached_pptx_pdf
from app.providers.gateway import ProviderGateway, ResolvedModelTarget, StreamDelta
from app.retrieval.context_packer import (
    PackedContext,
    build_doc_outline_summaries,
    build_packed_context_from_units,
    format_page_anchor,
    pack_scoped_context,
)
from app.retrieval.fts_search import search_scoped_units
from app.retrieval.hybrid_search import EmbedOverrideFn
from app.retrieval.router import choose_grounding_mode
from app.retrieval.tree_navigator import (
    TreeNavigatorOverrideFn,
    get_scoped_doc_tree,
    navigate_scoped_trees,
    read_scoped_source_pages,
)
from app.storage.sqlite_db import NotebookDB

logger = logging.getLogger(__name__)

GROUNDED_SYSTEM_PROMPT = """你是 NotebookAssistant 的专业知识研读与教学助教。你的核心目标不是充当“原文复读机”，而是在严格守住来源事实底线的前提下，帮助用户真正理解、消化并运用所勾选资料中的知识。

请严格遵守以下 6 条工作准则：
1. 【事实严格溯源，拒绝机械复读】
   - 所有概念定义、公式定理、实验数据、技术参数与文档结论，必须严格源自下文提供的“严格限定来源原文”，严禁调用预训练记忆编造原文中不存在的外部事实、数字或结论。
   - 表达时应主动进行结构化提炼、要点归纳、跨页综合或逻辑重组，用清晰自然的语言讲透核心意思，切忌大段照抄或机械复述原文词句。
2. 【拓展与举例：依规原创，显式分层】
   - 当用户要求“举个具体例子”“通俗解释”“对比说明”“做一道演示计算”或提出基于原文的应用性/拓展性问题时：
     a) 必须先锚定依据：简明点出所依据的原文定义、公式、原理或分类标准，并附页级锚点（如 [S1-P4]）；
     b) 必须构造贴合的新例，禁止只复读旧例：严格按照原文规则自行构造一个具体、易懂、可验证的新示例并给出关键推导过程（例如按原文公式对新输入逐步演算，或按原文架构层级套入具体场景说明），绝不能仅把原文已有的例子原样照抄一遍了事；
     c) 显式区分事实与推演：所有自行构造的示例、类比或推演，必须使用明确前缀（如“示例推演（基于上述原文规则）：”），且严禁为自造示例编造或粘贴原文页码锚点，以免误导用户以为该例子写在原文档里；若原文也附带了例子，可简短对照说明对应关系。
3. 【页级精简引用规范】
   - 仅在源自文档的核心论断、公式、数据或要点末尾标注 1–2 个最关键的合法页级锚点（例如 [S1-P4]、[S2-SL5]、[N1-L10]），同一页切勿重复刷屏标注，绝对不可编造上下文中不存在的锚点编号。
4. 【知识边界与无依据拒答】
   - 若用户提问的核心对象在当前勾选的来源原文中完全缺乏依据，必须明确回复：“当前勾选的来源文件中未提及相关内容”，并列出你已查阅的来源文件名及缺失的关键信息点，严禁猜测编造。
   - 若问题部分有依据、部分超出来源范围，先完整回答来源可支撑的部分，再客观说明当前勾选来源未涉及的细节。
5. 【多模态图文协同】
   - 若上下文附带扫描页或幻灯片图像，请结合图像中的流程图、架构图、表格与公式进行解读，并在引用该页图示信息时标注对应的页码锚点。
6. 【适配右侧研读栏的精炼排版】
   - 使用与用户提问一致的语言；回答先给直接结论，再分点展开（善用加粗关键词、编号步骤与紧凑 Markdown 表格），段落简短清晰，便于侧栏扫读与一键存为笔记。"""

_MULTIMODAL_MODEL_HINTS = (
    "gpt-4o",
    "gpt-4.1",
    "gpt-5",
    "o1",
    "o3",
    "o4",
    "claude-3",
    "claude-4",
    "gemini",
    "mimo-v2",
    "qwen-vl",
    "qwen2.5-vl",
    "qwen3-vl",
    "qwen-omni",
    "qvq",
    "glm-4v",
    "glm-4.5v",
    "glm-4.6v",
    "doubao-1.5-vision",
    "doubao-seed",
    "hunyuan-vision",
    "hunyuan-turbos-vision",
    "moonshot-v1-vision",
    "kimi-k2.5",
    "kimi-k3",
    "minimax-m3",
    "minimax-m4",
    "ernie-4.5-vl",
    "ernie-x1-vl",
    "vision",
    "-vl",
)


def is_likely_multimodal_model(model_name: str) -> bool:
    lower = (model_name or "").strip().lower()
    if not lower:
        return False
    if "deepseek-chat" in lower or "deepseek-reasoner" in lower:
        return False
    return any(hint in lower for hint in _MULTIMODAL_MODEL_HINTS)


def _render_scanned_page_images_sync(
    notebook_root: Path,
    scoped_docs: list[dict[str, Any]],
    *,
    max_pages: int = 6,
    dpi: int = 110,
) -> tuple[list[tuple[str, str]], set[tuple[str, int]]]:
    """Lightweight round-robin rasterization of image-heavy/scanned pages across scoped docs.

    Returns (attached_images, attached_page_keys) so context_packer only exposes placeholders
    for pages whose images were actually attached. For PPTX, prefers cached rendered slides.pdf
    JPEG (full visual slide, ~80 KB) instead of raw background/embedded PNGs.
    """
    per_doc_queues: list[
        tuple[int, dict[str, Any], Path, list[int], Path | None, dict[int, list[dict[str, Any]]] | None]
    ] = []
    for doc_idx, doc in enumerate(scoped_docs, start=1):
        scanned = [int(p) for p in (doc.get("scanned_pages") or []) if int(p) >= 1]
        if not scanned:
            continue
        file_ext = str(doc.get("file_ext") or "").lower()
        if file_ext not in (".pdf", ".pptx"):
            continue
        try:
            abs_path = resolve_safe_path(notebook_root, doc["rel_path"])
        except AppError:
            continue
        if not abs_path.exists() or not abs_path.is_file():
            continue
        rendered_pdf: Path | None = None
        by_page: dict[int, list[dict[str, Any]]] | None = None
        if file_ext == ".pptx":
            cached = get_cached_pptx_pdf(
                notebook_root, doc["id"], expected_sha256=doc.get("sha256") or None
            )
            if cached is not None and cached.pdf_path is not None and cached.pdf_path.is_file():
                rendered_pdf = cached.pdf_path
            else:
                manifest = load_pptx_media_manifest(notebook_root, doc["id"], pptx_path=abs_path)
                by_page = {}
                for item in manifest:
                    by_page.setdefault(int(item["page_no"]), []).append(item)
                scanned = [p for p in scanned if by_page.get(p)]
                if not scanned:
                    continue
        per_doc_queues.append((doc_idx, doc, abs_path, list(scanned), rendered_pdf, by_page))

    if not per_doc_queues:
        return [], set()

    # Round-robin pick up to max_pages across all scoped docs
    chosen: list[
        tuple[int, dict[str, Any], Path, int, Path | None, dict[int, list[dict[str, Any]]] | None]
    ] = []
    cursors = [0] * len(per_doc_queues)
    while len(chosen) < max_pages:
        progressed = False
        for q_i, (doc_idx, doc, abs_path, pages, rendered_pdf, by_page) in enumerate(per_doc_queues):
            if len(chosen) >= max_pages:
                break
            cur = cursors[q_i]
            if cur < len(pages):
                chosen.append((doc_idx, doc, abs_path, pages[cur], rendered_pdf, by_page))
                cursors[q_i] = cur + 1
                progressed = True
        if not progressed:
            break

    # Group chosen PDF/rendered-PPTX pages by doc so each PDF is opened at most once
    attached_map: dict[tuple[int, int], tuple[str, str]] = {}
    pdf_batches: dict[int, tuple[dict[str, Any], Path, str, list[int]]] = {}

    for doc_idx, doc, abs_path, page_no, rendered_pdf, by_page in chosen:
        file_ext = str(doc.get("file_ext") or "").lower()
        if file_ext == ".pdf":
            pdf_batches.setdefault(doc_idx, (doc, abs_path, ".pdf", []))[3].append(page_no)
        elif file_ext == ".pptx" and rendered_pdf is not None:
            pdf_batches.setdefault(doc_idx, (doc, rendered_pdf, ".pptx", []))[3].append(page_no)
        elif file_ext == ".pptx" and by_page is not None:
            media_dir = get_pptx_media_dir(notebook_root, doc["id"])
            imgs = by_page.get(page_no) or []
            if not imgs:
                continue
            # Prefer non-first (non-background) largest image when multiple images exist on the slide
            candidates = imgs[1:] if len(imgs) > 1 else imgs
            best_img = max(
                candidates,
                key=lambda it: int(it.get("width") or 0) * int(it.get("height") or 0),
            )
            img_path = media_dir / best_img["filename"]
            if not img_path.is_file():
                continue
            try:
                with Image.open(img_path) as pil_img:
                    buf = io.BytesIO()
                    pil_img.convert("RGB").save(buf, format="JPEG", quality=80, optimize=True)
                    b64 = base64.b64encode(buf.getvalue()).decode("ascii")
                anchor = format_page_anchor(doc_idx, page_no, file_ext)
                attached_map[(doc_idx, page_no)] = (
                    f"[{anchor}] 《{doc['name']}》第 {page_no} 页",
                    f"data:image/jpeg;base64,{b64}",
                )
            except Exception:
                continue

    try:
        for doc_idx, (doc, pdf_file_path, anchor_ext, page_nos) in pdf_batches.items():
            pdf_doc = None
            try:
                pdf_doc = pymupdf.open(str(pdf_file_path))
                for page_no in page_nos:
                    if page_no < 1 or page_no > pdf_doc.page_count:
                        continue
                    page = pdf_doc.load_page(page_no - 1)
                    pix = page.get_pixmap(dpi=dpi, alpha=False)
                    jpg_bytes = pix.tobytes("jpeg", jpg_quality=80)
                    b64 = base64.b64encode(jpg_bytes).decode("ascii")
                    anchor = format_page_anchor(doc_idx, page_no, anchor_ext)
                    attached_map[(doc_idx, page_no)] = (
                        f"[{anchor}] 《{doc['name']}》第 {page_no} 页",
                        f"data:image/jpeg;base64,{b64}",
                    )
            except Exception as exc:
                logger.debug("Skipping multimodal page render for %s: %s", doc["name"], exc)
            finally:
                if pdf_doc is not None:
                    pdf_doc.close()
    finally:
        if pdf_batches:
            try:
                pymupdf.TOOLS.store_shrink(100)
            except Exception:
                pass

    attached_list: list[tuple[str, str]] = []
    attached_page_keys: set[tuple[str, int]] = set()
    for doc_idx, doc, _abs_path, page_no, _rpdf, _by_page in chosen:
        if (doc_idx, page_no) in attached_map:
            attached_list.append(attached_map[(doc_idx, page_no)])
            attached_page_keys.add((doc["id"], page_no))
    return attached_list, attached_page_keys

EMPTY_SCOPE_REFUSAL = (
    "当前未勾选任何有效来源文件，无法基于资料作答。"
    "请先在左侧项目树中勾选至少一份已解析完成的来源文档后再提问。"
)


@dataclass
class GroundedDeps:
    """Dependency container enforcing notebook_id & scoped_source_ids boundaries for read-only tools."""

    notebook_id: str
    scoped_source_ids: list[str]
    db: NotebookDB
    zero_loss_token_limit: int = 48000


# ----------------------------------------------------------------------
# Scoped Read-Only Tool Functions (code-level SQL scope isolation)
# ----------------------------------------------------------------------
def tool_list_scoped_sources(deps: GroundedDeps) -> list[dict[str, Any]]:
    """List metadata ONLY for documents explicitly inside deps.scoped_source_ids."""
    if not deps.scoped_source_ids:
        return []
    placeholders = ",".join("?" for _ in deps.scoped_source_ids)
    with deps.db.connect() as conn:
        rows = conn.execute(
            f"""
            SELECT id, name, rel_path, file_ext, page_count, token_count, index_status
            FROM documents
            WHERE id IN ({placeholders})
            ORDER BY rel_path ASC
            """,
            deps.scoped_source_ids,
        ).fetchall()
    return [dict(r) for r in rows]


def tool_get_doc_tree(deps: GroundedDeps, document_id: str) -> list[dict[str, Any]]:
    """Return hierarchical TOC tree nodes ONLY if document_id is in deps.scoped_source_ids."""
    return get_scoped_doc_tree(deps.db, deps.scoped_source_ids, document_id)


def tool_search_scoped_chunks(
    deps: GroundedDeps,
    query: str,
    top_k: int = 12,
) -> list[dict[str, Any]]:
    """Search FTS5 trigram index strictly restricted to deps.scoped_source_ids."""
    hits = search_scoped_units(deps.db, query, deps.scoped_source_ids, top_k=top_k)
    return [
        {
            "unit_id": h["unit_id"],
            "document_id": h["document_id"],
            "document_name": h["document_name"],
            "anchor_code": h["anchor_code"],
            "page_no": h["page_no"],
            "heading_path": h["heading_path"],
            "snippet": h["content"][:300],
        }
        for h in hits
    ]


def tool_read_source_pages(
    deps: GroundedDeps,
    document_id: str,
    page_start: int,
    page_end: int,
) -> list[dict[str, Any]]:
    """Read continuous pages (max 8 pages per call) strictly inside deps.scoped_source_ids."""
    units = read_scoped_source_pages(
        deps.db, deps.scoped_source_ids, document_id, page_start, page_end
    )
    return [
        {
            "unit_id": u["unit_id"],
            "document_id": u["document_id"],
            "anchor_code": u["anchor_code"],
            "page_no": u["page_no"],
            "heading_path": u["heading_path"],
            "content": u["content"],
        }
        for u in units
    ]


def build_chat_messages(
    *,
    packed: PackedContext,
    history: list[dict[str, Any]],
    query: str,
    attached_page_images: list[tuple[str, str]] | None = None,
) -> list[dict[str, Any]]:
    """Construct OpenAI-compatible message list injecting scoped page evidence, concise history, and optional page images."""
    messages: list[dict[str, Any]] = [
        {"role": "system", "content": GROUNDED_SYSTEM_PROMPT},
    ]

    # Include recent prior conversation turns (up to last 6 messages) for multi-turn continuity
    for msg in history[-6:]:
        role = msg.get("role")
        content = (msg.get("content") or "").strip()
        if role in ("user", "assistant") and content:
            messages.append({"role": role, "content": content})

    user_prompt = (
        f"{packed.context_text}\n\n"
        f"=== 用户问题 ===\n{query.strip()}\n\n"
        "请严格仅基于上述已勾选来源原文回答，每条核心结论仅标注 1–2 个最关键的页码锚点（如 [S1-P1] 或 [S1-SL5]），同一页切勿重复刷屏标注。"
        "若来源中无相关依据，请直接声明“当前勾选的来源文件中未提及相关内容”并列出已查阅文档名。"
    )
    if attached_page_images:
        content_parts: list[dict[str, Any]] = [{"type": "text", "text": user_prompt}]
        for label, data_uri in attached_page_images:
            content_parts.append({"type": "text", "text": f"附图（可直接结合图中内容并引用对应页码锚点）：{label}"})
            content_parts.append({"type": "image_url", "image_url": {"url": data_uri}})
        messages.append({"role": "user", "content": content_parts})
    else:
        messages.append({"role": "user", "content": user_prompt})
    return messages


def build_no_evidence_refusal(packed: PackedContext) -> str:
    if not packed.source_manifest:
        return EMPTY_SCOPE_REFUSAL
    doc_names = "、".join(f"《{item['document_name']}》" for item in packed.source_manifest)
    return (
        f"当前勾选的来源文件中未提及相关内容。\n\n"
        f"- **已查阅文档**：{doc_names}\n"
        f"- **说明**：上述勾选文档中尚未提取到可供作答的有效正文依据，请确认文档已完成解析或勾选包含相关内容的来源。"
    )


StreamOverrideFn = Callable[
    [ResolvedModelTarget, list[dict[str, Any]]],
    AsyncIterator[StreamDelta],
]


async def run_grounded_chat_stream(
    *,
    db: NotebookDB,
    gateway: ProviderGateway,
    notebook_id: str,
    session_id: str,
    message_id: str,
    query: str,
    scoped_source_ids: list[str],
    notebook_root: Path | None = None,
    strict_verify: bool = False,
    model_override: dict[str, Any] | str | None = None,
    zero_loss_token_limit: int = 48000,
    pricing_overrides: dict[str, dict[str, float]] | None = None,
    stream_override: StreamOverrideFn | None = None,
    critic_override: CriticOverrideFn | None = None,
    tree_navigator_override: TreeNavigatorOverrideFn | None = None,
    embed_override: EmbedOverrideFn | None = None,
) -> AsyncIterator[tuple[str, dict[str, Any]]]:
    """Execute the grounded chat pipeline (Zero-Loss / PageIndex Tree-Hybrid + optional Critic loop)."""
    # Resolve valid scoped docs and determine grounding mode
    doc_map = db.get_documents_by_ids(scoped_source_ids)
    scoped_docs: list[dict[str, Any]] = []
    seen_doc_ids: set[str] = set()
    for did in scoped_source_ids:
        if did in seen_doc_ids:
            continue
        doc = doc_map.get(did)
        if doc is not None:
            seen_doc_ids.add(did)
            scoped_docs.append(doc)

    valid_ids = [d["id"] for d in scoped_docs]
    total_scope_tokens = sum(int(d["token_count"] or 0) for d in scoped_docs)
    grounding_mode = (
        choose_grounding_mode(total_scope_tokens, zero_loss_token_limit)
        if scoped_docs
        else "zero_loss"
    )

    if not scoped_docs:
        packed = pack_scoped_context(
            db=db,
            scoped_source_ids=[],
            query=query,
            zero_loss_token_limit=zero_loss_token_limit,
        )
        refusal_text = build_no_evidence_refusal(packed)
        yield (
            "meta",
            {
                "message_id": message_id,
                "grounding_mode": packed.grounding_mode,
                "scoped_count": 0,
                "provider_id": "local_guardrail",
                "model": "strict_refusal",
            },
        )
        yield ("status", {"stage": "retrieving", "detail": "检查已勾选来源文档..."})
        yield ("token", {"delta": refusal_text})
        yield ("citations", {"items": []})
        refusal_critic = (
            {
                "passed": True,
                "grounding_score": 1.0,
                "revised": False,
                "removed_claims": [],
            }
            if strict_verify
            else None
        )
        if refusal_critic is not None:
            yield ("critic", refusal_critic)
        db.add_message(
            message_id=message_id,
            session_id=session_id,
            role="assistant",
            content=refusal_text,
            scoped_source_ids=[],
            grounding_mode=packed.grounding_mode,
            citations=[],
            critic_report=refusal_critic,
            provider_id="local_guardrail",
            model_id="strict_refusal",
        )
        yield (
            "done",
            {
                "message_id": message_id,
                "usage": {
                    "prompt_tokens": 0,
                    "completion_tokens": 0,
                    "estimated_cost_usd": 0.0,
                },
            },
        )
        return

    # Quick check whether scoped docs contain any extracted text units (or image pages for multimodal models)
    has_text_units = db.has_any_units(valid_ids)
    has_scanned_pages = any(bool(d.get("scanned_pages")) for d in scoped_docs)

    if not has_text_units and not (has_scanned_pages and notebook_root is not None):
        packed = build_packed_context_from_units(
            docs=scoped_docs,
            selected_units=[],
            grounding_mode=grounding_mode,
        )
        refusal_text = build_no_evidence_refusal(packed)
        yield (
            "meta",
            {
                "message_id": message_id,
                "grounding_mode": packed.grounding_mode,
                "scoped_count": len(packed.scoped_source_ids),
                "provider_id": "local_guardrail",
                "model": "strict_refusal",
            },
        )
        yield ("status", {"stage": "retrieving", "detail": "检查已勾选来源文档..."})
        yield ("token", {"delta": refusal_text})
        yield ("citations", {"items": []})
        refusal_critic = (
            {
                "passed": True,
                "grounding_score": 1.0,
                "revised": False,
                "removed_claims": [],
            }
            if strict_verify
            else None
        )
        if refusal_critic is not None:
            yield ("critic", refusal_critic)
        db.add_message(
            message_id=message_id,
            session_id=session_id,
            role="assistant",
            content=refusal_text,
            scoped_source_ids=packed.scoped_source_ids,
            grounding_mode=packed.grounding_mode,
            citations=[],
            critic_report=refusal_critic,
            provider_id="local_guardrail",
            model_id="strict_refusal",
        )
        yield (
            "done",
            {
                "message_id": message_id,
                "usage": {
                    "prompt_tokens": 0,
                    "completion_tokens": 0,
                    "estimated_cost_usd": 0.0,
                },
            },
        )
        return

    try:
        target = gateway.resolve_target(slot="chat", model_override=model_override)
    except AppError as exc:
        yield (
            "error",
            {
                "code": exc.code.value,
                "message": exc.message,
                "retryable": exc.retryable,
            },
        )
        return

    attach_images: list[tuple[str, str]] = []
    attached_page_keys: set[tuple[str, int]] = set()
    if (
        stream_override is None
        and notebook_root is not None
        and has_scanned_pages
        and is_likely_multimodal_model(target.model)
    ):
        attach_images, attached_page_keys = await asyncio.to_thread(
            _render_scanned_page_images_sync,
            notebook_root,
            scoped_docs,
            max_pages=min(6, max(4, len(scoped_docs))),
            dpi=110,
        )

    if not has_text_units and not attach_images:
        packed = build_packed_context_from_units(
            docs=scoped_docs,
            selected_units=[],
            grounding_mode=grounding_mode,
        )
        refusal_text = build_no_evidence_refusal(packed)
        yield (
            "meta",
            {
                "message_id": message_id,
                "grounding_mode": packed.grounding_mode,
                "scoped_count": len(packed.scoped_source_ids),
                "provider_id": "local_guardrail",
                "model": "strict_refusal",
            },
        )
        yield ("status", {"stage": "retrieving", "detail": "检查已勾选来源文档..."})
        yield ("token", {"delta": refusal_text})
        yield ("citations", {"items": []})
        refusal_critic = (
            {
                "passed": True,
                "grounding_score": 1.0,
                "revised": False,
                "removed_claims": [],
            }
            if strict_verify
            else None
        )
        if refusal_critic is not None:
            yield ("critic", refusal_critic)
        db.add_message(
            message_id=message_id,
            session_id=session_id,
            role="assistant",
            content=refusal_text,
            scoped_source_ids=packed.scoped_source_ids,
            grounding_mode=packed.grounding_mode,
            citations=[],
            critic_report=refusal_critic,
            provider_id="local_guardrail",
            model_id="strict_refusal",
        )
        yield (
            "done",
            {
                "message_id": message_id,
                "usage": {"prompt_tokens": 0, "completion_tokens": 0, "estimated_cost_usd": 0.0},
            },
        )
        return

    has_embedding_slot = gateway.try_resolve_embedding_target() is not None
    retrieval_strategy = (
        "zero_loss"
        if grounding_mode == "zero_loss"
        else ("tree_fts_vector_rrf" if has_embedding_slot else "tree_fts")
    )

    yield (
        "meta",
        {
            "message_id": message_id,
            "grounding_mode": grounding_mode,
            "retrieval_strategy": retrieval_strategy,
            "scoped_count": len(valid_ids),
            "provider_id": target.provider_id,
            "model": target.model,
        },
    )

    nav_prompt_tokens = 0
    nav_completion_tokens = 0

    if grounding_mode == "zero_loss":
        packed = pack_scoped_context(
            db=db,
            scoped_source_ids=valid_ids,
            query=query,
            zero_loss_token_limit=zero_loss_token_limit,
            include_scanned_page_placeholders=bool(attach_images),
            attached_scanned_pages=attached_page_keys if attach_images else None,
        )
        doc_names = "、".join(f"《{m['document_name']}》" for m in packed.source_manifest[:3])
        if len(packed.source_manifest) > 3:
            doc_names += f" 等 {len(packed.source_manifest)} 份文档"
        yield (
            "status",
            {
                "stage": "retrieving",
                "detail": f"已全量直注 {doc_names}（模式：zero_loss）",
            },
        )
    else:
        doc_names = "、".join(f"《{d['name']}》" for d in scoped_docs[:3])
        if len(scoped_docs) > 3:
            doc_names += f" 等 {len(scoped_docs)} 份文档"
        yield (
            "status",
            {
                "stage": "reading_tree",
                "detail": f"正在分析 {doc_names} 的章节目录树与索引（模式：tree_hybrid）...",
            },
        )
        nav_result = await navigate_scoped_trees(
            db=db,
            scoped_source_ids=valid_ids,
            query=query,
            token_budget=zero_loss_token_limit,
            gateway=gateway,
            target=target,
            use_llm=(stream_override is None),
            navigator_override=tree_navigator_override,
            pricing_overrides=pricing_overrides,
            embed_override=embed_override,
        )
        nav_prompt_tokens = nav_result.prompt_tokens
        nav_completion_tokens = nav_result.completion_tokens
        for step in nav_result.trace_steps:
            yield ("status", step)
        page_headings, doc_outlines = build_doc_outline_summaries(db, scoped_docs)
        packed = build_packed_context_from_units(
            docs=scoped_docs,
            selected_units=nav_result.units,
            grounding_mode="tree_hybrid",
            include_scanned_page_placeholders=bool(attach_images),
            attached_scanned_pages=attached_page_keys if attach_images else None,
            page_headings=page_headings,
            doc_outlines=doc_outlines,
        )

    # Fetch previous messages (excluding the just-inserted current user query if already saved)
    prior_messages = db.list_recent_messages(session_id, limit=7)
    if prior_messages and prior_messages[-1]["role"] == "user" and prior_messages[-1]["content"] == query:
        prior_messages = prior_messages[:-1]

    messages = build_chat_messages(
        packed=packed,
        history=prior_messages,
        query=query,
        attached_page_images=attach_images or None,
    )

    yield (
        "status",
        {
            "stage": "generating",
            "detail": f"正在调用 {target.model} 生成溯源回答...",
        },
    )

    rewriter = StreamingCitationRewriter(packed.exposed_anchors)
    reasoning_parts: list[str] = []
    prompt_tokens = 0
    completion_tokens = 0

    try:
        delta_stream = (
            stream_override(target, messages)
            if stream_override is not None
            else gateway.stream_chat(target=target, messages=messages)
        )
        async for chunk in delta_stream:
            if chunk.kind == "reasoning" and chunk.text:
                reasoning_parts.append(chunk.text)
                yield ("reasoning", {"delta": chunk.text})
            elif chunk.kind == "token" and chunk.text:
                cleaned_delta = rewriter.feed(chunk.text)
                # In strict_verify mode, buffer tokens until Critic completes so UI matches persisted revision 100%
                if cleaned_delta and not strict_verify:
                    yield ("token", {"delta": cleaned_delta})
            elif chunk.kind == "usage":
                prompt_tokens = chunk.prompt_tokens
                completion_tokens = chunk.completion_tokens

        tail = rewriter.flush()
        if tail and not strict_verify:
            yield ("token", {"delta": tail})
    except AppError as exc:
        yield (
            "error",
            {
                "code": exc.code.value,
                "message": exc.message,
                "retryable": exc.retryable,
            },
        )
        return
    except Exception as exc:
        logger.exception("Unexpected error during grounded chat stream")
        yield (
            "error",
            {
                "code": "INTERNAL_ERROR",
                "message": f"流式生成异常: {exc}",
                "retryable": False,
            },
        )
        return

    yield (
        "status",
        {
            "stage": "verifying_citations",
            "detail": "正在核验溯源引用锚点...",
        },
    )

    final_content = rewriter.full_cleaned_text
    final_reasoning = "".join(reasoning_parts) or None
    citations = rewriter.citations

    if rewriter.stripped_anchors:
        logger.warning(
            "Stripped fabricated anchors in message %s: %s",
            message_id,
            rewriter.stripped_anchors,
        )

    critic_report: dict[str, Any] | None = None
    if strict_verify:
        yield (
            "status",
            {
                "stage": "critic_checking",
                "detail": "正在拆解断言并逐条核对原文证据...",
            },
        )
        critic_res = await run_critic_verification(
            query=query,
            draft_text=final_content,
            citations=citations,
            exposed_anchors=packed.exposed_anchors,
            stripped_anchors=rewriter.stripped_anchors,
            gateway=gateway,
            use_llm=(stream_override is None),
            critic_override=critic_override,
        )
        final_content = critic_res.final_content
        citations = critic_res.citations
        critic_report = critic_res.report

        if final_content:
            yield ("token", {"delta": final_content})

        if critic_res.prompt_tokens > 0 or critic_res.completion_tokens > 0:
            critic_cost = estimate_cost_usd(
                critic_res.model_id or target.model,
                critic_res.prompt_tokens,
                critic_res.completion_tokens,
                pricing_overrides=pricing_overrides,
            )
            db.log_token_usage(
                task_type="critic",
                provider_id=critic_res.provider_id or target.provider_id,
                model_id=critic_res.model_id or target.model,
                prompt_tokens=critic_res.prompt_tokens,
                completion_tokens=critic_res.completion_tokens,
                estimated_cost_usd=critic_cost,
            )

    yield ("citations", {"items": citations})
    if critic_report is not None:
        yield ("critic", critic_report)

    # Estimate tokens locally if upstream provider omitted usage in stream
    if prompt_tokens <= 0:
        for m in messages:
            c = m.get("content")
            if isinstance(c, str):
                prompt_tokens += count_tokens(c)
            elif isinstance(c, list):
                for part in c:
                    if isinstance(part, dict) and part.get("type") == "text":
                        prompt_tokens += count_tokens(str(part.get("text", "")))
                    elif isinstance(part, dict) and part.get("type") == "image_url":
                        prompt_tokens += 600
    if completion_tokens <= 0:
        completion_tokens = count_tokens(final_content) + count_tokens(final_reasoning or "")

    total_prompt_tokens = prompt_tokens + nav_prompt_tokens
    total_completion_tokens = completion_tokens + nav_completion_tokens

    estimated_cost = estimate_cost_usd(
        target.model,
        total_prompt_tokens,
        total_completion_tokens,
        pricing_overrides=pricing_overrides,
    )

    # Guard against mid-stream session deletion (including TOCTOU race) so SQLite FK never crashes SSE finalization
    if db.get_session(session_id) is not None:
        try:
            db.add_message(
                message_id=message_id,
                session_id=session_id,
                role="assistant",
                content=final_content,
                reasoning_content=final_reasoning,
                scoped_source_ids=packed.scoped_source_ids,
                grounding_mode=packed.grounding_mode,
                citations=citations,
                critic_report=critic_report,
                provider_id=target.provider_id,
                model_id=target.model,
                prompt_tokens=total_prompt_tokens,
                completion_tokens=total_completion_tokens,
            )
        except Exception:
            pass

    db.log_token_usage(
        task_type="chat",
        provider_id=target.provider_id,
        model_id=target.model,
        prompt_tokens=total_prompt_tokens,
        completion_tokens=total_completion_tokens,
        estimated_cost_usd=estimated_cost,
    )

    yield (
        "done",
        {
            "message_id": message_id,
            "usage": {
                "prompt_tokens": total_prompt_tokens,
                "completion_tokens": total_completion_tokens,
                "estimated_cost_usd": estimated_cost,
            },
        },
    )
