"""Base abstraction for pluggable OCR providers."""

from __future__ import annotations

from abc import ABC, abstractmethod
from typing import List, Optional

from PIL import Image

from app.models.schemas import OCRBlock, OCRResult, Rect


def attach_screen_coords(blocks: List[OCRBlock], origin: Optional[Rect]) -> List[OCRBlock]:
    """Attach physical screen coordinates to OCR blocks given the cropped capture region."""
    if origin is None:
        return blocks
    ox, oy = origin.x1, origin.y1
    for blk in blocks:
        if len(blk.bbox) == 4:
            blk.screen_bbox = [
                int(blk.bbox[0] + ox),
                int(blk.bbox[1] + oy),
                int(blk.bbox[2] + ox),
                int(blk.bbox[3] + oy),
            ]
    return blocks


def sort_blocks_reading_order(blocks: List[OCRBlock]) -> List[OCRBlock]:
    """Sort OCR blocks top-to-bottom, left-to-right (grouping lines within ~12px)."""
    sorted_blocks = sorted(blocks, key=lambda b: (b.bbox[1] // 14, b.bbox[0]))
    for idx, blk in enumerate(sorted_blocks):
        blk.id = idx
    return sorted_blocks


class BaseOCRProvider(ABC):
    """Unified interface for local and cloud OCR backends."""

    name: str = "base"

    @abstractmethod
    def recognize(
        self,
        image: Image.Image,
        need_location: bool = True,
        origin_rect: Optional[Rect] = None,
    ) -> OCRResult:
        """Recognize text (and optional bounding boxes) from a PIL image."""

    def test_connection(self) -> tuple[bool, str]:
        return True, f"{self.name} 就绪"
