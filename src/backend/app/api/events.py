"""Background job polling and per-notebook real-time SSE event stream."""

from __future__ import annotations

import asyncio
import json

from fastapi import APIRouter, Depends, Request
from fastapi.responses import StreamingResponse

from app.api.deps import AppContainer, get_container, get_request_id, require_auth
from app.core.envelope import AppError, ErrorCode, ok

router = APIRouter(
    prefix="/api/v1/notebooks/{notebook_id}",
    tags=["events"],
    dependencies=[Depends(require_auth)],
)


@router.get("/jobs/{job_id}")
async def get_job_status(
    notebook_id: str,
    job_id: str,
    request: Request,
    container: AppContainer = Depends(get_container),
):
    # Ensure notebook exists
    container.workspace.get_notebook_entry(notebook_id)
    job = container.job_bus.get_job(notebook_id, job_id)
    if job is None:
        raise AppError(
            ErrorCode.SOURCE_NOT_FOUND,
            f"未找到后台任务: {job_id}",
            status_code=404,
            details={"job_id": job_id, "notebook_id": notebook_id},
        )
    return ok(job.to_dict(), request_id=get_request_id(request))


@router.get("/events")
async def notebook_events_stream(
    notebook_id: str,
    request: Request,
    container: AppContainer = Depends(get_container),
):
    container.workspace.get_notebook_entry(notebook_id)
    queue = container.job_bus.subscribe(notebook_id)

    async def event_generator():
        try:
            yield ": connected\n\n"
            while True:
                if await request.is_disconnected():
                    break
                try:
                    msg = await asyncio.wait_for(queue.get(), timeout=15.0)
                    event_name = msg["event"]
                    data_json = json.dumps(msg["data"], ensure_ascii=False)
                    yield f"event: {event_name}\ndata: {data_json}\n\n"
                except asyncio.TimeoutError:
                    yield ": keepalive\n\n"
        finally:
            container.job_bus.unsubscribe(notebook_id, queue)

    return StreamingResponse(
        event_generator(),
        media_type="text/event-stream; charset=utf-8",
        headers={
            "Cache-Control": "no-cache",
            "Connection": "keep-alive",
            "X-Accel-Buffering": "no",
        },
    )
