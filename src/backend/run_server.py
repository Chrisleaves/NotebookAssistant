"""Standalone production entrypoint for PyInstaller-packaged NotebookAssistant backend."""

from __future__ import annotations

import multiprocessing
import os
import sys


def main() -> None:
    multiprocessing.freeze_support()

    # In frozen standalone mode, default NOTEBOOK_DEV_MODE to 0 unless explicitly overridden
    if getattr(sys, "frozen", False) and "NOTEBOOK_DEV_MODE" not in os.environ:
        os.environ["NOTEBOOK_DEV_MODE"] = "0"

    import uvicorn

    from app.config import load_config
    from app.main import create_app

    cfg = load_config()
    application = create_app(config=cfg)

    uvicorn.run(
        application,
        host=cfg.host,
        port=cfg.port,
        log_level="info" if cfg.dev_mode else "warning",
        access_log=False,
        log_config=None,
    )


if __name__ == "__main__":
    main()
