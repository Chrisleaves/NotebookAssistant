"""Strict-grounding Agent: Zero-Loss injection, PydanticAI scoped read-only tools, and refusal guardrails."""

from __future__ import annotations

import logging
from dataclasses import dataclass
from typing import Any, AsyncIterator, Callable

from pydantic_ai import Agent, RunContext

from app.agent.citation_verifier import StreamingCitationRewriter
from app.core.envelope import AppError
from app.core.token_counter import count_tokens, estimate_cost_usd
from app.providers.gateway import ProviderGateway, ResolvedModelTarget, StreamDelta
from app.retrieval.context_packer import PackedContext, pack_scoped_context
from app.retrieval.fts_search import search_scoped_units
from app.storage.sqlite_db import NotebookDB

logger = logging.getLogger(__name__)

GROUNDED_SYSTEM_PROMPT = """你是 NotebookAssistant 的严谨知识研读助手，必须严格遵守以下零幻觉护栏：
1. 【严格限定来源】你只能基于下文“严格限定来源原文”中提供的内容作答，严禁调用预训练记忆补充文档中未出现的数字、结论、专有名词或外部事实。
2. 【逐句强制引用】每一个事实性陈述、数据指标或要点末尾，必须原样附上对应原文的短锚点标签（例如 [S1-P4-B2]、[S2-SL5]、[S3-H1-P2]）。绝对不可编造上下文中不存在的锚点编号。
3. 【无依据强制拒答】如果当前勾选的来源原文中缺乏回答问题所需的直接依据，必须明确回复：“当前勾选的来源文件中未提及相关内容”，并列出你已查阅的来源文件名以及缺失的关键信息点，严禁猜测或编造答案。
4. 【忠实表达】回答应条理清晰、客观准确，使用与用户提问一致的语言。"""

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
    if document_id not in deps.scoped_source_ids:
        return []
    with deps.db.connect() as conn:
        rows = conn.execute(
            """
            SELECT id, parent_id, title, level, page_start, page_end, summary, token_count
            FROM doc_tree_nodes
            WHERE document_id = ?
            ORDER BY sort_order ASC
            """,
            (document_id,),
        ).fetchall()
    return [dict(r) for r in rows]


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
    if document_id not in deps.scoped_source_ids:
        return []
    start = max(1, int(page_start))
    end = min(start + 7, max(start, int(page_end)))
    with deps.db.connect() as conn:
        rows = conn.execute(
            """
            SELECT id AS unit_id, document_id, anchor_code, page_no, heading_path, content
            FROM source_units
            WHERE document_id = ? AND page_no >= ? AND page_no <= ?
            ORDER BY unit_index ASC
            """,
            (document_id, start, end),
        ).fetchall()
    return [dict(r) for r in rows]


def build_pydantic_grounded_agent(model: Any):
    """Build a PydanticAI Agent equipped with the 4 strictly scoped read-only tools."""
    agent: Agent[GroundedDeps, str] = Agent(
        model=model,
        deps_type=GroundedDeps,
        system_prompt=GROUNDED_SYSTEM_PROMPT,
    )

    @agent.tool
    def list_scoped_sources(ctx: RunContext[GroundedDeps]) -> list[dict[str, Any]]:
        """列出当前勾选的来源文件名、页数与 Token 数。"""
        return tool_list_scoped_sources(ctx.deps)

    @agent.tool
    def get_doc_tree(ctx: RunContext[GroundedDeps], document_id: str) -> list[dict[str, Any]]:
        """返回指定已勾选文档的层级章节目录树。"""
        return tool_get_doc_tree(ctx.deps, document_id)

    @agent.tool
    def search_scoped_chunks(
        ctx: RunContext[GroundedDeps],
        query: str,
        top_k: int = 12,
    ) -> list[dict[str, Any]]:
        """在当前勾选的来源范围内执行关键词全文检索。"""
        return tool_search_scoped_chunks(ctx.deps, query, top_k=top_k)

    @agent.tool
    def read_source_pages(
        ctx: RunContext[GroundedDeps],
        document_id: str,
        page_start: int,
        page_end: int,
    ) -> list[dict[str, Any]]:
        """按页读取已勾选文档的完整原文（单次最多 8 页）。"""
        return tool_read_source_pages(ctx.deps, document_id, page_start, page_end)

    return agent


def build_chat_messages(
    *,
    packed: PackedContext,
    history: list[dict[str, Any]],
    query: str,
) -> list[dict[str, str]]:
    """Construct OpenAI-compatible message list injecting scoped evidence and concise history."""
    messages: list[dict[str, str]] = [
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
        "请严格仅基于上述已勾选来源原文回答，并为每条关键事实标注对应原文锚点（如 [S1-P1-B1]）。"
        "若来源中无相关依据，请直接声明“当前勾选的来源文件中未提及相关内容”并列出已查阅文档名。"
    )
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
    [ResolvedModelTarget, list[dict[str, str]]],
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
    strict_verify: bool = False,
    model_override: dict[str, Any] | str | None = None,
    zero_loss_token_limit: int = 48000,
    pricing_overrides: dict[str, dict[str, float]] | None = None,
    stream_override: StreamOverrideFn | None = None,
) -> AsyncIterator[tuple[str, dict[str, Any]]]:
    """Execute the full Phase 1 grounded chat pipeline, yielding (sse_event, payload_dict) tuples."""
    packed = pack_scoped_context(
        db=db,
        scoped_source_ids=scoped_source_ids,
        query=query,
        zero_loss_token_limit=zero_loss_token_limit,
    )

    # Resolve provider target (unless we short-circuit on empty scope/no units)
    if not packed.scoped_source_ids or not packed.exposed_anchors:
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
        yield (
            "status",
            {
                "stage": "retrieving",
                "detail": "检查已勾选来源文档...",
            },
        )
        yield ("token", {"delta": refusal_text})
        yield ("citations", {"items": []})
        if strict_verify:
            yield (
                "critic",
                {
                    "passed": True,
                    "grounding_score": 1.0,
                    "revised": False,
                    "removed_claims": [],
                },
            )
        db.add_message(
            message_id=message_id,
            session_id=session_id,
            role="assistant",
            content=refusal_text,
            scoped_source_ids=packed.scoped_source_ids,
            grounding_mode=packed.grounding_mode,
            citations=[],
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

    yield (
        "meta",
        {
            "message_id": message_id,
            "grounding_mode": packed.grounding_mode,
            "scoped_count": len(packed.scoped_source_ids),
            "provider_id": target.provider_id,
            "model": target.model,
        },
    )

    doc_names = "、".join(f"《{m['document_name']}》" for m in packed.source_manifest[:3])
    if len(packed.source_manifest) > 3:
        doc_names += f" 等 {len(packed.source_manifest)} 份文档"

    yield (
        "status",
        {
            "stage": "retrieving" if packed.grounding_mode == "zero_loss" else "reading_tree",
            "detail": f"已加载 {doc_names}（模式：{packed.grounding_mode}）",
        },
    )

    # Fetch previous messages (excluding the just-inserted current user query if already saved)
    prior_messages = db.list_messages(session_id)
    if prior_messages and prior_messages[-1]["role"] == "user" and prior_messages[-1]["content"] == query:
        prior_messages = prior_messages[:-1]

    messages = build_chat_messages(packed=packed, history=prior_messages, query=query)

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
                if cleaned_delta:
                    yield ("token", {"delta": cleaned_delta})
            elif chunk.kind == "usage":
                prompt_tokens = chunk.prompt_tokens
                completion_tokens = chunk.completion_tokens

        tail = rewriter.flush()
        if tail:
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

    yield ("citations", {"items": citations})

    critic_report: dict[str, Any] | None = None
    if strict_verify:
        yield (
            "status",
            {
                "stage": "critic_checking",
                "detail": "正在执行引用覆盖度核验...",
            },
        )
        is_refusal = "未提及相关内容" in final_content
        has_valid_citations = len(citations) > 0
        passed = is_refusal or (has_valid_citations and len(rewriter.stripped_anchors) == 0)
        score = 1.0 if is_refusal else (
            round(len(citations) / max(1, len(citations) + len(rewriter.stripped_anchors)), 2)
            if has_valid_citations
            else 0.0
        )
        critic_report = {
            "passed": passed,
            "grounding_score": score,
            "revised": len(rewriter.stripped_anchors) > 0,
            "removed_claims": [f"剔除无效锚点: {a}" for a in rewriter.stripped_anchors],
        }
        yield ("critic", critic_report)

    # Estimate tokens locally if upstream provider omitted usage in stream
    if prompt_tokens <= 0:
        prompt_tokens = sum(count_tokens(m["content"]) for m in messages)
    if completion_tokens <= 0:
        completion_tokens = count_tokens(final_content) + count_tokens(final_reasoning or "")

    estimated_cost = estimate_cost_usd(
        target.model, prompt_tokens, completion_tokens, pricing_overrides=pricing_overrides
    )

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
        prompt_tokens=prompt_tokens,
        completion_tokens=completion_tokens,
    )

    db.log_token_usage(
        task_type="chat",
        provider_id=target.provider_id,
        model_id=target.model,
        prompt_tokens=prompt_tokens,
        completion_tokens=completion_tokens,
        estimated_cost_usd=estimated_cost,
    )

    yield (
        "done",
        {
            "message_id": message_id,
            "usage": {
                "prompt_tokens": prompt_tokens,
                "completion_tokens": completion_tokens,
                "estimated_cost_usd": estimated_cost,
            },
        },
    )
