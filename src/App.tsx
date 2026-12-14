import React, { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { ArrowLeft, Lock, Video, Square } from 'lucide-react';
import { ApiFuzzerPanel } from './components/ApiFuzzerPanel';
import { AutomationPanel } from './components/AutomationPanel';
import { BrowserViewport } from './components/BrowserViewport';
import { ExportImportPanel } from './components/ExportImportPanel';
import { ExtensionsPanel } from './components/ExtensionsPanel';
import { GraphQLInspectorPanel } from './components/GraphQLInspectorPanel';
import { HarDiffPanel } from './components/HarDiffPanel';
import { InspectorPanel } from './components/InspectorPanel';
import { LoadTestPanel } from './components/LoadTestPanel';
import { MockRulesPanel } from './components/MockRulesPanel';
import { OAuthVaultPanel } from './components/OAuthVaultPanel';
import { PluginsPanel } from './components/PluginsPanel';
import { PrivacyPanel, type TlsProbeResult } from './components/PrivacyPanel';
import { ProfilesVaultPanel } from './components/ProfilesVaultPanel';
import { RecordingsPanel } from './components/RecordingsPanel';
import { ScraperPanel } from './components/ScraperPanel';
import { ScriptGuardPanel } from './components/ScriptGuardPanel';
import { SecurityScanPanel } from './components/SecurityScanPanel';
import { SidebarNav } from './components/SidebarNav';
import { TopBar, type WorkbenchTab } from './components/TopBar';
import { WebSocketInspectorPanel } from './components/WebSocketInspectorPanel';
import { useWorkbenchSocket, type BrowserRuntimeStatus, type ScreencastFrame } from './hooks/useWorkbenchSocket';
import {
  createDefaultExtensions,
  createDefaultInterceptorConfig,
  createDefaultLoadTestSuites,
  createDefaultMockRules,
  createDefaultOAuthTokens,
  createDefaultScrapeConfig,
  createDefaultScriptMonitorConfig,
  createDefaultThrottling,
  createDefaultTlsFingerprint,
  createInitialWorkspaceSnapshot,
} from './shared/defaults';
import { extractGraphQLTraffic } from './shared/graphql';
import { buildHarArchive } from './shared/har';
import { buildMultiRequestShellScript, buildPostmanCollection } from './shared/requestExport';
import { runSecurityVulnerabilityScan } from './shared/securityScan';
import type {
  AutomationSuite,
  BrowserProfile,
  ChromiumExtension,
  ConsoleLogEntry,
  CookieItem,
  ExportBundle,
  FuzzRunConfig,
  FuzzRunSummary,
  InterceptedRequest,
  InterceptorResolution,
  LoadTestConfig,
  LoadTestRunSummary,
  LoadTestSuite,
  MacroStep,
  MessagingRecord,
  MockRule,
  NetworkLogEntry,
  OAuthTokenEntry,
  PluginDefinition,
  RequestInterceptorConfig,
  ScrapeConfig,
  ScrapedNetworkRecord,
  ScriptCompilationEvent,
  ScriptMonitorConfig,
  SessionRecordingMeta,
  StorageChangeRecord,
  ThrottlingConfig,
  TlsFingerprintConfig,
  VaultStateSummary,
  WebSocketConnectionInfo,
  WebSocketFrameEntry,
  WorkspaceSnapshot,
} from './shared/types';
import { loadOfflineWorkspace, saveOfflineWorkspace } from './utils/offlineDb';

async function apiJson<T>(url: string, options?: RequestInit): Promise<T> {
  const res = await fetch(url, {
    headers: { 'Content-Type': 'application/json' },
    ...options,
  });
  const data = (await res.json()) as T & { error?: string };
  if (!res.ok) {
    throw new Error(data.error || `Request failed (${res.status})`);
  }
  return data;
}

function normalizeWorkspace(ws: WorkspaceSnapshot): WorkspaceSnapshot {
  return {
    ...ws,
    profiles: (ws.profiles || []).map((p) => ({
      ...p,
      throttling: p.throttling || createDefaultThrottling(),
      tlsFingerprint: p.tlsFingerprint || createDefaultTlsFingerprint(),
    })),
    scrapeConfig: ws.scrapeConfig || createDefaultScrapeConfig(),
    scriptMonitorConfig: ws.scriptMonitorConfig || createDefaultScriptMonitorConfig(),
    extensions: ws.extensions || createDefaultExtensions(),
    loadTestSuites: ws.loadTestSuites || createDefaultLoadTestSuites(),
    loadTestHistory: ws.loadTestHistory || [],
    interceptorConfig: ws.interceptorConfig || createDefaultInterceptorConfig(),
    oauthTokens: ws.oauthTokens || createDefaultOAuthTokens(),
    mockRules: Array.isArray(ws.mockRules) ? ws.mockRules : createDefaultMockRules(),
  };
}

export default function App() {
  const isPopout = useMemo(() => {
    if (typeof window === 'undefined') return false;
    return new URLSearchParams(window.location.search).get('popout') === '1';
  }, []);

  const [darkMode, setDarkMode] = useState<boolean>(() => {
    const saved = localStorage.getItem('prismqa_theme');
    return saved ? saved === 'dark' : true;
  });
  const [activeTab, setActiveTab] = useState<WorkbenchTab>('browser');
  const [vault, setVault] = useState<VaultStateSummary>({
    initialized: true,
    unlocked: true,
    hasCustomPassphrase: false,
    algorithm: 'AES-256-GCM + scrypt',
    lastSavedAt: null,
  });
  const [workspace, setWorkspace] = useState<WorkspaceSnapshot>(() => createInitialWorkspaceSnapshot());
  const [proxyPort, setProxyPort] = useState<number>(0);
  const [browserStatus, setBrowserStatus] = useState<BrowserRuntimeStatus>({
    running: false,
    currentUrl: '/sandbox/shop',
    profileId: workspace.activeProfileId,
    isMacroRecording: false,
    isAutomationRunning: false,
    challengePaused: false,
    tabs: [],
  });
  const [latestFrame, setLatestFrame] = useState<ScreencastFrame | null>(null);
  const [networkLogs, setNetworkLogs] = useState<NetworkLogEntry[]>([]);
  const [consoleLogs, setConsoleLogs] = useState<ConsoleLogEntry[]>([]);
  const [scrapedNetwork, setScrapedNetwork] = useState<ScrapedNetworkRecord[]>([]);
  const [storageChanges, setStorageChanges] = useState<StorageChangeRecord[]>([]);
  const [messagingRecords, setMessagingRecords] = useState<MessagingRecord[]>([]);
  const [scriptEvents, setScriptEvents] = useState<ScriptCompilationEvent[]>([]);
  const [wsFrames, setWsFrames] = useState<WebSocketFrameEntry[]>([]);
  const [wsConnections, setWsConnections] = useState<WebSocketConnectionInfo[]>([]);
  const [activeLoadTest, setActiveLoadTest] = useState<LoadTestRunSummary | null>(null);
  const [activeFuzzRun, setActiveFuzzRun] = useState<FuzzRunSummary | null>(null);
  const [pendingIntercepts, setPendingIntercepts] = useState<InterceptedRequest[]>([]);
  const [cookies, setCookies] = useState<CookieItem[]>([]);
  const [recordedSteps, setRecordedSteps] = useState<MacroStep[]>([]);
  const [lastStepStatus, setLastStepStatus] = useState<{ stepId: string; status: string; description: string } | null>(
    null,
  );
  const [challengePaused, setChallengePaused] = useState<{ selector: string; url: string } | null>(null);
  const [offlineSyncTime, setOfflineSyncTime] = useState<string | null>(null);
  const [toastMsg, setToastMsg] = useState<string | null>(null);

  // Vault Unlock UI state
  const [unlockPassphrase, setUnlockPassphrase] = useState('');
  const [unlockError, setUnlockError] = useState<string | null>(null);

  // Video Recording state
  const canvasRef = useRef<HTMLCanvasElement | null>(null);
  const recordingStartRef = useRef<number>(0);
  const [isVideoRecording, setIsVideoRecording] = useState(false);
  const [recordingDurationSec, setRecordingDurationSec] = useState(0);

  useEffect(() => {
    const root = document.documentElement;
    if (darkMode) root.classList.add('dark');
    else root.classList.remove('dark');
    localStorage.setItem('prismqa_theme', darkMode ? 'dark' : 'light');
  }, [darkMode]);

  const showToast = useCallback((msg: string) => {
    setToastMsg(msg);
    window.setTimeout(() => {
      setToastMsg((curr) => (curr === msg ? null : curr));
    }, 3200);
  }, []);

  const syncOfflineMirror = useCallback((ws: WorkspaceSnapshot) => {
    void saveOfflineWorkspace(ws)
      .then(() => setOfflineSyncTime(new Date().toISOString()))
      .catch(() => {});
  }, []);

  const refreshCookies = useCallback(async () => {
    try {
      const res = await apiJson<{ cookies: CookieItem[] }>('/api/cookies');
      setCookies(res.cookies);
    } catch {
      // Ignore if Chromium is still booting
    }
  }, []);

  const { sendMouse, sendKey } = useWorkbenchSocket({
    onInit: (data) => {
      setVault(data.vault);
      setProxyPort(data.proxyPort);
      setBrowserStatus(data.browser);
      if (data.workspace) {
        const norm = normalizeWorkspace(data.workspace);
        setWorkspace(norm);
        syncOfflineMirror(norm);
      }
      setNetworkLogs(data.networkLogs || []);
      setConsoleLogs(data.consoleLogs || []);
      if (data.scrapedNetwork) setScrapedNetwork(data.scrapedNetwork);
      if (data.storageChanges) setStorageChanges(data.storageChanges);
      if (data.messagingRecords) setMessagingRecords(data.messagingRecords);
      if (data.scriptEvents) setScriptEvents(data.scriptEvents);
      if (data.wsFrames) setWsFrames(data.wsFrames);
      if (data.wsConnections) setWsConnections(data.wsConnections);
      if (data.activeLoadTest !== undefined) setActiveLoadTest(data.activeLoadTest);
      if (data.activeFuzzRun !== undefined) setActiveFuzzRun(data.activeFuzzRun);
      if (data.pendingIntercepts) setPendingIntercepts(data.pendingIntercepts);
      void refreshCookies();
    },
    onStateSync: (data) => {
      setVault(data.vault);
      setProxyPort(data.proxyPort);
      setBrowserStatus(data.browser);
      if (data.workspace) {
        const norm = normalizeWorkspace(data.workspace);
        setWorkspace(norm);
        syncOfflineMirror(norm);
      }
      if (data.pendingIntercepts) setPendingIntercepts(data.pendingIntercepts);
    },
    onFrame: (frame) => {
      setLatestFrame(frame);
    },
    onNavigated: (url) => {
      setBrowserStatus((prev) => ({ ...prev, currentUrl: url }));
      void refreshCookies();
    },
    onTabs: (tabInfo) => {
      setBrowserStatus((prev) => ({ ...prev, activeTabId: tabInfo.activeTabId, tabs: tabInfo.tabs }));
    },
    onNetwork: (entry) => {
      setNetworkLogs((prev) => [entry, ...prev].slice(0, 200));
    },
    onConsole: (entry) => {
      setConsoleLogs((prev) => [entry, ...prev].slice(0, 200));
    },
    onScrapeNetwork: (entry) => {
      setScrapedNetwork((prev) => [entry, ...prev].slice(0, 200));
    },
    onScrapeStorage: (entry) => {
      setStorageChanges((prev) => [entry, ...prev].slice(0, 200));
    },
    onScrapeMessaging: (entry) => {
      setMessagingRecords((prev) => [entry, ...prev].slice(0, 200));
    },
    onScriptEvent: (entry) => {
      setScriptEvents((prev) => [entry, ...prev].slice(0, 250));
    },
    onWsFrame: (frame) => {
      setWsFrames((prev) => [frame, ...prev].slice(0, 300));
    },
    onWsConnection: (conn) => {
      setWsConnections((prev) => {
        const rest = prev.filter((c) => c.id !== conn.id);
        return [conn, ...rest].slice(0, 60);
      });
    },
    onLoadTestProgress: (summary) => {
      setActiveLoadTest(summary);
    },
    onFuzzProgress: (summary) => {
      setActiveFuzzRun(summary);
    },
    onInterceptsChanged: (items) => {
      setPendingIntercepts(items);
    },
    onMacroRecorded: (step) => {
      setRecordedSteps((prev) => [...prev, step]);
    },
    onAutomationStep: (status) => {
      setLastStepStatus(status);
    },
    onChallengePaused: (info) => {
      setChallengePaused(info);
    },
    onChallengeResumed: () => {
      setChallengePaused(null);
    },
  });

  // Fallback load from encrypted IndexedDB if server is unreachable
  useEffect(() => {
    apiJson<{
      vault: VaultStateSummary;
      proxyPort: number;
      browser: BrowserRuntimeStatus;
      workspace: WorkspaceSnapshot | null;
      networkLogs: NetworkLogEntry[];
      consoleLogs: ConsoleLogEntry[];
      scrapedNetwork?: ScrapedNetworkRecord[];
      storageChanges?: StorageChangeRecord[];
      messagingRecords?: MessagingRecord[];
      scriptEvents?: ScriptCompilationEvent[];
      wsFrames?: WebSocketFrameEntry[];
      wsConnections?: WebSocketConnectionInfo[];
      activeLoadTest?: LoadTestRunSummary | null;
      activeFuzzRun?: FuzzRunSummary | null;
      pendingIntercepts?: InterceptedRequest[];
    }>('/api/state')
      .then((data) => {
        setVault(data.vault);
        setProxyPort(data.proxyPort);
        setBrowserStatus(data.browser);
        if (data.workspace) {
          const norm = normalizeWorkspace(data.workspace);
          setWorkspace(norm);
          syncOfflineMirror(norm);
        }
        if (data.networkLogs) setNetworkLogs(data.networkLogs);
        if (data.consoleLogs) setConsoleLogs(data.consoleLogs);
        if (data.scrapedNetwork) setScrapedNetwork(data.scrapedNetwork);
        if (data.storageChanges) setStorageChanges(data.storageChanges);
        if (data.messagingRecords) setMessagingRecords(data.messagingRecords);
        if (data.scriptEvents) setScriptEvents(data.scriptEvents);
        if (data.wsFrames) setWsFrames(data.wsFrames);
        if (data.wsConnections) setWsConnections(data.wsConnections);
        if (data.activeLoadTest !== undefined) setActiveLoadTest(data.activeLoadTest);
        if (data.activeFuzzRun !== undefined) setActiveFuzzRun(data.activeFuzzRun);
        if (data.pendingIntercepts) setPendingIntercepts(data.pendingIntercepts);
      })
      .catch(async () => {
        const cached = await loadOfflineWorkspace();
        if (cached) {
          setWorkspace(normalizeWorkspace(cached.snapshot));
          setOfflineSyncTime(cached.savedAt);
          showToast('Loaded workspace from encrypted offline IndexedDB cache.');
        }
      });
  }, [showToast, syncOfflineMirror]);

  useEffect(() => {
    if (!isVideoRecording) {
      setRecordingDurationSec(0);
      return;
    }
    const timerId = window.setInterval(() => {
      setRecordingDurationSec(Math.floor((Date.now() - recordingStartRef.current) / 1000));
    }, 500);

    return () => {
      window.clearInterval(timerId);
    };
  }, [isVideoRecording]);

  const activeProfile = useMemo(() => {
    return workspace.profiles.find((p) => p.id === workspace.activeProfileId) || workspace.profiles[0];
  }, [workspace]);

  const scrapeConfig = workspace.scrapeConfig || createDefaultScrapeConfig();
  const scriptMonitorConfig = workspace.scriptMonitorConfig || createDefaultScriptMonitorConfig();
  const extensions = workspace.extensions || createDefaultExtensions();
  const loadTestSuites = workspace.loadTestSuites || createDefaultLoadTestSuites();
  const loadTestHistory = workspace.loadTestHistory || [];
  const interceptorConfig = workspace.interceptorConfig || createDefaultInterceptorConfig();
  const oauthTokens = workspace.oauthTokens || createDefaultOAuthTokens();
  const mockRules = workspace.mockRules || createDefaultMockRules();
  const graphqlOperations = useMemo(() => extractGraphQLTraffic(networkLogs), [networkLogs]);
  const securityFindingsCount = useMemo(
    () => runSecurityVulnerabilityScan({ networkLogs, cookies, oauthTokens }).summary.totalFindings,
    [networkLogs, cookies, oauthTokens],
  );

  const triggerClientDownload = useCallback((content: string, filename: string, mimeType: string) => {
    const blob = new Blob([content], { type: mimeType });
    const url = URL.createObjectURL(blob);
    const a = document.createElement('a');
    a.href = url;
    a.download = filename;
    a.click();
    URL.revokeObjectURL(url);
  }, []);

  const handleDownloadHar = useCallback(
    (includeSavedSessions = true) => {
      const archive = buildHarArchive({
        networkLogs,
        activeProfile,
        profiles: workspace.profiles,
        liveCookies: cookies,
        currentUrl: browserStatus.currentUrl,
        includeSavedSessions,
      });
      triggerClientDownload(
        JSON.stringify(archive, null, 2),
        `prismqa-session-${new Date().toISOString().replace(/[:.]/g, '-')}.har`,
        'application/har+json',
      );
      showToast(`Exported HAR 1.2 archive (${archive.log.entries.length} HTTP entries).`);
    },
    [networkLogs, activeProfile, workspace.profiles, cookies, browserStatus.currentUrl, showToast, triggerClientDownload],
  );

  const handleDownloadPostman = useCallback(
    (entries: NetworkLogEntry[]) => {
      const collection = buildPostmanCollection(entries, `PrismQA · ${activeProfile.name}`);
      triggerClientDownload(
        JSON.stringify(collection, null, 2),
        `prismqa-postman-${new Date().toISOString().replace(/[:.]/g, '-')}.json`,
        'application/json',
      );
      showToast(`Exported Postman v2.1 collection (${collection.item.length} requests).`);
    },
    [activeProfile.name, showToast, triggerClientDownload],
  );

  const handleDownloadShellScript = useCallback(
    (entries: NetworkLogEntry[]) => {
      const script = buildMultiRequestShellScript(entries, {
        title: `PrismQA Replay · ${activeProfile.name}`,
      });
      triggerClientDownload(
        script,
        `prismqa-replay-${new Date().toISOString().replace(/[:.]/g, '-')}.sh`,
        'text/x-shellscript',
      );
      showToast(`Exported multi-request bash script (${entries.length} cURL calls).`);
    },
    [activeProfile.name, showToast, triggerClientDownload],
  );

  const handleChangeThrottling = useCallback(
    async (throttling: ThrottlingConfig) => {
      setWorkspace((prev) => ({
        ...prev,
        profiles: prev.profiles.map((p) =>
          p.id === prev.activeProfileId
            ? { ...p, throttling, offlineMode: throttling.networkPreset === 'offline' }
            : p,
        ),
      }));
      try {
        const res = await apiJson<{ workspace: WorkspaceSnapshot }>('/api/browser/throttling', {
          method: 'POST',
          body: JSON.stringify(throttling),
        });
        const norm = normalizeWorkspace(res.workspace);
        setWorkspace(norm);
        syncOfflineMirror(norm);
        showToast(
          `Throttling updated: Net ${throttling.networkPreset.toUpperCase()} · CPU ${throttling.cpuRate}x`,
        );
      } catch (err) {
        showToast(err instanceof Error ? err.message : 'Failed to apply throttling');
      }
    },
    [showToast, syncOfflineMirror],
  );

  const handleClearWsFrames = useCallback(async () => {
    await apiJson('/api/ws-frames/clear', { method: 'POST' });
    setWsFrames([]);
    setWsConnections([]);
    showToast('Cleared WebSocket frames.');
  }, [showToast]);

  const handleToggleVideoRecording = async () => {
    if (isVideoRecording) {
      setIsVideoRecording(false);
      try {
        const res = await apiJson<{ workspace: WorkspaceSnapshot; recording: SessionRecordingMeta }>(
          '/api/recordings/stop',
          { method: 'POST' },
        );
        const norm = normalizeWorkspace(res.workspace);
        setWorkspace(norm);
        syncOfflineMirror(norm);
        showToast(`Saved session video (${Math.max(1, Math.round(res.recording.sizeBytes / 1024))} KB).`);
      } catch (err) {
        showToast(err instanceof Error ? err.message : 'Failed to stop recording');
      }
      return;
    }

    recordingStartRef.current = Date.now();
    try {
      await apiJson<{ recordingId: string }>('/api/recordings/start', { method: 'POST' });
      setIsVideoRecording(true);
      showToast('Session video recording started.');
    } catch (err) {
      showToast(err instanceof Error ? err.message : 'Failed to start recording');
    }
  };

  const handleNavigate = async (url: string) => {
    try {
      const res = await apiJson<{ url: string; browser: BrowserRuntimeStatus }>('/api/browser/navigate', {
        method: 'POST',
        body: JSON.stringify({ url }),
      });
      setBrowserStatus(res.browser);
    } catch (err) {
      showToast(err instanceof Error ? err.message : 'Navigation error');
    }
  };

  const handleBrowserAction = async (
    action: 'back' | 'forward' | 'reload' | 'restart' | 'resume-challenge' | 'stop-automation',
  ) => {
    try {
      const res = await apiJson<{ browser: BrowserRuntimeStatus }>('/api/browser/action', {
        method: 'POST',
        body: JSON.stringify({ action }),
      });
      setBrowserStatus(res.browser);
      if (action === 'resume-challenge' || action === 'stop-automation') {
        setChallengePaused(null);
      }
    } catch (err) {
      showToast(err instanceof Error ? err.message : 'Browser action error');
    }
  };

  const handleCreateTab = async (url = '/sandbox/shop') => {
    try {
      const res = await apiJson<{ browser: BrowserRuntimeStatus }>('/api/tabs', {
        method: 'POST',
        body: JSON.stringify({ url }),
      });
      setBrowserStatus(res.browser);
    } catch (err) {
      showToast(err instanceof Error ? err.message : 'Failed to open new tab');
    }
  };

  const handleActivateTab = async (tabId: string) => {
    try {
      const res = await apiJson<{ browser: BrowserRuntimeStatus }>(`/api/tabs/${tabId}/activate`, {
        method: 'POST',
      });
      setBrowserStatus(res.browser);
    } catch (err) {
      showToast(err instanceof Error ? err.message : 'Failed to switch tab');
    }
  };

  const handleCloseTab = async (tabId: string) => {
    try {
      const res = await apiJson<{ browser: BrowserRuntimeStatus }>(`/api/tabs/${tabId}`, {
        method: 'DELETE',
      });
      setBrowserStatus(res.browser);
    } catch (err) {
      showToast(err instanceof Error ? err.message : 'Cannot close tab');
    }
  };

  const handleToggleMacroRecord = async () => {
    const next = !browserStatus.isMacroRecording;
    const res = await apiJson<{ browser: BrowserRuntimeStatus }>('/api/browser/macro-recording', {
      method: 'POST',
      body: JSON.stringify({ enabled: next }),
    });
    setBrowserStatus(res.browser);
    showToast(next ? 'Macro recording active — interact with the browser viewport.' : 'Macro recording stopped.');
  };

  const handleSaveProfile = async (updated: BrowserProfile) => {
    const res = await apiJson<{ workspace: WorkspaceSnapshot }>('/api/profiles', {
      method: 'POST',
      body: JSON.stringify(updated),
    });
    const norm = normalizeWorkspace(res.workspace);
    setWorkspace(norm);
    syncOfflineMirror(norm);
  };

  const handleActivateProfile = async (profileId: string) => {
    try {
      const res = await apiJson<{ workspace: WorkspaceSnapshot; browser: BrowserRuntimeStatus }>(
        '/api/profiles/activate',
        {
          method: 'POST',
          body: JSON.stringify({ profileId }),
        },
      );
      const norm = normalizeWorkspace(res.workspace);
      setWorkspace(norm);
      setBrowserStatus(res.browser);
      syncOfflineMirror(norm);
      void refreshCookies();
      showToast('Switched active Chromium profile.');
    } catch (err) {
      showToast(err instanceof Error ? err.message : 'Failed to switch profile');
    }
  };

  const handleUnlockVault = async (e: React.FormEvent) => {
    e.preventDefault();
    setUnlockError(null);
    try {
      const res = await apiJson<{ vault: VaultStateSummary; workspace: WorkspaceSnapshot }>('/api/vault/unlock', {
        method: 'POST',
        body: JSON.stringify({ passphrase: unlockPassphrase }),
      });
      setVault(res.vault);
      if (res.workspace) {
        const norm = normalizeWorkspace(res.workspace);
        setWorkspace(norm);
        syncOfflineMirror(norm);
      }
      setUnlockPassphrase('');
    } catch (err) {
      setUnlockError(err instanceof Error ? err.message : 'Invalid passphrase');
    }
  };

  if (!vault.unlocked) {
    return (
      <div className="min-h-screen bg-[var(--bg-canvas)] flex items-center justify-center p-6">
        <div className="w-full max-w-md p-6 panel-chrome space-y-4">
          <div className="flex items-center gap-2.5 text-[var(--ink)]">
            <Lock className="w-5 h-5 text-[var(--accent)]" aria-hidden="true" />
            <h1 className="font-brand text-lg font-extrabold uppercase tracking-tight">Unlock PrismQA Local Vault</h1>
          </div>
          <p className="text-xs text-[var(--ink-muted)]">
            Your browser profiles, saved sessions, and test suites are encrypted with {vault.algorithm}. Enter your
            passphrase to decrypt and launch the workbench.
          </p>
          <form onSubmit={handleUnlockVault} className="space-y-3">
            <div>
              <label htmlFor="unlock-pass" className="block font-mono text-[10px] uppercase text-[var(--ink-muted)] mb-1">
                Vault Passphrase
              </label>
              <input
                id="unlock-pass"
                type="password"
                value={unlockPassphrase}
                onChange={(e) => setUnlockPassphrase(e.target.value)}
                className="w-full border border-[var(--border-strong)] bg-[var(--surface-deep)] px-3 py-2 text-sm font-mono text-[var(--ink)]"
                required
              />
            </div>
            {unlockError && <p className="font-mono text-xs text-red-500">{unlockError}</p>}
            <div className="flex items-center justify-between gap-2">
              <button
                type="submit"
                className="px-4 py-2 bg-[var(--accent)] hover:bg-[var(--accent-hover)] text-[var(--accent-ink)] font-mono text-xs font-bold uppercase"
              >
                Unlock Vault
              </button>
              <button
                type="button"
                onClick={async () => {
                  const res = await apiJson<{ vault: VaultStateSummary; workspace: WorkspaceSnapshot }>(
                    '/api/vault/reset',
                    { method: 'POST' },
                  );
                  setVault(res.vault);
                  setWorkspace(normalizeWorkspace(res.workspace));
                }}
                className="font-mono text-xs text-[var(--ink-muted)] hover:text-[var(--ink)]"
              >
                Reset to Default Workspace
              </button>
            </div>
          </form>
        </div>
      </div>
    );
  }

  // Dedicated Pop-Out Chromium Window mode (?popout=1)
  if (isPopout) {
    return (
      <div className="min-h-screen flex flex-col bg-[var(--bg-canvas)] text-[var(--ink)]">
        <header className="h-12 shrink-0 border-b-2 border-[var(--border-strong)] bg-[var(--surface)] px-4 flex items-center justify-between gap-4">
          <div className="flex items-center gap-4 min-w-0">
            <span className="font-brand text-sm font-extrabold uppercase tracking-tight whitespace-nowrap inline-flex items-center gap-2">
              <span className="inline-block w-2 h-2 bg-[var(--accent)] rotate-45" aria-hidden="true" />
              <span>PrismQA Chromium Window</span>
            </span>
            <span className="font-mono text-[11px] text-[var(--ink-muted)] truncate tabular-nums">
              Profile: {activeProfile.name} · Proxy :{proxyPort || '—'}
            </span>
          </div>
          <div className="flex items-center gap-2 shrink-0">
            <button
              type="button"
              onClick={() => void handleToggleVideoRecording()}
              className={`inline-flex items-center gap-1.5 px-3 py-1.5 font-mono text-[11px] font-bold uppercase whitespace-nowrap ${
                isVideoRecording ? 'bg-[#b91c1c] text-white' : 'bg-[#ef4444] text-white'
              }`}
            >
              {isVideoRecording ? (
                <>
                  <Square className="w-3 h-3 fill-current" aria-hidden="true" />
                  <span>Stop ({recordingDurationSec}s)</span>
                </>
              ) : (
                <>
                  <Video className="w-3 h-3" aria-hidden="true" />
                  <span>Record Session</span>
                </>
              )}
            </button>
            <a
              href="/"
              className="inline-flex items-center gap-1.5 px-3 py-1.5 border border-[var(--border-strong)] bg-[var(--surface-elevated)] font-mono text-[11px] uppercase hover:border-[var(--accent)] whitespace-nowrap"
            >
              <ArrowLeft className="w-3.5 h-3.5" aria-hidden="true" />
              <span>Workbench</span>
            </a>
          </div>
        </header>

        <main className="flex-1 p-3 flex flex-col min-h-0">
          <BrowserViewport
            isPopout
            profile={activeProfile}
            browserStatus={browserStatus}
            latestFrame={latestFrame}
            challengePaused={challengePaused}
            canvasRef={canvasRef}
            onNavigate={(url) => void handleNavigate(url)}
            onBrowserAction={(act) => void handleBrowserAction(act)}
            onCreateTab={(url) => void handleCreateTab(url)}
            onActivateTab={(id) => void handleActivateTab(id)}
            onCloseTab={(id) => void handleCloseTab(id)}
            onToggleMacroRecord={() => void handleToggleMacroRecord()}
            onSaveSession={async () => {
              const res = await apiJson<{ workspace: WorkspaceSnapshot }>(
                `/api/profiles/${activeProfile.id}/save-session`,
                { method: 'POST' },
              );
              setWorkspace(normalizeWorkspace(res.workspace));
              syncOfflineMirror(res.workspace);
            }}
            onChangeViewport={(width, height) =>
              void handleSaveProfile({ ...activeProfile, viewportWidth: width, viewportHeight: height })
            }
            onChangeThrottling={(t) => void handleChangeThrottling(t)}
            sendMouse={sendMouse}
            sendKey={sendKey}
          />
        </main>
      </div>
    );
  }

  return (
    <div className="min-h-screen flex flex-col bg-[var(--bg)] text-[var(--ink)]">
      <TopBar
        activeTab={activeTab}
        onSelectTab={setActiveTab}
        isVideoRecording={isVideoRecording}
        recordingDurationSec={recordingDurationSec}
        onToggleVideoRecording={() => void handleToggleVideoRecording()}
      />

      <div className="flex-1 flex flex-col lg:flex-row min-h-0">
        <SidebarNav
          activeTab={activeTab}
          onSelectTab={setActiveTab}
          profiles={workspace.profiles}
          activeProfile={activeProfile}
          onActivateProfile={(id) => void handleActivateProfile(id)}
          proxyPort={proxyPort}
          vault={vault}
          darkMode={darkMode}
          onToggleDarkMode={() => setDarkMode((d) => !d)}
          onToggleOfflineMode={() =>
            void handleSaveProfile({ ...activeProfile, offlineMode: !activeProfile.offlineMode }).then(() =>
              showToast(
                !activeProfile.offlineMode
                  ? 'Offline Mode enabled in Chromium & IndexedDB cache.'
                  : 'Online Mode restored.',
              ),
            )
          }
          networkCount={networkLogs.length}
          mockRulesCount={mockRules.filter((r) => r.enabled).length}
          graphqlCount={graphqlOperations.length}
          wsFramesCount={wsFrames.length}
          oauthTokensCount={oauthTokens.length}
          securityFindingsCount={securityFindingsCount}
          fuzzAnomaliesCount={activeFuzzRun?.anomalies || 0}
          scrapeCount={scrapedNetwork.length + storageChanges.length + messagingRecords.length}
          scriptEventsCount={scriptEvents.length}
          extensionsCount={extensions.filter((e) => e.enabled).length}
          loadTestCount={loadTestHistory.length}
          recordingsCount={workspace.recordings.length}
        />

        <main className="flex-1 p-4 overflow-auto space-y-4 bg-[var(--bg-canvas)]">
          {toastMsg && (
            <div
              role="status"
              className="px-4 py-2.5 border-2 border-[var(--accent)] bg-[var(--surface)] font-mono text-xs font-medium text-[var(--ink)]"
            >
              {toastMsg}
            </div>
          )}

          {activeTab === 'browser' && (
            <div className="space-y-4">
              <BrowserViewport
                profile={activeProfile}
                browserStatus={browserStatus}
                latestFrame={latestFrame}
                challengePaused={challengePaused}
                canvasRef={canvasRef}
                onNavigate={(url) => void handleNavigate(url)}
                onBrowserAction={(act) => void handleBrowserAction(act)}
                onCreateTab={(url) => void handleCreateTab(url)}
                onActivateTab={(id) => void handleActivateTab(id)}
                onCloseTab={(id) => void handleCloseTab(id)}
                onToggleMacroRecord={() => void handleToggleMacroRecord()}
                onSaveSession={async () => {
                  const res = await apiJson<{ workspace: WorkspaceSnapshot }>(
                    `/api/profiles/${activeProfile.id}/save-session`,
                    { method: 'POST' },
                  );
                  const norm = normalizeWorkspace(res.workspace);
                  setWorkspace(norm);
                  syncOfflineMirror(norm);
                  showToast('Captured live cookies & storage snapshot into profile.');
                }}
                onChangeViewport={(width, height) =>
                  void handleSaveProfile({ ...activeProfile, viewportWidth: width, viewportHeight: height })
                }
                onChangeThrottling={(t) => void handleChangeThrottling(t)}
                sendMouse={sendMouse}
                sendKey={sendKey}
              />

              <InspectorPanel
                networkLogs={networkLogs}
                graphqlOperations={graphqlOperations}
                wsFrames={wsFrames}
                wsConnections={wsConnections}
                consoleLogs={consoleLogs}
                cookies={cookies}
                proxyPort={proxyPort}
                upstreamLabel={
                  activeProfile.upstreamProxy.enabled
                    ? `Upstream ${activeProfile.upstreamProxy.host}:${activeProfile.upstreamProxy.port}`
                    : 'Direct Route'
                }
                interceptorConfig={interceptorConfig}
                pendingIntercepts={pendingIntercepts}
                onUpdateInterceptorConfig={async (cfg: RequestInterceptorConfig) => {
                  const res = await apiJson<{ workspace: WorkspaceSnapshot; pendingIntercepts: InterceptedRequest[] }>(
                    '/api/interceptor/config',
                    {
                      method: 'POST',
                      body: JSON.stringify(cfg),
                    },
                  );
                  const norm = normalizeWorkspace(res.workspace);
                  setWorkspace(norm);
                  syncOfflineMirror(norm);
                  setPendingIntercepts(res.pendingIntercepts || []);
                  showToast(
                    cfg.enabled
                      ? 'Request Interceptor enabled — matching requests will pause for inspection.'
                      : 'Request Interceptor disabled — queued requests forwarded.',
                  );
                }}
                onResolveIntercept={async (requestId: string, resolution: InterceptorResolution) => {
                  const res = await apiJson<{ pendingIntercepts: InterceptedRequest[] }>(
                    `/api/interceptor/resolve/${encodeURIComponent(requestId)}`,
                    {
                      method: 'POST',
                      body: JSON.stringify(resolution),
                    },
                  );
                  setPendingIntercepts(res.pendingIntercepts || []);
                }}
                onForwardAllIntercepts={async () => {
                  const res = await apiJson<{ forwarded: number; pendingIntercepts: InterceptedRequest[] }>(
                    '/api/interceptor/forward-all',
                    { method: 'POST' },
                  );
                  setPendingIntercepts(res.pendingIntercepts || []);
                  showToast(`Forwarded ${res.forwarded} paused request(s).`);
                }}
                onExportHar={() => handleDownloadHar(true)}
                onExportPostman={handleDownloadPostman}
                onExportShellScript={handleDownloadShellScript}
                onClearWsFrames={() => void handleClearWsFrames()}
                onOpenSandboxLab={() => {
                  setActiveTab('browser');
                  void handleNavigate('/sandbox/lab');
                }}
                onNotify={showToast}
                onRefreshCookies={() => void refreshCookies()}
                onAddCookie={async (cookie) => {
                  const res = await apiJson<{ cookies: CookieItem[] }>('/api/cookies', {
                    method: 'POST',
                    body: JSON.stringify(cookie),
                  });
                  setCookies(res.cookies);
                  showToast(`Set cookie ${cookie.name}.`);
                }}
                onDeleteCookie={async (name, domain, path) => {
                  const params = new URLSearchParams({ name, domain, path });
                  const res = await apiJson<{ cookies: CookieItem[] }>(`/api/cookies?${params.toString()}`, {
                    method: 'DELETE',
                  });
                  setCookies(res.cookies);
                }}
                onClearCookies={async () => {
                  const res = await apiJson<{ cookies: CookieItem[] }>('/api/cookies?all=true', {
                    method: 'DELETE',
                  });
                  setCookies(res.cookies);
                  showToast('Cleared all Chromium cookies.');
                }}
                onClearLogs={async (target) => {
                  await apiJson('/api/logs/clear', {
                    method: 'POST',
                    body: JSON.stringify({ target }),
                  });
                  if (target === 'network') setNetworkLogs([]);
                  if (target === 'console') setConsoleLogs([]);
                }}
              />
            </div>
          )}

          {activeTab === 'security' && (
            <SecurityScanPanel
              networkLogs={networkLogs}
              cookies={cookies}
              oauthTokens={oauthTokens}
              onProbeSandbox={async () => {
                await handleNavigate('/sandbox/privacy-probe');
                await new Promise((r) => setTimeout(r, 350));
                await handleNavigate('/sandbox/shop');
                await new Promise((r) => setTimeout(r, 350));
                await refreshCookies();
              }}
              onNotify={showToast}
            />
          )}

          {activeTab === 'fuzzer' && (
            <ApiFuzzerPanel
              activeRun={activeFuzzRun}
              networkLogs={networkLogs}
              onStartRun={async (cfg: FuzzRunConfig) => {
                const res = await apiJson<{ run: FuzzRunSummary }>('/api/fuzz/start', {
                  method: 'POST',
                  body: JSON.stringify(cfg),
                });
                setActiveFuzzRun(res.run);
              }}
              onStopRun={async () => {
                const res = await apiJson<{ run: FuzzRunSummary | null }>('/api/fuzz/stop', {
                  method: 'POST',
                });
                if (res.run) setActiveFuzzRun(res.run);
              }}
              onNotify={showToast}
            />
          )}

          {activeTab === 'mockrules' && (
            <MockRulesPanel
              rules={mockRules}
              onSaveRule={async (rule: Partial<MockRule>) => {
                const res = await apiJson<{ workspace: WorkspaceSnapshot }>('/api/mock-rules', {
                  method: 'POST',
                  body: JSON.stringify(rule),
                });
                const norm = normalizeWorkspace(res.workspace);
                setWorkspace(norm);
                syncOfflineMirror(norm);
              }}
              onDeleteRule={async (id: string) => {
                const res = await apiJson<{ workspace: WorkspaceSnapshot }>(
                  `/api/mock-rules/${encodeURIComponent(id)}`,
                  { method: 'DELETE' },
                );
                const norm = normalizeWorkspace(res.workspace);
                setWorkspace(norm);
                syncOfflineMirror(norm);
              }}
              onTestInBrowser={(url: string) => {
                setActiveTab('browser');
                void handleNavigate(url);
              }}
              onNotify={showToast}
            />
          )}

          {activeTab === 'hardiff' && (
            <HarDiffPanel
              networkLogs={networkLogs}
              activeProfile={activeProfile}
              profiles={workspace.profiles}
              cookies={cookies}
              currentUrl={browserStatus.currentUrl}
              onNotify={showToast}
            />
          )}

          {activeTab === 'graphql' && (
            <GraphQLInspectorPanel
              operations={graphqlOperations}
              onNotify={showToast}
              onOpenSandboxLab={() => {
                setActiveTab('browser');
                void handleNavigate('/sandbox/lab');
              }}
              onClearNetwork={() => {
                void apiJson('/api/logs/clear', {
                  method: 'POST',
                  body: JSON.stringify({ target: 'network' }),
                }).then(() => setNetworkLogs([]));
              }}
            />
          )}

          {activeTab === 'websocket' && (
            <WebSocketInspectorPanel
              frames={wsFrames}
              connections={wsConnections}
              onClearFrames={() => void handleClearWsFrames()}
              onOpenSandboxLab={() => {
                setActiveTab('browser');
                void handleNavigate('/sandbox/lab');
              }}
              onNotify={showToast}
            />
          )}

          {activeTab === 'oauth' && (
            <OAuthVaultPanel
              tokens={oauthTokens}
              onSaveToken={async (token: Partial<OAuthTokenEntry>) => {
                const res = await apiJson<{ workspace: WorkspaceSnapshot }>('/api/oauth-tokens', {
                  method: 'POST',
                  body: JSON.stringify(token),
                });
                const norm = normalizeWorkspace(res.workspace);
                setWorkspace(norm);
                syncOfflineMirror(norm);
              }}
              onDeleteToken={async (id: string) => {
                const res = await apiJson<{ workspace: WorkspaceSnapshot }>(`/api/oauth-tokens/${encodeURIComponent(id)}`, {
                  method: 'DELETE',
                });
                const norm = normalizeWorkspace(res.workspace);
                setWorkspace(norm);
                syncOfflineMirror(norm);
                showToast('Deleted OAuth token from encrypted vault.');
              }}
              onOpenSandboxLab={() => {
                setActiveTab('browser');
                void handleNavigate('/sandbox/lab');
              }}
              onNotify={showToast}
            />
          )}

          {activeTab === 'scraper' && (
            <ScraperPanel
              scrapeConfig={scrapeConfig}
              scrapedNetwork={scrapedNetwork}
              storageChanges={storageChanges}
              messagingRecords={messagingRecords}
              onSaveConfig={async (cfg: ScrapeConfig) => {
                const res = await apiJson<{ workspace: WorkspaceSnapshot }>('/api/scrape/config', {
                  method: 'POST',
                  body: JSON.stringify(cfg),
                });
                const norm = normalizeWorkspace(res.workspace);
                setWorkspace(norm);
                syncOfflineMirror(norm);
                showToast('Updated scraping and URL exclusion filters.');
              }}
              onCollectSnapshot={async () => {
                const res = await apiJson<{
                  snapshot: {
                    url: string;
                    localStorage: Record<string, string>;
                    sessionStorage: Record<string, string>;
                    indexedDB: string[];
                    cacheStorage: string[];
                    serviceWorkers: string[];
                    cookies: Array<{ name: string; value: string }>;
                  };
                  logFile: { fileName: string; filePath: string; content: string; sizeBytes: number };
                }>('/api/scrape/snapshot', { method: 'POST' });
                showToast(`Scraped live storage & worker state for ${res.snapshot.url}.`);
                return res;
              }}
              onFetchLogFile={() =>
                apiJson<{ fileName: string; filePath: string; content: string; sizeBytes: number }>(
                  '/api/scrape/log-file',
                )
              }
              onClearScrapes={async (clearFile) => {
                await apiJson('/api/scrape/clear', {
                  method: 'POST',
                  body: JSON.stringify({ target: 'all', clearFile }),
                });
                setScrapedNetwork([]);
                setStorageChanges([]);
                setMessagingRecords([]);
                showToast(clearFile ? 'Cleared buffers and external text log file.' : 'Cleared in-memory scrape buffers.');
              }}
            />
          )}

          {activeTab === 'scripts' && (
            <ScriptGuardPanel
              config={scriptMonitorConfig}
              events={scriptEvents}
              onSaveConfig={async (cfg: ScriptMonitorConfig) => {
                const res = await apiJson<{ workspace: WorkspaceSnapshot }>('/api/scripts/config', {
                  method: 'POST',
                  body: JSON.stringify(cfg),
                });
                const norm = normalizeWorkspace(res.workspace);
                setWorkspace(norm);
                syncOfflineMirror(norm);
                showToast('Applied Script Guard detection & blocking rules.');
              }}
              onClearEvents={async () => {
                await apiJson('/api/scrape/clear', {
                  method: 'POST',
                  body: JSON.stringify({ target: 'scripts', clearFile: false }),
                });
                setScriptEvents([]);
              }}
            />
          )}

          {activeTab === 'extensions' && (
            <ExtensionsPanel
              extensions={extensions}
              onSaveExtension={async (ext: ChromiumExtension) => {
                const res = await apiJson<{ workspace: WorkspaceSnapshot }>('/api/extensions', {
                  method: 'POST',
                  body: JSON.stringify(ext),
                });
                const norm = normalizeWorkspace(res.workspace);
                setWorkspace(norm);
                syncOfflineMirror(norm);
                showToast(`Saved unpacked extension "${ext.name}".`);
              }}
              onDeleteExtension={async (id: string) => {
                const res = await apiJson<{ workspace: WorkspaceSnapshot }>(`/api/extensions/${id}`, {
                  method: 'DELETE',
                });
                const norm = normalizeWorkspace(res.workspace);
                setWorkspace(norm);
                syncOfflineMirror(norm);
              }}
            />
          )}

          {activeTab === 'automation' && (
            <AutomationPanel
              suites={workspace.suites}
              activeProfile={activeProfile}
              recordedSteps={recordedSteps}
              isAutomationRunning={browserStatus.isAutomationRunning}
              lastStepStatus={lastStepStatus}
              onClearRecordedSteps={() => setRecordedSteps([])}
              onSaveSuite={async (suite: AutomationSuite) => {
                const res = await apiJson<{ workspace: WorkspaceSnapshot }>('/api/suites', {
                  method: 'POST',
                  body: JSON.stringify(suite),
                });
                const norm = normalizeWorkspace(res.workspace);
                setWorkspace(norm);
                syncOfflineMirror(norm);
              }}
              onRunSuite={async (steps, scriptCode) => {
                setActiveTab('browser');
                return apiJson<{ ok: boolean; message: string }>('/api/suites/run', {
                  method: 'POST',
                  body: JSON.stringify({ steps, scriptCode }),
                });
              }}
              onGenerateAiTest={async (goal, steps) => {
                return apiJson<{ suiteName: string; playwrightCode: string; steps: MacroStep[] }>(
                  '/api/tests/generate',
                  {
                    method: 'POST',
                    body: JSON.stringify({ goal, targetUrl: browserStatus.currentUrl, recordedSteps: steps }),
                  },
                );
              }}
            />
          )}

          {activeTab === 'loadtest' && (
            <LoadTestPanel
              suites={loadTestSuites}
              history={loadTestHistory}
              activeRun={activeLoadTest}
              networkLogs={networkLogs}
              activeProfile={activeProfile}
              onStartRun={async (cfg: LoadTestConfig) => {
                const res = await apiJson<{ run: LoadTestRunSummary }>('/api/load-test/start', {
                  method: 'POST',
                  body: JSON.stringify(cfg),
                });
                setActiveLoadTest(res.run);
              }}
              onStopRun={async () => {
                const res = await apiJson<{ run: LoadTestRunSummary | null }>('/api/load-test/stop', {
                  method: 'POST',
                });
                if (res.run) setActiveLoadTest(res.run);
                showToast('Stopped active load test run.');
              }}
              onSaveSuite={async (suite: LoadTestSuite) => {
                const res = await apiJson<{ workspace: WorkspaceSnapshot }>('/api/load-test/suites', {
                  method: 'POST',
                  body: JSON.stringify(suite),
                });
                const norm = normalizeWorkspace(res.workspace);
                setWorkspace(norm);
                syncOfflineMirror(norm);
              }}
              onDeleteSuite={async (id: string) => {
                const res = await apiJson<{ workspace: WorkspaceSnapshot }>(`/api/load-test/suites/${id}`, {
                  method: 'DELETE',
                });
                const norm = normalizeWorkspace(res.workspace);
                setWorkspace(norm);
                syncOfflineMirror(norm);
                showToast('Deleted load test suite.');
              }}
              onClearHistory={async () => {
                const res = await apiJson<{ workspace: WorkspaceSnapshot }>('/api/load-test/history/clear', {
                  method: 'POST',
                });
                const norm = normalizeWorkspace(res.workspace);
                setWorkspace(norm);
                syncOfflineMirror(norm);
                setActiveLoadTest(null);
                showToast('Cleared load test run history.');
              }}
              onNotify={showToast}
            />
          )}

          {activeTab === 'privacy' && (
            <PrivacyPanel
              profile={activeProfile}
              proxyPort={proxyPort}
              onSaveProfile={handleSaveProfile}
              onTestUpstreamProxy={(config) =>
                apiJson<{ ok: boolean; latencyMs: number; message: string }>('/api/proxy/test', {
                  method: 'POST',
                  body: JSON.stringify(config),
                })
              }
              onProbeTls={(config: TlsFingerprintConfig) =>
                apiJson<TlsProbeResult>('/api/privacy/tls-probe', {
                  method: 'POST',
                  body: JSON.stringify(config),
                })
              }
            />
          )}

          {activeTab === 'profiles' && (
            <ProfilesVaultPanel
              profiles={workspace.profiles}
              activeProfileId={workspace.activeProfileId}
              vault={vault}
              offlineSyncTime={offlineSyncTime}
              onActivateProfile={handleActivateProfile}
              onCreateOrUpdateProfile={handleSaveProfile}
              onDeleteProfile={async (id) => {
                const res = await apiJson<{ workspace: WorkspaceSnapshot }>(`/api/profiles/${id}`, {
                  method: 'DELETE',
                });
                const norm = normalizeWorkspace(res.workspace);
                setWorkspace(norm);
                syncOfflineMirror(norm);
              }}
              onSaveSession={async (id) => {
                const res = await apiJson<{ workspace: WorkspaceSnapshot }>(`/api/profiles/${id}/save-session`, {
                  method: 'POST',
                });
                const norm = normalizeWorkspace(res.workspace);
                setWorkspace(norm);
                syncOfflineMirror(norm);
                showToast('Session snapshot saved.');
              }}
              onRestoreSession={async (id) => {
                await apiJson(`/api/profiles/${id}/restore-session`, { method: 'POST' });
                void refreshCookies();
                showToast('Restored saved session state into Chromium.');
              }}
              onSetVaultPassphrase={async (passphrase) => {
                const res = await apiJson<{ vault: VaultStateSummary }>('/api/vault/set-passphrase', {
                  method: 'POST',
                  body: JSON.stringify({ passphrase }),
                });
                setVault(res.vault);
              }}
              onLockVault={async () => {
                const res = await apiJson<{ vault: VaultStateSummary }>('/api/vault/lock', { method: 'POST' });
                setVault(res.vault);
              }}
            />
          )}

          {activeTab === 'plugins' && (
            <PluginsPanel
              plugins={workspace.plugins}
              onSavePlugin={async (plugin: PluginDefinition) => {
                const res = await apiJson<{ workspace: WorkspaceSnapshot }>('/api/plugins', {
                  method: 'POST',
                  body: JSON.stringify(plugin),
                });
                const norm = normalizeWorkspace(res.workspace);
                setWorkspace(norm);
                syncOfflineMirror(norm);
              }}
              onDeletePlugin={async (id) => {
                const res = await apiJson<{ workspace: WorkspaceSnapshot }>(`/api/plugins/${id}`, {
                  method: 'DELETE',
                });
                const norm = normalizeWorkspace(res.workspace);
                setWorkspace(norm);
                syncOfflineMirror(norm);
              }}
            />
          )}

          {activeTab === 'recordings' && (
            <RecordingsPanel
              recordings={workspace.recordings}
              onDeleteRecording={async (id) => {
                const res = await apiJson<{ workspace: WorkspaceSnapshot }>(`/api/recordings/${id}`, {
                  method: 'DELETE',
                });
                const norm = normalizeWorkspace(res.workspace);
                setWorkspace(norm);
                syncOfflineMirror(norm);
              }}
            />
          )}

          {activeTab === 'export' && (
            <ExportImportPanel
              networkLogCount={networkLogs.length}
              savedSessionCount={workspace.profiles.filter((p) => Boolean(p.savedSession)).length}
              onExport={(passphrase) =>
                apiJson<ExportBundle>('/api/export', {
                  method: 'POST',
                  body: JSON.stringify({ passphrase }),
                })
              }
              onDownloadHar={(includeSessions) => handleDownloadHar(includeSessions)}
              onDownloadPostman={() => handleDownloadPostman(networkLogs)}
              onDownloadShellScript={() => handleDownloadShellScript(networkLogs)}
              onImport={async (bundle, passphrase) => {
                const res = await apiJson<{ workspace: WorkspaceSnapshot }>('/api/import', {
                  method: 'POST',
                  body: JSON.stringify({ bundle, passphrase }),
                });
                const norm = normalizeWorkspace(res.workspace);
                setWorkspace(norm);
                syncOfflineMirror(norm);
                showToast('Imported workspace configuration.');
              }}
            />
          )}
        </main>
      </div>
    </div>
  );
}
