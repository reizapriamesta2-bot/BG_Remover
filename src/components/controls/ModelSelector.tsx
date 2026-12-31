import React from 'react';
import {
  CheckCircle2,
  Cloud,
  Cpu,
  Download,
  FolderOpen,
  HardDrive,
  KeyRound,
  Loader2,
  ShieldCheck,
  Sparkles,
  Upload,
  Wand2,
  X,
  Zap,
} from 'lucide-react';
import {
  checkModelStatus,
  downloadModel,
  formatBytes,
  importLocalModel,
  openModelsFolder,
  saveGeminiConfig,
} from '../../lib/tauri-api';
import { useEditorStore } from '../../store/useEditorStore';
import type { ClassicCvMode, ModelProfile } from '../../types/editor';

interface ModelSelectorProps {
  onRemoveBackground: () => void;
}

const PROFILE_META: Record<
  ModelProfile,
  { title: string; badge: string; subtitle: string; icon: React.ReactNode }
> = {
  classic_cv: {
    title: 'Tanpa AI',
    badge: '0 MB · Instan',
    subtitle: 'Flood Fill / Chroma Key untuk latar polos & green screen.',
    icon: <Wand2 className="h-4 w-4 text-sky-400" />,
  },
  fast: {
    title: 'AI Fast',
    badge: 'u2netp · 4.4 MB',
    subtitle: 'U²-Netp (320×320) · Cepat di CPU untuk foto produk & batch.',
    icon: <Zap className="h-4 w-4 text-amber-400" />,
  },
  high_quality: {
    title: 'AI HD',
    badge: 'RMBG-1.4 · 168 MB',
    subtitle: 'RMBG-1.4 (1024×1024) · Presisi tinggi rambut, kaca & potret.',
    icon: <Sparkles className="h-4 w-4 text-emerald-400" />,
  },
  gemini_api: {
    title: 'Gemini AI',
    badge: 'BYOK · Online',
    subtitle: 'Google AI Studio API Key milik Anda dengan prompt target objek.',
    icon: <Cloud className="h-4 w-4 text-violet-400" />,
  },
};

const GEMINI_QUICK_MODELS = [
  'gemini-3.8-flash',
  'gemini-3.7-flash',
  'gemini-3.6-flash',
  'gemini-3.5-flash',
  'gemini-3.5-flash-lite',
  'gemini-3.5-pro',
];

const COLOR_PRESETS = [
  { label: 'Auto', value: undefined as string | undefined, swatch: 'conic-gradient(#f8fafc, #94a3b8, #f8fafc)', preferChroma: false },
  { label: 'Putih', value: '#FFFFFF', swatch: '#FFFFFF', preferChroma: false },
  { label: 'Pink', value: '#FF00FF', swatch: '#FF00FF', preferChroma: true },
  { label: 'Hijau', value: '#00FF00', swatch: '#00FF00', preferChroma: true },
  { label: 'Biru', value: '#0000FF', swatch: '#0000FF', preferChroma: true },
];

export const ModelSelector: React.FC<ModelSelectorProps> = ({ onRemoveBackground }) => {
  const selectedProfile = useEditorStore((s) => s.selectedProfile);
  const setSelectedProfile = useEditorStore((s) => s.setSelectedProfile);
  const classicCvOptions = useEditorStore((s) => s.classicCvOptions);
  const setClassicCvOptions = useEditorStore((s) => s.setClassicCvOptions);
  const aiConfig = useEditorStore((s) => s.aiConfig);
  const setAiConfig = useEditorStore((s) => s.setAiConfig);
  const geminiPromptOverride = useEditorStore((s) => s.geminiPromptOverride);
  const setGeminiPromptOverride = useEditorStore((s) => s.setGeminiPromptOverride);
  const models = useEditorStore((s) => s.models);
  const activeJob = useEditorStore((s) => s.activeJob);
  const setModelManagerOpen = useEditorStore((s) => s.setModelManagerOpen);
  const setActiveTab = useEditorStore((s) => s.setActiveTab);
  const pushToast = useEditorStore((s) => s.pushToast);

  const handleQuickGeminiModel = async (nextModel: string) => {
    try {
      const updated = await saveGeminiConfig({
        apiKey: null,
        model: nextModel,
        targetPrompt: aiConfig?.geminiTargetPrompt || 'the main foreground subject',
      });
      setAiConfig(updated);
      pushToast('info', `Model Gemini diganti ke ${updated.geminiModel}`);
    } catch (err) {
      pushToast('error', `Gagal mengganti model Gemini: ${String(err)}`);
    }
  };

  const isProfileReady = (profile: ModelProfile) => {
    if (profile === 'classic_cv') return true;
    if (profile === 'gemini_api') return Boolean(aiConfig?.hasGeminiKey);
    const status = models.find((m) => m.profile === profile);
    return Boolean(status?.installed && status?.verified);
  };

  const isReady = isProfileReady(selectedProfile);
  const isProcessing = activeJob?.status === 'processing';

  return (
    <div className="space-y-3">
      <div className="flex items-center justify-between">
        <span className="text-xs font-semibold tracking-wider text-slate-500 uppercase dark:text-slate-400">
          Engine Hapus Latar
        </span>
        <button
          type="button"
          onClick={() => setActiveTab('guide')}
          className="text-[11px] font-medium text-emerald-600 transition hover:text-emerald-500 dark:text-emerald-400"
        >
          Panduan &amp; AI
        </button>
      </div>

      {/* 2x2 Engine Grid */}
      <div className="grid grid-cols-2 gap-2">
        {(['classic_cv', 'fast', 'high_quality', 'gemini_api'] as ModelProfile[]).map(
          (profile) => {
            const ready = isProfileReady(profile);
            const selected = selectedProfile === profile;

            return (
              <button
                key={profile}
                type="button"
                onClick={() => setSelectedProfile(profile)}
                className={`flex flex-col items-start rounded-xl border p-2.5 text-left transition ${
                  selected
                    ? 'border-emerald-500 bg-emerald-500/10 ring-1 ring-emerald-500/40'
                    : 'border-slate-200 bg-slate-50/60 hover:border-slate-300 dark:border-slate-800 dark:bg-slate-900/60 dark:hover:border-slate-700'
                }`}
              >
                <div className="flex w-full items-center justify-between">
                  {PROFILE_META[profile].icon}
                  <span
                    className={`h-2 w-2 rounded-full ${ready ? 'bg-emerald-500' : 'bg-amber-400'}`}
                    title={ready ? 'Siap digunakan' : 'Perlu konfigurasi / unduh'}
                  />
                </div>
                <div className="mt-1.5 text-xs font-semibold text-slate-800 dark:text-slate-100">
                  {PROFILE_META[profile].title}
                </div>
                <div className="text-[10px] text-slate-500 dark:text-slate-400">
                  {PROFILE_META[profile].badge}
                </div>
              </button>
            );
          }
        )}
      </div>

      {/* Mode Tanpa AI (Classic CV) Controls */}
      {selectedProfile === 'classic_cv' && (
        <div className="space-y-2.5 rounded-xl border border-sky-500/25 bg-sky-500/5 p-3 text-xs">
          <div className="grid grid-cols-2 gap-1 rounded-lg bg-slate-200/70 p-0.5 text-[11px] font-medium dark:bg-slate-900/80">
            {(
              [
                { id: 'flood_fill', label: 'Flood Fill' },
                { id: 'chroma_key', label: 'Chroma Key' },
              ] as { id: ClassicCvMode; label: string }[]
            ).map((m) => (
              <button
                key={m.id}
                type="button"
                onClick={() => setClassicCvOptions({ mode: m.id })}
                className={`rounded-md py-1 transition ${
                  classicCvOptions.mode === m.id
                    ? 'bg-white text-slate-900 shadow-sm dark:bg-slate-800 dark:text-sky-400'
                    : 'text-slate-500 hover:text-slate-800 dark:text-slate-400 dark:hover:text-slate-200'
                }`}
              >
                {m.label}
              </button>
            ))}
          </div>

          <div className="space-y-1.5">
            <div className="flex items-center justify-between text-[11px] text-slate-600 dark:text-slate-300">
              <span>Warna Latar</span>
              <span className="font-mono text-[10px] text-slate-500">
                {classicCvOptions.targetColor ?? 'Auto Tepi'}
              </span>
            </div>
            <div className="flex items-center gap-1.5">
              {COLOR_PRESETS.map((preset) => {
                const active =
                  (preset.value === undefined && !classicCvOptions.targetColor) ||
                  classicCvOptions.targetColor?.toUpperCase() === preset.value;
                return (
                  <button
                    key={preset.label}
                    type="button"
                    onClick={() =>
                      setClassicCvOptions({
                        targetColor: preset.value,
                        ...(preset.preferChroma ? { mode: 'chroma_key' } : {}),
                      })
                    }
                    className={`flex h-6 flex-1 items-center justify-center rounded-md border text-[9px] font-semibold transition ${
                      active
                        ? 'border-sky-500 ring-1 ring-sky-500/60'
                        : 'border-slate-300 dark:border-slate-700'
                    }`}
                    style={{ background: preset.swatch }}
                    title={preset.label}
                  >
                    <span className="rounded bg-slate-950/60 px-1 text-white">{preset.label}</span>
                  </button>
                );
              })}
              <input
                type="color"
                value={classicCvOptions.targetColor || '#FFFFFF'}
                onChange={(e) => setClassicCvOptions({ targetColor: e.target.value.toUpperCase() })}
                className="h-6 w-7 shrink-0 cursor-pointer rounded border border-slate-300 bg-transparent p-0 dark:border-slate-700"
                title="Pilih warna kustom"
              />
            </div>
          </div>

          <label className="flex items-center justify-between gap-2 text-[11px] text-slate-600 dark:text-slate-300">
            <span>Tolerance</span>
            <input
              type="range"
              min={0}
              max={100}
              value={classicCvOptions.tolerance}
              onChange={(e) => setClassicCvOptions({ tolerance: Number(e.target.value) })}
              className="flex-1"
            />
            <span className="w-6 text-right font-mono">{classicCvOptions.tolerance}</span>
          </label>

          <label className="flex items-center justify-between gap-2 text-[11px] text-slate-600 dark:text-slate-300">
            <span>Softness</span>
            <input
              type="range"
              min={0}
              max={100}
              value={classicCvOptions.softness}
              onChange={(e) => setClassicCvOptions({ softness: Number(e.target.value) })}
              className="flex-1"
            />
            <span className="w-6 text-right font-mono">{classicCvOptions.softness}</span>
          </label>

          <label className="flex items-center justify-between gap-2 text-[11px] text-slate-600 dark:text-slate-300">
            <span>Kikis Tepi</span>
            <input
              type="range"
              min={0}
              max={3}
              step={1}
              value={classicCvOptions.erodePx}
              onChange={(e) => setClassicCvOptions({ erodePx: Number(e.target.value) })}
              className="flex-1"
            />
            <span className="w-6 text-right font-mono">{classicCvOptions.erodePx}px</span>
          </label>

          <p className="text-[10px] leading-relaxed text-slate-500 dark:text-slate-400">
            {classicCvOptions.mode === 'flood_fill'
              ? 'Menghapus warna latar dari pinggir saja (warna serupa di dalam produk tetap aman).'
              : 'Menghapus semua piksel berwarna target, termasuk lubang di dalam objek.'}
          </p>
        </div>
      )}

      {/* Gemini BYOK Controls */}
      {selectedProfile === 'gemini_api' && (
        <div className="space-y-2 rounded-xl border border-violet-500/25 bg-violet-500/5 p-3 text-xs">
          <div className="flex items-center justify-between text-[11px]">
            <span className="font-medium text-slate-700 dark:text-slate-200">
              {aiConfig?.hasGeminiKey
                ? `Key: ${aiConfig.maskedGeminiKey}`
                : 'API Key belum diatur'}
            </span>
            <button
              type="button"
              onClick={() => setActiveTab('guide')}
              className="text-violet-600 underline hover:text-violet-500 dark:text-violet-400"
            >
              Atur Key
            </button>
          </div>
          <label className="block space-y-1 text-[11px]">
            <span className="text-slate-500 dark:text-slate-400">Model AI Studio</span>
            <select
              value={aiConfig?.geminiModel || 'gemini-3.5-flash-lite'}
              onChange={(e) => void handleQuickGeminiModel(e.target.value)}
              className="w-full rounded-lg border border-slate-300 bg-white px-2 py-1.5 font-mono text-[11px] text-slate-800 outline-none focus:border-violet-500 dark:border-slate-700 dark:bg-slate-950 dark:text-slate-100"
            >
              {Array.from(
                new Set([
                  ...(aiConfig?.geminiModel ? [aiConfig.geminiModel] : []),
                  ...GEMINI_QUICK_MODELS,
                ])
              ).map((m) => (
                <option key={m} value={m}>
                  {m}
                </option>
              ))}
            </select>
          </label>
          <label className="block space-y-1 text-[11px]">
            <span className="text-slate-500 dark:text-slate-400">Target Objek (Opsional)</span>
            <input
              type="text"
              value={geminiPromptOverride}
              onChange={(e) => setGeminiPromptOverride(e.target.value)}
              placeholder={aiConfig?.geminiTargetPrompt || 'the main foreground subject'}
              className="w-full rounded-lg border border-slate-300 bg-white px-2.5 py-1.5 text-xs text-slate-800 outline-none focus:border-violet-500 dark:border-slate-700 dark:bg-slate-950 dark:text-slate-100"
            />
          </label>
        </div>
      )}

      {/* Primary Action Button */}
      {isReady ? (
        <button
          type="button"
          onClick={onRemoveBackground}
          disabled={!activeJob || isProcessing}
          className="flex w-full items-center justify-center gap-2 rounded-xl bg-emerald-600 px-4 py-2.5 text-sm font-semibold text-white shadow-sm transition hover:bg-emerald-500 disabled:cursor-not-allowed disabled:opacity-50"
        >
          {isProcessing ? (
            <>
              <Loader2 className="h-4 w-4 animate-spin" />
              Memproses...
            </>
          ) : (
            <>
              {selectedProfile === 'classic_cv' ? (
                <Wand2 className="h-4 w-4" />
              ) : selectedProfile === 'gemini_api' ? (
                <Cloud className="h-4 w-4" />
              ) : (
                <Sparkles className="h-4 w-4" />
              )}
              {activeJob?.maskTempPath ? 'Proses Ulang Cutout' : 'Hapus Background'}
            </>
          )}
        </button>
      ) : selectedProfile === 'gemini_api' ? (
        <button
          type="button"
          onClick={() => setActiveTab('guide')}
          className="flex w-full items-center justify-center gap-2 rounded-xl bg-violet-600 px-4 py-2.5 text-sm font-semibold text-white shadow-sm transition hover:bg-violet-500"
        >
          <KeyRound className="h-4 w-4" />
          Masukkan API Key Gemini
        </button>
      ) : (
        <button
          type="button"
          onClick={() => setModelManagerOpen(true)}
          className="flex w-full items-center justify-center gap-2 rounded-xl bg-amber-500 px-4 py-2.5 text-sm font-semibold text-white shadow-sm transition hover:bg-amber-400"
        >
          <Download className="h-4 w-4" />
          Unduh Model AI Lokal
        </button>
      )}

      {activeJob?.inferenceMs !== undefined && activeJob.executionProvider && (
        <div className="flex items-center justify-between rounded-lg bg-slate-100 px-2.5 py-1.5 text-[11px] text-slate-600 dark:bg-slate-800/70 dark:text-slate-300">
          <span className="flex items-center gap-1.5 truncate">
            <Cpu className="h-3.5 w-3.5 shrink-0 text-emerald-500" />
            <span className="truncate">{activeJob.executionProvider}</span>
          </span>
          <span className="shrink-0 font-mono font-medium">{activeJob.inferenceMs} ms</span>
        </div>
      )}
    </div>
  );
};

export const ModelManagerModal: React.FC = () => {
  const open = useEditorStore((s) => s.modelManagerOpen);
  const setOpen = useEditorStore((s) => s.setModelManagerOpen);
  const models = useEditorStore((s) => s.models);
  const setModels = useEditorStore((s) => s.setModels);
  const downloadProgress = useEditorStore((s) => s.downloadProgress);
  const setDownloadProgress = useEditorStore((s) => s.setDownloadProgress);
  const pushToast = useEditorStore((s) => s.pushToast);

  if (!open) return null;

  const anyInstalled = models.some((m) => m.installed && m.verified);

  const handleDownload = async (profile: 'fast' | 'high_quality') => {
    try {
      setDownloadProgress(profile, {
        profile,
        downloadedBytes: 0,
        totalBytes: 0,
        percent: 0,
        stage: 'downloading',
      });
      await downloadModel(profile);
      const updated = await checkModelStatus();
      setModels(updated);
      setDownloadProgress(profile, null);
      pushToast('success', 'Model berhasil diunduh dan lolos verifikasi SHA-256!');
    } catch (err) {
      setDownloadProgress(profile, null);
      pushToast('error', `Gagal mengunduh model: ${String(err)}`);
    }
  };

  const handleImport = async (profile: 'fast' | 'high_quality') => {
    try {
      const imported = await importLocalModel(profile);
      if (!imported) return;
      const updated = await checkModelStatus();
      setModels(updated);
      pushToast('success', `${imported.filename} berhasil di-import dan diverifikasi!`);
    } catch (err) {
      pushToast('error', `Import gagal: ${String(err)}`);
    }
  };

  const handleOpenFolder = async () => {
    try {
      await openModelsFolder();
    } catch (err) {
      pushToast('error', `Gagal membuka folder model: ${String(err)}`);
    }
  };

  return (
    <div className="fixed inset-0 z-50 flex items-center justify-center bg-slate-950/70 p-4 backdrop-blur-sm">
      <div className="w-full max-w-xl rounded-2xl border border-slate-200 bg-white shadow-2xl dark:border-slate-800 dark:bg-slate-900">
        {/* Header */}
        <div className="flex items-start justify-between border-b border-slate-200 px-6 py-4 dark:border-slate-800">
          <div>
            <h2 className="text-lg font-semibold text-slate-900 dark:text-white">
              AI Model Manager (ONNX Lokal)
            </h2>
            <p className="mt-0.5 text-xs text-slate-500 dark:text-slate-400">
              {anyInstalled
                ? 'Kelola model AI lokal yang tersimpan di app_data_dir/models/.'
                : 'Opsional: Unduh model AI agar foto kompleks dapat diproses 100% offline. Tanpa model pun Anda tetap bisa memakai Mode Tanpa AI.'}
            </p>
          </div>
          <button
            type="button"
            onClick={() => setOpen(false)}
            className="rounded-lg p-1.5 text-slate-400 transition hover:bg-slate-100 hover:text-slate-700 dark:hover:bg-slate-800 dark:hover:text-slate-200"
          >
            <X className="h-4 w-4" />
          </button>
        </div>

        {/* Model cards */}
        <div className="space-y-4 p-6">
          {models.map((model) => {
            if (model.profile !== 'fast' && model.profile !== 'high_quality') return null;
            const profile = model.profile;
            const progress = downloadProgress[profile];
            const isDownloading = Boolean(progress);
            const verified = model.installed && model.verified;

            return (
              <div
                key={profile}
                className="rounded-xl border border-slate-200 bg-slate-50/70 p-4 dark:border-slate-800 dark:bg-slate-950/60"
              >
                <div className="flex flex-wrap items-start justify-between gap-3">
                  <div className="flex items-start gap-3">
                    <div className="mt-0.5 flex h-9 w-9 shrink-0 items-center justify-center rounded-xl bg-white shadow-sm dark:bg-slate-800">
                      {PROFILE_META[profile].icon}
                    </div>
                    <div>
                      <div className="flex flex-wrap items-center gap-2">
                        <span className="text-sm font-semibold text-slate-900 dark:text-slate-100">
                          {model.name}
                        </span>
                        {verified && (
                          <span className="inline-flex items-center gap-1 rounded-full bg-emerald-500/15 px-2 py-0.5 text-[10px] font-medium text-emerald-600 dark:text-emerald-400">
                            <ShieldCheck className="h-3 w-3" />
                            SHA-256 Verified
                          </span>
                        )}
                      </div>
                      <p className="mt-1 text-xs text-slate-500 dark:text-slate-400">
                        {PROFILE_META[profile].subtitle}
                      </p>
                      <div className="mt-2 flex items-center gap-2 text-[11px] text-slate-500 dark:text-slate-400">
                        <HardDrive className="h-3.5 w-3.5" />
                        <span>{formatBytes(model.expectedSizeBytes)}</span>
                        <span>·</span>
                        <span className="font-mono text-[10px]">{model.filename}</span>
                      </div>
                    </div>
                  </div>

                  <div className="flex shrink-0 flex-col gap-1.5 sm:flex-row">
                    <button
                      type="button"
                      disabled={isDownloading}
                      onClick={() => handleImport(profile)}
                      className="inline-flex items-center justify-center gap-1.5 rounded-xl border border-slate-300 bg-white px-3 py-2 text-xs font-medium text-slate-700 transition hover:bg-slate-100 disabled:opacity-50 dark:border-slate-700 dark:bg-slate-800 dark:text-slate-200 dark:hover:bg-slate-700"
                      title="Import file .onnx secara manual dari komputer (offline)"
                    >
                      <Upload className="h-3.5 w-3.5" />
                      Import .onnx
                    </button>
                    <button
                      type="button"
                      disabled={isDownloading}
                      onClick={() => handleDownload(profile)}
                      className={`inline-flex items-center justify-center gap-1.5 rounded-xl px-3.5 py-2 text-xs font-semibold transition ${
                        verified
                          ? 'border border-slate-300 bg-white text-slate-700 hover:bg-slate-100 dark:border-slate-700 dark:bg-slate-800 dark:text-slate-200 dark:hover:bg-slate-700'
                          : 'bg-emerald-600 text-white hover:bg-emerald-500'
                      } disabled:cursor-not-allowed disabled:opacity-60`}
                    >
                      {isDownloading ? (
                        <>
                          <Loader2 className="h-3.5 w-3.5 animate-spin" />
                          {progress?.stage === 'verifying' ? 'Verifikasi...' : 'Mengunduh...'}
                        </>
                      ) : verified ? (
                        <>
                          <CheckCircle2 className="h-3.5 w-3.5 text-emerald-500" />
                          Unduh Ulang
                        </>
                      ) : (
                        <>
                          <Download className="h-3.5 w-3.5" />
                          Unduh
                        </>
                      )}
                    </button>
                  </div>
                </div>

                {/* Progress bar */}
                {progress && (
                  <div className="mt-3 space-y-1.5">
                    <div className="flex items-center justify-between text-[11px] text-slate-500 dark:text-slate-400">
                      <span>
                        {progress.stage === 'verifying'
                          ? 'Memverifikasi checksum SHA-256...'
                          : `Mengunduh ${formatBytes(progress.downloadedBytes)} / ${formatBytes(progress.totalBytes || model.expectedSizeBytes)}`}
                      </span>
                      <span className="font-mono font-medium">
                        {Math.round(progress.percent)}%
                      </span>
                    </div>
                    <div className="h-2 w-full overflow-hidden rounded-full bg-slate-200 dark:bg-slate-800">
                      <div
                        className="h-full rounded-full bg-emerald-500 transition-all duration-150"
                        style={{ width: `${Math.min(100, progress.percent)}%` }}
                      />
                    </div>
                  </div>
                )}
              </div>
            );
          })}
        </div>

        {/* Footer */}
        <div className="flex flex-wrap items-center justify-between gap-2 border-t border-slate-200 px-6 py-3.5 text-[11px] text-slate-500 dark:border-slate-800 dark:text-slate-400">
          <button
            type="button"
            onClick={handleOpenFolder}
            className="inline-flex items-center gap-1.5 font-medium text-emerald-600 hover:text-emerald-500 dark:text-emerald-400"
          >
            <FolderOpen className="h-3.5 w-3.5" />
            Buka Folder Model
          </button>
          <button
            type="button"
            onClick={() => setOpen(false)}
            className="rounded-lg bg-slate-200 px-3.5 py-1.5 font-medium text-slate-800 transition hover:bg-slate-300 dark:bg-slate-800 dark:text-slate-200 dark:hover:bg-slate-700"
          >
            Tutup
          </button>
        </div>
      </div>
    </div>
  );
};
