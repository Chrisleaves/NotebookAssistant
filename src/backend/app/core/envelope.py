"""Unified response envelope, ID generation, and standard contract error codes."""

from __future__ import annotations

import secrets
import time
from datetime import datetime, timezone
from enum import StrEnum
from typing import Any


class ErrorCode(StrEnum):
    UNAUTHORIZED = "UNAUTHORIZED"
    VALIDATION_ERROR = "VALIDATION_ERROR"
    PATH_TRAVERSAL_DENIED = "PATH_TRAVERSAL_DENIED"
    UNSUPPORTED_FILE_FORMAT = "UNSUPPORTED_FILE_FORMAT"
    NOTEBOOK_NOT_FOUND = "NOTEBOOK_NOT_FOUND"
    SOURCE_NOT_FOUND = "SOURCE_NOT_FOUND"
    NOTEBOOK_ALREADY_EXISTS = "NOTEBOOK_ALREADY_EXISTS"
    VISION_CONFIRMATION_REQUIRED = "VISION_CONFIRMATION_REQUIRED"
    ENCRYPTED_DOCUMENT = "ENCRYPTED_DOCUMENT"
    FILE_PARSE_FAILED = "FILE_PARSE_FAILED"
    PROVIDER_NOT_CONFIGURED = "PROVIDER_NOT_CONFIGURED"
    PROVIDER_AUTH_FAILED = "PROVIDER_AUTH_FAILED"
    PROVIDER_RATE_LIMITED = "PROVIDER_RATE_LIMITED"
    PROVIDER_UPSTREAM_ERROR = "PROVIDER_UPSTREAM_ERROR"
    CONTEXT_OVERFLOW = "CONTEXT_OVERFLOW"
    STUDIO_GENERATION_FAILED = "STUDIO_GENERATION_FAILED"
    INTERNAL_ERROR = "INTERNAL_ERROR"


DEFAULT_STATUS_CODES: dict[ErrorCode, int] = {
    ErrorCode.UNAUTHORIZED: 401,
    ErrorCode.VALIDATION_ERROR: 400,
    ErrorCode.PATH_TRAVERSAL_DENIED: 400,
    ErrorCode.UNSUPPORTED_FILE_FORMAT: 400,
    ErrorCode.NOTEBOOK_NOT_FOUND: 404,
    ErrorCode.SOURCE_NOT_FOUND: 404,
    ErrorCode.NOTEBOOK_ALREADY_EXISTS: 409,
    ErrorCode.VISION_CONFIRMATION_REQUIRED: 409,
    ErrorCode.ENCRYPTED_DOCUMENT: 422,
    ErrorCode.FILE_PARSE_FAILED: 422,
    ErrorCode.PROVIDER_NOT_CONFIGURED: 400,
    ErrorCode.PROVIDER_AUTH_FAILED: 401,
    ErrorCode.PROVIDER_RATE_LIMITED: 429,
    ErrorCode.PROVIDER_UPSTREAM_ERROR: 502,
    ErrorCode.CONTEXT_OVERFLOW: 422,
    ErrorCode.STUDIO_GENERATION_FAILED: 500,
    ErrorCode.INTERNAL_ERROR: 500,
}


class AppError(Exception):
    """Domain error mapped cleanly to the contract HTTP failure envelope."""

    def __init__(
        self,
        code: ErrorCode | str,
        message: str,
        *,
        status_code: int | None = None,
        details: dict[str, Any] | None = None,
        retryable: bool = False,
    ) -> None:
        super().__init__(message)
        self.code = ErrorCode(code) if not isinstance(code, ErrorCode) else code
        self.message = message
        self.status_code = status_code or DEFAULT_STATUS_CODES.get(self.code, 500)
        self.details = details or {}
        self.retryable = retryable


def utc_now_iso() -> str:
    return datetime.now(timezone.utc).replace(microsecond=0).isoformat().replace("+00:00", "Z")


def generate_id(prefix: str) -> str:
    """Generate a compact, time-ordered URL-safe identifier (e.g. nb_0193a8f2c1b4)."""
    ms = int(time.time() * 1000)
    ts_part = f"{ms:012x}"[-8:].upper()
    rand_part = secrets.token_hex(3).upper()
    return f"{prefix}_{ts_part}{rand_part}"


def make_meta(request_id: str | None = None) -> dict[str, str]:
    return {
        "request_id": request_id or generate_id("req"),
        "timestamp": utc_now_iso(),
    }


def ok(data: Any, request_id: str | None = None) -> dict[str, Any]:
    return {
        "ok": True,
        "data": data,
        "meta": make_meta(request_id),
    }


def fail(
    code: ErrorCode | str,
    message: str,
    *,
    details: dict[str, Any] | None = None,
    retryable: bool = False,
    request_id: str | None = None,
) -> dict[str, Any]:
    code_str = code.value if isinstance(code, ErrorCode) else str(code)
    return {
        "ok": False,
        "error": {
            "code": code_str,
            "message": message,
            "details": details or {},
            "retryable": retryable,
        },
        "meta": make_meta(request_id),
    }
