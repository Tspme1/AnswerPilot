import React, { useEffect, useState } from 'react';
import {
  Cpu,
  Cloud,
  Image as ImageIcon,
  CheckCircle2,
  PlugZap,
  Loader2,
  BookOpen,
  Download,
} from 'lucide-react';
import { api } from '@/lib/api';
import { InfoTooltip } from '@/components/InfoTooltip';
import { useAppStore } from '@/store/useAppStore';
import {
  defaultLocateForRecognition,
  type AppSettings,
  type CloudOCRType,
  type RecognitionMode,
} from '@/types/api';

const REC_MODES: Array<{
  id: RecognitionMode;
  title: string;
  badge: string;
  icon: React.FC<{ className?: string }>;
}> = [
  { id: 'paddle_ocr', title: '本地 PaddleOCR', badge: '免费快速', icon: Cpu },
  { id: 'cloud_ocr', title: '云端 OCR', badge: '通用兼容', icon: Cloud },
  { id: 'vision_direct', title: '截图直传视觉模型', badge: '看图解题', icon: ImageIcon },
];

export const ModelsOcrPage: React.FC = () => {
  const {
    settings,
    saveSettings,
    pushToast,
    setActiveTab,
    connected,
    gpuStatus,
    installingGpu,
    gpuInstallProgress,
    refreshGpuStatus,
    installPaddleGpu,
  } = useAppStore();
  const [testingTarget, setTestingTarget] = useState<string | null>(null);

  useEffect(() => {
    if (connected) {
      refreshGpuStatus();
    }
  }, [connected, refreshGpuStatus]);

  if (!settings) return null;

  const handleInstallGpu = () => {
    installPaddleGpu();
  };

  const update = (patch: Partial<AppSettings>) => {
    const next: AppSettings = { ...settings, ...patch };
    if (patch.recognition_mode && next.locate_auto_linked) {
      next.locate_mode = defaultLocateForRecognition(patch.recognition_mode);
    }
    saveSettings(next);
  };

  const runTest = async (target: string) => {
    setTestingTarget(target);
    try {
      const res = await api.testConnection(target, settings);
      pushToast(res.ok ? 'success' : 'error', res.message);
    } catch (err: any) {
      pushToast('error', `测试失败: ${err.message || err}`);
    } finally {
      setTestingTarget(null);
    }
  };

  return (
    <div className="h-full overflow-y-auto space-y-4 pr-1 pb-6">
      {/* Recognition Mode Selector */}
      <div className="glass-card rounded-2xl p-5 space-y-4">
        <div className="flex flex-wrap items-center justify-between gap-2">
          <h2 className="text-lg font-bold text-slate-900 dark:text-slate-100">
            题目识别方式
          </h2>
          <button
            onClick={() => setActiveTab('help')}
            className="inline-flex items-center gap-1 px-3 py-2 rounded-xl text-sm font-medium text-indigo-600 dark:text-indigo-400 hover:bg-indigo-500/10 transition"
          >
            <BookOpen className="w-4 h-4" />
            说明
          </button>
        </div>

        <div className="grid grid-cols-1 md:grid-cols-3 gap-3.5">
          {REC_MODES.map((m) => {
            const Icon = m.icon;
            const active = settings.recognition_mode === m.id;
            return (
              <button
                key={m.id}
                onClick={() => update({ recognition_mode: m.id })}
                className={`text-left rounded-2xl border p-4 flex items-center justify-between gap-3 transition-all ${
                  active
                    ? 'border-indigo-500 bg-indigo-500/10 dark:bg-indigo-500/20 ring-2 ring-indigo-500/20'
                    : 'glass-sub hover:border-indigo-300'
                }`}
              >
                <div className="flex items-center gap-3 min-w-0">
                  <div
                    className={`w-10 h-10 rounded-xl flex items-center justify-center shrink-0 ${
                      active
                        ? 'bg-indigo-600 text-white shadow-sm'
                        : 'bg-white dark:bg-slate-800 text-slate-500 border border-slate-200 dark:border-slate-700'
                    }`}
                  >
                    <Icon className="w-5 h-5" />
                  </div>
                  <div className="min-w-0">
                    <div className="text-[15px] font-bold text-slate-900 dark:text-slate-100 truncate">
                      {m.title}
                    </div>
                    <span className="inline-block mt-0.5 text-xs font-semibold text-indigo-600 dark:text-indigo-300">
                      {m.badge}
                    </span>
                  </div>
                </div>
                {active && <CheckCircle2 className="w-5 h-5 text-indigo-600 shrink-0" />}
              </button>
            );
          })}
        </div>
      </div>

      {/* DeepSeek & Vision Model */}
      <div className="glass-card rounded-2xl p-5 space-y-4">
        <div className="flex items-center justify-between">
          <h3 className="text-lg font-bold text-slate-900 dark:text-slate-100">
            DeepSeek / 大模型配置
          </h3>
          <button
            onClick={() => runTest('deepseek')}
            disabled={testingTarget === 'deepseek'}
            className="inline-flex items-center gap-1.5 px-3.5 py-2 rounded-xl text-sm font-semibold text-indigo-700 bg-indigo-500/10 hover:bg-indigo-500/20 dark:text-indigo-300 dark:bg-indigo-500/20 transition"
          >
            {testingTarget === 'deepseek' ? (
              <Loader2 className="w-4 h-4 animate-spin" />
            ) : (
              <PlugZap className="w-4 h-4" />
            )}
            测试连通
          </button>
        </div>

        <div className="grid grid-cols-1 md:grid-cols-3 gap-4">
          <div>
            <label className="block text-sm font-semibold text-slate-700 dark:text-slate-200 mb-1.5">
              API Key
            </label>
            <input
              type="password"
              value={settings.deepseek_api_key}
              onChange={(e) => update({ deepseek_api_key: e.target.value })}
              placeholder="sk-..."
              className="w-full px-3.5 py-2.5 rounded-xl text-sm bg-white/85 dark:bg-slate-800 border border-slate-200/80 dark:border-slate-700"
            />
          </div>
          <div>
            <label className="block text-sm font-semibold text-slate-700 dark:text-slate-200 mb-1.5">
              模型名称
            </label>
            <input
              value={settings.deepseek_model}
              onChange={(e) => update({ deepseek_model: e.target.value })}
              placeholder="deepseek-flash"
              className="w-full px-3.5 py-2.5 rounded-xl text-sm bg-white/85 dark:bg-slate-800 border border-slate-200/80 dark:border-slate-700"
            />
          </div>
          <div>
            <label className="block text-sm font-semibold text-slate-700 dark:text-slate-200 mb-1.5">
              接口地址
            </label>
            <input
              value={settings.deepseek_api_url}
              onChange={(e) => update({ deepseek_api_url: e.target.value })}
              placeholder="https://api.deepseek.com/chat/completions"
              className="w-full px-3.5 py-2.5 rounded-xl text-sm bg-white/85 dark:bg-slate-800 border border-slate-200/80 dark:border-slate-700"
            />
          </div>
        </div>

        <div className="pt-3 border-t border-slate-200/60 dark:border-slate-700/60 flex flex-wrap items-center gap-6">
          <div className="flex items-center gap-2">
            <label className="flex items-center gap-2.5 text-sm font-semibold text-slate-700 dark:text-slate-200 cursor-pointer">
              <input
                type="checkbox"
                checked={settings.llm_enable_thinking ?? true}
                onChange={(e) => update({ llm_enable_thinking: e.target.checked })}
                className="w-4 h-4 rounded border-slate-300 text-indigo-600"
              />
              <span>启用深度思考</span>
            </label>
            <InfoTooltip label="深度思考开关说明" tone="indigo" width={360}>
              <div className="font-bold text-indigo-300">⚡ 极速直答 vs 深度思考</div>
              <p>
                <strong>开启（默认）</strong>：适合高等数学、逻辑计算等难题，推理更严谨。
              </p>
              <p className="text-emerald-300">
                <strong>关闭</strong>：DeepSeek 关闭长思考链，常规文科/概念/选择题速度可提升 <strong>5~10 倍</strong>，同时节省约 70% Token 消耗。
              </p>
            </InfoTooltip>
          </div>

          <div className="flex items-center gap-2">
            <label className="flex items-center gap-2.5 text-sm font-semibold text-slate-700 dark:text-slate-200 cursor-pointer">
              <input
                type="checkbox"
                checked={settings.auto_include_reasoning ?? true}
                onChange={(e) => update({ auto_include_reasoning: e.target.checked })}
                className="w-4 h-4 rounded border-slate-300 text-indigo-600"
              />
              <span>自动作答时启用解析</span>
            </label>
            <InfoTooltip label="自动作答解析开关说明" tone="indigo" width={360}>
              <div className="font-bold text-indigo-300">📝 精简 JSON 输出提速</div>
              <p>
                <strong>关闭后</strong>：自动答题与试卷滚轮模式只返回答案与定位所需字段，跳过长段解析文本，输出速度再翻倍并节省约 60% 输出 Token。
              </p>
              <p className="text-slate-300">
                注：工作台手动点击「单次解题」时仍会始终保留完整解析供核对。
              </p>
            </InfoTooltip>
          </div>
        </div>

        <div className="pt-3 border-t border-slate-200/60 dark:border-slate-700/60 space-y-3.5">
          <div className="flex items-center justify-between gap-2">
            <div className="flex items-center gap-2">
              <label className="flex items-center gap-2.5 text-sm font-semibold text-slate-700 dark:text-slate-200 cursor-pointer">
                <input
                  type="checkbox"
                  checked={!settings.vision_use_same_provider}
                  onChange={(e) => update({ vision_use_same_provider: !e.target.checked })}
                  className="w-4 h-4 rounded border-slate-300 text-indigo-600"
                />
                <span>为「视觉直传」单独配置多模态接口</span>
              </label>

              <InfoTooltip label="独立多模态接口职责说明" tone="indigo" width={370}>
                <div className="font-bold text-indigo-300">👁️ 独立多模态接口负责范围</div>
                <p>
                  勾选后，在<strong>「截图直传视觉模型」</strong>模式下，将由此处配置的接口<strong>一次性负责看图识题、推理解答与选项定位</strong>（不再调用上方 DeepSeek 文本接口）。
                </p>
                <p className="text-amber-200">
                  提示：DeepSeek 等通用模型空间定位精度较差，推荐保持定位引擎为「视觉 + OCR 混合精定位」；仅在接入 Qwen2.5-VL / Gemini 等具备坐标定位能力的专用多模态模型时，再考虑手选纯视觉坐标。
                </p>
              </InfoTooltip>
            </div>

            {!settings.vision_use_same_provider && (
              <button
                onClick={() => runTest('vision')}
                disabled={testingTarget === 'vision'}
                className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-xl text-sm font-semibold text-violet-700 bg-violet-500/10 hover:bg-violet-500/20 dark:text-violet-300"
              >
                {testingTarget === 'vision' ? (
                  <Loader2 className="w-4 h-4 animate-spin" />
                ) : (
                  <PlugZap className="w-4 h-4" />
                )}
                测试视觉接口
              </button>
            )}
          </div>

          {!settings.vision_use_same_provider && (
            <div className="grid grid-cols-1 md:grid-cols-3 gap-4">
              <input
                type="password"
                value={settings.vision_api_key}
                onChange={(e) => update({ vision_api_key: e.target.value })}
                placeholder="视觉模型 API Key"
                className="px-3.5 py-2.5 rounded-xl text-sm bg-white/85 dark:bg-slate-800 border border-slate-200/80 dark:border-slate-700"
              />
              <input
                value={settings.vision_model}
                onChange={(e) => update({ vision_model: e.target.value })}
                placeholder="模型名 (如 deepseek-flash / Qwen-VL)"
                className="px-3.5 py-2.5 rounded-xl text-sm bg-white/85 dark:bg-slate-800 border border-slate-200/80 dark:border-slate-700"
              />
              <input
                value={settings.vision_api_url}
                onChange={(e) => update({ vision_api_url: e.target.value })}
                placeholder="视觉接口 URL"
                className="px-3.5 py-2.5 rounded-xl text-sm bg-white/85 dark:bg-slate-800 border border-slate-200/80 dark:border-slate-700"
              />
            </div>
          )}
        </div>
      </div>

      {/* PaddleOCR & Cloud OCR */}
      <div className="grid grid-cols-1 lg:grid-cols-2 gap-4">
        <div className="glass-card rounded-2xl p-5 space-y-4">
          <div className="flex items-center justify-between">
            <h3 className="text-lg font-bold text-slate-900 dark:text-slate-100">
              本地 PaddleOCR
            </h3>
            <button
              onClick={() => runTest('paddle_ocr')}
              disabled={testingTarget === 'paddle_ocr'}
              className="inline-flex items-center gap-1.5 px-3.5 py-2 rounded-xl text-sm font-semibold text-emerald-700 bg-emerald-500/10 hover:bg-emerald-500/20 dark:text-emerald-300 transition"
            >
              {testingTarget === 'paddle_ocr' ? (
                <Loader2 className="w-4 h-4 animate-spin" />
              ) : (
                <Cpu className="w-4 h-4" />
              )}
              预加载 / 检测
            </button>
          </div>

          <div className="grid grid-cols-2 gap-4">
            <div>
              <label className="block text-sm font-semibold text-slate-700 dark:text-slate-200 mb-1.5">
                语言包
              </label>
              <select
                value={settings.paddle_lang}
                onChange={(e) => update({ paddle_lang: e.target.value })}
                className="w-full px-3.5 py-2.5 rounded-xl text-sm bg-white/85 dark:bg-slate-800 border border-slate-200/80 dark:border-slate-700"
              >
                <option value="ch">中英混合 (ch)</option>
                <option value="en">纯英文 (en)</option>
                <option value="japan">日文 (japan)</option>
              </select>
            </div>
            <div className="flex flex-col justify-end gap-2.5 pb-1">
              <label className="flex items-center gap-2.5 text-sm font-semibold text-slate-700 dark:text-slate-200 cursor-pointer">
                <input
                  type="checkbox"
                  checked={settings.paddle_auto_load ?? true}
                  onChange={(e) => update({ paddle_auto_load: e.target.checked })}
                  className="w-4 h-4 rounded border-slate-300 text-indigo-600"
                />
                <span>启动时自动预加载</span>
              </label>

              <div className="flex flex-wrap items-center gap-2.5">
                <label
                  className={`flex items-center gap-2 text-sm font-semibold ${
                    gpuStatus?.gpu_installed
                      ? 'text-slate-700 dark:text-slate-200 cursor-pointer'
                      : 'text-slate-400 dark:text-slate-500 cursor-not-allowed'
                  }`}
                  title={
                    gpuStatus?.gpu_installed
                      ? '已安装 GPU 加速包，勾选即可启用显卡加速'
                      : '请先点击右侧按钮下载 GPU 加速包'
                  }
                >
                  <input
                    type="checkbox"
                    disabled={!gpuStatus?.gpu_installed || installingGpu}
                    checked={Boolean(gpuStatus?.gpu_installed && settings.paddle_use_gpu)}
                    onChange={(e) => update({ paddle_use_gpu: e.target.checked })}
                    className="w-4 h-4 rounded border-slate-300 text-indigo-600 disabled:opacity-50"
                  />
                  <span>启用 GPU 加速</span>
                </label>

                {gpuStatus?.gpu_installed ? (
                  <button
                    disabled
                    className="inline-flex items-center gap-1 px-2.5 py-1 rounded-lg text-xs font-semibold bg-slate-200/80 text-slate-500 dark:bg-slate-800 dark:text-slate-400 cursor-not-allowed"
                  >
                    <CheckCircle2 className="w-3.5 h-3.5" />
                    <span>已下载</span>
                  </button>
                ) : (
                  <button
                    disabled={installingGpu}
                    onClick={handleInstallGpu}
                    className="inline-flex items-center gap-1 px-2.5 py-1 rounded-lg text-xs font-semibold text-white bg-indigo-600 hover:bg-indigo-700 disabled:opacity-60 shadow-sm transition"
                    title="从百度飞桨国内源下载通用 cu118 GPU 加速包（不随初始安装包自带以节省体积）"
                  >
                    {installingGpu ? (
                      <>
                        <Loader2 className="w-3.5 h-3.5 animate-spin" />
                        <span>下载中...</span>
                      </>
                    ) : (
                      <>
                        <Download className="w-3.5 h-3.5" />
                        <span>下载 GPU 版</span>
                      </>
                    )}
                  </button>
                )}
              </div>
            </div>
          </div>

          {(installingGpu || gpuInstallProgress || gpuStatus?.gpu_name) && (
            <div className="pt-2 border-t border-slate-200/60 dark:border-slate-700/60 flex flex-wrap items-center justify-between gap-2 text-xs">
              {gpuStatus?.gpu_name && (
                <span className="text-slate-500 dark:text-slate-400 font-medium">
                  显卡：{gpuStatus.gpu_name}
                </span>
              )}
              {(installingGpu || gpuInstallProgress) && (
                <span className="text-indigo-600 dark:text-indigo-300 font-medium truncate max-w-full">
                  {gpuInstallProgress}
                </span>
              )}
            </div>
          )}
        </div>

        <div className="glass-card rounded-2xl p-5 space-y-4">
          <div className="flex items-center justify-between">
            <h3 className="text-lg font-bold text-slate-900 dark:text-slate-100">
              云端 OCR 接入
            </h3>
            <button
              onClick={() => runTest('cloud_ocr')}
              disabled={testingTarget === 'cloud_ocr'}
              className="inline-flex items-center gap-1.5 px-3.5 py-2 rounded-xl text-sm font-semibold text-sky-700 bg-sky-500/10 hover:bg-sky-500/20 dark:text-sky-300 transition"
            >
              {testingTarget === 'cloud_ocr' ? (
                <Loader2 className="w-4 h-4 animate-spin" />
              ) : (
                <PlugZap className="w-4 h-4" />
              )}
              测试连通
            </button>
          </div>

          <div className="flex items-center gap-1.5 bg-slate-200/60 dark:bg-slate-800 p-1 rounded-xl">
            {(
              [
                { id: 'baidu', label: '百度云 OCR' },
                { id: 'openai_compatible', label: 'OpenAI 兼容' },
                { id: 'custom_http', label: '自定义 HTTP' },
              ] as Array<{ id: CloudOCRType; label: string }>
            ).map((p) => (
              <button
                key={p.id}
                onClick={() => update({ cloud_ocr_type: p.id })}
                className={`flex-1 py-2 rounded-lg text-sm font-semibold transition ${
                  settings.cloud_ocr_type === p.id
                    ? 'bg-white dark:bg-slate-900 text-indigo-700 dark:text-indigo-300 shadow-sm'
                    : 'text-slate-600 hover:text-slate-900 dark:text-slate-400'
                }`}
              >
                {p.label}
              </button>
            ))}
          </div>

          {settings.cloud_ocr_type === 'baidu' && (
            <div className="grid grid-cols-2 gap-3.5">
              <input
                value={settings.baidu_api_key}
                onChange={(e) => update({ baidu_api_key: e.target.value })}
                placeholder="Baidu API Key"
                className="px-3.5 py-2.5 rounded-xl text-sm bg-white/85 dark:bg-slate-800 border border-slate-200/80 dark:border-slate-700"
              />
              <input
                type="password"
                value={settings.baidu_secret_key}
                onChange={(e) => update({ baidu_secret_key: e.target.value })}
                placeholder="Baidu Secret Key"
                className="px-3.5 py-2.5 rounded-xl text-sm bg-white/85 dark:bg-slate-800 border border-slate-200/80 dark:border-slate-700"
              />
            </div>
          )}

          {settings.cloud_ocr_type === 'openai_compatible' && (
            <div className="grid grid-cols-1 md:grid-cols-3 gap-3">
              <input
                type="password"
                value={settings.openai_ocr_api_key}
                onChange={(e) => update({ openai_ocr_api_key: e.target.value })}
                placeholder="API Key"
                className="px-3.5 py-2.5 rounded-xl text-sm bg-white/85 dark:bg-slate-800 border border-slate-200/80 dark:border-slate-700"
              />
              <input
                value={settings.openai_ocr_model}
                onChange={(e) => update({ openai_ocr_model: e.target.value })}
                placeholder="模型名"
                className="px-3.5 py-2.5 rounded-xl text-sm bg-white/85 dark:bg-slate-800 border border-slate-200/80 dark:border-slate-700"
              />
              <input
                value={settings.openai_ocr_api_url}
                onChange={(e) => update({ openai_ocr_api_url: e.target.value })}
                placeholder="接口 URL"
                className="px-3.5 py-2.5 rounded-xl text-sm bg-white/85 dark:bg-slate-800 border border-slate-200/80 dark:border-slate-700"
              />
            </div>
          )}

          {settings.cloud_ocr_type === 'custom_http' && (
            <div className="grid grid-cols-2 gap-3">
              <input
                value={settings.custom_ocr_url}
                onChange={(e) => update({ custom_ocr_url: e.target.value })}
                placeholder="POST 接口 URL"
                className="col-span-2 px-3.5 py-2.5 rounded-xl text-sm bg-white/85 dark:bg-slate-800 border border-slate-200/80 dark:border-slate-700"
              />
              <input
                value={settings.custom_ocr_image_field}
                onChange={(e) => update({ custom_ocr_image_field: e.target.value })}
                placeholder="图片字段名 (image)"
                className="px-3.5 py-2.5 rounded-xl text-sm bg-white/85 dark:bg-slate-800 border border-slate-200/80 dark:border-slate-700"
              />
              <input
                value={settings.custom_ocr_text_path}
                onChange={(e) => update({ custom_ocr_text_path: e.target.value })}
                placeholder="文本路径 (data.text)"
                className="px-3.5 py-2.5 rounded-xl text-sm bg-white/85 dark:bg-slate-800 border border-slate-200/80 dark:border-slate-700"
              />
            </div>
          )}
        </div>
      </div>
    </div>
  );
};
