# AnswerPilot

面向 Windows 平台的智能屏幕识别与自动答题桌面应用（Electron + React + TypeScript + Python FastAPI + 本地离线 PaddleOCR + 大模型/视觉模型）。

---

## 核心特性

- **三种运行模式**
  - **连续即时模式**：自动检测题目区域画面变化并连续作答；配备连续 2 次卡题/无答案强制报错停机保护。
  - **网课弹窗模式**：静默监听屏幕弹出题目窗口，出现即自动解题点击并恢复播放；支持弹窗未消 2 次卡题强停保护。
  - **整页试卷滚轮模式**：一次识别整屏多道单选/多选题，支持智能题干+选项指纹去重、多题拟人随机间隔、滚轮自动翻页，以及可选「点前重识别」（应对点击后页面展开/移位）。
- **多引擎识别、高精度定位与副屏兼容**
  - 内置**本地离线 PaddleOCR**（免费、不消耗云端 OCR 额度，支持国内源一键流式升级 CUDA GPU 加速）。
  - 支持 **本地 OCR + 大模型（如 DeepSeek）**、**百度云端 OCR**、**视觉多模态直传（VLM）** 与 **混合精定位（VLM + 本地 OCR）**。
  - 完整适配 Windows 多显示器 / 副屏混合 DPI 缩放（100% / 125% / 150% / 200%）框选与跨屏点击脉冲。
- **极速优化、拟人点击与声音反馈**
  - 支持关闭深度思考（`thinking`）、自动作答关闭长段解析、OCR+视觉并发执行、极速瞬移/拟人贝塞尔轨迹切换，以及场景方案页一键应用「⚡ 极速模式」。
  - 在「点击与控制」内提供报错报警与试卷完成清脆提示音效开关及音量调节。
  - 答题历史记录完整留存截图、答案、解析、点击坐标与定位框，支持双击放大实时画布核对落点。
- **真·单文件夹绿色便携版（C 盘零写入）**
  - 解压即用，无需安装，不写注册表，不污染 `%APPDATA%` 或 `C:\Users\<用户名>\.paddlex`。
  - 所有配置、API 密钥、答题历史、Electron 缓存与 PaddleOCR 缓存全部统一保存在程序同级 `data\` 目录内；卸载只需删除整个文件夹。

---

## 快速开始（绿色便携版，推荐）

1. 前往本仓库右侧 **Releases** 页面，下载最新版 `AnswerPilot-x.x.x-win-x64-portable.zip`。
2. 将压缩包解压到**任意普通可写目录**（例如 `D:\AnswerPilot\`，请勿放在需要管理员权限的 `C:\Program Files\`）。
3. 双击目录内的 `AnswerPilot.exe` 即可直接启动。
4. 进入左侧「识别与模型」，填入你的大语言模型 API Key（如 DeepSeek / OpenAI 兼容接口）即可使用。
5. （可选）若本机有 NVIDIA 显卡，可在「识别与模型 → 本地 PaddleOCR」点击「下载 GPU 版」，自动从国内源流式解压至程序目录内，C 盘零缓存残留。

### 便携版目录结构

```text
AnswerPilot/
├── AnswerPilot.exe     # 主程序（双击启动）
├── resources/          # 前端资源、内置纯净 Python 3.11 与离线 PaddleOCR 权重
└── data/               # 首次运行自动生成：用户配置、密钥、历史记录、全部运行缓存
```

---

## 本地开发与自行打包

### 环境要求

- Windows 10 / 11 (x64)
- Node.js 20+ & `pnpm`
- Python 3.11 & `uv`

### 开发启动

```powershell
# 1. 安装前端依赖
pnpm install

# 2. 创建后端虚拟环境并安装依赖
cd backend
uv venv --python 3.11
uv pip install -r requirements.txt
cd ..

# 3. 启动开发环境（Electron + Vite + FastAPI）
powershell -ExecutionPolicy Bypass -File scripts/dev.ps1
```

### 打包绿色便携版

```powershell
powershell -ExecutionPolicy Bypass -File scripts/build.ps1
```

打包完成后将在 `release/` 下生成：
- `release/AnswerPilot-1.0.1-win-x64-portable.zip`（可直接分发）
- `release/win-unpacked/`（解压态目录，可直接双击运行）

> 说明：离线 PaddleOCR 模型权重位于本地 `backend/models/paddleocr/`（已通过 `.gitignore` 排除出源码仓库，随 Release 便携包一并分发）。

---

## 更新日志

版本迭代详情请查看 [CHANGELOG.md](./CHANGELOG.md)。

---

## 免责声明

- 所有模型接口密钥与本地数据均由用户自行配置并保存在本机运行目录内。
- 本工具仅用于自动化技术研究、个人学习辅助与本地靶场测试（仓库内置 `demo/simulator.html` 测试页），请遵守相关平台使用规范与法律法规。
