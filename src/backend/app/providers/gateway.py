"""Unified multi-vendor LLM gateway with slot resolution, retry policy, and streaming."""

from __future__ import annotations

import time
from dataclasses import dataclass
from typing import Any, AsyncIterator

import openai
from tenacity import (
    AsyncRetrying,
    retry_if_exception,
    stop_after_attempt,
    wait_exponential,
)

from app.core.envelope import AppError, ErrorCode
from app.providers.presets import is_retryable_openai_error, map_openai_error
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


class ProviderGateway:
    """Resolves configured model slots, creates OpenAI-Compatible clients, and streams completions."""

    def __init__(self, workspace: WorkspaceManager) -> None:
        self.workspace = workspace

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

        if not provider_id or not model_name:
            raise AppError(
                ErrorCode.PROVIDER_NOT_CONFIGURED,
                f"模型槽位 '{slot}' 尚未配置厂商或模型，请先在设置中完成配置",
                status_code=400,
                details={"slot": slot},
            )

        provider = self.workspace.get_provider(provider_id)
        if provider is None:
            raise AppError(
                ErrorCode.PROVIDER_NOT_CONFIGURED,
                f"未找到厂商配置: {provider_id}",
                status_code=400,
                details={"provider_id": provider_id},
            )

        api_key = self.workspace.secret_store.get_provider_key(provider_id)
        if not api_key:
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

    def create_async_client(self, *, base_url: str, api_key: str, timeout: float = 60.0) -> openai.AsyncOpenAI:
        return openai.AsyncOpenAI(
            api_key=api_key,
            base_url=base_url,
            timeout=timeout,
            max_retries=0,
        )

    async def test_connectivity(
        self,
        *,
        provider_id: str,
        model: str | None = None,
        api_key_override: str | None = None,
    ) -> dict[str, Any]:
        provider = self.workspace.get_provider(provider_id)
        if provider is None:
            raise AppError(
                ErrorCode.PROVIDER_NOT_CONFIGURED,
                f"未找到厂商配置: {provider_id}",
                status_code=400,
                details={"provider_id": provider_id},
            )

        api_key = (api_key_override or "").strip() or self.workspace.secret_store.get_provider_key(provider_id)
        if not api_key:
            raise AppError(
                ErrorCode.PROVIDER_NOT_CONFIGURED,
                f"厂商 {provider['name']} 未配置 API Key",
                status_code=400,
                details={"provider_id": provider_id},
            )

        target_model = (model or "").strip() or (
            provider["models"][0] if provider.get("models") else ""
        )
        if not target_model:
            raise AppError(
                ErrorCode.VALIDATION_ERROR,
                "请指定待测试的模型名称",
                status_code=400,
                details={"provider_id": provider_id},
            )

        client = self.create_async_client(
            base_url=provider["base_url"],
            api_key=api_key,
            timeout=20.0,
        )
        start = time.perf_counter()
        try:
            await client.chat.completions.create(
                model=target_model,
                messages=[{"role": "user", "content": "ping"}],
                max_tokens=1,
            )
            latency_ms = int((time.perf_counter() - start) * 1000)
            return {
                "reachable": True,
                "latency_ms": latency_ms,
                "model": target_model,
            }
        except Exception as exc:
            raise map_openai_error(exc, provider_id) from exc
        finally:
            await client.close()

    async def stream_chat(
        self,
        *,
        target: ResolvedModelTarget,
        messages: list[dict[str, str]],
        temperature: float = 0.1,
    ) -> AsyncIterator[StreamDelta]:
        """Stream OpenAI-compatible chat completion with exponential retry and DeepSeek reasoning support."""
        client = self.create_async_client(base_url=target.base_url, api_key=target.api_key)

        async def _open_stream(include_usage: bool):
            kwargs: dict[str, Any] = {
                "model": target.model,
                "messages": messages,
                "stream": True,
                "temperature": temperature,
            }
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

        try:
            try:
                stream = await _open_stream(include_usage=True)
            except openai.BadRequestError as exc:
                # Some OpenAI-compatible vendors reject stream_options
                if "stream_options" in str(exc).lower():
                    stream = await _open_stream(include_usage=False)
                else:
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
            await client.close()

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
            timeout=timeout,
        )

        async def _call(*, use_json_format: bool, include_temperature: bool):
            kwargs: dict[str, Any] = {
                "model": target.model,
                "messages": messages,
                "stream": False,
            }
            if include_temperature:
                kwargs["temperature"] = temperature
            if use_json_format:
                kwargs["response_format"] = {"type": "json_object"}
            if max_tokens is not None:
                kwargs["max_tokens"] = max_tokens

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
            while True:
                try:
                    resp = await _call(use_json_format=use_json, include_temperature=use_temp)
                    break
                except openai.BadRequestError as exc:
                    err_lower = str(exc).lower()
                    if use_json and ("response_format" in err_lower or "json_object" in err_lower):
                        use_json = False
                        continue
                    if use_temp and "temperature" in err_lower:
                        use_temp = False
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
            await client.close()
