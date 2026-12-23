import React from 'react';
import { Image as ImageIcon, Trash2 } from 'lucide-react';
import { pickBackgroundImage, toAssetUrl } from '../../lib/tauri-api';
import { useEditorStore } from '../../store/useEditorStore';
import type { BackgroundType } from '../../types/editor';

const SOLID_SWATCHES = [
  '#FFFFFF',
  '#000000',
  '#F1F5F9',
  '#0F172A',
  '#EF4444',
  '#10B981',
  '#3B82F6',
  '#F59E0B',
];

const GRADIENT_PRESETS = [
  { start: '#6366F1', end: '#EC4899', angle: 135 },
  { start: '#0EA5E9', end: '#10B981', angle: 135 },
  { start: '#F59E0B', end: '#EF4444', angle: 120 },
  { start: '#0F172A', end: '#334155', angle: 180 },
];

export const BgPicker: React.FC = () => {
  const settings = useEditorStore((s) => s.settings);
  const updateSettings = useEditorStore((s) => s.updateSettings);
  const pushToast = useEditorStore((s) => s.pushToast);

  const handlePickBgImage = async () => {
    try {
      const selected = await pickBackgroundImage();
      if (selected) {
        updateSettings({
          backgroundType: 'image',
          backgroundImagePath: selected,
        });
      }
    } catch (err) {
      pushToast('error', `Failed to select background image: ${String(err)}`);
    }
  };

  return (
    <div className="space-y-3">
      <div className="text-xs font-semibold tracking-wider text-slate-500 uppercase dark:text-slate-400">
        Background
      </div>

      {/* Mode tabs */}
      <div className="grid grid-cols-4 gap-1 rounded-xl bg-slate-100 p-1 text-[11px] font-medium dark:bg-slate-800/80">
        {(
          [
            { id: 'transparent', label: 'None' },
            { id: 'solid', label: 'Solid' },
            { id: 'gradient', label: 'Grad' },
            { id: 'image', label: 'Image' },
          ] as { id: BackgroundType; label: string }[]
        ).map((tab) => (
          <button
            key={tab.id}
            type="button"
            onClick={() => updateSettings({ backgroundType: tab.id })}
            className={`rounded-lg py-1.5 transition ${
              settings.backgroundType === tab.id
                ? 'bg-white text-slate-900 shadow-sm dark:bg-slate-950 dark:text-emerald-400'
                : 'text-slate-500 hover:text-slate-800 dark:text-slate-400 dark:hover:text-slate-200'
            }`}
          >
            {tab.label}
          </button>
        ))}
      </div>

      {/* Mode options */}
      {settings.backgroundType === 'transparent' && (
        <p className="text-[11px] text-slate-500 dark:text-slate-400">
          Transparent alpha background. Automatically flattened to white if exported as JPG.
        </p>
      )}

      {settings.backgroundType === 'solid' && (
        <div className="space-y-2.5">
          <div className="grid grid-cols-8 gap-1.5">
            {SOLID_SWATCHES.map((hex) => (
              <button
                key={hex}
                type="button"
                onClick={() => updateSettings({ backgroundColor: hex })}
                className={`h-6 w-full rounded-md border transition ${
                  settings.backgroundColor?.toUpperCase() === hex
                    ? 'scale-110 border-emerald-500 ring-2 ring-emerald-500/40'
                    : 'border-slate-300 dark:border-slate-700'
                }`}
                style={{ backgroundColor: hex }}
                title={hex}
              />
            ))}
          </div>
          <div className="flex items-center gap-2">
            <input
              type="color"
              value={settings.backgroundColor || '#FFFFFF'}
              onChange={(e) => updateSettings({ backgroundColor: e.target.value.toUpperCase() })}
              className="h-8 w-10 cursor-pointer rounded border border-slate-300 bg-transparent p-0.5 dark:border-slate-700"
            />
            <input
              type="text"
              value={settings.backgroundColor || '#FFFFFF'}
              onChange={(e) => updateSettings({ backgroundColor: e.target.value })}
              className="flex-1 rounded-lg border border-slate-300 bg-white px-2.5 py-1.5 font-mono text-xs text-slate-800 outline-none focus:border-emerald-500 dark:border-slate-700 dark:bg-slate-950 dark:text-slate-200"
              placeholder="#FFFFFF"
            />
          </div>
        </div>
      )}

      {settings.backgroundType === 'gradient' && (
        <div className="space-y-2.5">
          <div className="grid grid-cols-4 gap-2">
            {GRADIENT_PRESETS.map((preset, idx) => (
              <button
                key={idx}
                type="button"
                onClick={() =>
                  updateSettings({
                    gradientStart: preset.start,
                    gradientEnd: preset.end,
                    gradientAngle: preset.angle,
                  })
                }
                className="h-7 rounded-lg border border-slate-300 transition hover:scale-105 dark:border-slate-700"
                style={{
                  background: `linear-gradient(${preset.angle}deg, ${preset.start}, ${preset.end})`,
                }}
                title={`${preset.start} → ${preset.end}`}
              />
            ))}
          </div>
          <div className="grid grid-cols-2 gap-2">
            <label className="flex items-center gap-2 rounded-lg border border-slate-200 p-1.5 text-[11px] dark:border-slate-800">
              <input
                type="color"
                value={settings.gradientStart || '#6366F1'}
                onChange={(e) => updateSettings({ gradientStart: e.target.value })}
                className="h-6 w-6 cursor-pointer rounded border-0 bg-transparent"
              />
              <span className="font-mono text-slate-600 dark:text-slate-300">Start</span>
            </label>
            <label className="flex items-center gap-2 rounded-lg border border-slate-200 p-1.5 text-[11px] dark:border-slate-800">
              <input
                type="color"
                value={settings.gradientEnd || '#EC4899'}
                onChange={(e) => updateSettings({ gradientEnd: e.target.value })}
                className="h-6 w-6 cursor-pointer rounded border-0 bg-transparent"
              />
              <span className="font-mono text-slate-600 dark:text-slate-300">End</span>
            </label>
          </div>
          <label className="flex items-center justify-between gap-3 text-[11px] text-slate-600 dark:text-slate-300">
            <span>Angle</span>
            <input
              type="range"
              min={0}
              max={360}
              value={settings.gradientAngle ?? 135}
              onChange={(e) => updateSettings({ gradientAngle: Number(e.target.value) })}
              className="flex-1"
            />
            <span className="w-9 text-right font-mono">{settings.gradientAngle ?? 135}°</span>
          </label>
        </div>
      )}

      {settings.backgroundType === 'image' && (
        <div className="space-y-2">
          {settings.backgroundImagePath ? (
            <div className="relative overflow-hidden rounded-xl border border-slate-300 dark:border-slate-700">
              <img
                src={toAssetUrl(settings.backgroundImagePath)}
                alt="Custom background preview"
                className="h-24 w-full object-cover"
              />
              <div className="absolute inset-x-0 bottom-0 flex items-center justify-between bg-slate-950/70 px-2.5 py-1.5 backdrop-blur-sm">
                <button
                  type="button"
                  onClick={handlePickBgImage}
                  className="text-[11px] font-medium text-emerald-400 hover:text-emerald-300"
                >
                  Change
                </button>
                <button
                  type="button"
                  onClick={() => updateSettings({ backgroundImagePath: undefined })}
                  className="text-rose-400 hover:text-rose-300"
                  title="Remove custom background"
                >
                  <Trash2 className="h-3.5 w-3.5" />
                </button>
              </div>
            </div>
          ) : (
            <button
              type="button"
              onClick={handlePickBgImage}
              className="flex w-full items-center justify-center gap-2 rounded-xl border border-dashed border-slate-300 bg-slate-50 py-4 text-xs font-medium text-slate-600 transition hover:border-emerald-500 hover:text-emerald-600 dark:border-slate-700 dark:bg-slate-900/50 dark:text-slate-300 dark:hover:border-emerald-500 dark:hover:text-emerald-400"
            >
              <ImageIcon className="h-4 w-4" />
              Choose Background Image
            </button>
          )}
        </div>
      )}
    </div>
  );
};
