"""Provider presets, dialect detection, model categorization, and upstream error code mapping."""

from __future__ import annotations

import re
from typing import Any, Literal
from urllib.parse import urlsplit

import httpx
import openai

from app.core.envelope import AppError, ErrorCode

ModelCategory = Literal["chat", "reasoning", "audio", "embedding", "other"]

MIMO_PAYG_BASE_URL = "https://api.xiaomimimo.com/v1"
MIMO_TOKEN_PLAN_BASE_URL = "https://token-plan-cn.xiaomimimo.com/v1"

CATEGORY_SORT_ORDER: dict[ModelCategory, int] = {
    "chat": 0,
    "reasoning": 1,
    "embedding": 2,
    "audio": 3,
    "other": 4,
}

_VERSION_PATH_RE = re.compile(r"/v\d+[a-z0-9_-]*(?:/openai)?$", re.IGNORECASE)
_EMBEDDING_RE = re.compile(
    r"(embed|embedding|text-similarity|text-search|(^|[-_./:])(bge|e5|tao-8k)($|[-_./:]))",
    re.IGNORECASE,
)
_AUDIO_RE = re.compile(
    r"(whisper|audio|speech|transcribe|realtime|voice|cosyvoice|paraformer|sambert|sensevoice|"
    r"fun-?asr|fish-?speech|lyria|music|(^|[-_./:])(tts|asr|stt)($|[-_./:]))",
    re.IGNORECASE,
)
_OTHER_NON_CHAT_RE = re.compile(
    r"(dall-?e|gpt-image|image-gen|imagen|sora|veo|wanx|wan2|cogview|cogvideo|kolors|seedream|"
    r"seedance|jimeng|hunyuan-image|hunyuan-video|moderation|rerank|reranker|babbage|davinci|"
    r"curie|(^|[-_./:])(ada|aqa|ocr)($|[-_./:])|computer-use|flux|sdxl|midjourney|video|"
    r"(^|[-_./:])3d($|[-_./:]))",
    re.IGNORECASE,
)
_REASONING_RE = re.compile(
    r"(reasoner|thinking|hunyuan-t1|glm-z1|ernie-x1|spark-x1|minimax-m1|"
    r"(^|[-_./:])(o[1-9]|r1|qwq|qvq)($|[-_./:]))",
    re.IGNORECASE,
)


def is_mimo_provider(provider_id: str | None = None, base_url: str | None = None) -> bool:
    """Return True when target is Xiaomi MiMo (by provider_id or xiaomimimo.com hostname)."""
    pid = (provider_id or "").strip().lower()
    if pid == "mimo" or pid.startswith("mimo-"):
        return True
    return "xiaomimimo.com" in (base_url or "").strip().lower()


def is_gemini_provider(provider_id: str | None = None, base_url: str | None = None) -> bool:
    """Return True when target is Google Gemini OpenAI-compatible API."""
    pid = (provider_id or "").strip().lower()
    if pid == "gemini" or pid.startswith("gemini-"):
        return True
    return "generativelanguage.googleapis.com" in (base_url or "").strip().lower()


def is_dashscope_provider(provider_id: str | None = None, base_url: str | None = None) -> bool:
    """Return True when target is Alibaba Cloud Model Studio (DashScope / Qwen)."""
    pid = (provider_id or "").strip().lower()
    if pid in ("qwen", "dashscope", "bailian") or pid.startswith(("qwen-", "dashscope-")):
        return True
    lower_url = (base_url or "").strip().lower()
    return "dashscope" in lower_url or "maas.aliyuncs.com" in lower_url


def normalize_fetched_model_id(
    model_id: str,
    *,
    provider_id: str | None = None,
    base_url: str | None = None,
) -> str:
    """Normalize vendor-specific model ID prefixes returned by /models (e.g. Gemini 'models/...')."""
    cleaned = (model_id or "").strip()
    if not cleaned:
        return ""
    if is_gemini_provider(provider_id=provider_id, base_url=base_url) and cleaned.startswith("models/"):
        return cleaned[len("models/") :].strip()
    return cleaned


def recommended_embedding_batch_size(
    *,
    provider_id: str | None = None,
    base_url: str | None = None,
    default: int = 32,
) -> int:
    """Respect vendor-specific /embeddings batch limits (e.g. Alibaba DashScope max 10 items/req)."""
    cap = max(1, min(128, int(default)))
    if is_dashscope_provider(provider_id=provider_id, base_url=base_url):
        return min(cap, 10)
    return cap


def build_provider_extra_headers(
    *,
    provider_id: str | None = None,
    base_url: str | None = None,
    api_key: str,
) -> dict[str, str]:
    """Return vendor-specific auth headers in addition to standard Authorization: Bearer."""
    cleaned_key = api_key.strip()
    if cleaned_key and is_mimo_provider(provider_id=provider_id, base_url=base_url):
        # MiMo official docs specify `api-key` header; pairing with Bearer supports sk-/tp-/ttp- keys
        return {"api-key": cleaned_key}
    return {}


def resolve_models_endpoint_urls(base_url: str) -> list[str]:
    """Build ordered candidate `/models` URLs compatible with or without a `/v1` suffix."""
    cleaned = base_url.strip().rstrip("/")
    if not cleaned:
        return []

    parsed = urlsplit(cleaned)
    path = parsed.path.rstrip("/")

    if path.endswith("/models"):
        return [cleaned]
    if _VERSION_PATH_RE.search(path):
        return [f"{cleaned}/models"]
    if not path:
        return [f"{cleaned}/v1/models", f"{cleaned}/models"]
    return [f"{cleaned}/models", f"{cleaned}/v1/models"]


def classify_model_category(model_id: str) -> ModelCategory:
    """Classify a fetched model ID so non-chat models (ASR/TTS/Whisper/DALL-E/Embedding) are flagged."""
    cleaned = model_id.strip()
    if not cleaned:
        return "other"
    if _EMBEDDING_RE.search(cleaned):
        return "embedding"
    if _AUDIO_RE.search(cleaned):
        return "audio"
    if _OTHER_NON_CHAT_RE.search(cleaned):
        return "other"
    if _REASONING_RE.search(cleaned):
        return "reasoning"
    return "chat"


def is_reasoning_model(model_id: str) -> bool:
    return classify_model_category(model_id) == "reasoning"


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


def map_http_status_error(
    status_code: int,
    body_text: str,
    provider_id: str,
    headers: Any = None,
) -> AppError:
    """Map raw HTTP status responses (e.g. from /models fetch) to standard API-CONTRACT error codes."""
    snippet = body_text.strip()[:300]
    if status_code in (401, 403):
        return AppError(
            ErrorCode.PROVIDER_AUTH_FAILED,
            f"厂商 {provider_id} API Key 无效或无权访问，请检查密钥、计费端点与余额",
            status_code=status_code,
            details={"provider_id": provider_id, "status_code": status_code, "reason": snippet},
            retryable=False,
        )
    if status_code == 429:
        details: dict[str, Any] = {"provider_id": provider_id, "status_code": 429}
        retry_after = headers.get("retry-after") if headers is not None else None
        if retry_after and str(retry_after).isdigit():
            details["retry_after_sec"] = int(retry_after)
        return AppError(
            ErrorCode.PROVIDER_RATE_LIMITED,
            f"厂商 {provider_id} API 触发限流，请稍后重试",
            status_code=429,
            details=details,
            retryable=True,
        )
    if status_code == 504:
        return AppError(
            ErrorCode.PROVIDER_UPSTREAM_ERROR,
            f"厂商 {provider_id} 请求超时，请稍后重试",
            status_code=504,
            details={"provider_id": provider_id, "status_code": 504, "reason": snippet},
            retryable=True,
        )
    return AppError(
        ErrorCode.PROVIDER_UPSTREAM_ERROR,
        f"厂商 {provider_id} 拉取模型失败 (HTTP {status_code}): {snippet or '上游返回异常'}",
        status_code=502,
        details={"provider_id": provider_id, "status_code": status_code, "reason": snippet},
        retryable=status_code >= 500,
    )


def map_httpx_error(exc: Exception, provider_id: str) -> AppError:
    """Map httpx transport/timeout errors to standard API-CONTRACT error codes."""
    if isinstance(exc, AppError):
        return exc
    if isinstance(exc, httpx.TimeoutException):
        return AppError(
            ErrorCode.PROVIDER_UPSTREAM_ERROR,
            f"厂商 {provider_id} 请求超时，请检查网络或 Base URL 后重试",
            status_code=504,
            details={"provider_id": provider_id, "reason": str(exc)},
            retryable=True,
        )
    return AppError(
        ErrorCode.PROVIDER_UPSTREAM_ERROR,
        f"厂商 {provider_id} 上游连接失败: {exc}",
        status_code=502,
        details={"provider_id": provider_id, "reason": str(exc)},
        retryable=True,
    )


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
