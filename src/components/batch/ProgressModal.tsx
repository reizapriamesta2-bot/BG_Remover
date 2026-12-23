import React from 'react';
import { AlertTriangle, CheckCircle2, Loader2, StopCircle } from 'lucide-react';
import { cancelBatch } from '../../lib/tauri-api';
import { useEditorStore } from '../../store/useEditorStore';

export const ProgressModal: React.FC = () => {
  const open = useEditorStore((s) => s.batchModalOpen);
  const setOpen = useEditorStore((s) => s.setBatchModalOpen);
  const running = useEditorStore((s) => s.batchRunning);
  const progress = useEditorStore((s) => s.batchProgress);
  const summary = useEditorStore((s) => s.batchSummary);

  if (!open) return null;

  const pct =
    progress && progress.total > 0
      ? Math.round((progress.completed / progress.total) * 100)
      : 0;

  return (
    <div className="fixed inset-0 z-50 flex items-center justify-center bg-slate-950/70 p-4 backdrop-blur-sm">
      <div className="w-full max-w-md rounded-2xl border border-slate-200 bg-white p-6 shadow-2xl dark:border-slate-800 dark:bg-slate-900">
        {running ? (
          <div className="space-y-4">
            <div className="flex items-center gap-3">
              <Loader2 className="h-6 w-6 animate-spin text-emerald-500" />
              <div>
                <h3 className="text-base font-semibold text-slate-900 dark:text-white">
                  Processing Batch...
                </h3>
                <p className="text-xs text-slate-500 dark:text-slate-400">
                  {progress?.completed ?? 0} of {progress?.total ?? 0} completed ({pct}%)
                </p>
              </div>
            </div>

            <div className="h-2.5 w-full overflow-hidden rounded-full bg-slate-200 dark:bg-slate-800">
              <div
                className="h-full rounded-full bg-emerald-500 transition-all duration-200"
                style={{ width: `${pct}%` }}
              />
            </div>

            <div className="truncate rounded-lg bg-slate-100 px-3 py-2 font-mono text-[11px] text-slate-600 dark:bg-slate-950 dark:text-slate-300">
              {progress?.currentFile || 'Preparing next batch chunk...'}
            </div>

            <div className="flex justify-end">
              <button
                type="button"
                onClick={() => void cancelBatch()}
                className="inline-flex items-center gap-1.5 rounded-xl bg-rose-600 px-4 py-2 text-xs font-semibold text-white transition hover:bg-rose-500"
              >
                <StopCircle className="h-4 w-4" />
                Cancel Safely
              </button>
            </div>
          </div>
        ) : summary ? (
          <div className="space-y-4">
            <div className="flex items-center gap-3">
              {summary.cancelled || summary.failed > 0 ? (
                <AlertTriangle className="h-7 w-7 text-amber-500" />
              ) : (
                <CheckCircle2 className="h-7 w-7 text-emerald-500" />
              )}
              <div>
                <h3 className="text-base font-semibold text-slate-900 dark:text-white">
                  {summary.cancelled ? 'Batch Cancelled' : 'Batch Completed'}
                </h3>
                <p className="text-xs text-slate-500 dark:text-slate-400">
                  Finished in {(summary.elapsedMs / 1000).toFixed(1)}s
                </p>
              </div>
            </div>

            <div className="grid grid-cols-3 gap-2 text-center">
              <div className="rounded-xl bg-slate-100 p-3 dark:bg-slate-950">
                <div className="text-lg font-bold text-slate-900 dark:text-white">
                  {summary.total}
                </div>
                <div className="text-[10px] text-slate-500 uppercase">Total</div>
              </div>
              <div className="rounded-xl bg-emerald-500/10 p-3">
                <div className="text-lg font-bold text-emerald-600 dark:text-emerald-400">
                  {summary.succeeded}
                </div>
                <div className="text-[10px] text-emerald-600 uppercase dark:text-emerald-400">
                  Saved
                </div>
              </div>
              <div className="rounded-xl bg-rose-500/10 p-3">
                <div className="text-lg font-bold text-rose-600 dark:text-rose-400">
                  {summary.failed}
                </div>
                <div className="text-[10px] text-rose-600 uppercase dark:text-rose-400">
                  Failed
                </div>
              </div>
            </div>

            {summary.failedFiles.length > 0 && (
              <div className="max-h-32 overflow-y-auto rounded-lg border border-rose-500/30 bg-rose-500/5 p-2.5 text-[11px] text-rose-600 dark:text-rose-300">
                {summary.failedFiles.map((f, i) => (
                  <div key={i} className="truncate font-mono">
                    • {f}
                  </div>
                ))}
              </div>
            )}

            <div className="flex justify-end">
              <button
                type="button"
                onClick={() => setOpen(false)}
                className="rounded-xl bg-slate-900 px-5 py-2 text-xs font-semibold text-white transition hover:bg-slate-800 dark:bg-white dark:text-slate-950 dark:hover:bg-slate-200"
              >
                Done
              </button>
            </div>
          </div>
        ) : null}
      </div>
    </div>
  );
};
