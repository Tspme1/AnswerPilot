import React from 'react';
import {
  MousePointerClick,
  Crosshair,
  Link2,
  RotateCcw,
  Sparkles,
  Zap,
  ShieldAlert,
  Eye,
  GitBranch,
  Plus,
  Trash2,
  ArrowUp,
  ArrowDown,
  Wand2,
  X,
  BookOpen,
  Volume2,
} from 'lucide-react';
import { useAppStore } from '@/store/useAppStore';
import { buildExistingRegions } from '@/components/RegionCalibrationBar';
import { InfoTooltip } from '@/components/InfoTooltip';
import { playErrorSound, playSuccessSound } from '@/lib/sound';
import {
  defaultLocateForRecognition,
  type AppSettings,
  type LocateMode,
  type PostAnswerMode,
  type PostAnswerStep,
} from '@/types/api';

const LOCATE_OPTIONS: Array<{
  id: LocateMode;
  title: string;
  costBadge: string;
  costWarn?: boolean;
}> = [
  { id: 'local_ocr', title: '本地 PaddleOCR 定位', costBadge: '零额外费用' },
  { id: 'cloud_ocr_loc', title: '云端含位置 OCR 定位', costBadge: '费用更高', costWarn: true },
  { id: 'hybrid_vlm_ocr', title: '混合精定位 (VLM + 本地OCR)', costBadge: '零额外 OCR 费' },
  { id: 'vision_coords', title: '视觉模型直出坐标', costBadge: '零额外 OCR 费' },
];

const POST_ANSWER_MODES: Array<{
  id: PostAnswerMode;
  title: string;
  flow: string;
}> = [
  { id: 'none', title: '仅点选项', flow: '自动切题' },
  { id: 'submit_only', title: '选完→提交', flow: '点提交/确认' },
  { id: 'close_only', title: '选完→关闭讲解', flow: '等讲解再关闭' },
  { id: 'submit_then_close', title: '提交→关闭讲解', flow: '两段式联动' },
  { id: 'custom', title: '自定义动作链', flow: '任意步数编排' },
];

const QUICK_STEP_TEMPLATES: Array<{ label: string; name: string; delay: number; keywords: string[] }> = [
  { label: '提交/确认', name: '提交/确认', delay: 0.45, keywords: ['提交', '确认', '确定', '提交答案'] },
  { label: '关闭讲解', name: '关闭讲解', delay: 1.0, keywords: ['关闭', '我知道了', '跳过', '完成'] },
  { label: '下一题/继续', name: '下一题/继续', delay: 0.8, keywords: ['下一题', '继续', '继续学习', '下一步'] },
  { label: '空白步骤', name: '自定义点击', delay: 0.6, keywords: [] },
];

export const ClickControlPage: React.FC = () => {
  const { settings, saveSettings, getActiveProfile, saveProfile, pushToast, setActiveTab } =
    useAppStore();

  if (!settings) return null;
  const activeProfile = getActiveProfile();

  const update = (patch: Partial<AppSettings>) => {
    saveSettings({ ...settings, ...patch });
  };

  const linkedLocate = defaultLocateForRecognition(settings.recognition_mode);
  const effectiveLocate = settings.locate_auto_linked ? linkedLocate : settings.locate_mode;

  const handleManualLocateSelect = (mode: LocateMode) => {
    update({
      locate_mode: mode,
      locate_auto_linked: mode === linkedLocate,
    });
  };

  const buildStepsFromCurrentPreset = (): PostAnswerStep[] => {
    if (!activeProfile) return [];
    const out: PostAnswerStep[] = [];
    const m = activeProfile.post_answer_mode || 'none';
    if (m === 'submit_only' || m === 'submit_then_close' || m === 'none') {
      out.push({
        id: `step-${Date.now().toString(36)}-1`,
        name: '提交/确认',
        delay_sec: activeProfile.submit_delay_sec ?? 0.45,
        rect: activeProfile.submit_button || null,
        keywords: activeProfile.submit_button_keywords || ['提交', '确认', '确定'],
        enabled: true,
      });
    }
    if (m === 'close_only' || m === 'submit_then_close' || m === 'none') {
      out.push({
        id: `step-${Date.now().toString(36)}-2`,
        name: '关闭讲解/下一题',
        delay_sec: activeProfile.close_delay_sec ?? 1.0,
        rect: activeProfile.close_button || null,
        keywords: activeProfile.close_button_keywords || ['关闭', '下一题', '继续学习', '我知道了'],
        enabled: true,
      });
    }
    return out;
  };

  const selectPostAnswerMode = async (mode: PostAnswerMode) => {
    if (!activeProfile) return;
    if (mode === 'custom' && !(activeProfile.post_answer_steps || []).length) {
      await saveProfile({
        ...activeProfile,
        post_answer_mode: 'custom',
        post_answer_steps: buildStepsFromCurrentPreset(),
      });
      return;
    }
    await saveProfile({ ...activeProfile, post_answer_mode: mode });
  };

  const convertPresetToCustom = async () => {
    if (!activeProfile) return;
    await saveProfile({
      ...activeProfile,
      post_answer_mode: 'custom',
      post_answer_steps: buildStepsFromCurrentPreset(),
    });
    pushToast('success', '已转为自定义动作链');
  };

  const updateCustomSteps = async (nextSteps: PostAnswerStep[]) => {
    if (!activeProfile) return;
    await saveProfile({
      ...activeProfile,
      post_answer_mode: 'custom',
      post_answer_steps: nextSteps,
    });
  };

  const addCustomStep = async (tpl: { name: string; delay: number; keywords: string[] }) => {
    if (!activeProfile) return;
    const step: PostAnswerStep = {
      id: `step-${Date.now().toString(36)}-${Math.random().toString(36).slice(2, 5)}`,
      name: tpl.name,
      delay_sec: tpl.delay,
      rect: null,
      keywords: [...tpl.keywords],
      enabled: true,
    };
    await updateCustomSteps([...(activeProfile.post_answer_steps || []), step]);
  };

  const moveStep = async (idx: number, delta: -1 | 1) => {
    if (!activeProfile) return;
    const arr = [...(activeProfile.post_answer_steps || [])];
    const target = idx + delta;
    if (target < 0 || target >= arr.length) return;
    const [item] = arr.splice(idx, 1);
    arr.splice(target, 0, item);
    await updateCustomSteps(arr);
  };

  const calibrateStepRect = async (step: PostAnswerStep) => {
    if (!activeProfile) return;
    if (!window.answerPilot?.startRegionSelect) {
      pushToast('warning', '全屏框选仅在 Electron 桌面端可用');
      return;
    }
    const res = await window.answerPilot.startRegionSelect({
      targetKey: `step:${step.id}`,
      title: `框选动作步骤【${step.name}】的点击区域`,
      existingRegions: buildExistingRegions(activeProfile),
    });
    if (res.cancelled || !res.rect) return;
    const nextSteps = (activeProfile.post_answer_steps || []).map((s) =>
      s.id === step.id ? { ...s, rect: res.rect || null } : s
    );
    await updateCustomSteps(nextSteps);
    pushToast('success', `已标定步骤【${step.name}】坐标`);
  };

  return (
    <div className="h-full overflow-y-auto space-y-4 pr-1 pb-6">
      {/* 1. Click Strategy & Smart Locate */}
      <div className="glass-card rounded-2xl p-5 space-y-4">
        <div className="flex items-center justify-between">
          <h2 className="text-lg font-bold text-slate-900 dark:text-slate-100 flex items-center gap-2">
            <Crosshair className="w-5 h-5 text-indigo-600" />
            选项定位与点击策略
          </h2>
          <button
            onClick={() => setActiveTab('help')}
            className="inline-flex items-center gap-1 px-3 py-1.5 rounded-xl text-sm font-medium text-indigo-600 dark:text-indigo-400 hover:bg-indigo-500/10 transition"
          >
            <BookOpen className="w-4 h-4" />
            使用手册
          </button>
        </div>

        <div className="grid grid-cols-1 md:grid-cols-2 gap-3">
          <button
            onClick={() => update({ click_strategy: 'smart_locate' })}
            className={`text-left rounded-2xl border px-4 py-3.5 transition ${
              settings.click_strategy === 'smart_locate'
                ? 'border-indigo-500 bg-indigo-500/10 dark:bg-indigo-500/20 ring-2 ring-indigo-500/15'
                : 'glass-sub hover:border-indigo-300'
            }`}
          >
            <div className="text-[15px] font-bold text-slate-900 dark:text-slate-100">
              智能识别选项位置（推荐）
            </div>
          </button>

          <button
            onClick={() => update({ click_strategy: 'preset_box' })}
            className={`text-left rounded-2xl border px-4 py-3.5 transition ${
              settings.click_strategy === 'preset_box'
                ? 'border-indigo-500 bg-indigo-500/10 dark:bg-indigo-500/20 ring-2 ring-indigo-500/15'
                : 'glass-sub hover:border-indigo-300'
            }`}
          >
            <div className="text-[15px] font-bold text-slate-900 dark:text-slate-100">
              预设选项框随机点击
            </div>
          </button>
        </div>

        {/* Linked Smart Locate Engine */}
        <div className="pt-3 border-t border-slate-200/60 dark:border-slate-700/60 space-y-3">
          <div className="flex flex-wrap items-center justify-between gap-2">
            <div className="flex items-center gap-2.5 relative">
              <span className="text-sm font-bold text-slate-800 dark:text-slate-100">
                智能位置识别引擎
              </span>

              {/* Accuracy & Cost Reminder ? Tooltip (Portal top-most) */}
              <InfoTooltip label="位置识别精度与成本说明" tone="amber" width={380}>
                <div>
                  <div className="font-bold text-amber-300 mb-1">🎯 定位精度提示</div>
                  <p>
                    <strong>DeepSeek 等通用视觉模型</strong>未经过专门的 GUI 空间坐标对齐训练，使用纯「视觉模型坐标定位」时点击框偏移会非常严重，<strong>强烈推荐使用「视觉看图 + OCR 混合精定位」</strong>（截图直传已默认自动联动此项）。仅在单独配置了 Qwen2.5-VL / Gemini 等支持坐标定位的专用多模态模型时，再考虑手选纯视觉坐标。
                  </p>
                </div>
                <div className="pt-2 border-t border-slate-700/80">
                  <div className="font-bold text-emerald-300 mb-1">💡 位置识别费用提示</div>
                  <p>
                    <strong>含位置云端 OCR</strong> 费率高于普通文字版；其余定位方式（本地
                    PaddleOCR、混合精定位、视觉直出）均<strong>不额外增加云端 OCR 成本</strong>。
                  </p>
                </div>
              </InfoTooltip>

              {settings.locate_auto_linked ? (
                <span className="inline-flex items-center gap-1 text-xs font-semibold px-2.5 py-0.5 rounded-full bg-emerald-50 text-emerald-700 dark:bg-emerald-500/20 dark:text-emerald-300">
                  <Link2 className="w-3.5 h-3.5" />
                  自动联动
                </span>
              ) : (
                <span className="inline-flex items-center gap-1 text-xs font-semibold px-2.5 py-0.5 rounded-full bg-amber-50 text-amber-700 dark:bg-amber-500/20 dark:text-amber-300">
                  已手动指定
                </span>
              )}
            </div>

            {!settings.locate_auto_linked && (
              <button
                onClick={() => update({ locate_auto_linked: true, locate_mode: linkedLocate })}
                className="inline-flex items-center gap-1 text-sm font-semibold text-indigo-600 dark:text-indigo-400 hover:underline"
              >
                <RotateCcw className="w-3.5 h-3.5" />
                恢复联动
              </button>
            )}
          </div>

          <div className="grid grid-cols-1 md:grid-cols-2 gap-2.5">
            {LOCATE_OPTIONS.map((opt) => {
              const selected = effectiveLocate === opt.id;
              return (
                <button
                  key={opt.id}
                  onClick={() => handleManualLocateSelect(opt.id)}
                  className={`flex items-center justify-between gap-2 rounded-xl border px-4 py-3 transition ${
                    selected
                      ? 'border-indigo-500 bg-indigo-500/10 dark:bg-indigo-500/20 ring-1 ring-indigo-500/20'
                      : 'glass-sub hover:border-indigo-300'
                  }`}
                >
                  <span className="text-sm font-bold text-slate-900 dark:text-slate-100">
                    {opt.title}
                  </span>
                  <span
                    className={`text-xs font-semibold px-2.5 py-0.5 rounded-full shrink-0 ${
                      opt.costWarn
                        ? 'bg-amber-100 text-amber-800 dark:bg-amber-500/25 dark:text-amber-300'
                        : 'bg-emerald-50 text-emerald-700 dark:bg-emerald-500/20 dark:text-emerald-300'
                    }`}
                  >
                    {opt.costBadge}
                  </span>
                </button>
              );
            })}
          </div>

          <div className="flex flex-wrap items-center gap-6 pt-1 text-sm text-slate-700 dark:text-slate-200">
            <label className="flex items-center gap-2 cursor-pointer font-medium">
              <input
                type="checkbox"
                checked={settings.fallback_to_preset}
                onChange={(e) => update({ fallback_to_preset: e.target.checked })}
                className="w-4 h-4 rounded border-slate-300 text-indigo-600"
              />
              <span>智能定位失败时降级点预设框</span>
            </label>

            <label className="flex items-center gap-2.5 font-medium">
              <span>横向点击偏置</span>
              <input
                type="range"
                min={0.1}
                max={0.85}
                step={0.05}
                value={settings.click_option_bias_x}
                onChange={(e) => update({ click_option_bias_x: Number(e.target.value) })}
                className="w-28 accent-indigo-600"
              />
              <span className="font-mono text-sm font-bold text-indigo-600 dark:text-indigo-400">
                {Math.round(settings.click_option_bias_x * 100)}%
              </span>
            </label>
          </div>
        </div>
      </div>

      {/* 2. Post-Answer Action Workflow (Preset + Custom + Always-clear Keyword Settings) */}
      {activeProfile && (
        <div className="glass-card rounded-2xl p-5 space-y-4">
          <div className="flex flex-wrap items-center justify-between gap-2">
            <h2 className="text-lg font-bold text-slate-900 dark:text-slate-100 flex items-center gap-2">
              <GitBranch className="w-5 h-5 text-indigo-600" />
              答后联动流程
              <span className="text-xs font-semibold px-2.5 py-0.5 rounded-full bg-white/80 dark:bg-slate-800 text-slate-600 dark:text-slate-300 border border-slate-200/80 dark:border-slate-700">
                {activeProfile.name}
              </span>
            </h2>

            {activeProfile.post_answer_mode !== 'custom' &&
              activeProfile.post_answer_mode !== 'none' && (
                <button
                  onClick={convertPresetToCustom}
                  className="inline-flex items-center gap-1.5 px-3.5 py-1.5 rounded-xl text-sm font-semibold text-indigo-700 bg-indigo-500/10 hover:bg-indigo-500/20 dark:text-indigo-300 transition"
                >
                  <Wand2 className="w-4 h-4" />
                  转为自定义编辑
                </button>
              )}
          </div>

          <div className="grid grid-cols-2 md:grid-cols-5 gap-2.5">
            {POST_ANSWER_MODES.map((m) => {
              const selected = (activeProfile.post_answer_mode || 'none') === m.id;
              return (
                <button
                  key={m.id}
                  onClick={() => selectPostAnswerMode(m.id)}
                  className={`text-left rounded-xl border px-3.5 py-3 transition ${
                    selected
                      ? 'border-indigo-500 bg-indigo-500/10 dark:bg-indigo-500/20 ring-1 ring-indigo-500/25'
                      : 'glass-sub hover:border-indigo-300'
                  }`}
                >
                  <div className="text-sm font-bold text-slate-900 dark:text-slate-100">
                    {m.title}
                  </div>
                  <div className="text-xs text-slate-500 dark:text-slate-400 mt-0.5">
                    {m.flow}
                  </div>
                </button>
              );
            })}
          </div>

          {/* Preset Parameters & Explicit Editable Keywords */}
          {activeProfile.post_answer_mode !== 'none' &&
            activeProfile.post_answer_mode !== 'custom' && (
              <div className="grid grid-cols-1 md:grid-cols-2 gap-3.5 pt-2 border-t border-slate-200/60 dark:border-slate-700/60">
                {(activeProfile.post_answer_mode === 'submit_only' ||
                  activeProfile.post_answer_mode === 'submit_then_close') && (
                  <div className="glass-sub rounded-xl p-4 space-y-2.5">
                    <div className="flex items-center justify-between">
                      <span className="text-sm font-bold text-slate-800 dark:text-slate-100">
                        提交/确认按钮
                      </span>
                      <label className="inline-flex items-center gap-1.5 text-sm text-slate-600 dark:text-slate-300">
                        <span>等待</span>
                        <input
                          type="number"
                          step={0.1}
                          min={0.1}
                          max={8}
                          value={activeProfile.submit_delay_sec ?? 0.45}
                          onChange={(e) =>
                            saveProfile({
                              ...activeProfile,
                              submit_delay_sec: Number(e.target.value) || 0.45,
                            })
                          }
                          className="w-20 px-2.5 py-1 rounded-lg bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-700 font-mono text-center font-semibold"
                        />
                        <span>秒</span>
                      </label>
                    </div>
                    <label className="block text-xs font-semibold text-slate-500 dark:text-slate-400">
                      OCR 匹配按钮关键词（逗号分隔，可自由增改）
                    </label>
                    <input
                      value={(activeProfile.submit_button_keywords || []).join(', ')}
                      onChange={(e) =>
                        saveProfile({
                          ...activeProfile,
                          submit_button_keywords: e.target.value
                            .split(/[,，]/)
                            .map((s) => s.trim())
                            .filter(Boolean),
                        })
                      }
                      placeholder="提交, 确认, 确定, 提交答案"
                      className="w-full px-3 py-2 rounded-xl bg-white/90 dark:bg-slate-900 border border-slate-200 dark:border-slate-700 text-sm"
                    />
                  </div>
                )}

                {(activeProfile.post_answer_mode === 'close_only' ||
                  activeProfile.post_answer_mode === 'submit_then_close') && (
                  <div className="glass-sub rounded-xl p-4 space-y-2.5">
                    <div className="flex items-center justify-between">
                      <span className="text-sm font-bold text-slate-800 dark:text-slate-100">
                        关闭讲解/下一题按钮
                      </span>
                      <label className="inline-flex items-center gap-1.5 text-sm text-slate-600 dark:text-slate-300">
                        <span>等待</span>
                        <input
                          type="number"
                          step={0.2}
                          min={0.2}
                          max={12}
                          value={activeProfile.close_delay_sec ?? 1.0}
                          onChange={(e) =>
                            saveProfile({
                              ...activeProfile,
                              close_delay_sec: Number(e.target.value) || 1.0,
                            })
                          }
                          className="w-20 px-2.5 py-1 rounded-lg bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-700 font-mono text-center font-semibold"
                        />
                        <span>秒</span>
                      </label>
                    </div>
                    <label className="block text-xs font-semibold text-slate-500 dark:text-slate-400">
                      OCR 匹配按钮关键词（逗号分隔，可自由增改）
                    </label>
                    <input
                      value={(activeProfile.close_button_keywords || []).join(', ')}
                      onChange={(e) =>
                        saveProfile({
                          ...activeProfile,
                          close_button_keywords: e.target.value
                            .split(/[,，]/)
                            .map((s) => s.trim())
                            .filter(Boolean),
                        })
                      }
                      placeholder="关闭, 下一题, 继续学习, 我知道了"
                      className="w-full px-3 py-2 rounded-xl bg-white/90 dark:bg-slate-900 border border-slate-200 dark:border-slate-700 text-sm"
                    />
                  </div>
                )}
              </div>
            )}

          {/* Custom Pipeline Editor */}
          {activeProfile.post_answer_mode === 'custom' && (
            <div className="pt-3 border-t border-slate-200/60 dark:border-slate-700/60 space-y-3">
              <div className="flex flex-wrap items-center justify-between gap-2">
                <span className="text-sm font-bold text-slate-800 dark:text-slate-100">
                  自定义步骤列表
                </span>
                <div className="flex flex-wrap items-center gap-1.5">
                  {QUICK_STEP_TEMPLATES.map((tpl) => (
                    <button
                      key={tpl.label}
                      onClick={() => addCustomStep(tpl)}
                      className="inline-flex items-center gap-1 px-3 py-1.5 rounded-xl text-xs font-semibold text-indigo-700 bg-indigo-500/10 hover:bg-indigo-500/20 dark:text-indigo-300 transition"
                    >
                      <Plus className="w-3.5 h-3.5" />
                      {tpl.label}
                    </button>
                  ))}
                </div>
              </div>

              {(activeProfile.post_answer_steps || []).length === 0 ? (
                <div className="rounded-xl border border-dashed border-slate-300 dark:border-slate-700 p-6 text-center text-sm text-slate-400">
                  暂无步骤，点击上方按钮添加
                </div>
              ) : (
                <div className="space-y-2.5">
                  {(activeProfile.post_answer_steps || []).map((step, idx) => (
                    <div
                      key={step.id}
                      className={`glass-sub rounded-xl p-3.5 flex flex-col gap-2.5 transition ${
                        step.enabled ? '' : 'opacity-55'
                      }`}
                    >
                      <div className="flex flex-wrap items-center gap-2.5">
                        <input
                          type="checkbox"
                          checked={step.enabled}
                          onChange={(e) => {
                            const next = (activeProfile.post_answer_steps || []).map((s) =>
                              s.id === step.id ? { ...s, enabled: e.target.checked } : s
                            );
                            updateCustomSteps(next);
                          }}
                          className="w-4 h-4 rounded border-slate-300 text-indigo-600"
                        />
                        <span className="w-6 h-6 rounded-full bg-indigo-600 text-white text-xs font-bold flex items-center justify-center shrink-0">
                          {idx + 1}
                        </span>
                        <input
                          value={step.name}
                          onChange={(e) => {
                            const next = (activeProfile.post_answer_steps || []).map((s) =>
                              s.id === step.id ? { ...s, name: e.target.value } : s
                            );
                            updateCustomSteps(next);
                          }}
                          placeholder="步骤名称"
                          className="flex-1 min-w-[140px] px-3 py-1.5 rounded-xl text-sm font-semibold bg-white/90 dark:bg-slate-900 border border-slate-200 dark:border-slate-700"
                        />

                        <label className="inline-flex items-center gap-1.5 text-sm text-slate-600 dark:text-slate-300">
                          <span>等待</span>
                          <input
                            type="number"
                            step={0.1}
                            min={0.05}
                            max={30}
                            value={step.delay_sec}
                            onChange={(e) => {
                              const next = (activeProfile.post_answer_steps || []).map((s) =>
                                s.id === step.id
                                  ? { ...s, delay_sec: Number(e.target.value) || 0.5 }
                                  : s
                              );
                              updateCustomSteps(next);
                            }}
                            className="w-20 px-2.5 py-1 rounded-lg bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-700 font-mono text-center font-semibold"
                          />
                          <span>秒</span>
                        </label>

                        <div className="flex items-center gap-1">
                          <button
                            onClick={() => calibrateStepRect(step)}
                            className={`inline-flex items-center gap-1.5 px-3 py-1.5 rounded-xl text-xs font-semibold border transition ${
                              step.rect
                                ? 'bg-emerald-50 text-emerald-700 border-emerald-200 dark:bg-emerald-500/20 dark:text-emerald-300 dark:border-emerald-500/30'
                                : 'bg-white text-slate-700 border-slate-200 hover:border-indigo-400 dark:bg-slate-900 dark:text-slate-200 dark:border-slate-700'
                            }`}
                          >
                            <Crosshair className="w-3.5 h-3.5" />
                            <span>{step.rect ? '坐标已标定 ✓' : '框选坐标'}</span>
                          </button>
                          {step.rect && (
                            <button
                              onClick={() => {
                                const next = (activeProfile.post_answer_steps || []).map((s) =>
                                  s.id === step.id ? { ...s, rect: null } : s
                                );
                                updateCustomSteps(next);
                              }}
                              className="p-1.5 rounded-lg text-slate-400 hover:text-rose-500 hover:bg-rose-50"
                              title="清除坐标"
                            >
                              <X className="w-3.5 h-3.5" />
                            </button>
                          )}
                        </div>

                        <div className="flex items-center gap-1 ml-auto">
                          <button
                            disabled={idx === 0}
                            onClick={() => moveStep(idx, -1)}
                            className="p-1.5 rounded-lg text-slate-500 hover:bg-white disabled:opacity-30"
                          >
                            <ArrowUp className="w-4 h-4" />
                          </button>
                          <button
                            disabled={idx === (activeProfile.post_answer_steps || []).length - 1}
                            onClick={() => moveStep(idx, 1)}
                            className="p-1.5 rounded-lg text-slate-500 hover:bg-white disabled:opacity-30"
                          >
                            <ArrowDown className="w-4 h-4" />
                          </button>
                          <button
                            onClick={() =>
                              updateCustomSteps(
                                (activeProfile.post_answer_steps || []).filter(
                                  (s) => s.id !== step.id
                                )
                              )
                            }
                            className="p-1.5 rounded-lg text-slate-500 hover:text-rose-600 hover:bg-rose-50"
                          >
                            <Trash2 className="w-4 h-4" />
                          </button>
                        </div>
                      </div>

                      <div className="flex items-center gap-2.5 pl-9">
                        <span className="text-xs font-semibold text-slate-500 shrink-0">
                          OCR 按钮关键词:
                        </span>
                        <input
                          value={(step.keywords || []).join(', ')}
                          onChange={(e) => {
                            const next = (activeProfile.post_answer_steps || []).map((s) =>
                              s.id === step.id
                                ? {
                                    ...s,
                                    keywords: e.target.value
                                      .split(/[,，]/)
                                      .map((k) => k.trim())
                                      .filter(Boolean),
                                  }
                                : s
                            );
                            updateCustomSteps(next);
                          }}
                          placeholder="未标定坐标时匹配任意按钮文字（逗号分隔，如：下一步, 关闭, 继续）"
                          className="flex-1 px-3 py-1.5 rounded-xl text-sm bg-white/90 dark:bg-slate-900 border border-slate-200 dark:border-slate-700"
                        />
                      </div>
                    </div>
                  ))}
                </div>
              )}
            </div>
          )}

          {/* Always visible OCR Smart Button Fallback Toggle */}
          <div className="flex flex-wrap items-center justify-between gap-2 pt-1">
            <label className="flex items-center gap-2.5 text-sm font-medium text-slate-700 dark:text-slate-200 cursor-pointer">
              <input
                type="checkbox"
                checked={activeProfile.smart_detect_action_buttons ?? true}
                onChange={(e) =>
                  saveProfile({
                    ...activeProfile,
                    smart_detect_action_buttons: e.target.checked,
                  })
                }
                className="w-4 h-4 rounded border-slate-300 text-indigo-600"
              />
              <span>未标定按钮坐标时，启用本地 OCR 按关键词自动寻按钮</span>
            </label>
            {activeProfile.post_answer_mode === 'none' && (
              <span className="text-xs text-slate-400">
                选择右侧任一联动模式即可编辑关键词
              </span>
            )}
          </div>
        </div>
      )}

      {/* 3. Mouse Motion Style */}
      <div className="glass-card rounded-2xl p-5 space-y-4">
        <h2 className="text-lg font-bold text-slate-900 dark:text-slate-100 flex items-center gap-2">
          <MousePointerClick className="w-5 h-5 text-indigo-600" />
          鼠标移动与点击风格
        </h2>

        <div className="grid grid-cols-1 md:grid-cols-2 gap-3">
          <button
            onClick={() => update({ click_motion_mode: 'humanized' })}
            className={`text-left rounded-2xl border px-4 py-3.5 transition ${
              settings.click_motion_mode === 'humanized'
                ? 'border-indigo-500 bg-indigo-500/10 dark:bg-indigo-500/20 ring-2 ring-indigo-500/15'
                : 'glass-sub hover:border-indigo-300'
            }`}
          >
            <div className="flex items-center gap-2 text-[15px] font-bold text-slate-900 dark:text-slate-100">
              <Sparkles className="w-4 h-4 text-indigo-600" />
              拟人化平滑点击（贝塞尔曲线 + 随机落点）
            </div>
          </button>

          <button
            onClick={() => update({ click_motion_mode: 'fast_teleport' })}
            className={`text-left rounded-2xl border px-4 py-3.5 transition ${
              settings.click_motion_mode === 'fast_teleport'
                ? 'border-indigo-500 bg-indigo-500/10 dark:bg-indigo-500/20 ring-2 ring-indigo-500/15'
                : 'glass-sub hover:border-indigo-300'
            }`}
          >
            <div className="flex items-center gap-2 text-[15px] font-bold text-slate-900 dark:text-slate-100">
              <Zap className="w-4 h-4 text-amber-500" />
              快速瞬移点击（框内随机直达）
            </div>
          </button>
        </div>

        <div className="grid grid-cols-1 md:grid-cols-3 gap-4 text-sm">
          <div className="glass-sub rounded-xl p-3.5 space-y-2">
            <div className="flex justify-between font-semibold">
              <span className="text-slate-700 dark:text-slate-200">移动时长</span>
              <span className="font-mono text-indigo-600 dark:text-indigo-400">
                {settings.mouse_duration_min.toFixed(2)}–{settings.mouse_duration_max.toFixed(2)}s
              </span>
            </div>
            <input
              type="range"
              min={0.08}
              max={1.2}
              step={0.04}
              value={settings.mouse_duration_max}
              onChange={(e) => {
                const maxV = Number(e.target.value);
                update({
                  mouse_duration_max: maxV,
                  mouse_duration_min: Math.max(0.05, Number((maxV * 0.45).toFixed(2))),
                });
              }}
              className="w-full accent-indigo-600"
            />
          </div>

          <div className="glass-sub rounded-xl p-3.5 space-y-2">
            <div className="flex justify-between font-semibold">
              <span className="text-slate-700 dark:text-slate-200">落点安全范围</span>
              <span className="font-mono text-indigo-600 dark:text-indigo-400">
                {Math.round(settings.mouse_safe_margin_ratio * 100)}%
              </span>
            </div>
            <input
              type="range"
              min={0.3}
              max={0.9}
              step={0.05}
              value={settings.mouse_safe_margin_ratio}
              onChange={(e) => update({ mouse_safe_margin_ratio: Number(e.target.value) })}
              className="w-full accent-indigo-600"
            />
          </div>

          <div className="glass-sub rounded-xl p-3.5 space-y-2">
            <div className="flex justify-between font-semibold">
              <span className="text-slate-700 dark:text-slate-200">默认提交延迟</span>
              <span className="font-mono text-indigo-600 dark:text-indigo-400">
                {settings.post_answer_submit_delay.toFixed(2)}s
              </span>
            </div>
            <input
              type="range"
              min={0.1}
              max={2.5}
              step={0.05}
              value={settings.post_answer_submit_delay}
              onChange={(e) => update({ post_answer_submit_delay: Number(e.target.value) })}
              className="w-full accent-indigo-600"
            />
          </div>
        </div>

        <div className="flex flex-wrap items-center gap-6 pt-1 text-sm font-medium text-slate-700 dark:text-slate-200">
          <label className="flex items-center gap-2 cursor-pointer">
            <input
              type="checkbox"
              checked={settings.mouse_move_away_after_click}
              onChange={(e) => update({ mouse_move_away_after_click: e.target.checked })}
              className="w-4 h-4 rounded border-slate-300 text-indigo-600"
            />
            <span>点击后微移光标防遮挡</span>
          </label>

          <label className="flex items-center gap-2 cursor-pointer">
            <input
              type="checkbox"
              checked={settings.show_click_overlay}
              onChange={(e) => update({ show_click_overlay: e.target.checked })}
              className="w-4 h-4 rounded border-slate-300 text-indigo-600"
            />
            <span className="inline-flex items-center gap-1.5">
              <Eye className="w-4 h-4 text-indigo-500" />
              屏幕点击脉冲高亮
            </span>
          </label>
        </div>
      </div>

      {/* 4. Sound Feedback Card */}
      <div className="glass-card rounded-2xl p-5 space-y-3.5">
        <div className="flex flex-wrap items-center justify-between gap-3">
          <h2 className="text-lg font-bold text-slate-900 dark:text-slate-100 flex items-center gap-2">
            <Volume2 className="w-5 h-5 text-indigo-600" />
            声音提示反馈
          </h2>
          <div className="flex flex-wrap items-center gap-2">
            <button
              type="button"
              onClick={() => playErrorSound(settings.sound_volume ?? 0.7)}
              className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-xl text-xs font-semibold border border-rose-200 bg-rose-50/80 text-rose-700 hover:bg-rose-100 dark:border-rose-500/30 dark:bg-rose-500/15 dark:text-rose-300 transition"
            >
              试听报错音 (E3 玉石双敲)
            </button>
            <button
              type="button"
              onClick={() => playSuccessSound(settings.sound_volume ?? 0.7)}
              className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-xl text-xs font-semibold border border-emerald-200 bg-emerald-50/80 text-emerald-700 hover:bg-emerald-100 dark:border-emerald-500/30 dark:bg-emerald-500/15 dark:text-emerald-300 transition"
            >
              试听完成音 (S3 星光琶音)
            </button>
          </div>
        </div>

        <div className="flex flex-wrap items-center justify-between gap-4 text-sm text-slate-700 dark:text-slate-200">
          <label className="flex items-center gap-2 cursor-pointer font-medium">
            <input
              type="checkbox"
              checked={settings.sound_enabled ?? true}
              onChange={(e) => update({ sound_enabled: e.target.checked })}
              className="w-4 h-4 rounded border-slate-300 text-indigo-600"
            />
            <span>启用提示音效（报错 / 卡题停机报警、试卷完成提醒）</span>
          </label>

          <label className="flex items-center gap-2.5 font-medium">
            <span>提示音量</span>
            <input
              type="range"
              min={0.1}
              max={1.0}
              step={0.05}
              value={settings.sound_volume ?? 0.7}
              onChange={(e) => update({ sound_volume: Number(e.target.value) })}
              className="w-32 accent-indigo-600"
            />
            <span className="font-mono text-sm font-bold text-indigo-600 dark:text-indigo-400 w-10 text-right">
              {Math.round((settings.sound_volume ?? 0.7) * 100)}%
            </span>
          </label>
        </div>
      </div>

      {/* 5. Compact Hotkeys Strip */}
      <div className="glass-card rounded-2xl px-5 py-4 flex flex-wrap items-center justify-between gap-3">
        <div className="flex items-center gap-2.5">
          <ShieldAlert className="w-5 h-5 text-rose-500" />
          <span className="text-sm font-bold text-slate-900 dark:text-slate-100">
            全局快捷键 & 甩至屏幕左上角急停
          </span>
        </div>

        <div className="flex items-center gap-2 text-sm font-mono font-semibold">
          <span className="px-3 py-1 rounded-xl bg-white/80 dark:bg-slate-800 text-slate-700 dark:text-slate-200 border border-slate-200/80 dark:border-slate-700">
            F8 框选
          </span>
          <span className="px-3 py-1 rounded-xl bg-white/80 dark:bg-slate-800 text-slate-700 dark:text-slate-200 border border-slate-200/80 dark:border-slate-700">
            F9 启停
          </span>
          <span className="px-3 py-1 rounded-xl bg-rose-50 dark:bg-rose-500/20 text-rose-700 dark:text-rose-300 border border-rose-200 dark:border-rose-500/30">
            F10 急停
          </span>
        </div>
      </div>
    </div>
  );
};
