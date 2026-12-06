import { create } from 'zustand';
import { api, getWsUrl, setBackendUrl } from '@/lib/api';
import { playErrorSound, playSuccessSound } from '@/lib/sound';
import type {
  AppSettings,
  EngineStateSnapshot,
  HistoryRecord,
  LogEntry,
  PaddleGpuStatus,
  PreviewFrame,
  ProfileConfig,
  SolvedQuestion,
} from '@/types/api';

export type NavTab = 'workspace' | 'profiles' | 'models' | 'control' | 'history' | 'help';

export interface ToastNotice {
  id: string;
  type: 'info' | 'success' | 'warning' | 'error';
  message: string;
}

interface AppStoreState {
  connected: boolean;
  initializing: boolean;
  activeTab: NavTab;

  settings: AppSettings | null;
  profiles: ProfileConfig[];
  engineState: EngineStateSnapshot;
  preview: PreviewFrame | null;
  lastQuestions: SolvedQuestion[];
  lastRawOcr: string;
  lastElapsedMs: number;
  logs: LogEntry[];
  history: HistoryRecord[];
  toasts: ToastNotice[];
  busyAction: string | null;
  gpuStatus: PaddleGpuStatus | null;
  installingGpu: boolean;
  gpuInstallProgress: string;

  setActiveTab: (tab: NavTab) => void;
  pushToast: (type: ToastNotice['type'], message: string) => void;
  dismissToast: (id: string) => void;

  bootstrap: () => Promise<void>;
  refreshGpuStatus: () => Promise<void>;
  installPaddleGpu: () => Promise<void>;
  saveSettings: (next: AppSettings) => Promise<void>;
  saveProfile: (profile: ProfileConfig) => Promise<void>;
  selectProfile: (profileId: string) => Promise<void>;
  removeProfile: (profileId: string) => Promise<void>;
  toggleTheme: () => Promise<void>;

  startEngine: () => Promise<void>;
  pauseEngine: () => Promise<void>;
  stopEngine: () => Promise<void>;
  runSingleOcr: () => Promise<void>;
  runSingleSolve: (autoClick?: boolean) => Promise<void>;
  setLastRawOcr: (text: string) => void;
  solveEditedOcr: (autoClick?: boolean) => Promise<boolean>;
  loadPaddleOcr: () => Promise<void>;
  unloadPaddleOcr: () => Promise<void>;
  clearHistory: () => Promise<void>;
  clearLogs: () => void;
  getActiveProfile: () => ProfileConfig | null;
}

let wsInstance: WebSocket | null = null;
let reconnectTimer: ReturnType<typeof setTimeout> | null = null;
let pendingCaptureRestore = false;
let gpuListenerAttached = false;

const defaultEngineState: EngineStateSnapshot = {
  status: 'idle',
  work_mode: 'continuous',
  status_message: '正在连接本地引擎...',
  metrics: {
    rounds: 0,
    answered_questions: 0,
    skipped_questions: 0,
    errors: 0,
    same_streak: 0,
    last_elapsed_ms: 0,
    pages_scrolled: 0,
  },
  last_answers_summary: '',
  paddle_ready: false,
  paddle_loading: false,
};

function applyThemeClass(theme: 'light' | 'dark') {
  const root = document.documentElement;
  if (theme === 'dark') root.classList.add('dark');
  else root.classList.remove('dark');
}

export const useAppStore = create<AppStoreState>((set, get) => {
  const appendLocalLog = (level: LogEntry['level'], message: string) => {
    const now = new Date();
    const ts = [now.getHours(), now.getMinutes(), now.getSeconds()]
      .map((n) => String(n).padStart(2, '0'))
      .join(':');
    set((s) => ({
      logs: [
        {
          id: `${Date.now()}-${Math.random().toString(36).slice(2, 6)}`,
          timestamp: ts,
          level,
          message,
        },
        ...s.logs,
      ].slice(0, 200),
    }));
  };

  const connectWebSocket = () => {
    if (wsInstance && wsInstance.readyState <= WebSocket.OPEN) return;
    try {
      const ws = new WebSocket(getWsUrl());
      wsInstance = ws;

      ws.onopen = () => {
        set({ connected: true });
      };

      ws.onmessage = (event) => {
        try {
          const msg = JSON.parse(event.data);
          if (msg.type === 'state') {
            set({ engineState: msg.data });
          } else if (msg.type === 'settings_updated') {
            applyThemeClass(msg.data.theme || 'light');
            set({ settings: msg.data });
          } else if (msg.type === 'profiles_updated') {
            set((s) => ({
              profiles: msg.data.profiles,
              settings: s.settings
                ? { ...s.settings, active_profile_id: msg.data.active_profile_id }
                : s.settings,
            }));
          } else if (msg.type === 'preview') {
            set({ preview: msg.data });
          } else if (msg.type === 'result') {
            set({
              lastQuestions: msg.data.questions || [],
              lastRawOcr: msg.data.raw_ocr || '',
              lastElapsedMs: msg.data.elapsed_ms || 0,
            });
          } else if (msg.type === 'log') {
            set((s) => ({
              logs: [
                {
                  id: `${Date.now()}-${Math.random().toString(36).slice(2, 6)}`,
                  ...msg.data,
                },
                ...s.logs,
              ].slice(0, 200),
            }));
          } else if (msg.type === 'history_added') {
            set((s) => ({
              history: [msg.data, ...s.history].slice(0, 200),
            }));
          } else if (msg.type === 'toast') {
            get().pushToast(msg.data.type || 'info', msg.data.message || '');
          } else if (msg.type === 'sound') {
            const st = get().settings;
            if (st && st.sound_enabled === false) return;
            const vol = st?.sound_volume ?? 0.7;
            if (msg.data?.kind === 'error') {
              playErrorSound(vol);
            } else if (msg.data?.kind === 'success') {
              playSuccessSound(vol);
            }
          } else if (msg.type === 'click_pulse') {
            window.answerPilot?.showClickPulse(msg.data);
          } else if (msg.type === 'clear_pulse') {
            window.answerPilot?.hideClickPulse();
          } else if (msg.type === 'capture_done') {
            if (pendingCaptureRestore) {
              pendingCaptureRestore = false;
              window.answerPilot?.restoreAfterCapture(true);
            }
          }
        } catch {
          // ignore malformed frames
        }
      };

      ws.onclose = () => {
        set({ connected: false });
        wsInstance = null;
        if (reconnectTimer) clearTimeout(reconnectTimer);
        reconnectTimer = setTimeout(connectWebSocket, 1500);
      };

      ws.onerror = () => {
        ws.close();
      };
    } catch {
      if (reconnectTimer) clearTimeout(reconnectTimer);
      reconnectTimer = setTimeout(connectWebSocket, 1500);
    }
  };

  return {
    connected: false,
    initializing: true,
    activeTab: 'workspace',

    settings: null,
    profiles: [],
    engineState: defaultEngineState,
    preview: null,
    lastQuestions: [],
    lastRawOcr: '',
    lastElapsedMs: 0,
    logs: [],
    history: [],
    toasts: [],
    busyAction: null,
    gpuStatus: null,
    installingGpu: false,
    gpuInstallProgress: '',

    setActiveTab: (tab) => set({ activeTab: tab }),

    pushToast: (type, message) => {
      const id = `${Date.now()}-${Math.random().toString(36).slice(2, 6)}`;
      set((s) => ({ toasts: [...s.toasts, { id, type, message }].slice(-4) }));
      setTimeout(() => {
        set((s) => ({ toasts: s.toasts.filter((t) => t.id !== id) }));
      }, 3600);
    },

    dismissToast: (id) =>
      set((s) => ({ toasts: s.toasts.filter((t) => t.id !== id) })),

    bootstrap: async () => {
      try {
        const info = await window.answerPilot?.getAppInfo();
        if (info?.backendUrl) {
          setBackendUrl(info.backendUrl);
        }
        const liveGpu = await window.answerPilot?.getGpuInstallState?.();
        if (liveGpu?.installing) {
          set({ installingGpu: true, gpuInstallProgress: liveGpu.message || '正在下载安装 GPU 加速包...' });
        }
      } catch {
        // running in standard browser dev mode
      }

      if (!gpuListenerAttached && window.answerPilot?.onGpuInstallProgress) {
        gpuListenerAttached = true;
        window.answerPilot.onGpuInstallProgress((ev) => {
          set({
            installingGpu: ev.status === 'running',
            gpuInstallProgress: ev.message,
          });
          if (ev.status === 'done') {
            setTimeout(() => get().refreshGpuStatus(), 700);
          }
        });
      }

      try {
        const [settings, profiles, state, history] = await Promise.all([
          api.getSettings(),
          api.listProfiles(),
          api.getEngineState(),
          api.listHistory(80),
        ]);
        applyThemeClass(settings.theme || 'light');
        set({
          settings,
          profiles,
          engineState: state,
          history,
          connected: true,
          initializing: false,
        });
        connectWebSocket();
        get().refreshGpuStatus();
      } catch {
        set({ connected: false, initializing: false });
        setTimeout(() => get().bootstrap(), 1500);
      }
    },

    refreshGpuStatus: async () => {
      try {
        const st = await api.getPaddleGpuStatus();
        set({ gpuStatus: st });
        const cur = get().settings;
        if (!st.gpu_installed && cur?.paddle_use_gpu) {
          await get().saveSettings({ ...cur, paddle_use_gpu: false });
        }
      } catch {
        // ignore during backend restart
      }
    },

    installPaddleGpu: async () => {
      if (!window.answerPilot?.installPaddleGpu) {
        get().pushToast('warning', '一键下载 GPU 加速包仅在 Electron 桌面端可用');
        return;
      }
      if (get().installingGpu) return;
      set({
        installingGpu: true,
        gpuInstallProgress: '正在准备从百度飞桨国内源下载 cu118 加速包...',
      });
      try {
        const res = await window.answerPilot.installPaddleGpu();
        get().pushToast(res.ok ? 'success' : 'error', res.message);
        if (res.ok) {
          await get().refreshGpuStatus();
        }
      } catch (err: any) {
        get().pushToast('error', `下载安装失败: ${err?.message || err}`);
      } finally {
        set({ installingGpu: false });
      }
    },

    saveSettings: async (next) => {
      try {
        const saved = await api.updateSettings(next);
        applyThemeClass(saved.theme || 'light');
        set({ settings: saved });
      } catch (err: any) {
        get().pushToast('error', `保存设置失败: ${err.message || err}`);
      }
    },

    saveProfile: async (profile) => {
      try {
        await api.upsertProfile(profile);
        const profiles = await api.listProfiles();
        set({ profiles });
      } catch (err: any) {
        get().pushToast('error', `保存方案失败: ${err.message || err}`);
      }
    },

    selectProfile: async (profileId) => {
      try {
        const active = await api.activateProfile(profileId);
        set((s) => ({
          settings: s.settings ? { ...s.settings, active_profile_id: active.id } : s.settings,
        }));
        get().pushToast('info', `已切换方案：${active.name}`);
      } catch (err: any) {
        get().pushToast('error', `切换方案失败: ${err.message || err}`);
      }
    },

    removeProfile: async (profileId) => {
      try {
        await api.deleteProfile(profileId);
        const [profiles, settings] = await Promise.all([
          api.listProfiles(),
          api.getSettings(),
        ]);
        set({ profiles, settings });
        get().pushToast('success', '已删除方案');
      } catch (err: any) {
        get().pushToast('error', `删除失败: ${err.message || err}`);
      }
    },

    toggleTheme: async () => {
      const cur = get().settings;
      if (!cur) return;
      const nextTheme = cur.theme === 'dark' ? 'light' : 'dark';
      await get().saveSettings({ ...cur, theme: nextTheme });
    },

    startEngine: async () => {
      try {
        const profile = get().getActiveProfile();
        if (profile?.question_region && window.answerPilot?.checkOverlapToMini) {
          const check = await window.answerPilot.checkOverlapToMini(profile.question_region);
          if (check.switchedToMini) {
            await new Promise((r) => setTimeout(r, 180));
            get().pushToast('info', '主窗口遮挡题目区，已自动收起为悬浮条');
          }
        }
        const res = await api.startEngine();
        set({ engineState: res.state });
        get().pushToast(res.ok ? 'success' : 'warning', res.message);
      } catch (err: any) {
        get().pushToast('error', `启动失败: ${err.message || err}`);
      }
    },

    pauseEngine: async () => {
      try {
        const res = await api.pauseEngine();
        set({ engineState: res.state });
        get().pushToast('info', res.message);
      } catch (err: any) {
        get().pushToast('error', `操作失败: ${err.message || err}`);
      }
    },

    stopEngine: async () => {
      try {
        const res = await api.stopEngine();
        set({ engineState: res.state });
        window.answerPilot?.hideClickPulse();
      } catch (err: any) {
        get().pushToast('error', `停止失败: ${err.message || err}`);
      }
    },

    runSingleOcr: async () => {
      set({ busyAction: 'ocr' });
      let hid = false;
      try {
        const profile = get().getActiveProfile();
        if (profile?.question_region && window.answerPilot?.prepareCapture) {
          const prep = await window.answerPilot.prepareCapture(profile.question_region);
          hid = prep.hidden;
          pendingCaptureRestore = hid;
        }
        const res = await api.singleOcr();
        if (res.ok) {
          set({ lastRawOcr: res.ocr_result?.full_text || '', lastElapsedMs: res.elapsed_ms });
          get().pushToast('success', res.message);
        } else {
          get().pushToast('warning', res.message);
        }
      } catch (err: any) {
        const msg = `单次 OCR 失败: ${err.message || err}`;
        appendLocalLog('error', `[单次 OCR] ${msg}`);
        get().pushToast('error', msg);
      } finally {
        if (pendingCaptureRestore || hid) {
          pendingCaptureRestore = false;
          window.answerPilot?.restoreAfterCapture(true);
        }
        set({ busyAction: null });
      }
    },

    runSingleSolve: async (autoClick = false) => {
      set({ busyAction: 'solve' });
      let hid = false;
      try {
        const profile = get().getActiveProfile();
        if (profile?.question_region && window.answerPilot?.prepareCapture) {
          const prep = await window.answerPilot.prepareCapture(profile.question_region);
          hid = prep.hidden;
          pendingCaptureRestore = hid;
        }
        const res = await api.singleSolve(autoClick);
        if (res.ok) {
          set({
            lastQuestions: res.questions || [],
            lastRawOcr: res.ocr_result?.full_text || get().lastRawOcr,
            lastElapsedMs: res.elapsed_ms,
          });
          get().pushToast('success', res.message);
        } else {
          get().pushToast('warning', res.message);
        }
      } catch (err: any) {
        const msg = `单次解题失败: ${err.message || err}`;
        appendLocalLog('error', `[单次解题] ${msg}`);
        get().pushToast('error', msg);
      } finally {
        if (pendingCaptureRestore || hid) {
          pendingCaptureRestore = false;
          window.answerPilot?.restoreAfterCapture(true);
        }
        set({ busyAction: null });
      }
    },

    setLastRawOcr: (text) => set({ lastRawOcr: text }),

    solveEditedOcr: async (autoClick = false) => {
      const text = get().lastRawOcr.trim();
      if (!text) {
        get().pushToast('warning', '请先进行单次 OCR 或输入题目文本');
        return false;
      }
      set({ busyAction: 'solve-text' });
      try {
        const res = await api.solveFromText(text, autoClick);
        if (res.ok) {
          set({ lastQuestions: res.questions || [], lastElapsedMs: res.elapsed_ms });
          get().pushToast('success', res.message);
          return true;
        }
        get().pushToast('warning', res.message);
        return false;
      } catch (err: any) {
        const msg = `文本解题失败: ${err.message || err}`;
        appendLocalLog('error', `[文本解题] ${msg}`);
        get().pushToast('error', msg);
        return false;
      } finally {
        set({ busyAction: null });
      }
    },

    loadPaddleOcr: async () => {
      try {
        const res = await api.loadPaddle();
        set({ engineState: res.state });
        get().pushToast('info', res.message);
      } catch (err: any) {
        get().pushToast('error', `加载失败: ${err.message || err}`);
      }
    },

    unloadPaddleOcr: async () => {
      try {
        const res = await api.unloadPaddle();
        set({ engineState: res.state });
        get().pushToast('success', res.message);
      } catch (err: any) {
        get().pushToast('error', `卸载失败: ${err.message || err}`);
      }
    },

    clearHistory: async () => {
      await api.clearHistory();
      set({ history: [] });
      get().pushToast('info', '已清空答题历史');
    },

    clearLogs: () => set({ logs: [] }),

    getActiveProfile: () => {
      const { profiles, settings } = get();
      if (!profiles.length) return null;
      return profiles.find((p) => p.id === settings?.active_profile_id) || profiles[0];
    },
  };
});
