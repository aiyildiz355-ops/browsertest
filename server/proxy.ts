import { EventEmitter } from 'node:events';
import http from 'node:http';
import https from 'node:https';
import net from 'node:net';
import {
  clampMockDelayMs,
  clampMockStatusCode,
  getStatusTextForCode,
  matchMockRule,
  normalizeMockResponseHeaders,
} from '../src/shared/mockRules';
import { injectOAuthTokenHeader, redactAuthorizationHeaders } from '../src/shared/oauth';
import { applyPluginNetworkRules, buildProfileExtraHeaders, validateUpstreamProxy } from '../src/shared/rules';
import { buildNodeTlsOptions } from '../src/shared/tls';
import type {
  BrowserProfile,
  MockRule,
  NetworkLogEntry,
  OAuthTokenEntry,
  PluginDefinition,
  UpstreamProxyConfig,
} from '../src/shared/types';

let requestCounter = 0;

function sanitizeHeaders(raw: http.IncomingHttpHeaders | Record<string, string | string[] | undefined>): Record<string, string> {
  const out: Record<string, string> = {};
  for (const [k, v] of Object.entries(raw)) {
    if (v === undefined) continue;
    out[k] = Array.isArray(v) ? v.join(', ') : String(v);
  }
  return out;
}

export class MiddlemanProxyServer extends EventEmitter {
  private server: http.Server | null = null;
  private port = 0;
  private getProfile: () => BrowserProfile;
  private getPlugins: () => PluginDefinition[];
  private getOAuthTokens: () => OAuthTokenEntry[];
  private getMockRules: () => MockRule[];

  constructor(
    getProfile: () => BrowserProfile,
    getPlugins: () => PluginDefinition[],
    getOAuthTokens: () => OAuthTokenEntry[] = () => [],
    getMockRules: () => MockRule[] = () => [],
  ) {
    super();
    this.getProfile = getProfile;
    this.getPlugins = getPlugins;
    this.getOAuthTokens = getOAuthTokens;
    this.getMockRules = getMockRules;
  }

  public async start(): Promise<number> {
    if (this.server && this.port > 0) return this.port;

    this.server = http.createServer((req, res) => {
      this.handleHttpRequest(req, res);
    });

    this.server.on('connect', (req, clientSocket, head) => {
      this.handleConnectTunnel(req, clientSocket as net.Socket, head);
    });

    this.server.on('clientError', (_err, socket) => {
      if (!socket.destroyed) {
        socket.end('HTTP/1.1 400 Bad Request\r\n\r\n');
      }
    });

    await new Promise<void>((resolve, reject) => {
      this.server!.once('error', reject);
      this.server!.listen(0, '127.0.0.1', () => {
        const addr = this.server!.address();
        if (addr && typeof addr === 'object') {
          this.port = addr.port;
        }
        resolve();
      });
    });

    return this.port;
  }

  public getPort(): number {
    return this.port;
  }

  public async stop(): Promise<void> {
    if (!this.server) return;
    await new Promise<void>((resolve) => {
      this.server!.close(() => resolve());
    });
    this.server = null;
    this.port = 0;
  }

  private handleHttpRequest(clientReq: http.IncomingMessage, clientRes: http.ServerResponse): void {
    const startMs = Date.now();
    const id = `px-${++requestCounter}`;
    const rawUrl = clientReq.url || '/';

    let parsedUrl: URL;
    try {
      if (/^https?:\/\//i.test(rawUrl)) {
        parsedUrl = new URL(rawUrl);
      } else {
        const host = clientReq.headers.host || '127.0.0.1:3000';
        parsedUrl = new URL(`http://${host}${rawUrl}`);
      }
    } catch {
      clientRes.writeHead(400, { 'Content-Type': 'text/plain' });
      clientRes.end('Malformed proxy request URL');
      return;
    }

    const profile = this.getProfile();
    const plugins = this.getPlugins();
    const baseHeaders = sanitizeHeaders(clientReq.headers);
    delete baseHeaders['proxy-connection'];

    // Apply profile custom headers & challenge staging bypass header
    const profileHeaders = buildProfileExtraHeaders(profile);
    const mergedHeaders: Record<string, string> = {
      ...baseHeaders,
      ...profileHeaders,
    };
    if (profile.userAgent) {
      mergedHeaders['user-agent'] = profile.userAgent;
    }

    const oauthTokens = this.getOAuthTokens();
    const oauthOutcome = injectOAuthTokenHeader(parsedUrl.toString(), mergedHeaders, oauthTokens);

    const ruleOutcome = applyPluginNetworkRules(parsedUrl.toString(), oauthOutcome.headers, plugins);
    if (oauthOutcome.matchedToken && !ruleOutcome.tags.includes(`OAuth:${oauthOutcome.matchedToken.name}`)) {
      ruleOutcome.tags.push(`OAuth:${oauthOutcome.matchedToken.name}`);
    }
    if (ruleOutcome.blocked) {
      const durationMs = Date.now() - startMs;
      clientRes.writeHead(403, { 'Content-Type': 'application/json', 'X-Prism-Blocked': 'true' });
      const body = JSON.stringify({ error: 'Request blocked by PrismQA plugin rule', url: parsedUrl.toString() });
      clientRes.end(body);
      this.emit('traffic', {
        id,
        timestamp: new Date().toISOString(),
        method: clientReq.method || 'GET',
        url: parsedUrl.toString(),
        host: parsedUrl.host,
        path: parsedUrl.pathname + parsedUrl.search,
        status: 403,
        statusText: 'Blocked by Plugin',
        type: 'http',
        source: 'proxy',
        route: 'Middleman Blocked',
        durationMs,
        sizeBytes: Buffer.byteLength(body),
        requestHeaders: redactAuthorizationHeaders(ruleOutcome.headers),
        responseHeaders: { 'content-type': 'application/json', 'x-prism-blocked': 'true' },
        responseBodySnippet: body,
        blocked: true,
        pluginTags: ruleOutcome.tags,
      } satisfies NetworkLogEntry);
      return;
    }

    const reqBodyChunks: Buffer[] = [];
    clientReq.on('data', (chunk: Buffer) => {
      if (reqBodyChunks.reduce((a, b) => a + b.length, 0) < 16384) {
        reqBodyChunks.push(chunk);
      }
    });

    clientReq.on('end', () => {
      const reqBody = Buffer.concat(reqBodyChunks);

      // Evaluate enabled Mock Rules before forwarding upstream
      const matchedMock = matchMockRule(
        parsedUrl.toString(),
        clientReq.method || 'GET',
        this.getMockRules(),
      );
      if (matchedMock) {
        const delayMs = clampMockDelayMs(matchedMock.delayMs);
        const fulfillMock = () => {
          if (clientRes.writableEnded) return;
          const statusCode = clampMockStatusCode(matchedMock.statusCode);
          const mockHeaders = normalizeMockResponseHeaders(matchedMock.responseHeaders);
          if (ruleOutcome.tags.length > 0) {
            mockHeaders['x-prism-tags'] = ruleOutcome.tags.join(', ');
          }
          const bodyStr = matchedMock.responseBody ?? '';
          const bodyBytes = Buffer.byteLength(bodyStr, 'utf8');
          clientRes.writeHead(statusCode, mockHeaders);
          clientRes.end(bodyStr);

          this.emit('traffic', {
            id,
            timestamp: new Date().toISOString(),
            method: clientReq.method || 'GET',
            url: parsedUrl.toString(),
            host: parsedUrl.host,
            path: parsedUrl.pathname + parsedUrl.search,
            status: statusCode,
            statusText: getStatusTextForCode(statusCode),
            type: 'http',
            source: 'proxy',
            route: `Mock Rule · ${matchedMock.name}`,
            durationMs: Date.now() - startMs,
            sizeBytes: bodyBytes,
            requestHeaders: redactAuthorizationHeaders(ruleOutcome.headers),
            responseHeaders: mockHeaders,
            requestBody: reqBody.length > 0 ? reqBody.toString('utf8').slice(0, 2000) : undefined,
            responseBodySnippet: bodyStr.slice(0, 4000),
            pluginTags: [...ruleOutcome.tags, `Mock:${matchedMock.name}`],
          } satisfies NetworkLogEntry);
        };
        if (delayMs > 0) {
          setTimeout(fulfillMock, delayMs);
        } else {
          fulfillMock();
        }
        return;
      }

      const upstream = profile.upstreamProxy;
      const useUpstream = upstream.enabled && validateUpstreamProxy(upstream).valid;

      const forwardHeaders: Record<string, string> = { ...ruleOutcome.headers };
      let targetHostname = parsedUrl.hostname;
      let targetPort = parsedUrl.port ? Number(parsedUrl.port) : parsedUrl.protocol === 'https:' ? 443 : 80;
      let requestPath = parsedUrl.pathname + parsedUrl.search;
      const isHttpsTarget = !useUpstream && parsedUrl.protocol === 'https:';

      if (useUpstream) {
        targetHostname = upstream.host;
        targetPort = upstream.port;
        requestPath = parsedUrl.toString();
        if (upstream.username) {
          const token = Buffer.from(`${upstream.username}:${upstream.password || ''}`).toString('base64');
          forwardHeaders['proxy-authorization'] = `Basic ${token}`;
        }
      }

      const safeLoggedHeaders = redactAuthorizationHeaders(forwardHeaders);
      const tlsOpts = isHttpsTarget ? buildNodeTlsOptions(profile.tlsFingerprint) : null;
      const customHttpsAgent =
        isHttpsTarget && tlsOpts && (tlsOpts.ciphers || tlsOpts.minVersion)
          ? new https.Agent({
              keepAlive: false,
              rejectUnauthorized: true,
              minVersion: tlsOpts.minVersion,
              maxVersion: tlsOpts.maxVersion,
              ciphers: tlsOpts.ciphers,
              ecdhCurve: tlsOpts.ecdhCurve,
              sigalgs: tlsOpts.sigalgs,
              ALPNProtocols: tlsOpts.ALPNProtocols,
            })
          : undefined;

      const transport = isHttpsTarget ? https : http;
      const upstreamReq = transport.request(
        {
          hostname: targetHostname,
          port: targetPort,
          method: clientReq.method,
          path: requestPath,
          headers: forwardHeaders,
          ...(customHttpsAgent ? { agent: customHttpsAgent } : {}),
        },
        (upstreamRes) => {
          const respHeaders = sanitizeHeaders(upstreamRes.headers);
          if (ruleOutcome.tags.length > 0) {
            respHeaders['x-prism-tags'] = ruleOutcome.tags.join(', ');
          }
          clientRes.writeHead(upstreamRes.statusCode || 200, respHeaders);

          const respChunks: Buffer[] = [];
          let totalBytes = 0;

          upstreamRes.on('data', (chunk: Buffer) => {
            totalBytes += chunk.length;
            if (respChunks.reduce((a, b) => a + b.length, 0) < 8192) {
              respChunks.push(chunk);
            }
            clientRes.write(chunk);
          });

          upstreamRes.on('end', () => {
            clientRes.end();
            const contentType = respHeaders['content-type'] || '';
            const isText = /json|text|javascript|xml|html|css/i.test(contentType);
            const snippet = isText ? Buffer.concat(respChunks).toString('utf8').slice(0, 4000) : `[Binary ${totalBytes} bytes]`;

            this.emit('traffic', {
              id,
              timestamp: new Date().toISOString(),
              method: clientReq.method || 'GET',
              url: parsedUrl.toString(),
              host: parsedUrl.host,
              path: parsedUrl.pathname + parsedUrl.search,
              status: upstreamRes.statusCode || 200,
              statusText: upstreamRes.statusMessage || 'OK',
              type: 'http',
              source: 'proxy',
              route: useUpstream ? `Middleman -> ${upstream.host}:${upstream.port}` : 'Middleman Direct',
              durationMs: Date.now() - startMs,
              sizeBytes: totalBytes,
              requestHeaders: safeLoggedHeaders,
              responseHeaders: respHeaders,
              requestBody: reqBody.length > 0 ? reqBody.toString('utf8').slice(0, 2000) : undefined,
              responseBodySnippet: snippet,
              pluginTags: ruleOutcome.tags,
            } satisfies NetworkLogEntry);
          });
        },
      );

      upstreamReq.on('error', (err) => {
        if (!clientRes.headersSent) {
          clientRes.writeHead(502, { 'Content-Type': 'application/json' });
          clientRes.end(JSON.stringify({ error: `Proxy upstream error: ${err.message}` }));
        }
        this.emit('traffic', {
          id,
          timestamp: new Date().toISOString(),
          method: clientReq.method || 'GET',
          url: parsedUrl.toString(),
          host: parsedUrl.host,
          path: parsedUrl.pathname + parsedUrl.search,
          status: 502,
          statusText: 'Bad Gateway',
          type: 'http',
          source: 'proxy',
          route: useUpstream ? `Middleman -> ${upstream.host}:${upstream.port} (Failed)` : 'Middleman Direct (Failed)',
          durationMs: Date.now() - startMs,
          sizeBytes: 0,
          requestHeaders: safeLoggedHeaders,
          responseHeaders: {},
          responseBodySnippet: err.message,
          pluginTags: ruleOutcome.tags,
        } satisfies NetworkLogEntry);
      });

      if (reqBody.length > 0) {
        upstreamReq.write(reqBody);
      }
      upstreamReq.end();
    });
  }

  private handleConnectTunnel(req: http.IncomingMessage, clientSocket: net.Socket, head: Buffer): void {
    const startMs = Date.now();
    const id = `tun-${++requestCounter}`;
    const target = req.url || '';
    const [targetHost, rawPort] = target.split(':');
    const targetPort = Number(rawPort) || 443;

    const profile = this.getProfile();
    const plugins = this.getPlugins();
    const ruleOutcome = applyPluginNetworkRules(`https://${target}`, {}, plugins);

    if (ruleOutcome.blocked) {
      clientSocket.write('HTTP/1.1 403 Forbidden\r\n\r\n');
      clientSocket.destroy();
      this.emit('traffic', {
        id,
        timestamp: new Date().toISOString(),
        method: 'CONNECT',
        url: `https://${target}`,
        host: target,
        path: '/',
        status: 403,
        statusText: 'Tunnel Blocked',
        type: 'connect',
        source: 'proxy',
        route: 'Middleman Blocked',
        durationMs: Date.now() - startMs,
        sizeBytes: 0,
        requestHeaders: sanitizeHeaders(req.headers),
        responseHeaders: {},
        blocked: true,
        pluginTags: ruleOutcome.tags,
      } satisfies NetworkLogEntry);
      return;
    }

    const upstream = profile.upstreamProxy;
    const useUpstream = upstream.enabled && validateUpstreamProxy(upstream).valid;
    let totalBytes = 0;

    const connectHost = useUpstream ? upstream.host : targetHost;
    const connectPort = useUpstream ? upstream.port : targetPort;

    const serverSocket = net.connect(connectPort, connectHost, () => {
      if (useUpstream) {
        let connectReq = `CONNECT ${targetHost}:${targetPort} HTTP/1.1\r\nHost: ${targetHost}:${targetPort}\r\n`;
        if (upstream.username) {
          const auth = Buffer.from(`${upstream.username}:${upstream.password || ''}`).toString('base64');
          connectReq += `Proxy-Authorization: Basic ${auth}\r\n`;
        }
        connectReq += '\r\n';
        serverSocket.write(connectReq);
      } else {
        clientSocket.write('HTTP/1.1 200 Connection Established\r\nProxy-Agent: PrismQA-Middleman\r\n\r\n');
        if (head.length > 0) serverSocket.write(head);
        serverSocket.pipe(clientSocket);
        clientSocket.pipe(serverSocket);
      }
    });

    if (useUpstream) {
      let handshakeDone = false;
      serverSocket.on('data', (chunk: Buffer) => {
        if (!handshakeDone) {
          const text = chunk.toString('utf8');
          const headerEnd = text.indexOf('\r\n\r\n');
          if (headerEnd !== -1) {
            handshakeDone = true;
            const statusLine = text.slice(0, text.indexOf('\r\n'));
            if (statusLine.includes('200')) {
              clientSocket.write('HTTP/1.1 200 Connection Established\r\nProxy-Agent: PrismQA-Middleman\r\n\r\n');
              const remaining = chunk.subarray(headerEnd + 4);
              if (remaining.length > 0) clientSocket.write(remaining);
              if (head.length > 0) serverSocket.write(head);
              serverSocket.pipe(clientSocket);
              clientSocket.pipe(serverSocket);
            } else {
              clientSocket.write('HTTP/1.1 502 Bad Gateway\r\n\r\n');
              clientSocket.destroy();
              serverSocket.destroy();
            }
          }
        }
      });
    }

    serverSocket.on('data', (chunk: Buffer) => {
      totalBytes += chunk.length;
    });

    let logged = false;
    const finalizeLog = (status: number, statusText: string) => {
      if (logged) return;
      logged = true;
      this.emit('traffic', {
        id,
        timestamp: new Date().toISOString(),
        method: 'CONNECT',
        url: `https://${target}`,
        host: target,
        path: '/',
        status,
        statusText,
        type: 'connect',
        source: 'proxy',
        route: useUpstream ? `Middleman -> ${upstream.host}:${upstream.port}` : 'Middleman Tunnel',
        durationMs: Date.now() - startMs,
        sizeBytes: totalBytes,
        requestHeaders: sanitizeHeaders(req.headers),
        responseHeaders: { 'proxy-agent': 'PrismQA-Middleman' },
        pluginTags: ruleOutcome.tags,
      } satisfies NetworkLogEntry);
    };

    serverSocket.on('close', () => {
      finalizeLog(200, 'Tunnel Closed');
      if (!clientSocket.destroyed) clientSocket.destroy();
    });
    clientSocket.on('close', () => {
      finalizeLog(200, 'Tunnel Closed');
      if (!serverSocket.destroyed) serverSocket.destroy();
    });
    serverSocket.on('error', (err) => {
      finalizeLog(502, err.message);
      if (!clientSocket.destroyed) clientSocket.destroy();
    });
    clientSocket.on('error', () => {
      if (!serverSocket.destroyed) serverSocket.destroy();
    });
  }
}

export async function testUpstreamProxyConnectivity(config: UpstreamProxyConfig): Promise<{
  ok: boolean;
  latencyMs: number;
  message: string;
}> {
  const check = validateUpstreamProxy(config);
  if (!check.valid) {
    return { ok: false, latencyMs: 0, message: check.error || 'Invalid configuration' };
  }
  if (!config.enabled) {
    return { ok: true, latencyMs: 0, message: 'Direct middleman routing is active (upstream proxy disabled).' };
  }
  const start = Date.now();
  return new Promise((resolve) => {
    const socket = net.connect({ host: config.host, port: config.port, timeout: 4000 }, () => {
      const latencyMs = Date.now() - start;
      socket.destroy();
      resolve({
        ok: true,
        latencyMs,
        message: `Connected to upstream proxy ${config.host}:${config.port} in ${latencyMs}ms.`,
      });
    });
    socket.on('timeout', () => {
      socket.destroy();
      resolve({ ok: false, latencyMs: Date.now() - start, message: 'Connection timed out after 4000ms.' });
    });
    socket.on('error', (err) => {
      resolve({ ok: false, latencyMs: Date.now() - start, message: `Connection failed: ${err.message}` });
    });
  });
}
