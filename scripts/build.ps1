$ErrorActionPreference = "Stop"
$Root = Split-Path $PSScriptRoot -Parent
Set-Location $Root

Write-Host "[1/4] 构建前端与 Electron 主进程..." -ForegroundColor Cyan
pnpm build
if ($LASTEXITCODE -ne 0) { throw "前端/Electron 编译失败" }

Write-Host "[2/4] 组装独立纯净 CPU Python 3.11 运行时（不含 GPU 包、不含用户密钥）..." -ForegroundColor Cyan
$PackDir = Join-Path $Root "backend\runtime-pack"
$PackPyDir = Join-Path $PackDir "python"
$PackPyExe = Join-Path $PackPyDir "python.exe"

# Locate base CPython 3.11 home from backend/.venv/pyvenv.cfg
$PyHome = $null
$CfgPath = Join-Path $Root "backend\.venv\pyvenv.cfg"
if (Test-Path $CfgPath) {
    $homeLine = Get-Content $CfgPath | Where-Object { $_ -match '^home\s*=' } | Select-Object -First 1
    if ($homeLine) {
        $PyHome = ($homeLine -split '=', 2)[1].Trim()
    }
}
if (-not $PyHome -or -not (Test-Path (Join-Path $PyHome "python.exe"))) {
    throw "未找到基础 Python 3.11 安装目录，请检查 backend\.venv\pyvenv.cfg"
}

if (-not (Test-Path $PackPyExe)) {
    New-Item -ItemType Directory -Force -Path $PackPyDir | Out-Null
    foreach ($f in @("python.exe", "pythonw.exe", "python3.dll", "python311.dll", "vcruntime140.dll", "vcruntime140_1.dll", "LICENSE.txt")) {
        $src = Join-Path $PyHome $f
        if (Test-Path $src) { Copy-Item $src $PackPyDir -Force }
    }
    robocopy (Join-Path $PyHome "DLLs") (Join-Path $PackPyDir "DLLs") /E /NFL /NDL /NJH /NJS /NC /NS | Out-Null
    robocopy (Join-Path $PyHome "Lib") (Join-Path $PackPyDir "Lib") /E /XD site-packages test tkinter idlelib turtledemo ensurepip __pycache__ /XF *.pyc /NFL /NDL /NJH /NJS /NC /NS | Out-Null
    New-Item -ItemType Directory -Force -Path (Join-Path $PackPyDir "Lib\site-packages") | Out-Null

    Write-Host "  -> 正在安装纯净 CPU 依赖 (paddlepaddle==3.3.1 + paddleocr==3.8.0 + FastAPI)..." -ForegroundColor Gray
    $Mirror = "https://pypi.tuna.tsinghua.edu.cn/simple"
    uv pip install --python $PackPyExe -i $Mirror `
        "pip" `
        "fastapi>=0.115.0" `
        "uvicorn[standard]>=0.32.0" `
        "pydantic>=2.9.0" `
        "mss>=9.0.1" `
        "pillow>=10.4.0" `
        "opencv-python>=4.10.0" `
        "numpy>=2.0.0" `
        "requests>=2.32.3" `
        "httpx>=0.27.2" `
        "pyautogui>=0.9.54" `
        "paddlepaddle==3.3.1" `
        "paddleocr==3.8.0"
    if ($LASTEXITCODE -ne 0) { throw "CPU 依赖安装失败" }
}

Write-Host "[3/4] 同步后端源码与离线 PaddleOCR 权重（严格排除 data 密钥与历史）..." -ForegroundColor Cyan
robocopy (Join-Path $Root "backend\app") (Join-Path $PackDir "app") /MIR /XD __pycache__ /XF *.pyc /NFL /NDL /NJH /NJS /NC /NS | Out-Null
robocopy (Join-Path $Root "backend\models\paddleocr") (Join-Path $PackDir "models\paddleocr") /MIR /NFL /NDL /NJH /NJS /NC /NS | Out-Null

Write-Host "[4/4] 使用 electron-builder 封装 Windows 单文件夹绿色便携版 (.zip)..." -ForegroundColor Cyan
Set-Location $Root
npx electron-builder --win
if ($LASTEXITCODE -ne 0) { throw "electron-builder 打包失败" }

Write-Host "构建完成！绿色便携压缩包与可直接运行的 win-unpacked 文件夹位于：$Root\release" -ForegroundColor Green
