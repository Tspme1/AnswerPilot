import React, { useState } from 'react';
import { Eye, EyeOff, ScanLine, Maximize2 } from 'lucide-react';
import { useAppStore } from '@/store/useAppStore';
import { ImageLightbox } from '@/components/ImageLightbox';

export const PreviewCanvas: React.FC = () => {
  const { preview, getActiveProfile } = useAppStore();
  const [showOverlayBoxes, setShowOverlayBoxes] = useState(true);
  const [lightboxOpen, setLightboxOpen] = useState(false);
  const profile = getActiveProfile();

  const origin = preview?.origin;
  const origW = origin ? Math.max(1, origin.x2 - origin.x1) : 1;
  const origH = origin ? Math.max(1, origin.y2 - origin.y1) : 1;
  const clickedPoints = preview?.clicked_points || [];

  return (
    <div className="glass-card rounded-2xl flex flex-col overflow-hidden flex-1 min-h-[260px]">
      <div className="px-4 py-3 border-b border-slate-200/60 dark:border-slate-700/60 flex items-center justify-between gap-2">
        <div className="flex items-center gap-2.5 min-w-0">
          <ScanLine className="w-4 h-4 text-indigo-600 dark:text-indigo-400 shrink-0" />
          <span className="text-sm font-bold text-slate-900 dark:text-slate-100">
            实时识别画布
          </span>
          {profile?.question_region && (
            <span className="text-xs font-mono text-slate-500 dark:text-slate-400 truncate">
              {profile.question_region.x2 - profile.question_region.x1} ×{' '}
              {profile.question_region.y2 - profile.question_region.y1} px
            </span>
          )}
        </div>

        <div className="flex items-center gap-1.5 shrink-0">
          {preview?.image_b64 && (
            <button
              onClick={() => setLightboxOpen(true)}
              className="inline-flex items-center gap-1 text-xs font-semibold px-2.5 py-1.5 rounded-xl bg-white/80 hover:bg-white dark:bg-slate-800/80 dark:hover:bg-slate-700 text-indigo-700 dark:text-indigo-300 border border-slate-200/70 dark:border-slate-700 transition"
              title="放大查看图片与精确点击落点（也可直接双击图片）"
            >
              <Maximize2 className="w-3.5 h-3.5" />
              <span>放大</span>
            </button>
          )}
          <button
            onClick={() => setShowOverlayBoxes((v) => !v)}
            className="inline-flex items-center gap-1.5 text-xs font-semibold px-3 py-1.5 rounded-xl bg-white/80 hover:bg-white dark:bg-slate-800/80 dark:hover:bg-slate-700 text-slate-700 dark:text-slate-200 border border-slate-200/70 dark:border-slate-700 transition"
          >
            {showOverlayBoxes ? <Eye className="w-3.5 h-3.5" /> : <EyeOff className="w-3.5 h-3.5" />}
            <span>{showOverlayBoxes ? '显示定位框' : '隐藏定位框'}</span>
          </button>
        </div>
      </div>

      <div className="relative flex-1 studio-grid bg-white/30 dark:bg-slate-950/35 flex items-center justify-center p-4 overflow-hidden">
        {preview?.image_b64 ? (
          <div
            onDoubleClick={() => setLightboxOpen(true)}
            title="双击放大查看精确点击位置"
            className="group relative inline-block rounded-xl overflow-hidden shadow-md border border-white/90 dark:border-slate-700 cursor-zoom-in"
          >
            <img
              src={`data:image/jpeg;base64,${preview.image_b64}`}
              alt="实时题目截屏"
              draggable={false}
              className="block max-w-full max-h-[300px] w-auto h-auto"
            />
            {showOverlayBoxes && origin && (
              <svg
                className="absolute inset-0 w-full h-full pointer-events-none"
                viewBox={`0 0 ${origW} ${origH}`}
                preserveAspectRatio="none"
              >
                {preview.ocr_blocks.map((blk) => (
                  <rect
                    key={blk.id}
                    x={blk.bbox[0]}
                    y={blk.bbox[1]}
                    width={Math.max(2, blk.bbox[2] - blk.bbox[0])}
                    height={Math.max(2, blk.bbox[3] - blk.bbox[1])}
                    fill="rgba(99, 102, 241, 0.05)"
                    stroke="rgba(99, 102, 241, 0.4)"
                    strokeWidth={1.5}
                    strokeDasharray="4 3"
                    rx={3}
                  />
                ))}

                {preview.target_boxes.map((rect, idx) => {
                  const rx = rect.x1 - origin.x1;
                  const ry = rect.y1 - origin.y1;
                  const rw = Math.max(8, rect.x2 - rect.x1);
                  const rh = Math.max(8, rect.y2 - rect.y1);
                  return (
                    <g key={`target-${idx}`}>
                      <rect
                        x={rx}
                        y={ry}
                        width={rw}
                        height={rh}
                        fill="rgba(16, 185, 129, 0.22)"
                        stroke="#10B981"
                        strokeWidth={2.5}
                        rx={5}
                      />
                      {!clickedPoints.length && (
                        <circle cx={rx + rw / 2} cy={ry + rh / 2} r={5} fill="#059669" />
                      )}
                    </g>
                  );
                })}

                {clickedPoints.map((pt, idx) => {
                  const px = pt.x - origin.x1;
                  const py = pt.y - origin.y1;
                  return (
                    <g key={`pt-${idx}`}>
                      <circle
                        cx={px}
                        cy={py}
                        r={8}
                        fill="rgba(244, 63, 94, 0.22)"
                        stroke="#F43F5E"
                        strokeWidth={2}
                      />
                      <circle cx={px} cy={py} r={3.5} fill="#E11D48" />
                    </g>
                  );
                })}
              </svg>
            )}
            <div className="pointer-events-none opacity-0 group-hover:opacity-100 transition-opacity absolute bottom-2 right-2 px-2.5 py-1 rounded-lg bg-slate-900/75 text-white text-[11px] font-medium backdrop-blur-sm">
              双击放大查看落点
            </div>
          </div>
        ) : (
          <div className="text-center space-y-2.5">
            <div className="w-14 h-14 rounded-2xl bg-white/90 dark:bg-slate-800/90 border border-white dark:border-slate-700 shadow-sm flex items-center justify-center mx-auto">
              <ScanLine className="w-7 h-7 text-indigo-500" />
            </div>
            <div className="text-base font-bold text-slate-800 dark:text-slate-100">
              尚未捕获题目画面
            </div>
            <p className="text-sm text-slate-500 dark:text-slate-400">
              按 F8 或点击下方按钮框选题目区域
            </p>
          </div>
        )}
      </div>

      {preview?.image_b64 && (
        <ImageLightbox
          open={lightboxOpen}
          onClose={() => setLightboxOpen(false)}
          title="实时识别画布 — 放大查看落点"
          imageB64={preview.image_b64}
          origin={preview.origin}
          ocrBlocks={preview.ocr_blocks}
          targetBoxes={preview.target_boxes}
          clickedPoints={clickedPoints}
        />
      )}
    </div>
  );
};
