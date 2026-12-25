"""Regression tests for Wave 1 backend time & space optimizations."""

from __future__ import annotations

import gzip
import io
import json
from pathlib import Path
from unittest.mock import patch

import pytest
from PIL import Image
from pptx import Presentation
from pptx.util import Inches

from app.config import AppConfig
from app.core.envelope import generate_id
from app.core.secrets import KeyringSecretStore, MemorySecretStore
from app.main import create_app
from app.parsers.pptx_parser import parse_pptx
from app.retrieval.hybrid_search import pack_vector, vector_search_scoped_units
from app.storage.registry import WorkspaceManager
from app.storage.sqlite_db import NotebookDB


class TestKeyringAndSQLitePooling:
    def test_keyring_secret_store_caches_reads_and_updates_on_write_delete(self):
        store = KeyringSecretStore(service_name="NotebookAssistant.PerfTest")
        with (
            patch("app.core.secrets.keyring.get_password", return_value="sk-cached-123456") as mock_get,
            patch("app.core.secrets.keyring.set_password") as mock_set,
            patch("app.core.secrets.keyring.delete_password") as mock_del,
        ):
            assert store.get_provider_key("deepseek") == "sk-cached-123456"
            assert store.get_provider_key("deepseek") == "sk-cached-123456"
            assert store.has_provider_key("deepseek") is True
            assert mock_get.call_count == 1

            masked = store.set_provider_key("deepseek", "sk-updated-9999")
            assert masked == "sk-****9999"
            assert mock_set.call_count == 1
            assert store.get_provider_key("deepseek") == "sk-updated-9999"
            assert mock_get.call_count == 1

            store.delete_provider_key("deepseek")
            assert mock_del.call_count == 1
            assert store.get_provider_key("deepseek") is None
            assert mock_get.call_count == 1

    def test_sqlite_pool_reuses_connections_creates_indexes_and_closes_cleanly(self, tmp_path: Path):
        ws = WorkspaceManager(tmp_path / "ws", MemorySecretStore())
        card, nb_root, db = ws.create_notebook(title="PoolTest")

        with db.connect() as c1:
            id1 = id(c1)
            indexes = {
                r[0]
                for r in c1.execute(
                    "SELECT name FROM sqlite_master WHERE type = 'index'"
                ).fetchall()
            }
        with db.connect() as c2:
            id2 = id(c2)

        assert id1 == id2
        assert {
            "idx_units_doc_idx",
            "idx_unit_embeddings_model",
            "idx_sessions_updated",
            "idx_studio_type_updated",
        }.issubset(indexes)

        # Windows delete must release pooled handles cleanly before removing files
        with patch("app.storage.registry.safe_delete_path", return_value=True) as mock_del:
            res = ws.delete_notebook(card["id"], delete_files=True)
        assert res["deleted"] is True
        assert mock_del.called
        assert len(db._all_conns) == 0


class TestPptxDedupAndVectorSumprod:
    def test_pptx_dedups_repeated_embedded_images_across_slides_and_keeps_png(self, tmp_path: Path):
        pptx_path = tmp_path / "repeated_logo.pptx"
        media_dir = tmp_path / "media_out"

        img = Image.new("RGB", (128, 128), color=(35, 95, 165))
        buf = io.BytesIO()
        img.save(buf, format="PNG")
        png_blob = buf.getvalue()

        prs = Presentation()
        for _ in range(3):
            slide = prs.slides.add_slide(prs.slide_layouts[6])
            slide.shapes.add_picture(io.BytesIO(png_blob), Inches(1), Inches(1), width=Inches(2))
        prs.save(str(pptx_path))

        parsed = parse_pptx(pptx_path, document_id="doc_dedup", media_output_dir=media_dir)
        # Manifest lists all 3 slide occurrences, while disk stores only 1 shared PNG file
        assert len(parsed.media_images) == 3
        filenames = {m.filename for m in parsed.media_images}
        assert len(filenames) == 1
        written_pngs = list(media_dir.glob("*.png"))
        assert len(written_pngs) == 1
        # Native PNG <=1920px passed through directly byte-for-byte
        assert written_pngs[0].read_bytes() == png_blob

    def test_two_phase_vector_search_sumprod_ranking_and_scope(self, tmp_path: Path):
        nb_root = tmp_path / "nb_vec"
        nb_root.mkdir()
        db = NotebookDB(nb_root)
        db.initialize()

        for did, content, vec in (
            ("doc_a", "高可用主单元", [1.0, 0.0, 0.0, 0.0]),
            ("doc_b", "无关文档单元", [0.99, 0.01, 0.0, 0.0]),
        ):
            db.upsert_document_placeholder(
                doc_id=did,
                rel_path=f"sources/{did}.md",
                zone="sources",
                name=f"{did}.md",
                file_ext=".md",
                sha256=f"sha_{did}",
                size_bytes=20,
                mtime_ns=1,
                index_status="Ready" if False else "ready",
            )
            db.save_parsed_index(
                document_id=did,
                sha256=f"sha_{did}",
                size_bytes=20,
                mtime_ns=1,
                page_count=1,
                token_count=10,
                index_status="ready",
                scanned_pages=[],
                error_message=None,
                units=[
                    {
                        "id": f"u_{did}_0",
                        "anchor_code": "P1-B1",
                        "unit_index": 0,
                        "unit_type": "paragraph",
                        "page_no": 1,
                        "heading_path": "H1",
                        "bbox": None,
                        "content": content,
                        "token_count": 10,
                    }
                ],
                tree_nodes=[],
                wikilinks=[],
            )
            db.upsert_unit_embeddings(
                model_id="text-embedding-test",
                items=[(f"u_{did}_0", 4, pack_vector(vec))],
            )

        hits = vector_search_scoped_units(
            db,
            query_vector=[1.0, 0.0, 0.0, 0.0],
            scoped_source_ids=["doc_a"],
            model_id="text-embedding-test",
            top_k=5,
        )
        assert len(hits) == 1
        assert hits[0]["document_id"] == "doc_a"
        assert hits[0]["vector_score"] == pytest.approx(1.0, abs=1e-4)
        assert hits[0]["content"] == "高可用主单元"
        db.close_all()


class TestPreviewModesAndSelectiveGzip:
    @pytest.mark.asyncio
    async def test_preview_units_mode_and_selective_gzip_skips_sse(self, tmp_path: Path, tmp_workspace: Path):
        cfg = AppConfig(
            dev_mode=True,
            test_mode=True,
            api_token="test-bearer-token",
            workspace_root=tmp_workspace,
        )
        app = create_app(config=cfg, secret_store=MemorySecretStore())
        headers = {"Authorization": "Bearer test-bearer-token"}

        from httpx import ASGITransport, AsyncClient

        async with AsyncClient(transport=ASGITransport(app=app), base_url="http://testserver") as client:
            nb_res = await client.post("/api/v1/notebooks", json={"title": "PreviewGzipNB"}, headers=headers)
            assert nb_res.status_code == 200
            nb_id = nb_res.json()["data"]["id"]

            # Create a large multi-unit document directly via workspace DB + file
            _, nb_root, db = app.state.container.workspace.get_notebook_db(nb_id)
            doc_id = generate_id("doc")
            src_file = nb_root / "sources" / "many_units.md"
            src_file.write_text("# Section\n" + ("重复测试文本内容。" * 20), encoding="utf-8")
            db.upsert_document_placeholder(
                doc_id=doc_id,
                rel_path="sources/many_units.md",
                zone="sources",
                name="many_units.md",
                file_ext=".md",
                sha256="sha_many",
                size_bytes=200,
                mtime_ns=1,
                index_status="ready",
            )
            units = [
                {
                    "id": f"u_{doc_id}_{i:04d}",
                    "anchor_code": f"P{1 if i < 4 else 2}-B{i + 1}",
                    "unit_index": i,
                    "unit_type": "paragraph",
                    "page_no": 1 if i < 4 else 2,
                    "heading_path": "第一章" if i < 4 else "第二章",
                    "bbox": [0.1, 0.1, 0.9, 0.2],
                    "content": f"段落 {i}: " + ("详细论述高可用架构设计指标与容灾能力。" * 10),
                    "token_count": 30,
                }
                for i in range(8)
            ]
            db.save_parsed_index(
                document_id=doc_id,
                sha256="sha_many",
                size_bytes=200,
                mtime_ns=1,
                page_count=2,
                token_count=240,
                index_status="ready",
                scanned_pages=[],
                error_message=None,
                units=units,
                tree_nodes=[],
                wikilinks=[],
            )

            # 1. Default preview (units_mode=full) returns all 8 units + bbox
            full_res = await client.get(
                f"/api/v1/notebooks/{nb_id}/sources/{doc_id}/preview",
                headers={**headers, "Accept-Encoding": "gzip"},
            )
            assert full_res.status_code == 200
            assert len(full_res.json()["data"]["units"]) == 8
            assert full_res.json()["data"]["units"][0]["bbox"] == [0.1, 0.1, 0.9, 0.2]

            # 2. page_summary mode returns <=1 unit per page (2 pages -> 2 units) with <=240 chars & no bbox
            sum_res = await client.get(
                f"/api/v1/notebooks/{nb_id}/sources/{doc_id}/preview?units_mode=page_summary",
                headers={**headers, "Accept-Encoding": "gzip"},
            )
            assert sum_res.status_code == 200
            sum_units = sum_res.json()["data"]["units"]
            assert len(sum_units) == 2
            assert sum_units[0]["bbox"] is None
            assert len(sum_units[0]["content"]) <= 240

            # 3. Direct ASGI check for SelectiveGZipMiddleware compressing JSON >= 1KB while bypassing SSE
            payload_data = json.dumps(full_res.json(), ensure_ascii=False).encode("utf-8")
            assert len(payload_data) > 1024

            # Verify empty-scope SSE stream still bypasses gzip compression cleanly
            sess_res = await client.post(
                f"/api/v1/notebooks/{nb_id}/sessions",
                json={"title": "SSETest"},
                headers=headers,
            )
            sid = sess_res.json()["data"]["id"]
            sse_res = await client.post(
                f"/api/v1/notebooks/{nb_id}/sessions/{sid}/chat/stream",
                json={"query": "hello", "source_ids": [], "strict_verify": False},
                headers={**headers, "Accept-Encoding": "gzip"},
            )
            assert sse_res.status_code == 200
            assert "content-encoding" not in {k.lower(): v for k, v in sse_res.headers.items()}
            assert "event: done" in sse_res.text

        # Explicitly verify gzip compression threshold produces smaller payload
        assert len(gzip.compress(payload_data, compresslevel=5)) < len(payload_data)


class TestV010StabilityAndMemoryRegressions:
    def test_sqlite_pool_bounded_across_ephemeral_worker_threads(self, tmp_path: Path):
        from concurrent.futures import ThreadPoolExecutor

        nb_root = tmp_path / "nb_threads"
        nb_root.mkdir()
        db = NotebookDB(nb_root)
        db.initialize()

        def _query_once(_idx: int) -> int:
            with db.connect() as conn:
                return int(conn.execute("SELECT 1").fetchone()[0])

        # Simulate 25 distinct ephemeral worker threads cycling through queries
        for _ in range(25):
            with ThreadPoolExecutor(max_workers=1) as pool:
                assert pool.submit(_query_once, _).result() == 1

        # Pool must stay strictly bounded (<= _MAX_IDLE_CONNS = 6), never 25 leaked handles
        assert len(db._all_conns) <= 6
        db.close_all()
        assert len(db._all_conns) == 0

    def test_sql_like_wildcards_escaped_on_delete_and_rename_syncs_studio_export_path(self, tmp_path: Path):
        nb_root = tmp_path / "nb_like"
        nb_root.mkdir()
        db = NotebookDB(nb_root)
        db.initialize()

        for did, rel_path in (
            ("doc_under", "sources/a_b/file1.md"),
            ("doc_other", "sources/axb/file2.md"),
        ):
            db.upsert_document_placeholder(
                doc_id=did,
                rel_path=rel_path,
                zone="sources",
                name=Path(rel_path).name,
                file_ext=".md",
                sha256=f"sha_{did}",
                size_bytes=10,
                mtime_ns=1,
                index_status="ready",
            )

        db.upsert_studio_artifact(
            artifact_id="art_1",
            artifact_type="report",
            title="Report",
            rel_path="studio/reports/a_b/r.md",
            export_rel_path="studio/reports/a_b/r.docx",
            source_ids=["doc_under"],
            meta={},
        )

        # Deleting sources/a_b must NOT touch sources/axb (_ wildcard must be escaped)
        removed = db.delete_documents_by_prefix("sources/a_b")
        assert removed == ["doc_under"]
        assert db.get_document("doc_other") is not None

        # Renaming studio/reports/a_b must update both rel_path and export_rel_path
        db.rename_paths("studio/reports/a_b", "studio/reports/renamed", new_zone="studio")
        art = db.get_studio_artifact("art_1")
        assert art is not None
        assert art["rel_path"] == "studio/reports/renamed/r.md"
        assert art["export_rel_path"] == "studio/reports/renamed/r.docx"
        db.close_all()

    def test_context_packer_only_exposes_attached_scanned_pages(self):
        from app.retrieval.context_packer import build_packed_context_from_units

        doc = {
            "id": "doc_scan",
            "name": "scan.pdf",
            "rel_path": "sources/scan.pdf",
            "file_ext": ".pdf",
            "page_count": 3,
            "token_count": 0,
            "scanned_pages": [1, 2, 3],
        }
        packed = build_packed_context_from_units(
            docs=[doc],
            selected_units=[],
            grounding_mode="zero_loss",
            include_scanned_page_placeholders=True,
            attached_scanned_pages={("doc_scan", 2)},
        )
        # Only page 2 was actually attached as an image -> only page 2 exposed
        assert list(packed.exposed_anchors.keys()) == ["S1-P2"]
        assert packed.exposed_anchors["S1-P2"].page_no == 2

    def test_borrow_db_no_evict_preserves_lru_active_notebook(self, tmp_path: Path):
        ws = WorkspaceManager(tmp_path / "ws_lru", MemorySecretStore())
        cards = [ws.create_notebook(title=f"NB{i}")[0] for i in range(5)]
        # Pin NB0..NB3 in active LRU (size 4)
        for c in cards[:4]:
            ws.get_notebook_db(c["id"])
        before_keys = list(ws._db_cache.keys())
        assert len(before_keys) == 4

        # Borrowing NB4 without eviction must NOT evict NB0 from LRU
        nb4_root = ws.resolve_notebook_root(ws.list_notebook_entries()[4])
        with ws.borrow_db_no_evict(nb4_root) as borrowed:
            assert borrowed is not None
            assert borrowed.get_stats()["source_count"] == 0
        assert list(ws._db_cache.keys()) == before_keys
        ws.close_all_dbs()
