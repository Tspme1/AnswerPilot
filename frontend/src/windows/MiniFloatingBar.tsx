import React, { useEffect } from 'react';
import { Play, Square, Maximize2 } from 'lucide-react';
import { useAppStore } from '@/store/useAppStore';

const SolidPauseIcon: React.FC<{ className?: string }> = ({ className = 'w-3.5 h-3.5' }) => (
  <svg viewBox="0 0 24 24" fill="currentColor" className={className} aria-hidden="true">
    <rect x="6" y="4" width="4.5" height="16" rx="1.5" />
    <rect x="13.5" y="4" width="4.5" height="16" rx="1.5" />
  </svg>
);

export const MiniFloatingBar: React.FC = () => {
  const { engineState, bootstrap, startEngine, pauseEngine, stopEngine } = useAppStore();

  useEffect(() => {
    document.body.classList.add('transparent-window');
    bootstrap();
    return () => {
      document.body.classList.remove('transparent-window');
    };
  }, [bootstrap]);

  const isRunning =
    engineState.status === 'running' ||
    engineState.status === 'watching' ||
    engineState.status === 'paused';

  const modeBadge =
    engineState.work_mode === 'popup_watch'
      ? '网课'
      : engineState.work_mode === 'exam_scroll'
      ? '试卷'
      : '连续';

  return (
    <div className="w-full h-full flex items-center justify-center p-1.5 select-none">
      <div className="app-drag w-full h-12 rounded-full bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-700 ring-1 ring-slate-900/5 shadow-float px-3 flex items-center justify-between gap-2">
        {/* Left Status Indicator */}
        <div className="flex items-center gap-2 min-w-0">
          <img
            src="./icon.png"
            alt="AnswerPilot"
            className="w-7 h-7 rounded-[7px] shadow-sm shrink-0 object-cover"
          />
          <div className="min-w-0">
            <div className="flex items-center gap-1.5">
              <span
                className={`w-2 h-2 rounded-full shrink-0 ${
                  engineState.status === 'running' || engineState.status === 'watching'
                    ? 'bg-emerald-500 animate-pulse'
                    : engineState.status === 'paused'
                    ? 'bg-amber-500'
                    : 'bg-slate-400'
                }`}
              />
              <span className="text-xs font-bold text-slate-900 dark:text-slate-100 truncate">
                {modeBadge} · 已答 {engineState.metrics.answered_questions}
              </span>
            </div>
            <div className="text-[11px] text-indigo-600 dark:text-indigo-300 font-semibold truncate max-w-[145px]">
              {engineState.last_answers_summary || engineState.status_message}
            </div>
          </div>
        </div>

        {/* Right Controls */}
        <div className="app-no-drag flex items-center gap-1.5 shrink-0">
          {!isRunning ? (
            <button
              onClick={startEngine}
              className="w-8 h-8 rounded-full bg-gradient-to-b from-indigo-500 to-indigo-600 hover:from-indigo-500 hover:to-indigo-700 text-white border border-indigo-400/40 shadow-[0_4px_10px_-2px_rgba(79,70,229,0.55),inset_0_1px_0_rgba(255,255,255,0.35)] hover:shadow-[0_6px_14px_-2px_rgba(79,70,229,0.65),inset_0_1px_0_rgba(255,255,255,0.4)] active:translate-y-[0.5px] active:shadow-[0_2px_4px_rgba(79,70,229,0.45)] flex items-center justify-center transition-all duration-150"
              title="启动自动答题 (F9)"
            >
              <Play className="w-3.5 h-3.5 fill-current ml-0.5 drop-shadow-[0_1px_1px_rgba(0,0,0,0.2)]" />
            </button>
          ) : (
            <>
              <button
                onClick={pauseEngine}
                className="w-8 h-8 rounded-full bg-gradient-to-b from-amber-50 to-amber-100 hover:from-amber-100 hover:to-amber-200 dark:from-amber-400/25 dark:to-amber-500/30 text-amber-800 dark:text-amber-200 border border-amber-300/80 dark:border-amber-400/40 shadow-[0_3px_8px_-2px_rgba(217,119,6,0.35),inset_0_1px_0_rgba(255,255,255,0.85)] hover:shadow-[0_5px_12px_-2px_rgba(217,119,6,0.45),inset_0_1px_0_rgba(255,255,255,0.9)] active:translate-y-[0.5px] active:shadow-[0_1px_3px_rgba(217,119,6,0.3)] flex items-center justify-center transition-all duration-150"
                title={engineState.status === 'paused' ? '继续运行' : '暂停'}
              >
                {engineState.status === 'paused' ? (
                  <Play className="w-3.5 h-3.5 fill-current ml-0.5" />
                ) : (
                  <SolidPauseIcon className="w-3.5 h-3.5" />
                )}
              </button>
              <button
                onClick={stopEngine}
                className="w-8 h-8 rounded-full bg-gradient-to-b from-rose-500 to-rose-600 hover:from-rose-500 hover:to-rose-700 text-white border border-rose-400/40 shadow-[0_4px_10px_-2px_rgba(225,29,72,0.52),inset_0_1px_0_rgba(255,255,255,0.35)] hover:shadow-[0_6px_14px_-2px_rgba(225,29,72,0.62),inset_0_1px_0_rgba(255,255,255,0.4)] active:translate-y-[0.5px] active:shadow-[0_2px_4px_rgba(225,29,72,0.42)] flex items-center justify-center transition-all duration-150"
                title="急停 (F10)"
              >
                <Square className="w-3 h-3 fill-current drop-shadow-[0_1px_1px_rgba(0,0,0,0.2)]" />
              </button>
            </>
          )}

          <button
            onClick={() => window.answerPilot?.switchToMain()}
            className="w-8 h-8 rounded-full bg-gradient-to-b from-white to-slate-100 hover:from-slate-50 hover:to-slate-200 dark:from-slate-700 dark:to-slate-800 dark:hover:from-slate-600 dark:hover:to-slate-700 text-slate-700 dark:text-slate-200 border border-slate-200/90 dark:border-slate-600 shadow-[0_3px_8px_-2px_rgba(15,23,42,0.18),inset_0_1px_0_rgba(255,255,255,0.95)] dark:shadow-[0_3px_8px_-2px_rgba(0,0,0,0.45),inset_0_1px_0_rgba(255,255,255,0.12)] hover:shadow-[0_5px_11px_-2px_rgba(15,23,42,0.24),inset_0_1px_0_rgba(255,255,255,1)] active:translate-y-[0.5px] active:shadow-[0_1px_3px_rgba(15,23,42,0.16)] flex items-center justify-center transition-all duration-150"
            title="展开主控制台"
          >
            <Maximize2 className="w-3.5 h-3.5" />
          </button>
        </div>
      </div>
    </div>
  );
};
