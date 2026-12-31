import React from 'react';
import {
  Eraser,
  Eye,
  Paintbrush,
  Redo2,
  RotateCcw,
  Undo2,
  Wand2,
  X,
} from 'lucide-react';
import { useEditorStore } from '../../store/useEditorStore';

interface BrushToolProps {
  hasMask: boolean;
  onApplyCropPreset: (ratio: number | null) => void;
}

export const BrushTool: React.FC<BrushToolProps> = ({ hasMask, onApplyCropPreset }) => {
  const activeTool = useEditorStore((s) => s.activeTool);
  const setActiveTool = useEditorStore((s) => s.setActiveTool);
  const brushSize = useEditorStore((s) => s.brushSize);
  const setBrushSize = useEditorStore((s) => s.setBrushSize);
  const brushHardness = useEditorStore((s) => s.brushHardness);
  const setBrushHardness = useEditorStore((s) => s.setBrushHardness);
  const wandTolerance = useEditorStore((s) => s.wandTolerance);
  const setWandTolerance = useEditorStore((s) => s.setWandTolerance);
  const wandContiguous = useEditorStore((s) => s.wandContiguous);
  const setWandContiguous = useEditorStore((s) => s.setWandContiguous);
  const wandTrimPx = useEditorStore((s) => s.wandTrimPx);
  const setWandTrimPx = useEditorStore((s) => s.setWandTrimPx);
  const showMaskOverlay = useEditorStore((s) => s.showMaskOverlay);
  const setShowMaskOverlay = useEditorStore((s) => s.setShowMaskOverlay);
  const maskHistory = useEditorStore((s) => s.maskHistory);
  const historyIndex = useEditorStore((s) => s.historyIndex);
  const undoMask = useEditorStore((s) => s.undoMask);
  const redoMask = useEditorStore((s) => s.redoMask);
  const requestMaskReset = useEditorStore((s) => s.requestMaskReset);
  const updateSettings = useEditorStore((s) => s.updateSettings);
  const settings = useEditorStore((s) => s.settings);

  const isBrushMode = activeTool === 'erase' || activeTool === 'restore';
  const canUndo = historyIndex > 0;
  const canRedo = historyIndex >= 0 && historyIndex < maskHistory.length - 1;

  if (activeTool === 'crop') {
    return (
      <div className="absolute bottom-4 left-1/2 z-30 flex -translate-x-1/2 items-center gap-2 rounded-2xl border border-slate-300/80 bg-white/95 px-3.5 py-2 text-xs shadow-xl backdrop-blur dark:border-slate-700/80 dark:bg-slate-900/95">
        <span className="font-medium text-slate-600 dark:text-slate-300">Crop Ratio:</span>
        {[
          { label: 'Free', ratio: null },
          { label: '1:1', ratio: 1 },
          { label: '4:3', ratio: 4 / 3 },
          { label: '16:9', ratio: 16 / 9 },
          { label: '4:5', ratio: 4 / 5 },
        ].map((preset) => (
          <button
            key={preset.label}
            type="button"
            onClick={() => onApplyCropPreset(preset.ratio)}
            className="rounded-lg border border-slate-200 px-2.5 py-1 font-medium text-slate-700 transition hover:border-emerald-500 hover:text-emerald-600 dark:border-slate-700 dark:text-slate-200 dark:hover:border-emerald-500 dark:hover:text-emerald-400"
          >
            {preset.label}
          </button>
        ))}

        {settings.crop && (
          <>
            <div className="mx-1 h-4 w-px bg-slate-300 dark:bg-slate-700" />
            <span className="font-mono text-[11px] text-emerald-600 dark:text-emerald-400">
              {settings.crop.width}×{settings.crop.height}px
            </span>
            <button
              type="button"
              onClick={() => updateSettings({ crop: undefined })}
              className="flex items-center gap-1 rounded-lg px-2 py-1 text-rose-500 transition hover:bg-rose-500/10"
              title="Clear crop"
            >
              <X className="h-3.5 w-3.5" />
              Reset
            </button>
          </>
        )}
      </div>
    );
  }

  if (hasMask && activeTool === 'wand') {
    return (
      <div className="absolute bottom-4 left-1/2 z-30 flex -translate-x-1/2 flex-wrap items-center gap-3 rounded-2xl border border-sky-400/50 bg-white/95 px-4 py-2 text-xs shadow-xl backdrop-blur dark:border-sky-500/40 dark:bg-slate-900/95">
        <span className="flex items-center gap-1.5 font-semibold text-sky-600 dark:text-sky-400">
          <Wand2 className="h-3.5 w-3.5" />
          Magic Wand
        </span>

        <div className="flex items-center rounded-lg bg-slate-100 p-0.5 dark:bg-slate-800">
          <button
            type="button"
            onClick={() => setWandContiguous(true)}
            className={`rounded-md px-2.5 py-1 font-medium transition ${
              wandContiguous
                ? 'bg-sky-600 text-white shadow-sm'
                : 'text-slate-600 hover:text-slate-900 dark:text-slate-300 dark:hover:text-white'
            }`}
            title="Hapus hanya 1 area/lubang warna yang diklik"
          >
            1 Area
          </button>
          <button
            type="button"
            onClick={() => setWandContiguous(false)}
            className={`rounded-md px-2.5 py-1 font-medium transition ${
              !wandContiguous
                ? 'bg-sky-600 text-white shadow-sm'
                : 'text-slate-600 hover:text-slate-900 dark:text-slate-300 dark:hover:text-white'
            }`}
            title="Hapus seluruh warna serupa di seluruh gambar dalam 1 klik"
          >
            Semua Warna Sama
          </button>
        </div>

        <label className="flex items-center gap-2 text-slate-600 dark:text-slate-300">
          <span className="font-medium">Tolerance</span>
          <input
            type="range"
            min={1}
            max={80}
            value={wandTolerance}
            onChange={(e) => setWandTolerance(Number(e.target.value))}
            className="w-20"
          />
          <span className="w-6 text-right font-mono text-[11px]">{wandTolerance}</span>
        </label>

        <label className="flex items-center gap-2 text-slate-600 dark:text-slate-300">
          <span className="font-medium">Kikis</span>
          <input
            type="range"
            min={0}
            max={2}
            step={1}
            value={wandTrimPx}
            onChange={(e) => setWandTrimPx(Number(e.target.value))}
            className="w-12"
          />
          <span className="w-7 text-right font-mono text-[11px]">{wandTrimPx}px</span>
        </label>

        <div className="h-5 w-px bg-slate-200 dark:bg-slate-700" />

        <div className="flex items-center gap-1">
          <button
            type="button"
            onClick={undoMask}
            disabled={!canUndo}
            className="rounded-lg p-1.5 text-slate-600 transition hover:bg-slate-100 disabled:opacity-35 dark:text-slate-300 dark:hover:bg-slate-800"
            title="Undo (Ctrl+Z)"
          >
            <Undo2 className="h-3.5 w-3.5" />
          </button>
          <button
            type="button"
            onClick={redoMask}
            disabled={!canRedo}
            className="rounded-lg p-1.5 text-slate-600 transition hover:bg-slate-100 disabled:opacity-35 dark:text-slate-300 dark:hover:bg-slate-800"
            title="Redo (Ctrl+Y)"
          >
            <Redo2 className="h-3.5 w-3.5" />
          </button>
          <button
            type="button"
            onClick={requestMaskReset}
            className="rounded-lg p-1.5 text-slate-600 transition hover:bg-slate-100 dark:text-slate-300 dark:hover:bg-slate-800"
            title="Reset mask"
          >
            <RotateCcw className="h-3.5 w-3.5" />
          </button>
        </div>
      </div>
    );
  }

  if (!hasMask || !isBrushMode) {
    return null;
  }

  return (
    <div className="absolute bottom-4 left-1/2 z-30 flex -translate-x-1/2 flex-wrap items-center gap-3 rounded-2xl border border-slate-300/80 bg-white/95 px-4 py-2 text-xs shadow-xl backdrop-blur dark:border-slate-700/80 dark:bg-slate-900/95">
      {/* Erase / Restore toggle */}
      <div className="flex items-center rounded-lg bg-slate-100 p-0.5 dark:bg-slate-800">
        <button
          type="button"
          onClick={() => setActiveTool('erase')}
          className={`flex items-center gap-1.5 rounded-md px-2.5 py-1 font-medium transition ${
            activeTool === 'erase'
              ? 'bg-rose-500 text-white shadow-sm'
              : 'text-slate-600 hover:text-slate-900 dark:text-slate-300 dark:hover:text-white'
          }`}
        >
          <Eraser className="h-3.5 w-3.5" />
          Erase
        </button>
        <button
          type="button"
          onClick={() => setActiveTool('restore')}
          className={`flex items-center gap-1.5 rounded-md px-2.5 py-1 font-medium transition ${
            activeTool === 'restore'
              ? 'bg-emerald-500 text-white shadow-sm'
              : 'text-slate-600 hover:text-slate-900 dark:text-slate-300 dark:hover:text-white'
          }`}
        >
          <Paintbrush className="h-3.5 w-3.5" />
          Restore
        </button>
      </div>

      <div className="h-5 w-px bg-slate-200 dark:bg-slate-700" />

      {/* Brush Size */}
      <label className="flex items-center gap-2 text-slate-600 dark:text-slate-300">
        <span className="font-medium">Size</span>
        <input
          type="range"
          min={4}
          max={150}
          value={brushSize}
          onChange={(e) => setBrushSize(Number(e.target.value))}
          className="w-20"
        />
        <span className="w-8 text-right font-mono text-[11px]">{brushSize}px</span>
      </label>

      {/* Hardness */}
      <label className="flex items-center gap-2 text-slate-600 dark:text-slate-300">
        <span className="font-medium">Hard</span>
        <input
          type="range"
          min={0}
          max={100}
          value={brushHardness}
          onChange={(e) => setBrushHardness(Number(e.target.value))}
          className="w-16"
        />
        <span className="w-8 text-right font-mono text-[11px]">{brushHardness}%</span>
      </label>

      <div className="h-5 w-px bg-slate-200 dark:bg-slate-700" />

      {/* Overlay toggle */}
      <button
        type="button"
        onClick={() => setShowMaskOverlay(!showMaskOverlay)}
        className={`flex items-center gap-1 rounded-lg px-2 py-1 font-medium transition ${
          showMaskOverlay
            ? 'bg-rose-500/15 text-rose-600 dark:text-rose-400'
            : 'text-slate-600 hover:bg-slate-100 dark:text-slate-300 dark:hover:bg-slate-800'
        }`}
        title="Toggle red mask overlay"
      >
        <Eye className="h-3.5 w-3.5" />
        Mask
      </button>

      {/* Undo / Redo / Reset */}
      <div className="flex items-center gap-1">
        <button
          type="button"
          onClick={undoMask}
          disabled={!canUndo}
          className="rounded-lg p-1.5 text-slate-600 transition hover:bg-slate-100 disabled:opacity-35 dark:text-slate-300 dark:hover:bg-slate-800"
          title="Undo (Ctrl+Z)"
        >
          <Undo2 className="h-3.5 w-3.5" />
        </button>
        <button
          type="button"
          onClick={redoMask}
          disabled={!canRedo}
          className="rounded-lg p-1.5 text-slate-600 transition hover:bg-slate-100 disabled:opacity-35 dark:text-slate-300 dark:hover:bg-slate-800"
          title="Redo (Ctrl+Y)"
        >
          <Redo2 className="h-3.5 w-3.5" />
        </button>
        <button
          type="button"
          onClick={requestMaskReset}
          className="rounded-lg p-1.5 text-slate-600 transition hover:bg-slate-100 dark:text-slate-300 dark:hover:bg-slate-800"
          title="Reset to AI mask"
        >
          <RotateCcw className="h-3.5 w-3.5" />
        </button>
      </div>
    </div>
  );
};
