"""Knowledge cards (concept/flashcard/compare) and Mindmap generation pipeline with grounded citations."""

from __future__ import annotations

from pathlib import Path
from typing import Any, AsyncIterator, Literal

from pydantic import BaseModel, Field

from app.agent.citation_verifier import StreamingCitationRewriter
from app.core.envelope import AppError, ErrorCode, generate_id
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

CardMode = Literal["concept", "flashcard", "compare", "quiz", "mindmap"]
QuizQuestionType = Literal["single_choice", "multiple_choice", "fill_blank"]
VALID_CARD_MODES = {"concept", "flashcard", "compare", "quiz", "mindmap"}
VALID_QUIZ_TYPES = {"single_choice", "multiple_choice", "fill_blank"}

CARDS_SYSTEM_PROMPT = """你是严谨的知识工程卡片提炼专家，必须严格基于限定来源原文生成结构化知识卡片 JSON。
严格输出如下 JSON 结构：
{
  "title": "卡片集标题",
  "items": [
    {
      "id": "card_01",
      "title": "卡片标题",
      "front": "正面（概念名 / 复习提问 / 对比主题）",
      "back": "背面（严格依据原文的精炼解答、定义或对比要点，可附带页级锚点 [S1-P1]）",
      "tags": ["标签1", "标签2"],
      "citations": ["S1-P1"]
    }
  ]
}
铁律：
1. 每张卡片的事实、定义、数值必须严格来自来源原文，严禁编造，同时用提炼重组的语言讲透核心而非照抄原文整句；
2. 按模式精准设计表达：concept 模式正面放核心术语、背面用“一句话本质定义 + 核心机制/特征 + 原文关键要点”呈现；flashcard 模式正面提“为什么/如何区分/怎么计算”类理解型问题、背面先给直接答案再附依据；compare 模式明确对比维度与差异要点；
3. 每张卡片必须在 citations 中列出对应的合法原文页级锚点（如 S1-P1 / S1-SL5）；
4. 只输出合法 JSON 对象，不附加额外解释。"""

MINDMAP_SYSTEM_PROMPT = """你是严谨的知识图谱与思维导图构建专家，必须严格基于限定来源原文构建层级 MindmapSchema JSON。
严格输出如下 JSON 结构：
{
  "title": "知识图谱标题",
  "root": {
    "id": "mm_root",
    "label": "中心主题",
    "citations": [],
    "children": [
      {
        "id": "mm_1",
        "label": "一级分支主题",
        "citations": ["S1-P1"],
        "children": [
          {
            "id": "mm_1_1",
            "label": "二级关键事实或指标",
            "citations": ["S1-P1"],
            "children": []
          }
        ]
      }
    ]
  }
}
铁律：
1. 根据来源文档的实际知识结构与章节逻辑，自主规划合理的一级主分支数量（通常 3~7 个）及 2~4 层子分支，既完整覆盖核心概念与公式关系，又不空洞凑数；
2. 节点标签简明准确（建议 ≤ 28 字），按因果/包含/对比关系提炼归纳，避免直接摘抄冗长原句；
3. 每个关键事实分支与叶节点必须标注合法原文页级锚点（如 S1-P1 / S1-SL5），严禁编造不存在的锚点或数据；
4. 只输出合法 JSON 对象，不附加额外解释。"""

QUIZ_SYSTEM_PROMPT = """你是严谨的 AI 出题与评测专家，必须严格基于限定来源原文设计高质量自测题集 JSON，覆盖「单选题（single_choice）」「多选题（multiple_choice）」「填空题（fill_blank）」三种题型。
严格输出如下 JSON 结构：
{
  "title": "自测题集标题",
  "items": [
    {
      "id": "q_01",
      "question_type": "single_choice",
      "title": "简短考点名称",
      "front": "清晰明确的题干（填空题请用 ____ 标出待填位置）",
      "options": ["A. 选项一", "B. 选项二", "C. 选项三", "D. 选项四"],
      "correct_answers": ["A"],
      "back": "严格依据原文的详细解析与判断依据，附页级锚点 [S1-P1]",
      "citations": ["S1-P1"]
    }
  ]
}
铁律：
1. 必须严格按照用户指定的出题题型范围出题（仅生成指定题型；若包含多种题型则合理均衡搭配 single_choice 单选题、multiple_choice 多选题（至少 2 个正确选项）与 fill_blank 填空题）；
2. single_choice / multiple_choice 必须给出 4 个格式为 "A. ..."、"B. ..."、"C. ..."、"D. ..." 的选项，correct_answers 只放对应大写字母（如 ["B"] 或 ["A", "C"]）；
3. fill_blank 的 options 必须为空数组 []，correct_answers 放 1~3 个等价标准短答案（如 ["99.95%", "99.95"]），不要放长段句子；
4. 所有题干、选项、正确答案与解析必须严格忠于来源原文，并标注合法原文页级锚点（如 S1-P1 / S1-SL5），严禁编造；
5. 只输出合法 JSON 对象，不附加额外解释。"""


class CardItemSchema(BaseModel):
    id: str
    title: str
    front: str
    back: str
    tags: list[str] = Field(default_factory=list)
    citations: list[dict[str, Any]] = Field(default_factory=list)
    question_type: QuizQuestionType | None = None
    options: list[str] = Field(default_factory=list)
    correct_answers: list[str] = Field(default_factory=list)


class CardsSchema(BaseModel):
    schema_version: int = 1
    mode: Literal["concept", "flashcard", "compare", "quiz"]
    title: str
    source_ids: list[str] = Field(default_factory=list)
    items: list[CardItemSchema] = Field(min_length=1)


class MindmapNodeSchema(BaseModel):
    id: str
    label: str
    citations: list[dict[str, Any]] = Field(default_factory=list)
    children: list[MindmapNodeSchema] = Field(default_factory=list)


MindmapNodeSchema.model_rebuild()


class MindmapSchema(BaseModel):
    schema_version: int = 1
    mode: Literal["mindmap"] = "mindmap"
    title: str
    source_ids: list[str] = Field(default_factory=list)
    root: MindmapNodeSchema


def _validate_card_item(
    raw: dict[str, Any],
    *,
    idx: int,
    exposed_anchors: dict[str, ExposedUnit],
) -> dict[str, Any]:
    rewriter = StreamingCitationRewriter(exposed_anchors)

    def _clean(val: Any) -> str:
        return (rewriter.feed(str(val or "")) + rewriter.flush()).strip()

    item_id = str(raw.get("id") or f"card_{idx:02d}").strip()
    title = _clean(raw.get("title") or f"知识点 {idx}")
    front = _clean(raw.get("front") or title)
    back = _clean(raw.get("back") or "")
    tags = [str(t).strip() for t in (raw.get("tags") or []) if str(t).strip()][:5]

    inline_codes = [c["anchor_code"] for c in rewriter.citations]
    hydrated = hydrate_citations_from_raw(
        raw.get("citations") or [],
        exposed_anchors,
        extra_anchor_codes=inline_codes,
    )
    if rewriter.citations:
        final_cits = list(rewriter.citations)
        seen = {c["anchor_code"] for c in final_cits}
        for c in hydrated:
            if c["anchor_code"] not in seen:
                seen.add(c["anchor_code"])
                final_cits.append({**c, "index": len(final_cits) + 1})
    else:
        final_cits = hydrated

    raw_qtype = str(raw.get("question_type") or "").strip().lower()
    question_type: QuizQuestionType | None = (
        raw_qtype if raw_qtype in VALID_QUIZ_TYPES else None  # type: ignore[assignment]
    )
    raw_options = raw.get("options") or []
    options = [str(opt).strip() for opt in raw_options if str(opt).strip()][:6] if isinstance(raw_options, list) else []
    raw_answers = raw.get("correct_answers")
    if raw_answers is None and raw.get("answer") is not None:
        raw_answers = raw.get("answer")
    if isinstance(raw_answers, str):
        raw_answers = [raw_answers]
    correct_answers: list[str] = []
    if isinstance(raw_answers, list):
        for ans in raw_answers:
            val = str(ans).strip()
            if not val:
                continue
            if question_type in ("single_choice", "multiple_choice"):
                letter = val[0].upper()
                if letter in ("A", "B", "C", "D", "E", "F"):
                    if letter not in correct_answers:
                        correct_answers.append(letter)
                    continue
            if val not in correct_answers:
                correct_answers.append(val)
    if question_type == "fill_blank":
        options = []

    card = CardItemSchema(
        id=item_id,
        title=title,
        front=front,
        back=back,
        tags=tags,
        citations=final_cits,
        question_type=question_type,
        options=options,
        correct_answers=correct_answers,
    )
    return card.model_dump()


def _validate_mindmap_node(
    raw: dict[str, Any],
    *,
    path_prefix: str,
    exposed_anchors: dict[str, ExposedUnit],
    depth: int = 0,
) -> dict[str, Any]:
    rewriter = StreamingCitationRewriter(exposed_anchors)
    label = (rewriter.feed(str(raw.get("label") or path_prefix)) + rewriter.flush()).strip()
    node_id = str(raw.get("id") or path_prefix).strip()

    inline_codes = [c["anchor_code"] for c in rewriter.citations]
    citations = hydrate_citations_from_raw(
        raw.get("citations") or [],
        exposed_anchors,
        extra_anchor_codes=inline_codes,
    )

    children: list[dict[str, Any]] = []
    if depth < 5:
        for idx, ch in enumerate(raw.get("children") or [], start=1):
            if isinstance(ch, dict):
                children.append(
                    _validate_mindmap_node(
                        ch,
                        path_prefix=f"{path_prefix}_{idx}",
                        exposed_anchors=exposed_anchors,
                        depth=depth + 1,
                    )
                )

    return {
        "id": node_id,
        "label": label,
        "citations": citations,
        "children": children,
    }


async def generate_cards_or_mindmap_stream(
    *,
    db: NotebookDB,
    notebook_root: Path,
    gateway: ProviderGateway,
    mode: str,
    title: str,
    focus: str = "",
    count: int,
    question_types: list[str] | None = None,
    source_ids: list[str],
    zero_loss_token_limit: int = 48000,
    pricing_overrides: dict[str, dict[str, float]] | None = None,
    studio_llm_override: StudioLlmOverrideFn | None = None,
) -> AsyncIterator[tuple[str, dict[str, Any]]]:
    """Stream validated cards (concept/flashcard/compare/quiz) or mindmap branches via `item_ready`."""
    mode_clean = mode.strip().lower()
    if mode_clean not in VALID_CARD_MODES:
        yield (
            "error",
            {
                "code": ErrorCode.VALIDATION_ERROR.value,
                "message": f"不支持的卡片生成模式: {mode}，支持 concept/flashcard/compare/quiz/mindmap",
                "retryable": False,
            },
        )
        return

    safe_count = max(1, min(30, int(count)))
    allowed_quiz_types = [
        qt.strip().lower()
        for qt in (question_types or [])
        if isinstance(qt, str) and qt.strip().lower() in VALID_QUIZ_TYPES
    ]
    if not allowed_quiz_types:
        allowed_quiz_types = ["single_choice", "multiple_choice", "fill_blank"]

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
            "detail": f"正在整理 {len(source_ids)} 份来源文档证据（模式：{mode_clean}）...",
        },
    )

    doc_map = db.get_documents_by_ids(source_ids)
    docs = [doc_map[sid] for sid in dict.fromkeys(source_ids) if sid in doc_map]
    valid_ids = [d["id"] for d in docs]
    total_tokens = sum(int(d["token_count"] or 0) for d in docs)
    grounding_mode = choose_grounding_mode(total_tokens, zero_loss_token_limit)

    focus_text = focus.strip()
    retrieval_query = " ".join(part for part in (title, focus_text) if part) or mode_clean
    if grounding_mode == "zero_loss":
        packed = pack_scoped_context(
            db=db,
            scoped_source_ids=valid_ids,
            query=retrieval_query,
            zero_loss_token_limit=zero_loss_token_limit,
        )
    else:
        nav_res = await navigate_scoped_trees(
            db=db,
            scoped_source_ids=valid_ids,
            query=retrieval_query,
            token_budget=zero_loss_token_limit,
            gateway=gateway,
            target=None,
            use_llm=False,
        )
        packed = build_packed_context_from_units(
            docs=docs,
            selected_units=nav_res.units,
            grounding_mode="tree_hybrid",
        )

    if not packed.exposed_anchors:
        yield (
            "error",
            {
                "code": ErrorCode.STUDIO_GENERATION_FAILED.value,
                "message": "所选来源文档尚未提取到有效文本单元，无法生成卡片或导图",
                "retryable": False,
            },
        )
        return

    mode_guidance = {
        "concept": "概念提炼卡：front 写核心概念/术语，back 写原文精准定义、机制与应用场景",
        "flashcard": "问答复习闪卡：front 写高频考题或自测问题，back 写直接、准确的溯源答案",
        "compare": "对比矩阵卡：front 写两个或多个方案/概念的对比维度，back 用精炼要点或 Markdown 表格列出差异与取舍",
        "quiz": "AI 问答自测题集：合理分配 single_choice（单选）、multiple_choice（多选）与 fill_blank（填空）三种题型，附准确标准答案与溯源解析",
        "mindmap": "层级思维导图：构建中心主题 -> 一级核心模块 -> 二三级关键指标与事实的知识树",
    }[mode_clean]

    default_title = {
        "concept": "核心概念知识卡",
        "flashcard": "知识点复习闪卡",
        "compare": "多维方案对比卡",
        "quiz": "知识点问答自测",
        "mindmap": "知识结构思维导图",
    }[mode_clean]
    artifact_title = title.strip() or default_title

    system_prompt = (
        MINDMAP_SYSTEM_PROMPT
        if mode_clean == "mindmap"
        else QUIZ_SYSTEM_PROMPT
        if mode_clean == "quiz"
        else CARDS_SYSTEM_PROMPT
    )
    focus_line = f"侧重内容与重点方向：{focus_text}\n" if focus_text else ""
    quiz_type_labels = {
        "single_choice": "单选题（single_choice）",
        "multiple_choice": "多选题（multiple_choice）",
        "fill_blank": "填空题（fill_blank）",
    }
    quiz_types_line = (
        f"指定出题题型（严格仅限以下题型）：{'、'.join(quiz_type_labels[t] for t in allowed_quiz_types)}\n"
        if mode_clean == "quiz"
        else ""
    )
    scale_line = (
        "分支规划：请依据所选来源原文的知识结构与逻辑脉络，自主规划最合适的一级主分支数量与多级子分支，无需机械固定分支数。\n\n"
        if mode_clean == "mindmap"
        else f"目标数量：{safe_count}\n\n"
    )
    user_prompt = (
        f"产物标题：{artifact_title}\n"
        f"{focus_line}"
        f"{quiz_types_line}"
        f"模式说明：{mode_guidance}\n"
        f"{scale_line}"
        f"{packed.context_text}\n\n"
        f"请严格基于上述来源原文"
        f"{'并优先聚焦侧重内容方向，' if focus_text else ''}"
        "生成合法 JSON，并确保每个知识点均绑定真实原文短锚点。"
    )
    messages: list[dict[str, Any]] = [
        {"role": "system", "content": system_prompt},
        {"role": "user", "content": user_prompt},
    ]

    yield (
        "status",
        {
            "stage": "generating",
            "detail": f"正在调用 {target.model} 生成{default_title}...",
        },
    )

    try:
        if studio_llm_override is not None:
            override_task = f"cards_{mode_clean}"
            raw_text = await studio_llm_override(override_task, target, messages)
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
                "message": f"卡片/导图生成失败: {exc}",
                "retryable": False,
            },
        )
        return

    parsed = extract_json_payload(raw_text)
    if not isinstance(parsed, dict):
        yield (
            "error",
            {
                "code": ErrorCode.STUDIO_GENERATION_FAILED.value,
                "message": "模型返回的 JSON 结构无法解析",
                "retryable": False,
            },
        )
        return

    final_title = str(parsed.get("title") or artifact_title).strip() or artifact_title
    slug = sanitize_slug(final_title, fallback=mode_clean)
    artifact_id = generate_id("art")

    if mode_clean == "mindmap":
        raw_root = parsed.get("root")
        if not isinstance(raw_root, dict):
            yield (
                "error",
                {
                    "code": ErrorCode.STUDIO_GENERATION_FAILED.value,
                    "message": "思维导图 JSON 缺少 root 根节点",
                    "retryable": False,
                },
            )
            return
        validated_root = _validate_mindmap_node(
            raw_root,
            path_prefix="mm_root",
            exposed_anchors=packed.exposed_anchors,
            depth=0,
        )
        # Stream each top-level branch via item_ready
        branches = validated_root.get("children") or []
        if branches:
            for branch in branches:
                yield ("item_ready", branch)
        else:
            yield ("item_ready", validated_root)

        mindmap_payload = MindmapSchema(
            schema_version=1,
            mode="mindmap",
            title=final_title,
            source_ids=packed.scoped_source_ids,
            root=MindmapNodeSchema.model_validate(validated_root),
        ).model_dump()

        abs_path, rel_path = pick_unique_studio_path(notebook_root, "cards", slug, ".mindmap.json")
        atomic_write_json(abs_path, mindmap_payload)

        db.upsert_studio_artifact(
            artifact_id=artifact_id,
            artifact_type="mindmap",
            title=final_title,
            rel_path=rel_path,
            source_ids=packed.scoped_source_ids,
            status="ready",
            meta={"mode": "mindmap", "branch_count": len(branches)},
        )
        register_studio_file_in_documents(db, notebook_root, rel_path)
        item_count = len(branches)
    else:
        raw_items = parsed.get("items")
        if not isinstance(raw_items, list) or not raw_items:
            yield (
                "error",
                {
                    "code": ErrorCode.STUDIO_GENERATION_FAILED.value,
                    "message": "知识卡片 JSON 缺少有效 items 列表",
                    "retryable": False,
                },
            )
            return

        validated_items: list[dict[str, Any]] = []
        allowed_set = set(allowed_quiz_types) if mode_clean == "quiz" and allowed_quiz_types else None
        for idx, raw_item in enumerate(raw_items, start=1):
            if len(validated_items) >= safe_count:
                break
            if not isinstance(raw_item, dict):
                continue
            card_obj = _validate_card_item(
                raw_item,
                idx=len(validated_items) + 1,
                exposed_anchors=packed.exposed_anchors,
            )
            if allowed_set is not None:
                qt = card_obj.get("question_type")
                if qt not in allowed_set:
                    continue
            validated_items.append(card_obj)
            yield ("item_ready", card_obj)

        # Graceful fallback if the LLM ignored requested question_types completely
        if not validated_items and allowed_set is not None:
            for raw_item in raw_items[:safe_count]:
                if not isinstance(raw_item, dict):
                    continue
                card_obj = _validate_card_item(
                    raw_item,
                    idx=len(validated_items) + 1,
                    exposed_anchors=packed.exposed_anchors,
                )
                validated_items.append(card_obj)
                yield ("item_ready", card_obj)

        if not validated_items:
            yield (
                "error",
                {
                    "code": ErrorCode.STUDIO_GENERATION_FAILED.value,
                    "message": "未生成任何有效知识卡片",
                    "retryable": False,
                },
            )
            return

        cards_payload = CardsSchema(
            schema_version=1,
            mode=mode_clean,  # type: ignore[arg-type]
            title=final_title,
            source_ids=packed.scoped_source_ids,
            items=[CardItemSchema.model_validate(c) for c in validated_items],
        ).model_dump()

        abs_path, rel_path = pick_unique_studio_path(notebook_root, "cards", slug, ".cards.json")
        atomic_write_json(abs_path, cards_payload)

        db.upsert_studio_artifact(
            artifact_id=artifact_id,
            artifact_type="cards",
            title=final_title,
            rel_path=rel_path,
            source_ids=packed.scoped_source_ids,
            status="ready",
            meta={"mode": mode_clean, "item_count": len(validated_items)},
        )
        register_studio_file_in_documents(db, notebook_root, rel_path)
        item_count = len(validated_items)

    estimated_cost = estimate_cost_usd(
        target.model,
        prompt_tokens,
        completion_tokens,
        pricing_overrides=pricing_overrides,
    )
    db.log_token_usage(
        task_type="cards",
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
            "mode": mode_clean,
            "count": item_count,
            "usage": {
                "prompt_tokens": prompt_tokens,
                "completion_tokens": completion_tokens,
                "estimated_cost_usd": estimated_cost,
            },
        },
    )
