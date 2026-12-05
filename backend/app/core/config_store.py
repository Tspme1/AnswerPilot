"""Local JSON persistence for settings, profiles, and solving history."""

from __future__ import annotations

import json
import os
import tempfile
import uuid
from pathlib import Path
from typing import Dict, List, Optional

from app.models.schemas import (
    AppSettings,
    HistoryRecord,
    ProfileConfig,
    WorkMode,
    default_locate_for_recognition,
)


def default_data_dir() -> Path:
    env_dir = os.environ.get("ANSWERPILOT_DATA_DIR")
    if env_dir:
        return Path(env_dir)
    # backend/app/core/config_store.py -> project root / data
    return Path(__file__).resolve().parents[3] / "data"


def create_default_profiles() -> List[ProfileConfig]:
    return [
        ProfileConfig(
            id="default-continuous",
            name="常规连续刷题",
            description="点击选项后立即切入下一题的标准刷题场景，默认支持 A-D 单选/多选/判断。",
            work_mode=WorkMode.CONTINUOUS,
            option_labels=["A", "B", "C", "D"],
            loop_delay=1.6,
            wait_for_change=True,
            same_text_threshold=3,
        ),
        ProfileConfig(
            id="default-popup",
            name="网课随机弹窗",
            description="视频播放期间低功耗静默监测固定区域，仅在弹出测验题时触发解题并自动作答。",
            work_mode=WorkMode.POPUP_WATCH,
            option_labels=["A", "B", "C", "D"],
            watch_interval=2.5,
            popup_min_options=2,
            popup_cooldown_sec=4.0,
        ),
        ProfileConfig(
            id="default-exam",
            name="在线整页试卷",
            description="一页多题混合题型自动识别，从上到下依次点击，指纹去重并自动滚轮翻页到底部停止。",
            work_mode=WorkMode.EXAM_SCROLL,
            option_labels=["A", "B", "C", "D", "E", "F"],
            scroll_clicks=6,
            scroll_wait_sec=0.9,
            exam_similarity_threshold=0.82,
            exam_bottom_ssim_threshold=0.98,
            exam_bottom_stop_count=2,
        ),
    ]


class ConfigStore:
    """Thread-safe atomic JSON storage for settings, profiles, and history."""

    def __init__(self, data_dir: Optional[Path] = None):
        self.data_dir = Path(data_dir) if data_dir else default_data_dir()
        self.data_dir.mkdir(parents=True, exist_ok=True)
        self.config_path = self.data_dir / "config.json"
        self.profiles_path = self.data_dir / "profiles.json"
        self.history_path = self.data_dir / "history.json"

        self._settings: AppSettings = self._load_settings()
        self._profiles: Dict[str, ProfileConfig] = self._load_profiles()
        self._history: List[HistoryRecord] = self._load_history()

        # Ensure active profile points to a valid profile
        if self._settings.active_profile_id not in self._profiles:
            first_id = next(iter(self._profiles.keys()))
            self._settings.active_profile_id = first_id
            self._save_json(self.config_path, self._settings.model_dump(mode="json"))

    def _save_json(self, path: Path, payload: object) -> None:
        path.parent.mkdir(parents=True, exist_ok=True)
        fd, tmp_name = tempfile.mkstemp(prefix=".tmp_", suffix=".json", dir=str(path.parent))
        try:
            with os.fdopen(fd, "w", encoding="utf-8") as f:
                json.dump(payload, f, indent=2, ensure_ascii=False)
            os.replace(tmp_name, path)
        except Exception:
            if os.path.exists(tmp_name):
                try:
                    os.remove(tmp_name)
                except OSError:
                    pass
            raise

    def _load_settings(self) -> AppSettings:
        if self.config_path.exists():
            try:
                raw = json.loads(self.config_path.read_text(encoding="utf-8"))
                return AppSettings.model_validate(raw)
            except Exception:
                pass
        default_cfg = AppSettings()
        self._save_json(self.config_path, default_cfg.model_dump(mode="json"))
        return default_cfg

    def _load_profiles(self) -> Dict[str, ProfileConfig]:
        if self.profiles_path.exists():
            try:
                raw_list = json.loads(self.profiles_path.read_text(encoding="utf-8"))
                profiles = [ProfileConfig.model_validate(item) for item in raw_list]
                if profiles:
                    return {p.id: p for p in profiles}
            except Exception:
                pass
        defaults = create_default_profiles()
        self._save_json(self.profiles_path, [p.model_dump(mode="json") for p in defaults])
        return {p.id: p for p in defaults}

    def _load_history(self) -> List[HistoryRecord]:
        if self.history_path.exists():
            try:
                raw_list = json.loads(self.history_path.read_text(encoding="utf-8"))
                return [HistoryRecord.model_validate(item) for item in raw_list]
            except Exception:
                pass
        return []

    # --- Settings ---

    def get_settings(self) -> AppSettings:
        return self._settings.model_copy(deep=True)

    def update_settings(self, new_settings: AppSettings) -> AppSettings:
        if new_settings.locate_auto_linked:
            new_settings.locate_mode = default_locate_for_recognition(new_settings.recognition_mode)
        self._settings = new_settings.model_copy(deep=True)
        self._save_json(self.config_path, self._settings.model_dump(mode="json"))
        return self.get_settings()

    # --- Profiles ---

    def list_profiles(self) -> List[ProfileConfig]:
        return [p.model_copy(deep=True) for p in self._profiles.values()]

    def get_profile(self, profile_id: str) -> Optional[ProfileConfig]:
        prof = self._profiles.get(profile_id)
        return prof.model_copy(deep=True) if prof else None

    def get_active_profile(self) -> ProfileConfig:
        prof = self._profiles.get(self._settings.active_profile_id)
        if prof is None:
            prof = next(iter(self._profiles.values()))
            self._settings.active_profile_id = prof.id
            self._save_json(self.config_path, self._settings.model_dump(mode="json"))
        return prof.model_copy(deep=True)

    def set_active_profile(self, profile_id: str) -> ProfileConfig:
        if profile_id not in self._profiles:
            raise KeyError(f"Profile '{profile_id}' does not exist")
        self._settings.active_profile_id = profile_id
        self._save_json(self.config_path, self._settings.model_dump(mode="json"))
        return self.get_active_profile()

    def upsert_profile(self, profile: ProfileConfig) -> ProfileConfig:
        if not profile.id.strip():
            profile.id = f"profile-{uuid.uuid4().hex[:8]}"
        self._profiles[profile.id] = profile.model_copy(deep=True)
        self._save_json(
            self.profiles_path, [p.model_dump(mode="json") for p in self._profiles.values()]
        )
        return self._profiles[profile.id].model_copy(deep=True)

    def delete_profile(self, profile_id: str) -> bool:
        if profile_id not in self._profiles or len(self._profiles) <= 1:
            return False
        del self._profiles[profile_id]
        if self._settings.active_profile_id == profile_id:
            self._settings.active_profile_id = next(iter(self._profiles.keys()))
            self._save_json(self.config_path, self._settings.model_dump(mode="json"))
        self._save_json(
            self.profiles_path, [p.model_dump(mode="json") for p in self._profiles.values()]
        )
        return True

    # --- History ---

    def list_history(self, limit: int = 100) -> List[HistoryRecord]:
        return [h.model_copy(deep=True) for h in self._history[:limit]]

    def append_history(self, record: HistoryRecord, max_items: int = 200) -> None:
        self._history.insert(0, record.model_copy(deep=True))
        if len(self._history) > max_items:
            self._history = self._history[:max_items]
        self._save_json(
            self.history_path, [h.model_dump(mode="json") for h in self._history]
        )

    def clear_history(self) -> None:
        self._history = []
        self._save_json(self.history_path, [])
