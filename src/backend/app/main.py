"""FastAPI application factory, CORS, pure-ASGI middleware, request tracing, and unified error handling."""

from __future__ import annotations

import asyncio
import gzip
import logging
from contextlib import asynccontextmanager

from fastapi import FastAPI, Request
from fastapi.exceptions import RequestValidationError
from fastapi.middleware.cors import CORSMiddleware
from fastapi.responses import JSONResponse
from starlette.exceptions import HTTPException as StarletteHTTPException
from starlette.types import ASGIApp, Message, Receive, Scope, Send

from app import __version__
from app.api import chat, events, graph, health, notebooks, settings, studio, tree
from app.api.deps import AppContainer
from app.config import AppConfig, load_config
from app.core.envelope import AppError, ErrorCode, fail, generate_id
from app.core.secrets import SecretStore, create_secret_store
from app.providers.gateway import ProviderGateway
from app.storage.job_bus import JobEventBus
from app.storage.registry import WorkspaceManager

logger = logging.getLogger(__name__)

_COMPRESSIBLE_CONTENT_TYPES = (
    b"application/json",
    b"text/plain",
    b"text/markdown",
    b"text/css",
    b"text/javascript",
    b"application/javascript",
    b"image/svg+xml",
)


class RequestIdMiddleware:
    """Pure-ASGI middleware attaching a unique X-Request-Id header without BaseHTTPMiddleware overhead."""

    def __init__(self, app: ASGIApp) -> None:
        self.app = app

    async def __call__(self, scope: Scope, receive: Receive, send: Send) -> None:
        if scope["type"] != "http":
            await self.app(scope, receive, send)
            return

        request_id = generate_id("req")
        scope.setdefault("state", {})["request_id"] = request_id

        async def send_wrapper(message: Message) -> None:
            if message["type"] == "http.response.start":
                headers = list(message.get("headers") or [])
                headers.append((b"x-request-id", request_id.encode("latin-1")))
                message = {**message, "headers": headers}
            await send(message)

        await self.app(scope, receive, send_wrapper)


class SelectiveGZipMiddleware:
    """Pure-ASGI GZip middleware compressing text/JSON payloads >=1 KB while bypassing SSE and range/binary streams."""

    def __init__(self, app: ASGIApp, minimum_size: int = 1024, compresslevel: int = 5) -> None:
        self.app = app
        self.minimum_size = minimum_size
        self.compresslevel = compresslevel

    async def __call__(self, scope: Scope, receive: Receive, send: Send) -> None:
        if scope["type"] != "http":
            await self.app(scope, receive, send)
            return

        accept_encoding = ""
        for k, v in scope.get("headers") or ():
            if k.lower() == b"accept-encoding":
                accept_encoding = v.decode("latin-1").lower()
                break
        if "gzip" not in accept_encoding:
            await self.app(scope, receive, send)
            return

        start_message: Message | None = None
        buffered_chunks: list[bytes] = []
        passthrough = False

        async def send_wrapper(message: Message) -> None:
            nonlocal start_message, passthrough

            if passthrough:
                await send(message)
                return

            msg_type = message["type"]
            if msg_type == "http.response.start":
                status = int(message.get("status", 200))
                raw_headers = list(message.get("headers") or [])
                header_map = {k.lower(): v for k, v in raw_headers}
                content_type = header_map.get(b"content-type", b"").lower()
                already_encoded = b"content-encoding" in header_map
                has_range = b"content-range" in header_map or status == 206
                is_sse = b"text/event-stream" in content_type
                is_compressible = any(ct in content_type for ct in _COMPRESSIBLE_CONTENT_TYPES)

                if already_encoded or has_range or is_sse or status < 200 or status in (204, 304) or not is_compressible:
                    passthrough = True
                    await send(message)
                    return

                start_message = message
                return

            if msg_type == "http.response.body":
                assert start_message is not None
                body = message.get("body", b"") or b""
                more_body = bool(message.get("more_body", False))

                if more_body:
                    buffered_chunks.append(body)
                    buffered_len = sum(len(c) for c in buffered_chunks)
                    if buffered_len > 2 * 1024 * 1024:
                        # Exceeds 2 MB streaming buffer cap: flush uncompressed and passthrough remainder
                        passthrough = True
                        await send(start_message)
                        for chunk in buffered_chunks:
                            await send({"type": "http.response.body", "body": chunk, "more_body": True})
                        buffered_chunks.clear()
                    return

                full_body = b"".join([*buffered_chunks, body]) if buffered_chunks else body
                buffered_chunks.clear()

                raw_headers = list(start_message.get("headers") or [])
                body_len = len(full_body)
                if self.minimum_size <= body_len <= 4 * 1024 * 1024:
                    if body_len >= 131072:
                        compressed = await asyncio.to_thread(
                            gzip.compress, full_body, self.compresslevel
                        )
                    else:
                        compressed = gzip.compress(full_body, compresslevel=self.compresslevel)
                    if len(compressed) < body_len:
                        new_headers = [
                            (k, v)
                            for k, v in raw_headers
                            if k.lower() != b"content-length"
                        ]
                        new_headers.append((b"content-encoding", b"gzip"))
                        new_headers.append((b"content-length", str(len(compressed)).encode("latin-1")))
                        if not any(k.lower() == b"vary" for k, _ in new_headers):
                            new_headers.append((b"vary", b"Accept-Encoding"))
                        await send({**start_message, "headers": new_headers})
                        await send({"type": "http.response.body", "body": compressed, "more_body": False})
                        return

                await send(start_message)
                await send({"type": "http.response.body", "body": full_body, "more_body": False})

        await self.app(scope, receive, send_wrapper)


def create_app(
    *,
    config: AppConfig | None = None,
    secret_store: SecretStore | None = None,
    gateway: ProviderGateway | None = None,
) -> FastAPI:
    cfg = config or load_config()
    store = secret_store or create_secret_store(test_mode=cfg.test_mode)
    workspace = WorkspaceManager(cfg.workspace_root, store)
    job_bus = JobEventBus()
    gw = gateway or ProviderGateway(workspace)

    container = AppContainer(
        config=cfg,
        secret_store=store,
        workspace=workspace,
        job_bus=job_bus,
        gateway=gw,
    )

    @asynccontextmanager
    async def lifespan(_app: FastAPI):
        try:
            yield
        finally:
            await container.shutdown_background_tasks(timeout=3.0)
            await gw.aclose()
            workspace.close_all_dbs()

    application = FastAPI(
        title="NotebookAssistant Local Engine",
        version=__version__,
        docs_url="/docs" if cfg.dev_mode else None,
        redoc_url="/redoc" if cfg.dev_mode else None,
        lifespan=lifespan,
    )

    application.state.container = container

    application.add_middleware(SelectiveGZipMiddleware, minimum_size=1024, compresslevel=4)
    application.add_middleware(RequestIdMiddleware)

    # Strict local-only CORS whitelist matching 01-API-CONTRACT.md §1.2
    application.add_middleware(
        CORSMiddleware,
        allow_origin_regex=r"^(http://(localhost|127\.0\.0\.1)(:\d+)?|tauri://localhost|http://tauri\.localhost)$",
        allow_credentials=True,
        allow_methods=["*"],
        allow_headers=["*"],
        expose_headers=[
            "Accept-Ranges",
            "Content-Range",
            "Content-Length",
            "Content-Disposition",
            "X-Request-Id",
        ],
    )

    @application.exception_handler(AppError)
    async def handle_app_error(request: Request, exc: AppError):
        req_id = getattr(request.state, "request_id", None)
        return JSONResponse(
            status_code=exc.status_code,
            content=fail(
                exc.code,
                exc.message,
                details=exc.details,
                retryable=exc.retryable,
                request_id=req_id,
            ),
        )

    @application.exception_handler(RequestValidationError)
    async def handle_validation_error(request: Request, exc: RequestValidationError):
        req_id = getattr(request.state, "request_id", None)
        return JSONResponse(
            status_code=422,
            content=fail(
                ErrorCode.VALIDATION_ERROR,
                "请求参数校验失败",
                details={"errors": exc.errors()},
                retryable=False,
                request_id=req_id,
            ),
        )

    @application.exception_handler(StarletteHTTPException)
    async def handle_http_exception(request: Request, exc: StarletteHTTPException):
        req_id = getattr(request.state, "request_id", None)
        code = ErrorCode.UNAUTHORIZED if exc.status_code == 401 else ErrorCode.VALIDATION_ERROR
        if exc.status_code == 404:
            code = ErrorCode.SOURCE_NOT_FOUND
        elif exc.status_code >= 500:
            code = ErrorCode.INTERNAL_ERROR
        return JSONResponse(
            status_code=exc.status_code,
            content=fail(
                code,
                str(exc.detail),
                retryable=exc.status_code >= 500,
                request_id=req_id,
            ),
        )

    @application.exception_handler(Exception)
    async def handle_unexpected_error(request: Request, exc: Exception):
        req_id = getattr(request.state, "request_id", None)
        logger.exception("Unhandled error for request_id=%s", req_id)
        return JSONResponse(
            status_code=500,
            content=fail(
                ErrorCode.INTERNAL_ERROR,
                "服务内部异常，请查看引擎日志定位详情",
                details={"request_id": req_id},
                retryable=False,
                request_id=req_id,
            ),
        )

    # Register v1 routers
    application.include_router(health.router)
    application.include_router(settings.router)
    application.include_router(notebooks.router)
    application.include_router(tree.router)
    application.include_router(graph.router)
    application.include_router(chat.router)
    application.include_router(studio.router)
    application.include_router(events.router)

    return application


app = create_app()
