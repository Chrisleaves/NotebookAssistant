"""Phase 3A backend tests: Graph View, custom .pptx master templates, and optional cloud Embedding RRF."""

from __future__ import annotations

import asyncio
import copy
import json
from pathlib import Path
from typing import Any, AsyncIterator
from unittest.mock import AsyncMock, MagicMock

import pytest
from httpx import AsyncClient
from pptx import Presentation
from pptx.dml.color import RGBColor
from pptx.enum.dml import MSO_FILL
from pptx.util import Inches

from app.providers.gateway import EmbeddingResult, ResolvedModelTarget, StreamDelta
from app.retrieval.hybrid_search import (
    cosine_similarity,
    hybrid_search_scoped_units,
    pack_vector,
    rrf_fuse,
    unpack_vector,
    vector_search_scoped_units,
)
from app.studio.pptx_compiler import compile_deck_to_pptx
from tests.conftest import make_sample_pdf, parse_sse_events


async def _wait_job(client: AsyncClient, headers: dict[str, str], nb_id: str, job_id: str) -> dict:
    for _ in range(80):
        resp = await client.get(f"/api/v1/notebooks/{nb_id}/jobs/{job_id}", headers=headers)
        data = resp.json()["data"]
        if data["status"] in ("completed", "failed"):
            return data
        await asyncio.sleep(0.05)
    raise TimeoutError(f"Job {job_id} timed out")


def _make_branded_pptx_template(path: Path) -> Path:
    """Create a realistic 16:9 enterprise/academic .pptx master with master bg, logo, and a sample slide."""
    prs = Presentation()
    prs.slide_width = Inches(13.333)
    prs.slide_height = Inches(7.5)

    master = prs.slide_masters[0]
    bg_fill = master.background.fill
    bg_fill.solid()
    bg_fill.fore_color.rgb = RGBColor(246, 249, 255)

    # Bake a dummy sample slide that compiler MUST strip cleanly
    dummy = prs.slides.add_slide(prs.slide_layouts[0])
    if dummy.shapes.title:
        dummy.shapes.title.text = "TEMPLATE SAMPLE SLIDE SHOULD BE REMOVED"

    # Master decorative header logo box: MasterShapes lacks add_textbox(), so clone a valid <p:sp> onto the master
    tmp_logo = dummy.shapes.add_textbox(Inches(10.8), Inches(0.18), Inches(2.1), Inches(0.38))
    tmp_logo.text_frame.text = "ACME LAB MASTER"
    logo_el = copy.deepcopy(tmp_logo._element)
    nv_pr = logo_el.find(".//{http://schemas.openxmlformats.org/presentationml/2006/main}cNvPr")
    if nv_pr is not None:
        nv_pr.set("id", "9901")
        nv_pr.set("name", "AcmeLabMasterLogo")
    master.shapes._spTree.append(logo_el)
    tmp_logo._element.getparent().remove(tmp_logo._element)

    prs.save(str(path))
    return path


def _sample_full_deck() -> dict[str, Any]:
    cit = [
        {
            "index": 1,
            "anchor_code": "S1-P1-B1",
            "document_id": "doc_1",
            "document_name": "架构方案.pdf",
            "page_no": 1,
        }
    ]
    return {
        "schema_version": 1,
        "title": "自定义母版验收汇报",
        "subtitle": "保留母版背景与版式装饰验证",
        "theme_preset": "clean-editorial",
        "aspect_ratio": "16:9",
        "source_ids": ["doc_1"],
        "slides": [
            {
                "slide_index": 1,
                "layout": "cover",
                "title": "自定义母版验收汇报",
                "subtitle": "Phase 3A 企业学术母版编译测试",
                "bullets": [],
                "columns": None,
                "table": None,
                "speaker_notes": "封面演讲者备注",
                "citations": cit,
            },
            {
                "slide_index": 2,
                "layout": "agenda",
                "title": "议程安排",
                "subtitle": "",
                "bullets": ["高可用指标总览", "成本结构对比", "落地路线图"],
                "columns": None,
                "table": None,
                "speaker_notes": "目录页备注",
                "citations": cit,
            },
            {
                "slide_index": 3,
                "layout": "bullets",
                "title": "核心结论",
                "subtitle": "严格基于勾选文档",
                "bullets": ["全年 SLA >= 99.95% [1]", "RTO 控制在 30 秒以内 [1]"],
                "columns": None,
                "table": None,
                "speaker_notes": "要点页备注",
                "citations": cit,
            },
            {
                "slide_index": 4,
                "layout": "two_column",
                "title": "方案对比",
                "subtitle": "",
                "bullets": [],
                "columns": [
                    {"heading": "同城双活", "points": ["成本低", "切流快"]},
                    {"heading": "异地多活", "points": ["城市级容灾", "延迟略高"]},
                ],
                "table": None,
                "speaker_notes": "双栏页备注",
                "citations": cit,
            },
            {
                "slide_index": 5,
                "layout": "table",
                "title": "关键指标表",
                "subtitle": "",
                "bullets": [],
                "columns": None,
                "table": {
                    "headers": ["指标", "目标值"],
                    "rows": [["SLA", "99.95%"], ["预算", "12000 USD/月"]],
                },
                "speaker_notes": "表格页备注",
                "citations": cit,
            },
            {
                "slide_index": 6,
                "layout": "kpi_cards",
                "title": "核心 KPI 卡片",
                "subtitle": "",
                "bullets": [],
                "columns": None,
                "table": None,
                "kpi_cards": [
                    {"label": "可用性 SLA", "value": "99.95%", "detail": "双活集群保障"},
                    {"label": "恢复时效 RTO", "value": "<=30s", "detail": "自动故障转移"},
                ],
                "speaker_notes": "KPI 备注",
                "citations": cit,
            },
            {
                "slide_index": 7,
                "layout": "summary",
                "title": "总结与下一步",
                "subtitle": "全部数据绑定可核验原文锚点",
                "bullets": ["优先推进同城双活落地", "按月追踪成本与容灾演练"],
                "columns": None,
                "table": None,
                "speaker_notes": "总结页备注",
                "citations": cit,
            },
        ],
    }


class TestGraphViewAPI:
    @pytest.mark.asyncio
    async def test_graph_aggregates_all_node_and_edge_types_filters_and_resolves_created_note(
        self,
        test_app,
        api_client: AsyncClient,
        auth_headers: dict[str, str],
        tmp_path: Path,
    ):
        await api_client.put(
            "/api/v1/providers/deepseek/secret",
            headers=auth_headers,
            json={"api_key": "sk-graph-test-1234"},
        )
        r_nb = await api_client.post(
            "/api/v1/notebooks",
            headers=auth_headers,
            json={"title": "图谱验收本"},
        )
        nb_id = r_nb.json()["data"]["id"]

        # 1. Import 1 source PDF
        pdf_path = make_sample_pdf(tmp_path / "架构白皮书.pdf")
        r_imp = await api_client.post(
            f"/api/v1/notebooks/{nb_id}/sources/import",
            headers=auth_headers,
            json={"file_paths": [str(pdf_path)], "target_dir": "sources"},
        )
        job = await _wait_job(api_client, auth_headers, nb_id, r_imp.json()["data"]["job_id"])
        assert job["status"] == "completed"
        src_id = r_imp.json()["data"]["imported"][0]["document_id"]

        # 2. Create 2 notes: note_a links to note_b AND an unresolved wikilink [[未来架构演进|演进计划]]
        r_nb_b = await api_client.post(
            f"/api/v1/notebooks/{nb_id}/notes",
            headers=auth_headers,
            json={"rel_path": "notes/容灾基线.md", "content": "# 容灾基线\n\n核心 RTO <= 30s。\n"},
        )
        note_b_id = r_nb_b.json()["data"]["document_id"]

        r_nb_a = await api_client.post(
            f"/api/v1/notebooks/{nb_id}/notes",
            headers=auth_headers,
            json={
                "rel_path": "notes/总览笔记.md",
                "content": "# 总览\n\n详见 [[容灾基线]] 与 [[未来架构演进|演进计划]]。\n",
            },
        )
        note_a_id = r_nb_a.json()["data"]["document_id"]

        # 3. Create a grounded chat message and save-as-note -> produces `note_citation` edge
        r_sess = await api_client.post(
            f"/api/v1/notebooks/{nb_id}/sessions",
            headers=auth_headers,
            json={"title": "图谱引用会话"},
        )
        sess_id = r_sess.json()["data"]["id"]

        async def mock_stream(target: ResolvedModelTarget, messages: list[dict[str, str]]) -> AsyncIterator[StreamDelta]:
            yield StreamDelta(kind="token", text="网关目标 SLA 为 99.95% [S1-P1-B1]。")
            yield StreamDelta(kind="usage", prompt_tokens=100, completion_tokens=20)

        test_app.state.chat_stream_override = mock_stream
        r_chat = await api_client.post(
            f"/api/v1/notebooks/{nb_id}/sessions/{sess_id}/chat/stream",
            headers=auth_headers,
            json={"query": "SLA 是多少？", "source_ids": [src_id], "strict_verify": False},
        )
        assert r_chat.status_code == 200
        events = parse_sse_events(r_chat.text)
        msg_id = next(d["message_id"] for ev, d in events if ev == "done")

        r_saved = await api_client.post(
            f"/api/v1/notebooks/{nb_id}/messages/{msg_id}/save-as-note",
            headers=auth_headers,
            json={"title": "SLA 摘录笔记"},
        )
        assert r_saved.status_code == 200
        cited_note_id = r_saved.json()["data"]["document_id"]

        # 4. Generate a Studio Deck artifact -> produces `studio_source` edge
        async def mock_deck_llm(task: str, target: ResolvedModelTarget, messages: list[dict[str, Any]]) -> str:
            return json.dumps(
                {
                    "title": "架构汇报PPT",
                    "subtitle": "来源溯源测试",
                    "slides": [
                        {
                            "slide_index": 1,
                            "layout": "cover",
                            "title": "架构汇报PPT",
                            "subtitle": "副标题",
                            "bullets": [],
                            "speaker_notes": "封面备注",
                            "citations": ["S1-P1-B1"],
                        }
                    ],
                },
                ensure_ascii=False,
            )

        test_app.state.studio_llm_override = mock_deck_llm
        r_deck = await api_client.post(
            f"/api/v1/notebooks/{nb_id}/studio/decks/generate/stream",
            headers=auth_headers,
            json={"title": "架构汇报PPT", "audience": "评审组", "slide_count": 3, "source_ids": [src_id]},
        )
        assert r_deck.status_code == 200
        deck_events = parse_sse_events(r_deck.text)
        art_id = next(d["artifact_id"] for ev, d in deck_events if ev == "done")

        # 5. Query full /graph
        r_graph = await api_client.get(f"/api/v1/notebooks/{nb_id}/graph", headers=auth_headers)
        assert r_graph.status_code == 200
        g = r_graph.json()["data"]
        nodes_by_id = {n["id"]: n for n in g["nodes"]}
        edge_tuples = {(e["source"], e["target"], e["kind"]) for e in g["edges"]}

        assert note_a_id in nodes_by_id and nodes_by_id[note_a_id]["kind"] == "note"
        assert note_b_id in nodes_by_id and nodes_by_id[note_b_id]["kind"] == "note"
        assert cited_note_id in nodes_by_id and nodes_by_id[cited_note_id]["kind"] == "note"
        assert src_id in nodes_by_id and nodes_by_id[src_id]["kind"] == "source"
        assert art_id in nodes_by_id and nodes_by_id[art_id]["kind"] == "studio"
        assert "unresolved:未来架构演进" in nodes_by_id
        assert nodes_by_id["unresolved:未来架构演进"]["exists"] is False

        assert (note_a_id, note_b_id, "wikilink") in edge_tuples
        assert (note_a_id, "unresolved:未来架构演进", "wikilink") in edge_tuples
        assert (art_id, src_id, "studio_source") in edge_tuples
        assert (cited_note_id, src_id, "note_citation") in edge_tuples

        assert nodes_by_id[note_a_id]["out_degree"] == 2
        assert nodes_by_id[src_id]["in_degree"] >= 2
        assert g["summary"]["unresolved_count"] == 1
        assert g["summary"]["studio_count"] == 1

        # 6. Verify query parameter filters
        r_filtered = await api_client.get(
            f"/api/v1/notebooks/{nb_id}/graph?include_sources=false&include_studio=false&include_unresolved=false",
            headers=auth_headers,
        )
        fg = r_filtered.json()["data"]
        assert all(n["kind"] == "note" for n in fg["nodes"])
        assert fg["summary"]["source_count"] == 0
        assert fg["summary"]["studio_count"] == 0
        assert fg["summary"]["unresolved_count"] == 0
        assert len(fg["edges"]) == 1  # only note_a -> note_b

        # 7. Create the unresolved note -> unresolved node becomes a real `note` node
        r_created = await api_client.post(
            f"/api/v1/notebooks/{nb_id}/notes",
            headers=auth_headers,
            json={"rel_path": "notes/未来架构演进.md", "content": "# 未来架构演进\n"},
        )
        new_note_id = r_created.json()["data"]["document_id"]
        r_graph2 = await api_client.get(f"/api/v1/notebooks/{nb_id}/graph", headers=auth_headers)
        g2 = r_graph2.json()["data"]
        assert g2["summary"]["unresolved_count"] == 0
        nodes2 = {n["id"]: n for n in g2["nodes"]}
        assert new_note_id in nodes2 and nodes2[new_note_id]["exists"] is True
        assert any(
            e["source"] == note_a_id and e["target"] == new_note_id and e["kind"] == "wikilink"
            for e in g2["edges"]
        )


class TestCustomPptxTemplates:
    def test_compile_deck_with_custom_template_preserves_master_background_and_all_7_layouts(
        self,
        tmp_path: Path,
    ):
        tpl_path = _make_branded_pptx_template(tmp_path / "academic_master.pptx")
        out_path = tmp_path / "compiled_with_master.pptx"
        deck = _sample_full_deck()

        compile_deck_to_pptx(deck, out_path, template_path=tpl_path)
        assert out_path.exists()

        prs = Presentation(str(out_path))
        # Exact 7 slides (sample slide inside template was stripped!)
        assert len(prs.slides) == 7

        # Master logo and background remain preserved
        master_texts = "\n".join(
            sh.text_frame.text for sh in prs.slide_masters[0].shapes if sh.has_text_frame
        )
        assert "ACME LAB MASTER" in master_texts

        all_slide_texts: list[str] = []
        all_notes: list[str] = []
        has_table = False
        for slide in prs.slides:
            # Individual slides MUST inherit master background (no forced solid canvas_bg overwrite)
            assert slide.follow_master_background is True
            assert slide.background.fill.type in (None, MSO_FILL.BACKGROUND)
            assert slide.background.fill.type != MSO_FILL.SOLID
            for sh in slide.shapes:
                if sh.has_text_frame:
                    all_slide_texts.append(sh.text_frame.text)
                if sh.has_table:
                    has_table = True
                    for row in sh.table.rows:
                        all_slide_texts.extend(cell.text for cell in row.cells)
            all_notes.append(slide.notes_slide.notes_text_frame.text)

        joined = "\n".join(all_slide_texts)
        assert "TEMPLATE SAMPLE SLIDE SHOULD BE REMOVED" not in joined
        assert "自定义母版验收汇报" in joined
        assert "99.95%" in joined
        assert "同城双活" in joined
        assert "12000 USD/月" in joined
        assert has_table is True
        assert "封面演讲者备注" in "\n".join(all_notes)
        assert "总结页备注" in "\n".join(all_notes)

    @pytest.mark.asyncio
    async def test_template_upload_import_validation_path_jail_export_and_delete(
        self,
        test_app,
        api_client: AsyncClient,
        auth_headers: dict[str, str],
        tmp_path: Path,
    ):
        await api_client.put(
            "/api/v1/providers/deepseek/secret",
            headers=auth_headers,
            json={"api_key": "sk-tpl-test-9999"},
        )
        r_nb = await api_client.post(
            "/api/v1/notebooks",
            headers=auth_headers,
            json={"title": "母版测试本"},
        )
        nb_id = r_nb.json()["data"]["id"]

        # Reject non-.pptx extension & corrupt .pptx
        r_bad_ext = await api_client.post(
            f"/api/v1/notebooks/{nb_id}/studio/templates/upload",
            headers=auth_headers,
            files={"file": ("legacy.ppt", b"fake", "application/vnd.ms-powerpoint")},
        )
        assert r_bad_ext.status_code == 400
        assert r_bad_ext.json()["error"]["code"] == "UNSUPPORTED_FILE_FORMAT"

        r_corrupt = await api_client.post(
            f"/api/v1/notebooks/{nb_id}/studio/templates/upload",
            headers=auth_headers,
            files={"file": ("broken.pptx", b"not-a-zip", "application/octet-stream")},
        )
        assert r_corrupt.status_code == 422
        assert r_corrupt.json()["error"]["code"] == "FILE_PARSE_FAILED"

        # Upload valid .pptx master
        tpl_file = _make_branded_pptx_template(tmp_path / "企业标准母版.pptx")
        r_up = await api_client.post(
            f"/api/v1/notebooks/{nb_id}/studio/templates/upload",
            headers=auth_headers,
            files={"file": ("企业标准母版.pptx", tpl_file.read_bytes(), "application/octet-stream")},
            data={"name": "企业标准母版"},
        )
        assert r_up.status_code == 200
        tpl_data = r_up.json()["data"]
        tpl_id = tpl_data["id"]
        assert tpl_data["rel_path"].startswith("studio/templates/")
        assert tpl_data["aspect_ratio"] == "16:9"
        assert tpl_data["is_widescreen"] is True
        assert tpl_data["layout_count"] >= 1

        # Local path import works too
        tpl_file2 = _make_branded_pptx_template(tmp_path / "学术答辩母版.pptx")
        r_imp_tpl = await api_client.post(
            f"/api/v1/notebooks/{nb_id}/studio/templates/import",
            headers=auth_headers,
            json={"file_path": str(tpl_file2), "name": "学术答辩母版"},
        )
        assert r_imp_tpl.status_code == 200
        tpl_id_2 = r_imp_tpl.json()["data"]["id"]

        # List returns both templates; ProjectTree hides studio/templates/
        r_list = await api_client.get(
            f"/api/v1/notebooks/{nb_id}/studio/templates", headers=auth_headers
        )
        assert len(r_list.json()["data"]["items"]) == 2
        r_tree = await api_client.get(f"/api/v1/notebooks/{nb_id}/tree", headers=auth_headers)
        studio_nodes = r_tree.json()["data"]["zones"]["studio"]
        assert not any(n["name"] == "templates" for n in studio_nodes)

        # Create a Deck artifact & test export with template_id + Path Jail rejection
        pdf_path = make_sample_pdf(tmp_path / "汇报来源.pdf")
        r_imp = await api_client.post(
            f"/api/v1/notebooks/{nb_id}/sources/import",
            headers=auth_headers,
            json={"file_paths": [str(pdf_path)]},
        )
        await _wait_job(api_client, auth_headers, nb_id, r_imp.json()["data"]["job_id"])
        src_id = r_imp.json()["data"]["imported"][0]["document_id"]

        async def mock_deck_llm(task: str, target: ResolvedModelTarget, messages: list[dict[str, Any]]) -> str:
            return json.dumps(_sample_full_deck(), ensure_ascii=False)

        test_app.state.studio_llm_override = mock_deck_llm
        r_deck = await api_client.post(
            f"/api/v1/notebooks/{nb_id}/studio/decks/generate/stream",
            headers=auth_headers,
            json={"title": "母版导出测试", "audience": "专家", "slide_count": 7, "source_ids": [src_id]},
        )
        art_id = next(d["artifact_id"] for ev, d in parse_sse_events(r_deck.text) if ev == "done")

        # Path Jail blocks external / traversal template_path
        r_jail = await api_client.post(
            f"/api/v1/notebooks/{nb_id}/studio/decks/{art_id}/export-pptx",
            headers=auth_headers,
            json={"template_path": str(tpl_file)},
        )
        assert r_jail.status_code == 400
        assert r_jail.json()["error"]["code"] == "PATH_TRAVERSAL_DENIED"

        r_jail2 = await api_client.post(
            f"/api/v1/notebooks/{nb_id}/studio/decks/{art_id}/export-pptx",
            headers=auth_headers,
            json={"template_path": "../outside.pptx"},
        )
        assert r_jail2.status_code == 400
        assert r_jail2.json()["error"]["code"] == "PATH_TRAVERSAL_DENIED"

        # Export with valid template_id succeeds and preserves master background
        r_exp = await api_client.post(
            f"/api/v1/notebooks/{nb_id}/studio/decks/{art_id}/export-pptx",
            headers=auth_headers,
            json={"template_id": tpl_id},
        )
        assert r_exp.status_code == 200
        exp_data = r_exp.json()["data"]
        assert exp_data["template_id"] == tpl_id
        assert exp_data["template_name"] == "企业标准母版"
        exported_prs = Presentation(exp_data["abs_path"])
        assert len(exported_prs.slides) == 7
        assert all(s.follow_master_background for s in exported_prs.slides)

        # Delete second template
        r_del = await api_client.delete(
            f"/api/v1/notebooks/{nb_id}/studio/templates/{tpl_id_2}?permanent=true",
            headers=auth_headers,
        )
        assert r_del.status_code == 200
        assert r_del.json()["data"]["deleted"] is True
        r_list2 = await api_client.get(
            f"/api/v1/notebooks/{nb_id}/studio/templates", headers=auth_headers
        )
        assert len(r_list2.json()["data"]["items"]) == 1


class TestCloudEmbeddingsAndHybridRRF:
    def test_vector_pack_cosine_and_rrf_pure_stdlib(self):
        v1 = [1.0, 0.0, 0.5, -0.25]
        blob = pack_vector(v1)
        unpacked = unpack_vector(blob, len(v1))
        assert len(unpacked) == 4
        assert pytest.approx(cosine_similarity(v1, unpacked), abs=1e-5) == 1.0
        assert cosine_similarity([1.0, 0.0], [0.0, 1.0]) == 0.0

        fts_list = [
            {"id": "u_a", "document_id": "d1", "unit_index": 0},
            {"id": "u_b", "document_id": "d1", "unit_index": 1},
        ]
        vec_list = [
            {"id": "u_b", "document_id": "d1", "unit_index": 1},
            {"id": "u_c", "document_id": "d1", "unit_index": 2},
        ]
        fused = rrf_fuse([("fts", fts_list), ("vector", vec_list)], k=60, top_k=5)
        assert fused[0]["id"] == "u_b"
        assert set(fused[0]["retrieval_channels"]) == {"fts", "vector"}

    @pytest.mark.asyncio
    async def test_unconfigured_embedding_slot_zero_calls_zero_errors_and_sync_400(
        self,
        test_app,
        api_client: AsyncClient,
        auth_headers: dict[str, str],
    ):
        r_nb = await api_client.post(
            "/api/v1/notebooks",
            headers=auth_headers,
            json={"title": "零向量回退本"},
        )
        nb_id = r_nb.json()["data"]["id"]
        await api_client.post(
            f"/api/v1/notebooks/{nb_id}/notes",
            headers=auth_headers,
            json={"rel_path": "notes/基线.md", "content": "# 基线\n\n全文检索核心指标 99.95%。\n"},
        )

        # Tree and detail report embedding_status.enabled == False
        r_tree = await api_client.get(f"/api/v1/notebooks/{nb_id}/tree", headers=auth_headers)
        assert r_tree.json()["data"]["embedding_status"]["enabled"] is False
        r_detail = await api_client.get(f"/api/v1/notebooks/{nb_id}", headers=auth_headers)
        assert r_detail.json()["data"]["embedding_status"]["enabled"] is False

        # Manual sync returns 400 PROVIDER_NOT_CONFIGURED
        r_sync = await api_client.post(
            f"/api/v1/notebooks/{nb_id}/embeddings/sync",
            headers=auth_headers,
            json={},
        )
        assert r_sync.status_code == 400
        assert r_sync.json()["error"]["code"] == "PROVIDER_NOT_CONFIGURED"

        # Hybrid search makes 0 embedding calls when slot is unset
        called = False

        async def fail_if_called(target, texts):
            nonlocal called
            called = True
            raise AssertionError("Should never call embeddings when slot is unconfigured")

        container = test_app.state.container
        _, _, db = container.workspace.get_notebook_db(nb_id)
        doc_ids = [d["id"] for d in db.list_documents()]
        res = await hybrid_search_scoped_units(
            db=db,
            query="99.95%",
            scoped_source_ids=doc_ids,
            gateway=container.gateway,
            embed_override=fail_if_called,
        )
        assert called is False
        assert res.used_vector is False
        assert len(res.units) >= 1

    @pytest.mark.asyncio
    async def test_embedding_sync_rrf_scope_isolation_and_upstream_fallback(
        self,
        test_app,
        api_client: AsyncClient,
        auth_headers: dict[str, str],
    ):
        # Configure chat + embedding slots
        await api_client.put(
            "/api/v1/providers/openai/secret",
            headers=auth_headers,
            json={"api_key": "sk-embed-test-7777"},
        )
        await api_client.put(
            "/api/v1/settings",
            headers=auth_headers,
            json={
                "grounding_defaults": {"zero_loss_token_limit": 20},
                "model_slots": {
                    "chat": {"provider_id": "openai", "model": "gpt-5-mini"},
                    "embedding": {"provider_id": "openai", "model": "text-embedding-3-small"},
                },
            },
        )

        r_nb = await api_client.post(
            "/api/v1/notebooks",
            headers=auth_headers,
            json={"title": "混合语义召回本"},
        )
        nb_id = r_nb.json()["data"]["id"]

        # Create 2 notes: doc_scoped has Chinese semantic topic; doc_secret is UNSCOPED
        r_n1 = await api_client.post(
            f"/api/v1/notebooks/{nb_id}/notes",
            headers=auth_headers,
            json={
                "rel_path": "notes/灾备演练.md",
                "content": "# 异地灾备演练\n\n当主机房断电时，系统自动把流量牵引到备用集群以保障连续性。\n" * 6,
            },
        )
        doc_scoped = r_n1.json()["data"]["document_id"]

        r_n2 = await api_client.post(
            f"/api/v1/notebooks/{nb_id}/notes",
            headers=auth_headers,
            json={
                "rel_path": "notes/绝密未勾选.md",
                "content": "# 绝密文档\n\nSECRET_DR_FAILOVER_TOKEN_42 仅限内部审计。\n" * 6,
            },
        )
        doc_unscoped = r_n2.json()["data"]["document_id"]

        # Deterministic semantic embedder: aligns "disaster failover" query with "异地灾备" AND "SECRET_DR_FAILOVER"
        async def deterministic_embed(target: ResolvedModelTarget, texts: list[str]) -> EmbeddingResult:
            vecs: list[list[float]] = []
            for t in texts:
                if any(k in t for k in ("灾备", "断电", "disaster", "failover", "SECRET_DR_FAILOVER")):
                    vecs.append([0.95, 0.2, 0.05, 0.0])
                else:
                    vecs.append([0.05, 0.95, 0.0, 0.0])
            return EmbeddingResult(vectors=vecs, dim=4, prompt_tokens=len(texts) * 16, model=target.model)

        test_app.state.embed_override = deterministic_embed

        # 1. Sync embeddings for the whole notebook (both scoped and unscoped docs)
        r_sync = await api_client.post(
            f"/api/v1/notebooks/{nb_id}/embeddings/sync",
            headers=auth_headers,
            json={},
        )
        assert r_sync.status_code == 200
        sync_data = r_sync.json()["data"]
        assert sync_data["enabled"] is True
        assert sync_data["newly_embedded"] >= 2
        assert sync_data["dim"] == 4
        assert sync_data["embedded_units"] == sync_data["total_units"]

        # Check tree exposes coverage == 1.0 and usage logs recorded task_type='embedding'
        r_tree = await api_client.get(f"/api/v1/notebooks/{nb_id}/tree", headers=auth_headers)
        emb_st = r_tree.json()["data"]["embedding_status"]
        assert emb_st["enabled"] is True
        assert emb_st["model_id"] == "text-embedding-3-small"
        assert emb_st["coverage"] == 1.0

        container = test_app.state.container
        _, _, db = container.workspace.get_notebook_db(nb_id)
        with db.connect() as conn:
            emb_log = conn.execute(
                "SELECT COUNT(*) AS cnt FROM token_usage_logs WHERE task_type = 'embedding'"
            ).fetchone()["cnt"]
        assert emb_log >= 1

        # 2. Pure semantic query ("disaster failover") strictly restricted to [doc_scoped]
        # Must recall doc_scoped via vector RRF and NEVER leak doc_unscoped!
        h_res = await hybrid_search_scoped_units(
            db=db,
            query="disaster failover continuity",
            scoped_source_ids=[doc_scoped],
            gateway=container.gateway,
            embed_override=deterministic_embed,
        )
        assert h_res.used_vector is True
        assert h_res.vector_count >= 1
        assert all(u["document_id"] == doc_scoped for u in h_res.units)
        assert not any(u["document_id"] == doc_unscoped for u in h_res.units)

        # Direct vector search scope guard check
        v_hits = vector_search_scoped_units(
            db,
            query_vector=[0.95, 0.2, 0.05, 0.0],
            scoped_source_ids=[doc_scoped],
            model_id="text-embedding-3-small",
        )
        assert v_hits and all(h["document_id"] == doc_scoped for h in v_hits)

        # 3. Chat stream in tree_hybrid mode reports retrieval_strategy == 'tree_fts_vector_rrf'
        r_sess = await api_client.post(
            f"/api/v1/notebooks/{nb_id}/sessions",
            headers=auth_headers,
            json={"title": "向量混合会话"},
        )
        sess_id = r_sess.json()["data"]["id"]

        async def mock_chat_stream(target: ResolvedModelTarget, messages: list[dict[str, str]]) -> AsyncIterator[StreamDelta]:
            # Ensure unscoped secret NEVER appears in prompt context
            joined_msgs = "\n".join(m["content"] for m in messages)
            assert "SECRET_DR_FAILOVER_TOKEN_42" not in joined_msgs
            assert "异地灾备演练" in joined_msgs
            yield StreamDelta(kind="token", text="主集群断电时系统将流量牵引至备用集群 [S1-L1-6]。")
            yield StreamDelta(kind="usage", prompt_tokens=120, completion_tokens=24)

        test_app.state.chat_stream_override = mock_chat_stream
        r_chat = await api_client.post(
            f"/api/v1/notebooks/{nb_id}/sessions/{sess_id}/chat/stream",
            headers=auth_headers,
            json={"query": "disaster failover continuity", "source_ids": [doc_scoped]},
        )
        assert r_chat.status_code == 200
        evts = parse_sse_events(r_chat.text)
        meta_evt = next(d for ev, d in evts if ev == "meta")
        assert meta_evt["grounding_mode"] == "tree_hybrid"
        assert meta_evt["retrieval_strategy"] == "tree_fts_vector_rrf"
        status_details = [d["detail"] for ev, d in evts if ev == "status"]
        assert any("RRF" in s for s in status_details)

        # 4. Upstream cloud embedding outage gracefully falls back to FTS5 without blocking Q&A
        async def broken_embed(target: ResolvedModelTarget, texts: list[str]):
            raise RuntimeError("503 upstream embedding timeout")

        fallback_res = await hybrid_search_scoped_units(
            db=db,
            query="异地灾备演练",
            scoped_source_ids=[doc_scoped],
            gateway=container.gateway,
            embed_override=broken_embed,
        )
        assert fallback_res.used_vector is False
        assert fallback_res.fallback_reason is not None
        assert len(fallback_res.units) >= 1

        # 5. Gateway embed_texts & test_connectivity for embedding category model
        fake_client = MagicMock()
        fake_resp = MagicMock()
        fake_resp.data = [
            MagicMock(index=1, embedding=[0.1, 0.2]),
            MagicMock(index=0, embedding=[0.9, 0.8]),
        ]
        fake_resp.usage = MagicMock(prompt_tokens=12, total_tokens=12)
        fake_client.embeddings.create = AsyncMock(return_value=fake_resp)
        fake_client.close = AsyncMock()

        gw = container.gateway
        orig_create = gw.create_async_client
        gw.create_async_client = MagicMock(return_value=fake_client)
        try:
            target = gw.resolve_target(slot="embedding")
            emb_out = await gw.embed_texts(target=target, texts=["first", "second"])
            assert emb_out.dim == 2
            assert emb_out.vectors == [[0.9, 0.8], [0.1, 0.2]]
            assert emb_out.prompt_tokens == 12

            conn_res = await gw.test_connectivity(
                provider_id="openai",
                model="text-embedding-3-small",
            )
            assert conn_res["reachable"] is True
            assert conn_res["model"] == "text-embedding-3-small"
        finally:
            gw.create_async_client = orig_create
