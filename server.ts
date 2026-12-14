import 'dotenv/config';
import express from 'express';
import fs from 'node:fs';
import http from 'node:http';
import path from 'node:path';
import { WebSocketServer, type WebSocket } from 'ws';
import { ChromiumEngine } from './server/chromium';
import { ExtensionStore } from './server/extensions';
import { ApiFuzzRunner } from './server/fuzzer';
import { generateAutomatedTestSuite } from './server/gemini';
import { LoadTestRunner } from './server/loadTester';
import { MiddlemanProxyServer, testUpstreamProxyConnectivity } from './server/proxy';
import { SessionVideoRecorder } from './server/recorder';
import { registerSandboxRoutes } from './server/sandbox';
import { ScrapeLogger } from './server/scraper';
import { runLiveTlsFingerprintProbe } from './server/tlsProbe';
import { decryptJsonPayload, EncryptedVaultStore } from './server/vault';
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
} from './src/shared/defaults';
import { resolveDataDir } from './src/shared/electronConfig';
import { buildHarArchive } from './src/shared/har';
import { clampMockDelayMs, clampMockStatusCode, validateMockRulePattern } from './src/shared/mockRules';
import {
  parseAutomationScript,
  shouldScrapeUrl,
  validateUpstreamProxy,
  validateWorkspaceImport,
} from './src/shared/rules';
import { clampCpuThrottleRate, normalizeNetworkThrottlePreset } from './src/shared/throttling';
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
  WebSocketConnectionInfo,
  WebSocketFrameEntry,
  WorkspaceSnapshot,
} from './src/shared/types';

export interface WorkbenchServerOptions {
  port?: number;
  host?: string;
  dataDir?: string;
  staticDir?: string;
  production?: boolean;
  registerSignalHandlers?: boolean;
}

export interface WorkbenchServerHandle {
  port: number;
  origin: string;
  proxyPort: number;
  dataDir: string;
  shutdown: () => Promise<void>;
}

function ensureSnapshotDefaults(ws: WorkspaceSnapshot): WorkspaceSnapshot {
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

export async function startWorkbenchServer(
  options: WorkbenchServerOptions = {},
): Promise<WorkbenchServerHandle> {
  const requestedPort = options.port ?? Number(process.env.PORT || 3000);
  const host = options.host ?? '0.0.0.0';
  const isProduction = options.production ?? process.env.NODE_ENV === 'production';
  const dataDir = path.resolve(
    resolveDataDir({
      explicitDataDir: options.dataDir,
      envDataDir: process.env.PRISMQA_DATA_DIR,
      cwd: process.cwd(),
    }),
  );
  fs.mkdirSync(dataDir, { recursive: true });

  let localOrigin = `http://127.0.0.1:${requestedPort || 3000}`;

  const app = express();
  app.use(express.json({ limit: '25mb' }));

  const vault = new EncryptedVaultStore(dataDir);
  let offlineMemorySnapshot: WorkspaceSnapshot = ensureSnapshotDefaults(
    vault.getSnapshot() || createInitialWorkspaceSnapshot(),
  );

  const getActiveSnapshot = (): WorkspaceSnapshot => {
    const fromVault = vault.getSnapshot();
    if (fromVault) {
      const normalized = ensureSnapshotDefaults(fromVault);
      offlineMemorySnapshot = normalized;
      return normalized;
    }
    return offlineMemorySnapshot;
  };

  const getActiveProfile = (): BrowserProfile => {
    const snap = getActiveSnapshot();
    return snap.profiles.find((p) => p.id === snap.activeProfileId) || snap.profiles[0];
  };

  const getPlugins = (): PluginDefinition[] => getActiveSnapshot().plugins;
  const getScrapeConfig = (): ScrapeConfig => getActiveSnapshot().scrapeConfig || createDefaultScrapeConfig();
  const getScriptConfig = (): ScriptMonitorConfig =>
    getActiveSnapshot().scriptMonitorConfig || createDefaultScriptMonitorConfig();
  const getInterceptorConfig = (): RequestInterceptorConfig =>
    getActiveSnapshot().interceptorConfig || createDefaultInterceptorConfig();
  const getOAuthTokens = (): OAuthTokenEntry[] =>
    getActiveSnapshot().oauthTokens || createDefaultOAuthTokens();
  const getMockRules = (): MockRule[] =>
    getActiveSnapshot().mockRules || createDefaultMockRules();
  const getExtensions = (): ChromiumExtension[] => getActiveSnapshot().extensions || createDefaultExtensions();

  const scrapeLogger = new ScrapeLogger(path.join(dataDir, 'scrapes'));
  const extensionStore = new ExtensionStore(path.join(dataDir, 'extensions'));
  extensionStore.syncAll(getExtensions());

  const proxyServer = new MiddlemanProxyServer(getActiveProfile, getPlugins, getOAuthTokens, getMockRules);
  const proxyPort = await proxyServer.start();

  const chromium = new ChromiumEngine({
    proxyPort,
    localOrigin,
    profilesRootDir: path.join(dataDir, 'browser-profiles'),
    initialProfile: getActiveProfile(),
    initialPlugins: getPlugins(),
    initialScrapeConfig: getScrapeConfig(),
    initialScriptMonitorConfig: getScriptConfig(),
    initialInterceptorConfig: getInterceptorConfig(),
    initialOAuthTokens: getOAuthTokens(),
    initialMockRules: getMockRules(),
    initialExtensions: getExtensions(),
  });

  const networkBuffer: NetworkLogEntry[] = [];
  const consoleBuffer: ConsoleLogEntry[] = [];
  const wsFramesBuffer: WebSocketFrameEntry[] = [];
  const wsConnectionsMap = new Map<string, WebSocketConnectionInfo>();

  const handleScrapedNetwork = (entry: NetworkLogEntry) => {
    const cfg = getScrapeConfig();
    if (!cfg.enabled || !cfg.captureNetworkPayloads) return;
    if (!shouldScrapeUrl(entry.url, cfg)) return;
    const rec: ScrapedNetworkRecord = {
      id: `sn-${entry.id}`,
      timestamp: entry.timestamp,
      direction: entry.requestBody ? 'exchange' : 'received',
      method: entry.method,
      url: entry.url,
      status: entry.status,
      headers: { ...entry.requestHeaders, ...entry.responseHeaders },
      bodySnippet: entry.requestBody
        ? `REQ: ${entry.requestBody}\nRES: ${entry.responseBodySnippet || ''}`
        : entry.responseBodySnippet,
      sizeBytes: entry.sizeBytes,
    };
    scrapeLogger.recordScrapedNetwork(rec, cfg.writeExternalFile, cfg.logFileName);
    broadcastWs({ type: 'scrape-network', payload: rec });
  };

  const pushNetwork = (entry: NetworkLogEntry) => {
    networkBuffer.unshift(entry);
    if (networkBuffer.length > 250) networkBuffer.length = 250;
    broadcastWs({ type: 'network', payload: entry });
    handleScrapedNetwork(entry);
  };

  const pushConsole = (entry: ConsoleLogEntry) => {
    consoleBuffer.unshift(entry);
    if (consoleBuffer.length > 250) consoleBuffer.length = 250;
    broadcastWs({ type: 'console', payload: entry });
  };

  proxyServer.on('traffic', pushNetwork);
  chromium.on('cdp-network', pushNetwork);
  chromium.on('console', pushConsole);

  chromium.on('storage-change', (record: StorageChangeRecord) => {
    const cfg = getScrapeConfig();
    if (!cfg.enabled || !cfg.captureStorageChanges) return;
    if (!shouldScrapeUrl(record.url, cfg)) return;
    scrapeLogger.recordStorageChange(record, cfg.writeExternalFile, cfg.logFileName);
    broadcastWs({ type: 'scrape-storage', payload: record });
  });

  chromium.on('messaging', (record: MessagingRecord) => {
    const cfg = getScrapeConfig();
    if (!cfg.enabled || !cfg.captureMessaging) return;
    if (!shouldScrapeUrl(record.url, cfg)) return;
    scrapeLogger.recordMessaging(record, cfg.writeExternalFile, cfg.logFileName);
    broadcastWs({ type: 'scrape-messaging', payload: record });
  });

  chromium.on('script-event', (evt: ScriptCompilationEvent) => {
    const cfg = getScrapeConfig();
    const writeFile = cfg.enabled && cfg.writeExternalFile;
    scrapeLogger.recordScriptEvent(evt, writeFile, cfg.logFileName);
    broadcastWs({ type: 'script-event', payload: evt });
  });

  chromium.on('tabs-changed', (payload) => {
    broadcastWs({ type: 'tabs', payload });
  });

  chromium.on('intercepts-changed', (payload: InterceptedRequest[]) => {
    broadcastWs({ type: 'intercepts-changed', payload });
  });

  chromium.on('ws-frame', (frame: WebSocketFrameEntry) => {
    wsFramesBuffer.unshift(frame);
    if (wsFramesBuffer.length > 300) wsFramesBuffer.length = 300;
    broadcastWs({ type: 'ws-frame', payload: frame });
  });

  chromium.on('ws-connection', (conn: WebSocketConnectionInfo) => {
    wsConnectionsMap.set(conn.id, conn);
    if (wsConnectionsMap.size > 40) {
      const oldestKey = wsConnectionsMap.keys().next().value;
      if (oldestKey) wsConnectionsMap.delete(oldestKey);
    }
    broadcastWs({ type: 'ws-connection', payload: conn });
  });

  const recorder = new SessionVideoRecorder(path.join(dataDir, 'recordings'));
  const loadTester = new LoadTestRunner(localOrigin);
  const fuzzRunner = new ApiFuzzRunner(localOrigin);

  fuzzRunner.on('progress', (summary: FuzzRunSummary) => {
    broadcastWs({ type: 'fuzz-progress', payload: summary });
  });

  fuzzRunner.on('finished', (summary: FuzzRunSummary) => {
    broadcastWs({ type: 'fuzz-progress', payload: summary });
  });

  loadTester.on('progress', (summary: LoadTestRunSummary) => {
    broadcastWs({ type: 'load-test-progress', payload: summary });
  });

  loadTester.on('finished', (summary: LoadTestRunSummary) => {
    try {
      if (vault.getSnapshot()) {
        vault.updateSnapshot((ws) => {
          const base = ensureSnapshotDefaults(ws);
          return {
            ...base,
            loadTestHistory: [
              summary,
              ...(base.loadTestHistory || []).filter((item) => item.id !== summary.id),
            ].slice(0, 20),
          };
        });
      }
    } catch {
      // Vault might be locked while run finished
    }
    broadcastWs({ type: 'load-test-progress', payload: summary });
    broadcastWs({ type: 'state-sync', payload: getStatePayload() });
  });

  chromium.on('frame', (frame: { data: string; width: number; height: number }) => {
    recorder.pushFrameBase64(frame.data);
    broadcastWs({ type: 'frame', payload: frame });
  });

  chromium.on('navigated', (payload: { url: string }) => {
    broadcastWs({ type: 'navigated', payload });
  });

  chromium.on('macro-step-recorded', (step) => {
    broadcastWs({ type: 'macro-recorded', payload: step });
  });

  chromium.on('automation-step', (status) => {
    broadcastWs({ type: 'automation-step', payload: status });
  });

  chromium.on('challenge-paused', (info) => {
    broadcastWs({ type: 'challenge-paused', payload: info });
  });

  chromium.on('challenge-resumed', (info) => {
    broadcastWs({ type: 'challenge-resumed', payload: info });
  });

  chromium.on('auto-session-saved', ({ profileId, snapshot }) => {
    if (vault.getSnapshot()) {
      vault.updateSnapshot((ws) => ({
        ...ensureSnapshotDefaults(ws),
        profiles: ws.profiles.map((p) =>
          p.id === profileId ? { ...p, savedSession: snapshot, updatedAt: new Date().toISOString() } : p,
        ),
      }));
      broadcastWs({ type: 'state-sync', payload: getStatePayload() });
    }
  });

  const httpServer = http.createServer(app);
  const wss = new WebSocketServer({ noServer: true });
  const wssEcho = new WebSocketServer({ noServer: true });
  const clients = new Set<WebSocket>();

  httpServer.on('upgrade', (request, socket, head) => {
    const reqUrl = request.url || '/';
    const pathname = reqUrl.split('?')[0];
    if (pathname === '/ws') {
      wss.handleUpgrade(request, socket, head, (ws) => {
        wss.emit('connection', ws, request);
      });
    } else if (pathname === '/ws-echo') {
      wssEcho.handleUpgrade(request, socket, head, (ws) => {
        wssEcho.emit('connection', ws, request);
      });
    } else {
      socket.destroy();
    }
  });

  wssEcho.on('connection', (ws) => {
    ws.send(JSON.stringify({ type: 'welcome', service: 'PrismQA Sandbox WS Echo', ts: new Date().toISOString() }));
    ws.on('message', (data, isBinary) => {
      if (isBinary) {
        ws.send(data, { binary: true });
      } else {
        const text = data.toString('utf8');
        ws.send(JSON.stringify({ echo: text, serverTs: new Date().toISOString() }));
      }
    });
  });

  function broadcastWs(message: { type: string; payload: unknown }) {
    const serialized = JSON.stringify(message);
    for (const client of clients) {
      if (client.readyState === client.OPEN) {
        client.send(serialized);
      }
    }
  }

  wss.on('connection', (ws) => {
    clients.add(ws);
    ws.send(
      JSON.stringify({
        type: 'init',
        payload: {
          ...getStatePayload(),
          networkLogs: networkBuffer.slice(0, 100),
          consoleLogs: consoleBuffer.slice(0, 100),
          scrapedNetwork: scrapeLogger.scrapedNetwork.slice(0, 100),
          storageChanges: scrapeLogger.storageChanges.slice(0, 100),
          messagingRecords: scrapeLogger.messagingRecords.slice(0, 100),
          scriptEvents: scrapeLogger.scriptEvents.slice(0, 120),
          wsFrames: wsFramesBuffer.slice(0, 150),
          wsConnections: Array.from(wsConnectionsMap.values()),
          activeLoadTest: loadTester.getLatestSummary(),
          activeFuzzRun: fuzzRunner.getLatestSummary(),
          pendingIntercepts: chromium.getPendingIntercepts(),
        },
      }),
    );

    void chromium.captureSingleFrameFallback();

    ws.on('message', async (raw) => {
      try {
        const msg = JSON.parse(raw.toString('utf8')) as { type: string; payload?: Record<string, unknown> };
        if (msg.type === 'mouse' && msg.payload) {
          await chromium.dispatchMouse(msg.payload as Parameters<ChromiumEngine['dispatchMouse']>[0]);
        } else if (msg.type === 'key' && msg.payload) {
          await chromium.dispatchKey(msg.payload as Parameters<ChromiumEngine['dispatchKey']>[0]);
        }
      } catch {
        // Ignore malformed input frame
      }
    });

    ws.on('close', () => {
      clients.delete(ws);
    });
  });

  function getStatePayload() {
    const vaultSummary = vault.getSummary();
    return {
      vault: vaultSummary,
      proxyPort,
      browser: chromium.getStatus(),
      workspace: vaultSummary.unlocked ? getActiveSnapshot() : null,
      pendingIntercepts: chromium.getPendingIntercepts(),
    };
  }

  // Register built-in QA Sandbox Target Pages
  registerSandboxRoutes(app);

  // State & Vault Routes
  app.get('/api/state', (_req, res) => {
    res.json({
      ...getStatePayload(),
      networkLogs: networkBuffer.slice(0, 120),
      consoleLogs: consoleBuffer.slice(0, 120),
      scrapedNetwork: scrapeLogger.scrapedNetwork.slice(0, 120),
      storageChanges: scrapeLogger.storageChanges.slice(0, 120),
      messagingRecords: scrapeLogger.messagingRecords.slice(0, 120),
      scriptEvents: scrapeLogger.scriptEvents.slice(0, 120),
      wsFrames: wsFramesBuffer.slice(0, 150),
      wsConnections: Array.from(wsConnectionsMap.values()),
      activeLoadTest: loadTester.getLatestSummary(),
      activeFuzzRun: fuzzRunner.getLatestSummary(),
      pendingIntercepts: chromium.getPendingIntercepts(),
    });
  });

  app.post('/api/vault/set-passphrase', (req, res) => {
    try {
      const summary = vault.setPassphrase(String(req.body?.passphrase || ''));
      res.json({ vault: summary });
    } catch (err) {
      res.status(400).json({ error: err instanceof Error ? err.message : 'Failed to set passphrase' });
    }
  });

  app.post('/api/vault/lock', (_req, res) => {
    try {
      const summary = vault.lock();
      res.json({ vault: summary, workspace: null });
    } catch (err) {
      res.status(400).json({ error: err instanceof Error ? err.message : 'Failed to lock vault' });
    }
  });

  app.post('/api/vault/unlock', (req, res) => {
    try {
      const summary = vault.unlock(String(req.body?.passphrase || ''));
      res.json({ vault: summary, workspace: getActiveSnapshot() });
    } catch (err) {
      res.status(401).json({ error: err instanceof Error ? err.message : 'Invalid passphrase' });
    }
  });

  app.post('/api/vault/reset', (_req, res) => {
    const summary = vault.resetToDefault();
    res.json({ vault: summary, workspace: getActiveSnapshot() });
  });

  // Browser Control & Multi-Tab Routes
  app.post('/api/browser/navigate', async (req, res) => {
    try {
      const target = await chromium.navigate(String(req.body?.url || ''));
      res.json({ url: target, browser: chromium.getStatus() });
    } catch (err) {
      res.status(400).json({ error: err instanceof Error ? err.message : 'Navigation failed' });
    }
  });

  app.post('/api/browser/action', async (req, res) => {
    try {
      const action = String(req.body?.action || '');
      if (action === 'reload') await chromium.reload();
      else if (action === 'back') await chromium.goBack();
      else if (action === 'forward') await chromium.goForward();
      else if (action === 'restart') await chromium.launch(getActiveProfile(), getPlugins(), chromium.getStatus().currentUrl || '/sandbox/shop');
      else if (action === 'resume-challenge') chromium.resumeChallenge();
      else if (action === 'stop-automation') chromium.stopAutomation();
      res.json({ browser: chromium.getStatus() });
    } catch (err) {
      res.status(500).json({ error: err instanceof Error ? err.message : 'Action failed' });
    }
  });

  app.post('/api/browser/macro-recording', async (req, res) => {
    await chromium.setMacroRecording(Boolean(req.body?.enabled));
    res.json({ browser: chromium.getStatus() });
  });

  app.post('/api/browser/throttling', async (req, res) => {
    try {
      const throttling: ThrottlingConfig = {
        cpuRate: clampCpuThrottleRate(req.body?.cpuRate),
        networkPreset: normalizeNetworkThrottlePreset(req.body?.networkPreset),
      };
      const nextWorkspace = vault.updateSnapshot((ws) => {
        const base = ensureSnapshotDefaults(ws);
        return {
          ...base,
          profiles: base.profiles.map((p) =>
            p.id === base.activeProfileId
              ? {
                  ...p,
                  throttling,
                  offlineMode: throttling.networkPreset === 'offline',
                  updatedAt: new Date().toISOString(),
                }
              : p,
          ),
        };
      });
      await chromium.setThrottling(throttling);
      broadcastWs({ type: 'state-sync', payload: getStatePayload() });
      res.json({ workspace: nextWorkspace, browser: chromium.getStatus(), throttling });
    } catch (err) {
      res.status(400).json({ error: err instanceof Error ? err.message : 'Failed to update throttling' });
    }
  });

  app.post('/api/tabs', async (req, res) => {
    try {
      const url = typeof req.body?.url === 'string' && req.body.url.trim() ? req.body.url : '/sandbox/shop';
      await chromium.createTab(url);
      res.json({ browser: chromium.getStatus() });
    } catch (err) {
      res.status(400).json({ error: err instanceof Error ? err.message : 'Failed to open tab' });
    }
  });

  app.post('/api/tabs/:id/activate', async (req, res) => {
    try {
      await chromium.activateTab(req.params.id);
      res.json({ browser: chromium.getStatus() });
    } catch (err) {
      res.status(400).json({ error: err instanceof Error ? err.message : 'Failed to switch tab' });
    }
  });

  app.delete('/api/tabs/:id', async (req, res) => {
    try {
      await chromium.closeTab(req.params.id);
      res.json({ browser: chromium.getStatus() });
    } catch (err) {
      res.status(400).json({ error: err instanceof Error ? err.message : 'Failed to close tab' });
    }
  });

  // Scraping, Storage & External Text File Log Routes
  app.get('/api/scrape/state', (_req, res) => {
    const cfg = getScrapeConfig();
    const logFile = scrapeLogger.readExternalLogTail(cfg.logFileName);
    res.json({
      scrapeConfig: cfg,
      scrapedNetwork: scrapeLogger.scrapedNetwork.slice(0, 150),
      storageChanges: scrapeLogger.storageChanges.slice(0, 150),
      messagingRecords: scrapeLogger.messagingRecords.slice(0, 150),
      logFile,
    });
  });

  app.post('/api/scrape/config', async (req, res) => {
    try {
      const cfg = req.body as ScrapeConfig;
      const nextWorkspace = vault.updateSnapshot((ws) => ({
        ...ensureSnapshotDefaults(ws),
        scrapeConfig: cfg,
      }));
      await chromium.updateRuntimePolicies({ scrapeConfig: cfg });
      res.json({ workspace: nextWorkspace });
    } catch (err) {
      res.status(400).json({ error: err instanceof Error ? err.message : 'Failed to update scrape configuration' });
    }
  });

  app.post('/api/scrape/snapshot', async (_req, res) => {
    try {
      const cfg = getScrapeConfig();
      const snapshot = await chromium.collectStorageSnapshot();
      const ts = new Date().toISOString();

      if (cfg.enabled && shouldScrapeUrl(snapshot.url, cfg)) {
        const pushSnap = (
          storageType: StorageChangeRecord['storageType'],
          key: string,
          val: string,
        ) => {
          const rec: StorageChangeRecord = {
            id: `snap-${Date.now()}-${Math.floor(Math.random() * 10000)}`,
            timestamp: ts,
            storageType,
            operation: 'snapshot',
            url: snapshot.url,
            key,
            newValue: val,
          };
          scrapeLogger.recordStorageChange(rec, cfg.writeExternalFile, cfg.logFileName);
          broadcastWs({ type: 'scrape-storage', payload: rec });
        };

        for (const [k, v] of Object.entries(snapshot.localStorage)) {
          pushSnap('localStorage', k, v);
        }
        for (const [k, v] of Object.entries(snapshot.sessionStorage)) {
          pushSnap('sessionStorage', k, v);
        }
        for (const c of snapshot.cookies) {
          pushSnap('cookie', c.name, `${c.value} (${c.domain}${c.path})`);
        }
        for (const db of snapshot.indexedDB) {
          pushSnap('indexedDB', db, 'IndexedDB active');
        }
        for (const cacheName of snapshot.cacheStorage) {
          pushSnap('cacheStorage', cacheName, 'CacheStorage active');
        }
        for (const sw of snapshot.serviceWorkers) {
          pushSnap('serviceWorker', sw, 'ServiceWorker registered');
        }
      }

      res.json({
        snapshot,
        logFile: scrapeLogger.readExternalLogTail(cfg.logFileName),
      });
    } catch (err) {
      res.status(500).json({ error: err instanceof Error ? err.message : 'Failed to collect storage snapshot' });
    }
  });

  app.get('/api/scrape/log-file', (_req, res) => {
    try {
      const cfg = getScrapeConfig();
      res.json(scrapeLogger.readExternalLogTail(cfg.logFileName));
    } catch (err) {
      res.status(400).json({ error: err instanceof Error ? err.message : 'Failed to read scrape log file' });
    }
  });

  app.get('/api/scrape/log-file/download', (_req, res) => {
    try {
      const cfg = getScrapeConfig();
      const targetPath = scrapeLogger.getSafeLogPath(cfg.logFileName);
      const safeName = path.basename(targetPath);
      if (!fs.existsSync(targetPath)) {
        res.setHeader('Content-Disposition', `attachment; filename="${safeName}"`);
        res.type('text/plain').send('');
        return;
      }
      res.download(targetPath, safeName);
    } catch (err) {
      res.status(400).json({ error: err instanceof Error ? err.message : 'Download failed' });
    }
  });

  app.post('/api/scrape/clear', (req, res) => {
    const target = String(req.body?.target || 'all') as 'network' | 'storage' | 'messaging' | 'scripts' | 'all';
    const clearFile = Boolean(req.body?.clearFile);
    scrapeLogger.clearMemory(target);
    if (clearFile) {
      scrapeLogger.clearExternalFile(getScrapeConfig().logFileName);
    }
    res.json({ ok: true, logFile: scrapeLogger.readExternalLogTail(getScrapeConfig().logFileName) });
  });

  // Script Generation / Compilation / Build Guard Routes
  app.post('/api/scripts/config', async (req, res) => {
    try {
      const cfg = req.body as ScriptMonitorConfig;
      const nextWorkspace = vault.updateSnapshot((ws) => ({
        ...ensureSnapshotDefaults(ws),
        scriptMonitorConfig: cfg,
      }));
      await chromium.updateRuntimePolicies({ scriptMonitorConfig: cfg });
      res.json({ workspace: nextWorkspace });
    } catch (err) {
      res.status(400).json({ error: err instanceof Error ? err.message : 'Failed to save script guard config' });
    }
  });

  // Request Interceptor Routes (default disabled)
  app.post('/api/interceptor/config', async (req, res) => {
    try {
      const body = (req.body || {}) as Partial<RequestInterceptorConfig>;
      const cfg: RequestInterceptorConfig = {
        enabled: Boolean(body.enabled),
        urlPattern: typeof body.urlPattern === 'string' ? body.urlPattern : '',
        methods: Array.isArray(body.methods)
          ? body.methods.map((m) => String(m).toUpperCase()).filter(Boolean)
          : ['GET', 'POST', 'PUT', 'PATCH', 'DELETE'],
      };
      const nextWorkspace = vault.updateSnapshot((ws) => ({
        ...ensureSnapshotDefaults(ws),
        interceptorConfig: cfg,
      }));
      await chromium.updateRuntimePolicies({ interceptorConfig: cfg });
      broadcastWs({ type: 'state-sync', payload: getStatePayload() });
      res.json({ workspace: nextWorkspace, pendingIntercepts: chromium.getPendingIntercepts() });
    } catch (err) {
      res.status(400).json({ error: err instanceof Error ? err.message : 'Failed to update interceptor config' });
    }
  });

  app.post('/api/interceptor/resolve/:requestId', async (req, res) => {
    try {
      const body = (req.body || {}) as InterceptorResolution;
      if (!body.action || !['forward', 'drop', 'mock'].includes(body.action)) {
        res.status(400).json({ error: 'Invalid interceptor resolution action' });
        return;
      }
      const ok = await chromium.resolveIntercept(req.params.requestId, body);
      if (!ok) {
        res.status(404).json({ error: 'Paused request no longer exists or already resolved' });
        return;
      }
      res.json({ ok: true, pendingIntercepts: chromium.getPendingIntercepts() });
    } catch (err) {
      res.status(400).json({ error: err instanceof Error ? err.message : 'Failed to resolve intercepted request' });
    }
  });

  app.post('/api/interceptor/forward-all', async (_req, res) => {
    try {
      const forwarded = await chromium.forwardAllIntercepts();
      res.json({ ok: true, forwarded, pendingIntercepts: chromium.getPendingIntercepts() });
    } catch (err) {
      res.status(500).json({ error: err instanceof Error ? err.message : 'Failed to forward queued requests' });
    }
  });

  // OAuth Token Vault Routes (Encrypted inside VaultSnapshot)
  app.post('/api/oauth-tokens', async (req, res) => {
    try {
      const body = (req.body || {}) as Partial<OAuthTokenEntry>;
      if (!body.name?.trim() || !body.accessToken?.trim()) {
        res.status(400).json({ error: 'Token name and access token value are required' });
        return;
      }
      const now = new Date().toISOString();
      const entry: OAuthTokenEntry = {
        id: body.id && body.id.trim() ? body.id.trim() : `oauth-${Date.now()}`,
        name: body.name.trim(),
        accessToken: body.accessToken.trim(),
        tokenType: (body.tokenType || 'Bearer').trim() || 'Bearer',
        headerName: (body.headerName || 'Authorization').trim() || 'Authorization',
        urlPattern: (body.urlPattern || '*').trim() || '*',
        scope: body.scope?.trim() || undefined,
        expiresAt: body.expiresAt?.trim() || undefined,
        enabled: body.enabled !== false,
        createdAt: body.createdAt || now,
        updatedAt: now,
      };
      const nextWorkspace = vault.updateSnapshot((ws) => {
        const base = ensureSnapshotDefaults(ws);
        const list = base.oauthTokens || [];
        const exists = list.some((t) => t.id === entry.id);
        return {
          ...base,
          oauthTokens: exists ? list.map((t) => (t.id === entry.id ? entry : t)) : [entry, ...list],
        };
      });
      await chromium.updateRuntimePolicies({ oauthTokens: nextWorkspace.oauthTokens });
      broadcastWs({ type: 'state-sync', payload: getStatePayload() });
      res.json({ workspace: nextWorkspace, token: entry });
    } catch (err) {
      res.status(400).json({ error: err instanceof Error ? err.message : 'Failed to save OAuth token' });
    }
  });

  app.delete('/api/oauth-tokens/:id', async (req, res) => {
    try {
      const nextWorkspace = vault.updateSnapshot((ws) => {
        const base = ensureSnapshotDefaults(ws);
        return {
          ...base,
          oauthTokens: (base.oauthTokens || []).filter((t) => t.id !== req.params.id),
        };
      });
      await chromium.updateRuntimePolicies({ oauthTokens: nextWorkspace.oauthTokens });
      broadcastWs({ type: 'state-sync', payload: getStatePayload() });
      res.json({ workspace: nextWorkspace });
    } catch (err) {
      res.status(400).json({ error: err instanceof Error ? err.message : 'Failed to delete OAuth token' });
    }
  });

  // Mock Rules Editor Routes (Proxy + CDP Response Overrides)
  app.post('/api/mock-rules', async (req, res) => {
    try {
      const body = (req.body || {}) as Partial<MockRule>;
      if (!body.name?.trim()) {
        res.status(400).json({ error: 'Mock rule name is required' });
        return;
      }
      const matchType = body.matchType === 'wildcard' || body.matchType === 'regex' ? body.matchType : 'contains';
      const patternCheck = validateMockRulePattern(matchType, body.urlPattern || '');
      if (!patternCheck.valid) {
        res.status(400).json({ error: patternCheck.error || 'Invalid URL pattern' });
        return;
      }

      const rawMethod = String(body.method || 'ALL').toUpperCase();
      const validMethods = new Set(['ALL', 'GET', 'POST', 'PUT', 'PATCH', 'DELETE', 'OPTIONS']);
      const method = (validMethods.has(rawMethod) ? rawMethod : 'ALL') as MockRule['method'];

      const sanitizedHeaders: Record<string, string> = {};
      if (body.responseHeaders && typeof body.responseHeaders === 'object') {
        for (const [k, v] of Object.entries(body.responseHeaders)) {
          if (k.trim()) sanitizedHeaders[k.trim()] = String(v ?? '');
        }
      }

      const rule: MockRule = {
        id: body.id && body.id.trim() ? body.id.trim() : `mock-${Date.now()}`,
        name: body.name.trim(),
        enabled: body.enabled !== false,
        method,
        matchType,
        urlPattern: (body.urlPattern || '').trim(),
        statusCode: clampMockStatusCode(body.statusCode),
        responseHeaders: sanitizedHeaders,
        responseBody: typeof body.responseBody === 'string' ? body.responseBody : '',
        delayMs: clampMockDelayMs(body.delayMs),
        updatedAt: new Date().toISOString(),
      };

      const nextWorkspace = vault.updateSnapshot((ws) => {
        const base = ensureSnapshotDefaults(ws);
        const list = base.mockRules || [];
        const exists = list.some((r) => r.id === rule.id);
        return {
          ...base,
          mockRules: exists ? list.map((r) => (r.id === rule.id ? rule : r)) : [rule, ...list],
        };
      });
      await chromium.updateRuntimePolicies({ mockRules: nextWorkspace.mockRules });
      broadcastWs({ type: 'state-sync', payload: getStatePayload() });
      res.json({ workspace: nextWorkspace, rule });
    } catch (err) {
      res.status(400).json({ error: err instanceof Error ? err.message : 'Failed to save mock rule' });
    }
  });

  app.delete('/api/mock-rules/:id', async (req, res) => {
    try {
      const nextWorkspace = vault.updateSnapshot((ws) => {
        const base = ensureSnapshotDefaults(ws);
        return {
          ...base,
          mockRules: (base.mockRules || []).filter((r) => r.id !== req.params.id),
        };
      });
      await chromium.updateRuntimePolicies({ mockRules: nextWorkspace.mockRules });
      broadcastWs({ type: 'state-sync', payload: getStatePayload() });
      res.json({ workspace: nextWorkspace });
    } catch (err) {
      res.status(400).json({ error: err instanceof Error ? err.message : 'Failed to delete mock rule' });
    }
  });

  // WebSocket Frame Inspector Routes
  app.post('/api/ws-frames/clear', (_req, res) => {
    wsFramesBuffer.length = 0;
    for (const [id, conn] of wsConnectionsMap.entries()) {
      if (conn.status === 'closed') wsConnectionsMap.delete(id);
      else wsConnectionsMap.set(id, { ...conn, frameCount: 0 });
    }
    res.json({ ok: true, wsConnections: Array.from(wsConnectionsMap.values()) });
  });

  // Live TLS ClientHello / Cipher Probe
  app.post('/api/privacy/tls-probe', async (req, res) => {
    try {
      const incoming = req.body as Partial<TlsFingerprintConfig> | undefined;
      const activeTls = getActiveProfile().tlsFingerprint || createDefaultTlsFingerprint();
      const targetConfig: TlsFingerprintConfig = incoming?.preset
        ? {
            enabled: incoming.enabled ?? true,
            preset: incoming.preset,
            minVersion: incoming.minVersion === 'TLSv1.3' ? 'TLSv1.3' : 'TLSv1.2',
            maxVersion: incoming.maxVersion === 'TLSv1.2' ? 'TLSv1.2' : 'TLSv1.3',
            ciphers: typeof incoming.ciphers === 'string' ? incoming.ciphers : activeTls.ciphers,
            ecdhCurve: typeof incoming.ecdhCurve === 'string' ? incoming.ecdhCurve : activeTls.ecdhCurve,
            sigalgs: typeof incoming.sigalgs === 'string' ? incoming.sigalgs : activeTls.sigalgs,
            alpnProtocols: Array.isArray(incoming.alpnProtocols) ? incoming.alpnProtocols : activeTls.alpnProtocols,
          }
        : activeTls;
      const result = await runLiveTlsFingerprintProbe(targetConfig);
      res.json(result);
    } catch (err) {
      res.status(500).json({ error: err instanceof Error ? err.message : 'TLS probe failed' });
    }
  });

  // Chromium Extensions Manager Routes
  app.post('/api/extensions', async (req, res) => {
    try {
      const ext = req.body as ChromiumExtension;
      if (!ext?.id || !ext?.name) {
        res.status(400).json({ error: 'Extension id and name are required' });
        return;
      }
      const nextWorkspace = vault.updateSnapshot((ws) => {
        const base = ensureSnapshotDefaults(ws);
        const list = base.extensions || [];
        const exists = list.some((e) => e.id === ext.id);
        return {
          ...base,
          extensions: exists ? list.map((e) => (e.id === ext.id ? ext : e)) : [...list, ext],
        };
      });
      extensionStore.writeExtensionPackage(ext);
      await chromium.updateRuntimePolicies({ extensions: nextWorkspace.extensions });
      res.json({ workspace: nextWorkspace });
    } catch (err) {
      res.status(400).json({ error: err instanceof Error ? err.message : 'Failed to save extension' });
    }
  });

  app.delete('/api/extensions/:id', async (req, res) => {
    try {
      const existing = getExtensions().find((e) => e.id === req.params.id);
      const nextWorkspace = vault.updateSnapshot((ws) => {
        const base = ensureSnapshotDefaults(ws);
        return {
          ...base,
          extensions: (base.extensions || []).filter((e) => e.id !== req.params.id || e.builtIn),
        };
      });
      if (existing && !existing.builtIn) {
        extensionStore.removeExtensionPackage(existing);
      }
      await chromium.updateRuntimePolicies({ extensions: nextWorkspace.extensions });
      res.json({ workspace: nextWorkspace });
    } catch (err) {
      res.status(400).json({ error: err instanceof Error ? err.message : 'Failed to delete extension' });
    }
  });

  // Cookie Management Routes (Live Chromium CDP)
  app.get('/api/cookies', async (_req, res) => {
    try {
      const cookies = await chromium.getCookies();
      res.json({ cookies });
    } catch (err) {
      res.status(500).json({ error: err instanceof Error ? err.message : 'Failed to load cookies' });
    }
  });

  app.post('/api/cookies', async (req, res) => {
    try {
      const cookie = req.body as CookieItem;
      if (!cookie?.name) {
        res.status(400).json({ error: 'Cookie name is required' });
        return;
      }
      await chromium.setCookie(cookie);
      const cookies = await chromium.getCookies();
      res.json({ cookies });
    } catch (err) {
      res.status(400).json({ error: err instanceof Error ? err.message : 'Failed to set cookie' });
    }
  });

  app.delete('/api/cookies', async (req, res) => {
    try {
      const name = String(req.query.name || '');
      const domain = String(req.query.domain || '');
      const pathVal = String(req.query.path || '/');
      if (req.query.all === 'true') {
        await chromium.clearAllCookies();
      } else {
        await chromium.deleteCookie(name, domain, pathVal);
      }
      const cookies = await chromium.getCookies();
      res.json({ cookies });
    } catch (err) {
      res.status(500).json({ error: err instanceof Error ? err.message : 'Failed to delete cookie' });
    }
  });

  // Profile Management & Session Persistence
  app.post('/api/profiles/activate', async (req, res) => {
    try {
      const profileId = String(req.body?.profileId || '');
      const nextWorkspace = vault.updateSnapshot((ws) => {
        if (!ws.profiles.some((p) => p.id === profileId)) {
          throw new Error('Profile not found');
        }
        return { ...ensureSnapshotDefaults(ws), activeProfileId: profileId };
      });
      const active = nextWorkspace.profiles.find((p) => p.id === profileId)!;
      await chromium.launch(active, nextWorkspace.plugins, chromium.getStatus().currentUrl || '/sandbox/shop');
      res.json({ workspace: nextWorkspace, browser: chromium.getStatus() });
    } catch (err) {
      res.status(400).json({ error: err instanceof Error ? err.message : 'Failed to activate profile' });
    }
  });

  app.post('/api/profiles', async (req, res) => {
    try {
      const incoming = req.body as BrowserProfile;
      if (!incoming?.id || !incoming?.name) {
        res.status(400).json({ error: 'Profile id and name are required' });
        return;
      }
      const upstreamCheck = validateUpstreamProxy(incoming.upstreamProxy);
      if (!upstreamCheck.valid) {
        res.status(400).json({ error: upstreamCheck.error });
        return;
      }

      const nextWorkspace = vault.updateSnapshot((ws) => {
        const base = ensureSnapshotDefaults(ws);
        const exists = base.profiles.some((p) => p.id === incoming.id);
        const updated: BrowserProfile = { ...incoming, updatedAt: new Date().toISOString() };
        return {
          ...base,
          profiles: exists
            ? base.profiles.map((p) => (p.id === incoming.id ? updated : p))
            : [...base.profiles, updated],
        };
      });

      if (nextWorkspace.activeProfileId === incoming.id) {
        await chromium.applyProfileSettings(incoming, nextWorkspace.plugins);
      }
      res.json({ workspace: nextWorkspace });
    } catch (err) {
      res.status(400).json({ error: err instanceof Error ? err.message : 'Failed to save profile' });
    }
  });

  app.delete('/api/profiles/:id', (req, res) => {
    try {
      const id = req.params.id;
      const nextWorkspace = vault.updateSnapshot((ws) => {
        const base = ensureSnapshotDefaults(ws);
        if (base.profiles.length <= 1) {
          throw new Error('At least one profile must remain.');
        }
        const filtered = base.profiles.filter((p) => p.id !== id);
        return {
          ...base,
          activeProfileId: base.activeProfileId === id ? filtered[0].id : base.activeProfileId,
          profiles: filtered,
        };
      });
      res.json({ workspace: nextWorkspace });
    } catch (err) {
      res.status(400).json({ error: err instanceof Error ? err.message : 'Failed to delete profile' });
    }
  });

  app.post('/api/profiles/:id/save-session', async (req, res) => {
    try {
      const snapshot = await chromium.captureSessionSnapshot();
      const nextWorkspace = vault.updateSnapshot((ws) => ({
        ...ensureSnapshotDefaults(ws),
        profiles: ws.profiles.map((p) =>
          p.id === req.params.id ? { ...p, savedSession: snapshot, updatedAt: new Date().toISOString() } : p,
        ),
      }));
      res.json({ workspace: nextWorkspace, savedSession: snapshot });
    } catch (err) {
      res.status(500).json({ error: err instanceof Error ? err.message : 'Failed to save session' });
    }
  });

  app.post('/api/profiles/:id/restore-session', async (req, res) => {
    try {
      const profile = getActiveSnapshot().profiles.find((p) => p.id === req.params.id);
      if (!profile?.savedSession) {
        res.status(404).json({ error: 'No saved session found for this profile.' });
        return;
      }
      await chromium.restoreSessionSnapshot(profile.savedSession);
      if (profile.savedSession.url && profile.savedSession.url.startsWith('http')) {
        await chromium.navigate(profile.savedSession.url);
      }
      res.json({ ok: true });
    } catch (err) {
      res.status(500).json({ error: err instanceof Error ? err.message : 'Failed to restore session' });
    }
  });

  // Upstream Proxy Connectivity Test & Network Clear
  app.post('/api/proxy/test', async (req, res) => {
    const result = await testUpstreamProxyConnectivity(req.body);
    res.json(result);
  });

  app.post('/api/logs/clear', (req, res) => {
    const target = String(req.body?.target || 'all');
    if (target === 'network' || target === 'all') networkBuffer.length = 0;
    if (target === 'console' || target === 'all') consoleBuffer.length = 0;
    res.json({ ok: true });
  });

  // Automation Suites & Execution
  app.post('/api/suites', (req, res) => {
    try {
      const incoming = req.body as AutomationSuite;
      const nextWorkspace = vault.updateSnapshot((ws) => {
        const base = ensureSnapshotDefaults(ws);
        const exists = base.suites.some((s) => s.id === incoming.id);
        const updated = { ...incoming, updatedAt: new Date().toISOString() };
        return {
          ...base,
          suites: exists
            ? base.suites.map((s) => (s.id === incoming.id ? updated : s))
            : [...base.suites, updated],
        };
      });
      res.json({ workspace: nextWorkspace });
    } catch (err) {
      res.status(400).json({ error: err instanceof Error ? err.message : 'Failed to save suite' });
    }
  });

  app.post('/api/suites/run', async (req, res) => {
    const { steps, scriptCode } = req.body as { steps?: AutomationSuite['steps']; scriptCode?: string };
    const effectiveSteps = Array.isArray(steps) && steps.length > 0 ? steps : parseAutomationScript(scriptCode || '');
    const result = await chromium.runAutomationSteps(effectiveSteps);
    res.json(result);
  });

  // Automated HTTP Load Testing Suite Routes
  app.get('/api/load-test/state', (_req, res) => {
    const snap = getActiveSnapshot();
    res.json({
      activeRun: loadTester.getLatestSummary(),
      suites: snap.loadTestSuites || createDefaultLoadTestSuites(),
      history: snap.loadTestHistory || [],
    });
  });

  app.post('/api/load-test/start', async (req, res) => {
    try {
      const config = req.body as LoadTestConfig;
      const run = await loadTester.start(config, getActiveProfile());
      res.json({ run });
    } catch (err) {
      res.status(400).json({ error: err instanceof Error ? err.message : 'Failed to start load test' });
    }
  });

  app.post('/api/load-test/stop', (_req, res) => {
    const run = loadTester.stop();
    res.json({ run });
  });

  app.post('/api/load-test/suites', (req, res) => {
    try {
      const incoming = req.body as LoadTestSuite;
      if (!incoming?.id || !incoming?.name || !incoming?.config) {
        res.status(400).json({ error: 'Load test suite id, name, and config are required' });
        return;
      }
      const nextWorkspace = vault.updateSnapshot((ws) => {
        const base = ensureSnapshotDefaults(ws);
        const list = base.loadTestSuites || [];
        const exists = list.some((s) => s.id === incoming.id);
        const updated: LoadTestSuite = { ...incoming, updatedAt: new Date().toISOString() };
        return {
          ...base,
          loadTestSuites: exists ? list.map((s) => (s.id === incoming.id ? updated : s)) : [...list, updated],
        };
      });
      res.json({ workspace: nextWorkspace });
    } catch (err) {
      res.status(400).json({ error: err instanceof Error ? err.message : 'Failed to save load test suite' });
    }
  });

  app.delete('/api/load-test/suites/:id', (req, res) => {
    try {
      const nextWorkspace = vault.updateSnapshot((ws) => {
        const base = ensureSnapshotDefaults(ws);
        return {
          ...base,
          loadTestSuites: (base.loadTestSuites || []).filter((s) => s.id !== req.params.id),
        };
      });
      res.json({ workspace: nextWorkspace });
    } catch (err) {
      res.status(400).json({ error: err instanceof Error ? err.message : 'Failed to delete load test suite' });
    }
  });

  app.post('/api/load-test/history/clear', (_req, res) => {
    try {
      const nextWorkspace = vault.updateSnapshot((ws) => ({
        ...ensureSnapshotDefaults(ws),
        loadTestHistory: [],
      }));
      res.json({ workspace: nextWorkspace });
    } catch (err) {
      res.status(400).json({ error: err instanceof Error ? err.message : 'Failed to clear load test history' });
    }
  });

  // API Input Fuzzer Routes
  app.get('/api/fuzz/state', (_req, res) => {
    res.json({
      activeRun: fuzzRunner.getLatestSummary(),
    });
  });

  app.post('/api/fuzz/start', async (req, res) => {
    try {
      const config = req.body as FuzzRunConfig;
      const run = await fuzzRunner.start(config, getActiveProfile());
      res.json({ run });
    } catch (err) {
      res.status(400).json({ error: err instanceof Error ? err.message : 'Failed to start API fuzz run' });
    }
  });

  app.post('/api/fuzz/stop', (_req, res) => {
    const run = fuzzRunner.stop();
    res.json({ run });
  });

  // AI Automated Test Case Generation (@google/genai)
  app.post('/api/tests/generate', async (req, res) => {
    try {
      const { goal, targetUrl, recordedSteps } = req.body as {
        goal: string;
        targetUrl?: string;
        recordedSteps?: AutomationSuite['steps'];
      };
      const result = await generateAutomatedTestSuite({
        goal: goal || 'Verify end-to-end flow and assertions',
        targetUrl: targetUrl || chromium.getStatus().currentUrl || '/sandbox/shop',
        recordedSteps: recordedSteps || [],
        recentNetwork: networkBuffer.slice(0, 20),
        profile: getActiveProfile(),
      });
      res.json(result);
    } catch (err) {
      res.status(500).json({ error: err instanceof Error ? err.message : 'AI test generation failed' });
    }
  });

  // Plugins System
  app.post('/api/plugins', async (req, res) => {
    try {
      const plugin = req.body as PluginDefinition;
      if (!plugin?.id || !plugin?.name) {
        res.status(400).json({ error: 'Plugin id and name are required' });
        return;
      }
      const nextWorkspace = vault.updateSnapshot((ws) => {
        const base = ensureSnapshotDefaults(ws);
        const exists = base.plugins.some((p) => p.id === plugin.id);
        return {
          ...base,
          plugins: exists ? base.plugins.map((p) => (p.id === plugin.id ? plugin : p)) : [...base.plugins, plugin],
        };
      });
      await chromium.applyProfileSettings(getActiveProfile(), nextWorkspace.plugins);
      res.json({ workspace: nextWorkspace });
    } catch (err) {
      res.status(400).json({ error: err instanceof Error ? err.message : 'Failed to save plugin' });
    }
  });

  app.delete('/api/plugins/:id', async (req, res) => {
    try {
      const nextWorkspace = vault.updateSnapshot((ws) => {
        const base = ensureSnapshotDefaults(ws);
        return {
          ...base,
          plugins: base.plugins.filter((p) => p.id !== req.params.id || p.builtIn),
        };
      });
      await chromium.applyProfileSettings(getActiveProfile(), nextWorkspace.plugins);
      res.json({ workspace: nextWorkspace });
    } catch (err) {
      res.status(400).json({ error: err instanceof Error ? err.message : 'Failed to remove plugin' });
    }
  });

  // Session Video Recordings
  app.post('/api/recordings/start', async (_req, res) => {
    try {
      await chromium.captureSingleFrameFallback();
      const profile = getActiveProfile();
      const started = recorder.start({
        profileId: profile.id,
        profileName: profile.name,
        targetUrl: chromium.getStatus().currentUrl || '/sandbox/shop',
        initialFrameBase64: chromium.getLastFrame(),
      });
      res.json({ recordingId: started.id });
    } catch (err) {
      res.status(400).json({ error: err instanceof Error ? err.message : 'Failed to start recording' });
    }
  });

  app.post('/api/recordings/stop', async (_req, res) => {
    try {
      const meta = await recorder.stop();
      if (!meta) {
        res.status(400).json({ error: 'No active recording to stop.' });
        return;
      }
      const nextWorkspace = vault.updateSnapshot((ws) => ({
        ...ensureSnapshotDefaults(ws),
        recordings: [meta, ...ws.recordings].slice(0, 20),
      }));
      res.json({ workspace: nextWorkspace, recording: meta });
    } catch (err) {
      res.status(500).json({ error: err instanceof Error ? err.message : 'Failed to finalize recording' });
    }
  });

  app.get('/api/recordings/:id/video', (req, res) => {
    const videoPath = recorder.getVideoPath(req.params.id);
    if (!videoPath) {
      res.status(404).json({ error: 'Recording video file not found.' });
      return;
    }
    res.sendFile(videoPath, { headers: { 'Content-Type': 'video/webm' } });
  });

  app.post('/api/recordings', (req, res) => {
    try {
      const rec = req.body as SessionRecordingMeta;
      const nextWorkspace = vault.updateSnapshot((ws) => ({
        ...ensureSnapshotDefaults(ws),
        recordings: [rec, ...ws.recordings].slice(0, 20),
      }));
      res.json({ workspace: nextWorkspace });
    } catch (err) {
      res.status(400).json({ error: err instanceof Error ? err.message : 'Failed to store recording' });
    }
  });

  app.delete('/api/recordings/:id', (req, res) => {
    try {
      recorder.deleteVideoFile(req.params.id);
      const nextWorkspace = vault.updateSnapshot((ws) => ({
        ...ensureSnapshotDefaults(ws),
        recordings: ws.recordings.filter((r) => r.id !== req.params.id),
      }));
      res.json({ workspace: nextWorkspace });
    } catch (err) {
      res.status(400).json({ error: err instanceof Error ? err.message : 'Failed to delete recording' });
    }
  });

  // Export & Import
  app.get('/api/export/har', async (req, res) => {
    try {
      const includeSessions = req.query.sessions !== '0';
      const snap = getActiveSnapshot();
      const liveCookies = await chromium.getCookies().catch(() => []);
      const har = buildHarArchive({
        networkLogs: networkBuffer,
        activeProfile: getActiveProfile(),
        profiles: snap.profiles,
        liveCookies,
        currentUrl: chromium.getStatus().currentUrl,
        includeSavedSessions: includeSessions,
      });
      res.setHeader('Content-Type', 'application/har+json; charset=utf-8');
      res.setHeader('Content-Disposition', 'attachment; filename="prismqa-session.har"');
      res.send(JSON.stringify(har, null, 2));
    } catch (err) {
      res.status(500).json({ error: err instanceof Error ? err.message : 'HAR export failed' });
    }
  });

  app.post('/api/export', (req, res) => {
    try {
      const passphrase = typeof req.body?.passphrase === 'string' ? req.body.passphrase : undefined;
      const bundle = vault.exportBundle(passphrase);
      res.json(bundle);
    } catch (err) {
      res.status(400).json({ error: err instanceof Error ? err.message : 'Export failed' });
    }
  });

  app.post('/api/import', async (req, res) => {
    try {
      const { bundle, passphrase } = req.body as { bundle: unknown; passphrase?: string };
      const check = validateWorkspaceImport(bundle);
      if (!check.valid) {
        res.status(400).json({ error: check.error });
        return;
      }

      let importedSnapshot: WorkspaceSnapshot | undefined = check.snapshot;
      if (check.encryptedBundle?.ciphertext) {
        if (!passphrase) {
          res.status(400).json({ error: 'Passphrase is required to decrypt this bundle.' });
          return;
        }
        importedSnapshot = decryptJsonPayload<WorkspaceSnapshot>(
          check.encryptedBundle.ciphertext,
          passphrase,
        );
      }

      if (!importedSnapshot) {
        res.status(400).json({ error: 'No workspace payload found in import bundle.' });
        return;
      }

      const normalizedImport = ensureSnapshotDefaults(importedSnapshot);
      const nextWorkspace = vault.updateSnapshot(() => normalizedImport);
      extensionStore.syncAll(nextWorkspace.extensions || []);
      await chromium.updateRuntimePolicies({
        scrapeConfig: nextWorkspace.scrapeConfig,
        scriptMonitorConfig: nextWorkspace.scriptMonitorConfig,
        interceptorConfig: nextWorkspace.interceptorConfig,
        oauthTokens: nextWorkspace.oauthTokens,
        mockRules: nextWorkspace.mockRules,
        extensions: nextWorkspace.extensions,
      });
      await chromium.launch(getActiveProfile(), nextWorkspace.plugins, '/sandbox/shop');
      res.json({ workspace: nextWorkspace });
    } catch (err) {
      res.status(400).json({ error: err instanceof Error ? err.message : 'Import failed' });
    }
  });

  // Mount Vite middleware in development or static dist in production
  if (isProduction) {
    const distDir = path.resolve(options.staticDir || process.env.PRISMQA_STATIC_DIR || path.join(process.cwd(), 'dist'));
    app.use(express.static(distDir));
    app.get('*', (_req, res) => {
      res.sendFile(path.join(distDir, 'index.html'));
    });
  } else {
    const { createServer: createViteServer } = await import('vite');
    const vite = await createViteServer({
      server: { middlewareMode: true },
      appType: 'spa',
    });
    app.use(vite.middlewares);
  }

  let shuttingDown = false;
  const shutdown = async () => {
    if (shuttingDown) return;
    shuttingDown = true;
    loadTester.stop();
    fuzzRunner.stop();
    await chromium.stop().catch(() => undefined);
    await proxyServer.stop().catch(() => undefined);
    for (const client of clients) {
      try {
        client.close();
      } catch {
        // Ignore
      }
    }
    await Promise.all([
      new Promise<void>((resolve) => wss.close(() => resolve())),
      new Promise<void>((resolve) => wssEcho.close(() => resolve())),
      new Promise<void>((resolve) => httpServer.close(() => resolve())),
    ]);
  };

  await new Promise<void>((resolve, reject) => {
    const onError = (err: Error) => {
      httpServer.off('error', onError);
      reject(err);
    };
    httpServer.once('error', onError);
    httpServer.listen(requestedPort, host, () => {
      httpServer.off('error', onError);
      resolve();
    });
  });

  const addr = httpServer.address();
  const actualPort = typeof addr === 'object' && addr ? addr.port : requestedPort;
  localOrigin = `http://127.0.0.1:${actualPort}`;
  chromium.setLocalOrigin(localOrigin);
  loadTester.setLocalOrigin(localOrigin);
  fuzzRunner.setLocalOrigin(localOrigin);

  console.log(`PrismQA Workbench listening on http://${host}:${actualPort} (Middleman Proxy :${proxyPort})`);

  // Boot real Chromium engine in background so server/window responds immediately
  void chromium
    .launch(getActiveProfile(), getPlugins(), '/sandbox/shop')
    .then(() => {
      broadcastWs({ type: 'state-sync', payload: getStatePayload() });
    })
    .catch((err) => {
      pushConsole({
        id: `boot-err-${Date.now()}`,
        timestamp: new Date().toISOString(),
        level: 'error',
        source: 'browser',
        message: `Chromium launch warning: ${err instanceof Error ? err.message : String(err)}`,
      });
    });

  if (options.registerSignalHandlers !== false) {
    const handleSignal = () => {
      void shutdown().finally(() => process.exit(0));
    };
    process.once('SIGTERM', handleSignal);
    process.once('SIGINT', handleSignal);
  }

  return {
    port: actualPort,
    origin: localOrigin,
    proxyPort,
    dataDir,
    shutdown,
  };
}

const isElectronProcess = Boolean((process.versions as Record<string, string | undefined>).electron);
if (!isElectronProcess && process.env.PRISMQA_EMBEDDED_SERVER !== '1') {
  startWorkbenchServer().catch((err) => {
    console.error('Fatal startup error:', err);
    process.exit(1);
  });
}
