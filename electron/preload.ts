import { contextBridge, ipcRenderer } from 'electron';

export interface SelectionResult {
  cancelled: boolean;
  targetKey: string;
  displayId?: number;
  localRect?: { x: number; y: number; width: number; height: number };
  rect?: { x1: number; y1: number; x2: number; y2: number; dpi_scale: number };
}

contextBridge.exposeInMainWorld('answerPilot', {
  getAppInfo: () => ipcRenderer.invoke('app:get-info'),
  minimizeWindow: () => ipcRenderer.send('window:minimize'),
  toggleMaximizeWindow: () => ipcRenderer.send('window:toggle-maximize'),
  closeWindow: () => ipcRenderer.send('window:close'),
  switchToMini: () => ipcRenderer.send('mode:to-mini'),
  switchToMain: () => ipcRenderer.send('mode:to-main'),

  prepareCapture: (rect?: { x1: number; y1: number; x2: number; y2: number } | null): Promise<{ hidden: boolean }> =>
    ipcRenderer.invoke('window:prepare-capture', rect),
  restoreAfterCapture: (wasHidden: boolean) =>
    ipcRenderer.send('window:restore-after-capture', wasHidden),
  checkOverlapToMini: (rect?: { x1: number; y1: number; x2: number; y2: number } | null): Promise<{ switchedToMini: boolean }> =>
    ipcRenderer.invoke('window:check-overlap-to-mini', rect),

  startRegionSelect: (payload: {
    targetKey: string;
    title: string;
    existingRegions: Array<{
      key: string;
      label: string;
      color: string;
      rect: { x1: number; y1: number; x2: number; y2: number };
    }>;
  }): Promise<SelectionResult> => ipcRenderer.invoke('overlay:start-select', payload),

  sendSelectResult: (result: SelectionResult) =>
    ipcRenderer.send('overlay:select-result', result),

  showClickPulse: (pulse: {
    x: number;
    y: number;
    rect: { x1: number; y1: number; x2: number; y2: number };
    label: string;
  }) => ipcRenderer.send('overlay:show-pulse', pulse),

  hideClickPulse: () => ipcRenderer.send('overlay:hide-pulse'),

  onOverlayEnterSelect: (cb: (payload: any) => void) => {
    const handler = (_e: Electron.IpcRendererEvent, data: any) => cb(data);
    ipcRenderer.on('overlay:enter-select', handler);
    return () => ipcRenderer.removeListener('overlay:enter-select', handler);
  },

  onOverlayPulse: (cb: (payload: any) => void) => {
    const handler = (_e: Electron.IpcRendererEvent, data: any) => cb(data);
    ipcRenderer.on('overlay:pulse', handler);
    return () => ipcRenderer.removeListener('overlay:pulse', handler);
  },

  onOverlayClearPulses: (cb: () => void) => {
    const handler = () => cb();
    ipcRenderer.on('overlay:clear-pulses', handler);
    return () => ipcRenderer.removeListener('overlay:clear-pulses', handler);
  },

  onHotkey: (cb: (key: string) => void) => {
    const handler = (_e: Electron.IpcRendererEvent, key: string) => cb(key);
    ipcRenderer.on('hotkey:triggered', handler);
    return () => ipcRenderer.removeListener('hotkey:triggered', handler);
  },

  installPaddleGpu: (): Promise<{ ok: boolean; message: string }> =>
    ipcRenderer.invoke('backend:install-paddle-gpu'),

  getGpuInstallState: (): Promise<{ installing: boolean; message: string }> =>
    ipcRenderer.invoke('backend:get-gpu-install-state'),

  onGpuInstallProgress: (cb: (payload: { status: 'running' | 'done' | 'error'; message: string }) => void) => {
    const handler = (_e: Electron.IpcRendererEvent, data: any) => cb(data);
    ipcRenderer.on('gpu-install:progress', handler);
    return () => ipcRenderer.removeListener('gpu-install:progress', handler);
  },
});
