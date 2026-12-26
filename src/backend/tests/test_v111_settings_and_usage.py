"""v1.1.1 regression tests: frozen-mode settings save safety + per-notebook usage breakdown."""

from __future__ import annotations

from pathlib import Path

from fastapi.testclient import TestClient

import app.storage.registry as registry_mod
from app.config import AppConfig
from app.core.secrets import MemorySecretStore
from app.main import create_app


def _make_client(workspace: Path) -> tuple[TestClient, dict[str, str]]:
    cfg = AppConfig(
        dev_mode=True,
        test_mode=True,
        api_token="test-token-v111",
        workspace_root=workspace,
    )
    app = create_app(config=cfg, secret_store=MemorySecretStore())
    return TestClient(app), {"Authorization": "Bearer test-token-v111"}


def test_saving_settings_with_local_workspace_alias_in_frozen_layout_keeps_notebooks(
    tmp_path: Path, monkeypatch
) -> None:
    """Reproduces frozen install layout where PROJECT_ROOT=<app>/runtime and DEFAULT_WORKSPACE_DIR=<app>/data."""
    fake_runtime = tmp_path / "runtime"
    fake_data = tmp_path / "data"
    fake_runtime.mkdir(parents=True)
    fake_data.mkdir(parents=True)

    monkeypatch.setattr(registry_mod, "PROJECT_ROOT", fake_runtime)
    monkeypatch.setattr(registry_mod, "DEFAULT_WORKSPACE_DIR", fake_data)

    client, headers = _make_client(fake_data)

    # Create a notebook inside <app>/data
    created = client.post(
        "/api/v1/notebooks",
        headers=headers,
        json={"title": "不能丢失的重要笔记", "description": "frozen test"},
    )
    assert created.status_code == 200
    nb_id = created.json()["data"]["id"]

    # Fetch settings -> returns alias "./local_workspace"
    got = client.get("/api/v1/settings", headers=headers)
    assert got.status_code == 200
    assert got.json()["data"]["workspace_root"] == "./local_workspace"

    # Save settings passing the alias back (exact trigger of v1.1.0 bug)
    saved = client.put(
        "/api/v1/settings",
        headers=headers,
        json={
            "workspace_root": "./local_workspace",
            "theme": "dark",
            "font_family": "yahei",
        },
    )
    assert saved.status_code == 200
    assert saved.json()["data"]["theme"] == "dark"

    # Notebooks MUST remain completely intact (NOT switched to runtime/local_workspace)
    listed = client.get("/api/v1/notebooks", headers=headers)
    assert listed.status_code == 200
    ids = [item["id"] for item in listed.json()["data"]["items"]]
    assert nb_id in ids
    assert not (fake_runtime / "local_workspace").exists()


def test_usage_summary_returns_request_count_and_per_notebook_breakdown(tmp_path: Path) -> None:
    client, headers = _make_client(tmp_path / "ws")

    nb1 = client.post("/api/v1/notebooks", headers=headers, json={"title": "高等数学"}).json()["data"]["id"]
    nb2 = client.post("/api/v1/notebooks", headers=headers, json={"title": "操作系统"}).json()["data"]["id"]

    container = client.app.state.container
    _, _, db1 = container.workspace.get_notebook_db(nb1)
    _, _, db2 = container.workspace.get_notebook_db(nb2)

    db1.log_token_usage(
        task_type="chat",
        provider_id="mimo",
        model_id="mimo-v2.6-flash",
        prompt_tokens=1500,
        completion_tokens=500,
        estimated_cost_usd=0.0,
    )
    db1.log_token_usage(
        task_type="studio_mindmap",
        provider_id="mimo",
        model_id="mimo-v2.6-flash",
        prompt_tokens=800,
        completion_tokens=400,
        estimated_cost_usd=0.0,
    )
    db2.log_token_usage(
        task_type="chat",
        provider_id="deepseek",
        model_id="deepseek-chat",
        prompt_tokens=600,
        completion_tokens=300,
        estimated_cost_usd=0.0,
    )

    # Global usage summary includes both notebooks, request_count=3, and daily[].by_notebook
    resp = client.get("/api/v1/usage/summary?days=7", headers=headers)
    assert resp.status_code == 200
    data = resp.json()["data"]
    assert data["request_count"] == 3
    assert data["chat_tokens"] == 2900
    assert data["studio_tokens"] == 1200

    by_nb = {row["notebook_id"]: row for row in data["by_notebook"]}
    assert by_nb[nb1]["notebook_title"] == "高等数学"
    assert by_nb[nb1]["request_count"] == 2
    assert by_nb[nb1]["total_tokens"] == 3200
    assert by_nb[nb2]["notebook_title"] == "操作系统"
    assert by_nb[nb2]["request_count"] == 1
    assert by_nb[nb2]["total_tokens"] == 900

    today_points = [d for d in data["daily"] if d["total_tokens"] > 0]
    assert len(today_points) >= 1
    assert today_points[-1]["request_count"] == 3
    assert today_points[-1]["by_notebook"][nb1] == 3200
    assert today_points[-1]["by_notebook"][nb2] == 900

    # Single-notebook filter returns strictly that notebook
    resp_single = client.get(f"/api/v1/usage/summary?days=7&notebook_id={nb2}", headers=headers)
    assert resp_single.status_code == 200
    single = resp_single.json()["data"]
    assert single["request_count"] == 1
    assert single["chat_tokens"] == 900
    assert single["studio_tokens"] == 0
    assert len(single["by_notebook"]) == 1
    assert single["by_notebook"][0]["notebook_id"] == nb2
