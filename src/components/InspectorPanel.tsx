import React, { useMemo, useState } from 'react';
import { Trash2, Plus, RefreshCw, Search, Network, Cookie, Terminal } from 'lucide-react';
import type { ConsoleLogEntry, CookieItem, NetworkLogEntry } from '../shared/types';

interface InspectorPanelProps {
  networkLogs: NetworkLogEntry[];
  consoleLogs: ConsoleLogEntry[];
  cookies: CookieItem[];
  proxyPort: number;
  upstreamLabel: string;
  onRefreshCookies: () => void;
  onAddCookie: (cookie: CookieItem) => Promise<void>;
  onDeleteCookie: (name: string, domain: string, path: string) => Promise<void>;
  onClearCookies: () => Promise<void>;
  onClearLogs: (target: 'network' | 'console') => void;
}

export const InspectorPanel: React.FC<InspectorPanelProps> = ({
  networkLogs,
  consoleLogs,
  cookies,
  proxyPort,
  upstreamLabel,
  onRefreshCookies,
  onAddCookie,
  onDeleteCookie,
  onClearCookies,
  onClearLogs,
}) => {
  const [subTab, setSubTab] = useState<'network' | 'cookies' | 'console'>('network');
  const [search, setSearch] = useState('');
  const [methodFilter, setMethodFilter] = useState<string>('ALL');
  const [selectedLog, setSelectedLog] = useState<NetworkLogEntry | null>(null);
  const [consoleLevel, setConsoleLevel] = useState<string>('ALL');

  // New Cookie Form
  const [cookieName, setCookieName] = useState('');
  const [cookieValue, setCookieValue] = useState('');
  const [cookieDomain, setCookieDomain] = useState('127.0.0.1');
  const [cookiePath, setCookiePath] = useState('/');

  const filteredNetwork = useMemo(() => {
    return networkLogs.filter((entry) => {
      if (methodFilter !== 'ALL' && entry.method !== methodFilter) return false;
      if (!search.trim()) return true;
      const q = search.toLowerCase();
      return (
        entry.url.toLowerCase().includes(q) ||
        entry.host.toLowerCase().includes(q) ||
        String(entry.status).includes(q)
      );
    });
  }, [networkLogs, methodFilter, search]);

  const filteredCookies = useMemo(() => {
    if (!search.trim()) return cookies;
    const q = search.toLowerCase();
    return cookies.filter(
      (c) =>
        c.name.toLowerCase().includes(q) ||
        c.value.toLowerCase().includes(q) ||
        c.domain.toLowerCase().includes(q),
    );
  }, [cookies, search]);

  const filteredConsole = useMemo(() => {
    return consoleLogs.filter((c) => {
      if (consoleLevel !== 'ALL' && c.level !== consoleLevel) return false;
      if (!search.trim()) return true;
      const q = search.toLowerCase();
      return c.message.toLowerCase().includes(q) || c.source.toLowerCase().includes(q);
    });
  }, [consoleLogs, consoleLevel, search]);

  const handleCreateCookie = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!cookieName.trim()) return;
    await onAddCookie({
      name: cookieName.trim(),
      value: cookieValue,
      domain: cookieDomain.trim() || '127.0.0.1',
      path: cookiePath.trim() || '/',
      sameSite: 'Lax',
    });
    setCookieName('');
    setCookieValue('');
  };

  return (
    <section
      aria-label="Real-time Inspector"
      className="border border-slate-200 dark:border-slate-800 rounded-xl bg-white dark:bg-slate-900 overflow-hidden"
    >
      {/* Inspector Header Tabs */}
      <div className="px-3 py-2 border-b border-slate-200 dark:border-slate-800 bg-slate-50 dark:bg-slate-950/70 flex flex-wrap items-center justify-between gap-3">
        <div className="flex items-center gap-1 p-0.5 rounded-lg bg-slate-200/70 dark:bg-slate-800">
          <button
            type="button"
            onClick={() => setSubTab('network')}
            className={`inline-flex items-center gap-1.5 px-3 py-1.5 rounded-md text-xs font-medium whitespace-nowrap transition-colors ${
              subTab === 'network'
                ? 'bg-white dark:bg-slate-900 text-slate-900 dark:text-white shadow-sm'
                : 'text-slate-600 dark:text-slate-400 hover:text-slate-900 dark:hover:text-slate-200'
            }`}
          >
            <Network className="w-3.5 h-3.5" aria-hidden="true" />
            <span>Network ({networkLogs.length})</span>
          </button>
          <button
            type="button"
            onClick={() => {
              setSubTab('cookies');
              onRefreshCookies();
            }}
            className={`inline-flex items-center gap-1.5 px-3 py-1.5 rounded-md text-xs font-medium whitespace-nowrap transition-colors ${
              subTab === 'cookies'
                ? 'bg-white dark:bg-slate-900 text-slate-900 dark:text-white shadow-sm'
                : 'text-slate-600 dark:text-slate-400 hover:text-slate-900 dark:hover:text-slate-200'
            }`}
          >
            <Cookie className="w-3.5 h-3.5" aria-hidden="true" />
            <span>Cookies ({cookies.length})</span>
          </button>
          <button
            type="button"
            onClick={() => setSubTab('console')}
            className={`inline-flex items-center gap-1.5 px-3 py-1.5 rounded-md text-xs font-medium whitespace-nowrap transition-colors ${
              subTab === 'console'
                ? 'bg-white dark:bg-slate-900 text-slate-900 dark:text-white shadow-sm'
                : 'text-slate-600 dark:text-slate-400 hover:text-slate-900 dark:hover:text-slate-200'
            }`}
          >
            <Terminal className="w-3.5 h-3.5" aria-hidden="true" />
            <span>Console ({consoleLogs.length})</span>
          </button>
        </div>

        <div className="flex flex-wrap items-center gap-2">
          <span className="text-xs text-slate-500 dark:text-slate-400 tabular-nums">
            Middleman 127.0.0.1:{proxyPort} · {upstreamLabel}
          </span>
          <div className="relative">
            <Search className="w-3.5 h-3.5 text-slate-400 absolute left-2.5 top-1/2 -translate-y-1/2" aria-hidden="true" />
            <input
              type="text"
              aria-label="Filter inspector entries"
              value={search}
              onChange={(e) => setSearch(e.target.value)}
              placeholder="Filter..."
              className="pl-8 pr-2.5 py-1.5 w-44 rounded-lg border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-900 text-xs text-slate-900 dark:text-slate-100"
            />
          </div>
          {subTab === 'network' && (
            <>
              <select
                aria-label="Filter HTTP method"
                value={methodFilter}
                onChange={(e) => setMethodFilter(e.target.value)}
                className="rounded-lg border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-900 px-2 py-1.5 text-xs"
              >
                <option value="ALL">All Methods</option>
                <option value="GET">GET</option>
                <option value="POST">POST</option>
                <option value="CONNECT">CONNECT</option>
              </select>
              <button
                type="button"
                onClick={() => {
                  setSelectedLog(null);
                  onClearLogs('network');
                }}
                className="inline-flex items-center gap-1 px-2.5 py-1.5 rounded-lg border border-slate-300 dark:border-slate-700 text-xs text-slate-600 dark:text-slate-300 hover:bg-slate-100 dark:hover:bg-slate-800"
              >
                <Trash2 className="w-3.5 h-3.5" aria-hidden="true" />
                <span>Clear</span>
              </button>
            </>
          )}
          {subTab === 'cookies' && (
            <div className="flex items-center gap-1.5">
              <button
                type="button"
                onClick={onRefreshCookies}
                className="inline-flex items-center gap-1 px-2.5 py-1.5 rounded-lg border border-slate-300 dark:border-slate-700 text-xs text-slate-700 dark:text-slate-200 hover:bg-slate-100 dark:hover:bg-slate-800"
              >
                <RefreshCw className="w-3.5 h-3.5" aria-hidden="true" />
                <span>Sync</span>
              </button>
              <button
                type="button"
                onClick={() => void onClearCookies()}
                className="inline-flex items-center gap-1 px-2.5 py-1.5 rounded-lg border border-red-300 dark:border-red-800 text-xs text-red-600 dark:text-red-400 hover:bg-red-50 dark:hover:bg-red-950/40"
              >
                <Trash2 className="w-3.5 h-3.5" aria-hidden="true" />
                <span>Clear All</span>
              </button>
            </div>
          )}
          {subTab === 'console' && (
            <>
              <select
                aria-label="Filter log level"
                value={consoleLevel}
                onChange={(e) => setConsoleLevel(e.target.value)}
                className="rounded-lg border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-900 px-2 py-1.5 text-xs"
              >
                <option value="ALL">All Levels</option>
                <option value="info">Info</option>
                <option value="warn">Warn</option>
                <option value="error">Error</option>
              </select>
              <button
                type="button"
                onClick={() => onClearLogs('console')}
                className="inline-flex items-center gap-1 px-2.5 py-1.5 rounded-lg border border-slate-300 dark:border-slate-700 text-xs text-slate-600 dark:text-slate-300 hover:bg-slate-100 dark:hover:bg-slate-800"
              >
                <Trash2 className="w-3.5 h-3.5" aria-hidden="true" />
                <span>Clear</span>
              </button>
            </>
          )}
        </div>
      </div>

      {/* SubTab 1: Real-Time Network Traffic */}
      {subTab === 'network' && (
        <div className="grid grid-cols-1 lg:grid-cols-12 divide-y lg:divide-y-0 lg:divide-x divide-slate-200 dark:divide-slate-800">
          <div className={`${selectedLog ? 'lg:col-span-7' : 'lg:col-span-12'} max-h-72 overflow-auto`}>
            {filteredNetwork.length === 0 ? (
              <div className="p-8 text-center text-xs text-slate-500 dark:text-slate-400">
                No HTTP traffic captured yet. Navigate inside the built-in browser to inspect middleman proxy requests.
              </div>
            ) : (
              <table className="w-full text-left border-collapse text-xs">
                <thead className="sticky top-0 bg-slate-50 dark:bg-slate-950 border-b border-slate-200 dark:border-slate-800 text-slate-500 dark:text-slate-400">
                  <tr>
                    <th className="py-2 px-3 font-medium">Method</th>
                    <th className="py-2 px-3 font-medium">Status</th>
                    <th className="py-2 px-3 font-medium">Host & Path</th>
                    <th className="py-2 px-3 font-medium">Route</th>
                    <th className="py-2 px-3 font-medium text-right">Time</th>
                    <th className="py-2 px-3 font-medium text-right">Size</th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-slate-100 dark:divide-slate-800/80 font-mono">
                  {filteredNetwork.map((entry) => {
                    const isSelected = selectedLog?.id === entry.id;
                    const statusColor = entry.blocked
                      ? 'text-red-600 dark:text-red-400'
                      : entry.status >= 400
                        ? 'text-red-600 dark:text-red-400'
                        : entry.status >= 300
                          ? 'text-amber-600 dark:text-amber-400'
                          : 'text-emerald-600 dark:text-emerald-400';
                    return (
                      <tr
                        key={entry.id}
                        className={`cursor-pointer transition-colors ${
                          isSelected
                            ? 'bg-blue-50 dark:bg-blue-950/40'
                            : 'hover:bg-slate-50 dark:hover:bg-slate-800/60'
                        }`}
                      >
                        <td className="py-2 px-3 font-semibold text-slate-800 dark:text-slate-200">
                          <button
                            type="button"
                            onClick={() => setSelectedLog(entry)}
                            className="text-left w-full focus-visible:outline-2 focus-visible:outline-blue-600"
                          >
                            {entry.method}
                          </button>
                        </td>
                        <td className={`py-2 px-3 font-semibold tabular-nums ${statusColor}`}>
                          {entry.status} {entry.blocked ? 'Blocked' : ''}
                        </td>
                        <td className="py-2 px-3 max-w-[260px] truncate text-slate-700 dark:text-slate-300">
                          <button
                            type="button"
                            onClick={() => setSelectedLog(entry)}
                            className="text-left w-full truncate"
                            title={entry.url}
                          >
                            {entry.host}
                            {entry.path}
                          </button>
                        </td>
                        <td className="py-2 px-3 text-slate-500 dark:text-slate-400 whitespace-nowrap">
                          {entry.route}
                          {entry.pluginTags && entry.pluginTags.length > 0 && ` · ${entry.pluginTags.join(', ')}`}
                        </td>
                        <td className="py-2 px-3 text-right tabular-nums text-slate-600 dark:text-slate-400">
                          {entry.durationMs}ms
                        </td>
                        <td className="py-2 px-3 text-right tabular-nums text-slate-600 dark:text-slate-400">
                          {entry.sizeBytes}B
                        </td>
                      </tr>
                    );
                  })}
                </tbody>
              </table>
            )}
          </div>

          {selectedLog && (
            <div className="lg:col-span-5 max-h-72 overflow-auto p-3 space-y-3 bg-slate-50/50 dark:bg-slate-950/40 text-xs">
              <div className="flex items-center justify-between gap-2">
                <div className="font-mono font-semibold text-slate-900 dark:text-slate-100 truncate">
                  {selectedLog.method} {selectedLog.url}
                </div>
                <button
                  type="button"
                  onClick={() => setSelectedLog(null)}
                  className="text-xs text-slate-500 hover:text-slate-900 dark:hover:text-white shrink-0"
                >
                  Close
                </button>
              </div>
              <div className="text-slate-500 dark:text-slate-400 font-mono">
                Status: {selectedLog.status} {selectedLog.statusText} · Route: {selectedLog.route}
              </div>
              <div>
                <div className="font-semibold text-slate-700 dark:text-slate-300 mb-1">Request Headers</div>
                <pre className="p-2 rounded-lg bg-slate-100 dark:bg-slate-950 border border-slate-200 dark:border-slate-800 overflow-x-auto text-[11px]">
                  {JSON.stringify(selectedLog.requestHeaders, null, 2)}
                </pre>
              </div>
              <div>
                <div className="font-semibold text-slate-700 dark:text-slate-300 mb-1">Response Headers</div>
                <pre className="p-2 rounded-lg bg-slate-100 dark:bg-slate-950 border border-slate-200 dark:border-slate-800 overflow-x-auto text-[11px]">
                  {JSON.stringify(selectedLog.responseHeaders, null, 2)}
                </pre>
              </div>
              {selectedLog.responseBodySnippet && (
                <div>
                  <div className="font-semibold text-slate-700 dark:text-slate-300 mb-1">Response Preview</div>
                  <pre className="p-2 rounded-lg bg-slate-100 dark:bg-slate-950 border border-slate-200 dark:border-slate-800 overflow-x-auto text-[11px] max-h-36">
                    {selectedLog.responseBodySnippet}
                  </pre>
                </div>
              )}
            </div>
          )}
        </div>
      )}

      {/* SubTab 2: Live Cookie Manager */}
      {subTab === 'cookies' && (
        <div className="p-3 space-y-3">
          <form onSubmit={handleCreateCookie} className="grid grid-cols-1 sm:grid-cols-5 gap-2 items-end">
            <div>
              <label htmlFor="ck-name" className="block text-[11px] font-medium text-slate-500 mb-1">
                Cookie Name
              </label>
              <input
                id="ck-name"
                type="text"
                value={cookieName}
                onChange={(e) => setCookieName(e.target.value)}
                placeholder="session_override"
                className="w-full rounded-lg border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-950 px-2.5 py-1.5 text-xs font-mono"
              />
            </div>
            <div>
              <label htmlFor="ck-value" className="block text-[11px] font-medium text-slate-500 mb-1">
                Value
              </label>
              <input
                id="ck-value"
                type="text"
                value={cookieValue}
                onChange={(e) => setCookieValue(e.target.value)}
                placeholder="qa-token-123"
                className="w-full rounded-lg border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-950 px-2.5 py-1.5 text-xs font-mono"
              />
            </div>
            <div>
              <label htmlFor="ck-domain" className="block text-[11px] font-medium text-slate-500 mb-1">
                Domain
              </label>
              <input
                id="ck-domain"
                type="text"
                value={cookieDomain}
                onChange={(e) => setCookieDomain(e.target.value)}
                className="w-full rounded-lg border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-950 px-2.5 py-1.5 text-xs font-mono"
              />
            </div>
            <div>
              <label htmlFor="ck-path" className="block text-[11px] font-medium text-slate-500 mb-1">
                Path
              </label>
              <input
                id="ck-path"
                type="text"
                value={cookiePath}
                onChange={(e) => setCookiePath(e.target.value)}
                className="w-full rounded-lg border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-950 px-2.5 py-1.5 text-xs font-mono"
              />
            </div>
            <button
              type="submit"
              className="inline-flex items-center justify-center gap-1.5 px-3 py-1.5 rounded-lg bg-blue-600 hover:bg-blue-700 text-white text-xs font-semibold"
            >
              <Plus className="w-3.5 h-3.5" aria-hidden="true" />
              <span>Set Cookie</span>
            </button>
          </form>

          <div className="max-h-56 overflow-auto border border-slate-200 dark:border-slate-800 rounded-lg">
            {filteredCookies.length === 0 ? (
              <div className="p-6 text-center text-xs text-slate-500">
                No cookies stored in the active Chromium profile yet.
              </div>
            ) : (
              <table className="w-full text-left border-collapse text-xs font-mono">
                <thead className="bg-slate-50 dark:bg-slate-950 border-b border-slate-200 dark:border-slate-800 text-slate-500">
                  <tr>
                    <th className="py-2 px-3 font-medium">Name</th>
                    <th className="py-2 px-3 font-medium">Value</th>
                    <th className="py-2 px-3 font-medium">Domain · Path</th>
                    <th className="py-2 px-3 font-medium">Flags</th>
                    <th className="py-2 px-3 font-medium text-right">Action</th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-slate-100 dark:divide-slate-800">
                  {filteredCookies.map((c) => (
                    <tr key={`${c.name}-${c.domain}-${c.path}`}>
                      <td className="py-2 px-3 font-semibold">{c.name}</td>
                      <td className="py-2 px-3 max-w-[200px] truncate">{c.value}</td>
                      <td className="py-2 px-3 text-slate-500">
                        {c.domain} · {c.path}
                      </td>
                      <td className="py-2 px-3 text-slate-500">
                        {[c.httpOnly ? 'HttpOnly' : '', c.secure ? 'Secure' : '', c.sameSite || 'Lax']
                          .filter(Boolean)
                          .join(' · ')}
                      </td>
                      <td className="py-2 px-3 text-right">
                        <button
                          type="button"
                          onClick={() => void onDeleteCookie(c.name, c.domain, c.path)}
                          aria-label={`Delete cookie ${c.name}`}
                          className="text-red-600 dark:text-red-400 hover:underline text-xs"
                        >
                          Delete
                        </button>
                      </td>
                    </tr>
                  ))}
                </tbody>
              </table>
            )}
          </div>
        </div>
      )}

      {/* SubTab 3: Console & Debug Logs */}
      {subTab === 'console' && (
        <div className="max-h-72 overflow-auto divide-y divide-slate-100 dark:divide-slate-800 font-mono text-xs">
          {filteredConsole.length === 0 ? (
            <div className="p-8 text-center text-slate-500 font-sans">
              No browser console, macro, or proxy debug messages yet.
            </div>
          ) : (
            filteredConsole.map((log) => (
              <div key={log.id} className="px-3 py-2 flex items-start gap-3">
                <span className="text-slate-400 shrink-0 tabular-nums">
                  {new Date(log.timestamp).toLocaleTimeString()}
                </span>
                <span
                  className={`shrink-0 font-semibold w-12 ${
                    log.level === 'error'
                      ? 'text-red-600 dark:text-red-400'
                      : log.level === 'warn'
                        ? 'text-amber-600 dark:text-amber-400'
                        : 'text-blue-600 dark:text-blue-400'
                  }`}
                >
                  {log.level.toUpperCase()}
                </span>
                <span className="text-slate-500 shrink-0 w-16">{log.source}</span>
                <span className="text-slate-800 dark:text-slate-200 break-all">{log.message}</span>
              </div>
            ))
          )}
        </div>
      )}
    </section>
  );
};
