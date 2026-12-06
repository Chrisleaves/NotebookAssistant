"""Native 16:9 PPTX compiler (python-pptx) with 3 built-in professional themes and 7 slide layouts."""

from __future__ import annotations

import os
import re
import uuid
from dataclasses import dataclass
from pathlib import Path
from typing import Any

from pptx import Presentation
from pptx.dml.color import RGBColor
from pptx.enum.shapes import MSO_SHAPE
from pptx.enum.text import MSO_ANCHOR, PP_ALIGN
from pptx.util import Inches, Pt

from app.core.envelope import AppError, ErrorCode

SLIDE_WIDTH_IN = 13.333
SLIDE_HEIGHT_IN = 7.5
FONT_MAIN = "Microsoft YaHei"


@dataclass(frozen=True)
class ThemePalette:
    name: str
    canvas_bg: tuple[int, int, int]
    cover_bg: tuple[int, int, int]
    cover_title: tuple[int, int, int]
    cover_subtitle: tuple[int, int, int]
    ink: tuple[int, int, int]
    muted: tuple[int, int, int]
    accent: tuple[int, int, int]
    accent_soft: tuple[int, int, int]
    card_bg: tuple[int, int, int]
    border: tuple[int, int, int]
    table_header_bg: tuple[int, int, int]
    table_header_fg: tuple[int, int, int]
    table_alt_bg: tuple[int, int, int]


THEME_PRESETS: dict[str, ThemePalette] = {
    "clean-editorial": ThemePalette(
        name="clean-editorial",
        canvas_bg=(248, 250, 252),
        cover_bg=(248, 250, 252),
        cover_title=(15, 23, 42),
        cover_subtitle=(71, 85, 105),
        ink=(15, 23, 42),
        muted=(100, 116, 139),
        accent=(37, 99, 235),
        accent_soft=(219, 234, 254),
        card_bg=(255, 255, 255),
        border=(203, 213, 225),
        table_header_bg=(30, 58, 138),
        table_header_fg=(255, 255, 255),
        table_alt_bg=(241, 245, 249),
    ),
    "modern-slate": ThemePalette(
        name="modern-slate",
        canvas_bg=(255, 255, 255),
        cover_bg=(15, 23, 42),
        cover_title=(248, 250, 252),
        cover_subtitle=(148, 163, 184),
        ink=(15, 23, 42),
        muted=(71, 85, 105),
        accent=(2, 132, 199),
        accent_soft=(224, 242, 254),
        card_bg=(248, 250, 252),
        border=(203, 213, 225),
        table_header_bg=(15, 23, 42),
        table_header_fg=(255, 255, 255),
        table_alt_bg=(241, 245, 249),
    ),
    "minimal-warm": ThemePalette(
        name="minimal-warm",
        canvas_bg=(250, 248, 245),
        cover_bg=(250, 248, 245),
        cover_title=(28, 25, 23),
        cover_subtitle=(87, 83, 78),
        ink=(28, 25, 23),
        muted=(120, 113, 108),
        accent=(194, 65, 12),
        accent_soft=(255, 237, 213),
        card_bg=(255, 255, 255),
        border=(231, 229, 228),
        table_header_bg=(124, 45, 18),
        table_header_fg=(255, 255, 255),
        table_alt_bg=(245, 240, 235),
    ),
}


def _rgb(triple: tuple[int, int, int]) -> RGBColor:
    return RGBColor(triple[0], triple[1], triple[2])


def _set_slide_bg(slide, color_rgb: tuple[int, int, int]) -> None:
    bg = slide.background
    fill = bg.fill
    fill.solid()
    fill.fore_color.rgb = _rgb(color_rgb)


def _add_rect(
    slide,
    left_in: float,
    top_in: float,
    width_in: float,
    height_in: float,
    *,
    fill_rgb: tuple[int, int, int],
    border_rgb: tuple[int, int, int] | None = None,
    rounded: bool = False,
):
    shape_type = MSO_SHAPE.ROUNDED_RECTANGLE if rounded else MSO_SHAPE.RECTANGLE
    shape = slide.shapes.add_shape(
        shape_type,
        Inches(left_in),
        Inches(top_in),
        Inches(width_in),
        Inches(height_in),
    )
    shape.fill.solid()
    shape.fill.fore_color.rgb = _rgb(fill_rgb)
    if border_rgb is not None:
        shape.line.color.rgb = _rgb(border_rgb)
        shape.line.width = Pt(1.0)
    else:
        shape.line.fill.background()
    return shape


def _add_textbox(
    slide,
    left_in: float,
    top_in: float,
    width_in: float,
    height_in: float,
    text: str,
    *,
    font_pt: float = 16.0,
    bold: bool = False,
    color_rgb: tuple[int, int, int] = (15, 23, 42),
    align: PP_ALIGN = PP_ALIGN.LEFT,
    valign: MSO_ANCHOR = MSO_ANCHOR.TOP,
):
    box = slide.shapes.add_textbox(
        Inches(left_in),
        Inches(top_in),
        Inches(width_in),
        Inches(height_in),
    )
    tf = box.text_frame
    tf.word_wrap = True
    tf.vertical_anchor = valign
    tf.margin_left = Inches(0.06)
    tf.margin_right = Inches(0.06)
    tf.margin_top = Inches(0.04)
    tf.margin_bottom = Inches(0.04)
    p = tf.paragraphs[0]
    p.alignment = align
    run = p.add_run()
    run.text = text
    run.font.name = FONT_MAIN
    run.font.size = Pt(font_pt)
    run.font.bold = bold
    run.font.color.rgb = _rgb(color_rgb)
    return box


def _adaptive_bullet_pt(items: list[str], base_pt: float = 17.0, min_pt: float = 12.5) -> float:
    if not items:
        return base_pt
    max_len = max(len(x) for x in items)
    total_len = sum(len(x) for x in items)
    pt = base_pt
    if len(items) >= 5 or max_len > 45 or total_len > 180:
        pt -= 2.0
    if max_len > 75 or total_len > 280:
        pt -= 2.0
    return max(min_pt, pt)


def _format_citation_footer(citations: list[dict[str, Any]]) -> str:
    if not citations:
        return ""
    parts: list[str] = []
    for c in citations[:4]:
        idx = c.get("index", "")
        name = str(c.get("document_name") or c.get("document_id") or "")
        page = c.get("page_no")
        if name:
            page_part = f" P{page}" if page else ""
            parts.append(f"[{idx}] {name}{page_part}")
    if len(citations) > 4:
        parts.append(f"等 {len(citations)} 处来源")
    return "来源：" + "；".join(parts)


def _add_content_header_and_footer(
    slide,
    palette: ThemePalette,
    *,
    title: str,
    subtitle: str,
    slide_index: int,
    total_slides: int,
    citations: list[dict[str, Any]],
) -> None:
    _set_slide_bg(slide, palette.canvas_bg)
    # Top slim accent bar
    _add_rect(slide, 0.0, 0.0, SLIDE_WIDTH_IN, 0.12, fill_rgb=palette.accent)
    # Title
    _add_textbox(
        slide,
        0.7,
        0.38,
        11.9,
        0.72,
        title,
        font_pt=26.0 if len(title) <= 26 else 22.0,
        bold=True,
        color_rgb=palette.ink,
    )
    if subtitle:
        _add_textbox(
            slide,
            0.7,
            1.02,
            11.9,
            0.4,
            subtitle,
            font_pt=13.0,
            color_rgb=palette.muted,
        )
    # Hairline divider
    _add_rect(slide, 0.7, 1.46, 11.93, 0.02, fill_rgb=palette.border)

    # Bottom footer line + citations + slide counter
    _add_rect(slide, 0.7, 6.86, 11.93, 0.015, fill_rgb=palette.border)
    footer_text = _format_citation_footer(citations)
    if footer_text:
        _add_textbox(
            slide,
            0.7,
            6.92,
            10.2,
            0.42,
            footer_text,
            font_pt=9.5,
            color_rgb=palette.muted,
        )
    _add_textbox(
        slide,
        11.2,
        6.92,
        1.43,
        0.42,
        f"{slide_index} / {total_slides}",
        font_pt=10.0,
        bold=True,
        color_rgb=palette.muted,
        align=PP_ALIGN.RIGHT,
    )


def _render_cover(slide, palette: ThemePalette, slide_data: dict[str, Any], deck: dict[str, Any]) -> None:
    _set_slide_bg(slide, palette.cover_bg)
    # Left editorial accent bar
    _add_rect(slide, 0.0, 0.0, 0.36, SLIDE_HEIGHT_IN, fill_rgb=palette.accent)
    # Soft geometric accent stripe on right
    _add_rect(slide, 12.6, 0.0, 0.733, 2.2, fill_rgb=palette.accent_soft)
    _add_rect(slide, 1.0, 1.85, 1.1, 0.1, fill_rgb=palette.accent)

    title = str(slide_data.get("title") or deck.get("title") or "演示文稿")
    subtitle = str(slide_data.get("subtitle") or deck.get("subtitle") or "")
    _add_textbox(
        slide,
        1.0,
        2.15,
        10.8,
        1.7,
        title,
        font_pt=38.0 if len(title) <= 22 else 32.0,
        bold=True,
        color_rgb=palette.cover_title,
    )
    if subtitle:
        _add_textbox(
            slide,
            1.0,
            3.95,
            10.2,
            1.0,
            subtitle,
            font_pt=18.0,
            color_rgb=palette.cover_subtitle,
        )

    source_count = len(deck.get("source_ids") or [])
    badge_text = f"基于 {source_count} 份可溯源文档生成" if source_count else "NotebookAssistant Studio"
    badge = _add_rect(slide, 1.0, 5.7, 3.8, 0.52, fill_rgb=palette.accent_soft, rounded=True)
    tf = badge.text_frame
    tf.vertical_anchor = MSO_ANCHOR.MIDDLE
    p = tf.paragraphs[0]
    p.alignment = PP_ALIGN.CENTER
    r = p.add_run()
    r.text = badge_text
    r.font.name = FONT_MAIN
    r.font.size = Pt(12.0)
    r.font.bold = True
    r.font.color.rgb = _rgb(palette.accent)

    footer_text = _format_citation_footer(slide_data.get("citations") or [])
    if footer_text:
        _add_textbox(
            slide,
            1.0,
            6.65,
            11.2,
            0.45,
            footer_text,
            font_pt=10.0,
            color_rgb=palette.cover_subtitle,
        )


def _render_agenda(slide, palette: ThemePalette, slide_data: dict[str, Any]) -> None:
    items = [str(b).strip() for b in (slide_data.get("bullets") or []) if str(b).strip()][:6]
    if not items:
        items = ["核心背景与目标", "关键方案与数据", "结论与行动建议"]
    top_y = 1.78
    row_h = min(0.82, 4.7 / max(1, len(items)))
    for idx, text in enumerate(items, start=1):
        y = top_y + (idx - 1) * (row_h + 0.12)
        _add_rect(
            slide,
            0.7,
            y,
            11.93,
            row_h,
            fill_rgb=palette.card_bg,
            border_rgb=palette.border,
            rounded=True,
        )
        pill = _add_rect(
            slide,
            0.9,
            y + (row_h - 0.44) / 2,
            0.62,
            0.44,
            fill_rgb=palette.accent,
            rounded=True,
        )
        ptf = pill.text_frame
        ptf.vertical_anchor = MSO_ANCHOR.MIDDLE
        pp = ptf.paragraphs[0]
        pp.alignment = PP_ALIGN.CENTER
        pr = pp.add_run()
        pr.text = f"{idx:02d}"
        pr.font.name = FONT_MAIN
        pr.font.size = Pt(13.0)
        pr.font.bold = True
        pr.font.color.rgb = RGBColor(255, 255, 255)

        _add_textbox(
            slide,
            1.75,
            y + 0.1,
            10.6,
            row_h - 0.18,
            text,
            font_pt=_adaptive_bullet_pt(items, base_pt=16.5),
            bold=True,
            color_rgb=palette.ink,
            valign=MSO_ANCHOR.MIDDLE,
        )


def _render_bullets(slide, palette: ThemePalette, slide_data: dict[str, Any]) -> None:
    items = [str(b).strip() for b in (slide_data.get("bullets") or []) if str(b).strip()][:5]
    _add_rect(
        slide,
        0.7,
        1.72,
        11.93,
        4.92,
        fill_rgb=palette.card_bg,
        border_rgb=palette.border,
        rounded=True,
    )
    box = slide.shapes.add_textbox(Inches(1.05), Inches(1.95), Inches(11.2), Inches(4.45))
    tf = box.text_frame
    tf.word_wrap = True
    font_pt = _adaptive_bullet_pt(items, base_pt=17.5, min_pt=13.0)
    for idx, item in enumerate(items or ["（本页无额外要点）"]):
        p = tf.paragraphs[0] if idx == 0 else tf.add_paragraph()
        p.space_after = Pt(14 if len(items) <= 4 else 10)
        p.line_spacing = 1.25
        dot = p.add_run()
        dot.text = "▪  "
        dot.font.name = FONT_MAIN
        dot.font.size = Pt(font_pt)
        dot.font.bold = True
        dot.font.color.rgb = _rgb(palette.accent)

        body = p.add_run()
        body.text = item
        body.font.name = FONT_MAIN
        body.font.size = Pt(font_pt)
        body.font.color.rgb = _rgb(palette.ink)


def _render_two_column(slide, palette: ThemePalette, slide_data: dict[str, Any]) -> None:
    cols = slide_data.get("columns") or []
    if not cols:
        bullets = slide_data.get("bullets") or []
        mid = max(1, (len(bullets) + 1) // 2)
        cols = [
            {"heading": "维度一", "points": bullets[:mid]},
            {"heading": "维度二", "points": bullets[mid:]},
        ]
    cols = cols[:2]
    card_w = 5.76
    gap = 0.41
    for c_idx, col in enumerate(cols):
        left_x = 0.7 + c_idx * (card_w + gap)
        _add_rect(
            slide,
            left_x,
            1.75,
            card_w,
            4.88,
            fill_rgb=palette.card_bg,
            border_rgb=palette.border,
            rounded=True,
        )
        _add_rect(
            slide,
            left_x,
            1.75,
            card_w,
            0.66,
            fill_rgb=palette.accent if c_idx == 0 else palette.table_header_bg,
        )
        _add_textbox(
            slide,
            left_x + 0.2,
            1.83,
            card_w - 0.4,
            0.5,
            str(col.get("heading") or f"对比项 {c_idx + 1}"),
            font_pt=16.5,
            bold=True,
            color_rgb=(255, 255, 255),
            valign=MSO_ANCHOR.MIDDLE,
        )
        points = [str(pt).strip() for pt in (col.get("points") or []) if str(pt).strip()][:6]
        box = slide.shapes.add_textbox(
            Inches(left_x + 0.25), Inches(2.58), Inches(card_w - 0.5), Inches(3.85)
        )
        tf = box.text_frame
        tf.word_wrap = True
        pt_size = _adaptive_bullet_pt(points, base_pt=15.0, min_pt=12.0)
        for p_idx, pt_text in enumerate(points or ["暂无要点"]):
            p = tf.paragraphs[0] if p_idx == 0 else tf.add_paragraph()
            p.space_after = Pt(10)
            p.line_spacing = 1.22
            r_dot = p.add_run()
            r_dot.text = "• "
            r_dot.font.name = FONT_MAIN
            r_dot.font.size = Pt(pt_size)
            r_dot.font.bold = True
            r_dot.font.color.rgb = _rgb(palette.accent)
            r_txt = p.add_run()
            r_txt.text = pt_text
            r_txt.font.name = FONT_MAIN
            r_txt.font.size = Pt(pt_size)
            r_txt.font.color.rgb = _rgb(palette.ink)


def _render_table(slide, palette: ThemePalette, slide_data: dict[str, Any]) -> None:
    tbl_data = slide_data.get("table")
    if not isinstance(tbl_data, dict) or not tbl_data.get("headers"):
        _render_bullets(slide, palette, slide_data)
        return

    headers = [str(h) for h in tbl_data.get("headers") or []]
    rows = [[str(c) for c in r] for r in (tbl_data.get("rows") or [])]
    n_cols = max(1, len(headers))
    n_rows = 1 + len(rows)

    table_h = min(4.75, max(1.6, n_rows * 0.68))
    shape = slide.shapes.add_table(
        n_rows,
        n_cols,
        Inches(0.7),
        Inches(1.8),
        Inches(11.93),
        Inches(table_h),
    )
    table = shape.table
    col_w = Inches(11.93 / n_cols)
    for c_idx in range(n_cols):
        table.columns[c_idx].width = col_w

    cell_pt = 13.0 if n_rows <= 6 and n_cols <= 5 else 11.0

    # Header row
    for c_idx, h_text in enumerate(headers):
        cell = table.cell(0, c_idx)
        cell.fill.solid()
        cell.fill.fore_color.rgb = _rgb(palette.table_header_bg)
        cell.vertical_anchor = MSO_ANCHOR.MIDDLE
        p = cell.text_frame.paragraphs[0]
        p.alignment = PP_ALIGN.LEFT
        r = p.add_run()
        r.text = h_text
        r.font.name = FONT_MAIN
        r.font.size = Pt(cell_pt)
        r.font.bold = True
        r.font.color.rgb = _rgb(palette.table_header_fg)

    # Body rows
    for r_idx, row_vals in enumerate(rows, start=1):
        bg_rgb = palette.card_bg if r_idx % 2 == 1 else palette.table_alt_bg
        for c_idx in range(n_cols):
            cell = table.cell(r_idx, c_idx)
            cell.fill.solid()
            cell.fill.fore_color.rgb = _rgb(bg_rgb)
            cell.vertical_anchor = MSO_ANCHOR.MIDDLE
            p = cell.text_frame.paragraphs[0]
            p.alignment = PP_ALIGN.LEFT
            r = p.add_run()
            r.text = row_vals[c_idx] if c_idx < len(row_vals) else ""
            r.font.name = FONT_MAIN
            r.font.size = Pt(cell_pt)
            r.font.color.rgb = _rgb(palette.ink)


def _parse_kpi_cards(slide_data: dict[str, Any]) -> list[dict[str, str]]:
    raw_kpis = slide_data.get("kpi_cards")
    if isinstance(raw_kpis, list) and raw_kpis:
        return [
            {
                "label": str(k.get("label") or "指标"),
                "value": str(k.get("value") or "-"),
                "detail": str(k.get("detail") or ""),
            }
            for k in raw_kpis[:4]
            if isinstance(k, dict)
        ]
    # Compatibility fallback: parse bullets like "SLA: 99.95% | 全年高可用"
    parsed: list[dict[str, str]] = []
    for b in (slide_data.get("bullets") or [])[:4]:
        text = str(b).strip()
        if not text:
            continue
        detail = ""
        if "|" in text:
            head, detail = [p.strip() for p in text.split("|", 1)]
        else:
            head = text
        m = re.split(r"[:：]\s*", head, maxsplit=1)
        if len(m) == 2:
            parsed.append({"label": m[0], "value": m[1], "detail": detail})
        else:
            parsed.append({"label": "核心指标", "value": head[:18], "detail": detail or head})
    return parsed or [{"label": "关键指标", "value": "见正文", "detail": ""}]


def _render_kpi_cards(slide, palette: ThemePalette, slide_data: dict[str, Any]) -> None:
    cards = _parse_kpi_cards(slide_data)
    count = max(1, min(4, len(cards)))
    gap = 0.28
    total_w = 11.93
    card_w = (total_w - gap * (count - 1)) / count
    for idx, kpi in enumerate(cards[:count]):
        left_x = 0.7 + idx * (card_w + gap)
        _add_rect(
            slide,
            left_x,
            2.05,
            card_w,
            3.9,
            fill_rgb=palette.card_bg,
            border_rgb=palette.border,
            rounded=True,
        )
        _add_rect(slide, left_x, 2.05, card_w, 0.14, fill_rgb=palette.accent)
        _add_textbox(
            slide,
            left_x + 0.2,
            2.38,
            card_w - 0.4,
            0.55,
            kpi["label"],
            font_pt=13.5,
            bold=True,
            color_rgb=palette.muted,
        )
        val = kpi["value"]
        val_pt = 30.0 if len(val) <= 8 else (22.0 if len(val) <= 14 else 17.0)
        _add_textbox(
            slide,
            left_x + 0.2,
            3.05,
            card_w - 0.4,
            1.1,
            val,
            font_pt=val_pt,
            bold=True,
            color_rgb=palette.accent,
            valign=MSO_ANCHOR.MIDDLE,
        )
        if kpi["detail"]:
            _add_textbox(
                slide,
                left_x + 0.2,
                4.35,
                card_w - 0.4,
                1.35,
                kpi["detail"],
                font_pt=12.0,
                color_rgb=palette.ink,
            )


def _render_summary(slide, palette: ThemePalette, slide_data: dict[str, Any]) -> None:
    items = [str(b).strip() for b in (slide_data.get("bullets") or []) if str(b).strip()][:5]
    _add_rect(
        slide,
        0.7,
        1.75,
        11.93,
        3.55,
        fill_rgb=palette.card_bg,
        border_rgb=palette.border,
        rounded=True,
    )
    box = slide.shapes.add_textbox(Inches(1.0), Inches(1.98), Inches(11.3), Inches(3.15))
    tf = box.text_frame
    tf.word_wrap = True
    font_pt = _adaptive_bullet_pt(items, base_pt=16.5, min_pt=13.0)
    for idx, item in enumerate(items or ["核心结论请参见前序页面与参考出处。"]):
        p = tf.paragraphs[0] if idx == 0 else tf.add_paragraph()
        p.space_after = Pt(11)
        r_mark = p.add_run()
        r_mark.text = "✓  "
        r_mark.font.name = FONT_MAIN
        r_mark.font.size = Pt(font_pt)
        r_mark.font.bold = True
        r_mark.font.color.rgb = _rgb(palette.accent)
        r_txt = p.add_run()
        r_txt.text = item
        r_txt.font.name = FONT_MAIN
        r_txt.font.size = Pt(font_pt)
        r_txt.font.color.rgb = _rgb(palette.ink)

    # Bottom highlighted summary callout banner
    _add_rect(slide, 0.7, 5.52, 11.93, 1.05, fill_rgb=palette.accent_soft, rounded=True)
    callout_text = str(slide_data.get("subtitle") or "所有核心指标与结论均已绑定原始来源页码与出处锚点，支持一键溯源复核。")
    _add_textbox(
        slide,
        1.0,
        5.68,
        11.3,
        0.75,
        callout_text,
        font_pt=14.0,
        bold=True,
        color_rgb=palette.accent,
        valign=MSO_ANCHOR.MIDDLE,
    )


def compile_deck_to_pptx(
    deck: dict[str, Any],
    output_path: Path,
    *,
    tmp_dir: Path | None = None,
    template_path: Path | None = None,
) -> Path:
    """Compile a validated DeckSchema dict into an editable 16:9 native .pptx atomically."""
    slides_data = deck.get("slides") or []
    if not slides_data:
        raise AppError(
            ErrorCode.STUDIO_GENERATION_FAILED,
            "演示文稿不包含任何幻灯片，无法编译 .pptx",
            status_code=500,
        )

    theme_key = str(deck.get("theme_preset") or "clean-editorial")
    palette = THEME_PRESETS.get(theme_key, THEME_PRESETS["clean-editorial"])

    if template_path is not None:
        if not template_path.exists() or template_path.suffix.lower() != ".pptx":
            raise AppError(
                ErrorCode.VALIDATION_ERROR,
                f"指定的 PPTX 模板不存在或格式无效: {template_path.name}",
                status_code=400,
            )
        prs = Presentation(str(template_path))
    else:
        prs = Presentation()
        prs.slide_width = Inches(SLIDE_WIDTH_IN)
        prs.slide_height = Inches(SLIDE_HEIGHT_IN)

    blank_layout = prs.slide_layouts[6] if len(prs.slide_layouts) > 6 else prs.slide_layouts[-1]
    total_slides = len(slides_data)

    for idx, s_data in enumerate(slides_data, start=1):
        slide = prs.slides.add_slide(blank_layout)
        layout = str(s_data.get("layout") or "bullets")
        title = str(s_data.get("title") or f"第 {idx} 页")
        subtitle = str(s_data.get("subtitle") or "")
        citations = s_data.get("citations") or []

        if layout == "cover":
            _render_cover(slide, palette, s_data, deck)
        else:
            _add_content_header_and_footer(
                slide,
                palette,
                title=title,
                subtitle=subtitle if layout != "summary" else "",
                slide_index=idx,
                total_slides=total_slides,
                citations=citations,
            )
            if layout == "agenda":
                _render_agenda(slide, palette, s_data)
            elif layout == "two_column":
                _render_two_column(slide, palette, s_data)
            elif layout == "table":
                _render_table(slide, palette, s_data)
            elif layout == "kpi_cards":
                _render_kpi_cards(slide, palette, s_data)
            elif layout == "summary":
                _render_summary(slide, palette, s_data)
            else:
                _render_bullets(slide, palette, s_data)

        # Write speaker notes into every slide's native notes pane
        notes_text = str(s_data.get("speaker_notes") or "").strip()
        if notes_text:
            notes_slide = slide.notes_slide
            if notes_slide.notes_text_frame is not None:
                notes_slide.notes_text_frame.text = notes_text

    staging_dir = tmp_dir or output_path.parent
    staging_dir.mkdir(parents=True, exist_ok=True)
    tmp_file = staging_dir / f"{uuid.uuid4().hex}.pptx"
    try:
        prs.save(str(tmp_file))
        output_path.parent.mkdir(parents=True, exist_ok=True)
        os.replace(tmp_file, output_path)
    finally:
        if tmp_file.exists():
            try:
                tmp_file.unlink()
            except OSError:
                pass
    return output_path
