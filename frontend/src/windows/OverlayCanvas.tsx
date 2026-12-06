import React, { useEffect, useState } from 'react';

interface LocalRect {
  x: number;
  y: number;
  width: number;
  height: number;
}

interface SelectPayload {
  targetKey: string;
  title: string;
  existingRegions: Array<{
    key: string;
    label: string;
    color: string;
    rect: { x1: number; y1: number; x2: number; y2: number };
    localRect?: LocalRect;
  }>;
  displayId?: number;
  displayLabel?: string;
  multiDisplay?: boolean;
  scaleFactor: number;
  screenBounds: { x: number; y: number; width: number; height: number };
}

interface PulsePayload {
  id: number;
  x: number;
  y: number;
  rect: { x1: number; y1: number; x2: number; y2: number };
  localPoint?: { x: number; y: number };
  localRect?: LocalRect;
  label: string;
  scaleFactor: number;
  screenBounds: { x: number; y: number; width: number; height: number };
}

export const OverlayCanvas: React.FC = () => {
  const [selectMode, setSelectMode] = useState<SelectPayload | null>(null);
  const [startPt, setStartPt] = useState<{ x: number; y: number } | null>(null);
  const [curPt, setCurPt] = useState<{ x: number; y: number } | null>(null);
  const [mousePt, setMousePt] = useState<{ x: number; y: number }>({ x: -100, y: -100 });
  const [pulses, setPulses] = useState<PulsePayload[]>([]);

  useEffect(() => {
    document.body.classList.add('transparent-window');

    const offSelect = window.answerPilot?.onOverlayEnterSelect((payload: SelectPayload) => {
      setStartPt(null);
      setCurPt(null);
      setSelectMode(payload);
    });

    const offPulse = window.answerPilot?.onOverlayPulse((payload: Omit<PulsePayload, 'id'>) => {
      const id = Date.now() + Math.random();
      setPulses((prev) => [...prev.slice(-4), { ...payload, id }]);
      setTimeout(() => {
        setPulses((prev) => prev.filter((p) => p.id !== id));
      }, 550);
    });

    const offClear = window.answerPilot?.onOverlayClearPulses(() => {
      setPulses([]);
    });

    const onKeyDown = (e: KeyboardEvent) => {
      if (e.key === 'Escape' && selectMode) {
        const key = selectMode.targetKey;
        setSelectMode(null);
        window.answerPilot?.sendSelectResult({ cancelled: true, targetKey: key });
      }
    };
    window.addEventListener('keydown', onKeyDown);

    return () => {
      document.body.classList.remove('transparent-window');
      offSelect?.();
      offPulse?.();
      offClear?.();
      window.removeEventListener('keydown', onKeyDown);
    };
  }, [selectMode]);

  // Mode 1: Interactive Fullscreen Multi-Region Selector
  if (selectMode) {
    const sf = selectMode.scaleFactor || 1;
    const ox = selectMode.screenBounds.x || 0;
    const oy = selectMode.screenBounds.y || 0;

    const handleMouseDown = (e: React.MouseEvent) => {
      if (e.button === 2) {
        const key = selectMode.targetKey;
        setSelectMode(null);
        window.answerPilot?.sendSelectResult({ cancelled: true, targetKey: key });
        return;
      }
      if (e.button === 0) {
        setStartPt({ x: e.clientX, y: e.clientY });
        setCurPt({ x: e.clientX, y: e.clientY });
      }
    };

    const handleMouseMove = (e: React.MouseEvent) => {
      setMousePt({ x: e.clientX, y: e.clientY });
      if (startPt) {
        setCurPt({ x: e.clientX, y: e.clientY });
      }
    };

    const handleMouseUp = (e: React.MouseEvent) => {
      if (!startPt || !curPt || e.button !== 0) return;
      const lx1 = Math.min(startPt.x, curPt.x);
      const ly1 = Math.min(startPt.y, curPt.y);
      const lx2 = Math.max(startPt.x, curPt.x);
      const ly2 = Math.max(startPt.y, curPt.y);

      const key = selectMode.targetKey;
      setSelectMode(null);
      setStartPt(null);
      setCurPt(null);

      if (lx2 - lx1 < 8 || ly2 - ly1 < 8) {
        window.answerPilot?.sendSelectResult({ cancelled: true, targetKey: key });
        return;
      }

      // Convert logical DIP coordinates into exact physical screen pixel coordinates
      const physRect = {
        x1: Math.round((ox + lx1) * sf),
        y1: Math.round((oy + ly1) * sf),
        x2: Math.round((ox + lx2) * sf),
        y2: Math.round((oy + ly2) * sf),
        dpi_scale: sf,
      };
      window.answerPilot?.sendSelectResult({
        cancelled: false,
        targetKey: key,
        displayId: selectMode.displayId,
        localRect: {
          x: lx1,
          y: ly1,
          width: lx2 - lx1,
          height: ly2 - ly1,
        },
        rect: physRect,
      });
    };

    const dragRect =
      startPt && curPt
        ? {
            x: Math.min(startPt.x, curPt.x),
            y: Math.min(startPt.y, curPt.y),
            w: Math.abs(curPt.x - startPt.x),
            h: Math.abs(curPt.y - startPt.y),
          }
        : null;

    return (
      <div
        className="fixed inset-0 cursor-crosshair select-none bg-slate-900/25"
        onMouseDown={handleMouseDown}
        onMouseMove={handleMouseMove}
        onMouseUp={handleMouseUp}
        onMouseLeave={() => setMousePt({ x: -100, y: -100 })}
        onContextMenu={(e) => e.preventDefault()}
      >
        {/* Top Floating HUD */}
        <div className="fixed top-6 left-1/2 -translate-x-1/2 z-30 flex items-center gap-3 px-5 py-2.5 rounded-full bg-white/95 text-slate-900 shadow-float border border-indigo-200 whitespace-nowrap">
          <span className="w-2.5 h-2.5 rounded-full bg-indigo-600 animate-pulse" />
          {selectMode.multiDisplay && selectMode.displayLabel && (
            <span className="px-2 py-0.5 rounded-full bg-indigo-600 text-white text-[11px] font-bold">
              {selectMode.displayLabel}
            </span>
          )}
          <span className="text-sm font-bold">{selectMode.title}</span>
          <span className="text-xs text-slate-400">左键拖拽框选 · 右键或 ESC 取消</span>
        </div>

        {/* Existing Calibrated Regions Displayed Simultaneously */}
        {selectMode.existingRegions.map((reg) => {
          const x = reg.localRect ? reg.localRect.x : reg.rect.x1 / sf - ox;
          const y = reg.localRect ? reg.localRect.y : reg.rect.y1 / sf - oy;
          const w = reg.localRect ? reg.localRect.width : (reg.rect.x2 - reg.rect.x1) / sf;
          const h = reg.localRect ? reg.localRect.height : (reg.rect.y2 - reg.rect.y1) / sf;
          return (
            <div
              key={reg.key}
              className="fixed pointer-events-none rounded-lg"
              style={{
                left: x,
                top: y,
                width: w,
                height: h,
                border: `2px dashed ${reg.color}`,
                backgroundColor: `${reg.color}18`,
              }}
            >
              <span
                className="inline-block px-2 py-0.5 text-[11px] font-bold text-white rounded-br-lg rounded-tl-md"
                style={{ backgroundColor: reg.color }}
              >
                {reg.label}
              </span>
            </div>
          );
        })}

        {/* Active Drag Selection Box */}
        {dragRect && (
          <div
            className="fixed pointer-events-none rounded-lg border-2 border-indigo-500 bg-indigo-500/15 shadow-lg"
            style={{
              left: dragRect.x,
              top: dragRect.y,
              width: dragRect.w,
              height: dragRect.h,
            }}
          >
            <div className="absolute -top-7 left-0 px-2 py-0.5 rounded-md bg-indigo-600 text-white text-[11px] font-mono font-semibold shadow">
              {Math.round(dragRect.w * sf)} × {Math.round(dragRect.h * sf)} px
            </div>
          </div>
        )}

        {/* Precision Crosshair Guides */}
        <div
          className="fixed top-0 bottom-0 w-px bg-indigo-400/60 pointer-events-none"
          style={{ left: mousePt.x }}
        />
        <div
          className="fixed left-0 right-0 h-px bg-indigo-400/60 pointer-events-none"
          style={{ top: mousePt.y }}
        />
      </div>
    );
  }

  // Mode 2: Live Click Pulse Highlights (mouse completely ignored / passthrough)
  return (
    <div className="fixed inset-0 pointer-events-none overflow-hidden">
      {pulses.map((p) => {
        const sf = p.scaleFactor || 1;
        const ox = p.screenBounds?.x || 0;
        const oy = p.screenBounds?.y || 0;
        const lx = p.localPoint ? p.localPoint.x : p.x / sf - ox;
        const ly = p.localPoint ? p.localPoint.y : p.y / sf - oy;
        const rx = p.localRect ? p.localRect.x : p.rect.x1 / sf - ox;
        const ry = p.localRect ? p.localRect.y : p.rect.y1 / sf - oy;
        const rw = p.localRect ? p.localRect.width : (p.rect.x2 - p.rect.x1) / sf;
        const rh = p.localRect ? p.localRect.height : (p.rect.y2 - p.rect.y1) / sf;

        return (
          <React.Fragment key={p.id}>
            <div
              className="fixed rounded-lg border-2 border-emerald-500 bg-emerald-400/15"
              style={{ left: rx, top: ry, width: rw, height: rh }}
            />
            <div
              className="fixed -translate-x-1/2 -translate-y-1/2"
              style={{ left: lx, top: ly }}
            >
              <div className="w-8 h-8 rounded-full border-2 border-indigo-500 bg-indigo-500/20 animate-pulse-ring" />
              {p.label && (
                <div className="absolute left-5 -top-3 px-2 py-0.5 rounded-md bg-indigo-600 text-white text-[11px] font-bold shadow whitespace-nowrap">
                  {p.label}
                </div>
              )}
            </div>
          </React.Fragment>
        );
      })}
    </div>
  );
};
