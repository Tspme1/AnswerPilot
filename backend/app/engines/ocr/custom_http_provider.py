"""Generic Custom HTTP REST OCR adapter for third-party or self-hosted OCR services."""

from __future__ import annotations

import time
from typing import Any, Dict, List, Optional, Tuple

import requests
from PIL import Image

from app.engines.capture import image_to_base64
from app.engines.ocr.base import BaseOCRProvider, attach_screen_coords, sort_blocks_reading_order
from app.models.schemas import OCRBlock, OCRResult, Rect


def extract_json_path(data: Any, path: str) -> Any:
    """Resolve simple dot-separated JSON paths (e.g. 'data.blocks' or 'result.text')."""
    if not path:
        return None
    cur = data
    for key in path.split("."):
        key = key.strip()
        if not key:
            continue
        if isinstance(cur, dict) and key in cur:
            cur = cur[key]
        elif isinstance(cur, list) and key.isdigit():
            idx = int(key)
            cur = cur[idx] if 0 <= idx < len(cur) else None
        else:
            return None
    return cur


class CustomHTTPOCRProvider(BaseOCRProvider):
    """Flexible REST adapter allowing users to hook up any custom OCR HTTP service."""

    name = "custom_http_ocr"

    def __init__(
        self,
        url: str,
        method: str = "POST",
        headers: Optional[Dict[str, str]] = None,
        image_field: str = "image",
        text_path: str = "data.text",
        blocks_path: str = "data.blocks",
        timeout: int = 25,
    ):
        self.url = url.strip()
        self.method = (method or "POST").upper()
        self.headers = headers or {}
        self.image_field = image_field or "image"
        self.text_path = text_path or "data.text"
        self.blocks_path = blocks_path or "data.blocks"
        self.timeout = timeout

    def recognize(
        self,
        image: Image.Image,
        need_location: bool = True,
        origin_rect: Optional[Rect] = None,
    ) -> OCRResult:
        if not self.url:
            raise ValueError("未配置自定义 OCR 接口 URL")

        t0 = time.perf_counter()
        img_b64 = image_to_base64(image, fmt="PNG")
        body = {self.image_field: img_b64, "need_location": need_location}
        headers = {"Content-Type": "application/json", **self.headers}

        resp = requests.request(
            self.method,
            self.url,
            json=body,
            headers=headers,
            timeout=self.timeout,
        )
        resp.raise_for_status()
        payload = resp.json()

        blocks: List[OCRBlock] = []
        has_loc = False

        raw_blocks = extract_json_path(payload, self.blocks_path)
        if isinstance(raw_blocks, list):
            for idx, item in enumerate(raw_blocks):
                if not isinstance(item, dict):
                    continue
                text = str(item.get("text") or item.get("words") or "").strip()
                if not text:
                    continue
                bbox = item.get("bbox") or item.get("box")
                loc = item.get("location")
                if isinstance(bbox, list) and len(bbox) == 4:
                    has_loc = True
                    coords = [int(v) for v in bbox]
                    blocks.append(
                        OCRBlock(
                            id=idx,
                            text=text,
                            bbox=coords,
                            confidence=float(item.get("confidence", item.get("score", 0.95))),
                        )
                    )
                elif isinstance(loc, dict) and {"left", "top", "width", "height"} <= set(loc.keys()):
                    has_loc = True
                    x1, y1 = int(loc["left"]), int(loc["top"])
                    blocks.append(
                        OCRBlock(
                            id=idx,
                            text=text,
                            bbox=[x1, y1, x1 + int(loc["width"]), y1 + int(loc["height"])],
                            confidence=float(item.get("confidence", 0.95)),
                        )
                    )

        raw_text = extract_json_path(payload, self.text_path)
        if blocks and has_loc:
            blocks = sort_blocks_reading_order(blocks)
            blocks = attach_screen_coords(blocks, origin_rect)
            full_text = str(raw_text).strip() if isinstance(raw_text, str) and raw_text.strip() else "\n".join(b.text for b in blocks)
        else:
            if isinstance(raw_text, list):
                lines = [str(x).strip() for x in raw_text if str(x).strip()]
            elif isinstance(raw_text, str):
                lines = [ln.strip() for ln in raw_text.splitlines() if ln.strip()]
            else:
                lines = []
            full_text = "\n".join(lines)
            blocks = [
                OCRBlock(id=i, text=ln, bbox=[0, i * 24, image.width, (i + 1) * 24], confidence=0.9)
                for i, ln in enumerate(lines)
            ]

        elapsed_ms = int((time.perf_counter() - t0) * 1000)
        return OCRResult(
            provider="custom_http_ocr",
            full_text=full_text,
            blocks=blocks,
            has_location=has_loc,
            elapsed_ms=elapsed_ms,
        )

    def test_connection(self) -> Tuple[bool, str]:
        if not self.url:
            return False, "请先填写自定义 HTTP OCR 接口 URL"
        try:
            dummy = Image.new("RGB", (120, 40), color=(255, 255, 255))
            res = self.recognize(dummy, need_location=False)
            return True, f"自定义 OCR 连通成功 (耗时 {res.elapsed_ms}ms)"
        except Exception as exc:
            return False, f"自定义 OCR 测试失败: {exc}"
