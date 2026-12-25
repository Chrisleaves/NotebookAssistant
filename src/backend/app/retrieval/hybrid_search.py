"""Pure-stdlib cloud Embedding sync, cosine similarity search, and RRF hybrid fusion with strict scope isolation."""

from __future__ import annotations

import asyncio
import heapq
import logging
import math
import struct
from dataclasses import dataclass, field
from typing import Any, Awaitable, Callable, Sequence

from app.core.envelope import AppError, ErrorCode
from app.core.token_counter import count_tokens, estimate_cost_usd
from app.providers.gateway import EmbeddingResult, ProviderGateway, ResolvedModelTarget
from app.retrieval.fts_search import search_scoped_units
from app.storage.job_bus import JobEventBus
from app.storage.sqlite_db import NotebookDB

logger = logging.getLogger(__name__)
_SUMPROD = getattr(math, "sumprod", None)

EmbedOverrideFn = Callable[
    [ResolvedModelTarget, list[str]],
    Awaitable[EmbeddingResult | list[list[float]]],
]


@dataclass
class HybridSearchResult:
    units: list[dict[str, Any]] = field(default_factory=list)
    used_vector: bool = False
    fts_count: int = 0
    vector_count: int = 0
    model_id: str | None = None
    fallback_reason: str | None = None


def pack_vector(vec: Sequence[float]) -> bytes:
    """Serialize float sequence into compact little-endian float32 bytes."""
    if not vec:
        return b""
    return struct.pack(f"<{len(vec)}f", *(float(x) for x in vec))


def unpack_vector(blob: bytes, dim: int) -> tuple[float, ...]:
    """Deserialize little-endian float32 BLOB into a float tuple."""
    if not blob or dim <= 0 or len(blob) != dim * 4:
        return ()
    return struct.unpack(f"<{dim}f", blob)


def cosine_similarity(a: Sequence[float], b: Sequence[float]) -> float:
    """Compute cosine similarity in pure Python stdlib using C-accelerated math.sumprod when available."""
    if not a or not b or len(a) != len(b):
        return 0.0
    if _SUMPROD is not None:
        dot = float(_SUMPROD(a, b))
        norm_a = float(_SUMPROD(a, a))
        norm_b = float(_SUMPROD(b, b))
    else:
        dot = 0.0
        norm_a = 0.0
        norm_b = 0.0
        for x, y in zip(a, b):
            dot += x * y
            norm_a += x * x
            norm_b += y * y
    denom = math.sqrt(norm_a) * math.sqrt(norm_b)
    if denom <= 1e-12:
        return 0.0
    return dot / denom


def _unit_to_embed_text(unit: dict[str, Any], max_chars: int = 3600) -> str:
    heading = str(unit.get("heading_path") or "").strip()
    content = str(unit.get("content") or "").strip()
    combined = f"{heading}\n{content}" if heading else content
    return (combined[:max_chars] or " ").strip()


async def _run_embed_texts(
    *,
    gateway: ProviderGateway,
    target: ResolvedModelTarget,
    texts: list[str],
    embed_override: EmbedOverrideFn | None = None,
) -> EmbeddingResult:
    if embed_override is not None:
        res = await embed_override(target, texts)
        if isinstance(res, EmbeddingResult):
            return res
        vecs = [[float(x) for x in v] for v in res]
        dim = len(vecs[0]) if vecs else 0
        tok = sum(count_tokens(t) for t in texts)
        return EmbeddingResult(vectors=vecs, dim=dim, prompt_tokens=tok, model=target.model)
    return await gateway.embed_texts(target=target, texts=texts)


def build_embedding_status(
    db: NotebookDB,
    gateway: ProviderGateway,
    *,
    document_ids: list[str] | None = None,
) -> dict[str, Any]:
    """Return lightweight embedding index status (zero remote calls; inactive when slot unset)."""
    target = gateway.try_resolve_embedding_target()
    if target is None:
        cov = db.get_embedding_coverage(model_id=None, document_ids=document_ids)
        return {
            "enabled": False,
            "provider_id": None,
            "model_id": None,
            "total_units": cov["total_units"],
            "embedded_units": 0,
            "coverage": 0.0,
        }

    cov = db.get_embedding_coverage(model_id=target.model, document_ids=document_ids)
    return {
        "enabled": True,
        "provider_id": target.provider_id,
        "model_id": target.model,
        "total_units": cov["total_units"],
        "embedded_units": cov["embedded_units"],
        "coverage": cov["coverage"],
    }


async def sync_notebook_embeddings(
    *,
    db: NotebookDB,
    gateway: ProviderGateway,
    notebook_id: str,
    document_ids: list[str] | None = None,
    force: bool = False,
    pricing_overrides: dict[str, dict[str, float]] | None = None,
    job_bus: JobEventBus | None = None,
    embed_override: EmbedOverrideFn | None = None,
    require_configured: bool = True,
) -> dict[str, Any]:
    """Generate/rebuild cloud unit_embeddings for missing (or forced) units in the notebook."""
    if require_configured:
        target = gateway.resolve_target(slot="embedding")
    else:
        resolved = gateway.try_resolve_embedding_target()
        if resolved is None:
            cov = db.get_embedding_coverage(model_id=None, document_ids=document_ids)
            return {
                "notebook_id": notebook_id,
                "enabled": False,
                "provider_id": None,
                "model_id": None,
                "total_units": cov["total_units"],
                "embedded_units": 0,
                "newly_embedded": 0,
                "skipped_existing": 0,
                "dim": 0,
                "prompt_tokens": 0,
                "estimated_cost_usd": 0.0,
            }
        target = resolved

    before_cov = db.get_embedding_coverage(model_id=target.model, document_ids=document_ids)
    if force and document_ids:
        for doc_id in document_ids:
            db.delete_embeddings_for_document(doc_id, model_id=target.model)

    units_to_embed = db.list_units_missing_embeddings(
        model_id=target.model,
        document_ids=document_ids,
        force=force,
    )

    newly_embedded = 0
    dim = 0
    prompt_tokens = 0
    estimated_cost = 0.0

    # Process in 64-unit chunks so partial paid progress is persisted and peak float RAM stays bounded
    chunk_size = 64
    for start_idx in range(0, len(units_to_embed), chunk_size):
        chunk_units = units_to_embed[start_idx : start_idx + chunk_size]
        texts = [_unit_to_embed_text(u) for u in chunk_units]
        emb_res = await _run_embed_texts(
            gateway=gateway,
            target=target,
            texts=texts,
            embed_override=embed_override,
        )
        if len(emb_res.vectors) != len(chunk_units):
            raise AppError(
                ErrorCode.PROVIDER_UPSTREAM_ERROR,
                "向量接口返回的向量条数与单元数量不一致",
                status_code=502,
                details={"expected": len(chunk_units), "actual": len(emb_res.vectors)},
            )

        rows: list[tuple[str, int, bytes]] = []
        for u, vec in zip(chunk_units, emb_res.vectors):
            if not vec:
                continue
            vec_dim = len(vec)
            if dim == 0:
                dim = vec_dim
            rows.append((u["id"], vec_dim, pack_vector(vec)))

        newly_embedded += db.upsert_unit_embeddings(model_id=target.model, items=rows)
        chunk_prompt_tok = emb_res.prompt_tokens
        chunk_cost = estimate_cost_usd(
            target.model,
            chunk_prompt_tok,
            0,
            pricing_overrides=pricing_overrides,
        )
        prompt_tokens += chunk_prompt_tok
        estimated_cost += chunk_cost
        db.log_token_usage(
            task_type="embedding",
            provider_id=target.provider_id,
            model_id=target.model,
            prompt_tokens=chunk_prompt_tok,
            completion_tokens=0,
            estimated_cost_usd=chunk_cost,
        )

    after_cov = db.get_embedding_coverage(model_id=target.model, document_ids=document_ids)
    skipped_existing = 0 if force else max(0, before_cov["embedded_units"])

    summary = {
        "notebook_id": notebook_id,
        "enabled": True,
        "provider_id": target.provider_id,
        "model_id": target.model,
        "total_units": after_cov["total_units"],
        "embedded_units": after_cov["embedded_units"],
        "newly_embedded": newly_embedded,
        "skipped_existing": skipped_existing,
        "dim": dim,
        "prompt_tokens": prompt_tokens,
        "estimated_cost_usd": estimated_cost,
    }
    if job_bus and newly_embedded > 0:
        job_bus.publish(notebook_id, "embedding_synced", summary)
    return summary


def vector_search_scoped_units(
    db: NotebookDB,
    *,
    query_vector: Sequence[float],
    scoped_source_ids: list[str],
    model_id: str,
    top_k: int = 16,
) -> list[dict[str, Any]]:
    """Two-phase cosine-similarity vector recall strictly restricted to scoped_source_ids."""
    if not scoped_source_ids or not query_vector or not model_id or top_k <= 0:
        return []

    q_tuple = tuple(float(x) for x in query_vector)
    q_dim = len(q_tuple)
    q_norm_sq = float(_SUMPROD(q_tuple, q_tuple)) if _SUMPROD is not None else sum(x * x for x in q_tuple)
    q_norm = math.sqrt(q_norm_sq)
    if q_norm <= 1e-12:
        return []

    fmt = f"<{q_dim}f"
    expected_bytes = q_dim * 4
    unpack = struct.unpack
    sumprod = _SUMPROD
    sqrt = math.sqrt

    # Bounded min-heap of size top_k storing (sim, doc_id, unit_idx, unit_id) while streaming SQLite cursor
    top_heap: list[tuple[float, str, int, str]] = []
    for unit_id, doc_id, unit_idx, dim, blob in db.iter_unit_embedding_blobs_for_documents(
        document_ids=scoped_source_ids,
        model_id=model_id,
    ):
        if dim != q_dim or len(blob) != expected_bytes:
            continue
        vec = unpack(fmt, blob)
        if sumprod is not None:
            dot = float(sumprod(q_tuple, vec))
            v_norm_sq = float(sumprod(vec, vec))
        else:
            dot = sum(x * y for x, y in zip(q_tuple, vec))
            v_norm_sq = sum(y * y for y in vec)
        v_norm = sqrt(v_norm_sq)
        if v_norm <= 1e-12:
            continue
        sim = dot / (q_norm * v_norm)
        if sim > 0.0:
            entry = (sim, doc_id, unit_idx, unit_id)
            if len(top_heap) < top_k:
                heapq.heappush(top_heap, entry)
            elif sim > top_heap[0][0]:
                heapq.heapreplace(top_heap, entry)

    if not top_heap:
        return []

    winners = sorted(top_heap, key=lambda x: (-x[0], x[1], x[2]))
    hydrated_by_id = db.list_units_by_ids([uid for _, _, _, uid in winners])

    results: list[dict[str, Any]] = []
    for sim, _doc_id, _unit_idx, uid in winners:
        unit = hydrated_by_id.get(uid)
        if unit is None:
            continue
        item = dict(unit)
        item["vector_score"] = round(sim, 6)
        results.append(item)
    return results


def rrf_fuse(
    ranked_lists: list[tuple[str, list[dict[str, Any]]]],
    *,
    k: int = 60,
    top_k: int = 16,
) -> list[dict[str, Any]]:
    """Reciprocal Rank Fusion merging multiple ranked unit channels deterministically."""
    scores: dict[str, float] = {}
    channels_by_id: dict[str, list[str]] = {}
    items_by_id: dict[str, dict[str, Any]] = {}

    for channel_name, items in ranked_lists:
        for rank, item in enumerate(items, start=1):
            uid = str(item.get("id") or item.get("unit_id") or "")
            if not uid:
                continue
            scores[uid] = scores.get(uid, 0.0) + (1.0 / (k + rank))
            ch_list = channels_by_id.setdefault(uid, [])
            if channel_name not in ch_list:
                ch_list.append(channel_name)
            if uid not in items_by_id:
                items_by_id[uid] = dict(item)

    ordered_ids = sorted(
        scores.keys(),
        key=lambda uid: (
            -scores[uid],
            items_by_id[uid].get("document_id", ""),
            int(items_by_id[uid].get("unit_index") or 0),
        ),
    )

    fused: list[dict[str, Any]] = []
    for uid in ordered_ids[:top_k]:
        merged = dict(items_by_id[uid])
        merged["rrf_score"] = round(scores[uid], 6)
        merged["retrieval_channels"] = channels_by_id[uid]
        fused.append(merged)
    return fused


async def hybrid_search_scoped_units(
    *,
    db: NotebookDB,
    query: str,
    scoped_source_ids: list[str],
    gateway: ProviderGateway | None = None,
    top_k: int = 16,
    pricing_overrides: dict[str, dict[str, float]] | None = None,
    embed_override: EmbedOverrideFn | None = None,
    auto_embed_missing_limit: int = 64,
) -> HybridSearchResult:
    """FTS5 trigram + optional cloud Embedding RRF fusion with zero-dependency graceful fallback."""
    if not scoped_source_ids or not query.strip():
        return HybridSearchResult()

    fts_hits = await asyncio.to_thread(
        search_scoped_units, db, query, scoped_source_ids, top_k=top_k
    )

    target = gateway.try_resolve_embedding_target() if gateway is not None else None
    if target is None:
        # Embedding slot not configured -> 100% zero cloud calls, zero errors
        return HybridSearchResult(
            units=fts_hits,
            used_vector=False,
            fts_count=len(fts_hits),
            vector_count=0,
            model_id=None,
            fallback_reason=None,
        )

    assert gateway is not None
    try:
        # Opportunistically embed missing scoped units when delta is small (bounded LIMIT avoids full-table load)
        missing = await asyncio.to_thread(
            db.list_units_missing_embeddings,
            model_id=target.model,
            document_ids=scoped_source_ids,
            force=False,
            limit=auto_embed_missing_limit + 1,
        )
        if missing and len(missing) <= auto_embed_missing_limit:
            doc_texts = [_unit_to_embed_text(u) for u in missing]
            doc_emb = await _run_embed_texts(
                gateway=gateway,
                target=target,
                texts=doc_texts,
                embed_override=embed_override,
            )
            if len(doc_emb.vectors) == len(missing):
                rows = [
                    (u["id"], len(vec), pack_vector(vec))
                    for u, vec in zip(missing, doc_emb.vectors)
                    if vec
                ]
                db.upsert_unit_embeddings(model_id=target.model, items=rows)
                doc_cost = estimate_cost_usd(
                    target.model,
                    doc_emb.prompt_tokens,
                    0,
                    pricing_overrides=pricing_overrides,
                )
                db.log_token_usage(
                    task_type="embedding",
                    provider_id=target.provider_id,
                    model_id=target.model,
                    prompt_tokens=doc_emb.prompt_tokens,
                    completion_tokens=0,
                    estimated_cost_usd=doc_cost,
                )

        # Embed query & run strictly scoped cosine vector recall
        q_emb = await _run_embed_texts(
            gateway=gateway,
            target=target,
            texts=[query.strip()],
            embed_override=embed_override,
        )
        if not q_emb.vectors or not q_emb.vectors[0]:
            return HybridSearchResult(
                units=fts_hits,
                used_vector=False,
                fts_count=len(fts_hits),
                vector_count=0,
                model_id=target.model,
                fallback_reason="empty_query_vector",
            )

        q_cost = estimate_cost_usd(
            target.model,
            q_emb.prompt_tokens,
            0,
            pricing_overrides=pricing_overrides,
        )
        db.log_token_usage(
            task_type="embedding",
            provider_id=target.provider_id,
            model_id=target.model,
            prompt_tokens=q_emb.prompt_tokens,
            completion_tokens=0,
            estimated_cost_usd=q_cost,
        )

        vector_hits = await asyncio.to_thread(
            vector_search_scoped_units,
            db,
            query_vector=q_emb.vectors[0],
            scoped_source_ids=scoped_source_ids,
            model_id=target.model,
            top_k=top_k,
        )
        if not vector_hits:
            return HybridSearchResult(
                units=fts_hits,
                used_vector=False,
                fts_count=len(fts_hits),
                vector_count=0,
                model_id=target.model,
                fallback_reason="no_indexed_vectors",
            )

        fused = rrf_fuse(
            [("fts", fts_hits), ("vector", vector_hits)],
            k=60,
            top_k=top_k,
        )
        return HybridSearchResult(
            units=fused,
            used_vector=True,
            fts_count=len(fts_hits),
            vector_count=len(vector_hits),
            model_id=target.model,
            fallback_reason=None,
        )
    except Exception as exc:
        logger.warning(
            "Cloud embedding retrieval unavailable (%s); falling back to FTS5 only.",
            exc,
        )
        return HybridSearchResult(
            units=fts_hits,
            used_vector=False,
            fts_count=len(fts_hits),
            vector_count=0,
            model_id=target.model,
            fallback_reason=str(exc),
        )
