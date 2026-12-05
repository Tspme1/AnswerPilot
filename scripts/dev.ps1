$ErrorActionPreference = "Stop"
Set-Location (Split-Path $PSScriptRoot -Parent)

Write-Host "启动 AnswerPilot 开发环境 (Vite HMR + Electron + Python 3.11 Backend)..." -ForegroundColor Cyan

# Build Electron TypeScript main/preload
pnpm build:electron

# Start Vite dev server in background
$vite = Start-Process -FilePath "pnpm.cmd" -ArgumentList "dev:web" -PassThru -NoNewWindow

try {
    Start-Sleep -Seconds 2
    $env:VITE_DEV_SERVER_URL = "http://localhost:5173"
    pnpm start:electron
} finally {
    if ($vite -and -not $vite.HasExited) {
        Stop-Process -Id $vite.Id -Force -ErrorAction SilentlyContinue
    }
}
