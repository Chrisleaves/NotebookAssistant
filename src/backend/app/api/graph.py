"""Single-notebook Knowledge Graph View API (wikilinks, Studio provenance, and note citations)."""

from __future__ import annotations

import re
import threading
from pathlib import Path
from typing import Any

from fastapi import APIRouter, Depends, Query, Request

from app.api.deps import AppContainer, get_container, get_request_id, require_auth
from app.core.envelope import AppError, ok
from app.core.security import resolve_safe_path
from app.parsers.md_parser import extract_frontmatter_and_body

router = APIRouter(
    prefix="/api/v1/notebooks/{notebook_id}",
    tags=["graph"],
    dependencies=[Depends(require_auth)],
)

_CITATION_CONTEXT_RE = re.compile(r"(^\s*-\s*\[\d+\]|第\s*\d+\s*页|`S\d+-|\*\*[^*]+\.[A-Za-z0-9]{2,5}\*\*)")
_BOLD_DOC_REF_RE = re.compile(r"\*\*([^*\r\n]+?\.[A-Za-z0-9]{2,5})\*\*")
_REF_HEADING_RE = re.compile(r"^#{1,3}\s*参考出处\s*$")

_NOTE_PARSE_CACHE_LOCK = threading.Lock()
_NOTE_PARSE_CACHE: dict[
    tuple[str, int],
    tuple[str | None, str | None, list[tuple[str, str]]],
] = {}
_NOTE_PARSE_CACHE_MAX = 512


def _parse_note_citation_hints(
    abs_note: Path,
    mtime_ns: int,
) -> tuple[str | None, str | None, list[tuple[str, str]]]:
    """Extract (source_message_id, studio_artifact_id, [(doc_name_lower, ref_line), ...]) cached by mtime_ns."""
    cache_key = (str(abs_note), mtime_ns)
    with _NOTE_PARSE_CACHE_LOCK:
        cached = _NOTE_PARSE_CACHE.get(cache_key)
    if cached is not None:
        return cached

    raw_text = abs_note.read_text(encoding="utf-8", errors="ignore")
    meta, body, _ = extract_frontmatter_and_body(raw_text)

    raw_msg = meta.get("source_message_id")
    src_msg_id = raw_msg.strip() if isinstance(raw_msg, str) and raw_msg.strip() else None

    raw_art = meta.get("studio_artifact_id")
    studio_art_id = raw_art.strip() if isinstance(raw_art, str) and raw_art.strip() else None

    ref_matches: list[tuple[str, str]] = []
    for line in _extract_reference_lines(body):
        snippet = line[:200]
        for match in _BOLD_DOC_REF_RE.finditer(line):
            ref_matches.append((match.group(1).strip().lower(), snippet))

    result = (src_msg_id, studio_art_id, ref_matches)
    with _NOTE_PARSE_CACHE_LOCK:
        if len(_NOTE_PARSE_CACHE) >= _NOTE_PARSE_CACHE_MAX:
            _NOTE_PARSE_CACHE.pop(next(iter(_NOTE_PARSE_CACHE)))
        _NOTE_PARSE_CACHE[cache_key] = result
    return result


def _clean_wikilink_target(target_raw: str) -> str:
    return target_raw.split("|", 1)[0].split("#", 1)[0].strip()


def _extract_reference_lines(markdown_body: str) -> list[str]:
    """Extract bullet lines under `## 参考出处` section if present."""
    in_refs = False
    ref_lines: list[str] = []
    for line in markdown_body.splitlines():
        stripped = line.strip()
        if _REF_HEADING_RE.match(stripped):
            in_refs = True
            continue
        if in_refs:
            if stripped.startswith("#"):
                break
            if stripped:
                ref_lines.append(stripped)
    return ref_lines


def build_notebook_graph(
    *,
    notebook_id: str,
    nb_root: Path,
    db: Any,
    include_sources: bool = True,
    include_studio: bool = True,
    include_unresolved: bool = True,
) -> dict[str, Any]:
    """Aggregate documents, wikilinks, studio_artifacts, and note citations into a graph payload."""
    docs = db.list_documents()
    artifacts = db.list_studio_artifacts()
    wikilinks = db.list_all_wikilinks()

    nodes_by_id: dict[str, dict[str, Any]] = {}
    doc_id_to_canonical_id: dict[str, str] = {}

    # Index studio artifacts by rel_path / export_rel_path so document rows map to canonical art_* nodes
    art_by_rel: dict[str, dict[str, Any]] = {}
    for art in artifacts:
        art_rel = str(art.get("rel_path") or "")
        art_exp = str(art.get("export_rel_path") or "")
        if art_rel:
            art_by_rel[art_rel] = art
        if art_exp:
            art_by_rel[art_exp] = art

        nodes_by_id[art["id"]] = {
            "id": art["id"],
            "label": art["title"] or Path(art_rel).stem,
            "title": art["title"] or Path(art_rel).name,
            "kind": "studio",
            "zone": "studio",
            "rel_path": art_rel or None,
            "file_ext": Path(art_rel).suffix.lower() or ".json",
            "artifact_id": art["id"],
            "artifact_type": art["artifact_type"],
            "degree": 0,
            "in_degree": 0,
            "out_degree": 0,
            "exists": True,
        }

    source_docs_by_id: dict[str, dict[str, Any]] = {}
    source_docs_by_name_lower: dict[str, dict[str, Any]] = {}
    note_docs: list[dict[str, Any]] = []

    for doc in docs:
        rel_path = str(doc.get("rel_path") or "")
        zone = str(doc.get("zone") or "")

        # Exclude reusable PPTX template files under studio/templates/
        if rel_path.startswith("studio/templates/"):
            continue

        if zone == "studio":
            matched_art = art_by_rel.get(rel_path)
            if matched_art is not None:
                doc_id_to_canonical_id[doc["id"]] = matched_art["id"]
                continue
            # Unregistered studio file fallback (ignore binary exports if matched artifact absent)
            if doc["file_ext"] in (".pptx", ".docx", ".pdf"):
                continue
            doc_id_to_canonical_id[doc["id"]] = doc["id"]
            nodes_by_id[doc["id"]] = {
                "id": doc["id"],
                "label": Path(doc["name"]).stem,
                "title": doc["name"],
                "kind": "studio",
                "zone": "studio",
                "rel_path": rel_path,
                "file_ext": doc["file_ext"],
                "artifact_id": None,
                "artifact_type": None,
                "degree": 0,
                "in_degree": 0,
                "out_degree": 0,
                "exists": True,
            }
            continue

        kind = "note" if zone == "notes" else "source"
        doc_id_to_canonical_id[doc["id"]] = doc["id"]
        nodes_by_id[doc["id"]] = {
            "id": doc["id"],
            "label": Path(doc["name"]).stem,
            "title": doc["name"],
            "kind": kind,
            "zone": zone,
            "rel_path": rel_path,
            "file_ext": doc["file_ext"],
            "artifact_id": None,
            "artifact_type": None,
            "degree": 0,
            "in_degree": 0,
            "out_degree": 0,
            "exists": True,
        }
        if kind == "source":
            source_docs_by_id[doc["id"]] = doc
            source_docs_by_name_lower[doc["name"].lower()] = doc
        elif kind == "note":
            note_docs.append(doc)

    # Deduplicated edge store keyed by (source, target, kind)
    edges_map: dict[tuple[str, str, str], dict[str, Any]] = {}
    edge_seq = 0

    def add_edge(
        source: str,
        target: str,
        kind: str,
        *,
        target_raw: str | None = None,
        context_snippet: str = "",
    ) -> None:
        nonlocal edge_seq
        if not source or not target or source == target:
            return
        if source not in nodes_by_id or target not in nodes_by_id:
            return
        key = (source, target, kind)
        existing = edges_map.get(key)
        if existing is not None:
            if not existing["context_snippet"] and context_snippet:
                existing["context_snippet"] = context_snippet
            return
        edge_seq += 1
        edges_map[key] = {
            "id": f"edge_{kind}_{edge_seq}",
            "source": source,
            "target": target,
            "kind": kind,
            "target_raw": target_raw,
            "context_snippet": context_snippet[:240],
        }

    # 1. Wikilinks (resolved & unresolved targets)
    unresolved_id_by_key: dict[str, str] = {}
    for wl in wikilinks:
        src_canonical = doc_id_to_canonical_id.get(wl["source_doc_id"])
        if not src_canonical or src_canonical not in nodes_by_id:
            continue
        clean_target = _clean_wikilink_target(wl["target_raw"])
        if not clean_target:
            continue
        snippet = str(wl.get("context_snippet") or "").strip()

        target_doc_id = wl.get("target_doc_id")
        if target_doc_id:
            tgt_canonical = doc_id_to_canonical_id.get(target_doc_id)
            if not tgt_canonical or tgt_canonical not in nodes_by_id:
                continue
            tgt_node = nodes_by_id[tgt_canonical]
            src_node = nodes_by_id[src_canonical]
            if (
                src_node["kind"] == "note"
                and tgt_node["kind"] == "source"
                and _CITATION_CONTEXT_RE.search(snippet)
            ):
                add_edge(
                    src_canonical,
                    tgt_canonical,
                    "note_citation",
                    target_raw=wl["target_raw"],
                    context_snippet=snippet,
                )
            else:
                add_edge(
                    src_canonical,
                    tgt_canonical,
                    "wikilink",
                    target_raw=wl["target_raw"],
                    context_snippet=snippet,
                )
        else:
            norm_key = clean_target.lower()
            unresolved_id = unresolved_id_by_key.get(norm_key)
            if unresolved_id is None:
                unresolved_id = f"unresolved:{clean_target}"
                unresolved_id_by_key[norm_key] = unresolved_id
                nodes_by_id[unresolved_id] = {
                    "id": unresolved_id,
                    "label": clean_target,
                    "title": clean_target,
                    "kind": "unresolved",
                    "zone": "notes",
                    "rel_path": None,
                    "file_ext": ".md",
                    "artifact_id": None,
                    "artifact_type": None,
                    "degree": 0,
                    "in_degree": 0,
                    "out_degree": 0,
                    "exists": False,
                }
            add_edge(
                src_canonical,
                unresolved_id,
                "wikilink",
                target_raw=wl["target_raw"],
                context_snippet=snippet,
            )

    # 2. Studio artifact -> source provenance edges
    for art in artifacts:
        art_id = art["id"]
        art_type = art["artifact_type"]
        for sid in art.get("source_ids") or []:
            tgt_canonical = doc_id_to_canonical_id.get(sid)
            if tgt_canonical and tgt_canonical in nodes_by_id:
                add_edge(
                    art_id,
                    tgt_canonical,
                    "studio_source",
                    target_raw=None,
                    context_snippet=f"Studio 产物（{art_type}）基于该来源生成",
                )

    # 3. Note citation edges (save-as-note frontmatter, promote-to-note frontmatter, and ## 参考出处)
    parsed_notes: list[tuple[str, str | None, str | None, list[tuple[str, str]]]] = []
    needed_msg_ids: list[str] = []
    for note in note_docs:
        note_id = note["id"]
        try:
            abs_note = resolve_safe_path(nb_root, note["rel_path"])
            if not abs_note.exists() or not abs_note.is_file():
                continue
            stat_mtime = int(abs_note.stat().st_mtime_ns)
            src_msg_id, studio_art_id, ref_matches = _parse_note_citation_hints(abs_note, stat_mtime)
        except (AppError, OSError):
            continue
        parsed_notes.append((note_id, src_msg_id, studio_art_id, ref_matches))
        if src_msg_id:
            needed_msg_ids.append(src_msg_id)

    messages_by_id: dict[str, dict[str, Any]] = {}
    if needed_msg_ids:
        if hasattr(db, "get_messages_by_ids"):
            messages_by_id = db.get_messages_by_ids(needed_msg_ids)
        else:
            for mid in dict.fromkeys(needed_msg_ids):
                m = db.get_message(mid)
                if m is not None:
                    messages_by_id[mid] = m

    for note_id, src_msg_id, studio_art_id, ref_matches in parsed_notes:
        if src_msg_id:
            msg = messages_by_id.get(src_msg_id)
            if msg:
                for cit in msg.get("citations") or []:
                    doc_id = str(cit.get("document_id") or "")
                    tgt = doc_id_to_canonical_id.get(doc_id)
                    if tgt and tgt in nodes_by_id:
                        page_no = cit.get("page_no")
                        excerpt = str(cit.get("excerpt") or "").strip()
                        ctx = excerpt or (f"摘录自第 {page_no} 页" if page_no else "来自溯源问答引用")
                        add_edge(
                            note_id,
                            tgt,
                            "note_citation",
                            target_raw=str(cit.get("document_name") or ""),
                            context_snippet=ctx,
                        )

        if studio_art_id and studio_art_id in nodes_by_id:
            add_edge(
                note_id,
                studio_art_id,
                "note_citation",
                target_raw=nodes_by_id[studio_art_id]["title"],
                context_snippet="由 Studio 产物一键沉淀为 Obsidian 笔记",
            )

        # Fallback scan of `## 参考出处` for bold source filenames (e.g. **架构方案.pdf**)
        for doc_name, snippet in ref_matches:
            src_doc = source_docs_by_name_lower.get(doc_name)
            if src_doc:
                add_edge(
                    note_id,
                    src_doc["id"],
                    "note_citation",
                    target_raw=src_doc["name"],
                    context_snippet=snippet,
                )

    # Apply visibility filters
    allowed_kinds = {"note"}
    if include_sources:
        allowed_kinds.add("source")
    if include_studio:
        allowed_kinds.add("studio")
    if include_unresolved:
        allowed_kinds.add("unresolved")

    visible_nodes: dict[str, dict[str, Any]] = {
        nid: dict(node)
        for nid, node in nodes_by_id.items()
        if node["kind"] in allowed_kinds
    }
    visible_edges = [
        edge
        for edge in edges_map.values()
        if edge["source"] in visible_nodes and edge["target"] in visible_nodes
    ]

    # Recompute exact degrees on visible graph
    for edge in visible_edges:
        visible_nodes[edge["source"]]["out_degree"] += 1
        visible_nodes[edge["target"]]["in_degree"] += 1
    for node in visible_nodes.values():
        node["degree"] = node["in_degree"] + node["out_degree"]

    kind_order = {"note": 0, "source": 1, "studio": 2, "unresolved": 3}
    sorted_nodes = sorted(
        visible_nodes.values(),
        key=lambda n: (kind_order.get(n["kind"], 9), -n["degree"], n["label"].lower()),
    )

    summary = {
        "total_nodes": len(sorted_nodes),
        "total_edges": len(visible_edges),
        "note_count": sum(1 for n in sorted_nodes if n["kind"] == "note"),
        "source_count": sum(1 for n in sorted_nodes if n["kind"] == "source"),
        "studio_count": sum(1 for n in sorted_nodes if n["kind"] == "studio"),
        "unresolved_count": sum(1 for n in sorted_nodes if n["kind"] == "unresolved"),
        "wikilink_edge_count": sum(1 for e in visible_edges if e["kind"] == "wikilink"),
        "studio_source_edge_count": sum(1 for e in visible_edges if e["kind"] == "studio_source"),
        "note_citation_edge_count": sum(1 for e in visible_edges if e["kind"] == "note_citation"),
    }

    return {
        "notebook_id": notebook_id,
        "nodes": sorted_nodes,
        "edges": visible_edges,
        "summary": summary,
    }


@router.get("/graph")
def get_notebook_graph(
    notebook_id: str,
    request: Request,
    include_sources: bool = Query(default=True),
    include_studio: bool = Query(default=True),
    include_unresolved: bool = Query(default=True),
    container: AppContainer = Depends(get_container),
):
    _, nb_root, db = container.workspace.get_notebook_db(notebook_id)
    graph = build_notebook_graph(
        notebook_id=notebook_id,
        nb_root=nb_root,
        db=db,
        include_sources=include_sources,
        include_studio=include_studio,
        include_unresolved=include_unresolved,
    )
    return ok(graph, request_id=get_request_id(request))
