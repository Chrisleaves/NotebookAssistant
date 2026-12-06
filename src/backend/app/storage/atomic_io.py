"""Atomic file writes (temp + fsync + os.replace) and safe recycle-bin deletion."""

from __future__ import annotations

import json
import os
import shutil
import uuid
from pathlib import Path
from typing import Any

from send2trash import send2trash


def atomic_write_bytes(target: Path, data: bytes) -> None:
    """Atomically write bytes to target using a same-directory temp file + fsync + os.replace."""
    target.parent.mkdir(parents=True, exist_ok=True)
    tmp_path = target.parent / f"{target.name}.tmp.{uuid.uuid4().hex}"
    try:
        with tmp_path.open("wb") as f:
            f.write(data)
            f.flush()
            os.fsync(f.fileno())
        os.replace(tmp_path, target)
    except Exception:
        try:
            if tmp_path.exists():
                tmp_path.unlink()
        except OSError:
            pass
        raise


def atomic_write_text(target: Path, text: str, encoding: str = "utf-8") -> None:
    atomic_write_bytes(target, text.encode(encoding))


def atomic_write_json(target: Path, payload: Any) -> None:
    serialized = json.dumps(payload, ensure_ascii=False, indent=2) + "\n"
    atomic_write_text(target, serialized, encoding="utf-8")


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
