export type ModelProfile = 'classic_cv' | 'fast' | 'high_quality' | 'gemini_api';

export type ClassicCvMode = 'flood_fill' | 'chroma_key';

export type BackgroundType = 'transparent' | 'solid' | 'gradient' | 'image';

export type OutputFormat = 'png' | 'webp' | 'jpg';

export type ActiveTool = 'select' | 'pan' | 'erase' | 'restore' | 'wand' | 'crop';

export type AppTab = 'editor' | 'batch' | 'guide';

export interface ClassicCvOptions {
  mode: ClassicCvMode;
  targetColor?: string;
  tolerance: number;
  softness: number;
  erodePx: number;
}

export interface AiProviderConfig {
  geminiModel: string;
  geminiTargetPrompt: string;
  hasGeminiKey: boolean;
  maskedGeminiKey?: string;
  modelsDir: string;
}

export interface ApiKeyTestResult {
  ok: boolean;
  modelName: string;
  message: string;
  latencyMs: number;
  availableModels?: string[];
}

export interface CropRect {
  x: number;
  y: number;
  width: number;
  height: number;
}

export interface ResizeDimensions {
  width: number;
  height: number;
}

export interface EditSettings {
  backgroundType: BackgroundType;
  backgroundColor?: string;
  gradientStart?: string;
  gradientEnd?: string;
  gradientAngle?: number;
  backgroundImagePath?: string;
  featherRadius: number;
  crop?: CropRect;
  resize?: ResizeDimensions;
  outputFormat: OutputFormat;
  quality: number;
}

export interface ImageJob {
  id: string;
  sourcePath: string;
  fileName: string;
  originalWidth: number;
  originalHeight: number;
  fileSizeBytes: number;
  maskTempPath?: string;
  maskRevision?: number;
  inferenceMs?: number;
  executionProvider?: string;
  status: 'idle' | 'processing' | 'done' | 'error';
  errorMessage?: string;
}

export interface ImageMeta {
  id: string;
  sourcePath: string;
  fileName: string;
  originalWidth: number;
  originalHeight: number;
  fileSizeBytes: number;
}

export interface ModelStatus {
  profile: ModelProfile;
  name: string;
  filename: string;
  installed: boolean;
  verified: boolean;
  sizeBytes: number;
  expectedSizeBytes: number;
  path: string;
  activeProvider?: string;
}

export interface ModelDownloadProgress {
  profile: ModelProfile;
  downloadedBytes: number;
  totalBytes: number;
  percent: number;
  stage: 'downloading' | 'verifying' | 'done';
}

export interface MaskResult {
  maskTempPath: string;
  originalWidth: number;
  originalHeight: number;
  inferenceMs: number;
  executionProvider: string;
}

export interface ExportResult {
  outputPath: string;
  fileSizeBytes: number;
  width: number;
  height: number;
}

export interface BatchProgress {
  completed: number;
  total: number;
  currentFile: string;
  failedFiles: string[];
}

export interface BatchSummary {
  total: number;
  succeeded: number;
  failed: number;
  cancelled: boolean;
  failedFiles: string[];
  outputDir: string;
  elapsedMs: number;
}

export interface ToastItem {
  id: string;
  type: 'info' | 'success' | 'error' | 'warning';
  message: string;
}
