"""Smart option & action-button locator supporting OCR blocks, VLM coordinates, hybrid mode, and preset fallback."""

from __future__ import annotations

import difflib
import re
from typing import Dict, List, Optional

from app.models.schemas import (
    AppSettings,
    ClickStrategy,
    LocateMode,
    OCRBlock,
    ProfileConfig,
    QuestionType,
    Rect,
    SolvedQuestion,
    resolve_effective_locate_mode,
)


def _normalize_text(s: str) -> str:
    return re.sub(r"[\s\.\、\:\：\(\)\（\）\[\]【】\-_]+", "", s or "").lower()


def _judge_aliases(ans: str) -> List[str]:
    if ans in ("对", "正确", "T", "TRUE"):
        return ["正确", "对", "true", "yes", "√", "✔", "t"]
    if ans in ("错", "错误", "F", "FALSE"):
        return ["错误", "错", "false", "no", "×", "✕", "f"]
    return [ans.lower()]


def _merge_option_line_blocks(target_blk: OCRBlock, all_blocks: List[OCRBlock]) -> Rect:
    """
    If OCR split an option into separate letter (e.g. 'B.') and text blocks on the same row,
    merge horizontally adjacent blocks on the same vertical band into one full option rectangle
    covering BOTH the option letter and option text.
    """
    coords = target_blk.screen_bbox or target_blk.bbox
    x1, y1, x2, y2 = int(coords[0]), int(coords[1]), int(coords[2]), int(coords[3])
    bh = max(10, y2 - y1)
    cy = (y1 + y2) / 2.0

    # Only expand horizontally if target_blk is just a short label like "A" / "B、" / "(C)"
    is_short_label = bool(re.fullmatch(r"[\(\（\[]?[A-Ha-h][\)\）\]\.\、\:\：\s]*", target_blk.text.strip()))
    if is_short_label and all_blocks:
        # Look for text blocks immediately to the right on the same horizontal row
        same_row = []
        for other in all_blocks:
            if other.id == target_blk.id:
                continue
            oc = other.screen_bbox or other.bbox
            if not oc or len(oc) != 4:
                continue
            ocy = (oc[1] + oc[3]) / 2.0
            if abs(ocy - cy) <= max(14.0, bh * 0.65) and oc[0] >= x2 - 6:
                same_row.append((oc[0], other, oc))
        same_row.sort(key=lambda item: item[0])
        if same_row:
            # Stop before another option letter on the same row (e.g. 2-column A/B layout)
            first_x, first_blk, first_oc = same_row[0]
            next_opt_pat = re.compile(r"^\s*[\(\（\[]?[A-Ha-h][\)\）\]\.\、\:\：\s]")
            if not next_opt_pat.match(first_blk.text) and (first_x - x2) <= max(90, bh * 3.5):
                x2 = max(x2, int(first_oc[2]))
                y1 = min(y1, int(first_oc[1]))
                y2 = max(y2, int(first_oc[3]))

    return Rect(x1=x1, y1=y1, x2=x2, y2=y2)


_INLINE_OPTION_PAT = re.compile(
    r"(?:^|(?<=[^A-Za-z])|(?<=[a-z]))([A-H])\s*[\.\、\:\：\)\）]"
)


def _slice_inline_option_rect(block: OCRBlock, answer: str) -> Optional[Rect]:
    """
    When OCR merges multiple horizontal options into a single block (e.g. 'B. 0 C. + ∞' or
    'A. xxx B. yyy'), proportionally slice the horizontal bounding box to isolate ONLY the
    requested option letter + its text.
    """
    if not answer or not re.fullmatch(r"[A-H]", answer, re.IGNORECASE):
        return None
    coords = block.screen_bbox or block.bbox
    if not coords or len(coords) != 4:
        return None

    text = block.text or ""
    matches = list(_INLINE_OPTION_PAT.finditer(text))
    if len(matches) < 2:
        return None

    ans_upper = answer.upper()
    target_idx = -1
    for i, m in enumerate(matches):
        if m.group(1).upper() == ans_upper:
            target_idx = i
            break
    if target_idx < 0:
        return None

    total_len = max(1, len(text))
    seg_start = matches[target_idx].start(1)
    seg_end = matches[target_idx + 1].start(1) if target_idx + 1 < len(matches) else total_len

    x1, y1, x2, y2 = int(coords[0]), int(coords[1]), int(coords[2]), int(coords[3])
    bw = max(1, x2 - x1)
    sub_x1 = x1 + int(round((seg_start / total_len) * bw))
    sub_x2 = x1 + int(round((seg_end / total_len) * bw))
    if sub_x2 - sub_x1 < 16:
        mid = (sub_x1 + sub_x2) // 2
        sub_x1 = max(x1, mid - 10)
        sub_x2 = min(x2, mid + 10)
    return Rect(x1=sub_x1, y1=y1, x2=max(sub_x1 + 8, sub_x2), y2=y2)


def _union_adjacent_rects(rects: List[Rect], max_count: int) -> List[Rect]:
    """
    Merge spatially adjacent OCR sub-blocks (e.g. 'B.' + fraction/text split into 2 blocks)
    into a single click rectangle per option, and guarantee at most `max_count` click targets
    (never clicking a single option twice).
    """
    if not rects:
        return []
    if max_count == 1:
        # Merge all boxes that sit in the same local option cluster as rects[0]
        base = rects[0]
        ux1, uy1, ux2, uy2 = base.x1, base.y1, base.x2, base.y2
        for r in rects[1:]:
            h_gap = max(0, max(ux1, r.x1) - min(ux2, r.x2))
            v_gap = max(0, max(uy1, r.y1) - min(uy2, r.y2))
            if h_gap <= 90 and v_gap <= 42:
                ux1 = min(ux1, r.x1)
                uy1 = min(uy1, r.y1)
                ux2 = max(ux2, r.x2)
                uy2 = max(uy2, r.y2)
        return [Rect(x1=ux1, y1=uy1, x2=ux2, y2=uy2)]

    # Multi-answer question: greedily merge horizontally/vertically adjacent sub-blocks first
    merged: List[Rect] = []
    for r in rects:
        combined = False
        for idx, m in enumerate(merged):
            h_gap = max(0, max(m.x1, r.x1) - min(m.x2, r.x2))
            v_gap = max(0, max(m.y1, r.y1) - min(m.y2, r.y2))
            if h_gap <= 70 and v_gap <= 32:
                merged[idx] = Rect(
                    x1=min(m.x1, r.x1),
                    y1=min(m.y1, r.y1),
                    x2=max(m.x2, r.x2),
                    y2=max(m.y2, r.y2),
                )
                combined = True
                break
        if not combined:
            merged.append(r)
    return merged[:max_count]


def _block_to_click_rect(
    block: OCRBlock,
    all_blocks: Optional[List[OCRBlock]] = None,
    answer: str = "",
) -> Optional[Rect]:
    """Return the full rectangle spanning the option letter + option text (slicing merged multi-option lines)."""
    coords = block.screen_bbox or block.bbox
    if not coords or len(coords) != 4:
        return None
    if answer:
        sliced = _slice_inline_option_rect(block, answer)
        if sliced is not None:
            return sliced
    return _merge_option_line_blocks(block, all_blocks or [])


def _vision_point_to_rect(pt: List[float], origin: Rect) -> Optional[Rect]:
    if len(pt) < 2:
        return None
    nx = max(0.0, min(1000.0, float(pt[0])))
    ny = max(0.0, min(1000.0, float(pt[1])))
    cx = int(round(origin.x1 + (nx / 1000.0) * origin.width))
    cy = int(round(origin.y1 + (ny / 1000.0) * origin.height))
    pad = 12
    return Rect(x1=cx - pad, y1=cy - pad, x2=cx + pad, y2=cy + pad)


def _find_stem_y_band(
    question: SolvedQuestion,
    blocks: List[OCRBlock],
    next_question: Optional[SolvedQuestion],
    min_y_floor: int = 0,
) -> tuple[int, int]:
    """Estimate vertical Y-range belonging to a specific question on a multi-question exam page."""
    if not blocks:
        return (min_y_floor, 10**9)

    stem_norm = _normalize_text(question.stem)
    start_y = min_y_floor
    q_idx_pat = re.compile(rf"^\s*{question.question_index}\s*[\.\、\)\）]")

    if len(stem_norm) >= 3:
        best_score = 0.0
        for blk in blocks:
            if blk.bbox[1] < min_y_floor:
                continue
            bn = _normalize_text(blk.text)
            if not bn:
                continue
            score = difflib.SequenceMatcher(None, stem_norm[:24], bn[:24]).ratio()
            if bn in stem_norm or (len(stem_norm) >= 6 and stem_norm[:10] in bn):
                score = max(score, 0.85)
            if q_idx_pat.match(blk.text) and len(blk.text.strip()) >= 4:
                score = max(score, 0.80)
            if score > best_score and score >= 0.45:
                best_score = score
                start_y = blk.bbox[1]

    end_y = 10**9
    if next_question and next_question.stem:
        next_norm = _normalize_text(next_question.stem)
        next_idx_pat = re.compile(rf"^\s*{next_question.question_index}\s*[\.\、\)\）]")
        if len(next_norm) >= 3:
            best_score = 0.0
            for blk in blocks:
                if blk.bbox[1] <= start_y + 10:
                    continue
                bn = _normalize_text(blk.text)
                if not bn:
                    continue
                score = difflib.SequenceMatcher(None, next_norm[:24], bn[:24]).ratio()
                if bn in next_norm or (len(next_norm) >= 6 and next_norm[:10] in bn):
                    score = max(score, 0.85)
                if next_idx_pat.match(blk.text) and len(blk.text.strip()) >= 4:
                    score = max(score, 0.80)
                if score > best_score and score >= 0.45:
                    best_score = score
                    end_y = blk.bbox[1]
    else:
        # Stop before next numbered question or major exam section header
        next_q_pat = re.compile(r"^\s*\d+\s*[\.\、\)\）]\s*\S{3,}")
        sec_pat = re.compile(r"^\s*[二三四五六七八九十]+[\、\.]")
        for blk in blocks:
            by = blk.bbox[1]
            if by <= start_y + 24 or by >= end_y:
                continue
            if sec_pat.match(blk.text) or next_q_pat.match(blk.text):
                end_y = min(end_y, by - 4)
                break

    return (start_y, end_y)


def locate_question_targets(
    question: SolvedQuestion,
    profile: ProfileConfig,
    settings: AppSettings,
    ocr_blocks: Optional[List[OCRBlock]] = None,
    origin_rect: Optional[Rect] = None,
    next_question: Optional[SolvedQuestion] = None,
    force_smart: bool = False,
    min_y_floor: int = 0,
) -> List[Rect]:
    """
    Resolve screen Rect click targets for a solved question.
    Supports:
      - Preset option boxes (A-H / 对 / 错)
      - Smart OCR block ID / option text matching (with inline multi-option line slicing)
      - Vision normalized coordinate mapping
      - Hybrid VLM + Local OCR with automatic fallback
    """
    if not question.answers:
        return []

    use_smart = force_smart or (settings.click_strategy == ClickStrategy.SMART_LOCATE)
    effective_locate = resolve_effective_locate_mode(settings)

    # 1. Preset-first mode (clicks calibrated preset boxes first; gracefully falls back to smart if uncalibrated)
    if not use_smart:
        preset_targets = _resolve_preset_boxes(question.answers, profile.option_regions)
        if preset_targets or not (ocr_blocks or (origin_rect and question.vision_coords)):
            return preset_targets

    targets: List[Rect] = []
    blocks = ocr_blocks or []
    block_map: Dict[int, OCRBlock] = {b.id: b for b in blocks}

    # 2. Pure Vision-coords mode (only when no OCR blocks were supplied for calibration)
    if effective_locate == LocateMode.VISION_COORDS and not blocks:
        if origin_rect and question.vision_coords:
            for pt in question.vision_coords[: len(question.answers)]:
                rect = _vision_point_to_rect(pt, origin_rect)
                if rect:
                    targets.append(rect)
        if not targets and not force_smart and settings.fallback_to_preset:
            targets = _resolve_preset_boxes(question.answers, profile.option_regions)
        return targets

    # 3. OCR-backed locating (`local_ocr`, `cloud_ocr_loc`, `hybrid_vlm_ocr`, or exam OCR-calibrated VLM)
    if question.matched_block_ids and block_map:
        raw_matched_rects: List[Rect] = []
        for idx, bid in enumerate(question.matched_block_ids):
            blk = block_map.get(bid)
            if blk:
                ans_label = (
                    question.answers[idx]
                    if idx < len(question.answers)
                    else question.answers[-1]
                )
                rect = _block_to_click_rect(blk, blocks, answer=ans_label)
                if rect:
                    raw_matched_rects.append(rect)
        if raw_matched_rects:
            # ONLY merge adjacent OCR sub-blocks when LLM returned MORE block IDs than answers
            # (e.g. single-choice option split into "B." + "1/9"). Never merge distinct multi-select answers!
            if len(raw_matched_rects) > len(question.answers):
                targets.extend(
                    _union_adjacent_rects(raw_matched_rects, max_count=len(question.answers))
                )
            else:
                targets.extend(raw_matched_rects)

    if len(targets) < len(question.answers) and blocks:
        y_min, y_max = (
            _find_stem_y_band(question, blocks, next_question, min_y_floor=min_y_floor)
            if force_smart
            else (min_y_floor, 10**9)
        )
        band_blocks = [b for b in blocks if y_min - 6 <= b.bbox[1] <= y_max + 6]
        if not band_blocks:
            band_blocks = [b for b in blocks if b.bbox[1] >= min_y_floor] or blocks

        # Multi-option merged lines (e.g. "A. ... B. ... C. ... D. ...") can supply more than one answer
        used_ids = {
            bid
            for bid in question.matched_block_ids
            if bid in block_map and len(_INLINE_OPTION_PAT.findall(block_map[bid].text or "")) < 2
        }
        for idx, ans in enumerate(question.answers):
            if idx < len(targets):
                continue
            expected_text = (
                question.matched_option_texts[idx]
                if idx < len(question.matched_option_texts)
                else ""
            )
            matched_blk = _match_option_block(ans, expected_text, question.question_type, band_blocks, used_ids)
            if matched_blk:
                if len(_INLINE_OPTION_PAT.findall(matched_blk.text or "")) < 2:
                    used_ids.add(matched_blk.id)
                rect = _block_to_click_rect(matched_blk, blocks, answer=ans)
                if rect:
                    targets.append(rect)

    if len(targets) < len(question.answers) and effective_locate in (
        LocateMode.HYBRID_VLM_OCR,
        LocateMode.VISION_COORDS,
    ):
        if origin_rect and question.vision_coords:
            for idx, pt in enumerate(question.vision_coords):
                if idx < len(targets):
                    continue
                rect = _vision_point_to_rect(pt, origin_rect)
                if rect:
                    targets.append(rect)

    if not targets and not force_smart and settings.fallback_to_preset:
        targets = _resolve_preset_boxes(question.answers, profile.option_regions)

    return targets


def _strip_option_label(text: str) -> str:
    return re.sub(r"^\s*[\(\（\[]?[A-Ha-h][\)\）\]\.\、\:\：\s]+", "", text or "").strip()


def relocate_question_in_blocks(
    question: SolvedQuestion,
    fresh_blocks: List[OCRBlock],
    next_question: Optional[SolvedQuestion] = None,
) -> Optional[List[Rect]]:
    """
    Strictly re-locate a previously solved exam question on a freshly captured OCR snapshot.
    Used in exam_scroll mode right before each click so layout shifts (e.g. expanded feedback,
    auto-scroll, or accidental page movement) never cause misclicks.

    Returns fresh screen Rects for every answer if the question and its options are confirmed
    still visible on screen; returns None if the question/options vanished or shifted out of view.
    """
    if not question.answers or not fresh_blocks:
        return None

    # 1. Verify the question is still present on screen via stem match (preferred)
    stem_norm = _normalize_text(question.stem)
    anchor_kind = ""
    anchor_y = 0

    if len(stem_norm) >= 4:
        best_score = 0.0
        best_y = 0
        for blk in fresh_blocks:
            bn = _normalize_text(blk.text)
            if len(bn) < 3:
                continue
            score = difflib.SequenceMatcher(None, stem_norm[:28], bn[:28]).ratio()
            if (len(bn) >= 6 and bn in stem_norm) or (len(stem_norm) >= 6 and stem_norm[:10] in bn):
                score = max(score, 0.85)
            if score > best_score:
                best_score = score
                best_y = blk.bbox[1]
        if best_score >= 0.48:
            anchor_kind = "stem"
            anchor_y = best_y

    # 2. Fallback anchor for formula-only stems (e.g. integral signs missed by OCR):
    #    verify via distinctive option texts belonging to this question.
    if not anchor_kind:
        opt_texts = list(question.matched_option_texts or []) + list(question.options or [])
        distinctive_norms: List[str] = []
        for raw_opt in opt_texts:
            stripped = _strip_option_label(raw_opt)
            norm = _normalize_text(stripped)
            has_cjk = bool(re.search(r"[\u4e00-\u9fff]", norm))
            if (has_cjk and len(norm) >= 2) or len(norm) >= 3:
                if norm not in distinctive_norms:
                    distinctive_norms.append(norm)

        best_opt_score = 0.0
        best_opt_y = 0
        for norm in distinctive_norms:
            for blk in fresh_blocks:
                bn = _normalize_text(_strip_option_label(blk.text))
                if len(bn) < 2:
                    continue
                score = difflib.SequenceMatcher(None, norm[:24], bn[:24]).ratio()
                if len(norm) >= 3 and (norm in bn or (len(bn) >= 3 and bn in norm)):
                    score = max(score, 0.85)
                if score > best_opt_score:
                    best_opt_score = score
                    best_opt_y = blk.bbox[1]
        if best_opt_score >= 0.68:
            anchor_kind = "option"
            anchor_y = best_opt_y

    if not anchor_kind:
        return None

    # 3. Compute tight vertical Y-band belonging strictly to this question on the fresh frame
    if anchor_kind == "stem":
        y_min = anchor_y - 6
        y_max = anchor_y + 340

        if next_question and next_question.stem:
            next_norm = _normalize_text(next_question.stem)
            if len(next_norm) >= 4:
                best_next_score = 0.0
                best_next_y = y_max
                for blk in fresh_blocks:
                    if blk.bbox[1] <= anchor_y + 12:
                        continue
                    bn = _normalize_text(blk.text)
                    if len(bn) < 3:
                        continue
                    score = difflib.SequenceMatcher(None, next_norm[:28], bn[:28]).ratio()
                    if (len(bn) >= 6 and bn in next_norm) or (len(next_norm) >= 6 and next_norm[:10] in bn):
                        score = max(score, 0.85)
                    if score > best_next_score:
                        best_next_score = score
                        best_next_y = blk.bbox[1]
                if best_next_score >= 0.48:
                    y_max = min(y_max, best_next_y - 4)

        # Also stop at next numbered question or major exam section header
        next_q_pat = re.compile(r"^\s*\d+\s*[\.\、\)\）]\s*\S{3,}")
        sec_pat = re.compile(r"^\s*[二三四五六七八九十]+[\、\.]")
        for blk in fresh_blocks:
            by = blk.bbox[1]
            if by <= anchor_y + 24 or by >= y_max:
                continue
            if sec_pat.match(blk.text) or next_q_pat.match(blk.text):
                y_max = min(y_max, by - 4)
                break
    else:
        y_min = anchor_y - 44
        y_max = anchor_y + 84

    band_blocks = [b for b in fresh_blocks if y_min <= b.bbox[1] <= y_max]
    if not band_blocks:
        return None

    # 4. Strictly match every required answer inside band_blocks (no stale whole-page fallback)
    used_ids: set[int] = set()
    fresh_targets: List[Rect] = []
    for idx, ans in enumerate(question.answers):
        expected_text = (
            question.matched_option_texts[idx]
            if idx < len(question.matched_option_texts)
            else ""
        )
        matched_blk = _match_option_block(ans, expected_text, question.question_type, band_blocks, used_ids)
        if not matched_blk:
            return None
        if len(_INLINE_OPTION_PAT.findall(matched_blk.text or "")) < 2:
            used_ids.add(matched_blk.id)
        rect = _block_to_click_rect(matched_blk, fresh_blocks, answer=ans)
        if not rect or not rect.is_valid:
            return None
        fresh_targets.append(rect)

    return fresh_targets if len(fresh_targets) == len(question.answers) else None


def _resolve_preset_boxes(answers: List[str], option_regions: Dict[str, Rect]) -> List[Rect]:
    targets: List[Rect] = []
    for ans in answers:
        rect = option_regions.get(ans)
        if rect is None and ans == "对":
            rect = option_regions.get("正确") or option_regions.get("A")
        elif rect is None and ans == "错":
            rect = option_regions.get("错误") or option_regions.get("B")
        if rect and rect.is_valid:
            targets.append(rect)
    return targets


def _match_option_block(
    answer: str,
    expected_text: str,
    q_type: QuestionType,
    blocks: List[OCRBlock],
    used_ids: set[int],
) -> Optional[OCRBlock]:
    candidates = [b for b in blocks if b.id not in used_ids]
    if not candidates:
        return None

    if q_type == QuestionType.JUDGE or answer in ("对", "错"):
        aliases = _judge_aliases(answer)
        for blk in candidates:
            low = blk.text.strip().lower()
            if any(al == low or low.startswith(al) or f" {al}" in low for al in aliases):
                return blk

    if re.fullmatch(r"[A-H]", answer):
        pat = re.compile(
            rf"^\s*[\(\（\[]?{re.escape(answer)}[\)\）\]\.\、\:\：\s]|^\s*{re.escape(answer)}\s*$",
            re.IGNORECASE,
        )
        prefix_matches = [b for b in candidates if pat.search(b.text)]
        if len(prefix_matches) == 1:
            return prefix_matches[0]
        if len(prefix_matches) > 1 and expected_text:
            exp_norm = _normalize_text(expected_text)
            return max(
                prefix_matches,
                key=lambda b: difflib.SequenceMatcher(None, exp_norm, _normalize_text(b.text)).ratio(),
            )
        if prefix_matches:
            return prefix_matches[0]

        # Also support inline merged multi-option lines like "B. 0 C. + ∞" or "A. xxx B. yyy"
        inline_matches = []
        for blk in candidates:
            for m in _INLINE_OPTION_PAT.finditer(blk.text or ""):
                if m.group(1).upper() == answer.upper():
                    inline_matches.append(blk)
                    break
        if len(inline_matches) == 1:
            return inline_matches[0]
        if len(inline_matches) > 1 and expected_text:
            exp_norm = _normalize_text(expected_text)
            return max(
                inline_matches,
                key=lambda b: difflib.SequenceMatcher(None, exp_norm, _normalize_text(b.text)).ratio(),
            )
        if inline_matches:
            return inline_matches[0]

    if expected_text:
        exp_norm = _normalize_text(expected_text)
        best_blk = None
        best_ratio = 0.0
        for blk in candidates:
            bn = _normalize_text(blk.text)
            if not bn:
                continue
            ratio = difflib.SequenceMatcher(None, exp_norm, bn).ratio()
            if exp_norm in bn or bn in exp_norm:
                ratio = max(ratio, 0.85)
            if ratio > best_ratio:
                best_ratio = ratio
                best_blk = blk
        if best_blk and best_ratio >= 0.48:
            return best_blk

    return None


def locate_action_button_in_blocks(
    blocks: List[OCRBlock],
    keywords: List[str],
) -> Optional[Rect]:
    """
    Locate a UI action button (e.g., 提交 / 确认 / 关闭 / 下一题 / 继续学习) from OCR blocks.
    Prefers exact short button labels over longer sentences that merely mention a keyword.
    """
    cleaned_kws = [k.strip() for k in keywords if k and k.strip()]
    if not blocks or not cleaned_kws:
        return None

    candidates: List[tuple[int, int, OCRBlock]] = []
    for blk in blocks:
        raw = blk.text.strip()
        compact = re.sub(r"[\s\(\)\（\）\[\]【】\<\>《》]+", "", raw)
        if not compact or len(compact) > 10:
            continue
        coords = blk.screen_bbox or blk.bbox
        if not coords or len(coords) != 4:
            continue

        for kw_idx, kw in enumerate(cleaned_kws):
            if compact == kw:
                candidates.append((0, kw_idx, blk))
                break
            if kw in compact and len(compact) <= len(kw) + 3:
                candidates.append((1, kw_idx, blk))
                break

    if not candidates:
        return None

    candidates.sort(key=lambda item: (item[0], item[1], -item[2].bbox[1]))
    best_blk = candidates[0][2]
    coords = best_blk.screen_bbox or best_blk.bbox
    return Rect(x1=int(coords[0]), y1=int(coords[1]), x2=int(coords[2]), y2=int(coords[3]))
