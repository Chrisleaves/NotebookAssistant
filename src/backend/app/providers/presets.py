"""Provider presets, dialect detection, and upstream error code mapping."""

from __future__ import annotations

from typing import Any

import openai

from app.core.envelope import AppError, ErrorCode

REASONING_MODEL_KEYWORDS = ("reasoner", "o1", "o3", "r1", "thinking")


def is_reasoning_model(model_id: str) -> bool:
    lower = model_id.lower()
    return any(kw in lower for kw in REASONING_MODEL_KEYWORDS)


def is_retryable_openai_error(exc: BaseException) -> bool:
    if isinstance(
        exc,
        (
            openai.RateLimitError,
            openai.APITimeoutError,
            openai.APIConnectionError,
            openai.InternalServerError,
        ),
    ):
        return True
    if isinstance(exc, openai.APIStatusError) and exc.status_code >= 500:
        return True
    return False


def map_openai_error(exc: Exception, provider_id: str) -> AppError:
    """Translate OpenAI SDK / HTTP exceptions into strict API-CONTRACT error codes."""
    if isinstance(exc, AppError):
        return exc

    if isinstance(exc, (openai.AuthenticationError, openai.PermissionDeniedError)):
        status = getattr(exc, "status_code", 401) or 401
        return AppError(
            ErrorCode.PROVIDER_AUTH_FAILED,
            f"厂商 {provider_id} API Key 无效或无权访问该模型，请检查密钥与余额",
            status_code=status if status in (401, 403) else 401,
            details={"provider_id": provider_id, "reason": str(exc)},
            retryable=False,
        )

    if isinstance(exc, openai.RateLimitError):
        details: dict[str, Any] = {"provider_id": provider_id}
        resp = getattr(exc, "response", None)
        if resp is not None:
            retry_after = resp.headers.get("retry-after")
            if retry_after and retry_after.isdigit():
                details["retry_after_sec"] = int(retry_after)
        return AppError(
            ErrorCode.PROVIDER_RATE_LIMITED,
            f"厂商 {provider_id} API 触发限流，请稍后重试或切换其他模型槽位",
            status_code=429,
            details=details,
            retryable=True,
        )

    if isinstance(exc, openai.BadRequestError):
        msg_lower = str(exc).lower()
        if any(
            kw in msg_lower
            for kw in ("context length", "maximum context", "too many tokens", "token limit")
        ):
            return AppError(
                ErrorCode.CONTEXT_OVERFLOW,
                "单次请求内容超出模型最大上下文窗口，请减少勾选来源或降低直注阈值",
                status_code=422,
                details={"provider_id": provider_id, "reason": str(exc)},
                retryable=False,
            )
        return AppError(
            ErrorCode.PROVIDER_UPSTREAM_ERROR,
            f"厂商 {provider_id} 请求参数被拒绝: {exc}",
            status_code=502,
            details={"provider_id": provider_id, "reason": str(exc)},
            retryable=False,
        )

    if isinstance(exc, openai.APITimeoutError):
        return AppError(
            ErrorCode.PROVIDER_UPSTREAM_ERROR,
            f"厂商 {provider_id} 请求超时，请稍后重试",
            status_code=504,
            details={"provider_id": provider_id, "reason": str(exc)},
            retryable=True,
        )

    return AppError(
        ErrorCode.PROVIDER_UPSTREAM_ERROR,
        f"厂商 {provider_id} 上游服务异常: {exc}",
        status_code=502,
        details={"provider_id": provider_id, "reason": str(exc)},
        retryable=True,
    )
