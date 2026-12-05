"""OCR provider factory & shared PaddleOCR singleton manager."""

from __future__ import annotations

from typing import Callable, Optional

from app.engines.ocr.baidu_provider import BaiduOCRProvider
from app.engines.ocr.base import BaseOCRProvider
from app.engines.ocr.custom_http_provider import CustomHTTPOCRProvider
from app.engines.ocr.openai_ocr_provider import OpenAICompatibleOCRProvider
from app.engines.ocr.paddle_provider import PaddleOCRProvider
from app.models.schemas import AppSettings, CloudOCRType


class OCRManager:
    """Manages local PaddleOCR singleton and builds cloud OCR providers on demand."""

    def __init__(self, on_paddle_status: Optional[Callable[[bool, bool, str], None]] = None):
        self._on_paddle_status = on_paddle_status
        self._paddle: Optional[PaddleOCRProvider] = None

    def get_paddle(self, settings: AppSettings) -> PaddleOCRProvider:
        if (
            self._paddle is None
            or self._paddle.lang != settings.paddle_lang
            or self._paddle.use_gpu != settings.paddle_use_gpu
        ):
            if self._paddle is not None:
                self._paddle.unload()
            self._paddle = PaddleOCRProvider(
                lang=settings.paddle_lang,
                use_gpu=settings.paddle_use_gpu,
                on_status=self._on_paddle_status,
            )
        return self._paddle

    @property
    def paddle_ready(self) -> bool:
        return bool(self._paddle and self._paddle.is_ready)

    @property
    def paddle_loading(self) -> bool:
        return bool(self._paddle and self._paddle.is_loading)

    def unload_paddle(self) -> tuple[bool, str]:
        if self._paddle is None:
            return True, "本地 PaddleOCR 当前未加载"
        return self._paddle.unload()

    def get_cloud_provider(self, settings: AppSettings) -> BaseOCRProvider:
        if settings.cloud_ocr_type == CloudOCRType.BAIDU:
            return BaiduOCRProvider(
                api_key=settings.baidu_api_key,
                secret_key=settings.baidu_secret_key,
            )
        if settings.cloud_ocr_type == CloudOCRType.OPENAI_COMPATIBLE:
            return OpenAICompatibleOCRProvider(
                api_key=settings.openai_ocr_api_key or settings.deepseek_api_key,
                api_url=settings.openai_ocr_api_url or settings.deepseek_api_url,
                model=settings.openai_ocr_model or settings.deepseek_model,
            )
        return CustomHTTPOCRProvider(
            url=settings.custom_ocr_url,
            method=settings.custom_ocr_method,
            headers=settings.custom_ocr_headers,
            image_field=settings.custom_ocr_image_field,
            text_path=settings.custom_ocr_text_path,
            blocks_path=settings.custom_ocr_blocks_path,
        )
