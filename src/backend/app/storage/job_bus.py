"""In-memory background job status tracker and thread-safe per-notebook async SSE event bus."""

from __future__ import annotations

import asyncio
import threading
import time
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
    updated_mono: float = field(default_factory=time.monotonic)

    def to_dict(self) -> dict[str, Any]:
        return {
            "job_id": self.job_id,
            "job_type": self.job_type,
            "status": self.status,
            "progress": round(self.progress, 4),
            "message": self.message,
            "result": self.result,
        }


def _enqueue_payload(queue: asyncio.Queue[dict[str, Any]], payload: dict[str, Any]) -> None:
    if queue.full():
        try:
            queue.get_nowait()
        except asyncio.QueueEmpty:
            pass
    try:
        queue.put_nowait(payload)
    except asyncio.QueueFull:
        pass


class JobEventBus:
    """Tracks background jobs and broadcasts SSE events scoped by notebook_id (thread-safe)."""

    MAX_STORED_JOBS = 256
    STALE_RUNNING_TTL_SEC = 24 * 3600.0

    def __init__(self) -> None:
        self._lock = threading.Lock()
        self._jobs: dict[str, JobRecord] = {}
        self._subscribers: dict[
            str, dict[asyncio.Queue[dict[str, Any]], asyncio.AbstractEventLoop | None]
        ] = defaultdict(dict)

    def _prune_completed_locked(self) -> None:
        """Evict oldest finished jobs (and stale running jobs >24h) when exceeding MAX_STORED_JOBS."""
        if len(self._jobs) <= self.MAX_STORED_JOBS:
            return
        to_remove: list[str] = []
        excess = len(self._jobs) - self.MAX_STORED_JOBS
        now_mono = time.monotonic()
        for jid, rec in self._jobs.items():
            if rec.status not in ("queued", "running") or (
                now_mono - rec.updated_mono > self.STALE_RUNNING_TTL_SEC
            ):
                to_remove.append(jid)
                if len(to_remove) >= excess:
                    break
        for jid in to_remove:
            self._jobs.pop(jid, None)

    def create_job(self, notebook_id: str, job_type: str, message: str = "") -> JobRecord:
        record = JobRecord(
            job_id=generate_id("job"),
            notebook_id=notebook_id,
            job_type=job_type,
            status="running",
            progress=0.0,
            message=message,
        )
        with self._lock:
            self._jobs[record.job_id] = record
            self._prune_completed_locked()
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
        with self._lock:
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
            record.updated_mono = time.monotonic()
            self._prune_completed_locked()
            return record

    def get_job(self, notebook_id: str, job_id: str) -> JobRecord | None:
        with self._lock:
            record = self._jobs.get(job_id)
            if record is None or record.notebook_id != notebook_id:
                return None
            return record

    def subscribe(self, notebook_id: str) -> asyncio.Queue[dict[str, Any]]:
        queue: asyncio.Queue[dict[str, Any]] = asyncio.Queue(maxsize=128)
        try:
            loop: asyncio.AbstractEventLoop | None = asyncio.get_running_loop()
        except RuntimeError:
            loop = None
        with self._lock:
            self._subscribers[notebook_id][queue] = loop
        return queue

    def unsubscribe(self, notebook_id: str, queue: asyncio.Queue[dict[str, Any]]) -> None:
        with self._lock:
            subs = self._subscribers.get(notebook_id)
            if subs:
                subs.pop(queue, None)
                if not subs:
                    self._subscribers.pop(notebook_id, None)

    def publish(self, notebook_id: str, event: str, data: dict[str, Any]) -> None:
        with self._lock:
            subs = list(self._subscribers.get(notebook_id, {}).items())
        if not subs:
            return

        payload = {"event": event, "data": data}
        try:
            current_loop: asyncio.AbstractEventLoop | None = asyncio.get_running_loop()
        except RuntimeError:
            current_loop = None

        for queue, sub_loop in subs:
            if sub_loop is not None and not sub_loop.is_closed():
                if current_loop is sub_loop:
                    _enqueue_payload(queue, payload)
                else:
                    try:
                        sub_loop.call_soon_threadsafe(_enqueue_payload, queue, payload)
                    except RuntimeError:
                        pass
            else:
                _enqueue_payload(queue, payload)
