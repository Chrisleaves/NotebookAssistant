"""Unified multi-vendor LLM gateway with slot resolution, retry policy, and streaming."""

from __future__ import annotations

import asyncio
import time
from dataclasses import dataclass
from typing import Any, AsyncIterator

import httpx
import openai
from tenacity import (
    AsyncRetrying,
    retry_if_exception,
    stop_after_attempt,
    wait_exponential,
)

from app.core.envelope import AppError, ErrorCode
from app.core.token_counter import count_tokens
from app.providers.presets import (
    CATEGORY_SORT_ORDER,
    build_provider_extra_headers,
    classify_model_category,
    is_retryable_openai_error,
    map_http_status_error,
    map_httpx_error,
    map_openai_error,
    normalize_fetched_model_id,
    recommended_embedding_batch_size,
    resolve_models_endpoint_urls,
)
from app.storage.registry import WorkspaceManager


@dataclass
class ResolvedModelTarget:
    provider_id: str
    provider_name: str
    base_url: str
    model: str
    api_key: str


@dataclass
class StreamDelta:
    kind: str  # "reasoning" | "token" | "usage"
    text: str = ""
    prompt_tokens: int = 0
    completion_tokens: int = 0


@dataclass
class CompletionResult:
    content: str
    reasoning_content: str | None = None
    prompt_tokens: int = 0
    completion_tokens: int = 0


@dataclass
class EmbeddingResult:
    vectors: list[list[float]]
    dim: int
    prompt_tokens: int = 0
    model: str = ""


class ProviderGateway:
    """Resolves configured model slots, creates OpenAI-Compatible clients, and streams completions."""

    def __init__(self, workspace: WorkspaceManager) -> None:
        self.workspace = workspace
        self._shared_http_client: httpx.AsyncClient | None = None
        self._shared_http_loop: asyncio.AbstractEventLoop | None = None
        self._pooled_client_ids: set[int] = set()

    def _get_shared_http_client(self) -> httpx.AsyncClient | None:
        """Return a keep-alive pooled httpx.AsyncClient bound to the active running event loop."""
        try:
            loop = asyncio.get_running_loop()
        except RuntimeError:
            return None
        if loop.is_closed():
            return None
        if (
            self._shared_http_client is not None
            and not self._shared_http_client.is_closed
            and self._shared_http_loop is loop
        ):
            return self._shared_http_client
        old_client = self._shared_http_client
        old_loop = self._shared_http_loop
        if old_client is not None and not old_client.is_closed and old_loop is not None and not old_loop.is_closed():
            try:
                old_loop.call_soon_threadsafe(old_loop.create_task, old_client.aclose())
            except Exception:
                pass
        self._pooled_client_ids.clear()
        self._shared_http_client = httpx.AsyncClient(
            timeout=60.0,
            limits=httpx.Limits(
                max_connections=32,
                max_keepalive_connections=16,
                keepalive_expiry=60.0,
            ),
            follow_redirects=False,
        )
        self._shared_http_loop = loop
        return self._shared_http_client

    async def aclose(self) -> None:
        """Close the shared HTTP connection pool during FastAPI lifespan shutdown."""
        client = self._shared_http_client
        self._shared_http_client = None
        self._shared_http_loop = None
        self._pooled_client_ids.clear()
        if client is not None and not client.is_closed:
            await client.aclose()

    def resolve_target(
        self,
        *,
        slot: str = "chat",
        model_override: dict[str, Any] | str | None = None,
    ) -> ResolvedModelTarget:
        settings = self.workspace.get_settings_raw()
        slots = settings.get("model_slots") or {}
        slot_cfg = slots.get(slot)

        provider_id: str | None = None
        model_name: str | None = None

        if isinstance(model_override, dict):
            provider_id = model_override.get("provider_id")
            model_name = model_override.get("model")
        elif isinstance(model_override, str) and model_override.strip():
            raw_ov = model_override.strip()
            if "/" in raw_ov:
                provider_id, model_name = raw_ov.split("/", 1)
            else:
                model_name = raw_ov

        if not provider_id and isinstance(slot_cfg, dict):
            provider_id = slot_cfg.get("provider_id")
        if not model_name and isinstance(slot_cfg, dict):
            model_name = slot_cfg.get("model")

        # Reasoning & Vision default seamlessly to the primary Chat slot when left unset
        if (not provider_id or not model_name) and slot in {"reasoning", "vision"} and model_override is None:
            chat_cfg = slots.get("chat")
            if isinstance(chat_cfg, dict):
                provider_id = provider_id or chat_cfg.get("provider_id")
                model_name = model_name or chat_cfg.get("model")

        if not provider_id or not model_name:
            raise AppError(
                ErrorCode.PROVIDER_NOT_CONFIGURED,
                f"模型槽位 '{slot}' 尚未配置厂商或模型，请先在设置中完成配置",
                status_code=400,
                details={"slot": slot},
            )

        provider = next(
            (p for p in (settings.get("providers") or []) if p.get("id") == provider_id),
            None,
        )
        if provider is None:
            raise AppError(
                ErrorCode.PROVIDER_NOT_CONFIGURED,
                f"未找到厂商配置: {provider_id}",
                status_code=400,
                details={"provider_id": provider_id},
            )

        api_key = self.workspace.secret_store.get_provider_key(provider_id)
        if not api_key:
            # Custom non-builtin endpoints (e.g. local Ollama / vLLM gateways) may operate without an API key
            if not bool(provider.get("builtin", True)):
                api_key = "sk-no-key-required"
            else:
                raise AppError(
                    ErrorCode.PROVIDER_NOT_CONFIGURED,
                    f"厂商 {provider['name']} 尚未配置 API Key，请先在设置弹窗中填入密钥",
                    status_code=400,
                    details={"provider_id": provider_id, "slot": slot},
                )

        return ResolvedModelTarget(
            provider_id=provider_id,
            provider_name=provider["name"],
            base_url=provider["base_url"],
            model=model_name,
            api_key=api_key,
        )

    def resolve_slot_with_fallback(
        self,
        *,
        primary: str,
        fallback: str = "chat",
        model_override: dict[str, Any] | str | None = None,
    ) -> ResolvedModelTarget:
        """Resolve primary model slot, gracefully falling back to secondary slot if unconfigured."""
        if model_override is not None:
            return self.resolve_target(slot=primary, model_override=model_override)
        try:
            return self.resolve_target(slot=primary)
        except AppError as exc:
            if exc.code == ErrorCode.PROVIDER_NOT_CONFIGURED and fallback and fallback != primary:
                return self.resolve_target(slot=fallback)
            raise

    def try_resolve_embedding_target(self) -> ResolvedModelTarget | None:
        """Resolve optional `embedding` slot without raising when unconfigured or missing key."""
        try:
            return self.resolve_target(slot="embedding")
        except AppError:
            return None

    def create_async_client(
        self,
        *,
        base_url: str,
        api_key: str,
        provider_id: str | None = None,
        timeout: float = 60.0,
    ) -> openai.AsyncOpenAI:
        extra_headers = build_provider_extra_headers(
            provider_id=provider_id,
            base_url=base_url,
            api_key=api_key,
        )
        shared_http = self._get_shared_http_client()
        kwargs: dict[str, Any] = {
            "api_key": api_key,
            "base_url": base_url.rstrip("/"),
            "timeout": timeout,
            "max_retries": 0,
            "default_headers": extra_headers or None,
        }
        if shared_http is not None:
            kwargs["http_client"] = shared_http
        client = openai.AsyncOpenAI(**kwargs)
        if shared_http is not None:
            self._pooled_client_ids.add(id(client))
        return client

    def create_http_client(self, *, timeout: float = 20.0) -> httpx.AsyncClient:
        shared_http = self._get_shared_http_client()
        if shared_http is not None:
            return shared_http
        return httpx.AsyncClient(timeout=timeout, follow_redirects=False)

    @staticmethod
    def _validate_base_url_and_key_scope(
        *,
        effective_base_url: str,
        provider: dict[str, Any] | None,
        has_key_override: bool,
        provider_id: str,
    ) -> None:
        from urllib.parse import urlparse

        parsed = urlparse(effective_base_url)
        if parsed.scheme not in {"http", "https"} or not parsed.netloc:
            raise AppError(
                ErrorCode.VALIDATION_ERROR,
                "Base URL 必须是合法的 http:// 或 https:// 地址",
                status_code=400,
                details={"provider_id": provider_id},
            )
        if provider is None or has_key_override:
            return
        saved_url = str(provider.get("base_url") or "").strip()
        if not saved_url:
            return
        saved_parsed = urlparse(saved_url)
        new_host = (parsed.hostname or "").lower()
        saved_host = (saved_parsed.hostname or "").lower()
        if not saved_host or (parsed.scheme == saved_parsed.scheme and new_host == saved_host):
            return
        # Allow switching regional official subdomains on the same registrable domain (e.g. *.xiaomimimo.com)
        saved_parts = saved_host.split(".")
        new_parts = new_host.split(".")
        same_root_domain = (
            len(saved_parts) >= 2
            and len(new_parts) >= 2
            and saved_parts[-2:] == new_parts[-2:]
        )
        if not same_root_domain:
            raise AppError(
                ErrorCode.VALIDATION_ERROR,
                "修改接口域名时请一并提供对应的 API Key，避免已存密钥发送至新地址",
                status_code=400,
                details={"provider_id": provider_id},
            )

    async def _release_openai_client(self, client: Any) -> None:
        cid = id(client)
        if cid in self._pooled_client_ids:
            self._pooled_client_ids.discard(cid)
            return
        await client.close()

    async def fetch_models(
        self,
        *,
        provider_id: str,
        api_key_override: str | None = None,
        base_url_override: str | None = None,
        persist: bool = False,
    ) -> dict[str, Any]:
        """Fetch live model list from `<base_url>/models` with category classification."""
        provider = self.workspace.get_provider(provider_id)
        cleaned_key_override = (api_key_override or "").strip()
        cleaned_url_override = (base_url_override or "").strip()

        if provider is None:
            # Allow transient pre-save model fetch for a newly allocated provider ID when overrides are supplied
            if persist or not cleaned_key_override or not cleaned_url_override:
                raise AppError(
                    ErrorCode.PROVIDER_NOT_CONFIGURED,
                    f"未找到厂商配置: {provider_id}",
                    status_code=400,
                    details={"provider_id": provider_id},
                )
            api_key = cleaned_key_override
            effective_base_url = cleaned_url_override
        else:
            api_key = cleaned_key_override or self.workspace.secret_store.get_provider_key(
                provider_id
            )
            if not api_key and not bool(provider.get("builtin", True)):
                api_key = "sk-no-key-required"
            if not api_key:
                raise AppError(
                    ErrorCode.PROVIDER_NOT_CONFIGURED,
                    f"厂商 {provider['name']} 未配置 API Key",
                    status_code=400,
                    details={"provider_id": provider_id},
                )
            effective_base_url = cleaned_url_override or str(provider.get("base_url") or "").strip()
        self._validate_base_url_and_key_scope(
            effective_base_url=effective_base_url,
            provider=provider,
            has_key_override=bool(cleaned_key_override),
            provider_id=provider_id,
        )
        candidate_urls = resolve_models_endpoint_urls(effective_base_url)
        if not candidate_urls:
            raise AppError(
                ErrorCode.VALIDATION_ERROR,
                "Base URL 不能为空",
                status_code=400,
                details={"provider_id": provider_id},
            )

        headers: dict[str, str] = {
            "Authorization": f"Bearer {api_key}",
            "Accept": "application/json",
            **build_provider_extra_headers(
                provider_id=provider_id,
                base_url=effective_base_url,
                api_key=api_key,
            ),
        }

        http_client = self.create_http_client(timeout=20.0)
        try:
            response: httpx.Response | None = None
            for idx, url in enumerate(candidate_urls):
                response = await http_client.get(url, headers=headers, timeout=20.0)
                if response.status_code == 404 and idx + 1 < len(candidate_urls):
                    continue
                break

            assert response is not None
            if response.status_code >= 400:
                raise map_http_status_error(
                    response.status_code,
                    response.text,
                    provider_id,
                    headers=response.headers,
                )

            try:
                payload = response.json()
            except ValueError as exc:
                raise AppError(
                    ErrorCode.PROVIDER_UPSTREAM_ERROR,
                    f"厂商 {provider_id} /models 返回了非 JSON 响应",
                    status_code=502,
                    details={"provider_id": provider_id, "reason": str(exc)},
                    retryable=False,
                ) from exc

            if isinstance(payload, dict):
                raw_items = payload.get("data")
                if raw_items is None:
                    raw_items = payload.get("models")
            elif isinstance(payload, list):
                raw_items = payload
            else:
                raw_items = None

            if not isinstance(raw_items, list):
                raise AppError(
                    ErrorCode.PROVIDER_UPSTREAM_ERROR,
                    f"厂商 {provider_id} /models 返回格式缺少标准 data 列表",
                    status_code=502,
                    details={"provider_id": provider_id},
                    retryable=False,
                )

            raw_count = len(raw_items)
            models_out: list[dict[str, str]] = []
            seen_ids: set[str] = set()
            for item in raw_items:
                if isinstance(item, dict):
                    raw_mid = str(item.get("id") or "").strip()
                    owned_by = str(item.get("owned_by") or "").strip()
                elif isinstance(item, str):
                    raw_mid = item.strip()
                    owned_by = ""
                else:
                    continue
                mid = normalize_fetched_model_id(
                    raw_mid,
                    provider_id=provider_id,
                    base_url=effective_base_url,
                )
                if not mid or mid in seen_ids:
                    continue
                seen_ids.add(mid)
                category = classify_model_category(mid)
                models_out.append(
                    {
                        "id": mid,
                        "category": category,
                        "owned_by": owned_by,
                    }
                )

            models_out.sort(key=lambda m: CATEGORY_SORT_ORDER.get(m["category"], 99))  # type: ignore[arg-type]

            if persist and models_out:
                preferred = [m["id"] for m in models_out if m["category"] in ("chat", "reasoning")]
                to_persist = preferred or [m["id"] for m in models_out]
                self.workspace.update_provider_models(provider_id, to_persist)

            return {
                "provider_id": provider_id,
                "models": models_out,
                "raw_count": raw_count,
            }
        except AppError:
            raise
        except Exception as exc:
            raise map_httpx_error(exc, provider_id) from exc
        finally:
            if http_client is not self._shared_http_client:
                await http_client.aclose()

    async def test_connectivity(
        self,
        *,
        provider_id: str,
        model: str | None = None,
        api_key_override: str | None = None,
        base_url_override: str | None = None,
    ) -> dict[str, Any]:
        provider = self.workspace.get_provider(provider_id)
        cleaned_key_override = (api_key_override or "").strip()
        cleaned_url_override = (base_url_override or "").strip().rstrip("/")
        cleaned_model = (model or "").strip()

        if provider is None:
            # Allow transient pre-save connectivity test for a newly allocated provider ID
            if not cleaned_key_override or not cleaned_url_override:
                raise AppError(
                    ErrorCode.PROVIDER_NOT_CONFIGURED,
                    f"未找到厂商配置: {provider_id}",
                    status_code=400,
                    details={"provider_id": provider_id},
                )
            api_key = cleaned_key_override
            effective_base_url = cleaned_url_override
            target_model = cleaned_model
        else:
            api_key = cleaned_key_override or self.workspace.secret_store.get_provider_key(
                provider_id
            )
            if not api_key and not bool(provider.get("builtin", True)):
                api_key = "sk-no-key-required"
            if not api_key:
                raise AppError(
                    ErrorCode.PROVIDER_NOT_CONFIGURED,
                    f"厂商 {provider['name']} 未配置 API Key",
                    status_code=400,
                    details={"provider_id": provider_id},
                )
            target_model = cleaned_model or (
                provider["models"][0] if provider.get("models") else ""
            )
            effective_base_url = cleaned_url_override or provider["base_url"]

        if not target_model:
            raise AppError(
                ErrorCode.VALIDATION_ERROR,
                "请指定待测试的模型名称",
                status_code=400,
                details={"provider_id": provider_id},
            )
        if not effective_base_url:
            raise AppError(
                ErrorCode.VALIDATION_ERROR,
                "Base URL 不能为空",
                status_code=400,
                details={"provider_id": provider_id},
            )
        self._validate_base_url_and_key_scope(
            effective_base_url=effective_base_url,
            provider=provider,
            has_key_override=bool(cleaned_key_override),
            provider_id=provider_id,
        )

        client = self.create_async_client(
            base_url=effective_base_url,
            api_key=api_key,
            provider_id=provider_id,
            timeout=20.0,
        )
        start = time.perf_counter()
        try:
            if classify_model_category(target_model) == "embedding":
                await client.embeddings.create(
                    model=target_model,
                    input=["ping"],
                )
            else:
                try:
                    await client.chat.completions.create(
                        model=target_model,
                        messages=[{"role": "user", "content": "ping"}],
                        max_tokens=1,
                    )
                except openai.BadRequestError as exc:
                    err_lower = str(exc).lower()
                    if any(
                        kw in err_lower
                        for kw in (
                            "max_tokens",
                            "max_completion_tokens",
                            "thinking",
                            "budget",
                            "range",
                        )
                    ):
                        try:
                            await client.chat.completions.create(
                                model=target_model,
                                messages=[{"role": "user", "content": "ping"}],
                                max_completion_tokens=16,
                            )
                        except openai.BadRequestError:
                            await client.chat.completions.create(
                                model=target_model,
                                messages=[{"role": "user", "content": "ping"}],
                                max_tokens=16,
                            )
                    else:
                        raise
            latency_ms = int((time.perf_counter() - start) * 1000)
            return {
                "reachable": True,
                "latency_ms": latency_ms,
                "model": target_model,
            }
        except Exception as exc:
            raise map_openai_error(exc, provider_id) from exc
        finally:
            await self._release_openai_client(client)

    @staticmethod
    def _has_multimodal_images(messages: list[dict[str, Any]]) -> bool:
        for msg in messages:
            content = msg.get("content")
            if isinstance(content, list) and any(
                isinstance(part, dict) and part.get("type") == "image_url" for part in content
            ):
                return True
        return False

    @staticmethod
    def _flatten_multimodal_messages(messages: list[dict[str, Any]]) -> list[dict[str, Any]]:
        flattened: list[dict[str, Any]] = []
        for msg in messages:
            content = msg.get("content")
            if isinstance(content, list):
                text_parts = [
                    str(part.get("text", ""))
                    for part in content
                    if isinstance(part, dict) and part.get("type") == "text"
                ]
                flattened.append({**msg, "content": "\n".join(p for p in text_parts if p)})
            else:
                flattened.append(msg)
        return flattened

    async def stream_chat(
        self,
        *,
        target: ResolvedModelTarget,
        messages: list[dict[str, Any]],
        temperature: float = 0.1,
    ) -> AsyncIterator[StreamDelta]:
        """Stream OpenAI-compatible chat completion with exponential retry, multimodal fallback, and reasoning support."""
        client = self.create_async_client(
            base_url=target.base_url,
            api_key=target.api_key,
            provider_id=target.provider_id,
        )

        async def _open_stream(
            include_usage: bool,
            include_temperature: bool,
            payload_messages: list[dict[str, Any]],
        ):
            kwargs: dict[str, Any] = {
                "model": target.model,
                "messages": payload_messages,
                "stream": True,
            }
            if include_temperature:
                kwargs["temperature"] = temperature
            if include_usage:
                kwargs["stream_options"] = {"include_usage": True}

            async for attempt in AsyncRetrying(
                stop=stop_after_attempt(3),
                wait=wait_exponential(multiplier=1, min=1, max=4),
                retry=retry_if_exception(is_retryable_openai_error),
                reraise=True,
            ):
                with attempt:
                    return await client.chat.completions.create(**kwargs)

        stream: Any = None
        try:
            active_messages = messages
            include_usage = True
            include_temperature = True
            has_images = self._has_multimodal_images(active_messages)
            while True:
                try:
                    stream = await _open_stream(
                        include_usage=include_usage,
                        include_temperature=include_temperature,
                        payload_messages=active_messages,
                    )
                    break
                except openai.BadRequestError as exc:
                    err_lower = str(exc).lower()
                    if include_usage and (
                        "stream_options" in err_lower or "include_usage" in err_lower
                    ):
                        include_usage = False
                        continue
                    if include_temperature and "temperature" in err_lower:
                        include_temperature = False
                        continue
                    if has_images and any(
                        kw in err_lower
                        for kw in ("image", "vision", "multimodal", "content", "type", "invalid")
                    ):
                        # Smoothly fall back to text-only prompt if the selected chat model does not accept image_url
                        active_messages = self._flatten_multimodal_messages(active_messages)
                        has_images = False
                        continue
                    raise

            prompt_tokens = 0
            completion_tokens = 0

            async for chunk in stream:
                usage = getattr(chunk, "usage", None)
                if usage is not None:
                    prompt_tokens = int(getattr(usage, "prompt_tokens", 0) or 0)
                    completion_tokens = int(getattr(usage, "completion_tokens", 0) or 0)

                choices = getattr(chunk, "choices", None) or []
                if not choices:
                    continue
                delta = choices[0].delta

                reasoning_text = getattr(delta, "reasoning_content", None) or getattr(
                    delta, "reasoning", None
                )
                if reasoning_text:
                    yield StreamDelta(kind="reasoning", text=str(reasoning_text))

                content_text = getattr(delta, "content", None)
                if content_text:
                    yield StreamDelta(kind="token", text=str(content_text))

            yield StreamDelta(
                kind="usage",
                prompt_tokens=prompt_tokens,
                completion_tokens=completion_tokens,
            )
        except Exception as exc:
            raise map_openai_error(exc, target.provider_id) from exc
        finally:
            if stream is not None:
                try:
                    await stream.close()
                except Exception:
                    pass
            await self._release_openai_client(client)

    async def complete_chat(
        self,
        *,
        target: ResolvedModelTarget,
        messages: list[dict[str, Any]],
        temperature: float = 0.1,
        json_mode: bool = False,
        max_tokens: int | None = None,
        timeout: float = 90.0,
    ) -> CompletionResult:
        """Non-streaming OpenAI-compatible completion supporting multimodal content & JSON mode."""
        client = self.create_async_client(
            base_url=target.base_url,
            api_key=target.api_key,
            provider_id=target.provider_id,
            timeout=timeout,
        )

        async def _call(
            *,
            use_json_format: bool,
            include_temperature: bool,
            token_param: str | None,
        ):
            kwargs: dict[str, Any] = {
                "model": target.model,
                "messages": messages,
                "stream": False,
            }
            if include_temperature:
                kwargs["temperature"] = temperature
            if use_json_format:
                kwargs["response_format"] = {"type": "json_object"}
            if max_tokens is not None and token_param:
                kwargs[token_param] = max_tokens

            async for attempt in AsyncRetrying(
                stop=stop_after_attempt(3),
                wait=wait_exponential(multiplier=1, min=1, max=4),
                retry=retry_if_exception(is_retryable_openai_error),
                reraise=True,
            ):
                with attempt:
                    return await client.chat.completions.create(**kwargs)

        try:
            use_json = json_mode
            use_temp = True
            token_param: str | None = "max_tokens" if max_tokens is not None else None
            while True:
                try:
                    resp = await _call(
                        use_json_format=use_json,
                        include_temperature=use_temp,
                        token_param=token_param,
                    )
                    break
                except openai.BadRequestError as exc:
                    err_lower = str(exc).lower()
                    if use_json and ("response_format" in err_lower or "json_object" in err_lower):
                        use_json = False
                        continue
                    if use_temp and "temperature" in err_lower:
                        use_temp = False
                        continue
                    if token_param == "max_tokens" and (
                        "max_completion_tokens" in err_lower or "max_tokens" in err_lower
                    ):
                        token_param = "max_completion_tokens"
                        continue
                    if token_param == "max_completion_tokens" and "max_completion_tokens" in err_lower:
                        token_param = None
                        continue
                    raise

            choices = getattr(resp, "choices", None) or []
            content_text = ""
            reasoning_text: str | None = None
            if choices:
                msg = choices[0].message
                raw_content = getattr(msg, "content", None)
                if isinstance(raw_content, str):
                    content_text = raw_content
                elif isinstance(raw_content, list):
                    parts = [
                        str(item.get("text", ""))
                        for item in raw_content
                        if isinstance(item, dict) and item.get("type") == "text"
                    ]
                    content_text = "".join(parts)
                raw_reasoning = getattr(msg, "reasoning_content", None) or getattr(
                    msg, "reasoning", None
                )
                if raw_reasoning:
                    reasoning_text = str(raw_reasoning)

            usage = getattr(resp, "usage", None)
            prompt_tokens = int(getattr(usage, "prompt_tokens", 0) or 0) if usage else 0
            completion_tokens = int(getattr(usage, "completion_tokens", 0) or 0) if usage else 0

            return CompletionResult(
                content=content_text,
                reasoning_content=reasoning_text,
                prompt_tokens=prompt_tokens,
                completion_tokens=completion_tokens,
            )
        except Exception as exc:
            raise map_openai_error(exc, target.provider_id) from exc
        finally:
            await self._release_openai_client(client)

    async def embed_texts(
        self,
        *,
        target: ResolvedModelTarget,
        texts: list[str],
        batch_size: int = 32,
        timeout: float = 45.0,
    ) -> EmbeddingResult:
        """OpenAI-compatible POST /embeddings with vendor auth headers and exponential backoff retry."""
        if not texts:
            return EmbeddingResult(vectors=[], dim=0, prompt_tokens=0, model=target.model)

        cleaned_texts = [(t.strip() or " ") for t in texts]
        step = recommended_embedding_batch_size(
            provider_id=target.provider_id,
            base_url=target.base_url,
            default=batch_size,
        )
        client = self.create_async_client(
            base_url=target.base_url,
            api_key=target.api_key,
            provider_id=target.provider_id,
            timeout=timeout,
        )

        all_vectors: list[list[float]] = []
        total_prompt_tokens = 0
        dim = 0

        try:
            for start_idx in range(0, len(cleaned_texts), step):
                batch = cleaned_texts[start_idx : start_idx + step]

                async def _embed_batch(inputs: list[str]):
                    async for attempt in AsyncRetrying(
                        stop=stop_after_attempt(3),
                        wait=wait_exponential(multiplier=1, min=1, max=4),
                        retry=retry_if_exception(is_retryable_openai_error),
                        reraise=True,
                    ):
                        with attempt:
                            return await client.embeddings.create(
                                model=target.model,
                                input=inputs,
                            )

                resp = await _embed_batch(batch)
                data_items = list(getattr(resp, "data", None) or [])
                if len(data_items) != len(batch):
                    raise AppError(
                        ErrorCode.PROVIDER_UPSTREAM_ERROR,
                        f"厂商 {target.provider_id} /embeddings 返回向量数量({len(data_items)})与输入({len(batch)})不匹配",
                        status_code=502,
                        details={"provider_id": target.provider_id, "model": target.model},
                        retryable=False,
                    )

                data_items.sort(key=lambda item: int(getattr(item, "index", 0) or 0))
                for item in data_items:
                    raw_vec = list(getattr(item, "embedding", None) or [])
                    vec = [float(x) for x in raw_vec]
                    if not vec:
                        raise AppError(
                            ErrorCode.PROVIDER_UPSTREAM_ERROR,
                            f"厂商 {target.provider_id} /embeddings 返回了空向量",
                            status_code=502,
                            details={"provider_id": target.provider_id, "model": target.model},
                            retryable=False,
                        )
                    if dim == 0:
                        dim = len(vec)
                    all_vectors.append(vec)

                usage = getattr(resp, "usage", None)
                batch_tokens = int(getattr(usage, "prompt_tokens", 0) or getattr(usage, "total_tokens", 0) or 0) if usage else 0
                if batch_tokens <= 0:
                    batch_tokens = sum(count_tokens(t) for t in batch)
                total_prompt_tokens += batch_tokens

            return EmbeddingResult(
                vectors=all_vectors,
                dim=dim,
                prompt_tokens=total_prompt_tokens,
                model=target.model,
            )
        except Exception as exc:
            raise map_openai_error(exc, target.provider_id) from exc
        finally:
            await self._release_openai_client(client)
