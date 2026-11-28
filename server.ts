import express from 'express';
import http from 'http';
import https from 'https';
import net from 'net';
import tls from 'tls';
import dns from 'dns';
import fs from 'fs';
import path from 'path';
import crypto from 'crypto';
import zlib from 'zlib';
import { fileURLToPath } from 'url';
import dotenv from 'dotenv';
import {
  bumpSessionEpoch,
  db,
  encryptVaultSecret,
  getFullState,
  getOrCreateSessionSecret,
  getProfileByIdWithSecret,
  getSessionMinIat,
  getSettings,
  hashPassword,
  initDatabase,
  recordActivity,
  seedInitialData,
  updateSetting,
  verifyPassword,
} from './db/database.ts';
import type {
  AuthStatus,
  BrowserProfile,
  IpFraudCheckResult,
  ProxyConfig,
  SavedProxy,
} from './src/types/profile.ts';

dotenv.config();

const __filename = fileURLToPath(import.meta.url);
const __dirname = path.dirname(__filename);
const PORT = Number(process.env.PORT || 3000);
let SESSION_SECRET = process.env.SESSION_SECRET || '';
const SESSION_COOKIE_NAME = 'nexa_session';
const SESSION_TTL_MS = 1000 * 60 * 60 * 24 * 7;

function signToken(email: string): string {
  const now = Date.now();
  const payload = Buffer.from(
    JSON.stringify({ email, iat: now, exp: now + SESSION_TTL_MS }),
    'utf8',
  ).toString('base64url');
  const sig = crypto.createHmac('sha256', SESSION_SECRET).update(payload).digest('base64url');
  return `${payload}.${sig}`;
}

function verifyToken(token: string): { email: string } | null {
  const parts = token.split('.');
  if (parts.length !== 2) return null;
  const [payload, sig] = parts;
  const expectedSig = crypto
    .createHmac('sha256', SESSION_SECRET)
    .update(payload)
    .digest('base64url');
  const a = Buffer.from(sig);
  const b = Buffer.from(expectedSig);
  if (a.length !== b.length || !crypto.timingSafeEqual(a, b)) return null;
  try {
    const data = JSON.parse(Buffer.from(payload, 'base64url').toString('utf8')) as {
      email?: string;
      iat?: number;
      exp?: number;
    };
    if (!data.email || !data.exp || Date.now() > data.exp) return null;
    const minIat = getSessionMinIat();
    if (typeof data.iat === 'number' && data.iat < minIat) return null;
    return { email: data.email };
  } catch {
    return null;
  }
}

function getAuthState(token?: string): AuthStatus {
  const envPasscode = (process.env.ADMIN_PASSCODE || '').trim();
  const user = db.prepare('SELECT email FROM users LIMIT 1').get() as { email?: string } | undefined;
  const verified = token ? verifyToken(token) : null;
  const setupRequired = !envPasscode && !user;

  return {
    setupRequired,
    envPasscodeActive: Boolean(envPasscode),
    authenticated: Boolean(verified),
    accountEmail: verified?.email || user?.email || 'admin@nexabrowser.local',
  };
}

function parseCookies(header?: string): Record<string, string> {
  const out: Record<string, string> = {};
  if (!header) return out;
  for (const part of header.split(';')) {
    const idx = part.indexOf('=');
    if (idx === -1) continue;
    const key = part.slice(0, idx).trim();
    const val = part.slice(idx + 1).trim();
    if (key) {
      try {
        out[key] = decodeURIComponent(val);
      } catch {
        out[key] = val;
      }
    }
  }
  return out;
}

function extractSessionToken(req: express.Request): string | undefined {
  const authHeader = req.headers.authorization;
  if (authHeader && authHeader.startsWith('Bearer ')) {
    const bearer = authHeader.slice(7).trim();
    if (bearer) return bearer;
  }
  const cookies = parseCookies(req.headers.cookie);
  return cookies[SESSION_COOKIE_NAME] || undefined;
}

function isHttpsRequest(req: express.Request): boolean {
  const forwarded = String(req.headers['x-forwarded-proto'] || '').split(',')[0].trim().toLowerCase();
  return req.secure || forwarded === 'https';
}

function setSessionCookie(res: express.Response, req: express.Request, token: string): void {
  const maxAgeSec = Math.floor(SESSION_TTL_MS / 1000);
  const isHttps = isHttpsRequest(req);
  const parts = [
    `${SESSION_COOKIE_NAME}=${encodeURIComponent(token)}`,
    'Path=/',
    'HttpOnly',
    `Max-Age=${maxAgeSec}`,
  ];
  if (isHttps) {
    parts.push('SameSite=None', 'Secure', 'Partitioned');
  } else {
    parts.push('SameSite=Lax');
  }
  res.setHeader('Set-Cookie', parts.join('; '));
}

function clearSessionCookie(res: express.Response, req: express.Request): void {
  const isHttps = isHttpsRequest(req);
  const parts = [
    `${SESSION_COOKIE_NAME}=`,
    'Path=/',
    'HttpOnly',
    'Max-Age=0',
  ];
  if (isHttps) {
    parts.push('SameSite=None', 'Secure', 'Partitioned');
  } else {
    parts.push('SameSite=Lax');
  }
  res.setHeader('Set-Cookie', parts.join('; '));
}

interface AuthenticatedRequest extends express.Request {
  authEmail?: string;
}

function hasValidCsrfBoundary(req: express.Request): boolean {
  if (req.headers.authorization?.startsWith('Bearer ')) return true;
  if (req.headers['x-requested-with'] === 'NexaBrowser') return true;
  const origin = req.headers.origin;
  const host = String(req.headers['x-forwarded-host'] || req.headers.host || '').toLowerCase();
  if (origin && host) {
    try {
      return new URL(origin).host.toLowerCase() === host;
    } catch {
      return false;
    }
  }
  return false;
}

function requireAuth(
  req: express.Request,
  res: express.Response,
  next: express.NextFunction,
): void {
  const isMutation = ['POST', 'PUT', 'PATCH', 'DELETE'].includes(req.method.toUpperCase());
  if (isMutation && !hasValidCsrfBoundary(req)) {
    res.status(403).json({ error: 'Cross-site request validation failed.' });
    return;
  }
  const token = extractSessionToken(req);
  const verified = token ? verifyToken(token) : null;
  if (!verified) {
    res.status(401).json({ error: 'Authentication required.' });
    return;
  }
  (req as AuthenticatedRequest).authEmail = verified.email;
  next();
}

const authAttempts = new Map<string, { count: number; resetAt: number }>();
const AUTH_WINDOW_MS = 5 * 60 * 1000;
const AUTH_MAX_FAILS = 8;

function getClientIp(req: express.Request): string {
  const forwarded = String(req.headers['x-forwarded-for'] || '').split(',')[0].trim();
  return forwarded || req.ip || 'unknown';
}

function isAuthRateLimited(req: express.Request): boolean {
  const ip = getClientIp(req);
  const now = Date.now();
  const entry = authAttempts.get(ip);
  if (!entry || now > entry.resetAt) return false;
  return entry.count >= AUTH_MAX_FAILS;
}

function recordAuthFailure(req: express.Request): void {
  const ip = getClientIp(req);
  const now = Date.now();
  const entry = authAttempts.get(ip);
  if (!entry || now > entry.resetAt) {
    authAttempts.set(ip, { count: 1, resetAt: now + AUTH_WINDOW_MS });
  } else {
    entry.count += 1;
  }
}

function clearAuthFailures(req: express.Request): void {
  authAttempts.delete(getClientIp(req));
}

function isPrivateOrDisallowedIp(ip: string): boolean {
  const clean = ip.replace(/^::ffff:/i, '');
  if (net.isIPv4(clean)) {
    const parts = clean.split('.').map(Number);
    if (parts.length !== 4 || parts.some((n) => Number.isNaN(n) || n < 0 || n > 255)) return true;
    const [a, b] = parts;
    if (a === 0 || a === 10 || a === 127) return true;
    if (a === 169 && b === 254) return true;
    if (a === 172 && b >= 16 && b <= 31) return true;
    if (a === 192 && b === 168) return true;
    if (a === 100 && b >= 64 && b <= 127) return true;
    if (a >= 224) return true;
    return false;
  }
  if (net.isIPv6(clean)) {
    const lower = clean.toLowerCase();
    if (lower === '::' || lower === '::1') return true;
    if (lower.startsWith('fc') || lower.startsWith('fd')) return true;
    if (lower.startsWith('fe8') || lower.startsWith('fe9') || lower.startsWith('fea') || lower.startsWith('feb')) {
      return true;
    }
    return false;
  }
  return true;
}

const PUBLIC_DNS_CACHE_TTL_MS = 60_000;
const publicDnsCache = new Map<string, { ip: string; family: 4 | 6; expiresAt: number }>();

async function resolveAndValidatePublicHost(rawHost: string): Promise<{ ip: string; family: 4 | 6 }> {
  const host = rawHost.trim().replace(/^\[|\]$/g, '');
  if (!host || host.length > 253) throw new Error('Invalid hostname or IP address.');
  const lower = host.toLowerCase();
  if (lower === 'localhost' || lower.endsWith('.local') || lower.endsWith('.internal')) {
    throw new Error('Private or internal hostnames are not permitted.');
  }
  if (net.isIP(host)) {
    if (isPrivateOrDisallowedIp(host)) {
      throw new Error('Private, loopback, or metadata IP addresses are blocked.');
    }
    return { ip: host, family: net.isIPv6(host) ? 6 : 4 };
  }
  const cached = publicDnsCache.get(lower);
  if (cached && Date.now() < cached.expiresAt && !isPrivateOrDisallowedIp(cached.ip)) {
    return { ip: cached.ip, family: cached.family };
  }
  const records = await dns.promises.lookup(host, { all: true });
  if (!records || records.length === 0) throw new Error('Could not resolve hostname.');
  for (const rec of records) {
    if (isPrivateOrDisallowedIp(rec.address)) {
      throw new Error('Target resolves to a private or restricted IP address.');
    }
  }
  const ipv4 = records.find((r) => r.family === 4) || records[0];
  const resolved = { ip: ipv4.address, family: (ipv4.family === 6 ? 6 : 4) as 4 | 6 };
  if (publicDnsCache.size >= 500) {
    publicDnsCache.clear();
  }
  publicDnsCache.set(lower, { ...resolved, expiresAt: Date.now() + PUBLIC_DNS_CACHE_TTL_MS });
  return resolved;
}

function prewarmProfileHosts(profile: BrowserProfile): void {
  if (profile.proxy?.host && profile.proxy.mode !== 'direct') {
    void resolveAndValidatePublicHost(profile.proxy.host).catch(() => {});
  }
  const bookmarks = Array.isArray(profile.bookmarks) ? profile.bookmarks.slice(0, 3) : [];
  for (const bm of bookmarks) {
    if (!bm?.url) continue;
    try {
      const parsed = new URL(bm.url);
      if (parsed.protocol === 'http:' || parsed.protocol === 'https:') {
        void resolveAndValidatePublicHost(parsed.hostname).catch(() => {});
      }
    } catch {
      // Ignore invalid bookmark URLs
    }
  }
}

function testTcpConnect(
  ip: string,
  port: number,
  timeoutMs = 3500,
): Promise<{ ok: boolean; latencyMs: number | null; error?: string }> {
  return new Promise((resolve) => {
    const start = Date.now();
    const socket = new net.Socket();
    let settled = false;
    const finish = (ok: boolean, error?: string) => {
      if (settled) return;
      settled = true;
      socket.destroy();
      resolve({ ok, latencyMs: ok ? Date.now() - start : null, error });
    };
    socket.setTimeout(timeoutMs);
    socket.once('connect', () => finish(true));
    socket.once('timeout', () => finish(false, 'Connection timed out'));
    socket.once('error', (err) => finish(false, err.message));
    socket.connect(port, ip);
  });
}

function testHttpProxyTunnel(
  ip: string,
  port: number,
  username: string,
  password: string,
  timeoutMs = 4000,
): Promise<{ tunnelOk: boolean; statusLine: string }> {
  return new Promise((resolve) => {
    const socket = new net.Socket();
    let settled = false;
    const finish = (tunnelOk: boolean, statusLine: string) => {
      if (settled) return;
      settled = true;
      socket.destroy();
      resolve({ tunnelOk, statusLine });
    };
    socket.setTimeout(timeoutMs);
    socket.once('timeout', () => finish(false, 'Proxy handshake timed out'));
    socket.once('error', (err) => finish(false, err.message));
    socket.connect(port, ip, () => {
      const headers = ['CONNECT example.com:443 HTTP/1.1', 'Host: example.com:443'];
      if (username) {
        const token = Buffer.from(`${username}:${password}`).toString('base64');
        headers.push(`Proxy-Authorization: Basic ${token}`);
      }
      headers.push('', '');
      socket.write(headers.join('\r\n'));
    });
    socket.once('data', (chunk) => {
      const firstLine = chunk.toString('utf8').split('\r\n')[0] || '';
      finish(/^HTTP\/1\.[01]\s+200/i.test(firstLine), firstLine);
    });
  });
}

type GeoLookupData = {
  country: string;
  countryCode: string;
  region: string;
  city: string;
  isp: string;
  asn: string;
  latitude: number | null;
  longitude: number | null;
  timezone: string;
};

const geoCache = new Map<string, { expiresAt: number; data: GeoLookupData }>();

async function lookupGeoIp(ip: string): Promise<GeoLookupData> {
  const cached = geoCache.get(ip);
  if (cached && cached.expiresAt > Date.now()) {
    return cached.data;
  }
  try {
    const controller = new AbortController();
    const timer = setTimeout(() => controller.abort(), 3500);
    const res = await fetch(`https://ipwho.is/${encodeURIComponent(ip)}`, {
      signal: controller.signal,
      headers: { Accept: 'application/json' },
    });
    clearTimeout(timer);
    if (res.ok) {
      const data = (await res.json()) as Record<string, unknown>;
      if (data.success === true) {
        const conn = (data.connection as Record<string, unknown> | undefined) || {};
        const tz = (data.timezone as Record<string, unknown> | undefined) || {};
        const resolved: GeoLookupData = {
          country: String(data.country || 'Unknown'),
          countryCode: String(data.country_code || 'US'),
          region: String(data.region || ''),
          city: String(data.city || ''),
          isp: String(conn.isp || conn.org || ''),
          asn: conn.asn ? `AS${conn.asn}` : '',
          latitude: typeof data.latitude === 'number' ? data.latitude : null,
          longitude: typeof data.longitude === 'number' ? data.longitude : null,
          timezone: String(tz.id || 'UTC'),
        };
        geoCache.set(ip, { expiresAt: Date.now() + 1000 * 60 * 15, data: resolved });
        return resolved;
      }
    }
  } catch {
    // Fallback below
  }
  return {
    country: 'Unknown',
    countryCode: 'US',
    region: '',
    city: '',
    isp: '',
    asn: '',
    latitude: null,
    longitude: null,
    timezone: 'UTC',
  };
}

function withTimeout<T>(promise: Promise<T>, ms: number, fallback: T): Promise<T> {
  return new Promise((resolve) => {
    const timer = setTimeout(() => resolve(fallback), ms);
    promise
      .then((val) => {
        clearTimeout(timer);
        resolve(val);
      })
      .catch(() => {
        clearTimeout(timer);
        resolve(fallback);
      });
  });
}

const DNSBL_ZONES: Array<{ provider: string; zone: string }> = [
  { provider: 'Spamhaus ZEN', zone: 'zen.spamhaus.org' },
  { provider: 'Barracuda BRBL', zone: 'b.barracudacentral.org' },
  { provider: 'SORBS DNSBL', zone: 'dnsbl.sorbs.net' },
  { provider: 'SpamCop BL', zone: 'bl.spamcop.net' },
];

const HOSTING_ISP_REGEX =
  /\b(hetzner|ovh|digitalocean|amazon|aws|ec2|google\s*cloud|microsoft\s*azure|azure|linode|akamai\s*connected|vultr|choopa|contabo|oracle\s*cloud|m247|datacamp|leaseweb|cloudflare|fastly|scaleway|quadranet|psychz|tzulo|hosting|datacenter|data\s*center|colocation|server|vps|virtual\s*private|cloud|vpn|proxy|tor\s*exit)\b/i;

const HOSTING_PTR_REGEX =
  /\b(vps|ec2|compute|cloud|static\.clients|your-server|hetzner|ovh|linode|vultr|digitalocean|amazonaws|googleusercontent|azure|hosting|colocation|server)\b/i;

async function checkIpFraudAndBlacklist(
  ip: string,
  geo: GeoLookupData,
): Promise<IpFraudCheckResult> {
  const isV4 = net.isIPv4(ip);
  const reversedOctets = isV4 ? ip.split('.').reverse().join('.') : '';

  const [dnsblHits, reversePtrs] = await Promise.all([
    isV4
      ? Promise.all(
          DNSBL_ZONES.map(async ({ provider, zone }) => {
            try {
              const query = `${reversedOctets}.${zone}`;
              const addrs = await withTimeout<string[] | null>(dns.promises.resolve4(query), 2200, null);
              if (!addrs || addrs.length === 0) {
                return { provider, listed: false, detail: 'Clean (not listed)' };
              }
              // 127.255.255.x codes from public resolvers indicate query limit/policy rather than IP listing
              const realListings = addrs.filter(
                (a) => /^127\.0\.0\.\d+$/.test(a) && !a.startsWith('127.255.'),
              );
              if (realListings.length > 0) {
                return {
                  provider,
                  listed: true,
                  detail: `Listed (${realListings.join(', ')})`,
                };
              }
              return {
                provider,
                listed: false,
                detail: 'Resolver policy code ignored (not listed)',
              };
            } catch {
              return { provider, listed: false, detail: 'Clean (not listed)' };
            }
          }),
        )
      : Promise.resolve(
          DNSBL_ZONES.map(({ provider }) => ({
            provider,
            listed: false,
            detail: 'IPv4 DNSBL skipped for IPv6',
          })),
        ),
    withTimeout<string[]>(dns.promises.reverse(ip), 2000, []),
  ]);

  const reverseDns = reversePtrs[0] || '';
  const hitCount = dnsblHits.filter((h) => h.listed).length;
  const blacklisted = hitCount > 0;
  const isDatacenterOrHosting =
    HOSTING_ISP_REGEX.test(`${geo.isp} ${geo.asn}`) || HOSTING_PTR_REGEX.test(reverseDns);

  let riskScore = 0;
  const signals: IpFraudCheckResult['signals'] = [];

  if (blacklisted) {
    riskScore += Math.min(70, hitCount * 38);
    signals.push({
      level: 'risk',
      label: `Listed on ${hitCount} Blacklist${hitCount > 1 ? 's' : ''}`,
      detail: dnsblHits
        .filter((h) => h.listed)
        .map((h) => `${h.provider}: ${h.detail}`)
        .join(' · '),
    });
  } else {
    signals.push({
      level: 'ok',
      label: 'DNSBL Blacklists Clean',
      detail: `Checked ${DNSBL_ZONES.length} blocklists with 0 confirmed hits.`,
    });
  }

  if (isDatacenterOrHosting) {
    riskScore += 28;
    signals.push({
      level: 'warn',
      label: 'Datacenter / Hosting ASN Detected',
      detail: `${geo.isp || geo.asn || reverseDns} matches cloud/server infrastructure.`,
    });
  } else if (geo.isp) {
    signals.push({
      level: 'ok',
      label: 'ISP / ASN Verified',
      detail: `${geo.isp}${geo.asn ? ` (${geo.asn})` : ''}`,
    });
  }

  if (!reverseDns) {
    riskScore += 10;
    signals.push({
      level: 'warn',
      label: 'No Reverse DNS (PTR)',
      detail: 'IP does not advertise a PTR hostname.',
    });
  } else {
    signals.push({
      level: 'ok',
      label: 'Reverse DNS Present',
      detail: reverseDns,
    });
  }

  if (geo.country === 'Unknown') {
    riskScore += 12;
    signals.push({
      level: 'warn',
      label: 'GeoIP Reputation Incomplete',
      detail: 'External GeoIP database did not return ASN/ISP metadata.',
    });
  }

  const finalScore = Math.min(100, riskScore);
  const riskLevel: IpFraudCheckResult['riskLevel'] =
    blacklisted || finalScore >= 55 ? 'high' : finalScore >= 25 ? 'medium' : 'low';

  return {
    ip,
    riskScore: finalScore,
    riskLevel,
    blacklisted,
    dnsblHits,
    reverseDns,
    isp: geo.isp,
    asn: geo.asn,
    country: geo.country,
    countryCode: geo.countryCode,
    city: geo.city,
    timezone: geo.timezone,
    isDatacenterOrHosting,
    signals,
    checkedAt: new Date().toISOString(),
  };
}

function stripHtmlSummary(html: string) {
  const titleMatch = html.match(/<title[^>]*>([\s\S]*?)<\/title>/i);
  const title = titleMatch ? titleMatch[1].replace(/\s+/g, ' ').trim() : '';
  const descMatch =
    html.match(/<meta[^>]+name=["']description["'][^>]+content=["']([^"']*)["']/i) ||
    html.match(/<meta[^>]+content=["']([^"']*)["'][^>]+name=["']description["']/i);
  const description = descMatch ? descMatch[1].trim() : '';
  const langMatch = html.match(/<html[^>]+lang=["']([^"']+)["']/i);
  const lang = langMatch ? langMatch[1].trim() : '';
  const noScripts = html
    .replace(/<script[\s\S]*?<\/script>/gi, ' ')
    .replace(/<style[\s\S]*?<\/style>/gi, ' ')
    .replace(/<noscript[\s\S]*?<\/noscript>/gi, ' ')
    .replace(/<[^>]+>/g, ' ')
    .replace(/&nbsp;/gi, ' ')
    .replace(/&amp;/gi, '&')
    .replace(/&lt;/gi, '<')
    .replace(/&gt;/gi, '>')
    .replace(/\s+/g, ' ')
    .trim();
  return { title, description, lang, textPreview: noScripts.slice(0, 3500) };
}

async function openHttpProxyTunnel(
  proxyMode: string,
  proxyIp: string,
  proxyPort: number,
  username: string,
  password: string,
  targetHost: string,
  targetPort: number,
  timeoutMs = 15000,
): Promise<net.Socket> {
  return new Promise((resolve, reject) => {
    const socket =
      proxyMode === 'https'
        ? tls.connect({ host: proxyIp, port: proxyPort, timeout: timeoutMs })
        : net.connect({ host: proxyIp, port: proxyPort });
    socket.setNoDelay(true);
    let settled = false;
    const fail = (msg: string) => {
      if (settled) return;
      settled = true;
      socket.destroy();
      reject(new Error(msg));
    };
    const timer = setTimeout(() => fail('Proxy connection timed out (fail-closed).'), timeoutMs);
    const sendConnect = () => {
      const lines = [`CONNECT ${targetHost}:${targetPort} HTTP/1.1`, `Host: ${targetHost}:${targetPort}`];
      if (username) {
        const token = Buffer.from(`${username}:${password}`).toString('base64');
        lines.push(`Proxy-Authorization: Basic ${token}`);
      }
      lines.push('', '');
      socket.write(lines.join('\r\n'));
    };
    if (proxyMode === 'https') socket.once('secureConnect', sendConnect);
    else socket.once('connect', sendConnect);
    socket.once('error', (err) => {
      clearTimeout(timer);
      fail(`Proxy unreachable (${err.message}). Direct fallback blocked.`);
    });
    let buf = Buffer.alloc(0);
    const onData = (chunk: Buffer) => {
      buf = Buffer.concat([buf, chunk]);
      const idx = buf.indexOf('\r\n\r\n');
      if (idx === -1) return;
      socket.removeListener('data', onData);
      clearTimeout(timer);
      const statusLine = buf.subarray(0, idx).toString('utf8').split('\r\n')[0] || '';
      if (!/^HTTP\/1\.[01]\s+200/i.test(statusLine)) {
        fail(`Proxy rejected tunnel (${statusLine}). Direct fallback blocked.`);
        return;
      }
      settled = true;
      resolve(socket);
    };
    socket.on('data', onData);
  });
}

async function openSocks5Tunnel(
  proxyIp: string,
  proxyPort: number,
  username: string,
  password: string,
  targetHost: string,
  targetPort: number,
  timeoutMs = 15000,
): Promise<net.Socket> {
  return new Promise((resolve, reject) => {
    const socket = net.connect({ host: proxyIp, port: proxyPort });
    socket.setNoDelay(true);
    let settled = false;
    const fail = (msg: string) => {
      if (settled) return;
      settled = true;
      socket.destroy();
      reject(new Error(msg));
    };
    const timer = setTimeout(() => fail('SOCKS5 proxy timed out (fail-closed).'), timeoutMs);
    const readBytes = (expectedMin: number): Promise<Buffer> =>
      new Promise((resData, rejData) => {
        let acc = Buffer.alloc(0);
        const onChunk = (c: Buffer) => {
          acc = Buffer.concat([acc, c]);
          if (acc.length >= expectedMin) {
            socket.removeListener('data', onChunk);
            socket.removeListener('error', onErr);
            resData(acc);
          }
        };
        const onErr = (e: Error) => {
          socket.removeListener('data', onChunk);
          rejData(e);
        };
        socket.on('data', onChunk);
        socket.once('error', onErr);
      });
    socket.once('error', (err) => {
      clearTimeout(timer);
      fail(`SOCKS5 proxy unreachable (${err.message}). Direct fallback blocked.`);
    });
    socket.once('connect', async () => {
      try {
        const methods = username ? Buffer.from([0x05, 0x02, 0x00, 0x02]) : Buffer.from([0x05, 0x01, 0x00]);
        socket.write(methods);
        const greet = await readBytes(2);
        if (greet[0] !== 0x05 || greet[1] === 0xff) throw new Error('SOCKS5 auth negotiation failed');
        if (greet[1] === 0x02) {
          const uBuf = Buffer.from(username, 'utf8');
          const pBuf = Buffer.from(password, 'utf8');
          socket.write(Buffer.concat([Buffer.from([0x01, uBuf.length]), uBuf, Buffer.from([pBuf.length]), pBuf]));
          const authResp = await readBytes(2);
          if (authResp[1] !== 0x00) throw new Error('SOCKS5 credentials rejected');
        }
        const hostBuf = Buffer.from(targetHost, 'utf8');
        const portBuf = Buffer.alloc(2);
        portBuf.writeUInt16BE(targetPort, 0);
        socket.write(Buffer.concat([Buffer.from([0x05, 0x01, 0x00, 0x03, hostBuf.length]), hostBuf, portBuf]));
        const reply = await readBytes(4);
        if (reply[0] !== 0x05 || reply[1] !== 0x00) throw new Error(`SOCKS5 connect refused (code ${reply[1]})`);
        clearTimeout(timer);
        settled = true;
        resolve(socket);
      } catch (err) {
        clearTimeout(timer);
        fail(err instanceof Error ? err.message : 'SOCKS5 tunnel failed');
      }
    });
  });
}

const sharedHttpKeepAliveAgent = new http.Agent({
  keepAlive: true,
  maxSockets: 24,
  keepAliveMsecs: 15_000,
});

const MAX_INSPECT_BODY_BYTES = 120_000;

async function requestOverSocket(
  targetUrl: URL,
  tunnelSocket: net.Socket | null,
  httpProxyDirect: { ip: string; port: number; username: string; password: string } | null,
  headers: Record<string, string>,
): Promise<{ statusCode: number; statusText: string; responseHeaders: Record<string, string>; body: string }> {
  return new Promise((resolve, reject) => {
    const isHttps = targetUrl.protocol === 'https:';
    const targetPort = targetUrl.port ? Number(targetUrl.port) : isHttps ? 443 : 80;
    const reqHeaders: Record<string, string> = {
      'Accept-Encoding': 'gzip, deflate, br',
      ...headers,
      Host: targetUrl.host,
    };
    let reqRef: http.ClientRequest | null = null;
    let settled = false;

    const handleRes = (resMsg: http.IncomingMessage) => {
      const responseHeaders: Record<string, string> = {};
      for (const [k, v] of Object.entries(resMsg.headers)) {
        if (typeof v === 'string') responseHeaders[k] = v;
        else if (Array.isArray(v)) responseHeaders[k] = v.join(', ');
      }

      const encoding = (responseHeaders['content-encoding'] || '').toLowerCase().trim();
      let decodedStream: NodeJS.ReadableStream = resMsg;
      if (encoding === 'gzip') {
        decodedStream = resMsg.pipe(zlib.createGunzip());
      } else if (encoding === 'deflate') {
        decodedStream = resMsg.pipe(zlib.createInflate());
      } else if (encoding === 'br') {
        decodedStream = resMsg.pipe(zlib.createBrotliDecompress());
      }

      const chunks: Buffer[] = [];
      let total = 0;

      const finish = () => {
        if (settled) return;
        settled = true;
        resolve({
          statusCode: resMsg.statusCode || 0,
          statusText: resMsg.statusMessage || '',
          responseHeaders,
          body: Buffer.concat(chunks).toString('utf8').slice(0, MAX_INSPECT_BODY_BYTES),
        });
      };

      decodedStream.on('data', (c: Buffer) => {
        chunks.push(c);
        total += c.length;
        if (total >= MAX_INSPECT_BODY_BYTES) {
          resMsg.destroy();
          reqRef?.destroy();
          finish();
        }
      });
      decodedStream.on('end', finish);
      decodedStream.on('error', () => {
        if (chunks.length > 0) finish();
        else if (!settled) {
          settled = true;
          reject(new Error('Failed to decode upstream response stream.'));
        }
      });
    };

    if (httpProxyDirect && !isHttps) {
      if (httpProxyDirect.username) {
        const token = Buffer.from(`${httpProxyDirect.username}:${httpProxyDirect.password}`).toString('base64');
        reqHeaders['Proxy-Authorization'] = `Basic ${token}`;
      }
      const req = http.request(
        {
          host: httpProxyDirect.ip,
          port: httpProxyDirect.port,
          method: 'GET',
          path: targetUrl.toString(),
          headers: reqHeaders,
          agent: sharedHttpKeepAliveAgent,
          timeout: 18000,
        },
        handleRes,
      );
      reqRef = req;
      req.on('error', (err) => {
        if (!settled) reject(err);
      });
      req.on('timeout', () => {
        req.destroy();
        if (!settled) reject(new Error('HTTP proxy request timed out.'));
      });
      req.end();
      return;
    }

    if (!tunnelSocket) {
      reject(new Error('Missing proxy tunnel socket.'));
      return;
    }
    tunnelSocket.setNoDelay(true);
    if (isHttps) {
      const tlsSock = tls.connect({ socket: tunnelSocket, servername: targetUrl.hostname });
      tlsSock.setNoDelay(true);
      const req = https.request(
        {
          host: targetUrl.hostname,
          port: targetPort,
          path: `${targetUrl.pathname}${targetUrl.search}`,
          method: 'GET',
          headers: reqHeaders,
          createConnection: () => tlsSock,
          agent: false,
          timeout: 18000,
        },
        handleRes,
      );
      reqRef = req;
      req.on('error', (err) => {
        if (!settled) reject(err);
      });
      req.on('timeout', () => {
        req.destroy();
        if (!settled) reject(new Error('HTTPS tunnel request timed out.'));
      });
      req.end();
    } else {
      const req = http.request(
        {
          host: targetUrl.hostname,
          port: targetPort,
          path: `${targetUrl.pathname}${targetUrl.search}`,
          method: 'GET',
          headers: reqHeaders,
          createConnection: () => tunnelSocket,
          agent: false,
          timeout: 18000,
        },
        handleRes,
      );
      reqRef = req;
      req.on('error', (err) => {
        if (!settled) reject(err);
      });
      req.on('timeout', () => {
        req.destroy();
        if (!settled) reject(new Error('HTTP tunnel request timed out.'));
      });
      req.end();
    }
  });
}

export async function startServer() {
  await initDatabase();
  if (!SESSION_SECRET) {
    SESSION_SECRET = getOrCreateSessionSecret();
  }
  seedInitialData();

  const app = express();
  app.disable('x-powered-by');
  app.set('trust proxy', 1);
  app.use((_req, res, next) => {
    res.setHeader('X-Content-Type-Options', 'nosniff');
    res.setHeader('Referrer-Policy', 'strict-origin-when-cross-origin');
    res.setHeader('Permissions-Policy', 'camera=(), microphone=(), geolocation=()');
    res.setHeader('X-Permitted-Cross-Domain-Policies', 'none');
    res.setHeader('X-DNS-Prefetch-Control', 'off');
    next();
  });
  app.use(express.json({ limit: '1mb' }));

  // Auth endpoints
  app.get('/api/auth/status', (req, res) => {
    const token = extractSessionToken(req);
    const status = getAuthState(token);
    res.json({
      ...status,
      token: status.authenticated ? token : undefined,
    });
  });

  app.post('/api/auth/setup', (req, res) => {
    if (!hasValidCsrfBoundary(req)) {
      res.status(403).json({ error: 'Invalid request origin.' });
      return;
    }
    if (isAuthRateLimited(req)) {
      res.status(429).json({ error: 'Too many authentication attempts. Try again in a few minutes.' });
      return;
    }
    const envPasscode = (process.env.ADMIN_PASSCODE || '').trim();
    const existing = db.prepare('SELECT id FROM users LIMIT 1').get();
    if (envPasscode || existing) {
      res.status(403).json({ error: 'Workspace administrator account is already claimed.' });
      return;
    }

    const { email, password } = req.body as { email?: string; password?: string };
    const cleanEmail = (email || 'admin@nexabrowser.local').trim().toLowerCase();
    if (!/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(cleanEmail)) {
      res.status(400).json({ error: 'Valid email address is required.' });
      return;
    }
    if (typeof password !== 'string' || password.length < 8 || password.length > 128) {
      res.status(400).json({ error: 'Password must be between 8 and 128 characters.' });
      return;
    }

    const { hash, salt } = hashPassword(password);
    db.prepare(
      'INSERT INTO users (email, password_hash, password_salt, role, created_at) VALUES (?, ?, ?, ?, ?)',
    ).run(cleanEmail, hash, salt, 'admin', new Date().toISOString());

    clearAuthFailures(req);
    recordActivity('AUTH_SETUP', cleanEmail, 'Admin Claimed', 'Workspace administrator account created.');
    const token = signToken(cleanEmail);
    setSessionCookie(res, req, token);
    res.status(201).json({ token, accountEmail: cleanEmail });
  });

  app.post('/api/auth/register', (req, res) => {
    if (!hasValidCsrfBoundary(req)) {
      res.status(403).json({ error: 'Invalid request origin.' });
      return;
    }
    if (isAuthRateLimited(req)) {
      res.status(429).json({ error: 'Too many authentication attempts. Try again in a few minutes.' });
      return;
    }
    const envPasscode = (process.env.ADMIN_PASSCODE || '').trim();
    if (envPasscode) {
      res.status(403).json({ error: 'Workspace passcode mode is enabled; sign up is disabled.' });
      return;
    }
    const { email, password } = req.body as { email?: string; password?: string };
    const cleanEmail = (email || '').trim().toLowerCase();
    if (!/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(cleanEmail)) {
      res.status(400).json({ error: 'Valid email address is required.' });
      return;
    }
    if (typeof password !== 'string' || password.length < 8 || password.length > 128) {
      res.status(400).json({ error: 'Password must be between 8 and 128 characters.' });
      return;
    }
    const existing = db
      .prepare('SELECT id FROM users WHERE LOWER(email) = LOWER(?)')
      .get(cleanEmail);
    if (existing) {
      recordAuthFailure(req);
      res.status(409).json({ error: 'An account with this email already exists. Please Sign In.' });
      return;
    }

    const totalUsers = (
      db.prepare('SELECT COUNT(*) AS cnt FROM users').get() as { cnt: number }
    ).cnt;
    const role = totalUsers === 0 ? 'admin' : 'member';
    const { hash, salt } = hashPassword(password);
    db.prepare(
      'INSERT INTO users (email, password_hash, password_salt, role, created_at) VALUES (?, ?, ?, ?, ?)',
    ).run(cleanEmail, hash, salt, role, new Date().toISOString());

    clearAuthFailures(req);
    recordActivity('AUTH_REGISTER', cleanEmail, 'Account Created', `Registered workspace ${role} account.`);
    const token = signToken(cleanEmail);
    setSessionCookie(res, req, token);
    res.status(201).json({ token, accountEmail: cleanEmail });
  });

  app.post('/api/auth/login', (req, res) => {
    if (!hasValidCsrfBoundary(req)) {
      res.status(403).json({ error: 'Invalid request origin.' });
      return;
    }
    if (isAuthRateLimited(req)) {
      res.status(429).json({ error: 'Too many failed login attempts. Try again in a few minutes.' });
      return;
    }
    const { email, password } = req.body as { email?: string; password?: string };
    if (typeof password !== 'string' || !password) {
      res.status(400).json({ error: 'Password is required.' });
      return;
    }

    const envPasscode = (process.env.ADMIN_PASSCODE || '').trim();
    if (envPasscode) {
      const a = Buffer.from(password);
      const b = Buffer.from(envPasscode);
      if (a.length !== b.length || !crypto.timingSafeEqual(a, b)) {
        recordAuthFailure(req);
        res.status(401).json({ error: 'Invalid credentials.' });
        return;
      }
      clearAuthFailures(req);
      const cleanEmail = (email || 'admin@nexabrowser.local').trim().toLowerCase();
      recordActivity('AUTH_LOGIN', cleanEmail, 'Admin Login', 'Signed in via configured workspace passcode.');
      const token = signToken(cleanEmail);
      setSessionCookie(res, req, token);
      res.json({ token, accountEmail: cleanEmail });
      return;
    }

    const cleanEmail = (email || '').trim().toLowerCase();
    const user = (cleanEmail
      ? db.prepare('SELECT * FROM users WHERE LOWER(email) = LOWER(?)').get(cleanEmail)
      : db.prepare('SELECT * FROM users LIMIT 1').get()) as
      | { email: string; password_hash: string; password_salt: string }
      | undefined;
    if (!user) {
      recordAuthFailure(req);
      const anyUser = db.prepare('SELECT id FROM users LIMIT 1').get();
      res.status(anyUser ? 401 : 400).json({
        error: anyUser ? 'Invalid email or password.' : 'Workspace setup is required first.',
      });
      return;
    }
    if (!verifyPassword(password, user.password_hash, user.password_salt)) {
      recordAuthFailure(req);
      res.status(401).json({ error: 'Invalid email or password.' });
      return;
    }
    clearAuthFailures(req);
    recordActivity('AUTH_LOGIN', user.email, 'Workspace Login', 'Authenticated workspace session started.');
    const token = signToken(user.email);
    setSessionCookie(res, req, token);
    res.json({ token, accountEmail: user.email });
  });

  app.post('/api/auth/logout', (req, res) => {
    if (!hasValidCsrfBoundary(req)) {
      res.status(403).json({ error: 'Invalid request origin.' });
      return;
    }
    const token = extractSessionToken(req);
    if (token && verifyToken(token)) {
      bumpSessionEpoch();
    }
    clearSessionCookie(res, req);
    res.json({ ok: true });
  });

  app.post('/api/auth/change-password', requireAuth, (req, res) => {
    if ((process.env.ADMIN_PASSCODE || '').trim()) {
      res.status(400).json({ error: 'Password is managed by ADMIN_PASSCODE environment variable.' });
      return;
    }
    if (isAuthRateLimited(req)) {
      res.status(429).json({ error: 'Too many attempts. Try again shortly.' });
      return;
    }
    const { currentPassword, newPassword } = req.body as {
      currentPassword?: string;
      newPassword?: string;
    };
    if (
      typeof currentPassword !== 'string' ||
      typeof newPassword !== 'string' ||
      newPassword.length < 8 ||
      newPassword.length > 128
    ) {
      res.status(400).json({ error: 'New password must be between 8 and 128 characters.' });
      return;
    }
    const authEmail = (req as AuthenticatedRequest).authEmail || '';
    const user = (authEmail
      ? db.prepare('SELECT * FROM users WHERE LOWER(email) = LOWER(?)').get(authEmail)
      : db.prepare('SELECT * FROM users LIMIT 1').get()) as
      | { id: number; email: string; password_hash: string; password_salt: string }
      | undefined;
    if (!user || !verifyPassword(currentPassword, user.password_hash, user.password_salt)) {
      recordAuthFailure(req);
      res.status(401).json({ error: 'Current password is incorrect.' });
      return;
    }
    clearAuthFailures(req);
    const { hash, salt } = hashPassword(newPassword);
    db.prepare('UPDATE users SET password_hash = ?, password_salt = ? WHERE id = ?').run(
      hash,
      salt,
      user.id,
    );
    bumpSessionEpoch();
    const refreshedToken = signToken(user.email);
    setSessionCookie(res, req, refreshedToken);
    recordActivity('AUTH_PASSWORD_CHANGED', user.email, 'Password Updated', 'Account password updated and prior sessions rotated.');
    res.json({ ok: true, token: refreshedToken });
  });

  // Workspace state
  app.get('/api/state', requireAuth, (_req, res) => {
    res.json(getFullState());
  });

  // Desktop-only decrypted proxy credentials for Electron session launch
  app.get('/api/profiles/:id/proxy-credentials', requireAuth, (req, res) => {
    const remoteIp = (req.ip || req.socket.remoteAddress || '').replace(/^::ffff:/, '');
    if (remoteIp && remoteIp !== '127.0.0.1' && remoteIp !== '::1') {
      res.status(403).json({ error: 'Proxy credential lookup is restricted to local desktop runtime.' });
      return;
    }
    const found = getProfileByIdWithSecret(req.params.id);
    if (!found) {
      res.status(404).json({ error: 'Profile not found.' });
      return;
    }
    res.json({
      mode: found.profile.proxy.mode,
      host: found.profile.proxy.host,
      port: found.profile.proxy.port,
      username: found.profile.proxy.username || '',
      password: found.proxyPasswordSecret || '',
    });
  });

  function resolveValidGroupId(requestedGroupId?: string): string {
    const candidate = (requestedGroupId || '').trim();
    if (candidate) {
      const found = db.prepare('SELECT id FROM profile_groups WHERE id = ?').get(candidate) as
        | { id?: string }
        | undefined;
      if (found?.id) return found.id;
    }
    const first = db
      .prepare('SELECT id FROM profile_groups ORDER BY created_at ASC LIMIT 1')
      .get() as { id?: string } | undefined;
    if (first?.id) return first.id;
    const fallbackId = 'grp-ecom';
    db.prepare(
      'INSERT OR IGNORE INTO profile_groups (id, name, description, created_at) VALUES (?, ?, ?, ?)',
    ).run(fallbackId, 'Default Workspace', 'Automatically created workspace group', new Date().toISOString());
    return fallbackId;
  }

  // Profile CRUD
  app.post('/api/profiles', requireAuth, (req, res) => {
    const body = req.body as Partial<BrowserProfile>;
    if (!body || typeof body.name !== 'string' || !body.name.trim()) {
      res.status(400).json({ error: 'Profile name is required.' });
      return;
    }
    const rowMax = db.prepare('SELECT MAX(serial_number) AS max_serial FROM profiles').get() as {
      max_serial: number | null;
    };
    const serial = (rowMax.max_serial || 1000) + 1;
    const id = `NB-${serial}`;
    const now = new Date().toISOString();
    const incomingProxy = (body.proxy || {}) as ProxyConfig;
    const rawProxySecret = typeof incomingProxy.password === 'string' ? incomingProxy.password : '';
    const encryptedProxySecret = encryptVaultSecret(rawProxySecret);
    const cleanProxy: ProxyConfig = {
      ...incomingProxy,
      password: '',
      hasPassword: Boolean(rawProxySecret),
    };
    const cookieStorage = body.cookieStorage || {
      partitionKey: `persist:${id.toLowerCase()}`,
      cookiesCount: 0,
      localStorageKeys: 0,
      cacheSizeMb: 0,
    };

    db.prepare(
      `INSERT INTO profiles (
        id, serial_number, name, group_id, platform_account, notes,
        proxy_json, proxy_password_secret, fingerprint_json, locale_json,
        cookie_storage_json, extensions_json, bookmarks_json, status, trashed, created_at, last_used_at
      ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, 'inactive', 0, ?, NULL)`,
    ).run(
      id,
      serial,
      body.name.trim().slice(0, 120),
      resolveValidGroupId(body.groupId),
      (body.platformAccount || 'General').slice(0, 80),
      (body.notes || '').slice(0, 1000),
      JSON.stringify(cleanProxy),
      encryptedProxySecret,
      JSON.stringify(body.fingerprint || {}),
      JSON.stringify(body.locale || {}),
      JSON.stringify(cookieStorage),
      JSON.stringify(body.extensions || []),
      JSON.stringify(body.bookmarks || []),
      now,
    );

    recordActivity('PROFILE_CREATED', id, body.name.trim(), `Created profile (${cleanProxy.mode.toUpperCase()} ${cleanProxy.host || 'Direct'}).`);
    const created = getProfileByIdWithSecret(id);
    if (created?.profile) {
      prewarmProfileHosts(created.profile);
    }
    res.status(201).json(created?.profile);
  });

  app.put('/api/profiles/:id', requireAuth, (req, res) => {
    const existing = getProfileByIdWithSecret(req.params.id);
    if (!existing) {
      res.status(404).json({ error: 'Profile not found.' });
      return;
    }
    const body = req.body as Partial<BrowserProfile>;
    const incomingProxy = (body.proxy || existing.profile.proxy) as ProxyConfig;
    // Preserve existing secret if client sent empty password while hasPassword is true
    const nextPlainSecret =
      typeof incomingProxy.password === 'string' && incomingProxy.password.length > 0
        ? incomingProxy.password
        : incomingProxy.hasPassword === false
          ? ''
          : existing.proxyPasswordSecret;
    const encryptedNextSecret = encryptVaultSecret(nextPlainSecret);
    const cleanProxy: ProxyConfig = {
      ...incomingProxy,
      password: '',
      hasPassword: Boolean(nextPlainSecret),
    };

    db.prepare(
      `UPDATE profiles SET
        name = ?, group_id = ?, platform_account = ?, notes = ?,
        proxy_json = ?, proxy_password_secret = ?, fingerprint_json = ?,
        locale_json = ?, cookie_storage_json = ?, extensions_json = ?, bookmarks_json = ?
      WHERE id = ?`,
    ).run(
      (body.name || existing.profile.name).trim().slice(0, 120),
      resolveValidGroupId(body.groupId || existing.profile.groupId),
      (body.platformAccount ?? existing.profile.platformAccount).slice(0, 80),
      (body.notes ?? existing.profile.notes).slice(0, 1000),
      JSON.stringify(cleanProxy),
      encryptedNextSecret,
      JSON.stringify(body.fingerprint || existing.profile.fingerprint),
      JSON.stringify(body.locale || existing.profile.locale),
      JSON.stringify(body.cookieStorage || existing.profile.cookieStorage),
      JSON.stringify(body.extensions || existing.profile.extensions),
      JSON.stringify(body.bookmarks || existing.profile.bookmarks),
      existing.profile.id,
    );

    recordActivity('PROFILE_UPDATED', existing.profile.id, body.name || existing.profile.name, 'Updated profile settings.');
    res.json(getProfileByIdWithSecret(existing.profile.id)?.profile);
  });

  app.post('/api/profiles/:id/open', requireAuth, (req, res) => {
    const existing = getProfileByIdWithSecret(req.params.id);
    if (!existing) {
      res.status(404).json({ error: 'Profile not found.' });
      return;
    }
    const now = new Date().toISOString();
    db.prepare("UPDATE profiles SET status = 'active', last_used_at = ? WHERE id = ?").run(
      now,
      existing.profile.id,
    );
    recordActivity('PROFILE_STARTED', existing.profile.id, existing.profile.name, `Started isolated session (${existing.profile.cookieStorage.partitionKey}).`);
    const opened = getProfileByIdWithSecret(existing.profile.id)?.profile;
    if (opened) {
      prewarmProfileHosts(opened);
    }
    res.json(opened);
  });

  app.post('/api/profiles/:id/close', requireAuth, (req, res) => {
    const existing = getProfileByIdWithSecret(req.params.id);
    if (!existing) {
      res.status(404).json({ error: 'Profile not found.' });
      return;
    }
    db.prepare("UPDATE profiles SET status = 'inactive' WHERE id = ?").run(existing.profile.id);
    recordActivity('PROFILE_STOPPED', existing.profile.id, existing.profile.name, 'Stopped browser session.');
    res.json(getProfileByIdWithSecret(existing.profile.id)?.profile);
  });

  app.delete('/api/profiles/:id', requireAuth, (req, res) => {
    const existing = getProfileByIdWithSecret(req.params.id);
    if (!existing) {
      res.status(404).json({ error: 'Profile not found.' });
      return;
    }
    const wipe = req.query.wipe === 'true';
    const permanent = wipe || req.query.permanent === 'true' || existing.profile.trashed;
    const partitionKey = existing.profile.cookieStorage.partitionKey;

    if (permanent) {
      db.prepare('DELETE FROM profiles WHERE id = ?').run(existing.profile.id);
      db.prepare('DELETE FROM activity_logs WHERE target_id = ?').run(existing.profile.id);
      recordActivity(
        'PROFILE_WIPED',
        '',
        'Profile Wiped',
        'Permanently wiped profile, credentials, and isolated session storage.',
      );
    } else {
      db.prepare("UPDATE profiles SET status = 'inactive', trashed = 1 WHERE id = ?").run(
        existing.profile.id,
      );
      recordActivity('PROFILE_TRASHED', existing.profile.id, existing.profile.name, 'Moved profile to trash.');
    }
    res.json({ ok: true, permanent, wipedPartitionKey: permanent ? partitionKey : null });
  });

  app.post('/api/profiles/:id/restore', requireAuth, (req, res) => {
    const existing = getProfileByIdWithSecret(req.params.id);
    if (!existing) {
      res.status(404).json({ error: 'Profile not found.' });
      return;
    }
    db.prepare('UPDATE profiles SET trashed = 0 WHERE id = ?').run(existing.profile.id);
    recordActivity('PROFILE_RESTORED', existing.profile.id, existing.profile.name, 'Restored profile from trash.');
    res.json(getProfileByIdWithSecret(existing.profile.id)?.profile);
  });

  app.post('/api/profiles/bulk', requireAuth, (req, res) => {
    const { ids, action, groupId } = req.body as {
      ids?: string[];
      action?: 'open' | 'close' | 'trash' | 'restore' | 'moveGroup' | 'permanentDelete';
      groupId?: string;
    };
    if (!Array.isArray(ids) || ids.length === 0 || !action) {
      res.status(400).json({ error: 'Invalid bulk action.' });
      return;
    }
    const now = new Date().toISOString();
    const wipedPartitions: string[] = [];

    for (const id of ids) {
      if (action === 'open') {
        db.prepare("UPDATE profiles SET status = 'active', last_used_at = ? WHERE id = ?").run(now, id);
      } else if (action === 'close') {
        db.prepare("UPDATE profiles SET status = 'inactive' WHERE id = ?").run(id);
      } else if (action === 'trash') {
        db.prepare("UPDATE profiles SET status = 'inactive', trashed = 1 WHERE id = ?").run(id);
      } else if (action === 'restore') {
        db.prepare('UPDATE profiles SET trashed = 0 WHERE id = ?').run(id);
      } else if (action === 'moveGroup' && groupId) {
        db.prepare('UPDATE profiles SET group_id = ? WHERE id = ?').run(groupId, id);
      } else if (action === 'permanentDelete') {
        const found = getProfileByIdWithSecret(id);
        if (found) {
          wipedPartitions.push(found.profile.cookieStorage.partitionKey);
        }
        db.prepare('DELETE FROM profiles WHERE id = ?').run(id);
        db.prepare('DELETE FROM activity_logs WHERE target_id = ?').run(id);
      }
    }

    if (action === 'permanentDelete') {
      recordActivity(
        'BULK_WIPE',
        '',
        `${ids.length} profiles`,
        `Permanently wiped ${ids.length} profile(s) and cleared isolated session data.`,
      );
    } else {
      recordActivity('BULK_ACTION', `${ids.length} profiles`, action, `Executed bulk ${action}.`);
    }
    res.json({ profiles: getFullState().profiles, wipedPartitions });
  });

  // Proxies (passwords encrypted at rest, never returned in responses or logs)
  app.post('/api/proxies', requireAuth, (req, res) => {
    const body = req.body as Partial<SavedProxy>;
    const portNum = Number(body.port);
    if (
      !body.host ||
      typeof body.host !== 'string' ||
      !Number.isInteger(portNum) ||
      portNum < 1 ||
      portNum > 65535
    ) {
      res.status(400).json({ error: 'Valid proxy host and port (1-65535) are required.' });
      return;
    }
    const mode = body.mode === 'https' || body.mode === 'socks5' ? body.mode : 'http';
    const id = `prx-${Date.now()}`;
    const now = new Date().toISOString();
    const secret = encryptVaultSecret(typeof body.password === 'string' ? body.password : '');
    db.prepare(
      `INSERT INTO proxies (
        id, label, mode, host, port, username, password_secret,
        resolved_ip, country, country_code, city, timezone, isp, status, latency_ms, last_checked_at,
        fraud_score, fraud_level, blacklisted, is_datacenter, fraud_signals_json, last_fraud_check_at,
        created_at
      ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`,
    ).run(
      id,
      (body.label || `${body.host}:${portNum}`).slice(0, 80),
      mode,
      body.host.trim(),
      portNum,
      (body.username || '').trim(),
      secret,
      body.resolvedIp || body.host.trim(),
      body.country || 'Unknown',
      body.countryCode || 'US',
      body.city || '',
      body.timezone || 'UTC',
      body.isp || '',
      body.status || 'unchecked',
      body.latencyMs ?? null,
      body.lastCheckedAt ?? null,
      typeof body.fraudScore === 'number' ? body.fraudScore : null,
      body.fraudLevel === 'low' || body.fraudLevel === 'medium' || body.fraudLevel === 'high'
        ? body.fraudLevel
        : null,
      body.blacklisted ? 1 : 0,
      body.isDatacenterOrHosting ? 1 : 0,
      JSON.stringify(Array.isArray(body.fraudSignals) ? body.fraudSignals.map(String) : []),
      body.lastFraudCheckAt ?? null,
      now,
    );
    recordActivity('PROXY_ADDED', id, `${body.host.trim()}:${portNum}`, 'Added encrypted proxy to pool.');
    res.status(201).json(getFullState().proxies.find((p) => p.id === id));
  });

  app.delete('/api/proxies/:id', requireAuth, (req, res) => {
    db.prepare('DELETE FROM proxies WHERE id = ?').run(req.params.id);
    recordActivity('PROXY_DELETED', req.params.id, req.params.id, 'Removed proxy from pool.');
    res.json({ ok: true });
  });

  // Groups
  app.post('/api/groups', requireAuth, (req, res) => {
    const { name, description } = req.body as { name?: string; description?: string };
    if (!name || !name.trim()) {
      res.status(400).json({ error: 'Group name is required.' });
      return;
    }
    const id = `grp-${Date.now()}`;
    db.prepare(
      'INSERT INTO profile_groups (id, name, description, created_at) VALUES (?, ?, ?, ?)',
    ).run(id, name.trim().slice(0, 60), (description || '').trim().slice(0, 140), new Date().toISOString());
    recordActivity('GROUP_CREATED', id, name.trim(), 'Created profile group.');
    res.status(201).json({ id, name: name.trim(), description: (description || '').trim() });
  });

  app.delete('/api/groups/:id', requireAuth, (req, res) => {
    const allGroups = db.prepare('SELECT id FROM profile_groups').all() as Array<{ id: string }>;
    if (allGroups.length <= 1) {
      res.status(400).json({ error: 'At least one group must remain.' });
      return;
    }
    const fallback = allGroups.find((g) => g.id !== req.params.id);
    if (fallback) {
      db.prepare('UPDATE profiles SET group_id = ? WHERE group_id = ?').run(fallback.id, req.params.id);
    }
    db.prepare('DELETE FROM profile_groups WHERE id = ?').run(req.params.id);
    recordActivity('GROUP_DELETED', req.params.id, req.params.id, 'Deleted group and reassigned profiles.');
    res.json({ ok: true });
  });

  // Settings & Data Backup / Import-Export
  app.put('/api/settings', requireAuth, (req, res) => {
    const { theme, uiLanguage, strictLeakGuardDefault } = req.body as Partial<{
      theme: string;
      uiLanguage: string;
      strictLeakGuardDefault: boolean;
    }>;
    if (theme === 'dark' || theme === 'light') updateSetting('theme', theme);
    if (uiLanguage === 'en' || uiLanguage === 'bn' || uiLanguage === 'es' || uiLanguage === 'de') {
      updateSetting('uiLanguage', uiLanguage);
    }
    if (typeof strictLeakGuardDefault === 'boolean') {
      updateSetting('strictLeakGuardDefault', String(strictLeakGuardDefault));
    }
    recordActivity('SETTINGS_UPDATED', 'Workspace', 'Preferences', 'Updated application theme/language/security settings.');
    res.json(getSettings());
  });

  app.get('/api/backup/export', requireAuth, (_req, res) => {
    const full = getFullState();
    // Explicitly strip any secret fields; proxies & profiles already omit passwords
    const backup = {
      exportedAt: new Date().toISOString(),
      application: 'NexaBrowser',
      groups: full.groups,
      profiles: full.profiles.filter((p) => !p.trashed),
    };
    recordActivity('DATA_EXPORTED', 'Backup', 'JSON Export', `Exported ${backup.profiles.length} profiles (proxy passwords omitted).`);
    res.json(backup);
  });

  app.post('/api/backup/import', requireAuth, (req, res) => {
    const body = req.body as { profiles?: BrowserProfile[] };
    if (!Array.isArray(body.profiles) || body.profiles.length === 0) {
      res.status(400).json({ error: 'Backup JSON must contain a non-empty profiles array.' });
      return;
    }
    const rowMax = db.prepare('SELECT MAX(serial_number) AS max_serial FROM profiles').get() as {
      max_serial: number | null;
    };
    let nextSerial = (rowMax.max_serial || 1000) + 1;
    const now = new Date().toISOString();
    let importedCount = 0;

    for (const item of body.profiles.slice(0, 100)) {
      if (!item || typeof item.name !== 'string' || !item.name.trim()) continue;
      const id = `NB-${nextSerial}`;
      const cleanProxy: ProxyConfig = {
        ...(item.proxy || { mode: 'direct', host: '', port: null, username: '' }),
        password: '',
        hasPassword: false,
      } as ProxyConfig;
      const targetGroup = resolveValidGroupId(item.groupId);

      const safeBookmarks = Array.isArray(item.bookmarks)
        ? item.bookmarks
            .filter((b) => {
              if (!b || typeof b.url !== 'string') return false;
              try {
                const u = new URL(b.url);
                return u.protocol === 'http:' || u.protocol === 'https:';
              } catch {
                return false;
              }
            })
            .slice(0, 25)
        : [];

      db.prepare(
        `INSERT INTO profiles (
          id, serial_number, name, group_id, platform_account, notes,
          proxy_json, proxy_password_secret, fingerprint_json, locale_json,
          cookie_storage_json, extensions_json, bookmarks_json, status, trashed, created_at, last_used_at
        ) VALUES (?, ?, ?, ?, ?, ?, ?, '', ?, ?, ?, ?, ?, 'inactive', 0, ?, NULL)`,
      ).run(
        id,
        nextSerial,
        item.name.trim().slice(0, 120),
        targetGroup,
        (item.platformAccount || 'Imported').slice(0, 80),
        (item.notes || '').slice(0, 1000),
        JSON.stringify(cleanProxy),
        JSON.stringify(item.fingerprint || {}),
        JSON.stringify(item.locale || {}),
        JSON.stringify({
          partitionKey: `persist:${id.toLowerCase()}`,
          cookiesCount: 0,
          localStorageKeys: 0,
          cacheSizeMb: 0,
        }),
        JSON.stringify(item.extensions || []),
        JSON.stringify(safeBookmarks),
        now,
      );
      nextSerial += 1;
      importedCount += 1;
    }

    recordActivity('DATA_IMPORTED', 'Backup', 'JSON Import', `Imported ${importedCount} profiles.`);
    res.json({ importedCount, profiles: getFullState().profiles });
  });

  // Real Proxy Check & GeoIP Resolver (SSRF-hardened)
  app.post('/api/proxy/check', requireAuth, async (req, res) => {
    const { mode, host, port, username, password } = req.body as {
      mode?: string;
      host?: string;
      port?: number | null;
      username?: string;
      password?: string;
    };
    if (!host || !host.trim()) {
      res.status(400).json({ error: 'Proxy host or IP address is required.' });
      return;
    }
    try {
      const { ip } = await resolveAndValidatePublicHost(host);
      const numericPort = Number(port);
      const hasValidPort = Number.isInteger(numericPort) && numericPort >= 1 && numericPort <= 65535;
      const [geo, tcpResult] = await Promise.all([
        lookupGeoIp(ip),
        hasValidPort ? testTcpConnect(ip, numericPort) : Promise.resolve(null),
      ]);
      let tcpOk = false;
      let latencyMs: number | null = null;
      let proxyTunnelOk = false;
      let checkNote = `GeoIP resolved to ${geo.city ? `${geo.city}, ` : ''}${geo.country} (${geo.timezone}).`;

      if (hasValidPort && tcpResult) {
        tcpOk = tcpResult.ok;
        latencyMs = tcpResult.latencyMs;
        if (tcpOk && (mode === 'http' || mode === 'https')) {
          const tunnel = await testHttpProxyTunnel(ip, numericPort, username || '', password || '');
          proxyTunnelOk = tunnel.tunnelOk;
          checkNote = tunnel.tunnelOk
            ? `Proxy tunnel verified (${tunnel.statusLine}) · ${geo.city ? `${geo.city}, ` : ''}${geo.country}`
            : `TCP port ${numericPort} reachable (${tcpResult.latencyMs}ms), GeoIP: ${geo.city ? `${geo.city}, ` : ''}${geo.country}`;
        } else if (tcpOk) {
          checkNote = `TCP port ${numericPort} reachable (${tcpResult.latencyMs}ms) · ${geo.city ? `${geo.city}, ` : ''}${geo.country}`;
        } else {
          checkNote = `GeoIP resolved (${geo.city ? `${geo.city}, ` : ''}${geo.country}), port ${numericPort} unreachable (${tcpResult.error || 'timeout'}).`;
        }
      }

      res.json({
        reachable: tcpOk,
        proxyTunnelOk,
        resolvedIp: ip,
        country: geo.country,
        countryCode: geo.countryCode,
        region: geo.region,
        city: geo.city,
        isp: geo.isp,
        asn: geo.asn,
        latitude: geo.latitude,
        longitude: geo.longitude,
        timezone: geo.timezone,
        latencyMs,
        checkNote,
      });
    } catch (err) {
      res.status(400).json({ error: err instanceof Error ? err.message : 'Proxy validation failed.' });
    }
  });

  // Real IP Fraud & Blacklist Score Checker (SSRF-hardened DNSBL + PTR + GeoIP ASN analysis)
  app.post('/api/proxy/fraud-check', requireAuth, async (req, res) => {
    const { host, profileId, proxyId } = req.body as {
      host?: string;
      profileId?: string;
      proxyId?: string;
    };
    if (!host || typeof host !== 'string' || !host.trim()) {
      res.status(400).json({ error: 'Proxy host or IP address is required for fraud check.' });
      return;
    }

    try {
      const { ip } = await resolveAndValidatePublicHost(host);
      const geo = await lookupGeoIp(ip);
      const result = await checkIpFraudAndBlacklist(ip, geo);
      const signalTexts = result.signals.map((s) => `${s.label}: ${s.detail}`);

      if (profileId) {
        const found = getProfileByIdWithSecret(profileId);
        if (found) {
          const nextProxy: ProxyConfig = {
            ...found.profile.proxy,
            password: '',
            hasPassword: found.profile.proxy.hasPassword,
            resolvedIp: result.ip,
            country: result.country !== 'Unknown' ? result.country : found.profile.proxy.country,
            countryCode:
              result.country !== 'Unknown'
                ? result.countryCode
                : found.profile.proxy.countryCode,
            city: result.city || found.profile.proxy.city,
            isp: result.isp || found.profile.proxy.isp,
            asn: result.asn || found.profile.proxy.asn,
            timezone:
              result.timezone !== 'UTC' ? result.timezone : found.profile.proxy.timezone,
            fraudScore: result.riskScore,
            fraudLevel: result.riskLevel,
            blacklisted: result.blacklisted,
            isDatacenterOrHosting: result.isDatacenterOrHosting,
            fraudSignals: signalTexts,
            lastFraudCheckAt: result.checkedAt,
          };
          db.prepare('UPDATE profiles SET proxy_json = ? WHERE id = ?').run(
            JSON.stringify(nextProxy),
            found.profile.id,
          );
          recordActivity(
            result.blacklisted || result.riskLevel === 'high' ? 'IP_RISK_SIGNAL' : 'IP_FRAUD_CHECK',
            found.profile.id,
            found.profile.name,
            `IP ${result.ip} score ${result.riskScore}/100 (${result.blacklisted ? 'BLACKLISTED' : result.riskLevel.toUpperCase()}).`,
          );
        }
      }

      if (proxyId) {
        db.prepare(
          `UPDATE proxies SET
            resolved_ip = ?, country = CASE WHEN ? != 'Unknown' THEN ? ELSE country END,
            country_code = CASE WHEN ? != 'Unknown' THEN ? ELSE country_code END,
            city = CASE WHEN ? != '' THEN ? ELSE city END,
            timezone = CASE WHEN ? != 'UTC' THEN ? ELSE timezone END,
            isp = CASE WHEN ? != '' THEN ? ELSE isp END,
            fraud_score = ?, fraud_level = ?, blacklisted = ?, is_datacenter = ?,
            fraud_signals_json = ?, last_fraud_check_at = ?
          WHERE id = ?`,
        ).run(
          result.ip,
          result.country,
          result.country,
          result.country,
          result.countryCode,
          result.city,
          result.city,
          result.timezone,
          result.timezone,
          result.isp,
          result.isp,
          result.riskScore,
          result.riskLevel,
          result.blacklisted ? 1 : 0,
          result.isDatacenterOrHosting ? 1 : 0,
          JSON.stringify(signalTexts),
          result.checkedAt,
          proxyId,
        );
        recordActivity(
          result.blacklisted || result.riskLevel === 'high' ? 'IP_RISK_SIGNAL' : 'IP_FRAUD_CHECK',
          proxyId,
          result.ip,
          `Proxy IP score ${result.riskScore}/100 (${result.blacklisted ? 'BLACKLISTED' : result.riskLevel.toUpperCase()}).`,
        );
      }

      res.json(result);
    } catch (err) {
      res.status(400).json({
        error: err instanceof Error ? err.message : 'Failed to run IP fraud & blacklist check.',
      });
    }
  });

  // Fail-Closed Web Inspector with parallel DNS validation, safe redirects & 15s cache
  const INSPECT_CACHE_TTL_MS = 15_000;
  const inspectResponseCache = new Map<string, { payload: Record<string, unknown>; expiresAt: number }>();

  app.post('/api/browser/inspect', requireAuth, async (req, res) => {
    const { profileId, url, bypassCache } = req.body as {
      profileId?: string;
      url?: string;
      bypassCache?: boolean;
    };
    const found = profileId ? getProfileByIdWithSecret(profileId) : null;
    if (!found) {
      res.status(404).json({ error: 'Profile not found.' });
      return;
    }
    const { profile, proxyPasswordSecret } = found;
    if (!url || typeof url !== 'string') {
      res.status(400).json({ error: 'Target URL is required.' });
      return;
    }
    let parsed: URL;
    try {
      parsed = new URL(url.trim());
    } catch {
      res.status(400).json({ error: 'Enter a valid http:// or https:// URL.' });
      return;
    }
    if (parsed.protocol !== 'http:' && parsed.protocol !== 'https:') {
      res.status(400).json({ error: 'Only http:// and https:// URLs are permitted.' });
      return;
    }

    const majorVer = profile.fingerprint.browserVersion.split('.')[0] || '142';
    const brandName =
      profile.fingerprint.browserName === 'Edge' ? 'Microsoft Edge' : 'Google Chrome';
    const sentHeaders: Record<string, string> = {
      'User-Agent': profile.fingerprint.userAgent,
      'Accept-Language': profile.locale.acceptLanguage,
      Accept: 'text/html,application/xhtml+xml,application/xml;q=0.9,application/json;q=0.8,*/*;q=0.7',
    };
    if (
      profile.fingerprint.browserName === 'Chrome' ||
      profile.fingerprint.browserName === 'Chromium' ||
      profile.fingerprint.browserName === 'Edge'
    ) {
      sentHeaders['Sec-CH-UA'] = `"Chromium";v="${majorVer}", "${brandName}";v="${majorVer}", "Not_A Brand";v="24"`;
      sentHeaders['Sec-CH-UA-Mobile'] = profile.fingerprint.mobile ? '?1' : '?0';
      sentHeaders['Sec-CH-UA-Platform'] = `"${profile.fingerprint.os.startsWith('Windows') ? 'Windows' : profile.fingerprint.os}"`;
    }
    if (profile.fingerprint.doNotTrack === '1') sentHeaders['DNT'] = '1';

    const strictLeakGuard = profile.fingerprint.strictLeakGuard !== false;
    const isDirect = profile.proxy.mode === 'direct' || !profile.proxy.host || !profile.proxy.port;

    if (isDirect && strictLeakGuard) {
      res.status(403).json({
        ok: false,
        url: parsed.toString(),
        finalUrl: parsed.toString(),
        statusCode: 0,
        statusText: 'Blocked by Anti-Leak Guard',
        elapsedMs: 0,
        usedProxy: false,
        sentHeaders,
        responseHeaders: {},
        pageTitle: parsed.hostname,
        metaDescription: '',
        detectedLang: '',
        textPreview: '',
        jsonPayload: null,
        error:
          'Direct (unproxied) outbound request blocked by Anti-Leak Guard. Assign a verified proxy or disable Anti-Leak Guard.',
      });
      return;
    }

    let proxyIp = '';
    try {
      if (!isDirect && profile.proxy.host) {
        const [, resolvedProxy] = await Promise.all([
          resolveAndValidatePublicHost(parsed.hostname),
          resolveAndValidatePublicHost(profile.proxy.host),
        ]);
        proxyIp = resolvedProxy.ip;
      } else {
        await resolveAndValidatePublicHost(parsed.hostname);
      }
    } catch (err) {
      res.status(403).json({ error: err instanceof Error ? err.message : 'Blocked host.' });
      return;
    }

    const cacheKey = `${profile.id}::${isDirect ? 'direct' : `${profile.proxy.mode}:${profile.proxy.host}:${profile.proxy.port}`}::${parsed.toString()}`;
    if (!bypassCache) {
      const hit = inspectResponseCache.get(cacheKey);
      if (hit && Date.now() < hit.expiresAt) {
        res.json({ ...hit.payload, elapsedMs: 1 });
        return;
      }
    }

    const start = Date.now();
    try {
      let statusCode = 0;
      let statusText = '';
      let responseHeaders: Record<string, string> = {};
      let rawText = '';
      let currentUrl = parsed;
      let finalUrl = parsed.toString();
      const usedProxy = !isDirect && Boolean(profile.proxy.host && profile.proxy.port);
      const proxyHostUsed = usedProxy
        ? `${profile.proxy.mode.toUpperCase()} ${profile.proxy.host}:${profile.proxy.port}`
        : '';

      const MAX_REDIRECTS = 3;
      for (let hop = 0; hop <= MAX_REDIRECTS; hop++) {
        if (hop > 0) {
          await resolveAndValidatePublicHost(currentUrl.hostname);
        }

        if (usedProxy && profile.proxy.port) {
          const targetPort = currentUrl.port
            ? Number(currentUrl.port)
            : currentUrl.protocol === 'https:'
              ? 443
              : 80;

          if (profile.proxy.mode === 'socks5') {
            const sock = await openSocks5Tunnel(
              proxyIp,
              profile.proxy.port,
              profile.proxy.username,
              proxyPasswordSecret,
              currentUrl.hostname,
              targetPort,
              12000,
            );
            const proxied = await requestOverSocket(currentUrl, sock, null, sentHeaders);
            statusCode = proxied.statusCode;
            statusText = proxied.statusText;
            responseHeaders = proxied.responseHeaders;
            rawText = proxied.body;
          } else if (currentUrl.protocol === 'http:') {
            const proxied = await requestOverSocket(
              currentUrl,
              null,
              {
                ip: proxyIp,
                port: profile.proxy.port,
                username: profile.proxy.username,
                password: proxyPasswordSecret,
              },
              sentHeaders,
            );
            statusCode = proxied.statusCode;
            statusText = proxied.statusText;
            responseHeaders = proxied.responseHeaders;
            rawText = proxied.body;
          } else {
            const sock = await openHttpProxyTunnel(
              profile.proxy.mode,
              proxyIp,
              profile.proxy.port,
              profile.proxy.username,
              proxyPasswordSecret,
              currentUrl.hostname,
              targetPort,
              12000,
            );
            const proxied = await requestOverSocket(currentUrl, sock, null, sentHeaders);
            statusCode = proxied.statusCode;
            statusText = proxied.statusText;
            responseHeaders = proxied.responseHeaders;
            rawText = proxied.body;
          }
        } else {
          const controller = new AbortController();
          const timer = setTimeout(() => controller.abort(), 12000);
          const upstream = await fetch(currentUrl.toString(), {
            method: 'GET',
            headers: {
              ...sentHeaders,
              'Accept-Encoding': 'gzip, deflate, br',
            },
            redirect: 'manual',
            signal: controller.signal,
          });
          clearTimeout(timer);
          statusCode = upstream.status;
          statusText = upstream.statusText;
          responseHeaders = {};
          upstream.headers.forEach((value, key) => {
            responseHeaders[key] = value;
          });
          rawText = (await upstream.text()).slice(0, MAX_INSPECT_BODY_BYTES);
        }

        finalUrl = currentUrl.toString();
        const loc = responseHeaders['location'];
        if (
          hop < MAX_REDIRECTS &&
          loc &&
          [301, 302, 303, 307, 308].includes(statusCode)
        ) {
          let nextUrl: URL;
          try {
            nextUrl = new URL(loc, currentUrl);
          } catch {
            break;
          }
          if (nextUrl.protocol !== 'http:' && nextUrl.protocol !== 'https:') {
            break;
          }
          currentUrl = nextUrl;
          continue;
        }
        break;
      }

      const elapsedMs = Date.now() - start;
      const contentType = responseHeaders['content-type'] || '';
      let jsonPayload: unknown | null = null;
      let pageTitle = currentUrl.hostname;
      let metaDescription = '';
      let detectedLang = '';
      let textPreview = '';

      if (contentType.includes('application/json')) {
        try {
          jsonPayload = JSON.parse(rawText);
          textPreview = JSON.stringify(jsonPayload, null, 2).slice(0, 4000);
        } catch {
          textPreview = rawText.slice(0, 3500);
        }
      } else {
        const summary = stripHtmlSummary(rawText);
        pageTitle = summary.title || currentUrl.hostname;
        metaDescription = summary.description;
        detectedLang = summary.lang;
        textPreview = summary.textPreview;
      }

      const payload = {
        ok: statusCode >= 200 && statusCode < 400,
        url: parsed.toString(),
        finalUrl,
        statusCode,
        statusText,
        elapsedMs,
        usedProxy,
        proxyHostUsed,
        sentHeaders,
        responseHeaders,
        pageTitle,
        metaDescription,
        detectedLang,
        textPreview,
        jsonPayload,
      };
      if (payload.ok) {
        if (inspectResponseCache.size >= 60) {
          inspectResponseCache.clear();
        }
        inspectResponseCache.set(cacheKey, {
          payload,
          expiresAt: Date.now() + INSPECT_CACHE_TTL_MS,
        });
      }
      res.json(payload);
    } catch (err) {
      res.status(502).json({
        ok: false,
        url: parsed.toString(),
        finalUrl: parsed.toString(),
        statusCode: 0,
        statusText: 'Proxy Tunnel Blocked / Failed',
        elapsedMs: Date.now() - start,
        usedProxy: !isDirect,
        sentHeaders,
        responseHeaders: {},
        pageTitle: parsed.hostname,
        metaDescription: '',
        detectedLang: '',
        textPreview: '',
        jsonPayload: null,
        error: err instanceof Error ? err.message : 'Failed to fetch URL via proxy.',
      });
    }
  });

  if (process.env.NODE_ENV !== 'production') {
    const { createServer: createViteServer } = await import('vite');
    const vite = await createViteServer({
      server: { middlewareMode: true },
      appType: 'spa',
    });
    app.use(vite.middlewares);
  } else {
    const distCandidates = [
      process.env.NEXA_DIST_DIR ? path.resolve(process.env.NEXA_DIST_DIR) : '',
      path.resolve(__dirname, 'dist'),
      path.resolve(__dirname, '..', 'dist'),
    ].filter(Boolean);
    const distDir = distCandidates.find((d) => fs.existsSync(d)) || distCandidates[0];
    app.use('/assets', express.static(path.resolve(distDir, 'assets'), { maxAge: '7d', immutable: true }));
    app.use(express.static(distDir));
    app.get('*', (_req, res) => {
      res.sendFile(path.resolve(distDir, 'index.html'));
    });
  }

  const host = process.env.NEXA_HOST || '0.0.0.0';
  await new Promise<void>((resolve, reject) => {
    const server = app.listen(PORT, host, () => {
      console.log(`NexaBrowser server running on http://${host}:${PORT}`);
      resolve();
    });
    server.on('error', reject);
  });
}

if (process.env.NEXA_SKIP_AUTOSTART !== '1') {
  startServer().catch((err) => {
    console.error('Failed to start NexaBrowser server:', err);
    process.exit(1);
  });
}
