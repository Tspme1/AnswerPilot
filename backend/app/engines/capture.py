"""High-speed DPI-aware screen capture and image similarity utilities."""

from __future__ import annotations

import base64
import io
from typing import Optional

import cv2
import mss
import numpy as np
from PIL import Image

from app.models.schemas import Rect


def enable_windows_dpi_awareness() -> None:
    """Enable Per-Monitor V2 DPI awareness on Windows so physical pixels stay exact."""
    try:
        import ctypes

        # DPI_AWARENESS_CONTEXT_PER_MONITOR_AWARE_V2 = -4
        ctypes.windll.user32.SetProcessDpiAwarenessContext(ctypes.c_void_p(-4))
    except Exception:
        try:
            import ctypes

            ctypes.windll.shcore.SetProcessDpiAwareness(2)
        except Exception:
            pass


def capture_region(rect: Rect) -> Image.Image:
    """Capture a screen rectangle (physical pixel coordinates) using mss."""
    if not rect.is_valid:
        raise ValueError(f"无效的截图区域坐标: {rect}")

    monitor = {
        "left": int(rect.x1),
        "top": int(rect.y1),
        "width": int(rect.width),
        "height": int(rect.height),
    }
    with mss.mss() as sct:
        raw = sct.grab(monitor)
        return Image.frombytes("RGB", raw.size, raw.bgra, "raw", "BGRX")


def capture_full_desktop() -> tuple[Image.Image, dict]:
    """Capture the virtual desktop bounding box across all monitors."""
    with mss.mss() as sct:
        mon = sct.monitors[0]
        raw = sct.grab(mon)
        img = Image.frombytes("RGB", raw.size, raw.bgra, "raw", "BGRX")
        return img, {
            "left": mon["left"],
            "top": mon["top"],
            "width": mon["width"],
            "height": mon["height"],
        }


def image_to_base64(
    image: Image.Image,
    fmt: str = "PNG",
    max_width: Optional[int] = None,
    quality: int = 88,
) -> str:
    """Encode a PIL Image into base64 string, optionally downscaling for preview/VLM."""
    img = image
    if max_width and img.width > max_width:
        ratio = max_width / float(img.width)
        new_size = (max_width, max(1, int(img.height * ratio)))
        img = img.resize(new_size, Image.Resampling.LANCZOS)

    buf = io.BytesIO()
    if fmt.upper() in ("JPEG", "JPG"):
        if img.mode != "RGB":
            img = img.convert("RGB")
        img.save(buf, format="JPEG", quality=quality, optimize=True)
    else:
        img.save(buf, format="PNG")
    return base64.b64encode(buf.getvalue()).decode("utf-8")


def pil_to_bgr(image: Image.Image) -> np.ndarray:
    """Convert PIL RGB Image to OpenCV BGR ndarray."""
    rgb = np.array(image.convert("RGB"))
    return cv2.cvtColor(rgb, cv2.COLOR_RGB2BGR)


def compute_image_similarity(img_a: Image.Image, img_b: Image.Image) -> float:
    """
    Compute structural similarity proxy in [0.0, 1.0] between two screenshots.
    Uses fast normalized SSIM approximation over downscaled grayscale images.
    """
    if img_a is None or img_b is None:
        return 0.0

    g1 = cv2.cvtColor(pil_to_bgr(img_a), cv2.COLOR_BGR2GRAY)
    g2 = cv2.cvtColor(pil_to_bgr(img_b), cv2.COLOR_BGR2GRAY)

    # Normalize dimensions
    target_w = min(360, g1.shape[1], g2.shape[1])
    target_h = min(360, g1.shape[0], g2.shape[0])
    if target_w < 8 or target_h < 8:
        return 0.0

    g1 = cv2.resize(g1, (target_w, target_h), interpolation=cv2.INTER_AREA).astype(np.float64)
    g2 = cv2.resize(g2, (target_w, target_h), interpolation=cv2.INTER_AREA).astype(np.float64)

    c1 = (0.01 * 255) ** 2
    c2 = (0.03 * 255) ** 2

    mu1 = cv2.GaussianBlur(g1, (7, 7), 1.5)
    mu2 = cv2.GaussianBlur(g2, (7, 7), 1.5)
    mu1_sq = mu1 * mu1
    mu2_sq = mu2 * mu2
    mu1_mu2 = mu1 * mu2

    sigma1_sq = cv2.GaussianBlur(g1 * g1, (7, 7), 1.5) - mu1_sq
    sigma2_sq = cv2.GaussianBlur(g2 * g2, (7, 7), 1.5) - mu2_sq
    sigma12 = cv2.GaussianBlur(g1 * g2, (7, 7), 1.5) - mu1_mu2

    numerator = (2 * mu1_mu2 + c1) * (2 * sigma12 + c2)
    denominator = (mu1_sq + mu2_sq + c1) * (sigma1_sq + sigma2_sq + c2)
    ssim_map = numerator / np.maximum(denominator, 1e-8)
    score = float(np.mean(ssim_map))
    return max(0.0, min(1.0, score))
