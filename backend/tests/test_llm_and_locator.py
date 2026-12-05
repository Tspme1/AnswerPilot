"""Unit tests for LLM response parsing and smart/hybrid/preset option locator."""

from app.engines.llm_engine import parse_llm_questions_response
from app.engines.locator import locate_action_button_in_blocks, locate_question_targets
from app.models.schemas import (
    AppSettings,
    ClickStrategy,
    LocateMode,
    OCRBlock,
    ProfileConfig,
    QuestionType,
    Rect,
    SolvedQuestion,
)


def test_parse_exam_mixed_questions_json():
    raw = """```json
    {
      "questions": [
        {
          "question_index": 1,
          "question_type": "single",
          "stem": "中国的首都是？",
          "is_complete": true,
          "answers": ["B"],
          "matched_block_ids": [2],
          "reasoning": "北京是首都"
        },
        {
          "question_index": 2,
          "question_type": "multiple",
          "stem": "以下属于编程语言的是？",
          "is_complete": true,
          "answers": ["A", "B", "D"],
          "matched_block_ids": [5, 6, 8],
          "reasoning": "Python/TS/Rust 均为编程语言"
        },
        {
          "question_index": 3,
          "question_type": "judge",
          "stem": "2 是最小质数",
          "is_complete": false,
          "answers": ["对"],
          "reasoning": "底部截断"
        }
      ]
    }
    ```"""
    qs = parse_llm_questions_response(raw, exam_mode=True)
    assert len(qs) == 3
    assert qs[0].question_type == QuestionType.SINGLE
    assert qs[0].answers == ["B"]
    assert qs[1].question_type == QuestionType.MULTIPLE
    assert qs[1].answers == ["A", "B", "D"]
    assert qs[2].question_type == QuestionType.JUDGE
    assert qs[2].is_complete is False


def test_smart_locate_by_block_id_and_hybrid_vlm_fallback():
    origin = Rect(x1=100, y1=100, x2=900, y2=700)
    blocks = [
        OCRBlock(id=0, text="1. 测试题目", bbox=[20, 20, 300, 45], screen_bbox=[120, 120, 400, 145]),
        OCRBlock(id=1, text="A. 苹果", bbox=[30, 70, 200, 96], screen_bbox=[130, 170, 300, 196]),
        OCRBlock(id=2, text="B. 香蕉", bbox=[30, 110, 200, 136], screen_bbox=[130, 210, 300, 236]),
    ]
    profile = ProfileConfig(id="p1", name="Test")
    settings = AppSettings(
        click_strategy=ClickStrategy.SMART_LOCATE,
        locate_auto_linked=False,
        locate_mode=LocateMode.LOCAL_OCR,
    )

    q = SolvedQuestion(
        question_index=1,
        question_type=QuestionType.SINGLE,
        stem="测试题目",
        answers=["B"],
        matched_block_ids=[2],
    )
    targets = locate_question_targets(q, profile, settings, ocr_blocks=blocks, origin_rect=origin)
    assert len(targets) == 1
    assert 130 <= targets[0].x1 <= targets[0].x2 <= 300
    assert targets[0].y1 == 210

    # Hybrid fallback to VLM normalized coordinates when option is pure image (no OCR blocks)
    settings_hybrid = AppSettings(
        click_strategy=ClickStrategy.SMART_LOCATE,
        locate_auto_linked=False,
        locate_mode=LocateMode.HYBRID_VLM_OCR,
    )
    q_img = SolvedQuestion(
        question_index=2,
        question_type=QuestionType.SINGLE,
        answers=["A"],
        vision_coords=[[500, 500]],
    )
    vlm_targets = locate_question_targets(
        q_img, profile, settings_hybrid, ocr_blocks=[], origin_rect=origin
    )
    assert len(vlm_targets) == 1
    assert 480 <= vlm_targets[0].x1 <= 500
    assert 380 <= vlm_targets[0].y1 <= 400


def test_preset_box_location_multi_select():
    profile = ProfileConfig(
        id="p2",
        name="Preset",
        option_regions={
            "A": Rect(x1=100, y1=200, x2=300, y2=240),
            "C": Rect(x1=100, y1=300, x2=300, y2=340),
        },
    )
    settings = AppSettings(click_strategy=ClickStrategy.PRESET_BOX)
    q = SolvedQuestion(question_type=QuestionType.MULTIPLE, answers=["A", "C"])
    targets = locate_question_targets(q, profile, settings)
    assert len(targets) == 2
    assert targets[0].y1 == 200
    assert targets[1].y1 == 300


def test_default_deepseek_flash_and_action_button_locator():
    default_cfg = AppSettings()
    assert default_cfg.deepseek_model == "deepseek-flash"

    blocks = [
        OCRBlock(id=0, text="请仔细阅读解析后点击关闭按钮继续学习", bbox=[20, 20, 400, 44], screen_bbox=[120, 120, 500, 144]),
        OCRBlock(id=1, text="答案解析：水分子由两个氢原子和一个氧原子构成", bbox=[20, 60, 460, 84], screen_bbox=[120, 160, 560, 184]),
        OCRBlock(id=2, text="关闭", bbox=[360, 220, 440, 252], screen_bbox=[460, 320, 540, 352]),
        OCRBlock(id=3, text="提交答案", bbox=[180, 220, 280, 252], screen_bbox=[280, 320, 380, 352]),
    ]
    close_rect = locate_action_button_in_blocks(blocks, ["关闭", "下一题", "继续学习"])
    assert close_rect is not None
    assert close_rect.x1 == 460 and close_rect.y1 == 320

    submit_rect = locate_action_button_in_blocks(blocks, ["提交", "确认", "提交答案"])
    assert submit_rect is not None
    assert submit_rect.x1 == 280 and submit_rect.y1 == 320


def test_locator_returns_full_letter_and_text_rectangle():
    # Case 1: single block "B. 香蕉" -> full box returned (not narrowed sliver)
    blocks_single = [
        OCRBlock(id=1, text="B. 香蕉水果选项", bbox=[30, 110, 260, 138], screen_bbox=[130, 210, 360, 238]),
    ]
    profile = ProfileConfig(id="p1", name="Test")
    settings = AppSettings(
        click_strategy=ClickStrategy.SMART_LOCATE,
        locate_auto_linked=False,
        locate_mode=LocateMode.LOCAL_OCR,
    )
    q = SolvedQuestion(question_index=1, answers=["B"], matched_block_ids=[1])
    rects = locate_question_targets(q, profile, settings, ocr_blocks=blocks_single)
    assert len(rects) == 1
    assert (rects[0].x1, rects[0].x2) == (130, 360)

    # Case 2: OCR split "B." and "北京首都" into two same-row blocks -> merged into one full rectangle
    blocks_split = [
        OCRBlock(id=1, text="B.", bbox=[30, 110, 56, 138], screen_bbox=[130, 210, 156, 238]),
        OCRBlock(id=2, text="北京首都", bbox=[68, 110, 210, 138], screen_bbox=[168, 210, 310, 238]),
    ]
    rects2 = locate_question_targets(q, profile, settings, ocr_blocks=blocks_split)
    assert len(rects2) == 1
    assert (rects2[0].x1, rects2[0].x2) == (130, 310)


def test_parse_empty_exam_questions_returns_empty_list():
    assert parse_llm_questions_response('{"questions": []}', exam_mode=True) == []
    assert parse_llm_questions_response("", exam_mode=True) == []
    assert parse_llm_questions_response("   ", exam_mode=False) == []


def test_inline_multi_option_slicing_and_sequential_y_floor():
    blocks = [
        OCRBlock(id=1, text="1. 第一题题干", bbox=[10, 50, 200, 70], screen_bbox=[110, 150, 300, 170]),
        OCRBlock(id=2, text="C. 第一题C项", bbox=[120, 80, 210, 100], screen_bbox=[220, 180, 310, 200]),
        OCRBlock(id=3, text="B. 0 C. + ∞", bbox=[70, 480, 190, 500], screen_bbox=[170, 580, 290, 600]),
    ]
    profile = ProfileConfig(id="p1", name="Exam")
    settings = AppSettings(
        click_strategy=ClickStrategy.SMART_LOCATE,
        locate_auto_linked=False,
        locate_mode=LocateMode.VISION_COORDS,
    )
    q5 = SolvedQuestion(
        question_index=5,
        stem="求积分",
        answers=["C"],
        matched_option_texts=["C. +∞"],
    )
    rects = locate_question_targets(
        q5,
        profile,
        settings,
        ocr_blocks=blocks,
        origin_rect=Rect(x1=100, y1=100, x2=520, y2=652),
        force_smart=True,
        min_y_floor=410,
    )
    assert len(rects) == 1
    # Must match block 3 (y=580..600), NOT block 2 (y=180..200), and slice onto right-half C portion!
    assert rects[0].y1 == 580
    assert rects[0].x1 >= 210
    assert rects[0].x2 == 290


def test_split_matched_block_ids_for_single_choice_merge_into_one_click():
    blocks = [
        OCRBlock(id=30, text="B.", bbox=[100, 200, 146, 218], screen_bbox=[1291, 892, 1337, 910]),
        OCRBlock(id=33, text="1/9", bbox=[155, 211, 182, 233], screen_bbox=[1346, 903, 1373, 925]),
    ]
    profile = ProfileConfig(id="p1", name="Exam")
    settings = AppSettings(
        click_strategy=ClickStrategy.SMART_LOCATE,
        locate_auto_linked=False,
        locate_mode=LocateMode.LOCAL_OCR,
    )
    q = SolvedQuestion(question_index=4, answers=["B"], matched_block_ids=[30, 33])
    rects = locate_question_targets(q, profile, settings, ocr_blocks=blocks, force_smart=True)
    # Must merge adjacent letter + content into ONE rectangle -> clicks ONCE, not twice!
    assert len(rects) == 1
    assert (rects[0].x1, rects[0].y1, rects[0].x2, rects[0].y2) == (1291, 892, 1373, 925)


def test_multiselect_adjacent_and_inline_options_never_merge_or_leak_to_next_question():
    # Reproduces user's 13:50:31 yellow Q4 (CD on same inline block 19) + Q5 (D on block 24)
    blocks = [
        OCRBlock(id=17, text="3.马克思恩格斯最重要的理论奉献是( CD )", bbox=[165, 550, 553, 570], screen_bbox=[654, 850, 1042, 870]),
        OCRBlock(id=19, text="A. 辩证法 B. 劳动价值论 C. 唯物史观 D. 剩余价值学说", bbox=[183, 603, 778, 627], screen_bbox=[672, 903, 1267, 927]),
        OCRBlock(id=20, text="4. 下面对马克思主义的表述是( ABCD )", bbox=[164, 659, 579, 682], screen_bbox=[653, 959, 1068, 982]),
        OCRBlock(id=21, text="A. 是马恩创立并由后继者不停发展的理论", bbox=[184, 716, 569, 735], screen_bbox=[673, 1016, 1058, 1035]),
        OCRBlock(id=22, text="B. 是无产阶级解放和全人类解放的理论", bbox=[183, 769, 550, 792], screen_bbox=[672, 1069, 1039, 1092]),
        OCRBlock(id=23, text="C. 是无产阶级科学的世界观与措施论", bbox=[183, 824, 528, 847], screen_bbox=[672, 1124, 1017, 1147]),
        OCRBlock(id=24, text="D. 是有关自然、社会和思维发展的一般规律的学说", bbox=[183, 880, 652, 900], screen_bbox=[672, 1180, 1141, 1200]),
    ]
    profile = ProfileConfig(id="p1", name="Exam")
    settings = AppSettings(
        click_strategy=ClickStrategy.SMART_LOCATE,
        locate_auto_linked=False,
        locate_mode=LocateMode.HYBRID_VLM_OCR,
    )
    q4 = SolvedQuestion(
        question_index=4,
        question_type=QuestionType.MULTIPLE,
        stem="3. 马克思恩格斯最重要的理论奉献是",
        answers=["C", "D"],
        matched_block_ids=[19, 19],
    )
    q5 = SolvedQuestion(
        question_index=5,
        question_type=QuestionType.MULTIPLE,
        stem="4. 下面对马克思主义的表述是",
        answers=["A", "B", "C", "D"],
        matched_block_ids=[21, 22, 23, 24],
    )

    rects_q4 = locate_question_targets(q4, profile, settings, ocr_blocks=blocks, next_question=q5, force_smart=True)
    # Q4 must get 2 distinct sliced rects BOTH on y=903..927 (NEVER merging C+D and NEVER leaking to Q5's D at y=1180!)
    assert len(rects_q4) == 2
    assert rects_q4[0].y1 == 903 and rects_q4[1].y1 == 903
    assert rects_q4[0].x2 <= rects_q4[1].x1 + 2

    rects_q5 = locate_question_targets(q5, profile, settings, ocr_blocks=blocks, force_smart=True)
    # Q5 must get 4 distinct rects (NEVER merging vertically stacked A and B!)
    assert len(rects_q5) == 4
    assert [r.y1 for r in rects_q5] == [1016, 1069, 1124, 1180]




