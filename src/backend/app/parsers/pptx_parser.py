"""PPTX parser powered by python-pptx: slide body, tables, speaker notes, and embedded image extraction."""

from __future__ import annotations

import contextlib
import hashlib
import io
import json
import logging
import re
import shutil
import threading
import weakref
from pathlib import Path
from typing import Any, Iterator

from PIL import Image
from pptx import Presentation
from pptx.enum.shapes import MSO_SHAPE_TYPE
from pptx.oxml.ns import qn

from app.core.envelope import AppError, ErrorCode, generate_id
from app.core.token_counter import count_tokens
from app.parsers.base import (
    OLE2_MAGIC,
    ExtractedMediaDto,
    ParsedDocument,
    ParsedUnit,
    TreeNodeDto,
)
from app.storage.atomic_io import atomic_write_bytes, atomic_write_json

logger = logging.getLogger(__name__)

_MIN_EXTRACTED_IMAGE_DIM = 16
_MAX_EXTRACTED_IMAGE_SIDE = 1280
_PNG_MAGIC = b"\x89PNG\r\n\x1a\n"
_WHITESPACE_RE = re.compile(r"\s+")
# Standalone hex color swatches occasionally left off-canvas / in slide masters (e.g. "#3BABA6", "#2C71B6")
_ISOLATED_HEX_COLOR_RE = re.compile(r"^#(?:[0-9A-Fa-f]{3}|[0-9A-Fa-f]{6}|[0-9A-Fa-f]{8})$")
_SLIDE_NUMBER_NOISE_RE = re.compile(r"^(?:\d{1,3}(?:\s*/\s*\d{1,3})?|第\s*\d+\s*页|page\s*\d+)$", re.IGNORECASE)
class _WeakRLock:
    __slots__ = ("_lock", "__weakref__")

    def __init__(self) -> None:
        self._lock = threading.RLock()

    def __enter__(self) -> bool:
        return self._lock.acquire()

    def __exit__(self, exc_type: Any, exc: Any, tb: Any) -> None:
        self._lock.release()


_MEDIA_LOCKS_GUARD = threading.Lock()
_MEDIA_LOCKS: weakref.WeakValueDictionary[str, _WeakRLock] = weakref.WeakValueDictionary()


def _get_media_lock(media_dir: Path) -> _WeakRLock:
    key = str(media_dir.resolve())
    with _MEDIA_LOCKS_GUARD:
        lock = _MEDIA_LOCKS.get(key)
        if lock is None:
            lock = _WeakRLock()
            _MEDIA_LOCKS[key] = lock
        return lock


def _is_color_swatch_placeholder(line: str) -> bool:
    return bool(_ISOLATED_HEX_COLOR_RE.fullmatch(line.strip()))


def _shape_max_font_pt(shape: Any) -> float:
    max_pt = 0.0
    try:
        for p in shape.text_frame.paragraphs:
            if p.font is not None and p.font.size is not None:
                max_pt = max(max_pt, float(p.font.size.pt))
            for r in p.runs:
                if r.font is not None and r.font.size is not None:
                    max_pt = max(max_pt, float(r.font.size.pt))
    except Exception:
        pass
    return max_pt


def _infer_slide_title(slide: Any, slide_no: int, slide_h: float) -> str:
    """Extract real slide title from title placeholder or fall back to top-most prominent text box."""
    if slide.shapes.title and slide.shapes.title.has_text_frame:
        raw_lines = [
            " ".join(p.text.split())
            for p in slide.shapes.title.text_frame.paragraphs
            if p.text.strip() and not _is_color_swatch_placeholder(p.text.strip())
        ]
        if raw_lines:
            joined = " ".join(raw_lines).strip()
            if joined:
                return joined[:64]

    # Fallback: scan shapes for top-band / largest-font title text when slide lacks a Title placeholder
    best_key: tuple[int, float, float, float] | None = None
    best_title = ""
    for shape in _iter_shapes_recursive(slide.shapes):
        if not getattr(shape, "has_text_frame", False):
            continue
        lines = [
            " ".join(p.text.split())
            for p in shape.text_frame.paragraphs
            if p.text.strip() and not _is_color_swatch_placeholder(p.text.strip())
        ]
        if not lines:
            continue

        top_raw = getattr(shape, "top", None)
        left_raw = getattr(shape, "left", None)
        top_val = float(top_raw) if top_raw is not None else slide_h * 0.5
        left_val = float(left_raw) if left_raw is not None else 0.0
        # Skip bottom footer / copyright / email areas
        if top_val > slide_h * 0.84:
            continue

        # Build concise candidate text from the first 1-2 short non-noise lines
        clean_lines = [
            ln
            for ln in lines
            if not _SLIDE_NUMBER_NOISE_RE.fullmatch(ln) and "@" not in ln and len(ln) >= 2
        ]
        if not clean_lines:
            continue

        cand = clean_lines[0]
        if (
            len(clean_lines) >= 2
            and len(cand) <= 18
            and len(clean_lines[1]) <= 20
            and top_val < slide_h * 0.36
        ):
            sep = "" if (ord(cand[-1]) > 127 and ord(clean_lines[1][0]) > 127) else " "
            combined = f"{cand}{sep}{clean_lines[1]}"
            if len(combined) <= 40:
                cand = combined

        if len(cand) > 54:
            cand = cand[:53].rstrip() + "…"

        font_pt = _shape_max_font_pt(shape)
        in_top_band = 1 if top_val < slide_h * 0.36 else 0
        # Prefer top-band titles and larger font sizes; break ties by higher/leftmost position
        score_key = (in_top_band, round(font_pt, 1), -top_val, -left_val)
        if best_key is None or score_key > best_key:
            best_key = score_key
            best_title = cand

    return best_title or f"Slide {slide_no}"


def _pptx_table_to_markdown(table) -> str:
    rows_data: list[list[str]] = []
    for row in table.rows:
        cells = [
            " ".join(cell.text.strip().splitlines()).replace("|", "\\|") for cell in row.cells
        ]
        if any(cells):
            rows_data.append(cells)
    if not rows_data:
        return ""
    col_count = max(len(r) for r in rows_data)
    normalized = [r + [""] * (col_count - len(r)) for r in rows_data]
    header = "| " + " | ".join(normalized[0]) + " |"
    sep = "| " + " | ".join("---" for _ in range(col_count)) + " |"
    body = ["| " + " | ".join(r) + " |" for r in normalized[1:]]
    return "\n".join([header, sep, *body])


def _iter_shapes_recursive(shapes) -> Iterator[Any]:
    """Recursively yield all shapes on a slide, descending into MSO_SHAPE_TYPE.GROUP containers."""
    for shape in shapes:
        if getattr(shape, "shape_type", None) == MSO_SHAPE_TYPE.GROUP:
            try:
                yield from _iter_shapes_recursive(shape.shapes)
            except Exception:
                continue
        else:
            yield shape


def _extract_shape_image_blob(shape) -> bytes | None:
    """Safely extract raw embedded image bytes from a picture shape or image-filled placeholder."""
    shape_type = getattr(shape, "shape_type", None)
    if shape_type == MSO_SHAPE_TYPE.PICTURE:
        try:
            return bytes(shape.image.blob)
        except Exception:
            return None

    # Picture placeholders or image-filled auto shapes
    if hasattr(shape, "image"):
        try:
            img = shape.image
            if img is not None and img.blob:
                return bytes(img.blob)
        except Exception:
            pass

    # Inspect inline blip fill on arbitrary shapes (e.g., cropped/masked picture fill)
    try:
        sp_el = getattr(shape, "_element", None)
        part = getattr(shape, "part", None)
        if sp_el is not None and part is not None:
            for blip in sp_el.iter(qn("a:blip")):
                r_embed = blip.get(qn("r:embed"))
                if r_embed and r_embed in part.rels:
                    rel = part.rels[r_embed]
                    target = getattr(rel, "target_part", None)
                    if target is not None and getattr(target, "blob", None):
                        return bytes(target.blob)
    except Exception:
        pass
    return None


def _extract_slide_background_blobs(slide) -> list[bytes]:
    """Extract embedded background image blobs (p:bg -> a:blipFill -> a:blip) if present on the slide."""
    blobs: list[bytes] = []
    try:
        c_sld = getattr(slide._element, "cSld", None)
        if c_sld is None:
            return blobs
        bg = c_sld.find(qn("p:bg"))
        if bg is None:
            return blobs
        part = slide.part
        for blip in bg.iter(qn("a:blip")):
            r_embed = blip.get(qn("r:embed"))
            if r_embed and r_embed in part.rels:
                rel = part.rels[r_embed]
                target = getattr(rel, "target_part", None)
                if target is not None and getattr(target, "blob", None):
                    blobs.append(bytes(target.blob))
    except Exception:
        pass
    return blobs


def _decode_and_normalize_png(blob: bytes) -> tuple[bytes, int, int] | None:
    """Decode any embedded slide image via Pillow and convert cleanly to PNG.

    Passes through native PNG blobs <=1920px without re-encoding, scales oversized images down,
    and compresses converted images with optimize=True. Returns None for tiny spacer images.
    """
    if not blob:
        return None
    try:
        with Image.open(io.BytesIO(blob)) as img:
            width, height = img.size
            if width < _MIN_EXTRACTED_IMAGE_DIM or height < _MIN_EXTRACTED_IMAGE_DIM:
                return None

            if blob.startswith(_PNG_MAGIC) and max(width, height) <= _MAX_EXTRACTED_IMAGE_SIDE:
                # Verify header integrity lazily without costly pixel re-compression
                img.verify()
                return blob, int(width), int(height)

            img.load()
            if max(width, height) > _MAX_EXTRACTED_IMAGE_SIDE:
                img.thumbnail(
                    (_MAX_EXTRACTED_IMAGE_SIDE, _MAX_EXTRACTED_IMAGE_SIDE),
                    Image.Resampling.LANCZOS,
                )
                width, height = img.size

            has_alpha = img.mode in ("RGBA", "LA") or (
                img.mode == "P" and "transparency" in img.info
            )
            converted = img.convert("RGBA" if has_alpha else "RGB")
            buf = io.BytesIO()
            converted.save(buf, format="PNG", optimize=True, compress_level=6)
            return buf.getvalue(), int(width), int(height)
    except Exception as exc:
        logger.debug("Skipped undecodable PPTX embedded image (%d bytes): %s", len(blob), exc)
        return None


def get_pptx_media_dir(notebook_root: Path, document_id: str) -> Path:
    return notebook_root / ".notebook" / "cache" / "pptx_media" / document_id


def cleanup_pptx_media_cache(notebook_root: Path, document_id: str) -> None:
    media_dir = get_pptx_media_dir(notebook_root, document_id)
    with _get_media_lock(media_dir):
        if media_dir.exists() and media_dir.is_dir():
            shutil.rmtree(media_dir, ignore_errors=True)


def load_pptx_media_manifest(
    notebook_root: Path,
    document_id: str,
    *,
    pptx_path: Path | None = None,
) -> list[dict[str, Any]]:
    """Read extracted PPTX slide images manifest; lazily extract once for legacy indexed PPTX files."""
    media_dir = get_pptx_media_dir(notebook_root, document_id)
    manifest_path = media_dir / "manifest.json"
    with _get_media_lock(media_dir):
        if manifest_path.exists() and manifest_path.is_file():
            try:
                payload = json.loads(manifest_path.read_text(encoding="utf-8"))
                images = payload.get("images") if isinstance(payload, dict) else None
                if isinstance(images, list):
                    valid: list[dict[str, Any]] = []
                    for item in images:
                        if not isinstance(item, dict):
                            continue
                        fname = str(item.get("filename") or "").strip()
                        if fname and (media_dir / fname).is_file():
                            valid.append(
                                {
                                    "page_no": int(item.get("page_no") or 1),
                                    "filename": fname,
                                    "width": int(item.get("width") or 0),
                                    "height": int(item.get("height") or 0),
                                }
                            )
                    return valid
            except Exception as exc:
                logger.warning("Failed to read PPTX media manifest %s: %s", manifest_path, exc)

        if pptx_path is not None and pptx_path.exists() and pptx_path.is_file():
            try:
                parsed = parse_pptx(pptx_path, document_id=document_id, media_output_dir=media_dir)
                return [m.to_dict() for m in parsed.media_images]
            except Exception as exc:
                logger.warning("Lazy PPTX media extraction failed for %s: %s", pptx_path.name, exc)

    return []


def parse_pptx(
    path: Path,
    *,
    document_id: str,
    media_output_dir: Path | None = None,
) -> ParsedDocument:
    """Parse an electronic .pptx deck into per-slide text, tables, speaker notes, and extracted images."""
    try:
        with path.open("rb") as fh:
            header = fh.read(8)
    except Exception as exc:
        raise AppError(
            ErrorCode.FILE_PARSE_FAILED,
            f"无法读取 PPT 文件: {path.name}",
            status_code=422,
            details={"reason": str(exc), "filename": path.name},
        ) from exc

    if header == OLE2_MAGIC:
        raise AppError(
            ErrorCode.ENCRYPTED_DOCUMENT,
            f"PPT 文件受密码保护无法解析: {path.name}",
            status_code=422,
            details={"filename": path.name},
        )

    try:
        prs = Presentation(str(path))
    except Exception as exc:
        raise AppError(
            ErrorCode.FILE_PARSE_FAILED,
            f"解析 PPT 文件失败: {path.name}",
            status_code=422,
            details={"reason": str(exc), "filename": path.name},
        ) from exc

    slide_w = float(prs.slide_width or 1)
    slide_h = float(prs.slide_height or 1)
    slide_area = max(slide_w * slide_h, 1.0)

    units: list[ParsedUnit] = []
    tree_nodes: list[TreeNodeDto] = []
    scanned_pages: list[int] = []
    media_images: list[ExtractedMediaDto] = []
    # Whole-document SHA-256 media dedup map: digest -> (saved_filename, width, height) or None if skipped
    doc_blob_cache: dict[str, tuple[str, int, int] | None] = {}
    unit_counter = 0
    total_tokens = 0

    with contextlib.ExitStack() as stack:
        if media_output_dir is not None:
            stack.enter_context(_get_media_lock(media_output_dir))
            media_output_dir.mkdir(parents=True, exist_ok=True)

        for idx, slide in enumerate(prs.slides):
            slide_no = idx + 1
            heading_label = _infer_slide_title(slide, slide_no, slide_h)

            body_parts: list[str] = []
            table_markdowns: list[str] = []
            image_area = 0.0
            slide_image_blobs: list[tuple[str, bytes]] = []
            seen_blob_hashes: set[str] = set()

            def _collect_blob(raw_blob: bytes | None) -> None:
                if not raw_blob:
                    return
                digest = hashlib.sha256(raw_blob).hexdigest()
                if digest in seen_blob_hashes:
                    return
                seen_blob_hashes.add(digest)
                slide_image_blobs.append((digest, raw_blob))

            # Slide background images first (if embedded)
            for bg_blob in _extract_slide_background_blobs(slide):
                _collect_blob(bg_blob)

            for shape in _iter_shapes_recursive(slide.shapes):
                blob = _extract_shape_image_blob(shape)
                if blob is not None:
                    image_area += max(0.0, float(getattr(shape, "width", 0) or 0)) * max(
                        0.0, float(getattr(shape, "height", 0) or 0)
                    )
                    _collect_blob(blob)

                if getattr(shape, "has_table", False):
                    md_tbl = _pptx_table_to_markdown(shape.table)
                    if md_tbl:
                        table_markdowns.append(md_tbl)
                elif getattr(shape, "has_text_frame", False):
                    lines = [
                        p.text.strip()
                        for p in shape.text_frame.paragraphs
                        if p.text.strip() and not _is_color_swatch_placeholder(p.text.strip())
                    ]
                    if lines:
                        body_parts.append("\n".join(lines))

            # Persist extracted images for this slide, reusing identical assets across slides
            # Individual media I/O errors (e.g. transient AV lock) are non-fatal to text extraction.
            if media_output_dir is not None and slide_image_blobs:
                img_seq = 0
                for digest, raw_blob in slide_image_blobs:
                    cached_media = doc_blob_cache.get(digest)
                    if digest in doc_blob_cache:
                        if cached_media is None:
                            continue
                        shared_filename, width, height = cached_media
                        media_images.append(
                            ExtractedMediaDto(
                                page_no=slide_no,
                                filename=shared_filename,
                                width=width,
                                height=height,
                            )
                        )
                        continue

                    decoded = _decode_and_normalize_png(raw_blob)
                    if decoded is None:
                        doc_blob_cache[digest] = None
                        continue
                    png_bytes, width, height = decoded
                    img_seq += 1
                    filename = f"slide_{slide_no}_img_{img_seq}.png"
                    try:
                        atomic_write_bytes(media_output_dir / filename, png_bytes, sync=False)
                    except OSError as exc:
                        logger.warning(
                            "Skipped locked PPTX media image %s on slide %d of %s: %s",
                            filename,
                            slide_no,
                            path.name,
                            exc,
                        )
                        doc_blob_cache[digest] = None
                        continue
                    doc_blob_cache[digest] = (filename, width, height)
                    media_images.append(
                        ExtractedMediaDto(
                            page_no=slide_no,
                            filename=filename,
                            width=width,
                            height=height,
                        )
                    )

            slide_text = "\n\n".join(body_parts).strip()
            slide_tok = 0

            if slide_text:
                tok = count_tokens(slide_text)
                total_tokens += tok
                slide_tok += tok
                units.append(
                    ParsedUnit(
                        id=f"u_{document_id}_{unit_counter:04d}",
                        anchor_code=f"SL{slide_no}",
                        unit_index=unit_counter,
                        unit_type="slide",
                        page_no=slide_no,
                        heading_path=heading_label,
                        bbox=None,
                        content=slide_text,
                        token_count=tok,
                    )
                )
                unit_counter += 1

            for t_idx, md_tbl in enumerate(table_markdowns, start=1):
                tok = count_tokens(md_tbl)
                total_tokens += tok
                slide_tok += tok
                units.append(
                    ParsedUnit(
                        id=f"u_{document_id}_{unit_counter:04d}",
                        anchor_code=f"SL{slide_no}-T{t_idx}",
                        unit_index=unit_counter,
                        unit_type="table",
                        page_no=slide_no,
                        heading_path=heading_label,
                        bbox=None,
                        content=md_tbl,
                        token_count=tok,
                    )
                )
                unit_counter += 1

            # Extract speaker notes if present
            notes_text = ""
            if slide.has_notes_slide and slide.notes_slide.notes_text_frame:
                notes_text = slide.notes_slide.notes_text_frame.text.strip()

            if notes_text:
                tok = count_tokens(notes_text)
                total_tokens += tok
                slide_tok += tok
                units.append(
                    ParsedUnit(
                        id=f"u_{document_id}_{unit_counter:04d}",
                        anchor_code=f"SL{slide_no}-N",
                        unit_index=unit_counter,
                        unit_type="slide_notes",
                        page_no=slide_no,
                        heading_path=f"{heading_label} (演讲者备注)",
                        bbox=None,
                        content=notes_text,
                        token_count=tok,
                    )
                )
                unit_counter += 1

            # Detect image-heavy / diagram slide with sparse text (silently recorded for multimodal chat)
            non_ws_chars = len(_WHITESPACE_RE.sub("", slide_text + " ".join(table_markdowns)))
            image_ratio = min(1.0, image_area / slide_area)
            if non_ws_chars < 30 and image_ratio > 0.35:
                scanned_pages.append(slide_no)

            tree_nodes.append(
                TreeNodeDto(
                    id=generate_id("node"),
                    parent_id=None,
                    title=heading_label,
                    level=1,
                    page_start=slide_no,
                    page_end=slide_no,
                    summary=(slide_text or notes_text)[:160].replace("\n", " "),
                    token_count=slide_tok,
                    sort_order=idx,
                )
            )

        if media_output_dir is not None:
            try:
                atomic_write_json(
                    media_output_dir / "manifest.json",
                    {
                        "document_id": document_id,
                        "images": [m.to_dict() for m in media_images],
                    },
                    sync=False,
                )
                # Prune obsolete cached PNGs left behind by earlier versions of this deck
                active_files = {m.filename for m in media_images}
                for stale_png in media_output_dir.glob("slide_*.png"):
                    if stale_png.name not in active_files:
                        try:
                            stale_png.unlink(missing_ok=True)
                        except OSError:
                            pass
            except OSError as exc:
                logger.warning("Failed to write PPTX media manifest for %s: %s", path.name, exc)

    return ParsedDocument(
        page_count=len(prs.slides),
        token_count=total_tokens,
        scanned_pages=scanned_pages,
        units=units,
        tree_nodes=tree_nodes,
        media_images=media_images,
    )
