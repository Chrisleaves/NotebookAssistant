"""Markdown parser: YAML Frontmatter, ATX heading sections with line anchors, and Obsidian [[wikilinks]]."""

from __future__ import annotations

import re
from pathlib import Path
from typing import Any

import frontmatter

from app.core.envelope import AppError, ErrorCode, generate_id
from app.core.token_counter import count_tokens
from app.parsers.base import ParsedDocument, ParsedUnit, TreeNodeDto, WikilinkDto

_ATX_HEADING_RE = re.compile(r"^(#{1,6})\s+(.+?)\s*#*\s*$")
_FENCE_RE = re.compile(r"^\s*(`{3,}|~{3,})")
_WIKILINK_RE = re.compile(r"\[\[([^\[\]\r\n]+?)\]\]")


def extract_frontmatter_and_body(raw_text: str) -> tuple[dict[str, Any], str, int]:
    """Return (metadata_dict, body_text, body_start_line_1based)."""
    try:
        post = frontmatter.loads(raw_text)
        meta = dict(post.metadata or {})
        body = post.content
    except Exception:
        return {}, raw_text, 1

    if not meta:
        return {}, raw_text, 1

    # Compute exact line offset of body inside raw_text
    raw_lines = raw_text.splitlines()
    body_lines = body.splitlines()
    offset = max(0, len(raw_lines) - len(body_lines))
    return meta, body, offset + 1


def extract_wikilinks(text: str) -> list[WikilinkDto]:
    """Extract [[target]] wikilinks outside fenced code blocks with line context snippets."""
    results: list[WikilinkDto] = []
    in_fence = False
    for line in text.splitlines():
        if _FENCE_RE.match(line):
            in_fence = not in_fence
            continue
        if in_fence:
            continue
        for match in _WIKILINK_RE.finditer(line):
            target = match.group(1).strip()
            if target:
                results.append(
                    WikilinkDto(target_raw=target, context_snippet=line.strip()[:200])
                )
    return results


def parse_markdown_text(raw_text: str, *, title_fallback: str, document_id: str) -> ParsedDocument:
    meta, body, body_start_line = extract_frontmatter_and_body(raw_text)
    lines = body.splitlines()

    sections: list[dict[str, Any]] = []
    current_lines: list[str] = []
    current_heading = title_fallback
    current_level = 1
    section_start_line = body_start_line
    in_fence = False

    tree_nodes: list[TreeNodeDto] = []
    heading_stack: list[tuple[int, TreeNodeDto]] = []

    def current_breadcrumb() -> str:
        if not heading_stack:
            return title_fallback
        return " > ".join(n.title for _, n in heading_stack)

    def flush_section(end_line: int) -> None:
        content = "\n".join(current_lines).strip()
        if not content:
            return
        sections.append(
            {
                "start_line": section_start_line,
                "end_line": max(section_start_line, end_line),
                "heading_path": current_breadcrumb(),
                "content": content,
                "node": heading_stack[-1][1] if heading_stack else None,
            }
        )

    for offset, line in enumerate(lines):
        abs_line = body_start_line + offset
        if _FENCE_RE.match(line):
            in_fence = not in_fence
            current_lines.append(line)
            continue

        if not in_fence:
            m = _ATX_HEADING_RE.match(line)
            if m:
                flush_section(abs_line - 1)
                current_lines = [line]
                current_level = len(m.group(1))
                current_heading = m.group(2).strip()
                section_start_line = abs_line

                while heading_stack and heading_stack[-1][0] >= current_level:
                    heading_stack.pop()
                parent_id = heading_stack[-1][1].id if heading_stack else None
                sec_page = len(sections) + 1
                node = TreeNodeDto(
                    id=generate_id("node"),
                    parent_id=parent_id,
                    title=current_heading,
                    level=current_level,
                    page_start=sec_page,
                    page_end=sec_page,
                    sort_order=len(tree_nodes),
                )
                tree_nodes.append(node)
                heading_stack.append((current_level, node))
                continue

        current_lines.append(line)

    flush_section(body_start_line + max(0, len(lines) - 1))

    units: list[ParsedUnit] = []
    total_tokens = 0
    for idx, sec in enumerate(sections):
        page_no = idx + 1
        tok = count_tokens(sec["content"])
        total_tokens += tok
        node: TreeNodeDto | None = sec["node"]
        if node is not None:
            node.page_start = page_no
            node.page_end = page_no
            node.token_count = tok
            node.summary = sec["content"][:160].replace("\n", " ")

        units.append(
            ParsedUnit(
                id=f"u_{document_id}_{idx:04d}",
                anchor_code=f"L{sec['start_line']}-{sec['end_line']}",
                unit_index=idx,
                unit_type="md_section",
                page_no=page_no,
                heading_path=sec["heading_path"],
                bbox=None,
                content=sec["content"],
                token_count=tok,
            )
        )

    if not tree_nodes:
        tree_nodes.append(
            TreeNodeDto(
                id=generate_id("node"),
                parent_id=None,
                title=title_fallback,
                level=1,
                page_start=1,
                page_end=max(1, len(units)),
                summary=units[0].content[:160].replace("\n", " ") if units else "",
                token_count=total_tokens,
                sort_order=0,
            )
        )

    wikilinks = extract_wikilinks(body)

    return ParsedDocument(
        page_count=max(1, len(units)),
        token_count=total_tokens,
        scanned_pages=[],
        units=units,
        tree_nodes=tree_nodes,
        wikilinks=wikilinks,
        frontmatter=meta,
    )


def read_markdown_text_safe(path: Path) -> str:
    """Read Markdown text safely across UTF-8 (with/without BOM), GB18030/GBK, and UTF-16."""
    last_err: Exception | None = None
    for enc in ("utf-8-sig", "gb18030", "utf-16"):
        try:
            return path.read_text(encoding=enc)
        except UnicodeDecodeError as exc:
            last_err = exc
        except Exception as exc:
            raise AppError(
                ErrorCode.FILE_PARSE_FAILED,
                f"无法读取 Markdown 文件: {path.name}",
                status_code=422,
                details={"reason": str(exc), "filename": path.name},
            ) from exc
    raise AppError(
        ErrorCode.FILE_PARSE_FAILED,
        f"无法按常见编码 (UTF-8 / GB18030 / UTF-16) 读取 Markdown 文件: {path.name}",
        status_code=422,
        details={"reason": str(last_err or "decode_failed"), "filename": path.name},
    ) from last_err


def parse_markdown(path: Path, *, document_id: str) -> ParsedDocument:
    raw_text = read_markdown_text_safe(path)
    return parse_markdown_text(raw_text, title_fallback=path.stem, document_id=document_id)
