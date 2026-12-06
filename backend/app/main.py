"""AnswerPilot FastAPI application entrypoint."""

from __future__ import annotations

import asyncio
import os
from contextlib import asynccontextmanager

import uvicorn
from fastapi import FastAPI
from fastapi.middleware.cors import CORSMiddleware

from app.api.routes import EventHub, create_router
from app.core.config_store import ConfigStore
from app.engines.capture import enable_windows_dpi_awareness
from app.engines.workflows import WorkflowOrchestrator


def create_app(store: ConfigStore | None = None) -> FastAPI:
    enable_windows_dpi_awareness()

    cfg_store = store or ConfigStore()
    hub = EventHub()
    orchestrator = WorkflowOrchestrator(cfg_store, emit_event=hub.emit_from_thread)

    @asynccontextmanager
    async def lifespan(_app: FastAPI):
        hub.set_loop(asyncio.get_running_loop())
        if cfg_store.get_settings().paddle_auto_load and os.environ.get("ANSWERPILOT_SKIP_PRELOAD") != "1":
            orchestrator.preload_paddle_async()
        yield
        orchestrator.stop("后端服务关闭")

    app = FastAPI(title="AnswerPilot Engine", version="1.0.1", lifespan=lifespan)
    app.add_middleware(
        CORSMiddleware,
        allow_origins=["*"],
        allow_credentials=True,
        allow_methods=["*"],
        allow_headers=["*"],
    )
    app.include_router(create_router(cfg_store, orchestrator, hub))
    app.state.store = cfg_store
    app.state.orchestrator = orchestrator
    app.state.hub = hub
    return app


app = create_app()


if __name__ == "__main__":
    host = os.environ.get("ANSWERPILOT_HOST", "127.0.0.1")
    port = int(os.environ.get("ANSWERPILOT_PORT", "18765"))
    uvicorn.run(app, host=host, port=port, log_level="info")
