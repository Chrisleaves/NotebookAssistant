"""Application runtime configuration with relative-path defaults."""

from __future__ import annotations

import os
import sys
from dataclasses import dataclass
from pathlib import Path

IS_FROZEN = bool(getattr(sys, "frozen", False))
PROJECT_ROOT = (
    Path(sys.executable).resolve().parent if IS_FROZEN else Path(__file__).resolve().parents[3]
)


def _is_dir_writable(path: Path) -> bool:
    try:
        path.mkdir(parents=True, exist_ok=True)
        probe = path / f".write_probe_{os.getpid()}"
        probe.write_bytes(b"ok")
        probe.unlink(missing_ok=True)
        return True
    except OSError:
        return False


def _default_workspace_dir() -> Path:
    if IS_FROZEN:
        exe_dir = Path(sys.executable).resolve().parent
        app_dir = exe_dir.parent if exe_dir.name.lower() in {"runtime", "engine"} else exe_dir
        preferred = app_dir / "data"
        if _is_dir_writable(preferred):
            return preferred
        base = os.environ.get("LOCALAPPDATA") or os.environ.get("APPDATA")
        if base:
            return Path(base) / "NotebookAssistant" / "data"
        return Path.home() / "NotebookAssistant" / "data"
    return PROJECT_ROOT / "local_workspace"


DEFAULT_WORKSPACE_DIR = _default_workspace_dir()


def _parse_bool_env(name: str, default: bool) -> bool:
    raw = os.environ.get(name)
    if raw is None:
        return default
    return raw.strip().lower() in {"1", "true", "yes", "on"}


@dataclass
class AppConfig:
    dev_mode: bool
    test_mode: bool
    api_token: str
    workspace_root: Path
    host: str = "127.0.0.1"
    port: int = 18765

    @property
    def display_workspace_root(self) -> str:
        resolved_root = self.workspace_root.resolve()
        default_resolved = DEFAULT_WORKSPACE_DIR.resolve()
        if resolved_root == default_resolved:
            return "./local_workspace"
        try:
            rel = resolved_root.relative_to(PROJECT_ROOT.resolve())
            return f"./{rel.as_posix()}"
        except ValueError:
            return resolved_root.as_posix()


def load_config() -> AppConfig:
    dev_mode = _parse_bool_env("NOTEBOOK_DEV_MODE", default=True)
    test_mode = _parse_bool_env("NOTEBOOK_TEST_MODE", default=False)

    env_token = os.environ.get("NOTEBOOK_API_TOKEN", "").strip()
    if env_token:
        api_token = env_token
    elif dev_mode:
        api_token = "dev-local-token"
    else:
        api_token = ""

    env_workspace = os.environ.get("NOTEBOOK_WORKSPACE_ROOT", "").strip()
    if env_workspace:
        ws_path = Path(env_workspace)
        if not ws_path.is_absolute():
            ws_path = (PROJECT_ROOT / ws_path).resolve()
        else:
            ws_path = ws_path.resolve()
    else:
        ws_path = DEFAULT_WORKSPACE_DIR.resolve()

    port_raw = os.environ.get("NOTEBOOK_PORT", "18765").strip()
    try:
        port = int(port_raw)
    except ValueError:
        port = 18765

    host = os.environ.get("NOTEBOOK_HOST", "127.0.0.1").strip() or "127.0.0.1"

    return AppConfig(
        dev_mode=dev_mode,
        test_mode=test_mode,
        api_token=api_token,
        workspace_root=ws_path,
        host=host,
        port=port,
    )
