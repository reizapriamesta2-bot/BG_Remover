import React, { useEffect, useState } from 'react';
import { Crop, Download, Link2, Loader2, Unlink2, X } from 'lucide-react';
import {
  exportEditedImage,
  formatBytes,
  pickSavePath,
} from '../../lib/tauri-api';
import { useEditorStore } from '../../store/useEditorStore';
import type { OutputFormat } from '../../types/editor';
import type { EditorCanvasHandle } from '../canvas/EditorCanvas';

interface ExportPanelProps {
  canvasRef: React.RefObject<EditorCanvasHandle | null>;
}

export const ExportPanel: React.FC<ExportPanelProps> = ({ canvasRef }) => {
  const activeJob = useEditorStore((s) => s.activeJob);
  const settings = useEditorStore((s) => s.settings);
  const updateSettings = useEditorStore((s) => s.updateSettings);
  const pushToast = useEditorStore((s) => s.pushToast);

  const [exporting, setExporting] = useState(false);
  const [resizeEnabled, setResizeEnabled] = useState(false);
  const [lockAspect, setLockAspect] = useState(true);
  const [widthInput, setWidthInput] = useState('');
  const [heightInput, setHeightInput] = useState('');

  // Sync resize defaults whenever the active image changes
  useEffect(() => {
    if (!activeJob) {
      setResizeEnabled(false);
      setWidthInput('');
      setHeightInput('');
      return;
    }
    const baseW = settings.crop?.width ?? activeJob.originalWidth;
    const baseH = settings.crop?.height ?? activeJob.originalHeight;
    if (!resizeEnabled) {
      setWidthInput(String(baseW));
      setHeightInput(String(baseH));
    }
  }, [activeJob?.id, settings.crop?.width, settings.crop?.height, resizeEnabled]);

  const handleToggleResize = (enabled: boolean) => {
    setResizeEnabled(enabled);
    if (!enabled || !activeJob) {
      updateSettings({ resize: undefined });
      return;
    }
    const w = Math.max(1, Number(widthInput) || activeJob.originalWidth);
    const h = Math.max(1, Number(heightInput) || activeJob.originalHeight);
    updateSettings({ resize: { width: w, height: h } });
  };

  const handleWidthChange = (raw: string) => {
    setWidthInput(raw);
    const w = Number(raw);
    if (!activeJob || !Number.isFinite(w) || w <= 0) return;
    const baseW = settings.crop?.width ?? activeJob.originalWidth;
    const baseH = settings.crop?.height ?? activeJob.originalHeight;
    const h = lockAspect
      ? Math.max(1, Math.round((w * baseH) / baseW))
      : Math.max(1, Number(heightInput) || baseH);
    if (lockAspect) setHeightInput(String(h));
    if (resizeEnabled) updateSettings({ resize: { width: Math.round(w), height: h } });
  };

  const handleHeightChange = (raw: string) => {
    setHeightInput(raw);
    const h = Number(raw);
    if (!activeJob || !Number.isFinite(h) || h <= 0) return;
    const baseW = settings.crop?.width ?? activeJob.originalWidth;
    const baseH = settings.crop?.height ?? activeJob.originalHeight;
    const w = lockAspect
      ? Math.max(1, Math.round((h * baseW) / baseH))
      : Math.max(1, Number(widthInput) || baseW);
    if (lockAspect) setWidthInput(String(w));
    if (resizeEnabled) updateSettings({ resize: { width: w, height: Math.round(h) } });
  };

  const handleExport = async () => {
    if (!activeJob || !activeJob.maskTempPath) {
      pushToast('warning', 'Remove the background first before exporting.');
      return;
    }

    const stem = activeJob.fileName.replace(/\.[^.]+$/, '');
    const defaultName = `${stem}_nobg.${settings.outputFormat}`;

    try {
      const savePath = await pickSavePath(defaultName, settings.outputFormat);
      if (!savePath) return;

      setExporting(true);
      const maskBytes = await canvasRef.current?.getMaskPngBytes();
      const result = await exportEditedImage({
        source: activeJob.sourcePath,
        maskBytes,
        maskTempPath: activeJob.maskTempPath,
        settings,
        output: savePath,
      });

      pushToast(
        'success',
        `Exported ${result.width}×${result.height}px (${formatBytes(result.fileSizeBytes)})`
      );
    } catch (err) {
      pushToast('error', `Export failed: ${String(err)}`);
    } finally {
      setExporting(false);
    }
  };

  return (
    <div className="space-y-4">
      {/* Edge Feathering */}
      <div className="space-y-1.5">
        <div className="flex items-center justify-between text-xs">
          <span className="font-semibold tracking-wider text-slate-500 uppercase dark:text-slate-400">
            Edge Feathering
          </span>
          <span className="font-mono text-[11px] text-slate-600 dark:text-slate-300">
            {settings.featherRadius.toFixed(1)} px
          </span>
        </div>
        <input
          type="range"
          min={0}
          max={10}
          step={0.5}
          value={settings.featherRadius}
          onChange={(e) => updateSettings({ featherRadius: Number(e.target.value) })}
          className="w-full"
        />
      </div>

      {/* Crop Indicator */}
      {settings.crop && (
        <div className="flex items-center justify-between rounded-xl border border-emerald-500/30 bg-emerald-500/10 px-3 py-2 text-xs">
          <span className="flex items-center gap-1.5 text-emerald-700 dark:text-emerald-300">
            <Crop className="h-3.5 w-3.5" />
            Crop: {settings.crop.width}×{settings.crop.height}px
          </span>
          <button
            type="button"
            onClick={() => updateSettings({ crop: undefined })}
            className="text-emerald-700 hover:text-emerald-900 dark:text-emerald-300 dark:hover:text-white"
            title="Clear crop"
          >
            <X className="h-3.5 w-3.5" />
          </button>
        </div>
      )}

      {/* Resize */}
      <div className="space-y-2">
        <label className="flex items-center justify-between text-xs">
          <span className="font-semibold tracking-wider text-slate-500 uppercase dark:text-slate-400">
            Resize Output
          </span>
          <input
            type="checkbox"
            checked={resizeEnabled}
            onChange={(e) => handleToggleResize(e.target.checked)}
            disabled={!activeJob}
            className="h-3.5 w-3.5 accent-emerald-500"
          />
        </label>

        {resizeEnabled && activeJob && (
          <div className="flex items-center gap-2">
            <input
              type="number"
              min={1}
              value={widthInput}
              onChange={(e) => handleWidthChange(e.target.value)}
              className="w-full rounded-lg border border-slate-300 bg-white px-2.5 py-1.5 font-mono text-xs outline-none focus:border-emerald-500 dark:border-slate-700 dark:bg-slate-950"
              placeholder="Width"
            />
            <button
              type="button"
              onClick={() => setLockAspect(!lockAspect)}
              className="shrink-0 rounded-lg border border-slate-300 p-1.5 text-slate-600 transition hover:border-emerald-500 hover:text-emerald-500 dark:border-slate-700 dark:text-slate-300"
              title={lockAspect ? 'Aspect ratio locked' : 'Aspect ratio unlocked'}
            >
              {lockAspect ? <Link2 className="h-3.5 w-3.5" /> : <Unlink2 className="h-3.5 w-3.5" />}
            </button>
            <input
              type="number"
              min={1}
              value={heightInput}
              onChange={(e) => handleHeightChange(e.target.value)}
              className="w-full rounded-lg border border-slate-300 bg-white px-2.5 py-1.5 font-mono text-xs outline-none focus:border-emerald-500 dark:border-slate-700 dark:bg-slate-950"
              placeholder="Height"
            />
          </div>
        )}
      </div>

      {/* Format & Quality */}
      <div className="space-y-2.5">
        <div className="text-xs font-semibold tracking-wider text-slate-500 uppercase dark:text-slate-400">
          Export Format
        </div>
        <div className="grid grid-cols-3 gap-1.5">
          {(['png', 'webp', 'jpg'] as OutputFormat[]).map((fmt) => (
            <button
              key={fmt}
              type="button"
              onClick={() => updateSettings({ outputFormat: fmt })}
              className={`rounded-lg border py-1.5 text-xs font-semibold uppercase transition ${
                settings.outputFormat === fmt
                  ? 'border-emerald-500 bg-emerald-500/10 text-emerald-700 dark:text-emerald-400'
                  : 'border-slate-200 text-slate-600 hover:border-slate-300 dark:border-slate-800 dark:text-slate-400 dark:hover:border-slate-700'
              }`}
            >
              {fmt}
            </button>
          ))}
        </div>

        {settings.outputFormat !== 'png' && (
          <label className="flex items-center justify-between gap-3 text-xs text-slate-600 dark:text-slate-300">
            <span>Quality</span>
            <input
              type="range"
              min={1}
              max={100}
              value={settings.quality}
              onChange={(e) => updateSettings({ quality: Number(e.target.value) })}
              className="flex-1"
            />
            <span className="w-9 text-right font-mono text-[11px]">{settings.quality}%</span>
          </label>
        )}
      </div>

      {/* Export CTA */}
      <button
        type="button"
        onClick={handleExport}
        disabled={!activeJob?.maskTempPath || exporting}
        className="flex w-full items-center justify-center gap-2 rounded-xl bg-slate-900 px-4 py-2.5 text-sm font-semibold text-white shadow-sm transition hover:bg-slate-800 disabled:cursor-not-allowed disabled:opacity-45 dark:bg-white dark:text-slate-950 dark:hover:bg-slate-200"
      >
        {exporting ? (
          <>
            <Loader2 className="h-4 w-4 animate-spin" />
            Exporting...
          </>
        ) : (
          <>
            <Download className="h-4 w-4" />
            Export {settings.outputFormat.toUpperCase()}
          </>
        )}
      </button>
    </div>
  );
};
