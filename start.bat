@echo off
cd /d "%~dp0"

echo ==================================================
echo   AnswerPilot - Smart Screen Auto-Answer Studio
echo ==================================================

if not exist "node_modules\electron\dist\electron.exe" (
    echo [1/3] Installing desktop runtime dependencies...
    call pnpm install
    if errorlevel 1 (
        echo [ERROR] Dependency installation failed.
        pause
        exit /b 1
    )
)

if not exist "dist-web\index.html" (
    echo [2/3] Building frontend bundle...
    call pnpm build
    if errorlevel 1 (
        echo [ERROR] Frontend build failed.
        pause
        exit /b 1
    )
) else if not exist "dist-electron\main.js" (
    echo [2/3] Building Electron main process...
    call pnpm build:electron
    if errorlevel 1 (
        echo [ERROR] Electron build failed.
        pause
        exit /b 1
    )
)

echo [3/3] Launching AnswerPilot (Single-Instance + System Tray)...
start "" "node_modules\electron\dist\electron.exe" "."
if errorlevel 1 (
    echo [ERROR] Failed to launch Electron executable.
    pause
    exit /b 1
)
exit /b 0
