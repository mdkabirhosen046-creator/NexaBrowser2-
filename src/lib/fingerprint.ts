import type {
  BrowserProfile,
  BrowserType,
  ConsistencyIssue,
  DeviceFingerprint,
  HumanTypingConfig,
  LocationLocaleConfig,
  OsType,
  ProfileRiskAudit,
  ProxyMode,
  RiskSignalItem,
} from '../types/profile';

export interface CountryLocaleMeta {
  code: string;
  name: string;
  languages: string[];
  acceptLanguage: string;
  defaultTimezone: string;
  defaultCity: string;
  latitude: number;
  longitude: number;
}

export const COUNTRY_LOCALE_MAP: Record<string, CountryLocaleMeta> = {
  US: {
    code: 'US',
    name: 'United States',
    languages: ['en-US', 'en'],
    acceptLanguage: 'en-US,en;q=0.9',
    defaultTimezone: 'America/New_York',
    defaultCity: 'New York',
    latitude: 40.7128,
    longitude: -74.006,
  },
  GB: {
    code: 'GB',
    name: 'United Kingdom',
    languages: ['en-GB', 'en'],
    acceptLanguage: 'en-GB,en;q=0.9,en-US;q=0.8',
    defaultTimezone: 'Europe/London',
    defaultCity: 'London',
    latitude: 51.5072,
    longitude: -0.1276,
  },
  CA: {
    code: 'CA',
    name: 'Canada',
    languages: ['en-CA', 'en', 'fr-CA'],
    acceptLanguage: 'en-CA,en;q=0.9,fr-CA;q=0.7',
    defaultTimezone: 'America/Toronto',
    defaultCity: 'Toronto',
    latitude: 43.6532,
    longitude: -79.3832,
  },
  AU: {
    code: 'AU',
    name: 'Australia',
    languages: ['en-AU', 'en'],
    acceptLanguage: 'en-AU,en;q=0.9',
    defaultTimezone: 'Australia/Sydney',
    defaultCity: 'Sydney',
    latitude: -33.8688,
    longitude: 151.2093,
  },
  DE: {
    code: 'DE',
    name: 'Germany',
    languages: ['de-DE', 'de', 'en-US', 'en'],
    acceptLanguage: 'de-DE,de;q=0.9,en-US;q=0.8,en;q=0.7',
    defaultTimezone: 'Europe/Berlin',
    defaultCity: 'Frankfurt',
    latitude: 50.1109,
    longitude: 8.6821,
  },
  FR: {
    code: 'FR',
    name: 'France',
    languages: ['fr-FR', 'fr', 'en-US', 'en'],
    acceptLanguage: 'fr-FR,fr;q=0.9,en-US;q=0.8,en;q=0.7',
    defaultTimezone: 'Europe/Paris',
    defaultCity: 'Paris',
    latitude: 48.8566,
    longitude: 2.3522,
  },
  ES: {
    code: 'ES',
    name: 'Spain',
    languages: ['es-ES', 'es', 'en-US'],
    acceptLanguage: 'es-ES,es;q=0.9,en-US;q=0.8',
    defaultTimezone: 'Europe/Madrid',
    defaultCity: 'Madrid',
    latitude: 40.4168,
    longitude: -3.7038,
  },
  IT: {
    code: 'IT',
    name: 'Italy',
    languages: ['it-IT', 'it', 'en-US'],
    acceptLanguage: 'it-IT,it;q=0.9,en-US;q=0.8',
    defaultTimezone: 'Europe/Rome',
    defaultCity: 'Milan',
    latitude: 45.4642,
    longitude: 9.19,
  },
  NL: {
    code: 'NL',
    name: 'Netherlands',
    languages: ['nl-NL', 'nl', 'en-US', 'en'],
    acceptLanguage: 'nl-NL,nl;q=0.9,en-US;q=0.8,en;q=0.7',
    defaultTimezone: 'Europe/Amsterdam',
    defaultCity: 'Amsterdam',
    latitude: 52.3676,
    longitude: 4.9041,
  },
  BD: {
    code: 'BD',
    name: 'Bangladesh',
    languages: ['bn-BD', 'bn', 'en-US', 'en'],
    acceptLanguage: 'bn-BD,bn;q=0.9,en-US;q=0.8,en;q=0.7',
    defaultTimezone: 'Asia/Dhaka',
    defaultCity: 'Dhaka',
    latitude: 23.8103,
    longitude: 90.4125,
  },
  IN: {
    code: 'IN',
    name: 'India',
    languages: ['en-IN', 'hi-IN', 'en'],
    acceptLanguage: 'en-IN,hi-IN;q=0.9,en;q=0.8',
    defaultTimezone: 'Asia/Kolkata',
    defaultCity: 'Mumbai',
    latitude: 19.076,
    longitude: 72.8777,
  },
  SG: {
    code: 'SG',
    name: 'Singapore',
    languages: ['en-SG', 'en', 'zh-SG'],
    acceptLanguage: 'en-SG,en;q=0.9,zh-SG;q=0.7',
    defaultTimezone: 'Asia/Singapore',
    defaultCity: 'Singapore',
    latitude: 1.3521,
    longitude: 103.8198,
  },
  JP: {
    code: 'JP',
    name: 'Japan',
    languages: ['ja-JP', 'ja', 'en-US'],
    acceptLanguage: 'ja-JP,ja;q=0.9,en-US;q=0.7',
    defaultTimezone: 'Asia/Tokyo',
    defaultCity: 'Tokyo',
    latitude: 35.6762,
    longitude: 139.6503,
  },
  KR: {
    code: 'KR',
    name: 'South Korea',
    languages: ['ko-KR', 'ko', 'en-US'],
    acceptLanguage: 'ko-KR,ko;q=0.9,en-US;q=0.7',
    defaultTimezone: 'Asia/Seoul',
    defaultCity: 'Seoul',
    latitude: 37.5665,
    longitude: 126.978,
  },
  BR: {
    code: 'BR',
    name: 'Brazil',
    languages: ['pt-BR', 'pt', 'en-US'],
    acceptLanguage: 'pt-BR,pt;q=0.9,en-US;q=0.7',
    defaultTimezone: 'America/Sao_Paulo',
    defaultCity: 'Sao Paulo',
    latitude: -23.5505,
    longitude: -46.6333,
  },
  AE: {
    code: 'AE',
    name: 'United Arab Emirates',
    languages: ['ar-AE', 'ar', 'en-US', 'en'],
    acceptLanguage: 'ar-AE,ar;q=0.9,en-US;q=0.8,en;q=0.7',
    defaultTimezone: 'Asia/Dubai',
    defaultCity: 'Dubai',
    latitude: 25.2048,
    longitude: 55.2708,
  },
  TR: {
    code: 'TR',
    name: 'Turkey',
    languages: ['tr-TR', 'tr', 'en-US'],
    acceptLanguage: 'tr-TR,tr;q=0.9,en-US;q=0.7',
    defaultTimezone: 'Europe/Istanbul',
    defaultCity: 'Istanbul',
    latitude: 41.0082,
    longitude: 28.9784,
  },
  PL: {
    code: 'PL',
    name: 'Poland',
    languages: ['pl-PL', 'pl', 'en-US'],
    acceptLanguage: 'pl-PL,pl;q=0.9,en-US;q=0.7',
    defaultTimezone: 'Europe/Warsaw',
    defaultCity: 'Warsaw',
    latitude: 52.2297,
    longitude: 21.0122,
  },
};

export function resolveLocaleFromGeo(
  countryCode: string,
  resolvedTimezone?: string,
  latitude?: number | null,
  longitude?: number | null,
): {
  timezone: string;
  languages: string[];
  acceptLanguage: string;
  latitude: number;
  longitude: number;
} {
  const code = (countryCode || 'US').toUpperCase();
  const meta = COUNTRY_LOCALE_MAP[code] || {
    code,
    name: code,
    languages: [`en-${code}`, 'en-US', 'en'],
    acceptLanguage: `en-${code},en-US;q=0.9,en;q=0.8`,
    defaultTimezone: resolvedTimezone || 'UTC',
    defaultCity: '',
    latitude: 0,
    longitude: 0,
  };

  return {
    timezone: resolvedTimezone || meta.defaultTimezone,
    languages: meta.languages,
    acceptLanguage: meta.acceptLanguage,
    latitude: typeof latitude === 'number' ? latitude : meta.latitude,
    longitude: typeof longitude === 'number' ? longitude : meta.longitude,
  };
}

export interface UaPreset {
  id: string;
  label: string;
  os: OsType;
  browser: BrowserType;
  userAgent: string;
}

export const UA_PRESETS: UaPreset[] = [
  {
    id: 'win11-chromium142',
    label: 'Windows 11 · Chromium 142',
    os: 'Windows 11',
    browser: 'Chromium',
    userAgent:
      'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/142.0.7444.59 Safari/537.36',
  },
  {
    id: 'win11-chrome131',
    label: 'Windows 11 · Chrome 131',
    os: 'Windows 11',
    browser: 'Chrome',
    userAgent:
      'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/131.0.0.0 Safari/537.36',
  },
  {
    id: 'win11-edge131',
    label: 'Windows 11 · Edge 131',
    os: 'Windows 11',
    browser: 'Edge',
    userAgent:
      'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/131.0.0.0 Safari/537.36 Edg/131.0.0.0',
  },
  {
    id: 'mac-chrome131',
    label: 'macOS Sonoma · Chrome 131',
    os: 'macOS',
    browser: 'Chrome',
    userAgent:
      'Mozilla/5.0 (Macintosh; Intel Mac OS X 10_15_7) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/131.0.0.0 Safari/537.36',
  },
  {
    id: 'mac-safari18',
    label: 'macOS Sequoia · Safari 18',
    os: 'macOS',
    browser: 'Safari',
    userAgent:
      'Mozilla/5.0 (Macintosh; Intel Mac OS X 10_15_7) AppleWebKit/605.1.15 (KHTML, like Gecko) Version/18.1 Safari/605.1.15',
  },
  {
    id: 'linux-firefox132',
    label: 'Ubuntu Linux · Firefox 132',
    os: 'Linux',
    browser: 'Firefox',
    userAgent: 'Mozilla/5.0 (X11; Linux x86_64; rv:132.0) Gecko/20100101 Firefox/132.0',
  },
  {
    id: 'android14-s24',
    label: 'Android 14 · Galaxy S24 Chrome',
    os: 'Android',
    browser: 'Chrome',
    userAgent:
      'Mozilla/5.0 (Linux; Android 14; SM-S928B) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/131.0.6778.81 Mobile Safari/537.36',
  },
  {
    id: 'ios17-iphone15',
    label: 'iOS 17 · iPhone 15 Pro Safari',
    os: 'iOS',
    browser: 'Safari',
    userAgent:
      'Mozilla/5.0 (iPhone; CPU iPhone OS 17_6 like Mac OS X) AppleWebKit/605.1.15 (KHTML, like Gecko) Version/17.6 Mobile/15E148 Safari/604.1',
  },
];

const WINDOWS_FONTS = [
  'Arial',
  'Calibri',
  'Cambria',
  'Consolas',
  'Courier New',
  'Georgia',
  'Segoe UI',
  'Tahoma',
  'Times New Roman',
  'Trebuchet MS',
  'Verdana',
];

const MAC_FONTS = [
  'American Typewriter',
  'Andale Mono',
  'Arial',
  'Avenir',
  'Courier New',
  'Georgia',
  'Helvetica Neue',
  'Menlo',
  'Monaco',
  'SF Pro Display',
  'Times New Roman',
];

const LINUX_FONTS = [
  'Bitstream Vera Sans',
  'DejaVu Sans',
  'DejaVu Serif',
  'Liberation Mono',
  'Liberation Sans',
  'Noto Sans',
  'Ubuntu',
];

const MOBILE_FONTS = ['Roboto', 'Noto Sans', 'Droid Sans', 'Helvetica Neue', 'SF Pro Text'];

function randomHexSeed(len = 10): string {
  const chars = '0123456789abcdef';
  let out = '';
  for (let i = 0; i < len; i += 1) {
    out += chars[Math.floor(Math.random() * chars.length)];
  }
  return out;
}

export function looksLikeUserAgent(input: string): boolean {
  const trimmed = (input || '').trim();
  if (trimmed.length < 18) return false;
  return (
    /^(Mozilla|Opera|Dalvik)\//i.test(trimmed) ||
    /(AppleWebKit|Chrome|Firefox|Safari|Gecko|Edg|OPR|SamsungBrowser)\/\d/i.test(trimmed) ||
    /(Windows NT \d|Intel Mac OS X|Linux; Android|iPhone; CPU|iPad; CPU|FBAN\/|Instagram\s)/i.test(
      trimmed,
    )
  );
}

export function synthesizeDeviceFromUserAgent(
  ua: string,
  existing?: Partial<DeviceFingerprint>,
): DeviceFingerprint {
  const trimmed = (ua || '').trim() || UA_PRESETS[0].userAgent;

  let os: OsType = 'Windows 11';
  let osVersion = '10.0';
  let platform = 'Win32';
  let mobile = false;
  let deviceModel = 'Desktop Workstation';
  let architecture = 'x86';
  let bitness = '64';
  let screenWidth = 1920;
  let screenHeight = 1080;
  let devicePixelRatio = 1;
  let hardwareConcurrency = 8;
  let deviceMemory = 8;
  let maxTouchPoints = 0;
  let webglVendor = 'Google Inc. (NVIDIA)';
  let webglRenderer =
    'ANGLE (NVIDIA, NVIDIA GeForce RTX 3060 (0x00002504) Direct3D11 vs_5_0 ps_5_0, D3D11)';
  let fonts = WINDOWS_FONTS;

  if (/iPhone/i.test(trimmed)) {
    os = 'iOS';
    const m = trimmed.match(/iPhone OS (\d+[_\d]*)/i);
    osVersion = m ? m[1].replace(/_/g, '.') : '17.6';
    platform = 'iPhone';
    mobile = true;
    deviceModel = 'iPhone 15 Pro';
    architecture = 'arm';
    screenWidth = 393;
    screenHeight = 852;
    devicePixelRatio = 3;
    hardwareConcurrency = 6;
    deviceMemory = 8;
    maxTouchPoints = 5;
    webglVendor = 'Apple Inc.';
    webglRenderer = 'Apple GPU';
    fonts = MOBILE_FONTS;
  } else if (/iPad/i.test(trimmed)) {
    os = 'iOS';
    const m = trimmed.match(/OS (\d+[_\d]*)/i);
    osVersion = m ? m[1].replace(/_/g, '.') : '17.6';
    platform = 'iPad';
    mobile = true;
    deviceModel = 'iPad Pro';
    architecture = 'arm';
    screenWidth = 1024;
    screenHeight = 1366;
    devicePixelRatio = 2;
    hardwareConcurrency = 8;
    deviceMemory = 8;
    maxTouchPoints = 5;
    webglVendor = 'Apple Inc.';
    webglRenderer = 'Apple GPU';
    fonts = MOBILE_FONTS;
  } else if (/Android/i.test(trimmed)) {
    os = 'Android';
    const verMatch = trimmed.match(/Android\s([\d.]+)/i);
    osVersion = verMatch ? verMatch[1] : '14';
    const modelMatch = trimmed.match(/Android\s[\d.]+;\s([^;)]+)/i);
    const rawModel = modelMatch ? modelMatch[1].replace(/\s+Build\/.*/i, '').trim() : 'SM-S928B';
    deviceModel = !rawModel || rawModel.toUpperCase() === 'K' ? 'Android Mobile' : rawModel;
    platform = 'Linux armv8l';
    mobile = /Mobile/i.test(trimmed) || !/Tablet/i.test(trimmed);
    architecture = 'arm';
    screenWidth = 412;
    screenHeight = 915;
    devicePixelRatio = 2.625;
    hardwareConcurrency = 8;
    deviceMemory = 8;
    maxTouchPoints = 5;
    webglVendor = 'Qualcomm';
    webglRenderer = 'Adreno (TM) 740';
    fonts = MOBILE_FONTS;
  } else if (/Macintosh|Mac OS X/i.test(trimmed)) {
    os = 'macOS';
    const macVer = trimmed.match(/Mac OS X\s([\d_]+)/i);
    osVersion = macVer ? macVer[1].replace(/_/g, '.') : '14.6.1';
    platform = 'MacIntel';
    mobile = false;
    deviceModel = 'MacBook Pro (Apple M2)';
    architecture = 'arm';
    screenWidth = 1512;
    screenHeight = 982;
    devicePixelRatio = 2;
    hardwareConcurrency = 8;
    deviceMemory = 16;
    maxTouchPoints = 0;
    webglVendor = 'Google Inc. (Apple)';
    webglRenderer = 'ANGLE (Apple, ANGLE Metal Renderer: Apple M2, Unspecified Version)';
    fonts = MAC_FONTS;
  } else if (/Linux|X11/i.test(trimmed)) {
    os = 'Linux';
    osVersion = '6.8';
    platform = 'Linux x86_64';
    mobile = false;
    deviceModel = 'Linux Desktop x86_64';
    architecture = 'x86';
    screenWidth = 1920;
    screenHeight = 1080;
    devicePixelRatio = 1;
    hardwareConcurrency = 8;
    deviceMemory = 16;
    maxTouchPoints = 0;
    webglVendor = 'Mesa';
    webglRenderer = 'Mesa Intel(R) UHD Graphics 770 (ADL-S GT1)';
    fonts = LINUX_FONTS;
  } else {
    const chromeMajor = Number(trimmed.match(/(?:Chrome|Edg)\/(\d+)/i)?.[1] || '0');
    const ffMajor = Number(trimmed.match(/Firefox\/(\d+)/i)?.[1] || '0');
    const isWinLegacyNt = /Windows NT 6\./i.test(trimmed);
    os =
      !isWinLegacyNt && (chromeMajor >= 110 || ffMajor >= 115) ? 'Windows 11' : 'Windows 10';
    osVersion = '10.0';
    platform = 'Win32';
    mobile = false;
    deviceModel = 'Windows x64 Desktop';
    architecture = 'x86';
    screenWidth = 1920;
    screenHeight = 1080;
    devicePixelRatio = 1;
    hardwareConcurrency = 8;
    deviceMemory = 8;
    maxTouchPoints = 0;
    webglVendor = 'Google Inc. (NVIDIA)';
    webglRenderer =
      'ANGLE (NVIDIA, NVIDIA GeForce RTX 3060 Direct3D11 vs_5_0 ps_5_0, D3D11)';
    fonts = WINDOWS_FONTS;
  }

  let browserName: BrowserType = 'Chromium';
  let browserVersion = '142.0.7444.59';
  if (/Edg(?:A|iOS)?\/([\d.]+)/i.test(trimmed)) {
    browserName = 'Edge';
    browserVersion = trimmed.match(/Edg(?:A|iOS)?\/([\d.]+)/i)?.[1] || '131.0.0.0';
  } else if (/(?:Firefox|FxiOS)\/([\d.]+)/i.test(trimmed)) {
    browserName = 'Firefox';
    browserVersion = trimmed.match(/(?:Firefox|FxiOS)\/([\d.]+)/i)?.[1] || '132.0';
  } else if (/Chrome\/([\d.]+)/i.test(trimmed)) {
    const ver = trimmed.match(/Chrome\/([\d.]+)/i)?.[1] || '142.0.7444.59';
    browserName = ver.startsWith('142') ? 'Chromium' : 'Chrome';
    browserVersion = ver;
  } else if (/CriOS\/([\d.]+)/i.test(trimmed)) {
    browserName = 'Chrome';
    browserVersion = trimmed.match(/CriOS\/([\d.]+)/i)?.[1] || '131.0.0.0';
  } else if (/Version\/([\d.]+).*Safari/i.test(trimmed) || /Safari\//i.test(trimmed)) {
    browserName = 'Safari';
    browserVersion = trimmed.match(/Version\/([\d.]+)/i)?.[1] || '18.0';
  }

  return {
    userAgent: trimmed,
    os,
    osVersion,
    browserName,
    browserVersion,
    platform,
    mobile,
    deviceModel,
    architecture,
    bitness,
    screenMode: existing?.screenMode ?? 'predefined',
    screenWidth,
    screenHeight,
    devicePixelRatio,
    hardwareConcurrency,
    deviceMemory,
    maxTouchPoints,
    webglVendor,
    webglRenderer,
    canvasMode: existing?.canvasMode ?? 'noise',
    canvasSeed: existing?.canvasSeed ?? `cnv_${randomHexSeed(10)}`,
    audioMode: existing?.audioMode ?? 'noise',
    audioSeed: existing?.audioSeed ?? `aud_${randomHexSeed(10)}`,
    clientRectsMode: existing?.clientRectsMode ?? 'noise',
    webrtcMode: existing?.webrtcMode ?? 'disabled',
    timezoneMode: existing?.timezoneMode ?? 'ip',
    locationMode: existing?.locationMode ?? 'ip',
    languageMode: existing?.languageMode ?? 'ip',
    displayLanguageMode: existing?.displayLanguageMode ?? 'language',
    displayLanguage: existing?.displayLanguage ?? 'en-US',
    strictLeakGuard: existing?.strictLeakGuard ?? true,
    doNotTrack: existing?.doNotTrack ?? 'unspecified',
    fonts,
    humanTyping: existing?.humanTyping ?? getDefaultHumanTyping(),
  };
}

export function derivePlatformTagFromUserAgent(ua: string): string {
  const trimmed = (ua || '').trim();
  if (!trimmed) return 'Windows 11 · Chromium 142';

  const fp = synthesizeDeviceFromUserAgent(trimmed);
  const majorVer = fp.browserVersion.split('.')[0] || '';
  const osLabel =
    fp.os === 'Android' || fp.os === 'iOS' ? `${fp.os} ${fp.osVersion}` : fp.os;

  let clientLabel = `${fp.browserName}${majorVer ? ` ${majorVer}` : ''}`;
  if (/Instagram/i.test(trimmed)) {
    clientLabel = 'Instagram App';
  } else if (/FBAN\/|FB_IAB|FBAV\//i.test(trimmed)) {
    clientLabel = 'Facebook App';
  } else if (/TikTok|musical_ly|BytedanceWebview/i.test(trimmed)) {
    clientLabel = 'TikTok App';
  } else if (/WhatsApp/i.test(trimmed)) {
    clientLabel = 'WhatsApp';
  } else if (/Snapchat/i.test(trimmed)) {
    clientLabel = 'Snapchat';
  } else if (/OPR\/([\d.]+)/i.test(trimmed)) {
    const ver = trimmed.match(/OPR\/(\d+)/i)?.[1] || '';
    clientLabel = `Opera${ver ? ` ${ver}` : ''}`;
  } else if (/SamsungBrowser\/([\d.]+)/i.test(trimmed)) {
    const ver = trimmed.match(/SamsungBrowser\/(\d+)/i)?.[1] || '';
    clientLabel = `Samsung Internet${ver ? ` ${ver}` : ''}`;
  }

  if (fp.os === 'Android' && fp.deviceModel && fp.deviceModel !== 'Android Mobile') {
    return `${osLabel} · ${clientLabel} (${fp.deviceModel})`;
  }
  if (fp.os === 'iOS') {
    return `${osLabel} · ${clientLabel} (${fp.platform})`;
  }
  return `${osLabel} · ${clientLabel}`;
}

export const HUMAN_TYPING_PRESETS: Record<
  HumanTypingConfig['speedPreset'],
  Omit<HumanTypingConfig, 'enabled' | 'pasteMode'>
> = {
  careful: {
    speedPreset: 'careful',
    minDelayMs: 95,
    maxDelayMs: 215,
    punctuationPauseMs: 280,
    typoCorrectionRate: 0.03,
  },
  natural: {
    speedPreset: 'natural',
    minDelayMs: 65,
    maxDelayMs: 155,
    punctuationPauseMs: 200,
    typoCorrectionRate: 0.02,
  },
  fast: {
    speedPreset: 'fast',
    minDelayMs: 40,
    maxDelayMs: 95,
    punctuationPauseMs: 120,
    typoCorrectionRate: 0.01,
  },
};

export function getDefaultHumanTyping(
  preset: HumanTypingConfig['speedPreset'] = 'natural',
): HumanTypingConfig {
  return {
    enabled: true,
    pasteMode: 'typing',
    ...HUMAN_TYPING_PRESETS[preset],
  };
}

export function parseProxyString(raw: string): {
  mode?: 'http' | 'https' | 'socks5';
  host: string;
  port: number | null;
  username: string;
  password: string;
} | null {
  const input = raw.trim();
  if (!input) return null;

  let mode: 'http' | 'https' | 'socks5' | undefined;
  let rest = input;

  const schemeMatch = rest.match(/^(https?|socks5):\/\/(.*)$/i);
  if (schemeMatch) {
    mode = schemeMatch[1].toLowerCase() as 'http' | 'https' | 'socks5';
    rest = schemeMatch[2];
  }

  if (rest.includes('@')) {
    const [authPart, hostPart] = rest.split('@');
    const [username = '', password = ''] = authPart.split(':');
    const [host = '', portStr = ''] = hostPart.split(':');
    const port = Number(portStr);
    return {
      mode,
      host: host.trim(),
      port: Number.isFinite(port) && port > 0 ? port : null,
      username: username.trim(),
      password: password.trim(),
    };
  }

  const parts = rest.split(':');
  if (parts.length >= 2) {
    const host = parts[0].trim();
    const port = Number(parts[1]);
    return {
      mode,
      host,
      port: Number.isFinite(port) && port > 0 ? port : null,
      username: parts[2]?.trim() || '',
      password: parts[3]?.trim() || '',
    };
  }

  return {
    mode,
    host: rest.trim(),
    port: null,
    username: '',
    password: '',
  };
}

export function checkFingerprintConsistency(
  fingerprint: DeviceFingerprint,
  locale: LocationLocaleConfig,
  proxyCountryCode: string,
  proxyTimezone: string,
  proxyMode: ProxyMode,
): ConsistencyIssue[] {
  const issues: ConsistencyIssue[] = [];

  const expectedPlatformMap: Record<OsType, string[]> = {
    'Windows 11': ['Win32'],
    'Windows 10': ['Win32'],
    macOS: ['MacIntel'],
    Linux: ['Linux x86_64', 'Linux i686'],
    Android: ['Linux armv8l', 'Linux aarch64'],
    iOS: ['iPhone', 'iPad'],
  };
  const validPlatforms = expectedPlatformMap[fingerprint.os] || [];
  if (!validPlatforms.includes(fingerprint.platform)) {
    issues.push({
      id: 'os-platform',
      level: 'warn',
      title: 'OS / Platform Mismatch',
      detail: `${fingerprint.os} typically reports navigator.platform as ${validPlatforms.join(' or ')}, not "${fingerprint.platform}".`,
    });
  } else {
    issues.push({
      id: 'os-platform',
      level: 'ok',
      title: 'OS & Platform Aligned',
      detail: `${fingerprint.os} matches navigator.platform (${fingerprint.platform}).`,
    });
  }

  const isAppleUa = fingerprint.os === 'macOS' || fingerprint.os === 'iOS';
  const hasAppleGpu =
    /Apple/i.test(fingerprint.webglRenderer) || /Apple/i.test(fingerprint.webglVendor);
  if (isAppleUa && !hasAppleGpu) {
    issues.push({
      id: 'os-webgl',
      level: 'warn',
      title: 'WebGL GPU Mismatch',
      detail: `${fingerprint.os} devices use Apple Metal WebGL renderers rather than "${fingerprint.webglRenderer}".`,
    });
  } else if (!isAppleUa && hasAppleGpu) {
    issues.push({
      id: 'os-webgl',
      level: 'warn',
      title: 'WebGL GPU Mismatch',
      detail: `Non-Apple OS (${fingerprint.os}) should not advertise an Apple GPU renderer.`,
    });
  } else {
    issues.push({
      id: 'os-webgl',
      level: 'ok',
      title: 'WebGL Hardware Consistent',
      detail: `Renderer (${fingerprint.webglVendor}) aligns with ${fingerprint.os}.`,
    });
  }

  if (proxyMode !== 'direct' && proxyTimezone && locale.timezone !== proxyTimezone) {
    issues.push({
      id: 'geo-tz',
      level: 'warn',
      title: 'Timezone Differs from Proxy IP',
      detail: `Proxy resolves to ${proxyTimezone}, while profile timezone is ${locale.timezone}.`,
    });
  } else {
    issues.push({
      id: 'geo-tz',
      level: 'ok',
      title: 'Timezone & Location Synced',
      detail: `Timezone (${locale.timezone}) aligns with region ${proxyCountryCode || 'Local'}.`,
    });
  }

  const expected = COUNTRY_LOCALE_MAP[(proxyCountryCode || '').toUpperCase()];
  if (proxyMode !== 'direct' && expected) {
    const primaryExpected = expected.languages[0]?.split('-')[0];
    const currentPrimary = locale.languages[0]?.split('-')[0];
    if (primaryExpected && currentPrimary && primaryExpected !== currentPrimary) {
      issues.push({
        id: 'geo-lang',
        level: 'warn',
        title: 'Language Differs from Proxy Country',
        detail: `${expected.name} typically uses ${expected.languages[0]}; profile sends ${locale.languages[0]}.`,
      });
    } else {
      issues.push({
        id: 'geo-lang',
        level: 'ok',
        title: 'Locale & Accept-Language Aligned',
        detail: `Sending ${locale.acceptLanguage} matching ${expected.name}.`,
      });
    }
  }

  if (proxyMode !== 'direct' && fingerprint.webrtcMode === 'real') {
    issues.push({
      id: 'webrtc-leak',
      level: 'warn',
      title: 'WebRTC IP Leak Risk',
      detail: 'WebRTC is set to Real while using a proxy. Switch to Disabled or Disable UDP.',
    });
  } else {
    issues.push({
      id: 'webrtc-leak',
      level: 'ok',
      title: 'WebRTC Policy Protected',
      detail: `WebRTC policy is "${fingerprint.webrtcMode}".`,
    });
  }

  return issues;
}

export function buildElectronLaunchConfig(profile: BrowserProfile, customStartUrl?: string): string {
  const safeProxy =
    profile.proxy.mode !== 'direct' && profile.proxy.host && profile.proxy.port
      ? {
          mode: profile.proxy.mode,
          host: profile.proxy.host,
          port: profile.proxy.port,
          username: profile.proxy.username || '',
        }
      : {
          mode: 'direct' as const,
          host: '',
          port: null,
          username: '',
        };

  const startUrl =
    customStartUrl && /^https?:\/\//i.test(customStartUrl)
      ? customStartUrl
      : profile.bookmarks?.find((b) => /^https?:\/\//i.test(b.url))?.url || 'https://example.com';

  return JSON.stringify(
    {
      id: profile.id,
      name: profile.name,
      partitionKey: profile.cookieStorage.partitionKey,
      startUrl,
      proxy: safeProxy,
      userAgent: profile.fingerprint.userAgent,
      platform: profile.fingerprint.platform,
      hardwareConcurrency: profile.fingerprint.hardwareConcurrency,
      deviceMemory: profile.fingerprint.deviceMemory,
      maxTouchPoints: profile.fingerprint.maxTouchPoints,
      timezone: profile.locale.timezone,
      languages: profile.locale.languages,
      acceptLanguage: profile.locale.acceptLanguage,
      screenWidth: profile.fingerprint.screenWidth,
      screenHeight: profile.fingerprint.screenHeight,
      devicePixelRatio: profile.fingerprint.devicePixelRatio,
      webrtcMode: profile.fingerprint.webrtcMode,
      strictLeakGuard: profile.fingerprint.strictLeakGuard !== false,
      doNotTrack: profile.fingerprint.doNotTrack,
      webglVendor: profile.fingerprint.webglVendor,
      webglRenderer: profile.fingerprint.webglRenderer,
      canvasMode: profile.fingerprint.canvasMode,
      canvasSeed: profile.fingerprint.canvasSeed,
      audioMode: profile.fingerprint.audioMode,
      audioSeed: profile.fingerprint.audioSeed,
      geoPermission: profile.locale.geoPermission,
      geolocation:
        profile.locale.geoPermission === 'block'
          ? null
          : {
              latitude: profile.locale.latitude,
              longitude: profile.locale.longitude,
              accuracy: profile.locale.accuracy,
            },
      humanTyping: profile.fingerprint.humanTyping || getDefaultHumanTyping(),
    },
    null,
    2,
  );
}

export interface LeakAuditSummary {
  score: number;
  status: 'protected' | 'warning' | 'risk';
  riskCount: number;
  checks: Array<{ id: string; label: string; ok: boolean }>;
}

export function calculateLeakScore(profile: BrowserProfile): LeakAuditSummary {
  const hasProxy =
    profile.proxy.mode !== 'direct' && Boolean(profile.proxy.host) && Boolean(profile.proxy.port);
  const webrtcLocked = profile.fingerprint.webrtcMode !== 'real';
  const strictGuard = profile.fingerprint.strictLeakGuard !== false;
  const tzMatch =
    !hasProxy ||
    !profile.proxy.timezone ||
    profile.proxy.timezone === 'UTC' ||
    profile.locale.timezone === profile.proxy.timezone;
  const noiseOn =
    profile.fingerprint.canvasMode === 'noise' && profile.fingerprint.audioMode === 'noise';
  const humanTypingOn = profile.fingerprint.humanTyping?.enabled !== false;

  const checks = [
    { id: 'proxy', label: 'Proxy Tunnel', ok: hasProxy },
    { id: 'webrtc', label: 'WebRTC Lock', ok: webrtcLocked },
    { id: 'guard', label: 'Fail-Closed Guard', ok: strictGuard },
    { id: 'geo', label: 'GeoIP Timezone', ok: tzMatch },
    { id: 'fp', label: 'Canvas & Audio Seed', ok: noiseOn },
    { id: 'typing', label: 'Human Typing', ok: humanTypingOn },
  ];

  const weights = [25, 20, 20, 15, 10, 10];
  let score = 0;
  let riskCount = 0;
  checks.forEach((c, i) => {
    if (c.ok) score += weights[i];
    else riskCount += 1;
  });

  const status: LeakAuditSummary['status'] =
    score >= 85 ? 'protected' : score >= 60 ? 'warning' : 'risk';

  return { score, status, riskCount, checks };
}

export function hardenProfileAntiLeak(profile: BrowserProfile): BrowserProfile {
  const geo = resolveLocaleFromGeo(
    profile.proxy.countryCode || 'US',
    profile.proxy.timezone || profile.locale.timezone || 'America/New_York',
    profile.proxy.latitude,
    profile.proxy.longitude,
  );
  return {
    ...profile,
    fingerprint: {
      ...profile.fingerprint,
      strictLeakGuard: true,
      webrtcMode: 'disabled',
      canvasMode: 'noise',
      audioMode: 'noise',
      clientRectsMode: 'noise',
      timezoneMode: 'ip',
      locationMode: 'ip',
      languageMode: 'ip',
      humanTyping: profile.fingerprint.humanTyping?.enabled
        ? profile.fingerprint.humanTyping
        : getDefaultHumanTyping('natural'),
    },
    locale: {
      ...profile.locale,
      autoMatchTimezone: true,
      autoMatchLanguage: true,
      autoMatchGeolocation: true,
      timezone: geo.timezone,
      languages: geo.languages,
      acceptLanguage: geo.acceptLanguage,
      latitude: geo.latitude,
      longitude: geo.longitude,
    },
  };
}

export function evaluateProfileRisk(profile: BrowserProfile): ProfileRiskAudit {
  const items: RiskSignalItem[] = [];
  let riskPoints = 0;

  const fp = profile.fingerprint;
  const prx = profile.proxy;
  const loc = profile.locale;

  // 1. Proxy & IP Blacklist Checks
  const hasProxy = prx.mode !== 'direct' && Boolean(prx.host?.trim()) && Boolean(prx.port);
  if (!hasProxy) {
    riskPoints += 35;
    items.push({
      id: 'proxy-missing',
      category: 'proxy',
      severity: 'high',
      title: 'No Proxy Configured (Direct IP)',
      detail: 'Direct connection exposes host IP address.',
    });
  } else if (prx.status === 'failed') {
    riskPoints += 35;
    items.push({
      id: 'proxy-failed',
      category: 'proxy',
      severity: 'high',
      title: 'Proxy Connection Failed',
      detail: `${prx.host}:${prx.port} failed TCP/tunnel verification.`,
    });
  } else if (prx.status === 'unchecked') {
    riskPoints += 12;
    items.push({
      id: 'proxy-unchecked',
      category: 'proxy',
      severity: 'medium',
      title: 'Proxy Not Tested Yet',
      detail: 'Run Proxy & IP Blacklist check before launching.',
    });
  } else {
    items.push({
      id: 'proxy-ok',
      category: 'proxy',
      severity: 'ok',
      title: 'Proxy Tunnel Verified',
      detail: `${prx.mode.toUpperCase()} · ${prx.resolvedIp || prx.host}`,
    });
  }

  if (prx.blacklisted) {
    riskPoints += 45;
    items.push({
      id: 'ip-blacklist',
      category: 'ip',
      severity: 'high',
      title: 'IP Listed on DNSBL Blacklist',
      detail: prx.fraudSignals?.[0] || 'Proxy IP flagged on public blocklists.',
    });
  } else if (typeof prx.fraudScore === 'number') {
    if (prx.fraudScore >= 55) {
      riskPoints += 35;
      items.push({
        id: 'ip-high-fraud',
        category: 'ip',
        severity: 'high',
        title: `High IP Risk Score (${prx.fraudScore}/100)`,
        detail: prx.fraudSignals?.join(' · ') || 'Hosting / flagged IP reputation.',
      });
    } else if (prx.fraudScore >= 25 || prx.isDatacenterOrHosting) {
      riskPoints += 18;
      items.push({
        id: 'ip-datacenter',
        category: 'ip',
        severity: 'medium',
        title: `Datacenter / Medium IP Score (${prx.fraudScore}/100)`,
        detail: prx.isp ? `ISP: ${prx.isp}` : 'Detected hosting/cloud ASN.',
      });
    } else {
      items.push({
        id: 'ip-clean',
        category: 'ip',
        severity: 'ok',
        title: `Clean IP Reputation (${prx.fraudScore}/100)`,
        detail: 'No DNSBL blacklist hits detected.',
      });
    }
  }

  // 2. User-Agent Validity & Consistency Checks
  if (!looksLikeUserAgent(fp.userAgent)) {
    riskPoints += 35;
    items.push({
      id: 'ua-invalid',
      category: 'ua',
      severity: 'high',
      title: 'Invalid or Incomplete User-Agent',
      detail: 'User-Agent string does not match standard browser syntax.',
    });
  } else {
    const majorVer = Number(fp.browserVersion.split('.')[0] || '0');
    if (majorVer > 0 && fp.browserName !== 'Safari' && majorVer < 115) {
      riskPoints += 15;
      items.push({
        id: 'ua-outdated',
        category: 'ua',
        severity: 'medium',
        title: `Outdated Browser Version (${fp.browserName} ${majorVer})`,
        detail: 'Older browser versions increase mismatch signals.',
      });
    }
  }

  const expectedPlatformMap: Record<OsType, string[]> = {
    'Windows 11': ['Win32'],
    'Windows 10': ['Win32'],
    macOS: ['MacIntel'],
    Linux: ['Linux x86_64', 'Linux i686'],
    Android: ['Linux armv8l', 'Linux aarch64'],
    iOS: ['iPhone', 'iPad'],
  };
  const validPlatforms = expectedPlatformMap[fp.os] || [];
  if (validPlatforms.length > 0 && !validPlatforms.includes(fp.platform)) {
    riskPoints += 28;
    items.push({
      id: 'ua-platform-mismatch',
      category: 'ua',
      severity: 'high',
      title: 'User-Agent / navigator.platform Mismatch',
      detail: `${fp.os} expects ${validPlatforms.join(' or ')}, got "${fp.platform}".`,
    });
  }

  const isAppleOs = fp.os === 'macOS' || fp.os === 'iOS';
  const hasAppleGpu = /Apple/i.test(fp.webglRenderer) || /Apple/i.test(fp.webglVendor);
  if ((isAppleOs && !hasAppleGpu) || (!isAppleOs && hasAppleGpu)) {
    riskPoints += 25;
    items.push({
      id: 'ua-webgl-mismatch',
      category: 'fingerprint',
      severity: 'high',
      title: 'WebGL GPU Mismatches User-Agent OS',
      detail: `${fp.os} hardware conflicts with "${fp.webglVendor} / ${fp.webglRenderer}".`,
    });
  }

  const isMobileOs = fp.os === 'Android' || fp.os === 'iOS';
  if (isMobileOs && (fp.screenWidth > 1100 || fp.maxTouchPoints === 0)) {
    riskPoints += 18;
    items.push({
      id: 'ua-mobile-screen',
      category: 'fingerprint',
      severity: 'medium',
      title: 'Mobile UA with Desktop Screen/Touch',
      detail: `${fp.os} profile has ${fp.screenWidth}px width and ${fp.maxTouchPoints} touch points.`,
    });
  } else if (!isMobileOs && fp.maxTouchPoints > 0 && fp.screenWidth < 600) {
    riskPoints += 18;
    items.push({
      id: 'ua-desktop-screen',
      category: 'fingerprint',
      severity: 'medium',
      title: 'Desktop UA with Mobile Viewport',
      detail: `${fp.os} profile has small viewport (${fp.screenWidth}x${fp.screenHeight}).`,
    });
  }

  // 3. WebRTC, Strict Leak Guard & Locale Checks
  if (fp.webrtcMode === 'real') {
    riskPoints += 30;
    items.push({
      id: 'webrtc-real',
      category: 'fingerprint',
      severity: 'high',
      title: 'WebRTC IP Leak Risk',
      detail: 'WebRTC is set to Real — switch to Disabled or Disable UDP.',
    });
  }
  if (fp.strictLeakGuard === false) {
    riskPoints += 15;
    items.push({
      id: 'strict-guard-off',
      category: 'fingerprint',
      severity: 'medium',
      title: 'Strict Anti-Leak Guard Disabled',
      detail: 'Enable Strict Leak Guard to block unproxied fallback.',
    });
  }
  if (hasProxy && prx.timezone && prx.timezone !== 'UTC' && loc.timezone !== prx.timezone) {
    riskPoints += 25;
    items.push({
      id: 'locale-tz-mismatch',
      category: 'locale',
      severity: 'high',
      title: 'Timezone Mismatch with Proxy IP',
      detail: `Profile uses ${loc.timezone}, while proxy IP resolves to ${prx.timezone}.`,
    });
  }
  const expectedGeo = COUNTRY_LOCALE_MAP[(prx.countryCode || '').toUpperCase()];
  if (hasProxy && expectedGeo) {
    const expLang = expectedGeo.languages[0]?.split('-')[0];
    const curLang = loc.languages[0]?.split('-')[0];
    if (expLang && curLang && expLang !== curLang) {
      riskPoints += 14;
      items.push({
        id: 'locale-lang-mismatch',
        category: 'locale',
        severity: 'medium',
        title: 'Language Differs from Proxy Country',
        detail: `${expectedGeo.name} expects "${expectedGeo.languages[0]}", profile sends "${loc.languages[0]}".`,
      });
    }
  }

  const clampedScore = Math.min(100, riskPoints);
  const highCount = items.filter((i) => i.severity === 'high').length;
  const mediumCount = items.filter((i) => i.severity === 'medium').length;
  const status: ProfileRiskAudit['status'] =
    highCount > 0 || clampedScore >= 50
      ? 'high'
      : mediumCount > 0 || clampedScore >= 15
        ? 'medium'
        : 'clean';

  return {
    riskScore: clampedScore,
    status,
    highCount,
    mediumCount,
    items,
  };
}


