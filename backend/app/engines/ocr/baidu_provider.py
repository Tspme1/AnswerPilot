"""Baidu Cloud OCR provider supporting both basic and with-location endpoints."""

from __future__ import annotations

import time
from typing import Dict, List, Optional, Tuple

import requests
from PIL import Image

from app.engines.capture import image_to_base64
from app.engines.ocr.base import (
    BaseOCRProvider,
    attach_screen_coords,
    sort_blocks_reading_order,
)
from app.models.schemas import OCRBlock, OCRResult, Rect

_TOKEN_CACHE: Dict[str, object] = {
    "token": None,
    "expires_at": 0.0,
    "keys": ("", ""),
}
_SESSION = requests.Session()


def get_baidu_access_token(api_key: str, secret_key: str, timeout: int = 12) -> str:
    if not api_key or not secret_key:
        raise ValueError("未配置百度 OCR API Key 或 Secret Key")

    now = time.time()
    if (
        _TOKEN_CACHE["token"]
        and float(_TOKEN_CACHE["expires_at"]) > now + 60
        and _TOKEN_CACHE["keys"] == (api_key, secret_key)
    ):
        return str(_TOKEN_CACHE["token"])

    url = (
        "https://aip.baidubce.com/oauth/2.0/token"
        f"?grant_type=client_credentials&client_id={api_key}&client_secret={secret_key}"
    )
    resp = _SESSION.get(url, timeout=timeout)
    resp.raise_for_status()
    data = resp.json()
    token = data.get("access_token")
    if not token:
        raise RuntimeError(f"获取百度 Access Token 失败: {data}")

    _TOKEN_CACHE["token"] = token
    _TOKEN_CACHE["expires_at"] = now + int(data.get("expires_in", 2592000))
    _TOKEN_CACHE["keys"] = (api_key, secret_key)
    return str(token)


class BaiduOCRProvider(BaseOCRProvider):
    """Baidu Cloud OCR (`accurate_basic` for low cost, `accurate` for bounding boxes)."""

    name = "baidu_ocr"

    def __init__(self, api_key: str, secret_key: str, timeout: int = 25):
        self.api_key = api_key.strip()
        self.secret_key = secret_key.strip()
        self.timeout = timeout

    def recognize(
        self,
        image: Image.Image,
        need_location: bool = True,
        origin_rect: Optional[Rect] = None,
    ) -> OCRResult:
        t0 = time.perf_counter()
        token = get_baidu_access_token(self.api_key, self.secret_key)
        img_b64 = image_to_base64(image, fmt="JPEG", quality=88)

        endpoint = (
            "https://aip.baidubce.com/rest/2.0/ocr/v1/accurate"
            if need_location
            else "https://aip.baidubce.com/rest/2.0/ocr/v1/accurate_basic"
        )
        resp = _SESSION.post(
            endpoint,
            params={"access_token": token},
            data={"image": img_b64},
            headers={"Content-Type": "application/x-www-form-urlencoded"},
            timeout=self.timeout,
        )
        resp.raise_for_status()
        payload = resp.json()

        if "error_msg" in payload:
            raise RuntimeError(f"百度 OCR 返回错误: {payload.get('error_msg')} (code={payload.get('error_code')})")

        words_result = payload.get("words_result")
        if not isinstance(words_result, list):
            raise RuntimeError(f"百度 OCR 返回格式异常: {payload}")

        blocks: List[OCRBlock] = []
        lines: List[str] = []
        has_loc = False

        for idx, item in enumerate(words_result):
            text = str(item.get("words", "")).strip()
            if not text:
                continue
            lines.append(text)
            loc = item.get("location")
            if isinstance(loc, dict) and {"left", "top", "width", "height"} <= set(loc.keys()):
                has_loc = True
                x1 = int(loc["left"])
                y1 = int(loc["top"])
                x2 = x1 + int(loc["width"])
                y2 = y1 + int(loc["height"])
                blocks.append(OCRBlock(id=idx, text=text, bbox=[x1, y1, x2, y2], confidence=0.98))
            else:
                blocks.append(OCRBlock(id=idx, text=text, bbox=[0, idx * 24, image.width, (idx + 1) * 24], confidence=0.98))

        if has_loc:
            blocks = sort_blocks_reading_order(blocks)
            blocks = attach_screen_coords(blocks, origin_rect)
            full_text = "\n".join(b.text for b in blocks)
        else:
            full_text = "\n".join(lines)

        elapsed_ms = int((time.perf_counter() - t0) * 1000)
        return OCRResult(
            provider="baidu_accurate" if need_location else "baidu_accurate_basic",
            full_text=full_text,
            blocks=blocks,
            has_location=has_loc,
            elapsed_ms=elapsed_ms,
        )

    def test_connection(self) -> Tuple[bool, str]:
        try:
            get_baidu_access_token(self.api_key, self.secret_key, timeout=10)
            return True, "百度 OCR 鉴权成功，令牌有效"
        except Exception as exc:
            return False, f"百度 OCR 连接失败: {exc}"
