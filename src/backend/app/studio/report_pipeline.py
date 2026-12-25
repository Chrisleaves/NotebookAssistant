"""Two-stage grounded Deep Report pipeline: outline -> streaming draft + critic -> .docx / .pdf export."""

from __future__ import annotations

import asyncio
import html
import os
import re
import uuid
from pathlib import Path
from typing import Any, AsyncIterator

import pymupdf
from docx import Document as DocxDocument
from docx.enum.table import WD_TABLE_ALIGNMENT
from docx.oxml import OxmlElement, parse_xml
from docx.oxml.ns import nsdecls, qn
from docx.shared import Inches, Pt, RGBColor
from pydantic import BaseModel, Field

from app.agent.citation_verifier import StreamingCitationRewriter
from app.agent.critic_node import CriticOverrideFn, run_critic_verification
from app.agent.grounded_agent import StreamOverrideFn
from app.core.envelope import AppError, ErrorCode, generate_id
from app.core.security import resolve_safe_path
from app.core.token_counter import count_tokens, estimate_cost_usd
from app.providers.gateway import ProviderGateway, ResolvedModelTarget
from app.retrieval.context_packer import (
    build_packed_context_from_units,
    pack_scoped_context,
)
from app.retrieval.router import choose_grounding_mode
from app.retrieval.tree_navigator import navigate_scoped_trees, serialize_doc_tree
from app.storage.atomic_io import atomic_write_text, os_replace_with_retry
from app.storage.sqlite_db import NotebookDB
from app.studio.common import (
    StudioLlmOverrideFn,
    extract_json_payload,
    pick_unique_studio_path,
    register_studio_file_in_documents,
    sanitize_slug,
)

REPORT_OUTLINE_SYSTEM_PROMPT = """你是严谨的研究报告规划专家。请基于提供的已勾选文档清单与章节目录树，为用户规划一份结构清晰、可溯源的深度报告大纲。
必须严格输出如下 JSON 格式：
{
  "title": "报告标题",
  "sections": [
    {
      "id": "sec_1",
      "heading": "一、章节标题",
      "brief": "本节拟分析的核心要点与论证主线",
      "mapped_source_ids": ["doc_xxx"]
    }
  ]
}
约束：
1. sections 数量控制在 3~6 节，逻辑递进；
2. 每个章节的 mapped_source_ids 只能从给定文档清单的 document_id 中选择，严禁编造；
3. 严禁引入文档范围之外的假设主题，只输出合法 JSON 对象。"""

REPORT_SECTION_SYSTEM_PROMPT = """你是专业的研究报告主笔，擅长将多份原始资料综合提炼为逻辑严密、可直接交付的深度分析章节，必须严格遵守零幻觉规范：
1. 【跨页综合，禁止拼贴复读】仅基于提供的“严格限定来源原文”撰写当前指定章节，主动进行横向对比、因果串联与结构化归纳，切忌按页流水账式照抄原文；
2. 【事实零幻觉与边界诚实】严禁编造文档中未出现的数字、年份、案例或结论；若当前来源不足以支撑某个细项，必须明确说明“来源材料未披露该细节”；
3. 【页级精简锚点】每条核心事实、数据或论断末尾仅标注 1–2 个最关键的页码锚点（例如 [S1-P4] / [S1-SL5]），同一页切勿重复刷屏，严禁编造锚点；
4. 【专业排版】使用规范的 Markdown 排版（支持 ### 子标题、无序/有序列表、必要时使用 Markdown 表格对比），不要重复输出最外层的一级/二级章节标题。"""

_INLINE_TOKEN_RE = re.compile(
    r"(\*\*[^*]+\*\*|`[^`]+`|\*[^*]+\*|\[\d+\])"
)


class ReportOutlineSection(BaseModel):
    id: str
    heading: str
    brief: str = ""
    mapped_source_ids: list[str] = Field(default_factory=list)


class ReportOutline(BaseModel):
    outline_id: str
    title: str
    sections: list[ReportOutlineSection] = Field(min_length=1)


async def generate_report_outline(
    *,
    db: NotebookDB,
    gateway: ProviderGateway,
    title: str,
    instruction: str,
    source_ids: list[str],
    pricing_overrides: dict[str, dict[str, float]] | None = None,
    studio_llm_override: StudioLlmOverrideFn | None = None,
) -> dict[str, Any]:
    """Stage 1: Generate a structured ReportOutline mapping sections to scoped source_ids."""
    doc_map = db.get_documents_by_ids(source_ids)
    docs = [doc_map[sid] for sid in dict.fromkeys(source_ids) if sid in doc_map]
    if not docs:
        raise AppError(
            ErrorCode.SOURCE_NOT_FOUND,
            "未找到可用于规划大纲的来源文档",
            status_code=404,
        )
    valid_ids = [d["id"] for d in docs]
    valid_id_set = set(valid_ids)

    target: ResolvedModelTarget = gateway.resolve_slot_with_fallback(
        primary="reasoning",
        fallback="chat",
    )

    trees_parts: list[str] = []
    for idx, doc in enumerate(docs, start=1):
        trees_parts.append(
            serialize_doc_tree(
                db,
                doc["id"],
                source_code=f"S{idx}",
                document_name=doc["name"],
                max_nodes=30,
            )
        )
    manifest_lines = [
        f"- document_id: {d['id']} | 文件名: 《{d['name']}》 | 页数: {d['page_count']} | Token: {d['token_count']}"
        for d in docs
    ]
    user_prompt = (
        f"报告标题：{title.strip() or '深度综合评估报告'}\n"
        f"补充指令：{instruction.strip() or '全面梳理核心方案、关键指标、对比与风险建议'}\n\n"
        f"=== 可用文档清单 ===\n" + "\n".join(manifest_lines) + "\n\n"
        f"=== 文档目录树与章节摘要 ===\n" + "\n\n".join(trees_parts)
    )
    messages: list[dict[str, Any]] = [
        {"role": "system", "content": REPORT_OUTLINE_SYSTEM_PROMPT},
        {"role": "user", "content": user_prompt},
    ]

    prompt_tokens = 0
    completion_tokens = 0
    if studio_llm_override is not None:
        raw_text = await studio_llm_override("report_outline", target, messages)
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
    if not isinstance(parsed, dict) or not parsed.get("sections"):
        raise AppError(
            ErrorCode.STUDIO_GENERATION_FAILED,
            "报告大纲结构解析失败，请稍后重试",
            status_code=500,
            details={"raw_preview": raw_text[:240]},
        )

    normalized_sections: list[ReportOutlineSection] = []
    for i, sec in enumerate(parsed.get("sections") or [], start=1):
        if not isinstance(sec, dict):
            continue
        heading = str(sec.get("heading") or f"第 {i} 节").strip()
        brief = str(sec.get("brief") or "").strip()
        raw_mapped = sec.get("mapped_source_ids") or []
        mapped = [str(s) for s in raw_mapped if str(s) in valid_id_set]
        if not mapped:
            mapped = list(valid_ids)
        normalized_sections.append(
            ReportOutlineSection(
                id=str(sec.get("id") or f"sec_{i}"),
                heading=heading,
                brief=brief,
                mapped_source_ids=list(dict.fromkeys(mapped)),
            )
        )

    if not normalized_sections:
        raise AppError(
            ErrorCode.STUDIO_GENERATION_FAILED,
            "模型未生成有效报告章节大纲",
            status_code=500,
        )

    outline = ReportOutline(
        outline_id=generate_id("out"),
        title=str(parsed.get("title") or title).strip() or title.strip(),
        sections=normalized_sections,
    )

    cost = estimate_cost_usd(
        target.model,
        prompt_tokens,
        completion_tokens,
        pricing_overrides=pricing_overrides,
    )
    db.log_token_usage(
        task_type="report",
        provider_id=target.provider_id,
        model_id=target.model,
        prompt_tokens=prompt_tokens,
        completion_tokens=completion_tokens,
        estimated_cost_usd=cost,
    )
    return outline.model_dump()


async def generate_report_stream(
    *,
    db: NotebookDB,
    notebook_root: Path,
    gateway: ProviderGateway,
    title: str,
    source_ids: list[str],
    sections: list[dict[str, Any]],
    strict_verify: bool = True,
    zero_loss_token_limit: int = 48000,
    pricing_overrides: dict[str, dict[str, float]] | None = None,
    studio_stream_override: StreamOverrideFn | None = None,
    critic_override: CriticOverrideFn | None = None,
) -> AsyncIterator[tuple[str, dict[str, Any]]]:
    """Stage 2: Stream section-by-section grounded Markdown report, verify citations, and persist."""
    if not sections:
        yield (
            "error",
            {
                "code": ErrorCode.VALIDATION_ERROR.value,
                "message": "报告章节列表 sections 不能为空",
                "retryable": False,
            },
        )
        return

    try:
        target = gateway.resolve_slot_with_fallback(primary="chat", fallback="reasoning")
    except AppError as exc:
        yield (
            "error",
            {"code": exc.code.value, "message": exc.message, "retryable": exc.retryable},
        )
        return

    doc_map = db.get_documents_by_ids(source_ids)
    docs = [doc_map[sid] for sid in dict.fromkeys(source_ids) if sid in doc_map]
    valid_ids = [d["id"] for d in docs]
    valid_id_set = set(valid_ids)
    total_tokens = sum(int(d["token_count"] or 0) for d in docs)
    mode = choose_grounding_mode(total_tokens, zero_loss_token_limit)

    yield (
        "status",
        {
            "stage": "preparing",
            "detail": f"正在准备 {len(docs)} 份来源文档证据（模式：{mode}）...",
            "progress": 0.08,
        },
    )

    nav_prompt_tokens = 0
    nav_completion_tokens = 0
    if mode == "zero_loss":
        packed = pack_scoped_context(
            db=db,
            scoped_source_ids=valid_ids,
            query=title,
            zero_loss_token_limit=zero_loss_token_limit,
        )
    else:
        combined_query = title + " " + " ".join(str(s.get("heading") or "") for s in sections)
        nav_res = await navigate_scoped_trees(
            db=db,
            scoped_source_ids=valid_ids,
            query=combined_query,
            token_budget=zero_loss_token_limit,
            gateway=gateway,
            target=target,
            use_llm=(studio_stream_override is None),
        )
        nav_prompt_tokens = nav_res.prompt_tokens
        nav_completion_tokens = nav_res.completion_tokens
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
                "message": "所选来源文档尚未提取到有效正文单元，无法生成深度报告",
                "retryable": False,
            },
        )
        return

    # Pre-group formatted evidence blocks by document_id for per-section scoping
    doc_code_by_id = {m["document_id"]: m["source_code"] for m in packed.source_manifest}
    units_by_doc: dict[str, list[str]] = {}
    for anchor, unit in packed.exposed_anchors.items():
        meta = f"Page {unit.page_no}" + (f" | {unit.heading_path}" if unit.heading_path else "")
        units_by_doc.setdefault(unit.document_id, []).append(
            f"[{anchor}] ({meta})\n{unit.content}"
        )

    rewriter = StreamingCitationRewriter(packed.exposed_anchors)
    report_title = title.strip() or "深度研究报告"
    header_md = f"# {report_title}\n\n"
    rewriter.feed(header_md)
    if not strict_verify:
        yield ("token", {"delta": header_md})

    total_prompt_tokens = nav_prompt_tokens
    total_completion_tokens = nav_completion_tokens

    try:
        for idx, sec in enumerate(sections, start=1):
            heading = str(sec.get("heading") or f"第 {idx} 节").strip()
            brief = str(sec.get("brief") or "").strip()
            mapped_ids = [
                str(s) for s in (sec.get("mapped_source_ids") or []) if str(s) in valid_id_set
            ]
            if not mapped_ids:
                mapped_ids = valid_ids

            yield (
                "status",
                {
                    "stage": "writing_section",
                    "detail": f"正在撰写第 {idx}/{len(sections)} 节：{heading}...",
                    "progress": round(0.15 + 0.65 * (idx - 1) / max(1, len(sections)), 2),
                },
            )

            sec_heading_md = f"## {heading}\n\n"
            rewriter.feed(sec_heading_md)
            if not strict_verify:
                yield ("token", {"delta": sec_heading_md})

            sec_evidence_parts: list[str] = []
            for did in mapped_ids:
                sc = doc_code_by_id.get(did, "S1")
                doc_name = next((d["name"] for d in docs if d["id"] == did), did)
                blocks = units_by_doc.get(did) or []
                if blocks:
                    sec_evidence_parts.append(f"--- {sc}: 《{doc_name}》 ---\n" + "\n\n".join(blocks))
            sec_context = "\n\n".join(sec_evidence_parts) or packed.context_text

            sec_prompt = (
                f"=== 报告总标题 ===\n{report_title}\n\n"
                f"=== 当前待撰写章节（第 {idx}/{len(sections)} 节） ===\n"
                f"章节标题：{heading}\n"
                f"撰写重点：{brief or '基于来源原文客观总结关键事实与指标'}\n\n"
                f"=== 本节限定来源原文 ===\n{sec_context}\n\n"
                "请直接撰写本节正文（不要重复输出二级标题 `## ...`），每条核心结论仅标注 1–2 个关键页码锚点（如 [S1-P1]）。"
            )
            messages = [
                {"role": "system", "content": REPORT_SECTION_SYSTEM_PROMPT},
                {"role": "user", "content": sec_prompt},
            ]

            delta_stream = (
                studio_stream_override(target, messages)
                if studio_stream_override is not None
                else gateway.stream_chat(target=target, messages=messages, temperature=0.15)
            )
            sec_prompt_tok = 0
            sec_comp_tok = 0
            sec_raw_chars: list[str] = []
            async for chunk in delta_stream:
                if chunk.kind == "token" and chunk.text:
                    sec_raw_chars.append(chunk.text)
                    cleaned = rewriter.feed(chunk.text)
                    if cleaned and not strict_verify:
                        yield ("token", {"delta": cleaned})
                elif chunk.kind == "usage":
                    sec_prompt_tok = chunk.prompt_tokens
                    sec_comp_tok = chunk.completion_tokens

            tail = rewriter.flush()
            if tail and not strict_verify:
                yield ("token", {"delta": tail})

            sep = "\n\n"
            rewriter.feed(sep)
            if not strict_verify:
                yield ("token", {"delta": sep})

            total_prompt_tokens += sec_prompt_tok or count_tokens(sec_prompt)
            total_completion_tokens += sec_comp_tok or count_tokens("".join(sec_raw_chars))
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
                "message": f"深度报告生成失败: {exc}",
                "retryable": False,
            },
        )
        return

    yield (
        "status",
        {
            "stage": "verifying_citations",
            "detail": "正在核验全篇报告引用锚点...",
            "progress": 0.85,
        },
    )

    final_md = rewriter.full_cleaned_text.strip()
    citations = rewriter.citations
    critic_report: dict[str, Any] | None = None

    if strict_verify:
        yield (
            "status",
            {
                "stage": "critic_checking",
                "detail": "正在执行深度报告断言与证据一致性核查...",
                "progress": 0.92,
            },
        )
        critic_res = await run_critic_verification(
            query=f"撰写深度报告：{report_title}",
            draft_text=final_md,
            citations=citations,
            exposed_anchors=packed.exposed_anchors,
            stripped_anchors=rewriter.stripped_anchors,
            gateway=gateway,
            use_llm=(studio_stream_override is None),
            critic_override=critic_override,
        )
        final_md = critic_res.final_content.strip()
        if not final_md.startswith("#"):
            final_md = f"# {report_title}\n\n{final_md}"
        citations = critic_res.citations
        critic_report = critic_res.report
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
        yield ("token", {"delta": final_md})

    # Append formal reference section to persisted Markdown document
    persisted_md = final_md
    if citations:
        ref_lines = ["", "## 参考文献与溯源出处", ""]
        for c in citations:
            heading_part = f" · {c['heading_path']}" if c.get("heading_path") else ""
            ref_lines.append(
                f"- [{c['index']}] **{c['document_name']}**（第 {c['page_no']} 页{heading_part}，`{c['anchor_code']}`）：{c.get('excerpt', '')}"
            )
        persisted_md = persisted_md + "\n" + "\n".join(ref_lines)
    persisted_md = persisted_md.rstrip() + "\n"

    slug = sanitize_slug(report_title, fallback="deep_report")
    abs_path, rel_path = pick_unique_studio_path(notebook_root, "reports", slug, ".md")
    atomic_write_text(abs_path, persisted_md)

    artifact_id = generate_id("art")
    db.upsert_studio_artifact(
        artifact_id=artifact_id,
        artifact_type="report",
        title=report_title,
        rel_path=rel_path,
        source_ids=valid_ids,
        status="ready",
        meta={
            "section_count": len(sections),
            "citation_count": len(citations),
            "citations": citations,
            "critic_report": critic_report,
        },
    )
    register_studio_file_in_documents(db, notebook_root, rel_path)

    estimated_cost = estimate_cost_usd(
        target.model,
        total_prompt_tokens,
        total_completion_tokens,
        pricing_overrides=pricing_overrides,
    )
    db.log_token_usage(
        task_type="report",
        provider_id=target.provider_id,
        model_id=target.model,
        prompt_tokens=total_prompt_tokens,
        completion_tokens=total_completion_tokens,
        estimated_cost_usd=estimated_cost,
    )

    yield ("citations", {"items": citations})
    if critic_report is not None:
        yield ("critic", critic_report)
    yield (
        "done",
        {
            "artifact_id": artifact_id,
            "rel_path": rel_path,
            "title": report_title,
            "usage": {
                "prompt_tokens": total_prompt_tokens,
                "completion_tokens": total_completion_tokens,
                "estimated_cost_usd": estimated_cost,
            },
        },
    )


# ----------------------------------------------------------------------
# Export: Markdown Report -> .docx (python-docx) / .pdf (PyMuPDF Story)
# ----------------------------------------------------------------------
def _set_run_font(run, *, name: str = "Microsoft YaHei", size_pt: float | None = None, color_rgb: tuple[int, int, int] | None = None, bold: bool | None = None, italic: bool | None = None, superscript: bool = False) -> None:
    run.font.name = name
    rpr = run._element.get_or_add_rPr()
    rfonts = rpr.find(qn("w:rFonts"))
    if rfonts is None:
        rfonts = OxmlElement("w:rFonts")
        rpr.insert(0, rfonts)
    rfonts.set(qn("w:eastAsia"), name)
    rfonts.set(qn("w:ascii"), name)
    rfonts.set(qn("w:hAnsi"), name)
    if size_pt is not None:
        run.font.size = Pt(size_pt)
    if color_rgb is not None:
        run.font.color.rgb = RGBColor(*color_rgb)
    if bold is not None:
        run.bold = bold
    if italic is not None:
        run.italic = italic
    if superscript:
        run.font.superscript = True


def _add_inline_markdown_runs(paragraph, text: str, *, base_size: float = 10.5) -> None:
    pos = 0
    for m in _INLINE_TOKEN_RE.finditer(text):
        if m.start() > pos:
            r = paragraph.add_run(text[pos : m.start()])
            _set_run_font(r, size_pt=base_size, color_rgb=(30, 41, 59))
        tok = m.group(0)
        if tok.startswith("**") and tok.endswith("**"):
            r = paragraph.add_run(tok[2:-2])
            _set_run_font(r, size_pt=base_size, bold=True, color_rgb=(15, 23, 42))
        elif tok.startswith("`") and tok.endswith("`"):
            r = paragraph.add_run(tok[1:-1])
            _set_run_font(r, name="Consolas", size_pt=base_size - 0.5, color_rgb=(30, 64, 175))
        elif tok.startswith("*") and tok.endswith("*"):
            r = paragraph.add_run(tok[1:-1])
            _set_run_font(r, size_pt=base_size, italic=True, color_rgb=(51, 65, 85))
        elif tok.startswith("[") and tok.endswith("]"):
            r = paragraph.add_run(tok)
            _set_run_font(
                r,
                size_pt=max(8.0, base_size - 1.5),
                bold=True,
                color_rgb=(37, 99, 235),
                superscript=True,
            )
        pos = m.end()
    if pos < len(text):
        r = paragraph.add_run(text[pos:])
        _set_run_font(r, size_pt=base_size, color_rgb=(30, 41, 59))


def _style_table_cell_shading(cell, fill_hex: str) -> None:
    tc_pr = cell._tc.get_or_add_tcPr()
    shd = parse_xml(f'<w:shd {nsdecls("w")} w:fill="{fill_hex}"/>')
    tc_pr.append(shd)


def _compile_markdown_to_docx(md_text: str, output_tmp_path: Path) -> None:
    doc = DocxDocument()
    for section in doc.sections:
        section.top_margin = Inches(0.85)
        section.bottom_margin = Inches(0.85)
        section.left_margin = Inches(0.9)
        section.right_margin = Inches(0.9)

    normal_style = doc.styles["Normal"]
    normal_style.font.name = "Microsoft YaHei"
    normal_style.font.size = Pt(10.5)

    lines = md_text.splitlines()
    i = 0
    in_code_block = False
    code_lines: list[str] = []

    while i < len(lines):
        raw_line = lines[i]
        stripped = raw_line.strip()

        # Fenced code block
        if stripped.startswith("```"):
            if in_code_block:
                p = doc.add_paragraph()
                p.paragraph_format.left_indent = Inches(0.25)
                r = p.add_run("\n".join(code_lines))
                _set_run_font(r, name="Consolas", size_pt=9.0, color_rgb=(30, 41, 59))
                code_lines = []
                in_code_block = False
            else:
                in_code_block = True
                code_lines = []
            i += 1
            continue

        if in_code_block:
            code_lines.append(raw_line)
            i += 1
            continue

        if not stripped:
            i += 1
            continue

        # Markdown table block
        if stripped.startswith("|") and "|" in stripped[1:]:
            table_rows: list[list[str]] = []
            while i < len(lines) and lines[i].strip().startswith("|"):
                row_str = lines[i].strip().strip("|")
                cells = [c.strip() for c in row_str.split("|")]
                # Skip separator row like --- | ---
                if not all(re.fullmatch(r":?-{2,}:?", c.replace(" ", "")) for c in cells if c):
                    table_rows.append(cells)
                i += 1
            if table_rows:
                col_count = max(len(r) for r in table_rows)
                tbl = doc.add_table(rows=len(table_rows), cols=col_count)
                tbl.alignment = WD_TABLE_ALIGNMENT.CENTER
                tbl.style = "Table Grid"
                for r_idx, row_vals in enumerate(table_rows):
                    for c_idx in range(col_count):
                        cell = tbl.cell(r_idx, c_idx)
                        val = row_vals[c_idx] if c_idx < len(row_vals) else ""
                        cell.text = ""
                        p = cell.paragraphs[0]
                        if r_idx == 0:
                            _style_table_cell_shading(cell, "EFF6FF")
                            r = p.add_run(val)
                            _set_run_font(r, size_pt=9.5, bold=True, color_rgb=(15, 23, 42))
                        else:
                            if r_idx % 2 == 0:
                                _style_table_cell_shading(cell, "F8FAFC")
                            _add_inline_markdown_runs(p, val, base_size=9.5)
                doc.add_paragraph("")
            continue

        # Headings
        heading_match = re.match(r"^(#{1,4})\s+(.*)$", stripped)
        if heading_match:
            lvl = len(heading_match.group(1))
            text = heading_match.group(2).strip()
            h_para = doc.add_heading("", level=min(lvl, 4))
            size_map = {1: 18.0, 2: 14.0, 3: 12.0, 4: 11.0}
            color_map = {1: (15, 23, 42), 2: (30, 58, 138), 3: (30, 41, 59), 4: (51, 65, 85)}
            r = h_para.add_run(text)
            _set_run_font(r, size_pt=size_map[lvl], bold=True, color_rgb=color_map[lvl])
            i += 1
            continue

        # Bullet list
        bullet_match = re.match(r"^[-*+]\s+(.*)$", stripped)
        if bullet_match:
            p = doc.add_paragraph(style="List Bullet")
            p.paragraph_format.space_after = Pt(3)
            _add_inline_markdown_runs(p, bullet_match.group(1).strip())
            i += 1
            continue

        # Numbered list
        num_match = re.match(r"^\d+[.)]\s+(.*)$", stripped)
        if num_match:
            p = doc.add_paragraph(style="List Number")
            p.paragraph_format.space_after = Pt(3)
            _add_inline_markdown_runs(p, num_match.group(1).strip())
            i += 1
            continue

        # Blockquote
        if stripped.startswith(">"):
            quote_text = stripped.lstrip(">").strip()
            p = doc.add_paragraph()
            p.paragraph_format.left_indent = Inches(0.3)
            r = p.add_run(quote_text)
            _set_run_font(r, size_pt=10.0, italic=True, color_rgb=(71, 85, 105))
            i += 1
            continue

        # Regular paragraph
        p = doc.add_paragraph()
        p.paragraph_format.space_after = Pt(6)
        p.paragraph_format.line_spacing = 1.25
        _add_inline_markdown_runs(p, stripped)
        i += 1

    output_tmp_path.parent.mkdir(parents=True, exist_ok=True)
    doc.save(str(output_tmp_path))


def _inline_markdown_to_html(text: str) -> str:
    out: list[str] = []
    pos = 0
    for m in _INLINE_TOKEN_RE.finditer(text):
        if m.start() > pos:
            out.append(html.escape(text[pos : m.start()]))
        tok = m.group(0)
        if tok.startswith("**") and tok.endswith("**"):
            out.append(f"<strong>{html.escape(tok[2:-2])}</strong>")
        elif tok.startswith("`") and tok.endswith("`"):
            out.append(f"<code>{html.escape(tok[1:-1])}</code>")
        elif tok.startswith("*") and tok.endswith("*"):
            out.append(f"<em>{html.escape(tok[1:-1])}</em>")
        elif tok.startswith("[") and tok.endswith("]"):
            out.append(f"<sup style='color:#2563eb;font-weight:bold'>{html.escape(tok)}</sup>")
        else:
            out.append(html.escape(tok))
        pos = m.end()
    if pos < len(text):
        out.append(html.escape(text[pos:]))
    return "".join(out)


def _markdown_to_simple_html(md_text: str) -> str:
    html_parts: list[str] = [
        "<html><head><meta charset='utf-8'><style>"
        "body { font-family: sans-serif; font-size: 10.5pt; line-height: 1.5; color: #1e293b; }"
        "h1 { font-size: 18pt; color: #0f172a; border-bottom: 1px solid #cbd5e1; padding-bottom: 4px; }"
        "h2 { font-size: 14pt; color: #1e3a8a; margin-top: 14px; }"
        "h3 { font-size: 12pt; color: #334155; }"
        "code { font-family: monospace; color: #1e40af; background: #eff6ff; padding: 1px 3px; }"
        "table { border-collapse: collapse; width: 100%; margin: 8px 0; font-size: 9.5pt; }"
        "th, td { border: 1px solid #cbd5e1; padding: 4px 6px; text-align: left; }"
        "th { background-color: #eff6ff; font-weight: bold; }"
        "blockquote { border-left: 3px solid #2563eb; padding-left: 8px; color: #475569; }"
        "</style></head><body>"
    ]
    lines = md_text.splitlines()
    i = 0
    while i < len(lines):
        s = lines[i].strip()
        if not s:
            i += 1
            continue
        if s.startswith("|") and "|" in s[1:]:
            table_rows: list[list[str]] = []
            while i < len(lines) and lines[i].strip().startswith("|"):
                row_str = lines[i].strip().strip("|")
                cells = [c.strip() for c in row_str.split("|")]
                if not all(re.fullmatch(r":?-{2,}:?", c.replace(" ", "")) for c in cells if c):
                    table_rows.append(cells)
                i += 1
            if table_rows:
                html_parts.append("<table>")
                for r_idx, row_vals in enumerate(table_rows):
                    tag = "th" if r_idx == 0 else "td"
                    cells_html = "".join(
                        f"<{tag}>{_inline_markdown_to_html(c)}</{tag}>" for c in row_vals
                    )
                    html_parts.append(f"<tr>{cells_html}</tr>")
                html_parts.append("</table>")
            continue
        if s.startswith("### "):
            html_parts.append(f"<h3>{_inline_markdown_to_html(s[4:])}</h3>")
        elif s.startswith("## "):
            html_parts.append(f"<h2>{_inline_markdown_to_html(s[3:])}</h2>")
        elif s.startswith("# "):
            html_parts.append(f"<h1>{_inline_markdown_to_html(s[2:])}</h1>")
        elif s.startswith("- ") or s.startswith("* "):
            html_parts.append(f"<p>&bull; {_inline_markdown_to_html(s[2:])}</p>")
        elif s.startswith("> "):
            html_parts.append(f"<blockquote>{_inline_markdown_to_html(s[2:])}</blockquote>")
        else:
            html_parts.append(f"<p>{_inline_markdown_to_html(s)}</p>")
        i += 1
    html_parts.append("</body></html>")
    return "\n".join(html_parts)


def _compile_markdown_to_pdf(md_text: str, output_tmp_path: Path) -> None:
    html_str = _markdown_to_simple_html(md_text)
    story = pymupdf.Story(html=html_str)
    mediabox = pymupdf.paper_rect("a4")
    where = mediabox + (48, 48, -48, -48)
    output_tmp_path.parent.mkdir(parents=True, exist_ok=True)
    writer = pymupdf.DocumentWriter(str(output_tmp_path))
    try:
        more = 1
        while more:
            device = writer.begin_page(mediabox)
            more, _ = story.place(where)
            story.draw(device)
            writer.end_page()
    finally:
        writer.close()
        del writer
        try:
            pymupdf.TOOLS.store_shrink(100)
        except Exception:
            pass


async def export_report_artifact(
    *,
    notebook_root: Path,
    artifact: dict[str, Any],
    fmt: str,
) -> tuple[str, Path]:
    """Export a saved Markdown report artifact to .docx or .pdf atomically."""
    fmt_clean = fmt.strip().lower()
    if fmt_clean not in {"docx", "pdf"}:
        raise AppError(
            ErrorCode.VALIDATION_ERROR,
            f"不支持的报告导出格式: {fmt}，支持 docx 或 pdf",
            status_code=400,
            details={"format": fmt},
        )

    src_abs = resolve_safe_path(notebook_root, artifact["rel_path"])
    if not src_abs.exists():
        raise AppError(
            ErrorCode.SOURCE_NOT_FOUND,
            f"报告源文件不存在: {artifact['rel_path']}",
            status_code=404,
        )

    md_text = src_abs.read_text(encoding="utf-8")
    target_abs = src_abs.with_suffix(f".{fmt_clean}")
    export_rel_path = target_abs.relative_to(notebook_root.resolve()).as_posix()

    tmp_dir = notebook_root / ".notebook" / "cache" / "exports_tmp"
    tmp_dir.mkdir(parents=True, exist_ok=True)
    tmp_file = tmp_dir / f"{uuid.uuid4().hex}.{fmt_clean}"

    try:
        if fmt_clean == "docx":
            await asyncio.to_thread(_compile_markdown_to_docx, md_text, tmp_file)
        else:
            await asyncio.to_thread(_compile_markdown_to_pdf, md_text, tmp_file)
        target_abs.parent.mkdir(parents=True, exist_ok=True)
        os_replace_with_retry(tmp_file, target_abs)
    except AppError:
        raise
    except Exception as exc:
        raise AppError(
            ErrorCode.STUDIO_GENERATION_FAILED,
            f"报告导出 .{fmt_clean} 失败: {exc}",
            status_code=500,
            details={"format": fmt_clean, "reason": str(exc)},
        ) from exc
    finally:
        if tmp_file.exists():
            try:
                tmp_file.unlink()
            except OSError:
                pass

    return export_rel_path, target_abs
