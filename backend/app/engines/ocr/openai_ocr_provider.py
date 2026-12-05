"""OpenAI-compatible Vision/OCR endpoint adapter (DeepSeek-OCR, SiliconFlow, Qwen-VL, etc.)."""

from __future__ import annotations

import json
import re
import time
from typing import List, Optional, Tuple

import requests
from PIL import Image

from app.engines.capture import image_to_base64
from app.engines.ocr.base import BaseOCRProvider, attach_screen_coords, sort_blocks_reading_order
from app.models.schemas import OCRBlock, OCRResult, Rect


class OpenAICompatibleOCRProvider(BaseOCRProvider):
    """Generic OpenAI-compatible Vision OCR adapter."""

    name = "openai_compatible_ocr"

    def __init__(self, api_key: str, api_url: str, model: str, timeout: int = 40):
        self.api_key = api_key.strip()
        self.api_url = api_url.strip()
        self.model = model.strip()
        self.timeout = timeout

    def recognize(
        self,
        image: Image.Image,
        need_location: bool = True,
        origin_rect: Optional[Rect] = None,
    ) -> OCRResult:
        if not self.api_key or not self.api_url:
            raise ValueError("未配置 OpenAI 兼容 OCR 的 API Key 或 URL")

        t0 = time.perf_counter()
        img_b64 = image_to_base64(image, fmt="PNG", max_width=1600)
        w, h = image.width, image.height

        if need_location:
            prompt = (
                "请对图片进行高精度 OCR 文字识别，并按阅读顺序返回纯 JSON 数组，每个元素格式为："
                '{"text": "识别行文本", "box": [x1, y1, x2, y2]}，'
                "其中 box 为 0 到 1000 的归一化坐标（左上角 [0,0]，右下角 [1000,1000]）。"
                "只输出 JSON，不要包含额外解释。"
            )
        else:
            prompt = "请完整、准确地识别图片中的所有题目与选项文字，按原有换行输出纯文本，不要添加任何解释。"

        payload = {
            "model": self.model,
            "temperature": 0.0,
            "messages": [
                {
                    "role": "user",
                    "content": [
                        {"type": "text", "text": prompt},
                        {"type": "image_url", "image_url": {"url": f"data:image/png;base64,{img_b64}"}},
                    ],
                }
            ],
        }
        headers = {
            "Authorization": f"Bearer {self.api_key}",
            "Content-Type": "application/json",
        }
        resp = requests.post(self.api_url, json=payload, headers=headers, timeout=self.timeout)
        resp.raise_for_status()
        content = resp.json()["choices"][0]["message"]["content"].strip()

        blocks: List[OCRBlock] = []
        has_loc = False
        if need_location:
            cleaned = re.sub(r"^```(?:json)?\s*|\s*```$", "", content, flags=re.MULTILINE).strip()
            try:
                arr = json.loads(cleaned)
                if isinstance(arr, list):
                    for idx, item in enumerate(arr):
                        text = str(item.get("text", "")).strip()
                        box = item.get("box")
                        if not text:
                            continue
                        if isinstance(box, list) and len(box) == 4:
                            has_loc = True
                            x1 = int(round(float(box[0]) / 1000.0 * w))
                            y1 = int(round(float(box[1]) / 1000.0 * h))
                            x2 = int(round(float(box[2]) / 1000.0 * w))
                            y2 = int(round(float(box[3]) / 1000.0 * h))
                            blocks.append(OCRBlock(id=idx, text=text, bbox=[x1, y1, x2, y2], confidence=0.95))
            except Exception:
                pass

        if blocks and has_loc:
            blocks = sort_blocks_reading_order(blocks)
            blocks = attach_screen_coords(blocks, origin_rect)
            full_text = "\n".join(b.text for b in blocks)
        else:
            lines = [ln.strip() for ln in content.splitlines() if ln.strip()]
            full_text = "\n".join(lines)
            blocks = [
                OCRBlock(id=i, text=ln, bbox=[0, i * 24, w, (i + 1) * 24], confidence=0.9)
                for i, ln in enumerate(lines)
            ]

        elapsed_ms = int((time.perf_counter() - t0) * 1000)
        return OCRResult(
            provider="openai_compatible_ocr",
            full_text=full_text,
            blocks=blocks,
            has_location=has_loc,
            elapsed_ms=elapsed_ms,
        )

    def test_connection(self) -> Tuple[bool, str]:
        if not self.api_key or not self.api_url:
            return False, "请先填写 OpenAI 兼容 OCR 的 API Key 与 URL"
        try:
            resp = requests.post(
                self.api_url,
                json={
                    "model": self.model,
                    "max_tokens": 8,
                    "messages": [{"role": "user", "content": "ping"}],
                },
                headers={"Authorization": f"Bearer {self.api_key}", "Content-Type": "application/json"},
                timeout=12,
            )
            if resp.status_code == 200:
                return True, f"OpenAI 兼容 OCR 端点 ({self.model}) 连通成功"
            return False, f"HTTP {resp.status_code}: {resp.text[:160]}"
        except Exception as exc:
            return False, f"连接异常: {exc}"
