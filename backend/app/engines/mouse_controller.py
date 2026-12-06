"""Humanized (Bezier + Gaussian random) & Fast Teleport mouse/wheel controller."""

from __future__ import annotations

import math
import random
import threading
import time
from typing import Callable, List, Optional, Tuple

import pyautogui

from app.models.schemas import AppSettings, ClickMotionMode, Rect

# Disable pyautogui's default 0.1s pause so we control exact micro-timing ourselves
pyautogui.PAUSE = 0.0
pyautogui.FAILSAFE = True


def sample_gaussian_point(rect: Rect, safe_margin_ratio: float = 0.65) -> Tuple[int, int]:
    """
    Sample a natural random point inside `rect` using a clamped Gaussian distribution
    centered inside `safe_margin_ratio` of width/height so edges are never accidentally clipped.
    """
    ratio = max(0.2, min(0.95, safe_margin_ratio))
    cx = (rect.x1 + rect.x2) / 2.0
    cy = (rect.y1 + rect.y2) / 2.0
    half_w = max(1.0, (rect.width * ratio) / 2.0)
    half_h = max(1.0, (rect.height * ratio) / 2.0)

    # Standard deviation at 45% of allowed half-span gives organic center clustering
    rx = random.gauss(cx, half_w * 0.45)
    ry = random.gauss(cy, half_h * 0.45)

    clamped_x = int(round(max(rect.x1 + 1, min(rect.x2 - 1, max(cx - half_w, min(cx + half_w, rx))))))
    clamped_y = int(round(max(rect.y1 + 1, min(rect.y2 - 1, max(cy - half_h, min(cy + half_h, ry))))))
    return clamped_x, clamped_y


def generate_bezier_path(
    start: Tuple[int, int],
    end: Tuple[int, int],
    steps: int = 24,
) -> List[Tuple[int, int]]:
    """Generate a smooth cubic Bezier curve with subtle organic arc perturbation."""
    x0, y0 = float(start[0]), float(start[1])
    x3, y3 = float(end[0]), float(end[1])
    dist = math.hypot(x3 - x0, y3 - y0)

    if dist < 4.0 or steps <= 2:
        return [(int(round(x3)), int(round(y3)))]

    # Perpendicular vector for organic bow/curve
    dx, dy = x3 - x0, y3 - y0
    nx, ny = -dy / dist, dx / dist
    curve_amp = min(85.0, max(10.0, dist * random.uniform(0.06, 0.18))) * random.choice([-1.0, 1.0])

    c1x = x0 + dx * random.uniform(0.22, 0.38) + nx * curve_amp * random.uniform(0.5, 1.1)
    c1y = y0 + dy * random.uniform(0.22, 0.38) + ny * curve_amp * random.uniform(0.5, 1.1)
    c2x = x0 + dx * random.uniform(0.62, 0.80) + nx * curve_amp * random.uniform(0.2, 0.8)
    c2y = y0 + dy * random.uniform(0.62, 0.80) + ny * curve_amp * random.uniform(0.2, 0.8)

    pts: List[Tuple[int, int]] = []
    for i in range(1, steps + 1):
        # Smoothstep ease-in-out timing parameter
        u = i / float(steps)
        t = u * u * (3.0 - 2.0 * u)
        omt = 1.0 - t
        px = (omt**3) * x0 + 3 * (omt**2) * t * c1x + 3 * omt * (t**2) * c2x + (t**3) * x3
        py = (omt**3) * y0 + 3 * (omt**2) * t * c1y + 3 * omt * (t**2) * c2y + (t**3) * y3
        pts.append((int(round(px)), int(round(py))))

    pts[-1] = (int(round(x3)), int(round(y3)))
    return pts


def _get_virtual_screen_bounds() -> Tuple[int, int, int, int]:
    """Return full virtual desktop (left, top, width, height) in physical pixels across all monitors."""
    try:
        import ctypes

        user32 = ctypes.windll.user32
        vx = int(user32.GetSystemMetrics(76))   # SM_XVIRTUALSCREEN
        vy = int(user32.GetSystemMetrics(77))   # SM_YVIRTUALSCREEN
        vw = int(user32.GetSystemMetrics(78))   # SM_CXVIRTUALSCREEN
        vh = int(user32.GetSystemMetrics(79))   # SM_CYVIRTUALSCREEN
        if vw > 0 and vh > 0:
            return vx, vy, vw, vh
    except Exception:
        pass
    screen_w, screen_h = pyautogui.size()
    return 0, 0, int(screen_w), int(screen_h)


class MouseController:
    """Executes humanized or fast-teleport clicks and smooth wheel scrolling with failsafe."""

    def __init__(
        self,
        on_click_visual: Optional[Callable[[int, int, Rect, str], None]] = None,
        abort_event: Optional[threading.Event] = None,
    ):
        self.on_click_visual = on_click_visual
        self.abort_event = abort_event or threading.Event()

    def _check_failsafe(self) -> None:
        if self.abort_event.is_set():
            raise InterruptedError("收到急停指令，已中断鼠标操作")
        cx, cy = pyautogui.position()
        # Only trigger corner failsafe at primary monitor top-left [0..2, 0..2];
        # negative coords belong to left/above secondary monitors and must NOT falsely trigger failsafe!
        if 0 <= cx <= 2 and 0 <= cy <= 2:
            self.abort_event.set()
            raise InterruptedError("鼠标移至屏幕左上角安全急停区，已中止操作")

    def click_rect(
        self,
        rect: Rect,
        settings: AppSettings,
        label: str = "",
        dry_run: bool = False,
    ) -> Tuple[int, int]:
        """Click a random safe point inside `rect` using configured motion mode."""
        self._check_failsafe()
        tx, ty = sample_gaussian_point(rect, settings.mouse_safe_margin_ratio)

        if self.on_click_visual:
            try:
                self.on_click_visual(tx, ty, rect, label)
            except Exception:
                pass

        if dry_run:
            return tx, ty

        if settings.click_motion_mode == ClickMotionMode.FAST_TELEPORT:
            pyautogui.moveTo(tx, ty)
            time.sleep(0.015)
            self._check_failsafe()
            pyautogui.mouseDown(button="left")
            time.sleep(0.018)
            pyautogui.mouseUp(button="left")
            return tx, ty

        # Humanized Bezier trajectory
        cur_x, cur_y = pyautogui.position()
        dist = math.hypot(tx - cur_x, ty - cur_y)
        dur_min = min(settings.mouse_duration_min, settings.mouse_duration_max)
        dur_max = max(settings.mouse_duration_min, settings.mouse_duration_max)
        duration = random.uniform(dur_min, dur_max)
        steps = max(10, min(42, int(dist / 22.0) + 12))
        path = generate_bezier_path((int(cur_x), int(cur_y)), (tx, ty), steps=steps)
        step_sleep = duration / max(1, len(path))

        for px, py in path:
            self._check_failsafe()
            pyautogui.moveTo(px, py)
            time.sleep(step_sleep * random.uniform(0.75, 1.25))

        # Natural micro hover + press duration
        time.sleep(random.uniform(0.025, 0.075))
        self._check_failsafe()
        pyautogui.mouseDown(button="left")
        time.sleep(random.uniform(0.045, 0.105))
        pyautogui.mouseUp(button="left")

        return tx, ty

    def move_away_from_region(self, region: Rect, settings: AppSettings) -> None:
        """Optionally nudge cursor slightly outside the capture region so hover states don't obscure text."""
        if not settings.mouse_move_away_after_click:
            return
        time.sleep(0.04 if settings.click_motion_mode == ClickMotionMode.FAST_TELEPORT else 0.12)
        self._check_failsafe()
        vx, vy, vw, vh = _get_virtual_screen_bounds()
        max_x = vx + vw - 20
        min_x = vx + 20
        min_y = vy + 30
        max_y = vy + vh - 30
        # Pick a clean parking spot just outside the right or left margin within the full virtual desktop
        park_x = min(max_x, region.x2 + random.randint(18, 45))
        if park_x >= vx + vw - 25:
            park_x = max(min_x, region.x1 - random.randint(18, 45))
        park_y = max(min_y, min(max_y, region.y1 + random.randint(20, max(25, min(140, region.height)))))

        if settings.click_motion_mode == ClickMotionMode.FAST_TELEPORT:
            pyautogui.moveTo(park_x, park_y)
            return

        cur_x, cur_y = pyautogui.position()
        path = generate_bezier_path((int(cur_x), int(cur_y)), (park_x, park_y), steps=12)
        for px, py in path:
            self._check_failsafe()
            pyautogui.moveTo(px, py)
            time.sleep(0.012)

    def scroll_down_in_region(
        self,
        region: Rect,
        clicks: int,
        settings: AppSettings,
    ) -> None:
        """Scroll downward smoothly inside the given exam/scroll region."""
        self._check_failsafe()
        tx, ty = sample_gaussian_point(region, safe_margin_ratio=0.45)

        if settings.click_motion_mode == ClickMotionMode.FAST_TELEPORT:
            pyautogui.moveTo(tx, ty)
            pyautogui.scroll(-abs(clicks) * 120)
            return

        cur_x, cur_y = pyautogui.position()
        path = generate_bezier_path((int(cur_x), int(cur_y)), (tx, ty), steps=14)
        for px, py in path:
            self._check_failsafe()
            pyautogui.moveTo(px, py)
            time.sleep(0.012)

        total_notches = max(1, abs(int(clicks)))
        for _ in range(total_notches):
            self._check_failsafe()
            pyautogui.scroll(-120)
            time.sleep(random.uniform(0.04, 0.09))
