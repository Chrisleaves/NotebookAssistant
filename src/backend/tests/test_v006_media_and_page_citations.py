"""v0.0.6 regression & feature tests: PPTX image extraction + media API, page-level citations, no vision nag."""

from __future__ import annotations

import asyncio
import io
from pathlib import Path
from typing import Any

import httpx
import openai
import pymupdf
import pytest
from httpx import AsyncClient
from PIL import Image
from pptx import Presentation
from pptx.util import Inches

from app.agent.citation_verifier import StreamingCitationRewriter, verify_citations_text
from app.core.envelope import generate_id
from app.core.secrets import MemorySecretStore
from app.parsers.indexer import index_single_document
from app.parsers.pptx_parser import get_pptx_media_dir, parse_pptx
from app.providers.gateway import ProviderGateway, ResolvedModelTarget
from app.retrieval.context_packer import ExposedUnit, pack_scoped_context
from app.storage.registry import WorkspaceManager
from tests.conftest import make_sample_pdf


async def _wait_job(client: AsyncClient, headers: dict[str, str], nb_id: str, job_id: str) -> dict:
    for _ in range(80):
        resp = await client.get(f"/api/v1/notebooks/{nb_id}/jobs/{job_id}", headers=headers)
        data = resp.json()["data"]
        if data["status"] in ("completed", "failed"):
            return data
        await asyncio.sleep(0.05)
    raise TimeoutError(f"Job {job_id} timed out")


def _make_rich_media_pptx(path: Path) -> Path:
    """Create a 3-slide PPTX with direct PNG, TIFF conversion fallback, and nested GROUP shape picture."""
    prs = Presentation()
    blank = prs.slide_layouts[6]

    # Slide 1: Direct PNG image + title text box
    s1 = prs.slides.add_slide(blank)
    tb1 = s1.shapes.add_textbox(Inches(0.5), Inches(0.3), Inches(8), Inches(0.8))
    tb1.text_frame.text = "第1页 系统架构图"
    png_buf = io.BytesIO()
    Image.new("RGB", (240, 160), color=(40, 89, 115)).save(png_buf, format="PNG")
    png_buf.seek(0)
    s1.shapes.add_picture(png_buf, Inches(0.6), Inches(1.2), width=Inches(4))

    # Slide 2: Nested GROUP shape containing a JPEG picture + a TIFF picture converted to PNG + text
    s2 = prs.slides.add_slide(blank)
    grp = s2.shapes.add_group_shape()
    jpg_buf = io.BytesIO()
    Image.new("RGB", (300, 180), color=(184, 59, 51)).save(jpg_buf, format="JPEG")
    jpg_buf.seek(0)
    grp.shapes.add_picture(jpg_buf, Inches(0.5), Inches(0.8), width=Inches(3.2))
    gtb = grp.shapes.add_textbox(Inches(4.0), Inches(0.8), Inches(4.0), Inches(1.0))
    gtb.text_frame.text = "组合形状内文字：核心传感节点"

    tif_buf = io.BytesIO()
    Image.new("RGB", (200, 140), color=(36, 107, 85)).save(tif_buf, format="TIFF")
    tif_buf.seek(0)
    s2.shapes.add_picture(tif_buf, Inches(4.0), Inches(2.2), width=Inches(3.0))

    # Slide 3: Pure image slide with tiny 4x4 spacer (spacer should be skipped, main image kept)
    s3 = prs.slides.add_slide(blank)
    tiny_buf = io.BytesIO()
    Image.new("RGB", (4, 4), color=(0, 0, 0)).save(tiny_buf, format="PNG")
    tiny_buf.seek(0)
    s3.shapes.add_picture(tiny_buf, Inches(0.1), Inches(0.1), width=Inches(0.1))

    big_buf = io.BytesIO()
    Image.new("RGBA", (320, 200), color=(40, 89, 115, 220)).save(big_buf, format="PNG")
    big_buf.seek(0)
    s3.shapes.add_picture(big_buf, Inches(1.0), Inches(1.0), width=Inches(5.0))

    prs.save(str(path))
    return path


class TestPptxMediaExtractionAndEndpoint:
    def test_parse_pptx_extracts_group_and_tiff_images_and_skips_tiny_spacer(self, tmp_path: Path):
        pptx_path = _make_rich_media_pptx(tmp_path / "media_deck.pptx")
        out_dir = tmp_path / "media_out"

        parsed = parse_pptx(pptx_path, document_id="doc_media_1", media_output_dir=out_dir)

        assert parsed.page_count == 3
        # Nested group text was extracted too
        assert any("核心传感节点" in u.content for u in parsed.units if u.page_no == 2)
        # 1 on slide 1 + 2 on slide 2 (group jpg + tiff) + 1 on slide 3 (tiny 4x4 skipped) = 4 PNGs
        assert len(parsed.media_images) == 4
        pages = [m.page_no for m in parsed.media_images]
        assert pages == [1, 2, 2, 3]
        for m in parsed.media_images:
            img_file = out_dir / m.filename
            assert img_file.exists()
            assert img_file.read_bytes().startswith(b"\x89PNG\r\n\x1a\n")
            assert m.width >= 200 and m.height >= 140
        assert (out_dir / "manifest.json").exists()

    @pytest.mark.asyncio
    async def test_preview_returns_media_images_and_media_endpoint_enforces_auth_and_path_jail(
        self,
        test_app,
        api_client: AsyncClient,
        auth_headers: dict[str, str],
        tmp_path: Path,
    ):
        r_nb = await api_client.post(
            "/api/v1/notebooks",
            headers=auth_headers,
            json={"title": "PPT图片渲染测试本"},
        )
        nb_id = r_nb.json()["data"]["id"]

        staging = tmp_path / "pptx_in"
        staging.mkdir()
        pptx_path = _make_rich_media_pptx(staging / "iot_overview.pptx")

        r_imp = await api_client.post(
            f"/api/v1/notebooks/{nb_id}/sources/import",
            headers=auth_headers,
            json={"file_paths": [str(pptx_path)], "target_dir": "sources"},
        )
        assert r_imp.status_code == 200
        job = await _wait_job(api_client, auth_headers, nb_id, r_imp.json()["data"]["job_id"])
        assert job["status"] == "completed"
        doc_id = r_imp.json()["data"]["imported"][0]["document_id"]

        r_prev = await api_client.get(
            f"/api/v1/notebooks/{nb_id}/sources/{doc_id}/preview",
            headers=auth_headers,
        )
        assert r_prev.status_code == 200
        prev = r_prev.json()["data"]
        assert len(prev["media_images"]) == 4
        assert len(prev["toc_nodes"]) == 3

        first_img = prev["media_images"][0]
        assert first_img["page_no"] == 1
        assert first_img["filename"] == "slide_1_img_1.png"
        assert first_img["media_url"] == f"/api/v1/notebooks/{nb_id}/sources/{doc_id}/media/slide_1_img_1.png"

        # 1. Missing Bearer auth -> 401
        r_unauth = await api_client.get(first_img["media_url"])
        assert r_unauth.status_code == 401

        # 2. Valid Bearer auth -> 200 PNG bytes
        r_img = await api_client.get(first_img["media_url"], headers=auth_headers)
        assert r_img.status_code == 200
        assert r_img.headers["content-type"].startswith("image/png")
        assert r_img.content.startswith(b"\x89PNG\r\n\x1a\n")

        # 3. Path traversal -> 400 PATH_TRAVERSAL_DENIED
        r_trav = await api_client.get(
            f"/api/v1/notebooks/{nb_id}/sources/{doc_id}/media/..%2F..%2Findex.sqlite",
            headers=auth_headers,
        )
        assert r_trav.status_code == 400
        assert r_trav.json()["error"]["code"] == "PATH_TRAVERSAL_DENIED"

        # 4. Non-existent image -> 404
        r_404 = await api_client.get(
            f"/api/v1/notebooks/{nb_id}/sources/{doc_id}/media/slide_99_img_1.png",
            headers=auth_headers,
        )
        assert r_404.status_code == 404

        # 5. Deleting source node cleans up cached pptx_media directory
        _, nb_root, _ = test_app.state.container.workspace.get_notebook_db(nb_id)
        media_dir = get_pptx_media_dir(nb_root, doc_id)
        assert media_dir.exists()
        r_del = await api_client.request(
            "DELETE",
            f"/api/v1/notebooks/{nb_id}/nodes",
            headers=auth_headers,
            json={"rel_path": "sources/iot_overview.pptx", "permanent": True},
        )
        assert r_del.status_code == 200
        assert not media_dir.exists()


class TestPageLevelAggregationAndDeduplication:
    def test_context_packer_merges_multiblock_page_into_single_page_anchor(self, tmp_workspace: Path):
        store = MemorySecretStore()
        ws = WorkspaceManager(tmp_workspace, store)
        card, nb_root, db = ws.create_notebook(title="PageAnchorMergeTest")

        # Create a 2-page PDF where Page 1 has 5 distinct text blocks
        pdf_path = nb_root / "sources" / "multi_block.pdf"
        doc = pymupdf.open()
        p1 = doc.new_page(width=595, height=842)
        for idx in range(5):
            p1.insert_text((72, 80 + idx * 110), f"Page1 Block {idx + 1} Key Metric {idx * 10}%", fontsize=12)
        p2 = doc.new_page(width=595, height=842)
        p2.insert_text((72, 100), "Page2 Disaster Budget 15000 USD.", fontsize=12)
        doc.save(str(pdf_path))
        doc.close()

        rec = db.upsert_document_placeholder(
            doc_id=generate_id("doc"),
            rel_path="sources/multi_block.pdf",
            zone="sources",
            name="multi_block.pdf",
            file_ext=".pdf",
            sha256="mb1",
            size_bytes=pdf_path.stat().st_size,
            mtime_ns=pdf_path.stat().st_mtime_ns,
            selected_in_scope=1,
        )
        index_single_document(
            db=db,
            notebook_id=card["id"],
            notebook_root=nb_root,
            document_id=rec["id"],
            rel_path="sources/multi_block.pdf",
        )
        # Raw DB still keeps fine-grained units, while context_packer merges per page
        raw_units = db.list_units(rec["id"])
        assert len([u for u in raw_units if u["page_no"] == 1]) >= 2

        packed = pack_scoped_context(
            db=db,
            scoped_source_ids=[rec["id"]],
            query="重要结论",
        )
        assert sorted(packed.exposed_anchors.keys()) == ["S1-P1", "S1-P2"]
        assert "[S1-P1-B" not in packed.context_text
        assert "[S1-P1]" in packed.context_text
        assert "[S1-P2]" in packed.context_text
        assert "Page1 Block 1" in packed.exposed_anchors["S1-P1"].content
        assert "Page1 Block 5" in packed.exposed_anchors["S1-P1"].content

    def test_citation_rewriter_deduplicates_same_page_and_collapses_adjacent_repeats(self):
        exposed = {
            "S1-P45": ExposedUnit(
                scoped_anchor="S1-P45",
                unit_id="u_45",
                document_id="doc_crypto",
                document_name="1-Introduction.pdf",
                file_ext=".pdf",
                page_no=45,
                heading_path="对称加密",
                bbox=None,
                content="AES 分组长度为 128 位。",
            ),
            "S1-P46": ExposedUnit(
                scoped_anchor="S1-P46",
                unit_id="u_46",
                document_id="doc_crypto",
                document_name="1-Introduction.pdf",
                file_ext=".pdf",
                page_no=46,
                heading_path="工作模式",
                bbox=None,
                content="CBC 模式需要初始化向量 IV。",
            ),
        }

        raw = (
            "AES 分组长度为 128 位 [S1-P45][S1-P45] [S1-P45-B1][S1-P45-B2]，"
            "CBC 模式需要 IV [S1-P46][S1-P46]，"
            "非法页码 [S1-P99-B1] 会被剔除，"
            "后文可再次独立引用第 45 页 [S1-P45]。"
        )
        res = verify_citations_text(raw, exposed)
        assert res.cleaned_text == (
            "AES 分组长度为 128 位 [1]，"
            "CBC 模式需要 IV [2]，"
            "非法页码  会被剔除，"
            "后文可再次独立引用第 45 页 [1]。"
        )
        assert len(res.citations) == 2
        assert [(c["index"], c["page_no"], c["anchor_code"]) for c in res.citations] == [
            (1, 45, "S1-P45"),
            (2, 46, "S1-P46"),
        ]
        assert res.stripped_anchors == ["S1-P99-B1"]

        # Verify streaming split across bracket boundaries produces identical deduplicated output
        rewriter = StreamingCitationRewriter(exposed)
        streamed = "".join(rewriter.feed(ch) for ch in raw) + rewriter.flush()
        assert streamed == res.cleaned_text


class TestNoVisionNagAndMultimodalFallback:
    @pytest.mark.asyncio
    async def test_import_scanned_pdf_does_not_publish_vision_needed_event(
        self,
        test_app,
        api_client: AsyncClient,
        auth_headers: dict[str, str],
        tmp_path: Path,
    ):
        r_nb = await api_client.post(
            "/api/v1/notebooks",
            headers=auth_headers,
            json={"title": "无打扰扫描页测试本"},
        )
        nb_id = r_nb.json()["data"]["id"]

        container = test_app.state.container
        queue = container.job_bus.subscribe(nb_id)
        try:
            staging = tmp_path / "scan_in"
            staging.mkdir()
            pdf_path = make_sample_pdf(staging / "has_scan.pdf", include_scanned_page=True)
            r_imp = await api_client.post(
                f"/api/v1/notebooks/{nb_id}/sources/import",
                headers=auth_headers,
                json={"file_paths": [str(pdf_path)], "target_dir": "sources"},
            )
            assert r_imp.status_code == 200
            job = await _wait_job(api_client, auth_headers, nb_id, r_imp.json()["data"]["job_id"])
            assert job["status"] == "completed"

            events: list[str] = []
            while not queue.empty():
                events.append(queue.get_nowait()["event"])
            assert "index_completed" in events
            assert "vision_needed" not in events
        finally:
            container.job_bus.unsubscribe(nb_id, queue)

    @pytest.mark.asyncio
    async def test_gateway_stream_chat_gracefully_downgrades_multimodal_on_text_only_model(
        self, tmp_workspace: Path, monkeypatch
    ):
        store = MemorySecretStore()
        ws = WorkspaceManager(tmp_workspace, store)
        ws.set_provider_secret("openai", "sk-mm-fallback-1111")
        gw = ProviderGateway(ws)

        recorded_calls: list[Any] = []

        class _FakeDelta:
            content = "纯文本回退成功"
            reasoning_content = None

        class _FakeChoice:
            delta = _FakeDelta()

        class _FakeChunk:
            usage = None
            choices = [_FakeChoice()]

        async def _fake_stream():
            yield _FakeChunk()

        class _FakeCompletions:
            async def create(self, **kwargs):
                recorded_calls.append(kwargs["messages"])
                if len(recorded_calls) == 1:
                    req = httpx.Request("POST", "https://api.example.com/v1/chat/completions")
                    resp = httpx.Response(400, request=req)
                    raise openai.BadRequestError("image_url is not supported by this model", response=resp, body=None)
                return _fake_stream()

        class _FakeClient:
            class chat:
                completions = _FakeCompletions()

            async def close(self):
                pass

        monkeypatch.setattr(gw, "create_async_client", lambda **kwargs: _FakeClient())

        target = ResolvedModelTarget(
            provider_id="openai",
            provider_name="OpenAI",
            base_url="https://api.example.com/v1",
            model="gpt-5-mini",
            api_key="sk-mm-fallback-1111",
        )
        messages = [
            {"role": "system", "content": "system"},
            {
                "role": "user",
                "content": [
                    {"type": "text", "text": "请总结第 3 页内容"},
                    {"type": "image_url", "image_url": {"url": "data:image/jpeg;base64,AAAA"}},
                ],
            },
        ]
        tokens = [d.text async for d in gw.stream_chat(target=target, messages=messages) if d.kind == "token"]
        assert "".join(tokens) == "纯文本回退成功"
        assert len(recorded_calls) == 2
        assert isinstance(recorded_calls[1][1]["content"], str)
        assert "请总结第 3 页内容" in recorded_calls[1][1]["content"]
