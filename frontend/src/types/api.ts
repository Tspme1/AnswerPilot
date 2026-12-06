export type WorkMode = 'continuous' | 'popup_watch' | 'exam_scroll';
export type RecognitionMode = 'paddle_ocr' | 'cloud_ocr' | 'vision_direct';
export type LocateMode = 'local_ocr' | 'cloud_ocr_loc' | 'vision_coords' | 'hybrid_vlm_ocr';
export type ClickStrategy = 'preset_box' | 'smart_locate';
export type ClickMotionMode = 'humanized' | 'fast_teleport';
export type CloudOCRType = 'baidu' | 'openai_compatible' | 'custom_http';
export type QuestionType = 'single' | 'multiple' | 'judge' | 'unknown';
export type PostAnswerMode =
  | 'none'
  | 'submit_only'
  | 'close_only'
  | 'submit_then_close'
  | 'custom';
export type EngineStatus = 'idle' | 'running' | 'watching' | 'paused' | 'stopping' | 'error';

export interface PostAnswerStep {
  id: string;
  name: string;
  delay_sec: number;
  rect: Rect | null;
  keywords: string[];
  enabled: boolean;
}

export interface Rect {
  x1: number;
  y1: number;
  x2: number;
  y2: number;
  dpi_scale?: number;
}

export interface OCRBlock {
  id: number;
  text: string;
  bbox: [number, number, number, number];
  screen_bbox?: [number, number, number, number] | null;
  confidence: number;
}

export interface OCRResult {
  provider: string;
  full_text: string;
  blocks: OCRBlock[];
  has_location: boolean;
  elapsed_ms: number;
}

export interface ProfileConfig {
  id: string;
  name: string;
  description: string;
  work_mode: WorkMode;
  question_region: Rect | null;
  option_labels: string[];
  option_regions: Record<string, Rect>;
  submit_button: Rect | null;
  close_button: Rect | null;
  scroll_region: Rect | null;

  post_answer_mode: PostAnswerMode;
  submit_delay_sec: number;
  close_delay_sec: number;
  smart_detect_action_buttons: boolean;
  submit_button_keywords: string[];
  close_button_keywords: string[];
  post_answer_steps: PostAnswerStep[];

  loop_delay: number;
  wait_for_change: boolean;
  same_text_threshold: number;

  watch_interval: number;
  popup_keywords: string[];
  popup_min_options: number;
  popup_cooldown_sec: number;

  scroll_clicks: number;
  scroll_wait_sec: number;
  exam_human_delay_min: number;
  exam_human_delay_max: number;
  exam_relocate_per_click?: boolean;
  exam_similarity_threshold: number;
  exam_bottom_ssim_threshold: number;
  exam_bottom_stop_count: number;
}

export interface AppSettings {
  active_profile_id: string;

  recognition_mode: RecognitionMode;
  locate_mode: LocateMode;
  locate_auto_linked: boolean;
  click_strategy: ClickStrategy;
  fallback_to_preset: boolean;
  click_option_bias_x: number;

  click_motion_mode: ClickMotionMode;
  mouse_duration_min: number;
  mouse_duration_max: number;
  mouse_safe_margin_ratio: number;
  mouse_move_away_after_click: boolean;
  multi_select_delay_min: number;
  multi_select_delay_max: number;
  post_answer_submit_delay: number;

  paddle_lang: string;
  paddle_use_gpu: boolean;
  paddle_auto_load: boolean;

  cloud_ocr_type: CloudOCRType;
  baidu_api_key: string;
  baidu_secret_key: string;

  openai_ocr_api_key: string;
  openai_ocr_api_url: string;
  openai_ocr_model: string;

  custom_ocr_url: string;
  custom_ocr_method: string;
  custom_ocr_headers: Record<string, string>;
  custom_ocr_image_field: string;
  custom_ocr_text_path: string;
  custom_ocr_blocks_path: string;

  deepseek_api_key: string;
  deepseek_api_url: string;
  deepseek_model: string;

  vision_use_same_provider: boolean;
  vision_api_key: string;
  vision_api_url: string;
  vision_model: string;
  llm_temperature: number;
  llm_timeout_sec: number;
  llm_enable_thinking?: boolean;
  auto_include_reasoning?: boolean;

  theme: 'light' | 'dark';
  show_click_overlay: boolean;
  sound_enabled: boolean;
  sound_volume: number;
  hotkey_select: string;
  hotkey_toggle: string;
  hotkey_stop: string;
}

export interface ClickedPoint {
  x: number;
  y: number;
  label: string;
  rect?: Rect | null;
}

export interface SolvedQuestion {
  question_index: number;
  question_type: QuestionType;
  stem: string;
  options: string[];
  answers: string[];
  matched_option_texts: string[];
  matched_block_ids: number[];
  vision_coords: number[][];
  reasoning: string;
  is_complete: boolean;
  target_boxes: Rect[];
  clicked_points?: ClickedPoint[];
  clicked: boolean;
  skipped_reason?: string | null;
}

export interface HistoryRecord {
  id: string;
  timestamp: string;
  profile_id: string;
  profile_name: string;
  work_mode: WorkMode;
  recognition_mode: RecognitionMode;
  locate_mode: LocateMode;
  raw_ocr_text: string;
  questions: SolvedQuestion[];
  elapsed_ms: number;
  thumbnail_b64?: string | null;
  origin_rect?: Rect | null;
}

export interface EngineMetrics {
  rounds: number;
  answered_questions: number;
  skipped_questions: number;
  errors: number;
  same_streak: number;
  last_elapsed_ms: number;
  pages_scrolled: number;
}

export interface EngineStateSnapshot {
  status: EngineStatus;
  work_mode: WorkMode;
  status_message: string;
  metrics: EngineMetrics;
  last_answers_summary: string;
  paddle_ready: boolean;
  paddle_loading: boolean;
}

export interface LogEntry {
  id: string;
  timestamp: string;
  level: 'info' | 'success' | 'warning' | 'error';
  message: string;
}

export interface PaddleGpuStatus {
  gpu_installed: boolean;
  cuda_ready: boolean;
  has_nvidia_gpu: boolean;
  gpu_name: string;
  mirror_label: string;
}

export interface PreviewFrame {
  image_b64: string;
  ocr_blocks: OCRBlock[];
  target_boxes: Rect[];
  clicked_points?: ClickedPoint[];
  origin: Rect;
}

export function defaultLocateForRecognition(mode: RecognitionMode): LocateMode {
  switch (mode) {
    case 'paddle_ocr':
      return 'local_ocr';
    case 'cloud_ocr':
      return 'cloud_ocr_loc';
    case 'vision_direct':
      return 'hybrid_vlm_ocr';
  }
}

declare global {
  interface Window {
    answerPilot?: {
      getAppInfo: () => Promise<{
        backendUrl: string;
        scaleFactor: number;
        screenBounds: { x: number; y: number; width: number; height: number };
      }>;
      minimizeWindow: () => void;
      toggleMaximizeWindow: () => void;
      closeWindow: () => void;
      switchToMini: () => void;
      switchToMain: () => void;
      prepareCapture: (rect?: Rect | null) => Promise<{ hidden: boolean }>;
      restoreAfterCapture: (wasHidden: boolean) => void;
      checkOverlapToMini: (rect?: Rect | null) => Promise<{ switchedToMini: boolean }>;
      startRegionSelect: (payload: {
        targetKey: string;
        title: string;
        existingRegions: Array<{
          key: string;
          label: string;
          color: string;
          rect: { x1: number; y1: number; x2: number; y2: number };
        }>;
      }) => Promise<{
        cancelled: boolean;
        targetKey: string;
        rect?: Rect;
      }>;
      sendSelectResult: (result: {
        cancelled: boolean;
        targetKey: string;
        displayId?: number;
        localRect?: { x: number; y: number; width: number; height: number };
        rect?: Rect;
      }) => void;
      showClickPulse: (pulse: {
        x: number;
        y: number;
        rect: Rect;
        label: string;
      }) => void;
      hideClickPulse: () => void;
      onOverlayEnterSelect: (cb: (payload: any) => void) => () => void;
      onOverlayPulse: (cb: (payload: any) => void) => () => void;
      onOverlayClearPulses: (cb: () => void) => () => void;
      onHotkey: (cb: (key: string) => void) => () => void;
      installPaddleGpu: () => Promise<{ ok: boolean; message: string }>;
      getGpuInstallState: () => Promise<{ installing: boolean; message: string }>;
      onGpuInstallProgress: (
        cb: (payload: { status: 'running' | 'done' | 'error'; message: string }) => void
      ) => () => void;
    };
  }
}
