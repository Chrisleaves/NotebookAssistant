"""DeckSchema generation, validation, single-slide regeneration, and PPTX export orchestration."""

from __future__ import annotations

import asyncio
import json
from pathlib import Path
from typing import Any, AsyncIterator, Literal

from pydantic import BaseModel, Field, model_validator

from app.agent.citation_verifier import StreamingCitationRewriter
from app.core.envelope import AppError, ErrorCode, generate_id
from app.core.security import resolve_safe_path
from app.core.token_counter import count_tokens, estimate_cost_usd
from app.providers.gateway import ProviderGateway
from app.retrieval.context_packer import (
    ExposedUnit,
    build_packed_context_from_units,
    pack_scoped_context,
)
from app.retrieval.router import choose_grounding_mode
from app.retrieval.tree_navigator import navigate_scoped_trees
from app.storage.atomic_io import atomic_write_json
from app.storage.sqlite_db import NotebookDB
from app.studio.common import (
    StudioLlmOverrideFn,
    extract_json_payload,
    hydrate_citations_from_raw,
    pick_unique_studio_path,
    register_studio_file_in_documents,
    sanitize_slug,
)
from app.studio.pptx_compiler import compile_deck_to_pptx
from app.studio.templates import resolve_template_for_export

SlideLayout = Literal[
    "cover",
    "agenda",
    "bullets",
    "two_column",
    "table",
    "kpi_cards",
    "summary",
]
ThemePreset = Literal["clean-editorial", "modern-slate", "minimal-warm"]

VALID_LAYOUTS = {"cover", "agenda", "bullets", "two_column", "table", "kpi_cards", "summary"}
VALID_THEMES = {"clean-editorial", "modern-slate", "minimal-warm"}

DECK_SYSTEM_PROMPT = """你是资深演示文稿结构设计师（借鉴 PPTAgent 思路），严格遵循零幻觉规范。
请仅基于提供的“严格限定来源原文”，生成强类型 DeckSchema JSON。

严格输出 JSON 结构：
{
  "title": "演示文稿标题",
  "subtitle": "副标题",
  "slides": [
    {
      "slide_index": 1,
      "layout": "cover | agenda | bullets | two_column | table | kpi_cards | summary",
      "title": "页面标题",
      "subtitle": "可选副标题",
      "bullets": ["每页最多 5 条要点，单条建议不超过 30 字，附页级短锚点 [S1-P1]"],
      "columns": [{"heading": "左栏标题", "points": ["要点1 [S1-P1]"]}, {"heading": "右栏标题", "points": ["要点2 [S1-P2]"]}],
      "table": {"headers": ["指标", "目标值"], "rows": [["SLA", "99.95%"]]},
      "kpi_cards": [{"label": "全年 SLA", "value": "99.95%", "detail": "核心网关集群目标 [S1-P1]"}],
      "speaker_notes": "本页演讲者备注（必填，说明数据出处与讲解重点）",
      "citations": ["S1-P1"]
    }
  ]
}

硬性规范：
1. 第 1 页必须为 cover，最后 1 页为 summary，中间合理搭配 agenda / bullets / two_column / table / kpi_cards；
2. 【标题即结论，提炼不搬运】除 cover/agenda 外，每页 title 尽量提炼核心结论而非空泛“概述/介绍”；每页要点不超过 5 条（单条建议 ≤ 28 字，先结论后数据），杜绝整段原文堆砌；非对应版式的 columns / table / kpi_cards 设为 null；
3. 【备注服务演讲】speaker_notes 必须写明本页的讲解逻辑、关键数据出处与可口头补充的引导说明，而不是机械复述页面 bullets；
4. 所有数字、结论必须严格来自来源原文，并在文本及 citations 字段标注合法页级锚点（如 S1-P1 / S1-SL5），同一页勿重复刷屏，严禁编造锚点；
5. 只输出合法 JSON 对象，不附加额外解释。"""

REGENERATE_SLIDE_SYSTEM_PROMPT = """你是严谨的 PPT 单页优化助手。请严格根据用户修改指令与限定来源原文，仅重生成目标单页的 Slide JSON：
{
  "slide_index": 3,
  "layout": "cover | agenda | bullets | two_column | table | kpi_cards | summary",
  "title": "新标题",
  "subtitle": "",
  "bullets": [],
  "columns": null,
  "table": null,
  "kpi_cards": null,
  "speaker_notes": "更新后的演讲者备注",
  "citations": ["S1-P1"]
}
规则：每页要点不超过 5 条且凝练不照抄原文，speaker_notes 给出清晰讲解思路而非复读 bullets，严禁编造原文中不存在的数据或锚点；只输出合法 JSON 对象。"""


class DeckColumn(BaseModel):
    heading: str
    points: list[str] = Field(default_factory=list)


class DeckTable(BaseModel):
    headers: list[str] = Field(default_factory=list)
    rows: list[list[str]] = Field(default_factory=list)


class DeckKpiCard(BaseModel):
    label: str
    value: str
    detail: str = ""

    @model_validator(mode="before")
    @classmethod
    def _accept_note_alias(cls, data: Any) -> Any:
        if isinstance(data, dict) and not data.get("detail") and data.get("note"):
            merged = dict(data)
            merged["detail"] = str(data.get("note") or "")
            return merged
        return data


class SlideSchema(BaseModel):
    slide_index: int = Field(ge=1)
    layout: SlideLayout = "bullets"
    title: str
    subtitle: str = ""
    bullets: list[str] = Field(default_factory=list)
    columns: list[DeckColumn] | None = None
    table: DeckTable | None = None
    kpi_cards: list[DeckKpiCard] | None = None
    speaker_notes: str = ""
    citations: list[dict[str, Any]] = Field(default_factory=list)

    @model_validator(mode="before")
    @classmethod
    def _accept_kpis_alias(cls, data: Any) -> Any:
        if isinstance(data, dict) and data.get("kpi_cards") is None and data.get("kpis") is not None:
            merged = dict(data)
            merged["kpi_cards"] = data.get("kpis")
            return merged
        return data


class DeckSchema(BaseModel):
    schema_version: int = 1
    title: str
    subtitle: str = ""
    theme_preset: ThemePreset = "clean-editorial"
    aspect_ratio: str = "16:9"
    source_ids: list[str] = Field(default_factory=list)
    slides: list[SlideSchema] = Field(min_length=1)


def _rewrite_str_with(rewriter: StreamingCitationRewriter, text: str) -> str:
    return (rewriter.feed(text) + rewriter.flush()).strip()


def validate_and_ground_slide(
    raw_slide: dict[str, Any],
    *,
    slide_index: int,
    exposed_anchors: dict[str, ExposedUnit],
) -> dict[str, Any]:
    """Validate SlideSchema constraints (<=5 bullets, non-empty notes) and ground all citations."""
    rewriter = StreamingCitationRewriter(exposed_anchors)

    layout_raw = str(raw_slide.get("layout") or "bullets").strip().lower()
    layout: SlideLayout = layout_raw if layout_raw in VALID_LAYOUTS else "bullets"  # type: ignore[assignment]

    title = _rewrite_str_with(rewriter, str(raw_slide.get("title") or f"第 {slide_index} 页"))
    subtitle = _rewrite_str_with(rewriter, str(raw_slide.get("subtitle") or ""))

    raw_bullets = raw_slide.get("bullets") or []
    bullets = [
        _rewrite_str_with(rewriter, str(b))
        for b in raw_bullets
        if str(b).strip()
    ][:5]

    columns: list[dict[str, Any]] | None = None
    raw_cols = raw_slide.get("columns")
    if isinstance(raw_cols, list) and raw_cols:
        parsed_cols: list[dict[str, Any]] = []
        for col in raw_cols[:2]:
            if isinstance(col, dict):
                parsed_cols.append(
                    {
                        "heading": _rewrite_str_with(rewriter, str(col.get("heading") or "对比维度")),
                        "points": [
                            _rewrite_str_with(rewriter, str(pt))
                            for pt in (col.get("points") or [])
                            if str(pt).strip()
                        ][:5],
                    }
                )
        if parsed_cols:
            columns = parsed_cols

    table: dict[str, Any] | None = None
    raw_tbl = raw_slide.get("table")
    if isinstance(raw_tbl, dict) and raw_tbl.get("headers"):
        headers = [_rewrite_str_with(rewriter, str(h)) for h in (raw_tbl.get("headers") or [])]
        rows = [
            [_rewrite_str_with(rewriter, str(cell)) for cell in row]
            for row in (raw_tbl.get("rows") or [])
            if isinstance(row, list)
        ]
        table = {"headers": headers, "rows": rows}

    kpi_cards: list[dict[str, str]] | None = None
    raw_kpis = raw_slide.get("kpi_cards")
    if raw_kpis is None:
        raw_kpis = raw_slide.get("kpis")
    if isinstance(raw_kpis, list) and raw_kpis:
        parsed_kpis: list[dict[str, str]] = []
        for k in raw_kpis[:4]:
            if isinstance(k, dict):
                detail_raw = k.get("detail") if k.get("detail") is not None else k.get("note")
                parsed_kpis.append(
                    {
                        "label": _rewrite_str_with(rewriter, str(k.get("label") or "核心指标")),
                        "value": _rewrite_str_with(rewriter, str(k.get("value") or "-")),
                        "detail": _rewrite_str_with(rewriter, str(detail_raw or "")),
                    }
                )
        if parsed_kpis:
            kpi_cards = parsed_kpis

    speaker_notes = _rewrite_str_with(rewriter, str(raw_slide.get("speaker_notes") or ""))

    # Merge inline citations found by rewriter + explicit citations field (strict whitelist)
    inline_anchor_codes = [c["anchor_code"] for c in rewriter.citations]
    hydrated_cits = hydrate_citations_from_raw(
        raw_slide.get("citations") or [],
        exposed_anchors,
        extra_anchor_codes=inline_anchor_codes,
    )
    # Reorder hydrated_cits so inline citations preserve their exact [1], [2] indices!
    if rewriter.citations:
        final_cits = list(rewriter.citations)
        seen_codes = {c["anchor_code"] for c in final_cits}
        for c in hydrated_cits:
            if c["anchor_code"] not in seen_codes:
                seen_codes.add(c["anchor_code"])
                final_cits.append({**c, "index": len(final_cits) + 1})
    else:
        final_cits = hydrated_cits

    if not speaker_notes:
        if final_cits:
            src_names = "、".join(
                dict.fromkeys(f"《{c['document_name']}》第 {c['page_no']} 页" for c in final_cits[:3])
            )
            speaker_notes = f"本页围绕“{title}”展开，核心依据来源于 {src_names}。"
        else:
            speaker_notes = f"本页概述“{title}”的核心要点。"

    validated = SlideSchema(
        slide_index=slide_index,
        layout=layout,
        title=title,
        subtitle=subtitle,
        bullets=bullets,
        columns=[DeckColumn(**c) for c in columns] if columns else None,
        table=DeckTable(**table) if table else None,
        kpi_cards=[DeckKpiCard(**k) for k in kpi_cards] if kpi_cards else None,
        speaker_notes=speaker_notes,
        citations=final_cits,
    )
    dumped = validated.model_dump()
    # Keep DeckSchema clean per 02-DATA-STORAGE-SPEC §5.1 (omit null kpi_cards unless used)
    if dumped.get("kpi_cards") is None:
        dumped.pop("kpi_cards", None)
    return dumped


async def _pack_deck_evidence(
    *,
    db: NotebookDB,
    gateway: ProviderGateway,
    source_ids: list[str],
    query: str,
    zero_loss_token_limit: int,
    use_llm_nav: bool,
):
    doc_map = db.get_documents_by_ids(source_ids)
    docs = [doc_map[sid] for sid in dict.fromkeys(source_ids) if sid in doc_map]
    valid_ids = [d["id"] for d in docs]
    total_tokens = sum(int(d["token_count"] or 0) for d in docs)
    mode = choose_grounding_mode(total_tokens, zero_loss_token_limit)
    if mode == "zero_loss":
        return pack_scoped_context(
            db=db,
            scoped_source_ids=valid_ids,
            query=query,
            zero_loss_token_limit=zero_loss_token_limit,
        )
    nav_res = await navigate_scoped_trees(
        db=db,
        scoped_source_ids=valid_ids,
        query=query,
        token_budget=zero_loss_token_limit,
        gateway=gateway,
        target=None,
        use_llm=use_llm_nav,
    )
    return build_packed_context_from_units(
        docs=docs,
        selected_units=nav_res.units,
        grounding_mode="tree_hybrid",
    )


async def generate_deck_stream(
    *,
    db: NotebookDB,
    notebook_root: Path,
    gateway: ProviderGateway,
    title: str,
    audience: str = "",
    focus: str = "",
    slide_count: int = 10,
    theme_preset: str = "clean-editorial",
    source_ids: list[str],
    zero_loss_token_limit: int = 48000,
    pricing_overrides: dict[str, dict[str, float]] | None = None,
    studio_llm_override: StudioLlmOverrideFn | None = None,
) -> AsyncIterator[tuple[str, dict[str, Any]]]:
    """Generate DeckSchema via LLM, stream each validated slide via `slide_ready`, and persist .deck.json."""
    safe_count = max(3, min(30, int(slide_count)))
    safe_theme: ThemePreset = (
        theme_preset if theme_preset in VALID_THEMES else "clean-editorial"  # type: ignore[assignment]
    )

    try:
        target = gateway.resolve_slot_with_fallback(primary="chat", fallback="reasoning")
    except AppError as exc:
        yield (
            "error",
            {"code": exc.code.value, "message": exc.message, "retryable": exc.retryable},
        )
        return

    yield (
        "status",
        {
            "stage": "preparing",
            "detail": f"正在提取 {len(source_ids)} 份来源文档证据并规划 {safe_count} 页演示文稿...",
        },
    )

    focus_text = focus.strip()
    audience_text = audience.strip()
    packed = await _pack_deck_evidence(
        db=db,
        gateway=gateway,
        source_ids=source_ids,
        query=" ".join(part for part in (title, focus_text, audience_text) if part),
        zero_loss_token_limit=zero_loss_token_limit,
        use_llm_nav=False,
    )
    if not packed.exposed_anchors:
        yield (
            "error",
            {
                "code": ErrorCode.STUDIO_GENERATION_FAILED.value,
                "message": "所选来源文档尚未提取到有效文本单元，无法生成演示文稿",
                "retryable": False,
            },
        )
        return

    deck_title = title.strip() or "演示文稿汇报"
    focus_line = f"侧重内容与重点方向：{focus_text}\n" if focus_text else ""
    audience_line = f"目标受众：{audience_text}\n" if audience_text else ""
    user_prompt = (
        f"演示文稿标题：{deck_title}\n"
        f"{focus_line}"
        f"{audience_line}"
        f"期望页数：{safe_count} 页\n"
        f"配色主题：{safe_theme}\n\n"
        f"{packed.context_text}\n\n"
        f"请严格基于上述来源原文"
        f"{'并紧扣侧重内容方向，' if focus_text else ''}"
        f"生成 {safe_count} 页高质量、低幻觉的 DeckSchema JSON。"
    )
    messages: list[dict[str, Any]] = [
        {"role": "system", "content": DECK_SYSTEM_PROMPT},
        {"role": "user", "content": user_prompt},
    ]

    yield (
        "status",
        {
            "stage": "generating",
            "detail": f"正在调用 {target.model} 生成结构化幻灯片方案...",
        },
    )

    try:
        if studio_llm_override is not None:
            raw_text = await studio_llm_override("deck_generate", target, messages)
            prompt_tokens = count_tokens(user_prompt)
            completion_tokens = count_tokens(raw_text)
        else:
            comp = await gateway.complete_chat(
                target=target,
                messages=messages,
                temperature=0.2,
                json_mode=True,
                timeout=120.0,
            )
            raw_text = comp.content
            prompt_tokens = comp.prompt_tokens or count_tokens(user_prompt)
            completion_tokens = comp.completion_tokens or count_tokens(raw_text)
    except AppError as exc:
        yield (
            "error",
            {"code": exc.code.value, "message": exc.message, "retryable": exc.retryable},
        )
        return
    except Exception as exc:
        yield (
            "error",
            {
                "code": ErrorCode.STUDIO_GENERATION_FAILED.value,
                "message": f"演示文稿生成失败: {exc}",
                "retryable": False,
            },
        )
        return

    parsed = extract_json_payload(raw_text)
    raw_slides = parsed.get("slides") if isinstance(parsed, dict) else None
    if not isinstance(raw_slides, list) or not raw_slides:
        yield (
            "error",
            {
                "code": ErrorCode.STUDIO_GENERATION_FAILED.value,
                "message": "模型返回的演示文稿 JSON 缺少有效 slides 结构",
                "retryable": False,
            },
        )
        return

    validated_slides: list[dict[str, Any]] = []
    for idx, raw_s in enumerate(raw_slides, start=1):
        if not isinstance(raw_s, dict):
            continue
        slide_obj = validate_and_ground_slide(
            raw_s,
            slide_index=len(validated_slides) + 1,
            exposed_anchors=packed.exposed_anchors,
        )
        validated_slides.append(slide_obj)
        yield ("slide_ready", slide_obj)

    if not validated_slides:
        yield (
            "error",
            {
                "code": ErrorCode.STUDIO_GENERATION_FAILED.value,
                "message": "未校验通过任何有效幻灯片页",
                "retryable": False,
            },
        )
        return

    final_title = str(parsed.get("title") or deck_title).strip() if isinstance(parsed, dict) else deck_title
    final_subtitle = (
        str(parsed.get("subtitle") or f"基于 {len(packed.scoped_source_ids)} 份来源文档整理").strip()
        if isinstance(parsed, dict)
        else ""
    )

    deck_dict: dict[str, Any] = {
        "schema_version": 1,
        "title": final_title,
        "subtitle": final_subtitle,
        "theme_preset": safe_theme,
        "aspect_ratio": "16:9",
        "source_ids": packed.scoped_source_ids,
        "slides": validated_slides,
    }
    # Final Pydantic sanity check
    DeckSchema.model_validate(deck_dict)

    slug = sanitize_slug(final_title, fallback="presentation")
    abs_path, rel_path = pick_unique_studio_path(notebook_root, "decks", slug, ".deck.json")
    atomic_write_json(abs_path, deck_dict)

    artifact_id = generate_id("art")
    db.upsert_studio_artifact(
        artifact_id=artifact_id,
        artifact_type="deck",
        title=final_title,
        rel_path=rel_path,
        source_ids=packed.scoped_source_ids,
        status="ready",
        meta={
            "slide_count": len(validated_slides),
            "theme_preset": safe_theme,
            "audience": audience,
        },
    )
    register_studio_file_in_documents(db, notebook_root, rel_path)

    estimated_cost = estimate_cost_usd(
        target.model,
        prompt_tokens,
        completion_tokens,
        pricing_overrides=pricing_overrides,
    )
    db.log_token_usage(
        task_type="deck",
        provider_id=target.provider_id,
        model_id=target.model,
        prompt_tokens=prompt_tokens,
        completion_tokens=completion_tokens,
        estimated_cost_usd=estimated_cost,
    )

    yield (
        "done",
        {
            "artifact_id": artifact_id,
            "rel_path": rel_path,
            "title": final_title,
            "slide_count": len(validated_slides),
            "usage": {
                "prompt_tokens": prompt_tokens,
                "completion_tokens": completion_tokens,
                "estimated_cost_usd": estimated_cost,
            },
        },
    )


def save_edited_deck(
    *,
    db: NotebookDB,
    notebook_root: Path,
    artifact: dict[str, Any],
    deck_payload: dict[str, Any],
) -> dict[str, Any]:
    """Validate and atomically persist a user-edited DeckSchema JSON."""
    if artifact["artifact_type"] != "deck":
        raise AppError(
            ErrorCode.VALIDATION_ERROR,
            "目标 Studio 产物不是演示文稿类型",
            status_code=400,
        )
    try:
        validated = DeckSchema.model_validate(deck_payload)
    except Exception as exc:
        raise AppError(
            ErrorCode.VALIDATION_ERROR,
            f"DeckSchema 校验失败: {exc}",
            status_code=400,
        ) from exc

    dumped = validated.model_dump()
    for idx, slide in enumerate(dumped["slides"], start=1):
        slide["slide_index"] = idx
        if slide.get("kpi_cards") is None:
            slide.pop("kpi_cards", None)

    abs_path = resolve_safe_path(notebook_root, artifact["rel_path"])
    atomic_write_json(abs_path, dumped)
    register_studio_file_in_documents(db, notebook_root, artifact["rel_path"])

    meta = dict(artifact.get("meta") or {})
    meta["slide_count"] = len(dumped["slides"])
    meta["theme_preset"] = dumped["theme_preset"]
    db.update_studio_artifact(
        artifact["id"],
        title=dumped["title"],
        source_ids=dumped["source_ids"],
        meta=meta,
    )
    return {
        "artifact_id": artifact["id"],
        "rel_path": artifact["rel_path"],
        "deck": dumped,
    }


async def regenerate_deck_slide(
    *,
    db: NotebookDB,
    notebook_root: Path,
    gateway: ProviderGateway,
    artifact: dict[str, Any],
    slide_index: int,
    instruction: str,
    zero_loss_token_limit: int = 48000,
    pricing_overrides: dict[str, dict[str, float]] | None = None,
    studio_llm_override: StudioLlmOverrideFn | None = None,
) -> dict[str, Any]:
    """Regenerate a single slide inside an existing .deck.json based on user instruction."""
    if artifact["artifact_type"] != "deck":
        raise AppError(
            ErrorCode.VALIDATION_ERROR,
            "目标 Studio 产物不是演示文稿类型",
            status_code=400,
        )
    abs_path = resolve_safe_path(notebook_root, artifact["rel_path"])
    if not abs_path.exists():
        raise AppError(
            ErrorCode.SOURCE_NOT_FOUND,
            f"演示文稿源文件不存在: {artifact['rel_path']}",
            status_code=404,
        )
    deck = json.loads(abs_path.read_text(encoding="utf-8"))
    slides = deck.get("slides") or []
    if slide_index < 1 or slide_index > len(slides):
        raise AppError(
            ErrorCode.VALIDATION_ERROR,
            f"slide_index 超出范围: {slide_index}（共 {len(slides)} 页）",
            status_code=400,
            details={"slide_index": slide_index, "slide_count": len(slides)},
        )

    current_slide = slides[slide_index - 1]
    source_ids = deck.get("source_ids") or artifact.get("source_ids") or []
    packed = await _pack_deck_evidence(
        db=db,
        gateway=gateway,
        source_ids=source_ids,
        query=f"{current_slide.get('title', '')} {instruction}",
        zero_loss_token_limit=zero_loss_token_limit,
        use_llm_nav=False,
    )

    target = gateway.resolve_slot_with_fallback(primary="chat", fallback="reasoning")
    user_prompt = (
        f"=== 演示文稿总标题 ===\n{deck.get('title', '')}\n\n"
        f"=== 待重写第 {slide_index} 页当前内容 ===\n{json.dumps(current_slide, ensure_ascii=False)}\n\n"
        f"=== 用户修改指令 ===\n{instruction.strip() or '精简表达并突出关键数据'}\n\n"
        f"=== 限定来源原文 ===\n{packed.context_text}\n\n"
        "请输出重写后的单页 Slide JSON。"
    )
    messages: list[dict[str, Any]] = [
        {"role": "system", "content": REGENERATE_SLIDE_SYSTEM_PROMPT},
        {"role": "user", "content": user_prompt},
    ]

    if studio_llm_override is not None:
        raw_text = await studio_llm_override("deck_regenerate_slide", target, messages)
        prompt_tokens = count_tokens(user_prompt)
        completion_tokens = count_tokens(raw_text)
    else:
        comp = await gateway.complete_chat(
            target=target,
            messages=messages,
            temperature=0.2,
            json_mode=True,
            timeout=90.0,
        )
        raw_text = comp.content
        prompt_tokens = comp.prompt_tokens or count_tokens(user_prompt)
        completion_tokens = comp.completion_tokens or count_tokens(raw_text)

    parsed = extract_json_payload(raw_text)
    if not isinstance(parsed, dict):
        raise AppError(
            ErrorCode.STUDIO_GENERATION_FAILED,
            "单页幻灯片重写结构解析失败",
            status_code=500,
            details={"raw_preview": raw_text[:240]},
        )

    updated_slide = validate_and_ground_slide(
        parsed,
        slide_index=slide_index,
        exposed_anchors=packed.exposed_anchors,
    )
    slides[slide_index - 1] = updated_slide
    deck["slides"] = slides
    atomic_write_json(abs_path, deck)
    register_studio_file_in_documents(db, notebook_root, artifact["rel_path"])
    db.update_studio_artifact(artifact["id"], title=deck.get("title", artifact["title"]))

    cost = estimate_cost_usd(
        target.model,
        prompt_tokens,
        completion_tokens,
        pricing_overrides=pricing_overrides,
    )
    db.log_token_usage(
        task_type="deck",
        provider_id=target.provider_id,
        model_id=target.model,
        prompt_tokens=prompt_tokens,
        completion_tokens=completion_tokens,
        estimated_cost_usd=cost,
    )

    return {
        "artifact_id": artifact["id"],
        "slide_index": slide_index,
        "slide": updated_slide,
    }


async def export_deck_artifact_to_pptx(
    *,
    db: NotebookDB,
    notebook_root: Path,
    artifact: dict[str, Any],
    template_id: str | None = None,
    template_path: str | None = None,
) -> tuple[str, Path, dict[str, Any] | None]:
    """Compile a saved .deck.json artifact into a native .pptx file in studio/decks/."""
    if artifact["artifact_type"] != "deck":
        raise AppError(
            ErrorCode.VALIDATION_ERROR,
            "目标 Studio 产物不是演示文稿类型",
            status_code=400,
        )
    src_abs = resolve_safe_path(notebook_root, artifact["rel_path"])
    if not src_abs.exists():
        raise AppError(
            ErrorCode.SOURCE_NOT_FOUND,
            f"演示文稿源文件不存在: {artifact['rel_path']}",
            status_code=404,
        )

    deck = json.loads(src_abs.read_text(encoding="utf-8"))
    # Strip .deck.json cleanly -> .pptx
    stem = src_abs.name
    if stem.endswith(".deck.json"):
        pptx_name = stem[: -len(".deck.json")] + ".pptx"
    else:
        pptx_name = src_abs.stem + ".pptx"
    target_abs = src_abs.parent / pptx_name
    export_rel_path = target_abs.relative_to(notebook_root.resolve()).as_posix()

    resolved_template, template_meta = resolve_template_for_export(
        notebook_root,
        template_id=template_id,
        template_path=template_path,
    )

    tmp_dir = notebook_root / ".notebook" / "cache" / "exports_tmp"
    await asyncio.to_thread(
        compile_deck_to_pptx,
        deck,
        target_abs,
        tmp_dir=tmp_dir,
        template_path=resolved_template,
    )

    db.update_studio_artifact(artifact["id"], export_rel_path=export_rel_path)
    register_studio_file_in_documents(db, notebook_root, export_rel_path)
    return export_rel_path, target_abs, template_meta
