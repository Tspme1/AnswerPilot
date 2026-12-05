import React from 'react';
import {
  LayoutDashboard,
  Layers,
  Cpu,
  MousePointerClick,
  History,
  BookOpen,
  Loader2,
} from 'lucide-react';
import { NavTab, useAppStore } from '@/store/useAppStore';

const NAV_ITEMS: Array<{ id: NavTab; label: string; icon: React.FC<{ className?: string }> }> = [
  { id: 'workspace', label: '答题工作台', icon: LayoutDashboard },
  { id: 'profiles', label: '场景方案', icon: Layers },
  { id: 'models', label: '识别与模型', icon: Cpu },
  { id: 'control', label: '点击与控制', icon: MousePointerClick },
  { id: 'history', label: '答题历史', icon: History },
  { id: 'help', label: '使用手册', icon: BookOpen },
];

export const Sidebar: React.FC = () => {
  const { activeTab, setActiveTab, engineState, settings, loadPaddleOcr, unloadPaddleOcr } =
    useAppStore();

  const isActive = engineState.status === 'running' || engineState.status === 'watching';

  return (
    <aside className="w-56 shrink-0 flex flex-col justify-between glass-chrome border-r border-white/70 dark:border-slate-800/80 p-3.5 select-none">
      <nav className="space-y-1.5">
        {NAV_ITEMS.map((item) => {
          const Icon = item.icon;
          const selected = activeTab === item.id;
          return (
            <button
              key={item.id}
              onClick={() => setActiveTab(item.id)}
              className={`w-full flex items-center gap-3 px-4 py-3 rounded-2xl text-left transition-all ${
                selected
                  ? 'bg-indigo-600 text-white shadow-md shadow-indigo-500/25'
                  : 'text-slate-700 hover:bg-white/70 hover:text-slate-950 dark:text-slate-300 dark:hover:bg-slate-800/70 dark:hover:text-white'
              }`}
            >
              <Icon
                className={`w-[18px] h-[18px] shrink-0 ${
                  selected ? 'text-white' : 'text-indigo-500/80 dark:text-indigo-400'
                }`}
              />
              <span className="text-[15px] font-semibold tracking-tight truncate">
                {item.label}
              </span>
            </button>
          );
        })}
      </nav>

      {/* Bottom Engine Telemetry Mini Card */}
      <div className="glass-sub rounded-2xl p-3.5 space-y-2.5 text-xs">
        <div className="flex items-center justify-between gap-1.5">
          <div className="flex items-center gap-2">
            <span className="font-medium text-slate-600 dark:text-slate-300">PaddleOCR</span>
            {engineState.paddle_loading ? (
              <Loader2 className="w-3.5 h-3.5 text-indigo-500 animate-spin" />
            ) : (
              <span
                className={`w-2.5 h-2.5 rounded-full ${
                  engineState.paddle_ready
                    ? 'bg-emerald-500 shadow-[0_0_8px_rgba(16,185,129,0.55)]'
                    : 'bg-rose-500 shadow-[0_0_8px_rgba(244,63,94,0.45)]'
                }`}
                title={engineState.paddle_ready ? '已加载就绪' : '未加载 / 已卸载'}
              />
            )}
          </div>

          {engineState.paddle_loading ? (
            <span className="text-[11px] font-semibold text-indigo-600 dark:text-indigo-400">
              加载中
            </span>
          ) : engineState.paddle_ready ? (
            <button
              onClick={unloadPaddleOcr}
              className="px-2 py-0.5 rounded-md text-[11px] font-semibold bg-rose-50 hover:bg-rose-100 text-rose-600 dark:bg-rose-500/20 dark:hover:bg-rose-500/30 dark:text-rose-300 transition"
              title="卸载模型释放内存"
            >
              卸载
            </button>
          ) : (
            <button
              onClick={loadPaddleOcr}
              className="px-2 py-0.5 rounded-md text-[11px] font-semibold bg-indigo-50 hover:bg-indigo-100 text-indigo-600 dark:bg-indigo-500/20 dark:hover:bg-indigo-500/30 dark:text-indigo-300 transition"
              title="立即加载预装本地模型"
            >
              加载
            </button>
          )}
        </div>

        <div className="flex items-center justify-between">
          <span className="font-medium text-slate-500 dark:text-slate-400">识别管线</span>
          <span className="font-bold text-slate-800 dark:text-slate-100">
            {settings?.recognition_mode === 'paddle_ocr'
              ? 'PaddleOCR'
              : settings?.recognition_mode === 'cloud_ocr'
              ? '云端 OCR'
              : '视觉直传'}
          </span>
        </div>

        <div className="pt-2 border-t border-slate-200/70 dark:border-slate-700 flex items-center gap-2">
          <span
            className={`w-2.5 h-2.5 rounded-full shrink-0 ${
              isActive
                ? 'bg-emerald-500 animate-pulse shadow-[0_0_8px_rgba(16,185,129,0.6)]'
                : engineState.status === 'paused'
                ? 'bg-amber-500'
                : engineState.status === 'error'
                ? 'bg-rose-500'
                : 'bg-emerald-500'
            }`}
          />
          <span className="truncate text-slate-700 dark:text-slate-200 font-semibold">
            {engineState.status_message}
          </span>
        </div>
      </div>
    </aside>
  );
};
