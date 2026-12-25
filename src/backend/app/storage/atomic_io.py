"""Atomic file writes (temp + fsync + os.replace), streaming copies, and safe recycle-bin deletion."""

from __future__ import annotations

import hashlib
import json
import os
import shutil
import time
import uuid
from pathlib import Path
from typing import Any

from send2trash import send2trash


def os_replace_with_retry(src: Path, dst: Path, *, max_attempts: int = 6) -> None:
    """Windows-safe os.replace retrying transient WinError 5/32 locks (Defender/indexer/preview)."""
    delay = 0.025
    for attempt in range(max_attempts):
        try:
            os.replace(src, dst)
            return
        except PermissionError:
            if attempt >= max_attempts - 1:
                raise
            time.sleep(delay)
            delay = min(0.25, delay * 1.8)


def atomic_write_bytes(target: Path, data: bytes, *, sync: bool = True) -> None:
    """Atomically write bytes to target using a same-directory temp file + optional fsync + os.replace."""
    target.parent.mkdir(parents=True, exist_ok=True)
    tmp_path = target.parent / f"{target.name}.tmp.{uuid.uuid4().hex}"
    try:
        with tmp_path.open("wb") as f:
            f.write(data)
            if sync:
                f.flush()
                os.fsync(f.fileno())
        os_replace_with_retry(tmp_path, target)
    except Exception:
        try:
            if tmp_path.exists():
                tmp_path.unlink()
        except OSError:
            pass
        raise


def atomic_copy_stream(
    src_path: Path,
    target: Path,
    *,
    chunk_size: int = 65536,
    sync: bool = True,
) -> tuple[str, int]:
    """Stream-copy src_path to target atomically while computing (sha256_hex, size_bytes)."""
    target.parent.mkdir(parents=True, exist_ok=True)
    tmp_path = target.parent / f"{target.name}.tmp.{uuid.uuid4().hex}"
    hasher = hashlib.sha256()
    total_size = 0
    try:
        with src_path.open("rb") as src_fh, tmp_path.open("wb") as dst_fh:
            while chunk := src_fh.read(chunk_size):
                hasher.update(chunk)
                dst_fh.write(chunk)
                total_size += len(chunk)
            if sync:
                dst_fh.flush()
                os.fsync(dst_fh.fileno())
        os_replace_with_retry(tmp_path, target)
        return hasher.hexdigest(), total_size
    except Exception:
        try:
            if tmp_path.exists():
                tmp_path.unlink()
        except OSError:
            pass
        raise


async def atomic_write_upload(
    upload_file: Any,
    target: Path,
    *,
    chunk_size: int = 65536,
    sync: bool = True,
) -> tuple[str, int]:
    """Stream an async UploadFile into target atomically, returning (sha256_hex, size_bytes)."""
    target.parent.mkdir(parents=True, exist_ok=True)
    tmp_path = target.parent / f"{target.name}.tmp.{uuid.uuid4().hex}"
    hasher = hashlib.sha256()
    total_size = 0
    try:
        with tmp_path.open("wb") as dst_fh:
            while chunk := await upload_file.read(chunk_size):
                hasher.update(chunk)
                dst_fh.write(chunk)
                total_size += len(chunk)
            if sync:
                dst_fh.flush()
                os.fsync(dst_fh.fileno())
        os_replace_with_retry(tmp_path, target)
        return hasher.hexdigest(), total_size
    except Exception:
        try:
            if tmp_path.exists():
                tmp_path.unlink()
        except OSError:
            pass
        raise


def atomic_write_text(
    target: Path, text: str, encoding: str = "utf-8", *, sync: bool = True
) -> None:
    atomic_write_bytes(target, text.encode(encoding), sync=sync)


def atomic_write_json(target: Path, payload: Any, *, sync: bool = True) -> None:
    serialized = json.dumps(payload, ensure_ascii=False, indent=2) + "\n"
    atomic_write_text(target, serialized, encoding="utf-8", sync=sync)


def safe_delete_path(target: Path, *, permanent: bool = False) -> bool:
    """Delete a file or directory; defaults to moving into the Windows Recycle Bin."""
    if not target.exists():
        return False
    if permanent:
        if target.is_dir():
            shutil.rmtree(target)
        else:
            target.unlink()
        return True
    send2trash(str(target.resolve()))
    return True
