"""In-memory background job status tracker and per-notebook async SSE event bus."""

from __future__ import annotations

import asyncio
from collections import defaultdict
from dataclasses import dataclass, field
from typing import Any

from app.core.envelope import generate_id, utc_now_iso


@dataclass
class JobRecord:
    job_id: str
    notebook_id: str
    job_type: str
    status: str = "running"
    progress: float = 0.0
    message: str = ""
    result: dict[str, Any] | None = None
    created_at: str = field(default_factory=utc_now_iso)
    updated_at: str = field(default_factory=utc_now_iso)

    def to_dict(self) -> dict[str, Any]:
        return {
            "job_id": self.job_id,
            "job_type": self.job_type,
            "status": self.status,
            "progress": round(self.progress, 4),
            "message": self.message,
            "result": self.result,
        }


class JobEventBus:
    """Tracks background jobs and broadcasts SSE events scoped by notebook_id."""

    def __init__(self) -> None:
        self._jobs: dict[str, JobRecord] = {}
        self._subscribers: dict[str, set[asyncio.Queue[dict[str, Any]]]] = defaultdict(set)

    def create_job(self, notebook_id: str, job_type: str, message: str = "") -> JobRecord:
        record = JobRecord(
            job_id=generate_id("job"),
            notebook_id=notebook_id,
            job_type=job_type,
            status="running",
            progress=0.0,
            message=message,
        )
        self._jobs[record.job_id] = record
        return record

    def update_job(
        self,
        job_id: str,
        *,
        status: str | None = None,
        progress: float | None = None,
        message: str | None = None,
        result: dict[str, Any] | None = None,
    ) -> JobRecord | None:
        record = self._jobs.get(job_id)
        if record is None:
            return None
        if status is not None:
            record.status = status
        if progress is not None:
            record.progress = max(0.0, min(1.0, progress))
        if message is not None:
            record.message = message
        if result is not None:
            record.result = result
        record.updated_at = utc_now_iso()
        return record

    def get_job(self, notebook_id: str, job_id: str) -> JobRecord | None:
        record = self._jobs.get(job_id)
        if record is None or record.notebook_id != notebook_id:
            return None
        return record

    def subscribe(self, notebook_id: str) -> asyncio.Queue[dict[str, Any]]:
        queue: asyncio.Queue[dict[str, Any]] = asyncio.Queue(maxsize=128)
        self._subscribers[notebook_id].add(queue)
        return queue

    def unsubscribe(self, notebook_id: str, queue: asyncio.Queue[dict[str, Any]]) -> None:
        subs = self._subscribers.get(notebook_id)
        if subs:
            subs.discard(queue)
            if not subs:
                self._subscribers.pop(notebook_id, None)

    def publish(self, notebook_id: str, event: str, data: dict[str, Any]) -> None:
        subs = list(self._subscribers.get(notebook_id, ()))
        payload = {"event": event, "data": data}
        for queue in subs:
            if queue.full():
                try:
                    queue.get_nowait()
                except asyncio.QueueEmpty:
                    pass
            try:
                queue.put_nowait(payload)
            except asyncio.QueueFull:
                pass
