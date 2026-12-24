"""Unit and API tests for high-fidelity PPTX rendering, SHA-256 caching, Range streaming, and color swatch filtering."""

from __future__ import annotations

import asyncio
from pathlib import Path

import pymupdf
import pytest
from httpx import AsyncClient
from pptx import Presentation
from pptx.util import Inches

from app.core.security import sha256_file
from app.parsers import pptx_renderer
from app.parsers.pptx_parser import parse_pptx
from app.parsers.pptx_renderer import (
    PptxRenderResult,
    ensure_pptx_rendered_pdf,
    get_cached_pptx_pdf,
    get_pptx_render_dir,
)


def _write_valid_pdf(path: Path, pages: int = 3) -> Path:
    path.parent.mkdir(parents=True, exist_ok=True)
    doc = pymupdf.open()
    for i in range(1, pages + 1):
        page = doc.new_page(width=960, height=540)
        page.insert_text((72, 120), f"Rendered Slide {i} - High Fidelity Preview", fontsize=18)
    doc.save(str(path))
    doc.close()
    return path


def _make_swatch_pptx(path: Path) -> Path:
    prs = Presentation()
    blank = prs.slide_layouts[6]
    s1 = prs.slides.add_slide(blank)
    tb = s1.shapes.add_textbox(Inches(0.5), Inches(0.5), Inches(8), Inches(3))
    tf = tb.text_frame
    tf.text = "物联网概述"
    for line in ("#3BABA6", "#2C71B6", "#fff", "品牌主色 #3BABA6 用于重点强调", "计算机系 孙宇"):
        p = tf.add_paragraph()
        p.text = line
    prs.save(str(path))
    return path


async def _wait_job(client: AsyncClient, headers: dict[str, str], nb_id: str, job_id: str) -> dict:
    for _ in range(80):
        resp = await client.get(f"/api/v1/notebooks/{nb_id}/jobs/{job_id}", headers=headers)
        data = resp.json()["data"]
        if data["status"] in ("completed", "failed"):
            return data
        await asyncio.sleep(0.05)
    raise TimeoutError(f"Job {job_id} timed out")


class TestPptxColorSwatchFiltering:
    def test_filters_isolated_hex_color_placeholders_while_preserving_inline_text(
        self, tmp_path: Path
    ):
        pptx_path = _make_swatch_pptx(tmp_path / "swatch_test.pptx")
        parsed = parse_pptx(pptx_path, document_id="doc_swatch_1")

        assert len(parsed.units) == 1
        content = parsed.units[0].content
        lines = [ln.strip() for ln in content.splitlines() if ln.strip()]
        assert "#3BABA6" not in lines
        assert "#2C71B6" not in lines
        assert "#fff" not in lines
        assert "物联网概述" in content
        assert "品牌主色 #3BABA6 用于重点强调" in content
        assert "计算机系 孙宇" in content


class TestPptxRendererOrchestration:
    def test_sha256_cache_hit_and_invalidation(self, tmp_path: Path, monkeypatch):
        nb_root = tmp_path / "nb_cache"
        nb_root.mkdir()
        pptx_path = _make_swatch_pptx(nb_root / "deck.pptx")

        calls: list[str] = []

        def fake_ppt_render(src: Path, out_pdf: Path, *, timeout_sec: float = 45.0) -> bool:
            calls.append(src.name)
            _write_valid_pdf(out_pdf, pages=2)
            return True

        monkeypatch.setattr(pptx_renderer, "detect_bundled_libreoffice_exe", lambda: None)
        monkeypatch.setattr(pptx_renderer, "detect_powerpoint_com", lambda: True)
        monkeypatch.setattr(pptx_renderer, "detect_wps_com", lambda: None)
        monkeypatch.setattr(pptx_renderer, "detect_libreoffice_exe", lambda: None)
        monkeypatch.setattr(pptx_renderer, "render_with_powerpoint", fake_ppt_render)

        # 1st call renders and caches
        r1 = ensure_pptx_rendered_pdf(nb_root, "doc_1", pptx_path)
        assert r1.engine == "powerpoint"
        assert r1.cached is False
        assert r1.pdf_path is not None and r1.pdf_path.is_file()
        assert r1.page_count == 2
        assert len(calls) == 1

        # 2nd call with unchanged sha256 hits cache without spawning subprocess
        r2 = ensure_pptx_rendered_pdf(nb_root, "doc_1", pptx_path)
        assert r2.engine == "powerpoint"
        assert r2.cached is True
        assert r2.pdf_path == r1.pdf_path
        assert len(calls) == 1

        # Modify file -> sha256 changes -> cache invalidated -> re-renders
        prs = Presentation(str(pptx_path))
        s2 = prs.slides.add_slide(prs.slide_layouts[6])
        s2.shapes.add_textbox(Inches(1), Inches(1), Inches(4), Inches(1)).text_frame.text = "New"
        prs.save(str(pptx_path))

        r3 = ensure_pptx_rendered_pdf(nb_root, "doc_1", pptx_path)
        assert r3.cached is False
        assert r3.sha256 != r1.sha256
        assert len(calls) == 2

    def test_engine_priority_fallthrough_and_graceful_fallback(self, tmp_path: Path, monkeypatch):
        nb_root = tmp_path / "nb_priority"
        nb_root.mkdir()
        pptx_path = _make_swatch_pptx(nb_root / "deck.pptx")

        order: list[str] = []

        monkeypatch.setattr(pptx_renderer, "detect_bundled_libreoffice_exe", lambda: None)
        monkeypatch.setattr(pptx_renderer, "detect_powerpoint_com", lambda: True)
        monkeypatch.setattr(pptx_renderer, "detect_wps_com", lambda: "KWPP.Application")
        monkeypatch.setattr(
            pptx_renderer, "detect_libreoffice_exe", lambda: tmp_path / "soffice.exe"
        )

        # PowerPoint fails, WPS fails -> LibreOffice succeeds
        monkeypatch.setattr(
            pptx_renderer,
            "render_with_powerpoint",
            lambda *a, **kw: (order.append("powerpoint"), False)[1],
        )
        monkeypatch.setattr(
            pptx_renderer,
            "render_with_wps",
            lambda *a, **kw: (order.append("wps"), False)[1],
        )

        def fake_lo(src: Path, out_pdf: Path, *, soffice_exe: Path, timeout_sec: float = 45.0):
            order.append("libreoffice")
            _write_valid_pdf(out_pdf, pages=1)
            return True

        monkeypatch.setattr(pptx_renderer, "render_with_libreoffice", fake_lo)

        res = ensure_pptx_rendered_pdf(nb_root, "doc_prio", pptx_path)
        assert order == ["powerpoint", "wps", "libreoffice"]
        assert res.engine == "libreoffice"
        assert res.pdf_path is not None and res.pdf_path.is_file()

        # All engines unavailable -> graceful fallback without raising
        monkeypatch.setattr(pptx_renderer, "detect_powerpoint_com", lambda: False)
        monkeypatch.setattr(pptx_renderer, "detect_wps_com", lambda: None)
        monkeypatch.setattr(pptx_renderer, "detect_libreoffice_exe", lambda: None)

        res_fb = ensure_pptx_rendered_pdf(nb_root, "doc_none", pptx_path)
        assert res_fb.engine == "fallback"
        assert res_fb.pdf_path is None

    def test_bundled_libreoffice_takes_exclusive_priority_and_skips_host_com(
        self, tmp_path: Path, monkeypatch
    ):
        nb_root = tmp_path / "nb_bundled"
        nb_root.mkdir()
        pptx_path = _make_swatch_pptx(nb_root / "deck.pptx")

        fake_bundled = tmp_path / "vendor" / "libreoffice" / "program" / "soffice.exe"
        fake_bundled.parent.mkdir(parents=True, exist_ok=True)
        fake_bundled.write_bytes(b"stub")

        used_exe: list[Path] = []

        def _forbid_host(*_a, **_kw):
            raise AssertionError("Bundled LibreOffice must never invoke host Office/system tools")

        def fake_lo(src: Path, out_pdf: Path, *, soffice_exe: Path, timeout_sec: float = 45.0):
            used_exe.append(soffice_exe)
            _write_valid_pdf(out_pdf, pages=2)
            return True

        monkeypatch.setattr(pptx_renderer, "detect_bundled_libreoffice_exe", lambda: fake_bundled)
        monkeypatch.setattr(pptx_renderer, "detect_powerpoint_com", _forbid_host)
        monkeypatch.setattr(pptx_renderer, "detect_wps_com", _forbid_host)
        monkeypatch.setattr(pptx_renderer, "detect_libreoffice_exe", _forbid_host)
        monkeypatch.setattr(pptx_renderer, "render_with_libreoffice", fake_lo)

        res = ensure_pptx_rendered_pdf(nb_root, "doc_bundled", pptx_path)
        assert res.engine == "libreoffice"
        assert res.pdf_path is not None and res.pdf_path.is_file()
        assert res.page_count == 2
        assert used_exe == [fake_bundled]

    def test_real_bundled_libreoffice_renders_pptx_when_present(self, tmp_path: Path):
        bundled_exe = pptx_renderer.detect_bundled_libreoffice_exe()
        if bundled_exe is None:
            pytest.skip("Bundled LibreOffice runtime not provisioned in this environment")

        nb_root = tmp_path / "nb_real_bundled"
        nb_root.mkdir()
        pptx_path = _make_swatch_pptx(nb_root / "smoke.pptx")

        res = ensure_pptx_rendered_pdf(nb_root, "doc_real_smoke", pptx_path)
        assert res.engine == "libreoffice"
        assert res.pdf_path is not None and res.pdf_path.is_file()
        assert res.page_count >= 1

    @pytest.mark.asyncio
    async def test_import_prerenders_pptx_during_upload_indexing(
        self,
        test_app,
        api_client: AsyncClient,
        auth_headers: dict[str, str],
        tmp_path: Path,
    ):
        r_nb = await api_client.post(
            "/api/v1/notebooks",
            headers=auth_headers,
            json={"title": "PPT上传预渲染验证本"},
        )
        nb_id = r_nb.json()["data"]["id"]

        staging = tmp_path / "pptx_prerender"
        staging.mkdir()
        pptx_path = _make_swatch_pptx(staging / "chapter3.pptx")

        prerender_calls: list[str] = []

        def fake_prerender(nb_root: Path, did: str, src: Path, sha: str | None) -> PptxRenderResult:
            prerender_calls.append(did)
            rdir = get_pptx_render_dir(nb_root, did)
            pdf_file = _write_valid_pdf(rdir / "slides.pdf", pages=4)
            digest = sha or sha256_file(src)
            from app.storage.atomic_io import atomic_write_json

            atomic_write_json(
                rdir / "meta.json",
                {"document_id": did, "sha256": digest, "engine": "libreoffice", "page_count": 4},
            )
            return PptxRenderResult(
                pdf_path=pdf_file, engine="libreoffice", cached=False, sha256=digest, page_count=4
            )

        test_app.state.pptx_render_override = fake_prerender
        try:
            r_imp = await api_client.post(
                f"/api/v1/notebooks/{nb_id}/sources/import",
                headers=auth_headers,
                json={"file_paths": [str(pptx_path)], "target_dir": "sources"},
            )
            assert r_imp.status_code == 200
            job = await _wait_job(api_client, auth_headers, nb_id, r_imp.json()["data"]["job_id"])
            assert job["status"] == "completed"
            doc_id = r_imp.json()["data"]["imported"][0]["document_id"]
            # Must have pre-rendered BEFORE preview is ever opened
            assert prerender_calls == [doc_id]
            _, nb_root, _ = test_app.state.container.workspace.get_notebook_db(nb_id)
            cached = get_cached_pptx_pdf(nb_root, doc_id)
            assert cached is not None
            assert cached.engine == "libreoffice"
            assert cached.page_count == 4
        finally:
            test_app.state.pptx_render_override = None


class TestRenderedPdfEndpointContract:
    @pytest.mark.asyncio
    async def test_preview_rendered_pdf_auth_range_reindex_and_delete_cleanup(
        self,
        test_app,
        api_client: AsyncClient,
        auth_headers: dict[str, str],
        tmp_path: Path,
    ):
        r_nb = await api_client.post(
            "/api/v1/notebooks",
            headers=auth_headers,
            json={"title": "PPT高保真预览接口测试本"},
        )
        nb_id = r_nb.json()["data"]["id"]

        staging = tmp_path / "pptx_hf"
        staging.mkdir()
        pptx_path = _make_swatch_pptx(staging / "chapter1.pptx")

        r_imp = await api_client.post(
            f"/api/v1/notebooks/{nb_id}/sources/import",
            headers=auth_headers,
            json={"file_paths": [str(pptx_path)], "target_dir": "sources"},
        )
        assert r_imp.status_code == 200
        job = await _wait_job(api_client, auth_headers, nb_id, r_imp.json()["data"]["job_id"])
        assert job["status"] == "completed"
        doc_id = r_imp.json()["data"]["imported"][0]["document_id"]

        # 1. Default test_mode without override gracefully falls back
        r_prev_fb = await api_client.get(
            f"/api/v1/notebooks/{nb_id}/sources/{doc_id}/preview",
            headers=auth_headers,
        )
        assert r_prev_fb.status_code == 200
        prev_fb = r_prev_fb.json()["data"]
        assert prev_fb["rendered_pdf_url"] is None
        assert prev_fb["render_engine"] == "fallback"
        assert prev_fb["abs_path"]

        r_404 = await api_client.get(
            f"/api/v1/notebooks/{nb_id}/sources/{doc_id}/rendered-pdf",
            headers=auth_headers,
        )
        assert r_404.status_code == 404

        # 2. Inject deterministic high-fidelity renderer override
        def fake_override(nb_root: Path, did: str, src: Path, sha: str | None) -> PptxRenderResult:
            rdir = get_pptx_render_dir(nb_root, did)
            pdf_file = _write_valid_pdf(rdir / "slides.pdf", pages=3)
            digest = sha or sha256_file(src)
            from app.storage.atomic_io import atomic_write_json

            atomic_write_json(
                rdir / "meta.json",
                {"document_id": did, "sha256": digest, "engine": "powerpoint", "page_count": 3},
            )
            return PptxRenderResult(
                pdf_path=pdf_file, engine="powerpoint", cached=False, sha256=digest, page_count=3
            )

        test_app.state.pptx_render_override = fake_override

        r_prev = await api_client.get(
            f"/api/v1/notebooks/{nb_id}/sources/{doc_id}/preview",
            headers=auth_headers,
        )
        assert r_prev.status_code == 200
        prev = r_prev.json()["data"]
        expected_url = f"/api/v1/notebooks/{nb_id}/sources/{doc_id}/rendered-pdf"
        assert prev["rendered_pdf_url"].startswith(expected_url)
        assert prev["render_engine"] == "powerpoint"

        # 3. Missing Bearer auth -> 401
        r_unauth = await api_client.get(expected_url)
        assert r_unauth.status_code == 401

        # 4. Full PDF stream -> 200 application/pdf
        r_pdf = await api_client.get(expected_url, headers=auth_headers)
        assert r_pdf.status_code == 200
        assert r_pdf.headers["content-type"].startswith("application/pdf")
        assert r_pdf.content.startswith(b"%PDF-")

        # 5. Range request -> 206 Partial Content
        r_range = await api_client.get(
            expected_url,
            headers={**auth_headers, "Range": "bytes=0-127"},
        )
        assert r_range.status_code == 206
        assert "content-range" in r_range.headers
        assert len(r_range.content) == 128

        # 6. Path Jail rejects escaped render path
        _, nb_root, _ = test_app.state.container.workspace.get_notebook_db(nb_id)
        escaped_pdf = _write_valid_pdf(tmp_path / "outside.pdf", pages=1)
        render_dir = get_pptx_render_dir(nb_root, doc_id)
        assert get_cached_pptx_pdf(nb_root, doc_id) is not None

        # Clear cache & simulate escaped override
        from app.parsers.pptx_renderer import cleanup_pptx_render_cache

        cleanup_pptx_render_cache(nb_root, doc_id)
        test_app.state.pptx_render_override = lambda *a: PptxRenderResult(
            pdf_path=escaped_pdf, engine="powerpoint", cached=False, sha256="x", page_count=1
        )
        r_jail = await api_client.get(expected_url, headers=auth_headers)
        assert r_jail.status_code == 400
        assert r_jail.json()["error"]["code"] == "PATH_TRAVERSAL_DENIED"

        # Restore valid override and test reindex & delete cleanup
        test_app.state.pptx_render_override = fake_override
        await api_client.get(f"/api/v1/notebooks/{nb_id}/sources/{doc_id}/preview", headers=auth_headers)
        assert render_dir.exists()

        # Reindex clears stale render cache and immediately rebuilds fresh slides.pdf
        # (and bypasses 409 VISION_CONFIRMATION_REQUIRED even when threshold is 0)
        await api_client.put(
            "/api/v1/settings",
            headers=auth_headers,
            json={"grounding_defaults": {"vision_confirm_page_threshold": 0}},
        )
        stale_marker = render_dir / "stale_cache_sentinel.tmp"
        stale_marker.write_text("stale", encoding="utf-8")
        r_re = await api_client.post(
            f"/api/v1/notebooks/{nb_id}/sources/{doc_id}/reindex",
            headers=auth_headers,
            json={"enable_vision": False},
        )
        assert r_re.status_code == 200
        assert not stale_marker.exists()
        assert render_dir.exists()
        assert (render_dir / "slides.pdf").exists()

        # Re-populate render cache then delete node -> cleans up cache
        await api_client.get(f"/api/v1/notebooks/{nb_id}/sources/{doc_id}/preview", headers=auth_headers)
        assert render_dir.exists()
        r_del = await api_client.request(
            "DELETE",
            f"/api/v1/notebooks/{nb_id}/nodes",
            headers=auth_headers,
            json={"rel_path": "sources/chapter1.pptx", "permanent": True},
        )
        assert r_del.status_code == 200
        assert not render_dir.exists()
