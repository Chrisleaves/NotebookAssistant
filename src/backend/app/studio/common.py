"""Shared utilities for Studio pipelines: slugging, JSON parsing, citation hydration, and note promotion."""

from __future__ import annotations

import json
import re
from pathlib import Path
from typing import Any, Awaitable, Callable

from app.agent.citation_verifier import build_citation_object, resolve_exposed_anchor
from app.core.envelope import AppError, ErrorCode, generate_id, utc_now_iso
from app.core.security import resolve_safe_path, sha256_file
from app.providers.gateway import ResolvedModelTarget
from app.retrieval.context_packer import ExposedUnit
from app.storage.sqlite_db import NotebookDB

_UNSAFE_SLUG_RE = re.compile(r'[\\/:*?"<>|\r\n]+')
_WHITESPACE_COLLAPSE_RE = re.compile(r"\s+")
_JSON_FENCE_RE = re.compile(r"```(?:json)?\s*([\[{].*?[\]}])\s*```", re.DOTALL)
_ANCHOR_IN_TEXT_RE = re.compile(r"\[?\s*(S\d+-[A-Za-z0-9-]+)\s*\]?")

StudioLlmOverrideFn = Callable[
    [str, ResolvedModelTarget, list[dict[str, Any]]],
    Awaitable[str],
]


def sse_frame(event_name: str, payload: dict[str, Any]) -> str:
    return f"event: {event_name}\ndata: {json.dumps(payload, ensure_ascii=False)}\n\n"


def sanitize_slug(title: str, fallback: str = "artifact", max_len: int = 64) -> str:
    cleaned = _UNSAFE_SLUG_RE.sub("_", (title or "").strip())
    cleaned = _WHITESPACE_COLLAPSE_RE.sub("_", cleaned).strip(" ._")
    return cleaned[:max_len] or fallback


def pick_unique_studio_path(
    notebook_root: Path,
    subdir: str,
    slug: str,
    suffix: str,
) -> tuple[Path, str]:
    """Return (abs_path, rel_posix) guaranteed not to collide with existing files in studio/<subdir>/."""
    base_dir = resolve_safe_path(notebook_root, f"studio/{subdir}")
    base_dir.mkdir(parents=True, exist_ok=True)
    candidate = base_dir / f"{slug}{suffix}"
    idx = 1
    while candidate.exists():
        candidate = base_dir / f"{slug}_{idx}{suffix}"
        idx += 1
    rel_posix = candidate.relative_to(notebook_root.resolve()).as_posix()
    return candidate, rel_posix


def resolve_studio_source_ids(
    db: NotebookDB,
    requested_source_ids: list[str] | None,
    *,
    zero_loss_limit: int = 48000,
) -> list[str]:
    if requested_source_ids is not None:
        ids = [s for s in requested_source_ids if s]
    else:
        ids = db.get_scope_summary(zero_loss_token_limit=zero_loss_limit)["selected_source_ids"]
    if not ids:
        raise AppError(
            ErrorCode.VALIDATION_ERROR,
            "请至少勾选一份已解析完成的来源文档后再生成 Studio 产物",
            status_code=400,
        )
    unique_ids = list(dict.fromkeys(ids))
    doc_map = db.get_documents_by_ids(unique_ids)
    valid = [doc_id for doc_id in unique_ids if doc_id in doc_map]
    if not valid:
        raise AppError(
            ErrorCode.SOURCE_NOT_FOUND,
            "指定的来源文档不存在，请刷新工程树后重试",
            status_code=404,
            details={"source_ids": ids},
        )
    return valid


def extract_json_payload(raw_text: str) -> dict[str, Any] | list[Any] | None:
    """Robustly extract a JSON object or array from LLM text (handling Markdown fences)."""
    text = (raw_text or "").strip()
    if not text:
        return None
    fenced = _JSON_FENCE_RE.search(text)
    if fenced:
        candidate = fenced.group(1).strip()
        try:
            return json.loads(candidate)
        except Exception:
            pass

    try:
        return json.loads(text)
    except Exception:
        pass

    obj_start, obj_end = text.find("{"), text.rfind("}")
    arr_start, arr_end = text.find("["), text.rfind("]")
    candidates: list[str] = []
    if obj_start != -1 and obj_end > obj_start:
        candidates.append(text[obj_start : obj_end + 1])
    if arr_start != -1 and arr_end > arr_start:
        candidates.append(text[arr_start : arr_end + 1])
    # Try whichever opens earlier first
    candidates.sort(key=lambda s: text.find(s))
    for cand in candidates:
        try:
            return json.loads(cand)
        except Exception:
            continue
    return None


def hydrate_citations_from_raw(
    raw_citations: list[Any],
    exposed_anchors: dict[str, ExposedUnit],
    *,
    extra_anchor_codes: list[str] | None = None,
) -> list[dict[str, Any]]:
    """Validate anchor codes strictly against exposed_anchors and hydrate full CitationObject dicts."""
    candidate_codes: list[str] = []
    for item in raw_citations or []:
        if isinstance(item, str):
            for match in _ANCHOR_IN_TEXT_RE.findall(item):
                candidate_codes.append(match)
        elif isinstance(item, dict):
            raw_code = str(item.get("anchor_code") or item.get("anchor") or "").strip()
            for match in _ANCHOR_IN_TEXT_RE.findall(raw_code):
                candidate_codes.append(match)
    for code in extra_anchor_codes or []:
        for match in _ANCHOR_IN_TEXT_RE.findall(str(code)):
            candidate_codes.append(match)

    hydrated: list[dict[str, Any]] = []
    seen_pages: set[tuple[str, int]] = set()
    for code in candidate_codes:
        unit = resolve_exposed_anchor(code, exposed_anchors)
        if unit is None:
            continue
        page_key = (unit.document_id, int(unit.page_no))
        if page_key in seen_pages:
            continue
        seen_pages.add(page_key)
        hydrated.append(build_citation_object(len(hydrated) + 1, unit))
    return hydrated


def register_studio_file_in_documents(
    db: NotebookDB,
    notebook_root: Path,
    rel_path: str,
) -> None:
    """Keep the documents table synced for studio/ zone files (never auto-selected in Ask scope)."""
    abs_path = resolve_safe_path(notebook_root, rel_path)
    if not abs_path.exists() or not abs_path.is_file():
        return
    stat = abs_path.stat()
    db.upsert_document_placeholder(
        doc_id=generate_id("doc"),
        rel_path=rel_path,
        zone="studio",
        name=abs_path.name,
        file_ext=abs_path.suffix.lower() or ".json",
        sha256=sha256_file(abs_path),
        size_bytes=stat.st_size,
        mtime_ns=stat.st_mtime_ns,
        index_status="ready",
        selected_in_scope=0,
    )


def _format_citation_footnote(cit: dict[str, Any]) -> str:
    idx = cit.get("index", 1)
    doc_name = cit.get("document_name") or cit.get("document_id") or "未知文档"
    page_no = cit.get("page_no", 1)
    anchor = cit.get("anchor_code", "")
    excerpt = cit.get("excerpt", "")
    stem = Path(str(doc_name)).stem
    anchor_part = f"，`{anchor}`" if anchor else ""
    excerpt_part = f"：{excerpt}" if excerpt else ""
    return f"- [{idx}] [[{stem}]]（**{doc_name}**，第 {page_no} 页{anchor_part}）{excerpt_part}"


def _render_mindmap_outline(
    node: dict[str, Any],
    depth: int,
    lines: list[str],
    collected_cits: list[dict[str, Any]],
) -> None:
    indent = "  " * depth
    label = str(node.get("label") or "").strip()
    cits = node.get("citations") or []
    cit_tags = ""
    if cits:
        tags: list[str] = []
        for c in cits:
            collected_cits.append(c)
            tags.append(f"[{len(collected_cits)}]")
        cit_tags = " " + "".join(tags)
    lines.append(f"{indent}- {label}{cit_tags}")
    for child in node.get("children") or []:
        if isinstance(child, dict):
            _render_mindmap_outline(child, depth + 1, lines, collected_cits)


def _render_mindmap_mermaid(root: dict[str, Any]) -> list[str]:
    edges: list[str] = ["```mermaid", "flowchart LR"]
    counter = 0

    def _walk(node: dict[str, Any], parent_nid: str | None) -> None:
        nonlocal counter
        counter += 1
        nid = f"N{counter}"
        safe_label = str(node.get("label") or "").replace('"', "'").replace("\n", " ")[:48]
        edges.append(f'    {nid}["{safe_label}"]')
        if parent_nid is not None:
            edges.append(f"    {parent_nid} --> {nid}")
        for ch in (node.get("children") or [])[:12]:
            if isinstance(ch, dict):
                _walk(ch, nid)

    _walk(root, None)
    edges.append("```")
    return edges


def render_artifact_as_obsidian_markdown(
    artifact: dict[str, Any],
    payload: Any,
    *,
    note_title: str | None = None,
) -> str:
    """Convert any Studio artifact (report/deck/cards/mindmap) into clean Obsidian Markdown."""
    art_type = artifact["artifact_type"]
    title = (note_title or artifact.get("title") or "Studio 产物笔记").strip()
    now = utc_now_iso()

    frontmatter = [
        "---",
        f'title: "{title.replace(chr(34), chr(39))}"',
        f"studio_artifact_id: {artifact['id']}",
        f"artifact_type: {art_type}",
        f"created_at: {now}",
        f"tags: [studio, {art_type}, grounded]",
        "---",
        "",
    ]

    if art_type == "report":
        body = str(payload or "").strip()
        if body.startswith("---"):
            # Strip existing frontmatter if any
            parts = body.split("---", 2)
            if len(parts) == 3:
                body = parts[2].strip()
        if not body.startswith("#"):
            body = f"# {title}\n\n{body}"
        return "\n".join(frontmatter) + body + "\n"

    if art_type == "deck":
        data = payload if isinstance(payload, dict) else {}
        lines = [*frontmatter, f"# {title}", ""]
        if data.get("subtitle"):
            lines.extend([f"> {data['subtitle']}", ""])
        all_cits: list[dict[str, Any]] = []
        seen_anchors: set[str] = set()
        for slide in data.get("slides") or []:
            s_idx = slide.get("slide_index", "")
            s_title = slide.get("title", "")
            lines.append(f"## 第 {s_idx} 页：{s_title}")
            if slide.get("subtitle"):
                lines.append(f"*{slide['subtitle']}*")
            lines.append("")
            for b in slide.get("bullets") or []:
                lines.append(f"- {b}")
            if slide.get("columns"):
                for col in slide["columns"]:
                    lines.append(f"### {col.get('heading', '')}")
                    for pt in col.get("points") or []:
                        lines.append(f"- {pt}")
            if slide.get("kpi_cards"):
                for kpi in slide["kpi_cards"]:
                    lines.append(
                        f"- **{kpi.get('label', '')}**：`{kpi.get('value', '')}` — {kpi.get('detail', '')}"
                    )
            if slide.get("table") and slide["table"].get("headers"):
                headers = slide["table"]["headers"]
                lines.append("| " + " | ".join(str(h) for h in headers) + " |")
                lines.append("| " + " | ".join("---" for _ in headers) + " |")
                for row in slide["table"].get("rows") or []:
                    padded = list(row) + [""] * max(0, len(headers) - len(row))
                    lines.append("| " + " | ".join(str(c) for c in padded[: len(headers)]) + " |")
            if slide.get("speaker_notes"):
                lines.extend(["", "> [!note] 演讲者备注", f"> {slide['speaker_notes']}"])
            lines.append("")
            for c in slide.get("citations") or []:
                ac = str(c.get("anchor_code") or "")
                if ac and ac not in seen_anchors:
                    seen_anchors.add(ac)
                    all_cits.append({**c, "index": len(all_cits) + 1})
        if all_cits:
            lines.extend(["## 参考出处", ""])
            for c in all_cits:
                lines.append(_format_citation_footnote(c))
        return "\n".join(lines).rstrip() + "\n"

    if art_type == "cards":
        data = payload if isinstance(payload, dict) else {}
        mode = data.get("mode", "concept")
        callout_kind = {"flashcard": "question", "compare": "info", "concept": "tip", "quiz": "question"}.get(mode, "tip")
        qtype_labels = {
            "single_choice": "单选题",
            "multiple_choice": "多选题",
            "fill_blank": "填空题",
        }
        lines = [*frontmatter, f"# {title}", ""]
        all_cits = []
        seen_anchors = set()
        for idx, item in enumerate(data.get("items") or [], start=1):
            tags_str = " ".join(f"#{t}" for t in (item.get("tags") or []))
            if mode == "quiz":
                qt_label = qtype_labels.get(str(item.get("question_type") or ""), "问答")
                lines.append(f"## 第 {idx} 题（{qt_label}）{item.get('title', '')}".strip())
                lines.append("")
                lines.append(str(item.get("front") or ""))
                options = item.get("options") or []
                if options:
                    lines.append("")
                    for opt in options:
                        lines.append(f"- {opt}")
                answers = item.get("correct_answers") or []
                lines.append("")
                if answers:
                    lines.append(f"> [!success] 参考答案：{'、'.join(str(a) for a in answers)}")
                else:
                    lines.append("> [!success] 解析")
                for back_line in str(item.get("back") or "").splitlines():
                    lines.append(f"> {back_line}")
                lines.append("")
            else:
                lines.append(f"## {item.get('title', '知识卡片')}")
                if tags_str:
                    lines.append(tags_str)
                lines.append("")
                lines.append(f"> [!{callout_kind}] {item.get('front', '')}")
                for back_line in str(item.get("back") or "").splitlines():
                    lines.append(f"> {back_line}")
                lines.append("")
            for c in item.get("citations") or []:
                ac = str(c.get("anchor_code") or "")
                if ac and ac not in seen_anchors:
                    seen_anchors.add(ac)
                    all_cits.append({**c, "index": len(all_cits) + 1})
        if all_cits:
            lines.extend(["## 参考出处", ""])
            for c in all_cits:
                lines.append(_format_citation_footnote(c))
        return "\n".join(lines).rstrip() + "\n"

    # mindmap
    data = payload if isinstance(payload, dict) else {}
    root = data.get("root") if isinstance(data.get("root"), dict) else {"label": title, "children": []}
    lines = [*frontmatter, f"# {title}", "", "## 知识结构图谱", ""]
    lines.extend(_render_mindmap_mermaid(root))
    lines.extend(["", "## 层级大纲", ""])
    collected: list[dict[str, Any]] = []
    _render_mindmap_outline(root, 0, lines, collected)
    if collected:
        lines.extend(["", "## 参考出处", ""])
        for idx, c in enumerate(collected, start=1):
            lines.append(_format_citation_footnote({**c, "index": idx}))
    return "\n".join(lines).rstrip() + "\n"
