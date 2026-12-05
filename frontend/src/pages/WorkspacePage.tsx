import React, { useState } from 'react';
import {
  Play,
  Square,
  Zap,
  MonitorPlay,
  FileSpreadsheet,
  ScanText,
  Sparkles,
  ChevronDown,
  ChevronUp,
  CheckCircle2,
  AlertCircle,
  SkipForward,
  Trash2,
} from 'lucide-react';

const SolidPauseIcon: React.FC<{ className?: string }> = ({ className = 'w-4 h-4' }) => (
  <svg viewBox="0 0 24 24" fill="currentColor" className={className} aria-hidden="true">
    <rect x="6" y="4" width="4.5" height="16" rx="1.5" />
    <rect x="13.5" y="4" width="4.5" height="16" rx="1.5" />
  </svg>
);
import { useAppStore } from '@/store/useAppStore';
import { PreviewCanvas } from '@/components/PreviewCanvas';
import { RegionCalibrationBar } from '@/components/RegionCalibrationBar';
import { InfoTooltip } from '@/components/InfoTooltip';
import type { PostAnswerMode, SolvedQuestion, WorkMode } from '@/types/api';

const WORK_MODES: Array<{
  id: WorkMode;
  label: string;
  icon: React.FC<{ className?: string }>;
}> = [
  { id: 'continuous', label: '连续即时', icon: Zap },
  { id: 'popup_watch', label: '网课弹窗', icon: MonitorPlay },
  { id: 'exam_scroll', label: '试卷滚轮', icon: FileSpreadsheet },
];

const TYPE_BADGE: Record<string, { text: string; cls: string }> = {
  single: {
    text: '单选',
    cls: 'bg-indigo-50 text-indigo-700 border-indigo-200 dark:bg-indigo-500/20 dark:text-indigo-300 dark:border-indigo-500/30',
  },
  multiple: {
    text: '多选',
    cls: 'bg-violet-50 text-violet-700 border-violet-200 dark:bg-violet-500/20 dark:text-violet-300 dark:border-violet-500/30',
  },
  judge: {
    text: '判断',
    cls: 'bg-sky-50 text-sky-700 border-sky-200 dark:bg-sky-500/20 dark:text-sky-300 dark:border-sky-500/30',
  },
  unknown: {
    text: '未分类',
    cls: 'bg-slate-100 text-slate-600 border-slate-200 dark:bg-slate-800 dark:text-slate-300 dark:border-slate-700',
  },
};

const QuestionCard: React.FC<{ q: SolvedQuestion }> = ({ q }) => {
  const [expanded, setExpanded] = useState(false);
  const badge = TYPE_BADGE[q.question_type] || TYPE_BADGE.unknown;
  const hasReasoning = Boolean(q.reasoning);

  return (
    <div
      onClick={() => hasReasoning && setExpanded((v) => !v)}
      className={`glass-sub rounded-2xl p-4 space-y-2.5 transition hover:border-indigo-300 dark:hover:border-indigo-500/40 ${
        hasReasoning ? 'cursor-pointer' : ''
      }`}
    >
      {/* Top Meta Row */}
      <div className="flex items-center justify-between gap-2">
        <div className="flex flex-wrap items-center gap-2 min-w-0">
          <span className="text-sm font-bold font-mono text-slate-500 dark:text-slate-400">
            Q{q.question_index}
          </span>
          <span className={`text-xs font-semibold px-2.5 py-0.5 rounded-lg border ${badge.cls}`}>
            {badge.text}
          </span>
          {q.clicked ? (
            <span className="inline-flex items-center gap-1 text-xs font-semibold text-emerald-600 dark:text-emerald-400">
              <CheckCircle2 className="w-3.5 h-3.5" /> 已点击
            </span>
          ) : q.skipped_reason ? (
            <span className="inline-flex items-center gap-1 text-xs font-semibold text-amber-600 dark:text-amber-400">
              <SkipForward className="w-3.5 h-3.5" /> {q.skipped_reason}
            </span>
          ) : !q.target_boxes.length ? (
            <span className="inline-flex items-center gap-1 text-xs font-medium text-slate-400">
              <AlertCircle className="w-3.5 h-3.5" /> 仅解题
            </span>
          ) : null}
        </div>

        {hasReasoning && (
          <span className="inline-flex items-center gap-1 text-xs font-semibold text-indigo-600 dark:text-indigo-400 shrink-0">
            {expanded ? <ChevronUp className="w-4 h-4" /> : <ChevronDown className="w-4 h-4" />}
            <span>{expanded ? '收起推理' : '展开推理'}</span>
          </span>
        )}
      </div>

      {/* Question Stem */}
      {q.stem && (
        <p className="text-[15px] font-medium text-slate-800 dark:text-slate-100 leading-relaxed">
          {q.stem}
        </p>
      )}

      {/* Answer Row Directly Underneath the Stem */}
      <div className="flex flex-wrap items-center gap-2 pt-0.5">
        <span className="text-xs font-semibold text-slate-500 dark:text-slate-400">推荐答案：</span>
        {q.answers.length > 0 ? (
          q.answers.map((ans) => (
            <span
              key={ans}
              className="min-w-[32px] text-center px-3 py-1 rounded-xl text-sm font-bold bg-indigo-600 text-white shadow-sm shadow-indigo-500/25"
            >
              {ans}
            </span>
          ))
        ) : (
          <span className="text-sm font-semibold text-rose-500">未识别</span>
        )}
      </div>

      {/* Expandable Reasoning (stopPropagation so selecting/copying text doesn't collapse card) */}
      {hasReasoning && expanded && (
        <div
          onClick={(e) => e.stopPropagation()}
          className="mt-2 p-3.5 rounded-xl bg-white/90 dark:bg-slate-900/90 border border-slate-200/70 dark:border-slate-700 text-sm text-slate-700 dark:text-slate-300 leading-relaxed whitespace-pre-wrap cursor-text select-text"
        >
          {q.reasoning}
        </div>
      )}
    </div>
  );
};

export const WorkspacePage: React.FC = () => {
  const {
    profiles,
    getActiveProfile,
    selectProfile,
    saveProfile,
    engineState,
    startEngine,
    pauseEngine,
    stopEngine,
    runSingleOcr,
    runSingleSolve,
    setLastRawOcr,
    solveEditedOcr,
    busyAction,
    lastQuestions,
    lastRawOcr,
    lastElapsedMs,
    logs,
    clearLogs,
  } = useAppStore();

  const [rightTab, setRightTab] = useState<'answers' | 'ocr' | 'logs'>('answers');
  const profile = getActiveProfile();

  if (!profile) {
    return (
      <div className="flex-1 flex items-center justify-center text-base text-slate-500">
        正在加载工作台...
      </div>
    );
  }

  const isRunning =
    engineState.status === 'running' ||
    engineState.status === 'watching' ||
    engineState.status === 'paused';

  const switchWorkMode = async (mode: WorkMode) => {
    if (isRunning || profile.work_mode === mode) return;
    const defaultIdByMode: Record<WorkMode, string> = {
      continuous: 'default-continuous',
      popup_watch: 'default-popup',
      exam_scroll: 'default-exam',
    };
    const matched =
      profiles.find((p) => p.id === defaultIdByMode[mode] && p.work_mode === mode) ||
      profiles.find((p) => p.work_mode === mode);
    if (matched) {
      await selectProfile(matched.id);
    } else {
      await saveProfile({ ...profile, work_mode: mode });
    }
  };

  const renderPostAnswerQuickSelect = () => (
    <label className="flex items-center gap-2">
      <span className="text-slate-500 dark:text-slate-400 font-medium">答后</span>
      <select
        value={profile.post_answer_mode || 'none'}
        onChange={(e) =>
          saveProfile({ ...profile, post_answer_mode: e.target.value as PostAnswerMode })
        }
        className="px-2.5 py-1.5 rounded-xl bg-white/85 dark:bg-slate-800 border border-slate-200/80 dark:border-slate-700 text-sm font-semibold"
      >
        <option value="none">仅点选项</option>
        <option value="submit_only">选完→提交</option>
        <option value="close_only">选完→关闭讲解</option>
        <option value="submit_then_close">提交→关闭讲解</option>
        <option value="custom">
          自定义 ({(profile.post_answer_steps || []).filter((s) => s.enabled).length}步)
        </option>
      </select>
    </label>
  );

  return (
    <div className="h-full flex flex-col gap-4 overflow-y-auto lg:overflow-hidden">
      {/* Top 3-Mode Segmented Control + Quick Params */}
      <div className="glass-card rounded-2xl px-3 py-2.5 flex flex-wrap items-center justify-between gap-2.5">
        <div className="flex items-center gap-2 shrink-0">
          <div className="flex items-center gap-1 bg-slate-200/60 dark:bg-slate-800/80 p-1 rounded-xl">
            {WORK_MODES.map((m) => {
              const Icon = m.icon;
              const active = profile.work_mode === m.id;
              return (
                <button
                  key={m.id}
                  disabled={isRunning}
                  onClick={() => switchWorkMode(m.id)}
                  className={`flex items-center gap-1.5 px-3 py-1.5 rounded-lg text-sm font-bold whitespace-nowrap transition-all ${
                    active
                      ? 'bg-white dark:bg-slate-900 text-indigo-700 dark:text-indigo-300 shadow-sm'
                      : 'text-slate-600 dark:text-slate-400 hover:text-slate-900 dark:hover:text-slate-200'
                  } ${isRunning ? 'opacity-60 cursor-not-allowed' : ''}`}
                >
                  <Icon className={`w-4 h-4 ${active ? 'text-indigo-600 dark:text-indigo-400' : ''}`} />
                  <span>{m.label}</span>
                </button>
              );
            })}
          </div>
        </div>

        <div className="flex flex-wrap items-center gap-2.5 text-sm text-slate-700 dark:text-slate-200">
          {profile.work_mode === 'continuous' && (
            <>
              {renderPostAnswerQuickSelect()}
              <label className="flex items-center gap-2">
                <span className="text-slate-500 dark:text-slate-400 font-medium">间隔(s)</span>
                <input
                  type="number"
                  step={0.2}
                  min={0.3}
                  max={20}
                  value={profile.loop_delay}
                  onChange={(e) =>
                    saveProfile({ ...profile, loop_delay: Number(e.target.value) || 1.5 })
                  }
                  className="w-20 px-2.5 py-1.5 rounded-xl bg-white/85 dark:bg-slate-800 border border-slate-200/80 dark:border-slate-700 font-mono text-center font-semibold"
                />
              </label>
              <label className="flex items-center gap-2 cursor-pointer select-none font-medium">
                <input
                  type="checkbox"
                  checked={profile.wait_for_change}
                  onChange={(e) =>
                    saveProfile({ ...profile, wait_for_change: e.target.checked })
                  }
                  className="w-4 h-4 rounded border-slate-300 text-indigo-600"
                />
                <span>变化自动切题</span>
              </label>
            </>
          )}

          {profile.work_mode === 'popup_watch' && (
            <>
              {renderPostAnswerQuickSelect()}
              <label className="flex items-center gap-2">
                <span className="text-slate-500 dark:text-slate-400 font-medium">监测(s)</span>
                <input
                  type="number"
                  step={0.5}
                  min={0.5}
                  max={15}
                  value={profile.watch_interval}
                  onChange={(e) =>
                    saveProfile({ ...profile, watch_interval: Number(e.target.value) || 2.5 })
                  }
                  className="w-20 px-2.5 py-1.5 rounded-xl bg-white/85 dark:bg-slate-800 border border-slate-200/80 dark:border-slate-700 font-mono text-center font-semibold"
                />
              </label>
              <label className="flex items-center gap-2">
                <span className="text-slate-500 dark:text-slate-400 font-medium">冷却(s)</span>
                <input
                  type="number"
                  step={0.5}
                  min={1}
                  max={30}
                  value={profile.popup_cooldown_sec}
                  onChange={(e) =>
                    saveProfile({ ...profile, popup_cooldown_sec: Number(e.target.value) || 4 })
                  }
                  className="w-20 px-2.5 py-1.5 rounded-xl bg-white/85 dark:bg-slate-800 border border-slate-200/80 dark:border-slate-700 font-mono text-center font-semibold"
                />
              </label>
            </>
          )}

          {profile.work_mode === 'exam_scroll' && (
            <>
              <label className="flex items-center gap-1.5 whitespace-nowrap">
                <span className="text-slate-500 dark:text-slate-400 font-medium">滚轮</span>
                <input
                  type="number"
                  step={1}
                  min={1}
                  max={24}
                  value={profile.scroll_clicks}
                  onChange={(e) =>
                    saveProfile({ ...profile, scroll_clicks: Number(e.target.value) || 6 })
                  }
                  className="w-12 px-1.5 py-1.5 rounded-xl bg-white/85 dark:bg-slate-800 border border-slate-200/80 dark:border-slate-700 font-mono text-center font-semibold"
                />
              </label>
              <label className="flex items-center gap-1.5 whitespace-nowrap">
                <span className="text-slate-500 dark:text-slate-400 font-medium">翻页(s)</span>
                <input
                  type="number"
                  step={0.1}
                  min={0.2}
                  max={4}
                  value={profile.scroll_wait_sec}
                  onChange={(e) =>
                    saveProfile({ ...profile, scroll_wait_sec: Number(e.target.value) || 0.9 })
                  }
                  className="w-16 px-1.5 py-1.5 rounded-xl bg-white/85 dark:bg-slate-800 border border-slate-200/80 dark:border-slate-700 font-mono text-center font-semibold"
                />
              </label>
              <div
                className="flex items-center gap-1 whitespace-nowrap"
                title="拟人点击模式下，试卷整页识别到多题后，每答完一题会在此区间内随机停顿再点下一题（极速瞬移模式不受此限制）"
              >
                <span className="text-slate-500 dark:text-slate-400 font-medium">拟人(s)</span>
                <input
                  type="number"
                  step={0.2}
                  min={0.2}
                  max={30}
                  value={profile.exam_human_delay_min ?? 1.8}
                  onChange={(e) =>
                    saveProfile({
                      ...profile,
                      exam_human_delay_min: Number(e.target.value) || 1.8,
                    })
                  }
                  className="w-14 px-1.5 py-1.5 rounded-xl bg-white/85 dark:bg-slate-800 border border-slate-200/80 dark:border-slate-700 font-mono text-center font-semibold"
                />
                <span className="text-slate-400">~</span>
                <input
                  type="number"
                  step={0.2}
                  min={0.3}
                  max={60}
                  value={profile.exam_human_delay_max ?? 4.2}
                  onChange={(e) =>
                    saveProfile({
                      ...profile,
                      exam_human_delay_max: Number(e.target.value) || 4.2,
                    })
                  }
                  className="w-14 px-1.5 py-1.5 rounded-xl bg-white/85 dark:bg-slate-800 border border-slate-200/80 dark:border-slate-700 font-mono text-center font-semibold"
                />
              </div>

              <div className="flex items-center gap-1.5 whitespace-nowrap">
                <label className="flex items-center gap-1.5 cursor-pointer select-none font-medium">
                  <input
                    type="checkbox"
                    checked={Boolean(profile.exam_relocate_per_click)}
                    onChange={(e) =>
                      saveProfile({ ...profile, exam_relocate_per_click: e.target.checked })
                    }
                    className="w-4 h-4 rounded border-slate-300 text-indigo-600"
                  />
                  <span>点前重识别</span>
                </label>

                <InfoTooltip label="点前重识别说明" tone="indigo" width={370}>
                  <div className="font-bold text-indigo-300">
                    🎯 专用于「点击后屏幕会变化/移位」的试卷
                  </div>
                  <p>
                    勾选后，在点击每道题前会实时重截屏校准坐标（适合点选后自动展开解析、滚动居中或排版会移位的考试网页）；若画面变化导致某题移出视野点不到，会自动安全跳过。
                  </p>
                  <p className="text-emerald-300">
                    💰 <strong>不增加大模型 Token 消耗</strong>：只重新做坐标定位，绝不重复调用大模型（本地 PaddleOCR / 混合定位 <strong>0 额外费用</strong>；仅「含位置云端 OCR」定位会增加云端 OCR 调用，静态试卷保持关闭即可）。
                  </p>
                </InfoTooltip>
              </div>
            </>
          )}
        </div>
      </div>

      {/* Main 2-Column Workspace */}
      <div className="flex flex-col lg:grid lg:grid-cols-12 lg:flex-1 lg:min-h-0 gap-4 pb-2 lg:pb-0">
        {/* Left Column */}
        <div className="lg:col-span-5 flex flex-col gap-4 lg:min-h-0">
          <PreviewCanvas />
          <div className="shrink-0">
            <RegionCalibrationBar />
          </div>
        </div>

        {/* Right Column */}
        <div className="lg:col-span-7 flex flex-col gap-4 lg:min-h-0">
          {/* Execution Control Card */}
          <div className="glass-card rounded-2xl p-4 space-y-4">
            <div className="flex flex-wrap items-center gap-2.5">
              {!isRunning ? (
                <button
                  onClick={() => {
                    setRightTab('logs');
                    startEngine();
                  }}
                  className="flex-1 min-w-[180px] inline-flex items-center justify-center gap-2 px-5 py-3 rounded-xl text-[15px] font-bold text-white bg-gradient-to-r from-indigo-600 to-violet-600 hover:from-indigo-700 hover:to-violet-700 shadow-md shadow-indigo-500/25 transition"
                >
                  <Play className="w-4 h-4 fill-current" />
                  <span>启动自动答题 (F9)</span>
                </button>
              ) : (
                <>
                  <button
                    onClick={pauseEngine}
                    className="flex-1 inline-flex items-center justify-center gap-2 px-5 py-3 rounded-xl text-[15px] font-bold text-amber-900 bg-amber-100 hover:bg-amber-200 dark:text-amber-200 dark:bg-amber-500/25 transition"
                  >
                    {engineState.status === 'paused' ? (
                      <Play className="w-4 h-4 fill-current" />
                    ) : (
                      <SolidPauseIcon className="w-4 h-4" />
                    )}
                    <span>{engineState.status === 'paused' ? '恢复运行 (F9)' : '暂停 (F9)'}</span>
                  </button>
                  <button
                    onClick={stopEngine}
                    className="flex-1 inline-flex items-center justify-center gap-2 px-5 py-3 rounded-xl text-[15px] font-bold text-white bg-rose-500 hover:bg-rose-600 shadow-md shadow-rose-500/25 transition"
                  >
                    <Square className="w-4 h-4 fill-current" />
                    <span>急停 (F10)</span>
                  </button>
                </>
              )}

              <button
                disabled={isRunning || Boolean(busyAction)}
                onClick={async () => {
                  setRightTab('ocr');
                  await runSingleOcr();
                }}
                className="inline-flex items-center gap-1.5 px-4 py-3 rounded-xl text-sm font-semibold text-slate-800 dark:text-slate-100 bg-white/85 hover:bg-white dark:bg-slate-800/85 dark:hover:bg-slate-700 border border-slate-200/90 dark:border-slate-700 shadow-sm disabled:opacity-50 transition"
              >
                <ScanText className="w-4 h-4 text-indigo-600 dark:text-indigo-400" />
                <span>{busyAction === 'ocr' ? '识别中...' : '单次 OCR'}</span>
              </button>

              <button
                disabled={isRunning || Boolean(busyAction)}
                onClick={async () => {
                  setRightTab('answers');
                  await runSingleSolve(false);
                }}
                className="inline-flex items-center gap-1.5 px-4 py-3 rounded-xl text-sm font-semibold text-slate-800 dark:text-slate-100 bg-white/85 hover:bg-white dark:bg-slate-800/85 dark:hover:bg-slate-700 border border-slate-200/90 dark:border-slate-700 shadow-sm disabled:opacity-50 transition"
              >
                <Sparkles className="w-4 h-4 text-violet-600 dark:text-violet-400" />
                <span>{busyAction === 'solve' ? '解题中...' : '单次解题'}</span>
              </button>
            </div>

            {/* 4 Telemetry Pills */}
            <div className="grid grid-cols-4 gap-3">
              <div className="glass-sub rounded-xl px-3.5 py-2.5">
                <div className="text-xs font-medium text-slate-500 dark:text-slate-400">已答题数</div>
                <div className="text-xl font-bold font-mono tabular-nums text-emerald-600 dark:text-emerald-400 mt-0.5">
                  {engineState.metrics.answered_questions}
                </div>
              </div>
              <div className="glass-sub rounded-xl px-3.5 py-2.5">
                <div className="text-xs font-medium text-slate-500 dark:text-slate-400">轮次 / 翻页</div>
                <div className="text-xl font-bold font-mono tabular-nums text-indigo-600 dark:text-indigo-400 mt-0.5">
                  {engineState.metrics.rounds}
                  <span className="text-xs font-normal text-slate-400 ml-1">
                    /{engineState.metrics.pages_scrolled}页
                  </span>
                </div>
              </div>
              <div className="glass-sub rounded-xl px-3.5 py-2.5">
                <div className="text-xs font-medium text-slate-500 dark:text-slate-400">跳过 / 异常</div>
                <div className="text-xl font-bold font-mono tabular-nums text-amber-600 dark:text-amber-400 mt-0.5">
                  {engineState.metrics.skipped_questions}
                  <span className="text-xs font-normal text-rose-400 ml-1">
                    /{engineState.metrics.errors}
                  </span>
                </div>
              </div>
              <div className="glass-sub rounded-xl px-3.5 py-2.5">
                <div className="text-xs font-medium text-slate-500 dark:text-slate-400">单轮耗时</div>
                <div className="text-xl font-bold font-mono tabular-nums text-slate-800 dark:text-slate-100 mt-0.5">
                  {engineState.metrics.last_elapsed_ms || lastElapsedMs}
                  <span className="text-xs font-normal text-slate-400 ml-0.5">ms</span>
                </div>
              </div>
            </div>
          </div>

          {/* Live Answers / OCR / Logs */}
          <div className="flex-1 min-h-0 glass-card rounded-2xl flex flex-col overflow-hidden">
            <div className="px-4 py-2.5 border-b border-slate-200/60 dark:border-slate-700/60 flex items-center justify-between">
              <div className="flex items-center gap-1.5">
                {[
                  { id: 'answers' as const, label: `AI 解题结果 (${lastQuestions.length})` },
                  { id: 'ocr' as const, label: 'OCR 文本' },
                  { id: 'logs' as const, label: `运行日志 (${logs.length})` },
                ].map((tab) => (
                  <button
                    key={tab.id}
                    onClick={() => setRightTab(tab.id)}
                    className={`px-3.5 py-1.5 rounded-xl text-sm font-semibold transition ${
                      rightTab === tab.id
                        ? 'bg-indigo-600 text-white shadow-sm'
                        : 'text-slate-600 hover:bg-white/70 dark:text-slate-300 dark:hover:bg-slate-800'
                    }`}
                  >
                    {tab.label}
                  </button>
                ))}
              </div>

              {rightTab === 'logs' && logs.length > 0 && (
                <button
                  onClick={clearLogs}
                  className="inline-flex items-center gap-1 text-xs font-semibold text-slate-500 hover:text-rose-500 transition"
                >
                  <Trash2 className="w-3.5 h-3.5" /> 清空
                </button>
              )}
            </div>

            <div className="flex-1 overflow-y-auto p-4">
              {rightTab === 'answers' && (
                <div className="space-y-3">
                  {lastQuestions.length > 0 ? (
                    lastQuestions.map((q, idx) => <QuestionCard key={`${q.question_index}-${idx}`} q={q} />)
                  ) : (
                    <div className="h-full py-14 text-center text-sm text-slate-400">
                      暂无解题结果，点击「单次解题」或启动自动引擎即可查看
                    </div>
                  )}
                </div>
              )}

              {rightTab === 'ocr' && (
                <div className="h-full flex flex-col gap-3">
                  <div className="flex flex-wrap items-center justify-between gap-2">
                    <span className="text-xs font-semibold text-slate-500 dark:text-slate-400">
                      可直接手动修改错别字或补充选项后点击解题
                    </span>
                    <div className="flex items-center gap-2">
                      {lastRawOcr && (
                        <button
                          onClick={() => setLastRawOcr('')}
                          className="px-3 py-1.5 rounded-xl text-xs font-semibold text-slate-500 hover:text-rose-600 bg-white/80 hover:bg-white dark:bg-slate-800 border border-slate-200/80 dark:border-slate-700 transition"
                        >
                          清空
                        </button>
                      )}
                      <button
                        disabled={isRunning || Boolean(busyAction) || !lastRawOcr.trim()}
                        onClick={async () => {
                          const ok = await solveEditedOcr(false);
                          if (ok) setRightTab('answers');
                        }}
                        className="inline-flex items-center gap-1.5 px-3.5 py-1.5 rounded-xl text-xs font-bold text-white bg-indigo-600 hover:bg-indigo-700 disabled:opacity-50 shadow-sm transition"
                      >
                        <Sparkles className="w-3.5 h-3.5" />
                        <span>{busyAction === 'solve-text' ? '解题中...' : '按当前文本解题'}</span>
                      </button>
                    </div>
                  </div>
                  <textarea
                    value={lastRawOcr}
                    onChange={(e) => setLastRawOcr(e.target.value)}
                    placeholder="点击「单次 OCR」识别屏幕题目，或直接在此输入/修正题目与选项文本..."
                    className="flex-1 min-h-[170px] w-full resize-none rounded-xl p-4 text-sm font-sans text-slate-800 dark:text-slate-100 leading-relaxed bg-white/85 dark:bg-slate-900/80 border border-slate-200/80 dark:border-slate-700 focus:outline-none focus:ring-2 focus:ring-indigo-500/30"
                  />
                </div>
              )}

              {rightTab === 'logs' && (
                <div className="space-y-2 text-[13px] font-sans">
                  {logs.length > 0 ? (
                    logs.map((entry) => (
                      <div
                        key={entry.id}
                        className="flex items-start gap-2.5 px-3.5 py-2.5 rounded-xl glass-sub leading-relaxed"
                      >
                        <span className="font-mono text-xs text-slate-400 shrink-0 mt-0.5">
                          [{entry.timestamp}]
                        </span>
                        <span
                          className={
                            entry.level === 'error'
                              ? 'text-rose-600 dark:text-rose-400 font-semibold'
                              : entry.level === 'warning'
                              ? 'text-amber-600 dark:text-amber-400 font-semibold'
                              : entry.level === 'success'
                              ? 'text-emerald-600 dark:text-emerald-400 font-semibold'
                              : 'text-slate-700 dark:text-slate-200'
                          }
                        >
                          {entry.message}
                        </span>
                      </div>
                    ))
                  ) : (
                    <div className="py-14 text-center text-slate-400 font-sans text-sm">
                      暂无运行日志
                    </div>
                  )}
                </div>
              )}
            </div>
          </div>
        </div>
      </div>
    </div>
  );
};
