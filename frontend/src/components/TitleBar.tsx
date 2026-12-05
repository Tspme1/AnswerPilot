import React from 'react';
import {
  Sun,
  Moon,
  PictureInPicture2,
  Minus,
  Square,
  X,
  ChevronDown,
  Wifi,
  WifiOff,
} from 'lucide-react';
import { useAppStore } from '@/store/useAppStore';

export const TitleBar: React.FC = () => {
  const {
    connected,
    settings,
    profiles,
    selectProfile,
    toggleTheme,
    getActiveProfile,
  } = useAppStore();

  const activeProfile = getActiveProfile();
  const isDark = settings?.theme === 'dark';

  return (
    <header className="app-drag h-14 shrink-0 flex items-center justify-between px-5 glass-chrome border-b border-white/70 dark:border-slate-800/80 select-none">
      {/* Left: Brand & Active Profile Switcher */}
      <div className="flex items-center gap-3.5">
        <div className="flex items-center gap-2.5">
          <img
            src="./icon.png"
            alt="AnswerPilot"
            className="w-8 h-8 rounded-[9px] shadow-sm shrink-0 object-cover"
          />
          <div className="flex items-baseline gap-2">
            <span className="text-[17px] font-bold tracking-tight text-slate-900 dark:text-slate-100">
              AnswerPilot
            </span>
            <span className="text-xs font-semibold px-2 py-0.5 rounded-full bg-indigo-500/10 text-indigo-700 dark:bg-indigo-500/20 dark:text-indigo-300">
              Studio
            </span>
          </div>
        </div>

        <div className="h-5 w-px bg-slate-300/70 dark:bg-slate-700 mx-1" />

        {/* Profile quick switcher */}
        <div className="app-no-drag relative flex items-center">
          <select
            value={activeProfile?.id || ''}
            onChange={(e) => selectProfile(e.target.value)}
            className="appearance-none bg-white/75 hover:bg-white dark:bg-slate-800/80 dark:hover:bg-slate-800 text-slate-800 dark:text-slate-100 text-sm font-semibold pl-3.5 pr-8 py-1.5 rounded-xl border border-slate-200/80 dark:border-slate-700 focus:outline-none focus:ring-2 focus:ring-indigo-500/30 transition cursor-pointer shadow-sm"
            title="切换已保存的坐标与参数方案（每个方案独立记录屏幕区域与运行模式）"
          >
            {profiles.map((p) => (
              <option key={p.id} value={p.id}>
                方案：{p.name}
              </option>
            ))}
          </select>
          <ChevronDown className="w-4 h-4 text-slate-400 pointer-events-none absolute right-2.5" />
        </div>
      </div>

      {/* Right: Connection Pill, Mini Capsule Toggle, Theme & Window Controls */}
      <div className="app-no-drag flex items-center gap-2">
        <div
          className={`flex items-center gap-1.5 px-3 py-1 rounded-full text-xs font-semibold border ${
            connected
              ? 'bg-emerald-50/90 text-emerald-700 border-emerald-200 dark:bg-emerald-500/15 dark:text-emerald-300 dark:border-emerald-500/25'
              : 'bg-amber-50 text-amber-700 border-amber-200 dark:bg-amber-500/15 dark:text-amber-300 dark:border-amber-500/25'
          }`}
        >
          {connected ? (
            <>
              <Wifi className="w-3.5 h-3.5" />
              <span>引擎已连接</span>
            </>
          ) : (
            <>
              <WifiOff className="w-3.5 h-3.5 animate-pulse" />
              <span>连接中...</span>
            </>
          )}
        </div>

        <button
          onClick={() => window.answerPilot?.switchToMini()}
          className="flex items-center gap-1.5 px-3 py-1.5 rounded-xl text-sm font-semibold text-indigo-700 bg-indigo-500/10 hover:bg-indigo-500/20 dark:text-indigo-300 dark:bg-indigo-500/20 dark:hover:bg-indigo-500/30 transition"
          title="收起为悬浮条"
        >
          <PictureInPicture2 className="w-4 h-4" />
          <span>悬浮条</span>
        </button>

        <button
          onClick={toggleTheme}
          className="p-2 rounded-xl text-slate-600 hover:text-slate-900 hover:bg-white/70 dark:text-slate-300 dark:hover:text-white dark:hover:bg-slate-800 transition"
          title={isDark ? '切换浅色毛玻璃' : '切换深色毛玻璃'}
        >
          {isDark ? <Sun className="w-4 h-4" /> : <Moon className="w-4 h-4" />}
        </button>

        <div className="h-5 w-px bg-slate-300/70 dark:bg-slate-700 mx-0.5" />

        <button
          onClick={() => window.answerPilot?.minimizeWindow()}
          className="p-2 rounded-xl text-slate-500 hover:bg-white/70 dark:hover:bg-slate-800 transition"
          title="最小化"
        >
          <Minus className="w-4 h-4" />
        </button>
        <button
          onClick={() => window.answerPilot?.toggleMaximizeWindow()}
          className="p-2 rounded-xl text-slate-500 hover:bg-white/70 dark:hover:bg-slate-800 transition"
          title="最大化 / 还原"
        >
          <Square className="w-3.5 h-3.5" />
        </button>
        <button
          onClick={() => window.answerPilot?.closeWindow()}
          className="p-2 rounded-xl text-slate-500 hover:bg-rose-500 hover:text-white transition"
          title="关闭"
        >
          <X className="w-4 h-4" />
        </button>
      </div>
    </header>
  );
};
