import React, { useCallback, useEffect, useRef, useState } from 'react';
import { MoveHorizontal } from 'lucide-react';

interface BeforeAfterSliderProps {
  /** Position from 0 to 100 (% from left edge of viewport). */
  position: number;
  onChange: (pos: number) => void;
  containerRef: React.RefObject<HTMLDivElement | null>;
}

export const BeforeAfterSlider: React.FC<BeforeAfterSliderProps> = ({
  position,
  onChange,
  containerRef,
}) => {
  const [dragging, setDragging] = useState(false);
  const draggingRef = useRef(false);

  const updateFromClientX = useCallback(
    (clientX: number) => {
      const container = containerRef.current;
      if (!container) return;
      const rect = container.getBoundingClientRect();
      if (rect.width <= 0) return;
      const pct = ((clientX - rect.left) / rect.width) * 100;
      onChange(Math.max(2, Math.min(98, pct)));
    },
    [containerRef, onChange]
  );

  useEffect(() => {
    const onMove = (e: PointerEvent) => {
      if (!draggingRef.current) return;
      updateFromClientX(e.clientX);
    };
    const onUp = () => {
      draggingRef.current = false;
      setDragging(false);
    };

    window.addEventListener('pointermove', onMove);
    window.addEventListener('pointerup', onUp);
    return () => {
      window.removeEventListener('pointermove', onMove);
      window.removeEventListener('pointerup', onUp);
    };
  }, [updateFromClientX]);

  return (
    <div
      className="pointer-events-none absolute inset-0 z-20 select-none"
      aria-label="Before and after comparison slider"
    >
      {/* Pills */}
      <div className="absolute top-3 left-3 rounded-full bg-slate-900/80 px-2.5 py-1 text-[11px] font-medium tracking-wide text-slate-100 uppercase shadow backdrop-blur-sm">
        Before
      </div>
      <div className="absolute top-3 right-3 rounded-full bg-emerald-600/90 px-2.5 py-1 text-[11px] font-medium tracking-wide text-white uppercase shadow backdrop-blur-sm">
        After
      </div>

      {/* Divider line */}
      <div
        className="pointer-events-auto absolute top-0 bottom-0 w-0.5 cursor-ew-resize bg-emerald-400 shadow-[0_0_12px_rgba(16,185,129,0.65)]"
        style={{ left: `${position}%`, transform: 'translateX(-50%)' }}
        onPointerDown={(e) => {
          e.stopPropagation();
          e.preventDefault();
          draggingRef.current = true;
          setDragging(true);
          updateFromClientX(e.clientX);
        }}
      >
        {/* Hit target */}
        <div className="absolute inset-y-0 -left-3 w-6" />

        {/* Handle */}
        <div
          className={`absolute top-1/2 left-1/2 flex h-9 w-9 -translate-x-1/2 -translate-y-1/2 items-center justify-center rounded-full border-2 border-emerald-400 bg-slate-950/95 text-emerald-300 shadow-lg transition-transform ${
            dragging ? 'scale-110' : 'hover:scale-105'
          }`}
        >
          <MoveHorizontal className="h-4 w-4" />
        </div>
      </div>
    </div>
  );
};
