"""Unit tests for popup detection, exam deduplication, and humanized/fast mouse geometry."""

from app.engines.mouse_controller import generate_bezier_path, sample_gaussian_point
from app.engines.workflows import (
    build_effective_post_answer_steps,
    is_popup_question_detected,
    is_stem_already_answered,
    normalize_stem_fingerprint,
)
from app.models.schemas import PostAnswerMode, PostAnswerStep, ProfileConfig, Rect


def test_popup_trigger_ignores_video_subtitles_and_catches_quiz():
    # Normal lecture subtitle should NOT trigger
    ok, _ = is_popup_question_detected(
        "今天我们来讲解微积分的基本定理和导数定义",
        keywords=["请选择", "提交", "单选题"],
        min_options=2,
    )
    assert ok is False

    # Quiz popup with A/B options MUST trigger
    ok2, reason2 = is_popup_question_detected(
        "随堂测验：水的化学式是？\nA. CO2\nB. H2O\nC. O2",
        keywords=["请选择", "提交"],
        min_options=2,
    )
    assert ok2 is True
    assert "选项" in reason2

    # Judge popup MUST trigger
    ok3, _ = is_popup_question_detected(
        "判断题：地球围绕太阳公转\n正确\n错误",
        keywords=["提交"],
        min_options=2,
    )
    assert ok3 is True


def test_exam_stem_deduplication():
    from app.engines.workflows import normalize_options_fingerprint

    fp1 = normalize_stem_fingerprint("1. 计算机内存 RAM 的中文全称是？")
    assert fp1 == "计算机内存ram的中文全称是"

    answered = [fp1]
    # Same question slightly differently OCR'd (missing question number / extra space)
    assert is_stem_already_answered("计算机内存 RAM 的中文全称是?", answered, threshold=0.82) is True
    # Completely different question
    assert is_stem_already_answered("2. 世界上面积最大的海洋是？", answered, threshold=0.82) is False

    # Regression: real twin questions ("第一方面" vs "第二个方面") MUST NOT collide!
    q2_stem = "对哲学基本问题第一方面的不同回答是划分（）的标准。"
    q3_stem = "对哲学基本问题第二个方面的不同回答是划分（）的标准。"
    q2_fp = normalize_stem_fingerprint(q2_stem)
    assert is_stem_already_answered(q2_stem, [q2_fp], threshold=0.82) is True
    assert is_stem_already_answered(q3_stem, [q2_fp], threshold=0.82) is False

    # Polarity twin questions ("属于" vs "不属于") MUST NOT collide!
    p_pos = normalize_stem_fingerprint("下列选项中属于唯物主义观点的是（）")
    assert is_stem_already_answered("下列选项中不属于唯物主义观点的是（）", [p_pos], threshold=0.82) is False

    # Identical generic stems with completely different options MUST NOT collide!
    gen_stem = "下列说法中正确的是（）"
    gen_fp = normalize_stem_fingerprint(gen_stem)
    opt_a = normalize_options_fingerprint(["A. 地球是圆的", "B. 太阳绕地球转"])
    assert (
        is_stem_already_answered(
            gen_stem,
            [gen_fp],
            threshold=0.82,
            options=["A. 水的化学式是H2O", "B. 氧气是液体"],
            answered_options_fingerprints=[opt_a],
        )
        is False
    )
    assert (
        is_stem_already_answered(
            gen_stem,
            [gen_fp],
            threshold=0.82,
            options=["A. 地球是圆的", "B. 太阳绕地球转"],
            answered_options_fingerprints=[opt_a],
        )
        is True
    )


def test_gaussian_random_point_stays_strictly_inside_box():
    box = Rect(x1=200, y1=400, x2=460, y2=450)
    points = [sample_gaussian_point(box, safe_margin_ratio=0.65) for _ in range(200)]
    for x, y in points:
        assert box.x1 < x < box.x2
        assert box.y1 < y < box.y2
    # Must show real randomness (not fixed center)
    assert len(set(points)) > 20


def test_bezier_path_ends_at_exact_target():
    path = generate_bezier_path((100, 100), (620, 480), steps=25)
    assert len(path) == 25
    assert path[-1] == (620, 480)


def test_post_answer_preset_and_custom_pipeline():
    p_none = ProfileConfig(id="p1", name="None", post_answer_mode=PostAnswerMode.NONE)
    assert build_effective_post_answer_steps(p_none) == []

    p_two = ProfileConfig(
        id="p2",
        name="TwoStep",
        post_answer_mode=PostAnswerMode.SUBMIT_THEN_CLOSE,
        submit_delay_sec=0.5,
        close_delay_sec=1.2,
    )
    two_steps = build_effective_post_answer_steps(p_two)
    assert len(two_steps) == 2
    assert two_steps[0].delay_sec == 0.5
    assert two_steps[1].delay_sec == 1.2

    p_custom = ProfileConfig(
        id="p3",
        name="Custom3",
        post_answer_mode=PostAnswerMode.CUSTOM,
        post_answer_steps=[
            PostAnswerStep(id="s1", name="提交答案", delay_sec=0.4, keywords=["提交"]),
            PostAnswerStep(id="s2", name="跳过步", delay_sec=0.5, enabled=False),
            PostAnswerStep(id="s3", name="关闭讲解", delay_sec=1.5, keywords=["关闭"]),
            PostAnswerStep(id="s4", name="继续播放", delay_sec=0.8, keywords=["继续"]),
        ],
    )
    custom_steps = build_effective_post_answer_steps(p_custom)
    assert [s.name for s in custom_steps] == ["提交答案", "关闭讲解", "继续播放"]


def test_exam_humanized_mode_paces_clicks_between_questions(tmp_path):
    from app.core.config_store import ConfigStore
    from app.engines.workflows import WorkflowOrchestrator
    from app.models.schemas import AppSettings, ClickMotionMode, Rect, SolvedQuestion

    store = ConfigStore(tmp_path)
    orch = WorkflowOrchestrator(store, emit_event=lambda *_args, **_kw: None)
    clicked_labels = []
    slept_durations = []

    orch.mouse.click_rect = lambda rect, settings, label="": clicked_labels.append(label) or ((rect.x1 + rect.x2) // 2, (rect.y1 + rect.y2) // 2)
    orch._sleep_interruptible = lambda sec: slept_durations.append(sec) or True

    profile = ProfileConfig(
        id="exam1",
        name="Exam",
        exam_human_delay_min=2.0,
        exam_human_delay_max=3.5,
    )
    settings = AppSettings(click_motion_mode=ClickMotionMode.HUMANIZED)
    questions = [
        SolvedQuestion(question_index=1, answers=["C"], target_boxes=[Rect(x1=10, y1=10, x2=50, y2=30)]),
        SolvedQuestion(question_index=2, answers=["D"], target_boxes=[Rect(x1=10, y1=60, x2=50, y2=80)]),
        SolvedQuestion(question_index=3, answers=["B"], target_boxes=[Rect(x1=10, y1=110, x2=50, y2=130)]),
    ]
    count = orch._click_questions(questions, profile, settings, exam_mode=True)
    assert count == 3
    assert clicked_labels == ["Q1:C", "Q2:D", "Q3:B"]
    # 3 questions -> exactly 2 inter-question humanized pauses, each strictly within [2.0, 3.5]
    assert len(slept_durations) == 2
    assert all(2.0 <= d <= 3.5 for d in slept_durations)


def test_single_solve_logs_error_instead_of_silent_crash(tmp_path):
    from PIL import Image
    from app.core.config_store import ConfigStore
    from app.engines import workflows as wf_mod
    from app.engines.workflows import WorkflowOrchestrator
    from app.models.schemas import Rect

    store = ConfigStore(tmp_path)
    profile = store.get_active_profile()
    profile.question_region = Rect(x1=0, y1=0, x2=200, y2=120)
    store.upsert_profile(profile)

    logs = []
    orch = WorkflowOrchestrator(
        store,
        emit_event=lambda ev, data: logs.append(data) if ev == "log" else None,
    )
    orig_capture = wf_mod.capture_region
    wf_mod.capture_region = lambda _rect: Image.new("RGB", (200, 120), (255, 255, 255))
    orch.solve_capture = lambda *_a, **_kw: (_ for _ in ()).throw(RuntimeError("模拟 API 超时 504"))
    try:
        res = orch.run_single_solve(auto_click=False)
    finally:
        wf_mod.capture_region = orig_capture

    assert res.ok is False
    assert "模拟 API 超时 504" in res.message
    assert any(l.get("level") == "error" and "模拟 API 超时 504" in l.get("message", "") for l in logs)


def test_exam_click_once_relocate_once_handles_shift_and_vanished_question(tmp_path):
    from PIL import Image
    from app.core.config_store import ConfigStore
    from app.engines import workflows as wf_mod
    from app.engines.workflows import WorkflowOrchestrator
    from app.models.schemas import (
        AppSettings,
        ClickMotionMode,
        LocateMode,
        OCRBlock,
        OCRResult,
        Rect,
        SolvedQuestion,
    )

    store = ConfigStore(tmp_path)
    orch = WorkflowOrchestrator(store, emit_event=lambda *_a, **_kw: None)
    orch._sleep_interruptible = lambda _sec: True

    region = Rect(x1=100, y1=100, x2=700, y2=600)
    # Initial frame before clicking Q1
    img_initial = Image.new("RGB", (600, 500), (255, 255, 255))
    # Shifted frame after clicking Q1 (e.g. Q1 expanded explanation, pushing Q2 down +90px and Q3 off-screen)
    img_shifted = Image.new("RGB", (600, 500), (240, 244, 250))

    capture_state = {"after_q1": False, "ocr_calls": 0}
    orig_capture = wf_mod.capture_region
    wf_mod.capture_region = lambda _r: img_shifted if capture_state["after_q1"] else img_initial

    class FakePaddle:
        def recognize(self, image, need_location=True, origin_rect=None):
            capture_state["ocr_calls"] += 1
            # Shifted frame: Q2 moved from y=220 -> y=310 (+90px), Q3 vanished off-screen!
            return OCRResult(
                provider="fake_paddle",
                full_text="2. 设数列均为非负数列\nD. 数列发散",
                has_location=True,
                blocks=[
                    OCRBlock(id=1, text="2. 设数列均为非负数列", bbox=[20, 260, 320, 282], screen_bbox=[120, 360, 420, 382]),
                    OCRBlock(id=2, text="D. 数列发散", bbox=[20, 300, 180, 324], screen_bbox=[120, 400, 280, 424]),
                ],
            )

    orch.ocr_manager.get_paddle = lambda _settings: FakePaddle()

    clicked = []

    def fake_click(rect, settings, label=""):
        cx, cy = (rect.x1 + rect.x2) // 2, (rect.y1 + rect.y2) // 2
        clicked.append((label, cx, cy))
        if label.startswith("Q1:"):
            capture_state["after_q1"] = True
        return (cx, cy)

    orch.mouse.click_rect = fake_click

    profile = ProfileConfig(id="exam1", name="Exam", exam_relocate_per_click=True)
    settings = AppSettings(
        locate_auto_linked=False,
        locate_mode=LocateMode.LOCAL_OCR,
        click_motion_mode=ClickMotionMode.FAST_TELEPORT,
    )
    q1 = SolvedQuestion(
        question_index=1,
        stem="1. 当x趋近于0时的无穷小量",
        answers=["C"],
        matched_option_texts=["C. sinx/sqrt(x)"],
        target_boxes=[Rect(x1=120, y1=160, x2=220, y2=184)],
    )
    q2 = SolvedQuestion(
        question_index=2,
        stem="2. 设数列均为非负数列",
        answers=["D"],
        matched_option_texts=["D. 数列发散"],
        # Stale box before shift was y=310..334; shifted box is y=400..424 (+90px)
        target_boxes=[Rect(x1=120, y1=310, x2=280, y2=334)],
    )
    q3 = SolvedQuestion(
        question_index=3,
        stem="3. 设函数在闭区间连续的间断点类型",
        answers=["B"],
        matched_option_texts=["B. 可去间断点"],
        target_boxes=[Rect(x1=120, y1=450, x2=260, y2=474)],
    )

    try:
        count = orch._click_questions(
            [q1, q2, q3],
            profile,
            settings,
            exam_mode=True,
            region=region,
            ref_img=img_initial,
        )
    finally:
        wf_mod.capture_region = orig_capture

    # Q1 clicked at original position; Q2 re-located and clicked at shifted y=412; Q3 vanished -> safely skipped!
    assert count == 2
    assert capture_state["ocr_calls"] == 2  # Re-recognized before Q2 AND before Q3
    assert clicked == [("Q1:C", 170, 172), ("Q2:D", 200, 412)]
    assert q1.clicked is True
    assert q2.clicked is True
    assert q3.clicked is False
    assert q3.skipped_reason and "跳过" in q3.skipped_reason


def test_secondary_monitor_negative_coords_no_false_failsafe_and_move_away():
    from app.engines import mouse_controller as mc_mod
    from app.engines.mouse_controller import MouseController
    from app.models.schemas import AppSettings, ClickMotionMode, Rect

    ctrl = MouseController()
    orig_pos = mc_mod.pyautogui.position
    orig_move = mc_mod.pyautogui.moveTo
    orig_vbounds = mc_mod._get_virtual_screen_bounds
    moved_to = []

    try:
        # Left secondary monitor has negative X/Y coordinates (-1920..0, -200..880)
        mc_mod.pyautogui.position = lambda: (-960, -100)
        ctrl._check_failsafe()  # MUST NOT raise InterruptedError!

        # Primary monitor top-left corner [0..2, 0..2] MUST still raise InterruptedError
        mc_mod.pyautogui.position = lambda: (1, 1)
        try:
            ctrl._check_failsafe()
            assert False, "Expected primary top-left corner to trigger failsafe"
        except InterruptedError:
            pass

        ctrl.abort_event.clear()
        # Virtual bounds spanning secondary (-1920, -200) + primary (1920, 1080) -> total (3840 x 1280)
        mc_mod._get_virtual_screen_bounds = lambda: (-1920, -200, 3840, 1280)
        mc_mod.pyautogui.position = lambda: (-960, 100)
        mc_mod.pyautogui.moveTo = lambda x, y: moved_to.append((x, y))

        sec_region = Rect(x1=-1600, y1=-100, x2=-800, y2=400)
        settings = AppSettings(
            click_motion_mode=ClickMotionMode.FAST_TELEPORT,
            mouse_move_away_after_click=True,
        )
        ctrl.move_away_from_region(sec_region, settings)
        assert len(moved_to) == 1
        px, py = moved_to[0]
        # Parked just outside sec_region.x2 (-800 + 18..45), NOT clamped to >= 0!
        assert -785 <= px <= -750
        assert -170 <= py <= 1050
    finally:
        mc_mod.pyautogui.position = orig_pos
        mc_mod.pyautogui.moveTo = orig_move
        mc_mod._get_virtual_screen_bounds = orig_vbounds


def test_continuous_mode_hard_stops_with_error_after_two_stuck_solves(tmp_path):
    from PIL import Image, ImageDraw
    from app.core.config_store import ConfigStore
    from app.engines import workflows as wf_mod
    from app.engines.workflows import WorkflowOrchestrator
    from app.models.schemas import EngineStatus, OCRResult, Rect, SolvedQuestion

    store = ConfigStore(tmp_path)
    profile = store.get_active_profile()
    profile.question_region = Rect(x1=0, y1=0, x2=240, y2=160)
    profile.wait_for_change = True
    profile.loop_delay = 0.2
    store.upsert_profile(profile)

    events = []
    orch = WorkflowOrchestrator(store, emit_event=lambda ev, data: events.append((ev, data)))
    orch._sleep_interruptible = lambda _sec: True
    orch.mouse.click_rect = lambda rect, _s, label="": (120, 80)
    orch.mouse.move_away_from_region = lambda _r, _s: None

    # Create two images with slightly shifted corner pixels (e.g. ticking timer -> SSIM < 0.98)
    def make_frame(tick: int) -> Image.Image:
        img = Image.new("RGB", (240, 160), (255, 255, 255))
        draw = ImageDraw.Draw(img)
        draw.rectangle([10, 10, 220, 40], fill=(20 + tick * 60, 30, 40))
        return img

    frames = [make_frame(0), make_frame(1), make_frame(1), make_frame(2)]
    idx_box = {"i": 0}
    orig_capture = wf_mod.capture_region

    def fake_capture(_rect):
        i = min(idx_box["i"], len(frames) - 1)
        idx_box["i"] += 1
        return frames[i]

    wf_mod.capture_region = fake_capture

    solve_calls = {"n": 0}

    def fake_solve(_img, _region, _prof, _set, **_kw):
        solve_calls["n"] += 1
        q = SolvedQuestion(
            question_index=1,
            stem="1. 马克思指出全部哲学重大的基本问题是？",
            options=["A. 物质和意识的关系", "B. 思维和存在的关系"],
            answers=["B"],
            target_boxes=[Rect(x1=10, y1=60, x2=100, y2=90)],
        )
        return OCRResult(provider="fake", full_text=q.stem, blocks=[]), [q], ""

    orch.solve_capture = fake_solve
    try:
        orch._run_loop()
    finally:
        wf_mod.capture_region = orig_capture

    assert solve_calls["n"] == 2
    assert orch.status == EngineStatus.ERROR
    assert orch.metrics.errors == 1
    assert any(ev == "toast" and d.get("type") == "error" for ev, d in events)
    assert any(ev == "sound" and d.get("kind") == "error" for ev, d in events)


def test_continuous_mode_hard_stops_after_two_empty_answers(tmp_path):
    from PIL import Image, ImageDraw
    from app.core.config_store import ConfigStore
    from app.engines import workflows as wf_mod
    from app.engines.workflows import WorkflowOrchestrator
    from app.models.schemas import EngineStatus, OCRResult, Rect, SolvedQuestion

    store = ConfigStore(tmp_path)
    profile = store.get_active_profile()
    profile.question_region = Rect(x1=0, y1=0, x2=240, y2=160)
    profile.wait_for_change = False
    profile.loop_delay = 0.2
    store.upsert_profile(profile)

    orch = WorkflowOrchestrator(store, emit_event=lambda *_a, **_kw: None)
    orch._sleep_interruptible = lambda _sec: True
    orch.mouse.move_away_from_region = lambda _r, _s: None

    counter = {"i": 0}
    orig_capture = wf_mod.capture_region

    def fake_capture(_rect):
        counter["i"] += 1
        img = Image.new("RGB", (240, 160), (255, 255, 255))
        ImageDraw.Draw(img).rectangle([0, 0, 200, 100], fill=(counter["i"] * 90, 20, 20))
        return img

    wf_mod.capture_region = fake_capture
    solve_calls = {"n": 0}

    def fake_solve(_img, _region, _prof, _set, **_kw):
        solve_calls["n"] += 1
        q = SolvedQuestion(question_index=1, stem=f"乱码文本 {solve_calls['n']}", answers=[])
        return OCRResult(provider="fake", full_text="", blocks=[]), [q], ""

    orch.solve_capture = fake_solve
    try:
        orch._run_loop()
    finally:
        wf_mod.capture_region = orig_capture

    assert solve_calls["n"] == 2
    assert orch.status == EngineStatus.ERROR
    assert orch.metrics.errors == 1


def test_popup_watch_mode_hard_stops_after_two_stuck_solves_despite_video_motion(tmp_path):
    from PIL import Image, ImageDraw
    from app.core.config_store import ConfigStore
    from app.engines import workflows as wf_mod
    from app.engines.workflows import WorkflowOrchestrator
    from app.models.schemas import EngineStatus, OCRResult, Rect, SolvedQuestion, WorkMode

    store = ConfigStore(tmp_path)
    profile = store.get_active_profile()
    profile.work_mode = WorkMode.POPUP_WATCH
    profile.question_region = Rect(x1=0, y1=0, x2=300, y2=200)
    store.upsert_profile(profile)

    events = []
    orch = WorkflowOrchestrator(store, emit_event=lambda ev, data: events.append((ev, data)))
    orch._sleep_interruptible = lambda _sec: True
    orch.mouse.click_rect = lambda rect, _s, label="": (100, 80)
    orch.mouse.move_away_from_region = lambda _r, _s: None

    # Video plays behind popup (SSIM drops < 0.90), and OCR jitters by 1 punctuation character
    frame_idx = {"i": 0}
    orig_capture = wf_mod.capture_region

    def fake_capture(_rect):
        frame_idx["i"] += 1
        img = Image.new("RGB", (300, 200), (frame_idx["i"] * 40 % 255, 50, 80))
        ImageDraw.Draw(img).rectangle([20, 20, 250, 150], fill=(255, 255, 255))
        return img

    wf_mod.capture_region = fake_capture

    class FakePaddle:
        def __init__(self):
            self.calls = 0

        def recognize(self, image, need_location=True, origin_rect=None):
            self.calls += 1
            punct = "?" if self.calls % 2 == 1 else "？"
            return OCRResult(
                provider="fake_paddle",
                full_text=f"随堂测验：水的化学式是什么{punct}\nA. H2O\nB. CO2",
                has_location=True,
                blocks=[],
            )

    orch.ocr_manager.get_paddle = lambda _s: FakePaddle()
    solve_calls = {"n": 0}

    def fake_solve(_img, _region, _prof, _set, **_kw):
        solve_calls["n"] += 1
        q = SolvedQuestion(
            question_index=1,
            stem="随堂测验：水的化学式是什么？",
            options=["A. H2O", "B. CO2"],
            answers=["A"],
            target_boxes=[Rect(x1=30, y1=80, x2=120, y2=110)],
        )
        return OCRResult(provider="fake", full_text=q.stem, blocks=[]), [q], ""

    orch.solve_capture = fake_solve
    try:
        orch._run_loop()
    finally:
        wf_mod.capture_region = orig_capture

    assert solve_calls["n"] == 2
    assert orch.status == EngineStatus.ERROR
    assert orch.metrics.errors == 1
    assert any(ev == "toast" and d.get("type") == "error" for ev, d in events)
    assert any(ev == "sound" and d.get("kind") == "error" for ev, d in events)




