"""Unit tests for ConfigStore, auto-linkage, and FastAPI REST endpoints."""

from fastapi.testclient import TestClient

from app.core.config_store import ConfigStore
from app.main import create_app
from app.models.schemas import (
    LocateMode,
    ProfileConfig,
    RecognitionMode,
    WorkMode,
    resolve_effective_locate_mode,
)


def test_config_store_profiles_and_auto_linkage(tmp_path):
    store = ConfigStore(data_dir=tmp_path)
    profiles = store.list_profiles()
    assert len(profiles) == 3

    # Default auto-linkage: PADDLE_OCR -> LOCAL_OCR
    cfg = store.get_settings()
    assert cfg.theme == "light"
    assert resolve_effective_locate_mode(cfg) == LocateMode.LOCAL_OCR

    # Switch to CLOUD_OCR with auto_linked=True -> auto-switches to CLOUD_OCR_LOC
    cfg.recognition_mode = RecognitionMode.CLOUD_OCR
    saved = store.update_settings(cfg)
    assert saved.locate_mode == LocateMode.CLOUD_OCR_LOC

    # Switch to VISION_DIRECT with auto_linked=True -> HYBRID_VLM_OCR for pixel-accurate clicking
    saved.recognition_mode = RecognitionMode.VISION_DIRECT
    saved = store.update_settings(saved)
    assert saved.locate_mode == LocateMode.HYBRID_VLM_OCR

    # Manual override: lock LOCAL_OCR even under CLOUD_OCR
    saved.recognition_mode = RecognitionMode.CLOUD_OCR
    saved.locate_auto_linked = False
    saved.locate_mode = LocateMode.LOCAL_OCR
    saved = store.update_settings(saved)
    assert resolve_effective_locate_mode(saved) == LocateMode.LOCAL_OCR

    # Profile CRUD
    custom = ProfileConfig(id="my-course", name="学习通高数", work_mode=WorkMode.POPUP_WATCH)
    store.upsert_profile(custom)
    store.set_active_profile("my-course")
    assert store.get_active_profile().name == "学习通高数"
    assert store.delete_profile("my-course") is True
    assert store.get_profile("my-course") is None


def test_fastapi_routes_smoke(tmp_path, monkeypatch):
    monkeypatch.setenv("ANSWERPILOT_SKIP_PRELOAD", "1")
    store = ConfigStore(data_dir=tmp_path)
    app = create_app(store=store)
    with TestClient(app) as client:
        r = client.get("/health")
        assert r.status_code == 200
        assert r.json()["ok"] is True

        s = client.get("/api/settings")
        assert s.status_code == 200
        assert s.json()["theme"] == "light"

        ps = client.get("/api/profiles")
        assert ps.status_code == 200
        assert len(ps.json()) == 3

        h = client.get("/api/history")
        assert h.status_code == 200
        assert h.json() == []

        g = client.get("/api/ocr/paddle/gpu-status")
        assert g.status_code == 200
        assert "gpu_installed" in g.json()
        assert "has_nvidia_gpu" in g.json()
