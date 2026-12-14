"""Tests for dynamic provider model fetching, categorization, MiMo dual-header auth, and test endpoint."""

from __future__ import annotations

import json
from pathlib import Path
from typing import Any

import httpx
import openai
import pytest
from httpx import AsyncClient

from app.core.secrets import MemorySecretStore, mask_api_key
from app.providers.gateway import ProviderGateway
from app.providers.presets import (
    MIMO_PAYG_BASE_URL,
    MIMO_TOKEN_PLAN_BASE_URL,
    build_provider_extra_headers,
    classify_model_category,
    resolve_models_endpoint_urls,
)
from app.storage.registry import WorkspaceManager


class TestProviderPresetsAndMigration:
    def test_classify_model_category_separates_chat_reasoning_audio_embedding_and_other(self):
        # Chat models
        assert classify_model_category("deepseek-chat") == "chat"
        assert classify_model_category("mimo-v2.6-pro") == "chat"
        assert classify_model_category("mimo-v2.6-flash") == "chat"
        assert classify_model_category("mimo-v2.6-pro-ultraspeed") == "chat"
        assert classify_model_category("gpt-5") == "chat"
        assert classify_model_category("gpt-5-mini") == "chat"

        # Reasoning models
        assert classify_model_category("deepseek-reasoner") == "reasoning"
        assert classify_model_category("deepseek-r1") == "reasoning"
        assert classify_model_category("o1") == "reasoning"
        assert classify_model_category("o3-mini") == "reasoning"
        assert classify_model_category("o4-mini") == "reasoning"
        assert classify_model_category("qwq-32b") == "reasoning"

        # Audio models (MiMo ASR/TTS + OpenAI Whisper/TTS/Realtime)
        assert classify_model_category("mimo-v2-asr") == "audio"
        assert classify_model_category("mimo-v2-tts") == "audio"
        assert classify_model_category("whisper-1") == "audio"
        assert classify_model_category("tts-1-hd") == "audio"
        assert classify_model_category("gpt-4o-mini-tts") == "audio"
        assert classify_model_category("gpt-4o-realtime-preview") == "audio"
        assert classify_model_category("gpt-4o-transcribe") == "audio"

        # Embedding models
        assert classify_model_category("text-embedding-3-large") == "embedding"
        assert classify_model_category("text-embedding-ada-002") == "embedding"
        assert classify_model_category("bge-m3") == "embedding"

        # Other non-chat models (image/moderation/legacy completion)
        assert classify_model_category("dall-e-3") == "other"
        assert classify_model_category("gpt-image-1") == "other"
        assert classify_model_category("omni-moderation-latest") == "other"
        assert classify_model_category("sora-2") == "other"
        assert classify_model_category("babbage-002") == "other"

    def test_resolve_models_endpoint_urls_handles_v1_variants(self):
        assert resolve_models_endpoint_urls("https://api.deepseek.com/v1") == [
            "https://api.deepseek.com/v1/models"
        ]
        assert resolve_models_endpoint_urls("https://api.deepseek.com/v1/") == [
            "https://api.deepseek.com/v1/models"
        ]
        assert resolve_models_endpoint_urls("https://api.deepseek.com") == [
            "https://api.deepseek.com/v1/models",
            "https://api.deepseek.com/models",
        ]
        assert resolve_models_endpoint_urls("https://proxy.example.com/openai") == [
            "https://proxy.example.com/openai/models",
            "https://proxy.example.com/openai/v1/models",
        ]
        assert resolve_models_endpoint_urls("https://api.openai.com/v1/models") == [
            "https://api.openai.com/v1/models"
        ]

    def test_mimo_extra_headers_and_key_masking(self):
        assert build_provider_extra_headers(
            provider_id="mimo", base_url=MIMO_PAYG_BASE_URL, api_key="sk-payg-1234"
        ) == {"api-key": "sk-payg-1234"}
        assert build_provider_extra_headers(
            provider_id="custom", base_url=MIMO_TOKEN_PLAN_BASE_URL, api_key="tp-plan-5678"
        ) == {"api-key": "tp-plan-5678"}
        assert (
            build_provider_extra_headers(
                provider_id="deepseek", base_url="https://api.deepseek.com/v1", api_key="sk-ds-9999"
            )
            == {}
        )

        assert mask_api_key("sk-abcdef1234") == "sk-****1234"
        assert mask_api_key("tp-abcdef5678") == "tp-****5678"
        assert mask_api_key("ttp-abcdef9012") == "ttp-****9012"

    def test_builtin_presets_and_legacy_settings_auto_migration(self, tmp_path: Path):
        ws_dir = tmp_path / "legacy_ws"
        app_dir = ws_dir / ".app"
        app_dir.mkdir(parents=True)
        legacy_settings = {
            "schema_version": 1,
            "workspace_root": "./local_workspace",
            "theme": "system",
            "model_slots": {
                "chat": {"provider_id": "deepseek", "model": "deepseek-chat"},
                "reasoning": {"provider_id": "deepseek", "model": "deepseek-reasoner"},
                "vision": {"provider_id": "openai", "model": "gpt-4o"},
                "embedding": None,
            },
            "providers": [
                {
                    "id": "deepseek",
                    "name": "DeepSeek",
                    "protocol": "openai_compatible",
                    "base_url": "https://api.deepseek.com/v1",
                    "models": ["deepseek-chat", "deepseek-reasoner"],
                    "masked_key": None,
                    "builtin": True,
                },
                {
                    "id": "mimo",
                    "name": "Xiaomi MiMo",
                    "protocol": "openai_compatible",
                    "base_url": "https://api.xiaomimimo.com/v1",
                    "models": ["mimo-v2-flash"],
                    "masked_key": None,
                    "builtin": True,
                },
                {
                    "id": "openai",
                    "name": "OpenAI / ChatGPT",
                    "protocol": "openai_compatible",
                    "base_url": "https://api.openai.com/v1",
                    "models": ["gpt-4o", "gpt-4.1", "o3-mini"],
                    "masked_key": None,
                    "builtin": True,
                },
            ],
        }
        (app_dir / "settings.json").write_text(json.dumps(legacy_settings), encoding="utf-8")

        wm = WorkspaceManager(ws_dir, MemorySecretStore())
        view = wm.get_settings_view()
        mimo = next(p for p in view["providers"] if p["id"] == "mimo")
        openai_p = next(p for p in view["providers"] if p["id"] == "openai")

        assert mimo["models"] == ["mimo-v2.6-pro", "mimo-v2.6-flash", "mimo-v2.6-pro-ultraspeed"]
        assert openai_p["models"] == ["gpt-5", "gpt-5-mini", "gpt-5-nano"]
        assert view["model_slots"]["vision"] is None

    def test_create_async_client_injects_mimo_api_key_header(self, tmp_path: Path):
        wm = WorkspaceManager(tmp_path / "ws", MemorySecretStore())
        gw = ProviderGateway(wm)

        mimo_client = gw.create_async_client(
            base_url=MIMO_TOKEN_PLAN_BASE_URL,
            api_key="ttp-team-secret-4242",
            provider_id="mimo",
        )
        assert mimo_client.default_headers.get("api-key") == "ttp-team-secret-4242"

        ds_client = gw.create_async_client(
            base_url="https://api.deepseek.com/v1",
            api_key="sk-ds-secret-1111",
            provider_id="deepseek",
        )
        assert "api-key" not in ds_client.default_headers


class TestFetchProviderModelsAndTestEndpoint:
    @pytest.mark.asyncio
    async def test_fetch_mimo_models_sends_dual_headers_classifies_and_persists_chat_only(
        self, test_app, api_client: AsyncClient, auth_headers: dict[str, str], monkeypatch
    ):
        captured_requests: list[httpx.Request] = []

        def _handler(request: httpx.Request) -> httpx.Response:
            captured_requests.append(request)
            return httpx.Response(
                200,
                json={
                    "object": "list",
                    "data": [
                        {"id": "mimo-v2-tts", "owned_by": "xiaomi"},
                        {"id": "mimo-v2.6-pro", "owned_by": "xiaomi"},
                        {"id": "mimo-v2-asr", "owned_by": "xiaomi"},
                        {"id": "mimo-v2.6-flash", "owned_by": "xiaomi"},
                        {"id": "mimo-v2.6-pro-ultraspeed", "owned_by": "xiaomi"},
                        {"id": "mimo-v2.6-pro", "owned_by": "xiaomi"},  # duplicate ignored
                    ],
                },
            )

        monkeypatch.setattr(
            test_app.state.container.gateway,
            "create_http_client",
            lambda **kwargs: httpx.AsyncClient(transport=httpx.MockTransport(_handler)),
        )

        # Missing key without override -> 400 PROVIDER_NOT_CONFIGURED
        r_no_key = await api_client.post(
            "/api/v1/providers/mimo/models/fetch",
            headers=auth_headers,
            json={"persist": False},
        )
        assert r_no_key.status_code == 400
        assert r_no_key.json()["error"]["code"] == "PROVIDER_NOT_CONFIGURED"

        # Fetch with unsaved Token Plan key + base_url_override (without trailing /v1) + persist=True
        r_fetch = await api_client.post(
            "/api/v1/providers/mimo/models/fetch",
            headers=auth_headers,
            json={
                "api_key_override": "tp-tokenplan-7788",
                "base_url_override": "https://token-plan-cn.xiaomimimo.com",
                "persist": True,
            },
        )
        assert r_fetch.status_code == 200
        data = r_fetch.json()["data"]
        assert data["provider_id"] == "mimo"
        assert data["raw_count"] == 6

        # Verify outgoing request URL and dual headers (Authorization Bearer + api-key)
        assert len(captured_requests) == 1
        req = captured_requests[0]
        assert str(req.url) == "https://token-plan-cn.xiaomimimo.com/v1/models"
        assert req.headers["authorization"] == "Bearer tp-tokenplan-7788"
        assert req.headers["api-key"] == "tp-tokenplan-7788"

        # Chat models sorted ahead of audio models
        categories = {m["id"]: m["category"] for m in data["models"]}
        assert categories["mimo-v2.6-pro"] == "chat"
        assert categories["mimo-v2.6-flash"] == "chat"
        assert categories["mimo-v2.6-pro-ultraspeed"] == "chat"
        assert categories["mimo-v2-tts"] == "audio"
        assert categories["mimo-v2-asr"] == "audio"
        assert [m["category"] for m in data["models"][:3]] == ["chat", "chat", "chat"]

        # persist=True must update provider.models with chat/reasoning models only (excluding tts/asr)
        r_settings = await api_client.get("/api/v1/settings", headers=auth_headers)
        mimo_cfg = next(p for p in r_settings.json()["data"]["providers"] if p["id"] == "mimo")
        assert mimo_cfg["models"] == [
            "mimo-v2.6-pro",
            "mimo-v2.6-flash",
            "mimo-v2.6-pro-ultraspeed",
        ]

    @pytest.mark.asyncio
    async def test_fetch_models_subpath_v1_fallback_and_upstream_error_mapping(
        self, test_app, api_client: AsyncClient, auth_headers: dict[str, str], monkeypatch
    ):
        visited_urls: list[str] = []

        def _fallback_handler(request: httpx.Request) -> httpx.Response:
            visited_urls.append(str(request.url))
            if str(request.url).endswith("/openai/models"):
                return httpx.Response(404, text="Not Found")
            return httpx.Response(
                200,
                json={
                    "data": [
                        {"id": "gpt-5", "owned_by": "openai"},
                        {"id": "o4-mini", "owned_by": "openai"},
                        {"id": "whisper-1", "owned_by": "openai"},
                        {"id": "text-embedding-3-small", "owned_by": "openai"},
                        {"id": "dall-e-3", "owned_by": "openai"},
                    ]
                },
            )

        monkeypatch.setattr(
            test_app.state.container.gateway,
            "create_http_client",
            lambda **kwargs: httpx.AsyncClient(transport=httpx.MockTransport(_fallback_handler)),
        )

        r_ok = await api_client.post(
            "/api/v1/providers/openai/models/fetch",
            headers=auth_headers,
            json={
                "api_key_override": "sk-openai-test-5555",
                "base_url_override": "https://proxy.example.com/openai",
                "persist": False,
            },
        )
        assert r_ok.status_code == 200
        assert visited_urls == [
            "https://proxy.example.com/openai/models",
            "https://proxy.example.com/openai/v1/models",
        ]
        by_id = {m["id"]: m["category"] for m in r_ok.json()["data"]["models"]}
        assert by_id == {
            "gpt-5": "chat",
            "o4-mini": "reasoning",
            "whisper-1": "audio",
            "text-embedding-3-small": "embedding",
            "dall-e-3": "other",
        }

        # Upstream 401 -> PROVIDER_AUTH_FAILED
        monkeypatch.setattr(
            test_app.state.container.gateway,
            "create_http_client",
            lambda **kwargs: httpx.AsyncClient(
                transport=httpx.MockTransport(lambda req: httpx.Response(401, text="invalid key"))
            ),
        )
        r_401 = await api_client.post(
            "/api/v1/providers/deepseek/models/fetch",
            headers=auth_headers,
            json={"api_key_override": "sk-bad-key"},
        )
        assert r_401.status_code == 401
        assert r_401.json()["error"]["code"] == "PROVIDER_AUTH_FAILED"

    @pytest.mark.asyncio
    async def test_connectivity_forwards_selected_model_base_url_and_max_completion_tokens_fallback(
        self, test_app, api_client: AsyncClient, auth_headers: dict[str, str], monkeypatch
    ):
        captured_client_kwargs: dict[str, Any] = {}
        completion_calls: list[dict[str, Any]] = []

        class _FallbackCompletions:
            async def create(self, **kwargs):
                completion_calls.append(kwargs)
                if "max_tokens" in kwargs:
                    req = httpx.Request("POST", "https://api.openai.com/v1/chat/completions")
                    resp = httpx.Response(400, request=req)
                    raise openai.BadRequestError(
                        "Unsupported parameter: 'max_tokens' is not supported; use 'max_completion_tokens'.",
                        response=resp,
                        body=None,
                    )
                return {"id": "chatcmpl_ok"}

        class _FakeClient:
            class chat:
                completions = _FallbackCompletions()

            async def close(self):
                pass

        def _fake_factory(**kwargs):
            captured_client_kwargs.update(kwargs)
            return _FakeClient()

        monkeypatch.setattr(
            test_app.state.container.gateway,
            "create_async_client",
            _fake_factory,
        )

        r_test = await api_client.post(
            "/api/v1/providers/mimo/test",
            headers=auth_headers,
            json={
                "model": "mimo-v2.6-pro-ultraspeed",
                "api_key_override": "tp-override-9999",
                "base_url_override": "https://token-plan-cn.xiaomimimo.com/v1/",
            },
        )
        assert r_test.status_code == 200
        body = r_test.json()["data"]
        assert body["reachable"] is True
        assert body["model"] == "mimo-v2.6-pro-ultraspeed"

        assert captured_client_kwargs["provider_id"] == "mimo"
        assert captured_client_kwargs["base_url"] == "https://token-plan-cn.xiaomimimo.com/v1"
        assert captured_client_kwargs["api_key"] == "tp-override-9999"

        # First call used max_tokens=1, second fallback call used max_completion_tokens=16
        assert len(completion_calls) == 2
        assert completion_calls[0]["model"] == "mimo-v2.6-pro-ultraspeed"
        assert completion_calls[0]["max_tokens"] == 1
        assert completion_calls[1]["model"] == "mimo-v2.6-pro-ultraspeed"
        assert completion_calls[1]["max_completion_tokens"] == 16

    @pytest.mark.asyncio
    async def test_transient_presave_and_multi_instance_mimo_lifecycle(
        self, test_app, api_client: AsyncClient, auth_headers: dict[str, str], monkeypatch
    ):
        captured_requests: list[httpx.Request] = []

        def _handler(request: httpx.Request) -> httpx.Response:
            captured_requests.append(request)
            return httpx.Response(
                200,
                json={
                    "data": [
                        {"id": "mimo-v2.6-pro", "owned_by": "xiaomi"},
                        {"id": "mimo-v2-tts", "owned_by": "xiaomi"},
                    ]
                },
            )

        monkeypatch.setattr(
            test_app.state.container.gateway,
            "create_http_client",
            lambda **kwargs: httpx.AsyncClient(transport=httpx.MockTransport(_handler)),
        )

        # 1. Pre-save fetch for an unsaved second MiMo instance (`mimo-2`) succeeds with dual headers
        r_presave_fetch = await api_client.post(
            "/api/v1/providers/mimo-2/models/fetch",
            headers=auth_headers,
            json={
                "api_key_override": "tp-second-instance-5555",
                "base_url_override": "https://token-plan-cn.xiaomimimo.com/v1",
                "persist": False,
            },
        )
        assert r_presave_fetch.status_code == 200
        assert len(captured_requests) == 1
        assert captured_requests[0].headers["authorization"] == "Bearer tp-second-instance-5555"
        assert captured_requests[0].headers["api-key"] == "tp-second-instance-5555"

        # Missing overrides on unsaved ID still fails with 400 PROVIDER_NOT_CONFIGURED
        r_unknown = await api_client.post(
            "/api/v1/providers/mimo-2/models/fetch",
            headers=auth_headers,
            json={"persist": False},
        )
        assert r_unknown.status_code == 400
        assert r_unknown.json()["error"]["code"] == "PROVIDER_NOT_CONFIGURED"

        # 2. Pre-save connectivity test for unsaved `mimo-2` succeeds
        class _FakeCompletions:
            async def create(self, **kwargs):
                return {"id": "ok"}

        class _FakeClient:
            class chat:
                completions = _FakeCompletions()

            async def close(self):
                pass

        monkeypatch.setattr(
            test_app.state.container.gateway,
            "create_async_client",
            lambda **kwargs: _FakeClient(),
        )
        r_presave_test = await api_client.post(
            "/api/v1/providers/mimo-2/test",
            headers=auth_headers,
            json={
                "model": "mimo-v2.6-pro",
                "api_key_override": "tp-second-instance-5555",
                "base_url_override": "https://token-plan-cn.xiaomimimo.com/v1",
            },
        )
        assert r_presave_test.status_code == 200
        assert r_presave_test.json()["data"]["model"] == "mimo-v2.6-pro"

        # 3. Persist `mimo-2` via PUT /settings + PUT /secret, then delete cleanly
        r_get = await api_client.get("/api/v1/settings", headers=auth_headers)
        providers = [
            {k: v for k, v in p.items() if k not in ("has_api_key", "masked_key")}
            for p in r_get.json()["data"]["providers"]
        ]
        providers.append(
            {
                "id": "mimo-2",
                "name": "小米 MiMo Token Plan",
                "protocol": "openai_compatible",
                "base_url": "https://token-plan-cn.xiaomimimo.com/v1",
                "models": ["mimo-v2.6-pro"],
                "builtin": False,
            }
        )
        r_save_cfg = await api_client.put(
            "/api/v1/settings",
            headers=auth_headers,
            json={"providers": providers},
        )
        assert r_save_cfg.status_code == 200
        r_save_key = await api_client.put(
            "/api/v1/providers/mimo-2/secret",
            headers=auth_headers,
            json={"api_key": "tp-second-instance-5555"},
        )
        assert r_save_key.status_code == 200
        assert r_save_key.json()["data"]["masked_key"] == "tp-****5555"

        # Delete secret + remove custom instance
        r_del_key = await api_client.delete("/api/v1/providers/mimo-2/secret", headers=auth_headers)
        assert r_del_key.status_code == 200
        remaining = [p for p in providers if p["id"] != "mimo-2"]
        r_rm = await api_client.put(
            "/api/v1/settings",
            headers=auth_headers,
            json={"providers": remaining},
        )
        assert r_rm.status_code == 200
        assert all(p["id"] != "mimo-2" for p in r_rm.json()["data"]["providers"])

    @pytest.mark.asyncio
    async def test_gemini_prefix_normalization_domestic_urls_categories_and_dashscope_batch_cap(
        self, test_app, api_client: AsyncClient, auth_headers: dict[str, str], monkeypatch
    ):
        from app.providers.gateway import ResolvedModelTarget
        from app.providers.presets import (
            classify_model_category,
            normalize_fetched_model_id,
            recommended_embedding_batch_size,
            resolve_models_endpoint_urls,
        )

        # 1. Verify official endpoint URL resolution across domestic providers + Gemini
        assert resolve_models_endpoint_urls(
            "https://generativelanguage.googleapis.com/v1beta/openai"
        ) == ["https://generativelanguage.googleapis.com/v1beta/openai/models"]
        assert resolve_models_endpoint_urls(
            "https://dashscope.aliyuncs.com/compatible-mode/v1"
        ) == ["https://dashscope.aliyuncs.com/compatible-mode/v1/models"]
        assert resolve_models_endpoint_urls("https://ark.cn-beijing.volces.com/api/v3") == [
            "https://ark.cn-beijing.volces.com/api/v3/models"
        ]
        assert resolve_models_endpoint_urls("https://open.bigmodel.cn/api/paas/v4") == [
            "https://open.bigmodel.cn/api/paas/v4/models"
        ]
        assert resolve_models_endpoint_urls("https://qianfan.baidubce.com/v2") == [
            "https://qianfan.baidubce.com/v2/models"
        ]

        # 2. Verify model categorization across domestic reasoning/embedding/media families
        assert classify_model_category("qwq-plus") == "reasoning"
        assert classify_model_category("hunyuan-t1-latest") == "reasoning"
        assert classify_model_category("glm-z1-air") == "reasoning"
        assert classify_model_category("ernie-x1-turbo-32k") == "reasoning"
        assert classify_model_category("kimi-k2-thinking") == "reasoning"
        assert classify_model_category("text-embedding-v4") == "embedding"
        assert classify_model_category("gemini-embedding-001") == "embedding"
        assert classify_model_category("cosyvoice-v2") == "audio"
        assert classify_model_category("wanx2.1-t2i-turbo") == "other"
        assert classify_model_category("imagen-3.0-generate-002") == "other"

        # 3. Verify Gemini `models/` prefix stripping on /models fetch
        assert (
            normalize_fetched_model_id(
                "models/gemini-2.5-flash",
                provider_id="gemini",
                base_url="https://generativelanguage.googleapis.com/v1beta/openai",
            )
            == "gemini-2.5-flash"
        )
        monkeypatch.setattr(
            test_app.state.container.gateway,
            "create_http_client",
            lambda **kwargs: httpx.AsyncClient(
                transport=httpx.MockTransport(
                    lambda req: httpx.Response(
                        200,
                        json={
                            "data": [
                                {"id": "models/gemini-2.5-pro", "owned_by": "google"},
                                {"id": "models/gemini-2.5-flash", "owned_by": "google"},
                                {"id": "models/gemini-embedding-001", "owned_by": "google"},
                                {"id": "models/imagen-3.0-generate-002", "owned_by": "google"},
                            ]
                        },
                    )
                )
            ),
        )
        r_gem = await api_client.post(
            "/api/v1/providers/gemini/models/fetch",
            headers=auth_headers,
            json={
                "api_key_override": "AIzaSy-test-gemini-9999",
                "base_url_override": "https://generativelanguage.googleapis.com/v1beta/openai",
                "persist": False,
            },
        )
        assert r_gem.status_code == 200
        gem_models = {m["id"]: m["category"] for m in r_gem.json()["data"]["models"]}
        assert gem_models == {
            "gemini-2.5-pro": "chat",
            "gemini-2.5-flash": "chat",
            "gemini-embedding-001": "embedding",
            "imagen-3.0-generate-002": "other",
        }

        # 4. Verify DashScope embedding batch size is capped to <= 10
        assert (
            recommended_embedding_batch_size(
                provider_id="qwen",
                base_url="https://dashscope.aliyuncs.com/compatible-mode/v1",
                default=32,
            )
            == 10
        )
        assert (
            recommended_embedding_batch_size(
                provider_id="openai",
                base_url="https://api.openai.com/v1",
                default=32,
            )
            == 32
        )

        # 5. Verify stream_chat auto-drops unsupported temperature (e.g. Kimi thinking / o-series)
        stream_calls: list[dict[str, Any]] = []

        class _FakeDelta:
            def __init__(self, content: str):
                self.content = content
                self.reasoning_content = None

        class _FakeChoice:
            def __init__(self, content: str):
                self.delta = _FakeDelta(content)

        class _FakeChunk:
            def __init__(self, content: str):
                self.choices = [_FakeChoice(content)]
                self.usage = None

        async def _fake_stream():
            yield _FakeChunk("OK")

        class _TempRejectCompletions:
            async def create(self, **kwargs):
                stream_calls.append(kwargs)
                if "temperature" in kwargs:
                    req = httpx.Request("POST", "https://api.moonshot.cn/v1/chat/completions")
                    resp = httpx.Response(400, request=req)
                    raise openai.BadRequestError(
                        "invalid temperature: only 1 is allowed for this model",
                        response=resp,
                        body=None,
                    )
                return _fake_stream()

        class _FakeStreamClient:
            class chat:
                completions = _TempRejectCompletions()

            async def close(self):
                pass

        monkeypatch.setattr(
            test_app.state.container.gateway,
            "create_async_client",
            lambda **kwargs: _FakeStreamClient(),
        )
        target = ResolvedModelTarget(
            provider_id="kimi",
            provider_name="Kimi",
            base_url="https://api.moonshot.cn/v1",
            model="kimi-k2-thinking",
            api_key="sk-kimi-test",
        )
        tokens = [
            d.text
            async for d in test_app.state.container.gateway.stream_chat(
                target=target,
                messages=[{"role": "user", "content": "hi"}],
                temperature=0.1,
            )
            if d.kind == "token"
        ]
        assert tokens == ["OK"]
        assert len(stream_calls) == 2
        assert "temperature" in stream_calls[0]
        assert "temperature" not in stream_calls[1]
