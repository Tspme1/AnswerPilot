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
let overlayWindow: BrowserWindow | null = null;
let tray: Tray | null = null;
let backendProcess: ChildProcess | null = null;
let isQuitting = false;
let hasShownTrayHint = false;
let isInstallingGpu = false;
let lastGpuInstallMessage = '';

interface OverlaySelectionPayload {
  targetKey: string;
  title: string;
  existingRegions: Array<{
    key: string;
    label: string;
    color: string;
    rect: { x1: number; y1: number; x2: number; y2: number };
  }>;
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
  const b = mainWindow.getBounds();
  const display = screen.getDisplayMatching(b);
  const sf = display.scaleFactor || 1;
  const wx1 = b.x * sf;
  const wy1 = b.y * sf;
  const wx2 = (b.x + b.width) * sf;
  const wy2 = (b.y + b.height) * sf;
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

function createOverlayWindow(): BrowserWindow {
  const primary = screen.getPrimaryDisplay();
  const { x, y, width, height } = primary.bounds;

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
  win.loadURL(getAppUrl('/overlay'));
  win.on('closed', () => {
    overlayWindow = null;
  });
  return win;
}

function ensureOverlayReady(): BrowserWindow {
  if (!overlayWindow || overlayWindow.isDestroyed()) {
    overlayWindow = createOverlayWindow();
  }
  const primary = screen.getPrimaryDisplay();
  overlayWindow.setBounds(primary.bounds);
  return overlayWindow;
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
    async (_event, payload: Omit<OverlaySelectionPayload, 'scaleFactor' | 'screenBounds'>) => {
      const primary = screen.getPrimaryDisplay();
      const ov = ensureOverlayReady();
      const wasMainVisible = mainWindow?.isVisible() ?? false;

      if (wasMainVisible) {
        mainWindow?.hide();
      }
      miniWindow?.hide();

      await new Promise((r) => setTimeout(r, 120));

      ov.setIgnoreMouseEvents(false);
      ov.setFocusable(true);
      ov.show();
      ov.focus();

      const fullPayload: OverlaySelectionPayload = {
        ...payload,
        scaleFactor: primary.scaleFactor,
        screenBounds: primary.bounds,
      };
      ov.webContents.send('overlay:enter-select', fullPayload);

      return new Promise((resolve) => {
        const onDone = async (
          _ev: Electron.IpcMainEvent,
          result: {
            cancelled: boolean;
            targetKey: string;
            rect?: { x1: number; y1: number; x2: number; y2: number; dpi_scale?: number };
          }
        ) => {
          ipcMain.removeListener('overlay:select-result', onDone);
          ov.setIgnoreMouseEvents(true, { forward: true });
          ov.hide();

          // Capture clean desktop preview BEFORE showing mainWindow back on top!
          if (!result.cancelled && result.targetKey === 'question' && result.rect) {
            await new Promise((r) => setTimeout(r, 90));
            await postJsonToBackend('/api/screen/preview-region', result.rect);
          }

          if (wasMainVisible && mainWindow && !mainWindow.isDestroyed()) {
            mainWindow.show();
            mainWindow.focus();
          }
          resolve(result);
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
      const primary = screen.getPrimaryDisplay();
      const ov = ensureOverlayReady();
      ov.setIgnoreMouseEvents(true, { forward: true });
      ov.setFocusable(false);
      if (!ov.isVisible()) {
        ov.showInactive();
      }
      ov.webContents.send('overlay:pulse', {
        ...pulseData,
        scaleFactor: primary.scaleFactor,
        screenBounds: primary.bounds,
      });
    }
  );

  ipcMain.on('overlay:hide-pulse', () => {
    if (overlayWindow && !overlayWindow.isDestroyed()) {
      overlayWindow.webContents.send('overlay:clear-pulses');
      overlayWindow.hide();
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
    overlayWindow = createOverlayWindow();
    registerGlobalHotkeys();
  });

  app.on('before-quit', () => {
    isQuitting = true;
  });

  app.on('will-quit', () => {
    globalShortcut.unregisterAll();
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
