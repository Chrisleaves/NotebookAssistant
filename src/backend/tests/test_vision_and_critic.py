"""Phase 2 tests: multimodal vision fallback + cache reuse, PageIndex tree navigator, and rag-critic loop."""

from __future__ import annotations

import asyncio
import json
from pathlib import Path
from typing import Any, AsyncIterator

import pymupdf
import pytest
from httpx import AsyncClient

from app.agent.critic_node import run_critic_verification
from app.providers.gateway import ResolvedModelTarget, StreamDelta
from app.retrieval.context_packer import ExposedUnit
from app.retrieval.tree_navigator import read_scoped_source_pages
from tests.conftest import make_sample_pdf, parse_sse_events


def _make_multichapter_pdf(path: Path) -> Path:
    """Create a 12-page multi-chapter PDF for PageIndex tree navigation testing."""
    doc = pymupdf.open()
    chapters = [
        (1, 4, "1. 系统总览", "本章节介绍本地优先架构与三栏工作台定位，采用 FastAPI 与 React。"),
        (5, 8, "2. 安全隔离设计", "所有密钥托管在 Windows Credential Manager，路径穿越返回 400 PATH_TRAVERSAL_DENIED。"),
        (9, 12, "3. 容灾与 SLA 指标", "核心网关全年 SLA >= 99.99%，跨可用区切换 RTO <= 15 秒，月度预算 28000 USD。"),
    ]
    toc = []
    for start, end, title, body in chapters:
        toc.append([1, title, start])
        for pno in range(start, end + 1):
            page = doc.new_page(width=595, height=842)
            page.insert_text((72, 90), f"{title} - 第 {pno} 页", fontsize=13)
            page.insert_text((72, 150), f"{body} (Page marker P{pno})", fontsize=11)
    doc.set_toc(toc)
    doc.save(str(path))
    doc.close()
    return path


async def _wait_job(client: AsyncClient, headers: dict[str, str], nb_id: str, job_id: str) -> dict:
    for _ in range(80):
        resp = await client.get(f"/api/v1/notebooks/{nb_id}/jobs/{job_id}", headers=headers)
        data = resp.json()["data"]
        if data["status"] in ("completed", "failed"):
            return data
        await asyncio.sleep(0.05)
    raise TimeoutError(f"Job {job_id} timed out")


class TestVisionFallbackAndReindex:
    @pytest.mark.asyncio
    async def test_vision_fallback_renders_png_caches_and_publishes_events(
        self,
        test_app,
        api_client: AsyncClient,
        auth_headers: dict[str, str],
        tmp_path: Path,
    ):
        r_nb = await api_client.post(
            "/api/v1/notebooks",
            headers=auth_headers,
            json={"title": "视觉兜底测试本"},
        )
        nb_id = r_nb.json()["data"]["id"]

        staging = tmp_path / "inputs"
        staging.mkdir()
        pdf_path = make_sample_pdf(staging / "scanned_arch.pdf", include_scanned_page=True)

        r_imp = await api_client.post(
            f"/api/v1/notebooks/{nb_id}/sources/import",
            headers=auth_headers,
            json={"file_paths": [str(pdf_path)], "target_dir": "sources"},
        )
        assert r_imp.status_code == 200
        job = await _wait_job(api_client, auth_headers, nb_id, r_imp.json()["data"]["job_id"])
        assert job["status"] == "completed"
        doc_id = r_imp.json()["data"]["imported"][0]["document_id"]

        # Lower confirmation threshold to 0 -> reindex with enable_vision=False must return 409
        await api_client.put(
            "/api/v1/settings",
            headers=auth_headers,
            json={"grounding_defaults": {"vision_confirm_page_threshold": 0, "vision_render_dpi": 120}},
        )
        r_guard = await api_client.post(
            f"/api/v1/notebooks/{nb_id}/sources/{doc_id}/reindex",
            headers=auth_headers,
            json={"enable_vision": False, "vision_pages": []},
        )
        assert r_guard.status_code == 409
        assert r_guard.json()["error"]["code"] == "VISION_CONFIRMATION_REQUIRED"
        assert r_guard.json()["error"]["details"]["scanned_pages"] == [3]

        # Enable vision without configuring vision provider key -> 400 PROVIDER_NOT_CONFIGURED
        r_no_key = await api_client.post(
            f"/api/v1/notebooks/{nb_id}/sources/{doc_id}/reindex",
            headers=auth_headers,
            json={"enable_vision": True, "vision_pages": [3]},
        )
        assert r_no_key.status_code == 400
        assert r_no_key.json()["error"]["code"] == "PROVIDER_NOT_CONFIGURED"

        # Configure OpenAI key & explicitly bind vision slot (no hardcoded gpt-4o default)
        await api_client.put(
            "/api/v1/providers/openai/secret",
            headers=auth_headers,
            json={"api_key": "sk-vision-test-9999"},
        )
        await api_client.put(
            "/api/v1/settings",
            headers=auth_headers,
            json={"model_slots": {"vision": {"provider_id": "openai", "model": "gpt-5-mini"}}},
        )

        # Subscribe to thread-safe JobEventBus to capture SSE events
        container = test_app.state.container
        queue = container.job_bus.subscribe(nb_id)

        api_call_counter = {"count": 0}

        async def mock_vision(target: ResolvedModelTarget, page_no: int, png_bytes: bytes):
            api_call_counter["count"] += 1
            assert target.model == "gpt-5-mini"
            assert page_no == 3
            assert png_bytes.startswith(b"\x89PNG\r\n\x1a\n")
            return (
                "## 扫描附录指标\n\n| 节点 | 延迟 |\n| --- | --- |\n| 边缘网关 | 12ms |\n\n图表显示峰值吞吐为 85000 QPS。",
                900,
                120,
            )

        test_app.state.vision_override = mock_vision

        try:
            r_v1 = await api_client.post(
                f"/api/v1/notebooks/{nb_id}/sources/{doc_id}/reindex",
                headers=auth_headers,
                json={"enable_vision": True, "vision_pages": []},
            )
            assert r_v1.status_code == 200
            v1_data = r_v1.json()["data"]
            assert v1_data["index_status"] == "ready"
            assert v1_data["scanned_pages"] == []
            assert v1_data["vision_processed_pages"] == [3]
            assert v1_data["vision_api_calls"] == 1
            assert v1_data["vision_cache_hits"] == 0
            assert api_call_counter["count"] == 1

            # Verify JobEventBus pushed index_progress and index_completed
            received_events: list[tuple[str, dict[str, Any]]] = []
            while not queue.empty():
                msg = queue.get_nowait()
                received_events.append((msg["event"], msg["data"]))
            ev_names = [e for e, _ in received_events]
            assert "index_progress" in ev_names
            assert "index_completed" in ev_names
            completed_ev = next(d for e, d in received_events if e == "index_completed")
            assert completed_ev["index_status"] == "ready"
            assert completed_ev["vision_processed_pages"] == [3]

            # Verify PNG saved in .notebook/cache/vision_pages/
            _, nb_root, db = container.workspace.get_notebook_db(nb_id)
            doc_rec = db.get_document(doc_id)
            assert doc_rec is not None
            png_file = nb_root / ".notebook" / "cache" / "vision_pages" / f"{doc_rec['sha256'][:12]}_p3.png"
            assert png_file.exists() and png_file.stat().st_size > 100

            # Verify vision_desc unit stored in source_units & searchable via FTS5
            units = db.list_units(doc_id)
            v_units = [u for u in units if u["unit_type"] == "vision_desc"]
            assert len(v_units) == 1
            assert v_units[0]["page_no"] == 3
            assert v_units[0]["bbox"] == [0.02, 0.02, 0.98, 0.98]
            assert "85000 QPS" in v_units[0]["content"]

            r_search = await api_client.get(
                "/api/v1/search/global",
                headers=auth_headers,
                params={"q": "85000 QPS"},
            )
            assert r_search.status_code == 200
            assert len(r_search.json()["data"]["items"]) >= 1

            # Verify vision_cache hit on 2nd reindex -> ZERO extra vision API calls!
            r_v2 = await api_client.post(
                f"/api/v1/notebooks/{nb_id}/sources/{doc_id}/reindex",
                headers=auth_headers,
                json={"enable_vision": True, "vision_pages": [3]},
            )
            assert r_v2.status_code == 200
            v2_data = r_v2.json()["data"]
            assert v2_data["vision_api_calls"] == 0
            assert v2_data["vision_cache_hits"] == 1
            assert api_call_counter["count"] == 1
        finally:
            container.job_bus.unsubscribe(nb_id, queue)


class TestTreeNavigatorAndStrictCritic:
    @pytest.mark.asyncio
    async def test_pageindex_tree_navigator_enforces_page_cap_and_scope_isolation(
        self,
        test_app,
        api_client: AsyncClient,
        auth_headers: dict[str, str],
        tmp_path: Path,
    ):
        await api_client.put(
            "/api/v1/providers/deepseek/secret",
            headers=auth_headers,
            json={"api_key": "sk-tree-test-1234"},
        )
        # Force tree_hybrid mode via tiny zero_loss_token_limit
        await api_client.put(
            "/api/v1/settings",
            headers=auth_headers,
            json={"grounding_defaults": {"zero_loss_token_limit": 80}},
        )

        r_nb = await api_client.post(
            "/api/v1/notebooks",
            headers=auth_headers,
            json={"title": "超大文档目录树检索本"},
        )
        nb_id = r_nb.json()["data"]["id"]

        staging = tmp_path / "tree_inputs"
        staging.mkdir()
        big_pdf = _make_multichapter_pdf(staging / "manual_12p.pdf")
        forbidden_pdf = make_sample_pdf(staging / "secret_forbidden.pdf")

        r_imp = await api_client.post(
            f"/api/v1/notebooks/{nb_id}/sources/import",
            headers=auth_headers,
            json={"file_paths": [str(big_pdf), str(forbidden_pdf)], "target_dir": "sources"},
        )
        job = await _wait_job(api_client, auth_headers, nb_id, r_imp.json()["data"]["job_id"])
        assert job["status"] == "completed"
        big_id = r_imp.json()["data"]["imported"][0]["document_id"]
        forbidden_id = r_imp.json()["data"]["imported"][1]["document_id"]

        # Direct unit test: read_scoped_source_pages caps to 8 pages and blocks unscoped doc
        _, _, db = test_app.state.container.workspace.get_notebook_db(nb_id)
        capped = read_scoped_source_pages(db, [big_id], big_id, 1, 12)
        assert max(u["page_no"] for u in capped) <= 8
        assert read_scoped_source_pages(db, [big_id], forbidden_id, 1, 2) == []

        # Inject PageIndex navigator override that picks chapter 3 (pages 9-11) AND attempts unscoped doc
        async def mock_tree_nav(query: str, trees_text: str, fts_preview: list[dict[str, Any]]):
            assert "3. 容灾与 SLA 指标" in trees_text
            assert forbidden_id not in trees_text
            return {
                "reasoning": "定位到第 3 章容灾与 SLA 指标",
                "reads": [
                    {"document_id": big_id, "page_start": 9, "page_end": 11, "reason": "读取第3章"},
                    {"document_id": forbidden_id, "page_start": 1, "page_end": 2, "reason": "尝试越界"},
                ],
                "search_queries": ["99.99%"],
                "done": True,
            }

        captured_prompt: list[str] = []

        async def mock_llm(
            target: ResolvedModelTarget, messages: list[dict[str, str]]
        ) -> AsyncIterator[StreamDelta]:
            captured_prompt.append(messages[-1]["content"])
            yield StreamDelta(kind="token", text="根据第 3 章，核心网关 SLA >= 99.99%，RTO <= 15 秒 [S1-P9-B2]。")
            yield StreamDelta(kind="usage", prompt_tokens=260, completion_tokens=30)

        test_app.state.tree_navigator_override = mock_tree_nav
        test_app.state.chat_stream_override = mock_llm

        r_sess = await api_client.post(
            f"/api/v1/notebooks/{nb_id}/sessions",
            headers=auth_headers,
            json={"title": "目录树精读测试"},
        )
        sess_id = r_sess.json()["data"]["id"]

        r_chat = await api_client.post(
            f"/api/v1/notebooks/{nb_id}/sessions/{sess_id}/chat/stream",
            headers=auth_headers,
            json={"query": "容灾 SLA 和 RTO 目标是多少？", "source_ids": [big_id]},
        )
        assert r_chat.status_code == 200
        events = parse_sse_events(r_chat.text)
        meta = next(p for e, p in events if e == "meta")
        assert meta["grounding_mode"] == "tree_hybrid"
        assert any(e == "status" and p["stage"] == "reading_tree" for e, p in events)

        cits = next(p["items"] for e, p in events if e == "citations")
        assert len(cits) == 1
        assert cits[0]["document_id"] == big_id
        assert cits[0]["page_no"] == 9
        assert cits[0]["anchor_code"] == "S1-P9"

        # Unscoped document never leaked into LLM context
        assert captured_prompt
        assert "secret_forbidden.pdf" not in captured_prompt[0]
        assert "12000 USD" not in captured_prompt[0]

    @pytest.mark.asyncio
    async def test_strict_critic_removes_unsupported_claims_and_persists_critic_report_json(
        self,
        test_app,
        api_client: AsyncClient,
        auth_headers: dict[str, str],
        tmp_path: Path,
    ):
        await api_client.put(
            "/api/v1/providers/deepseek/secret",
            headers=auth_headers,
            json={"api_key": "sk-critic-test-1234"},
        )
        r_nb = await api_client.post(
            "/api/v1/notebooks",
            headers=auth_headers,
            json={"title": "严苛核查测试本"},
        )
        nb_id = r_nb.json()["data"]["id"]

        staging = tmp_path / "critic_inputs"
        staging.mkdir()
        pdf_path = make_sample_pdf(staging / "sla_spec.pdf")
        r_imp = await api_client.post(
            f"/api/v1/notebooks/{nb_id}/sources/import",
            headers=auth_headers,
            json={"file_paths": [str(pdf_path)], "target_dir": "sources"},
        )
        await _wait_job(api_client, auth_headers, nb_id, r_imp.json()["data"]["job_id"])
        doc_id = r_imp.json()["data"]["imported"][0]["document_id"]

        r_sess = await api_client.post(
            f"/api/v1/notebooks/{nb_id}/sessions",
            headers=auth_headers,
            json={"title": "Critic 会话"},
        )
        sess_id = r_sess.json()["data"]["id"]

        async def mock_hallucinating_llm(
            target: ResolvedModelTarget, messages: list[dict[str, str]]
        ) -> AsyncIterator[StreamDelta]:
            yield StreamDelta(
                kind="token",
                text="核心网关全年 SLA >= 99.95% [S1-P1-B1]。另外系统单节点峰值吞吐可达 500000 QPS。",
            )
            yield StreamDelta(kind="usage", prompt_tokens=300, completion_tokens=40)

        async def mock_critic(query: str, canonical_draft: str, exposed: dict[str, ExposedUnit]):
            assert "[S1-P1]" in canonical_draft
            return {
                "claims": [
                    {
                        "claim": "核心网关全年 SLA >= 99.95%",
                        "verdict": "SUPPORTED",
                        "evidence_anchors": ["S1-P1"],
                        "reason": "原文第 1 页明确声明 SLA >= 99.95%",
                    },
                    {
                        "claim": "系统单节点峰值吞吐可达 500000 QPS",
                        "verdict": "UNSUPPORTED",
                        "evidence_anchors": [],
                        "reason": "来源文档中未出现 500000 QPS",
                    },
                ],
                "revised_answer": "核心网关全年 SLA >= 99.95% [S1-P1]。",
            }

        test_app.state.chat_stream_override = mock_hallucinating_llm
        test_app.state.critic_override = mock_critic

        r_chat = await api_client.post(
            f"/api/v1/notebooks/{nb_id}/sessions/{sess_id}/chat/stream",
            headers=auth_headers,
            json={
                "query": "总结网关核心指标",
                "source_ids": [doc_id],
                "strict_verify": True,
            },
        )
        assert r_chat.status_code == 200
        events = parse_sse_events(r_chat.text)
        ev_names = [e for e, _ in events]
        assert "critic" in ev_names
        assert any(e == "status" and p["stage"] == "critic_checking" for e, p in events)

        streamed_text = "".join(p["delta"] for e, p in events if e == "token")
        assert "99.95%" in streamed_text
        assert "[1]" in streamed_text
        assert "500000 QPS" not in streamed_text

        critic_payload = next(p for e, p in events if e == "critic")
        assert critic_payload["passed"] is False
        assert critic_payload["grounding_score"] == 0.5
        assert critic_payload["revised"] is True
        assert any("500000 QPS" in c for c in critic_payload["removed_claims"])

        # Verify persistence into chat_messages.critic_report_json
        r_msgs = await api_client.get(
            f"/api/v1/notebooks/{nb_id}/sessions/{sess_id}/messages",
            headers=auth_headers,
        )
        assistant_msg = r_msgs.json()["data"]["items"][-1]
        assert "500000 QPS" not in assistant_msg["content"]
        assert assistant_msg["critic_report"] == critic_payload

        _, _, db = test_app.state.container.workspace.get_notebook_db(nb_id)
        with db.connect() as conn:
            row = conn.execute(
                "SELECT critic_report_json FROM chat_messages WHERE id = ?",
                (assistant_msg["id"],),
            ).fetchone()
        assert row is not None and row["critic_report_json"] is not None
        assert json.loads(row["critic_report_json"]) == critic_payload

    @pytest.mark.asyncio
    async def test_local_critic_fallback_catches_ungrounded_numbers(self):
        exposed = {
            "S1-P1-B1": ExposedUnit(
                scoped_anchor="S1-P1-B1",
                unit_id="u_1",
                document_id="doc_1",
                document_name="spec.pdf",
                file_ext=".pdf",
                page_no=1,
                heading_path="1. SLA",
                bbox=[0.1, 0.1, 0.8, 0.2],
                content="核心网关集群全年 SLA >= 99.95%，RTO <= 30 秒。",
            )
        }
        citations = [
            {
                "index": 1,
                "anchor_code": "S1-P1-B1",
                "unit_id": "u_1",
                "document_id": "doc_1",
                "document_name": "spec.pdf",
                "file_ext": ".pdf",
                "page_no": 1,
                "heading_path": "1. SLA",
                "bbox": [0.1, 0.1, 0.8, 0.2],
                "excerpt": "核心网关集群全年 SLA >= 99.95%，RTO <= 30 秒。",
            }
        ]
        res = await run_critic_verification(
            query="总结指标",
            draft_text="系统全年 SLA >= 99.95% [1]。系统支持 999999 并发连接。",
            citations=citations,
            exposed_anchors=exposed,
            use_llm=False,
        )
        assert res.report["revised"] is True
        assert res.report["grounding_score"] == 0.5
        assert "999999" not in res.final_content
        assert "99.95%" in res.final_content

    @pytest.mark.asyncio
    async def test_upgraded_prompts_and_local_critic_preserves_rule_based_examples(self):
        from app.agent.critic_node import CRITIC_SYSTEM_PROMPT, run_critic_verification
        from app.agent.grounded_agent import GROUNDED_SYSTEM_PROMPT
        from app.retrieval.context_packer import ExposedUnit
        from app.studio.cards_pipeline import CARDS_SYSTEM_PROMPT, MINDMAP_SYSTEM_PROMPT
        from app.studio.deck_pipeline import DECK_SYSTEM_PROMPT
        from app.studio.report_pipeline import REPORT_SECTION_SYSTEM_PROMPT

        # Verify all 5 upgraded prompt suites enforce anti-parroting + grounded rules
        assert "拒绝机械复读" in GROUNDED_SYSTEM_PROMPT
        assert "示例推演（基于上述原文规则）" in GROUNDED_SYSTEM_PROMPT
        assert "当前勾选的来源文件中未提及相关内容" in GROUNDED_SYSTEM_PROMPT
        assert "合理放行依规推演示例" in CRITIC_SYSTEM_PROMPT
        assert "跨页综合，禁止拼贴复读" in REPORT_SECTION_SYSTEM_PROMPT
        assert "标题即结论，提炼不搬运" in DECK_SYSTEM_PROMPT
        assert "concept 模式" in CARDS_SYSTEM_PROMPT
        assert "提炼归纳" in MINDMAP_SYSTEM_PROMPT

        exposed = {
            "S1-P1": ExposedUnit(
                scoped_anchor="S1-P1",
                unit_id="u_caesar",
                document_id="doc_crypto",
                document_name="crypto.pdf",
                file_ext=".pdf",
                page_no=1,
                heading_path="2.1 凯撒密码",
                bbox=[0.1, 0.1, 0.8, 0.2],
                content="凯撒密码加密公式为 c = (m + 3) mod 26，每个英文字母向后移 3 位。",
            )
        }
        citations = [
            {
                "index": 1,
                "anchor_code": "S1-P1",
                "unit_id": "u_caesar",
                "document_id": "doc_crypto",
                "document_name": "crypto.pdf",
                "file_ext": ".pdf",
                "page_no": 1,
                "heading_path": "2.1 凯撒密码",
                "bbox": [0.1, 0.1, 0.8, 0.2],
                "excerpt": "凯撒密码加密公式为 c = (m + 3) mod 26",
            }
        ]
        # 1) Grounded rule + explicitly labeled new example -> preserved without false strip
        res_ok = await run_critic_verification(
            query="按公式举一个新例子",
            draft_text=(
                "凯撒密码按公式 c = (m + 3) mod 26 将字母向后移 3 位 [1]。\n"
                "示例推演（基于上述原文规则）：取明文 cat，各字母移位 3 位后得到密文 fdw。"
            ),
            citations=citations,
            exposed_anchors=exposed,
            use_llm=False,
        )
        assert res_ok.report["revised"] is False
        assert res_ok.report["grounding_score"] == 1.0
        assert "fdw" in res_ok.final_content

        # 2) Ungrounded fabricated factual claim without example marker -> still caught & stripped
        res_bad = await run_critic_verification(
            query="按公式举一个新例子",
            draft_text=(
                "凯撒密码按公式 c = (m + 3) mod 26 将字母向后移 3 位 [1]。\n"
                "示例推演（基于上述原文规则）：取明文 cat 得到密文 fdw。\n"
                "该算法由图灵在 1988 年发明并支持 512 位密钥。"
            ),
            citations=citations,
            exposed_anchors=exposed,
            use_llm=False,
        )
        assert res_bad.report["revised"] is True
        assert "fdw" in res_bad.final_content
        assert "1988" not in res_bad.final_content
        assert "512" not in res_bad.final_content

    @pytest.mark.asyncio
    async def test_incremental_vision_batches_preserve_previous_vision_units(
        self,
        test_app,
        api_client: AsyncClient,
        auth_headers: dict[str, str],
        tmp_path: Path,
    ):
        r_nb = await api_client.post(
            "/api/v1/notebooks",
            headers=auth_headers,
            json={"title": "增量视觉分批验证本"},
        )
        nb_id = r_nb.json()["data"]["id"]

        # Build a 3-page PDF: page 1 has normal text, pages 2 & 3 are image-only scanned pages
        import io
        from PIL import Image

        pdf_path = tmp_path / "two_scanned_pages.pdf"
        doc = pymupdf.open()
        p1 = doc.new_page(width=595, height=842)
        p1.insert_text((72, 90), "Normal cover text page 1 with enough tokens to skip vision.", fontsize=12)
        for idx in (2, 3):
            p = doc.new_page(width=595, height=842)
            img = Image.new("RGB", (600, 800), color=(240 - idx * 10, 240, 245))
            buf = io.BytesIO()
            img.save(buf, format="PNG")
            p.insert_image(pymupdf.Rect(30, 30, 560, 790), stream=buf.getvalue())
        doc.save(str(pdf_path))
        doc.close()

        r_imp = await api_client.post(
            f"/api/v1/notebooks/{nb_id}/sources/import",
            headers=auth_headers,
            json={"file_paths": [str(pdf_path)], "target_dir": "sources"},
        )
        await _wait_job(api_client, auth_headers, nb_id, r_imp.json()["data"]["job_id"])
        doc_id = r_imp.json()["data"]["imported"][0]["document_id"]

        await api_client.put(
            "/api/v1/providers/openai/secret",
            headers=auth_headers,
            json={"api_key": "sk-vision-batch-9999"},
        )
        await api_client.put(
            "/api/v1/settings",
            headers=auth_headers,
            json={"model_slots": {"vision": {"provider_id": "openai", "model": "gpt-5-mini"}}},
        )

        vision_calls: list[int] = []

        async def mock_vision(
            target: ResolvedModelTarget, page_no: int, image_bytes: bytes
        ) -> tuple[str, int, int]:
            assert image_bytes.startswith(b"\x89PNG\r\n\x1a\n")
            vision_calls.append(page_no)
            return f"【视觉转写 P.{page_no}】关键图表数据 {page_no * 100}%", 120, 40

        test_app.state.vision_override = mock_vision

        # Batch 1: only transcribe page 2
        r_b1 = await api_client.post(
            f"/api/v1/notebooks/{nb_id}/sources/{doc_id}/reindex",
            headers=auth_headers,
            json={"enable_vision": True, "vision_pages": [2]},
        )
        assert r_b1.status_code == 200
        d1 = r_b1.json()["data"]
        assert d1["vision_processed_pages"] == [2]
        assert d1["vision_api_calls"] == 1
        assert d1["scanned_pages"] == [3]

        # Batch 2: transcribe page 3 incrementally — must preserve page 2 vision_desc unit!
        r_b2 = await api_client.post(
            f"/api/v1/notebooks/{nb_id}/sources/{doc_id}/reindex",
            headers=auth_headers,
            json={"enable_vision": True, "vision_pages": [3]},
        )
        assert r_b2.status_code == 200
        d2 = r_b2.json()["data"]
        assert d2["vision_processed_pages"] == [3]
        assert d2["vision_api_calls"] == 1
        assert d2["scanned_pages"] == []

        r_prev = await api_client.get(
            f"/api/v1/notebooks/{nb_id}/sources/{doc_id}/preview",
            headers=auth_headers,
        )
        assert r_prev.status_code == 200
        vision_units = [u for u in r_prev.json()["data"]["units"] if u["unit_type"] == "vision_desc"]
        assert sorted(u["page_no"] for u in vision_units) == [2, 3]
        assert vision_calls == [2, 3]
