import { create } from 'zustand';
import type {
  ActiveTool,
  AiProviderConfig,
  AppTab,
  BatchProgress,
  BatchSummary,
  ClassicCvOptions,
  EditSettings,
  ImageJob,
  ImageMeta,
  ModelDownloadProgress,
  ModelProfile,
  ModelStatus,
  ToastItem,
} from '../types/editor';

const MAX_HISTORY_ENTRIES = 25;

const DEFAULT_SETTINGS: EditSettings = {
  backgroundType: 'transparent',
  backgroundColor: '#FFFFFF',
  gradientStart: '#6366F1',
  gradientEnd: '#EC4899',
  gradientAngle: 135,
  backgroundImagePath: undefined,
  featherRadius: 0,
  crop: undefined,
  resize: undefined,
  outputFormat: 'png',
  quality: 92,
};

const DEFAULT_CLASSIC_CV: ClassicCvOptions = {
  mode: 'flood_fill',
  targetColor: undefined,
  tolerance: 24,
  softness: 18,
  erodePx: 0,
};

interface EditorState {
  // Appearance & navigation
  theme: 'dark' | 'light';
  activeTab: AppTab;
  modelManagerOpen: boolean;

  // Single editor job
  activeJob: ImageJob | null;
  recentJobs: ImageJob[];

  // AI models & Classic CV / Gemini BYOK
  selectedProfile: ModelProfile;
  classicCvOptions: ClassicCvOptions;
  aiConfig: AiProviderConfig | null;
  geminiPromptOverride: string;
  models: ModelStatus[];
  modelsLoaded: boolean;
  downloadProgress: Record<string, ModelDownloadProgress | null>;

  // Edit settings
  settings: EditSettings;

  // Interactive canvas & brush
  activeTool: ActiveTool;
  brushSize: number;
  brushHardness: number;
  wandTolerance: number;
  wandContiguous: boolean;
  wandTrimPx: number;
  showSplitView: boolean;
  showMaskOverlay: boolean;
  zoom: number;
  pan: { x: number; y: number };
  resetViewCounter: number;

  // Non-destructive mask undo/redo history
  maskHistory: ImageData[];
  historyIndex: number;
  maskRestoreVersion: number;
  maskResetVersion: number;

  // Batch processing
  batchItems: ImageMeta[];
  batchOutputDir: string;
  batchRunning: boolean;
  batchProgress: BatchProgress | null;
  batchSummary: BatchSummary | null;
  batchModalOpen: boolean;

  // Notifications
  toasts: ToastItem[];

  // Actions
  toggleTheme: () => void;
  setActiveTab: (tab: AppTab) => void;
  setModelManagerOpen: (open: boolean) => void;

  setActiveJob: (job: ImageJob | null) => void;
  updateActiveJob: (patch: Partial<ImageJob>) => void;

  setSelectedProfile: (profile: ModelProfile) => void;
  setClassicCvOptions: (patch: Partial<ClassicCvOptions>) => void;
  setAiConfig: (config: AiProviderConfig | null) => void;
  setGeminiPromptOverride: (prompt: string) => void;
  setModels: (models: ModelStatus[]) => void;
  setDownloadProgress: (profile: string, progress: ModelDownloadProgress | null) => void;

  updateSettings: (patch: Partial<EditSettings>) => void;
  resetSettings: () => void;

  setActiveTool: (tool: ActiveTool) => void;
  setBrushSize: (size: number) => void;
  setBrushHardness: (hardness: number) => void;
  setWandTolerance: (tolerance: number) => void;
  setWandContiguous: (contiguous: boolean) => void;
  setWandTrimPx: (trimPx: number) => void;
  setShowSplitView: (show: boolean) => void;
  setShowMaskOverlay: (show: boolean) => void;
  setZoom: (zoom: number) => void;
  setPan: (pan: { x: number; y: number }) => void;
  requestFitView: () => void;

  initMaskHistory: (initial: ImageData) => void;
  pushMaskSnapshot: (snapshot: ImageData) => void;
  undoMask: () => void;
  redoMask: () => void;
  clearMaskHistory: () => void;
  requestMaskReset: () => void;

  addBatchItems: (items: ImageMeta[]) => void;
  removeBatchItem: (id: string) => void;
  clearBatchItems: () => void;
  setBatchOutputDir: (dir: string) => void;
  setBatchRunning: (running: boolean) => void;
  setBatchProgress: (progress: BatchProgress | null) => void;
  setBatchSummary: (summary: BatchSummary | null) => void;
  setBatchModalOpen: (open: boolean) => void;

  pushToast: (type: ToastItem['type'], message: string) => void;
  dismissToast: (id: string) => void;
}

export const useEditorStore = create<EditorState>((set) => ({
  theme: 'dark',
  activeTab: 'editor',
  modelManagerOpen: false,

  activeJob: null,
  recentJobs: [],

  selectedProfile: 'classic_cv',
  classicCvOptions: { ...DEFAULT_CLASSIC_CV },
  aiConfig: null,
  geminiPromptOverride: '',
  models: [],
  modelsLoaded: false,
  downloadProgress: {
    fast: null,
    high_quality: null,
  },

  settings: { ...DEFAULT_SETTINGS },

  activeTool: 'select',
  brushSize: 32,
  brushHardness: 80,
  wandTolerance: 28,
  wandContiguous: true,
  wandTrimPx: 0,
  showSplitView: false,
  showMaskOverlay: false,
  zoom: 1,
  pan: { x: 0, y: 0 },
  resetViewCounter: 0,

  maskHistory: [],
  historyIndex: -1,
  maskRestoreVersion: 0,
  maskResetVersion: 0,

  batchItems: [],
  batchOutputDir: '',
  batchRunning: false,
  batchProgress: null,
  batchSummary: null,
  batchModalOpen: false,

  toasts: [],

  toggleTheme: () =>
    set((state) => {
      const next = state.theme === 'dark' ? 'light' : 'dark';
      if (typeof document !== 'undefined') {
        document.documentElement.classList.toggle('dark', next === 'dark');
      }
      return { theme: next };
    }),

  setActiveTab: (activeTab) => set({ activeTab }),
  setModelManagerOpen: (modelManagerOpen) => set({ modelManagerOpen }),

  setActiveJob: (job) =>
    set((state) => {
      if (!job) {
        return {
          activeJob: null,
          maskHistory: [],
          historyIndex: -1,
          showSplitView: false,
          settings: { ...state.settings, crop: undefined, resize: undefined },
        };
      }
      const deduped = [job, ...state.recentJobs.filter((j) => j.sourcePath !== job.sourcePath)].slice(
        0,
        8
      );
      return {
        activeJob: job,
        recentJobs: deduped,
        maskHistory: [],
        historyIndex: -1,
        showSplitView: Boolean(job.maskTempPath),
        settings: { ...state.settings, crop: undefined, resize: undefined },
      };
    }),

  updateActiveJob: (patch) =>
    set((state) => ({
      activeJob: state.activeJob ? { ...state.activeJob, ...patch } : null,
    })),

  setSelectedProfile: (selectedProfile) => set({ selectedProfile }),
  setClassicCvOptions: (patch) =>
    set((state) => ({
      classicCvOptions: { ...state.classicCvOptions, ...patch },
    })),
  setAiConfig: (aiConfig) => set({ aiConfig }),
  setGeminiPromptOverride: (geminiPromptOverride) => set({ geminiPromptOverride }),
  setModels: (models) => set({ models, modelsLoaded: true }),
  setDownloadProgress: (profile, progress) =>
    set((state) => ({
      downloadProgress: {
        ...state.downloadProgress,
        [profile]: progress,
      },
    })),

  updateSettings: (patch) =>
    set((state) => ({
      settings: { ...state.settings, ...patch },
    })),

  resetSettings: () => set({ settings: { ...DEFAULT_SETTINGS } }),

  setActiveTool: (activeTool) => set({ activeTool }),
  setBrushSize: (brushSize) => set({ brushSize: Math.max(4, Math.min(180, brushSize)) }),
  setBrushHardness: (brushHardness) =>
    set({ brushHardness: Math.max(0, Math.min(100, brushHardness)) }),
  setWandTolerance: (wandTolerance) =>
    set({ wandTolerance: Math.max(0, Math.min(80, wandTolerance)) }),
  setWandContiguous: (wandContiguous) => set({ wandContiguous }),
  setWandTrimPx: (wandTrimPx) => set({ wandTrimPx: Math.max(0, Math.min(2, wandTrimPx)) }),
  setShowSplitView: (showSplitView) => set({ showSplitView }),
  setShowMaskOverlay: (showMaskOverlay) => set({ showMaskOverlay }),
  setZoom: (zoom) => set({ zoom: Math.max(0.1, Math.min(8, zoom)) }),
  setPan: (pan) => set({ pan }),
  requestFitView: () => set((state) => ({ resetViewCounter: state.resetViewCounter + 1 })),

  initMaskHistory: (initial) =>
    set({
      maskHistory: [initial],
      historyIndex: 0,
    }),

  pushMaskSnapshot: (snapshot) =>
    set((state) => {
      const sliced = state.maskHistory.slice(0, state.historyIndex + 1);
      sliced.push(snapshot);
      if (sliced.length > MAX_HISTORY_ENTRIES) {
        sliced.shift();
      }
      return {
        maskHistory: sliced,
        historyIndex: sliced.length - 1,
      };
    }),

  undoMask: () =>
    set((state) => {
      if (state.historyIndex <= 0) return state;
      return {
        historyIndex: state.historyIndex - 1,
        maskRestoreVersion: state.maskRestoreVersion + 1,
      };
    }),

  redoMask: () =>
    set((state) => {
      if (state.historyIndex >= state.maskHistory.length - 1) return state;
      return {
        historyIndex: state.historyIndex + 1,
        maskRestoreVersion: state.maskRestoreVersion + 1,
      };
    }),

  clearMaskHistory: () => set({ maskHistory: [], historyIndex: -1 }),
  requestMaskReset: () => set((state) => ({ maskResetVersion: state.maskResetVersion + 1 })),

  addBatchItems: (items) =>
    set((state) => {
      const existing = new Set(state.batchItems.map((i) => i.sourcePath));
      const fresh = items.filter((item) => !existing.has(item.sourcePath));
      return { batchItems: [...state.batchItems, ...fresh] };
    }),

  removeBatchItem: (id) =>
    set((state) => ({
      batchItems: state.batchItems.filter((item) => item.id !== id),
    })),

  clearBatchItems: () => set({ batchItems: [], batchSummary: null, batchProgress: null }),
  setBatchOutputDir: (batchOutputDir) => set({ batchOutputDir }),
  setBatchRunning: (batchRunning) => set({ batchRunning }),
  setBatchProgress: (batchProgress) => set({ batchProgress }),
  setBatchSummary: (batchSummary) => set({ batchSummary }),
  setBatchModalOpen: (batchModalOpen) => set({ batchModalOpen }),

  pushToast: (type, message) => {
    const id = `${Date.now()}-${Math.random().toString(36).slice(2, 8)}`;
    set((state) => ({
      toasts: [...state.toasts.slice(-4), { id, type, message }],
    }));
    window.setTimeout(() => {
      set((state) => ({
        toasts: state.toasts.filter((t) => t.id !== id),
      }));
    }, type === 'error' ? 5500 : 3500);
  },

  dismissToast: (id) =>
    set((state) => ({
      toasts: state.toasts.filter((t) => t.id !== id),
    })),
}));
