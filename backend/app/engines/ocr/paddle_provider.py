"""Local PaddleOCR (v3.x / v2.x compatible) full-accuracy OCR provider with bundled offline weights."""

from __future__ import annotations

import gc
import os
import sys
import threading
import time
from pathlib import Path
from typing import Any, Callable, List, Optional, Tuple

import numpy as np
from PIL import Image

from app.engines.capture import pil_to_bgr
from app.engines.ocr.base import (
    BaseOCRProvider,
    attach_screen_coords,
    sort_blocks_reading_order,
)
from app.models.schemas import OCRBlock, OCRResult, Rect


def get_bundled_models_dir() -> Path:
    """Return `models/paddleocr` inside project or PyInstaller bundle for 100% offline loading."""
    meipass = getattr(sys, "_MEIPASS", None)
    if meipass:
        bundled = Path(meipass) / "models" / "paddleocr"
        if bundled.exists():
            return bundled
    return Path(__file__).resolve().parents[3] / "models" / "paddleocr"


def _find_bundled_model_pair(models_root: Path) -> tuple[Optional[Path], Optional[Path]]:
    """Locate bundled detection and recognition directories if pre-installed."""
    if not models_root.exists():
        return None, None
    det_dir: Optional[Path] = None
    rec_dir: Optional[Path] = None
    for child in sorted(models_root.iterdir()):
        if not child.is_dir():
            continue
        name = child.name.lower()
        if "_det" in name and det_dir is None:
            det_dir = child
        elif "_rec" in name and rec_dir is None:
            rec_dir = child
    return det_dir, rec_dir


class PaddleOCRProvider(BaseOCRProvider):
    """Singleton lazy-loaded PaddleOCR provider using bundled offline weights."""

    name = "paddle_ocr"

    def __init__(
        self,
        lang: str = "ch",
        use_gpu: bool = False,
        on_status: Optional[Callable[[bool, bool, str], None]] = None,
    ):
        self.lang = lang or "ch"
        self.use_gpu = use_gpu
        self.on_status = on_status
        self._engine: Any = None
        self._lock = threading.Lock()
        self.is_ready = False
        self.is_loading = False
        self.last_error: Optional[str] = None

    def _emit_status(self, ready: bool, loading: bool, msg: str) -> None:
        self.is_ready = ready
        self.is_loading = loading
        if self.on_status:
            try:
                self.on_status(ready, loading, msg)
            except Exception:
                pass

    def ensure_loaded(self) -> Any:
        if self._engine is not None:
            return self._engine
        with self._lock:
            if self._engine is not None:
                return self._engine
            self._emit_status(False, True, "正在加载本地预装 PaddleOCR 模型...")
            try:
                os.environ.setdefault("PADDLE_PDX_DISABLE_MODEL_SOURCE_CHECK", "True")
                import paddle  # type: ignore
                from paddleocr import PaddleOCR  # type: ignore

                major = 3
                try:
                    import paddleocr as _pocr

                    major = int(str(getattr(_pocr, "__version__", "3.0.0")).split(".")[0])
                except Exception:
                    major = 3

                # Gracefully fall back to CPU if CUDA build is not installed OR runtime driver is too old
                use_cuda = bool(self.use_gpu and paddle.is_compiled_with_cuda())

                def _create_engine(dev: str) -> Any:
                    if major >= 3:
                        init_kwargs: dict[str, Any] = {
                            "lang": self.lang,
                            "device": dev,
                            "enable_mkldnn": False,
                            "use_doc_orientation_classify": False,
                            "use_doc_unwarping": False,
                            "use_textline_orientation": False,
                        }
                        if self.lang == "ch":
                            det_dir, rec_dir = _find_bundled_model_pair(get_bundled_models_dir())
                            if det_dir and rec_dir:
                                init_kwargs["text_detection_model_name"] = det_dir.name
                                init_kwargs["text_detection_model_dir"] = str(det_dir)
                                init_kwargs["text_recognition_model_name"] = rec_dir.name
                                init_kwargs["text_recognition_model_dir"] = str(rec_dir)
                        return PaddleOCR(**init_kwargs)
                    return PaddleOCR(
                        lang=self.lang,
                        use_angle_cls=False,
                        use_gpu=(dev == "gpu"),
                        enable_mkldnn=False,
                        show_log=False,
                    )

                if use_cuda:
                    try:
                        self._engine = _create_engine("gpu")
                        device_label = "GPU"
                    except Exception as gpu_exc:
                        self._emit_status(
                            False,
                            True,
                            f"GPU 初始化失败（驱动版本偏低或无兼容显卡），已自动降级 CPU：{gpu_exc}",
                        )
                        self._engine = _create_engine("cpu")
                        device_label = "CPU (自动降级)"
                else:
                    self._engine = _create_engine("cpu")
                    device_label = "CPU"

                self.last_error = None
                self._emit_status(True, False, f"本地 PaddleOCR 引擎已就绪 ({device_label})")
                return self._engine
            except Exception as exc:
                self.last_error = str(exc)
                self._emit_status(False, False, f"PaddleOCR 加载失败: {exc}")
                raise

    @staticmethod
    def _poly_to_bbox(poly: Any) -> Optional[List[int]]:
        try:
            arr = np.array(poly, dtype=np.float32).reshape(-1, 2)
            x1 = int(np.floor(np.min(arr[:, 0])))
            y1 = int(np.floor(np.min(arr[:, 1])))
            x2 = int(np.ceil(np.max(arr[:, 0])))
            y2 = int(np.ceil(np.max(arr[:, 1])))
            if x2 > x1 and y2 > y1:
                return [x1, y1, x2, y2]
        except Exception:
            pass
        return None

    def _parse_raw_output(self, raw_output: Any) -> List[OCRBlock]:
        blocks: List[OCRBlock] = []
        if not raw_output:
            return blocks

        first = raw_output[0] if isinstance(raw_output, list) else raw_output
        rec_texts = None
        rec_scores = None
        polys = None

        if isinstance(first, dict):
            rec_texts = first.get("rec_texts")
            rec_scores = first.get("rec_scores")
            polys = first.get("rec_polys") if first.get("rec_polys") is not None else first.get("dt_polys")
        elif hasattr(first, "get"):
            try:
                rec_texts = first.get("rec_texts")
                rec_scores = first.get("rec_scores")
                polys = first.get("rec_polys") if first.get("rec_polys") is not None else first.get("dt_polys")
            except Exception:
                pass

        if rec_texts is not None and polys is not None:
            for idx, (text, poly) in enumerate(zip(rec_texts, polys)):
                cleaned = str(text).strip()
                if not cleaned:
                    continue
                bbox = self._poly_to_bbox(poly)
                if not bbox:
                    continue
                conf = float(rec_scores[idx]) if rec_scores is not None and idx < len(rec_scores) else 0.95
                blocks.append(OCRBlock(id=idx, text=cleaned, bbox=bbox, confidence=conf))
            return blocks

        lines = first if isinstance(first, list) else raw_output
        if isinstance(lines, list):
            for idx, item in enumerate(lines):
                if not isinstance(item, (list, tuple)) or len(item) < 2:
                    continue
                poly = item[0]
                text_info = item[1]
                if isinstance(text_info, (list, tuple)) and len(text_info) >= 1:
                    cleaned = str(text_info[0]).strip()
                    conf = float(text_info[1]) if len(text_info) >= 2 else 0.95
                else:
                    cleaned = str(text_info).strip()
                    conf = 0.95
                if not cleaned:
                    continue
                bbox = self._poly_to_bbox(poly)
                if bbox:
                    blocks.append(OCRBlock(id=idx, text=cleaned, bbox=bbox, confidence=conf))

        return blocks

    def recognize(
        self,
        image: Image.Image,
        need_location: bool = True,
        origin_rect: Optional[Rect] = None,
    ) -> OCRResult:
        t0 = time.perf_counter()
        engine = self.ensure_loaded()
        bgr = pil_to_bgr(image)

        with self._lock:
            if hasattr(engine, "predict"):
                raw = engine.predict(bgr)
            else:
                raw = engine.ocr(bgr, cls=False)

        blocks = self._parse_raw_output(raw)
        blocks = sort_blocks_reading_order(blocks)
        blocks = attach_screen_coords(blocks, origin_rect)
        full_text = "\n".join(b.text for b in blocks)
        elapsed_ms = int((time.perf_counter() - t0) * 1000)

        return OCRResult(
            provider="paddle_ocr",
            full_text=full_text,
            blocks=blocks,
            has_location=bool(blocks),
            elapsed_ms=elapsed_ms,
        )

    def unload(self) -> Tuple[bool, str]:
        with self._lock:
            if self._engine is None:
                self._emit_status(False, False, "本地 PaddleOCR 当前未加载")
                return True, "本地 PaddleOCR 当前未加载"
            self._engine = None
            gc.collect()
            self._emit_status(False, False, "已卸载本地 PaddleOCR 并释放内存")
            return True, "已卸载本地 PaddleOCR 并释放内存"

    def test_connection(self) -> Tuple[bool, str]:
        try:
            self.ensure_loaded()
            det_dir, rec_dir = _find_bundled_model_pair(get_bundled_models_dir())
            bundled_tag = f"（已预装离线权重：{det_dir.name} + {rec_dir.name}）" if (det_dir and rec_dir) else ""
            return True, f"本地 PaddleOCR 引擎就绪{bundled_tag}"
        except Exception as exc:
            return False, f"PaddleOCR 初始化失败: {exc}"
