import fs from 'fs';
import http from 'http';
import net from 'net';
import path from 'path';
import { spawn, type ChildProcess } from 'child_process';
import { pathToFileURL } from 'url';
import { app, BrowserWindow, dialog, ipcMain, Menu, screen, session } from 'electron';

const currentDir = __dirname;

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

const activeProfileWindows = new Map<string, BrowserWindow>();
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

function buildConnectingDataUrl(payload: DesktopProfilePayload, targetUrl: string): string {
  const proxyLabel =
    payload.proxy.mode !== 'direct' && payload.proxy.host && payload.proxy.port
      ? `${payload.proxy.mode.toUpperCase()} ${payload.proxy.host}:${payload.proxy.port}`
      : 'Direct Connection';
  const html = `<!doctype html>
<html><head><meta charset="utf-8"><title>Connecting — ${escapeHtml(payload.name)}</title>
<style>
  body{margin:0;min-height:100vh;display:flex;align-items:center;justify-content:center;background:#0b1120;color:#e2e8f0;font-family:system-ui,-apple-system,Segoe UI,sans-serif}
  .card{max-width:460px;width:90%;padding:28px;border-radius:16px;background:#111827;border:1px solid #1e293b;box-shadow:0 20px 50px rgba(0,0,0,.45)}
  .row{display:flex;align-items:center;gap:12px;margin-bottom:12px}
  .spin{width:18px;height:18px;border:2.5px solid #334155;border-top-color:#3b82f6;border-radius:50%;animation:s .8s linear infinite}
  @keyframes s{to{transform:rotate(360deg)}}
  h1{font-size:15px;margin:0;font-weight:600;color:#f8fafc}
  p{font-size:12.5px;margin:6px 0;color:#94a3b8;word-break:break-all}
  .badge{display:inline-block;margin-top:8px;padding:4px 10px;border-radius:6px;background:#1e293b;color:#93c5fd;font-family:monospace;font-size:11.5px}
</style></head>
<body><div class="card">
  <div class="row"><div class="spin"></div><h1>Opening ${escapeHtml(payload.name)} (${escapeHtml(payload.id)})</h1></div>
  <p>Loading ${escapeHtml(targetUrl)}</p>
  <div class="badge">${escapeHtml(proxyLabel)}</div>
</div></body></html>`;
  return `data:text/html;charset=utf-8,${encodeURIComponent(html)}`;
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

async function launchIsolatedChromiumProfile(payload: DesktopProfilePayload) {
  const existing = activeProfileWindows.get(payload.id);
  if (existing && !existing.isDestroyed()) {
    existing.focus();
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
  const winW = Math.min(Math.max(payload.screenWidth || 1280, 480), workArea.width - 20);
  const winH = Math.min(Math.max(payload.screenHeight || 800, 520), workArea.height - 20);

  const profileWin = new BrowserWindow({
    width: winW,
    height: winH,
    center: true,
    title: `${payload.name} (${payload.id}) — NexaBrowser`,
    backgroundColor: '#0b1120',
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

  if (payload.userAgent) {
    profileWin.webContents.setUserAgent(payload.userAgent);
  }

  // Documented Electron WebRTC IP handling policy
  if (payload.webrtcMode === 'disabled' || payload.webrtcMode === 'disable_udp') {
    profileWin.webContents.setWebRTCIPHandlingPolicy('disable_non_proxied_udp');
  } else if (payload.webrtcMode === 'forward') {
    profileWin.webContents.setWebRTCIPHandlingPolicy('default_public_interface_only');
  } else {
    profileWin.webContents.setWebRTCIPHandlingPolicy('default');
  }

  // Restrict popups and navigation schemes inside isolated profile windows
  profileWin.webContents.setWindowOpenHandler(({ url }) => {
    if (!isSafeHttpUrl(url)) return { action: 'deny' };
    if (payload.strictLeakGuard !== false && isLocalPrivateHost(new URL(url).hostname)) {
      return { action: 'deny' };
    }
    return { action: 'allow' };
  });
  profileWin.webContents.on('will-navigate', (event, targetUrl) => {
    if (!isSafeHttpUrl(targetUrl)) {
      event.preventDefault();
      return;
    }
    if (payload.strictLeakGuard !== false && isLocalPrivateHost(new URL(targetUrl).hostname)) {
      event.preventDefault();
    }
  });

  // Scoped proxy-only credential authentication handler (capped at 2 retries per URL/host)
  const proxyAuthAttempts = new Map<string, number>();
  profileWin.webContents.on('login', (event, details, authInfo, callback) => {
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

  const safeStartUrl =
    payload.startUrl && isSafeHttpUrl(payload.startUrl)
      ? payload.startUrl
      : 'https://example.com';

  profileWin.webContents.on(
    'did-fail-load',
    (_event, errorCode, errorDescription, validatedURL, isMainFrame) => {
      if (!isMainFrame || errorCode === -3) return;
      if (validatedURL && validatedURL.startsWith('data:')) return;
      if (profileWin.isDestroyed()) return;
      const errPage = buildErrorDataUrl(
        payload,
        validatedURL || safeStartUrl,
        errorCode,
        errorDescription,
      );
      void profileWin.loadURL(errPage).catch(() => {});
    },
  );

  const navMenu = Menu.buildFromTemplate([
    {
      label: 'Navigate',
      submenu: [
        {
          label: 'Back',
          accelerator: 'Alt+Left',
          click: () => {
            if (profileWin.webContents.canGoBack?.()) profileWin.webContents.goBack?.();
          },
        },
        {
          label: 'Forward',
          accelerator: 'Alt+Right',
          click: () => {
            if (profileWin.webContents.canGoForward?.()) profileWin.webContents.goForward?.();
          },
        },
        {
          label: 'Reload',
          accelerator: 'CmdOrCtrl+R',
          click: () => profileWin.webContents.reload?.(),
        },
        { type: 'separator' },
        {
          label: 'Open Start URL',
          click: () => void profileWin.loadURL(safeStartUrl).catch(() => {}),
        },
        {
          label: 'Check Proxy IP (ipinfo.io)',
          click: () => void profileWin.loadURL('https://ipinfo.io/json').catch(() => {}),
        },
        {
          label: 'Open Example.com',
          click: () => void profileWin.loadURL('https://example.com').catch(() => {}),
        },
        { type: 'separator' },
        {
          label: 'Developer Tools',
          accelerator: 'F12',
          click: () => profileWin.webContents.openDevTools?.({ mode: 'detach' }),
        },
      ],
    },
  ]);
  profileWin.setMenu?.(navMenu);

  profileWin.on('closed', () => {
    activeProfileWindows.delete(payload.id);
    closeSocksBridge(partition);
  });

  activeProfileWindows.set(payload.id, profileWin);
  await profileWin.loadURL(buildConnectingDataUrl(payload, safeStartUrl)).catch(() => {});
  if (!profileWin.isDestroyed()) {
    profileSession.preconnect?.({ url: safeStartUrl, numSockets: 2 });
    void profileWin.loadURL(safeStartUrl).catch(() => {});
  }
  return { ok: true, reused: false, partition };
}

async function dispatchHumanTyping(
  win: BrowserWindow,
  text: string,
  options?: HumanTypingOptions,
) {
  const minDelay = Math.max(25, options?.minDelayMs ?? 65);
  const maxDelay = Math.max(minDelay + 15, options?.maxDelayMs ?? 155);
  const punctuationPause = Math.max(0, options?.punctuationPauseMs ?? 210);
  const typoRate = Math.min(0.1, Math.max(0, options?.typoCorrectionRate ?? 0.02));
  const adjacentChars = 'asdfghjklqwertyuiopzxcvbnm';

  win.focus();
  let typed = 0;

  for (const ch of text) {
    if (win.isDestroyed()) break;

    if (/[a-z]/i.test(ch) && Math.random() < typoRate) {
      const wrong = adjacentChars[Math.floor(Math.random() * adjacentChars.length)];
      win.webContents.sendInputEvent({ type: 'keyDown', keyCode: wrong });
      win.webContents.sendInputEvent({ type: 'char', keyCode: wrong });
      win.webContents.sendInputEvent({ type: 'keyUp', keyCode: wrong });
      await sleep(randomBetween(minDelay + 40, maxDelay + 75));
      win.webContents.sendInputEvent({ type: 'keyDown', keyCode: 'Backspace' });
      win.webContents.sendInputEvent({ type: 'keyUp', keyCode: 'Backspace' });
      await sleep(randomBetween(minDelay, maxDelay));
    }

    if (ch === '\n') {
      win.webContents.sendInputEvent({ type: 'keyDown', keyCode: 'Return' });
      win.webContents.sendInputEvent({ type: 'keyUp', keyCode: 'Return' });
    } else {
      win.webContents.sendInputEvent({ type: 'keyDown', keyCode: ch });
      win.webContents.sendInputEvent({ type: 'char', keyCode: ch });
      win.webContents.sendInputEvent({ type: 'keyUp', keyCode: ch });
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
      const win = activeProfileWindows.get(String(profileId));
      if (win && !win.isDestroyed()) {
        win.close();
      }
      activeProfileWindows.delete(String(profileId));
      return { ok: true };
    });

    ipcMain.handle('nexa:wipe-profile', async (_event, rawArg) => {
      const arg = (rawArg || {}) as { partitionKey?: string; profileId?: string };
      const profileId = String(arg.profileId || '').trim();
      const rawPartition = String(arg.partitionKey || '').trim();

      if (profileId) {
        const win = activeProfileWindows.get(profileId);
        if (win && !win.isDestroyed()) {
          win.close();
        }
        activeProfileWindows.delete(profileId);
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
      return Array.from(activeProfileWindows.keys());
    });

    ipcMain.handle('nexa:human-type', async (_event, rawArg) => {
      const arg = (rawArg || {}) as {
        profileId?: string;
        text?: string;
        options?: HumanTypingOptions;
      };
      const win = activeProfileWindows.get(String(arg.profileId || ''));
      if (!win || win.isDestroyed()) {
        return { ok: false, error: 'Profile Chromium window is not currently running.' };
      }
      const typedChars = await dispatchHumanTyping(win, String(arg.text || ''), arg.options);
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
