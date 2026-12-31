import React, { useCallback, useEffect, useRef } from 'react';
import {
  AlertCircle,
  AlertTriangle,
  BookOpen,
  CheckCircle2,
  Columns2,
  Crop,
  Download,
  Eraser,
  FolderOpen,
  Hand,
  Image as ImageIcon,
  Info,
  Layers,
  Moon,
  MousePointer2,
  Paintbrush,
  Sun,
  Wand2,
  X,
} from 'lucide-react';
import {
  checkModelStatus,
  cleanupTempMasks,
  getAiConfig,
  isTauriRuntime,
  onBatchProgress,
  onModelDownloadProgress,
  openImages,
  removeBackground,
} from './lib/tauri-api';
import { useEditorStore } from './store/useEditorStore';
import { EditorCanvas, type EditorCanvasHandle } from './components/canvas/EditorCanvas';
import { ModelManagerModal, ModelSelector } from './components/controls/ModelSelector';
import { BgPicker } from './components/controls/BgPicker';
import { ExportPanel } from './components/controls/ExportPanel';
import { BatchQueueList } from './components/batch/BatchQueueList';
import { ProgressModal } from './components/batch/ProgressModal';
import { AiGuidePage } from './components/guide/AiGuidePage';
import type { ActiveTool } from './types/editor';

export function App() {
  const canvasRef = useRef<EditorCanvasHandle | null>(null);
  const maskPathsRef = useRef<string[]>([]);
  const isDesktop = isTauriRuntime();

  const theme = useEditorStore((s) => s.theme);
  const toggleTheme = useEditorStore((s) => s.toggleTheme);
  const activeTab = useEditorStore((s) => s.activeTab);
  const setActiveTab = useEditorStore((s) => s.setActiveTab);

  const activeJob = useEditorStore((s) => s.activeJob);
  const setActiveJob = useEditorStore((s) => s.setActiveJob);
  const updateActiveJob = useEditorStore((s) => s.updateActiveJob);

  const selectedProfile = useEditorStore((s) => s.selectedProfile);
  const setSelectedProfile = useEditorStore((s) => s.setSelectedProfile);
  const classicCvOptions = useEditorStore((s) => s.classicCvOptions);
  const aiConfig = useEditorStore((s) => s.aiConfig);
  const setAiConfig = useEditorStore((s) => s.setAiConfig);
  const geminiPromptOverride = useEditorStore((s) => s.geminiPromptOverride);

  const models = useEditorStore((s) => s.models);
  const setModels = useEditorStore((s) => s.setModels);
  const setModelManagerOpen = useEditorStore((s) => s.setModelManagerOpen);
  const setDownloadProgress = useEditorStore((s) => s.setDownloadProgress);

  const activeTool = useEditorStore((s) => s.activeTool);
  const setActiveTool = useEditorStore((s) => s.setActiveTool);
  const showSplitView = useEditorStore((s) => s.showSplitView);
  const setShowSplitView = useEditorStore((s) => s.setShowSplitView);
  const setBrushSize = useEditorStore((s) => s.setBrushSize);
  const brushSize = useEditorStore((s) => s.brushSize);
  const undoMask = useEditorStore((s) => s.undoMask);
  const redoMask = useEditorStore((s) => s.redoMask);
  const requestFitView = useEditorStore((s) => s.requestFitView);

  const setBatchProgress = useEditorStore((s) => s.setBatchProgress);
  const toasts = useEditorStore((s) => s.toasts);
  const pushToast = useEditorStore((s) => s.pushToast);
  const dismissToast = useEditorStore((s) => s.dismissToast);

  // Startup: safely initialize Tauri listeners and load local model + BYOK status
  useEffect(() => {
    if (!isTauriRuntime()) {
      return;
    }

    let mounted = true;
    let unlistenModel: (() => void) | undefined;
    let unlistenBatch: (() => void) | undefined;

    Promise.all([checkModelStatus(), getAiConfig()])
      .then(([statuses, cfg]) => {
        if (!mounted) return;
        setModels(statuses);
        setAiConfig(cfg);
        const fastReady = statuses.some(
          (m) => m.profile === 'fast' && m.installed && m.verified
        );
        const hqReady = statuses.some(
          (m) => m.profile === 'high_quality' && m.installed && m.verified
        );
        // Default seamlessly to Classic CV (No AI) if no ONNX model or Gemini key is ready yet.
        if (hqReady) setSelectedProfile('high_quality');
        else if (fastReady) setSelectedProfile('fast');
        else if (cfg.hasGeminiKey) setSelectedProfile('gemini_api');
        else setSelectedProfile('classic_cv');
      })
      .catch((err) => {
        if (mounted) pushToast('error', `Gagal membaca status model AI: ${String(err)}`);
      });

    onModelDownloadProgress((progress) => {
      if (mounted) {
        setDownloadProgress(progress.profile, progress.stage === 'done' ? null : progress);
      }
    })
      .then((fn) => {
        unlistenModel = fn;
      })
      .catch(() => {});

    onBatchProgress((progress) => {
      if (mounted) setBatchProgress(progress);
    })
      .then((fn) => {
        unlistenBatch = fn;
      })
      .catch(() => {});

    return () => {
      mounted = false;
      unlistenModel?.();
      unlistenBatch?.();
      if (maskPathsRef.current.length > 0) {
        void cleanupTempMasks(maskPathsRef.current);
      }
    };
  }, [
    setModels,
    setAiConfig,
    setSelectedProfile,
    setDownloadProgress,
    setBatchProgress,
    pushToast,
  ]);

  // Global editor keyboard shortcuts
  useEffect(() => {
    const onKeyDown = (e: KeyboardEvent) => {
      if (
        e.target instanceof HTMLInputElement ||
        e.target instanceof HTMLTextAreaElement ||
        activeTab !== 'editor'
      ) {
        return;
      }

      if ((e.ctrlKey || e.metaKey) && e.key.toLowerCase() === 'z') {
        e.preventDefault();
        if (e.shiftKey) redoMask();
        else undoMask();
        return;
      }
      if ((e.ctrlKey || e.metaKey) && e.key.toLowerCase() === 'y') {
        e.preventDefault();
        redoMask();
        return;
      }

      const key = e.key.toLowerCase();
      if (key === 'v') setActiveTool('select');
      else if (key === 'h') setActiveTool('pan');
      else if (key === 'e' && activeJob?.maskTempPath) setActiveTool('erase');
      else if (key === 'r' && activeJob?.maskTempPath) setActiveTool('restore');
      else if (key === 'w' && activeJob?.maskTempPath) setActiveTool('wand');
      else if (key === 'c' && activeJob) setActiveTool('crop');
      else if (key === 'b' && activeJob?.maskTempPath) setShowSplitView(!showSplitView);
      else if (key === '[') setBrushSize(brushSize - 4);
      else if (key === ']') setBrushSize(brushSize + 4);
      else if (key === '0') requestFitView();
    };

    window.addEventListener('keydown', onKeyDown);
    return () => window.removeEventListener('keydown', onKeyDown);
  }, [
    activeTab,
    activeJob,
    brushSize,
    showSplitView,
    undoMask,
    redoMask,
    setActiveTool,
    setShowSplitView,
    setBrushSize,
    requestFitView,
  ]);

  const handleOpenImage = useCallback(async () => {
    try {
      const files = await openImages(false);
      if (files.length === 0) return;
      const meta = files[0];

      if (activeJob?.maskTempPath) {
        void cleanupTempMasks([activeJob.maskTempPath]);
      }

      setActiveTab('editor');
      setActiveTool('select');
      setActiveJob({
        id: meta.id,
        sourcePath: meta.sourcePath,
        fileName: meta.fileName,
        originalWidth: meta.originalWidth,
        originalHeight: meta.originalHeight,
        fileSizeBytes: meta.fileSizeBytes,
        status: 'idle',
      });
    } catch (err) {
      pushToast('error', `Gagal membuka gambar: ${String(err)}`);
    }
  }, [activeJob, setActiveJob, setActiveTab, setActiveTool, pushToast]);

  const handleRemoveBackground = useCallback(async () => {
    if (!activeJob) return;
    if (selectedProfile === 'gemini_api' && !aiConfig?.hasGeminiKey) {
      setActiveTab('guide');
      return;
    }
    if (selectedProfile === 'fast' || selectedProfile === 'high_quality') {
      const model = models.find((m) => m.profile === selectedProfile);
      if (!model?.installed || !model?.verified) {
        setModelManagerOpen(true);
        return;
      }
    }

    updateActiveJob({ status: 'processing', errorMessage: undefined });
    try {
      const res = await removeBackground(
        activeJob.sourcePath,
        selectedProfile,
        selectedProfile === 'classic_cv' ? classicCvOptions : undefined,
        selectedProfile === 'gemini_api' ? geminiPromptOverride : undefined
      );
      maskPathsRef.current.push(res.maskTempPath);

      updateActiveJob({
        status: 'done',
        maskTempPath: res.maskTempPath,
        maskRevision: Date.now(),
        inferenceMs: res.inferenceMs,
        executionProvider: res.executionProvider,
      });
      setShowSplitView(true);
      pushToast(
        'success',
        `Background dihapus dalam ${res.inferenceMs} ms (${res.executionProvider})`
      );
    } catch (err) {
      updateActiveJob({ status: 'error', errorMessage: String(err) });
      pushToast('error', `Gagal memproses gambar: ${String(err)}`);
    }
  }, [
    activeJob,
    aiConfig,
    classicCvOptions,
    geminiPromptOverride,
    models,
    selectedProfile,
    setActiveTab,
    setModelManagerOpen,
    updateActiveJob,
    setShowSplitView,
    pushToast,
  ]);

  const readyCount = models.filter((m) => m.installed && m.verified).length;
  const hasMask = Boolean(activeJob?.maskTempPath);

  const toolItems: {
    id: ActiveTool;
    label: string;
    shortcut: string;
    icon: React.ReactNode;
    disabled?: boolean;
  }[] = [
    {
      id: 'select',
      label: 'Select',
      shortcut: 'V',
      icon: <MousePointer2 className="h-4 w-4" />,
    },
    { id: 'pan', label: 'Pan', shortcut: 'H', icon: <Hand className="h-4 w-4" /> },
    {
      id: 'erase',
      label: 'Erase Mask',
      shortcut: 'E',
      icon: <Eraser className="h-4 w-4" />,
      disabled: !hasMask,
    },
    {
      id: 'restore',
      label: 'Restore Mask',
      shortcut: 'R',
      icon: <Paintbrush className="h-4 w-4" />,
      disabled: !hasMask,
    },
    {
      id: 'wand',
      label: 'Magic Wand Erase (Hapus Sisa Warna)',
      shortcut: 'W',
      icon: <Wand2 className="h-4 w-4" />,
      disabled: !hasMask,
    },
    {
      id: 'crop',
      label: 'Crop',
      shortcut: 'C',
      icon: <Crop className="h-4 w-4" />,
      disabled: !activeJob,
    },
  ];

  return (
    <div className="flex h-screen w-screen flex-col overflow-hidden bg-slate-50 text-slate-900 dark:bg-slate-950 dark:text-slate-100">
      {/* Top App Header */}
      <header className="flex h-13 shrink-0 items-center justify-between border-b border-slate-200 bg-white px-4 dark:border-slate-800 dark:bg-slate-900">
        {/* Brand */}
        <div className="flex items-center gap-3">
          <div className="flex h-8 w-8 items-center justify-center rounded-xl bg-gradient-to-br from-emerald-500 to-teal-600 text-white shadow-sm">
            <ImageIcon className="h-4 w-4" />
          </div>
          <div className="leading-tight">
            <div className="text-sm font-bold tracking-tight">BG Remover Studio</div>
            <div className="text-[10px] font-medium text-emerald-600 dark:text-emerald-400">
              No-AI · Local ONNX · Gemini BYOK
            </div>
          </div>
        </div>

        {/* Center Mode Switcher */}
        <div className="flex items-center gap-1 rounded-xl bg-slate-100 p-1 text-xs font-medium dark:bg-slate-800/80">
          <button
            type="button"
            onClick={() => setActiveTab('editor')}
            className={`flex items-center gap-1.5 rounded-lg px-3 py-1.5 transition ${
              activeTab === 'editor'
                ? 'bg-white text-slate-900 shadow-sm dark:bg-slate-950 dark:text-emerald-400'
                : 'text-slate-500 hover:text-slate-800 dark:text-slate-400 dark:hover:text-slate-200'
            }`}
          >
            <ImageIcon className="h-3.5 w-3.5" />
            Single Editor
          </button>
          <button
            type="button"
            onClick={() => setActiveTab('batch')}
            className={`flex items-center gap-1.5 rounded-lg px-3 py-1.5 transition ${
              activeTab === 'batch'
                ? 'bg-white text-slate-900 shadow-sm dark:bg-slate-950 dark:text-emerald-400'
                : 'text-slate-500 hover:text-slate-800 dark:text-slate-400 dark:hover:text-slate-200'
            }`}
          >
            <Layers className="h-3.5 w-3.5" />
            Batch Queue
          </button>
          <button
            type="button"
            onClick={() => setActiveTab('guide')}
            className={`flex items-center gap-1.5 rounded-lg px-3 py-1.5 transition ${
              activeTab === 'guide'
                ? 'bg-white text-slate-900 shadow-sm dark:bg-slate-950 dark:text-emerald-400'
                : 'text-slate-500 hover:text-slate-800 dark:text-slate-400 dark:hover:text-slate-200'
            }`}
          >
            <BookOpen className="h-3.5 w-3.5" />
            Panduan &amp; AI
          </button>
        </div>

        {/* Right Actions */}
        <div className="flex items-center gap-2">
          <button
            type="button"
            onClick={handleOpenImage}
            className="inline-flex items-center gap-1.5 rounded-xl bg-emerald-600 px-3 py-1.5 text-xs font-semibold text-white shadow-sm transition hover:bg-emerald-500"
          >
            <FolderOpen className="h-3.5 w-3.5" />
            Open Image
          </button>

          <button
            type="button"
            onClick={() => setModelManagerOpen(true)}
            className={`inline-flex items-center gap-1.5 rounded-xl border px-3 py-1.5 text-xs font-medium transition ${
              readyCount > 0
                ? 'border-emerald-500/30 bg-emerald-500/10 text-emerald-700 hover:bg-emerald-500/20 dark:text-emerald-400'
                : 'border-slate-300 bg-slate-100 text-slate-700 hover:bg-slate-200 dark:border-slate-700 dark:bg-slate-800 dark:text-slate-200 dark:hover:bg-slate-700'
            }`}
            title="Open AI Model Manager"
          >
            <Download className="h-3.5 w-3.5" />
            Models ({readyCount}/2)
          </button>

          <button
            type="button"
            onClick={toggleTheme}
            className="rounded-xl border border-slate-200 p-1.5 text-slate-600 transition hover:bg-slate-100 dark:border-slate-800 dark:text-slate-300 dark:hover:bg-slate-800"
            title={theme === 'dark' ? 'Switch to light theme' : 'Switch to dark theme'}
          >
            {theme === 'dark' ? <Sun className="h-4 w-4" /> : <Moon className="h-4 w-4" />}
          </button>
        </div>
      </header>

      {/* Browser Preview Notice (prevents confusion when opening localhost:1420 outside Tauri) */}
      {!isDesktop && (
        <div className="flex shrink-0 flex-wrap items-center justify-between gap-2 border-b border-amber-500/30 bg-amber-500/10 px-4 py-2 text-xs text-amber-800 dark:text-amber-200">
          <span className="flex items-center gap-2">
            <AlertTriangle className="h-4 w-4 shrink-0 text-amber-500" />
            <span>
              <strong>Browser Preview Mode:</strong> Anda membuka UI di browser biasa. Jalankan{' '}
              <code className="rounded bg-amber-500/20 px-1.5 py-0.5 font-mono">
                npm run tauri dev
              </code>{' '}
              untuk membuka window Desktop Tauri penuh dengan pemrosesan file &amp; AI.
            </span>
          </span>
          <button
            type="button"
            onClick={() => setActiveTab('guide')}
            className="rounded-lg bg-amber-500/20 px-2.5 py-1 font-semibold hover:bg-amber-500/30"
          >
            Baca Panduan
          </button>
        </div>
      )}

      {/* Main Content */}
      {activeTab === 'editor' ? (
        <div className="flex flex-1 overflow-hidden">
          {/* Left Tool Rail */}
          <nav className="flex w-14 shrink-0 flex-col items-center gap-2 border-r border-slate-200 bg-white py-3 dark:border-slate-800 dark:bg-slate-900/70">
            {toolItems.map((tool) => (
              <button
                key={tool.id}
                type="button"
                disabled={tool.disabled}
                onClick={() => setActiveTool(tool.id)}
                title={`${tool.label} (${tool.shortcut})`}
                className={`flex h-10 w-10 items-center justify-center rounded-xl transition ${
                  activeTool === tool.id
                    ? 'bg-emerald-500 text-white shadow-sm'
                    : 'text-slate-500 hover:bg-slate-100 hover:text-slate-900 disabled:cursor-not-allowed disabled:opacity-30 dark:text-slate-400 dark:hover:bg-slate-800 dark:hover:text-white'
                }`}
              >
                {tool.icon}
              </button>
            ))}

            <div className="my-1 h-px w-7 bg-slate-200 dark:bg-slate-800" />

            <button
              type="button"
              disabled={!hasMask}
              onClick={() => setShowSplitView(!showSplitView)}
              title="Toggle Before/After Split View (B)"
              className={`flex h-10 w-10 items-center justify-center rounded-xl transition ${
                showSplitView && hasMask
                  ? 'bg-emerald-500/15 text-emerald-600 ring-1 ring-emerald-500/40 dark:text-emerald-400'
                  : 'text-slate-500 hover:bg-slate-100 hover:text-slate-900 disabled:cursor-not-allowed disabled:opacity-30 dark:text-slate-400 dark:hover:bg-slate-800 dark:hover:text-white'
              }`}
            >
              <Columns2 className="h-4 w-4" />
            </button>
          </nav>

          {/* Center Canvas */}
          <EditorCanvas ref={canvasRef} onOpenImage={handleOpenImage} />

          {/* Right Inspector Sidebar */}
          <aside className="w-76 shrink-0 space-y-5 overflow-y-auto border-l border-slate-200 bg-white p-4 dark:border-slate-800 dark:bg-slate-900/70">
            <ModelSelector onRemoveBackground={handleRemoveBackground} />
            <hr className="border-slate-200 dark:border-slate-800" />
            <BgPicker />
            <hr className="border-slate-200 dark:border-slate-800" />
            <ExportPanel canvasRef={canvasRef} />
          </aside>
        </div>
      ) : activeTab === 'batch' ? (
        <BatchQueueList />
      ) : (
        <AiGuidePage />
      )}

      {/* Modals */}
      <ModelManagerModal />
      <ProgressModal />

      {/* Toast Stack */}
      <div className="pointer-events-none fixed right-4 bottom-4 z-50 flex flex-col gap-2">
        {toasts.map((toast) => (
          <div
            key={toast.id}
            className={`pointer-events-auto flex max-w-sm items-start gap-2.5 rounded-xl border px-3.5 py-2.5 text-xs shadow-xl backdrop-blur ${
              toast.type === 'success'
                ? 'border-emerald-500/40 bg-emerald-950/90 text-emerald-200'
                : toast.type === 'error'
                  ? 'border-rose-500/40 bg-rose-950/90 text-rose-200'
                  : toast.type === 'warning'
                    ? 'border-amber-500/40 bg-amber-950/90 text-amber-200'
                    : 'border-slate-700 bg-slate-900/95 text-slate-200'
            }`}
          >
            {toast.type === 'success' && <CheckCircle2 className="mt-0.5 h-4 w-4 shrink-0" />}
            {toast.type === 'error' && <AlertCircle className="mt-0.5 h-4 w-4 shrink-0" />}
            {toast.type === 'warning' && <AlertCircle className="mt-0.5 h-4 w-4 shrink-0" />}
            {toast.type === 'info' && <Info className="mt-0.5 h-4 w-4 shrink-0" />}
            <span className="flex-1 leading-relaxed">{toast.message}</span>
            <button
              type="button"
              onClick={() => dismissToast(toast.id)}
              className="opacity-60 transition hover:opacity-100"
            >
              <X className="h-3.5 w-3.5" />
            </button>
          </div>
        ))}
      </div>
    </div>
  );
}

export default App;
