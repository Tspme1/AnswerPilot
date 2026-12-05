import type {
  AppSettings,
  EngineStateSnapshot,
  HistoryRecord,
  OCRResult,
  ProfileConfig,
  SolvedQuestion,
} from '@/types/api';

let baseUrl = 'http://127.0.0.1:18765';

export function setBackendUrl(url: string) {
  baseUrl = url.replace(/\/+$/, '');
}

export function getBackendUrl(): string {
  return baseUrl;
}

export function getWsUrl(): string {
  return baseUrl.replace(/^http/, 'ws') + '/ws/events';
}

async function request<T>(path: string, init?: RequestInit): Promise<T> {
  const res = await fetch(`${baseUrl}${path}`, {
    headers: { 'Content-Type': 'application/json', ...(init?.headers || {}) },
    ...init,
  });
  if (!res.ok) {
    const text = await res.text().catch(() => '');
    throw new Error(text || `HTTP ${res.status}`);
  }
  return res.json() as Promise<T>;
}

export const api = {
  health: () =>
    request<{ ok: boolean; service: string; state: EngineStateSnapshot }>('/health'),

  getSettings: () => request<AppSettings>('/api/settings'),
  updateSettings: (settings: AppSettings) =>
    request<AppSettings>('/api/settings', {
      method: 'PUT',
      body: JSON.stringify(settings),
    }),
  testConnection: (target: string, settings?: AppSettings) =>
    request<{ ok: boolean; message: string }>('/api/settings/test', {
      method: 'POST',
      body: JSON.stringify({ target, settings }),
    }),

  listProfiles: () => request<ProfileConfig[]>('/api/profiles'),
  upsertProfile: (profile: ProfileConfig) =>
    request<ProfileConfig>('/api/profiles', {
      method: 'POST',
      body: JSON.stringify(profile),
    }),
  activateProfile: (profileId: string) =>
    request<ProfileConfig>(`/api/profiles/${encodeURIComponent(profileId)}/activate`, {
      method: 'POST',
    }),
  deleteProfile: (profileId: string) =>
    request<{ ok: boolean }>(`/api/profiles/${encodeURIComponent(profileId)}`, {
      method: 'DELETE',
    }),

  getEngineState: () => request<EngineStateSnapshot>('/api/engine/state'),
  startEngine: () =>
    request<{ ok: boolean; message: string; state: EngineStateSnapshot }>(
      '/api/engine/start',
      { method: 'POST' }
    ),
  pauseEngine: () =>
    request<{ ok: boolean; message: string; state: EngineStateSnapshot }>(
      '/api/engine/pause',
      { method: 'POST' }
    ),
  stopEngine: () =>
    request<{ ok: boolean; message: string; state: EngineStateSnapshot }>(
      '/api/engine/stop',
      { method: 'POST' }
    ),
  singleOcr: () =>
    request<{
      ok: boolean;
      message: string;
      ocr_result?: OCRResult;
      preview_b64?: string;
      elapsed_ms: number;
    }>('/api/engine/single-ocr', { method: 'POST' }),
  singleSolve: (autoClick = false) =>
    request<{
      ok: boolean;
      message: string;
      ocr_result?: OCRResult;
      questions: SolvedQuestion[];
      preview_b64?: string;
      elapsed_ms: number;
    }>(`/api/engine/single-solve?auto_click=${autoClick ? 'true' : 'false'}`, {
      method: 'POST',
    }),
  solveFromText: (text: string, autoClick = false) =>
    request<{
      ok: boolean;
      message: string;
      questions: SolvedQuestion[];
      elapsed_ms: number;
    }>('/api/engine/solve-text', {
      method: 'POST',
      body: JSON.stringify({ text, auto_click: autoClick }),
    }),
  loadPaddle: () =>
    request<{ ok: boolean; message: string; state: EngineStateSnapshot }>(
      '/api/ocr/paddle/load',
      { method: 'POST' }
    ),
  unloadPaddle: () =>
    request<{ ok: boolean; message: string; state: EngineStateSnapshot }>(
      '/api/ocr/paddle/unload',
      { method: 'POST' }
    ),
  getPaddleGpuStatus: () =>
    request<{
      gpu_installed: boolean;
      cuda_ready: boolean;
      has_nvidia_gpu: boolean;
      gpu_name: string;
      mirror_label: string;
    }>('/api/ocr/paddle/gpu-status'),

  listHistory: (limit = 100) =>
    request<HistoryRecord[]>(`/api/history?limit=${limit}`),
  clearHistory: () =>
    request<{ ok: boolean }>('/api/history', { method: 'DELETE' }),
};
