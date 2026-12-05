import React, { useState } from 'react';
import { Plus, Copy, Trash2, Check, Layers, Zap, MonitorPlay, FileSpreadsheet } from 'lucide-react';
import { useAppStore } from '@/store/useAppStore';
import { InfoTooltip } from '@/components/InfoTooltip';
import type { ProfileConfig, WorkMode } from '@/types/api';

const MODE_META: Record<WorkMode, { label: string; icon: React.FC<{ className?: string }> }> = {
  continuous: { label: '连续即时', icon: Zap },
  popup_watch: { label: '网课弹窗', icon: MonitorPlay },
  exam_scroll: { label: '试卷滚轮', icon: FileSpreadsheet },
};

export const ProfilesPage: React.FC = () => {
  const {
    profiles,
    settings,
    selectProfile,
    saveProfile,
    saveSettings,
    removeProfile,
    getActiveProfile,
    pushToast,
  } = useAppStore();
  const [newName, setNewName] = useState('');
  const [newMode, setNewMode] = useState<WorkMode>('continuous');

  const applySpeedPreset = async () => {
    if (!settings) return;
    // Preserve recognition_mode, locate_mode, and locate_auto_linked strictly as configured by user!
    await saveSettings({
      ...settings,
      llm_enable_thinking: false,
      auto_include_reasoning: false,
      click_strategy: 'preset_box',
      fallback_to_preset: true,
      click_motion_mode: 'fast_teleport',
      show_click_overlay: false,
      mouse_move_away_after_click: false,
      multi_select_delay_min: 0.06,
      multi_select_delay_max: 0.12,
      post_answer_submit_delay: 0.2,
    });
    const active = getActiveProfile();
    if (active) {
      await saveProfile({
        ...active,
        loop_delay: 0.6,
        wait_for_change: true,
        scroll_wait_sec: 0.4,
        exam_relocate_per_click: false,
        submit_delay_sec: 0.2,
        close_delay_sec: 0.5,
      });
    }
    pushToast('success', '已一键应用极速模式配置（保留了你的题目识别与位置识别设置）');
  };

  const createNewProfile = async () => {
    const trimmed = newName.trim();
    if (!trimmed) {
      pushToast('warning', '请先输入新方案名称');
      return;
    }
    const base: ProfileConfig = {
      id: `profile-${Date.now().toString(36)}`,
      name: trimmed,
      description: '',
      work_mode: newMode,
      question_region: null,
      option_labels: ['A', 'B', 'C', 'D'],
      option_regions: {},
      submit_button: null,
      close_button: null,
      scroll_region: null,
      post_answer_mode: 'none',
      submit_delay_sec: 0.45,
      close_delay_sec: 1.0,
      smart_detect_action_buttons: true,
      submit_button_keywords: ['提交', '确认', '确定', '提交答案'],
      close_button_keywords: ['关闭', '下一题', '继续', '继续学习', '我知道了', '完成', '确定'],
      post_answer_steps: [],
      loop_delay: 1.6,
      wait_for_change: true,
      same_text_threshold: 3,
      watch_interval: 2.5,
      popup_keywords: ['请选择', '单选题', '多选题', '判断题', '提交', '确认'],
      popup_min_options: 2,
      popup_cooldown_sec: 4.0,
      scroll_clicks: 6,
      scroll_wait_sec: 0.9,
      exam_human_delay_min: 1.8,
      exam_human_delay_max: 4.2,
      exam_relocate_per_click: false,
      exam_similarity_threshold: 0.82,
      exam_bottom_ssim_threshold: 0.98,
      exam_bottom_stop_count: 2,
    };
    await saveProfile(base);
    await selectProfile(base.id);
    setNewName('');
  };

  const duplicateProfile = async (p: ProfileConfig) => {
    const copy: ProfileConfig = {
      ...p,
      id: `profile-${Date.now().toString(36)}`,
      name: `${p.name} (副本)`,
      option_regions: { ...p.option_regions },
    };
    await saveProfile(copy);
    pushToast('success', `已复制方案：${copy.name}`);
  };

  return (
    <div className="h-full overflow-y-auto space-y-4 pr-1 pb-4">
      <div className="glass-card rounded-2xl p-5 flex flex-wrap items-center justify-between gap-4">
        <h2 className="text-lg font-bold text-slate-900 dark:text-slate-100 flex items-center gap-2.5">
          <Layers className="w-5 h-5 text-indigo-600" />
          场景方案管理
        </h2>

        <div className="flex flex-wrap items-center gap-2.5">
          <input
            value={newName}
            onChange={(e) => setNewName(e.target.value)}
            placeholder="输入方案名，如：超星网课"
            className="w-56 px-3.5 py-2 rounded-xl text-sm bg-white/85 dark:bg-slate-800 border border-slate-200/80 dark:border-slate-700 focus:outline-none focus:ring-2 focus:ring-indigo-500/30"
          />
          <select
            value={newMode}
            onChange={(e) => setNewMode(e.target.value as WorkMode)}
            className="px-3.5 py-2 rounded-xl text-sm font-medium bg-white/85 dark:bg-slate-800 border border-slate-200/80 dark:border-slate-700"
          >
            <option value="continuous">连续即时</option>
            <option value="popup_watch">网课弹窗</option>
            <option value="exam_scroll">试卷滚轮</option>
          </select>
          <button
            onClick={createNewProfile}
            className="inline-flex items-center gap-1.5 px-4 py-2 rounded-xl text-sm font-semibold text-white bg-indigo-600 hover:bg-indigo-700 shadow-sm transition"
          >
            <Plus className="w-4 h-4" />
            新建方案
          </button>

          <div className="h-6 w-px bg-slate-300/70 dark:bg-slate-700 mx-0.5 hidden sm:block" />

          <div className="inline-flex items-center gap-1.5">
            <button
              type="button"
              onClick={applySpeedPreset}
              className="inline-flex items-center gap-1.5 px-4 py-2 rounded-xl text-sm font-bold text-white bg-gradient-to-b from-amber-500 to-orange-500 hover:from-amber-500 hover:to-orange-600 border border-amber-400/40 shadow-[0_4px_12px_-2px_rgba(245,158,11,0.5),inset_0_1px_0_rgba(255,255,255,0.3)] active:translate-y-[0.5px] transition-all"
              title="一键将全局与当前方案切换为最快答题配置（不改动你的题目识别与位置识别方式）"
            >
              <Zap className="w-4 h-4 fill-current" />
              <span>极速模式</span>
            </button>
            <InfoTooltip label="极速模式一键配置说明" tone="amber" width={370}>
              <div className="font-bold text-amber-300">⚡ 一键应用极速配置（仅快捷改配置，不锁定状态）</div>
              <p>
                点击后自动调整为最快答题组合：关闭深度思考、关闭自动作答解析、切换快速瞬移点击、优先点击预设选项框（未标定预设框时自动回退智能定位）、关闭屏幕点击脉冲与移开光标、缩短提交/翻页/多选等待，并关闭试卷点前重识别。
              </p>
              <p className="text-emerald-300">
                ✅ <strong>完全保留</strong>你已选择的「题目识别方式」与「位置识别引擎」，之后你也可以随时在各设置页自由微调任意单项。
              </p>
            </InfoTooltip>
          </div>
        </div>
      </div>

      <div className="grid grid-cols-1 md:grid-cols-2 xl:grid-cols-3 gap-4">
        {profiles.map((p) => {
          const isActive = settings?.active_profile_id === p.id;
          const modeInfo = MODE_META[p.work_mode];
          const Icon = modeInfo.icon;
          const configuredOpts = Object.keys(p.option_regions || {}).length;

          return (
            <div
              key={p.id}
              className={`glass-card rounded-2xl p-5 flex flex-col justify-between gap-4 transition ${
                isActive ? 'ring-2 ring-indigo-500' : 'hover:border-indigo-300'
              }`}
            >
              <div className="space-y-3">
                <div className="flex items-center justify-between gap-2">
                  <h3 className="text-base font-bold text-slate-900 dark:text-slate-100 truncate">
                    {p.name}
                  </h3>
                  {isActive && (
                    <span className="text-xs font-semibold px-2.5 py-0.5 rounded-full bg-indigo-600 text-white shrink-0">
                      使用中
                    </span>
                  )}
                </div>

                <div className="flex flex-wrap items-center gap-2">
                  <span className="inline-flex items-center gap-1.5 text-xs font-semibold px-2.5 py-1 rounded-lg bg-white/80 dark:bg-slate-800 text-slate-700 dark:text-slate-200 border border-slate-200/70 dark:border-slate-700">
                    <Icon className="w-3.5 h-3.5 text-indigo-500" />
                    {modeInfo.label}
                  </span>
                  <span className="text-xs font-medium px-2.5 py-1 rounded-lg bg-white/80 dark:bg-slate-800 text-slate-600 dark:text-slate-300 border border-slate-200/70 dark:border-slate-700">
                    题目区：{p.question_region ? '已标定' : '未标定'}
                  </span>
                  <span className="text-xs font-medium px-2.5 py-1 rounded-lg bg-white/80 dark:bg-slate-800 text-slate-600 dark:text-slate-300 border border-slate-200/70 dark:border-slate-700">
                    选项：{configuredOpts}/{p.option_labels.length}
                  </span>
                </div>

                {p.work_mode === 'popup_watch' && (
                  <div className="pt-1 space-y-1.5">
                    <label className="block text-xs font-semibold text-slate-500 dark:text-slate-400">
                      弹窗触发关键词
                    </label>
                    <input
                      value={p.popup_keywords.join(', ')}
                      onChange={(e) =>
                        saveProfile({
                          ...p,
                          popup_keywords: e.target.value
                            .split(/[,，]/)
                            .map((s) => s.trim())
                            .filter(Boolean),
                        })
                      }
                      className="w-full px-3 py-2 rounded-xl text-sm bg-white/85 dark:bg-slate-800 border border-slate-200/80 dark:border-slate-700"
                    />
                  </div>
                )}
              </div>

              <div className="pt-3 border-t border-slate-200/60 dark:border-slate-700/60 flex items-center justify-between gap-2">
                <button
                  onClick={() => selectProfile(p.id)}
                  disabled={isActive}
                  className={`inline-flex items-center gap-1.5 px-4 py-2 rounded-xl text-sm font-semibold transition ${
                    isActive
                      ? 'bg-emerald-50 text-emerald-700 dark:bg-emerald-500/20 dark:text-emerald-300'
                      : 'bg-indigo-600 hover:bg-indigo-700 text-white'
                  }`}
                >
                  <Check className="w-4 h-4" />
                  {isActive ? '当前激活' : '切换使用'}
                </button>

                <div className="flex items-center gap-1">
                  <button
                    onClick={() => duplicateProfile(p)}
                    className="p-2 rounded-xl text-slate-500 hover:text-slate-800 hover:bg-white/70 dark:hover:bg-slate-800 transition"
                    title="复制方案"
                  >
                    <Copy className="w-4 h-4" />
                  </button>
                  {profiles.length > 1 && (
                    <button
                      onClick={() => removeProfile(p.id)}
                      className="p-2 rounded-xl text-slate-500 hover:text-rose-600 hover:bg-rose-50 dark:hover:bg-rose-500/15 transition"
                      title="删除方案"
                    >
                      <Trash2 className="w-4 h-4" />
                    </button>
                  )}
                </div>
              </div>
            </div>
          );
        })}
      </div>
    </div>
  );
};
