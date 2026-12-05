import React, { useEffect } from 'react';
import { TitleBar } from '@/components/TitleBar';
import { Sidebar } from '@/components/Sidebar';
import { WorkspacePage } from '@/pages/WorkspacePage';
import { ProfilesPage } from '@/pages/ProfilesPage';
import { ModelsOcrPage } from '@/pages/ModelsOcrPage';
import { ClickControlPage } from '@/pages/ClickControlPage';
import { HistoryPage } from '@/pages/HistoryPage';
import { HelpPage } from '@/pages/HelpPage';
import { MiniFloatingBar } from '@/windows/MiniFloatingBar';
import { OverlayCanvas } from '@/windows/OverlayCanvas';
import { buildExistingRegions } from '@/components/RegionCalibrationBar';
import { useAppStore } from '@/store/useAppStore';

const MainAppShell: React.FC = () => {
  const {
    activeTab,
    bootstrap,
    toasts,
    dismissToast,
    engineState,
    startEngine,
    pauseEngine,
    stopEngine,
    getActiveProfile,
    saveProfile,
    pushToast,
  } = useAppStore();

  useEffect(() => {
    bootstrap();
  }, [bootstrap]);

  // Global desktop hotkey handler forwarded from Electron main process
  useEffect(() => {
    const off = window.answerPilot?.onHotkey(async (key) => {
      if (key === 'STOP') {
        stopEngine();
        pushToast('warning', '已触发全局急停 (F10)');
      } else if (key === 'F9') {
        if (engineState.status === 'idle' || engineState.status === 'error') {
          startEngine();
        } else {
          pauseEngine();
        }
      } else if (key === 'F8') {
        const profile = getActiveProfile();
        if (!profile || !window.answerPilot) return;
        const res = await window.answerPilot.startRegionSelect({
          targetKey: 'question',
          title: '框选题目识别区域',
          existingRegions: buildExistingRegions(profile),
        });
        if (!res.cancelled && res.rect) {
          await saveProfile({ ...profile, question_region: res.rect });
          pushToast('success', '已通过快捷键 F8 更新题目区域');
        }
      }
    });
    return () => off?.();
  }, [engineState.status, getActiveProfile, pauseEngine, pushToast, saveProfile, startEngine, stopEngine]);

  return (
    <div className="h-screen w-screen flex flex-col aurora-canvas text-slate-900 dark:text-slate-100 overflow-hidden">
      <TitleBar />

      <div className="flex-1 min-h-0 flex overflow-hidden">
        <Sidebar />
        <main className="flex-1 min-w-0 p-4 overflow-hidden">
          {activeTab === 'workspace' && <WorkspacePage />}
          {activeTab === 'profiles' && <ProfilesPage />}
          {activeTab === 'models' && <ModelsOcrPage />}
          {activeTab === 'control' && <ClickControlPage />}
          {activeTab === 'history' && <HistoryPage />}
          {activeTab === 'help' && <HelpPage />}
        </main>
      </div>

      {/* Toast Notifications */}
      <div className="fixed bottom-4 right-4 z-50 flex flex-col gap-2 pointer-events-none">
        {toasts.map((t) => (
          <div
            key={t.id}
            onClick={() => dismissToast(t.id)}
            className={`pointer-events-auto cursor-pointer px-4 py-2.5 rounded-xl text-sm font-semibold shadow-lg border transition flex items-center gap-2 bg-white text-slate-900 dark:bg-slate-900 dark:text-slate-100 ${
              t.type === 'success'
                ? 'border-emerald-300 dark:border-emerald-500/40'
                : t.type === 'error'
                ? 'border-rose-300 dark:border-rose-500/40'
                : t.type === 'warning'
                ? 'border-amber-300 dark:border-amber-500/40'
                : 'border-slate-200 dark:border-slate-700'
            }`}
          >
            <span
              className={`w-2 h-2 rounded-full shrink-0 ${
                t.type === 'success'
                  ? 'bg-emerald-500'
                  : t.type === 'error'
                  ? 'bg-rose-500'
                  : t.type === 'warning'
                  ? 'bg-amber-500'
                  : 'bg-indigo-500'
              }`}
            />
            <span>{t.message}</span>
          </div>
        ))}
      </div>
    </div>
  );
};

export const App: React.FC = () => {
  const hash = window.location.hash.replace(/^#/, '');
  if (hash === '/mini') {
    return <MiniFloatingBar />;
  }
  if (hash === '/overlay') {
    return <OverlayCanvas />;
  }
  return <MainAppShell />;
};
