"""FastAPI application factory, CORS, request tracing, and unified error handling."""

from __future__ import annotations

import logging

from fastapi import FastAPI, Request
from fastapi.exceptions import RequestValidationError
from fastapi.middleware.cors import CORSMiddleware
from fastapi.responses import JSONResponse
from starlette.exceptions import HTTPException as StarletteHTTPException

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

    application = FastAPI(
        title="NotebookAssistant Local Engine",
        version=__version__,
        docs_url="/docs" if cfg.dev_mode else None,
        redoc_url="/redoc" if cfg.dev_mode else None,
    )

    application.state.container = AppContainer(
        config=cfg,
        secret_store=store,
        workspace=workspace,
        job_bus=job_bus,
        gateway=gw,
    )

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

    @application.middleware("http")
    async def attach_request_id(request: Request, call_next):
        request_id = generate_id("req")
        request.state.request_id = request_id
        response = await call_next(request)
        response.headers["X-Request-Id"] = request_id
        return response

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
