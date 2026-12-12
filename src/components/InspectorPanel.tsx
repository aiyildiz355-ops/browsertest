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
      className="panel-chrome overflow-hidden"
    >
      {/* Inspector Header Tabs */}
      <div className="px-3 border-b-2 border-[var(--border-strong)] bg-[var(--surface-deep)] flex flex-wrap items-center justify-between gap-3">
        <div className="flex items-end gap-1 pt-1">
          <button
            type="button"
            onClick={() => setSubTab('network')}
            className={`inline-flex items-center gap-1.5 px-3.5 py-2.5 text-[11px] font-mono uppercase whitespace-nowrap border-t-2 transition-colors ${
              subTab === 'network'
                ? 'bg-[var(--surface)] text-[var(--ink)] font-bold border-t-[var(--accent)] border-x border-x-[var(--border-strong)]'
                : 'border-t-transparent text-[var(--ink-muted)] hover:text-[var(--ink)]'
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
            className={`inline-flex items-center gap-1.5 px-3.5 py-2.5 text-[11px] font-mono uppercase whitespace-nowrap border-t-2 transition-colors ${
              subTab === 'cookies'
                ? 'bg-[var(--surface)] text-[var(--ink)] font-bold border-t-[var(--accent)] border-x border-x-[var(--border-strong)]'
                : 'border-t-transparent text-[var(--ink-muted)] hover:text-[var(--ink)]'
            }`}
          >
            <Cookie className="w-3.5 h-3.5" aria-hidden="true" />
            <span>Cookies ({cookies.length})</span>
          </button>
          <button
            type="button"
            onClick={() => setSubTab('console')}
            className={`inline-flex items-center gap-1.5 px-3.5 py-2.5 text-[11px] font-mono uppercase whitespace-nowrap border-t-2 transition-colors ${
              subTab === 'console'
                ? 'bg-[var(--surface)] text-[var(--ink)] font-bold border-t-[var(--accent)] border-x border-x-[var(--border-strong)]'
                : 'border-t-transparent text-[var(--ink-muted)] hover:text-[var(--ink)]'
            }`}
          >
            <Terminal className="w-3.5 h-3.5" aria-hidden="true" />
            <span>Console ({consoleLogs.length})</span>
          </button>
        </div>

        <div className="flex flex-wrap items-center gap-2.5 py-1.5">
          <span className="font-mono text-[10px] text-[var(--ink-muted)] bg-[var(--surface-elevated)] px-2 py-1 border border-[var(--border)] tabular-nums">
            Middleman 127.0.0.1:{proxyPort} · {upstreamLabel}
          </span>
          <div className="relative">
            <Search className="w-3 h-3 text-[var(--ink-faint)] absolute left-2.5 top-1/2 -translate-y-1/2" aria-hidden="true" />
            <input
              type="text"
              aria-label="Filter inspector entries"
              value={search}
              onChange={(e) => setSearch(e.target.value)}
              placeholder="Filter..."
              className="pl-7 pr-2.5 py-1 w-40 border border-[var(--border-strong)] bg-[var(--surface-deep)] font-mono text-[11px] text-[var(--ink)] focus:outline-none focus:border-[var(--accent)]"
            />
          </div>
          {subTab === 'network' && (
            <>
              <select
                aria-label="Filter HTTP method"
                value={methodFilter}
                onChange={(e) => setMethodFilter(e.target.value)}
                className="border border-[var(--border-strong)] bg-[var(--surface-elevated)] px-2 py-1 font-mono text-[11px] text-[var(--ink)] rounded-none"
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
                className="inline-flex items-center gap-1.5 px-2.5 py-1 border border-[var(--border-strong)] bg-[var(--surface-elevated)] font-mono text-[11px] text-[var(--ink)] hover:border-[var(--accent)]"
              >
                <Trash2 className="w-3 h-3" aria-hidden="true" />
                <span>Clear</span>
              </button>
            </>
          )}
          {subTab === 'cookies' && (
            <div className="flex items-center gap-1.5">
              <button
                type="button"
                onClick={onRefreshCookies}
                className="inline-flex items-center gap-1.5 px-2.5 py-1 border border-[var(--border-strong)] bg-[var(--surface-elevated)] font-mono text-[11px] text-[var(--ink)] hover:border-[var(--accent)]"
              >
                <RefreshCw className="w-3 h-3" aria-hidden="true" />
                <span>Sync</span>
              </button>
              <button
                type="button"
                onClick={() => void onClearCookies()}
                className="inline-flex items-center gap-1.5 px-2.5 py-1 border border-red-500/40 bg-red-500/10 font-mono text-[11px] text-red-500 hover:bg-red-500/20"
              >
                <Trash2 className="w-3 h-3" aria-hidden="true" />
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
                className="border border-[var(--border-strong)] bg-[var(--surface-elevated)] px-2 py-1 font-mono text-[11px] text-[var(--ink)] rounded-none"
              >
                <option value="ALL">All Levels</option>
                <option value="info">Info</option>
                <option value="warn">Warn</option>
                <option value="error">Error</option>
              </select>
              <button
                type="button"
                onClick={() => onClearLogs('console')}
                className="inline-flex items-center gap-1.5 px-2.5 py-1 border border-[var(--border-strong)] bg-[var(--surface-elevated)] font-mono text-[11px] text-[var(--ink)] hover:border-[var(--accent)]"
              >
                <Trash2 className="w-3 h-3" aria-hidden="true" />
                <span>Clear</span>
              </button>
            </>
          )}
        </div>
      </div>

      {/* SubTab 1: Real-Time Network Traffic */}
      {subTab === 'network' && (
        <div className="grid grid-cols-1 lg:grid-cols-12 divide-y lg:divide-y-0 lg:divide-x divide-[var(--border)]">
          <div className={`${selectedLog ? 'lg:col-span-7' : 'lg:col-span-12'} max-h-64 overflow-auto`}>
            {filteredNetwork.length === 0 ? (
              <div className="p-8 text-center font-mono text-xs text-[var(--ink-muted)]">
                No HTTP traffic captured yet. Navigate inside the built-in browser to inspect middleman proxy requests.
              </div>
            ) : (
              <table className="w-full text-left border-collapse font-mono text-[11px]">
                <thead className="sticky top-0 bg-[var(--sidebar-bg)] border-b-2 border-[var(--border-strong)] text-[10px] uppercase tracking-[0.08em] text-[var(--ink-muted)]">
                  <tr>
                    <th className="py-2 px-3 font-bold">Method</th>
                    <th className="py-2 px-3 font-bold">Status</th>
                    <th className="py-2 px-3 font-bold">Host & Path</th>
                    <th className="py-2 px-3 font-bold">Route</th>
                    <th className="py-2 px-3 font-bold text-right">Time</th>
                    <th className="py-2 px-3 font-bold text-right">Size</th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-[var(--border)]">
                  {filteredNetwork.map((entry) => {
                    const isSelected = selectedLog?.id === entry.id;
                    const statusColor = entry.blocked
                      ? 'text-red-500 font-bold'
                      : entry.status >= 400
                        ? 'text-red-500 font-bold'
                        : entry.status >= 300
                          ? 'text-amber-500 font-bold'
                          : 'text-emerald-500 font-bold';
                    return (
                      <tr
                        key={entry.id}
                        className={`cursor-pointer transition-colors ${
                          isSelected
                            ? 'bg-[var(--accent-dim)] text-[var(--ink)]'
                            : 'hover:bg-[var(--accent-dim)]/50'
                        }`}
                      >
                        <td className="py-2 px-3 font-bold text-[var(--ink)]">
                          <button
                            type="button"
                            onClick={() => setSelectedLog(entry)}
                            className="text-left w-full focus-visible:outline-2 focus-visible:outline-[var(--accent)]"
                          >
                            {entry.method}
                          </button>
                        </td>
                        <td className={`py-2 px-3 tabular-nums ${statusColor}`}>
                          {entry.status} {entry.blocked ? 'Blocked' : ''}
                        </td>
                        <td className="py-2 px-3 max-w-[260px] truncate text-[var(--ink)]">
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
                        <td className="py-2 px-3 text-[var(--ink-muted)] whitespace-nowrap">
                          {entry.route}
                          {entry.pluginTags && entry.pluginTags.length > 0 && ` · ${entry.pluginTags.join(', ')}`}
                        </td>
                        <td className="py-2 px-3 text-right tabular-nums text-[var(--ink-muted)]">
                          {entry.durationMs}ms
                        </td>
                        <td className="py-2 px-3 text-right tabular-nums text-[var(--ink-muted)]">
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
            <div className="lg:col-span-5 max-h-64 overflow-auto p-3 space-y-3 bg-[var(--surface-deep)] text-xs">
              <div className="flex items-center justify-between gap-2">
                <div className="font-mono font-bold text-[var(--ink)] truncate">
                  {selectedLog.method} {selectedLog.url}
                </div>
                <button
                  type="button"
                  onClick={() => setSelectedLog(null)}
                  className="font-mono text-[11px] text-[var(--ink-muted)] hover:text-[var(--accent)] shrink-0"
                >
                  Close
                </button>
              </div>
              <div className="text-[var(--ink-muted)] font-mono text-[11px]">
                Status: {selectedLog.status} {selectedLog.statusText} · Route: {selectedLog.route}
              </div>
              <div>
                <div className="font-mono text-[11px] font-bold text-[var(--ink)] mb-1">Request Headers</div>
                <pre className="p-2 bg-[var(--surface)] border border-[var(--border)] overflow-x-auto text-[11px] text-[var(--ink-muted)]">
                  {JSON.stringify(selectedLog.requestHeaders, null, 2)}
                </pre>
              </div>
              <div>
                <div className="font-mono text-[11px] font-bold text-[var(--ink)] mb-1">Response Headers</div>
                <pre className="p-2 bg-[var(--surface)] border border-[var(--border)] overflow-x-auto text-[11px] text-[var(--ink-muted)]">
                  {JSON.stringify(selectedLog.responseHeaders, null, 2)}
                </pre>
              </div>
              {selectedLog.responseBodySnippet && (
                <div>
                  <div className="font-mono text-[11px] font-bold text-[var(--ink)] mb-1">Response Preview</div>
                  <pre className="p-2 bg-[var(--surface)] border border-[var(--border)] overflow-x-auto text-[11px] text-[var(--ink-muted)] max-h-36">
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
              <label htmlFor="ck-name" className="block font-mono text-[10px] uppercase text-[var(--ink-muted)] mb-1">
                Cookie Name
              </label>
              <input
                id="ck-name"
                type="text"
                value={cookieName}
                onChange={(e) => setCookieName(e.target.value)}
                placeholder="session_override"
                className="w-full border border-[var(--border-strong)] bg-[var(--surface-deep)] px-2.5 py-1.5 text-xs font-mono text-[var(--ink)]"
              />
            </div>
            <div>
              <label htmlFor="ck-value" className="block font-mono text-[10px] uppercase text-[var(--ink-muted)] mb-1">
                Value
              </label>
              <input
                id="ck-value"
                type="text"
                value={cookieValue}
                onChange={(e) => setCookieValue(e.target.value)}
                placeholder="qa-token-123"
                className="w-full border border-[var(--border-strong)] bg-[var(--surface-deep)] px-2.5 py-1.5 text-xs font-mono text-[var(--ink)]"
              />
            </div>
            <div>
              <label htmlFor="ck-domain" className="block font-mono text-[10px] uppercase text-[var(--ink-muted)] mb-1">
                Domain
              </label>
              <input
                id="ck-domain"
                type="text"
                value={cookieDomain}
                onChange={(e) => setCookieDomain(e.target.value)}
                className="w-full border border-[var(--border-strong)] bg-[var(--surface-deep)] px-2.5 py-1.5 text-xs font-mono text-[var(--ink)]"
              />
            </div>
            <div>
              <label htmlFor="ck-path" className="block font-mono text-[10px] uppercase text-[var(--ink-muted)] mb-1">
                Path
              </label>
              <input
                id="ck-path"
                type="text"
                value={cookiePath}
                onChange={(e) => setCookiePath(e.target.value)}
                className="w-full border border-[var(--border-strong)] bg-[var(--surface-deep)] px-2.5 py-1.5 text-xs font-mono text-[var(--ink)]"
              />
            </div>
            <button
              type="submit"
              className="inline-flex items-center justify-center gap-1.5 px-3 py-1.5 bg-[var(--accent)] hover:bg-[var(--accent-hover)] text-[var(--accent-ink)] font-mono text-[11px] font-bold uppercase"
            >
              <Plus className="w-3.5 h-3.5" aria-hidden="true" />
              <span>Set Cookie</span>
            </button>
          </form>

          <div className="max-h-56 overflow-auto border border-[var(--border)]">
            {filteredCookies.length === 0 ? (
              <div className="p-6 text-center font-mono text-xs text-[var(--ink-muted)]">
                No cookies stored in the active Chromium profile yet.
              </div>
            ) : (
              <table className="w-full text-left border-collapse text-[11px] font-mono">
                <thead className="bg-[var(--sidebar-bg)] border-b border-[var(--border-strong)] text-[10px] uppercase text-[var(--ink-muted)]">
                  <tr>
                    <th className="py-2 px-3 font-bold">Name</th>
                    <th className="py-2 px-3 font-bold">Value</th>
                    <th className="py-2 px-3 font-bold">Domain · Path</th>
                    <th className="py-2 px-3 font-bold">Flags</th>
                    <th className="py-2 px-3 font-bold text-right">Action</th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-[var(--border)]">
                  {filteredCookies.map((c) => (
                    <tr key={`${c.name}-${c.domain}-${c.path}`}>
                      <td className="py-2 px-3 font-bold text-[var(--ink)]">{c.name}</td>
                      <td className="py-2 px-3 max-w-[200px] truncate text-[var(--ink-muted)]">{c.value}</td>
                      <td className="py-2 px-3 text-[var(--ink-muted)]">
                        {c.domain} · {c.path}
                      </td>
                      <td className="py-2 px-3 text-[var(--ink-muted)]">
                        {[c.httpOnly ? 'HttpOnly' : '', c.secure ? 'Secure' : '', c.sameSite || 'Lax']
                          .filter(Boolean)
                          .join(' · ')}
                      </td>
                      <td className="py-2 px-3 text-right">
                        <button
                          type="button"
                          onClick={() => void onDeleteCookie(c.name, c.domain, c.path)}
                          aria-label={`Delete cookie ${c.name}`}
                          className="text-red-500 hover:underline text-[11px]"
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
        <div className="max-h-64 overflow-auto divide-y divide-[var(--border)] font-mono text-[11px]">
          {filteredConsole.length === 0 ? (
            <div className="p-8 text-center text-[var(--ink-muted)]">
              No browser console, macro, or proxy debug messages yet.
            </div>
          ) : (
            filteredConsole.map((log) => (
              <div key={log.id} className="px-3 py-2 flex items-start gap-3">
                <span className="text-[var(--ink-faint)] shrink-0 tabular-nums">
                  {new Date(log.timestamp).toLocaleTimeString()}
                </span>
                <span
                  className={`shrink-0 font-bold w-12 ${
                    log.level === 'error'
                      ? 'text-red-500'
                      : log.level === 'warn'
                        ? 'text-amber-500'
                        : 'text-[var(--accent)]'
                  }`}
                >
                  {log.level.toUpperCase()}
                </span>
                <span className="text-[var(--ink-muted)] shrink-0 w-16">{log.source}</span>
                <span className="text-[var(--ink)] break-all">{log.message}</span>
              </div>
            ))
          )}
        </div>
      )}
    </section>
  );
};
