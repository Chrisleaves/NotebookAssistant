"""Level 2 Ask Tab: chat sessions, grounded SSE streaming chat, and save-as-note."""

from __future__ import annotations

import asyncio
import json
import logging
import re
from pathlib import Path
from typing import Any

from fastapi import APIRouter, Depends, Request
from fastapi.responses import StreamingResponse
from pydantic import BaseModel

from app.agent.grounded_agent import run_grounded_chat_stream
from app.api.deps import AppContainer, get_container, get_request_id, require_auth
from app.core.envelope import AppError, ErrorCode, generate_id, ok, utc_now_iso
from app.core.security import infer_zone, normalize_rel_path, resolve_safe_path, sha256_file
from app.parsers.indexer import index_single_document
from app.storage.atomic_io import atomic_write_text

logger = logging.getLogger(__name__)

router = APIRouter(
    prefix="/api/v1/notebooks/{notebook_id}",
    tags=["chat"],
    dependencies=[Depends(require_auth)],
)

_BACKGROUND_TASKS: set[asyncio.Task[Any]] = set()
_REASONING_MODEL_HINT_RE = re.compile(
    r"(reasoner|thinking|\br1\b|qwq|\bo[134](-|$)|gpt-5|deepseek-r)", re.IGNORECASE
)

_UNSAFE_FILENAME_RE = re.compile(r'[\\/:*?"<>|\r\n]+')
_DEFAULT_UNTITLED_SET = {"", "新对话", "new chat", "untitled"}
_TITLE_EDGE_PUNCT_RE = re.compile(r'^[\s"\'“”‘’《》【】\[\]「」『』#*\-·•:：]+|[\s"\'“”‘’《》【】\[\]「」『』.。!！?？,，;；:：]+$')
_SESSION_TITLE_SYSTEM_PROMPT = (
    "你是对话标题提炼助手。请仅根据用户的第一句提问，提炼一个 6~14 字的简洁中文对话标题（英文提问则 3~6 个词）。"
    "要求：准确概括问题主题，不加书名号、引号、序号、前缀或末尾标点，不要解释，只输出标题本身。"
)


class CreateSessionRequest(BaseModel):
    title: str = "新对话"


class ChatStreamRequest(BaseModel):
    query: str
    source_ids: list[str] | None = None
    strict_verify: bool = False
    model_override: dict[str, Any] | str | None = None


class SaveAsNoteRequest(BaseModel):
    title: str | None = None
    target_dir: str = "notes"


def _sanitize_note_filename(title: str) -> str:
    cleaned = _UNSAFE_FILENAME_RE.sub("_", title.strip()).strip(" .")
    return cleaned[:80] or "AI问答摘录"


def _sanitize_session_title(raw: str) -> str:
    first_line = (raw or "").strip().splitlines()[0].strip() if (raw or "").strip() else ""
    cleaned = re.sub(r"\s+", " ", first_line)
    cleaned = _TITLE_EDGE_PUNCT_RE.sub("", cleaned).strip()
    if len(cleaned) > 22:
        cleaned = cleaned[:20].rstrip() + "…"
    return cleaned


def _fallback_session_title(query: str) -> str:
    cleaned = _sanitize_session_title(query)
    if len(cleaned) > 18:
        return cleaned[:17].rstrip() + "…"
    return cleaned or "新对话"


async def _auto_name_session_with_ai(
    *,
    db: Any,
    gateway: Any,
    session_id: str,
    query: str,
    model_override: dict[str, Any] | str | None,
    title_override: Any | None = None,
) -> str | None:
    """Ask the configured AI model to summarize a concise session title from the first query."""
    try:
        if title_override is not None:
            raw_title = await title_override(query, model_override)
        else:
            target = gateway.resolve_slot_with_fallback(
                primary="chat",
                fallback="reasoning",
                model_override=model_override,
            )
            # If chatting on a slow reasoning model, prefer fast default chat slot for title if available
            if _REASONING_MODEL_HINT_RE.search(target.model or ""):
                try:
                    fast_target = gateway.resolve_slot_with_fallback(
                        primary="chat",
                        fallback="chat",
                        model_override=None,
                    )
                    if fast_target and not _REASONING_MODEL_HINT_RE.search(fast_target.model or ""):
                        target = fast_target
                except Exception:
                    pass
            is_reasoning_target = bool(_REASONING_MODEL_HINT_RE.search(target.model or ""))
            comp = await gateway.complete_chat(
                target=target,
                messages=[
                    {"role": "system", "content": _SESSION_TITLE_SYSTEM_PROMPT},
                    {"role": "user", "content": query[:400]},
                ],
                temperature=0.2,
                max_tokens=None if is_reasoning_target else 128,
                timeout=15.0,
            )
            raw_title = comp.content

        ai_title = _sanitize_session_title(str(raw_title or ""))
        if ai_title and ai_title.lower() not in _DEFAULT_UNTITLED_SET:
            db.update_session_title(session_id, ai_title)
            return ai_title
    except Exception as exc:
        logger.debug("Auto session title generation fell back for %s: %s", session_id, exc)
    return None


def _sse_frame(event_name: str, payload: dict[str, Any]) -> str:
    return f"event: {event_name}\ndata: {json.dumps(payload, ensure_ascii=False)}\n\n"


@router.get("/sessions")
def list_sessions(
    notebook_id: str,
    request: Request,
    container: AppContainer = Depends(get_container),
):
    _, _, db = container.workspace.get_notebook_db(notebook_id)
    return ok({"items": db.list_sessions()}, request_id=get_request_id(request))


@router.post("/sessions")
def create_session(
    notebook_id: str,
    payload: CreateSessionRequest,
    request: Request,
    container: AppContainer = Depends(get_container),
):
    _, _, db = container.workspace.get_notebook_db(notebook_id)
    title = payload.title.strip() or "新对话"
    session = db.create_session(generate_id("sess"), title=title)
    container.workspace.touch_notebook(notebook_id)
    return ok(session, request_id=get_request_id(request))


@router.get("/sessions/{session_id}/messages")
def list_session_messages(
    notebook_id: str,
    session_id: str,
    request: Request,
    container: AppContainer = Depends(get_container),
):
    _, _, db = container.workspace.get_notebook_db(notebook_id)
    if db.get_session(session_id) is None:
        raise AppError(
            ErrorCode.SOURCE_NOT_FOUND,
            f"未找到对话会话: {session_id}",
            status_code=404,
            details={"session_id": session_id},
        )
    return ok({"items": db.list_messages(session_id)}, request_id=get_request_id(request))


@router.delete("/sessions/{session_id}")
def delete_session(
    notebook_id: str,
    session_id: str,
    request: Request,
    container: AppContainer = Depends(get_container),
):
    _, _, db = container.workspace.get_notebook_db(notebook_id)
    deleted = db.delete_session(session_id)
    if not deleted:
        raise AppError(
            ErrorCode.SOURCE_NOT_FOUND,
            f"未找到对话会话: {session_id}",
            status_code=404,
            details={"session_id": session_id},
        )
    return ok({"id": session_id, "deleted": True}, request_id=get_request_id(request))


@router.post("/sessions/{session_id}/chat/stream")
async def chat_stream(
    notebook_id: str,
    session_id: str,
    payload: ChatStreamRequest,
    request: Request,
    container: AppContainer = Depends(get_container),
):
    _, nb_root, db = container.workspace.get_notebook_db(notebook_id)
    session_rec = db.get_session(session_id)
    if session_rec is None:
        raise AppError(
            ErrorCode.SOURCE_NOT_FOUND,
            f"未找到对话会话: {session_id}",
            status_code=404,
            details={"session_id": session_id},
        )

    query = payload.query.strip()
    if not query:
        raise AppError(ErrorCode.VALIDATION_ERROR, "提问内容不能为空", status_code=400)

    settings = container.workspace.get_settings_raw()
    zero_loss_limit = int(settings["grounding_defaults"].get("zero_loss_token_limit", 48000))

    if payload.source_ids is not None:
        scoped_ids = list(payload.source_ids)
    else:
        scoped_ids = db.get_scope_summary(zero_loss_token_limit=zero_loss_limit)[
            "selected_source_ids"
        ]

    # Auto-title untitled sessions from their first message (immediate fallback + concurrent AI summary)
    existing_title = str(session_rec.get("title") or "").strip()
    is_first_message = len(db.list_recent_messages(session_id, limit=1)) == 0
    should_auto_title = is_first_message and existing_title.lower() in _DEFAULT_UNTITLED_SET
    if should_auto_title:
        db.update_session_title(session_id, _fallback_session_title(query))

    # Persist user message immediately
    db.add_message(
        message_id=generate_id("msg"),
        session_id=session_id,
        role="user",
        content=query,
        scoped_source_ids=scoped_ids,
    )

    assistant_msg_id = generate_id("msg")
    pricing_overrides = container.workspace.get_pricing_overrides()
    stream_override = getattr(request.app.state, "chat_stream_override", None)
    critic_override = getattr(request.app.state, "critic_override", None)
    tree_navigator_override = getattr(request.app.state, "tree_navigator_override", None)
    embed_override = getattr(request.app.state, "embed_override", None)
    title_override = getattr(request.app.state, "chat_title_override", None)

    title_task: asyncio.Task[str | None] | None = None
    if should_auto_title and (title_override is not None or not container.config.test_mode):
        title_task = container.track_background_task(
            _auto_name_session_with_ai(
                db=db,
                gateway=container.gateway,
                session_id=session_id,
                query=query,
                model_override=payload.model_override,
                title_override=title_override,
            )
        )

        def _cleanup_title_task(t: asyncio.Task[str | None]) -> None:
            if not t.cancelled():
                t.exception()

        title_task.add_done_callback(_cleanup_title_task)

    async def sse_generator():
        completed = False
        try:
            async for event_name, data in run_grounded_chat_stream(
                db=db,
                gateway=container.gateway,
                notebook_id=notebook_id,
                session_id=session_id,
                message_id=assistant_msg_id,
                query=query,
                scoped_source_ids=scoped_ids,
                notebook_root=nb_root,
                strict_verify=payload.strict_verify,
                model_override=payload.model_override,
                zero_loss_token_limit=zero_loss_limit,
                pricing_overrides=pricing_overrides,
                stream_override=stream_override,
                critic_override=critic_override,
                tree_navigator_override=tree_navigator_override,
                embed_override=embed_override,
            ):
                if event_name == "done":
                    completed = True
                    if title_task is not None:
                        try:
                            await asyncio.wait_for(asyncio.shield(title_task), timeout=2.0)
                        except Exception:
                            pass
                yield _sse_frame(event_name, data)
        except asyncio.CancelledError:
            raise
        except AppError as exc:
            yield _sse_frame(
                "error",
                {
                    "code": exc.code.value,
                    "message": exc.message,
                    "retryable": exc.retryable,
                    "details": exc.details,
                },
            )
        except Exception as exc:
            yield _sse_frame(
                "error",
                {
                    "code": ErrorCode.INTERNAL_ERROR.value,
                    "message": f"问答流式输出中断: {exc}",
                    "retryable": True,
                },
            )
        finally:
            if not completed and title_task is not None and not title_task.done():
                title_task.cancel()

    return StreamingResponse(
        sse_generator(),
        media_type="text/event-stream; charset=utf-8",
        headers={
            "Cache-Control": "no-cache",
            "Connection": "keep-alive",
            "X-Accel-Buffering": "no",
        },
    )


@router.post("/messages/{message_id}/save-as-note")
def save_message_as_note(
    notebook_id: str,
    message_id: str,
    payload: SaveAsNoteRequest,
    request: Request,
    container: AppContainer = Depends(get_container),
):
    _, nb_root, db = container.workspace.get_notebook_db(notebook_id)
    msg = db.get_message(message_id)
    if msg is None:
        raise AppError(
            ErrorCode.SOURCE_NOT_FOUND,
            f"未找到对话消息: {message_id}",
            status_code=404,
            details={"message_id": message_id},
        )

    target_rel_dir = normalize_rel_path(payload.target_dir or "notes")
    if infer_zone(target_rel_dir, allow_root_as_sources=False) != "notes":
        raise AppError(
            ErrorCode.VALIDATION_ERROR,
            "保存笔记目录必须位于 notes/ 下",
            status_code=400,
            details={"target_dir": target_rel_dir},
        )

    note_title = (payload.title or "").strip() or f"溯源摘录-{message_id[-6:]}"
    safe_stem = _sanitize_note_filename(note_title)
    target_dir_abs = resolve_safe_path(nb_root, target_rel_dir)
    target_dir_abs.mkdir(parents=True, exist_ok=True)

    candidate = target_dir_abs / f"{safe_stem}.md"
    suffix_idx = 1
    while candidate.exists():
        candidate = target_dir_abs / f"{safe_stem}_{suffix_idx}.md"
        suffix_idx += 1

    rel_posix = candidate.relative_to(nb_root).as_posix()

    lines = [
        "---",
        f"title: {json.dumps(note_title, ensure_ascii=False)}",
        f"source_message_id: {message_id}",
        f"created_at: {utc_now_iso()}",
        "tags: [ai-note, grounded]",
        "---",
        "",
        f"# {note_title}",
        "",
        msg["content"],
    ]

    citations = msg.get("citations") or []
    if citations:
        lines.extend(["", "## 参考出处", ""])
        for cit in citations:
            heading_part = f" · {cit['heading_path']}" if cit.get("heading_path") else ""
            lines.append(
                f"- [{cit['index']}] **{cit['document_name']}**（第 {cit['page_no']} 页{heading_part}，`{cit['anchor_code']}`）：{cit.get('excerpt', '')}"
            )

    md_text = "\n".join(lines).rstrip() + "\n"
    atomic_write_text(candidate, md_text)
    stat = candidate.stat()

    doc = db.upsert_document_placeholder(
        doc_id=generate_id("doc"),
        rel_path=rel_posix,
        zone="notes",
        name=candidate.name,
        file_ext=".md",
        sha256=sha256_file(candidate),
        size_bytes=stat.st_size,
        mtime_ns=stat.st_mtime_ns,
        index_status="indexing",
        selected_in_scope=1,
    )
    index_single_document(
        db=db,
        notebook_id=notebook_id,
        notebook_root=nb_root,
        document_id=doc["id"],
        rel_path=rel_posix,
        job_bus=container.job_bus,
    )
    container.workspace.touch_notebook(notebook_id)

    return ok(
        {
            "document_id": doc["id"],
            "rel_path": rel_posix,
            "title": note_title,
        },
        request_id=get_request_id(request),
    )
