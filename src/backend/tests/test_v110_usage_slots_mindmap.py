"""v1.1.0 backend tests: daily Chat vs Studio usage breakdown, 3-slot Chat fallback, and auto-planned Mindmap."""

from __future__ import annotations

import pytest


@pytest.mark.asyncio
async def test_usage_summary_returns_daily_chat_and_studio_breakdown(
    api_client, test_app, auth_headers
) -> None:
    nb_resp = await api_client.post(
        "/api/v1/notebooks",
        json={"title": "Usage Breakdown Test"},
        headers=auth_headers,
    )
    assert nb_resp.status_code == 200
    nb_id = nb_resp.json()["data"]["id"]

    _, _, db = test_app.state.container.workspace.get_notebook_db(nb_id)
    db.log_token_usage(
        task_type="chat",
        provider_id="deepseek",
        model_id="deepseek-chat",
        prompt_tokens=1200,
        completion_tokens=400,
        estimated_cost_usd=0.001,
    )
    db.log_token_usage(
        task_type="studio_mindmap",
        provider_id="deepseek",
        model_id="deepseek-chat",
        prompt_tokens=800,
        completion_tokens=300,
        estimated_cost_usd=0.001,
    )

    resp = await api_client.get(
        "/api/v1/usage/summary",
        params={"notebook_id": nb_id, "days": 7},
        headers=auth_headers,
    )
    assert resp.status_code == 200
    data = resp.json()["data"]
    assert data["chat_tokens"] == 1600
    assert data["studio_tokens"] == 1100
    assert data["total_prompt_tokens"] == 2000
    assert data["total_completion_tokens"] == 700
    assert len(data["daily"]) >= 7
    assert any(d["chat_tokens"] == 1600 and d["studio_tokens"] == 1100 for d in data["daily"])


def test_reasoning_and_vision_slots_fallback_to_chat_slot(test_app) -> None:
    container = test_app.state.container
    container.workspace.secret_store.set_provider_key("deepseek", "sk-test-fallback")
    container.workspace.update_settings(
        {
            "model_slots": {
                "chat": {"provider_id": "deepseek", "model": "deepseek-chat"},
                "reasoning": None,
                "vision": None,
                "embedding": None,
            }
        }
    )

    reasoning_target = container.gateway.resolve_target(slot="reasoning")
    vision_target = container.gateway.resolve_target(slot="vision")
    assert reasoning_target.provider_id == "deepseek"
    assert reasoning_target.model == "deepseek-chat"
    assert vision_target.provider_id == "deepseek"
    assert vision_target.model == "deepseek-chat"
    # Optional embedding slot still returns None when unset
    assert container.gateway.try_resolve_embedding_target() is None
