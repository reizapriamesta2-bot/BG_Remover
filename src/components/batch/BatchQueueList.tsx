import React from 'react';
import {
  FilePlus2,
  FolderOutput,
  FolderPlus,
  Layers,
  Play,
  Trash2,
  X,
} from 'lucide-react';
import {
  formatBytes,
  openFolderImages,
  openImages,
  pickOutputDir,
  runBatchRemoveBg,
} from '../../lib/tauri-api';
import { useEditorStore } from '../../store/useEditorStore';
import type { ClassicCvMode, ModelProfile } from '../../types/editor';
import { BgPicker } from '../controls/BgPicker';

const BATCH_PROFILES: { id: ModelProfile; label: string }[] = [
  { id: 'classic_cv', label: 'Tanpa AI' },
  { id: 'fast', label: 'AI Fast' },
  { id: 'high_quality', label: 'AI HD' },
  { id: 'gemini_api', label: 'Gemini AI' },
];

export const BatchQueueList: React.FC = () => {
  const batchItems = useEditorStore((s) => s.batchItems);
  const batchOutputDir = useEditorStore((s) => s.batchOutputDir);
  const batchRunning = useEditorStore((s) => s.batchRunning);
  const selectedProfile = useEditorStore((s) => s.selectedProfile);
  const setSelectedProfile = useEditorStore((s) => s.setSelectedProfile);
  const classicCvOptions = useEditorStore((s) => s.classicCvOptions);
  const setClassicCvOptions = useEditorStore((s) => s.setClassicCvOptions);
  const aiConfig = useEditorStore((s) => s.aiConfig);
  const geminiPromptOverride = useEditorStore((s) => s.geminiPromptOverride);
  const setGeminiPromptOverride = useEditorStore((s) => s.setGeminiPromptOverride);
  const models = useEditorStore((s) => s.models);
  const settings = useEditorStore((s) => s.settings);
  const updateSettings = useEditorStore((s) => s.updateSettings);

  const addBatchItems = useEditorStore((s) => s.addBatchItems);
  const removeBatchItem = useEditorStore((s) => s.removeBatchItem);
  const clearBatchItems = useEditorStore((s) => s.clearBatchItems);
  const setBatchOutputDir = useEditorStore((s) => s.setBatchOutputDir);
  const setBatchRunning = useEditorStore((s) => s.setBatchRunning);
  const setBatchProgress = useEditorStore((s) => s.setBatchProgress);
  const setBatchSummary = useEditorStore((s) => s.setBatchSummary);
  const setBatchModalOpen = useEditorStore((s) => s.setBatchModalOpen);
  const setModelManagerOpen = useEditorStore((s) => s.setModelManagerOpen);
  const setActiveTab = useEditorStore((s) => s.setActiveTab);
  const pushToast = useEditorStore((s) => s.pushToast);

  const isProfileReady = (profile: ModelProfile) => {
    if (profile === 'classic_cv') return true;
    if (profile === 'gemini_api') return Boolean(aiConfig?.hasGeminiKey);
    return Boolean(models.find((m) => m.profile === profile && m.installed && m.verified));
  };

  const modelReady = isProfileReady(selectedProfile);

  const handleAddFiles = async () => {
    try {
      const files = await openImages(true);
      if (files.length > 0) {
        addBatchItems(files);
        pushToast('info', `Added ${files.length} image(s) to batch queue.`);
      }
    } catch (err) {
      pushToast('error', `Failed to open files: ${String(err)}`);
    }
  };

  const handleAddFolder = async () => {
    try {
      const files = await openFolderImages();
      if (files.length > 0) {
        addBatchItems(files);
        pushToast('info', `Added ${files.length} image(s) from folder.`);
      } else {
        pushToast('warning', 'No supported images (PNG/JPG/WebP) found in that folder.');
      }
    } catch (err) {
      pushToast('error', `Failed to scan folder: ${String(err)}`);
    }
  };

  const handlePickOutput = async () => {
    try {
      const dir = await pickOutputDir();
      if (dir) setBatchOutputDir(dir);
    } catch (err) {
      pushToast('error', `Failed to pick output directory: ${String(err)}`);
    }
  };

  const handleStartBatch = async () => {
    if (!modelReady) {
      if (selectedProfile === 'gemini_api') {
        setActiveTab('guide');
        pushToast('warning', 'Masukkan API Key Gemini terlebih dahulu di tab Panduan & AI.');
      } else {
        setModelManagerOpen(true);
        pushToast('warning', 'Unduh model AI yang dipilih terlebih dahulu.');
      }
      return;
    }
    if (batchItems.length === 0) {
      pushToast('warning', 'Tambahkan minimal satu gambar ke antrean batch.');
      return;
    }
    if (!batchOutputDir) {
      pushToast('warning', 'Pilih folder tujuan output terlebih dahulu.');
      return;
    }

    setBatchSummary(null);
    setBatchProgress({
      completed: 0,
      total: batchItems.length,
      currentFile: batchItems[0].fileName,
      failedFiles: [],
    });
    setBatchRunning(true);
    setBatchModalOpen(true);

    try {
      const summary = await runBatchRemoveBg(
        batchItems.map((i) => i.sourcePath),
        batchOutputDir,
        selectedProfile,
        settings,
        selectedProfile === 'classic_cv' ? classicCvOptions : undefined,
        selectedProfile === 'gemini_api' ? geminiPromptOverride : undefined
      );
      setBatchSummary(summary);
      if (summary.cancelled) {
        pushToast('warning', `Batch dibatalkan (${summary.succeeded}/${summary.total} tersimpan).`);
      } else if (summary.failed > 0) {
        pushToast('warning', `Batch selesai dengan ${summary.failed} error.`);
      } else {
        pushToast('success', `Batch selesai! ${summary.succeeded} gambar berhasil disimpan.`);
      }
    } catch (err) {
      pushToast('error', `Batch gagal: ${String(err)}`);
      setBatchModalOpen(false);
    } finally {
      setBatchRunning(false);
    }
  };

  return (
    <div className="flex h-full flex-1 overflow-hidden">
      {/* Main Queue Table */}
      <div className="flex flex-1 flex-col overflow-hidden p-6">
        <div className="mb-4 flex flex-wrap items-center justify-between gap-3">
          <div>
            <h1 className="flex items-center gap-2 text-lg font-semibold text-slate-900 dark:text-white">
              <Layers className="h-5 w-5 text-emerald-500" />
              Batch Background Removal
            </h1>
            <p className="text-xs text-slate-500 dark:text-slate-400">
              Proses puluhan hingga ratusan foto sekaligus dengan Mode Tanpa AI, ONNX Lokal, atau
              Gemini API Key Anda.
            </p>
          </div>
          <div className="flex items-center gap-2">
            <button
              type="button"
              onClick={handleAddFiles}
              className="inline-flex items-center gap-1.5 rounded-xl border border-slate-300 bg-white px-3.5 py-2 text-xs font-medium text-slate-700 transition hover:border-emerald-500 hover:text-emerald-600 dark:border-slate-700 dark:bg-slate-900 dark:text-slate-200 dark:hover:border-emerald-500 dark:hover:text-emerald-400"
            >
              <FilePlus2 className="h-4 w-4" />
              Add Files
            </button>
            <button
              type="button"
              onClick={handleAddFolder}
              className="inline-flex items-center gap-1.5 rounded-xl border border-slate-300 bg-white px-3.5 py-2 text-xs font-medium text-slate-700 transition hover:border-emerald-500 hover:text-emerald-600 dark:border-slate-700 dark:bg-slate-900 dark:text-slate-200 dark:hover:border-emerald-500 dark:hover:text-emerald-400"
            >
              <FolderPlus className="h-4 w-4" />
              Add Folder
            </button>
            {batchItems.length > 0 && (
              <button
                type="button"
                onClick={clearBatchItems}
                className="inline-flex items-center gap-1.5 rounded-xl border border-rose-500/30 bg-rose-500/10 px-3 py-2 text-xs font-medium text-rose-600 transition hover:bg-rose-500/20 dark:text-rose-400"
              >
                <Trash2 className="h-3.5 w-3.5" />
                Clear ({batchItems.length})
              </button>
            )}
          </div>
        </div>

        {/* Table */}
        <div className="flex-1 overflow-auto rounded-2xl border border-slate-200 bg-white shadow-sm dark:border-slate-800 dark:bg-slate-900/60">
          {batchItems.length === 0 ? (
            <div className="flex h-full flex-col items-center justify-center p-8 text-center">
              <div className="mb-3 flex h-14 w-14 items-center justify-center rounded-2xl bg-slate-100 text-slate-400 dark:bg-slate-800">
                <Layers className="h-7 w-7" />
              </div>
              <p className="text-sm font-medium text-slate-700 dark:text-slate-200">
                Antrean batch masih kosong
              </p>
              <p className="mt-1 text-xs text-slate-500 dark:text-slate-400">
                Klik &quot;Add Files&quot; atau &quot;Add Folder&quot; di atas untuk menambahkan
                gambar PNG, JPG, atau WebP.
              </p>
            </div>
          ) : (
            <table className="w-full text-left text-xs">
              <thead className="sticky top-0 border-b border-slate-200 bg-slate-50 text-[11px] font-semibold tracking-wider text-slate-500 uppercase dark:border-slate-800 dark:bg-slate-900 dark:text-slate-400">
                <tr>
                  <th className="px-4 py-3">#</th>
                  <th className="px-4 py-3">File Name</th>
                  <th className="px-4 py-3">Resolution</th>
                  <th className="px-4 py-3">Size</th>
                  <th className="w-12 px-4 py-3 text-right"></th>
                </tr>
              </thead>
              <tbody className="divide-y divide-slate-100 dark:divide-slate-800/70">
                {batchItems.map((item, idx) => (
                  <tr
                    key={item.id}
                    className="transition hover:bg-slate-50 dark:hover:bg-slate-800/40"
                  >
                    <td className="px-4 py-2.5 font-mono text-slate-400">{idx + 1}</td>
                    <td className="px-4 py-2.5 font-medium text-slate-800 dark:text-slate-200">
                      <div>{item.fileName}</div>
                      <div className="max-w-md truncate font-mono text-[10px] text-slate-400">
                        {item.sourcePath}
                      </div>
                    </td>
                    <td className="px-4 py-2.5 font-mono text-slate-600 dark:text-slate-300">
                      {item.originalWidth}×{item.originalHeight}
                    </td>
                    <td className="px-4 py-2.5 font-mono text-slate-600 dark:text-slate-300">
                      {formatBytes(item.fileSizeBytes)}
                    </td>
                    <td className="px-4 py-2.5 text-right">
                      <button
                        type="button"
                        onClick={() => removeBatchItem(item.id)}
                        className="rounded-lg p-1 text-slate-400 transition hover:bg-rose-500/10 hover:text-rose-500"
                        title="Remove from queue"
                      >
                        <X className="h-3.5 w-3.5" />
                      </button>
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          )}
        </div>
      </div>

      {/* Right Batch Settings Sidebar */}
      <aside className="w-80 shrink-0 space-y-5 overflow-y-auto border-l border-slate-200 bg-white p-5 dark:border-slate-800 dark:bg-slate-900/70">
        {/* Output folder */}
        <div className="space-y-2">
          <div className="text-xs font-semibold tracking-wider text-slate-500 uppercase dark:text-slate-400">
            Folder Output
          </div>
          <button
            type="button"
            onClick={handlePickOutput}
            className="flex w-full items-center gap-2 rounded-xl border border-slate-300 bg-slate-50 px-3 py-2.5 text-left text-xs text-slate-700 transition hover:border-emerald-500 dark:border-slate-700 dark:bg-slate-950 dark:text-slate-200"
          >
            <FolderOutput className="h-4 w-4 shrink-0 text-emerald-500" />
            <span className="truncate font-mono text-[11px]">
              {batchOutputDir || 'Pilih folder tujuan...'}
            </span>
          </button>
        </div>

        {/* Engine profile (all 4 engines) */}
        <div className="space-y-2">
          <div className="text-xs font-semibold tracking-wider text-slate-500 uppercase dark:text-slate-400">
            Engine Hapus Latar
          </div>
          <div className="grid grid-cols-2 gap-2">
            {BATCH_PROFILES.map((item) => {
              const ready = isProfileReady(item.id);
              return (
                <button
                  key={item.id}
                  type="button"
                  onClick={() => setSelectedProfile(item.id)}
                  className={`rounded-xl border px-3 py-2 text-left text-xs transition ${
                    selectedProfile === item.id
                      ? 'border-emerald-500 bg-emerald-500/10 font-semibold text-emerald-700 dark:text-emerald-400'
                      : 'border-slate-200 text-slate-600 dark:border-slate-800 dark:text-slate-300'
                  }`}
                >
                  <div>{item.label}</div>
                  <div className="text-[10px] font-normal text-slate-500">
                    {ready
                      ? 'Siap'
                      : item.id === 'gemini_api'
                        ? 'Atur Key'
                        : 'Unduh'}
                  </div>
                </button>
              );
            })}
          </div>

          {selectedProfile === 'classic_cv' && (
            <div className="space-y-2 rounded-xl border border-sky-500/25 bg-sky-500/5 p-2.5 text-[11px]">
              <div className="grid grid-cols-2 gap-1 rounded-lg bg-slate-200/70 p-0.5 dark:bg-slate-900">
                {(['flood_fill', 'chroma_key'] as ClassicCvMode[]).map((m) => (
                  <button
                    key={m}
                    type="button"
                    onClick={() => setClassicCvOptions({ mode: m })}
                    className={`rounded py-1 font-medium ${
                      classicCvOptions.mode === m
                        ? 'bg-white text-slate-900 shadow-sm dark:bg-slate-800 dark:text-sky-400'
                        : 'text-slate-500'
                    }`}
                  >
                    {m === 'flood_fill' ? 'Flood Fill' : 'Chroma Key'}
                  </button>
                ))}
              </div>
              <label className="flex items-center justify-between gap-2">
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
            </div>
          )}

          {selectedProfile === 'gemini_api' && (
            <input
              type="text"
              value={geminiPromptOverride}
              onChange={(e) => setGeminiPromptOverride(e.target.value)}
              placeholder={aiConfig?.geminiTargetPrompt || 'the main foreground subject'}
              className="w-full rounded-lg border border-slate-300 bg-white px-2.5 py-1.5 text-xs outline-none focus:border-violet-500 dark:border-slate-700 dark:bg-slate-950"
            />
          )}
        </div>

        <hr className="border-slate-200 dark:border-slate-800" />

        {/* Shared Background Settings */}
        <BgPicker />

        <hr className="border-slate-200 dark:border-slate-800" />

        {/* Feather & Format */}
        <div className="space-y-3">
          <div className="flex items-center justify-between text-xs">
            <span className="font-semibold tracking-wider text-slate-500 uppercase dark:text-slate-400">
              Edge Feathering
            </span>
            <span className="font-mono text-[11px]">{settings.featherRadius.toFixed(1)} px</span>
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

          <div className="grid grid-cols-3 gap-1.5">
            {(['png', 'webp', 'jpg'] as const).map((fmt) => (
              <button
                key={fmt}
                type="button"
                onClick={() => updateSettings({ outputFormat: fmt })}
                className={`rounded-lg border py-1.5 text-xs font-semibold uppercase ${
                  settings.outputFormat === fmt
                    ? 'border-emerald-500 bg-emerald-500/10 text-emerald-700 dark:text-emerald-400'
                    : 'border-slate-200 text-slate-600 dark:border-slate-800 dark:text-slate-400'
                }`}
              >
                {fmt}
              </button>
            ))}
          </div>
        </div>

        <button
          type="button"
          onClick={handleStartBatch}
          disabled={batchRunning || batchItems.length === 0 || !batchOutputDir}
          className="flex w-full items-center justify-center gap-2 rounded-xl bg-emerald-600 px-4 py-3 text-sm font-semibold text-white shadow-sm transition hover:bg-emerald-500 disabled:cursor-not-allowed disabled:opacity-45"
        >
          <Play className="h-4 w-4" />
          Mulai Batch ({batchItems.length})
        </button>
      </aside>
    </div>
  );
};
