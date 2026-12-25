"""Custom .pptx master/template storage, validation, Path Jail enforcement, and metadata cache."""

from __future__ import annotations

import hashlib
import io
import json
from pathlib import Path
from typing import Any

from pptx import Presentation

from app.core.envelope import AppError, ErrorCode, utc_now_iso
from app.core.security import resolve_safe_path, sha256_bytes, sha256_file
from app.storage.atomic_io import (
    atomic_copy_stream,
    atomic_write_bytes,
    atomic_write_json,
    os_replace_with_retry,
    safe_delete_path,
)
from app.studio.common import sanitize_slug

MAX_TEMPLATE_SIZE_BYTES = 50 * 1024 * 1024  # 50 MB
TEMPLATES_REL_DIR = "studio/templates"


def _meta_cache_path(notebook_root: Path) -> Path:
    return notebook_root.resolve() / ".notebook" / "templates_meta.json"


def _load_meta_cache(notebook_root: Path) -> dict[str, dict[str, Any]]:
    path = _meta_cache_path(notebook_root)
    if not path.exists():
        return {}
    try:
        raw = json.loads(path.read_text(encoding="utf-8"))
        if isinstance(raw, dict):
            return {k: v for k, v in raw.items() if isinstance(k, str) and isinstance(v, dict)}
    except Exception:
        pass
    return {}


def _save_meta_cache(notebook_root: Path, cache: dict[str, dict[str, Any]]) -> None:
    path = _meta_cache_path(notebook_root)
    path.parent.mkdir(parents=True, exist_ok=True)
    atomic_write_json(path, cache)


def _deterministic_template_id(rel_path: str) -> str:
    digest = hashlib.sha256(rel_path.encode("utf-8")).hexdigest()[:12]
    return f"tpl_{digest}"


def _classify_aspect_ratio(width_in: float, height_in: float) -> tuple[str, bool]:
    if height_in <= 0:
        return "16:9", True
    ratio = width_in / height_in
    is_wide = ratio >= 1.55
    if abs(ratio - (16.0 / 9.0)) < 0.08:
        return "16:9", True
    if abs(ratio - 1.6) < 0.05:
        return "16:10", True
    if abs(ratio - (4.0 / 3.0)) < 0.06:
        return "4:3", False
    return f"{width_in:.1f}:{height_in:.1f}", is_wide


def inspect_pptx_template_path(path: Path, filename: str | None = None) -> dict[str, Any]:
    """Validate a .pptx file directly from disk without buffering its bytes in RAM."""
    fname = filename or path.name
    ext = Path(fname).suffix.lower()
    if ext != ".pptx":
        raise AppError(
            ErrorCode.UNSUPPORTED_FILE_FORMAT,
            f"自定义母版仅支持 .pptx 格式（收到: {ext or '无扩展名'}）",
            status_code=400,
            details={"filename": fname, "file_ext": ext},
        )
    size_bytes = path.stat().st_size if path.exists() else 0
    if size_bytes <= 0:
        raise AppError(
            ErrorCode.VALIDATION_ERROR,
            "上传的 .pptx 母版文件为空",
            status_code=400,
            details={"filename": fname},
        )
    if size_bytes > MAX_TEMPLATE_SIZE_BYTES:
        raise AppError(
            ErrorCode.VALIDATION_ERROR,
            "自定义 .pptx 母版文件过大（上限 50 MB）",
            status_code=400,
            details={"filename": fname, "size_bytes": size_bytes},
        )

    try:
        prs = Presentation(str(path))
        width_emu = int(prs.slide_width or 0)
        height_emu = int(prs.slide_height or 0)
        layouts = list(prs.slide_layouts)
    except Exception as exc:
        raise AppError(
            ErrorCode.FILE_PARSE_FAILED,
            f"无法解析 .pptx 母版文件（请确认未加密且未损坏）: {exc}",
            status_code=422,
            details={"filename": fname, "reason": str(exc)},
        ) from exc

    if width_emu <= 0 or height_emu <= 0 or not layouts:
        raise AppError(
            ErrorCode.FILE_PARSE_FAILED,
            "无效的 .pptx 母版：缺少有效页面尺寸或母版版式",
            status_code=422,
            details={"filename": fname},
        )

    width_in = round(prs.slide_width.inches, 3)
    height_in = round(prs.slide_height.inches, 3)
    aspect_ratio, is_widescreen = _classify_aspect_ratio(width_in, height_in)
    layout_names = [str(getattr(ly, "name", "") or f"Layout {i + 1}") for i, ly in enumerate(layouts[:8])]

    return {
        "slide_width_in": width_in,
        "slide_height_in": height_in,
        "aspect_ratio": aspect_ratio,
        "is_widescreen": is_widescreen,
        "layout_count": len(layouts),
        "layout_names": layout_names,
    }


def inspect_pptx_template_bytes(data: bytes, filename: str) -> dict[str, Any]:
    """Validate that `data` is a readable .pptx file and extract slide master metadata."""
    ext = Path(filename).suffix.lower()
    if ext != ".pptx":
        raise AppError(
            ErrorCode.UNSUPPORTED_FILE_FORMAT,
            f"自定义母版仅支持 .pptx 格式（收到: {ext or '无扩展名'}）",
            status_code=400,
            details={"filename": filename, "file_ext": ext},
        )
    if not data:
        raise AppError(
            ErrorCode.VALIDATION_ERROR,
            "上传的 .pptx 母版文件为空",
            status_code=400,
            details={"filename": filename},
        )
    if len(data) > MAX_TEMPLATE_SIZE_BYTES:
        raise AppError(
            ErrorCode.VALIDATION_ERROR,
            "自定义 .pptx 母版文件过大（上限 50 MB）",
            status_code=400,
            details={"filename": filename, "size_bytes": len(data)},
        )

    try:
        prs = Presentation(io.BytesIO(data))
        width_emu = int(prs.slide_width or 0)
        height_emu = int(prs.slide_height or 0)
        layouts = list(prs.slide_layouts)
    except Exception as exc:
        raise AppError(
            ErrorCode.FILE_PARSE_FAILED,
            f"无法解析 .pptx 母版文件（请确认未加密且未损坏）: {exc}",
            status_code=422,
            details={"filename": filename, "reason": str(exc)},
        ) from exc

    if width_emu <= 0 or height_emu <= 0 or not layouts:
        raise AppError(
            ErrorCode.FILE_PARSE_FAILED,
            "无效的 .pptx 母版：缺少有效页面尺寸或母版版式",
            status_code=422,
            details={"filename": filename},
        )

    width_in = round(prs.slide_width.inches, 3)
    height_in = round(prs.slide_height.inches, 3)
    aspect_ratio, is_widescreen = _classify_aspect_ratio(width_in, height_in)
    layout_names = [str(getattr(ly, "name", "") or f"Layout {i + 1}") for i, ly in enumerate(layouts[:8])]

    return {
        "slide_width_in": width_in,
        "slide_height_in": height_in,
        "aspect_ratio": aspect_ratio,
        "is_widescreen": is_widescreen,
        "layout_count": len(layouts),
        "layout_names": layout_names,
    }


def list_templates(notebook_root: Path) -> list[dict[str, Any]]:
    """Scan studio/templates/*.pptx (filesystem authoritative) and reconcile metadata cache."""
    nb_root = notebook_root.resolve()
    tpl_dir = resolve_safe_path(nb_root, TEMPLATES_REL_DIR)
    cache = _load_meta_cache(nb_root)
    updated_cache: dict[str, dict[str, Any]] = {}
    items: list[dict[str, Any]] = []
    dirty = False

    if tpl_dir.exists() and tpl_dir.is_dir():
        for child in sorted(tpl_dir.iterdir(), key=lambda p: p.name.lower()):
            if not child.is_file() or child.name.startswith(".") or ".tmp." in child.name:
                continue
            if child.suffix.lower() != ".pptx":
                continue

            rel_posix = child.relative_to(nb_root).as_posix()
            stat = child.stat()
            cached = cache.get(rel_posix)
            if (
                cached is not None
                and int(cached.get("mtime_ns") or 0) == stat.st_mtime_ns
                and int(cached.get("size_bytes") or 0) == stat.st_size
            ):
                entry = dict(cached)
            else:
                try:
                    inspected = inspect_pptx_template_path(child, child.name)
                except AppError:
                    continue
                now = utc_now_iso()
                entry = {
                    "id": (cached or {}).get("id") or _deterministic_template_id(rel_posix),
                    "name": (cached or {}).get("name") or child.stem,
                    "filename": child.name,
                    "rel_path": rel_posix,
                    "size_bytes": stat.st_size,
                    "mtime_ns": stat.st_mtime_ns,
                    **inspected,
                    "created_at": (cached or {}).get("created_at") or now,
                    "updated_at": now,
                }
                dirty = True

            updated_cache[rel_posix] = entry
            items.append({k: v for k, v in entry.items() if k != "mtime_ns"})

    if dirty or set(updated_cache.keys()) != set(cache.keys()):
        if updated_cache or _meta_cache_path(nb_root).exists():
            _save_meta_cache(nb_root, updated_cache)

    items.sort(key=lambda x: str(x.get("updated_at") or ""), reverse=True)
    return items


def save_template_bytes(
    notebook_root: Path,
    *,
    data: bytes,
    original_filename: str,
    display_name: str | None = None,
) -> dict[str, Any]:
    """Validate and atomically store a custom .pptx template under studio/templates/."""
    nb_root = notebook_root.resolve()
    inspected = inspect_pptx_template_bytes(data, original_filename)

    raw_stem = (display_name or "").strip() or Path(original_filename).stem
    safe_stem = sanitize_slug(raw_stem, fallback="custom_template", max_len=64)

    tpl_dir = resolve_safe_path(nb_root, TEMPLATES_REL_DIR)
    tpl_dir.mkdir(parents=True, exist_ok=True)

    incoming_sha = sha256_bytes(data)
    candidate_name = f"{safe_stem}.pptx"
    candidate_path = resolve_safe_path(nb_root, f"{TEMPLATES_REL_DIR}/{candidate_name}")

    idx = 1
    while candidate_path.exists():
        if candidate_path.is_file() and sha256_file(candidate_path) == incoming_sha:
            break
        candidate_name = f"{safe_stem}_{idx}.pptx"
        candidate_path = resolve_safe_path(nb_root, f"{TEMPLATES_REL_DIR}/{candidate_name}")
        idx += 1

    atomic_write_bytes(candidate_path, data)
    stat = candidate_path.stat()
    rel_posix = candidate_path.relative_to(nb_root).as_posix()

    cache = _load_meta_cache(nb_root)
    prev = cache.get(rel_posix)
    now = utc_now_iso()
    entry = {
        "id": (prev or {}).get("id") or _deterministic_template_id(rel_posix),
        "name": (display_name or "").strip() or Path(original_filename).stem,
        "filename": candidate_path.name,
        "rel_path": rel_posix,
        "size_bytes": stat.st_size,
        "mtime_ns": stat.st_mtime_ns,
        **inspected,
        "created_at": (prev or {}).get("created_at") or now,
        "updated_at": now,
    }
    cache[rel_posix] = entry
    _save_meta_cache(nb_root, cache)

    return {k: v for k, v in entry.items() if k != "mtime_ns"}


def save_template_from_file(
    notebook_root: Path,
    *,
    staged_path: Path,
    original_filename: str,
    display_name: str | None = None,
    move_source: bool = False,
) -> dict[str, Any]:
    """Validate and atomically store a .pptx template directly from a disk path (zero 50 MB RAM copy)."""
    nb_root = notebook_root.resolve()
    inspected = inspect_pptx_template_path(staged_path, original_filename)

    raw_stem = (display_name or "").strip() or Path(original_filename).stem
    safe_stem = sanitize_slug(raw_stem, fallback="custom_template", max_len=64)

    tpl_dir = resolve_safe_path(nb_root, TEMPLATES_REL_DIR)
    tpl_dir.mkdir(parents=True, exist_ok=True)

    incoming_sha = sha256_file(staged_path)
    candidate_name = f"{safe_stem}.pptx"
    candidate_path = resolve_safe_path(nb_root, f"{TEMPLATES_REL_DIR}/{candidate_name}")

    is_dup = False
    idx = 1
    while candidate_path.exists():
        if candidate_path.is_file() and sha256_file(candidate_path) == incoming_sha:
            is_dup = True
            break
        candidate_name = f"{safe_stem}_{idx}.pptx"
        candidate_path = resolve_safe_path(nb_root, f"{TEMPLATES_REL_DIR}/{candidate_name}")
        idx += 1

    if not is_dup:
        if move_source:
            os_replace_with_retry(staged_path, candidate_path)
        else:
            atomic_copy_stream(staged_path, candidate_path)
    stat = candidate_path.stat()
    rel_posix = candidate_path.relative_to(nb_root).as_posix()

    cache = _load_meta_cache(nb_root)
    prev = cache.get(rel_posix)
    now = utc_now_iso()
    entry = {
        "id": (prev or {}).get("id") or _deterministic_template_id(rel_posix),
        "name": (display_name or "").strip() or Path(original_filename).stem,
        "filename": candidate_path.name,
        "rel_path": rel_posix,
        "size_bytes": stat.st_size,
        "mtime_ns": stat.st_mtime_ns,
        **inspected,
        "created_at": (prev or {}).get("created_at") or now,
        "updated_at": now,
    }
    cache[rel_posix] = entry
    _save_meta_cache(nb_root, cache)

    return {k: v for k, v in entry.items() if k != "mtime_ns"}


def import_template_from_path(
    notebook_root: Path,
    *,
    file_path: str,
    display_name: str | None = None,
) -> dict[str, Any]:
    """Copy a user-selected local .pptx file into current notebook's studio/templates/."""
    cleaned = (file_path or "").strip()
    if not cleaned:
        raise AppError(ErrorCode.VALIDATION_ERROR, "母版文件路径不能为空", status_code=400)
    src = Path(cleaned).expanduser().resolve()
    if not src.exists() or not src.is_file():
        raise AppError(
            ErrorCode.SOURCE_NOT_FOUND,
            f"指定的 .pptx 母版文件不存在: {file_path}",
            status_code=404,
            details={"file_path": file_path},
        )
    return save_template_from_file(
        notebook_root,
        staged_path=src,
        original_filename=src.name,
        display_name=display_name,
        move_source=False,
    )


def resolve_template_for_export(
    notebook_root: Path,
    *,
    template_id: str | None = None,
    template_path: str | None = None,
) -> tuple[Path | None, dict[str, Any] | None]:
    """Resolve and Path-Jail-validate a custom .pptx template strictly inside notebook_root."""
    nb_root = notebook_root.resolve()
    cleaned_id = (template_id or "").strip()
    cleaned_path = (template_path or "").strip()

    if cleaned_id:
        templates = list_templates(nb_root)
        matched = next((t for t in templates if t["id"] == cleaned_id), None)
        if matched is None:
            raise AppError(
                ErrorCode.SOURCE_NOT_FOUND,
                f"未找到指定的自定义 PPTX 母版: {cleaned_id}",
                status_code=404,
                details={"template_id": cleaned_id},
            )
        abs_tpl = resolve_safe_path(nb_root, matched["rel_path"])
        if not abs_tpl.exists() or not abs_tpl.is_file():
            raise AppError(
                ErrorCode.SOURCE_NOT_FOUND,
                f"PPTX 母版文件缺失: {matched['rel_path']}",
                status_code=404,
                details={"template_id": cleaned_id, "rel_path": matched["rel_path"]},
            )
        return abs_tpl, matched

    if cleaned_path:
        # Strict Path Jail: template_path MUST be a notebook-relative path inside notebook_root
        abs_tpl = resolve_safe_path(nb_root, cleaned_path)
        if abs_tpl.suffix.lower() != ".pptx":
            raise AppError(
                ErrorCode.UNSUPPORTED_FILE_FORMAT,
                f"自定义母版仅支持 .pptx 文件: {cleaned_path}",
                status_code=400,
                details={"template_path": cleaned_path},
            )
        if not abs_tpl.exists() or not abs_tpl.is_file():
            raise AppError(
                ErrorCode.SOURCE_NOT_FOUND,
                f"指定的 PPTX 母版不存在: {cleaned_path}",
                status_code=404,
                details={"template_path": cleaned_path},
            )
        rel_posix = abs_tpl.relative_to(nb_root).as_posix()
        matched = next((t for t in list_templates(nb_root) if t["rel_path"] == rel_posix), None)
        if matched is None:
            inspect_pptx_template_path(abs_tpl, abs_tpl.name)
            matched = {
                "id": _deterministic_template_id(rel_posix),
                "name": abs_tpl.stem,
                "filename": abs_tpl.name,
                "rel_path": rel_posix,
            }
        return abs_tpl, matched

    return None, None


def delete_template(
    notebook_root: Path,
    *,
    template_id: str,
    permanent: bool = False,
) -> dict[str, Any]:
    """Safely delete a custom .pptx template (send2trash by default)."""
    nb_root = notebook_root.resolve()
    templates = list_templates(nb_root)
    matched = next((t for t in templates if t["id"] == template_id), None)
    if matched is None:
        raise AppError(
            ErrorCode.SOURCE_NOT_FOUND,
            f"未找到指定的自定义 PPTX 母版: {template_id}",
            status_code=404,
            details={"template_id": template_id},
        )
    abs_tpl = resolve_safe_path(nb_root, matched["rel_path"])
    if abs_tpl.exists():
        safe_delete_path(abs_tpl, permanent=permanent)

    cache = _load_meta_cache(nb_root)
    cache.pop(matched["rel_path"], None)
    _save_meta_cache(nb_root, cache)

    return {
        "id": template_id,
        "deleted": True,
        "rel_path": matched["rel_path"],
    }
