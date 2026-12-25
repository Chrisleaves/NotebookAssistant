"""Verify self-contained app-folder data/ layout in frozen runtime/ mode."""

from __future__ import annotations

from pathlib import Path

from app import config as config_mod


def test_frozen_runtime_defaults_to_sibling_data_dir(tmp_path: Path, monkeypatch) -> None:
    app_dir = tmp_path / "NotebookAssistant"
    runtime_dir = app_dir / "runtime"
    runtime_dir.mkdir(parents=True, exist_ok=True)
    fake_exe = runtime_dir / "na-backend.exe"
    fake_exe.write_bytes(b"")

    monkeypatch.setattr(config_mod, "IS_FROZEN", True)
    monkeypatch.setattr(config_mod.sys, "executable", str(fake_exe))

    resolved = config_mod._default_workspace_dir()
    assert resolved == app_dir / "data"
    assert (app_dir / "data").is_dir()
