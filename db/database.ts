import fs from 'fs';
import path from 'path';
import crypto from 'crypto';
import { createRequire } from 'module';
import { fileURLToPath } from 'url';
import type {
  ActivityLogItem,
  AppSettings,
  AppStatePayload,
  BrowserProfile,
  ExtensionItem,
  ProfileGroup,
  ProxyConfig,
  SavedProxy,
} from '../src/types/profile.ts';

export interface SqliteStatement {
  get: (...params: unknown[]) => unknown;
  all: (...params: unknown[]) => unknown[];
  run: (...params: unknown[]) => { changes: number; lastInsertRowid?: number | bigint };
}

export interface SqliteDatabase {
  exec: (sql: string) => void;
  prepare: (sql: string) => SqliteStatement;
}

const __filename = fileURLToPath(import.meta.url);
const __dirname = path.dirname(__filename);
const ROOT_DIR = path.resolve(__dirname, '..');
const DATA_DIR = process.env.NEXA_DATA_DIR
  ? path.resolve(process.env.NEXA_DATA_DIR)
  : path.resolve(ROOT_DIR, 'data');
const DB_PATH = path.resolve(DATA_DIR, 'nexabrowser.sqlite');
const SCHEMA_CANDIDATES = [
  process.env.NEXA_SCHEMA_PATH ? path.resolve(process.env.NEXA_SCHEMA_PATH) : '',
  path.resolve(__dirname, 'schema.sql'),
  path.resolve(__dirname, 'db', 'schema.sql'),
  path.resolve(ROOT_DIR, 'db', 'schema.sql'),
].filter(Boolean);
const SCHEMA_PATH = SCHEMA_CANDIDATES.find((p) => fs.existsSync(p)) || SCHEMA_CANDIDATES[0];

if (!DB_PATH.startsWith(DATA_DIR + path.sep)) {
  throw new Error('Invalid SQLite database path.');
}

if (!fs.existsSync(DATA_DIR)) {
  fs.mkdirSync(DATA_DIR, { recursive: true });
}

interface SqlJsStatement {
  bind: (params?: unknown[]) => boolean;
  step: () => boolean;
  getAsObject: () => Record<string, unknown>;
  free: () => boolean;
}

interface SqlJsDatabase {
  exec: (sql: string) => unknown[];
  run: (sql: string, params?: unknown[]) => void;
  prepare: (sql: string) => SqlJsStatement;
  getRowsModified: () => number;
  export: () => Uint8Array;
}

type SqlJsInit = () => Promise<{
  Database: new (data?: Uint8Array) => SqlJsDatabase;
}>;

function normalizeParams(params: unknown[]): unknown[] {
  return params.map((val) => {
    if (val === undefined) return null;
    if (typeof val === 'boolean') return val ? 1 : 0;
    return val;
  });
}

function createSqlJsWrapper(sqlDb: SqlJsDatabase, dbPath: string): SqliteDatabase {
  const persistToDisk = () => {
    const exported = Buffer.from(sqlDb.export());
    const tmpPath = `${dbPath}.tmp`;
    try {
      fs.writeFileSync(tmpPath, exported);
      fs.renameSync(tmpPath, dbPath);
    } catch {
      fs.writeFileSync(dbPath, exported);
    }
  };

  return {
    exec: (sql: string) => {
      sqlDb.exec(sql);
      persistToDisk();
    },
    prepare: (sql: string): SqliteStatement => ({
      get: (...params: unknown[]) => {
        const stmt = sqlDb.prepare(sql);
        try {
          if (params.length > 0) {
            stmt.bind(normalizeParams(params));
          }
          if (!stmt.step()) return undefined;
          return stmt.getAsObject();
        } finally {
          stmt.free();
        }
      },
      all: (...params: unknown[]) => {
        const stmt = sqlDb.prepare(sql);
        try {
          if (params.length > 0) {
            stmt.bind(normalizeParams(params));
          }
          const rows: Array<Record<string, unknown>> = [];
          while (stmt.step()) {
            rows.push(stmt.getAsObject());
          }
          return rows;
        } finally {
          stmt.free();
        }
      },
      run: (...params: unknown[]) => {
        sqlDb.run(sql, normalizeParams(params));
        const changes = sqlDb.getRowsModified();
        persistToDisk();
        return { changes };
      },
    }),
  };
}

export let db: SqliteDatabase = null as unknown as SqliteDatabase;
let initialized = false;

export async function initDatabase(): Promise<void> {
  if (initialized) return;

  const req = createRequire(import.meta.url);
  let opened: SqliteDatabase | null = null;

  if (!process.versions.electron && process.env.NEXA_FORCE_SQLJS !== '1') {
    try {
      const sqliteMod = req('node:sqlite') as {
        DatabaseSync: new (path: string) => SqliteDatabase;
      };
      const nativeDb = new sqliteMod.DatabaseSync(DB_PATH);
      nativeDb.exec('PRAGMA journal_mode = WAL; PRAGMA synchronous = NORMAL; PRAGMA temp_store = MEMORY;');
      opened = nativeDb;
    } catch {
      opened = null;
    }
  }

  if (!opened) {
    // @ts-expect-error -- sql.js/dist/sql-wasm-inline.js has no bundled .d.ts
    const sqlJsMod = (await import('sql.js/dist/sql-wasm-inline.js')) as
      | SqlJsInit
      | { default: SqlJsInit };
    const initSqlJs = typeof sqlJsMod === 'function' ? sqlJsMod : sqlJsMod.default;
    const SQL = await initSqlJs();
    const hasExistingDb = fs.existsSync(DB_PATH) && fs.statSync(DB_PATH).size > 0;
    const existingBytes = hasExistingDb ? new Uint8Array(fs.readFileSync(DB_PATH)) : undefined;
    const sqlDb = new SQL.Database(existingBytes);
    opened = createSqlJsWrapper(sqlDb, DB_PATH);
  }

  db = opened;
  const schemaSql = fs.readFileSync(SCHEMA_PATH, 'utf8');
  db.exec(schemaSql);

  const proxyCols = new Set(
    (db.prepare('PRAGMA table_info(proxies)').all() as Array<{ name: string }>).map((c) => c.name),
  );
  const proxyMigrations: Array<[string, string]> = [
    ['fraud_score', 'ALTER TABLE proxies ADD COLUMN fraud_score INTEGER'],
    ['fraud_level', 'ALTER TABLE proxies ADD COLUMN fraud_level TEXT'],
    ['blacklisted', 'ALTER TABLE proxies ADD COLUMN blacklisted INTEGER NOT NULL DEFAULT 0'],
    ['is_datacenter', 'ALTER TABLE proxies ADD COLUMN is_datacenter INTEGER NOT NULL DEFAULT 0'],
    ['fraud_signals_json', "ALTER TABLE proxies ADD COLUMN fraud_signals_json TEXT NOT NULL DEFAULT '[]'"],
    ['last_fraud_check_at', 'ALTER TABLE proxies ADD COLUMN last_fraud_check_at TEXT'],
  ];
  for (const [col, sql] of proxyMigrations) {
    if (!proxyCols.has(col)) {
      db.exec(sql);
    }
  }

  initialized = true;
}

export const EXTENSIONS_CATALOG: ExtensionItem[] = [
  {
    id: 'ext-cookie-editor',
    name: 'Cookie Workspace Manager',
    category: 'Session',
    version: '1.12.0',
    description: 'Inspect, import, and isolate Netscape/JSON cookies per Chromium partition.',
    enabledByDefault: true,
  },
  {
    id: 'ext-ublock',
    name: 'Tracker & Script Shield',
    category: 'Privacy',
    version: '1.60.0',
    description: 'Blocks third-party telemetry beacons inside profile sessions.',
    enabledByDefault: true,
  },
  {
    id: 'ext-locale-check',
    name: 'Header & Locale Verifier',
    category: 'Developer',
    version: '2.4.1',
    description: 'Audits Accept-Language and navigator.languages alignment.',
    enabledByDefault: false,
  },
  {
    id: 'ext-authenticator',
    name: 'Team 2FA Vault',
    category: 'Security',
    version: '4.0.2',
    description: 'Shared TOTP codes scoped to assigned workspace profiles.',
    enabledByDefault: false,
  },
];

export function hashPassword(password: string, existingSalt?: string): { hash: string; salt: string } {
  const salt = existingSalt || crypto.randomBytes(16).toString('hex');
  const derived = crypto.scryptSync(password, salt, 64).toString('hex');
  return { hash: derived, salt };
}

export function verifyPassword(password: string, expectedHash: string, salt: string): boolean {
  const { hash } = hashPassword(password, salt);
  const a = Buffer.from(hash, 'hex');
  const b = Buffer.from(expectedHash, 'hex');
  if (a.length !== b.length) return false;
  return crypto.timingSafeEqual(a, b);
}

export function seedInitialData(): void {
  const groupCount = db.prepare('SELECT COUNT(*) AS count FROM profile_groups').get() as { count: number };
  const now = new Date().toISOString();

  if (groupCount.count === 0) {
    const insertGroup = db.prepare(
      'INSERT OR IGNORE INTO profile_groups (id, name, description, created_at) VALUES (?, ?, ?, ?)',
    );
    insertGroup.run('grp-ecom', 'E-Commerce Stores', 'Shopify & marketplace storefronts', now);
    insertGroup.run('grp-ads', 'Ad Accounts', 'Regional media buying workspaces', now);
    insertGroup.run('grp-qa', 'Localization QA', 'Regional testing & verification profiles', now);
  }

  const insertSetting = db.prepare('INSERT OR IGNORE INTO app_settings (key, value) VALUES (?, ?)');
  insertSetting.run('theme', 'light');
  insertSetting.run('uiLanguage', 'en');
  insertSetting.run('strictLeakGuardDefault', 'true');

  const profileCount = db.prepare('SELECT COUNT(*) AS count FROM profiles').get() as { count: number };
  const seededRow = db
    .prepare("SELECT value FROM app_settings WHERE key = 'initialSeedDone'")
    .get() as { value?: string } | undefined;
  const userCount = (db.prepare('SELECT COUNT(*) AS count FROM users').get() as { count: number }).count;

  if (profileCount.count === 0 && !seededRow && userCount === 0) {
    const ensureGroup = db.prepare(
      'INSERT OR IGNORE INTO profile_groups (id, name, description, created_at) VALUES (?, ?, ?, ?)',
    );
    ensureGroup.run('grp-ecom', 'E-Commerce Stores', 'Shopify & marketplace storefronts', now);
    ensureGroup.run('grp-ads', 'Ad Accounts', 'Regional media buying workspaces', now);
    ensureGroup.run('grp-qa', 'Localization QA', 'Regional testing & verification profiles', now);

    const insertProxy = db.prepare(
      `INSERT OR IGNORE INTO proxies (
        id, label, mode, host, port, username, password_secret,
        resolved_ip, country, country_code, city, timezone, isp, status, latency_ms, last_checked_at, created_at
      ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`,
    );

    insertProxy.run(
      'prx-us-ny',
      'US East Gateway (Sample)',
      'http',
      '104.28.14.92',
      8080,
      'us_ny_team',
      '',
      '104.28.14.92',
      'United States',
      'US',
      'New York',
      'America/New_York',
      'Cloudflare Edge',
      'connected',
      24,
      now,
      now,
    );
    insertProxy.run(
      'prx-uk-lon',
      'UK London SOCKS5 (Sample)',
      'socks5',
      '185.199.108.153',
      1080,
      'uk_lon_02',
      '',
      '185.199.108.153',
      'United Kingdom',
      'GB',
      'London',
      'Europe/London',
      'Fastly UK Edge',
      'connected',
      38,
      now,
      now,
    );

    const insertProfile = db.prepare(
      `INSERT OR IGNORE INTO profiles (
        id, serial_number, name, group_id, platform_account, notes,
        proxy_json, proxy_password_secret, fingerprint_json, locale_json,
        cookie_storage_json, extensions_json, bookmarks_json, status, trashed, created_at, last_used_at
      ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`,
    );

    const sampleProfiles: Array<{
      id: string;
      serial: number;
      name: string;
      groupId: string;
      platform: string;
      notes: string;
      proxy: ProxyConfig;
      fingerprint: Record<string, unknown>;
      locale: Record<string, unknown>;
      cookieStorage: Record<string, unknown>;
      extensions: string[];
      bookmarks: Array<{ title: string; url: string }>;
      lastUsedAt: string | null;
    }> = [
      {
        id: 'NB-1001',
        serial: 1001,
        name: 'US Storefront — New York',
        groupId: 'grp-ecom',
        platform: 'Shopify Admin',
        notes: 'Isolated Chromium partition for US storefront operations.',
        proxy: {
          mode: 'http',
          host: '104.28.14.92',
          port: 8080,
          username: 'us_ny_team',
          hasPassword: false,
          resolvedIp: '104.28.14.92',
          country: 'United States',
          countryCode: 'US',
          region: 'New York',
          city: 'New York',
          isp: 'Cloudflare Edge',
          asn: 'AS13335',
          latitude: 40.7128,
          longitude: -74.006,
          timezone: 'America/New_York',
          status: 'connected',
          latencyMs: 24,
          lastCheckedAt: now,
          checkNote: 'GeoIP synced to New York, US',
        },
        fingerprint: {
          userAgent:
            'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/142.0.7444.59 Safari/537.36',
          os: 'Windows 11',
          osVersion: '10.0',
          browserName: 'Chromium',
          browserVersion: '142.0.7444.59',
          platform: 'Win32',
          mobile: false,
          deviceModel: 'Windows x64 Desktop',
          architecture: 'x86',
          bitness: '64',
          screenMode: 'predefined',
          screenWidth: 1920,
          screenHeight: 1080,
          devicePixelRatio: 1,
          hardwareConcurrency: 8,
          deviceMemory: 8,
          maxTouchPoints: 0,
          webglVendor: 'Google Inc. (NVIDIA)',
          webglRenderer: 'ANGLE (NVIDIA, NVIDIA GeForce RTX 3060 Direct3D11 vs_5_0 ps_5_0, D3D11)',
          canvasMode: 'noise',
          canvasSeed: 'cnv_8a1f9c2201',
          audioMode: 'noise',
          audioSeed: 'aud_74d2b11c09',
          clientRectsMode: 'noise',
          webrtcMode: 'disabled',
          timezoneMode: 'ip',
          locationMode: 'ip',
          languageMode: 'ip',
          displayLanguageMode: 'language',
          displayLanguage: 'en-US',
          strictLeakGuard: true,
          doNotTrack: 'unspecified',
          fonts: ['Arial', 'Calibri', 'Consolas', 'Segoe UI', 'Tahoma', 'Times New Roman', 'Verdana'],
        },
        locale: {
          autoMatchTimezone: true,
          timezone: 'America/New_York',
          autoMatchLanguage: true,
          languages: ['en-US', 'en'],
          acceptLanguage: 'en-US,en;q=0.9',
          autoMatchGeolocation: true,
          geoPermission: 'ask',
          latitude: 40.7128,
          longitude: -74.006,
          accuracy: 35,
        },
        cookieStorage: {
          partitionKey: 'persist:nb-1001',
          cookiesCount: 18,
          localStorageKeys: 9,
          cacheSizeMb: 42.5,
        },
        extensions: ['ext-cookie-editor', 'ext-ublock'],
        bookmarks: [{ title: 'HTTPBin Echo', url: 'https://httpbin.org/anything' }],
        lastUsedAt: now,
      },
      {
        id: 'NB-1002',
        serial: 1002,
        name: 'London Media Studio — Mac M2',
        groupId: 'grp-ads',
        platform: 'Meta Ads Manager',
        notes: 'UK media workspace on macOS Chromium partition.',
        proxy: {
          mode: 'socks5',
          host: '185.199.108.153',
          port: 1080,
          username: 'uk_lon_02',
          hasPassword: false,
          resolvedIp: '185.199.108.153',
          country: 'United Kingdom',
          countryCode: 'GB',
          region: 'England',
          city: 'London',
          isp: 'Fastly UK Edge',
          asn: 'AS54113',
          latitude: 51.5072,
          longitude: -0.1276,
          timezone: 'Europe/London',
          status: 'connected',
          latencyMs: 38,
          lastCheckedAt: now,
          checkNote: 'GeoIP synced to London, GB',
        },
        fingerprint: {
          userAgent:
            'Mozilla/5.0 (Macintosh; Intel Mac OS X 10_15_7) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/131.0.0.0 Safari/537.36',
          os: 'macOS',
          osVersion: '14.6.1',
          browserName: 'Chrome',
          browserVersion: '131.0.0.0',
          platform: 'MacIntel',
          mobile: false,
          deviceModel: 'MacBook Pro (Apple M2)',
          architecture: 'arm',
          bitness: '64',
          screenMode: 'predefined',
          screenWidth: 1512,
          screenHeight: 982,
          devicePixelRatio: 2,
          hardwareConcurrency: 8,
          deviceMemory: 16,
          maxTouchPoints: 0,
          webglVendor: 'Google Inc. (Apple)',
          webglRenderer: 'ANGLE (Apple, ANGLE Metal Renderer: Apple M2, Unspecified Version)',
          canvasMode: 'noise',
          canvasSeed: 'cnv_99e3a41d80',
          audioMode: 'noise',
          audioSeed: 'aud_12e4f88b31',
          clientRectsMode: 'noise',
          webrtcMode: 'disable_udp',
          timezoneMode: 'ip',
          locationMode: 'ip',
          languageMode: 'ip',
          displayLanguageMode: 'language',
          displayLanguage: 'en-GB',
          strictLeakGuard: true,
          doNotTrack: 'unspecified',
          fonts: ['Arial', 'Avenir', 'Helvetica Neue', 'Menlo', 'Monaco', 'SF Pro Display'],
        },
        locale: {
          autoMatchTimezone: true,
          timezone: 'Europe/London',
          autoMatchLanguage: true,
          languages: ['en-GB', 'en'],
          acceptLanguage: 'en-GB,en;q=0.9,en-US;q=0.8',
          autoMatchGeolocation: true,
          geoPermission: 'allow',
          latitude: 51.5072,
          longitude: -0.1276,
          accuracy: 40,
        },
        cookieStorage: {
          partitionKey: 'persist:nb-1002',
          cookiesCount: 24,
          localStorageKeys: 12,
          cacheSizeMb: 61.2,
        },
        extensions: ['ext-cookie-editor', 'ext-authenticator'],
        bookmarks: [{ title: 'Example Verification', url: 'https://example.com' }],
        lastUsedAt: null,
      },
      {
        id: 'NB-1003',
        serial: 1003,
        name: 'Frankfurt Localization QA',
        groupId: 'grp-qa',
        platform: 'EU Store QA',
        notes: 'Verifies German Accept-Language and Europe/Berlin timezone.',
        proxy: {
          mode: 'http',
          host: '195.201.40.12',
          port: 3128,
          username: 'de_fra_qa',
          hasPassword: false,
          resolvedIp: '195.201.40.12',
          country: 'Germany',
          countryCode: 'DE',
          region: 'Hesse',
          city: 'Frankfurt',
          isp: 'Hetzner Online GmbH',
          asn: 'AS24940',
          latitude: 50.1109,
          longitude: 8.6821,
          timezone: 'Europe/Berlin',
          status: 'unchecked',
          latencyMs: null,
          lastCheckedAt: null,
          checkNote: 'Awaiting live proxy test',
        },
        fingerprint: {
          userAgent: 'Mozilla/5.0 (X11; Linux x86_64; rv:132.0) Gecko/20100101 Firefox/132.0',
          os: 'Linux',
          osVersion: '6.8',
          browserName: 'Firefox',
          browserVersion: '132.0',
          platform: 'Linux x86_64',
          mobile: false,
          deviceModel: 'Linux Desktop x86_64',
          architecture: 'x86',
          bitness: '64',
          screenMode: 'predefined',
          screenWidth: 1920,
          screenHeight: 1080,
          devicePixelRatio: 1,
          hardwareConcurrency: 8,
          deviceMemory: 16,
          maxTouchPoints: 0,
          webglVendor: 'Mesa',
          webglRenderer: 'Mesa Intel(R) UHD Graphics 770 (ADL-S GT1)',
          canvasMode: 'noise',
          canvasSeed: 'cnv_5f21c09e12',
          audioMode: 'noise',
          audioSeed: 'aud_04a8c32e77',
          clientRectsMode: 'noise',
          webrtcMode: 'disabled',
          timezoneMode: 'ip',
          locationMode: 'ip',
          languageMode: 'ip',
          displayLanguageMode: 'language',
          displayLanguage: 'de-DE',
          strictLeakGuard: true,
          doNotTrack: '1',
          fonts: ['DejaVu Sans', 'Liberation Sans', 'Noto Sans', 'Ubuntu'],
        },
        locale: {
          autoMatchTimezone: true,
          timezone: 'Europe/Berlin',
          autoMatchLanguage: true,
          languages: ['de-DE', 'de', 'en-US', 'en'],
          acceptLanguage: 'de-DE,de;q=0.9,en-US;q=0.8,en;q=0.7',
          autoMatchGeolocation: true,
          geoPermission: 'ask',
          latitude: 50.1109,
          longitude: 8.6821,
          accuracy: 50,
        },
        cookieStorage: {
          partitionKey: 'persist:nb-1003',
          cookiesCount: 7,
          localStorageKeys: 4,
          cacheSizeMb: 18.4,
        },
        extensions: ['ext-locale-check'],
        bookmarks: [{ title: 'Example.com', url: 'https://example.com' }],
        lastUsedAt: null,
      },
    ];

    for (const item of sampleProfiles) {
      const groupExists = db
        .prepare('SELECT id FROM profile_groups WHERE id = ?')
        .get(item.groupId) as { id?: string } | undefined;
      const fallbackGroup = (
        db.prepare('SELECT id FROM profile_groups ORDER BY created_at ASC LIMIT 1').get() as
          | { id?: string }
          | undefined
      )?.id;
      const safeGroupId = groupExists?.id || fallbackGroup || 'grp-ecom';

      insertProfile.run(
        item.id,
        item.serial,
        item.name,
        safeGroupId,
        item.platform,
        item.notes,
        JSON.stringify(item.proxy),
        '',
        JSON.stringify(item.fingerprint),
        JSON.stringify(item.locale),
        JSON.stringify(item.cookieStorage),
        JSON.stringify(item.extensions),
        JSON.stringify(item.bookmarks),
        'inactive',
        0,
        now,
        item.lastUsedAt,
      );
    }

    recordActivity('SYSTEM_INIT', 'NexaBrowser', 'Workspace Ready', 'SQLite profile database initialized with 3 workspace profiles.');
  }

  db.prepare(
    "INSERT INTO app_settings (key, value) VALUES ('initialSeedDone', '1') ON CONFLICT(key) DO UPDATE SET value = excluded.value",
  ).run();
}

export function recordActivity(action: string, targetId: string, targetName: string, detail: string): void {
  db.prepare(
    'INSERT INTO activity_logs (action, target_id, target_name, detail, created_at) VALUES (?, ?, ?, ?, ?)',
  ).run(action, targetId, targetName, detail, new Date().toISOString());
}

export function getSettings(): AppSettings {
  const rows = db.prepare('SELECT key, value FROM app_settings').all() as Array<{ key: string; value: string }>;
  const map: Record<string, string> = {};
  for (const r of rows) map[r.key] = r.value;
  const userRow = db.prepare('SELECT email FROM users LIMIT 1').get() as { email?: string } | undefined;

  return {
    theme: map.theme === 'light' ? 'light' : 'dark',
    uiLanguage:
      map.uiLanguage === 'bn' || map.uiLanguage === 'es' || map.uiLanguage === 'de'
        ? map.uiLanguage
        : 'en',
    strictLeakGuardDefault: map.strictLeakGuardDefault !== 'false',
    accountEmail: userRow?.email || 'workspace@nexabrowser.local',
  };
}

export function updateSetting(key: string, value: string): void {
  db.prepare(
    'INSERT INTO app_settings (key, value) VALUES (?, ?) ON CONFLICT(key) DO UPDATE SET value = excluded.value',
  ).run(key, value);
}

function mapProfileRow(row: Record<string, unknown>): BrowserProfile {
  const proxyRaw = JSON.parse(String(row.proxy_json || '{}')) as ProxyConfig;
  const hasSecret = Boolean(String(row.proxy_password_secret || '').length);
  // NEVER expose proxy password in API output
  const safeProxy: ProxyConfig = {
    ...proxyRaw,
    password: '',
    hasPassword: hasSecret,
  };

  return {
    id: String(row.id),
    serialNumber: Number(row.serial_number),
    name: String(row.name),
    groupId: String(row.group_id),
    platformAccount: String(row.platform_account || 'General'),
    notes: String(row.notes || ''),
    proxy: safeProxy,
    fingerprint: JSON.parse(String(row.fingerprint_json || '{}')),
    locale: JSON.parse(String(row.locale_json || '{}')),
    cookieStorage: JSON.parse(String(row.cookie_storage_json || '{}')),
    extensions: JSON.parse(String(row.extensions_json || '[]')),
    bookmarks: JSON.parse(String(row.bookmarks_json || '[]')),
    status: row.status === 'active' ? 'active' : 'inactive',
    trashed: Number(row.trashed) === 1,
    createdAt: String(row.created_at),
    lastOpenedAt: row.last_used_at ? String(row.last_used_at) : null,
  };
}

export function getProfileByIdWithSecret(id: string): {
  profile: BrowserProfile;
  proxyPasswordSecret: string;
} | null {
  const row = db.prepare('SELECT * FROM profiles WHERE id = ?').get(id) as
    | Record<string, unknown>
    | undefined;
  if (!row) return null;
  return {
    profile: mapProfileRow(row),
    proxyPasswordSecret: decryptVaultSecret(String(row.proxy_password_secret || '')),
  };
}

export function getFullState(): AppStatePayload {
  const groupRows = db
    .prepare('SELECT id, name, description FROM profile_groups ORDER BY created_at ASC')
    .all() as Array<{ id: string; name: string; description: string }>;

  const proxyRows = db
    .prepare('SELECT * FROM proxies ORDER BY created_at DESC')
    .all() as Array<Record<string, unknown>>;
  const proxies: SavedProxy[] = proxyRows.map((r) => ({
    id: String(r.id),
    label: String(r.label),
    mode: (String(r.mode) as 'http' | 'https' | 'socks5') || 'http',
    host: String(r.host),
    port: Number(r.port),
    username: String(r.username || ''),
    password: '', // NEVER expose saved proxy password
    hasPassword: Boolean(String(r.password_secret || '').length),
    resolvedIp: String(r.resolved_ip || ''),
    country: String(r.country || ''),
    countryCode: String(r.country_code || 'US'),
    city: String(r.city || ''),
    timezone: String(r.timezone || 'UTC'),
    isp: String(r.isp || ''),
    status: (String(r.status) as 'unchecked' | 'connected' | 'failed') || 'unchecked',
    latencyMs: r.latency_ms === null || r.latency_ms === undefined ? null : Number(r.latency_ms),
    lastCheckedAt: r.last_checked_at ? String(r.last_checked_at) : null,
    fraudScore: r.fraud_score === null || r.fraud_score === undefined ? null : Number(r.fraud_score),
    fraudLevel:
      r.fraud_level === 'low' || r.fraud_level === 'medium' || r.fraud_level === 'high'
        ? r.fraud_level
        : null,
    blacklisted: Number(r.blacklisted || 0) === 1,
    isDatacenterOrHosting: Number(r.is_datacenter || 0) === 1,
    fraudSignals: (() => {
      try {
        const arr = JSON.parse(String(r.fraud_signals_json || '[]'));
        return Array.isArray(arr) ? arr.map(String) : [];
      } catch {
        return [];
      }
    })(),
    lastFraudCheckAt: r.last_fraud_check_at ? String(r.last_fraud_check_at) : null,
  }));

  const profileRows = db
    .prepare('SELECT * FROM profiles ORDER BY serial_number DESC')
    .all() as Array<Record<string, unknown>>;
  const profiles = profileRows.map(mapProfileRow);

  const logRows = db
    .prepare('SELECT id, action, target_id, target_name, detail, created_at FROM activity_logs ORDER BY id DESC LIMIT 40')
    .all() as Array<Record<string, unknown>>;
  const activityLogs: ActivityLogItem[] = logRows.map((l) => ({
    id: Number(l.id),
    action: String(l.action),
    targetId: String(l.target_id),
    targetName: String(l.target_name),
    detail: String(l.detail),
    createdAt: String(l.created_at),
  }));

  return {
    profiles,
    proxies,
    groups: groupRows,
    extensions: EXTENSIONS_CATALOG,
    activityLogs,
    settings: getSettings(),
  };
}

export function getOrCreateSessionSecret(): string {
  const row = db
    .prepare("SELECT value FROM app_settings WHERE key = 'sessionSecret'")
    .get() as { value?: string } | undefined;
  if (row?.value && row.value.length >= 32) {
    return row.value;
  }
  const secret = crypto.randomBytes(32).toString('hex');
  db.prepare(
    'INSERT INTO app_settings (key, value) VALUES (?, ?) ON CONFLICT(key) DO UPDATE SET value = excluded.value',
  ).run('sessionSecret', secret);
  return secret;
}

function getVaultEncryptionKey(): Buffer {
  const source = (process.env.NEXA_VAULT_KEY || '').trim() || getOrCreateSessionSecret();
  return crypto.createHash('sha256').update(`nexa-vault-v1:${source}`).digest();
}

export function encryptVaultSecret(plaintext: string): string {
  if (!plaintext) return '';
  if (plaintext.startsWith('enc:v1:')) return plaintext;
  const key = getVaultEncryptionKey();
  const iv = crypto.randomBytes(12);
  const cipher = crypto.createCipheriv('aes-256-gcm', key, iv);
  const encrypted = Buffer.concat([cipher.update(plaintext, 'utf8'), cipher.final()]);
  const tag = cipher.getAuthTag();
  return `enc:v1:${iv.toString('base64')}:${tag.toString('base64')}:${encrypted.toString('base64')}`;
}

export function decryptVaultSecret(stored: string): string {
  if (!stored) return '';
  if (!stored.startsWith('enc:v1:')) return stored;
  const parts = stored.split(':');
  if (parts.length !== 5) return '';
  try {
    const iv = Buffer.from(parts[2], 'base64');
    const tag = Buffer.from(parts[3], 'base64');
    const ciphertext = Buffer.from(parts[4], 'base64');
    const decipher = crypto.createDecipheriv('aes-256-gcm', getVaultEncryptionKey(), iv);
    decipher.setAuthTag(tag);
    return Buffer.concat([decipher.update(ciphertext), decipher.final()]).toString('utf8');
  } catch {
    return '';
  }
}

export function getSessionMinIat(): number {
  const row = db
    .prepare("SELECT value FROM app_settings WHERE key = 'sessionMinIat'")
    .get() as { value?: string } | undefined;
  const parsed = Number(row?.value || 0);
  return Number.isFinite(parsed) ? parsed : 0;
}

export function bumpSessionEpoch(): number {
  const ts = Date.now();
  db.prepare(
    'INSERT INTO app_settings (key, value) VALUES (?, ?) ON CONFLICT(key) DO UPDATE SET value = excluded.value',
  ).run('sessionMinIat', String(ts));
  return ts;
}

