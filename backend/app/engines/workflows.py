"""Core 3-mode workflow orchestrator: Continuous, Online-Course Popup Watch, and Exam Page Scroll."""

from __future__ import annotations

import asyncio
from concurrent.futures import ThreadPoolExecutor
import difflib
import random
import re
import threading
import time
import uuid
from datetime import datetime
from typing import Any, Callable, Dict, List, Optional, Tuple

from PIL import Image

from app.core.config_store import ConfigStore
from app.engines.capture import (
    capture_region,
    compute_image_similarity,
    image_to_base64,
)
from app.engines.llm_engine import LLMEngine
from app.engines.locator import (
    locate_action_button_in_blocks,
    locate_question_targets,
    relocate_question_in_blocks,
)
from app.engines.mouse_controller import MouseController
from app.engines.ocr.factory import OCRManager
from app.models.schemas import (
    AppSettings,
    ClickedPoint,
    ClickMotionMode,
    ClickStrategy,
    EngineMetrics,
    EngineStateSnapshot,
    EngineStatus,
    HistoryRecord,
    LocateMode,
    OCRBlock,
    OCRResult,
    PostAnswerMode,
    PostAnswerStep,
    ProfileConfig,
    RecognitionMode,
    Rect,
    SingleStepResponse,
    SolvedQuestion,
    WorkMode,
    resolve_effective_locate_mode,
)


OPTION_LINE_PATTERN = re.compile(
    r"(?:^|\n)\s*[\(\（\[]?[A-H][\)\）\]\.\、\:\：\s]", re.IGNORECASE
)


def is_popup_question_detected(
    ocr_text: str,
    keywords: List[str],
    min_options: int = 2,
) -> Tuple[bool, str]:
    """
    Lightweight trigger detector for Online-Course Popup Watch mode.
    Returns (detected, reason). Immune to playing video frame changes!
    """
    cleaned = (ocr_text or "").strip()
    if len(cleaned) < 4:
        return False, ""

    option_hits = OPTION_LINE_PATTERN.findall(cleaned)
    if len(option_hits) >= max(1, min_options):
        return True, f"检测到 {len(option_hits)} 个选项特征"

    # Also detect True/False pairs
    has_true = bool(re.search(r"(?:正确|对|True|√)", cleaned, re.IGNORECASE))
    has_false = bool(re.search(r"(?:错误|错|False|×)", cleaned, re.IGNORECASE))
    if has_true and has_false and len(cleaned) >= 8:
        return True, "检测到判断题选项特征"

    matched_kw = [kw for kw in keywords if kw.strip() and kw.strip() in cleaned]
    if len(matched_kw) >= 2:
        return True, f"命中弹窗关键词: {', '.join(matched_kw[:3])}"
    if len(matched_kw) == 1 and len(option_hits) >= 1:
        return True, f"命中关键词 [{matched_kw[0]}] 且存在选项"

    return False, ""


def normalize_stem_fingerprint(stem: str) -> str:
    """Normalize a question stem for cross-page exam deduplication."""
    s = (stem or "").strip()
    # Strip leading question numbering like "1.", "12、", "(3)", "第5题"
    s = re.sub(r"^\s*(?:第\s*\d+\s*题|[\(\（\[]?\d+[\)\）\]\.\、\:\：\s]*)", "", s)
    s = re.sub(r"[\s\.\,\，\。\？\?\！\!\:\：\;\；\(\)\（\）\[\]【】\"\'“”‘’\-_]+", "", s)
    return s.lower()


_CRITICAL_TOKEN_PAT = re.compile(
    r"\d+|[零一二三四五六七八九十百千两不非无未错误假否反除甲乙丙丁上下左右前后大小增减正负]"
)


def _extract_critical_tokens(normalized_stem: str) -> List[str]:
    """Extract numerals, polarity/negation markers, and ordinal keywords that distinguish twin questions."""
    return _CRITICAL_TOKEN_PAT.findall(normalized_stem or "")


def normalize_options_fingerprint(options: Optional[List[str]]) -> str:
    if not options:
        return ""
    joined = "|".join(re.sub(r"[\s\.\,\，\。\？\?\！\!\:\：\;\；\(\)\（\）\[\]【】\-_]+", "", o or "") for o in options)
    return joined.lower()


def is_stem_already_answered(
    stem: str,
    answered_fingerprints: List[str],
    threshold: float = 0.82,
    options: Optional[List[str]] = None,
    answered_options_fingerprints: Optional[List[str]] = None,
) -> bool:
    """
    Check if a question matches any previously answered question on earlier scroll views.
    Guards against twin-question false positives (e.g. '第一方面' vs '第二个方面', '属于' vs '不属于',
    or identical generic stems like '下列说法正确的是' with completely different options).
    """
    fp = normalize_stem_fingerprint(stem)
    if len(fp) < 4:
        return False
    cur_tokens = _extract_critical_tokens(fp)
    cur_opt_fp = normalize_options_fingerprint(options)
    eff_threshold = max(threshold, 0.88)

    for idx, old in enumerate(answered_fingerprints):
        if not old:
            continue

        # Check option compatibility when both sides have options (handles identical generic stems)
        old_opt_fp = (
            answered_options_fingerprints[idx]
            if (answered_options_fingerprints and idx < len(answered_options_fingerprints))
            else ""
        )
        if cur_opt_fp and old_opt_fp:
            opt_ratio = difflib.SequenceMatcher(None, cur_opt_fp[:120], old_opt_fp[:120]).ratio()
            if opt_ratio < 0.72:
                continue

        if fp == old:
            return True

        # Twin-question guard: differing numerals / polarity tokens (e.g. 一 vs 二, 不 vs none) -> NOT duplicate!
        if cur_tokens != _extract_critical_tokens(old):
            continue

        len_ratio = min(len(fp), len(old)) / max(1, max(len(fp), len(old)))
        if len(fp) >= 10 and len_ratio >= 0.85 and (fp in old or old in fp):
            return True

        ratio = difflib.SequenceMatcher(None, fp[:80], old[:80]).ratio()
        if ratio >= eff_threshold:
            return True
    return False


def is_same_question_stuck(
    prev_fp: str,
    prev_opt_fp: str,
    cur_stem: str,
    cur_options: Optional[List[str]] = None,
) -> bool:
    """Check whether the current question is the exact same stuck question as the previous round."""
    if not prev_fp or len(prev_fp) < 4:
        return False
    return is_stem_already_answered(
        cur_stem,
        [prev_fp],
        threshold=0.85,
        options=cur_options,
        answered_options_fingerprints=[prev_opt_fp] if prev_opt_fp else None,
    )


def build_effective_post_answer_steps(
    profile: ProfileConfig,
    fallback_submit_delay: float = 0.45,
) -> List[PostAnswerStep]:
    """Build ordered post-answer steps from either built-in preset or user-defined custom pipeline."""
    mode = profile.post_answer_mode
    if mode == PostAnswerMode.NONE:
        return []
    if mode == PostAnswerMode.CUSTOM:
        return [step for step in profile.post_answer_steps if step.enabled]

    submit_wait = profile.submit_delay_sec if profile.submit_delay_sec > 0 else fallback_submit_delay
    steps: List[PostAnswerStep] = []
    if mode in (PostAnswerMode.SUBMIT_ONLY, PostAnswerMode.SUBMIT_THEN_CLOSE):
        steps.append(
            PostAnswerStep(
                id="preset-submit",
                name="提交/确认",
                delay_sec=submit_wait,
                rect=profile.submit_button,
                keywords=profile.submit_button_keywords,
            )
        )
    if mode in (PostAnswerMode.CLOSE_ONLY, PostAnswerMode.SUBMIT_THEN_CLOSE):
        steps.append(
            PostAnswerStep(
                id="preset-close",
                name="关闭讲解/下一题",
                delay_sec=profile.close_delay_sec,
                rect=profile.close_button,
                keywords=profile.close_button_keywords,
            )
        )
    return steps


class WorkflowOrchestrator:
    """Thread-safe controller executing single-step diagnostics and 3-mode automated loops."""

    def __init__(
        self,
        store: ConfigStore,
        emit_event: Callable[[str, Dict[str, Any]], None],
    ):
        self.store = store
        self.emit_event = emit_event
        self.ocr_manager = OCRManager(on_paddle_status=self._on_paddle_status)
        self.llm_engine = LLMEngine()

        self._lock = threading.Lock()
        self._stop_event = threading.Event()
        self._pause_event = threading.Event()
        self._worker_thread: Optional[threading.Thread] = None

        self.status: EngineStatus = EngineStatus.IDLE
        self.status_message: str = "系统就绪"
        self.metrics = EngineMetrics()
        self.last_answers_summary: str = ""
        self._answered_fingerprints: List[str] = []
        self._answered_option_fingerprints: List[str] = []
        self._last_ocr_blocks: List[OCRBlock] = []
        self._last_capture_img: Optional[Image.Image] = None
        self._history_executor = ThreadPoolExecutor(max_workers=1, thread_name_prefix="HistoryWriter")

        self.mouse = MouseController(
            on_click_visual=self._on_click_visual,
            abort_event=self._stop_event,
        )

    def _on_paddle_status(self, ready: bool, loading: bool, msg: str) -> None:
        self._emit_log(f"[PaddleOCR] {msg}")
        self._broadcast_state()

    def _on_click_visual(self, x: int, y: int, rect: Rect, label: str) -> None:
        settings = self.store.get_settings()
        if settings.show_click_overlay:
            self.emit_event(
                "click_pulse",
                {
                    "x": x,
                    "y": y,
                    "rect": rect.model_dump(),
                    "label": label,
                },
            )

    def _emit_log(self, message: str, level: str = "info") -> None:
        ts = datetime.now().strftime("%H:%M:%S")
        self.emit_event("log", {"timestamp": ts, "level": level, "message": message})

    def get_snapshot(self) -> EngineStateSnapshot:
        profile = self.store.get_active_profile()
        return EngineStateSnapshot(
            status=self.status,
            work_mode=profile.work_mode,
            status_message=self.status_message,
            metrics=self.metrics.model_copy(deep=True),
            last_answers_summary=self.last_answers_summary,
            paddle_ready=self.ocr_manager.paddle_ready,
            paddle_loading=self.ocr_manager.paddle_loading,
        )

    def _broadcast_state(self) -> None:
        self.emit_event("state", self.get_snapshot().model_dump(mode="json"))

    def _set_status(self, status: EngineStatus, message: str) -> None:
        self.status = status
        self.status_message = message
        self._broadcast_state()

    def _clear_pulse_if_enabled(self, settings: AppSettings, wait_sec: float = 0.06) -> bool:
        """Clear transient click-pulse overlay before capture; 0ms no-op when overlay is disabled."""
        if not settings.show_click_overlay:
            return not self._stop_event.is_set()
        self.emit_event("clear_pulse", {})
        return self._sleep_interruptible(wait_sec)

    # ------------------------------------------------------------------
    # Unified Recognition + Solve + Locate pipeline (used by all 3 modes)
    # ------------------------------------------------------------------

    def solve_capture(
        self,
        image: Image.Image,
        region: Rect,
        profile: ProfileConfig,
        settings: AppSettings,
        exam_mode: bool = False,
        precomputed_ocr: Optional[OCRResult] = None,
        include_reasoning: bool = True,
    ) -> Tuple[Optional[OCRResult], List[SolvedQuestion], str]:
        """
        Execute recognition -> LLM solve -> option target location according to
        settings.recognition_mode and effective locate_mode.
        """
        effective_locate = resolve_effective_locate_mode(settings)
        use_smart = exam_mode or (settings.click_strategy == ClickStrategy.SMART_LOCATE)
        ocr_result: Optional[OCRResult] = precomputed_ocr
        locate_blocks: List[OCRBlock] = []
        raw_llm = ""

        # Step 1: Recognition & LLM Solving
        if settings.recognition_mode == RecognitionMode.PADDLE_OCR:
            if ocr_result is None:
                ocr_result = self.ocr_manager.get_paddle(settings).recognize(
                    image, need_location=True, origin_rect=region
                )
            locate_blocks = ocr_result.blocks
            # If user manually overrode locate to cloud_ocr_loc
            if use_smart and effective_locate == LocateMode.CLOUD_OCR_LOC:
                cloud_loc = self.ocr_manager.get_cloud_provider(settings).recognize(
                    image, need_location=True, origin_rect=region
                )
                locate_blocks = cloud_loc.blocks

            questions, raw_llm = self.llm_engine.solve_from_text(
                settings=settings,
                ocr_text=ocr_result.full_text,
                blocks=locate_blocks if use_smart else None,
                exam_mode=exam_mode,
                allowed_labels=profile.option_labels,
                include_reasoning=include_reasoning,
            )

        elif settings.recognition_mode == RecognitionMode.CLOUD_OCR:
            need_cloud_loc = use_smart and (effective_locate == LocateMode.CLOUD_OCR_LOC)
            cloud_provider = self.ocr_manager.get_cloud_provider(settings)

            if use_smart and effective_locate in (LocateMode.LOCAL_OCR, LocateMode.HYBRID_VLM_OCR):
                # Cost-saving & faster: run Cloud plain-text OCR and Local PaddleOCR concurrently!
                with ThreadPoolExecutor(max_workers=2) as pool:
                    f_cloud = pool.submit(
                        cloud_provider.recognize, image, False, region
                    )
                    f_local = pool.submit(
                        self.ocr_manager.get_paddle(settings).recognize, image, True, region
                    )
                    ocr_result = f_cloud.result()
                    locate_blocks = f_local.result().blocks
            else:
                ocr_result = cloud_provider.recognize(
                    image, need_location=need_cloud_loc, origin_rect=region
                )
                locate_blocks = ocr_result.blocks if need_cloud_loc else []

            questions, raw_llm = self.llm_engine.solve_from_text(
                settings=settings,
                ocr_text=ocr_result.full_text,
                blocks=locate_blocks if (use_smart and locate_blocks) else None,
                exam_mode=exam_mode,
                allowed_labels=profile.option_labels,
                include_reasoning=include_reasoning,
            )

        else:
            # RecognitionMode.VISION_DIRECT
            need_vision_coords = use_smart and (
                effective_locate == LocateMode.VISION_COORDS
                or (effective_locate == LocateMode.HYBRID_VLM_OCR and include_reasoning)
            )
            if use_smart and effective_locate in (LocateMode.LOCAL_OCR, LocateMode.HYBRID_VLM_OCR):
                if ocr_result is None:
                    # Run local PaddleOCR and Vision LLM request CONCURRENTLY to hide OCR latency!
                    with ThreadPoolExecutor(max_workers=2) as pool:
                        f_ocr = pool.submit(
                            self.ocr_manager.get_paddle(settings).recognize,
                            image,
                            True,
                            region,
                        )
                        f_llm = pool.submit(
                            self.llm_engine.solve_from_image,
                            settings=settings,
                            image=image,
                            exam_mode=exam_mode,
                            need_vision_coords=need_vision_coords,
                            allowed_labels=profile.option_labels,
                            aux_blocks=None,
                            include_reasoning=include_reasoning,
                        )
                        ocr_result = f_ocr.result()
                        questions, raw_llm = f_llm.result()
                    locate_blocks = ocr_result.blocks
                else:
                    locate_blocks = ocr_result.blocks
                    questions, raw_llm = self.llm_engine.solve_from_image(
                        settings=settings,
                        image=image,
                        exam_mode=exam_mode,
                        need_vision_coords=need_vision_coords,
                        allowed_labels=profile.option_labels,
                        aux_blocks=locate_blocks if locate_blocks else None,
                        include_reasoning=include_reasoning,
                    )
            elif use_smart and effective_locate == LocateMode.CLOUD_OCR_LOC:
                with ThreadPoolExecutor(max_workers=2) as pool:
                    f_ocr = pool.submit(
                        self.ocr_manager.get_cloud_provider(settings).recognize,
                        image,
                        True,
                        region,
                    )
                    f_llm = pool.submit(
                        self.llm_engine.solve_from_image,
                        settings=settings,
                        image=image,
                        exam_mode=exam_mode,
                        need_vision_coords=need_vision_coords,
                        allowed_labels=profile.option_labels,
                        aux_blocks=None,
                        include_reasoning=include_reasoning,
                    )
                    ocr_result = f_ocr.result()
                    questions, raw_llm = f_llm.result()
                locate_blocks = ocr_result.blocks
            else:
                questions, raw_llm = self.llm_engine.solve_from_image(
                    settings=settings,
                    image=image,
                    exam_mode=exam_mode,
                    need_vision_coords=need_vision_coords,
                    allowed_labels=profile.option_labels,
                    aux_blocks=None,
                    include_reasoning=include_reasoning,
                )

        # Step 2: Locate exact screen bounding boxes for every question (top-to-bottom Y-floor)
        prev_y_floor = 0
        for idx, q in enumerate(questions):
            next_q = questions[idx + 1] if idx + 1 < len(questions) else None
            q.target_boxes = locate_question_targets(
                question=q,
                profile=profile,
                settings=settings,
                ocr_blocks=locate_blocks,
                origin_rect=region,
                next_question=next_q,
                force_smart=exam_mode,
                min_y_floor=prev_y_floor if exam_mode else 0,
            )
            if exam_mode and q.target_boxes:
                max_rel_y2 = max(box.y2 - region.y1 for box in q.target_boxes)
                prev_y_floor = max(prev_y_floor, max(0, max_rel_y2 - 2))

        return ocr_result, questions, raw_llm

    # ------------------------------------------------------------------
    # Single-step diagnostic actions
    # ------------------------------------------------------------------

    def capture_region_preview(self, rect: Optional[Rect] = None) -> SingleStepResponse:
        profile = self.store.get_active_profile()
        target_rect = rect or profile.question_region
        if not target_rect or not target_rect.is_valid:
            return SingleStepResponse(ok=False, message="未配置有效的题目区域")
        img = capture_region(target_rect)
        self._last_capture_img = img
        preview_b64 = image_to_base64(img, fmt="JPEG", max_width=960, quality=85)
        self.emit_event(
            "preview",
            {
                "image_b64": preview_b64,
                "ocr_blocks": [],
                "target_boxes": [],
                "origin": target_rect.model_dump(),
            },
        )
        self._emit_log(
            f"[截屏] 已捕获题目区预览画面 ({target_rect.width}×{target_rect.height} px)"
        )
        return SingleStepResponse(ok=True, message="已更新实时画面预览", preview_b64=preview_b64)

    def preload_paddle_async(self) -> None:
        settings = self.store.get_settings()

        def _worker() -> None:
            try:
                self.ocr_manager.get_paddle(settings).ensure_loaded()
            except Exception as exc:
                self._emit_log(f"自动预加载 PaddleOCR 失败：{exc}", level="warning")

        threading.Thread(target=_worker, name="PaddlePreload", daemon=True).start()

    def unload_paddle(self) -> Tuple[bool, str]:
        ok, msg = self.ocr_manager.unload_paddle()
        self._broadcast_state()
        return ok, msg

    def run_single_ocr(self) -> SingleStepResponse:
        profile = self.store.get_active_profile()
        settings = self.store.get_settings()
        if not profile.question_region or not profile.question_region.is_valid:
            self._emit_log("[单次 OCR] 失败：尚未框选「题目识别区域」", level="warning")
            return SingleStepResponse(ok=False, message="请先框选「题目识别区域」")

        t0 = time.perf_counter()
        self._emit_log(
            f"[单次 OCR] 开始截屏并使用 [{settings.recognition_mode.value}] 识别文字..."
        )
        try:
            img = capture_region(profile.question_region)
            self._last_capture_img = img
            self.emit_event("capture_done", {})
            preview_b64 = image_to_base64(img, fmt="JPEG", max_width=960, quality=85)

            if settings.recognition_mode == RecognitionMode.CLOUD_OCR:
                effective_loc = resolve_effective_locate_mode(settings)
                need_loc = effective_loc == LocateMode.CLOUD_OCR_LOC
                ocr_res = self.ocr_manager.get_cloud_provider(settings).recognize(
                    img, need_location=need_loc, origin_rect=profile.question_region
                )
            else:
                ocr_res = self.ocr_manager.get_paddle(settings).recognize(
                    img, need_location=True, origin_rect=profile.question_region
                )

            self._last_ocr_blocks = ocr_res.blocks
            elapsed_ms = int((time.perf_counter() - t0) * 1000)
            first_line = (ocr_res.full_text.splitlines()[0] if ocr_res.full_text else "").strip()[:36]
            self._emit_log(
                f"[单次 OCR] 识别完成（{ocr_res.provider}）：共 {len(ocr_res.blocks)} 个文本块，耗时 {elapsed_ms}ms"
                + (f" | 预览：{first_line}" if first_line else " | 未识别到文字"),
                level="success" if ocr_res.blocks else "warning",
            )
            self.emit_event(
                "preview",
                {
                    "image_b64": preview_b64,
                    "ocr_blocks": [b.model_dump() for b in ocr_res.blocks],
                    "target_boxes": [],
                    "origin": profile.question_region.model_dump(),
                },
            )
            return SingleStepResponse(
                ok=True,
                message=f"识别完成（{len(ocr_res.blocks)} 个文本块，耗时 {elapsed_ms}ms）",
                ocr_result=ocr_res,
                preview_b64=preview_b64,
                elapsed_ms=elapsed_ms,
            )
        except Exception as exc:
            self.emit_event("capture_done", {})
            elapsed_ms = int((time.perf_counter() - t0) * 1000)
            self._emit_log(f"[单次 OCR] 识别失败：{exc}", level="error")
            self.emit_event("sound", {"kind": "error"})
            return SingleStepResponse(
                ok=False,
                message=f"单次 OCR 失败：{exc}",
                elapsed_ms=elapsed_ms,
            )

    def run_solve_from_edited_text(self, text: str, auto_click: bool = False) -> SingleStepResponse:
        cleaned = (text or "").strip()
        if not cleaned:
            self._emit_log("[文本解题] 失败：OCR 文本为空", level="warning")
            return SingleStepResponse(ok=False, message="OCR 文本为空，请先输入或识别题目内容")

        profile = self.store.get_active_profile()
        settings = self.store.get_settings()
        self._stop_event.clear()
        t0 = time.perf_counter()
        exam_mode = profile.work_mode == WorkMode.EXAM_SCROLL
        self._emit_log(
            f"[文本解题] 正在将手动编辑文本（{len(cleaned)} 字）发送至模型 [{settings.deepseek_model}]..."
        )

        try:
            questions, _ = self.llm_engine.solve_from_text(
                settings=settings,
                ocr_text=cleaned,
                blocks=None,
                exam_mode=exam_mode,
                allowed_labels=profile.option_labels,
            )

            # Locate targets using last OCR blocks (if any) or preset option boxes
            for idx, q in enumerate(questions):
                next_q = questions[idx + 1] if idx + 1 < len(questions) else None
                q.target_boxes = locate_question_targets(
                    question=q,
                    profile=profile,
                    settings=settings,
                    ocr_blocks=self._last_ocr_blocks,
                    origin_rect=profile.question_region,
                    next_question=next_q,
                    force_smart=exam_mode,
                )

            if auto_click and profile.question_region and profile.question_region.is_valid:
                clicked_cnt = self._click_questions(questions, profile, settings)
                if not exam_mode and clicked_cnt > 0:
                    self._execute_post_answer_actions(profile, settings, profile.question_region)
                self.mouse.move_away_from_region(profile.question_region, settings)

            elapsed_ms = int((time.perf_counter() - t0) * 1000)
            self.emit_event(
                "result",
                {
                    "questions": [q.model_dump(mode="json") for q in questions],
                    "raw_ocr": cleaned,
                    "elapsed_ms": elapsed_ms,
                },
            )
            if self._last_capture_img is not None:
                self._record_history(
                    profile,
                    settings,
                    OCRResult(provider="manual_edit", full_text=cleaned, blocks=self._last_ocr_blocks),
                    questions,
                    elapsed_ms,
                    self._last_capture_img,
                    origin_rect=profile.question_region,
                )

            has_valid_ans = any(bool(q.answers) for q in questions)
            ans_summary = " / ".join(f"Q{q.question_index}:{','.join(q.answers) or '?'}" for q in questions)
            self._emit_log(
                f"[文本解题] {'解题完成' if has_valid_ans else '未识别到有效答案'} -> {ans_summary or '未识别'}（耗时 {elapsed_ms}ms）",
                level="success" if has_valid_ans else "warning",
            )
            return SingleStepResponse(
                ok=True,
                message=f"按编辑文本解题完成（共 {len(questions)} 题，耗时 {elapsed_ms}ms）",
                questions=questions,
                elapsed_ms=elapsed_ms,
            )
        except Exception as exc:
            elapsed_ms = int((time.perf_counter() - t0) * 1000)
            self._emit_log(f"[文本解题] 解题失败：{exc}", level="error")
            self.emit_event("sound", {"kind": "error"})
            return SingleStepResponse(
                ok=False,
                message=f"文本解题失败：{exc}",
                elapsed_ms=elapsed_ms,
            )

    def run_single_solve(self, auto_click: bool = False) -> SingleStepResponse:
        profile = self.store.get_active_profile()
        settings = self.store.get_settings()
        if not profile.question_region or not profile.question_region.is_valid:
            self._emit_log("[单次解题] 失败：尚未框选「题目识别区域」", level="warning")
            return SingleStepResponse(ok=False, message="请先框选「题目识别区域」")

        self._stop_event.clear()
        t0 = time.perf_counter()
        self._emit_log(
            f"[单次解题] 开始截屏并通过 [{settings.recognition_mode.value}] 识别与大模型推理..."
        )
        try:
            img = capture_region(profile.question_region)
            self._last_capture_img = img
            self.emit_event("capture_done", {})
            preview_b64 = image_to_base64(img, fmt="JPEG", max_width=960, quality=85)

            exam_mode = profile.work_mode == WorkMode.EXAM_SCROLL
            ocr_res, questions, _ = self.solve_capture(
                img, profile.question_region, profile, settings, exam_mode=exam_mode
            )
            if ocr_res:
                self._last_ocr_blocks = ocr_res.blocks
                self._emit_log(
                    f"[单次解题] OCR 识别完成（{ocr_res.provider}，{len(ocr_res.blocks)} 块，{ocr_res.elapsed_ms}ms）"
                )

            if auto_click:
                clicked_cnt = self._click_questions(questions, profile, settings)
                if not exam_mode and clicked_cnt > 0:
                    self._execute_post_answer_actions(profile, settings, profile.question_region)
                self.mouse.move_away_from_region(profile.question_region, settings)

            elapsed_ms = int((time.perf_counter() - t0) * 1000)
            all_targets = [r.model_dump() for q in questions for r in q.target_boxes]
            self.emit_event(
                "preview",
                {
                    "image_b64": preview_b64,
                    "ocr_blocks": [b.model_dump() for b in (ocr_res.blocks if ocr_res else [])],
                    "target_boxes": all_targets,
                    "clicked_points": [pt.model_dump() for q in questions for pt in q.clicked_points],
                    "origin": profile.question_region.model_dump(),
                },
            )
            self.emit_event(
                "result",
                {
                    "questions": [q.model_dump(mode="json") for q in questions],
                    "raw_ocr": ocr_res.full_text if ocr_res else "",
                    "elapsed_ms": elapsed_ms,
                },
            )
            self._record_history(
                profile, settings, ocr_res, questions, elapsed_ms, img, origin_rect=profile.question_region
            )
            has_valid_ans = any(bool(q.answers) for q in questions)
            ans_summary = " / ".join(f"Q{q.question_index}:{','.join(q.answers) or '?'}" for q in questions)
            self._emit_log(
                f"[单次解题] {'推理完成' if has_valid_ans else '未识别到有效答案'} -> {ans_summary or '未识别'}（总耗时 {elapsed_ms}ms）",
                level="success" if has_valid_ans else "warning",
            )

            return SingleStepResponse(
                ok=True,
                message=f"单次解题完成（共 {len(questions)} 题，耗时 {elapsed_ms}ms）",
                ocr_result=ocr_res,
                questions=questions,
                preview_b64=preview_b64,
                elapsed_ms=elapsed_ms,
            )
        except Exception as exc:
            self.emit_event("capture_done", {})
            elapsed_ms = int((time.perf_counter() - t0) * 1000)
            self._emit_log(f"[单次解题] 解题失败：{exc}", level="error")
            self.emit_event("sound", {"kind": "error"})
            return SingleStepResponse(
                ok=False,
                message=f"单次解题失败：{exc}",
                elapsed_ms=elapsed_ms,
            )

    # ------------------------------------------------------------------
    # Automated Loop Lifecycle
    # ------------------------------------------------------------------

    def start(self) -> Tuple[bool, str]:
        with self._lock:
            if self._worker_thread and self._worker_thread.is_alive():
                return False, "引擎已在运行中"

            profile = self.store.get_active_profile()
            if not profile.question_region or not profile.question_region.is_valid:
                return False, "请先框选「题目识别区域」再启动自动引擎"

            self._stop_event.clear()
            self._pause_event.clear()
            self.metrics = EngineMetrics()
            self.last_answers_summary = ""
            self._answered_fingerprints = []
            self._answered_option_fingerprints = []

            self._worker_thread = threading.Thread(
                target=self._run_loop, name="AnswerPilotWorker", daemon=True
            )
            self._worker_thread.start()
            return True, f"已启动 [{profile.work_mode.value}] 自动模式"

    def pause_or_resume(self) -> Tuple[bool, str]:
        with self._lock:
            if not self._worker_thread or not self._worker_thread.is_alive():
                return False, "当前未在运行"
            if self._pause_event.is_set():
                self._pause_event.clear()
                self._set_status(EngineStatus.RUNNING, "已恢复自动运行")
                self._emit_log("自动运行已恢复")
                return True, "已恢复"
            self._pause_event.set()
            self._set_status(EngineStatus.PAUSED, "已暂停（点击继续或按 F9 恢复）")
            self._emit_log("自动运行已暂停", level="warning")
            return True, "已暂停"

    def stop(self, reason: str = "用户手动停止") -> Tuple[bool, str]:
        self._stop_event.set()
        self._pause_event.clear()
        if self.status != EngineStatus.IDLE:
            self._set_status(EngineStatus.STOPPING, f"正在停止：{reason}")
            self._emit_log(f"触发停止：{reason}", level="warning")
        return True, reason

    def _sleep_interruptible(self, seconds: float) -> bool:
        """Sleep up to `seconds`, returning False immediately if stop is requested."""
        end = time.perf_counter() + max(0.0, seconds)
        while time.perf_counter() < end:
            if self._stop_event.is_set():
                return False
            time.sleep(min(0.08, end - time.perf_counter()))
        return not self._stop_event.is_set()

    def _wait_if_paused(self) -> bool:
        while self._pause_event.is_set():
            if self._stop_event.is_set():
                return False
            time.sleep(0.1)
        return not self._stop_event.is_set()

    def _verify_and_relocate_exam_question(
        self,
        q: SolvedQuestion,
        next_q: Optional[SolvedQuestion],
        region: Rect,
        settings: AppSettings,
        ref_img: Optional[Image.Image],
        is_first_click: bool,
    ) -> Tuple[Optional[List[Rect]], Optional[Image.Image], Optional[str]]:
        """
        Re-capture and re-verify a single exam question right before clicking it.
        Prevents misclicks when a prior click expands an explanation, shifts layout,
        or the page scrolled during LLM inference / humanized pacing.
        """
        if not self._clear_pulse_if_enabled(settings, 0.06):
            return None, ref_img, "已中断"

        cur_img = capture_region(region)
        effective_locate = resolve_effective_locate_mode(settings)

        # Pure VLM coordinates cannot re-locate without OCR; guard against layout shift via SSIM
        if effective_locate == LocateMode.VISION_COORDS:
            if ref_img is not None:
                ssim = compute_image_similarity(ref_img, cur_img)
                if ssim < 0.94:
                    return None, cur_img, f"画面发生明显位移(相似度 {ssim:.2f})，纯视觉旧坐标已失效，已跳过"
            return q.target_boxes or None, cur_img, None

        # For the very first click right after solving, skip redundant OCR if screen is pixel-identical
        if is_first_click and ref_img is not None and q.target_boxes:
            ssim = compute_image_similarity(ref_img, cur_img)
            if ssim >= 0.992:
                return q.target_boxes, cur_img, None
            self._emit_log(
                f"[实时重定位] 解题期间检测到画面变化（相似度 {ssim:.3f}），正在重新识别第 {q.question_index} 题位置..."
            )

        # Re-run OCR on the fresh screenshot (click-once, recognize-once)
        if effective_locate == LocateMode.CLOUD_OCR_LOC:
            fresh_ocr = self.ocr_manager.get_cloud_provider(settings).recognize(
                cur_img, need_location=True, origin_rect=region
            )
        else:
            fresh_ocr = self.ocr_manager.get_paddle(settings).recognize(
                cur_img, need_location=True, origin_rect=region
            )

        fresh_boxes = relocate_question_in_blocks(q, fresh_ocr.blocks, next_question=next_q)
        if not fresh_boxes:
            return None, cur_img, "画面变化导致该题或选项已不可见，已跳过"

        if q.target_boxes:
            old_b, new_b = q.target_boxes[0], fresh_boxes[0]
            dx = ((new_b.x1 + new_b.x2) - (old_b.x1 + old_b.x2)) // 2
            dy = ((new_b.y1 + new_b.y2) - (old_b.y1 + old_b.y2)) // 2
            if abs(dx) >= 6 or abs(dy) >= 6:
                self._emit_log(
                    f"[实时重定位] 第 {q.question_index} 题检测到页面移位（Δx={dx:+d}px, Δy={dy:+d}px），已自动校准至最新位置"
                )
            else:
                self._emit_log(f"[实时重定位] 第 {q.question_index} 题实时复核位置准确")

        q.target_boxes = fresh_boxes
        return fresh_boxes, cur_img, None

    def _click_questions(
        self,
        questions: List[SolvedQuestion],
        profile: ProfileConfig,
        settings: AppSettings,
        exam_mode: bool = False,
        region: Optional[Rect] = None,
        ref_img: Optional[Image.Image] = None,
    ) -> int:
        clicked_q = 0
        clickable_indices: List[int] = []
        for idx_q, q in enumerate(questions):
            if q.skipped_reason or not q.answers:
                continue
            if not q.target_boxes:
                q.skipped_reason = "未定位到选项点击坐标"
                self.metrics.skipped_questions += 1
                self._emit_log(
                    f"第 {q.question_index} 题答案 {q.answers} 未定位到坐标，已跳过",
                    level="warning",
                )
                continue
            clickable_indices.append(idx_q)

        total_clickable = len(clickable_indices)
        for pos, q_idx in enumerate(clickable_indices):
            if self._stop_event.is_set() or not self._wait_if_paused():
                break
            q = questions[q_idx]
            next_q = questions[q_idx + 1] if q_idx + 1 < len(questions) else None
            q.clicked_points = []

            # Exam mode: optional per-click re-capture & re-locate when page shifts after clicking
            if (
                exam_mode
                and profile.exam_relocate_per_click
                and region is not None
                and region.is_valid
            ):
                verified_boxes, _, skip_msg = self._verify_and_relocate_exam_question(
                    q=q,
                    next_q=next_q,
                    region=region,
                    settings=settings,
                    ref_img=ref_img,
                    is_first_click=(pos == 0),
                )
                if self._stop_event.is_set():
                    break
                if not verified_boxes:
                    q.skipped_reason = skip_msg or "画面变化导致选项已不可见，已跳过"
                    self.metrics.skipped_questions += 1
                    self._emit_log(
                        f"第 {q.question_index} 题：{q.skipped_reason}",
                        level="warning",
                    )
                    continue

            for idx, box in enumerate(q.target_boxes):
                ans_label = q.answers[idx] if idx < len(q.answers) else q.answers[-1]
                click_label = f"Q{q.question_index}:{ans_label}"
                cx, cy = self.mouse.click_rect(box, settings, label=click_label)
                q.clicked_points.append(
                    ClickedPoint(x=int(cx), y=int(cy), label=click_label, rect=box)
                )
                if idx + 1 < len(q.target_boxes):
                    delay = random.uniform(
                        min(settings.multi_select_delay_min, settings.multi_select_delay_max),
                        max(settings.multi_select_delay_min, settings.multi_select_delay_max),
                    )
                    if not self._sleep_interruptible(delay):
                        return clicked_q

            q.clicked = True
            clicked_q += 1
            self.metrics.answered_questions += 1

            # Pause between consecutive exam questions
            has_next = pos + 1 < total_clickable
            if has_next:
                if exam_mode and settings.click_motion_mode == ClickMotionMode.HUMANIZED:
                    lo = min(profile.exam_human_delay_min, profile.exam_human_delay_max)
                    hi = max(profile.exam_human_delay_min, profile.exam_human_delay_max)
                    wait_sec = random.uniform(max(0.2, lo), max(0.3, hi))
                    self._set_status(
                        EngineStatus.RUNNING,
                        f"拟人节奏：已答第 {q.question_index} 题，等待 {wait_sec:.1f}s 后复核并作答下一题...",
                    )
                    self._emit_log(
                        f"[拟人节奏] 第 {q.question_index} 题已点 {q.answers}，随机停顿 {wait_sec:.1f}s 后重识别并点击下一题"
                    )
                    if not self._sleep_interruptible(wait_sec):
                        return clicked_q
                elif len(questions) > 1:
                    if not self._sleep_interruptible(random.uniform(0.18, 0.38)):
                        return clicked_q
        return clicked_q

    def _find_and_click_action_button(
        self,
        preset_rect: Optional[Rect],
        keywords: List[str],
        label: str,
        region: Rect,
        profile: ProfileConfig,
        settings: AppSettings,
    ) -> bool:
        """Click calibrated action button, or dynamically locate it via local OCR keywords if enabled."""
        if preset_rect and preset_rect.is_valid:
            self.mouse.click_rect(preset_rect, settings, label=label)
            self._emit_log(f"已点击预设【{label}】按钮")
            return True

        if profile.smart_detect_action_buttons and keywords:
            probe_img = capture_region(region)
            probe_ocr = self.ocr_manager.get_paddle(settings).recognize(
                probe_img, need_location=True, origin_rect=region
            )
            btn_rect = locate_action_button_in_blocks(probe_ocr.blocks, keywords)
            if btn_rect and btn_rect.is_valid:
                self.mouse.click_rect(btn_rect, settings, label=f"智能:{label}")
                self._emit_log(f"已通过 OCR 智能定位并点击【{label}】按钮")
                return True
            self._emit_log(f"未在题目区域内找到【{label}】按钮（可在工作台手动标定该按钮坐标）", level="warning")
        return False

    def _execute_post_answer_actions(
        self,
        profile: ProfileConfig,
        settings: AppSettings,
        region: Rect,
    ) -> None:
        """
        Execute configured post-answer workflow (built-in preset OR custom multi-step pipeline).
        Each step waits `delay_sec` and clicks either its calibrated box or dynamically located OCR keyword button.
        """
        steps = build_effective_post_answer_steps(
            profile, fallback_submit_delay=settings.post_answer_submit_delay
        )
        if not steps:
            return

        total = len(steps)
        for idx, step in enumerate(steps, start=1):
            if not self._sleep_interruptible(step.delay_sec):
                return
            self._find_and_click_action_button(
                step.rect,
                step.keywords,
                f"{step.name} ({idx}/{total})" if total > 1 else step.name,
                region,
                profile,
                settings,
            )

    def _record_history(
        self,
        profile: ProfileConfig,
        settings: AppSettings,
        ocr_res: Optional[OCRResult],
        questions: List[SolvedQuestion],
        elapsed_ms: int,
        img: Image.Image,
        origin_rect: Optional[Rect] = None,
        precomputed_thumb_b64: Optional[str] = None,
        async_write: bool = False,
    ) -> None:
        raw_ocr_text = ocr_res.full_text if ocr_res else ""
        q_copies = [q.model_copy(deep=True) for q in questions]
        rec_mode = settings.recognition_mode
        loc_mode = resolve_effective_locate_mode(settings)
        ts = datetime.now().strftime("%Y-%m-%d %H:%M:%S")
        rec_id = uuid.uuid4().hex[:12]

        def _persist() -> None:
            thumb = precomputed_thumb_b64 or image_to_base64(img, fmt="JPEG", max_width=960, quality=80)
            record = HistoryRecord(
                id=rec_id,
                timestamp=ts,
                profile_id=profile.id,
                profile_name=profile.name,
                work_mode=profile.work_mode,
                recognition_mode=rec_mode,
                locate_mode=loc_mode,
                raw_ocr_text=raw_ocr_text,
                questions=q_copies,
                elapsed_ms=elapsed_ms,
                thumbnail_b64=thumb,
                origin_rect=origin_rect,
            )
            self.store.append_history(record)
            self.emit_event("history_added", record.model_dump(mode="json"))

        if async_write:
            self._history_executor.submit(_persist)
        else:
            _persist()

    # ------------------------------------------------------------------
    # Mode Dispatchers
    # ------------------------------------------------------------------

    def _run_loop(self) -> None:
        profile = self.store.get_active_profile()
        try:
            if profile.work_mode == WorkMode.CONTINUOUS:
                self._run_continuous_mode()
            elif profile.work_mode == WorkMode.POPUP_WATCH:
                self._run_popup_watch_mode()
            else:
                self._run_exam_scroll_mode()
        except InterruptedError as exc:
            self._emit_log(str(exc), level="warning")
        except Exception as exc:
            self.metrics.errors += 1
            self._emit_log(f"引擎执行异常：{exc}", level="error")
            self.emit_event("toast", {"type": "error", "message": str(exc)})
            self.emit_event("sound", {"kind": "error"})
            self._set_status(EngineStatus.ERROR, f"运行异常：{str(exc)[:60]}")
            return
        finally:
            if self.status != EngineStatus.ERROR:
                self._set_status(EngineStatus.IDLE, "自动任务已停止")

    def _check_post_solve_still_stuck(
        self,
        region: Rect,
        settings: AppSettings,
        solve_img: Image.Image,
        last_fp: str,
        last_opt_fp: str,
    ) -> bool:
        """Check via zero-cost SSIM or local PaddleOCR whether the screen is still stuck on the same question."""
        if not self._clear_pulse_if_enabled(settings, 0.06):
            return False
        probe = capture_region(region)
        if compute_image_similarity(solve_img, probe) >= 0.96:
            return True
        if self.ocr_manager.paddle_ready or settings.recognition_mode == RecognitionMode.PADDLE_OCR:
            probe_ocr = self.ocr_manager.get_paddle(settings).recognize(probe, need_location=False)
            if is_same_question_stuck(last_fp, last_opt_fp, probe_ocr.full_text, None):
                return True
        return False

    def _run_continuous_mode(self) -> None:
        self._set_status(EngineStatus.RUNNING, "连续即时模式运行中...")
        self._emit_log("已启动【连续即时模式】自动答题循环（已开启零 Token 防重与卡题 2 次强制停机保护）")

        last_fp = ""
        last_opt_fp = ""
        last_ocr_fp = ""
        same_q_solve_count = 0
        consecutive_empty_count = 0
        last_solved_img: Optional[Image.Image] = None
        unchanged_logged = False

        while not self._stop_event.is_set():
            if not self._wait_if_paused():
                break

            profile = self.store.get_active_profile()
            settings = self.store.get_settings()
            region = profile.question_region
            if not region or not region.is_valid:
                raise ValueError("题目区域坐标无效")

            # Ensure any transient click-pulse overlay badge is cleared before grabbing a screenshot
            if not self._clear_pulse_if_enabled(settings, 0.08):
                break

            img = capture_region(region)

            # HARD STUCK GUARD BEFORE ANY NEW SOLVE: after 2 solves of the same question, refuse a 3rd LLM call
            if same_q_solve_count >= 2:
                if (
                    last_solved_img is not None
                    and compute_image_similarity(img, last_solved_img) >= 0.96
                ):
                    raise RuntimeError(
                        "同一道题连续解答 2 次后画面仍未变化，已强制报错并停止识别（防止重复消耗 Token）"
                    )
                if self.ocr_manager.paddle_ready or settings.recognition_mode == RecognitionMode.PADDLE_OCR:
                    probe_ocr = self.ocr_manager.get_paddle(settings).recognize(img, need_location=False)
                    if is_same_question_stuck(last_ocr_fp or last_fp, last_opt_fp, probe_ocr.full_text, None):
                        raise RuntimeError(
                            "同一道题连续解答 2 次后题目内容仍未变化，已强制报错并停止识别（防止重复消耗 Token）"
                        )

            # ZERO-TOKEN GUARD: if the screenshot hasn't changed since last solved question,
            # DO NOT invoke OCR or LLM at all — wait silently until the page actually updates!
            if last_solved_img is not None and compute_image_similarity(img, last_solved_img) >= 0.982:
                if not unchanged_logged:
                    unchanged_logged = True
                    self._emit_log(
                        "[省Token防重] 画面与上一题无变化，已跳过 OCR 与大模型调用，静默等待切题...",
                        level="warning",
                    )
                    self._set_status(
                        EngineStatus.WATCHING, "画面未切题，静默等待变化（零 Token 消耗）..."
                    )
                if not self._sleep_interruptible(0.35):
                    break
                continue

            unchanged_logged = False
            self.metrics.rounds += 1
            t0 = time.perf_counter()
            self._set_status(EngineStatus.RUNNING, f"第 {self.metrics.rounds} 轮：正在截屏识别...")
            self._emit_log(
                f"第 {self.metrics.rounds} 轮：检测到新画面，使用 [{settings.recognition_mode.value}] 识别..."
            )

            preview_b64 = image_to_base64(img, fmt="JPEG", max_width=960, quality=80)
            ocr_res, questions, _ = self.solve_capture(
                img,
                region,
                profile,
                settings,
                exam_mode=False,
                include_reasoning=settings.auto_include_reasoning,
            )

            has_valid_ans = any(bool(q.answers) for q in questions)
            if not has_valid_ans:
                consecutive_empty_count += 1
            else:
                consecutive_empty_count = 0

            # Secondary text-fingerprint check (for pages with ticking clocks where pixels shift slightly)
            cur_stem = (
                questions[0].stem
                if (questions and questions[0].stem)
                else (ocr_res.full_text if ocr_res else "")
            )
            cur_opts = questions[0].options if (questions and questions[0].options) else None
            fp = normalize_stem_fingerprint(cur_stem)
            opt_fp = normalize_options_fingerprint(cur_opts)
            ocr_fp = normalize_stem_fingerprint(ocr_res.full_text if ocr_res else "")

            if is_same_question_stuck(last_fp, last_opt_fp, cur_stem, cur_opts) or (
                last_ocr_fp and ocr_fp and is_same_question_stuck(last_ocr_fp, "", ocr_res.full_text if ocr_res else "", None)
            ):
                same_q_solve_count += 1
                self.metrics.same_streak = same_q_solve_count
            else:
                same_q_solve_count = 1 if (fp or ocr_fp) else 0
                self.metrics.same_streak = 0
                last_fp = fp
                last_opt_fp = opt_fp
                last_ocr_fp = ocr_fp
            last_solved_img = img

            if consecutive_empty_count >= 2:
                raise RuntimeError(
                    "连续 2 次未能识别出有效题目或答案，已强制报错并停止识别（防止无效消耗 Token）"
                )

            if same_q_solve_count > 2:
                raise RuntimeError(
                    "同一道题连续解答 2 次后仍未切换，已强制报错并停止识别（防止重复消耗 Token）"
                )

            # Click answers & configured post-answer actions (submit / close explanation / next)
            clicked = self._click_questions(questions, profile, settings)
            if clicked > 0:
                self._execute_post_answer_actions(profile, settings, region)
            self.mouse.move_away_from_region(region, settings)

            elapsed_ms = int((time.perf_counter() - t0) * 1000)
            self.metrics.last_elapsed_ms = elapsed_ms
            ans_str = " / ".join(",".join(q.answers) for q in questions if q.answers) or "未识别"
            self.last_answers_summary = ans_str

            self.emit_event(
                "preview",
                {
                    "image_b64": preview_b64,
                    "ocr_blocks": [b.model_dump() for b in (ocr_res.blocks if ocr_res else [])],
                    "target_boxes": [r.model_dump() for q in questions for r in q.target_boxes],
                    "clicked_points": [pt.model_dump() for q in questions for pt in q.clicked_points],
                    "origin": region.model_dump(),
                },
            )
            self.emit_event(
                "result",
                {
                    "questions": [q.model_dump(mode="json") for q in questions],
                    "raw_ocr": ocr_res.full_text if ocr_res else "",
                    "elapsed_ms": elapsed_ms,
                },
            )
            self._record_history(
                profile,
                settings,
                ocr_res,
                questions,
                elapsed_ms,
                img,
                origin_rect=region,
                precomputed_thumb_b64=preview_b64,
                async_write=True,
            )
            self._emit_log(f"第 {self.metrics.rounds} 轮完成 -> 答案 [{ans_str}]（耗时 {elapsed_ms}ms）", level="success")
            self._broadcast_state()

            # Wait for pulse animation to fade & next question to render
            if profile.wait_for_change:
                waited = 0.0
                is_fast = settings.click_motion_mode == ClickMotionMode.FAST_TELEPORT
                max_wait = max(profile.loop_delay, 2.0 if is_fast else 2.5)
                if not self._sleep_interruptible(0.25 if is_fast else 0.50):
                    break
                if not self._clear_pulse_if_enabled(settings, 0.06):
                    break
                step_s = 0.20 if is_fast else 0.35
                while waited < max_wait and not self._stop_event.is_set():
                    probe = capture_region(region)
                    if compute_image_similarity(img, probe) < 0.965:
                        self._sleep_interruptible(0.12 if is_fast else 0.22)
                        break
                    if not self._sleep_interruptible(step_s):
                        break
                    waited += step_s
            else:
                if not self._sleep_interruptible(profile.loop_delay):
                    break

            # Immediately raise & stop if this was the 2nd solve of the same question and it still hasn't moved on
            if same_q_solve_count >= 2:
                if self._check_post_solve_still_stuck(region, settings, img, last_ocr_fp or last_fp, last_opt_fp):
                    raise RuntimeError(
                        "同一道题连续解答 2 次后仍未切换，已强制报错并停止识别（防止重复消耗 Token）"
                    )

    def _run_popup_watch_mode(self) -> None:
        self._set_status(EngineStatus.WATCHING, "网课弹窗静默监控中（本地零费用监测）...")
        self._emit_log("已启动【网课随机弹窗模式】，使用本地 PaddleOCR 低功耗监控中...")
        last_popup_ocr_fp = ""
        last_popup_fp = ""
        last_popup_opt_fp = ""
        same_popup_solve_count = 0
        consecutive_empty_count = 0

        while not self._stop_event.is_set():
            if not self._wait_if_paused():
                break

            profile = self.store.get_active_profile()
            settings = self.store.get_settings()
            region = profile.question_region
            if not region or not region.is_valid:
                raise ValueError("监控区域坐标无效")

            if not self._clear_pulse_if_enabled(settings, 0.06):
                break
            img = capture_region(region)
            local_ocr = self.ocr_manager.get_paddle(settings).recognize(
                img, need_location=True, origin_rect=region
            )
            detected, reason = is_popup_question_detected(
                local_ocr.full_text,
                profile.popup_keywords,
                profile.popup_min_options,
            )

            if not detected:
                last_popup_ocr_fp = ""
                last_popup_fp = ""
                last_popup_opt_fp = ""
                same_popup_solve_count = 0
                consecutive_empty_count = 0
                self._set_status(EngineStatus.WATCHING, "网课静默监控中：未检测到答题弹窗...")
                if not self._sleep_interruptible(profile.watch_interval):
                    break
                continue

            cur_ocr_fp = normalize_stem_fingerprint(local_ocr.full_text)
            is_stuck_popup = bool(
                (last_popup_ocr_fp and is_same_question_stuck(last_popup_ocr_fp, "", local_ocr.full_text, None))
                or (last_popup_fp and is_same_question_stuck(last_popup_fp, last_popup_opt_fp, local_ocr.full_text, None))
            )
            if is_stuck_popup and same_popup_solve_count >= 2:
                raise RuntimeError(
                    "网课弹窗同一题目连续解答 2 次后仍未关闭，已强制报错并停止监控（防止重复消耗 Token）"
                )

            # Popup detected!
            self.metrics.rounds += 1
            t0 = time.perf_counter()
            self._emit_log(
                f"检测到随机答题弹窗（{reason}{' · 第2次重试' if is_stuck_popup else ''}），立即开始解题！",
                level="warning" if is_stuck_popup else "success",
            )
            self._set_status(EngineStatus.RUNNING, f"捕获弹窗题目：{reason}，正在解题...")

            preview_b64 = image_to_base64(img, fmt="JPEG", max_width=960, quality=80)
            # Reuse local_ocr when recognition or locating uses local PaddleOCR
            precomputed = local_ocr if settings.recognition_mode == RecognitionMode.PADDLE_OCR else None
            ocr_res, questions, _ = self.solve_capture(
                img,
                region,
                profile,
                settings,
                exam_mode=False,
                precomputed_ocr=precomputed,
                include_reasoning=settings.auto_include_reasoning,
            )

            has_valid_ans = any(bool(q.answers) for q in questions)
            if not has_valid_ans:
                consecutive_empty_count += 1
            else:
                consecutive_empty_count = 0

            cur_stem = questions[0].stem if (questions and questions[0].stem) else local_ocr.full_text
            cur_opts = questions[0].options if (questions and questions[0].options) else None
            cur_stem_fp = normalize_stem_fingerprint(cur_stem)
            cur_opt_fp = normalize_options_fingerprint(cur_opts)

            if is_stuck_popup or (last_popup_fp and is_same_question_stuck(last_popup_fp, last_popup_opt_fp, cur_stem, cur_opts)):
                same_popup_solve_count += 1
            else:
                same_popup_solve_count = 1
                last_popup_ocr_fp = cur_ocr_fp
                last_popup_fp = cur_stem_fp
                last_popup_opt_fp = cur_opt_fp

            if consecutive_empty_count >= 2:
                raise RuntimeError(
                    "网课弹窗连续 2 次未能识别出有效答案，已强制报错并停止监控（防止无效消耗 Token）"
                )

            if same_popup_solve_count > 2:
                raise RuntimeError(
                    "网课弹窗同一题目连续解答 2 次后仍未关闭，已强制报错并停止监控（防止重复消耗 Token）"
                )

            clicked = self._click_questions(questions, profile, settings)
            if clicked > 0:
                self._execute_post_answer_actions(profile, settings, region)
            self.mouse.move_away_from_region(region, settings)

            elapsed_ms = int((time.perf_counter() - t0) * 1000)
            self.metrics.last_elapsed_ms = elapsed_ms
            ans_str = " / ".join(",".join(q.answers) for q in questions if q.answers) or "未识别"
            self.last_answers_summary = f"弹窗: {ans_str}"

            self.emit_event(
                "preview",
                {
                    "image_b64": preview_b64,
                    "ocr_blocks": [b.model_dump() for b in (ocr_res.blocks if ocr_res else local_ocr.blocks)],
                    "target_boxes": [r.model_dump() for q in questions for r in q.target_boxes],
                    "clicked_points": [pt.model_dump() for q in questions for pt in q.clicked_points],
                    "origin": region.model_dump(),
                },
            )
            self.emit_event(
                "result",
                {
                    "questions": [q.model_dump(mode="json") for q in questions],
                    "raw_ocr": ocr_res.full_text if ocr_res else local_ocr.full_text,
                    "elapsed_ms": elapsed_ms,
                },
            )
            self._record_history(
                profile,
                settings,
                ocr_res or local_ocr,
                questions,
                elapsed_ms,
                img,
                origin_rect=region,
                precomputed_thumb_b64=preview_b64,
                async_write=True,
            )
            self._emit_log(f"弹窗答题完成 -> [{ans_str}]，进入弹窗消失冷却监测...", level="success")
            self._broadcast_state()

            # Cooldown: wait for popup to disappear (ignore background video SSIM changes; verify via OCR!)
            self._set_status(EngineStatus.WATCHING, "等待答题弹窗关闭后恢复监控...")
            if not self._sleep_interruptible(profile.popup_cooldown_sec):
                break
            cooldown_checks = 0
            popup_cleared = False
            while cooldown_checks < 6 and not self._stop_event.is_set():
                probe_img = capture_region(region)
                probe_ocr = self.ocr_manager.get_paddle(settings).recognize(
                    probe_img, need_location=False
                )
                still_there, _ = is_popup_question_detected(
                    probe_ocr.full_text, profile.popup_keywords, profile.popup_min_options
                )
                if not still_there:
                    last_popup_ocr_fp = ""
                    last_popup_fp = ""
                    last_popup_opt_fp = ""
                    same_popup_solve_count = 0
                    popup_cleared = True
                    break
                cooldown_checks += 1
                if not self._sleep_interruptible(profile.watch_interval):
                    break

            if not popup_cleared and not self._stop_event.is_set() and same_popup_solve_count >= 2:
                raise RuntimeError(
                    "网课弹窗同一题目连续解答 2 次后仍未关闭，已强制报错并停止监控（防止重复消耗 Token）"
                )

    def _run_exam_scroll_mode(self) -> None:
        self._set_status(EngineStatus.RUNNING, "试卷整页滚轮模式运行中...")
        self._emit_log("已启动【试卷整页滚轮模式】：支持同屏多题混合识别、指纹去重与自动翻页")

        bottom_hits = 0

        while not self._stop_event.is_set():
            if not self._wait_if_paused():
                break

            profile = self.store.get_active_profile()
            settings = self.store.get_settings()
            region = profile.question_region
            if not region or not region.is_valid:
                raise ValueError("试卷识别区域坐标无效")

            scroll_region = profile.scroll_region if (profile.scroll_region and profile.scroll_region.is_valid) else region

            self.metrics.rounds += 1
            t0 = time.perf_counter()
            self._set_status(
                EngineStatus.RUNNING,
                f"第 {self.metrics.rounds} 屏：正在整页识别题目与坐标...",
            )

            if not self._clear_pulse_if_enabled(settings, 0.08):
                break
            before_img = capture_region(region)
            preview_b64 = image_to_base64(before_img, fmt="JPEG", max_width=960, quality=80)
            ocr_res, questions, _ = self.solve_capture(
                before_img,
                region,
                profile,
                settings,
                exam_mode=True,
                include_reasoning=settings.auto_include_reasoning,
            )

            # Filter out truncated bottom questions & already-answered duplicate stems
            actionable: List[SolvedQuestion] = []
            for q in questions:
                if not q.is_complete:
                    q.skipped_reason = "底部截断不完整，延后至下一屏作答"
                    self.metrics.skipped_questions += 1
                    continue
                if is_stem_already_answered(
                    q.stem,
                    self._answered_fingerprints,
                    profile.exam_similarity_threshold,
                    options=q.options,
                    answered_options_fingerprints=self._answered_option_fingerprints,
                ):
                    q.skipped_reason = "上一屏已作答（指纹去重跳过）"
                    self.metrics.skipped_questions += 1
                    continue
                actionable.append(q)

            clicked_count = self._click_questions(
                actionable,
                profile,
                settings,
                exam_mode=True,
                region=region,
                ref_img=before_img,
            )
            for q in actionable:
                if q.clicked:
                    fp = normalize_stem_fingerprint(q.stem)
                    if fp:
                        self._answered_fingerprints.append(fp)
                        self._answered_option_fingerprints.append(
                            normalize_options_fingerprint(q.options)
                        )

            elapsed_ms = int((time.perf_counter() - t0) * 1000)
            self.metrics.last_elapsed_ms = elapsed_ms
            ans_parts = [f"Q{q.question_index}:{','.join(q.answers)}" for q in actionable if q.clicked]
            self.last_answers_summary = " | ".join(ans_parts) if ans_parts else "本屏无新题"

            self.emit_event(
                "preview",
                {
                    "image_b64": preview_b64,
                    "ocr_blocks": [b.model_dump() for b in (ocr_res.blocks if ocr_res else [])],
                    "target_boxes": [r.model_dump() for q in actionable for r in q.target_boxes],
                    "clicked_points": [pt.model_dump() for q in actionable for pt in q.clicked_points],
                    "origin": region.model_dump(),
                },
            )
            self.emit_event(
                "result",
                {
                    "questions": [q.model_dump(mode="json") for q in questions],
                    "raw_ocr": ocr_res.full_text if ocr_res else "",
                    "elapsed_ms": elapsed_ms,
                },
            )
            self._record_history(
                profile,
                settings,
                ocr_res,
                questions,
                elapsed_ms,
                before_img,
                origin_rect=region,
                precomputed_thumb_b64=preview_b64,
                async_write=True,
            )
            self._emit_log(
                f"第 {self.metrics.rounds} 屏完成：识别 {len(questions)} 题，新答 {clicked_count} 题（耗时 {elapsed_ms}ms）",
                level="success",
            )
            self._broadcast_state()

            # Scroll down smoothly to next page (capture fresh pre-scroll baseline in case clicks shifted page)
            if not self._clear_pulse_if_enabled(settings, 0.06):
                break
            pre_scroll_img = capture_region(region)
            self._set_status(EngineStatus.RUNNING, "正在自动向下滚动翻页...")
            self.mouse.scroll_down_in_region(scroll_region, profile.scroll_clicks, settings)
            self.metrics.pages_scrolled += 1
            if not self._sleep_interruptible(profile.scroll_wait_sec):
                break

            if not self._clear_pulse_if_enabled(settings, 0.08):
                break
            after_img = capture_region(region)
            ssim = compute_image_similarity(pre_scroll_img, after_img)
            if ssim >= profile.exam_bottom_ssim_threshold and clicked_count == 0:
                bottom_hits += 1
                self._emit_log(
                    f"滚轮后画面相似度 {ssim:.3f}（触底检测 {bottom_hits}/{profile.exam_bottom_stop_count}）",
                    level="warning",
                )
            elif ssim >= profile.exam_bottom_ssim_threshold:
                # Reached bottom right after finishing the last visible questions: do one more verification pass
                bottom_hits += 1
                self._emit_log(
                    f"画面已接近底部（相似度 {ssim:.3f}，校验 {bottom_hits}/{profile.exam_bottom_stop_count}）"
                )
            else:
                bottom_hits = 0

            if bottom_hits >= profile.exam_bottom_stop_count:
                msg = f"试卷已滚动到底部，共自动作答 {self.metrics.answered_questions} 题！请人工复核后提交试卷。"
                self._emit_log(msg, level="success")
                self.emit_event("toast", {"type": "success", "message": msg})
                self.emit_event("sound", {"kind": "success"})
                break
