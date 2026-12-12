import React, { useMemo, useState } from 'react';
import {
  Download,
  Play,
  Plus,
  RotateCcw,
  Save,
  Square,
  Trash2,
  ChevronDown,
  ChevronRight,
} from 'lucide-react';
import { networkLogsToReplayTargets } from '../shared/loadTest';
import type {
  BrowserProfile,
  LoadTestConfig,
  LoadTestRequestTarget,
  LoadTestRunSummary,
  LoadTestSuite,
  NetworkLogEntry,
} from '../shared/types';

interface LoadTestPanelProps {
  suites: LoadTestSuite[];
  history: LoadTestRunSummary[];
  activeRun: LoadTestRunSummary | null;
  networkLogs: NetworkLogEntry[];
  activeProfile: BrowserProfile;
  onStartRun: (config: LoadTestConfig) => Promise<void>;
  onStopRun: () => Promise<void>;
  onSaveSuite: (suite: LoadTestSuite) => Promise<void>;
  onDeleteSuite: (id: string) => Promise<void>;
  onClearHistory: () => Promise<void>;
  onNotify: (msg: string) => void;
}

const HTTP_METHODS = ['GET', 'POST', 'PUT', 'PATCH', 'DELETE', 'HEAD'];

export const LoadTestPanel: React.FC<LoadTestPanelProps> = ({
  suites,
  history,
  activeRun,
  networkLogs,
  activeProfile,
  onStartRun,
  onStopRun,
  onSaveSuite,
  onDeleteSuite,
  onClearHistory,
  onNotify,
}) => {
  const initialSuite = suites[0];
  const [selectedSuiteId, setSelectedSuiteId] = useState<string>(initialSuite?.id || 'custom');
  const [config, setConfig] = useState<LoadTestConfig>(
    () =>
      initialSuite?.config || {
        suiteName: 'Recorded HTTP Load Suite',
        concurrency: 8,
        totalRequests: 40,
        timeoutMs: 5000,
        delayBetweenRequestsMs: 0,
        respectProfileHeaders: true,
        targets: [],
      },
  );
  const [expandedTargetId, setExpandedTargetId] = useState<string | null>(null);
  const [selectedHistoryId, setSelectedHistoryId] = useState<string | null>(null);
  const [sampleFilter, setSampleFilter] = useState<'all' | '2xx' | '429' | 'errors'>('all');
  const [errorMsg, setErrorMsg] = useState<string | null>(null);
  const [busyAction, setBusyAction] = useState<boolean>(false);

  const isRunning = activeRun?.status === 'running';

  const displayRun = useMemo(() => {
    if (isRunning && activeRun) return activeRun;
    if (selectedHistoryId) {
      const found = history.find((h) => h.id === selectedHistoryId);
      if (found) return found;
    }
    return activeRun || history[0] || null;
  }, [activeRun, history, isRunning, selectedHistoryId]);

  const handleSelectSuite = (suiteId: string) => {
    setSelectedSuiteId(suiteId);
    const found = suites.find((s) => s.id === suiteId);
    if (found) {
      setConfig({
        ...found.config,
        targets: found.config.targets.map((t) => ({ ...t, headers: { ...t.headers } })),
      });
      setErrorMsg(null);
    }
  };

  const handleImportRecordedTraffic = () => {
    setErrorMsg(null);
    const origin = typeof window !== 'undefined' ? window.location.origin : 'http://127.0.0.1:3000';
    const imported = networkLogsToReplayTargets(networkLogs, 25, origin);
    if (imported.length === 0) {
      setErrorMsg('No replayable HTTP requests found yet. Browse a target page first to capture traffic.');
      return;
    }
    setConfig((prev) => ({
      ...prev,
      targets: imported,
    }));
    onNotify(`Imported ${imported.length} recorded HTTP request${imported.length === 1 ? '' : 's'} into replay queue.`);
  };

  const handleAddTarget = () => {
    const origin = typeof window !== 'undefined' ? window.location.origin : 'http://127.0.0.1:3000';
    const next: LoadTestRequestTarget = {
      id: `tgt-${Date.now()}`,
      name: 'Custom Sandbox Endpoint',
      method: 'GET',
      url: `${origin}/api/sandbox/rate-limited`,
      headers: { Accept: 'application/json' },
      enabled: true,
    };
    setConfig((prev) => ({ ...prev, targets: [...prev.targets, next] }));
    setExpandedTargetId(next.id);
  };

  const updateTarget = (id: string, patch: Partial<LoadTestRequestTarget>) => {
    setConfig((prev) => ({
      ...prev,
      targets: prev.targets.map((t) => (t.id === id ? { ...t, ...patch } : t)),
    }));
  };

  const removeTarget = (id: string) => {
    setConfig((prev) => ({
      ...prev,
      targets: prev.targets.filter((t) => t.id !== id),
    }));
  };

  const handleRunOrStop = async () => {
    setErrorMsg(null);
    setBusyAction(true);
    try {
      if (isRunning) {
        await onStopRun();
      } else {
        setSelectedHistoryId(null);
        await onStartRun(config);
      }
    } catch (err) {
      setErrorMsg(err instanceof Error ? err.message : 'Load test execution failed');
    } finally {
      setBusyAction(false);
    }
  };

  const handleSaveSuite = async () => {
    setErrorMsg(null);
    const id = selectedSuiteId && selectedSuiteId !== 'custom' ? selectedSuiteId : `load-suite-${Date.now()}`;
    const name = config.suiteName.trim() || 'Untitled Load Suite';
    try {
      await onSaveSuite({
        id,
        name,
        config: { ...config, suiteName: name },
        updatedAt: new Date().toISOString(),
      });
      setSelectedSuiteId(id);
      onNotify(`Saved load test suite "${name}".`);
    } catch (err) {
      setErrorMsg(err instanceof Error ? err.message : 'Failed to save suite');
    }
  };

  const handleResetSandboxLimiter = async () => {
    try {
      await fetch('/api/sandbox/rate-limited?reset=1', { method: 'POST' });
      onNotify('Reset sandbox rate-limit sliding window.');
    } catch {
      setErrorMsg('Unable to reset sandbox rate limiter.');
    }
  };

  const filteredSamples = useMemo(() => {
    if (!displayRun) return [];
    const list = displayRun.recentSamples || [];
    if (sampleFilter === '2xx') return list.filter((s) => s.status >= 200 && s.status < 300);
    if (sampleFilter === '429') return list.filter((s) => s.status === 429 || s.rateLimited);
    if (sampleFilter === 'errors') return list.filter((s) => s.status === 0 || (s.status >= 400 && s.status !== 429) || Boolean(s.error));
    return list;
  }, [displayRun, sampleFilter]);

  const maxBucketCount = useMemo(() => {
    if (!displayRun) return 1;
    return Math.max(1, ...displayRun.latencyBuckets.map((b) => b.count));
  }, [displayRun]);

  const enabledTargetCount = config.targets.filter((t) => t.enabled).length;
  const progressPct =
    displayRun && displayRun.plannedRequests > 0
      ? Math.min(100, Math.round((displayRun.completedRequests / displayRun.plannedRequests) * 100))
      : 0;

  return (
    <div className="space-y-6">
      {/* Header & Primary Controls */}
      <section className="p-5 rounded-xl border border-slate-200 dark:border-slate-800 bg-white dark:bg-slate-900 space-y-4">
        <div className="flex flex-col xl:flex-row xl:items-center justify-between gap-4">
          <div className="min-w-0">
            <h1 className="font-display text-lg font-semibold text-slate-900 dark:text-slate-100">
              Automated HTTP Load Testing Suite
            </h1>
            <p className="text-xs text-slate-500 dark:text-slate-400 mt-0.5">
              Replay recorded proxy requests or custom endpoints concurrently to measure latency and backend rate limits.
            </p>
          </div>

          <div className="flex flex-wrap xl:flex-nowrap items-center gap-2 shrink-0">
            <button
              type="button"
              onClick={handleImportRecordedTraffic}
              className="inline-flex items-center gap-1.5 px-3 py-2 rounded-lg border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-950 text-xs font-medium text-slate-700 dark:text-slate-200 hover:bg-slate-50 dark:hover:bg-slate-800 whitespace-nowrap shrink-0 transition-colors"
            >
              <Download className="w-3.5 h-3.5" aria-hidden="true" />
              <span>Import Recorded HTTP ({networkLogs.filter((l) => l.method !== 'CONNECT' && !l.blocked).length})</span>
            </button>

            <button
              type="button"
              onClick={() => void handleResetSandboxLimiter()}
              className="inline-flex items-center gap-1.5 px-3 py-2 rounded-lg border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-950 text-xs font-medium text-slate-700 dark:text-slate-200 hover:bg-slate-50 dark:hover:bg-slate-800 whitespace-nowrap shrink-0 transition-colors"
            >
              <RotateCcw className="w-3.5 h-3.5" aria-hidden="true" />
              <span>Reset Limiter</span>
            </button>

            <button
              type="button"
              onClick={() => void handleSaveSuite()}
              className="inline-flex items-center gap-1.5 px-3 py-2 rounded-lg border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-950 text-xs font-medium text-slate-700 dark:text-slate-200 hover:bg-slate-50 dark:hover:bg-slate-800 whitespace-nowrap shrink-0 transition-colors"
            >
              <Save className="w-3.5 h-3.5" aria-hidden="true" />
              <span>Save Suite</span>
            </button>

            <button
              type="button"
              disabled={busyAction}
              onClick={() => void handleRunOrStop()}
              className={`inline-flex items-center gap-1.5 px-4 py-2 rounded-lg text-xs font-semibold text-white whitespace-nowrap shrink-0 transition-colors ${
                isRunning ? 'bg-red-600 hover:bg-red-700' : 'bg-blue-600 hover:bg-blue-700'
              } disabled:opacity-60`}
            >
              {isRunning ? (
                <>
                  <Square className="w-3.5 h-3.5 fill-current" aria-hidden="true" />
                  <span>Stop Run</span>
                </>
              ) : (
                <>
                  <Play className="w-3.5 h-3.5 fill-current" aria-hidden="true" />
                  <span>Run Load Test</span>
                </>
              )}
            </button>
          </div>
        </div>

        {/* Suite Selector & Concurrency Parameters */}
        <div className="grid grid-cols-1 md:grid-cols-2 xl:grid-cols-6 gap-3 pt-3 border-t border-slate-200 dark:border-slate-800">
          <div className="xl:col-span-2">
            <label htmlFor="lt-suite-select" className="block text-xs font-medium text-slate-600 dark:text-slate-400 mb-1">
              Saved Suite
            </label>
            <div className="flex items-center gap-1.5">
              <select
                id="lt-suite-select"
                value={selectedSuiteId}
                onChange={(e) => handleSelectSuite(e.target.value)}
                className="w-full rounded-lg border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-950 px-2.5 py-2 text-xs text-slate-900 dark:text-slate-100"
              >
                {suites.map((s) => (
                  <option key={s.id} value={s.id}>
                    {s.name}
                  </option>
                ))}
                <option value="custom">Custom Replay Queue</option>
              </select>
              {selectedSuiteId !== 'custom' && suites.length > 1 && (
                <button
                  type="button"
                  aria-label="Delete selected suite"
                  onClick={() => void onDeleteSuite(selectedSuiteId)}
                  className="p-2 rounded-lg border border-slate-300 dark:border-slate-700 text-slate-500 hover:text-red-600 hover:border-red-300 dark:hover:border-red-800"
                >
                  <Trash2 className="w-3.5 h-3.5" aria-hidden="true" />
                </button>
              )}
            </div>
          </div>

          <div>
            <label htmlFor="lt-suite-name" className="block text-xs font-medium text-slate-600 dark:text-slate-400 mb-1">
              Run Name
            </label>
            <input
              id="lt-suite-name"
              type="text"
              value={config.suiteName}
              onChange={(e) => setConfig((prev) => ({ ...prev, suiteName: e.target.value }))}
              className="w-full rounded-lg border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-950 px-2.5 py-2 text-xs text-slate-900 dark:text-slate-100"
            />
          </div>

          <div>
            <label htmlFor="lt-concurrency" className="block text-xs font-medium text-slate-600 dark:text-slate-400 mb-1">
              Concurrency (1–50)
            </label>
            <input
              id="lt-concurrency"
              type="number"
              min={1}
              max={50}
              value={config.concurrency}
              onChange={(e) => setConfig((prev) => ({ ...prev, concurrency: Number(e.target.value) || 1 }))}
              className="w-full rounded-lg border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-950 px-2.5 py-2 text-xs tabular-nums text-slate-900 dark:text-slate-100"
            />
          </div>

          <div>
            <label htmlFor="lt-total" className="block text-xs font-medium text-slate-600 dark:text-slate-400 mb-1">
              Total Requests (1–1000)
            </label>
            <input
              id="lt-total"
              type="number"
              min={1}
              max={1000}
              value={config.totalRequests}
              onChange={(e) => setConfig((prev) => ({ ...prev, totalRequests: Number(e.target.value) || 1 }))}
              className="w-full rounded-lg border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-950 px-2.5 py-2 text-xs tabular-nums text-slate-900 dark:text-slate-100"
            />
          </div>

          <div className="grid grid-cols-2 gap-2">
            <div>
              <label htmlFor="lt-timeout" className="block text-xs font-medium text-slate-600 dark:text-slate-400 mb-1">
                Timeout ms
              </label>
              <input
                id="lt-timeout"
                type="number"
                min={500}
                max={30000}
                step={250}
                value={config.timeoutMs}
                onChange={(e) => setConfig((prev) => ({ ...prev, timeoutMs: Number(e.target.value) || 5000 }))}
                className="w-full rounded-lg border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-950 px-2 py-2 text-xs tabular-nums text-slate-900 dark:text-slate-100"
              />
            </div>
            <div>
              <label htmlFor="lt-delay" className="block text-xs font-medium text-slate-600 dark:text-slate-400 mb-1">
                Delay ms
              </label>
              <input
                id="lt-delay"
                type="number"
                min={0}
                max={5000}
                step={25}
                value={config.delayBetweenRequestsMs}
                onChange={(e) =>
                  setConfig((prev) => ({ ...prev, delayBetweenRequestsMs: Math.max(0, Number(e.target.value) || 0) }))
                }
                className="w-full rounded-lg border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-950 px-2 py-2 text-xs tabular-nums text-slate-900 dark:text-slate-100"
              />
            </div>
          </div>
        </div>

        <div className="flex flex-wrap items-center justify-between gap-3 text-xs text-slate-600 dark:text-slate-400">
          <label className="inline-flex items-center gap-2 cursor-pointer select-none">
            <input
              type="checkbox"
              checked={config.respectProfileHeaders}
              onChange={(e) => setConfig((prev) => ({ ...prev, respectProfileHeaders: e.target.checked }))}
              className="rounded border-slate-300 dark:border-slate-700 text-blue-600"
            />
            <span>Inject active profile headers & User-Agent ({activeProfile.name})</span>
          </label>
          <span className="tabular-nums">
            {config.targets.length} target{config.targets.length === 1 ? '' : 's'} · {enabledTargetCount} enabled
          </span>
        </div>

        {errorMsg && (
          <div role="alert" className="px-3 py-2 rounded-lg border border-red-300 dark:border-red-800 bg-red-50 dark:bg-red-950/40 text-xs text-red-700 dark:text-red-300">
            {errorMsg}
          </div>
        )}
      </section>

      {/* Replay Queue Targets */}
      <section className="p-5 rounded-xl border border-slate-200 dark:border-slate-800 bg-white dark:bg-slate-900 space-y-3">
        <div className="flex items-center justify-between gap-4">
          <div>
            <h2 className="text-sm font-semibold text-slate-900 dark:text-slate-100">Replay Targets</h2>
            <p className="text-xs text-slate-500 dark:text-slate-400">
              Workers cycle round-robin across enabled targets. Public URLs and local sandbox routes are permitted.
            </p>
          </div>
          <button
            type="button"
            onClick={handleAddTarget}
            className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-lg border border-slate-300 dark:border-slate-700 text-xs font-medium text-slate-700 dark:text-slate-200 hover:bg-slate-50 dark:hover:bg-slate-800 whitespace-nowrap shrink-0"
          >
            <Plus className="w-3.5 h-3.5" aria-hidden="true" />
            <span>Add Target</span>
          </button>
        </div>

        {config.targets.length === 0 ? (
          <div className="py-8 text-center border border-dashed border-slate-300 dark:border-slate-700 rounded-lg space-y-2">
            <p className="text-xs text-slate-500 dark:text-slate-400">
              No HTTP targets in the replay queue yet. Import captured proxy requests or add a target endpoint.
            </p>
            <div className="flex items-center justify-center gap-2">
              <button
                type="button"
                onClick={handleImportRecordedTraffic}
                className="px-3 py-1.5 rounded-lg bg-blue-600 hover:bg-blue-700 text-white text-xs font-medium"
              >
                Import Recorded HTTP
              </button>
              <button
                type="button"
                onClick={handleAddTarget}
                className="px-3 py-1.5 rounded-lg border border-slate-300 dark:border-slate-700 text-xs font-medium text-slate-700 dark:text-slate-200"
              >
                Add Target
              </button>
            </div>
          </div>
        ) : (
          <div className="divide-y divide-slate-200 dark:divide-slate-800 border border-slate-200 dark:border-slate-800 rounded-lg overflow-hidden">
            {config.targets.map((target) => {
              const expanded = expandedTargetId === target.id;
              return (
                <div key={target.id} className="bg-white dark:bg-slate-950/60">
                  <div className="flex flex-wrap sm:flex-nowrap items-center gap-2 px-3 py-2">
                    <input
                      type="checkbox"
                      checked={target.enabled}
                      aria-label={`Enable ${target.name}`}
                      onChange={(e) => updateTarget(target.id, { enabled: e.target.checked })}
                      className="rounded border-slate-300 dark:border-slate-700 text-blue-600 shrink-0"
                    />
                    <button
                      type="button"
                      onClick={() => setExpandedTargetId(expanded ? null : target.id)}
                      aria-label={`Toggle details for ${target.name}`}
                      className="p-1 text-slate-500 hover:text-slate-800 dark:hover:text-slate-200 shrink-0"
                    >
                      {expanded ? <ChevronDown className="w-3.5 h-3.5" /> : <ChevronRight className="w-3.5 h-3.5" />}
                    </button>
                    <select
                      value={target.method}
                      onChange={(e) => updateTarget(target.id, { method: e.target.value })}
                      className="rounded border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-900 px-2 py-1 text-xs font-mono font-semibold text-slate-800 dark:text-slate-200 shrink-0"
                    >
                      {HTTP_METHODS.map((m) => (
                        <option key={m} value={m}>
                          {m}
                        </option>
                      ))}
                    </select>
                    <input
                      type="text"
                      value={target.url}
                      onChange={(e) => updateTarget(target.id, { url: e.target.value })}
                      placeholder="https://example.com/api/resource"
                      className="flex-1 min-w-[200px] rounded border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-900 px-2.5 py-1 text-xs font-mono text-slate-800 dark:text-slate-100"
                    />
                    <button
                      type="button"
                      onClick={() => removeTarget(target.id)}
                      aria-label={`Remove ${target.url}`}
                      className="p-1.5 text-slate-400 hover:text-red-600 shrink-0"
                    >
                      <Trash2 className="w-3.5 h-3.5" aria-hidden="true" />
                    </button>
                  </div>

                  {expanded && (
                    <div className="px-4 pb-3 pt-1 grid grid-cols-1 md:grid-cols-2 gap-3 border-t border-slate-100 dark:border-slate-800/80 bg-slate-50/70 dark:bg-slate-900/50">
                      <div>
                        <label className="block text-[11px] font-medium text-slate-500 dark:text-slate-400 mb-1">
                          Headers (JSON object)
                        </label>
                        <textarea
                          rows={3}
                          defaultValue={JSON.stringify(target.headers || {}, null, 2)}
                          onBlur={(e) => {
                            try {
                              const parsed = JSON.parse(e.target.value) as Record<string, string>;
                              if (parsed && typeof parsed === 'object') {
                                updateTarget(target.id, { headers: parsed });
                              }
                            } catch {
                              // Keep existing headers if invalid JSON
                            }
                          }}
                          className="w-full rounded border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-950 p-2 text-xs font-mono text-slate-800 dark:text-slate-200"
                        />
                      </div>
                      <div>
                        <label className="block text-[11px] font-medium text-slate-500 dark:text-slate-400 mb-1">
                          Request Body (POST/PUT/PATCH)
                        </label>
                        <textarea
                          rows={3}
                          value={target.body || ''}
                          onChange={(e) => updateTarget(target.id, { body: e.target.value })}
                          placeholder='{"action":"ping"}'
                          className="w-full rounded border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-950 p-2 text-xs font-mono text-slate-800 dark:text-slate-200"
                        />
                      </div>
                    </div>
                  )}
                </div>
              );
            })}
          </div>
        )}
      </section>

      {/* Run Telemetry & Results */}
      {!displayRun ? (
        <section className="p-8 rounded-xl border border-slate-200 dark:border-slate-800 bg-white dark:bg-slate-900 text-center space-y-3">
          <h2 className="text-sm font-semibold text-slate-900 dark:text-slate-100">Ready to Benchmark</h2>
          <p className="text-xs text-slate-500 dark:text-slate-400 max-w-md mx-auto">
            Launch a concurrent load test run to inspect live throughput (RPS), p50/p95/p99 response latencies, and HTTP 429 rate-limit thresholds.
          </p>
          <button
            type="button"
            onClick={() => void handleRunOrStop()}
            className="inline-flex items-center gap-1.5 px-4 py-2 rounded-lg bg-blue-600 hover:bg-blue-700 text-white text-xs font-semibold"
          >
            <Play className="w-3.5 h-3.5 fill-current" aria-hidden="true" />
            <span>Run First Load Test</span>
          </button>
        </section>
      ) : (
        <div className="space-y-6">
          {/* KPI Summary Strip */}
          <section className="p-5 rounded-xl border border-slate-200 dark:border-slate-800 bg-white dark:bg-slate-900 space-y-4">
            <div className="flex flex-wrap items-center justify-between gap-3">
              <div className="flex items-center gap-2.5 text-xs text-slate-600 dark:text-slate-400">
                <span className="font-semibold text-sm text-slate-900 dark:text-slate-100">{displayRun.suiteName}</span>
                <span aria-hidden="true">·</span>
                <span
                  className={`font-medium ${
                    displayRun.status === 'running'
                      ? 'text-blue-600 dark:text-blue-400'
                      : displayRun.status === 'aborted'
                        ? 'text-amber-600 dark:text-amber-400'
                        : 'text-emerald-600 dark:text-emerald-400'
                  }`}
                >
                  {displayRun.status === 'running'
                    ? 'Running'
                    : displayRun.status === 'aborted'
                      ? 'Stopped'
                      : 'Completed'}
                </span>
                <span aria-hidden="true">·</span>
                <span className="tabular-nums">{displayRun.concurrency} workers</span>
                <span aria-hidden="true">·</span>
                <span className="tabular-nums">{(displayRun.elapsedMs / 1000).toFixed(2)}s elapsed</span>
              </div>

              <span className="text-xs font-mono tabular-nums text-slate-500 dark:text-slate-400">
                {displayRun.completedRequests} / {displayRun.plannedRequests} requests ({progressPct}%)
              </span>
            </div>

            {displayRun.status === 'running' && (
              <div className="w-full h-1.5 rounded bg-slate-100 dark:bg-slate-800 overflow-hidden">
                <div
                  className="h-full bg-blue-600 transition-all duration-150"
                  style={{ width: `${progressPct}%` }}
                />
              </div>
            )}

            <div className="grid grid-cols-2 lg:grid-cols-4 gap-4 pt-2 border-t border-slate-200 dark:border-slate-800">
              <div>
                <div className="text-xs text-slate-500 dark:text-slate-400">Throughput</div>
                <div className="mt-1 text-2xl font-bold font-mono tabular-nums text-slate-900 dark:text-slate-100">
                  {displayRun.requestsPerSec.toFixed(1)} <span className="text-xs font-normal text-slate-500">req/s</span>
                </div>
                <div className="mt-0.5 text-xs text-slate-500 dark:text-slate-400 tabular-nums">
                  {displayRun.completedRequests} of {displayRun.plannedRequests} completed
                </div>
              </div>

              <div>
                <div className="text-xs text-slate-500 dark:text-slate-400">p95 Response Time</div>
                <div className="mt-1 text-2xl font-bold font-mono tabular-nums text-slate-900 dark:text-slate-100">
                  {displayRun.p95Ms} <span className="text-xs font-normal text-slate-500">ms</span>
                </div>
                <div className="mt-0.5 text-xs text-slate-500 dark:text-slate-400 font-mono tabular-nums">
                  min {displayRun.minMs} · p50 {displayRun.p50Ms} · p99 {displayRun.p99Ms} · max {displayRun.maxMs}
                </div>
              </div>

              <div>
                <div className="text-xs text-slate-500 dark:text-slate-400">2xx Responses</div>
                <div className="mt-1 text-2xl font-bold font-mono tabular-nums text-emerald-600 dark:text-emerald-400">
                  {displayRun.success2xx}
                </div>
                <div className="mt-0.5 text-xs text-slate-500 dark:text-slate-400 tabular-nums">
                  {displayRun.completedRequests
                    ? `${Math.round((displayRun.success2xx / displayRun.completedRequests) * 100)}% success rate`
                    : '0% success rate'}
                </div>
              </div>

              <div>
                <div className="text-xs text-slate-500 dark:text-slate-400">Rate Limits & Errors</div>
                <div className="mt-1 text-2xl font-bold font-mono tabular-nums text-amber-600 dark:text-amber-400">
                  {displayRun.rateLimited429}{' '}
                  <span className="text-xs font-medium text-slate-500 dark:text-slate-400">429 limited</span>
                </div>
                <div className="mt-0.5 text-xs text-slate-500 dark:text-slate-400 tabular-nums">
                  {displayRun.serverError5xx} 5xx · {displayRun.networkErrors} network errors
                </div>
              </div>
            </div>
          </section>

          {/* Status Breakdown + Latency Histogram */}
          <div className="grid grid-cols-1 lg:grid-cols-2 gap-6">
            <section className="p-5 rounded-xl border border-slate-200 dark:border-slate-800 bg-white dark:bg-slate-900 space-y-3">
              <h3 className="text-sm font-semibold text-slate-900 dark:text-slate-100">HTTP Status Breakdown</h3>
              <div className="grid grid-cols-2 sm:grid-cols-3 gap-2.5">
                {Object.entries(displayRun.statusCounts)
                  .sort((a, b) => b[1] - a[1])
                  .map(([code, count]) => {
                    const is429 = code === '429';
                    const isErr = code === 'ERR' || code.startsWith('5');
                    const is2xx = code.startsWith('2');
                    return (
                      <div
                        key={code}
                        className="px-3 py-2.5 rounded-lg border border-slate-200 dark:border-slate-800 bg-slate-50/70 dark:bg-slate-950/60 flex items-center justify-between gap-2"
                      >
                        <span
                          className={`text-xs font-mono font-semibold ${
                            is429
                              ? 'text-amber-600 dark:text-amber-400'
                              : isErr
                                ? 'text-red-600 dark:text-red-400'
                                : is2xx
                                  ? 'text-emerald-600 dark:text-emerald-400'
                                  : 'text-slate-700 dark:text-slate-300'
                          }`}
                        >
                          {code === '429' ? '429 Limited' : code === '200' ? '200 OK' : code}
                        </span>
                        <span className="text-sm font-bold font-mono tabular-nums text-slate-900 dark:text-slate-100">
                          {count}
                        </span>
                      </div>
                    );
                  })}
              </div>
            </section>

            <section className="p-5 rounded-xl border border-slate-200 dark:border-slate-800 bg-white dark:bg-slate-900 space-y-3">
              <div className="flex items-center justify-between">
                <h3 className="text-sm font-semibold text-slate-900 dark:text-slate-100">Response Latency Distribution</h3>
                <span className="text-xs font-mono tabular-nums text-slate-500">avg {displayRun.avgMs} ms</span>
              </div>
              <div className="space-y-2">
                {displayRun.latencyBuckets.map((bucket) => {
                  const pct = Math.round((bucket.count / maxBucketCount) * 100);
                  return (
                    <div key={bucket.label} className="grid grid-cols-[72px_1fr_44px] items-center gap-3 text-xs">
                      <span className="font-mono text-slate-600 dark:text-slate-400 tabular-nums">{bucket.label}</span>
                      <div className="h-2.5 rounded bg-slate-100 dark:bg-slate-800 overflow-hidden">
                        <div
                          className="h-full bg-blue-600 dark:bg-blue-500 rounded transition-all duration-150"
                          style={{ width: `${bucket.count > 0 ? Math.max(4, pct) : 0}%` }}
                        />
                      </div>
                      <span className="text-right font-mono tabular-nums text-slate-700 dark:text-slate-300">
                        {bucket.count}
                      </span>
                    </div>
                  );
                })}
              </div>
            </section>
          </div>

          {/* Per-Endpoint Breakdown Table */}
          <section className="rounded-xl border border-slate-200 dark:border-slate-800 bg-white dark:bg-slate-900 overflow-hidden">
            <div className="px-5 py-3.5 border-b border-slate-200 dark:border-slate-800">
              <h3 className="text-sm font-semibold text-slate-900 dark:text-slate-100">Per-Endpoint Performance</h3>
            </div>
            <div className="overflow-x-auto">
              <table className="w-full text-left text-xs">
                <thead className="bg-slate-50 dark:bg-slate-950/60 text-slate-500 dark:text-slate-400 border-b border-slate-200 dark:border-slate-800">
                  <tr>
                    <th className="py-2.5 px-4 font-medium">Method</th>
                    <th className="py-2.5 px-4 font-medium">Endpoint URL</th>
                    <th className="py-2.5 px-4 font-medium text-right">Requests</th>
                    <th className="py-2.5 px-4 font-medium text-right">2xx OK</th>
                    <th className="py-2.5 px-4 font-medium text-right">429 Limited</th>
                    <th className="py-2.5 px-4 font-medium text-right">Errors</th>
                    <th className="py-2.5 px-4 font-medium text-right">Avg ms</th>
                    <th className="py-2.5 px-4 font-medium text-right">p95 ms</th>
                    <th className="py-2.5 px-4 font-medium text-right">Max ms</th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-slate-200 dark:divide-slate-800">
                  {displayRun.endpointStats.map((ep) => (
                    <tr key={`${ep.method}-${ep.url}`} className="hover:bg-slate-50/70 dark:hover:bg-slate-800/40">
                      <td className="py-2.5 px-4 font-mono font-semibold text-slate-800 dark:text-slate-200">{ep.method}</td>
                      <td className="py-2.5 px-4 font-mono text-slate-700 dark:text-slate-300 max-w-xs truncate">
                        {ep.url}
                      </td>
                      <td className="py-2.5 px-4 text-right font-mono tabular-nums">{ep.count}</td>
                      <td className="py-2.5 px-4 text-right font-mono tabular-nums text-emerald-600 dark:text-emerald-400">
                        {ep.success2xx}
                      </td>
                      <td className="py-2.5 px-4 text-right font-mono tabular-nums text-amber-600 dark:text-amber-400">
                        {ep.rateLimited429}
                      </td>
                      <td className="py-2.5 px-4 text-right font-mono tabular-nums text-red-600 dark:text-red-400">
                        {ep.errors}
                      </td>
                      <td className="py-2.5 px-4 text-right font-mono tabular-nums">{ep.avgMs}</td>
                      <td className="py-2.5 px-4 text-right font-mono tabular-nums font-semibold">{ep.p95Ms}</td>
                      <td className="py-2.5 px-4 text-right font-mono tabular-nums">{ep.maxMs}</td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          </section>

          {/* Recent Samples & Run History */}
          <div className="grid grid-cols-1 xl:grid-cols-3 gap-6">
            <section className="xl:col-span-2 rounded-xl border border-slate-200 dark:border-slate-800 bg-white dark:bg-slate-900 overflow-hidden">
              <div className="px-5 py-3.5 border-b border-slate-200 dark:border-slate-800 flex flex-wrap items-center justify-between gap-3">
                <h3 className="text-sm font-semibold text-slate-900 dark:text-slate-100">Recent Request Samples</h3>
                <div className="flex items-center gap-1 p-1 rounded-lg bg-slate-100 dark:bg-slate-800">
                  {(
                    [
                      ['all', 'All'],
                      ['2xx', '2xx OK'],
                      ['429', '429 Limited'],
                      ['errors', 'Errors'],
                    ] as const
                  ).map(([val, label]) => (
                    <button
                      key={val}
                      type="button"
                      onClick={() => setSampleFilter(val)}
                      className={`px-2.5 py-1 rounded text-xs font-medium whitespace-nowrap transition-colors ${
                        sampleFilter === val
                          ? 'bg-white dark:bg-slate-900 text-slate-900 dark:text-slate-100 shadow-sm'
                          : 'text-slate-600 dark:text-slate-400 hover:text-slate-900 dark:hover:text-slate-200'
                      }`}
                    >
                      {label}
                    </button>
                  ))}
                </div>
              </div>
              <div className="max-h-72 overflow-auto">
                <table className="w-full text-left text-xs">
                  <thead className="sticky top-0 bg-slate-50 dark:bg-slate-950 text-slate-500 dark:text-slate-400 border-b border-slate-200 dark:border-slate-800">
                    <tr>
                      <th className="py-2 px-4 font-medium">#</th>
                      <th className="py-2 px-4 font-medium">Method</th>
                      <th className="py-2 px-4 font-medium">URL</th>
                      <th className="py-2 px-4 font-medium">Status</th>
                      <th className="py-2 px-4 font-medium text-right">Latency</th>
                      <th className="py-2 px-4 font-medium text-right">Size</th>
                    </tr>
                  </thead>
                  <tbody className="divide-y divide-slate-200 dark:divide-slate-800">
                    {filteredSamples.map((s) => (
                      <tr key={s.seq} className="hover:bg-slate-50/70 dark:hover:bg-slate-800/40">
                        <td className="py-2 px-4 font-mono tabular-nums text-slate-500">{s.seq}</td>
                        <td className="py-2 px-4 font-mono font-semibold">{s.method}</td>
                        <td className="py-2 px-4 font-mono text-slate-700 dark:text-slate-300 max-w-[240px] truncate">
                          {s.url}
                        </td>
                        <td className="py-2 px-4 font-mono">
                          {s.status === 429 ? (
                            <span className="text-amber-600 dark:text-amber-400 font-semibold">
                              429 Rate Limited{s.retryAfter ? ` (Retry ${s.retryAfter}s)` : ''}
                            </span>
                          ) : s.status === 0 || s.error ? (
                            <span className="text-red-600 dark:text-red-400">{s.error || 'Network Error'}</span>
                          ) : (
                            <span
                              className={
                                s.status >= 200 && s.status < 300
                                  ? 'text-emerald-600 dark:text-emerald-400'
                                  : 'text-slate-700 dark:text-slate-300'
                              }
                            >
                              {s.status}
                            </span>
                          )}
                        </td>
                        <td className="py-2 px-4 text-right font-mono tabular-nums">{s.durationMs} ms</td>
                        <td className="py-2 px-4 text-right font-mono tabular-nums text-slate-500">{s.sizeBytes} B</td>
                      </tr>
                    ))}
                    {filteredSamples.length === 0 && (
                      <tr>
                        <td colSpan={6} className="py-6 text-center text-slate-500 dark:text-slate-400">
                          No request samples match the selected filter.
                        </td>
                      </tr>
                    )}
                  </tbody>
                </table>
              </div>
            </section>

            {/* Saved History */}
            <section className="rounded-xl border border-slate-200 dark:border-slate-800 bg-white dark:bg-slate-900 overflow-hidden flex flex-col">
              <div className="px-5 py-3.5 border-b border-slate-200 dark:border-slate-800 flex items-center justify-between gap-2">
                <h3 className="text-sm font-semibold text-slate-900 dark:text-slate-100">Run History</h3>
                {history.length > 0 && (
                  <button
                    type="button"
                    onClick={() => void onClearHistory()}
                    className="text-xs text-slate-500 hover:text-red-600 whitespace-nowrap"
                  >
                    Clear History
                  </button>
                )}
              </div>
              <div className="divide-y divide-slate-200 dark:divide-slate-800 max-h-72 overflow-auto flex-1">
                {history.length === 0 ? (
                  <p className="p-5 text-xs text-slate-500 dark:text-slate-400">
                    Completed load test runs are encrypted and stored in the local vault here.
                  </p>
                ) : (
                  history.map((run) => {
                    const selected = displayRun?.id === run.id;
                    return (
                      <button
                        key={run.id}
                        type="button"
                        onClick={() => setSelectedHistoryId(run.id)}
                        className={`w-full text-left px-4 py-3 transition-colors ${
                          selected
                            ? 'bg-blue-50/70 dark:bg-blue-950/30'
                            : 'hover:bg-slate-50 dark:hover:bg-slate-800/40'
                        }`}
                      >
                        <div className="flex items-center justify-between gap-2">
                          <span className="text-xs font-semibold text-slate-900 dark:text-slate-100 truncate">
                            {run.suiteName}
                          </span>
                          <span className="text-[11px] font-mono tabular-nums text-slate-500 shrink-0">
                            {run.requestsPerSec.toFixed(1)} rps
                          </span>
                        </div>
                        <div className="mt-1 flex items-center gap-2 text-[11px] font-mono tabular-nums text-slate-500 dark:text-slate-400">
                          <span>p95 {run.p95Ms}ms</span>
                          <span aria-hidden="true">·</span>
                          <span className="text-emerald-600 dark:text-emerald-400">{run.success2xx} OK</span>
                          <span aria-hidden="true">·</span>
                          <span className="text-amber-600 dark:text-amber-400">{run.rateLimited429} 429</span>
                        </div>
                      </button>
                    );
                  })
                )}
              </div>
            </section>
          </div>
        </div>
      )}
    </div>
  );
};
