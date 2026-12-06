import React, { useCallback, useEffect, useRef, useState } from 'react';
import { createPortal } from 'react-dom';
import { Crosshair, Plus, Send, Mouse, Check, X } from 'lucide-react';
import { useAppStore } from '@/store/useAppStore';
import type { ProfileConfig, Rect } from '@/types/api';

const EXTRA_OPTION_CANDIDATES = ['E', 'F', 'G', 'H', '对', '错'];

const REGION_COLORS: Record<string, string> = {
  question: '#4F46E5',
  submit: '#F59E0B',
  close: '#EC4899',
  scroll: '#0EA5E9',
  A: '#06B6D4',
  B: '#10B981',
  C: '#8B5CF6',
  D: '#EC4899',
  E: '#F97316',
  F: '#14B8A6',
  G: '#6366F1',
  H: '#E11D48',
  对: '#22C55E',
  错: '#EF4444',
};

export function buildExistingRegions(profile: ProfileConfig) {
  const list: Array<{ key: string; label: string; color: string; rect: Rect }> = [];
  if (profile.question_region) {
    list.push({
      key: 'question',
      label: '题目识别区',
      color: REGION_COLORS.question,
      rect: profile.question_region,
    });
  }
  Object.entries(profile.option_regions || {}).forEach(([opt, rect]) => {
    list.push({
      key: `opt:${opt}`,
      label: `选项 ${opt}`,
      color: REGION_COLORS[opt] || '#6366F1',
      rect,
    });
  });
  if (profile.submit_button) {
    list.push({
      key: 'submit',
      label: '提交 / 确认',
      color: REGION_COLORS.submit,
      rect: profile.submit_button,
    });
  }
  if (profile.close_button) {
    list.push({
      key: 'close',
      label: '关闭讲解 / 下一题',
      color: REGION_COLORS.close,
      rect: profile.close_button,
    });
  }
  (profile.post_answer_steps || []).forEach((step, idx) => {
    if (step.rect) {
      list.push({
        key: `step:${step.id}`,
        label: `步骤${idx + 1}: ${step.name}`,
        color: '#8B5CF6',
        rect: step.rect,
      });
    }
  });
  if (profile.scroll_region) {
    list.push({
      key: 'scroll',
      label: '试卷滚轮区',
      color: REGION_COLORS.scroll,
      rect: profile.scroll_region,
    });
  }
  return list;
}

export const RegionCalibrationBar: React.FC = () => {
  const { getActiveProfile, saveProfile, pushToast } = useAppStore();
  const [showAddMenu, setShowAddMenu] = useState(false);
  const addBtnRef = useRef<HTMLButtonElement | null>(null);
  const menuRef = useRef<HTMLDivElement | null>(null);
  const [menuPos, setMenuPos] = useState<{ left: number; top: number; placement: 'top' | 'bottom' }>({
    left: 12,
    top: 12,
    placement: 'top',
  });

  const updateMenuPosition = useCallback(() => {
    const btn = addBtnRef.current;
    if (!btn) return;
    const rect = btn.getBoundingClientRect();
    const vw = window.innerWidth;
    const menuWidth = menuRef.current?.offsetWidth || 280;
    const placement: 'top' | 'bottom' = rect.top >= 72 ? 'top' : 'bottom';
    let left = rect.left;
    left = Math.max(12, Math.min(left, vw - menuWidth - 12));
    const top = placement === 'top' ? rect.top - 8 : rect.bottom + 8;
    setMenuPos({ left, top, placement });
  }, []);

  useEffect(() => {
    if (!showAddMenu) return;
    updateMenuPosition();
    const raf = requestAnimationFrame(updateMenuPosition);

    const onMouseDown = (e: MouseEvent) => {
      const target = e.target as Node | null;
      if (!target) return;
      if (addBtnRef.current?.contains(target) || menuRef.current?.contains(target)) {
        return;
      }
      setShowAddMenu(false);
    };
    const onKeyDown = (e: KeyboardEvent) => {
      if (e.key === 'Escape') setShowAddMenu(false);
    };
    const onViewportChange = () => setShowAddMenu(false);

    document.addEventListener('mousedown', onMouseDown);
    window.addEventListener('keydown', onKeyDown);
    window.addEventListener('resize', onViewportChange);
    window.addEventListener('scroll', onViewportChange, true);
    return () => {
      cancelAnimationFrame(raf);
      document.removeEventListener('mousedown', onMouseDown);
      window.removeEventListener('keydown', onKeyDown);
      window.removeEventListener('resize', onViewportChange);
      window.removeEventListener('scroll', onViewportChange, true);
    };
  }, [showAddMenu, updateMenuPosition]);

  const profile = getActiveProfile();
  if (!profile) return null;

  const triggerSelect = async (targetKey: string, title: string) => {
    if (!window.answerPilot?.startRegionSelect) {
      pushToast('warning', '全屏框选仅在 Electron 桌面端可用');
      return;
    }

    const res = await window.answerPilot.startRegionSelect({
      targetKey,
      title,
      existingRegions: buildExistingRegions(profile),
    });

    if (res.cancelled || !res.rect) return;

    const updated: ProfileConfig = {
      ...profile,
      option_regions: { ...profile.option_regions },
    };

    if (targetKey === 'question') {
      updated.question_region = res.rect;
    } else if (targetKey === 'submit') {
      updated.submit_button = res.rect;
      if (updated.post_answer_mode === 'none') updated.post_answer_mode = 'submit_only';
      else if (updated.post_answer_mode === 'close_only') updated.post_answer_mode = 'submit_then_close';
    } else if (targetKey === 'close') {
      updated.close_button = res.rect;
      if (updated.post_answer_mode === 'none') updated.post_answer_mode = 'close_only';
      else if (updated.post_answer_mode === 'submit_only') updated.post_answer_mode = 'submit_then_close';
    } else if (targetKey === 'scroll') {
      updated.scroll_region = res.rect;
    } else if (targetKey.startsWith('opt:')) {
      const opt = targetKey.slice(4);
      updated.option_regions[opt] = res.rect;
    }

    await saveProfile(updated);
    pushToast('success', `已更新【${title}】坐标`);
  };

  const addOptionLabel = async (label: string) => {
    if (profile.option_labels.includes(label)) return;
    await saveProfile({
      ...profile,
      option_labels: [...profile.option_labels, label],
    });
    setShowAddMenu(false);
  };

  const removeOptionLabel = async (label: string) => {
    const nextRegions = { ...profile.option_regions };
    delete nextRegions[label];
    await saveProfile({
      ...profile,
      option_labels: profile.option_labels.filter((l) => l !== label),
      option_regions: nextRegions,
    });
  };

  const availableExtras = EXTRA_OPTION_CANDIDATES.filter(
    (c) => !profile.option_labels.includes(c)
  );

  return (
    <div className="glass-card rounded-2xl p-4 space-y-3.5">
      <div className="flex flex-wrap items-center gap-2">
        <button
          onClick={() => triggerSelect('question', '框选题目识别区域')}
          className="inline-flex items-center gap-2 px-4 py-2 rounded-xl text-sm font-semibold text-white bg-indigo-600 hover:bg-indigo-700 shadow-sm shadow-indigo-500/25 transition"
        >
          <Crosshair className="w-4 h-4" />
          <span>{profile.question_region ? '重选题目区 (F8)' : '框选题目区 (F8)'}</span>
        </button>

        {profile.work_mode !== 'exam_scroll' && (
          <>
            <button
              onClick={() => triggerSelect('submit', '框选提交 / 确认按钮')}
              className={`inline-flex items-center gap-1.5 px-3 py-2 rounded-xl text-sm font-semibold border transition ${
                profile.submit_button
                  ? 'bg-amber-50/90 text-amber-800 border-amber-200 dark:bg-amber-500/20 dark:text-amber-300 dark:border-amber-500/30'
                  : 'bg-white/75 text-slate-700 border-slate-200/80 hover:bg-white dark:bg-slate-800/80 dark:text-slate-200 dark:border-slate-700'
              }`}
            >
              <Send className="w-3.5 h-3.5" />
              <span>{profile.submit_button ? '提交/确认 ✓' : '提交/确认'}</span>
            </button>
            <button
              onClick={() => triggerSelect('close', '框选关闭讲解 / 下一题按钮')}
              className={`inline-flex items-center gap-1.5 px-3 py-2 rounded-xl text-sm font-semibold border transition ${
                profile.close_button
                  ? 'bg-pink-50/90 text-pink-800 border-pink-200 dark:bg-pink-500/20 dark:text-pink-300 dark:border-pink-500/30'
                  : 'bg-white/75 text-slate-700 border-slate-200/80 hover:bg-white dark:bg-slate-800/80 dark:text-slate-200 dark:border-slate-700'
              }`}
            >
              <X className="w-3.5 h-3.5" />
              <span>{profile.close_button ? '关闭/下一题 ✓' : '关闭/下一题'}</span>
            </button>
          </>
        )}

        {profile.work_mode === 'exam_scroll' && (
          <button
            onClick={() => triggerSelect('scroll', '框选试卷滚轮区域')}
            className={`inline-flex items-center gap-1.5 px-3 py-2 rounded-xl text-sm font-semibold border transition ${
              profile.scroll_region
                ? 'bg-sky-50/90 text-sky-800 border-sky-200 dark:bg-sky-500/20 dark:text-sky-300 dark:border-sky-500/30'
                : 'bg-white/75 text-slate-700 border-slate-200/80 hover:bg-white dark:bg-slate-800/80 dark:text-slate-200 dark:border-slate-700'
            }`}
          >
            <Mouse className="w-4 h-4" />
            <span>{profile.scroll_region ? '滚轮区域 ✓' : '指定滚轮区'}</span>
          </button>
        )}
      </div>

      {/* Dynamic option preset boxes */}
      <div className="pt-3 border-t border-slate-200/60 dark:border-slate-700/60 space-y-2">
        <div className="text-xs font-semibold text-slate-500 dark:text-slate-400">
          选项点击框标定
        </div>

        <div className="flex flex-wrap items-center gap-2 relative">
          {profile.option_labels.map((opt) => {
            const isSet = Boolean(profile.option_regions?.[opt]);
            const canRemove = !['A', 'B', 'C', 'D'].includes(opt);
            return (
              <div key={opt} className="inline-flex items-center group">
                <button
                  onClick={() => triggerSelect(`opt:${opt}`, `框选选项 ${opt} 点击区域`)}
                  className={`inline-flex items-center gap-1 px-3 py-1.5 rounded-xl text-sm font-bold border transition ${
                    isSet
                      ? 'bg-emerald-50/90 text-emerald-700 border-emerald-200 dark:bg-emerald-500/20 dark:text-emerald-300 dark:border-emerald-500/30'
                      : 'bg-white/80 text-slate-700 border-slate-200/80 hover:border-indigo-400 hover:text-indigo-700 dark:bg-slate-800/80 dark:text-slate-200 dark:border-slate-700'
                  }`}
                >
                  <span>{opt}</span>
                  {isSet && <Check className="w-3.5 h-3.5" />}
                </button>
                {canRemove && (
                  <button
                    onClick={() => removeOptionLabel(opt)}
                    className="-ml-1.5 p-0.5 rounded-full bg-slate-200 dark:bg-slate-700 text-slate-500 hover:bg-rose-500 hover:text-white opacity-0 group-hover:opacity-100 transition"
                    title={`移除选项 ${opt}`}
                  >
                    <X className="w-3 h-3" />
                  </button>
                )}
              </div>
            );
          })}

          {availableExtras.length > 0 && (
            <div className="relative">
              <button
                ref={addBtnRef}
                type="button"
                onClick={() => {
                  if (!showAddMenu) updateMenuPosition();
                  setShowAddMenu((v) => !v);
                }}
                className="inline-flex items-center gap-1 px-3 py-1.5 rounded-xl text-sm font-semibold text-indigo-700 bg-indigo-500/10 hover:bg-indigo-500/20 dark:text-indigo-300 dark:bg-indigo-500/20 transition"
              >
                <Plus className="w-4 h-4" />
                <span>扩展</span>
              </button>
              {showAddMenu &&
                createPortal(
                  <div
                    ref={menuRef}
                    style={{
                      position: 'fixed',
                      left: `${menuPos.left}px`,
                      top: `${menuPos.top}px`,
                      transform: menuPos.placement === 'top' ? 'translateY(-100%)' : undefined,
                    }}
                    className="app-no-drag z-[9999] flex items-center gap-1.5 p-2 rounded-2xl bg-white dark:bg-slate-800 border border-slate-200 dark:border-slate-700 shadow-2xl"
                  >
                    {availableExtras.map((opt) => (
                      <button
                        key={opt}
                        type="button"
                        onClick={() => addOptionLabel(opt)}
                        className="px-2.5 py-1 rounded-xl text-sm font-bold text-slate-700 dark:text-slate-200 hover:bg-indigo-50 hover:text-indigo-700 dark:hover:bg-indigo-500/20 transition whitespace-nowrap"
                      >
                        +{opt}
                      </button>
                    ))}
                  </div>,
                  document.body
                )}
            </div>
          )}
        </div>
      </div>
    </div>
  );
};
