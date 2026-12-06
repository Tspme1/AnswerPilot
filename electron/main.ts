import {
  app,
  BrowserWindow,
  globalShortcut,
  ipcMain,
  Menu,
  nativeImage,
  screen,
  Tray,
} from 'electron';
import path from 'path';
import fs from 'fs';
import http from 'http';
import { spawn, spawnSync, ChildProcess } from 'child_process';

const BACKEND_HOST = process.env.ANSWERPILOT_HOST || '127.0.0.1';
const BACKEND_PORT = Number(process.env.ANSWERPILOT_PORT || '18765');
const BACKEND_URL = `http://${BACKEND_HOST}:${BACKEND_PORT}`;
const DEV_SERVER_URL = process.env.VITE_DEV_SERVER_URL || '';

// Portable single-folder mode: redirect ALL Electron & backend data/cache into <exeDir>/data
// Must run BEFORE app.requestSingleInstanceLock() so even SingletonLock stays inside the portable folder (0 bytes on C:).
let PORTABLE_DATA_ROOT: string | null = null;
if (app.isPackaged) {
  const exeDir = path.dirname(app.getPath('exe'));
  const candidateDataDir = path.join(exeDir, 'data');
  try {
    const electronUserData = path.join(candidateDataDir, 'electron');
    const electronTmpDir = path.join(candidateDataDir, 'cache', 'tmp');
    const electronLogsDir = path.join(candidateDataDir, 'logs', 'electron');
    const crashDumpsDir = path.join(candidateDataDir, 'cache', 'crashDumps');
    fs.mkdirSync(electronUserData, { recursive: true });
    fs.mkdirSync(electronTmpDir, { recursive: true });
    fs.mkdirSync(electronLogsDir, { recursive: true });
    fs.mkdirSync(crashDumpsDir, { recursive: true });
    const probeFile = path.join(candidateDataDir, '.write_probe');
    fs.writeFileSync(probeFile, 'ok');
    fs.rmSync(probeFile, { force: true });

    app.setPath('userData', electronUserData);
    app.setPath('sessionData', electronUserData);
    app.setPath('crashDumps', crashDumpsDir);
    app.setPath('temp', electronTmpDir);
    app.setAppLogsPath(electronLogsDir);
    PORTABLE_DATA_ROOT = candidateDataDir;
  } catch (err) {
    console.warn('[Portable] 软件所在目录不可写，自动回退到系统 userData 目录:', err);
  }
}

// Enforce single instance before doing any work
const gotTheLock = app.requestSingleInstanceLock();
if (!gotTheLock) {
  app.quit();
}

let mainWindow: BrowserWindow | null = null;
let miniWindow: BrowserWindow | null = null;
const overlayWindows = new Map<number, BrowserWindow>();
let tray: Tray | null = null;
let backendProcess: ChildProcess | null = null;
let isQuitting = false;
let hasShownTrayHint = false;
let isInstallingGpu = false;
let lastGpuInstallMessage = '';

interface LocalRect {
  x: number;
  y: number;
  width: number;
  height: number;
}

interface OverlaySelectionPayload {
  targetKey: string;
  title: string;
  existingRegions: Array<{
    key: string;
    label: string;
    color: string;
    rect: { x1: number; y1: number; x2: number; y2: number };
    localRect?: LocalRect;
  }>;
  displayId?: number;
  displayLabel?: string;
  multiDisplay?: boolean;
  scaleFactor: number;
  screenBounds: { x: number; y: number; width: number; height: number };
}

function getAppUrl(routeHash: string): string {
  if (DEV_SERVER_URL) {
    return `${DEV_SERVER_URL}#${routeHash}`;
  }
  const indexPath = path.resolve(__dirname, '../dist-web/index.html');
  return `file://${indexPath.replace(/\\/g, '/')}#${routeHash}`;
}

function getAppIconPath(): string | undefined {
  const candidates = [
    ...(app.isPackaged
      ? [
          path.join(process.resourcesPath, 'assets', 'icon.ico'),
          path.join(process.resourcesPath, 'assets', 'icon.png'),
        ]
      : []),
    path.resolve(__dirname, '../assets/icon.ico'),
    path.resolve(__dirname, '../assets/icon.png'),
  ];
  return candidates.find((p) => fs.existsSync(p));
}

function getBackendPaths(): { backendDir: string; pythonExe: string; dataDir: string } {
  if (app.isPackaged) {
    const backendDir = path.join(process.resourcesPath, 'backend');
    const bundledPy = path.join(backendDir, 'python', 'python.exe');
    const dataDir = PORTABLE_DATA_ROOT || path.join(app.getPath('userData'), 'data');
    return {
      backendDir,
      pythonExe: fs.existsSync(bundledPy) ? bundledPy : 'python',
      dataDir,
    };
  }
  const projectRoot = path.resolve(__dirname, '..');
  const backendDir = path.join(projectRoot, 'backend');
  const venvPython = path.join(backendDir, '.venv', 'Scripts', 'python.exe');
  return {
    backendDir,
    pythonExe: fs.existsSync(venvPython) ? venvPython : 'python',
    dataDir: path.join(projectRoot, 'data'),
  };
}

function checkBackendAlive(): Promise<boolean> {
  return new Promise((resolve) => {
    const req = http.get(`${BACKEND_URL}/health`, (res) => {
      res.resume();
      resolve(res.statusCode === 200);
    });
    req.on('error', () => resolve(false));
    req.setTimeout(1000, () => {
      req.destroy();
      resolve(false);
    });
  });
}

async function ensureBackendRunning(): Promise<void> {
  if (await checkBackendAlive()) {
    return;
  }

  const { backendDir, pythonExe, dataDir } = getBackendPaths();
  const cacheRoot = path.join(dataDir, 'cache');
  const tmpDir = path.join(cacheRoot, 'tmp');
  fs.mkdirSync(dataDir, { recursive: true });
  fs.mkdirSync(tmpDir, { recursive: true });

  backendProcess = spawn(pythonExe, ['-m', 'app.main'], {
    cwd: backendDir,
    env: {
      ...process.env,
      ANSWERPILOT_HOST: BACKEND_HOST,
      ANSWERPILOT_PORT: String(BACKEND_PORT),
      ANSWERPILOT_DATA_DIR: dataDir,
      // Redirect ALL Paddle/PaddleX/HF/ModelScope caches into AnswerPilot's own data folder (zero C:\Users\<user>\.paddlex pollution)
      PADDLE_PDX_CACHE_HOME: path.join(cacheRoot, 'paddlex'),
      PADDLEX_HOME: path.join(cacheRoot, 'paddlex'),
      PADDLE_HOME: path.join(cacheRoot, 'paddle'),
      HF_HOME: path.join(cacheRoot, 'huggingface'),
      MODELSCOPE_CACHE: path.join(cacheRoot, 'modelscope'),
      PADDLE_PDX_DISABLE_MODEL_SOURCE_CHECK: 'True',
      TMP: tmpDir,
      TEMP: tmpDir,
      PYTHONNOUSERSITE: '1',
      PYTHONUTF8: '1',
    },
    stdio: 'pipe',
    windowsHide: true,
  });

  backendProcess.stdout?.on('data', (d) => {
    process.stdout.write(`[Backend] ${d.toString()}`);
  });
  backendProcess.stderr?.on('data', (d) => {
    process.stderr.write(`[Backend] ${d.toString()}`);
  });

  for (let i = 0; i < 30; i++) {
    if (await checkBackendAlive()) {
      return;
    }
    await new Promise((r) => setTimeout(r, 500));
  }
}

function stopBackendProcess(): Promise<void> {
  return new Promise((resolve) => {
    if (!backendProcess || backendProcess.killed) {
      backendProcess = null;
      resolve();
      return;
    }
    const proc = backendProcess;
    backendProcess = null;
    proc.once('exit', () => resolve());
    try {
      proc.kill();
    } catch {
      resolve();
    }
    setTimeout(() => resolve(), 2500);
  });
}

function runSubprocessLogged(
  cmd: string,
  args: string[],
  cwd: string,
  onLine: (line: string) => void,
  extraEnv?: Record<string, string>
): Promise<number> {
  return new Promise((resolve) => {
    const child = spawn(cmd, args, {
      cwd,
      env: { ...process.env, PYTHONUTF8: '1', ...(extraEnv || {}) },
      stdio: 'pipe',
      windowsHide: true,
    });
    const handle = (chunk: Buffer) => {
      const lines = chunk
        .toString()
        .split(/\r?\n/)
        .map((s) => s.trim())
        .filter(Boolean);
      for (const ln of lines) {
        onLine(ln);
      }
    };
    child.stdout?.on('data', handle);
    child.stderr?.on('data', handle);
    child.on('error', (err) => {
      onLine(`进程启动失败: ${err.message}`);
      resolve(1);
    });
    child.on('close', (code) => resolve(code ?? 1));
  });
}

function sendGpuProgress(status: 'running' | 'done' | 'error', message: string): void {
  lastGpuInstallMessage = message;
  mainWindow?.webContents.send('gpu-install:progress', { status, message });
}

async function installPaddleGpuFromChinaMirror(): Promise<{ ok: boolean; message: string }> {
  if (isInstallingGpu) {
    return { ok: false, message: 'GPU 加速包正在下载安装中，请稍候' };
  }
  isInstallingGpu = true;
  const { backendDir, pythonExe: venvPython } = getBackendPaths();
  // Keep ALL temp/streaming files strictly inside the app's own directory (zero C-drive residue!)
  const localTmpDir = path.join(backendDir, '.gpu_install_tmp');
  const gpuEnv: Record<string, string> = {
    TMP: localTmpDir,
    TEMP: localTmpDir,
    TMPDIR: localTmpDir,
    PIP_NO_CACHE_DIR: '1',
    PIP_CACHE_DIR: localTmpDir,
    UV_NO_CACHE: '1',
    UV_CACHE_DIR: localTmpDir,
    UV_LINK_MODE: 'copy',
    PYTHONNOUSERSITE: '1',
    PYTHONUTF8: '1',
  };

  try {
    fs.mkdirSync(localTmpDir, { recursive: true });
    sendGpuProgress('running', '正在暂停后端引擎以释放模型文件锁...');
    await stopBackendProcess();
    await new Promise((r) => setTimeout(r, 400));

    // Prefer uv (fast parallel downloader with --no-cache); fall back to pip --no-cache-dir
    const useUv =
      spawnSync('uv', ['--version'], { stdio: 'ignore', windowsHide: true }).status === 0;
    const paddleIndex = 'https://www.paddlepaddle.org.cn/packages/stable/cu118/';
    const tsinghuaMirror = 'https://pypi.tuna.tsinghua.edu.cn/simple';

    sendGpuProgress('running', '正在卸载旧 CPU 版 paddlepaddle...');
    if (useUv) {
      await runSubprocessLogged(
        'uv',
        ['pip', 'uninstall', '--no-cache', '--python', venvPython, 'paddlepaddle'],
        backendDir,
        (ln) => sendGpuProgress('running', ln.slice(0, 110)),
        gpuEnv
      );
    } else {
      await runSubprocessLogged(
        venvPython,
        ['-m', 'pip', 'uninstall', '-y', 'paddlepaddle'],
        backendDir,
        (ln) => sendGpuProgress('running', ln.slice(0, 110)),
        gpuEnv
      );
    }

    sendGpuProgress('running', '正在从百度飞桨国内源流式下载并解压 paddlepaddle-gpu (cu118，C 盘零缓存)...');
    const installArgs = useUv
      ? [
          'pip',
          'install',
          '--no-cache',
          '--python',
          venvPython,
          'paddlepaddle-gpu==3.3.1',
          '--default-index',
          paddleIndex,
          '--extra-index-url',
          tsinghuaMirror,
          '--index-strategy',
          'unsafe-best-match',
        ]
      : [
          '-m',
          'pip',
          'install',
          '--no-cache-dir',
          'paddlepaddle-gpu==3.3.1',
          '-i',
          paddleIndex,
          '--extra-index-url',
          tsinghuaMirror,
        ];

    const code = await runSubprocessLogged(
      useUv ? 'uv' : venvPython,
      installArgs,
      backendDir,
      (ln) => sendGpuProgress('running', ln.slice(0, 110)),
      gpuEnv
    );

    if (code !== 0) {
      sendGpuProgress('error', 'GPU 加速包安装失败，正在恢复后端服务...');
      await ensureBackendRunning();
      return { ok: false, message: '从国内源安装 paddlepaddle-gpu 失败，请检查网络连接后重试' };
    }

    sendGpuProgress('running', '正在清理安装临时目录并热重启后端引擎...');
    try {
      fs.rmSync(localTmpDir, { recursive: true, force: true });
    } catch {
      // ignore cleanup lock
    }
    await ensureBackendRunning();
    sendGpuProgress('done', 'GPU 加速包 (cu118) 已安装就绪（已清理临时文件，C 盘零残留）！');
    return { ok: true, message: 'GPU 加速包 (cu118) 安装完成并已清理全部缓存，现在可以勾选启用 GPU 加速！' };
  } catch (err: any) {
    await ensureBackendRunning();
    const msg = `安装过程异常: ${err?.message || err}`;
    sendGpuProgress('error', msg);
    return { ok: false, message: msg };
  } finally {
    try {
      fs.rmSync(localTmpDir, { recursive: true, force: true });
    } catch {
      // ignore
    }
    isInstallingGpu = false;
  }
}

function showMainWindow(): void {
  miniWindow?.hide();
  if (!mainWindow || mainWindow.isDestroyed()) {
    mainWindow = createMainWindow();
  }
  if (mainWindow.isMinimized()) {
    mainWindow.restore();
  }
  mainWindow.show();
  mainWindow.focus();
}

function showMiniWindow(): void {
  if (!miniWindow || miniWindow.isDestroyed()) {
    miniWindow = createMiniWindow();
  }
  miniWindow.show();
  mainWindow?.hide();
}

function triggerStopEngine(): void {
  http
    .request(`${BACKEND_URL}/api/engine/stop`, { method: 'POST' })
    .on('error', () => {})
    .end();
  mainWindow?.webContents.send('hotkey:triggered', 'STOP');
  miniWindow?.webContents.send('hotkey:triggered', 'STOP');
}

function postJsonToBackend(apiPath: string, body: unknown): Promise<void> {
  return new Promise((resolve) => {
    const payload = JSON.stringify(body);
    const req = http.request(
      `${BACKEND_URL}${apiPath}`,
      {
        method: 'POST',
        headers: {
          'Content-Type': 'application/json',
          'Content-Length': Buffer.byteLength(payload),
        },
        timeout: 2500,
      },
      (res) => {
        res.resume();
        res.on('end', () => resolve());
      }
    );
    req.on('error', () => resolve());
    req.on('timeout', () => {
      req.destroy();
      resolve();
    });
    req.write(payload);
    req.end();
  });
}

function doesMainWindowOverlapRect(rect: { x1: number; y1: number; x2: number; y2: number }): boolean {
  if (!mainWindow || mainWindow.isDestroyed() || !mainWindow.isVisible() || mainWindow.isMinimized()) {
    return false;
  }
  const phys = screen.dipToScreenRect(mainWindow, mainWindow.getBounds());
  const wx1 = phys.x;
  const wy1 = phys.y;
  const wx2 = phys.x + phys.width;
  const wy2 = phys.y + phys.height;
  return wx1 < rect.x2 && wx2 > rect.x1 && wy1 < rect.y2 && wy2 > rect.y1;
}

function createTray(): void {
  if (tray) return;
  const iconPath = getAppIconPath();
  const trayIcon = iconPath ? nativeImage.createFromPath(iconPath) : nativeImage.createEmpty();
  tray = new Tray(trayIcon);
  tray.setToolTip('AnswerPilot — 智能屏幕自动答题助手');

  const contextMenu = Menu.buildFromTemplate([
    {
      label: '显示主界面',
      click: () => showMainWindow(),
    },
    {
      label: '切换迷你悬浮条',
      click: () => showMiniWindow(),
    },
    { type: 'separator' },
    {
      label: '启动 / 暂停自动答题 (F9)',
      click: () => {
        mainWindow?.webContents.send('hotkey:triggered', 'F9');
        miniWindow?.webContents.send('hotkey:triggered', 'F9');
      },
    },
    {
      label: '紧急停止 (F10)',
      click: () => triggerStopEngine(),
    },
    { type: 'separator' },
    {
      label: '彻底退出 AnswerPilot',
      click: () => {
        isQuitting = true;
        app.quit();
      },
    },
  ]);

  tray.setContextMenu(contextMenu);
  tray.on('click', () => {
    if (mainWindow && mainWindow.isVisible() && !mainWindow.isMinimized()) {
      mainWindow.focus();
    } else {
      showMainWindow();
    }
  });
  tray.on('double-click', () => showMainWindow());
}

function createMainWindow(): BrowserWindow {
  const win = new BrowserWindow({
    width: 1320,
    height: 860,
    minWidth: 1060,
    minHeight: 700,
    frame: false,
    icon: getAppIconPath(),
    backgroundColor: '#EEF3FB',
    show: false,
    webPreferences: {
      preload: path.join(__dirname, 'preload.js'),
      contextIsolation: true,
      nodeIntegration: false,
    },
  });

  win.loadURL(getAppUrl('/'));
  win.once('ready-to-show', () => {
    win.show();
  });

  // Hide to system tray when user clicks the close button, unless quitting from tray
  win.on('close', (e) => {
    if (!isQuitting) {
      e.preventDefault();
      win.hide();
      if (!hasShownTrayHint && tray && process.platform === 'win32') {
        hasShownTrayHint = true;
        tray.displayBalloon({
          title: 'AnswerPilot 仍在后台运行',
          content: '点击右下角托盘图标可随时打开界面，右键图标可彻底退出。',
          iconType: 'info',
        });
      }
    }
  });

  win.on('closed', () => {
    mainWindow = null;
  });

  return win;
}

function createMiniWindow(): BrowserWindow {
  const primary = screen.getPrimaryDisplay();
  const width = 384;
  const height = 60;
  const x = Math.round(primary.workArea.x + primary.workArea.width - width - 24);
  const y = Math.round(primary.workArea.y + 20);

  const win = new BrowserWindow({
    width,
    height,
    x,
    y,
    frame: false,
    icon: getAppIconPath(),
    transparent: true,
    alwaysOnTop: true,
    resizable: false,
    skipTaskbar: true,
    hasShadow: false,
    show: false,
    webPreferences: {
      preload: path.join(__dirname, 'preload.js'),
      contextIsolation: true,
      nodeIntegration: false,
    },
  });

  win.setAlwaysOnTop(true, 'screen-saver');
  win.loadURL(getAppUrl('/mini'));
  win.on('closed', () => {
    miniWindow = null;
  });
  return win;
}

function createOverlayWindowForDisplay(display: Electron.Display): BrowserWindow {
  const { x, y, width, height } = display.bounds;

  const win = new BrowserWindow({
    x,
    y,
    width,
    height,
    frame: false,
    transparent: true,
    alwaysOnTop: true,
    resizable: false,
    movable: false,
    skipTaskbar: true,
    focusable: true,
    hasShadow: false,
    show: false,
    webPreferences: {
      preload: path.join(__dirname, 'preload.js'),
      contextIsolation: true,
      nodeIntegration: false,
    },
  });

  win.setAlwaysOnTop(true, 'screen-saver');
  win.setIgnoreMouseEvents(true, { forward: true });
  win.setBounds(display.bounds);
  win.loadURL(getAppUrl('/overlay'));
  win.on('closed', () => {
    overlayWindows.delete(display.id);
  });
  return win;
}

function waitForWindowLoaded(win: BrowserWindow): Promise<void> {
  if (!win.webContents.isLoadingMainFrame()) {
    return Promise.resolve();
  }
  return new Promise((resolve) => {
    const done = () => resolve();
    win.webContents.once('did-finish-load', done);
    setTimeout(done, 2500);
  });
}

async function ensureOverlaysReady(): Promise<Map<number, BrowserWindow>> {
  const displays = screen.getAllDisplays();
  const activeIds = new Set(displays.map((d) => d.id));

  for (const [id, win] of Array.from(overlayWindows.entries())) {
    if (!activeIds.has(id) || win.isDestroyed()) {
      if (!win.isDestroyed()) win.destroy();
      overlayWindows.delete(id);
    }
  }

  const loadWaits: Promise<void>[] = [];
  for (const display of displays) {
    let win = overlayWindows.get(display.id);
    if (!win || win.isDestroyed()) {
      win = createOverlayWindowForDisplay(display);
      overlayWindows.set(display.id, win);
    }
    win.setBounds(display.bounds);
    if (win.webContents.isLoadingMainFrame()) {
      loadWaits.push(waitForWindowLoaded(win));
    }
  }

  if (loadWaits.length > 0) {
    await Promise.all(loadWaits);
  }
  return overlayWindows;
}

function projectPhysRectToDisplayLocal(
  win: BrowserWindow,
  display: Electron.Display,
  rect: { x1: number; y1: number; x2: number; y2: number }
): LocalRect {
  const dip = screen.screenToDipRect(win, {
    x: Math.round(rect.x1),
    y: Math.round(rect.y1),
    width: Math.max(1, Math.round(rect.x2 - rect.x1)),
    height: Math.max(1, Math.round(rect.y2 - rect.y1)),
  });
  return {
    x: dip.x - display.bounds.x,
    y: dip.y - display.bounds.y,
    width: dip.width,
    height: dip.height,
  };
}

function registerGlobalHotkeys(): void {
  globalShortcut.unregisterAll();

  globalShortcut.register('F8', () => {
    mainWindow?.webContents.send('hotkey:triggered', 'F8');
  });

  globalShortcut.register('F9', () => {
    mainWindow?.webContents.send('hotkey:triggered', 'F9');
    miniWindow?.webContents.send('hotkey:triggered', 'F9');
  });

  globalShortcut.register('F10', () => {
    triggerStopEngine();
  });
}

function setupIpc(): void {
  ipcMain.handle('app:get-info', () => {
    const primary = screen.getPrimaryDisplay();
    return {
      backendUrl: BACKEND_URL,
      scaleFactor: primary.scaleFactor,
      screenBounds: primary.bounds,
    };
  });

  ipcMain.on('window:minimize', () => mainWindow?.minimize());
  ipcMain.on('window:toggle-maximize', () => {
    if (!mainWindow) return;
    if (mainWindow.isMaximized()) mainWindow.unmaximize();
    else mainWindow.maximize();
  });
  ipcMain.on('window:close', () => mainWindow?.close());

  ipcMain.on('mode:to-mini', () => showMiniWindow());
  ipcMain.on('mode:to-main', () => showMainWindow());

  ipcMain.handle(
    'window:prepare-capture',
    async (_event, rect?: { x1: number; y1: number; x2: number; y2: number } | null) => {
      if (!rect || !doesMainWindowOverlapRect(rect)) {
        return { hidden: false };
      }
      mainWindow?.hide();
      await new Promise((r) => setTimeout(r, 140));
      return { hidden: true };
    }
  );

  ipcMain.on('window:restore-after-capture', (_event, wasHidden: boolean) => {
    if (wasHidden && mainWindow && !mainWindow.isDestroyed() && !mainWindow.isVisible()) {
      mainWindow.show();
    }
  });

  ipcMain.handle(
    'window:check-overlap-to-mini',
    (_event, rect?: { x1: number; y1: number; x2: number; y2: number } | null) => {
      if (rect && doesMainWindowOverlapRect(rect)) {
        showMiniWindow();
        return { switchedToMini: true };
      }
      return { switchedToMini: false };
    }
  );

  ipcMain.handle('backend:install-paddle-gpu', async () => {
    return installPaddleGpuFromChinaMirror();
  });

  ipcMain.handle('backend:get-gpu-install-state', () => ({
    installing: isInstallingGpu,
    message: lastGpuInstallMessage,
  }));

  ipcMain.handle(
    'overlay:start-select',
    async (
      _event,
      payload: Omit<OverlaySelectionPayload, 'scaleFactor' | 'screenBounds' | 'displayId' | 'displayLabel' | 'multiDisplay'>
    ) => {
      const ovMap = await ensureOverlaysReady();
      const displays = screen.getAllDisplays();
      const primaryId = screen.getPrimaryDisplay().id;
      const cursorDisplayId = screen.getDisplayNearestPoint(screen.getCursorScreenPoint()).id;
      const wasMainVisible = mainWindow?.isVisible() ?? false;

      if (wasMainVisible) {
        mainWindow?.hide();
      }
      miniWindow?.hide();

      await new Promise((r) => setTimeout(r, 120));

      displays.forEach((display, idx) => {
        const ov = ovMap.get(display.id);
        if (!ov || ov.isDestroyed()) return;
        ov.setBounds(display.bounds);
        ov.setIgnoreMouseEvents(false);
        ov.setFocusable(true);
        ov.show();
        // Re-apply bounds after show() so mixed-DPI secondary displays never snap to primary DPI dimensions
        ov.setBounds(display.bounds);

        const projectedRegions = (payload.existingRegions || [])
          .map((reg) => {
            const localRect = projectPhysRectToDisplayLocal(ov, display, reg.rect);
            return { ...reg, localRect };
          })
          .filter(
            (reg) =>
              reg.localRect.x + reg.localRect.width > 0 &&
              reg.localRect.y + reg.localRect.height > 0 &&
              reg.localRect.x < display.bounds.width &&
              reg.localRect.y < display.bounds.height
          );

        const fullPayload: OverlaySelectionPayload = {
          ...payload,
          existingRegions: projectedRegions,
          displayId: display.id,
          displayLabel: display.id === primaryId ? '主屏' : `副屏 ${idx + 1}`,
          multiDisplay: displays.length > 1,
          scaleFactor: display.scaleFactor,
          screenBounds: display.bounds,
        };
        ov.webContents.send('overlay:enter-select', fullPayload);
      });

      const focusWin = ovMap.get(cursorDisplayId) || ovMap.get(primaryId) || displays.map((d) => ovMap.get(d.id)).find(Boolean);
      if (focusWin && !focusWin.isDestroyed()) {
        focusWin.focus();
      }

      return new Promise((resolve) => {
        const onDone = async (
          _ev: Electron.IpcMainEvent,
          result: {
            cancelled: boolean;
            targetKey: string;
            displayId?: number;
            localRect?: LocalRect;
            rect?: { x1: number; y1: number; x2: number; y2: number; dpi_scale?: number };
          }
        ) => {
          ipcMain.removeListener('overlay:select-result', onDone);
          for (const ov of ovMap.values()) {
            if (!ov.isDestroyed()) {
              ov.setIgnoreMouseEvents(true, { forward: true });
              ov.hide();
            }
          }

          let finalRect = result.rect;
          if (!result.cancelled && result.localRect) {
            const srcDisplay =
              displays.find((d) => d.id === result.displayId) || screen.getPrimaryDisplay();
            const srcWin = ovMap.get(srcDisplay.id) || focusWin || null;
            const dipRect = {
              x: Math.round(srcDisplay.bounds.x + result.localRect.x),
              y: Math.round(srcDisplay.bounds.y + result.localRect.y),
              width: Math.max(1, Math.round(result.localRect.width)),
              height: Math.max(1, Math.round(result.localRect.height)),
            };
            const phys = srcWin ? screen.dipToScreenRect(srcWin, dipRect) : null;
            if (phys) {
              finalRect = {
                x1: phys.x,
                y1: phys.y,
                x2: phys.x + phys.width,
                y2: phys.y + phys.height,
                dpi_scale: srcDisplay.scaleFactor,
              };
            }
          }

          const finalResult = {
            cancelled: result.cancelled,
            targetKey: result.targetKey,
            rect: finalRect,
          };

          // Capture clean desktop preview BEFORE showing mainWindow back on top!
          if (!finalResult.cancelled && finalResult.targetKey === 'question' && finalResult.rect) {
            await new Promise((r) => setTimeout(r, 90));
            await postJsonToBackend('/api/screen/preview-region', finalResult.rect);
          }

          if (wasMainVisible && mainWindow && !mainWindow.isDestroyed()) {
            mainWindow.show();
            mainWindow.focus();
          }
          resolve(finalResult);
        };
        ipcMain.once('overlay:select-result', onDone);
      });
    }
  );

  ipcMain.on(
    'overlay:show-pulse',
    (
      _event,
      pulseData: {
        x: number;
        y: number;
        rect: { x1: number; y1: number; x2: number; y2: number };
        label: string;
      }
    ) => {
      const dipPt = screen.screenToDipPoint({
        x: Math.round(pulseData.x),
        y: Math.round(pulseData.y),
      });
      const targetDisplay = screen.getDisplayNearestPoint(dipPt);
      let ov = overlayWindows.get(targetDisplay.id);
      if (!ov || ov.isDestroyed()) {
        ov = createOverlayWindowForDisplay(targetDisplay);
        overlayWindows.set(targetDisplay.id, ov);
      }
      ov.setBounds(targetDisplay.bounds);
      ov.setIgnoreMouseEvents(true, { forward: true });
      ov.setFocusable(false);
      if (!ov.isVisible()) {
        ov.showInactive();
      }
      ov.setBounds(targetDisplay.bounds);
      const localX = dipPt.x - targetDisplay.bounds.x;
      const localY = dipPt.y - targetDisplay.bounds.y;
      const localRect = projectPhysRectToDisplayLocal(ov, targetDisplay, pulseData.rect);
      ov.webContents.send('overlay:pulse', {
        ...pulseData,
        localPoint: { x: localX, y: localY },
        localRect,
        scaleFactor: targetDisplay.scaleFactor,
        screenBounds: targetDisplay.bounds,
      });
    }
  );

  ipcMain.on('overlay:hide-pulse', () => {
    for (const ov of overlayWindows.values()) {
      if (!ov.isDestroyed()) {
        ov.webContents.send('overlay:clear-pulses');
        ov.hide();
      }
    }
  });
}

if (gotTheLock) {
  app.on('second-instance', () => {
    showMainWindow();
  });

  app.whenReady().then(async () => {
    setupIpc();
    createTray();
    await ensureBackendRunning();
    mainWindow = createMainWindow();
    miniWindow = createMiniWindow();
    await ensureOverlaysReady();
    screen.on('display-removed', (_event, oldDisplay) => {
      const ov = overlayWindows.get(oldDisplay.id);
      if (ov && !ov.isDestroyed()) {
        ov.destroy();
      }
      overlayWindows.delete(oldDisplay.id);
    });
    registerGlobalHotkeys();
  });

  app.on('before-quit', () => {
    isQuitting = true;
  });

  app.on('will-quit', () => {
    globalShortcut.unregisterAll();
    for (const ov of overlayWindows.values()) {
      if (!ov.isDestroyed()) ov.destroy();
    }
    overlayWindows.clear();
    if (tray) {
      tray.destroy();
      tray = null;
    }
    if (backendProcess && !backendProcess.killed) {
      backendProcess.kill();
    }
  });

  app.on('window-all-closed', () => {
    // Keep running in system tray until user explicitly clicks Quit in tray menu
    if (isQuitting && process.platform !== 'darwin') {
      app.quit();
    }
  });
}
