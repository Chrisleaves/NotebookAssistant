"""Tests for path traversal protection, atomic I/O, SQLite WAL/DDL/concurrency, and secret masking."""

from __future__ import annotations

import concurrent.futures
import json
from pathlib import Path

import pytest

from app.core.envelope import AppError, ErrorCode, generate_id
from app.core.secrets import MemorySecretStore, mask_api_key
from app.core.security import normalize_rel_path, resolve_safe_path
from app.storage.atomic_io import atomic_write_json, atomic_write_text
from app.storage.registry import WorkspaceManager
from app.storage.sqlite_db import NotebookDB

EXPECTED_TABLES = {
    "schema_meta",
    "documents",
    "source_units",
    "source_units_fts",
    "doc_tree_nodes",
    "wikilinks",
    "vision_cache",
    "unit_embeddings",
    "chat_sessions",
    "chat_messages",
    "studio_artifacts",
    "token_usage_logs",
}


class TestSecurityPathJail:
    @pytest.mark.parametrize(
        "bad_path",
        [
            "../outside.txt",
            "sources/../../etc/passwd",
            "..\\secret.txt",
            "/absolute/unix/path.pdf",
            "\\unc\\share\\file.pdf",
            "C:\\Windows\\System32\\cmd.exe",
            "D:/data/file.pdf",
            ".notebook/index.sqlite",
            "sources/bad\x00name.pdf",
            "",
        ],
    )
    def test_rejects_traversal_and_absolute_paths(self, tmp_path: Path, bad_path: str):
        nb_root = tmp_path / "nb_demo"
        nb_root.mkdir()
        with pytest.raises(AppError) as exc_info:
            resolve_safe_path(nb_root, bad_path)
        assert exc_info.value.code == ErrorCode.PATH_TRAVERSAL_DENIED
        assert exc_info.value.status_code == 400

    def test_allows_safe_nested_paths_and_normalizes_posix(self, tmp_path: Path):
        nb_root = tmp_path / "nb_demo"
        nb_root.mkdir()
        assert normalize_rel_path("sources\\papers\\a.pdf") == "sources/papers/a.pdf"
        resolved = resolve_safe_path(nb_root, "sources/papers/a.pdf")
        assert resolved.is_relative_to(nb_root.resolve())
        assert resolved.name == "a.pdf"


class TestAtomicIOAndSecrets:
    def test_atomic_write_replaces_cleanly_without_leftover_tmp(self, tmp_path: Path):
        target = tmp_path / "notes" / "sample.md"
        atomic_write_text(target, "v1 content")
        assert target.read_text(encoding="utf-8") == "v1 content"

        atomic_write_text(target, "v2 content updated")
        assert target.read_text(encoding="utf-8") == "v2 content updated"

        leftovers = [p for p in target.parent.iterdir() if ".tmp." in p.name]
        assert leftovers == []

    def test_atomic_write_json_unicode(self, tmp_path: Path):
        target = tmp_path / "meta.json"
        atomic_write_json(target, {"title": "中文笔记本", "version": 1})
        loaded = json.loads(target.read_text(encoding="utf-8"))
        assert loaded == {"title": "中文笔记本", "version": 1}

    def test_secret_masking_and_zero_plaintext_on_disk(self, tmp_workspace: Path):
        assert mask_api_key("sk-123456789a2f") == "sk-****9a2f"
        assert mask_api_key("customkey9988") == "****9988"

        store = MemorySecretStore()
        ws = WorkspaceManager(tmp_workspace, store)
        raw_secret = "sk-super-secret-value-7f3a"
        res = ws.set_provider_secret("deepseek", raw_secret)
        assert res["has_api_key"] is True
        assert res["masked_key"] == "sk-****7f3a"

        # Verify plaintext key NEVER appears in .app/settings.json
        settings_disk = ws.settings_path.read_text(encoding="utf-8")
        assert raw_secret not in settings_disk
        assert "sk-****7f3a" in settings_disk

        # Delete secret clears both store and mask
        ws.delete_provider_secret("deepseek")
        assert store.get_provider_key("deepseek") is None
        view = ws.get_settings_view()
        ds = next(p for p in view["providers"] if p["id"] == "deepseek")
        assert ds["has_api_key"] is False
        assert ds["masked_key"] is None


class TestSQLiteWALAndConcurrency:
    def test_schema_has_all_contract_tables_and_wal_mode(self, tmp_path: Path):
        nb_root = tmp_path / "nb_sql"
        nb_root.mkdir()
        db = NotebookDB(nb_root)
        db.initialize()

        with db.connect() as conn:
            journal_mode = conn.execute("PRAGMA journal_mode;").fetchone()[0]
            fk_enabled = conn.execute("PRAGMA foreign_keys;").fetchone()[0]
            version = conn.execute(
                "SELECT value FROM schema_meta WHERE key = 'schema_version'"
            ).fetchone()[0]
            tables = {
                r[0]
                for r in conn.execute(
                    "SELECT name FROM sqlite_master WHERE type IN ('table', 'view')"
                ).fetchall()
            }

        assert str(journal_mode).lower() == "wal"
        assert int(fk_enabled) == 1
        assert version == "1"
        assert EXPECTED_TABLES.issubset(tables)

    def test_concurrent_reads_and_writes_with_fts5_sync(self, tmp_path: Path):
        nb_root = tmp_path / "nb_concurrent"
        nb_root.mkdir()
        db = NotebookDB(nb_root)
        db.initialize()

        def write_doc(idx: int) -> str:
            doc_id = generate_id("doc")
            db.upsert_document_placeholder(
                doc_id=doc_id,
                rel_path=f"sources/doc_{idx}.md",
                zone="sources",
                name=f"doc_{idx}.md",
                file_ext=".md",
                sha256=f"sha_{idx}",
                size_bytes=100,
                mtime_ns=idx,
                index_status="indexing",
            )
            db.save_parsed_index(
                document_id=doc_id,
                sha256=f"sha_{idx}",
                size_bytes=100,
                mtime_ns=idx,
                page_count=1,
                token_count=20,
                index_status="ready",
                scanned_pages=[],
                error_message=None,
                units=[
                    {
                        "id": f"u_{doc_id}_0000",
                        "anchor_code": "L1-5",
                        "unit_index": 0,
                        "unit_type": "md_section",
                        "page_no": 1,
                        "heading_path": f"Section {idx}",
                        "bbox": None,
                        "content": f"系统高可用指标 SLA 99.95% 文档编号 {idx}",
                        "token_count": 20,
                    }
                ],
                tree_nodes=[],
                wikilinks=[],
            )
            return doc_id

        with concurrent.futures.ThreadPoolExecutor(max_workers=4) as pool:
            futs = [pool.submit(write_doc, i) for i in range(12)]
            read_futs = [pool.submit(db.list_documents) for _ in range(12)]
            doc_ids = [f.result() for f in futs]
            for rf in read_futs:
                assert isinstance(rf.result(), list)

        assert len(db.list_documents()) == 12

        # Deleting a document must also remove its rows from source_units_fts
        victim = doc_ids[0]
        db.delete_document_by_id(victim)
        with db.connect() as conn:
            fts_left = conn.execute(
                "SELECT COUNT(*) FROM source_units_fts WHERE document_id = ?", (victim,)
            ).fetchone()[0]
        assert fts_left == 0
