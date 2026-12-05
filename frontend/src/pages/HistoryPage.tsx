import React, { useState } from 'react';
import { History, Download, Trash2, ChevronDown, ChevronUp, Crosshair, Maximize2 } from 'lucide-react';
import { useAppStore } from '@/store/useAppStore';
import { ImageLightbox } from '@/components/ImageLightbox';
import type { HistoryRecord, WorkMode } from '@/types/api';

const MODE_LABELS: Record<WorkMode, string> = {
  continuous: '连续即时',
  popup_watch: '网课弹窗',
  exam_scroll: '试卷滚轮',
};

export const HistoryPage: React.FC = () => {
  const { history, clearHistory, pushToast } = useAppStore();
  const [filterMode, setFilterMode] = useState<'all' | WorkMode>('all');
  const [openId, setOpenId] = useState<string | null>(null);
  const [lightboxRec, setLightboxRec] = useState<HistoryRecord | null>(null);

  const filtered =
    filterMode === 'all' ? history : history.filter((h) => h.work_mode === filterMode);

  const exportMarkdown = () => {
    if (!filtered.length) {
      pushToast('warning', '当前无记录可导出');
      return;
    }
    const lines: string[] = ['# AnswerPilot 答题记录导出\n'];
    filtered.forEach((rec, i) => {
      lines.push(
        `## ${i + 1}. [${rec.timestamp}] ${rec.profile_name} (${MODE_LABELS[rec.work_mode]})`
      );
      rec.questions.forEach((q) => {
        lines.push(
          `- **Q${q.question_index} (${q.question_type})**：答案 **${q.answers.join(', ') || '未识别'}**`
        );
        if (q.stem) lines.push(`  - 题干：${q.stem}`);
        if (q.clicked_points && q.clicked_points.length > 0) {
          const pts = q.clicked_points.map((p) => `${p.label || ''} (${p.x}, ${p.y})`).join('；');
          lines.push(`  - 点击坐标：${pts}`);
        }
        if (q.target_boxes && q.target_boxes.length > 0) {
          const boxes = q.target_boxes
            .map((b) => `[${b.x1}, ${b.y1}]→[${b.x2}, ${b.y2}]`)
            .join('；');
          lines.push(`  - 目标定位框：${boxes}`);
        }
        if (q.reasoning) lines.push(`  - 推理：${q.reasoning.replace(/\n/g, ' ')}`);
      });
      lines.push('');
    });
    const blob = new Blob([lines.join('\n')], { type: 'text/markdown;charset=utf-8' });
    const url = URL.createObjectURL(blob);
    const a = document.createElement('a');
    a.href = url;
    a.download = `AnswerPilot-History-${Date.now()}.md`;
    a.click();
    URL.revokeObjectURL(url);
    pushToast('success', '已导出 Markdown 答题记录');
  };

  return (
    <div className="h-full flex flex-col gap-4 overflow-hidden">
      <div className="glass-card rounded-2xl p-4 flex flex-wrap items-center justify-between gap-3">
        <div className="flex flex-wrap items-center gap-3">
          <h2 className="text-lg font-bold text-slate-900 dark:text-slate-100 flex items-center gap-2">
            <History className="w-5 h-5 text-indigo-600" />
            答题历史 ({filtered.length})
          </h2>

          <div className="flex items-center gap-1 bg-slate-200/60 dark:bg-slate-800 p-1 rounded-xl text-sm">
            {(
              [
                { id: 'all', label: '全部' },
                { id: 'continuous', label: '连续即时' },
                { id: 'popup_watch', label: '网课弹窗' },
                { id: 'exam_scroll', label: '试卷滚轮' },
              ] as const
            ).map((f) => (
              <button
                key={f.id}
                onClick={() => setFilterMode(f.id)}
                className={`px-3 py-1 rounded-lg font-semibold transition ${
                  filterMode === f.id
                    ? 'bg-white dark:bg-slate-900 text-indigo-700 dark:text-indigo-300 shadow-sm'
                    : 'text-slate-600 hover:text-slate-900 dark:text-slate-400'
                }`}
              >
                {f.label}
              </button>
            ))}
          </div>
        </div>

        <div className="flex items-center gap-2">
          <button
            onClick={exportMarkdown}
            className="inline-flex items-center gap-1.5 px-3.5 py-2 rounded-xl text-sm font-semibold text-indigo-700 bg-indigo-500/10 hover:bg-indigo-500/20 dark:text-indigo-300 transition"
          >
            <Download className="w-4 h-4" />
            导出 Markdown
          </button>
          <button
            onClick={clearHistory}
            className="inline-flex items-center gap-1.5 px-3.5 py-2 rounded-xl text-sm font-semibold text-rose-600 bg-rose-500/10 hover:bg-rose-500/20 dark:text-rose-400 transition"
          >
            <Trash2 className="w-4 h-4" />
            清空历史
          </button>
        </div>
      </div>

      <div className="flex-1 overflow-y-auto space-y-3 pr-1">
        {filtered.length === 0 ? (
          <div className="glass-card rounded-2xl py-20 text-center text-sm text-slate-400">
            暂无答题记录
          </div>
        ) : (
          filtered.map((rec) => {
            const expanded = openId === rec.id;
            const recTargets = rec.questions.flatMap((q) => q.target_boxes || []);
            const recPoints = rec.questions.flatMap((q) => q.clicked_points || []);
            const orig = rec.origin_rect;
            const origW = orig ? Math.max(1, orig.x2 - orig.x1) : 1;
            const origH = orig ? Math.max(1, orig.y2 - orig.y1) : 1;

            return (
              <div
                key={rec.id}
                onClick={() => setOpenId(expanded ? null : rec.id)}
                className="glass-card rounded-2xl p-4 space-y-3 cursor-pointer transition hover:border-indigo-300 dark:hover:border-indigo-500/40"
              >
                <div className="flex items-center justify-between gap-3">
                  <div className="flex items-center gap-2.5 min-w-0">
                    <span className="text-xs font-mono text-slate-500">{rec.timestamp}</span>
                    <span className="text-xs font-semibold px-2.5 py-0.5 rounded-lg bg-white/80 dark:bg-slate-800 text-slate-700 dark:text-slate-200 border border-slate-200/70 dark:border-slate-700">
                      {MODE_LABELS[rec.work_mode]}
                    </span>
                    <span className="text-sm font-semibold text-slate-800 dark:text-slate-200 truncate">
                      {rec.profile_name} · {rec.questions.length} 题 · {rec.elapsed_ms}ms
                    </span>
                  </div>

                  <div className="flex items-center gap-2 shrink-0">
                    <div className="flex items-center gap-1.5">
                      {rec.questions.slice(0, 4).map((q, idx) => (
                        <span
                          key={idx}
                          className="text-xs font-bold px-2.5 py-0.5 rounded-lg bg-indigo-500/10 text-indigo-700 dark:bg-indigo-500/20 dark:text-indigo-300"
                        >
                          Q{q.question_index}: {q.answers.join(',') || '-'}
                        </span>
                      ))}
                    </div>
                    <span className="p-1.5 rounded-xl text-slate-500">
                      {expanded ? <ChevronUp className="w-4 h-4" /> : <ChevronDown className="w-4 h-4" />}
                    </span>
                  </div>
                </div>

                {expanded && (
                  <div
                    onClick={(e) => e.stopPropagation()}
                    className="pt-3 border-t border-slate-200/60 dark:border-slate-700/60 grid grid-cols-1 md:grid-cols-12 gap-4 cursor-default"
                  >
                    {rec.thumbnail_b64 && (
                      <div className="md:col-span-4 flex flex-col items-center gap-1.5">
                        <div
                          onDoubleClick={() => setLightboxRec(rec)}
                          title="双击放大查看截图与点击落点"
                          className="group relative inline-block max-w-full rounded-xl overflow-hidden border border-slate-200 dark:border-slate-700 bg-white/60 dark:bg-slate-950 cursor-zoom-in shadow-sm"
                        >
                          <img
                            src={`data:image/jpeg;base64,${rec.thumbnail_b64}`}
                            alt="历史截图"
                            draggable={false}
                            className="block max-w-full max-h-60 w-auto h-auto"
                          />
                          {orig && (recTargets.length > 0 || recPoints.length > 0) && (
                            <svg
                              className="absolute inset-0 w-full h-full pointer-events-none"
                              viewBox={`0 0 ${origW} ${origH}`}
                              preserveAspectRatio="none"
                            >
                              {recTargets.map((b, bi) => (
                                <rect
                                  key={`ht-${bi}`}
                                  x={b.x1 - orig.x1}
                                  y={b.y1 - orig.y1}
                                  width={Math.max(8, b.x2 - b.x1)}
                                  height={Math.max(8, b.y2 - b.y1)}
                                  fill="rgba(16, 185, 129, 0.22)"
                                  stroke="#10B981"
                                  strokeWidth={2.5}
                                  rx={4}
                                />
                              ))}
                              {recPoints.map((pt, pi) => (
                                <g key={`hp-${pi}`}>
                                  <circle
                                    cx={pt.x - orig.x1}
                                    cy={pt.y - orig.y1}
                                    r={9}
                                    fill="rgba(244, 63, 94, 0.22)"
                                    stroke="#F43F5E"
                                    strokeWidth={2}
                                  />
                                  <circle cx={pt.x - orig.x1} cy={pt.y - orig.y1} r={3.5} fill="#E11D48" />
                                </g>
                              ))}
                            </svg>
                          )}
                          <button
                            type="button"
                            onClick={() => setLightboxRec(rec)}
                            className="opacity-0 group-hover:opacity-100 transition-opacity absolute bottom-2 right-2 inline-flex items-center gap-1 px-2 py-1 rounded-lg bg-slate-900/75 text-white text-[11px] font-medium backdrop-blur-sm"
                          >
                            <Maximize2 className="w-3 h-3" />
                            <span>双击放大</span>
                          </button>
                        </div>
                        <span className="text-[11px] text-slate-400">
                          双击截图可放大核对点击落点
                        </span>
                      </div>
                    )}
                    <div
                      className={
                        rec.thumbnail_b64
                          ? 'md:col-span-8 space-y-2.5'
                          : 'md:col-span-12 space-y-2.5'
                      }
                    >
                      {rec.questions.map((q, idx) => {
                        const pts = q.clicked_points || [];
                        const boxes = q.target_boxes || [];
                        return (
                          <div key={idx} className="glass-sub p-3.5 rounded-xl text-sm space-y-2 select-text">
                            <div className="font-semibold text-slate-900 dark:text-slate-100">
                              Q{q.question_index} {q.stem}
                            </div>
                            <div className="flex flex-wrap items-center gap-2">
                              <span className="text-xs text-slate-500">答案：</span>
                              <span className="px-2.5 py-0.5 rounded-lg text-xs font-bold bg-indigo-600 text-white">
                                {q.answers.join(', ') || '未识别'}
                              </span>
                              {q.clicked && (
                                <span className="text-xs font-semibold text-emerald-600 dark:text-emerald-400">
                                  已点击
                                </span>
                              )}
                              {q.skipped_reason && (
                                <span className="text-xs font-medium text-amber-600 dark:text-amber-400">
                                  {q.skipped_reason}
                                </span>
                              )}
                            </div>

                            {/* Click Position Data */}
                            {(pts.length > 0 || boxes.length > 0) && (
                              <div className="flex flex-wrap items-center gap-1.5 pt-0.5 text-xs">
                                <span className="inline-flex items-center gap-1 font-semibold text-slate-500 dark:text-slate-400">
                                  <Crosshair className="w-3.5 h-3.5 text-rose-500" />
                                  点击位置：
                                </span>
                                {pts.length > 0
                                  ? pts.map((pt, pi) => (
                                      <span
                                        key={pi}
                                        className="inline-flex items-center gap-1 px-2 py-0.5 rounded-md bg-rose-50 text-rose-700 border border-rose-200/80 dark:bg-rose-500/15 dark:text-rose-300 dark:border-rose-500/30 font-mono"
                                      >
                                        <span>
                                          ({pt.x}, {pt.y})
                                        </span>
                                        {pt.rect && (
                                          <span className="text-[11px] text-slate-500 dark:text-slate-400">
                                            框[{pt.rect.x1},{pt.rect.y1}→{pt.rect.x2},{pt.rect.y2}]
                                          </span>
                                        )}
                                      </span>
                                    ))
                                  : boxes.map((b, bi) => (
                                      <span
                                        key={bi}
                                        className="px-2 py-0.5 rounded-md bg-emerald-50 text-emerald-700 border border-emerald-200/80 dark:bg-emerald-500/15 dark:text-emerald-300 dark:border-emerald-500/30 font-mono"
                                      >
                                        目标框 [{b.x1}, {b.y1} → {b.x2}, {b.y2}]
                                      </span>
                                    ))}
                              </div>
                            )}

                            {q.reasoning && (
                              <div className="text-xs text-slate-600 dark:text-slate-300 whitespace-pre-wrap leading-relaxed">
                                {q.reasoning}
                              </div>
                            )}
                          </div>
                        );
                      })}
                    </div>
                  </div>
                )}
              </div>
            );
          })
        )}
      </div>

      {lightboxRec?.thumbnail_b64 && (
        <ImageLightbox
          open={Boolean(lightboxRec)}
          onClose={() => setLightboxRec(null)}
          title={`历史截图 · ${lightboxRec.timestamp} · ${lightboxRec.profile_name}`}
          imageB64={lightboxRec.thumbnail_b64}
          origin={lightboxRec.origin_rect}
          targetBoxes={lightboxRec.questions.flatMap((q) => q.target_boxes || [])}
          clickedPoints={lightboxRec.questions.flatMap((q) => q.clicked_points || [])}
        />
      )}
    </div>
  );
};
