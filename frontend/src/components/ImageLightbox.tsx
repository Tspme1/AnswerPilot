import React, { useEffect, useRef, useState } from 'react';
import { createPortal } from 'react-dom';
import { X, ZoomIn, ZoomOut, Maximize2, Eye, EyeOff, Crosshair } from 'lucide-react';
import type { ClickedPoint, OCRBlock, Rect } from '@/types/api';

interface ImageLightboxProps {
  open: boolean;
  onClose: () => void;
  title?: string;
  imageB64: string;
  origin?: Rect | null;
  ocrBlocks?: OCRBlock[];
  targetBoxes?: Rect[];
  clickedPoints?: ClickedPoint[];
}

export const ImageLightbox: React.FC<ImageLightboxProps> = ({
  open,
  onClose,
  title = '截屏放大预览',
  imageB64,
  origin,
  ocrBlocks = [],
  targetBoxes = [],
  clickedPoints = [],
}) => {
  const [zoom, setZoom] = useState<'fit' | number>('fit');
  const [showTargets, setShowTargets] = useState(true);
  const [showOcr, setShowOcr] = useState(false);
  const stageRef = useRef<HTMLDivElement | null>(null);
  const [stageSize, setStageSize] = useState<{ w: number; h: number }>({ w: 800, h: 600 });

  useEffect(() => {
    if (!open) return;
    document.body.classList.add('modal-open');
    setZoom('fit');
    setShowTargets(true);
    setShowOcr(ocrBlocks.length > 0 && targetBoxes.length === 0 && clickedPoints.length === 0);

    const measure = () => {
      const el = stageRef.current;
      if (!el) return;
      // Subtract p-4 (32px) padding so fitted image never overflows or clips
      setStageSize({
        w: Math.max(120, el.clientWidth - 32),
        h: Math.max(120, el.clientHeight - 32),
      });
    };
    measure();
    const ro = new ResizeObserver(measure);
    if (stageRef.current) ro.observe(stageRef.current);

    const onKeyDown = (e: KeyboardEvent) => {
      if (e.key === 'Escape') onClose();
    };
    window.addEventListener('keydown', onKeyDown);
    return () => {
      ro.disconnect();
      document.body.classList.remove('modal-open');
      window.removeEventListener('keydown', onKeyDown);
    };
  }, [open, onClose, ocrBlocks.length, targetBoxes.length, clickedPoints.length]);

  if (!open || !imageB64) return null;

  const origW = origin ? Math.max(1, origin.x2 - origin.x1) : 1;
  const origH = origin ? Math.max(1, origin.y2 - origin.y1) : 1;
  const fitScale = Math.min(stageSize.w / origW, stageSize.h / origH, 1.5);
  const renderW = Math.max(1, Math.round(origW * (zoom === 'fit' ? fitScale : zoom)));
  const renderH = Math.max(1, Math.round(origH * (zoom === 'fit' ? fitScale : zoom)));

  const adjustZoom = (delta: number) => {
    setZoom((prev) => {
      const cur = prev === 'fit' ? 1 : prev;
      return Math.min(3, Math.max(0.5, Math.round((cur + delta) * 100) / 100));
    });
  };

  const handleWheel: React.WheelEventHandler<HTMLDivElement> = (e) => {
    if (e.ctrlKey || zoom !== 'fit') {
      e.preventDefault();
      adjustZoom(e.deltaY < 0 ? 0.2 : -0.2);
    }
  };

  return createPortal(
    <div
      className="app-no-drag fixed inset-0 z-[100] bg-slate-950/75 backdrop-blur-md flex flex-col p-5 select-none"
      onClick={onClose}
    >
      {/* Top Toolbar */}
      <div
        className="app-no-drag shrink-0 flex flex-wrap items-center justify-between gap-3 px-4 py-2.5 rounded-2xl bg-slate-900/95 border border-slate-700/80 text-slate-100 shadow-xl mb-3"
        onClick={(e) => e.stopPropagation()}
      >
        <div className="flex items-center gap-3 min-w-0">
          <Maximize2 className="w-4 h-4 text-indigo-400 shrink-0" />
          <span className="text-sm font-bold truncate">{title}</span>
          {origin && (
            <span className="text-xs font-mono text-slate-400 hidden sm:inline">
              区域 ({origin.x1}, {origin.y1}) → ({origin.x2}, {origin.y2}) · {origW}×{origH} px
            </span>
          )}
        </div>

        <div className="flex flex-wrap items-center gap-2">
          {(targetBoxes.length > 0 || clickedPoints.length > 0) && (
            <button
              onClick={() => setShowTargets((v) => !v)}
              className={`inline-flex items-center gap-1.5 px-3 py-1.5 rounded-xl text-xs font-semibold border transition ${
                showTargets
                  ? 'bg-emerald-500/20 text-emerald-300 border-emerald-500/40'
                  : 'bg-slate-800 text-slate-400 border-slate-700 hover:text-slate-200'
              }`}
            >
              <Crosshair className="w-3.5 h-3.5" />
              <span>点击落点 ({clickedPoints.length || targetBoxes.length})</span>
            </button>
          )}

          {ocrBlocks.length > 0 && (
            <button
              onClick={() => setShowOcr((v) => !v)}
              className={`inline-flex items-center gap-1.5 px-3 py-1.5 rounded-xl text-xs font-semibold border transition ${
                showOcr
                  ? 'bg-indigo-500/25 text-indigo-200 border-indigo-400/40'
                  : 'bg-slate-800 text-slate-400 border-slate-700 hover:text-slate-200'
              }`}
            >
              {showOcr ? <Eye className="w-3.5 h-3.5" /> : <EyeOff className="w-3.5 h-3.5" />}
              <span>OCR 识别框 ({ocrBlocks.length})</span>
            </button>
          )}

          <div className="h-4 w-px bg-slate-700 mx-0.5" />

          <button
            onClick={() => adjustZoom(-0.25)}
            className="p-1.5 rounded-lg bg-slate-800 hover:bg-slate-700 text-slate-200 transition"
            title="缩小"
          >
            <ZoomOut className="w-4 h-4" />
          </button>
          <button
            onClick={() => setZoom('fit')}
            className={`px-2.5 py-1 rounded-lg text-xs font-mono font-semibold transition ${
              zoom === 'fit'
                ? 'bg-indigo-600 text-white'
                : 'bg-slate-800 hover:bg-slate-700 text-slate-200'
            }`}
          >
            {zoom === 'fit' ? '适应屏幕' : `${Math.round(zoom * 100)}%`}
          </button>
          <button
            onClick={() => adjustZoom(0.25)}
            className="p-1.5 rounded-lg bg-slate-800 hover:bg-slate-700 text-slate-200 transition"
            title="放大"
          >
            <ZoomIn className="w-4 h-4" />
          </button>
          <button
            onClick={() => setZoom(1.5)}
            className={`px-2 py-1 rounded-lg text-xs font-mono font-semibold transition ${
              zoom === 1.5
                ? 'bg-indigo-600 text-white'
                : 'bg-slate-800 hover:bg-slate-700 text-slate-200'
            }`}
          >
            150%
          </button>

          <div className="h-4 w-px bg-slate-700 mx-0.5" />

          <button
            onClick={onClose}
            className="inline-flex items-center gap-1 px-3 py-1.5 rounded-xl text-xs font-semibold bg-rose-500/20 hover:bg-rose-500/35 text-rose-200 border border-rose-500/35 transition"
          >
            <X className="w-4 h-4" />
            <span>关闭 (Esc)</span>
          </button>
        </div>
      </div>

      {/* Main Zoomable Image Area */}
      <div
        ref={stageRef}
        className="flex-1 min-h-0 overflow-auto flex items-center justify-center rounded-2xl bg-slate-900/50 border border-slate-800/80 p-4"
        onClick={(e) => e.stopPropagation()}
        onWheel={handleWheel}
      >
        <div
          className="relative shrink-0 rounded-xl overflow-hidden shadow-2xl border border-slate-700/80 bg-white"
          style={
            origin
              ? { width: `${renderW}px`, height: `${renderH}px` }
              : { maxWidth: '100%', maxHeight: '100%' }
          }
        >
          <img
            src={`data:image/jpeg;base64,${imageB64}`}
            alt={title}
            draggable={false}
            className={
              origin
                ? 'block w-full h-full'
                : 'block max-w-full max-h-[calc(100vh-220px)] object-contain'
            }
          />
          {origin && (showOcr || showTargets) && (
            <svg
              className="absolute inset-0 w-full h-full pointer-events-none"
              viewBox={`0 0 ${origW} ${origH}`}
              preserveAspectRatio="none"
            >
              {showOcr &&
                ocrBlocks.map((blk) => (
                  <rect
                    key={`lb-ocr-${blk.id}`}
                    x={blk.bbox[0]}
                    y={blk.bbox[1]}
                    width={Math.max(2, blk.bbox[2] - blk.bbox[0])}
                    height={Math.max(2, blk.bbox[3] - blk.bbox[1])}
                    fill="rgba(99, 102, 241, 0.06)"
                    stroke="rgba(99, 102, 241, 0.5)"
                    strokeWidth={1.5}
                    strokeDasharray="4 3"
                    rx={3}
                  />
                ))}

              {showTargets &&
                targetBoxes.map((rect, idx) => {
                  const rx = rect.x1 - origin.x1;
                  const ry = rect.y1 - origin.y1;
                  const rw = Math.max(8, rect.x2 - rect.x1);
                  const rh = Math.max(8, rect.y2 - rect.y1);
                  return (
                    <rect
                      key={`lb-target-${idx}`}
                      x={rx}
                      y={ry}
                      width={rw}
                      height={rh}
                      fill="rgba(16, 185, 129, 0.22)"
                      stroke="#10B981"
                      strokeWidth={2.5}
                      rx={5}
                    />
                  );
                })}

              {showTargets &&
                clickedPoints.map((pt, idx) => {
                  const px = pt.x - origin.x1;
                  const py = pt.y - origin.y1;
                  return (
                    <g key={`lb-pt-${idx}`}>
                      <circle
                        cx={px}
                        cy={py}
                        r={10}
                        fill="rgba(244, 63, 94, 0.22)"
                        stroke="#F43F5E"
                        strokeWidth={2}
                      />
                      <line x1={px - 14} y1={py} x2={px + 14} y2={py} stroke="#F43F5E" strokeWidth={1.8} />
                      <line x1={px} y1={py - 14} x2={px} y2={py + 14} stroke="#F43F5E" strokeWidth={1.8} />
                      <circle cx={px} cy={py} r={3.5} fill="#E11D48" />
                      {pt.label && (
                        <g transform={`translate(${px + 12}, ${Math.max(16, py - 8)})`}>
                          <rect
                            x={-4}
                            y={-13}
                            width={Math.max(48, pt.label.length * 8 + 12)}
                            height={18}
                            rx={5}
                            fill="rgba(15, 23, 42, 0.88)"
                          />
                          <text
                            x={2}
                            y={0}
                            fill="#F8FAFC"
                            fontSize={11}
                            fontWeight={700}
                            fontFamily="monospace"
                          >
                            {pt.label}
                          </text>
                        </g>
                      )}
                    </g>
                  );
                })}
            </svg>
          )}
        </div>
      </div>

      {/* Bottom Click-Coordinate Strip */}
      {(clickedPoints.length > 0 || targetBoxes.length > 0) && (
        <div
          className="shrink-0 mt-3 px-4 py-2.5 rounded-2xl bg-slate-900/90 border border-slate-700/80 flex flex-wrap items-center gap-2 text-xs text-slate-200"
          onClick={(e) => e.stopPropagation()}
        >
          <span className="font-bold text-emerald-400">落点数据：</span>
          {clickedPoints.length > 0
            ? clickedPoints.map((pt, idx) => (
                <span
                  key={idx}
                  className="inline-flex items-center gap-1.5 px-2.5 py-1 rounded-lg bg-slate-800 border border-slate-700 font-mono"
                >
                  <span className="w-2 h-2 rounded-full bg-rose-500" />
                  <span className="font-bold text-white">{pt.label || `#${idx + 1}`}</span>
                  <span className="text-emerald-300">
                    ({pt.x}, {pt.y})
                  </span>
                </span>
              ))
            : targetBoxes.map((b, idx) => (
                <span
                  key={idx}
                  className="inline-flex items-center gap-1.5 px-2.5 py-1 rounded-lg bg-slate-800 border border-slate-700 font-mono"
                >
                  <span className="w-2 h-2 rounded-full bg-emerald-400" />
                  <span>
                    目标框 #{idx + 1}: [{b.x1}, {b.y1}]→[{b.x2}, {b.y2}]
                  </span>
                </span>
              ))}
        </div>
      )}
    </div>,
    document.body
  );
};
