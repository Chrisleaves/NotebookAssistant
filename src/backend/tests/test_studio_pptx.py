"""Phase 2 tests: DeckSchema validation and native python-pptx 16:9 compiler readback verification."""

from __future__ import annotations

from pathlib import Path
from typing import Any

import pytest
from pptx import Presentation

from app.retrieval.context_packer import ExposedUnit
from app.studio.deck_pipeline import DeckSchema, validate_and_ground_slide
from app.studio.pptx_compiler import THEME_PRESETS, compile_deck_to_pptx


def _build_full_7_layout_deck(theme_preset: str) -> dict[str, Any]:
    return {
        "schema_version": 1,
        "title": "季度技术架构评审汇报",
        "subtitle": "基于 3 份核心规格文档的可溯源整理",
        "theme_preset": theme_preset,
        "aspect_ratio": "16:9",
        "source_ids": ["doc_arch", "doc_cost"],
        "slides": [
            {
                "slide_index": 1,
                "layout": "cover",
                "title": "季度技术架构评审汇报",
                "subtitle": "高可用方案与成本演进路线",
                "bullets": [],
                "columns": None,
                "table": None,
                "speaker_notes": "开场白：本汇报依据《架构方案.pdf》与《成本评估.docx》综合整理。",
                "citations": [
                    {
                        "index": 1,
                        "anchor_code": "S1-P1-B1",
                        "document_id": "doc_arch",
                        "document_name": "架构方案.pdf",
                        "page_no": 1,
                    }
                ],
            },
            {
                "slide_index": 2,
                "layout": "agenda",
                "title": "汇报议程",
                "subtitle": "四大核心评审模块",
                "bullets": [
                    "架构总览与低幻觉基线",
                    "双活与多活容灾对比",
                    "核心 SLA 与成本数据表",
                    "关键指标卡片与行动总结",
                ],
                "columns": None,
                "table": None,
                "speaker_notes": "说明本次评审分为四个部分，预计耗时 15 分钟。",
                "citations": [],
            },
            {
                "slide_index": 3,
                "layout": "bullets",
                "title": "高可用架构设计原则",
                "subtitle": "消除核心链路单点故障",
                "bullets": [
                    "核心网关全年 SLA >= 99.95% [1]",
                    "双可用区同城双活部署，RTO <= 30 秒 [1]",
                    "本地优先 SQLite WAL 持久化保障读写并发 [2]",
                ],
                "columns": None,
                "table": None,
                "speaker_notes": "逐条解读 SLA 99.95% 与 RTO 30 秒的工程保障手段。",
                "citations": [
                    {
                        "index": 1,
                        "anchor_code": "S1-P1-B1",
                        "document_id": "doc_arch",
                        "document_name": "架构方案.pdf",
                        "page_no": 1,
                    },
                    {
                        "index": 2,
                        "anchor_code": "S2-H1-P1",
                        "document_id": "doc_cost",
                        "document_name": "高可用规格.docx",
                        "page_no": 1,
                    },
                ],
            },
            {
                "slide_index": 4,
                "layout": "two_column",
                "title": "容灾部署模式双栏对比",
                "subtitle": "",
                "bullets": [],
                "columns": [
                    {
                        "heading": "同城双活方案",
                        "points": ["RTO <= 30 秒 [1]", "链路延迟低且改造成本可控 [1]"],
                    },
                    {
                        "heading": "异地多活方案",
                        "points": ["支持城市级容灾 [2]", "跨地域网络带宽成本显著上升 [2]"],
                    },
                ],
                "table": None,
                "speaker_notes": "对比同城双活与异地多活的 RTO 及预算差异。",
                "citations": [
                    {
                        "index": 1,
                        "anchor_code": "S1-P1-B2",
                        "document_id": "doc_arch",
                        "document_name": "架构方案.pdf",
                        "page_no": 1,
                    }
                ],
            },
            {
                "slide_index": 5,
                "layout": "table",
                "title": "核心性能与预算指标表",
                "subtitle": "来自架构方案第 1~2 页",
                "bullets": [],
                "columns": None,
                "table": {
                    "headers": ["指标名称", "目标值", "来源页码"],
                    "rows": [
                        ["全年 SLA", "99.95%", "架构方案 P1"],
                        ["故障恢复 RTO", "<= 30 秒", "架构方案 P1"],
                        ["月度峰值预算", "12000 USD", "架构方案 P2"],
                    ],
                },
                "speaker_notes": "重点核对表格中的 12000 USD 月度峰值基础设施预算。",
                "citations": [
                    {
                        "index": 1,
                        "anchor_code": "S1-P2-B1",
                        "document_id": "doc_arch",
                        "document_name": "架构方案.pdf",
                        "page_no": 2,
                    }
                ],
            },
            {
                "slide_index": 6,
                "layout": "kpi_cards",
                "title": "关键运营指标总览",
                "subtitle": "",
                "bullets": [],
                "columns": None,
                "table": None,
                "kpi_cards": [
                    {"label": "全年 SLA", "value": "99.95%", "detail": "核心网关集群基线 [1]"},
                    {"label": "恢复时长 RTO", "value": "30s", "detail": "双活自动切换上限 [1]"},
                    {"label": "月度预算", "value": "$12,000", "detail": "峰值负载估算 [2]"},
                ],
                "speaker_notes": "三张 KPI 卡片直观展示高可用与成本边界。",
                "citations": [
                    {
                        "index": 1,
                        "anchor_code": "S1-P1-B1",
                        "document_id": "doc_arch",
                        "document_name": "架构方案.pdf",
                        "page_no": 1,
                    }
                ],
            },
            {
                "slide_index": 7,
                "layout": "summary",
                "title": "评审结论与下一步行动",
                "subtitle": "建议优先落地同城双活方案并在月底完成压测验收。",
                "bullets": [
                    "一期采用双可用区同城双活，满足 SLA 99.95% 与 RTO 30s 要求",
                    "将月度峰值预算严格控制在 12000 USD 以内",
                    "全部架构结论均已绑定原始出处锚点，支持随时复核",
                ],
                "columns": None,
                "table": None,
                "speaker_notes": "收尾总结，提请评审委员会批准一期实施预算。",
                "citations": [
                    {
                        "index": 1,
                        "anchor_code": "S1-P2-B1",
                        "document_id": "doc_arch",
                        "document_name": "架构方案.pdf",
                        "page_no": 2,
                    }
                ],
            },
        ],
    }


def _collect_slide_text(slide) -> str:
    parts: list[str] = []
    for shape in slide.shapes:
        if getattr(shape, "has_text_frame", False):
            parts.append(shape.text_frame.text)
        if getattr(shape, "has_table", False):
            for row in shape.table.rows:
                parts.extend(cell.text for cell in row.cells)
    return "\n".join(parts)


class TestPptxCompilerAndDeckSchema:
    @pytest.mark.parametrize("theme_preset", list(THEME_PRESETS.keys()))
    def test_compiles_all_7_layouts_across_3_themes_and_reads_back_with_python_pptx(
        self,
        tmp_path: Path,
        theme_preset: str,
    ):
        deck_dict = _build_full_7_layout_deck(theme_preset)
        DeckSchema.model_validate(deck_dict)

        out_pptx = tmp_path / f"deck_{theme_preset}.pptx"
        tmp_dir = tmp_path / "exports_tmp"
        compile_deck_to_pptx(deck_dict, out_pptx, tmp_dir=tmp_dir)

        assert out_pptx.exists() and out_pptx.stat().st_size > 10_000
        # Ensure temp staging directory left zero leftover .pptx files
        assert list(tmp_dir.glob("*.pptx")) == []

        # Read back with python-pptx and verify structure, ratio, content, table, and speaker notes
        prs = Presentation(str(out_pptx))
        aspect = float(prs.slide_width) / float(prs.slide_height)
        assert abs(aspect - (16.0 / 9.0)) < 0.01
        assert len(prs.slides) == 7

        # Slide 1: cover
        s1_text = _collect_slide_text(prs.slides[0])
        assert "季度技术架构评审汇报" in s1_text
        assert "高可用方案与成本演进路线" in s1_text
        assert "开场白" in prs.slides[0].notes_slide.notes_text_frame.text

        # Slide 2: agenda
        s2_text = _collect_slide_text(prs.slides[1])
        assert "汇报议程" in s2_text
        assert "01" in s2_text and "架构总览与低幻觉基线" in s2_text

        # Slide 3: bullets + footer citation
        s3_text = _collect_slide_text(prs.slides[2])
        assert "高可用架构设计原则" in s3_text
        assert "99.95%" in s3_text
        assert "架构方案.pdf" in s3_text

        # Slide 4: two_column
        s4_text = _collect_slide_text(prs.slides[3])
        assert "同城双活方案" in s4_text and "异地多活方案" in s4_text

        # Slide 5: native editable table
        s5_tables = [sh.table for sh in prs.slides[4].shapes if getattr(sh, "has_table", False)]
        assert len(s5_tables) == 1
        tbl = s5_tables[0]
        assert len(tbl.rows) == 4
        assert len(tbl.columns) == 3
        assert tbl.cell(0, 0).text == "指标名称"
        assert tbl.cell(3, 1).text == "12000 USD"
        assert "12000 USD" in prs.slides[4].notes_slide.notes_text_frame.text

        # Slide 6: kpi_cards
        s6_text = _collect_slide_text(prs.slides[5])
        assert "99.95%" in s6_text and "30s" in s6_text and "$12,000" in s6_text

        # Slide 7: summary
        s7_text = _collect_slide_text(prs.slides[6])
        assert "评审结论与下一步行动" in s7_text
        assert "一期采用双可用区同城双活" in s7_text
        assert "批准一期实施预算" in prs.slides[6].notes_slide.notes_text_frame.text

    def test_kpi_cards_layout_gracefully_parses_bullets_fallback(self, tmp_path: Path):
        deck = {
            "schema_version": 1,
            "title": "KPI 兼容测试",
            "subtitle": "",
            "theme_preset": "clean-editorial",
            "aspect_ratio": "16:9",
            "source_ids": [],
            "slides": [
                {
                    "slide_index": 1,
                    "layout": "kpi_cards",
                    "title": "兼容 Bullets 解析指标",
                    "subtitle": "",
                    "bullets": ["全年 SLA: 99.95% | 核心网关指标", "月度预算: 12000 USD | 峰值估算"],
                    "columns": None,
                    "table": None,
                    "speaker_notes": "备注完整性测试。",
                    "citations": [],
                }
            ],
        }
        out_path = tmp_path / "kpi_fallback.pptx"
        compile_deck_to_pptx(deck, out_path)
        prs = Presentation(str(out_path))
        assert len(prs.slides) == 1
        s_text = _collect_slide_text(prs.slides[0])
        assert "99.95%" in s_text and "12000 USD" in s_text

    def test_validate_and_ground_slide_caps_bullets_and_strips_fake_anchors(self):
        exposed = {
            "S1-P1-B1": ExposedUnit(
                scoped_anchor="S1-P1-B1",
                unit_id="u_1",
                document_id="doc_1",
                document_name="arch.pdf",
                file_ext=".pdf",
                page_no=1,
                heading_path="1. Overview",
                bbox=[0.1, 0.2, 0.9, 0.3],
                content="SLA >= 99.95%",
            )
        }
        raw = {
            "layout": "bullets",
            "title": "核心指标 [S1-P1-B1]",
            "bullets": [f"要点 {i} [S99-P99]" for i in range(1, 8)],
            "speaker_notes": "",
            "citations": ["S1-P1-B1", "S99-P99"],
        }
        slide = validate_and_ground_slide(raw, slide_index=2, exposed_anchors=exposed)
        assert slide["slide_index"] == 2
        assert len(slide["bullets"]) == 5
        assert all("[S99-P99]" not in b for b in slide["bullets"])
        assert slide["speaker_notes"] != ""
        assert len(slide["citations"]) == 1
        assert slide["citations"][0]["anchor_code"] == "S1-P1-B1"
        assert slide["citations"][0]["bbox"] == [0.1, 0.2, 0.9, 0.3]
