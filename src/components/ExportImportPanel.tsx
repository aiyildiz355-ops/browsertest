import React, { useState } from 'react';
import { Download, Upload } from 'lucide-react';
import type { ExportBundle } from '../shared/types';

interface ExportImportPanelProps {
  onExport: (passphrase?: string) => Promise<ExportBundle>;
  onImport: (bundle: unknown, passphrase?: string) => Promise<void>;
}

export const ExportImportPanel: React.FC<ExportImportPanelProps> = ({ onExport, onImport }) => {
  const [exportPassphrase, setExportPassphrase] = useState('');
  const [importPassphrase, setImportPassphrase] = useState('');
  const [importText, setImportText] = useState('');
  const [statusMsg, setStatusMsg] = useState<string | null>(null);

  const handleDownloadExport = async (encrypted: boolean) => {
    try {
      const bundle = await onExport(encrypted ? exportPassphrase : undefined);
      const json = JSON.stringify(bundle, null, 2);
      const blob = new Blob([json], { type: 'application/json' });
      const url = URL.createObjectURL(blob);
      const a = document.createElement('a');
      a.href = url;
      a.download = encrypted ? 'prismqa-encrypted-bundle.json' : 'prismqa-workspace-config.json';
      a.click();
      URL.revokeObjectURL(url);
      setStatusMsg(encrypted ? 'Exported AES-256-GCM encrypted bundle.' : 'Exported workspace JSON configuration.');
    } catch (err) {
      setStatusMsg(err instanceof Error ? err.message : 'Export failed');
    }
  };

  const handleFilePick = async (e: React.ChangeEvent<HTMLInputElement>) => {
    const file = e.target.files?.[0];
    if (!file) return;
    const text = await file.text();
    setImportText(text);
  };

  const handleImportSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    try {
      const parsed = JSON.parse(importText);
      await onImport(parsed, importPassphrase || undefined);
      setStatusMsg('Configuration and profiles imported successfully.');
    } catch (err) {
      setStatusMsg(err instanceof Error ? err.message : 'Invalid JSON or passphrase');
    }
  };

  return (
    <div className="space-y-6">
      <div className="border-b border-slate-200 dark:border-slate-800 pb-4">
        <h1 className="text-xl font-bold text-slate-900 dark:text-slate-100">Export & Import Configurations</h1>
        <p className="text-sm text-slate-600 dark:text-slate-400">
          Port browser profiles, privacy rules, plugins, and test suites across environments as plain or encrypted
          JSON.
        </p>
      </div>

      {statusMsg && (
        <div className="px-4 py-2.5 rounded-lg border border-blue-200 dark:border-blue-800 bg-blue-50 dark:bg-blue-950/40 text-xs text-blue-900 dark:text-blue-200">
          {statusMsg}
        </div>
      )}

      <div className="grid grid-cols-1 lg:grid-cols-2 gap-6">
        <section className="p-5 rounded-xl border border-slate-200 dark:border-slate-800 bg-white dark:bg-slate-900 space-y-4">
          <h2 className="text-sm font-bold text-slate-900 dark:text-slate-100">Export Workspace Bundle</h2>
          <p className="text-xs text-slate-600 dark:text-slate-400">
            Includes all browser profiles, saved sessions, custom headers, macro suites, and plugins.
          </p>
          <div>
            <label htmlFor="exp-pass" className="block text-xs text-slate-500 mb-1">
              Optional Encryption Passphrase (for encrypted bundle)
            </label>
            <input
              id="exp-pass"
              type="password"
              value={exportPassphrase}
              onChange={(e) => setExportPassphrase(e.target.value)}
              placeholder="Leave blank for plain JSON"
              className="w-full rounded-lg border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-950 px-3 py-2 text-xs"
            />
          </div>
          <div className="flex flex-wrap gap-2">
            <button
              type="button"
              onClick={() => void handleDownloadExport(false)}
              className="inline-flex items-center gap-1.5 px-4 py-2 rounded-lg bg-blue-600 hover:bg-blue-700 text-white text-xs font-semibold"
            >
              <Download className="w-3.5 h-3.5" aria-hidden="true" />
              <span>Download Plain JSON</span>
            </button>
            <button
              type="button"
              disabled={!exportPassphrase.trim()}
              onClick={() => void handleDownloadExport(true)}
              className="inline-flex items-center gap-1.5 px-4 py-2 rounded-lg border border-slate-300 dark:border-slate-700 text-xs font-semibold disabled:opacity-50"
            >
              <Download className="w-3.5 h-3.5" aria-hidden="true" />
              <span>Download Encrypted JSON</span>
            </button>
          </div>
        </section>

        <section className="p-5 rounded-xl border border-slate-200 dark:border-slate-800 bg-white dark:bg-slate-900 space-y-4">
          <h2 className="text-sm font-bold text-slate-900 dark:text-slate-100">Import Configuration</h2>
          <form onSubmit={handleImportSubmit} className="space-y-3">
            <div>
              <label htmlFor="imp-file" className="block text-xs text-slate-500 mb-1">
                Load JSON File
              </label>
              <input
                id="imp-file"
                type="file"
                accept=".json,application/json"
                onChange={(e) => void handleFilePick(e)}
                className="block w-full text-xs text-slate-600 dark:text-slate-300"
              />
            </div>
            <div>
              <label htmlFor="imp-json" className="block text-xs text-slate-500 mb-1">
                Configuration JSON Payload
              </label>
              <textarea
                id="imp-json"
                rows={5}
                value={importText}
                onChange={(e) => setImportText(e.target.value)}
                placeholder='{"schemaVersion": 1, ...}'
                className="w-full rounded-lg border border-slate-300 dark:border-slate-700 bg-slate-950 text-slate-100 p-2.5 text-xs font-mono"
              />
            </div>
            <div>
              <label htmlFor="imp-pass" className="block text-xs text-slate-500 mb-1">
                Decryption Passphrase (if importing encrypted bundle)
              </label>
              <input
                id="imp-pass"
                type="password"
                value={importPassphrase}
                onChange={(e) => setImportPassphrase(e.target.value)}
                className="w-full rounded-lg border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-950 px-3 py-2 text-xs"
              />
            </div>
            <button
              type="submit"
              disabled={!importText.trim()}
              className="inline-flex items-center gap-1.5 px-4 py-2 rounded-lg bg-slate-900 dark:bg-slate-100 text-white dark:text-slate-900 text-xs font-semibold disabled:opacity-50"
            >
              <Upload className="w-3.5 h-3.5" aria-hidden="true" />
              <span>Validate & Import</span>
            </button>
          </form>
        </section>
      </div>
    </div>
  );
};
