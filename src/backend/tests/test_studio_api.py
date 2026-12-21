"""Phase 2 end-to-end API contract tests for Studio reports, PPTX decks, cards, mindmap, and promote-to-note."""

from __future__ import annotations

import asyncio
import json
from pathlib import Path
from typing import Any, AsyncIterator

import pymupdf
import pytest
from docx import Document as DocxDocument
from httpx import AsyncClient
from pptx import Presentation

from app.providers.gateway import ResolvedModelTarget, StreamDelta
from tests.conftest import make_sample_docx, make_sample_pdf, parse_sse_events


async def _wait_job(client: AsyncClient, headers: dict[str, str], nb_id: str, job_id: str) -> dict:
    for _ in range(80):
        resp = await client.get(f"/api/v1/notebooks/{nb_id}/jobs/{job_id}", headers=headers)
        data = resp.json()["data"]
        if data["status"] in ("completed", "failed"):
            return data
        await asyncio.sleep(0.05)
    raise TimeoutError(f"Job {job_id} timed out")


async def _setup_notebook_with_sources(
    api_client: AsyncClient,
    auth_headers: dict[str, str],
    tmp_path: Path,
) -> tuple[str, str, str]:
    await api_client.put(
        "/api/v1/providers/deepseek/secret",
        headers=auth_headers,
        json={"api_key": "sk-studio-test-5678"},
    )
    r_nb = await api_client.post(
        "/api/v1/notebooks",
        headers=auth_headers,
        json={"title": "Studio 全链路验收本"},
    )
    nb_id = r_nb.json()["data"]["id"]

    staging = tmp_path / "studio_inputs"
    staging.mkdir(exist_ok=True)
    pdf_file = make_sample_pdf(staging / "架构方案.pdf")
    docx_file = make_sample_docx(staging / "高可用规格.docx")

    r_imp = await api_client.post(
        f"/api/v1/notebooks/{nb_id}/sources/import",
        headers=auth_headers,
        json={"file_paths": [str(pdf_file), str(docx_file)], "target_dir": "sources"},
    )
    job = await _wait_job(api_client, auth_headers, nb_id, r_imp.json()["data"]["job_id"])
    assert job["status"] == "completed"
    pdf_id = r_imp.json()["data"]["imported"][0]["document_id"]
    docx_id = r_imp.json()["data"]["imported"][1]["document_id"]
    return nb_id, pdf_id, docx_id


class TestStudioReportPipelineAPI:
    @pytest.mark.asyncio
    async def test_report_outline_stream_export_docx_pdf_promote_and_delete(
        self,
        test_app,
        api_client: AsyncClient,
        auth_headers: dict[str, str],
        tmp_path: Path,
    ):
        nb_id, pdf_id, docx_id = await _setup_notebook_with_sources(api_client, auth_headers, tmp_path)

        async def mock_studio_llm(
            task: str, target: ResolvedModelTarget, messages: list[dict[str, Any]]
        ) -> str:
            assert task == "report_outline"
            return json.dumps(
                {
                    "title": "系统架构综合评估报告",
                    "sections": [
                        {
                            "id": "sec_1",
                            "heading": "一、高可用核心指标",
                            "brief": "汇总 SLA 与 RTO 基线",
                            "mapped_source_ids": [pdf_id, "doc_invalid_should_be_dropped"],
                        },
                        {
                            "id": "sec_2",
                            "heading": "二、预算与存储架构",
                            "brief": "梳理月度成本预算与 SQLite WAL 方案",
                            "mapped_source_ids": [pdf_id, docx_id],
                        },
                    ],
                },
                ensure_ascii=False,
            )

        section_counter = {"n": 0}

        async def mock_report_stream(
            target: ResolvedModelTarget, messages: list[dict[str, str]]
        ) -> AsyncIterator[StreamDelta]:
            section_counter["n"] += 1
            if section_counter["n"] == 1:
                yield StreamDelta(
                    kind="token",
                    text=(
                        "核心网关集群要求全年 **SLA >= 99.95%** 且 `RTO <= 30 秒` [S1-P1-B1]，"
                        "并过滤无效引用 [S99-P99]。\n\n"
                        "| 指标 | 目标值 |\n| --- | --- |\n| 全年 SLA | 99.95% |\n| RTO | <= 30 秒 |"
                    ),
                )
            else:
                yield StreamDelta(
                    kind="token",
                    text="月度峰值基础设施预算为 12000 USD [S1-P2-B1]，数据层采用 SQLite WAL 持久化 [S2-H1-P1]。",
                )
            yield StreamDelta(kind="usage", prompt_tokens=200, completion_tokens=60)

        test_app.state.studio_llm_override = mock_studio_llm
        test_app.state.studio_stream_override = mock_report_stream

        # Stage 1: Outline
        r_out = await api_client.post(
            f"/api/v1/notebooks/{nb_id}/studio/reports/outline",
            headers=auth_headers,
            json={
                "title": "系统架构综合评估报告",
                "instruction": "重点关注 SLA 与预算",
                "source_ids": [pdf_id, docx_id],
            },
        )
        assert r_out.status_code == 200
        outline = r_out.json()["data"]
        assert outline["outline_id"].startswith("out_")
        assert len(outline["sections"]) == 2
        assert outline["sections"][0]["mapped_source_ids"] == [pdf_id]

        # Stage 2: Stream Generate Report (with strict_verify=True verifying critic event)
        r_gen = await api_client.post(
            f"/api/v1/notebooks/{nb_id}/studio/reports/generate/stream",
            headers=auth_headers,
            json={
                "title": outline["title"],
                "source_ids": [pdf_id, docx_id],
                "sections": outline["sections"],
                "strict_verify": True,
            },
        )
        assert r_gen.status_code == 200
        evs = parse_sse_events(r_gen.text)
        ev_names = [e for e, _ in evs]
        assert "status" in ev_names
        assert "token" in ev_names
        assert "citations" in ev_names
        assert "critic" in ev_names
        assert ev_names[-1] == "done"

        done_data = next(p for e, p in evs if e == "done")
        art_id = done_data["artifact_id"]
        assert done_data["rel_path"].startswith("studio/reports/")
        assert done_data["rel_path"].endswith(".md")

        # Read back artifact via GET /studio/artifacts/{id}
        r_get = await api_client.get(
            f"/api/v1/notebooks/{nb_id}/studio/artifacts/{art_id}",
            headers=auth_headers,
        )
        assert r_get.status_code == 200
        art_detail = r_get.json()["data"]
        assert art_detail["artifact_type"] == "report"
        assert "[S99-P99]" not in art_detail["content"]
        assert "## 参考文献与溯源出处" in art_detail["content"]

        # Export to .docx and verify with python-docx
        r_docx = await api_client.post(
            f"/api/v1/notebooks/{nb_id}/studio/reports/{art_id}/export",
            headers=auth_headers,
            json={"format": "docx"},
        )
        assert r_docx.status_code == 200
        docx_data = r_docx.json()["data"]
        assert docx_data["export_rel_path"].endswith(".docx")
        docx_abs = Path(docx_data["abs_path"])
        assert docx_abs.exists()
        parsed_docx = DocxDocument(str(docx_abs))
        full_docx_text = "\n".join(p.text for p in parsed_docx.paragraphs)
        assert "系统架构综合评估报告" in full_docx_text
        assert "99.95%" in full_docx_text
        assert len(parsed_docx.tables) >= 1
        assert parsed_docx.tables[0].cell(1, 1).text == "99.95%"

        # Export to .pdf and verify with PyMuPDF
        r_pdf = await api_client.post(
            f"/api/v1/notebooks/{nb_id}/studio/reports/{art_id}/export",
            headers=auth_headers,
            json={"format": "pdf"},
        )
        assert r_pdf.status_code == 200
        pdf_abs = Path(r_pdf.json()["data"]["abs_path"])
        assert pdf_abs.exists()
        with pymupdf.open(str(pdf_abs)) as pdf_doc:
            assert pdf_doc.page_count >= 1

        # Promote to Obsidian note in notes/
        r_prom = await api_client.post(
            f"/api/v1/notebooks/{nb_id}/studio/artifacts/{art_id}/promote-to-note",
            headers=auth_headers,
            json={"title": "沉淀架构评估报告"},
        )
        assert r_prom.status_code == 200
        prom_data = r_prom.json()["data"]
        assert prom_data["rel_path"].startswith("notes/")
        r_note = await api_client.get(
            f"/api/v1/notebooks/{nb_id}/notes/{prom_data['document_id']}",
            headers=auth_headers,
        )
        assert r_note.status_code == 200
        assert "studio_artifact_id:" in r_note.json()["data"]["content"]

        # Delete artifact
        r_del = await api_client.delete(
            f"/api/v1/notebooks/{nb_id}/studio/artifacts/{art_id}",
            headers=auth_headers,
            params={"permanent": True},
        )
        assert r_del.status_code == 200
        assert r_del.json()["data"]["deleted"] is True

        r_gone = await api_client.get(
            f"/api/v1/notebooks/{nb_id}/studio/artifacts/{art_id}",
            headers=auth_headers,
        )
        assert r_gone.status_code == 404


class TestStudioDeckAndCardsAPI:
    @pytest.mark.asyncio
    async def test_deck_generate_put_regenerate_slide_export_pptx_and_promote(
        self,
        test_app,
        api_client: AsyncClient,
        auth_headers: dict[str, str],
        tmp_path: Path,
    ):
        nb_id, pdf_id, docx_id = await _setup_notebook_with_sources(api_client, auth_headers, tmp_path)

        async def mock_deck_llm(
            task: str, target: ResolvedModelTarget, messages: list[dict[str, Any]]
        ) -> str:
            if task == "deck_generate":
                return json.dumps(
                    {
                        "title": "季度技术评审汇报",
                        "subtitle": "核心架构指标复盘",
                        "slides": [
                            {
                                "slide_index": 1,
                                "layout": "cover",
                                "title": "季度技术评审汇报",
                                "subtitle": "高可用架构与成本评估",
                                "bullets": [],
                                "speaker_notes": "开场概述本次技术评审。",
                                "citations": ["S1-P1-B1"],
                            },
                            {
                                "slide_index": 2,
                                "layout": "bullets",
                                "title": "高可用指标基线",
                                "bullets": [
                                    "全年 SLA >= 99.95% [S1-P1-B1]",
                                    "伪造锚点测试 [S99-P99]",
                                ],
                                "speaker_notes": "解读核心 SLA 目标。",
                                "citations": ["S1-P1-B1", "S99-P99"],
                            },
                            {
                                "slide_index": 3,
                                "layout": "summary",
                                "title": "结论与建议",
                                "bullets": ["月度峰值预算控制为 12000 USD [S1-P2-B1]"],
                                "speaker_notes": "总结预算与下一步计划。",
                                "citations": ["S1-P2-B1"],
                            },
                        ],
                    },
                    ensure_ascii=False,
                )
            if task == "deck_regenerate_slide":
                return json.dumps(
                    {
                        "slide_index": 2,
                        "layout": "table",
                        "title": "精简指标对比表",
                        "subtitle": "已按指令重排为表格",
                        "bullets": [],
                        "table": {
                            "headers": ["核心指标", "基线要求"],
                            "rows": [["全年 SLA", "99.95% [S1-P1-B1]"], ["月度预算", "12000 USD [S1-P2-B1]"]],
                        },
                        "speaker_notes": "更新后的单页演讲者备注：突出 SLA 与预算对比。",
                        "citations": ["S1-P1-B1", "S1-P2-B1"],
                    },
                    ensure_ascii=False,
                )
            raise AssertionError(f"Unexpected task: {task}")

        test_app.state.studio_llm_override = mock_deck_llm

        # 1. Stream generate deck (verifying focus parameter is accepted and forwarded)
        captured_prompts: list[str] = []
        orig_override = mock_deck_llm

        async def capturing_deck_llm(task, target, messages):
            if task == "deck_generate":
                captured_prompts.append(messages[-1]["content"])
            return await orig_override(task, target, messages)

        test_app.state.studio_llm_override = capturing_deck_llm

        r_gen = await api_client.post(
            f"/api/v1/notebooks/{nb_id}/studio/decks/generate/stream",
            headers=auth_headers,
            json={
                "title": "季度技术评审汇报",
                "focus": "重点突出 SLA 与故障切换成本",
                "slide_count": 3,
                "theme_preset": "modern-slate",
                "source_ids": [pdf_id, docx_id],
            },
        )
        assert r_gen.status_code == 200
        assert captured_prompts and "重点突出 SLA 与故障切换成本" in captured_prompts[0]
        evs = parse_sse_events(r_gen.text)
        slide_events = [p for e, p in evs if e == "slide_ready"]
        assert len(slide_events) == 3
        assert "[S99-P99]" not in json.dumps(slide_events, ensure_ascii=False)
        assert slide_events[1]["citations"][0]["document_id"] == pdf_id
        assert slide_events[1]["citations"][0]["anchor_code"] == "S1-P1"
        assert slide_events[1]["citations"][0]["page_no"] == 1

        done_data = next(p for e, p in evs if e == "done")
        deck_id = done_data["artifact_id"]
        assert done_data["rel_path"].endswith(".deck.json")

        # 2. PUT edited deck
        r_get = await api_client.get(
            f"/api/v1/notebooks/{nb_id}/studio/artifacts/{deck_id}",
            headers=auth_headers,
        )
        deck_obj = r_get.json()["data"]["content"]
        deck_obj["title"] = "季度技术评审汇报（已修订）"
        r_put = await api_client.put(
            f"/api/v1/notebooks/{nb_id}/studio/decks/{deck_id}",
            headers=auth_headers,
            json=deck_obj,
        )
        assert r_put.status_code == 200
        assert r_put.json()["data"]["deck"]["title"] == "季度技术评审汇报（已修订）"

        # 3. Regenerate single slide #2
        r_regen = await api_client.post(
            f"/api/v1/notebooks/{nb_id}/studio/decks/{deck_id}/regenerate-slide",
            headers=auth_headers,
            json={"slide_index": 2, "instruction": "转为指标对比表格并突出成本"},
        )
        assert r_regen.status_code == 200
        regen_slide = r_regen.json()["data"]["slide"]
        assert regen_slide["layout"] == "table"
        assert regen_slide["title"] == "精简指标对比表"
        assert len(regen_slide["citations"]) == 2

        # 4. Export native .pptx and read back via python-pptx
        r_exp = await api_client.post(
            f"/api/v1/notebooks/{nb_id}/studio/decks/{deck_id}/export-pptx",
            headers=auth_headers,
            json={"template_path": None},
        )
        assert r_exp.status_code == 200
        exp_data = r_exp.json()["data"]
        assert exp_data["export_rel_path"].endswith(".pptx")
        pptx_abs = Path(exp_data["abs_path"])
        assert pptx_abs.exists()

        prs = Presentation(str(pptx_abs))
        assert len(prs.slides) == 3
        s2_tables = [sh.table for sh in prs.slides[1].shapes if getattr(sh, "has_table", False)]
        assert len(s2_tables) == 1
        assert "12000 USD" in s2_tables[0].cell(2, 1).text
        assert "更新后的单页演讲者备注" in prs.slides[1].notes_slide.notes_text_frame.text

        # 5. Promote deck to note
        r_prom = await api_client.post(
            f"/api/v1/notebooks/{nb_id}/studio/artifacts/{deck_id}/promote-to-note",
            headers=auth_headers,
        )
        assert r_prom.status_code == 200
        note_id = r_prom.json()["data"]["document_id"]
        r_note = await api_client.get(
            f"/api/v1/notebooks/{nb_id}/notes/{note_id}",
            headers=auth_headers,
        )
        assert "> [!note] 演讲者备注" in r_note.json()["data"]["content"]

    @pytest.mark.asyncio
    async def test_cards_all_four_modes_and_mindmap_promote(
        self,
        test_app,
        api_client: AsyncClient,
        auth_headers: dict[str, str],
        tmp_path: Path,
    ):
        nb_id, pdf_id, docx_id = await _setup_notebook_with_sources(api_client, auth_headers, tmp_path)

        async def mock_cards_llm(
            task: str, target: ResolvedModelTarget, messages: list[dict[str, Any]]
        ) -> str:
            if task == "cards_mindmap":
                return json.dumps(
                    {
                        "title": "高可用架构知识图谱",
                        "root": {
                            "id": "mm_root",
                            "label": "高可用架构设计",
                            "citations": [],
                            "children": [
                                {
                                    "id": "mm_1",
                                    "label": "核心 SLA 指标 (99.95% / RTO <= 30s)",
                                    "citations": ["S1-P1-B1", "S99-P99"],
                                    "children": [],
                                },
                                {
                                    "id": "mm_2",
                                    "label": "月度峰值预算 (12000 USD)",
                                    "citations": ["S1-P2-B1"],
                                    "children": [],
                                },
                            ],
                        },
                    },
                    ensure_ascii=False,
                )
            return json.dumps(
                {
                    "title": f"{task} 测试卡片集",
                    "items": [
                        {
                            "id": "card_01",
                            "title": "核心网关 SLA 目标",
                            "front": "核心网关集群的全年 SLA 与 RTO 要求是什么？",
                            "back": "全年 SLA >= 99.95%，RTO <= 30 秒 [S1-P1-B1]。",
                            "tags": ["高可用", "SLA"],
                            "citations": ["S1-P1-B1", "S99-P99"],
                        },
                        {
                            "id": "card_02",
                            "title": "峰值月度成本预算",
                            "front": "峰值负载下月度基础设施预算是多少？",
                            "back": "估算月度基础设施预算为 12000 USD [S1-P2-B1]。",
                            "tags": ["成本"],
                            "citations": ["S1-P2-B1"],
                        },
                    ],
                },
                ensure_ascii=False,
            )

        test_app.state.studio_llm_override = mock_cards_llm

        # Test concept, flashcard, compare modes -> .cards.json
        for mode in ("concept", "flashcard", "compare"):
            r = await api_client.post(
                f"/api/v1/notebooks/{nb_id}/studio/cards/generate/stream",
                headers=auth_headers,
                json={"mode": mode, "title": f"测试-{mode}", "count": 5, "source_ids": [pdf_id, docx_id]},
            )
            assert r.status_code == 200
            evs = parse_sse_events(r.text)
            items = [p for e, p in evs if e == "item_ready"]
            assert len(items) == 2
            assert len(items[0]["citations"]) == 1
            assert items[0]["citations"][0]["anchor_code"] == "S1-P1"
            done = next(p for e, p in evs if e == "done")
            assert done["rel_path"].endswith(".cards.json")

        # Test mindmap mode -> .mindmap.json
        r_mm = await api_client.post(
            f"/api/v1/notebooks/{nb_id}/studio/cards/generate/stream",
            headers=auth_headers,
            json={"mode": "mindmap", "title": "高可用导图", "count": 6, "source_ids": [pdf_id, docx_id]},
        )
        assert r_mm.status_code == 200
        mm_evs = parse_sse_events(r_mm.text)
        mm_branches = [p for e, p in mm_evs if e == "item_ready"]
        assert len(mm_branches) == 2
        assert len(mm_branches[0]["citations"]) == 1
        assert mm_branches[0]["citations"][0]["anchor_code"] == "S1-P1"
        mm_done = next(p for e, p in mm_evs if e == "done")
        assert mm_done["rel_path"].endswith(".mindmap.json")

        # Test quiz mode (single_choice / multiple_choice / fill_blank)
        async def mock_quiz_llm(task: str, target: ResolvedModelTarget, messages: list[dict[str, str]]) -> str:
            if task == "cards_quiz":
                assert "重点考查高可用指标" in messages[-1]["content"]
                assert "单选题（single_choice）" in messages[-1]["content"]
                assert "填空题（fill_blank）" in messages[-1]["content"]
                assert "多选题（multiple_choice）" not in messages[-1]["content"]
                return json.dumps(
                    {
                        "title": "高可用自测题",
                        "items": [
                            {
                                "id": "q_1",
                                "question_type": "single_choice",
                                "title": "SLA 指标",
                                "front": "核心网关全年 SLA 目标是多少？",
                                "options": ["A. 99.9%", "B. 99.95%", "C. 99.99%", "D. 99.5%"],
                                "correct_answers": ["b"],
                                "back": "原文要求 SLA >= 99.95% [S1-P1-B1]。",
                                "citations": ["S1-P1-B1"],
                            },
                            {
                                "id": "q_2",
                                "question_type": "multiple_choice",
                                "title": "双活指标",
                                "front": "以下哪些属于核心要求？",
                                "options": ["A. SLA >= 99.95%", "B. RTO <= 30s", "C. 允许丢失数据", "D. 零备份"],
                                "correct_answers": ["A", "B"],
                                "back": "要求 SLA 与 RTO [S1-P1-B1]。",
                                "citations": ["S1-P1-B1"],
                            },
                            {
                                "id": "q_3",
                                "question_type": "fill_blank",
                                "title": "月度预算",
                                "front": "峰值月度基础设施预算为 ____ USD。",
                                "options": [],
                                "correct_answers": ["12000"],
                                "back": "预算为 12000 USD [S1-P2-B1]。",
                                "citations": ["S1-P2-B1"],
                            },
                        ],
                    },
                    ensure_ascii=False,
                )
            return await mock_cards_llm(task, target, messages)

        test_app.state.studio_llm_override = mock_quiz_llm
        r_quiz = await api_client.post(
            f"/api/v1/notebooks/{nb_id}/studio/cards/generate/stream",
            headers=auth_headers,
            json={
                "mode": "quiz",
                "title": "高可用自测",
                "focus": "重点考查高可用指标",
                "count": 2,
                "question_types": ["single_choice", "fill_blank"],
                "source_ids": [pdf_id, docx_id],
            },
        )
        assert r_quiz.status_code == 200
        q_evs = parse_sse_events(r_quiz.text)
        q_items = [p for e, p in q_evs if e == "item_ready"]
        assert len(q_items) == 2
        assert q_items[0]["question_type"] == "single_choice"
        assert q_items[0]["correct_answers"] == ["B"]
        assert q_items[1]["question_type"] == "multiple_choice"
        assert q_items[1]["correct_answers"] == ["A", "B"]

        # Verify filtering by type=cards vs type=mindmap
        r_list_cards = await api_client.get(
            f"/api/v1/notebooks/{nb_id}/studio/artifacts",
            headers=auth_headers,
            params={"type": "cards"},
        )
        assert len(r_list_cards.json()["data"]["items"]) == 4

        r_list_mm = await api_client.get(
            f"/api/v1/notebooks/{nb_id}/studio/artifacts",
            headers=auth_headers,
            params={"type": "mindmap"},
        )
        assert len(r_list_mm.json()["data"]["items"]) == 1

        # Promote mindmap to Obsidian note (includes Mermaid diagram + [[wikilinks]])
        r_prom = await api_client.post(
            f"/api/v1/notebooks/{nb_id}/studio/artifacts/{mm_done['artifact_id']}/promote-to-note",
            headers=auth_headers,
        )
        assert r_prom.status_code == 200
        r_note = await api_client.get(
            f"/api/v1/notebooks/{nb_id}/notes/{r_prom.json()['data']['document_id']}",
            headers=auth_headers,
        )
        note_md = r_note.json()["data"]["content"]
        assert "```mermaid" in note_md
        assert "[[架构方案]]" in note_md

    @pytest.mark.asyncio
    async def test_deck_put_accepts_kpis_note_aliases_and_report_pdf_export_renders_cjk_tables(
        self,
        test_app,
        api_client: AsyncClient,
        auth_headers: dict[str, str],
        tmp_path: Path,
    ):
        import pymupdf

        nb_id, pdf_id, docx_id = await _setup_notebook_with_sources(api_client, auth_headers, tmp_path)

        async def mock_llm(
            task: str, target: ResolvedModelTarget, messages: list[dict[str, Any]]
        ) -> str:
            if task == "deck_generate":
                return json.dumps(
                    {
                        "title": "别名兼容演示文稿",
                        "subtitle": "KPI 字段契约回归",
                        "slides": [
                            {
                                "slide_index": 1,
                                "layout": "kpi_cards",
                                "title": "关键指标总览",
                                "bullets": [],
                                "kpis": [
                                    {"label": "可用性", "value": "99.95%", "note": "核心网关基线 [S1-P1-B1]"},
                                    {"label": "月度预算", "value": "12000 USD", "note": "峰值负载控制 [S1-P2-B1]"},
                                ],
                                "speaker_notes": "校验 kpis/note 别名归一化。",
                                "citations": ["S1-P1-B1", "S1-P2-B1"],
                            }
                        ],
                    },
                    ensure_ascii=False,
                )
            return "# 中文表格报告\n\n| 指标 | 基线 |\n| --- | --- |\n| 全年 SLA | 99.95% [S1-P1-B1] |\n"

        async def mock_report_stream(
            target: ResolvedModelTarget, messages: list[dict[str, str]]
        ) -> AsyncIterator[StreamDelta]:
            yield StreamDelta(
                kind="token",
                text="# 中文表格报告\n\n| 指标 | 基线 |\n| --- | --- |\n| 全年 SLA | 99.95% [S1-P1-B1] |\n",
            )
            yield StreamDelta(kind="usage", prompt_tokens=160, completion_tokens=45)

        test_app.state.studio_llm_override = mock_llm
        test_app.state.studio_stream_override = mock_report_stream

        # 1. Deck KPI alias normalization on stream + PUT
        r_deck = await api_client.post(
            f"/api/v1/notebooks/{nb_id}/studio/decks/generate/stream",
            headers=auth_headers,
            json={"title": "别名兼容演示文稿", "slide_count": 1, "source_ids": [pdf_id, docx_id]},
        )
        assert r_deck.status_code == 200
        deck_evs = parse_sse_events(r_deck.text)
        deck_id = next(p for e, p in deck_evs if e == "done")["artifact_id"]

        r_put = await api_client.put(
            f"/api/v1/notebooks/{nb_id}/studio/decks/{deck_id}",
            headers=auth_headers,
            json={
                "title": "别名兼容演示文稿",
                "subtitle": "KPI 字段契约回归",
                "theme_preset": "clean-editorial",
                "slides": [
                    {
                        "slide_index": 1,
                        "layout": "kpi_cards",
                        "title": "关键指标总览（编辑）",
                        "bullets": [],
                        "kpis": [
                            {"label": "可用性", "value": "99.95%", "note": "核心网关基线 [1]"},
                        ],
                        "speaker_notes": "编辑后保存",
                        "citations": [],
                    }
                ],
            },
        )
        assert r_put.status_code == 200
        saved_slide = r_put.json()["data"]["deck"]["slides"][0]
        assert saved_slide["kpi_cards"][0]["label"] == "可用性"
        assert saved_slide["kpi_cards"][0]["detail"] == "核心网关基线 [1]"

        # 2. Report CJK + Markdown table PDF export
        r_rep = await api_client.post(
            f"/api/v1/notebooks/{nb_id}/studio/reports/generate/stream",
            headers=auth_headers,
            json={
                "title": "中文表格报告",
                "source_ids": [pdf_id, docx_id],
                "sections": [
                    {"id": "s1", "heading": "一、核心指标", "brief": "表格汇总", "mapped_source_ids": [pdf_id]}
                ],
                "strict_verify": False,
            },
        )
        assert r_rep.status_code == 200
        rep_evs = parse_sse_events(r_rep.text)
        rep_id = next(p for e, p in rep_evs if e == "done")["artifact_id"]
        # Status frames should include numeric progress for frontend progress bar
        status_frames = [p for e, p in rep_evs if e == "status"]
        assert any(isinstance(p.get("progress"), (int, float)) for p in status_frames)

        r_pdf = await api_client.post(
            f"/api/v1/notebooks/{nb_id}/studio/reports/{rep_id}/export",
            headers=auth_headers,
            json={"format": "pdf"},
        )
        assert r_pdf.status_code == 200
        pdf_abs = Path(r_pdf.json()["data"]["abs_path"])
        assert pdf_abs.exists()
        doc = pymupdf.open(str(pdf_abs))
        extracted = "\n".join(page.get_text("text") for page in doc)
        doc.close()
        assert "中文表格报告" in extracted
        assert "99.95%" in extracted
