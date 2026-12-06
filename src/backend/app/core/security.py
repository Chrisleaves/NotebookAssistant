"""Path traversal protection (Path Jail), POSIX normalization, and SHA-256 helpers."""

from __future__ import annotations

import hashlib
import re
from pathlib import Path

from app.core.envelope import AppError, ErrorCode

_DRIVE_PREFIX_RE = re.compile(r"^[A-Za-z]:")

SUPPORTED_SOURCE_EXTS = {".pdf", ".docx", ".pptx", ".md"}
UNSUPPORTED_LEGACY_EXTS = {".doc", ".ppt", ".xls", ".xlsx"}
VALID_ZONES = {"sources", "notes", "studio"}


def normalize_rel_path(rel_path: str) -> str:
    """Validate and normalize a notebook-relative POSIX path."""
    if not isinstance(rel_path, str):
        raise AppError(
            ErrorCode.PATH_TRAVERSAL_DENIED,
            "无效的相对路径",
            status_code=400,
        )

    cleaned = rel_path.strip()
    if not cleaned or "\x00" in cleaned:
        raise AppError(
            ErrorCode.PATH_TRAVERSAL_DENIED,
            "路径不能为空或包含非法字符",
            status_code=400,
        )

    if cleaned.startswith(("/", "\\")) or _DRIVE_PREFIX_RE.match(cleaned):
        raise AppError(
            ErrorCode.PATH_TRAVERSAL_DENIED,
            f"禁止使用绝对路径: {rel_path}",
            status_code=400,
            details={"rel_path": rel_path},
        )

    raw_parts = re.split(r"[\\/]+", cleaned)
    parts: list[str] = []
    for part in raw_parts:
        if part == "":
            continue
        if part in {".", ".."}:
            raise AppError(
                ErrorCode.PATH_TRAVERSAL_DENIED,
                f"路径包含非法穿越片段: {rel_path}",
                status_code=400,
                details={"rel_path": rel_path},
            )
        if ":" in part:
            raise AppError(
                ErrorCode.PATH_TRAVERSAL_DENIED,
                f"路径包含非法字符: {rel_path}",
                status_code=400,
                details={"rel_path": rel_path},
            )
        parts.append(part)

    if not parts:
        raise AppError(
            ErrorCode.PATH_TRAVERSAL_DENIED,
            f"无效的相对路径: {rel_path}",
            status_code=400,
            details={"rel_path": rel_path},
        )

    return "/".join(parts)


def resolve_safe_path(notebook_root: Path, rel_path: str) -> Path:
    """Resolve rel_path strictly inside notebook_root, blocking traversal and symlink escapes."""
    normalized = normalize_rel_path(rel_path)
    root_resolved = notebook_root.resolve()
    candidate = root_resolved.joinpath(*normalized.split("/"))
    resolved = candidate.resolve(strict=False)

    if not resolved.is_relative_to(root_resolved) or resolved == root_resolved:
        raise AppError(
            ErrorCode.PATH_TRAVERSAL_DENIED,
            f"拒绝越界路径访问: {rel_path}",
            status_code=400,
            details={"rel_path": rel_path},
        )

    # Disallow touching hidden internal metadata directory via user node APIs
    rel_parts = resolved.relative_to(root_resolved).parts
    if rel_parts and rel_parts[0] == ".notebook":
        raise AppError(
            ErrorCode.PATH_TRAVERSAL_DENIED,
            "禁止直接访问 .notebook 内部元数据目录",
            status_code=400,
            details={"rel_path": rel_path},
        )

    return resolved


def infer_zone(rel_path: str, *, allow_root_as_sources: bool = True) -> str:
    """Determine zone ('sources' | 'notes' | 'studio') from a normalized POSIX path."""
    normalized = normalize_rel_path(rel_path)
    head = normalized.split("/", 1)[0]
    if head in VALID_ZONES:
        return head
    if allow_root_as_sources:
        return "sources"
    raise AppError(
        ErrorCode.VALIDATION_ERROR,
        f"路径必须位于 sources/、notes/ 或 studio/ 下: {rel_path}",
        status_code=400,
        details={"rel_path": rel_path},
    )


def validate_supported_extension(filename: str) -> str:
    """Return lowercase extension if supported, or raise UNSUPPORTED_FILE_FORMAT."""
    ext = Path(filename).suffix.lower()
    if ext in SUPPORTED_SOURCE_EXTS:
        return ext
    if ext in UNSUPPORTED_LEGACY_EXTS:
        suggestion = {
            ".doc": "请先将其转换为 .docx 格式后再导入",
            ".ppt": "请先将其转换为 .pptx 格式后再导入",
        }.get(ext, "当前版本仅支持 .pdf / .docx / .pptx / .md 格式")
        raise AppError(
            ErrorCode.UNSUPPORTED_FILE_FORMAT,
            f"不支持老旧格式 {ext}，{suggestion}",
            status_code=400,
            details={"file_ext": ext, "filename": filename},
        )
    raise AppError(
        ErrorCode.UNSUPPORTED_FILE_FORMAT,
        f"不支持的文件格式 {ext or '(无扩展名)'}，当前支持 .pdf / .docx / .pptx / .md",
        status_code=400,
        details={"file_ext": ext, "filename": filename},
    )


def sha256_bytes(data: bytes) -> str:
    return hashlib.sha256(data).hexdigest()


def sha256_file(path: Path) -> str:
    h = hashlib.sha256()
    with path.open("rb") as f:
        while chunk := f.read(65536):
            h.update(chunk)
    return h.hexdigest()
