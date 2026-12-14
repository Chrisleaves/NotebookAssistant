"""SQLite FTS5 trigram full-text search with short-CJK LIKE fallback and strict scope enforcement."""

from __future__ import annotations

import json
import re
from typing import Any

from app.storage.sqlite_db import NotebookDB

_TERM_SPLIT_RE = re.compile(r"[\s,，。；;、！？?!：:()（）\[\]【】\"'`]+")


def _extract_query_terms(query: str) -> list[str]:
    raw_terms = [t.strip() for t in _TERM_SPLIT_RE.split(query.strip()) if t.strip()]
    seen: set[str] = set()
    terms: list[str] = []
    for t in raw_terms:
        key = t.lower()
        if key not in seen:
            seen.add(key)
            terms.append(t)
    return terms[:10]


def _build_fts5_match_expr(terms: list[str]) -> str | None:
    """Build a safe FTS5 MATCH expression using double-quoted terms >= 3 chars for trigram."""
    trigram_terms = [t for t in terms if len(t) >= 3]
    if not trigram_terms:
        return None
    escaped = ['"' + t.replace('"', '""') + '"' for t in trigram_terms]
    return " OR ".join(escaped)


def search_scoped_units(
    db: NotebookDB,
    query: str,
    scoped_source_ids: list[str],
    *,
    top_k: int = 12,
) -> list[dict[str, Any]]:
    """Search source_units strictly within scoped_source_ids using FTS5 trigram + LIKE fallback."""
    if not scoped_source_ids or not query.strip():
        return []

    terms = _extract_query_terms(query)
    if not terms:
        return []

    placeholders = ",".join("?" for _ in scoped_source_ids)
    hits_by_id: dict[str, dict[str, Any]] = {}

    def row_to_hit(r) -> dict[str, Any]:
        bbox_raw = r["bbox_json"]
        return {
            "id": r["id"],
            "unit_id": r["id"],
            "document_id": r["document_id"],
            "document_name": r["document_name"],
            "document_file_ext": r["document_file_ext"],
            "document_rel_path": r["document_rel_path"],
            "anchor_code": r["anchor_code"],
            "unit_index": int(r["unit_index"]),
            "unit_type": r["unit_type"],
            "page_no": int(r["page_no"]),
            "heading_path": r["heading_path"],
            "bbox": json.loads(bbox_raw) if bbox_raw else None,
            "content": r["content"],
            "token_count": int(r["token_count"]),
        }

    with db.connect() as conn:
        match_expr = _build_fts5_match_expr(terms)
        if match_expr:
            try:
                rows = conn.execute(
                    f"""
                    SELECT u.*, d.name AS document_name, d.file_ext AS document_file_ext,
                           d.rel_path AS document_rel_path
                    FROM source_units_fts f
                    JOIN source_units u ON u.id = f.unit_id
                    JOIN documents d ON d.id = u.document_id
                    WHERE source_units_fts MATCH ?
                      AND u.document_id IN ({placeholders})
                    ORDER BY bm25(source_units_fts) ASC
                    LIMIT ?
                    """,
                    [match_expr, *scoped_source_ids, top_k],
                ).fetchall()
                for r in rows:
                    hits_by_id[r["id"]] = row_to_hit(r)
            except Exception:
                pass

        # Fallback LIKE search only when FTS5 returned 0 hits or short (<3 char) terms exist
        has_short_terms = any(len(t) < 3 for t in terms)
        if len(hits_by_id) == 0 or (len(hits_by_id) < top_k and has_short_terms):
            remaining = top_k - len(hits_by_id)
            target_terms = [t for t in terms if len(t) < 3] if hits_by_id else terms
            like_clauses = " OR ".join("(u.content LIKE ? OR u.heading_path LIKE ?)" for _ in target_terms)
            like_params: list[Any] = []
            for t in target_terms:
                pat = f"%{t}%"
                like_params.extend([pat, pat])

            rows = conn.execute(
                f"""
                SELECT u.*, d.name AS document_name, d.file_ext AS document_file_ext,
                       d.rel_path AS document_rel_path
                FROM source_units u
                JOIN documents d ON d.id = u.document_id
                WHERE u.document_id IN ({placeholders})
                  AND ({like_clauses})
                ORDER BY u.document_id, u.unit_index ASC
                LIMIT ?
                """,
                [*scoped_source_ids, *like_params, remaining + len(hits_by_id)],
            ).fetchall()
            for r in rows:
                if r["id"] not in hits_by_id:
                    hits_by_id[r["id"]] = row_to_hit(r)
                    if len(hits_by_id) >= top_k:
                        break

    return list(hits_by_id.values())[:top_k]


def search_notebook_all(
    db: NotebookDB,
    query: str,
    *,
    limit: int = 30,
) -> list[dict[str, Any]]:
    """Search across all documents inside a single notebook (used by /api/v1/search/global)."""
    cleaned = query.strip()
    if not cleaned or not db.db_path.exists():
        return []

    terms = _extract_query_terms(cleaned)
    if not terms:
        return []

    results: list[dict[str, Any]] = []
    seen_pairs: set[tuple[str, int]] = set()

    with db.connect() as conn:
        match_expr = _build_fts5_match_expr(terms)
        if match_expr:
            try:
                rows = conn.execute(
                    """
                    SELECT d.id AS document_id, d.zone, d.rel_path, d.name AS title,
                           u.page_no, u.content
                    FROM source_units_fts f
                    JOIN source_units u ON u.id = f.unit_id
                    JOIN documents d ON d.id = u.document_id
                    WHERE source_units_fts MATCH ?
                    ORDER BY bm25(source_units_fts) ASC
                    LIMIT ?
                    """,
                    (match_expr, limit),
                ).fetchall()
                for r in rows:
                    key = (r["document_id"], int(r["page_no"]))
                    if key in seen_pairs:
                        continue
                    seen_pairs.add(key)
                    results.append(
                        {
                            "document_id": r["document_id"],
                            "zone": r["zone"],
                            "rel_path": r["rel_path"],
                            "title": r["title"],
                            "snippet": _make_snippet(r["content"], terms),
                            "page_no": int(r["page_no"]),
                        }
                    )
            except Exception:
                pass

        # Fast document-title match (tiny table) + gated full-text LIKE fallback only for 0 hits / short terms
        has_short_terms = any(len(t) < 3 for t in terms)
        if len(results) < limit:
            name_clauses = " OR ".join("d.name LIKE ?" for _ in terms)
            name_params = [f"%{t}%" for t in terms]
            title_rows = conn.execute(
                f"""
                SELECT d.id AS document_id, d.zone, d.rel_path, d.name AS title
                FROM documents d
                WHERE {name_clauses}
                ORDER BY d.updated_at DESC
                LIMIT ?
                """,
                [*name_params, limit],
            ).fetchall()
            for r in title_rows:
                key = (r["document_id"], 1)
                if key in seen_pairs:
                    continue
                seen_pairs.add(key)
                results.append(
                    {
                        "document_id": r["document_id"],
                        "zone": r["zone"],
                        "rel_path": r["rel_path"],
                        "title": r["title"],
                        "snippet": r["title"],
                        "page_no": 1,
                    }
                )
                if len(results) >= limit:
                    break

        if len(results) == 0 or (len(results) < limit and has_short_terms):
            target_terms = [t for t in terms if len(t) < 3] if results else terms
            like_clauses = " OR ".join(
                "(u.content LIKE ? OR u.heading_path LIKE ?)" for _ in target_terms
            )
            like_params: list[Any] = []
            for t in target_terms:
                pat = f"%{t}%"
                like_params.extend([pat, pat])

            rows = conn.execute(
                f"""
                SELECT d.id AS document_id, d.zone, d.rel_path, d.name AS title,
                       u.page_no, u.content
                FROM source_units u
                JOIN documents d ON d.id = u.document_id
                WHERE {like_clauses}
                ORDER BY d.updated_at DESC
                LIMIT ?
                """,
                [*like_params, limit * 2],
            ).fetchall()
            for r in rows:
                key = (r["document_id"], int(r["page_no"]))
                if key in seen_pairs:
                    continue
                seen_pairs.add(key)
                results.append(
                    {
                        "document_id": r["document_id"],
                        "zone": r["zone"],
                        "rel_path": r["rel_path"],
                        "title": r["title"],
                        "snippet": _make_snippet(r["content"], terms),
                        "page_no": int(r["page_no"]),
                    }
                )
                if len(results) >= limit:
                    break

    return results[:limit]


def _make_snippet(content: str, terms: list[str], max_len: int = 180) -> str:
    flat = " ".join(content.split())
    if len(flat) <= max_len:
        return flat
    lower = flat.lower()
    pos = -1
    for t in terms:
        idx = lower.find(t.lower())
        if idx != -1:
            pos = idx
            break
    if pos == -1:
        return flat[:max_len] + "..."
    start = max(0, pos - 40)
    end = min(len(flat), start + max_len)
    prefix = "..." if start > 0 else ""
    suffix = "..." if end < len(flat) else ""
    return f"{prefix}{flat[start:end]}{suffix}"
