"""Unit tests for pluggable OCR providers (PaddleOCR parsing, Baidu, Custom HTTP)."""

from unittest.mock import MagicMock, patch
from PIL import Image

from app.engines.ocr.baidu_provider import BaiduOCRProvider
from app.engines.ocr.custom_http_provider import CustomHTTPOCRProvider
from app.engines.ocr.paddle_provider import PaddleOCRProvider
from app.models.schemas import Rect


def test_paddle_v3_and_v2_output_parsing():
    provider = PaddleOCRProvider()
    v3_raw = [
        {
            "rec_texts": ["1. 太阳系最近行星？", "A. 水星", "B. 金星"],
            "rec_scores": [0.99, 0.98, 0.97],
            "rec_polys": [
                [[10, 10], [220, 10], [220, 34], [10, 34]],
                [[20, 50], [110, 50], [110, 74], [20, 74]],
                [[20, 90], [110, 90], [110, 114], [20, 114]],
            ],
        }
    ]
    blocks = provider._parse_raw_output(v3_raw)
    assert len(blocks) == 3
    assert blocks[1].text == "A. 水星"
    assert blocks[1].bbox == [20, 50, 110, 74]

    v2_raw = [[[[[15, 20], [120, 20], [120, 45], [15, 45]], ("正确", 0.96)]]]
    blocks_v2 = provider._parse_raw_output(v2_raw)
    assert len(blocks_v2) == 1
    assert blocks_v2[0].text == "正确"


def test_baidu_provider_with_location_and_screen_offset():
    img = Image.new("RGB", (400, 300), color=(255, 255, 255))
    origin = Rect(x1=100, y1=200, x2=500, y2=500)

    mock_resp = MagicMock()
    mock_resp.raise_for_status.return_value = None
    mock_resp.json.return_value = {
        "words_result": [
            {"words": "A. 北京", "location": {"left": 20, "top": 60, "width": 80, "height": 24}},
            {"words": "B. 上海", "location": {"left": 20, "top": 100, "width": 80, "height": 24}},
        ]
    }

    with patch("app.engines.ocr.baidu_provider.get_baidu_access_token", return_value="fake-tok"), patch(
        "app.engines.ocr.baidu_provider._SESSION.post", return_value=mock_resp
    ) as mock_post:
        provider = BaiduOCRProvider("ak", "sk")
        res = provider.recognize(img, need_location=True, origin_rect=origin)
        assert "accurate" in mock_post.call_args.args[0]
        assert not mock_post.call_args.args[0].endswith("accurate_basic")
        assert res.has_location is True
        assert res.blocks[0].screen_bbox == [120, 260, 200, 284]


def test_custom_http_provider_jsonpath():
    img = Image.new("RGB", (300, 200), color=(255, 255, 255))
    origin = Rect(x1=50, y1=50, x2=350, y2=250)

    mock_resp = MagicMock()
    mock_resp.raise_for_status.return_value = None
    mock_resp.json.return_value = {
        "data": {
            "text": "A. 选项一\nB. 选项二",
            "blocks": [
                {"text": "A. 选项一", "bbox": [10, 20, 120, 44], "confidence": 0.99},
                {"text": "B. 选项二", "bbox": [10, 60, 120, 84], "confidence": 0.98},
            ],
        }
    }

    with patch("app.engines.ocr.custom_http_provider.requests.request", return_value=mock_resp):
        provider = CustomHTTPOCRProvider(url="http://localhost:9000/ocr")
        res = provider.recognize(img, need_location=True, origin_rect=origin)
        assert res.has_location is True
        assert len(res.blocks) == 2
        assert res.blocks[1].screen_bbox == [60, 110, 170, 134]
