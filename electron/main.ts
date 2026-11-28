import fs from 'fs';
import http from 'http';
import net from 'net';
import path from 'path';
import { spawn, type ChildProcess } from 'child_process';
import { pathToFileURL } from 'url';
import {
  app,
  BrowserWindow,
  dialog,
  ipcMain,
  screen,
  session,
  WebContentsView,
  type Session,
} from 'electron';

const currentDir = __dirname;
const TOOLBAR_HEIGHT = 86;
const INTERNAL_CHECK_ORIGIN = 'https://check.nexabrowser.internal';
const INTERNAL_HOME_ORIGIN = 'https://home.nexabrowser.internal';

interface HumanTypingOptions {
  minDelayMs?: number;
  maxDelayMs?: number;
  punctuationPauseMs?: number;
  typoCorrectionRate?: number;
}

interface DesktopProfilePayload {
  id: string;
  name: string;
  partitionKey: string;
  userAgent: string;
  acceptLanguage: string;
  languages?: string[];
  platform?: string;
  hardwareConcurrency?: number;
  deviceMemory?: number;
  maxTouchPoints?: number;
  screenWidth: number;
  screenHeight: number;
  devicePixelRatio?: number;
  timezone?: string;
  doNotTrack?: 'unspecified' | '1' | '0';
  webglVendor?: string;
  webglRenderer?: string;
  canvasMode?: 'noise' | 'real';
  canvasSeed?: string;
  audioMode?: 'noise' | 'real';
  audioSeed?: string;
  strictLeakGuard?: boolean;
  webrtcMode: 'forward' | 'replace' | 'real' | 'disabled' | 'disable_udp';
  geoPermission: 'ask' | 'allow' | 'block';
  geolocation?: { latitude: number; longitude: number; accuracy: number } | null;
  humanTyping?: {
    enabled?: boolean;
    pasteMode?: 'typing' | 'paste';
    minDelayMs?: number;
    maxDelayMs?: number;
    punctuationPauseMs?: number;
    typoCorrectionRate?: number;
  };
  proxy: {
    mode: 'direct' | 'http' | 'https' | 'socks5';
    host: string;
    port: number | null;
    username: string;
    password?: string;
  };
  startUrl?: string;
}

interface ProfileTab {
  id: string;
  title: string;
  url: string;
  loading: boolean;
  canGoBack: boolean;
  canGoForward: boolean;
  isStartPage?: boolean;
  isInternalCheck?: boolean;
  failedUrl?: string;
  view: WebContentsView;
}

interface ProfileBrowserController {
  profileId: string;
  payload: DesktopProfilePayload;
  partition: string;
  profileSession: Session;
  encodedProfile: string;
  safeStartUrl: string;
  hasCustomStartUrl: boolean;
  win: BrowserWindow;
  tabs: ProfileTab[];
  activeTabId: string;
  attachedView: WebContentsView | null;
}

const activeProfileControllers = new Map<string, ProfileBrowserController>();
const configuredPartitions = new Set<string>();
const partitionPolicies = new Map<string, DesktopProfilePayload>();
const activeSocksBridges = new Map<string, net.Server>();
let controlWindow: BrowserWindow | null = null;
let embeddedServerProcess: ChildProcess | null = null;
let activeServerUrl = process.env.NEXA_SERVER_URL || 'http://127.0.0.1:3000';

function resolvePreloadScript(baseName: string): string {
  const cjsPath = path.join(currentDir, `${baseName}.cjs`);
  if (fs.existsSync(cjsPath)) return cjsPath;
  return path.join(currentDir, `${baseName}.js`);
}

function resolveAppResource(...segments: string[]): string {
  const resourcesPath = (process as NodeJS.Process & { resourcesPath?: string }).resourcesPath;
  const unpacked = resourcesPath
    ? path.join(resourcesPath, 'app.asar.unpacked', ...segments)
    : '';
  if (unpacked && fs.existsSync(unpacked)) return unpacked;
  return path.join(currentDir, '..', ...segments);
}

function findFreeLocalPort(): Promise<number> {
  return new Promise((resolve, reject) => {
    const srv = net.createServer();
    srv.unref();
    srv.on('error', reject);
    srv.listen(0, '127.0.0.1', () => {
      const addr = srv.address();
      const port = typeof addr === 'object' && addr ? addr.port : 3847;
      srv.close(() => resolve(port));
    });
  });
}

function waitForServerReady(
  url: string,
  childProc?: ChildProcess | null,
  getStderr?: () => string,
  timeoutMs = 15000,
): Promise<void> {
  const started = Date.now();
  return new Promise((resolve, reject) => {
    let settled = false;
    let pollTimer: NodeJS.Timeout | null = null;

    const cleanup = () => {
      if (pollTimer) clearTimeout(pollTimer);
      if (childProc) {
        childProc.removeListener('exit', onEarlyExit);
        childProc.removeListener('error', onProcError);
      }
    };

    const fail = (err: Error) => {
      if (settled) return;
      settled = true;
      cleanup();
      reject(err);
    };

    const succeed = () => {
      if (settled) return;
      settled = true;
      cleanup();
      resolve();
    };

    const onEarlyExit = (code: number | null, signal: NodeJS.Signals | null) => {
      const details = getStderr ? getStderr().trim() : '';
      fail(
        new Error(
          `Local backend exited early (code=${code ?? 'null'}, signal=${signal ?? 'none'}).${
            details ? `\n\n${details}` : ''
          }`,
        ),
      );
    };

    const onProcError = (err: Error) => {
      fail(new Error(`Failed to spawn local backend: ${err.message}`));
    };

    if (childProc) {
      childProc.once('exit', onEarlyExit);
      childProc.once('error', onProcError);
    }

    const ping = () => {
      if (settled) return;
      const req = http.get(`${url}/api/auth/status`, (res) => {
        res.resume();
        if (res.statusCode && res.statusCode < 500) {
          succeed();
          return;
        }
        retry();
      });
      req.on('error', retry);
      req.setTimeout(1000, () => {
        req.destroy();
        retry();
      });
    };

    const retry = () => {
      if (settled) return;
      if (Date.now() - started > timeoutMs) {
        const details = getStderr ? getStderr().trim() : '';
        fail(
          new Error(
            `Timed out waiting for local NexaBrowser backend server.${
              details ? `\n\n${details}` : ''
            }`,
          ),
        );
        return;
      }
      pollTimer = setTimeout(ping, 150);
    };

    ping();
  });
}

async function ensureEmbeddedServer(): Promise<string> {
  if (process.env.NEXA_SERVER_URL) {
    activeServerUrl = process.env.NEXA_SERVER_URL;
    return activeServerUrl;
  }

  const serverEntry = resolveAppResource('dist-server', 'server.mjs');
  if (!fs.existsSync(serverEntry)) {
    return activeServerUrl;
  }

  const port = await findFreeLocalPort();
  const url = `http://127.0.0.1:${port}`;
  const userDataDir = app.getPath('userData');
  const dataDir = path.join(userDataDir, 'data');
  const logsDir = path.join(userDataDir, 'logs');
  const distDir = resolveAppResource('dist');
  const schemaPath = resolveAppResource('db', 'schema.sql');

  fs.mkdirSync(dataDir, { recursive: true });
  fs.mkdirSync(logsDir, { recursive: true });
  const logFile = path.join(logsDir, 'server.log');
  let stderrTail = '';

  const childEnv: NodeJS.ProcessEnv = {
    ...process.env,
    ELECTRON_RUN_AS_NODE: '1',
    NODE_ENV: 'production',
    PORT: String(port),
    NEXA_HOST: '127.0.0.1',
    NEXA_DATA_DIR: dataDir,
    NEXA_DIST_DIR: distDir,
    NEXA_SCHEMA_PATH: schemaPath,
  };

  try {
    embeddedServerProcess = spawn(process.execPath, [serverEntry], {
      env: childEnv,
      stdio: ['ignore', 'pipe', 'pipe'],
      windowsHide: true,
    });

    const appendLog = (chunk: Buffer, isErr = false) => {
      const text = chunk.toString('utf8');
      if (isErr) {
        stderrTail = (stderrTail + text).slice(-4096);
      }
      try {
        fs.appendFileSync(logFile, text);
      } catch {
        // Ignore log write errors
      }
    };

    embeddedServerProcess.stdout?.on('data', (chunk: Buffer) => appendLog(chunk, false));
    embeddedServerProcess.stderr?.on('data', (chunk: Buffer) => appendLog(chunk, true));

    await waitForServerReady(url, embeddedServerProcess, () => stderrTail);
    activeServerUrl = url;
    return url;
  } catch (spawnErr) {
    if (embeddedServerProcess && !embeddedServerProcess.killed) {
      embeddedServerProcess.kill();
      embeddedServerProcess = null;
    }

    // Fallback: run embedded Express server directly in-process if child spawn is blocked on Windows
    const fallbackPort = await findFreeLocalPort();
    const fallbackUrl = `http://127.0.0.1:${fallbackPort}`;
    process.env.NODE_ENV = 'production';
    process.env.PORT = String(fallbackPort);
    process.env.NEXA_HOST = '127.0.0.1';
    process.env.NEXA_DATA_DIR = dataDir;
    process.env.NEXA_DIST_DIR = distDir;
    process.env.NEXA_SCHEMA_PATH = schemaPath;
    process.env.NEXA_SKIP_AUTOSTART = '1';

    try {
      const dynamicImport = new Function('u', 'return import(u)') as (
        u: string,
      ) => Promise<{ startServer?: () => Promise<void> }>;
      const serverMod = await dynamicImport(pathToFileURL(serverEntry).href);
      if (typeof serverMod.startServer === 'function') {
        await serverMod.startServer();
      }
      await waitForServerReady(fallbackUrl, null, undefined, 10000);
      activeServerUrl = fallbackUrl;
      return fallbackUrl;
    } catch (inProcessErr) {
      const msg1 = spawnErr instanceof Error ? spawnErr.message : String(spawnErr);
      const msg2 = inProcessErr instanceof Error ? inProcessErr.message : String(inProcessErr);
      throw new Error(`Child process failed: ${msg1}\n\nIn-process fallback failed: ${msg2}`);
    }
  }
}

function sleep(ms: number) {
  return new Promise((resolve) => setTimeout(resolve, ms));
}

function randomBetween(min: number, max: number) {
  return Math.floor(Math.random() * (max - min + 1)) + min;
}

function isSafeHttpUrl(rawUrl: string): boolean {
  try {
    const parsed = new URL(rawUrl);
    return parsed.protocol === 'http:' || parsed.protocol === 'https:';
  } catch {
    return false;
  }
}

function isLocalPrivateHost(hostname: string): boolean {
  const lower = hostname.toLowerCase().replace(/^\[|\]$/g, '');
  return (
    lower === 'localhost' ||
    lower === '127.0.0.1' ||
    lower === '::1' ||
    lower === '169.254.169.254' ||
    lower.startsWith('10.') ||
    lower.startsWith('192.168.') ||
    /^172\.(1[6-9]|2\d|3[0-1])\./.test(lower)
  );
}

function createControlWindow(targetUrl = activeServerUrl) {
  const workArea = screen.getPrimaryDisplay().workAreaSize;
  const winWidth = Math.min(1440, Math.max(960, workArea.width - 40));
  const winHeight = Math.min(900, Math.max(640, workArea.height - 40));

  controlWindow = new BrowserWindow({
    width: winWidth,
    height: winHeight,
    minWidth: 900,
    minHeight: 600,
    center: true,
    show: false,
    title: 'NexaBrowser — Desktop Profile Manager',
    backgroundColor: '#090b10',
    webPreferences: {
      preload: resolvePreloadScript('preload'),
      contextIsolation: true,
      nodeIntegration: false,
      sandbox: true,
    },
  });

  controlWindow.once('ready-to-show', () => {
    controlWindow?.show();
    controlWindow?.focus();
  });

  const allowedOrigin = new URL(targetUrl).origin;
  controlWindow.webContents.setWindowOpenHandler(() => ({ action: 'deny' }));
  controlWindow.webContents.on('will-navigate', (event, navUrl) => {
    try {
      if (new URL(navUrl).origin !== allowedOrigin) {
        event.preventDefault();
      }
    } catch {
      event.preventDefault();
    }
  });
  let loadRetries = 0;
  controlWindow.webContents.on('did-fail-load', (_e, errorCode, errorDescription) => {
    if (errorCode === -3) return; // Aborted navigation
    if (loadRetries < 5 && controlWindow && !controlWindow.isDestroyed()) {
      loadRetries += 1;
      setTimeout(() => {
        if (controlWindow && !controlWindow.isDestroyed()) {
          void controlWindow.loadURL(targetUrl);
        }
      }, 400);
    } else {
      controlWindow?.show();
      dialog.showErrorBox(
        'NexaBrowser Window Load Error',
        `Unable to load UI at ${targetUrl} (${errorCode}: ${errorDescription})`,
      );
    }
  });
  void controlWindow.loadURL(targetUrl);
}

function escapeHtml(input: string): string {
  return String(input || '')
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;')
    .replace(/'/g, '&#39;');
}

function buildErrorDataUrl(
  payload: DesktopProfilePayload,
  failedUrl: string,
  errorCode: number,
  errorDescription: string,
): string {
  const proxyLabel =
    payload.proxy.mode !== 'direct' && payload.proxy.host && payload.proxy.port
      ? `${payload.proxy.mode.toUpperCase()} ${payload.proxy.host}:${payload.proxy.port}${
          payload.proxy.username ? ` (user: ${payload.proxy.username})` : ''
        }`
      : 'Direct (No Proxy)';
  const html = `<!doctype html>
<html><head><meta charset="utf-8"><title>Connection Issue — ${escapeHtml(payload.name)}</title>
<style>
  *{box-sizing:border-box}
  body{margin:0;min-height:100vh;display:flex;align-items:center;justify-content:center;background:#0b1120;color:#e2e8f0;font-family:system-ui,-apple-system,Segoe UI,sans-serif;padding:20px}
  .card{max-width:560px;width:100%;padding:28px;border-radius:16px;background:#111827;border:1px solid #334155;box-shadow:0 24px 60px rgba(0,0,0,.5)}
  h1{font-size:17px;margin:0 0 8px;color:#fca5a5}
  p{font-size:13px;line-height:1.5;color:#cbd5e1;margin:6px 0}
  .meta{margin:14px 0;padding:12px;border-radius:10px;background:#0f172a;border:1px solid #1e293b;font-family:monospace;font-size:12px;color:#93c5fd;word-break:break-all}
  form{display:flex;gap:8px;margin-top:16px}
  input{flex:1;padding:9px 12px;border-radius:8px;border:1px solid #334155;background:#0f172a;color:#f8fafc;font-size:13px}
  button{padding:9px 16px;border-radius:8px;border:0;background:#2563eb;color:#fff;font-weight:600;font-size:13px;cursor:pointer}
  button:hover{background:#1d4ed8}
  .links{display:flex;flex-wrap:wrap;gap:8px;margin-top:14px}
  a{padding:6px 10px;border-radius:6px;background:#1e293b;color:#cbd5e1;text-decoration:none;font-size:12px}
  a:hover{background:#334155;color:#fff}
</style></head>
<body><div class="card">
  <h1>Unable to load page (${escapeHtml(errorDescription || `Error ${errorCode}`)})</h1>
  <p>The isolated Chromium session could not reach the target URL. Check that your proxy is online and credentials are correct, or try opening another URL below.</p>
  <div class="meta">
    <div><strong>Profile:</strong> ${escapeHtml(payload.name)} (${escapeHtml(payload.id)})</div>
    <div><strong>Proxy:</strong> ${escapeHtml(proxyLabel)}</div>
    <div><strong>URL:</strong> ${escapeHtml(failedUrl)}</div>
    <div><strong>Code:</strong> ${errorCode}</div>
  </div>
  <form onsubmit="event.preventDefault();var u=document.getElementById('u').value.trim();if(u){if(!/^https?:\\/\\//i.test(u))u='https://'+u;window.location.href=u;}">
    <input id="u" type="text" value="${escapeHtml(failedUrl)}" placeholder="https://example.com" />
    <button type="submit">Go / Retry</button>
  </form>
  <div class="links">
    <a href="${escapeHtml(failedUrl)}">Retry Current URL</a>
    <a href="https://ipinfo.io/json">Check Proxy IP</a>
    <a href="https://httpbin.org/anything">HTTPBin Echo</a>
    <a href="https://example.com">Example.com</a>
  </div>
</div></body></html>`;
  return `data:text/html;charset=utf-8,${encodeURIComponent(html)}`;
}

async function fetchProfileProxyCredentials(
  profileId: string,
  sender?: { session?: { cookies?: { get(filter: { url?: string; name?: string }): Promise<Array<{ name: string; value: string }>> } } },
): Promise<{ username: string; password: string } | null> {
  try {
    const cookieSession = sender?.session || session.fromPartition('default');
    const cookies = (await cookieSession?.cookies?.get({ url: activeServerUrl })) || [];
    const cookieHeader = cookies.map((c) => `${c.name}=${c.value}`).join('; ');
    if (!cookieHeader) return null;

    return await new Promise((resolve) => {
      const target = new URL(`/api/profiles/${encodeURIComponent(profileId)}/proxy-credentials`, activeServerUrl);
      const req = http.get(
        {
          hostname: target.hostname,
          port: target.port,
          path: target.pathname,
          headers: { Cookie: cookieHeader },
          timeout: 3000,
        },
        (res) => {
          if (res.statusCode !== 200) {
            res.resume();
            resolve(null);
            return;
          }
          const chunks: Buffer[] = [];
          res.on('data', (c: Buffer) => chunks.push(c));
          res.on('end', () => {
            try {
              const parsed = JSON.parse(Buffer.concat(chunks).toString('utf8')) as {
                username?: string;
                password?: string;
              };
              resolve({
                username: String(parsed.username || ''),
                password: String(parsed.password || ''),
              });
            } catch {
              resolve(null);
            }
          });
        },
      );
      req.on('error', () => resolve(null));
      req.on('timeout', () => {
        req.destroy();
        resolve(null);
      });
    });
  } catch {
    return null;
  }
}

function closeSocksBridge(partition: string): void {
  const existing = activeSocksBridges.get(partition);
  if (existing) {
    try {
      existing.close();
    } catch {
      // Ignore close errors
    }
    activeSocksBridges.delete(partition);
  }
}

function openSocks5RawSocket(
  socksHost: string,
  socksPort: number,
  username: string,
  password: string,
  targetHost: string,
  targetPort: number,
): Promise<{ socket: net.Socket; extraHead: Buffer }> {
  return new Promise((resolve, reject) => {
    const sock = net.connect({ host: socksHost, port: socksPort });
    sock.setNoDelay(true);
    let settled = false;
    let buf = Buffer.alloc(0);
    let stage: 'greet' | 'auth' | 'connect' = 'greet';

    const fail = (err: Error) => {
      if (settled) return;
      settled = true;
      clearTimeout(timer);
      sock.destroy();
      reject(err);
    };

    const timer = setTimeout(() => fail(new Error('SOCKS5 handshake timed out')), 12000);
    sock.once('error', fail);

    const sendConnect = () => {
      stage = 'connect';
      const hostBuf = Buffer.from(targetHost, 'utf8');
      const portBuf = Buffer.alloc(2);
      portBuf.writeUInt16BE(targetPort, 0);
      sock.write(Buffer.concat([Buffer.from([0x05, 0x01, 0x00, 0x03, hostBuf.length]), hostBuf, portBuf]));
    };

    sock.once('connect', () => {
      const methods = username ? Buffer.from([0x05, 0x02, 0x00, 0x02]) : Buffer.from([0x05, 0x01, 0x00]);
      sock.write(methods);
    });

    const onData = (chunk: Buffer) => {
      buf = Buffer.concat([buf, chunk]);
      if (stage === 'greet') {
        if (buf.length < 2) return;
        const ver = buf[0];
        const method = buf[1];
        buf = buf.subarray(2);
        if (ver !== 0x05 || method === 0xff) {
          fail(new Error('SOCKS5 method negotiation failed'));
          return;
        }
        if (method === 0x02) {
          stage = 'auth';
          const uBuf = Buffer.from(username, 'utf8');
          const pBuf = Buffer.from(password, 'utf8');
          sock.write(Buffer.concat([Buffer.from([0x01, uBuf.length]), uBuf, Buffer.from([pBuf.length]), pBuf]));
        } else {
          sendConnect();
        }
      }
      if (stage === 'auth') {
        if (buf.length < 2) return;
        const status = buf[1];
        buf = buf.subarray(2);
        if (status !== 0x00) {
          fail(new Error('SOCKS5 authentication rejected'));
          return;
        }
        sendConnect();
      }
      if (stage === 'connect') {
        if (buf.length < 4) return;
        if (buf[0] !== 0x05 || buf[1] !== 0x00) {
          fail(new Error(`SOCKS5 connect refused (code ${buf[1]})`));
          return;
        }
        const atyp = buf[3];
        let needed = 0;
        if (atyp === 0x01) needed = 10;
        else if (atyp === 0x04) needed = 22;
        else if (atyp === 0x03) {
          if (buf.length < 5) return;
          needed = 7 + buf[4];
        } else {
          fail(new Error(`Unsupported SOCKS5 address type ${atyp}`));
          return;
        }
        if (buf.length < needed) return;
        const extraHead = buf.subarray(needed);
        sock.removeListener('data', onData);
        sock.removeListener('error', fail);
        clearTimeout(timer);
        settled = true;
        resolve({ socket: sock, extraHead });
      }
    };

    sock.on('data', onData);
  });
}

function createSocks5HttpBridge(
  socksHost: string,
  socksPort: number,
  username: string,
  password: string,
): Promise<{ server: net.Server; port: number }> {
  return new Promise((resolve, reject) => {
    const server = net.createServer((clientSock) => {
      clientSock.setNoDelay(true);
      let headBuf = Buffer.alloc(0);

      const onClientData = async (chunk: Buffer) => {
        headBuf = Buffer.concat([headBuf, chunk]);
        const headerEnd = headBuf.indexOf('\r\n\r\n');
        if (headerEnd === -1) {
          if (headBuf.length > 32768) clientSock.destroy();
          return;
        }
        clientSock.removeListener('data', onClientData);
        const headerText = headBuf.subarray(0, headerEnd).toString('utf8');
        const remainder = headBuf.subarray(headerEnd + 4);
        const lines = headerText.split('\r\n');
        const [method = '', target = '', version = 'HTTP/1.1'] = (lines[0] || '').split(' ');

        let targetHost = '';
        let targetPort = 80;
        let forwardHead = '';

        if (method.toUpperCase() === 'CONNECT') {
          const lastColon = target.lastIndexOf(':');
          targetHost = lastColon > -1 ? target.slice(0, lastColon).replace(/^\[|\]$/g, '') : target;
          targetPort = lastColon > -1 ? Number(target.slice(lastColon + 1)) || 443 : 443;
        } else {
          try {
            const parsed = new URL(target);
            targetHost = parsed.hostname;
            targetPort = parsed.port ? Number(parsed.port) : parsed.protocol === 'https:' ? 443 : 80;
            const relPath = `${parsed.pathname || '/'}${parsed.search || ''}`;
            const filteredHeaders = lines
              .slice(1)
              .filter((l) => !/^proxy-connection:/i.test(l) && !/^proxy-authorization:/i.test(l));
            forwardHead = `${method} ${relPath} ${version}\r\n${filteredHeaders.join('\r\n')}\r\n\r\n`;
          } catch {
            clientSock.end('HTTP/1.1 400 Bad Request\r\n\r\n');
            return;
          }
        }

        if (!targetHost) {
          clientSock.end('HTTP/1.1 400 Bad Request\r\n\r\n');
          return;
        }

        try {
          const { socket: upstream, extraHead } = await openSocks5RawSocket(
            socksHost,
            socksPort,
            username,
            password,
            targetHost,
            targetPort,
          );

          if (clientSock.destroyed) {
            upstream.destroy();
            return;
          }

          if (method.toUpperCase() === 'CONNECT') {
            clientSock.write('HTTP/1.1 200 Connection Established\r\n\r\n');
          } else if (forwardHead) {
            upstream.write(forwardHead);
          }

          if (remainder.length > 0) upstream.write(remainder);
          if (extraHead.length > 0) clientSock.write(extraHead);

          clientSock.pipe(upstream);
          upstream.pipe(clientSock);
          clientSock.on('error', () => upstream.destroy());
          upstream.on('error', () => clientSock.destroy());
        } catch {
          if (!clientSock.destroyed) {
            clientSock.end('HTTP/1.1 502 Bad Gateway\r\n\r\n');
          }
        }
      };

      clientSock.on('data', onClientData);
      clientSock.on('error', () => {});
    });

    server.once('error', reject);
    server.listen(0, '127.0.0.1', () => {
      const addr = server.address();
      const port = typeof addr === 'object' && addr ? addr.port : 0;
      if (!port) {
        server.close();
        reject(new Error('Failed to bind local SOCKS5 bridge port.'));
        return;
      }
      resolve({ server, port });
    });
  });
}

function formatProxySummary(payload: DesktopProfilePayload): string {
  if (payload.proxy.mode !== 'direct' && payload.proxy.host && payload.proxy.port) {
    return `${payload.proxy.mode.toUpperCase()} ${payload.proxy.host}:${payload.proxy.port}`;
  }
  return 'Direct';
}

function resolveOmniboxTarget(
  rawInput: string,
  strictLeakGuard?: boolean,
):
  | { kind: 'check' }
  | { kind: 'home' }
  | { kind: 'url'; url: string }
  | { kind: 'blocked'; reason: string }
  | null {
  const trimmed = String(rawInput || '').trim();
  if (!trimmed) return null;

  const lower = trimmed.toLowerCase();
  if (lower === 'nexa://check' || lower === 'nexa:check' || lower.startsWith(INTERNAL_CHECK_ORIGIN)) {
    return { kind: 'check' };
  }
  if (
    lower === 'nexa://home' ||
    lower === 'nexa://newtab' ||
    lower === 'nexa:home' ||
    lower.startsWith(INTERNAL_HOME_ORIGIN)
  ) {
    return { kind: 'home' };
  }

  if (/^https?:\/\//i.test(trimmed)) {
    if (!isSafeHttpUrl(trimmed)) {
      return { kind: 'blocked', reason: 'Unsupported URL format.' };
    }
    const parsed = new URL(trimmed);
    if (strictLeakGuard !== false && isLocalPrivateHost(parsed.hostname)) {
      return {
        kind: 'blocked',
        reason: 'Private or local network address blocked by Strict Leak Guard.',
      };
    }
    return { kind: 'url', url: parsed.toString() };
  }

  // Domain-like input without spaces (e.g. youtube.com, facebook.com/login, ipinfo.io/json)
  if (!/\s/.test(trimmed) && /^[^\s/]+\.[^\s/]{2,}(\/.*)?$/i.test(trimmed)) {
    const candidate = `https://${trimmed}`;
    if (isSafeHttpUrl(candidate)) {
      const parsed = new URL(candidate);
      if (strictLeakGuard !== false && isLocalPrivateHost(parsed.hostname)) {
        return {
          kind: 'blocked',
          reason: 'Private or local network address blocked by Strict Leak Guard.',
        };
      }
      return { kind: 'url', url: parsed.toString() };
    }
  }

  // Anything else routes to Google Search inside the isolated profile proxy session
  return {
    kind: 'url',
    url: `https://www.google.com/search?q=${encodeURIComponent(trimmed)}`,
  };
}

function buildBrowserChromeDataUrl(payload: DesktopProfilePayload): string {
  const proxyLabel = formatProxySummary(payload);
  const html = `<!doctype html>
<html>
<head>
<meta charset="utf-8" />
<title>${escapeHtml(payload.name)} (${escapeHtml(payload.id)}) — NexaBrowser</title>
<style>
  *{box-sizing:border-box}
  html,body{margin:0;padding:0;height:86px;overflow:hidden;background:#0b1120;color:#e2e8f0;font-family:system-ui,-apple-system,Segoe UI,sans-serif;user-select:none}
  .chrome{display:flex;flex-direction:column;height:86px;border-bottom:1px solid #1e293b;background:#0b1120}
  .tab-row{display:flex;align-items:center;gap:6px;height:36px;padding:4px 10px 0;background:#080d1a;border-bottom:1px solid #162033}
  .tabs{display:flex;align-items:center;gap:4px;flex:1;min-width:0;overflow-x:auto;scrollbar-width:none}
  .tabs::-webkit-scrollbar{display:none}
  .tab{display:flex;align-items:center;gap:6px;max-width:210px;min-width:92px;height:28px;padding:0 8px 0 10px;border-radius:7px 7px 0 0;background:#111827;border:1px solid #1e293b;border-bottom:0;color:#94a3b8;font-size:12px;cursor:pointer;flex-shrink:0}
  .tab:hover{background:#172033;color:#e2e8f0}
  .tab.active{background:#162033;color:#f8fafc;border-color:#2b3b55;font-weight:600}
  .tab-dot{width:7px;height:7px;border-radius:50%;background:#475569;flex-shrink:0}
  .tab.loading .tab-dot{background:#3b82f6;animation:pulse .8s ease-in-out infinite}
  .tab.active:not(.loading) .tab-dot{background:#10b981}
  @keyframes pulse{0%,100%{opacity:.35}50%{opacity:1}}
  .tab-title{flex:1;min-width:0;overflow:hidden;text-overflow:ellipsis;white-space:nowrap}
  .tab-close{display:inline-flex;align-items:center;justify-content:center;width:16px;height:16px;border-radius:4px;border:0;background:transparent;color:#94a3b8;font-size:13px;line-height:1;cursor:pointer;padding:0;flex-shrink:0}
  .tab-close:hover{background:#334155;color:#fff}
  .new-tab-btn{width:26px;height:26px;border-radius:6px;border:1px solid #1e293b;background:#111827;color:#cbd5e1;font-size:16px;line-height:1;cursor:pointer;display:inline-flex;align-items:center;justify-content:center;flex-shrink:0}
  .new-tab-btn:hover{background:#1e293b;color:#fff}
  .profile-pill{display:inline-flex;align-items:center;gap:6px;height:24px;padding:0 9px;border-radius:6px;background:#111827;border:1px solid #1e293b;color:#93c5fd;font-family:ui-monospace,Consolas,monospace;font-size:11px;white-space:nowrap;flex-shrink:0}
  .nav-row{display:flex;align-items:center;gap:6px;height:50px;padding:0 10px;background:#0f172a}
  .nav-btn{width:30px;height:30px;border-radius:7px;border:1px solid #1e293b;background:#111827;color:#cbd5e1;font-size:14px;cursor:pointer;display:inline-flex;align-items:center;justify-content:center;flex-shrink:0}
  .nav-btn:hover:not(:disabled){background:#1e293b;color:#fff}
  .nav-btn:disabled{opacity:.38;cursor:default}
  .omnibox{display:flex;align-items:center;flex:1;min-width:140px;height:32px;border-radius:8px;border:1px solid #293548;background:#080d1a;padding:0 4px 0 10px;gap:6px}
  .omnibox:focus-within{border-color:#3b82f6;box-shadow:0 0 0 2px rgba(59,130,246,.22)}
  .omnibox input{flex:1;min-width:60px;height:100%;border:0;outline:0;background:transparent;color:#f8fafc;font-size:12.5px}
  .omnibox input::placeholder{color:#64748b}
  .go-btn{height:24px;padding:0 10px;border-radius:6px;border:0;background:#2563eb;color:#fff;font-size:11.5px;font-weight:600;cursor:pointer;flex-shrink:0}
  .go-btn:hover{background:#1d4ed8}
  .check-btn{height:30px;padding:0 11px;border-radius:7px;border:1px solid #059669;background:#064e3b;color:#6ee7b7;font-size:11.5px;font-weight:600;cursor:pointer;white-space:nowrap;flex-shrink:0}
  .check-btn:hover{background:#065f46;color:#ecfdf5}
  .tools-btn{height:30px;padding:0 9px;border-radius:7px;border:1px solid #1e293b;background:#111827;color:#94a3b8;font-size:11.5px;cursor:pointer;white-space:nowrap;flex-shrink:0}
  .tools-btn:hover{background:#1e293b;color:#e2e8f0}
</style>
</head>
<body>
<div class="chrome">
  <div class="tab-row">
    <div id="tabs" class="tabs"></div>
    <button id="new-tab" class="new-tab-btn" type="button" title="New Tab (Ctrl+T)">+</button>
    <div class="profile-pill" title="Isolated Profile & Proxy Tunnel">${escapeHtml(payload.id)} · ${escapeHtml(proxyLabel)}</div>
  </div>
  <div class="nav-row">
    <button id="btn-back" class="nav-btn" type="button" title="Back">&#8592;</button>
    <button id="btn-forward" class="nav-btn" type="button" title="Forward">&#8594;</button>
    <button id="btn-reload" class="nav-btn" type="button" title="Reload / Stop">&#8635;</button>
    <button id="btn-home" class="nav-btn" type="button" title="Home / Search">&#8962;</button>
    <form id="omnibox-form" class="omnibox">
      <input id="url-input" type="text" placeholder="Search Google or enter URL (e.g. youtube.com, shopify.com)..." autocomplete="off" spellcheck="false" />
      <button class="go-btn" type="submit">Go</button>
    </form>
    <button id="btn-check" class="check-btn" type="button" title="Verify Proxy IP, Headers & Fingerprint inside this window">Check IP &amp; FP</button>
    <button id="btn-devtools" class="tools-btn" type="button" title="Open Page DevTools">DevTools</button>
  </div>
</div>
<script>
(function(){
  var bridge = window.nexaBrowserChrome;
  if (!bridge) return;
  var tabsEl = document.getElementById('tabs');
  var newTabBtn = document.getElementById('new-tab');
  var backBtn = document.getElementById('btn-back');
  var fwdBtn = document.getElementById('btn-forward');
  var reloadBtn = document.getElementById('btn-reload');
  var homeBtn = document.getElementById('btn-home');
  var formEl = document.getElementById('omnibox-form');
  var urlInput = document.getElementById('url-input');
  var checkBtn = document.getElementById('btn-check');
  var devtoolsBtn = document.getElementById('btn-devtools');
  var lastTabId = '';
  var activeLoading = false;

  function send(action) {
    bridge.sendAction(action);
  }

  newTabBtn.addEventListener('click', function(){ send({ type: 'newTab' }); });
  backBtn.addEventListener('click', function(){ send({ type: 'back' }); });
  fwdBtn.addEventListener('click', function(){ send({ type: 'forward' }); });
  reloadBtn.addEventListener('click', function(){ send({ type: activeLoading ? 'stop' : 'reload' }); });
  homeBtn.addEventListener('click', function(){ send({ type: 'home' }); });
  checkBtn.addEventListener('click', function(){ send({ type: 'check' }); });
  devtoolsBtn.addEventListener('click', function(){ send({ type: 'devtools' }); });

  formEl.addEventListener('submit', function(e){
    e.preventDefault();
    var q = (urlInput.value || '').trim();
    if (!q) return;
    urlInput.blur();
    send({ type: 'go', input: q });
  });

  urlInput.addEventListener('focus', function(){
    try { urlInput.select(); } catch(_) {}
  });

  window.addEventListener('keydown', function(e){
    if ((e.ctrlKey || e.metaKey) && e.key.toLowerCase() === 'l') {
      e.preventDefault();
      urlInput.focus();
      urlInput.select();
    } else if ((e.ctrlKey || e.metaKey) && e.key.toLowerCase() === 't') {
      e.preventDefault();
      send({ type: 'newTab' });
    }
  });

  bridge.onState(function(state){
    if (!state || !Array.isArray(state.tabs)) return;
    tabsEl.textContent = '';
    var active = null;
    for (var i = 0; i < state.tabs.length; i++) {
      var t = state.tabs[i];
      if (t.id === state.activeTabId) active = t;
      var item = document.createElement('div');
      item.className = 'tab' + (t.id === state.activeTabId ? ' active' : '') + (t.loading ? ' loading' : '');
      item.title = t.title || t.url || 'New Tab';
      (function(tabId){
        item.addEventListener('click', function(){ send({ type: 'switchTab', tabId: tabId }); });
      })(t.id);

      var dot = document.createElement('span');
      dot.className = 'tab-dot';
      item.appendChild(dot);

      var titleSpan = document.createElement('span');
      titleSpan.className = 'tab-title';
      titleSpan.textContent = t.title || 'New Tab';
      item.appendChild(titleSpan);

      var closeBtn = document.createElement('button');
      closeBtn.type = 'button';
      closeBtn.className = 'tab-close';
      closeBtn.textContent = '×';
      closeBtn.title = 'Close Tab';
      (function(tabId){
        closeBtn.addEventListener('click', function(ev){
          ev.stopPropagation();
          send({ type: 'closeTab', tabId: tabId });
        });
      })(t.id);
      item.appendChild(closeBtn);

      tabsEl.appendChild(item);
    }

    if (active) {
      backBtn.disabled = !active.canGoBack;
      fwdBtn.disabled = !active.canGoForward;
      activeLoading = Boolean(active.loading);
      reloadBtn.innerHTML = activeLoading ? '&#10005;' : '&#8635;';
      reloadBtn.title = activeLoading ? 'Stop Loading' : 'Reload Page';
      var tabChanged = lastTabId !== active.id;
      lastTabId = active.id;
      if (tabChanged || document.activeElement !== urlInput) {
        urlInput.value = active.displayUrl || '';
      }
    }
  });

  bridge.ready();
})();
</script>
</body>
</html>`;
  return `data:text/html;charset=utf-8,${encodeURIComponent(html)}`;
}

function buildStartPageDataUrl(payload: DesktopProfilePayload): string {
  const proxyLabel = formatProxySummary(payload);
  const resLabel = `${payload.screenWidth || 1280}×${payload.screenHeight || 800}`;
  const html = `<!doctype html>
<html>
<head>
<meta charset="utf-8" />
<title>New Tab — ${escapeHtml(payload.name)}</title>
<style>
  *{box-sizing:border-box}
  body{margin:0;min-height:100vh;background:radial-gradient(circle at top,#13213d 0%,#090d16 62%);color:#e2e8f0;font-family:system-ui,-apple-system,Segoe UI,sans-serif;display:flex;align-items:center;justify-content:center;padding:24px}
  .wrap{max-width:740px;width:100%}
  .head{display:flex;flex-wrap:wrap;align-items:center;justify-content:space-between;gap:12px;margin-bottom:22px}
  .brand{font-size:22px;font-weight:700;color:#f8fafc;letter-spacing:-0.02em}
  .sub{font-size:12.5px;color:#94a3b8;margin-top:4px}
  .badges{display:flex;flex-wrap:wrap;gap:8px}
  .badge{padding:5px 10px;border-radius:8px;background:#111a2e;border:1px solid #1e293b;font-family:ui-monospace,Consolas,monospace;font-size:11.5px;color:#93c5fd}
  .search-card{padding:22px;border-radius:16px;background:#0f172a;border:1px solid #1e293b;box-shadow:0 20px 50px rgba(0,0,0,.4)}
  form{display:flex;gap:10px}
  input{flex:1;min-width:120px;height:44px;padding:0 14px;border-radius:10px;border:1px solid #334155;background:#080d1a;color:#f8fafc;font-size:14px;outline:none}
  input:focus{border-color:#3b82f6;box-shadow:0 0 0 3px rgba(59,130,246,.2)}
  button{height:44px;padding:0 20px;border-radius:10px;border:0;background:#2563eb;color:#fff;font-size:14px;font-weight:600;cursor:pointer}
  button:hover{background:#1d4ed8}
  .actions{display:flex;flex-wrap:wrap;gap:10px;margin-top:16px}
  .cta{display:inline-flex;align-items:center;gap:8px;padding:9px 14px;border-radius:9px;background:#064e3b;border:1px solid #059669;color:#a7f3d0;text-decoration:none;font-size:13px;font-weight:600}
  .cta:hover{background:#065f46;color:#fff}
  .grid{display:grid;grid-template-columns:repeat(auto-fill,minmax(145px,1fr));gap:10px;margin-top:18px}
  .tile{display:block;padding:12px 14px;border-radius:11px;background:#111827;border:1px solid #1e293b;color:#e2e8f0;text-decoration:none;transition:border-color .15s,background .15s}
  .tile:hover{background:#172136;border-color:#3b82f6}
  .tile-title{font-size:13px;font-weight:600;color:#f8fafc}
  .tile-url{font-size:11px;color:#64748b;margin-top:3px;overflow:hidden;text-overflow:ellipsis;white-space:nowrap}
</style>
</head>
<body>
<div class="wrap">
  <div class="head">
    <div>
      <div class="brand">${escapeHtml(payload.name)} (${escapeHtml(payload.id)})</div>
      <div class="sub">Isolated Chromium Session · Cookies, Cache &amp; Storage Separated</div>
    </div>
    <div class="badges">
      <div class="badge">${escapeHtml(proxyLabel)}</div>
      <div class="badge">${escapeHtml(payload.platform || 'Win32')} · ${escapeHtml(resLabel)}</div>
      <div class="badge">WebRTC: ${escapeHtml(payload.webrtcMode)}</div>
    </div>
  </div>
  <div class="search-card">
    <form id="search-form">
      <input id="q" type="text" placeholder="Search Google or enter any website URL (e.g. google.com, facebook.com)..." autofocus />
      <button type="submit">Search / Go</button>
    </form>
    <div class="actions">
      <a class="cta" href="${INTERNAL_CHECK_ORIGIN}/">Check Proxy IP &amp; Fingerprint</a>
    </div>
    <div class="grid">
      <a class="tile" href="https://www.google.com"><div class="tile-title">Google</div><div class="tile-url">google.com</div></a>
      <a class="tile" href="https://www.youtube.com"><div class="tile-title">YouTube</div><div class="tile-url">youtube.com</div></a>
      <a class="tile" href="https://www.facebook.com"><div class="tile-title">Facebook</div><div class="tile-url">facebook.com</div></a>
      <a class="tile" href="https://www.shopify.com"><div class="tile-title">Shopify</div><div class="tile-url">shopify.com</div></a>
      <a class="tile" href="https://www.amazon.com"><div class="tile-title">Amazon</div><div class="tile-url">amazon.com</div></a>
      <a class="tile" href="https://ipinfo.io/json"><div class="tile-title">IPInfo JSON</div><div class="tile-url">ipinfo.io/json</div></a>
      <a class="tile" href="https://browserleaks.com/ip"><div class="tile-title">BrowserLeaks</div><div class="tile-url">browserleaks.com/ip</div></a>
      <a class="tile" href="https://whoer.net/"><div class="tile-title">Whoer.net</div><div class="tile-url">whoer.net</div></a>
    </div>
  </div>
</div>
<script>
document.getElementById('search-form').addEventListener('submit', function(e){
  e.preventDefault();
  var v = (document.getElementById('q').value || '').trim();
  if (!v) return;
  if (/^https?:\\/\\//i.test(v)) {
    window.location.href = v;
  } else if (!/\\s/.test(v) && /^[^\\s/]+\\.[^\\s/]{2,}(\\/.*)?$/i.test(v)) {
    window.location.href = 'https://' + v;
  } else {
    window.location.href = 'https://www.google.com/search?q=' + encodeURIComponent(v);
  }
});
</script>
</body>
</html>`;
  return `data:text/html;charset=utf-8,${encodeURIComponent(html)}`;
}

function buildCheckLoadingDataUrl(payload: DesktopProfilePayload): string {
  const html = `<!doctype html>
<html><head><meta charset="utf-8"><title>Checking IP & Fingerprint...</title>
<style>
  body{margin:0;min-height:100vh;display:flex;align-items:center;justify-content:center;background:#0b1120;color:#e2e8f0;font-family:system-ui,-apple-system,Segoe UI,sans-serif}
  .card{max-width:460px;width:90%;padding:26px;border-radius:16px;background:#111827;border:1px solid #1e293b}
  .row{display:flex;align-items:center;gap:12px}
  .spin{width:18px;height:18px;border:2.5px solid #334155;border-top-color:#10b981;border-radius:50%;animation:s .8s linear infinite}
  @keyframes s{to{transform:rotate(360deg)}}
  h1{font-size:15px;margin:0;color:#f8fafc}
  p{font-size:12.5px;margin:10px 0 0;color:#94a3b8}
</style></head>
<body><div class="card">
  <div class="row"><div class="spin"></div><h1>Checking Proxy IP, Headers &amp; Fingerprint...</h1></div>
  <p>Running live request through ${escapeHtml(payload.name)} (${escapeHtml(formatProxySummary(payload))})</p>
</div></body></html>`;
  return `data:text/html;charset=utf-8,${encodeURIComponent(html)}`;
}

interface LiveAuditReport {
  ok: boolean;
  error?: string;
  latencyMs: number;
  ip?: string;
  country?: string;
  region?: string;
  city?: string;
  isp?: string;
  asn?: string;
  exitTimezone?: string;
  sentUserAgent?: string;
  sentAcceptLanguage?: string;
  sentDnt?: string;
}

function buildCheckReportDataUrl(payload: DesktopProfilePayload, report: LiveAuditReport): string {
  const proxyLabel = formatProxySummary(payload);
  const statusBg = report.ok ? '#064e3b' : '#450a0a';
  const statusBorder = report.ok ? '#059669' : '#dc2626';
  const statusText = report.ok
    ? `Live Tunnel Verified (${report.latencyMs} ms)`
    : `Proxy / Network Check Failed (${report.error || 'Unable to connect'})`;

  const html = `<!doctype html>
<html>
<head>
<meta charset="utf-8" />
<title>IP & Fingerprint Audit — ${escapeHtml(payload.name)}</title>
<style>
  *{box-sizing:border-box}
  body{margin:0;min-height:100vh;background:#090d16;color:#e2e8f0;font-family:system-ui,-apple-system,Segoe UI,sans-serif;padding:24px}
  .wrap{max-width:920px;margin:0 auto}
  .top{display:flex;flex-wrap:wrap;align-items:center;justify-content:space-between;gap:12px;margin-bottom:18px}
  h1{margin:0;font-size:20px;color:#f8fafc}
  .status{padding:7px 12px;border-radius:8px;background:${statusBg};border:1px solid ${statusBorder};font-size:12.5px;font-weight:600;color:#f8fafc}
  .actions{display:flex;flex-wrap:wrap;gap:8px;margin-bottom:18px}
  .btn{padding:8px 13px;border-radius:8px;background:#1e293b;border:1px solid #334155;color:#e2e8f0;text-decoration:none;font-size:12.5px;font-weight:600}
  .btn:hover{background:#334155;color:#fff}
  .btn.primary{background:#2563eb;border-color:#2563eb;color:#fff}
  .btn.primary:hover{background:#1d4ed8}
  .grid{display:grid;grid-template-columns:repeat(auto-fit,minmax(270px,1fr));gap:14px}
  .card{padding:16px;border-radius:13px;background:#0f172a;border:1px solid #1e293b}
  .card h2{margin:0 0 12px;font-size:13.5px;text-transform:uppercase;letter-spacing:.04em;color:#93c5fd}
  .kv{display:flex;justify-content:space-between;gap:12px;padding:6px 0;border-bottom:1px solid #162033;font-size:12.5px}
  .kv:last-child{border-bottom:0}
  .k{color:#94a3b8;flex-shrink:0}
  .v{color:#f8fafc;font-family:ui-monospace,Consolas,monospace;text-align:right;word-break:break-all}
</style>
</head>
<body>
<div class="wrap">
  <div class="top">
    <h1>${escapeHtml(payload.name)} (${escapeHtml(payload.id)}) — Live Check</h1>
    <div class="status">${escapeHtml(statusText)}</div>
  </div>
  <div class="actions">
    <a class="btn primary" href="${INTERNAL_CHECK_ORIGIN}/">Re-run Check</a>
    <a class="btn" href="${INTERNAL_HOME_ORIGIN}/">New Tab / Search</a>
    <a class="btn" href="https://browserleaks.com/ip">BrowserLeaks IP</a>
    <a class="btn" href="https://browserleaks.com/webrtc">BrowserLeaks WebRTC</a>
    <a class="btn" href="https://whoer.net/">Whoer.net</a>
  </div>
  <div class="grid">
    <div class="card">
      <h2>Proxy &amp; Exit IP</h2>
      <div class="kv"><span class="k">Proxy Route</span><span class="v">${escapeHtml(proxyLabel)}</span></div>
      <div class="kv"><span class="k">Public Exit IP</span><span class="v">${escapeHtml(report.ip || 'Unavailable')}</span></div>
      <div class="kv"><span class="k">Location</span><span class="v">${escapeHtml([report.city, report.region, report.country].filter(Boolean).join(', ') || 'Unknown')}</span></div>
      <div class="kv"><span class="k">ISP / ASN</span><span class="v">${escapeHtml([report.isp, report.asn].filter(Boolean).join(' · ') || 'Unknown')}</span></div>
      <div class="kv"><span class="k">Exit Timezone</span><span class="v">${escapeHtml(report.exitTimezone || 'Unknown')}</span></div>
      <div class="kv"><span class="k">Profile Timezone</span><span class="v">${escapeHtml(payload.timezone || 'Auto')}</span></div>
    </div>
    <div class="card">
      <h2>Sent Request Headers</h2>
      <div class="kv"><span class="k">User-Agent</span><span class="v">${escapeHtml(report.sentUserAgent || payload.userAgent || 'Default')}</span></div>
      <div class="kv"><span class="k">Accept-Language</span><span class="v">${escapeHtml(report.sentAcceptLanguage || payload.acceptLanguage || 'Default')}</span></div>
      <div class="kv"><span class="k">DNT Header</span><span class="v">${escapeHtml(report.sentDnt || payload.doNotTrack || 'unspecified')}</span></div>
      <div class="kv"><span class="k">Session Partition</span><span class="v">${escapeHtml(payload.partitionKey)}</span></div>
    </div>
    <div class="card">
      <h2>Fingerprint &amp; Anti-Leak</h2>
      <div class="kv"><span class="k">Platform / Screen</span><span class="v">${escapeHtml(payload.platform || 'Win32')} · ${escapeHtml(String(payload.screenWidth))}×${escapeHtml(String(payload.screenHeight))} @${escapeHtml(String(payload.devicePixelRatio || 1))}x</span></div>
      <div class="kv"><span class="k">CPU / RAM</span><span class="v">${escapeHtml(String(payload.hardwareConcurrency || 8))} cores · ${escapeHtml(String(payload.deviceMemory || 8))} GB</span></div>
      <div class="kv"><span class="k">WebGL Vendor</span><span class="v">${escapeHtml(payload.webglVendor || 'Auto')}</span></div>
      <div class="kv"><span class="k">WebGL Renderer</span><span class="v">${escapeHtml(payload.webglRenderer || 'Auto')}</span></div>
      <div class="kv"><span class="k">Canvas / Audio</span><span class="v">${escapeHtml(payload.canvasMode || 'noise')} / ${escapeHtml(payload.audioMode || 'noise')}</span></div>
      <div class="kv"><span class="k">WebRTC / Geo</span><span class="v">${escapeHtml(payload.webrtcMode)} · ${escapeHtml(payload.geoPermission)}</span></div>
      <div class="kv"><span class="k">Strict Leak Guard</span><span class="v">${payload.strictLeakGuard !== false ? 'Enabled' : 'Relaxed'}</span></div>
    </div>
  </div>
</div>
</body>
</html>`;
  return `data:text/html;charset=utf-8,${encodeURIComponent(html)}`;
}

async function fetchJsonWithSession(
  profileSession: Session,
  url: string,
  timeoutMs = 10000,
): Promise<Record<string, unknown>> {
  if (!profileSession.fetch) {
    throw new Error('Electron session.fetch is unavailable');
  }
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), timeoutMs);
  try {
    const res = await profileSession.fetch(url, {
      method: 'GET',
      signal: controller.signal,
      headers: { Accept: 'application/json' },
    });
    if (!res.ok) {
      throw new Error(`HTTP ${res.status}`);
    }
    return (await res.json()) as Record<string, unknown>;
  } finally {
    clearTimeout(timer);
  }
}

function getActiveTab(controller: ProfileBrowserController): ProfileTab | undefined {
  return controller.tabs.find((t) => t.id === controller.activeTabId) || controller.tabs[0];
}

function syncActiveViewBounds(controller: ProfileBrowserController): void {
  if (controller.win.isDestroyed()) return;
  const activeTab = getActiveTab(controller);
  if (!activeTab) return;
  const [cw, ch] = controller.win.getContentSize();
  activeTab.view.setBounds({
    x: 0,
    y: TOOLBAR_HEIGHT,
    width: Math.max(240, cw),
    height: Math.max(120, ch - TOOLBAR_HEIGHT),
  });
}

function pushChromeState(controller: ProfileBrowserController): void {
  if (controller.win.isDestroyed() || controller.win.webContents.isDestroyed?.()) return;
  const state = {
    profileId: controller.profileId,
    activeTabId: controller.activeTabId,
    tabs: controller.tabs.map((t) => ({
      id: t.id,
      title: t.title || 'New Tab',
      displayUrl: t.isStartPage ? '' : t.isInternalCheck ? 'nexa://check' : t.url || '',
      loading: t.loading,
      canGoBack: t.canGoBack,
      canGoForward: t.canGoForward,
    })),
  };
  try {
    controller.win.webContents.send('nexa:chrome-state', state);
  } catch {
    // Ignore sends during window teardown
  }
}

function activateProfileTab(controller: ProfileBrowserController, tabId: string): void {
  if (controller.win.isDestroyed()) return;
  const target = controller.tabs.find((t) => t.id === tabId);
  if (!target) return;

  if (controller.attachedView && controller.attachedView !== target.view) {
    try {
      controller.win.contentView.removeChildView(controller.attachedView);
    } catch {
      // Ignore if already detached
    }
  }
  if (controller.attachedView !== target.view) {
    controller.win.contentView.addChildView(target.view);
    controller.attachedView = target.view;
  }

  controller.activeTabId = target.id;
  syncActiveViewBounds(controller);
  pushChromeState(controller);
}

function openStartPageInTab(controller: ProfileBrowserController, tab: ProfileTab): void {
  tab.isStartPage = true;
  tab.isInternalCheck = false;
  tab.failedUrl = undefined;
  tab.url = 'nexa://home';
  tab.title = 'New Tab';
  tab.loading = false;
  pushChromeState(controller);
  void tab.view.webContents.loadURL(buildStartPageDataUrl(controller.payload)).catch(() => {});
}

async function runLiveProfileCheck(
  controller: ProfileBrowserController,
  tab: ProfileTab,
): Promise<void> {
  if (controller.win.isDestroyed() || tab.view.webContents.isDestroyed?.()) return;
  tab.isInternalCheck = true;
  tab.isStartPage = false;
  tab.failedUrl = undefined;
  tab.url = 'nexa://check';
  tab.title = 'Checking IP & Fingerprint...';
  tab.loading = true;
  pushChromeState(controller);
  await tab.view.webContents.loadURL(buildCheckLoadingDataUrl(controller.payload)).catch(() => {});

  const started = Date.now();
  const report: LiveAuditReport = { ok: false, latencyMs: 0 };

  try {
    const [geoRes, echoRes] = await Promise.allSettled([
      fetchJsonWithSession(controller.profileSession, 'https://ipwho.is/', 10000),
      fetchJsonWithSession(controller.profileSession, 'https://httpbin.org/anything', 10000),
    ]);

    let geoData: Record<string, unknown> | null = null;
    if (geoRes.status === 'fulfilled' && geoRes.value.success !== false && geoRes.value.ip) {
      geoData = geoRes.value;
    } else {
      try {
        geoData = await fetchJsonWithSession(controller.profileSession, 'https://ipinfo.io/json', 10000);
      } catch {
        // Ignore fallback failure; checked below
      }
    }

    const echoData = echoRes.status === 'fulfilled' ? echoRes.value : null;
    const headersObj =
      echoData && typeof echoData.headers === 'object' && echoData.headers
        ? (echoData.headers as Record<string, unknown>)
        : {};

    const connObj =
      geoData && typeof geoData.connection === 'object' && geoData.connection
        ? (geoData.connection as Record<string, unknown>)
        : null;
    const tzObj =
      geoData && typeof geoData.timezone === 'object' && geoData.timezone
        ? (geoData.timezone as Record<string, unknown>)
        : null;

    const ipValue =
      (geoData && typeof geoData.ip === 'string' && geoData.ip) ||
      (echoData && typeof echoData.origin === 'string' && echoData.origin.split(',')[0].trim()) ||
      '';

    report.latencyMs = Date.now() - started;
    if (ipValue) {
      report.ok = true;
      report.ip = ipValue;
      report.country =
        (geoData && typeof geoData.country === 'string' ? geoData.country : '') || '';
      report.region =
        (geoData && typeof geoData.region === 'string' ? geoData.region : '') || '';
      report.city = (geoData && typeof geoData.city === 'string' ? geoData.city : '') || '';
      report.isp =
        (connObj && typeof connObj.isp === 'string' ? connObj.isp : '') ||
        (geoData && typeof geoData.org === 'string' ? geoData.org : '') ||
        '';
      report.asn =
        connObj && connObj.asn !== undefined && connObj.asn !== null ? `AS${connObj.asn}` : '';
      report.exitTimezone =
        (tzObj && typeof tzObj.id === 'string' ? tzObj.id : '') ||
        (geoData && typeof geoData.timezone === 'string' ? geoData.timezone : '') ||
        '';
      report.sentUserAgent =
        typeof headersObj['User-Agent'] === 'string' ? headersObj['User-Agent'] : undefined;
      report.sentAcceptLanguage =
        typeof headersObj['Accept-Language'] === 'string'
          ? headersObj['Accept-Language']
          : undefined;
      report.sentDnt = typeof headersObj['Dnt'] === 'string' ? headersObj['Dnt'] : undefined;
    } else {
      const firstErr =
        geoRes.status === 'rejected'
          ? geoRes.reason instanceof Error
            ? geoRes.reason.message
            : String(geoRes.reason)
          : echoRes.status === 'rejected'
            ? echoRes.reason instanceof Error
              ? echoRes.reason.message
              : String(echoRes.reason)
            : 'No response from IP verification endpoints';
      report.error = firstErr;
    }
  } catch (err) {
    report.latencyMs = Date.now() - started;
    report.error = err instanceof Error ? err.message : String(err);
  }

  if (controller.win.isDestroyed() || tab.view.webContents.isDestroyed?.()) return;
  tab.isInternalCheck = true;
  tab.isStartPage = false;
  tab.url = 'nexa://check';
  tab.title = report.ok ? `IP Check · ${report.ip}` : 'IP Check Failed';
  tab.loading = false;
  pushChromeState(controller);
  await tab.view.webContents
    .loadURL(buildCheckReportDataUrl(controller.payload, report))
    .catch(() => {});
}

function navigateTabToUrl(controller: ProfileBrowserController, tab: ProfileTab, targetUrl: string): void {
  tab.isStartPage = false;
  tab.isInternalCheck = false;
  tab.failedUrl = undefined;
  tab.url = targetUrl;
  tab.loading = true;
  pushChromeState(controller);
  controller.profileSession.preconnect?.({ url: targetUrl, numSockets: 2 });
  void tab.view.webContents.loadURL(targetUrl).catch(() => {});
}

function createProfileTab(
  controller: ProfileBrowserController,
  initialTarget: string,
  makeActive = true,
): ProfileTab {
  const { payload, partition, encodedProfile } = controller;
  const view = new WebContentsView({
    webPreferences: {
      partition,
      preload: resolvePreloadScript('profile-preload'),
      contextIsolation: true,
      nodeIntegration: false,
      sandbox: true,
      backgroundThrottling: false,
      additionalArguments: [`--nexa-profile=${encodedProfile}`],
    },
  });

  const wc = view.webContents;
  if (payload.userAgent) {
    wc.setUserAgent(payload.userAgent);
  }

  if (payload.webrtcMode === 'disabled' || payload.webrtcMode === 'disable_udp') {
    wc.setWebRTCIPHandlingPolicy('disable_non_proxied_udp');
  } else if (payload.webrtcMode === 'forward') {
    wc.setWebRTCIPHandlingPolicy('default_public_interface_only');
  } else {
    wc.setWebRTCIPHandlingPolicy('default');
  }

  const tab: ProfileTab = {
    id: `tab-${Date.now()}-${Math.random().toString(36).slice(2, 7)}`,
    title: 'New Tab',
    url: initialTarget,
    loading: false,
    canGoBack: false,
    canGoForward: false,
    view,
  };

  // Open target=_blank links as new tabs inside the SAME window instead of bare popup windows
  wc.setWindowOpenHandler(({ url }) => {
    if (!isSafeHttpUrl(url)) return { action: 'deny' };
    try {
      if (payload.strictLeakGuard !== false && isLocalPrivateHost(new URL(url).hostname)) {
        return { action: 'deny' };
      }
    } catch {
      return { action: 'deny' };
    }
    setImmediate(() => {
      if (!controller.win.isDestroyed()) {
        createProfileTab(controller, url, true);
      }
    });
    return { action: 'deny' };
  });

  wc.on('will-navigate', (event, targetUrl) => {
    if (targetUrl.startsWith(INTERNAL_CHECK_ORIGIN) || targetUrl === 'nexa://check') {
      event.preventDefault();
      void runLiveProfileCheck(controller, tab);
      return;
    }
    if (targetUrl.startsWith(INTERNAL_HOME_ORIGIN) || targetUrl === 'nexa://home') {
      event.preventDefault();
      openStartPageInTab(controller, tab);
      return;
    }
    if (targetUrl.startsWith('data:text/html')) {
      return;
    }
    if (!isSafeHttpUrl(targetUrl)) {
      event.preventDefault();
      return;
    }
    if (payload.strictLeakGuard !== false && isLocalPrivateHost(new URL(targetUrl).hostname)) {
      event.preventDefault();
    }
  });

  const proxyAuthAttempts = new Map<string, number>();
  wc.on('login', (event, details, authInfo, callback) => {
    if (authInfo.isProxy && payload.proxy.username) {
      event.preventDefault();
      const attemptKey = `${details?.url || ''}:${authInfo.host || ''}:${authInfo.port || ''}`;
      const count = (proxyAuthAttempts.get(attemptKey) || 0) + 1;
      proxyAuthAttempts.set(attemptKey, count);
      if (count > 2) {
        callback();
        return;
      }
      callback(payload.proxy.username, payload.proxy.password || '');
    }
  });

  const refreshHistoryFlags = () => {
    tab.canGoBack = Boolean(wc.canGoBack?.());
    tab.canGoForward = Boolean(wc.canGoForward?.());
  };

  wc.on('did-start-loading', () => {
    tab.loading = true;
    refreshHistoryFlags();
    pushChromeState(controller);
  });

  wc.on('did-stop-loading', () => {
    tab.loading = false;
    refreshHistoryFlags();
    pushChromeState(controller);
  });

  wc.on('page-title-updated', (_event, title) => {
    const cleanTitle = String(title || '').trim();
    if (cleanTitle && !tab.isStartPage && !tab.isInternalCheck) {
      tab.title = cleanTitle;
      pushChromeState(controller);
    }
  });

  wc.on('did-navigate', (_event, navUrl) => {
    const urlStr = String(navUrl || '');
    if (!urlStr.startsWith('data:')) {
      tab.isStartPage = false;
      tab.isInternalCheck = false;
      tab.failedUrl = undefined;
      tab.url = urlStr;
    }
    refreshHistoryFlags();
    pushChromeState(controller);
  });

  wc.on('did-navigate-in-page', (_event, navUrl) => {
    const urlStr = String(navUrl || '');
    if (urlStr && !urlStr.startsWith('data:')) {
      tab.url = urlStr;
    }
    refreshHistoryFlags();
    pushChromeState(controller);
  });

  wc.on('did-fail-load', (_event, errorCode, errorDescription, validatedURL, isMainFrame) => {
    if (!isMainFrame || errorCode === -3) return;
    if (validatedURL && validatedURL.startsWith('data:')) return;
    if (controller.win.isDestroyed() || wc.isDestroyed?.()) return;
    const failedUrl = validatedURL || tab.url || controller.safeStartUrl;
    tab.isStartPage = false;
    tab.isInternalCheck = false;
    tab.failedUrl = failedUrl;
    tab.url = failedUrl;
    tab.title = `Error (${errorCode})`;
    tab.loading = false;
    refreshHistoryFlags();
    pushChromeState(controller);
    const errPage = buildErrorDataUrl(payload, failedUrl, errorCode, errorDescription);
    void wc.loadURL(errPage).catch(() => {});
  });

  controller.tabs.push(tab);
  if (makeActive) {
    activateProfileTab(controller, tab.id);
  }

  if (initialTarget === 'nexa://check') {
    void runLiveProfileCheck(controller, tab);
  } else if (initialTarget === 'nexa://home') {
    openStartPageInTab(controller, tab);
  } else if (isSafeHttpUrl(initialTarget)) {
    navigateTabToUrl(controller, tab, initialTarget);
  } else {
    openStartPageInTab(controller, tab);
  }

  return tab;
}

function closeProfileTab(controller: ProfileBrowserController, tabId: string): void {
  const idx = controller.tabs.findIndex((t) => t.id === tabId);
  if (idx === -1) return;

  if (controller.tabs.length === 1) {
    openStartPageInTab(controller, controller.tabs[0]);
    return;
  }

  const [removed] = controller.tabs.splice(idx, 1);
  if (controller.attachedView === removed.view) {
    try {
      controller.win.contentView.removeChildView(removed.view);
    } catch {
      // Ignore
    }
    controller.attachedView = null;
  }
  try {
    removed.view.webContents.close?.();
  } catch {
    // Ignore close errors
  }

  if (controller.activeTabId === tabId) {
    const nextTab = controller.tabs[Math.min(idx, controller.tabs.length - 1)];
    if (nextTab) {
      activateProfileTab(controller, nextTab.id);
    }
  } else {
    pushChromeState(controller);
  }
}

async function launchIsolatedChromiumProfile(payload: DesktopProfilePayload) {
  const existing = activeProfileControllers.get(payload.id);
  if (existing && !existing.win.isDestroyed()) {
    if (existing.win.isMinimized()) existing.win.restore();
    existing.win.focus();
    return { ok: true, reused: true, partition: payload.partitionKey };
  }

  // Dedicated persistent Chromium session partition:
  // Isolates cookies, localStorage, IndexedDB, browsing history, and HTTP cache on disk.
  const partition = payload.partitionKey || `persist:${payload.id.toLowerCase()}`;
  const profileSession = session.fromPartition(partition, { cache: true });
  partitionPolicies.set(partition, payload);
  closeSocksBridge(partition);

  // Configure isolated proxy rules for this profile's session only
  if (payload.proxy.mode !== 'direct' && payload.proxy.host && payload.proxy.port) {
    if (payload.proxy.mode === 'socks5' && (payload.proxy.username || payload.proxy.password)) {
      const bridge = await createSocks5HttpBridge(
        payload.proxy.host,
        payload.proxy.port,
        payload.proxy.username || '',
        payload.proxy.password || '',
      );
      activeSocksBridges.set(partition, bridge.server);
      await profileSession.setProxy({
        proxyRules: `http://127.0.0.1:${bridge.port}`,
        proxyBypassRules: '<local>',
      });
    } else {
      const scheme =
        payload.proxy.mode === 'socks5'
          ? 'socks5'
          : payload.proxy.mode === 'https'
            ? 'https'
            : 'http';
      await profileSession.setProxy({
        proxyRules: `${scheme}://${payload.proxy.host}:${payload.proxy.port}`,
        proxyBypassRules: '<local>',
      });
    }
  } else {
    await profileSession.setProxy({ proxyRules: 'direct://' });
  }

  // Attach request/permission hooks once per partition reading live policy
  if (!configuredPartitions.has(partition)) {
    configuredPartitions.add(partition);
    const blockedHardwarePerms = new Set(['usb', 'hid', 'serial', 'midi', 'midiSysex', 'pointerLock', 'notifications']);

    profileSession.webRequest.onBeforeSendHeaders((details, callback) => {
      const activePolicy = partitionPolicies.get(partition) || payload;
      const headers = { ...details.requestHeaders };
      delete headers['X-Client-Data'];
      if (activePolicy.userAgent) headers['User-Agent'] = activePolicy.userAgent;
      if (activePolicy.acceptLanguage) headers['Accept-Language'] = activePolicy.acceptLanguage;
      if (activePolicy.doNotTrack === '1') headers['DNT'] = '1';
      callback({ requestHeaders: headers });
    });

    profileSession.setPermissionRequestHandler((_wc, permission, callback) => {
      const activePolicy = partitionPolicies.get(partition) || payload;
      if (permission === 'geolocation') {
        callback(activePolicy.geoPermission === 'allow');
        return;
      }
      if (permission === 'media' && activePolicy.webrtcMode === 'disabled') {
        callback(false);
        return;
      }
      if (activePolicy.strictLeakGuard !== false && blockedHardwarePerms.has(permission)) {
        callback(false);
        return;
      }
      callback(true);
    });
  }

  const encodedProfile = Buffer.from(
    JSON.stringify({
      platform: payload.platform,
      languages: payload.languages,
      hardwareConcurrency: payload.hardwareConcurrency,
      deviceMemory: payload.deviceMemory,
      maxTouchPoints: payload.maxTouchPoints,
      screenWidth: payload.screenWidth,
      screenHeight: payload.screenHeight,
      devicePixelRatio: payload.devicePixelRatio,
      timezone: payload.timezone,
      doNotTrack: payload.doNotTrack,
      webglVendor: payload.webglVendor,
      webglRenderer: payload.webglRenderer,
      canvasMode: payload.canvasMode,
      canvasSeed: payload.canvasSeed,
      audioMode: payload.audioMode,
      audioSeed: payload.audioSeed,
      webrtcMode: payload.webrtcMode,
      geoPermission: payload.geoPermission,
      geolocation: payload.geolocation,
      humanTyping: payload.humanTyping,
    }),
    'utf8',
  ).toString('base64');

  const workArea = screen.getPrimaryDisplay().workAreaSize;
  const winW = Math.min(Math.max(payload.screenWidth || 1280, 720), workArea.width - 20);
  const winH = Math.min(Math.max((payload.screenHeight || 800) + TOOLBAR_HEIGHT, 600), workArea.height - 20);

  const profileWin = new BrowserWindow({
    width: winW,
    height: winH,
    minWidth: 640,
    minHeight: 460,
    center: true,
    title: `${payload.name} (${payload.id}) — NexaBrowser`,
    backgroundColor: '#0b1120',
    webPreferences: {
      preload: resolvePreloadScript('profile-chrome-preload'),
      contextIsolation: true,
      nodeIntegration: false,
      sandbox: true,
      backgroundThrottling: false,
      additionalArguments: [`--nexa-chrome-id=${payload.id}`],
    },
  });

  // Hide legacy OS menu bar so users get a full modern browser toolbar inside the window
  profileWin.setMenu?.(null);

  // Lock the top chrome shell strictly to its data: UI
  profileWin.webContents.setWindowOpenHandler(() => ({ action: 'deny' }));
  profileWin.webContents.on('will-navigate', (event, targetUrl) => {
    if (!targetUrl.startsWith('data:text/html')) {
      event.preventDefault();
    }
  });

  const rawStartUrl = String(payload.startUrl || '').trim();
  const hasCustomStartUrl =
    Boolean(rawStartUrl) &&
    isSafeHttpUrl(rawStartUrl) &&
    rawStartUrl.replace(/\/+$/, '') !== 'https://example.com' &&
    !(payload.strictLeakGuard !== false && isLocalPrivateHost(new URL(rawStartUrl).hostname));
  const safeStartUrl = hasCustomStartUrl ? rawStartUrl : 'nexa://home';

  const controller: ProfileBrowserController = {
    profileId: payload.id,
    payload,
    partition,
    profileSession,
    encodedProfile,
    safeStartUrl,
    hasCustomStartUrl,
    win: profileWin,
    tabs: [],
    activeTabId: '',
    attachedView: null,
  };

  activeProfileControllers.set(payload.id, controller);

  const syncBounds = () => syncActiveViewBounds(controller);
  profileWin.on('resize', syncBounds);
  profileWin.on('maximize', syncBounds);
  profileWin.on('unmaximize', syncBounds);
  profileWin.on('enter-full-screen', syncBounds);
  profileWin.on('leave-full-screen', syncBounds);

  profileWin.on('closed', () => {
    activeProfileControllers.delete(payload.id);
    for (const tab of controller.tabs) {
      try {
        tab.view.webContents.close?.();
      } catch {
        // Ignore teardown errors
      }
    }
    controller.tabs = [];
    controller.attachedView = null;
    closeSocksBridge(partition);
  });

  await profileWin.loadURL(buildBrowserChromeDataUrl(payload)).catch(() => {});
  if (!profileWin.isDestroyed()) {
    createProfileTab(controller, safeStartUrl, true);
  }
  return { ok: true, reused: false, partition };
}

async function dispatchHumanTyping(
  controller: ProfileBrowserController,
  text: string,
  options?: HumanTypingOptions,
) {
  const activeTab = getActiveTab(controller);
  const wc = activeTab?.view.webContents;
  if (!wc || wc.isDestroyed?.()) return 0;

  const minDelay = Math.max(25, options?.minDelayMs ?? 65);
  const maxDelay = Math.max(minDelay + 15, options?.maxDelayMs ?? 155);
  const punctuationPause = Math.max(0, options?.punctuationPauseMs ?? 210);
  const typoRate = Math.min(0.1, Math.max(0, options?.typoCorrectionRate ?? 0.02));
  const adjacentChars = 'asdfghjklqwertyuiopzxcvbnm';

  controller.win.focus();
  let typed = 0;

  for (const ch of text) {
    if (controller.win.isDestroyed() || wc.isDestroyed?.()) break;

    if (/[a-z]/i.test(ch) && Math.random() < typoRate) {
      const wrong = adjacentChars[Math.floor(Math.random() * adjacentChars.length)];
      wc.sendInputEvent({ type: 'keyDown', keyCode: wrong });
      wc.sendInputEvent({ type: 'char', keyCode: wrong });
      wc.sendInputEvent({ type: 'keyUp', keyCode: wrong });
      await sleep(randomBetween(minDelay + 40, maxDelay + 75));
      wc.sendInputEvent({ type: 'keyDown', keyCode: 'Backspace' });
      wc.sendInputEvent({ type: 'keyUp', keyCode: 'Backspace' });
      await sleep(randomBetween(minDelay, maxDelay));
    }

    if (ch === '\n') {
      wc.sendInputEvent({ type: 'keyDown', keyCode: 'Return' });
      wc.sendInputEvent({ type: 'keyUp', keyCode: 'Return' });
    } else {
      wc.sendInputEvent({ type: 'keyDown', keyCode: ch });
      wc.sendInputEvent({ type: 'char', keyCode: ch });
      wc.sendInputEvent({ type: 'keyUp', keyCode: ch });
    }

    typed += 1;
    const isBoundary = ch === ' ' || ch === '.' || ch === ',' || ch === '@' || ch === '\n';
    await sleep(randomBetween(minDelay, maxDelay) + (isBoundary ? punctuationPause : 0));
  }

  return typed;
}

if (process.platform === 'win32') {
  app.setAppUserModelId('com.nexabrowser.desktop');
}

const singleInstanceLock = app.requestSingleInstanceLock();
if (!singleInstanceLock) {
  app.quit();
} else {
  app.on('second-instance', () => {
    if (controlWindow && !controlWindow.isDestroyed()) {
      if (controlWindow.isMinimized()) controlWindow.restore();
      controlWindow.show();
      controlWindow.focus();
    }
  });

  app.whenReady().then(async () => {
    ipcMain.on('nexa:chrome-ready', (_event, rawProfileId) => {
      const controller = activeProfileControllers.get(String(rawProfileId || ''));
      if (controller) {
        syncActiveViewBounds(controller);
        pushChromeState(controller);
      }
    });

    ipcMain.on('nexa:chrome-action', (_event, rawAction) => {
      const action = (rawAction || {}) as {
        profileId?: string;
        type?: string;
        input?: string;
        tabId?: string;
      };
      const controller = activeProfileControllers.get(String(action.profileId || ''));
      if (!controller || controller.win.isDestroyed()) return;
      const activeTab = getActiveTab(controller);

      switch (action.type) {
        case 'go': {
          if (!activeTab) return;
          const resolved = resolveOmniboxTarget(
            String(action.input || ''),
            controller.payload.strictLeakGuard,
          );
          if (!resolved) return;
          if (resolved.kind === 'check') {
            void runLiveProfileCheck(controller, activeTab);
          } else if (resolved.kind === 'home') {
            openStartPageInTab(controller, activeTab);
          } else if (resolved.kind === 'blocked') {
            const errPage = buildErrorDataUrl(
              controller.payload,
              String(action.input || ''),
              -3,
              resolved.reason,
            );
            void activeTab.view.webContents.loadURL(errPage).catch(() => {});
          } else {
            navigateTabToUrl(controller, activeTab, resolved.url);
          }
          break;
        }
        case 'back':
          if (activeTab?.view.webContents.canGoBack?.()) {
            activeTab.view.webContents.goBack?.();
          }
          break;
        case 'forward':
          if (activeTab?.view.webContents.canGoForward?.()) {
            activeTab.view.webContents.goForward?.();
          }
          break;
        case 'reload':
          if (!activeTab) return;
          if (activeTab.isInternalCheck) {
            void runLiveProfileCheck(controller, activeTab);
          } else if (activeTab.isStartPage) {
            openStartPageInTab(controller, activeTab);
          } else {
            activeTab.view.webContents.reload?.();
          }
          break;
        case 'stop':
          activeTab?.view.webContents.stop?.();
          break;
        case 'home':
          if (!activeTab) return;
          if (controller.hasCustomStartUrl && isSafeHttpUrl(controller.safeStartUrl)) {
            navigateTabToUrl(controller, activeTab, controller.safeStartUrl);
          } else {
            openStartPageInTab(controller, activeTab);
          }
          break;
        case 'check':
          if (activeTab) {
            void runLiveProfileCheck(controller, activeTab);
          }
          break;
        case 'newTab':
          createProfileTab(controller, 'nexa://home', true);
          break;
        case 'switchTab':
          if (action.tabId) {
            activateProfileTab(controller, String(action.tabId));
          }
          break;
        case 'closeTab':
          if (action.tabId) {
            closeProfileTab(controller, String(action.tabId));
          }
          break;
        case 'devtools':
          activeTab?.view.webContents.openDevTools?.({ mode: 'detach' });
          break;
      }
    });

    ipcMain.handle('nexa:launch-profile', async (event, payload) => {
      const typedPayload = payload as DesktopProfilePayload;
      if (
        typedPayload?.id &&
        typedPayload.proxy &&
        typedPayload.proxy.mode !== 'direct' &&
        !typedPayload.proxy.password
      ) {
        const creds = await fetchProfileProxyCredentials(typedPayload.id, event?.sender);
        if (creds) {
          typedPayload.proxy.username = creds.username || typedPayload.proxy.username;
          typedPayload.proxy.password = creds.password || '';
        }
      }
      return launchIsolatedChromiumProfile(typedPayload);
    });

    ipcMain.handle('nexa:stop-profile', async (_event, profileId) => {
      const controller = activeProfileControllers.get(String(profileId));
      if (controller && !controller.win.isDestroyed()) {
        controller.win.close();
      }
      activeProfileControllers.delete(String(profileId));
      return { ok: true };
    });

    ipcMain.handle('nexa:wipe-profile', async (_event, rawArg) => {
      const arg = (rawArg || {}) as { partitionKey?: string; profileId?: string };
      const profileId = String(arg.profileId || '').trim();
      const rawPartition = String(arg.partitionKey || '').trim();

      if (profileId) {
        const controller = activeProfileControllers.get(profileId);
        if (controller && !controller.win.isDestroyed()) {
          controller.win.close();
        }
        activeProfileControllers.delete(profileId);
      }

      const safePartition = /^[a-zA-Z0-9:_-]{2,80}$/.test(rawPartition)
        ? rawPartition
        : profileId && /^[a-zA-Z0-9_-]{2,60}$/.test(profileId)
          ? `persist:${profileId.toLowerCase()}`
          : '';

      if (safePartition) {
        partitionPolicies.delete(safePartition);
        configuredPartitions.delete(safePartition);
        try {
          const targetSession = session.fromPartition(safePartition, { cache: true });
          await Promise.allSettled([
            targetSession.clearStorageData ? targetSession.clearStorageData() : Promise.resolve(),
            targetSession.clearCache(),
            targetSession.clearAuthCache ? targetSession.clearAuthCache() : Promise.resolve(),
            targetSession.clearHostResolverCache ? targetSession.clearHostResolverCache() : Promise.resolve(),
          ]);
        } catch {
          // Ignore session clear errors if partition was never opened
        }

        const folderName = safePartition.replace(/^persist:/i, '').replace(/[^a-zA-Z0-9_-]/g, '');
        if (folderName) {
          const partitionsBaseDir = path.resolve(app.getPath('userData'), 'Partitions');
          const targetDir = path.resolve(partitionsBaseDir, folderName);
          if (targetDir.startsWith(partitionsBaseDir + path.sep) && fs.existsSync(targetDir)) {
            try {
              fs.rmSync(targetDir, { recursive: true, force: true });
            } catch {
              // Directory may briefly be locked on Windows right after window close; storage already cleared above
            }
          }
        }
      }

      return { ok: true };
    });

    ipcMain.handle('nexa:active-partitions', () => {
      return Array.from(activeProfileControllers.keys());
    });

    ipcMain.handle('nexa:human-type', async (_event, rawArg) => {
      const arg = (rawArg || {}) as {
        profileId?: string;
        text?: string;
        options?: HumanTypingOptions;
      };
      const controller = activeProfileControllers.get(String(arg.profileId || ''));
      if (!controller || controller.win.isDestroyed()) {
        return { ok: false, error: 'Profile Chromium window is not currently running.' };
      }
      const typedChars = await dispatchHumanTyping(controller, String(arg.text || ''), arg.options);
      return { ok: true, typedChars };
    });

    try {
      const serverUrl = await ensureEmbeddedServer();
      createControlWindow(serverUrl);
    } catch (err) {
      const message = err instanceof Error ? err.stack || err.message : String(err);
      dialog.showErrorBox('NexaBrowser Failed to Start', message);
      app.quit();
    }

    app.on('activate', () => {
      if (!controlWindow || controlWindow.isDestroyed()) {
        createControlWindow(activeServerUrl);
      }
    });
  });
}

app.on('will-quit', () => {
  for (const controller of activeProfileControllers.values()) {
    closeSocksBridge(controller.partition);
  }
  activeProfileControllers.clear();
  if (embeddedServerProcess && !embeddedServerProcess.killed) {
    embeddedServerProcess.kill();
    embeddedServerProcess = null;
  }
});

app.on('window-all-closed', () => {
  if (process.platform !== 'darwin') {
    app.quit();
  }
});
