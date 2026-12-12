import React, { useState } from 'react';
import { Download, Trash2, Film } from 'lucide-react';
import type { SessionRecordingMeta } from '../shared/types';

interface RecordingsPanelProps {
  recordings: SessionRecordingMeta[];
  onDeleteRecording: (id: string) => Promise<void>;
}

export const RecordingsPanel: React.FC<RecordingsPanelProps> = ({ recordings, onDeleteRecording }) => {
  const [selectedId, setSelectedId] = useState<string>(recordings[0]?.id || '');
  const active = recordings.find((r) => r.id === selectedId) || recordings[0] || null;

  return (
    <div className="space-y-6">
      <div className="border-b border-slate-200 dark:border-slate-800 pb-4">
        <h1 className="text-xl font-bold text-slate-900 dark:text-slate-100">Session Video Recordings</h1>
        <p className="text-sm text-slate-600 dark:text-slate-400">
          Review and download .webm session videos captured directly from the live Chromium testing viewport.
        </p>
      </div>

      {recordings.length === 0 ? (
        <div className="p-12 rounded-xl border border-slate-200 dark:border-slate-800 bg-white dark:bg-slate-900 text-center space-y-2">
          <Film className="w-8 h-8 mx-auto text-slate-400" aria-hidden="true" />
          <div className="text-sm font-semibold text-slate-800 dark:text-slate-200">No session videos recorded yet</div>
          <p className="text-xs text-slate-500">
            Click Record Session in the top bar while running manual or automated tests to save a video clip.
          </p>
        </div>
      ) : (
        <div className="grid grid-cols-1 lg:grid-cols-12 gap-6">
          <div className="lg:col-span-5 space-y-2">
            {recordings.map((rec) => {
              const isSelected = active?.id === rec.id;
              return (
                <div
                  key={rec.id}
                  className={`p-3.5 rounded-xl border transition-colors ${
                    isSelected
                      ? 'border-blue-500 bg-blue-50/40 dark:bg-blue-950/20'
                      : 'border-slate-200 dark:border-slate-800 bg-white dark:bg-slate-900'
                  }`}
                >
                  <div className="flex items-start justify-between gap-2">
                    <button
                      type="button"
                      onClick={() => setSelectedId(rec.id)}
                      className="text-left flex-1 min-w-0"
                    >
                      <div className="text-xs font-bold text-slate-900 dark:text-slate-100 truncate">{rec.title}</div>
                      <div className="text-[11px] text-slate-500 dark:text-slate-400 mt-1 tabular-nums">
                        {rec.profileName} · {(rec.durationMs / 1000).toFixed(1)}s · {Math.round(rec.sizeBytes / 1024)} KB
                      </div>
                    </button>
                    <div className="flex items-center gap-1.5 shrink-0">
                      {rec.dataUrl && (
                        <a
                          href={rec.dataUrl}
                          download={`${rec.id}.webm`}
                          aria-label={`Download ${rec.title}`}
                          className="p-1.5 rounded-lg border border-slate-300 dark:border-slate-700 text-slate-600 dark:text-slate-300 hover:bg-slate-100 dark:hover:bg-slate-800"
                        >
                          <Download className="w-3.5 h-3.5" />
                        </a>
                      )}
                      <button
                        type="button"
                        aria-label={`Delete recording ${rec.title}`}
                        onClick={() => void onDeleteRecording(rec.id)}
                        className="p-1.5 rounded-lg border border-red-200 dark:border-red-900 text-red-500"
                      >
                        <Trash2 className="w-3.5 h-3.5" />
                      </button>
                    </div>
                  </div>
                </div>
              );
            })}
          </div>

          <div className="lg:col-span-7 p-4 rounded-xl border border-slate-200 dark:border-slate-800 bg-white dark:bg-slate-900">
            {active?.dataUrl ? (
              <div className="space-y-3">
                <div className="flex items-center justify-between text-xs">
                  <span className="font-bold text-slate-900 dark:text-slate-100">{active.title}</span>
                  <span className="text-slate-500 font-mono">{active.targetUrl}</span>
                </div>
                <video
                  key={active.id}
                  src={active.dataUrl}
                  controls
                  className="w-full rounded-lg border border-slate-200 dark:border-slate-800 bg-black max-h-[420px]"
                />
              </div>
            ) : (
              <div className="p-8 text-center text-xs text-slate-500">Select a recording to inspect playback.</div>
            )}
          </div>
        </div>
      )}
    </div>
  );
};
