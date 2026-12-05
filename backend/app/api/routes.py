"""FastAPI REST endpoints & WebSocket event stream for AnswerPilot."""

from __future__ import annotations

import asyncio
import json
from typing import Any, Dict, List, Set

from fastapi import APIRouter, HTTPException, WebSocket, WebSocketDisconnect

from app.core.config_store import ConfigStore
from app.engines.capture import capture_full_desktop, image_to_base64
from app.engines.ocr.gpu_installer import get_paddle_gpu_status
from app.engines.workflows import WorkflowOrchestrator
from app.models.schemas import (
    AppSettings,
    ProfileConfig,
    Rect,
    SolveTextRequest,
    TestConnectionRequest,
)


class EventHub:
    """Thread-safe WebSocket broadcaster bridging worker threads to FastAPI's asyncio loop."""

    def __init__(self) -> None:
        self._clients: Set[WebSocket] = set()
        self._loop: asyncio.AbstractEventLoop | None = None

    def set_loop(self, loop: asyncio.AbstractEventLoop) -> None:
        self._loop = loop

    async def connect(self, ws: WebSocket) -> None:
        await ws.accept()
        self._clients.add(ws)

    def disconnect(self, ws: WebSocket) -> None:
        self._clients.discard(ws)

    async def broadcast(self, event_type: str, data: Dict[str, Any]) -> None:
        if not self._clients:
            return
        msg = json.dumps({"type": event_type, "data": data}, ensure_ascii=False)
        dead: List[WebSocket] = []
        for ws in list(self._clients):
            try:
                await ws.send_text(msg)
            except Exception:
                dead.append(ws)
        for ws in dead:
            self._clients.discard(ws)

    def emit_from_thread(self, event_type: str, data: Dict[str, Any]) -> None:
        if self._loop and self._loop.is_running():
            asyncio.run_coroutine_threadsafe(self.broadcast(event_type, data), self._loop)


def create_router(store: ConfigStore, orchestrator: WorkflowOrchestrator, hub: EventHub) -> APIRouter:
    router = APIRouter()

    @router.get("/health")
    def health() -> Dict[str, Any]:
        return {
            "ok": True,
            "service": "AnswerPilot Backend",
            "state": orchestrator.get_snapshot().model_dump(mode="json"),
        }

    # --- Settings ---

    @router.get("/api/settings")
    def get_settings() -> AppSettings:
        return store.get_settings()

    @router.put("/api/settings")
    def update_settings(payload: AppSettings) -> AppSettings:
        saved = store.update_settings(payload)
        hub.emit_from_thread("settings_updated", saved.model_dump(mode="json"))
        return saved

    @router.post("/api/settings/test")
    async def test_connection(req: TestConnectionRequest) -> Dict[str, Any]:
        settings = req.settings or store.get_settings()

        def _run() -> tuple[bool, str]:
            if req.target == "deepseek":
                return orchestrator.llm_engine.test_connection(settings, use_vision=False)
            if req.target == "vision":
                return orchestrator.llm_engine.test_connection(settings, use_vision=True)
            if req.target == "paddle_ocr":
                return orchestrator.ocr_manager.get_paddle(settings).test_connection()
            if req.target in ("baidu_ocr", "openai_ocr", "custom_ocr", "cloud_ocr"):
                return orchestrator.ocr_manager.get_cloud_provider(settings).test_connection()
            return False, f"未知测试目标: {req.target}"

        ok, msg = await asyncio.to_thread(_run)
        return {"ok": ok, "message": msg}

    # --- Profiles ---

    @router.get("/api/profiles")
    def list_profiles() -> List[ProfileConfig]:
        return store.list_profiles()

    @router.post("/api/profiles")
    def upsert_profile(profile: ProfileConfig) -> ProfileConfig:
        saved = store.upsert_profile(profile)
        hub.emit_from_thread(
            "profiles_updated",
            {
                "profiles": [p.model_dump(mode="json") for p in store.list_profiles()],
                "active_profile_id": store.get_settings().active_profile_id,
            },
        )
        return saved

    @router.post("/api/profiles/{profile_id}/activate")
    def activate_profile(profile_id: str) -> ProfileConfig:
        try:
            active = store.set_active_profile(profile_id)
        except KeyError as exc:
            raise HTTPException(status_code=404, detail=str(exc))
        hub.emit_from_thread(
            "profiles_updated",
            {
                "profiles": [p.model_dump(mode="json") for p in store.list_profiles()],
                "active_profile_id": active.id,
            },
        )
        hub.emit_from_thread("state", orchestrator.get_snapshot().model_dump(mode="json"))
        return active

    @router.delete("/api/profiles/{profile_id}")
    def delete_profile(profile_id: str) -> Dict[str, Any]:
        ok = store.delete_profile(profile_id)
        if not ok:
            raise HTTPException(status_code=400, detail="无法删除：方案不存在或至少需保留一个方案")
        hub.emit_from_thread(
            "profiles_updated",
            {
                "profiles": [p.model_dump(mode="json") for p in store.list_profiles()],
                "active_profile_id": store.get_settings().active_profile_id,
            },
        )
        return {"ok": True}

    # --- Screen Snapshot (for Overlay selector) ---

    @router.get("/api/screen/desktop")
    def get_desktop_snapshot() -> Dict[str, Any]:
        img, bounds = capture_full_desktop()
        return {
            "bounds": bounds,
            "image_b64": image_to_base64(img, fmt="JPEG", quality=86),
        }

    @router.post("/api/screen/preview-region")
    async def preview_region(rect: Rect | None = None) -> Dict[str, Any]:
        res = await asyncio.to_thread(orchestrator.capture_region_preview, rect)
        return res.model_dump(mode="json")

    # --- PaddleOCR Lifecycle & GPU Package Status ---

    @router.get("/api/ocr/paddle/gpu-status")
    def paddle_gpu_status() -> Dict[str, Any]:
        return get_paddle_gpu_status()

    @router.post("/api/ocr/paddle/load")
    def load_paddle_ocr() -> Dict[str, Any]:
        orchestrator.preload_paddle_async()
        return {
            "ok": True,
            "message": "正在后台加载本地 PaddleOCR 模型...",
            "state": orchestrator.get_snapshot().model_dump(mode="json"),
        }

    @router.post("/api/ocr/paddle/unload")
    def unload_paddle_ocr() -> Dict[str, Any]:
        ok, msg = orchestrator.unload_paddle()
        return {
            "ok": ok,
            "message": msg,
            "state": orchestrator.get_snapshot().model_dump(mode="json"),
        }

    # --- Engine Controls ---

    @router.get("/api/engine/state")
    def get_engine_state() -> Dict[str, Any]:
        return orchestrator.get_snapshot().model_dump(mode="json")

    @router.post("/api/engine/start")
    def start_engine() -> Dict[str, Any]:
        ok, msg = orchestrator.start()
        return {"ok": ok, "message": msg, "state": orchestrator.get_snapshot().model_dump(mode="json")}

    @router.post("/api/engine/pause")
    def pause_engine() -> Dict[str, Any]:
        ok, msg = orchestrator.pause_or_resume()
        return {"ok": ok, "message": msg, "state": orchestrator.get_snapshot().model_dump(mode="json")}

    @router.post("/api/engine/stop")
    def stop_engine() -> Dict[str, Any]:
        ok, msg = orchestrator.stop("前端停止指令")
        return {"ok": ok, "message": msg, "state": orchestrator.get_snapshot().model_dump(mode="json")}

    @router.post("/api/engine/single-ocr")
    async def single_ocr() -> Dict[str, Any]:
        res = await asyncio.to_thread(orchestrator.run_single_ocr)
        return res.model_dump(mode="json")

    @router.post("/api/engine/single-solve")
    async def single_solve(auto_click: bool = False) -> Dict[str, Any]:
        res = await asyncio.to_thread(orchestrator.run_single_solve, auto_click)
        return res.model_dump(mode="json")

    @router.post("/api/engine/solve-text")
    async def solve_from_text(req: SolveTextRequest) -> Dict[str, Any]:
        res = await asyncio.to_thread(
            orchestrator.run_solve_from_edited_text, req.text, req.auto_click
        )
        return res.model_dump(mode="json")

    # --- History ---

    @router.get("/api/history")
    def list_history(limit: int = 100) -> List[Dict[str, Any]]:
        return [h.model_dump(mode="json") for h in store.list_history(limit=limit)]

    @router.delete("/api/history")
    def clear_history() -> Dict[str, Any]:
        store.clear_history()
        return {"ok": True}

    # --- WebSocket ---

    @router.websocket("/ws/events")
    async def ws_events(websocket: WebSocket) -> None:
        await hub.connect(websocket)
        # Send immediate initial state snapshot
        await websocket.send_text(
            json.dumps(
                {"type": "state", "data": orchestrator.get_snapshot().model_dump(mode="json")},
                ensure_ascii=False,
            )
        )
        try:
            while True:
                # Keep connection alive; accept ping/pong or command packets
                raw = await websocket.receive_text()
                if raw == "ping":
                    await websocket.send_text(json.dumps({"type": "pong", "data": {}}))
        except WebSocketDisconnect:
            hub.disconnect(websocket)
        except Exception:
            hub.disconnect(websocket)

    return router
