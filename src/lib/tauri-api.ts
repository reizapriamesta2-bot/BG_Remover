import { convertFileSrc, invoke } from '@tauri-apps/api/core';
import { listen, type UnlistenFn } from '@tauri-apps/api/event';
import type {
  AiProviderConfig,
  ApiKeyTestResult,
  BatchProgress,
  BatchSummary,
  ClassicCvOptions,
  EditSettings,
  ExportResult,
  ImageMeta,
  MaskResult,
  ModelDownloadProgress,
  ModelProfile,
  ModelStatus,
  OutputFormat,
} from '../types/editor';

/** Returns true only when running inside the Tauri desktop WebView. */
export function isTauriRuntime(): boolean {
  return typeof window !== 'undefined' && '__TAURI_INTERNALS__' in window;
}

const DESKTOP_REQUIRED_MSG =
  'Fitur ini memerlukan aplikasi Desktop Tauri. Jalankan "npm run tauri dev" di terminal untuk membuka window desktop.';

function safeInvoke<T>(cmd: string, args?: Record<string, unknown>): Promise<T> {
  if (!isTauriRuntime()) {
    return Promise.reject(new Error(DESKTOP_REQUIRED_MSG));
  }
  return invoke<T>(cmd, args);
}

export function toAssetUrl(filePath: string, cacheBust?: number | string): string {
  if (!isTauriRuntime()) return filePath;
  const base = convertFileSrc(filePath);
  if (cacheBust === undefined) return base;
  const sep = base.includes('?') ? '&' : '?';
  return `${base}${sep}v=${encodeURIComponent(String(cacheBust))}`;
}

export function openImages(multiple: boolean): Promise<ImageMeta[]> {
  return safeInvoke<ImageMeta[]>('open_images', { multiple });
}

export function openFolderImages(): Promise<ImageMeta[]> {
  return safeInvoke<ImageMeta[]>('open_folder_images');
}

export function pickBackgroundImage(): Promise<string | null> {
  return safeInvoke<string | null>('pick_background_image');
}

export function pickSavePath(defaultName: string, format: OutputFormat): Promise<string | null> {
  return safeInvoke<string | null>('pick_save_path', { defaultName, format });
}

export function pickOutputDir(): Promise<string | null> {
  return safeInvoke<string | null>('pick_output_dir');
}

export function checkModelStatus(): Promise<ModelStatus[]> {
  return safeInvoke<ModelStatus[]>('check_model_status');
}

export function downloadModel(profile: ModelProfile): Promise<void> {
  return safeInvoke<void>('download_model', { profile });
}

export function getAiConfig(): Promise<AiProviderConfig> {
  return safeInvoke<AiProviderConfig>('get_ai_config');
}

export function saveGeminiConfig(params: {
  apiKey?: string | null;
  model: string;
  targetPrompt: string;
}): Promise<AiProviderConfig> {
  return safeInvoke<AiProviderConfig>('save_gemini_config', {
    apiKey: params.apiKey ?? null,
    model: params.model,
    targetPrompt: params.targetPrompt,
  });
}

export function clearGeminiApiKey(): Promise<AiProviderConfig> {
  return safeInvoke<AiProviderConfig>('clear_gemini_api_key');
}

export function testGeminiConnection(params: {
  apiKey?: string | null;
  model?: string | null;
}): Promise<ApiKeyTestResult> {
  return safeInvoke<ApiKeyTestResult>('test_gemini_connection', {
    apiKey: params.apiKey ?? null,
    model: params.model ?? null,
  });
}

export function listGeminiModels(apiKey?: string | null): Promise<string[]> {
  return safeInvoke<string[]>('list_gemini_models', {
    apiKey: apiKey ?? null,
  });
}

export function importLocalModel(
  profile: 'fast' | 'high_quality'
): Promise<ModelStatus | null> {
  return safeInvoke<ModelStatus | null>('import_local_model', { profile });
}

export function openModelsFolder(): Promise<string> {
  return safeInvoke<string>('open_models_folder');
}

export function removeBackground(
  imagePath: string,
  profile: ModelProfile,
  classicOptions?: ClassicCvOptions,
  geminiPrompt?: string
): Promise<MaskResult> {
  return safeInvoke<MaskResult>('remove_background', {
    imagePath,
    profile,
    classicOptions: classicOptions ?? null,
    geminiPrompt: geminiPrompt?.trim() ? geminiPrompt.trim() : null,
  });
}

export interface ExportEditedImageParams {
  source: string;
  maskBytes?: number[] | null;
  maskTempPath?: string | null;
  settings: EditSettings;
  output: string;
}

export function exportEditedImage(params: ExportEditedImageParams): Promise<ExportResult> {
  return safeInvoke<ExportResult>('export_edited_image', {
    source: params.source,
    maskBytes: params.maskBytes ?? null,
    maskTempPath: params.maskTempPath ?? null,
    settings: params.settings,
    output: params.output,
  });
}

export function cleanupTempMasks(paths: string[]): Promise<void> {
  if (!isTauriRuntime()) return Promise.resolve();
  return invoke<void>('cleanup_temp_masks', { paths });
}

export function runBatchRemoveBg(
  paths: string[],
  outputDir: string,
  profile: ModelProfile,
  settings: EditSettings,
  classicOptions?: ClassicCvOptions,
  geminiPrompt?: string
): Promise<BatchSummary> {
  return safeInvoke<BatchSummary>('run_batch_remove_bg', {
    paths,
    outputDir,
    profile,
    settings,
    classicOptions: classicOptions ?? null,
    geminiPrompt: geminiPrompt?.trim() ? geminiPrompt.trim() : null,
  });
}

export function cancelBatch(): Promise<void> {
  return safeInvoke<void>('cancel_batch');
}

export function onModelDownloadProgress(
  callback: (progress: ModelDownloadProgress) => void
): Promise<UnlistenFn> {
  if (!isTauriRuntime()) return Promise.resolve(() => {});
  return listen<ModelDownloadProgress>('model-download-progress', (event) => {
    callback(event.payload);
  });
}

export function onBatchProgress(
  callback: (progress: BatchProgress) => void
): Promise<UnlistenFn> {
  if (!isTauriRuntime()) return Promise.resolve(() => {});
  return listen<BatchProgress>('batch-progress', (event) => {
    callback(event.payload);
  });
}

export function formatBytes(bytes: number): string {
  if (!Number.isFinite(bytes) || bytes <= 0) return '0 B';
  const units = ['B', 'KB', 'MB', 'GB'];
  const i = Math.min(Math.floor(Math.log(bytes) / Math.log(1024)), units.length - 1);
  const value = bytes / Math.pow(1024, i);
  return `${value.toFixed(i === 0 ? 0 : value >= 10 ? 1 : 2)} ${units[i]}`;
}
