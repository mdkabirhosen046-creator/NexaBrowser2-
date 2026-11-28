export type ProxyMode = 'direct' | 'http' | 'https' | 'socks5';
export type ProxyStatus = 'unchecked' | 'connected' | 'failed';
export type OsType = 'Windows 11' | 'Windows 10' | 'macOS' | 'Linux' | 'Android' | 'iOS';
export type BrowserType = 'Chromium' | 'Chrome' | 'Edge' | 'Firefox' | 'Safari';
export type ProtectionMode = 'noise' | 'real';
export type WebRtcMode = 'forward' | 'replace' | 'real' | 'disabled' | 'disable_udp';
export type ThemeMode = 'dark' | 'light';
export type UiLanguage = 'en' | 'bn' | 'es' | 'de';
export type HumanTypingSpeed = 'careful' | 'natural' | 'fast';
export type InputBehaviorMode = 'typing' | 'paste';

export interface ProxyConfig {
  mode: ProxyMode;
  host: string;
  port: number | null;
  username: string;
  /** Only sent when setting or updating a password; server never returns plaintext password. */
  password?: string;
  hasPassword?: boolean;
  resolvedIp: string;
  country: string;
  countryCode: string;
  region: string;
  city: string;
  isp: string;
  asn: string;
  latitude: number | null;
  longitude: number | null;
  timezone: string;
  status: ProxyStatus;
  latencyMs: number | null;
  lastCheckedAt: string | null;
  checkNote: string;
  fraudScore?: number | null;
  fraudLevel?: 'low' | 'medium' | 'high' | null;
  blacklisted?: boolean;
  isDatacenterOrHosting?: boolean;
  fraudSignals?: string[];
  lastFraudCheckAt?: string | null;
}

export interface SavedProxy {
  id: string;
  label: string;
  mode: 'http' | 'https' | 'socks5';
  host: string;
  port: number;
  username: string;
  password?: string;
  hasPassword?: boolean;
  resolvedIp: string;
  country: string;
  countryCode: string;
  city: string;
  timezone: string;
  isp: string;
  status: ProxyStatus;
  latencyMs: number | null;
  lastCheckedAt: string | null;
  fraudScore?: number | null;
  fraudLevel?: 'low' | 'medium' | 'high' | null;
  blacklisted?: boolean;
  isDatacenterOrHosting?: boolean;
  fraudSignals?: string[];
  lastFraudCheckAt?: string | null;
}

export interface DeviceFingerprint {
  userAgent: string;
  os: OsType;
  osVersion: string;
  browserName: BrowserType;
  browserVersion: string;
  platform: string;
  mobile: boolean;
  deviceModel: string;
  architecture: string;
  bitness: string;
  screenMode: 'random' | 'predefined' | 'custom';
  screenWidth: number;
  screenHeight: number;
  devicePixelRatio: number;
  hardwareConcurrency: number;
  deviceMemory: number;
  maxTouchPoints: number;
  webglVendor: string;
  webglRenderer: string;
  canvasMode: ProtectionMode;
  canvasSeed: string;
  audioMode: ProtectionMode;
  audioSeed: string;
  clientRectsMode: ProtectionMode;
  webrtcMode: WebRtcMode;
  timezoneMode: 'ip' | 'real' | 'custom';
  locationMode: 'ip' | 'custom' | 'block';
  languageMode: 'ip' | 'custom';
  displayLanguageMode: 'language' | 'real' | 'custom';
  displayLanguage: string;
  strictLeakGuard: boolean;
  doNotTrack: 'unspecified' | '1' | '0';
  fonts: string[];
  humanTyping?: HumanTypingConfig;
}

export interface HumanTypingConfig {
  enabled: boolean;
  pasteMode?: InputBehaviorMode;
  speedPreset: 'careful' | 'natural' | 'fast';
  minDelayMs: number;
  maxDelayMs: number;
  punctuationPauseMs: number;
  typoCorrectionRate: number;
}

export interface LocationLocaleConfig {
  autoMatchTimezone: boolean;
  timezone: string;
  autoMatchLanguage: boolean;
  languages: string[];
  acceptLanguage: string;
  autoMatchGeolocation: boolean;
  geoPermission: 'ask' | 'allow' | 'block';
  latitude: number;
  longitude: number;
  accuracy: number;
}

export interface CookieStorageInfo {
  partitionKey: string;
  cookiesCount: number;
  localStorageKeys: number;
  cacheSizeMb: number;
}

export interface BookmarkItem {
  title: string;
  url: string;
}

export interface BrowserProfile {
  id: string;
  serialNumber: number;
  name: string;
  groupId: string;
  platformAccount: string;
  notes: string;
  proxy: ProxyConfig;
  fingerprint: DeviceFingerprint;
  locale: LocationLocaleConfig;
  cookieStorage: CookieStorageInfo;
  extensions: string[];
  bookmarks: BookmarkItem[];
  status: 'active' | 'inactive';
  trashed: boolean;
  createdAt: string;
  lastOpenedAt: string | null;
}

export interface ProfileGroup {
  id: string;
  name: string;
  description: string;
}

export interface ExtensionItem {
  id: string;
  name: string;
  category: string;
  version: string;
  description: string;
  enabledByDefault: boolean;
}

export interface ActivityLogItem {
  id: number;
  action: string;
  targetId: string;
  targetName: string;
  detail: string;
  createdAt: string;
}

export interface AppSettings {
  theme: ThemeMode;
  uiLanguage: UiLanguage;
  strictLeakGuardDefault: boolean;
  accountEmail: string;
}

export interface AuthStatus {
  setupRequired: boolean;
  envPasscodeActive: boolean;
  authenticated: boolean;
  accountEmail: string;
  token?: string;
}

export interface AppStatePayload {
  profiles: BrowserProfile[];
  proxies: SavedProxy[];
  groups: ProfileGroup[];
  extensions: ExtensionItem[];
  activityLogs: ActivityLogItem[];
  settings: AppSettings;
}

export interface ProxyCheckResult {
  reachable: boolean;
  proxyTunnelOk: boolean;
  resolvedIp: string;
  country: string;
  countryCode: string;
  region: string;
  city: string;
  isp: string;
  asn: string;
  latitude: number | null;
  longitude: number | null;
  timezone: string;
  latencyMs: number | null;
  checkNote: string;
}

export interface ConsistencyIssue {
  id: string;
  level: 'ok' | 'warn';
  title: string;
  detail: string;
}

export interface WebInspectResult {
  ok: boolean;
  url: string;
  finalUrl: string;
  statusCode: number;
  statusText: string;
  elapsedMs: number;
  usedProxy: boolean;
  proxyHostUsed?: string;
  sentHeaders: Record<string, string>;
  responseHeaders: Record<string, string>;
  pageTitle: string;
  metaDescription: string;
  detectedLang: string;
  textPreview: string;
  jsonPayload: unknown | null;
  error?: string;
}

export interface IpFraudCheckResult {
  ip: string;
  riskScore: number;
  riskLevel: 'low' | 'medium' | 'high';
  blacklisted: boolean;
  dnsblHits: Array<{ provider: string; listed: boolean; detail: string }>;
  reverseDns: string;
  isp: string;
  asn: string;
  country: string;
  countryCode: string;
  city: string;
  timezone: string;
  isDatacenterOrHosting: boolean;
  signals: Array<{ level: 'ok' | 'warn' | 'risk'; label: string; detail: string }>;
  checkedAt: string;
}

export interface RiskSignalItem {
  id: string;
  category: 'ip' | 'proxy' | 'ua' | 'fingerprint' | 'locale';
  severity: 'high' | 'medium' | 'ok';
  title: string;
  detail: string;
}

export interface ProfileRiskAudit {
  riskScore: number;
  status: 'high' | 'medium' | 'clean';
  highCount: number;
  mediumCount: number;
  items: RiskSignalItem[];
}

export interface NexaDesktopBridge {
  launchProfile: (
    profileConfig: unknown,
  ) => Promise<{ ok: boolean; partition?: string }>;
  stopProfile: (profileId: string) => Promise<{ ok: boolean }>;
  wipeProfileSession: (
    partitionKey: string,
    profileId: string,
  ) => Promise<{ ok: boolean }>;
  getActivePartitions: () => Promise<string[]>;
  humanType: (
    profileId: string,
    text: string,
    options?: Partial<HumanTypingConfig>,
  ) => Promise<{ ok: boolean; typedChars?: number; error?: string }>;
}

declare global {
  interface Window {
    nexaDesktop?: NexaDesktopBridge;
  }
}

