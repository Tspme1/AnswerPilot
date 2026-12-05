"""LLM solving engine supporting DeepSeek text & OpenAI-compatible Vision direct modes."""

from __future__ import annotations

import json
import re
from typing import Any, List, Optional, Tuple

import requests
from PIL import Image

from app.engines.capture import image_to_base64
from app.models.schemas import (
    AppSettings,
    OCRBlock,
    QuestionType,
    SolvedQuestion,
)


def format_ocr_blocks_for_prompt(blocks: List[OCRBlock]) -> str:
    """Format OCR blocks with stable numeric IDs and approximate vertical positions."""
    lines: List[str] = []
    for blk in blocks:
        x1, y1, x2, y2 = blk.bbox
        lines.append(f"[#{blk.id}] (y={y1}..{y2}, x={x1}..{x2}) {blk.text}")
    return "\n".join(lines)


def _strip_code_fences(raw: str) -> str:
    text = raw.strip()
    fence = re.search(r"```(?:json)?\s*([\s\S]*?)```", text, re.IGNORECASE)
    if fence:
        return fence.group(1).strip()
    return text


def _extract_json_object(raw: str) -> Optional[Any]:
    cleaned = _strip_code_fences(raw)
    try:
        return json.loads(cleaned)
    except Exception:
        pass

    # Try locating outermost {...} or [...]
    for open_ch, close_ch in (("{", "}"), ("[", "]")):
        start = cleaned.find(open_ch)
        end = cleaned.rfind(close_ch)
        if start != -1 and end > start:
            try:
                return json.loads(cleaned[start : end + 1])
            except Exception:
                continue
    return None


def _normalize_question_type(raw_type: Any, answers: List[str]) -> QuestionType:
    val = str(raw_type or "").strip().lower()
    if val in ("multiple", "multi", "多选", "多选题"):
        return QuestionType.MULTIPLE
    if val in ("judge", "boolean", "tf", "判断", "判断题"):
        return QuestionType.JUDGE
    if val in ("single", "单选", "单选题"):
        return QuestionType.MULTIPLE if len(answers) > 1 else QuestionType.SINGLE
    if len(answers) > 1:
        return QuestionType.MULTIPLE
    if any(a in ("对", "错", "正确", "错误", "T", "F", "TRUE", "FALSE") for a in answers):
        return QuestionType.JUDGE
    return QuestionType.SINGLE if answers else QuestionType.UNKNOWN


def _normalize_answers(raw_answers: Any) -> List[str]:
    items: List[str] = []
    if isinstance(raw_answers, list):
        candidates = raw_answers
    elif isinstance(raw_answers, str):
        s = raw_answers.strip()
        if re.fullmatch(r"[A-Ha-h]{2,8}", s):
            candidates = list(s)
        else:
            candidates = re.split(r"[,，、\s/]+", s)
    else:
        candidates = []

    for item in candidates:
        tok = str(item).strip()
        if not tok:
            continue
        upper = tok.upper()
        if upper in ("A", "B", "C", "D", "E", "F", "G", "H"):
            if upper not in items:
                items.append(upper)
            continue
        if upper in ("T", "TRUE", "YES", "√", "✔") or tok in ("对", "正确"):
            if "对" not in items:
                items.append("对")
            continue
        if upper in ("F", "FALSE", "NO", "×", "✕") or tok in ("错", "错误"):
            if "错" not in items:
                items.append("错")
            continue
        # Extract leading letter like "A. xxx"
        m = re.match(r"^([A-Ha-h])[\.\、\)\）\s:]", tok)
        if m:
            letter = m.group(1).upper()
            if letter not in items:
                items.append(letter)
        else:
            if tok not in items:
                items.append(tok)
    return items


def parse_llm_questions_response(raw_text: str, exam_mode: bool = False) -> List[SolvedQuestion]:
    """Parse structured JSON response from LLM with regex fallback for resilience."""
    parsed = _extract_json_object(raw_text)
    raw_items: List[dict] = []
    explicit_empty_exam = False

    if isinstance(parsed, dict):
        if isinstance(parsed.get("questions"), list):
            raw_items = [x for x in parsed["questions"] if isinstance(x, dict)]
            if len(raw_items) == 0:
                explicit_empty_exam = True
        else:
            raw_items = [parsed]
    elif isinstance(parsed, list):
        raw_items = [x for x in parsed if isinstance(x, dict)]
        if len(raw_items) == 0:
            explicit_empty_exam = True

    if explicit_empty_exam:
        return []

    results: List[SolvedQuestion] = []
    for idx, item in enumerate(raw_items, start=1):
        answers = _normalize_answers(item.get("answers") or item.get("answer"))
        q_type = _normalize_question_type(item.get("question_type") or item.get("type"), answers)

        block_ids: List[int] = []
        raw_ids = item.get("matched_block_ids") or item.get("option_block_ids") or []
        if isinstance(raw_ids, list):
            for bid in raw_ids:
                try:
                    block_ids.append(int(str(bid).replace("#", "").strip()))
                except Exception:
                    pass

        matched_texts: List[str] = []
        raw_texts = item.get("matched_option_texts") or item.get("option_texts") or []
        if isinstance(raw_texts, list):
            matched_texts = [str(t).strip() for t in raw_texts if str(t).strip()]

        vision_coords: List[List[float]] = []
        raw_coords = item.get("vision_coords") or item.get("click_points") or []
        if isinstance(raw_coords, list):
            for pt in raw_coords:
                if isinstance(pt, (list, tuple)) and len(pt) >= 2:
                    try:
                        vision_coords.append([float(pt[0]), float(pt[1])])
                    except Exception:
                        pass

        options_list: List[str] = []
        raw_opts = item.get("options") or []
        if isinstance(raw_opts, list):
            options_list = [str(o).strip() for o in raw_opts if str(o).strip()]

        results.append(
            SolvedQuestion(
                question_index=int(item.get("question_index") or idx),
                question_type=q_type,
                stem=str(item.get("stem") or item.get("question") or "").strip(),
                options=options_list,
                answers=answers,
                matched_option_texts=matched_texts,
                matched_block_ids=block_ids,
                vision_coords=vision_coords,
                reasoning=str(item.get("reasoning") or "").strip(),
                is_complete=bool(item.get("is_complete", True)),
            )
        )

    if results:
        return results

    if not (raw_text or "").strip():
        return []

    # Fallback regex extraction if LLM returned plain prose instead of JSON
    fallback_answers: List[str] = []
    match = re.search(r"(?:正确答案|答案|故选|应选)\s*[:：]?\s*([A-H,，、\s对错正确错误]+)", raw_text, re.IGNORECASE)
    if match:
        fallback_answers = _normalize_answers(match.group(1))
    else:
        letters = re.findall(r"\b([A-H])\b", raw_text)
        if letters:
            fallback_answers = [letters[-1].upper()]

    return [
        SolvedQuestion(
            question_index=1,
            question_type=_normalize_question_type("", fallback_answers),
            stem="",
            answers=fallback_answers,
            reasoning=raw_text.strip(),
            is_complete=True,
        )
    ]


class LLMEngine:
    """Calls DeepSeek text API or OpenAI-compatible Vision API to solve questions."""

    def __init__(self) -> None:
        self._session = requests.Session()

    @staticmethod
    def _resolve_endpoint(settings: AppSettings, use_vision: bool) -> Tuple[str, str, str]:
        if use_vision and not settings.vision_use_same_provider:
            return (
                settings.vision_api_key.strip(),
                settings.vision_api_url.strip(),
                settings.vision_model.strip(),
            )
        return (
            settings.deepseek_api_key.strip(),
            settings.deepseek_api_url.strip(),
            settings.deepseek_model.strip() or "deepseek-flash",
        )

    def _build_prompt(
        self,
        exam_mode: bool,
        has_blocks: bool,
        need_vision_coords: bool,
        allowed_labels: List[str],
        ocr_text: str = "",
        blocks: Optional[List[OCRBlock]] = None,
        include_reasoning: bool = True,
    ) -> str:
        labels_str = "/".join(allowed_labels) if allowed_labels else "A/B/C/D"
        coord_instruction = (
            '\n- "vision_coords": 为每个正确选项提供屏幕截图内的点击中心归一化坐标 [[x, y], ...]，x 和 y 均为 0 到 1000 的数值（左上角 [0,0]，右下角 [1000,1000]）。'
            if need_vision_coords
            else ""
        )
        block_instruction = (
            '\n- "matched_block_ids": 整数数组，填入正确选项对应的 OCR 文本块编号（例如 [3] 或 [2, 4]），便于程序精准点击对应选项。'
            if has_blocks
            else ""
        )

        if not include_reasoning:
            # Compact high-speed schema: skips verbose reasoning & full options copy (~60% fewer output tokens)
            opt_text_line = (
                '\n      "matched_option_texts": ["A. 选项核心词"],' if not has_blocks else ""
            )
            if exam_mode:
                schema_desc = f"""你是高速考试解题助手。按从上到下顺序提取画面中所有可点选的**选择题（单选/多选）与判断题**，严格输出纯 JSON（不要输出 reasoning 解析或多余文字）：
{{
  "questions": [
    {{
      "question_index": 1,
      "question_type": "single" | "multiple" | "judge",
      "stem": "简短题干",
      "is_complete": true,
      "answers": ["A"],{opt_text_line}{block_instruction}{coord_instruction}
      "reasoning": ""
    }}
  ]
}}
规则：1.只提选择题/判断题，跳过填空/解答/答案页，无题返回 {{"questions":[]}}；2.底部截断不全则 is_complete=false；3.answers 支持 {labels_str} 及 对/错；4.reasoning 固定留空 ""。"""
            else:
                schema_desc = f"""你是高速智能答题助手。严格输出纯 JSON（不要输出 reasoning 解析或多余文字）：
{{
  "question_index": 1,
  "question_type": "single" | "multiple" | "judge",
  "stem": "简短题干",
  "is_complete": true,
  "answers": ["A"],{opt_text_line}{block_instruction}{coord_instruction}
  "reasoning": ""
}}
规则：1.单选放单个字母（{labels_str}），多选放全部正确字母，判断放 ["对"] 或 ["错"]；2.reasoning 固定留空 ""。"""
        elif exam_mode:
            schema_desc = f"""你是一个高精度考试解题助手。请按从上到下的顺序，分析画面中所有可点击作答的**选择题（单选/多选）与判断题**。
请严格输出合法的纯 JSON 对象，不要包含任何多余说明：
{{
  "questions": [
    {{
      "question_index": 1,
      "question_type": "single" | "multiple" | "judge",
      "stem": "题干核心文本（简明）",
      "options": ["A. 选项内容", "B. 选项内容"],
      "is_complete": true,
      "answers": ["A"],
      "matched_option_texts": ["A. 选项内容"],{block_instruction}{coord_instruction}
      "reasoning": "一句话简明推理"
    }}
  ]
}}
重要规则：
1. 只提取选择题和判断题！填空题、计算解答题、证明题、参考答案页等无法点选的题请直接忽略；若当前屏没有任何选择题/判断题，直接返回 {{"questions": []}}。
2. 若某道选择题位于画面最底部且被截断导致选项不全，请将该题 "is_complete" 设为 false，否则设为 true。
3. 单选题 answers 放 1 个字母（支持 {labels_str}）；多选题放全部正确字母数组；判断题放 ["对"] 或 ["错"]。
4. reasoning 保持简短（每题 1–2 句话），避免输出过长被截断。"""
        else:
            schema_desc = f"""你是一个高精度智能答题助手。请分析以下题目（可能是单选题、多选题或判断题），给出准确答案与简明推理。
请严格输出合法的纯 JSON 对象：
{{
  "question_index": 1,
  "question_type": "single" | "multiple" | "judge",
  "stem": "题干文本",
  "options": ["A. ...", "B. ..."],
  "is_complete": true,
  "answers": ["A"],
  "matched_option_texts": ["A. ..."],{block_instruction}{coord_instruction}
  "reasoning": "简明准确的推理过程"
}}
重要规则：
1. 单选题 answers 为单个字母数组（如 ["B"]，支持选项范围 {labels_str}）；多选题为多个字母数组（如 ["A","C"]）；判断题为 ["对"] 或 ["错"]。
2. matched_option_texts 请填写正确选项在原题中的原文内容。"""

        if has_blocks and blocks:
            formatted = format_ocr_blocks_for_prompt(blocks)
            return f"{schema_desc}\n\n以下是带编号与坐标的 OCR 识别内容：\n{formatted}"
        if ocr_text:
            return f"{schema_desc}\n\n以下是 OCR 识别出的题目文本：\n{ocr_text}"
        return f"{schema_desc}\n\n请直接阅读上方题目图片并按 JSON 格式输出解答。"

    def solve_from_text(
        self,
        settings: AppSettings,
        ocr_text: str,
        blocks: Optional[List[OCRBlock]] = None,
        exam_mode: bool = False,
        allowed_labels: Optional[List[str]] = None,
        include_reasoning: bool = True,
    ) -> Tuple[List[SolvedQuestion], str]:
        api_key, api_url, model = self._resolve_endpoint(settings, use_vision=False)
        if not api_key:
            raise ValueError("未配置 DeepSeek API Key，请在「识别与模型」设置中填写")

        has_blocks = bool(blocks and any(b.screen_bbox is not None for b in blocks))
        prompt = self._build_prompt(
            exam_mode=exam_mode,
            has_blocks=has_blocks,
            need_vision_coords=False,
            allowed_labels=allowed_labels or ["A", "B", "C", "D"],
            ocr_text=ocr_text,
            blocks=blocks,
            include_reasoning=include_reasoning,
        )

        is_deepseek = "deepseek" in api_url.lower() or "deepseek" in model.lower()
        thinking_on = settings.llm_enable_thinking
        if is_deepseek and not thinking_on:
            max_tokens = 3072 if exam_mode else 1536
        else:
            max_tokens = (16384 if is_deepseek else 8192) if exam_mode else (8192 if is_deepseek else 4096)

        payload: Dict[str, Any] = {
            "model": model,
            "temperature": settings.llm_temperature,
            "max_tokens": max_tokens,
            "messages": [{"role": "user", "content": prompt}],
        }
        if is_deepseek and not thinking_on:
            payload["thinking"] = {"type": "disabled"}

        headers = {
            "Authorization": f"Bearer {api_key}",
            "Content-Type": "application/json",
        }
        timeout_sec = max(settings.llm_timeout_sec, 120 if exam_mode else 60)
        resp = self._session.post(api_url, json=payload, headers=headers, timeout=timeout_sec)
        resp.raise_for_status()
        choice = resp.json()["choices"][0]
        msg = choice.get("message") or {}
        raw_content = (msg.get("content") or "").strip()
        if not raw_content and choice.get("finish_reason") == "length":
            raise RuntimeError("模型思考链超长导致输出被截断，请减少单屏题数或关闭「深度思考」")
        questions = parse_llm_questions_response(raw_content, exam_mode=exam_mode)
        return questions, raw_content

    def solve_from_image(
        self,
        settings: AppSettings,
        image: Image.Image,
        exam_mode: bool = False,
        need_vision_coords: bool = True,
        allowed_labels: Optional[List[str]] = None,
        aux_blocks: Optional[List[OCRBlock]] = None,
        include_reasoning: bool = True,
    ) -> Tuple[List[SolvedQuestion], str]:
        api_key, api_url, model = self._resolve_endpoint(settings, use_vision=True)
        if not api_key:
            raise ValueError("未配置视觉模型 / DeepSeek API Key，请在「识别与模型」设置中填写")

        # JPEG quality=82 max_width=1280 cuts payload ~4.5x vs PNG while keeping text/math crisp
        img_b64 = image_to_base64(image, fmt="JPEG", max_width=1280, quality=82)
        has_blocks = bool(aux_blocks)
        prompt = self._build_prompt(
            exam_mode=exam_mode,
            has_blocks=has_blocks,
            need_vision_coords=need_vision_coords,
            allowed_labels=allowed_labels or ["A", "B", "C", "D"],
            blocks=aux_blocks,
            include_reasoning=include_reasoning,
        )

        is_deepseek = "deepseek" in api_url.lower() or "deepseek" in model.lower()
        thinking_on = settings.llm_enable_thinking
        if is_deepseek and not thinking_on:
            max_tokens = 3072 if exam_mode else 1536
        else:
            max_tokens = (16384 if is_deepseek else 8192) if exam_mode else (8192 if is_deepseek else 4096)

        payload: Dict[str, Any] = {
            "model": model,
            "temperature": settings.llm_temperature,
            "max_tokens": max_tokens,
            "messages": [
                {
                    "role": "user",
                    "content": [
                        {"type": "image_url", "image_url": {"url": f"data:image/jpeg;base64,{img_b64}"}},
                        {"type": "text", "text": prompt},
                    ],
                }
            ],
        }
        if is_deepseek and not thinking_on:
            payload["thinking"] = {"type": "disabled"}

        headers = {
            "Authorization": f"Bearer {api_key}",
            "Content-Type": "application/json",
        }
        timeout_sec = max(settings.llm_timeout_sec, 120 if exam_mode else 60)
        resp = self._session.post(api_url, json=payload, headers=headers, timeout=timeout_sec)
        resp.raise_for_status()
        choice = resp.json()["choices"][0]
        msg = choice.get("message") or {}
        raw_content = (msg.get("content") or "").strip()
        if not raw_content and choice.get("finish_reason") == "length":
            raise RuntimeError("视觉模型思考链超长导致输出被截断，请缩小截图范围或关闭「深度思考」")
        questions = parse_llm_questions_response(raw_content, exam_mode=exam_mode)
        return questions, raw_content

    def test_connection(self, settings: AppSettings, use_vision: bool = False) -> Tuple[bool, str]:
        api_key, api_url, model = self._resolve_endpoint(settings, use_vision=use_vision)
        if not api_key or not api_url:
            return False, "请先填写 API Key 和接口地址"
        try:
            resp = self._session.post(
                api_url,
                json={
                    "model": model,
                    "max_tokens": 8,
                    "messages": [{"role": "user", "content": "回复OK"}],
                },
                headers={
                    "Authorization": f"Bearer {api_key}",
                    "Content-Type": "application/json",
                },
                timeout=12,
            )
            if resp.status_code == 200:
                return True, f"模型接口 ({model}) 连通正常"
            return False, f"HTTP {resp.status_code}: {resp.text[:180]}"
        except Exception as exc:
            return False, f"请求异常: {exc}"
