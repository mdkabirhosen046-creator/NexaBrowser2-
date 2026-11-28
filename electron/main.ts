import fs from 'fs';
import http from 'http';
import net from 'net';
import path from 'path';
import { spawn, type ChildProcess } from 'child_process';
import { pathToFileURL } from 'url';
import { app, BrowserWindow, dialog, ipcMain, screen, session } from 'electron';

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

  // Configure isolated proxy rules for this profile's session only
  if (payload.proxy.mode !== 'direct' && payload.proxy.host && payload.proxy.port) {
    const scheme = payload.proxy.mode === 'socks5' ? 'socks5' : payload.proxy.mode === 'https' ? 'https' : 'http';
    await profileSession.setProxy({
      proxyRules: `${scheme}://${payload.proxy.host}:${payload.proxy.port}`,
      proxyBypassRules: '<local>',
    });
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

  const profileWin = new BrowserWindow({
    width: Math.min(Math.max(payload.screenWidth || 1280, 400), 1920),
    height: Math.min(Math.max(payload.screenHeight || 800, 500), 1200),
    title: `${payload.name} (${payload.id}) — NexaBrowser`,
    backgroundColor: '#ffffff',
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

  // Scoped proxy-only credential authentication handler
  profileWin.webContents.on('login', (event, _details, authInfo, callback) => {
    if (authInfo.isProxy && payload.proxy.username) {
      event.preventDefault();
      callback(payload.proxy.username, payload.proxy.password || '');
    }
  });

  profileWin.on('closed', () => {
    activeProfileWindows.delete(payload.id);
  });

  const safeStartUrl =
    payload.startUrl && isSafeHttpUrl(payload.startUrl)
      ? payload.startUrl
      : 'https://example.com';
  activeProfileWindows.set(payload.id, profileWin);
  profileSession.preconnect?.({ url: safeStartUrl, numSockets: 2 });
  void profileWin.loadURL(safeStartUrl).catch(() => {});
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
    ipcMain.handle('nexa:launch-profile', async (_event, payload) => {
      return launchIsolatedChromiumProfile(payload as DesktopProfilePayload);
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
