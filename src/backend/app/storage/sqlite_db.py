"""Per-notebook isolated SQLite database engine (WAL + FTS5 trigram + exact contract DDL)."""

from __future__ import annotations

import json
import sqlite3
import threading
import weakref
from collections import deque
from contextlib import contextmanager
from pathlib import Path
from typing import Any, Iterator

from app.core.envelope import utc_now_iso

_MAX_IDLE_POOL_CONNS = 6


def _escape_like(value: str) -> str:
    """Escape SQL LIKE metacharacters using backslash as ESCAPE char."""
    return value.replace("\\", "\\\\").replace("%", "\\%").replace("_", "\\_")

EXTRA_INDEXES_SQL = """
CREATE INDEX IF NOT EXISTS idx_units_doc_idx ON source_units(document_id, unit_index);
CREATE INDEX IF NOT EXISTS idx_unit_embeddings_model ON unit_embeddings(model_id, unit_id);
CREATE INDEX IF NOT EXISTS idx_sessions_updated ON chat_sessions(updated_at DESC, created_at DESC);
CREATE INDEX IF NOT EXISTS idx_studio_type_updated ON studio_artifacts(artifact_type, updated_at DESC);
"""

SCHEMA_SQL = """
-- 1. Schema version control
CREATE TABLE IF NOT EXISTS schema_meta (
    key   TEXT PRIMARY KEY,
    value TEXT NOT NULL
);
INSERT OR IGNORE INTO schema_meta (key, value) VALUES ('schema_version', '1');

-- 2. Documents master table
CREATE TABLE IF NOT EXISTS documents (
    id                 TEXT PRIMARY KEY,
    rel_path           TEXT NOT NULL UNIQUE,
    zone               TEXT NOT NULL CHECK (zone IN ('sources', 'notes', 'studio')),
    name               TEXT NOT NULL,
    file_ext           TEXT NOT NULL,
    sha256             TEXT NOT NULL,
    size_bytes         INTEGER NOT NULL DEFAULT 0,
    mtime_ns           INTEGER NOT NULL DEFAULT 0,
    page_count         INTEGER NOT NULL DEFAULT 0,
    token_count        INTEGER NOT NULL DEFAULT 0,
    index_status       TEXT NOT NULL DEFAULT 'pending'
                       CHECK (index_status IN ('pending', 'indexing', 'ready', 'needs_vision', 'failed')),
    scanned_pages_json TEXT NOT NULL DEFAULT '[]',
    error_message      TEXT,
    selected_in_scope  INTEGER NOT NULL DEFAULT 1,
    created_at         TEXT NOT NULL,
    updated_at         TEXT NOT NULL
);
CREATE INDEX IF NOT EXISTS idx_documents_zone_status ON documents(zone, index_status);
CREATE INDEX IF NOT EXISTS idx_documents_scope ON documents(selected_in_scope);

-- 3. Atomic grounding units
CREATE TABLE IF NOT EXISTS source_units (
    id           TEXT PRIMARY KEY,
    document_id  TEXT NOT NULL REFERENCES documents(id) ON DELETE CASCADE,
    anchor_code  TEXT NOT NULL,
    unit_index   INTEGER NOT NULL,
    unit_type    TEXT NOT NULL CHECK (unit_type IN (
                     'paragraph', 'table', 'slide', 'slide_notes', 'vision_desc', 'md_section'
                 )),
    page_no      INTEGER NOT NULL DEFAULT 1,
    heading_path TEXT NOT NULL DEFAULT '',
    bbox_json    TEXT,
    content      TEXT NOT NULL,
    token_count  INTEGER NOT NULL DEFAULT 0
);
CREATE INDEX IF NOT EXISTS idx_units_doc_page ON source_units(document_id, page_no, unit_index);
CREATE INDEX IF NOT EXISTS idx_units_doc_idx ON source_units(document_id, unit_index);

-- 4. SQLite FTS5 full-text search virtual table
CREATE VIRTUAL TABLE IF NOT EXISTS source_units_fts USING fts5(
    unit_id UNINDEXED,
    document_id UNINDEXED,
    heading_path,
    content,
    tokenize = 'trigram'
);

-- 5. Hierarchical document tree nodes
CREATE TABLE IF NOT EXISTS doc_tree_nodes (
    id           TEXT PRIMARY KEY,
    document_id  TEXT NOT NULL REFERENCES documents(id) ON DELETE CASCADE,
    parent_id    TEXT REFERENCES doc_tree_nodes(id) ON DELETE CASCADE,
    title        TEXT NOT NULL,
    level        INTEGER NOT NULL DEFAULT 1,
    page_start   INTEGER NOT NULL DEFAULT 1,
    page_end     INTEGER NOT NULL DEFAULT 1,
    summary      TEXT NOT NULL DEFAULT '',
    token_count  INTEGER NOT NULL DEFAULT 0,
    sort_order   INTEGER NOT NULL DEFAULT 0
);
CREATE INDEX IF NOT EXISTS idx_tree_doc ON doc_tree_nodes(document_id, sort_order);

-- 6. Obsidian Markdown wikilinks
CREATE TABLE IF NOT EXISTS wikilinks (
    id              INTEGER PRIMARY KEY AUTOINCREMENT,
    source_doc_id   TEXT NOT NULL REFERENCES documents(id) ON DELETE CASCADE,
    target_raw      TEXT NOT NULL,
    target_doc_id   TEXT REFERENCES documents(id) ON DELETE SET NULL,
    context_snippet TEXT NOT NULL DEFAULT ''
);
CREATE INDEX IF NOT EXISTS idx_wikilinks_source ON wikilinks(source_doc_id);
CREATE INDEX IF NOT EXISTS idx_wikilinks_target ON wikilinks(target_doc_id);

-- 7. Multimodal vision cache
CREATE TABLE IF NOT EXISTS vision_cache (
    doc_sha256     TEXT NOT NULL,
    page_no        INTEGER NOT NULL,
    model_id       TEXT NOT NULL,
    image_rel_path TEXT NOT NULL,
    markdown_text  TEXT NOT NULL,
    prompt_tokens  INTEGER NOT NULL DEFAULT 0,
    created_at     TEXT NOT NULL,
    PRIMARY KEY (doc_sha256, page_no, model_id)
);

-- 8. Optional cloud embedding vectors (Phase 3)
CREATE TABLE IF NOT EXISTS unit_embeddings (
    unit_id     TEXT NOT NULL REFERENCES source_units(id) ON DELETE CASCADE,
    model_id    TEXT NOT NULL,
    dim         INTEGER NOT NULL,
    vector_blob BLOB NOT NULL,
    created_at  TEXT NOT NULL,
    PRIMARY KEY (unit_id, model_id)
);
CREATE INDEX IF NOT EXISTS idx_unit_embeddings_model ON unit_embeddings(model_id, unit_id);

-- 9. Chat sessions and messages
CREATE TABLE IF NOT EXISTS chat_sessions (
    id         TEXT PRIMARY KEY,
    title      TEXT NOT NULL,
    created_at TEXT NOT NULL,
    updated_at TEXT NOT NULL
);
CREATE INDEX IF NOT EXISTS idx_sessions_updated ON chat_sessions(updated_at DESC, created_at DESC);

CREATE TABLE IF NOT EXISTS chat_messages (
    id                     TEXT PRIMARY KEY,
    session_id             TEXT NOT NULL REFERENCES chat_sessions(id) ON DELETE CASCADE,
    role                   TEXT NOT NULL CHECK (role IN ('user', 'assistant', 'system')),
    content                TEXT NOT NULL,
    reasoning_content      TEXT,
    scoped_source_ids_json TEXT NOT NULL DEFAULT '[]',
    grounding_mode         TEXT,
    citations_json         TEXT NOT NULL DEFAULT '[]',
    critic_report_json     TEXT,
    provider_id            TEXT,
    model_id               TEXT,
    prompt_tokens          INTEGER NOT NULL DEFAULT 0,
    completion_tokens      INTEGER NOT NULL DEFAULT 0,
    created_at             TEXT NOT NULL
);
CREATE INDEX IF NOT EXISTS idx_messages_session ON chat_messages(session_id, created_at);

-- 10. Studio artifact metadata
CREATE TABLE IF NOT EXISTS studio_artifacts (
    id              TEXT PRIMARY KEY,
    artifact_type   TEXT NOT NULL CHECK (artifact_type IN ('report', 'deck', 'cards', 'mindmap')),
    title           TEXT NOT NULL,
    rel_path        TEXT NOT NULL,
    export_rel_path TEXT,
    source_ids_json TEXT NOT NULL DEFAULT '[]',
    status          TEXT NOT NULL DEFAULT 'ready' CHECK (status IN ('generating', 'ready', 'failed')),
    meta_json       TEXT NOT NULL DEFAULT '{}',
    created_at      TEXT NOT NULL,
    updated_at      TEXT NOT NULL
);
CREATE INDEX IF NOT EXISTS idx_studio_type_updated ON studio_artifacts(artifact_type, updated_at DESC);

-- 11. Token and cost tracking logs
CREATE TABLE IF NOT EXISTS token_usage_logs (
    id                 INTEGER PRIMARY KEY AUTOINCREMENT,
    task_type          TEXT NOT NULL,
    provider_id        TEXT NOT NULL,
    model_id           TEXT NOT NULL,
    prompt_tokens      INTEGER NOT NULL DEFAULT 0,
    completion_tokens  INTEGER NOT NULL DEFAULT 0,
    estimated_cost_usd REAL NOT NULL DEFAULT 0.0,
    created_at         TEXT NOT NULL
);
CREATE INDEX IF NOT EXISTS idx_usage_created ON token_usage_logs(created_at);
"""


def _apply_pragmas(conn: sqlite3.Connection) -> None:
    conn.execute("PRAGMA journal_mode = WAL;")
    conn.execute("PRAGMA synchronous = NORMAL;")
    conn.execute("PRAGMA foreign_keys = ON;")
    conn.execute("PRAGMA busy_timeout = 5000;")
    conn.execute("PRAGMA temp_store = MEMORY;")
    conn.execute("PRAGMA cache_size = -4000;")
    conn.execute("PRAGMA journal_size_limit = 8388608;")


def _close_conns_finalizer(
    lock: threading.Lock,
    conns: set[sqlite3.Connection],
) -> None:
    with lock:
        snapshot = list(conns)
        conns.clear()
    for conn in snapshot:
        try:
            conn.close()
        except Exception:
            pass


class NotebookDB:
    """Thread-safe bounded checkout/checkin SQLite connection pool around index.sqlite."""

    def __init__(self, notebook_root: Path) -> None:
        self.notebook_root = notebook_root.resolve()
        self.db_path = self.notebook_root / ".notebook" / "index.sqlite"
        self._local = threading.local()
        self._conn_lock = threading.Lock()
        self._idle_conns: deque[sqlite3.Connection] = deque()
        self._all_conns: set[sqlite3.Connection] = set()
        self._closing = False
        self._indexes_ensured = False
        self._finalizer = weakref.finalize(
            self,
            _close_conns_finalizer,
            self._conn_lock,
            self._all_conns,
        )

    def initialize(self) -> None:
        self.db_path.parent.mkdir(parents=True, exist_ok=True)
        with self.connect() as conn:
            conn.executescript(SCHEMA_SQL)
            # Re-apply pragmas after executescript (which issues implicit commit)
            _apply_pragmas(conn)
            self._indexes_ensured = True

    def ensure_indexes(self) -> None:
        """Create any newly added performance indexes idempotently on pre-existing DBs."""
        if self._indexes_ensured or not self.db_path.exists():
            return
        with self._conn_lock:
            if self._indexes_ensured:
                return
            self._indexes_ensured = True
        try:
            with self.connect() as conn:
                conn.executescript(EXTRA_INDEXES_SQL)
                _apply_pragmas(conn)
        except sqlite3.OperationalError:
            # Database has not had SCHEMA_SQL executed yet
            self._indexes_ensured = False

    def _open_new_conn(self) -> sqlite3.Connection:
        self.db_path.parent.mkdir(parents=True, exist_ok=True)
        conn = sqlite3.connect(
            str(self.db_path),
            timeout=5.0,
            isolation_level=None,
            check_same_thread=False,
        )
        conn.row_factory = sqlite3.Row
        _apply_pragmas(conn)
        return conn

    def _close_single_conn(self, conn: sqlite3.Connection) -> None:
        try:
            if not conn.in_transaction:
                conn.execute("PRAGMA optimize;")
        except Exception:
            pass
        try:
            conn.close()
        except Exception:
            pass

    def _acquire_conn(self) -> sqlite3.Connection:
        depth = int(getattr(self._local, "depth", 0))
        existing: sqlite3.Connection | None = getattr(self._local, "conn", None)
        if depth > 0 and existing is not None:
            self._local.depth = depth + 1
            return existing

        conn: sqlite3.Connection | None = None
        with self._conn_lock:
            while self._idle_conns:
                cand = self._idle_conns.pop()
                if cand in self._all_conns:
                    conn = cand
                    break

        if conn is None:
            conn = self._open_new_conn()
            with self._conn_lock:
                self._all_conns.add(conn)

        self._local.conn = conn
        self._local.depth = 1
        return conn

    def _release_conn(self, conn: sqlite3.Connection) -> None:
        depth = int(getattr(self._local, "depth", 1)) - 1
        if depth > 0:
            self._local.depth = depth
            return

        self._local.depth = 0
        self._local.conn = None
        should_close = False
        with self._conn_lock:
            if self._closing or len(self._idle_conns) >= _MAX_IDLE_POOL_CONNS:
                self._all_conns.discard(conn)
                should_close = True
            elif conn in self._all_conns:
                self._idle_conns.append(conn)
            else:
                should_close = True

        if should_close:
            self._close_single_conn(conn)

    def close_all(self) -> None:
        """Close all idle connections immediately; checked-out queries close safely on release."""
        with self._conn_lock:
            self._closing = True
            idle_snapshot = list(self._idle_conns)
            self._idle_conns.clear()
            for conn in idle_snapshot:
                self._all_conns.discard(conn)
        for conn in idle_snapshot:
            self._close_single_conn(conn)

    @contextmanager
    def connect(self) -> Iterator[sqlite3.Connection]:
        conn = self._acquire_conn()
        try:
            yield conn
        except Exception:
            if conn.in_transaction and int(getattr(self._local, "depth", 1)) <= 1:
                try:
                    conn.execute("ROLLBACK")
                except Exception:
                    pass
            raise
        finally:
            self._release_conn(conn)

    @contextmanager
    def transaction(self) -> Iterator[sqlite3.Connection]:
        conn = self._acquire_conn()
        nested = bool(conn.in_transaction)
        sp_name = ""
        try:
            if nested:
                depth = getattr(self._local, "tx_depth", 0) + 1
                self._local.tx_depth = depth
                sp_name = f"na_sp_{depth}"
                conn.execute(f"SAVEPOINT {sp_name}")
            else:
                self._local.tx_depth = 0
                conn.execute("BEGIN IMMEDIATE")
            try:
                yield conn
                if nested:
                    conn.execute(f"RELEASE SAVEPOINT {sp_name}")
                elif conn.in_transaction:
                    conn.execute("COMMIT")
            except Exception:
                if nested:
                    try:
                        conn.execute(f"ROLLBACK TO SAVEPOINT {sp_name}")
                        conn.execute(f"RELEASE SAVEPOINT {sp_name}")
                    except Exception:
                        pass
                elif conn.in_transaction:
                    try:
                        conn.execute("ROLLBACK")
                    except Exception:
                        pass
                raise
            finally:
                if nested:
                    self._local.tx_depth = max(0, getattr(self._local, "tx_depth", 1) - 1)
        finally:
            self._release_conn(conn)

    # ------------------------------------------------------------------
    # Stats & Scope helpers
    # ------------------------------------------------------------------
    @staticmethod
    def read_stats_readonly(notebook_root: Path) -> dict[str, int]:
        """Read notebook counts using a short-lived minimal connection without keeping a pool open."""
        db_path = notebook_root.resolve() / ".notebook" / "index.sqlite"
        if not db_path.exists():
            return {"source_count": 0, "note_count": 0, "studio_count": 0}
        conn = sqlite3.connect(str(db_path), timeout=3.0)
        try:
            conn.row_factory = sqlite3.Row
            conn.execute("PRAGMA busy_timeout = 3000;")
            conn.execute("PRAGMA cache_size = -500;")
            rows = conn.execute(
                "SELECT zone, COUNT(*) AS cnt FROM documents GROUP BY zone"
            ).fetchall()
            counts = {r["zone"]: int(r["cnt"]) for r in rows}
            studio_art_cnt = conn.execute(
                "SELECT COUNT(*) AS cnt FROM studio_artifacts"
            ).fetchone()["cnt"]
            return {
                "source_count": counts.get("sources", 0),
                "note_count": counts.get("notes", 0),
                "studio_count": max(counts.get("studio", 0), int(studio_art_cnt)),
            }
        except sqlite3.OperationalError:
            return {"source_count": 0, "note_count": 0, "studio_count": 0}
        finally:
            conn.close()

    def get_stats(self) -> dict[str, int]:
        if not self.db_path.exists():
            return {"source_count": 0, "note_count": 0, "studio_count": 0}
        with self.connect() as conn:
            rows = conn.execute(
                "SELECT zone, COUNT(*) AS cnt FROM documents GROUP BY zone"
            ).fetchall()
            counts = {r["zone"]: int(r["cnt"]) for r in rows}
            studio_art_cnt = conn.execute(
                "SELECT COUNT(*) AS cnt FROM studio_artifacts"
            ).fetchone()["cnt"]
        return {
            "source_count": counts.get("sources", 0),
            "note_count": counts.get("notes", 0),
            "studio_count": max(counts.get("studio", 0), int(studio_art_cnt)),
        }

    def get_scope_summary(self, zero_loss_token_limit: int = 48000) -> dict[str, Any]:
        with self.connect() as conn:
            rows = conn.execute(
                """
                SELECT id, token_count FROM documents
                WHERE selected_in_scope = 1 AND zone IN ('sources', 'notes')
                ORDER BY created_at ASC
                """
            ).fetchall()
        selected_ids = [r["id"] for r in rows]
        total_tokens = sum(int(r["token_count"] or 0) for r in rows)
        recommended_mode = "zero_loss" if total_tokens <= zero_loss_token_limit else "tree_hybrid"
        return {
            "selected_source_ids": selected_ids,
            "selected_count": len(selected_ids),
            "total_tokens": total_tokens,
            "recommended_mode": recommended_mode,
        }

    # ------------------------------------------------------------------
    # Document & Index CRUD
    # ------------------------------------------------------------------
    def upsert_document_placeholder(
        self,
        *,
        doc_id: str,
        rel_path: str,
        zone: str,
        name: str,
        file_ext: str,
        sha256: str,
        size_bytes: int,
        mtime_ns: int,
        index_status: str = "indexing",
        selected_in_scope: int = 1,
    ) -> dict[str, Any]:
        now = utc_now_iso()
        with self.transaction() as conn:
            existing = conn.execute(
                "SELECT id, created_at, selected_in_scope FROM documents WHERE rel_path = ?",
                (rel_path,),
            ).fetchone()
            if existing:
                actual_id = existing["id"]
                conn.execute(
                    """
                    UPDATE documents
                    SET zone = ?, name = ?, file_ext = ?, sha256 = ?, size_bytes = ?,
                        mtime_ns = ?, index_status = ?, error_message = NULL, updated_at = ?
                    WHERE id = ?
                    """,
                    (zone, name, file_ext, sha256, size_bytes, mtime_ns, index_status, now, actual_id),
                )
            else:
                actual_id = doc_id
                conn.execute(
                    """
                    INSERT INTO documents (
                        id, rel_path, zone, name, file_ext, sha256, size_bytes, mtime_ns,
                        page_count, token_count, index_status, scanned_pages_json,
                        error_message, selected_in_scope, created_at, updated_at
                    ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, 0, 0, ?, '[]', NULL, ?, ?, ?)
                    """,
                    (
                        actual_id,
                        rel_path,
                        zone,
                        name,
                        file_ext,
                        sha256,
                        size_bytes,
                        mtime_ns,
                        index_status,
                        selected_in_scope,
                        now,
                        now,
                    ),
                )
            row = conn.execute("SELECT * FROM documents WHERE id = ?", (actual_id,)).fetchone()
        return self._doc_row_to_dict(row)

    def save_parsed_index(
        self,
        *,
        document_id: str,
        sha256: str,
        size_bytes: int,
        mtime_ns: int,
        page_count: int,
        token_count: int,
        index_status: str,
        scanned_pages: list[int],
        error_message: str | None,
        units: list[dict[str, Any]],
        tree_nodes: list[dict[str, Any]],
        wikilinks: list[dict[str, str]],
    ) -> None:
        now = utc_now_iso()
        with self.transaction() as conn:
            conn.execute("DELETE FROM source_units_fts WHERE document_id = ?", (document_id,))
            conn.execute("DELETE FROM source_units WHERE document_id = ?", (document_id,))
            conn.execute("DELETE FROM doc_tree_nodes WHERE document_id = ?", (document_id,))
            conn.execute("DELETE FROM wikilinks WHERE source_doc_id = ?", (document_id,))

            conn.execute(
                """
                UPDATE documents
                SET sha256 = ?, size_bytes = ?, mtime_ns = ?, page_count = ?, token_count = ?,
                    index_status = ?, scanned_pages_json = ?, error_message = ?, updated_at = ?
                WHERE id = ?
                """,
                (
                    sha256,
                    size_bytes,
                    mtime_ns,
                    page_count,
                    token_count,
                    index_status,
                    json.dumps(scanned_pages),
                    error_message,
                    now,
                    document_id,
                ),
            )

            if units:
                unit_rows = []
                fts_rows = []
                for u in units:
                    bbox_json = json.dumps(u["bbox"]) if u.get("bbox") is not None else None
                    unit_rows.append(
                        (
                            u["id"],
                            document_id,
                            u["anchor_code"],
                            u["unit_index"],
                            u["unit_type"],
                            u["page_no"],
                            u["heading_path"],
                            bbox_json,
                            u["content"],
                            u["token_count"],
                        )
                    )
                    fts_rows.append((u["id"], document_id, u["heading_path"], u["content"]))
                conn.executemany(
                    """
                    INSERT INTO source_units (
                        id, document_id, anchor_code, unit_index, unit_type,
                        page_no, heading_path, bbox_json, content, token_count
                    ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
                    """,
                    unit_rows,
                )
                conn.executemany(
                    """
                    INSERT INTO source_units_fts (unit_id, document_id, heading_path, content)
                    VALUES (?, ?, ?, ?)
                    """,
                    fts_rows,
                )

            if tree_nodes:
                conn.executemany(
                    """
                    INSERT INTO doc_tree_nodes (
                        id, document_id, parent_id, title, level,
                        page_start, page_end, summary, token_count, sort_order
                    ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
                    """,
                    [
                        (
                            node["id"],
                            document_id,
                            node.get("parent_id"),
                            node["title"],
                            node["level"],
                            node["page_start"],
                            node["page_end"],
                            node.get("summary", ""),
                            node.get("token_count", 0),
                            node.get("sort_order", 0),
                        )
                        for node in tree_nodes
                    ],
                )

            if wikilinks:
                conn.executemany(
                    """
                    INSERT INTO wikilinks (source_doc_id, target_raw, target_doc_id, context_snippet)
                    VALUES (?, ?, NULL, ?)
                    """,
                    [
                        (document_id, wl["target_raw"], wl.get("context_snippet", ""))
                        for wl in wikilinks
                    ],
                )

            self._resolve_wikilinks_in_conn(conn)

    def mark_document_failed(self, document_id: str, error_message: str) -> None:
        now = utc_now_iso()
        with self.transaction() as conn:
            conn.execute(
                """
                UPDATE documents
                SET index_status = 'failed', error_message = ?, updated_at = ?
                WHERE id = ?
                """,
                (error_message, now, document_id),
            )

    def delete_document_by_id(self, document_id: str) -> None:
        with self.transaction() as conn:
            conn.execute("DELETE FROM source_units_fts WHERE document_id = ?", (document_id,))
            conn.execute("DELETE FROM documents WHERE id = ?", (document_id,))
            self._resolve_wikilinks_in_conn(conn)

    def get_document_shas_by_prefix(self, rel_path: str) -> list[str]:
        """Collect distinct SHA-256 hashes for rel_path or folder prefix rel_path/."""
        prefix_like = f"{_escape_like(rel_path)}/%"
        with self.connect() as conn:
            rows = conn.execute(
                "SELECT DISTINCT sha256 FROM documents WHERE (rel_path = ? OR rel_path LIKE ? ESCAPE '\\') AND sha256 != ''",
                (rel_path, prefix_like),
            ).fetchall()
        return [str(r["sha256"]) for r in rows if r["sha256"]]

    def update_document_status(
        self,
        document_id: str,
        index_status: str,
        error_message: str | None = None,
    ) -> None:
        now = utc_now_iso()
        with self.transaction() as conn:
            conn.execute(
                """
                UPDATE documents
                SET index_status = ?, error_message = ?, updated_at = ?
                WHERE id = ?
                """,
                (index_status, error_message, now, document_id),
            )

    def delete_documents_by_prefix(self, rel_path: str) -> list[str]:
        """Delete exact rel_path or all child documents under folder prefix rel_path/."""
        prefix_like = f"{_escape_like(rel_path)}/%"
        with self.transaction() as conn:
            rows = conn.execute(
                "SELECT id FROM documents WHERE rel_path = ? OR rel_path LIKE ? ESCAPE '\\'",
                (rel_path, prefix_like),
            ).fetchall()
            doc_ids = [r["id"] for r in rows]
            if doc_ids:
                placeholders = ",".join("?" for _ in doc_ids)
                conn.execute(f"DELETE FROM source_units_fts WHERE document_id IN ({placeholders})", doc_ids)
                conn.execute(f"DELETE FROM documents WHERE id IN ({placeholders})", doc_ids)
                self._resolve_wikilinks_in_conn(conn)
            conn.execute(
                "DELETE FROM studio_artifacts WHERE rel_path = ? OR rel_path LIKE ? ESCAPE '\\'",
                (rel_path, prefix_like),
            )
            conn.execute(
                "UPDATE studio_artifacts SET export_rel_path = NULL WHERE export_rel_path = ? OR export_rel_path LIKE ? ESCAPE '\\'",
                (rel_path, prefix_like),
            )
        return doc_ids

    def rename_paths(self, old_rel_path: str, new_rel_path: str, *, new_zone: str) -> None:
        now = utc_now_iso()
        old_prefix_like = f"{_escape_like(old_rel_path)}/%"
        with self.transaction() as conn:
            rows = conn.execute(
                "SELECT id, rel_path FROM documents WHERE rel_path = ? OR rel_path LIKE ? ESCAPE '\\'",
                (old_rel_path, old_prefix_like),
            ).fetchall()
            for r in rows:
                cur_path = r["rel_path"]
                if cur_path == old_rel_path:
                    updated_path = new_rel_path
                else:
                    updated_path = new_rel_path + cur_path[len(old_rel_path):]
                new_name = updated_path.rsplit("/", 1)[-1]
                new_ext = Path(new_name).suffix.lower()
                conn.execute(
                    """
                    UPDATE documents
                    SET rel_path = ?, zone = ?, name = ?, file_ext = ?, updated_at = ?
                    WHERE id = ?
                    """,
                    (updated_path, new_zone, new_name, new_ext, now, r["id"]),
                )
            art_rows = conn.execute(
                "SELECT id, rel_path, export_rel_path FROM studio_artifacts WHERE rel_path = ? OR rel_path LIKE ? ESCAPE '\\' OR export_rel_path = ? OR export_rel_path LIKE ? ESCAPE '\\'",
                (old_rel_path, old_prefix_like, old_rel_path, old_prefix_like),
            ).fetchall()
            for ar in art_rows:
                cur_ap = ar["rel_path"]
                updated_ap = (
                    new_rel_path
                    if cur_ap == old_rel_path
                    else (
                        new_rel_path + cur_ap[len(old_rel_path):]
                        if cur_ap.startswith(f"{old_rel_path}/")
                        else cur_ap
                    )
                )
                cur_exp = ar["export_rel_path"]
                updated_exp = cur_exp
                if cur_exp:
                    if cur_exp == old_rel_path:
                        updated_exp = new_rel_path
                    elif cur_exp.startswith(f"{old_rel_path}/"):
                        updated_exp = new_rel_path + cur_exp[len(old_rel_path):]
                conn.execute(
                    "UPDATE studio_artifacts SET rel_path = ?, export_rel_path = ?, updated_at = ? WHERE id = ?",
                    (updated_ap, updated_exp, now, ar["id"]),
                )
            self._resolve_wikilinks_in_conn(conn)

    def get_document(self, document_id: str) -> dict[str, Any] | None:
        with self.connect() as conn:
            row = conn.execute("SELECT * FROM documents WHERE id = ?", (document_id,)).fetchone()
        return self._doc_row_to_dict(row) if row else None

    def get_documents_by_ids(self, document_ids: list[str]) -> dict[str, dict[str, Any]]:
        """Batch fetch documents by ID preserving an id -> doc dict mapping."""
        unique_ids = list(dict.fromkeys(did for did in document_ids if did))
        if not unique_ids:
            return {}
        placeholders = ",".join("?" for _ in unique_ids)
        with self.connect() as conn:
            rows = conn.execute(
                f"SELECT * FROM documents WHERE id IN ({placeholders})",
                unique_ids,
            ).fetchall()
        return {r["id"]: self._doc_row_to_dict(r) for r in rows}

    def has_any_units(self, document_ids: list[str]) -> bool:
        """Fast existence check avoiding full unit hydration/JSON parsing."""
        if not document_ids:
            return False
        placeholders = ",".join("?" for _ in document_ids)
        with self.connect() as conn:
            row = conn.execute(
                f"SELECT 1 FROM source_units WHERE document_id IN ({placeholders}) LIMIT 1",
                document_ids,
            ).fetchone()
        return row is not None

    def get_document_by_rel_path(self, rel_path: str) -> dict[str, Any] | None:
        with self.connect() as conn:
            row = conn.execute("SELECT * FROM documents WHERE rel_path = ?", (rel_path,)).fetchone()
        return self._doc_row_to_dict(row) if row else None

    def list_documents(self, *, zone: str | None = None) -> list[dict[str, Any]]:
        with self.connect() as conn:
            if zone:
                rows = conn.execute(
                    "SELECT * FROM documents WHERE zone = ? ORDER BY rel_path ASC", (zone,)
                ).fetchall()
            else:
                rows = conn.execute("SELECT * FROM documents ORDER BY rel_path ASC").fetchall()
        return [self._doc_row_to_dict(r) for r in rows]

    def list_units(self, document_id: str) -> list[dict[str, Any]]:
        with self.connect() as conn:
            rows = conn.execute(
                "SELECT * FROM source_units WHERE document_id = ? ORDER BY unit_index ASC",
                (document_id,),
            ).fetchall()
        return [self._unit_row_to_dict(r) for r in rows]

    def list_unit_metadata(self, document_id: str) -> list[dict[str, Any]]:
        """Return lightweight unit metadata + 120-char prefix for low-RAM balanced sampling."""
        with self.connect() as conn:
            rows = conn.execute(
                """
                SELECT id, document_id, unit_index, unit_type, page_no,
                       heading_path, token_count, SUBSTR(content, 1, 120) AS content
                FROM source_units
                WHERE document_id = ?
                ORDER BY unit_index ASC
                """,
                (document_id,),
            ).fetchall()
        return [dict(r) for r in rows]

    def list_tree_nodes(self, document_id: str) -> list[dict[str, Any]]:
        with self.connect() as conn:
            rows = conn.execute(
                """
                SELECT id, document_id, parent_id, title, level, page_start, page_end,
                       summary, token_count, sort_order
                FROM doc_tree_nodes
                WHERE document_id = ?
                ORDER BY sort_order ASC
                """,
                (document_id,),
            ).fetchall()
        return [dict(r) for r in rows]

    def list_units_by_page_range(
        self,
        document_id: str,
        page_start: int,
        page_end: int,
    ) -> list[dict[str, Any]]:
        with self.connect() as conn:
            rows = conn.execute(
                """
                SELECT u.*, d.name AS document_name, d.file_ext AS document_file_ext,
                       d.rel_path AS document_rel_path
                FROM source_units u
                JOIN documents d ON d.id = u.document_id
                WHERE u.document_id = ? AND u.page_no >= ? AND u.page_no <= ?
                ORDER BY u.page_no ASC, u.unit_index ASC
                """,
                (document_id, page_start, page_end),
            ).fetchall()
        result: list[dict[str, Any]] = []
        for r in rows:
            item = self._unit_row_to_dict(r)
            item["document_name"] = r["document_name"]
            item["document_file_ext"] = r["document_file_ext"]
            item["document_rel_path"] = r["document_rel_path"]
            result.append(item)
        return result

    # ------------------------------------------------------------------
    # Vision Cache & Incremental Vision Units
    # ------------------------------------------------------------------
    def get_vision_cache(
        self,
        doc_sha256: str,
        page_no: int,
        model_id: str,
    ) -> dict[str, Any] | None:
        with self.connect() as conn:
            row = conn.execute(
                """
                SELECT * FROM vision_cache
                WHERE doc_sha256 = ? AND page_no = ? AND model_id = ?
                """,
                (doc_sha256, int(page_no), model_id),
            ).fetchone()
        return dict(row) if row else None

    def put_vision_cache(
        self,
        *,
        doc_sha256: str,
        page_no: int,
        model_id: str,
        image_rel_path: str,
        markdown_text: str,
        prompt_tokens: int = 0,
    ) -> None:
        now = utc_now_iso()
        with self.transaction() as conn:
            conn.execute(
                """
                INSERT INTO vision_cache (
                    doc_sha256, page_no, model_id, image_rel_path,
                    markdown_text, prompt_tokens, created_at
                ) VALUES (?, ?, ?, ?, ?, ?, ?)
                ON CONFLICT(doc_sha256, page_no, model_id) DO UPDATE SET
                    image_rel_path = excluded.image_rel_path,
                    markdown_text = excluded.markdown_text,
                    prompt_tokens = excluded.prompt_tokens,
                    created_at = excluded.created_at
                """,
                (
                    doc_sha256,
                    int(page_no),
                    model_id,
                    image_rel_path,
                    markdown_text,
                    int(prompt_tokens),
                    now,
                ),
            )

    def upsert_vision_units(
        self,
        *,
        document_id: str,
        vision_units: list[dict[str, Any]],
        processed_pages: list[int],
    ) -> dict[str, Any]:
        """Replace vision_desc units for processed_pages, sync FTS5, and refresh doc status."""
        now = utc_now_iso()
        processed_set = {int(p) for p in processed_pages}
        with self.transaction() as conn:
            doc_row = conn.execute(
                "SELECT * FROM documents WHERE id = ?",
                (document_id,),
            ).fetchone()
            if doc_row is None:
                raise ValueError(f"Document not found: {document_id}")

            if processed_set:
                placeholders = ",".join("?" for _ in processed_set)
                old_rows = conn.execute(
                    f"""
                    SELECT id FROM source_units
                    WHERE document_id = ? AND unit_type = 'vision_desc'
                      AND page_no IN ({placeholders})
                    """,
                    [document_id, *sorted(processed_set)],
                ).fetchall()
                old_ids = [r["id"] for r in old_rows]
                if old_ids:
                    id_ph = ",".join("?" for _ in old_ids)
                    conn.execute(f"DELETE FROM source_units_fts WHERE unit_id IN ({id_ph})", old_ids)
                    conn.execute(f"DELETE FROM source_units WHERE id IN ({id_ph})", old_ids)

            max_idx_row = conn.execute(
                "SELECT COALESCE(MAX(unit_index), -1) AS max_idx FROM source_units WHERE document_id = ?",
                (document_id,),
            ).fetchone()
            next_idx = int(max_idx_row["max_idx"]) + 1

            if vision_units:
                new_ids = [u["id"] for u in vision_units]
                nid_ph = ",".join("?" for _ in new_ids)
                conn.execute(f"DELETE FROM source_units_fts WHERE unit_id IN ({nid_ph})", new_ids)
                conn.execute(f"DELETE FROM source_units WHERE id IN ({nid_ph})", new_ids)
                unit_rows = []
                fts_rows = []
                for u in vision_units:
                    unit_id = u["id"]
                    bbox_json = json.dumps(u["bbox"]) if u.get("bbox") is not None else None
                    unit_rows.append(
                        (
                            unit_id,
                            document_id,
                            u["anchor_code"],
                            next_idx,
                            int(u["page_no"]),
                            u.get("heading_path", ""),
                            bbox_json,
                            u["content"],
                            int(u["token_count"]),
                        )
                    )
                    fts_rows.append((unit_id, document_id, u.get("heading_path", ""), u["content"]))
                    next_idx += 1
                conn.executemany(
                    """
                    INSERT INTO source_units (
                        id, document_id, anchor_code, unit_index, unit_type,
                        page_no, heading_path, bbox_json, content, token_count
                    ) VALUES (?, ?, ?, ?, 'vision_desc', ?, ?, ?, ?, ?)
                    """,
                    unit_rows,
                )
                conn.executemany(
                    """
                    INSERT INTO source_units_fts (unit_id, document_id, heading_path, content)
                    VALUES (?, ?, ?, ?)
                    """,
                    fts_rows,
                )

            total_tok_row = conn.execute(
                "SELECT COALESCE(SUM(token_count), 0) AS total FROM source_units WHERE document_id = ?",
                (document_id,),
            ).fetchone()
            total_tokens = int(total_tok_row["total"] or 0)

            current_scanned = json.loads(doc_row["scanned_pages_json"] or "[]")
            remaining_scanned = [int(p) for p in current_scanned if int(p) not in processed_set]
            new_status = "ready" if not remaining_scanned else "needs_vision"

            conn.execute(
                """
                UPDATE documents
                SET token_count = ?, scanned_pages_json = ?, index_status = ?,
                    error_message = NULL, updated_at = ?
                WHERE id = ?
                """,
                (
                    total_tokens,
                    json.dumps(remaining_scanned),
                    new_status,
                    now,
                    document_id,
                ),
            )
            updated_row = conn.execute(
                "SELECT * FROM documents WHERE id = ?",
                (document_id,),
            ).fetchone()
        return self._doc_row_to_dict(updated_row)

    def list_units_for_documents(self, document_ids: list[str]) -> list[dict[str, Any]]:
        if not document_ids:
            return []
        placeholders = ",".join("?" for _ in document_ids)
        with self.connect() as conn:
            rows = conn.execute(
                f"""
                SELECT u.*, d.name AS document_name, d.file_ext AS document_file_ext, d.rel_path AS document_rel_path
                FROM source_units u
                JOIN documents d ON d.id = u.document_id
                WHERE u.document_id IN ({placeholders})
                ORDER BY u.document_id, u.unit_index ASC
                """,
                document_ids,
            ).fetchall()
        result: list[dict[str, Any]] = []
        for r in rows:
            item = self._unit_row_to_dict(r)
            item["document_name"] = r["document_name"]
            item["document_file_ext"] = r["document_file_ext"]
            item["document_rel_path"] = r["document_rel_path"]
            result.append(item)
        return result

    def list_page_summary_units(self, document_id: str) -> list[dict[str, Any]]:
        """Return lightweight 1-unit-per-page summaries plus any speaker notes for fast viewer init."""
        with self.connect() as conn:
            rows = conn.execute(
                """
                WITH ranked AS (
                    SELECT id, document_id, anchor_code, unit_index, unit_type, page_no,
                           heading_path, SUBSTR(content, 1, 240) AS content, token_count,
                           ROW_NUMBER() OVER (PARTITION BY page_no ORDER BY unit_index ASC) AS rn
                    FROM source_units
                    WHERE document_id = ?
                )
                SELECT id, document_id, anchor_code, unit_index, unit_type, page_no,
                       heading_path, NULL AS bbox_json, content, token_count
                FROM ranked
                WHERE rn = 1 OR unit_type = 'slide_notes'
                ORDER BY unit_index ASC
                """,
                (document_id,),
            ).fetchall()
        return [self._unit_row_to_dict(r) for r in rows]

    def list_units_by_doc_indices(self, pairs: list[tuple[str, int]]) -> list[dict[str, Any]]:
        """Fetch only specific (document_id, unit_index) rows instead of scanning all scoped units."""
        by_doc: dict[str, set[int]] = {}
        for doc_id, idx in pairs:
            if doc_id and idx >= 0:
                by_doc.setdefault(doc_id, set()).add(int(idx))
        if not by_doc:
            return []
        result: list[dict[str, Any]] = []
        with self.connect() as conn:
            for doc_id, idx_set in by_doc.items():
                sorted_idx = sorted(idx_set)
                placeholders = ",".join("?" for _ in sorted_idx)
                rows = conn.execute(
                    f"""
                    SELECT u.*, d.name AS document_name, d.file_ext AS document_file_ext,
                           d.rel_path AS document_rel_path
                    FROM source_units u
                    JOIN documents d ON d.id = u.document_id
                    WHERE u.document_id = ? AND u.unit_index IN ({placeholders})
                    ORDER BY u.unit_index ASC
                    """,
                    [doc_id, *sorted_idx],
                ).fetchall()
                for r in rows:
                    item = self._unit_row_to_dict(r)
                    item["document_name"] = r["document_name"]
                    item["document_file_ext"] = r["document_file_ext"]
                    item["document_rel_path"] = r["document_rel_path"]
                    result.append(item)
        return result

    def list_units_by_ids(self, unit_ids: list[str]) -> dict[str, dict[str, Any]]:
        """Batch hydrate specific winning source_units with document metadata."""
        unique_ids = list(dict.fromkeys(uid for uid in unit_ids if uid))
        if not unique_ids:
            return {}
        placeholders = ",".join("?" for _ in unique_ids)
        with self.connect() as conn:
            rows = conn.execute(
                f"""
                SELECT u.*, d.name AS document_name, d.file_ext AS document_file_ext,
                       d.rel_path AS document_rel_path
                FROM source_units u
                JOIN documents d ON d.id = u.document_id
                WHERE u.id IN ({placeholders})
                """,
                unique_ids,
            ).fetchall()
        out: dict[str, dict[str, Any]] = {}
        for r in rows:
            item = self._unit_row_to_dict(r)
            item["document_name"] = r["document_name"]
            item["document_file_ext"] = r["document_file_ext"]
            item["document_rel_path"] = r["document_rel_path"]
            out[r["id"]] = item
        return out

    def cleanup_orphan_vision_cache(self, doc_sha256: str) -> list[str]:
        """Remove vision_cache rows for a SHA-256 no longer referenced by any document and return image paths."""
        if not doc_sha256:
            return []
        with self.transaction() as conn:
            still_used = conn.execute(
                "SELECT 1 FROM documents WHERE sha256 = ? LIMIT 1",
                (doc_sha256,),
            ).fetchone()
            if still_used is not None:
                return []
            rows = conn.execute(
                "SELECT image_rel_path FROM vision_cache WHERE doc_sha256 = ?",
                (doc_sha256,),
            ).fetchall()
            rel_paths = [str(r["image_rel_path"]) for r in rows if r["image_rel_path"]]
            if rows:
                conn.execute("DELETE FROM vision_cache WHERE doc_sha256 = ?", (doc_sha256,))
        return rel_paths

    def set_scope(self, source_ids: list[str], zero_loss_token_limit: int = 48000) -> dict[str, Any]:
        now = utc_now_iso()
        with self.transaction() as conn:
            conn.execute("UPDATE documents SET selected_in_scope = 0, updated_at = ?", (now,))
            if source_ids:
                placeholders = ",".join("?" for _ in source_ids)
                conn.execute(
                    f"UPDATE documents SET selected_in_scope = 1, updated_at = ? WHERE id IN ({placeholders})",
                    [now, *source_ids],
                )
        return self.get_scope_summary(zero_loss_token_limit=zero_loss_token_limit)

    def get_note_links(self, document_id: str) -> tuple[list[dict[str, Any]], list[dict[str, Any]]]:
        with self.connect() as conn:
            out_rows = conn.execute(
                """
                SELECT target_raw, target_doc_id
                FROM wikilinks
                WHERE source_doc_id = ?
                ORDER BY id ASC
                """,
                (document_id,),
            ).fetchall()
            back_rows = conn.execute(
                """
                SELECT w.source_doc_id, d.name AS source_title, w.context_snippet AS snippet
                FROM wikilinks w
                JOIN documents d ON d.id = w.source_doc_id
                WHERE w.target_doc_id = ?
                ORDER BY w.id ASC
                """,
                (document_id,),
            ).fetchall()
        outgoing = [
            {"target_raw": r["target_raw"], "target_doc_id": r["target_doc_id"]} for r in out_rows
        ]
        backlinks = [
            {
                "source_doc_id": r["source_doc_id"],
                "source_title": r["source_title"],
                "snippet": r["snippet"],
            }
            for r in back_rows
        ]
        return outgoing, backlinks

    def list_all_wikilinks(self) -> list[dict[str, Any]]:
        with self.connect() as conn:
            rows = conn.execute(
                """
                SELECT id, source_doc_id, target_raw, target_doc_id, context_snippet
                FROM wikilinks
                ORDER BY id ASC
                """
            ).fetchall()
        return [
            {
                "id": int(r["id"]),
                "source_doc_id": r["source_doc_id"],
                "target_raw": r["target_raw"],
                "target_doc_id": r["target_doc_id"],
                "context_snippet": r["context_snippet"] or "",
            }
            for r in rows
        ]

    # ------------------------------------------------------------------
    # Optional Cloud Unit Embeddings CRUD (Phase 3A)
    # ------------------------------------------------------------------
    def upsert_unit_embeddings(
        self,
        *,
        model_id: str,
        items: list[tuple[str, int, bytes]],
    ) -> int:
        """Batch upsert (unit_id, dim, float32_blob) records for model_id."""
        if not items:
            return 0
        now = utc_now_iso()
        with self.transaction() as conn:
            conn.executemany(
                """
                INSERT INTO unit_embeddings (unit_id, model_id, dim, vector_blob, created_at)
                VALUES (?, ?, ?, ?, ?)
                ON CONFLICT(unit_id, model_id) DO UPDATE SET
                    dim = excluded.dim,
                    vector_blob = excluded.vector_blob,
                    created_at = excluded.created_at
                """,
                [(unit_id, model_id, int(dim), blob, now) for unit_id, dim, blob in items],
            )
        return len(items)

    def delete_embeddings_for_document(
        self,
        document_id: str,
        *,
        model_id: str | None = None,
    ) -> int:
        with self.transaction() as conn:
            if model_id:
                cur = conn.execute(
                    """
                    DELETE FROM unit_embeddings
                    WHERE model_id = ?
                      AND unit_id IN (SELECT id FROM source_units WHERE document_id = ?)
                    """,
                    (model_id, document_id),
                )
            else:
                cur = conn.execute(
                    """
                    DELETE FROM unit_embeddings
                    WHERE unit_id IN (SELECT id FROM source_units WHERE document_id = ?)
                    """,
                    (document_id,),
                )
        return int(cur.rowcount or 0)

    def list_units_missing_embeddings(
        self,
        *,
        model_id: str,
        document_ids: list[str] | None = None,
        force: bool = False,
        limit: int | None = None,
    ) -> list[dict[str, Any]]:
        """Return source_units in sources/notes needing embeddings for model_id."""
        params: list[Any] = []
        where_clauses = ["d.zone IN ('sources', 'notes')", "d.index_status IN ('ready', 'needs_vision')"]
        if document_ids is not None:
            if not document_ids:
                return []
            placeholders = ",".join("?" for _ in document_ids)
            where_clauses.append(f"u.document_id IN ({placeholders})")
            params.extend(document_ids)

        limit_sql = ""
        if limit is not None and limit > 0:
            limit_sql = f" LIMIT {int(limit)}"

        if force:
            sql = f"""
                SELECT u.*, d.name AS document_name, d.file_ext AS document_file_ext,
                       d.rel_path AS document_rel_path
                FROM source_units u
                JOIN documents d ON d.id = u.document_id
                WHERE {' AND '.join(where_clauses)}
                ORDER BY u.document_id ASC, u.unit_index ASC{limit_sql}
            """
        else:
            sql = f"""
                SELECT u.*, d.name AS document_name, d.file_ext AS document_file_ext,
                       d.rel_path AS document_rel_path
                FROM source_units u
                JOIN documents d ON d.id = u.document_id
                LEFT JOIN unit_embeddings e ON e.unit_id = u.id AND e.model_id = ?
                WHERE e.unit_id IS NULL AND {' AND '.join(where_clauses)}
                ORDER BY u.document_id ASC, u.unit_index ASC{limit_sql}
            """
            params = [model_id, *params]

        with self.connect() as conn:
            rows = conn.execute(sql, params).fetchall()
        result: list[dict[str, Any]] = []
        for r in rows:
            item = self._unit_row_to_dict(r)
            item["document_name"] = r["document_name"]
            item["document_file_ext"] = r["document_file_ext"]
            item["document_rel_path"] = r["document_rel_path"]
            result.append(item)
        return result

    def list_units_for_documents_budgeted(
        self,
        document_ids: list[str],
        token_budget: int,
    ) -> list[dict[str, Any]]:
        """Stream units from SQLite and stop as soon as token_budget is filled."""
        if not document_ids or token_budget <= 0:
            return []
        placeholders = ",".join("?" for _ in document_ids)
        selected: list[dict[str, Any]] = []
        remaining = int(token_budget)
        with self.connect() as conn:
            cursor = conn.execute(
                f"""
                SELECT u.*, d.name AS document_name, d.file_ext AS document_file_ext,
                       d.rel_path AS document_rel_path
                FROM source_units u
                JOIN documents d ON d.id = u.document_id
                WHERE u.document_id IN ({placeholders})
                ORDER BY u.document_id ASC, u.unit_index ASC
                """,
                document_ids,
            )
            while True:
                batch = cursor.fetchmany(128)
                if not batch:
                    break
                for r in batch:
                    item = self._unit_row_to_dict(r)
                    item["document_name"] = r["document_name"]
                    item["document_file_ext"] = r["document_file_ext"]
                    item["document_rel_path"] = r["document_rel_path"]
                    tok = int(item.get("token_count") or 0)
                    if remaining - tok < 0 and selected:
                        return selected
                    selected.append(item)
                    remaining -= tok
        return selected

    def iter_unit_embedding_blobs_for_documents(
        self,
        *,
        document_ids: list[str],
        model_id: str,
        batch_size: int = 256,
    ):
        """Stream compact (unit_id, document_id, unit_index, dim, vector_blob) tuples without materializing all blobs."""
        if not document_ids or not model_id:
            return
        placeholders = ",".join("?" for _ in document_ids)
        with self.connect() as conn:
            cursor = conn.execute(
                f"""
                SELECT u.id AS unit_id, u.document_id, u.unit_index, e.dim, e.vector_blob
                FROM unit_embeddings e
                JOIN source_units u ON u.id = e.unit_id
                WHERE e.model_id = ?
                  AND u.document_id IN ({placeholders})
                """,
                [model_id, *document_ids],
            )
            while True:
                rows = cursor.fetchmany(batch_size)
                if not rows:
                    break
                for r in rows:
                    yield (
                        str(r["unit_id"]),
                        str(r["document_id"]),
                        int(r["unit_index"]),
                        int(r["dim"]),
                        bytes(r["vector_blob"]),
                    )

    def list_unit_embedding_blobs_for_documents(
        self,
        *,
        document_ids: list[str],
        model_id: str,
    ) -> list[tuple[str, str, int, int, bytes]]:
        """Fetch only compact (unit_id, document_id, unit_index, dim, vector_blob) tuples without text hydration."""
        return list(
            self.iter_unit_embedding_blobs_for_documents(
                document_ids=document_ids,
                model_id=model_id,
            )
        )

    def list_unit_embeddings_for_documents(
        self,
        *,
        document_ids: list[str],
        model_id: str,
    ) -> list[dict[str, Any]]:
        """Query stored embeddings strictly inside document_ids (code-level scope isolation)."""
        if not document_ids or not model_id:
            return []
        placeholders = ",".join("?" for _ in document_ids)
        with self.connect() as conn:
            rows = conn.execute(
                f"""
                SELECT u.*, d.name AS document_name, d.file_ext AS document_file_ext,
                       d.rel_path AS document_rel_path, e.dim, e.vector_blob
                FROM unit_embeddings e
                JOIN source_units u ON u.id = e.unit_id
                JOIN documents d ON d.id = u.document_id
                WHERE e.model_id = ?
                  AND u.document_id IN ({placeholders})
                ORDER BY u.document_id ASC, u.unit_index ASC
                """,
                [model_id, *document_ids],
            ).fetchall()
        result: list[dict[str, Any]] = []
        for r in rows:
            item = self._unit_row_to_dict(r)
            item["document_name"] = r["document_name"]
            item["document_file_ext"] = r["document_file_ext"]
            item["document_rel_path"] = r["document_rel_path"]
            item["dim"] = int(r["dim"])
            item["vector_blob"] = bytes(r["vector_blob"])
            result.append(item)
        return result

    def get_embedding_coverage(
        self,
        *,
        model_id: str | None,
        document_ids: list[str] | None = None,
    ) -> dict[str, Any]:
        """Compute lightweight unit embedding coverage without touching any remote API."""
        if not self.db_path.exists():
            return {"total_units": 0, "embedded_units": 0, "coverage": 0.0}

        params: list[Any] = []
        where_clauses = ["d.zone IN ('sources', 'notes')", "d.index_status IN ('ready', 'needs_vision')"]
        if document_ids is not None:
            if not document_ids:
                return {"total_units": 0, "embedded_units": 0, "coverage": 0.0}
            placeholders = ",".join("?" for _ in document_ids)
            where_clauses.append(f"u.document_id IN ({placeholders})")
            params.extend(document_ids)
        where_sql = " AND ".join(where_clauses)

        with self.connect() as conn:
            total_row = conn.execute(
                f"""
                SELECT COUNT(*) AS cnt
                FROM source_units u
                JOIN documents d ON d.id = u.document_id
                WHERE {where_sql}
                """,
                params,
            ).fetchone()
            total_units = int(total_row["cnt"] or 0) if total_row else 0

            embedded_units = 0
            if model_id and total_units > 0:
                emb_row = conn.execute(
                    f"""
                    SELECT COUNT(*) AS cnt
                    FROM unit_embeddings e
                    JOIN source_units u ON u.id = e.unit_id
                    JOIN documents d ON d.id = u.document_id
                    WHERE e.model_id = ? AND {where_sql}
                    """,
                    [model_id, *params],
                ).fetchone()
                embedded_units = int(emb_row["cnt"] or 0) if emb_row else 0

        coverage = round(embedded_units / total_units, 4) if total_units > 0 else 0.0
        return {
            "total_units": total_units,
            "embedded_units": embedded_units,
            "coverage": min(1.0, coverage),
        }

    # ------------------------------------------------------------------
    # Chat sessions, messages & usage logs
    # ------------------------------------------------------------------
    def create_session(self, session_id: str, title: str = "新对话") -> dict[str, Any]:
        now = utc_now_iso()
        with self.transaction() as conn:
            conn.execute(
                "INSERT INTO chat_sessions (id, title, created_at, updated_at) VALUES (?, ?, ?, ?)",
                (session_id, title, now, now),
            )
            row = conn.execute("SELECT * FROM chat_sessions WHERE id = ?", (session_id,)).fetchone()
        return dict(row)

    def list_sessions(self) -> list[dict[str, Any]]:
        with self.connect() as conn:
            rows = conn.execute(
                "SELECT * FROM chat_sessions ORDER BY updated_at DESC, created_at DESC"
            ).fetchall()
        return [dict(r) for r in rows]

    def get_session(self, session_id: str) -> dict[str, Any] | None:
        with self.connect() as conn:
            row = conn.execute("SELECT * FROM chat_sessions WHERE id = ?", (session_id,)).fetchone()
        return dict(row) if row else None

    def update_session_title(self, session_id: str, title: str) -> bool:
        cleaned = title.strip()[:60]
        if not cleaned:
            return False
        now = utc_now_iso()
        with self.transaction() as conn:
            cur = conn.execute(
                "UPDATE chat_sessions SET title = ?, updated_at = ? WHERE id = ?",
                (cleaned, now, session_id),
            )
        return cur.rowcount > 0

    def delete_session(self, session_id: str) -> bool:
        with self.transaction() as conn:
            cur = conn.execute("DELETE FROM chat_sessions WHERE id = ?", (session_id,))
        return cur.rowcount > 0

    def add_message(
        self,
        *,
        message_id: str,
        session_id: str,
        role: str,
        content: str,
        reasoning_content: str | None = None,
        scoped_source_ids: list[str] | None = None,
        grounding_mode: str | None = None,
        citations: list[dict[str, Any]] | None = None,
        critic_report: dict[str, Any] | None = None,
        provider_id: str | None = None,
        model_id: str | None = None,
        prompt_tokens: int = 0,
        completion_tokens: int = 0,
    ) -> dict[str, Any]:
        now = utc_now_iso()
        with self.transaction() as conn:
            conn.execute(
                """
                INSERT INTO chat_messages (
                    id, session_id, role, content, reasoning_content,
                    scoped_source_ids_json, grounding_mode, citations_json,
                    critic_report_json, provider_id, model_id,
                    prompt_tokens, completion_tokens, created_at
                ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
                """,
                (
                    message_id,
                    session_id,
                    role,
                    content,
                    reasoning_content,
                    json.dumps(scoped_source_ids or []),
                    grounding_mode,
                    json.dumps(citations or [], ensure_ascii=False),
                    json.dumps(critic_report, ensure_ascii=False) if critic_report is not None else None,
                    provider_id,
                    model_id,
                    prompt_tokens,
                    completion_tokens,
                    now,
                ),
            )
            conn.execute("UPDATE chat_sessions SET updated_at = ? WHERE id = ?", (now, session_id))
            row = conn.execute("SELECT * FROM chat_messages WHERE id = ?", (message_id,)).fetchone()
        return self._msg_row_to_dict(row)

    def list_messages(self, session_id: str) -> list[dict[str, Any]]:
        with self.connect() as conn:
            rows = conn.execute(
                "SELECT * FROM chat_messages WHERE session_id = ? ORDER BY created_at ASC, rowid ASC",
                (session_id,),
            ).fetchall()
        return [self._msg_row_to_dict(r) for r in rows]

    def list_recent_messages(self, session_id: str, limit: int = 7) -> list[dict[str, Any]]:
        """Fetch only the last N messages in chronological ascending order."""
        safe_limit = max(1, int(limit))
        with self.connect() as conn:
            rows = conn.execute(
                "SELECT * FROM chat_messages WHERE session_id = ? ORDER BY created_at DESC, rowid DESC LIMIT ?",
                (session_id, safe_limit),
            ).fetchall()
        rows.reverse()
        return [self._msg_row_to_dict(r) for r in rows]

    def get_message(self, message_id: str) -> dict[str, Any] | None:
        with self.connect() as conn:
            row = conn.execute("SELECT * FROM chat_messages WHERE id = ?", (message_id,)).fetchone()
        return self._msg_row_to_dict(row) if row else None

    def get_messages_by_ids(self, message_ids: list[str]) -> dict[str, dict[str, Any]]:
        """Batch fetch chat messages by ID."""
        unique_ids = list(dict.fromkeys(mid for mid in message_ids if mid))
        if not unique_ids:
            return {}
        placeholders = ",".join("?" for _ in unique_ids)
        with self.connect() as conn:
            rows = conn.execute(
                f"SELECT * FROM chat_messages WHERE id IN ({placeholders})",
                unique_ids,
            ).fetchall()
        return {r["id"]: self._msg_row_to_dict(r) for r in rows}

    def log_token_usage(
        self,
        *,
        task_type: str,
        provider_id: str,
        model_id: str,
        prompt_tokens: int,
        completion_tokens: int,
        estimated_cost_usd: float,
    ) -> None:
        now = utc_now_iso()
        with self.transaction() as conn:
            conn.execute(
                """
                INSERT INTO token_usage_logs (
                    task_type, provider_id, model_id, prompt_tokens,
                    completion_tokens, estimated_cost_usd, created_at
                ) VALUES (?, ?, ?, ?, ?, ?, ?)
                """,
                (
                    task_type,
                    provider_id,
                    model_id,
                    prompt_tokens,
                    completion_tokens,
                    estimated_cost_usd,
                    now,
                ),
            )

    def query_usage_since(self, since_iso: str) -> list[dict[str, Any]]:
        if not self.db_path.exists():
            return []
        with self.connect() as conn:
            rows = conn.execute(
                """
                SELECT provider_id,
                       COUNT(*) AS request_count,
                       SUM(prompt_tokens) AS prompt_tokens,
                       SUM(completion_tokens) AS completion_tokens,
                       SUM(estimated_cost_usd) AS estimated_cost_usd
                FROM token_usage_logs
                WHERE created_at >= ?
                GROUP BY provider_id
                """,
                (since_iso,),
            ).fetchall()
        return [
            {
                "provider_id": r["provider_id"],
                "request_count": int(r["request_count"] or 0),
                "prompt_tokens": int(r["prompt_tokens"] or 0),
                "completion_tokens": int(r["completion_tokens"] or 0),
                "estimated_cost_usd": float(r["estimated_cost_usd"] or 0.0),
            }
            for r in rows
        ]

    def query_usage_daily_since(self, since_iso: str) -> list[dict[str, Any]]:
        if not self.db_path.exists():
            return []
        with self.connect() as conn:
            rows = conn.execute(
                """
                SELECT substr(created_at, 1, 10) AS day,
                       task_type,
                       COUNT(*) AS request_count,
                       SUM(prompt_tokens) AS prompt_tokens,
                       SUM(completion_tokens) AS completion_tokens
                FROM token_usage_logs
                WHERE created_at >= ?
                GROUP BY day, task_type
                ORDER BY day ASC
                """,
                (since_iso,),
            ).fetchall()
        return [
            {
                "day": str(r["day"] or ""),
                "task_type": str(r["task_type"] or "chat"),
                "request_count": int(r["request_count"] or 0),
                "prompt_tokens": int(r["prompt_tokens"] or 0),
                "completion_tokens": int(r["completion_tokens"] or 0),
            }
            for r in rows
        ]

    # ------------------------------------------------------------------
    # Internal helpers
    # ------------------------------------------------------------------
    @staticmethod
    def _resolve_wikilinks_in_conn(conn: sqlite3.Connection) -> None:
        docs = conn.execute("SELECT id, name, rel_path FROM documents").fetchall()
        by_key: dict[str, str] = {}
        for d in docs:
            rel_no_ext = d["rel_path"].rsplit(".", 1)[0].lower()
            stem = Path(d["name"]).stem.lower()
            by_key[rel_no_ext] = d["id"]
            by_key[d["rel_path"].lower()] = d["id"]
            by_key[d["name"].lower()] = d["id"]
            by_key.setdefault(stem, d["id"])

        links = conn.execute("SELECT id, target_raw, target_doc_id FROM wikilinks").fetchall()
        updates: list[tuple[str | None, int]] = []
        for wl in links:
            raw = wl["target_raw"].split("|", 1)[0].split("#", 1)[0].strip().lower()
            target_id = by_key.get(raw) or by_key.get(f"notes/{raw}")
            if target_id != wl["target_doc_id"]:
                updates.append((target_id, wl["id"]))
        if updates:
            conn.executemany(
                "UPDATE wikilinks SET target_doc_id = ? WHERE id = ?",
                updates,
            )

    # ------------------------------------------------------------------
    # Studio Artifacts CRUD
    # ------------------------------------------------------------------
    @staticmethod
    def _studio_row_to_dict(row: sqlite3.Row) -> dict[str, Any]:
        return {
            "id": row["id"],
            "artifact_type": row["artifact_type"],
            "title": row["title"],
            "rel_path": row["rel_path"],
            "export_rel_path": row["export_rel_path"],
            "source_ids": json.loads(row["source_ids_json"] or "[]"),
            "status": row["status"],
            "meta": json.loads(row["meta_json"] or "{}"),
            "created_at": row["created_at"],
            "updated_at": row["updated_at"],
        }

    def list_studio_artifacts(self, artifact_type: str | None = None) -> list[dict[str, Any]]:
        with self.connect() as conn:
            if artifact_type:
                rows = conn.execute(
                    """
                    SELECT * FROM studio_artifacts
                    WHERE artifact_type = ?
                    ORDER BY updated_at DESC
                    """,
                    (artifact_type,),
                ).fetchall()
            else:
                rows = conn.execute(
                    "SELECT * FROM studio_artifacts ORDER BY updated_at DESC"
                ).fetchall()
        return [self._studio_row_to_dict(row) for row in rows]

    def get_studio_artifact(self, artifact_id: str) -> dict[str, Any] | None:
        with self.connect() as conn:
            row = conn.execute(
                "SELECT * FROM studio_artifacts WHERE id = ?",
                (artifact_id,),
            ).fetchone()
        return self._studio_row_to_dict(row) if row else None

    def upsert_studio_artifact(
        self,
        *,
        artifact_id: str,
        artifact_type: str,
        title: str,
        rel_path: str,
        export_rel_path: str | None = None,
        source_ids: list[str] | None = None,
        status: str = "ready",
        meta: dict[str, Any] | None = None,
    ) -> dict[str, Any]:
        now = utc_now_iso()
        with self.transaction() as conn:
            existing = conn.execute(
                "SELECT id FROM studio_artifacts WHERE id = ?",
                (artifact_id,),
            ).fetchone()
            if existing:
                conn.execute(
                    """
                    UPDATE studio_artifacts
                    SET artifact_type = ?, title = ?, rel_path = ?, export_rel_path = ?,
                        source_ids_json = ?, status = ?, meta_json = ?, updated_at = ?
                    WHERE id = ?
                    """,
                    (
                        artifact_type,
                        title,
                        rel_path,
                        export_rel_path,
                        json.dumps(source_ids or [], ensure_ascii=False),
                        status,
                        json.dumps(meta or {}, ensure_ascii=False),
                        now,
                        artifact_id,
                    ),
                )
            else:
                conn.execute(
                    """
                    INSERT INTO studio_artifacts (
                        id, artifact_type, title, rel_path, export_rel_path,
                        source_ids_json, status, meta_json, created_at, updated_at
                    ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
                    """,
                    (
                        artifact_id,
                        artifact_type,
                        title,
                        rel_path,
                        export_rel_path,
                        json.dumps(source_ids or [], ensure_ascii=False),
                        status,
                        json.dumps(meta or {}, ensure_ascii=False),
                        now,
                        now,
                    ),
                )
            row = conn.execute(
                "SELECT * FROM studio_artifacts WHERE id = ?",
                (artifact_id,),
            ).fetchone()
        return self._studio_row_to_dict(row)

    def update_studio_artifact(
        self,
        artifact_id: str,
        *,
        title: str | None = None,
        rel_path: str | None = None,
        export_rel_path: str | None = None,
        status: str | None = None,
        meta: dict[str, Any] | None = None,
        source_ids: list[str] | None = None,
    ) -> dict[str, Any] | None:
        now = utc_now_iso()
        with self.transaction() as conn:
            row = conn.execute(
                "SELECT * FROM studio_artifacts WHERE id = ?",
                (artifact_id,),
            ).fetchone()
            if row is None:
                return None
            new_title = title if title is not None else row["title"]
            new_rel = rel_path if rel_path is not None else row["rel_path"]
            new_export = export_rel_path if export_rel_path is not None else row["export_rel_path"]
            new_status = status if status is not None else row["status"]
            new_meta = (
                json.dumps(meta, ensure_ascii=False)
                if meta is not None
                else row["meta_json"]
            )
            new_sources = (
                json.dumps(source_ids, ensure_ascii=False)
                if source_ids is not None
                else row["source_ids_json"]
            )
            conn.execute(
                """
                UPDATE studio_artifacts
                SET title = ?, rel_path = ?, export_rel_path = ?, source_ids_json = ?,
                    status = ?, meta_json = ?, updated_at = ?
                WHERE id = ?
                """,
                (
                    new_title,
                    new_rel,
                    new_export,
                    new_sources,
                    new_status,
                    new_meta,
                    now,
                    artifact_id,
                ),
            )
            updated = conn.execute(
                "SELECT * FROM studio_artifacts WHERE id = ?",
                (artifact_id,),
            ).fetchone()
        return self._studio_row_to_dict(updated)

    def delete_studio_artifact(self, artifact_id: str) -> dict[str, Any] | None:
        with self.transaction() as conn:
            row = conn.execute(
                "SELECT * FROM studio_artifacts WHERE id = ?",
                (artifact_id,),
            ).fetchone()
            if row is None:
                return None
            conn.execute("DELETE FROM studio_artifacts WHERE id = ?", (artifact_id,))
        return self._studio_row_to_dict(row)

    @staticmethod
    def _doc_row_to_dict(row: sqlite3.Row) -> dict[str, Any]:
        return {
            "id": row["id"],
            "rel_path": row["rel_path"],
            "zone": row["zone"],
            "name": row["name"],
            "file_ext": row["file_ext"],
            "sha256": row["sha256"],
            "size_bytes": int(row["size_bytes"]),
            "mtime_ns": int(row["mtime_ns"]),
            "page_count": int(row["page_count"]),
            "token_count": int(row["token_count"]),
            "index_status": row["index_status"],
            "scanned_pages": json.loads(row["scanned_pages_json"] or "[]"),
            "error_message": row["error_message"],
            "selected_in_scope": bool(row["selected_in_scope"]),
            "created_at": row["created_at"],
            "updated_at": row["updated_at"],
        }

    @staticmethod
    def _unit_row_to_dict(row: sqlite3.Row) -> dict[str, Any]:
        bbox_raw = row["bbox_json"]
        return {
            "id": row["id"],
            "unit_id": row["id"],
            "document_id": row["document_id"],
            "anchor_code": row["anchor_code"],
            "unit_index": int(row["unit_index"]),
            "unit_type": row["unit_type"],
            "page_no": int(row["page_no"]),
            "heading_path": row["heading_path"],
            "bbox": json.loads(bbox_raw) if bbox_raw else None,
            "content": row["content"],
            "token_count": int(row["token_count"]),
        }

    @staticmethod
    def _msg_row_to_dict(row: sqlite3.Row) -> dict[str, Any]:
        critic_raw = row["critic_report_json"]
        return {
            "id": row["id"],
            "session_id": row["session_id"],
            "role": row["role"],
            "content": row["content"],
            "reasoning_content": row["reasoning_content"],
            "scoped_source_ids": json.loads(row["scoped_source_ids_json"] or "[]"),
            "grounding_mode": row["grounding_mode"],
            "citations": json.loads(row["citations_json"] or "[]"),
            "critic_report": json.loads(critic_raw) if critic_raw else None,
            "provider_id": row["provider_id"],
            "model_id": row["model_id"],
            "prompt_tokens": int(row["prompt_tokens"] or 0),
            "completion_tokens": int(row["completion_tokens"] or 0),
            "created_at": row["created_at"],
        }
