"""Pydantic v2 data models for AnswerPilot."""

from __future__ import annotations

from enum import Enum
from typing import Any, Dict, List, Optional
from pydantic import BaseModel, Field


class WorkMode(str, Enum):
    CONTINUOUS = "continuous"
    POPUP_WATCH = "popup_watch"
    EXAM_SCROLL = "exam_scroll"


class RecognitionMode(str, Enum):
    PADDLE_OCR = "paddle_ocr"
    CLOUD_OCR = "cloud_ocr"
    VISION_DIRECT = "vision_direct"


class LocateMode(str, Enum):
    LOCAL_OCR = "local_ocr"
    CLOUD_OCR_LOC = "cloud_ocr_loc"
    VISION_COORDS = "vision_coords"
    HYBRID_VLM_OCR = "hybrid_vlm_ocr"


class ClickStrategy(str, Enum):
    PRESET_BOX = "preset_box"
    SMART_LOCATE = "smart_locate"


class ClickMotionMode(str, Enum):
    HUMANIZED = "humanized"
    FAST_TELEPORT = "fast_teleport"


class CloudOCRType(str, Enum):
    BAIDU = "baidu"
    OPENAI_COMPATIBLE = "openai_compatible"
    CUSTOM_HTTP = "custom_http"


class QuestionType(str, Enum):
    SINGLE = "single"
    MULTIPLE = "multiple"
    JUDGE = "judge"
    UNKNOWN = "unknown"


class PostAnswerMode(str, Enum):
    NONE = "none"
    SUBMIT_ONLY = "submit_only"
    CLOSE_ONLY = "close_only"
    SUBMIT_THEN_CLOSE = "submit_then_close"
    CUSTOM = "custom"


class PostAnswerStep(BaseModel):
    """Single customizable action step executed sequentially after answering a question."""

    id: str
    name: str = "点击按钮"
    delay_sec: float = Field(default=0.6, ge=0.05, le=30.0)
    rect: Optional[Rect] = None
    keywords: List[str] = Field(default_factory=list)
    enabled: bool = True


class EngineStatus(str, Enum):
    IDLE = "idle"
    RUNNING = "running"
    WATCHING = "watching"
    PAUSED = "paused"
    STOPPING = "stopping"
    ERROR = "error"


class Rect(BaseModel):
    """Screen rectangle in physical pixel coordinates."""

    x1: int
    y1: int
    x2: int
    y2: int
    dpi_scale: float = 1.0

    @property
    def width(self) -> int:
        return max(0, self.x2 - self.x1)

    @property
    def height(self) -> int:
        return max(0, self.y2 - self.y1)

    @property
    def is_valid(self) -> bool:
        return self.width >= 4 and self.height >= 4

    def to_tuple(self) -> tuple[int, int, int, int]:
        return (self.x1, self.y1, self.x2, self.y2)


class OCRBlock(BaseModel):
    """A single recognized text block with relative and screen coordinates."""

    id: int
    text: str
    bbox: List[int] = Field(description="[x1, y1, x2, y2] relative to cropped image")
    screen_bbox: Optional[List[int]] = Field(
        default=None, description="[x1, y1, x2, y2] in physical screen coordinates"
    )
    confidence: float = 1.0


class OCRResult(BaseModel):
    """Unified output from any OCR provider."""

    provider: str
    full_text: str
    blocks: List[OCRBlock] = Field(default_factory=list)
    has_location: bool = False
    elapsed_ms: int = 0


class ProfileConfig(BaseModel):
    """Per-platform / per-scenario configuration profile."""

    id: str
    name: str
    description: str = ""
    work_mode: WorkMode = WorkMode.CONTINUOUS

    # Screen regions (physical pixels)
    question_region: Optional[Rect] = None
    option_labels: List[str] = Field(default_factory=lambda: ["A", "B", "C", "D"])
    option_regions: Dict[str, Rect] = Field(default_factory=dict)
    submit_button: Optional[Rect] = None
    close_button: Optional[Rect] = None
    scroll_region: Optional[Rect] = None

    # Post-answer action workflow (submit / confirm / close explanation / next question)
    post_answer_mode: PostAnswerMode = PostAnswerMode.NONE
    submit_delay_sec: float = Field(default=0.45, ge=0.05, le=10.0)
    close_delay_sec: float = Field(default=1.0, ge=0.1, le=15.0)
    smart_detect_action_buttons: bool = True
    submit_button_keywords: List[str] = Field(
        default_factory=lambda: ["提交", "确认", "确定", "提交答案"]
    )
    close_button_keywords: List[str] = Field(
        default_factory=lambda: ["关闭", "下一题", "继续", "继续学习", "我知道了", "完成", "确定"]
    )
    post_answer_steps: List[PostAnswerStep] = Field(default_factory=list)

    # Continuous mode parameters
    loop_delay: float = Field(default=1.8, ge=0.2, le=30.0)
    wait_for_change: bool = True
    same_text_threshold: int = Field(default=2, ge=1, le=20)

    # Online course popup watch parameters
    watch_interval: float = Field(default=2.5, ge=0.5, le=30.0)
    popup_keywords: List[str] = Field(
        default_factory=lambda: ["请选择", "单选题", "多选题", "判断题", "提交", "确认", "答题"]
    )
    popup_min_options: int = Field(default=2, ge=1, le=6)
    popup_cooldown_sec: float = Field(default=4.0, ge=1.0, le=60.0)

    # Exam page scroll parameters
    scroll_clicks: int = Field(default=6, ge=1, le=30)
    scroll_wait_sec: float = Field(default=0.9, ge=0.2, le=5.0)
    exam_human_delay_min: float = Field(default=1.8, ge=0.2, le=30.0)
    exam_human_delay_max: float = Field(default=4.2, ge=0.3, le=60.0)
    exam_relocate_per_click: bool = False
    exam_similarity_threshold: float = Field(default=0.82, ge=0.5, le=0.99)
    exam_bottom_ssim_threshold: float = Field(default=0.98, ge=0.85, le=0.999)
    exam_bottom_stop_count: int = Field(default=2, ge=1, le=5)


class AppSettings(BaseModel):
    """Global application settings."""

    active_profile_id: str = "default-continuous"

    # Recognition & Location linkage
    recognition_mode: RecognitionMode = RecognitionMode.PADDLE_OCR
    locate_mode: LocateMode = LocateMode.LOCAL_OCR
    locate_auto_linked: bool = True
    click_strategy: ClickStrategy = ClickStrategy.SMART_LOCATE
    fallback_to_preset: bool = True
    click_option_bias_x: float = Field(
        default=0.22,
        ge=0.05,
        le=0.95,
        description="Relative X position inside OCR text box when smart clicking (0.22 favors left radio/checkbox side)",
    )

    # Mouse motion parameters
    click_motion_mode: ClickMotionMode = ClickMotionMode.HUMANIZED
    mouse_duration_min: float = Field(default=0.18, ge=0.05, le=2.0)
    mouse_duration_max: float = Field(default=0.42, ge=0.08, le=3.0)
    mouse_safe_margin_ratio: float = Field(default=0.65, ge=0.2, le=0.95)
    mouse_move_away_after_click: bool = True
    multi_select_delay_min: float = Field(default=0.22, ge=0.05, le=2.0)
    multi_select_delay_max: float = Field(default=0.52, ge=0.08, le=3.0)
    post_answer_submit_delay: float = Field(default=0.45, ge=0.05, le=5.0)

    # PaddleOCR settings
    paddle_lang: str = "ch"
    paddle_use_gpu: bool = False
    paddle_auto_load: bool = True

    # Cloud OCR settings
    cloud_ocr_type: CloudOCRType = CloudOCRType.BAIDU
    baidu_api_key: str = ""
    baidu_secret_key: str = ""

    openai_ocr_api_key: str = ""
    openai_ocr_api_url: str = "https://api.deepseek.com/chat/completions"
    openai_ocr_model: str = "deepseek-flash"

    custom_ocr_url: str = ""
    custom_ocr_method: str = "POST"
    custom_ocr_headers: Dict[str, str] = Field(default_factory=dict)
    custom_ocr_image_field: str = "image"
    custom_ocr_text_path: str = "data.text"
    custom_ocr_blocks_path: str = "data.blocks"

    # DeepSeek / LLM settings
    deepseek_api_key: str = ""
    deepseek_api_url: str = "https://api.deepseek.com/chat/completions"
    deepseek_model: str = "deepseek-flash"

    # Vision model settings (optional separate endpoint)
    vision_use_same_provider: bool = True
    vision_api_key: str = ""
    vision_api_url: str = "https://api.deepseek.com/chat/completions"
    vision_model: str = "deepseek-flash"
    llm_temperature: float = Field(default=0.15, ge=0.0, le=1.5)
    llm_timeout_sec: int = Field(default=90, ge=15, le=240)
    llm_enable_thinking: bool = True
    auto_include_reasoning: bool = True

    # UI & Hotkeys
    theme: str = "light"
    show_click_overlay: bool = True
    sound_enabled: bool = True
    sound_volume: float = Field(default=0.7, ge=0.1, le=1.0)
    hotkey_select: str = "F8"
    hotkey_toggle: str = "F9"
    hotkey_stop: str = "Escape"


def default_locate_for_recognition(recognition_mode: RecognitionMode) -> LocateMode:
    """Return the auto-linked LocateMode for a given RecognitionMode."""
    mapping = {
        RecognitionMode.PADDLE_OCR: LocateMode.LOCAL_OCR,
        RecognitionMode.CLOUD_OCR: LocateMode.CLOUD_OCR_LOC,
        RecognitionMode.VISION_DIRECT: LocateMode.HYBRID_VLM_OCR,
    }
    return mapping[recognition_mode]


def resolve_effective_locate_mode(settings: AppSettings) -> LocateMode:
    """Resolve the active LocateMode taking auto-linkage into account."""
    if settings.locate_auto_linked:
        return default_locate_for_recognition(settings.recognition_mode)
    return settings.locate_mode


class ClickedPoint(BaseModel):
    """Exact physical screen coordinate where the mouse clicked."""

    x: int
    y: int
    label: str = ""
    rect: Optional[Rect] = None


class SolvedQuestion(BaseModel):
    """A single solved question (single screen or one item of an exam page)."""

    question_index: int = 1
    question_type: QuestionType = QuestionType.SINGLE
    stem: str = ""
    options: List[str] = Field(default_factory=list)
    answers: List[str] = Field(default_factory=list)
    matched_option_texts: List[str] = Field(default_factory=list)
    matched_block_ids: List[int] = Field(default_factory=list)
    vision_coords: List[List[float]] = Field(
        default_factory=list,
        description="Optional normalized [x, y] in 0..1000 returned by VLM",
    )
    reasoning: str = ""
    is_complete: bool = True
    target_boxes: List[Rect] = Field(default_factory=list)
    clicked_points: List[ClickedPoint] = Field(default_factory=list)
    clicked: bool = False
    skipped_reason: Optional[str] = None


class HistoryRecord(BaseModel):
    """Persisted record of one solving round."""

    id: str
    timestamp: str
    profile_id: str
    profile_name: str
    work_mode: WorkMode
    recognition_mode: RecognitionMode
    locate_mode: LocateMode
    raw_ocr_text: str = ""
    questions: List[SolvedQuestion] = Field(default_factory=list)
    elapsed_ms: int = 0
    thumbnail_b64: Optional[str] = None
    origin_rect: Optional[Rect] = None


class EngineMetrics(BaseModel):
    rounds: int = 0
    answered_questions: int = 0
    skipped_questions: int = 0
    errors: int = 0
    same_streak: int = 0
    last_elapsed_ms: int = 0
    pages_scrolled: int = 0


class EngineStateSnapshot(BaseModel):
    status: EngineStatus = EngineStatus.IDLE
    work_mode: WorkMode = WorkMode.CONTINUOUS
    status_message: str = "系统就绪"
    metrics: EngineMetrics = Field(default_factory=EngineMetrics)
    last_answers_summary: str = ""
    paddle_ready: bool = False
    paddle_loading: bool = False


class TestConnectionRequest(BaseModel):
    target: str  # "deepseek" | "vision" | "baidu_ocr" | "openai_ocr" | "custom_ocr" | "paddle_ocr"
    settings: Optional[AppSettings] = None


class SolveTextRequest(BaseModel):
    text: str
    auto_click: bool = False


class SingleStepResponse(BaseModel):
    ok: bool
    message: str = ""
    ocr_result: Optional[OCRResult] = None
    questions: List[SolvedQuestion] = Field(default_factory=list)
    preview_b64: Optional[str] = None
    elapsed_ms: int = 0
    meta: Dict[str, Any] = Field(default_factory=dict)
