import React, { useEffect, useMemo, useState } from 'react';
import {
  AlertTriangle,
  CheckCircle2,
  Keyboard,
  RefreshCw,
  ShieldAlert,
  ShieldCheck,
  Shuffle,
  X,
} from 'lucide-react';
import type {
  BrowserProfile,
  ExtensionItem,
  HumanTypingSpeed,
  IpFraudCheckResult,
  ProfileGroup,
  ProxyCheckResult,
  ProxyMode,
  WebRtcMode,
} from '../types/profile';
import {
  HUMAN_TYPING_PRESETS,
  UA_PRESETS,
  calculateLeakScore,
  checkFingerprintConsistency,
  derivePlatformTagFromUserAgent,
  evaluateProfileRisk,
  getDefaultHumanTyping,
  hardenProfileAntiLeak,
  looksLikeUserAgent,
  parseProxyString,
  resolveLocaleFromGeo,
  synthesizeDeviceFromUserAgent,
} from '../lib/fingerprint';
import LiveSignalIndicator from './LiveSignalIndicator';

interface ProfileEditorModalProps {
  isOpen: boolean;
  embedded?: boolean;
  initialProfile: BrowserProfile | null;
  groups: ProfileGroup[];
  extensions: ExtensionItem[];
  defaultStrictLeakGuard: boolean;
  authFetch: (url: string, init?: RequestInit) => Promise<Response>;
  onClose: () => void;
  onSave: (
    profileData: Omit<
      BrowserProfile,
      'id' | 'serialNumber' | 'createdAt' | 'lastOpenedAt' | 'status' | 'trashed'
    > & { id?: string },
  ) => Promise<BrowserProfile | void>;
  onSaveAndOpen?: (
    profileData: Omit<
      BrowserProfile,
      'id' | 'serialNumber' | 'createdAt' | 'lastOpenedAt' | 'status' | 'trashed'
    > & { id?: string },
  ) => Promise<void>;
}

type EditorTab = 'general' | 'proxy' | 'platform' | 'fingerprint' | 'advanced';

const SCREEN_RESOLUTIONS = [
  { label: 'Based on User-Agent / 1920x1080', w: 1920, h: 1080, dpr: 1 },
  { label: '2560 x 1440 (QHD Desktop)', w: 2560, h: 1440, dpr: 1 },
  { label: '1512 x 982 (MacBook Pro 14")', w: 1512, h: 982, dpr: 2 },
  { label: '1440 x 900 (Laptop)', w: 1440, h: 900, dpr: 2 },
  { label: '1366 x 768 (Standard Laptop)', w: 1366, h: 768, dpr: 1 },
  { label: '412 x 915 (Android Mobile)', w: 412, h: 915, dpr: 2.625 },
  { label: '393 x 852 (iPhone 15 Pro)', w: 393, h: 852, dpr: 3 },
];

const QUICK_REGION_IPS: { label: string; host: string; port: number }[] = [
  { label: 'US (Google DNS)', host: '8.8.8.8', port: 443 },
  { label: 'AU (Cloudflare)', host: '1.1.1.1', port: 80 },
  { label: 'UK (Fastly UK)', host: '185.199.108.153', port: 443 },
  { label: 'DE (Hetzner DE)', host: '195.201.40.12', port: 443 },
  { label: 'BD (Regional)', host: '103.108.140.1', port: 443 },
];

function createEmptyDraft(
  groups: ProfileGroup[],
  defaultStrictLeakGuard: boolean,
): BrowserProfile {
  const fp = synthesizeDeviceFromUserAgent(UA_PRESETS[0].userAgent, {
    strictLeakGuard: defaultStrictLeakGuard,
    webrtcMode: 'disabled',
  });
  const geo = resolveLocaleFromGeo('US', 'America/New_York', 40.7128, -74.006);

  return {
    id: '',
    serialNumber: 0,
    name: '',
    groupId: groups[0]?.id || 'grp-ecom',
    platformAccount: derivePlatformTagFromUserAgent(fp.userAgent),
    notes: '',
    proxy: {
      mode: 'http',
      host: '',
      port: null,
      username: '',
      password: '',
      hasPassword: false,
      resolvedIp: '',
      country: 'United States',
      countryCode: 'US',
      region: '',
      city: 'New York',
      isp: '',
      asn: '',
      latitude: geo.latitude,
      longitude: geo.longitude,
      timezone: geo.timezone,
      status: 'unchecked',
      latencyMs: null,
      lastCheckedAt: null,
      checkNote: '',
    },
    fingerprint: fp,
    locale: {
      autoMatchTimezone: true,
      timezone: geo.timezone,
      autoMatchLanguage: true,
      languages: geo.languages,
      acceptLanguage: geo.acceptLanguage,
      autoMatchGeolocation: true,
      geoPermission: 'ask',
      latitude: geo.latitude,
      longitude: geo.longitude,
      accuracy: 35,
    },
    cookieStorage: {
      partitionKey: 'persist:new-profile',
      cookiesCount: 0,
      localStorageKeys: 0,
      cacheSizeMb: 0,
    },
    extensions: ['ext-cookie-editor'],
    bookmarks: [
      { title: 'Example.com', url: 'https://example.com' },
      { title: 'Cloudflare Trace', url: 'https://1.1.1.1/cdn-cgi/trace' },
    ],
    status: 'inactive',
    trashed: false,
    createdAt: '',
    lastOpenedAt: null,
  };
}

export default function ProfileEditorModal({
  isOpen,
  embedded = false,
  initialProfile,
  groups,
  extensions,
  defaultStrictLeakGuard,
  authFetch,
  onClose,
  onSave,
  onSaveAndOpen,
}: ProfileEditorModalProps) {
  const [activeTab, setActiveTab] = useState<EditorTab>('fingerprint');
  const [draft, setDraft] = useState<BrowserProfile>(() =>
    createEmptyDraft(groups, defaultStrictLeakGuard),
  );
  const [quickProxyPaste, setQuickProxyPaste] = useState('');
  const [checkingProxy, setCheckingProxy] = useState(false);
  const [checkingFraud, setCheckingFraud] = useState(false);
  const [proxyCheckError, setProxyCheckError] = useState<string | null>(null);
  const [fraudResult, setFraudResult] = useState<IpFraudCheckResult | null>(null);
  const [saving, setSaving] = useState(false);
  const [saveError, setSaveError] = useState<string | null>(null);
  const [autoSyncPlatformTag, setAutoSyncPlatformTag] = useState(true);

  useEffect(() => {
    if (!isOpen) return;
    setActiveTab(initialProfile ? 'general' : 'fingerprint');
    setProxyCheckError(null);
    setFraudResult(null);
    setSaveError(null);
    setQuickProxyPaste('');
    if (initialProfile) {
      const cloned = JSON.parse(JSON.stringify(initialProfile)) as BrowserProfile;
      const currentTag = (cloned.platformAccount || '').trim();
      const autoDerived = derivePlatformTagFromUserAgent(cloned.fingerprint.userAgent);
      const isDefaultOrAuto =
        !currentTag ||
        currentTag === 'General Workspace' ||
        currentTag === 'General' ||
        currentTag === 'Lab Synthesized' ||
        currentTag === autoDerived;
      setAutoSyncPlatformTag(isDefaultOrAuto);
      setDraft(cloned);
    } else {
      setAutoSyncPlatformTag(true);
      setDraft(createEmptyDraft(groups, defaultStrictLeakGuard));
    }
  }, [isOpen, initialProfile, groups, defaultStrictLeakGuard]);

  const consistencyIssues = useMemo(
    () =>
      checkFingerprintConsistency(
        draft.fingerprint,
        draft.locale,
        draft.proxy.countryCode,
        draft.proxy.timezone,
        draft.proxy.mode,
      ),
    [
      draft.fingerprint,
      draft.locale,
      draft.proxy.countryCode,
      draft.proxy.timezone,
      draft.proxy.mode,
    ],
  );

  const riskAudit = useMemo(() => evaluateProfileRisk(draft), [draft]);

  if (!isOpen) return null;

  const handleQuickPasteChange = (val: string) => {
    setQuickProxyPaste(val);
    const parsed = parseProxyString(val);
    if (!parsed) return;
    setDraft((prev) => ({
      ...prev,
      proxy: {
        ...prev.proxy,
        mode: parsed.mode || (prev.proxy.mode === 'direct' ? 'http' : prev.proxy.mode),
        host: parsed.host,
        port: parsed.port,
        username: parsed.username,
        password: parsed.password,
        hasPassword: Boolean(parsed.password),
        status: 'unchecked',
      },
    }));
  };

  const handleCheckFraud = async (overrideHost?: string) => {
    const targetHost = (overrideHost ?? (draft.proxy.host || draft.proxy.resolvedIp)).trim();
    if (!targetHost) {
      setProxyCheckError('Enter a proxy host or IP first.');
      return;
    }
    setCheckingFraud(true);
    setProxyCheckError(null);
    try {
      const res = await authFetch('/api/proxy/fraud-check', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ host: targetHost }),
      });
      const data = await res.json();
      if (!res.ok) {
        setProxyCheckError(data.error || 'IP blacklist & fraud check failed.');
        return;
      }
      const fraud = data as IpFraudCheckResult;
      setFraudResult(fraud);
      setDraft((prev) => ({
        ...prev,
        proxy: {
          ...prev.proxy,
          resolvedIp: fraud.ip,
          isp: fraud.isp || prev.proxy.isp,
          asn: fraud.asn || prev.proxy.asn,
          fraudScore: fraud.riskScore,
          fraudLevel: fraud.riskLevel,
          blacklisted: fraud.blacklisted,
          isDatacenterOrHosting: fraud.isDatacenterOrHosting,
          fraudSignals: fraud.signals.map((s) => `${s.label}: ${s.detail}`),
          lastFraudCheckAt: fraud.checkedAt,
        },
      }));
    } catch {
      setProxyCheckError('Failed to reach IP fraud checker API.');
    } finally {
      setCheckingFraud(false);
    }
  };

  const handleCheckProxy = async (overrideHost?: string, overridePort?: number | null) => {
    const targetHost = (overrideHost ?? draft.proxy.host).trim();
    const targetPort = overridePort !== undefined ? overridePort : draft.proxy.port;
    if (!targetHost) {
      setProxyCheckError('Enter a proxy host or IP first.');
      return;
    }
    setCheckingProxy(true);
    setProxyCheckError(null);
    try {
      const [res, fraudRes] = await Promise.all([
        authFetch('/api/proxy/check', {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({
            mode: draft.proxy.mode,
            host: targetHost,
            port: targetPort,
            username: draft.proxy.username,
            password: draft.proxy.password || '',
          }),
        }),
        authFetch('/api/proxy/fraud-check', {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({ host: targetHost }),
        }),
      ]);
      const data = await res.json();
      if (!res.ok) {
        setProxyCheckError(data.error || 'Proxy connection test failed.');
        return;
      }
      const check = data as ProxyCheckResult;
      const fraud = fraudRes.ok ? ((await fraudRes.json()) as IpFraudCheckResult) : null;
      if (fraud) setFraudResult(fraud);

      setDraft((prev) => {
        const resolved = resolveLocaleFromGeo(
          check.countryCode,
          check.timezone,
          check.latitude,
          check.longitude,
        );
        return {
          ...prev,
          proxy: {
            ...prev.proxy,
            host: targetHost,
            port: targetPort,
            resolvedIp: check.resolvedIp,
            country: check.country,
            countryCode: check.countryCode,
            region: check.region,
            city: check.city,
            isp: check.isp,
            asn: check.asn,
            latitude: check.latitude,
            longitude: check.longitude,
            timezone: check.timezone,
            status: check.reachable || check.resolvedIp ? 'connected' : 'failed',
            latencyMs: check.latencyMs,
            lastCheckedAt: new Date().toISOString(),
            checkNote: check.checkNote,
            fraudScore: fraud ? fraud.riskScore : prev.proxy.fraudScore,
            fraudLevel: fraud ? fraud.riskLevel : prev.proxy.fraudLevel,
            blacklisted: fraud ? fraud.blacklisted : prev.proxy.blacklisted,
            isDatacenterOrHosting: fraud
              ? fraud.isDatacenterOrHosting
              : prev.proxy.isDatacenterOrHosting,
            fraudSignals: fraud
              ? fraud.signals.map((s) => `${s.label}: ${s.detail}`)
              : prev.proxy.fraudSignals,
            lastFraudCheckAt: fraud ? fraud.checkedAt : prev.proxy.lastFraudCheckAt,
          },
          locale: {
            ...prev.locale,
            timezone:
              prev.fingerprint.timezoneMode === 'ip' ? resolved.timezone : prev.locale.timezone,
            languages:
              prev.fingerprint.languageMode === 'ip' ? resolved.languages : prev.locale.languages,
            acceptLanguage:
              prev.fingerprint.languageMode === 'ip'
                ? resolved.acceptLanguage
                : prev.locale.acceptLanguage,
            latitude:
              prev.fingerprint.locationMode === 'ip' ? resolved.latitude : prev.locale.latitude,
            longitude:
              prev.fingerprint.locationMode === 'ip' ? resolved.longitude : prev.locale.longitude,
          },
        };
      });
    } catch {
      setProxyCheckError('Failed to reach proxy check API.');
    } finally {
      setCheckingProxy(false);
    }
  };

  const shouldSyncTagWithUa = (currentTag: string, prevUa: string) => {
    if (autoSyncPlatformTag) return true;
    const trimmed = currentTag.trim();
    return (
      !trimmed ||
      trimmed === 'General Workspace' ||
      trimmed === 'General' ||
      trimmed === 'Lab Synthesized' ||
      trimmed === derivePlatformTagFromUserAgent(prevUa)
    );
  };

  const handleUserAgentUpdate = (newUa: string) => {
    setDraft((prev) => {
      const synthesized = synthesizeDeviceFromUserAgent(newUa, {
        ...prev.fingerprint,
        userAgent: newUa,
      });
      const nextPlatformTag = shouldSyncTagWithUa(
        prev.platformAccount,
        prev.fingerprint.userAgent,
      )
        ? derivePlatformTagFromUserAgent(newUa)
        : prev.platformAccount;
      return {
        ...prev,
        platformAccount: nextPlatformTag,
        fingerprint: synthesized,
      };
    });
  };

  const handlePlatformTagChange = (val: string) => {
    if (looksLikeUserAgent(val)) {
      const cleanedUa = val.trim();
      setAutoSyncPlatformTag(true);
      setDraft((prev) => ({
        ...prev,
        platformAccount: derivePlatformTagFromUserAgent(cleanedUa),
        fingerprint: synthesizeDeviceFromUserAgent(cleanedUa, {
          ...prev.fingerprint,
          userAgent: cleanedUa,
        }),
      }));
      return;
    }
    const trimmed = val.trim();
    const matchesCurrentUa =
      trimmed === derivePlatformTagFromUserAgent(draft.fingerprint.userAgent);
    setAutoSyncPlatformTag(trimmed === '' || matchesCurrentUa);
    setDraft((prev) => ({ ...prev, platformAccount: val }));
  };

  const handleRegenerateFingerprint = () => {
    const pick = UA_PRESETS[Math.floor(Math.random() * UA_PRESETS.length)];
    setDraft((prev) => {
      const fresh = synthesizeDeviceFromUserAgent(pick.userAgent, {
        strictLeakGuard: prev.fingerprint.strictLeakGuard,
        webrtcMode: prev.fingerprint.webrtcMode,
        timezoneMode: prev.fingerprint.timezoneMode,
        locationMode: prev.fingerprint.locationMode,
        languageMode: prev.fingerprint.languageMode,
        displayLanguageMode: prev.fingerprint.displayLanguageMode,
        screenMode: prev.fingerprint.screenMode,
      });
      const nextPlatformTag = shouldSyncTagWithUa(
        prev.platformAccount,
        prev.fingerprint.userAgent,
      )
        ? derivePlatformTagFromUserAgent(fresh.userAgent)
        : prev.platformAccount;
      return {
        ...prev,
        platformAccount: nextPlatformTag,
        fingerprint: fresh,
      };
    });
  };

  const buildSavePayload = () => {
    const autoName =
      draft.name.trim() ||
      `${draft.fingerprint.os} · ${draft.proxy.city || draft.proxy.countryCode || 'Profile'}`;
    return {
      id: draft.id || undefined,
      name: autoName,
      groupId: draft.groupId,
      platformAccount: draft.platformAccount.trim() || 'General',
      notes: draft.notes,
      proxy: draft.proxy,
      fingerprint: draft.fingerprint,
      locale: draft.locale,
      cookieStorage: draft.cookieStorage,
      extensions: draft.extensions,
      bookmarks: draft.bookmarks,
    };
  };

  const handleSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    setSaving(true);
    setSaveError(null);
    try {
      await onSave(buildSavePayload());
      onClose();
    } catch (err) {
      setSaveError(err instanceof Error ? err.message : 'Failed to save profile.');
    } finally {
      setSaving(false);
    }
  };

  const handleSaveAndOpenClick = async () => {
    if (!onSaveAndOpen) return;
    setSaving(true);
    setSaveError(null);
    try {
      await onSaveAndOpen(buildSavePayload());
      onClose();
    } catch (err) {
      setSaveError(err instanceof Error ? err.message : 'Failed to save and start profile.');
    } finally {
      setSaving(false);
    }
  };

  const segBtn = (active: boolean) =>
    `px-3 py-1.5 text-xs font-medium rounded-md transition-colors whitespace-nowrap shrink-0 ${
      active
        ? 'bg-white text-blue-600 shadow-xs dark:bg-slate-800 dark:text-blue-400'
        : 'text-slate-600 hover:text-slate-900 dark:text-slate-400 dark:hover:text-slate-100'
    }`;

  const humanTyping = draft.fingerprint.humanTyping || getDefaultHumanTyping();
  const leakAudit = calculateLeakScore(draft);

  const cardShell = (
    <div
      className={
        embedded
          ? 'card-3d flex min-h-[660px] w-full flex-col overflow-hidden rounded-xl border border-slate-200 bg-white dark:border-[#1E2433] dark:bg-[#10141F]'
          : 'card-3d flex max-h-[92vh] w-full max-w-6xl flex-col overflow-hidden rounded-2xl border border-slate-200 bg-white shadow-2xl dark:border-[#1E2433] dark:bg-[#10141F]'
      }
    >
      {/* Top Modal / Embedded Header */}
      <div className="flex items-center justify-between border-b border-slate-200 px-6 py-4 dark:border-[#1E2433]">
        <h2 className="font-display text-lg font-semibold text-slate-900 dark:text-white">
          {initialProfile ? `Edit Browser Profile · ${initialProfile.id}` : 'New Browser Profile'}
        </h2>
        <button
          type="button"
          onClick={onClose}
          className="rounded-lg p-1.5 text-slate-500 hover:bg-slate-100 hover:text-slate-900 dark:text-slate-400 dark:hover:bg-[#171C2A] dark:hover:text-slate-100"
          aria-label="Close profile editor"
        >
          <X className="h-5 w-5" />
        </button>
      </div>

        {/* 5-Tab Bar + Right Overview Split */}
        <form onSubmit={handleSubmit} className="grid min-h-0 flex-1 grid-cols-1 lg:grid-cols-12">
          {/* Left Configuration Column */}
          <div className="flex min-h-0 flex-col lg:col-span-8">
            {/* Horizontal Tab Strip */}
            <div className="flex items-center gap-6 overflow-x-auto border-b border-slate-200 px-6 dark:border-[#1E2433]">
              {(
                [
                  ['general', 'General'],
                  ['proxy', 'Proxy'],
                  ['platform', 'Platform'],
                  ['fingerprint', 'Fingerprint'],
                  ['advanced', 'Advanced'],
                ] as [EditorTab, string][]
              ).map(([key, label]) => {
                const active = activeTab === key;
                return (
                  <button
                    key={key}
                    type="button"
                    onClick={() => setActiveTab(key)}
                    className={`border-b-2 py-3 text-xs font-semibold transition-colors whitespace-nowrap shrink-0 ${
                      active
                        ? 'border-blue-600 text-blue-600 dark:border-blue-400 dark:text-blue-400'
                        : 'border-transparent text-slate-600 hover:text-slate-900 dark:text-slate-400 dark:hover:text-slate-100'
                    }`}
                  >
                    {label}
                  </button>
                );
              })}
            </div>

            {/* Tab Content Body */}
            <div className="min-h-0 flex-1 space-y-5 overflow-y-auto p-6">
              {saveError && (
                <div className="rounded-lg border border-red-200 bg-red-50 px-4 py-2.5 text-xs text-red-700 dark:border-red-900/50 dark:bg-red-950/50 dark:text-red-300">
                  {saveError}
                </div>
              )}

              {activeTab === 'general' && (
                <div className="space-y-4">
                  <div className="grid grid-cols-1 gap-4 sm:grid-cols-2">
                    <div>
                      <label className="mb-1.5 block text-xs font-medium text-slate-700 dark:text-slate-300">
                        Profile Name *
                      </label>
                      <input
                        type="text"
                        value={draft.name}
                        onChange={(e) => setDraft({ ...draft, name: e.target.value })}
                        placeholder="e.g., US Storefront — New York"
                        className="w-full rounded-lg border border-slate-300 bg-white px-3 py-2 text-sm text-slate-900 focus:border-blue-600 focus:outline-none dark:border-slate-700 dark:bg-slate-950 dark:text-slate-100"
                      />
                    </div>
                    <div>
                      <label className="mb-1.5 block text-xs font-medium text-slate-700 dark:text-slate-300">
                        Group
                      </label>
                      <select
                        value={draft.groupId}
                        onChange={(e) => setDraft({ ...draft, groupId: e.target.value })}
                        className="w-full rounded-lg border border-slate-300 bg-white px-3 py-2 text-sm text-slate-900 focus:border-blue-600 focus:outline-none dark:border-slate-700 dark:bg-slate-950 dark:text-slate-100"
                      >
                        {groups.map((g) => (
                          <option key={g.id} value={g.id}>
                            {g.name}
                          </option>
                        ))}
                      </select>
                    </div>
                  </div>

                  <div>
                    <label className="mb-1.5 block text-xs font-medium text-slate-700 dark:text-slate-300">
                      Isolated Cookie & Partition Storage
                    </label>
                    <input
                      type="text"
                      readOnly
                      value={`${draft.cookieStorage.partitionKey} (${draft.cookieStorage.cookiesCount} cookies · ${draft.cookieStorage.cacheSizeMb} MB cache)`}
                      className="w-full rounded-lg border border-slate-200 bg-slate-50 px-3 py-2 font-mono text-xs text-slate-600 dark:border-slate-800 dark:bg-slate-950 dark:text-slate-400"
                    />
                  </div>

                  <div>
                    <label className="mb-1.5 block text-xs font-medium text-slate-700 dark:text-slate-300">
                      Notes
                    </label>
                    <textarea
                      rows={4}
                      value={draft.notes}
                      onChange={(e) => setDraft({ ...draft, notes: e.target.value })}
                      placeholder="Workspace purpose, region notes, or workflow reminders"
                      className="w-full rounded-lg border border-slate-300 bg-white px-3 py-2 text-xs text-slate-900 focus:border-blue-600 focus:outline-none dark:border-slate-700 dark:bg-slate-950 dark:text-slate-100"
                    />
                  </div>
                </div>
              )}

              {activeTab === 'proxy' && (
                <div className="space-y-4">
                  <div className="flex flex-wrap items-center justify-between gap-2">
                    <span className="text-xs font-medium text-slate-700 dark:text-slate-300">
                      Quick GeoIP Test Endpoints
                    </span>
                    <div className="flex flex-wrap gap-1.5">
                      {QUICK_REGION_IPS.map((preset) => (
                        <button
                          key={preset.host}
                          type="button"
                          onClick={() => {
                            setDraft((prev) => ({
                              ...prev,
                              proxy: {
                                ...prev.proxy,
                                mode: prev.proxy.mode === 'direct' ? 'http' : prev.proxy.mode,
                                host: preset.host,
                                port: preset.port,
                              },
                            }));
                            handleCheckProxy(preset.host, preset.port);
                          }}
                          className="rounded-md border border-slate-200 bg-slate-50 px-2 py-1 text-[11px] font-medium text-slate-700 hover:border-blue-400 hover:text-blue-600 dark:border-slate-700 dark:bg-slate-800 dark:text-slate-300"
                        >
                          {preset.label}
                        </button>
                      ))}
                    </div>
                  </div>

                  <div className="grid grid-cols-1 gap-3 sm:grid-cols-12">
                    <div className="sm:col-span-3">
                      <label className="mb-1.5 block text-xs font-medium text-slate-700 dark:text-slate-300">
                        Proxy Type
                      </label>
                      <select
                        value={draft.proxy.mode}
                        onChange={(e) =>
                          setDraft({
                            ...draft,
                            proxy: { ...draft.proxy, mode: e.target.value as ProxyMode },
                          })
                        }
                        className="w-full rounded-lg border border-slate-300 bg-white px-3 py-2 text-xs text-slate-900 focus:border-blue-600 focus:outline-none dark:border-slate-700 dark:bg-slate-950 dark:text-slate-100"
                      >
                        <option value="http">HTTP</option>
                        <option value="https">HTTPS</option>
                        <option value="socks5">SOCKS5</option>
                        <option value="direct">Direct (No Proxy)</option>
                      </select>
                    </div>
                    <div className="sm:col-span-9">
                      <label className="mb-1.5 block text-xs font-medium text-slate-700 dark:text-slate-300">
                        Quick Paste (ip:port:user:pass or socks5://user:pass@ip:port)
                      </label>
                      <input
                        type="text"
                        value={quickProxyPaste}
                        onChange={(e) => handleQuickPasteChange(e.target.value)}
                        placeholder="Paste proxy string to auto-split"
                        className="w-full rounded-lg border border-slate-300 bg-white px-3 py-2 font-mono text-xs text-slate-900 focus:border-blue-600 focus:outline-none dark:border-slate-700 dark:bg-slate-950 dark:text-slate-100"
                      />
                    </div>
                  </div>

                  {draft.proxy.mode !== 'direct' && (
                    <div className="grid grid-cols-1 gap-3 sm:grid-cols-12">
                      <div className="sm:col-span-5">
                        <label className="mb-1.5 block text-xs font-medium text-slate-700 dark:text-slate-300">
                          Proxy Host
                        </label>
                        <input
                          type="text"
                          value={draft.proxy.host}
                          onChange={(e) =>
                            setDraft({
                              ...draft,
                              proxy: { ...draft.proxy, host: e.target.value, status: 'unchecked' },
                            })
                          }
                          placeholder="104.28.14.92"
                          className="w-full rounded-lg border border-slate-300 bg-white px-3 py-2 font-mono text-xs text-slate-900 focus:border-blue-600 focus:outline-none dark:border-slate-700 dark:bg-slate-950 dark:text-slate-100"
                        />
                      </div>
                      <div className="sm:col-span-2">
                        <label className="mb-1.5 block text-xs font-medium text-slate-700 dark:text-slate-300">
                          Port
                        </label>
                        <input
                          type="number"
                          value={draft.proxy.port ?? ''}
                          onChange={(e) =>
                            setDraft({
                              ...draft,
                              proxy: {
                                ...draft.proxy,
                                port: e.target.value ? Number(e.target.value) : null,
                                status: 'unchecked',
                              },
                            })
                          }
                          placeholder="8080"
                          className="w-full rounded-lg border border-slate-300 bg-white px-3 py-2 font-mono text-xs text-slate-900 tabular-nums focus:border-blue-600 focus:outline-none dark:border-slate-700 dark:bg-slate-950 dark:text-slate-100"
                        />
                      </div>
                      <div className="sm:col-span-2">
                        <label className="mb-1.5 block text-xs font-medium text-slate-700 dark:text-slate-300">
                          Username
                        </label>
                        <input
                          type="text"
                          value={draft.proxy.username}
                          onChange={(e) =>
                            setDraft({
                              ...draft,
                              proxy: { ...draft.proxy, username: e.target.value },
                            })
                          }
                          placeholder="Optional"
                          className="w-full rounded-lg border border-slate-300 bg-white px-3 py-2 font-mono text-xs text-slate-900 focus:border-blue-600 focus:outline-none dark:border-slate-700 dark:bg-slate-950 dark:text-slate-100"
                        />
                      </div>
                      <div className="sm:col-span-3">
                        <label className="mb-1.5 block text-xs font-medium text-slate-700 dark:text-slate-300">
                          Password
                        </label>
                        <input
                          type="password"
                          value={draft.proxy.password || ''}
                          onChange={(e) =>
                            setDraft({
                              ...draft,
                              proxy: {
                                ...draft.proxy,
                                password: e.target.value,
                                hasPassword: Boolean(e.target.value),
                              },
                            })
                          }
                          placeholder={
                            draft.proxy.hasPassword ? 'Saved on server (hidden)' : 'Optional'
                          }
                          className="w-full rounded-lg border border-slate-300 bg-white px-3 py-2 font-mono text-xs text-slate-900 focus:border-blue-600 focus:outline-none dark:border-slate-700 dark:bg-slate-950 dark:text-slate-100"
                        />
                      </div>
                    </div>
                  )}

                  <div className="flex flex-wrap items-center justify-between gap-3 rounded-lg border border-slate-200 bg-slate-50 px-4 py-3 dark:border-slate-800 dark:bg-slate-950">
                    <div className="text-xs">
                      <div className="font-medium text-slate-900 dark:text-slate-100">
                        {draft.proxy.resolvedIp
                          ? `${draft.proxy.city ? `${draft.proxy.city}, ` : ''}${draft.proxy.country} (${draft.proxy.resolvedIp})`
                          : 'Proxy not checked yet'}
                      </div>
                      <div className="text-slate-500 dark:text-slate-400">
                        {draft.proxy.checkNote ||
                          'Tests real TCP connection, GeoIP location, DNSBL blacklist status, and fraud score.'}
                      </div>
                    </div>
                    <div className="flex flex-wrap items-center gap-2">
                      <button
                        type="button"
                        disabled={checkingFraud || (!draft.proxy.host && !draft.proxy.resolvedIp)}
                        onClick={() => handleCheckFraud()}
                        className="inline-flex items-center gap-1.5 rounded-lg border border-slate-300 bg-white px-3 py-2 text-xs font-medium text-slate-700 hover:border-blue-400 hover:text-blue-600 disabled:opacity-50 whitespace-nowrap shrink-0 dark:border-slate-700 dark:bg-slate-900 dark:text-slate-200"
                      >
                        <ShieldAlert className={`h-3.5 w-3.5 ${checkingFraud ? 'animate-spin' : ''}`} />
                        {checkingFraud ? 'Scanning...' : 'IP Blacklist & Risk'}
                      </button>
                      <button
                        type="button"
                        disabled={checkingProxy || !draft.proxy.host}
                        onClick={() => handleCheckProxy()}
                        className="inline-flex items-center gap-1.5 rounded-lg bg-blue-600 px-3.5 py-2 text-xs font-medium text-white hover:bg-blue-700 disabled:opacity-50 whitespace-nowrap shrink-0"
                      >
                        <RefreshCw className={`h-3.5 w-3.5 ${checkingProxy ? 'animate-spin' : ''}`} />
                        {checkingProxy ? 'Testing...' : 'Test Proxy & Fraud'}
                      </button>
                    </div>
                  </div>

                  {(fraudResult || typeof draft.proxy.fraudScore === 'number') && (
                    <div
                      className={`space-y-2 rounded-lg border p-3.5 text-xs ${
                        draft.proxy.blacklisted || (draft.proxy.fraudScore ?? 0) >= 55
                          ? 'border-red-200 bg-red-50/70 text-red-950 dark:border-red-900/50 dark:bg-red-950/35 dark:text-red-200'
                          : (draft.proxy.fraudScore ?? 0) >= 25 || draft.proxy.isDatacenterOrHosting
                            ? 'border-amber-200 bg-amber-50/70 text-amber-950 dark:border-amber-900/50 dark:bg-amber-950/35 dark:text-amber-200'
                            : 'border-emerald-200 bg-emerald-50/70 text-emerald-950 dark:border-emerald-900/50 dark:bg-emerald-950/35 dark:text-emerald-200'
                      }`}
                    >
                      <div className="flex flex-wrap items-center justify-between gap-2">
                        <LiveSignalIndicator
                          variant={
                            draft.proxy.blacklisted || (draft.proxy.fraudScore ?? 0) >= 55
                              ? 'red'
                              : (draft.proxy.fraudScore ?? 0) >= 25 || draft.proxy.isDatacenterOrHosting
                                ? 'amber'
                                : 'green'
                          }
                          label={`IP Fraud Score: ${draft.proxy.fraudScore ?? 0}/100 (${
                            draft.proxy.blacklisted
                              ? 'BLACKLISTED'
                              : (draft.proxy.fraudLevel || 'low').toUpperCase()
                          })`}
                          compact
                        />
                        {fraudResult?.reverseDns && (
                          <span className="font-mono text-[11px] opacity-80">
                            PTR: {fraudResult.reverseDns}
                          </span>
                        )}
                      </div>
                      {fraudResult ? (
                        <div className="grid grid-cols-1 gap-1 sm:grid-cols-2">
                          {fraudResult.signals.map((sig, i) => (
                            <div key={i} className="text-[11px] opacity-90">
                              <span className="font-semibold">{sig.label}:</span> {sig.detail}
                            </div>
                          ))}
                        </div>
                      ) : (
                        draft.proxy.fraudSignals &&
                        draft.proxy.fraudSignals.length > 0 && (
                          <div className="space-y-1 text-[11px] opacity-90">
                            {draft.proxy.fraudSignals.map((sig, i) => (
                              <div key={i}>{sig}</div>
                            ))}
                          </div>
                        )
                      )}
                    </div>
                  )}

                  {proxyCheckError && (
                    <div className="rounded-lg border border-amber-200 bg-amber-50 px-3 py-2 text-xs text-amber-800 dark:border-amber-900/50 dark:bg-amber-950/50 dark:text-amber-300">
                      {proxyCheckError}
                    </div>
                  )}
                </div>
              )}

              {activeTab === 'platform' && (
                <div className="space-y-4">
                  <div className="grid grid-cols-1 gap-4 sm:grid-cols-2">
                    <div>
                      <div className="mb-1.5 flex items-center justify-between gap-2">
                        <label className="block text-xs font-medium text-slate-700 dark:text-slate-300">
                          Target Platform / Account Tag
                        </label>
                        {autoSyncPlatformTag ? (
                          <span className="text-[10px] font-medium text-emerald-600 dark:text-emerald-400">
                            ● Auto-synced from UA
                          </span>
                        ) : (
                          <button
                            type="button"
                            onClick={() => {
                              setAutoSyncPlatformTag(true);
                              setDraft((prev) => ({
                                ...prev,
                                platformAccount: derivePlatformTagFromUserAgent(
                                  prev.fingerprint.userAgent,
                                ),
                              }));
                            }}
                            className="text-[10px] font-medium text-blue-600 hover:underline dark:text-blue-400"
                          >
                            Sync from UA
                          </button>
                        )}
                      </div>
                      <input
                        type="text"
                        value={draft.platformAccount}
                        onChange={(e) => handlePlatformTagChange(e.target.value)}
                        placeholder="Auto-follows User-Agent (or paste UA here)"
                        className="w-full rounded-lg border border-slate-300 bg-white px-3 py-2 text-xs text-slate-900 focus:border-blue-600 focus:outline-none dark:border-slate-700 dark:bg-slate-950 dark:text-slate-100"
                      />
                    </div>
                    <div>
                      <label className="mb-1.5 block text-xs font-medium text-slate-700 dark:text-slate-300">
                        Browser Preset
                      </label>
                      <select
                        value={
                          UA_PRESETS.find((p) => p.userAgent === draft.fingerprint.userAgent)?.id ||
                          'custom'
                        }
                        onChange={(e) => {
                          const found = UA_PRESETS.find((p) => p.id === e.target.value);
                          if (found) handleUserAgentUpdate(found.userAgent);
                        }}
                        className="w-full rounded-lg border border-slate-300 bg-white px-3 py-2 text-xs text-slate-900 focus:border-blue-600 focus:outline-none dark:border-slate-700 dark:bg-slate-950 dark:text-slate-100"
                      >
                        {UA_PRESETS.map((preset) => (
                          <option key={preset.id} value={preset.id}>
                            {preset.label}
                          </option>
                        ))}
                        <option value="custom">Custom User-Agent</option>
                      </select>
                    </div>
                  </div>

                  <div>
                    <div className="mb-1.5 flex items-center justify-between gap-2">
                      <label className="block text-xs font-medium text-slate-700 dark:text-slate-300">
                        User-Agent
                      </label>
                      <span className="text-[10px] text-slate-500 dark:text-slate-400">
                        Pasting a UA updates Platform Tag, OS, Hardware & WebGL automatically
                      </span>
                    </div>
                    <textarea
                      rows={2}
                      value={draft.fingerprint.userAgent}
                      onChange={(e) => handleUserAgentUpdate(e.target.value)}
                      placeholder="Paste any User-Agent string..."
                      className="w-full rounded-lg border border-slate-300 bg-white px-3 py-2 font-mono text-xs text-slate-900 focus:border-blue-600 focus:outline-none dark:border-slate-700 dark:bg-slate-950 dark:text-slate-100"
                    />
                  </div>

                  <div className="grid grid-cols-1 gap-4 sm:grid-cols-2">
                    <div>
                      <label className="mb-1.5 block text-xs font-medium text-slate-700 dark:text-slate-300">
                        CPU Cores (Concurrency)
                      </label>
                      <select
                        value={draft.fingerprint.hardwareConcurrency}
                        onChange={(e) =>
                          setDraft({
                            ...draft,
                            fingerprint: {
                              ...draft.fingerprint,
                              hardwareConcurrency: Number(e.target.value),
                            },
                          })
                        }
                        className="w-full rounded-lg border border-slate-300 bg-white px-3 py-2 text-xs text-slate-900 dark:border-slate-700 dark:bg-slate-950 dark:text-slate-100"
                      >
                        {[2, 4, 6, 8, 12, 16].map((c) => (
                          <option key={c} value={c}>
                            {c} Cores
                          </option>
                        ))}
                      </select>
                    </div>
                    <div>
                      <label className="mb-1.5 block text-xs font-medium text-slate-700 dark:text-slate-300">
                        Device Memory (GB)
                      </label>
                      <select
                        value={draft.fingerprint.deviceMemory}
                        onChange={(e) =>
                          setDraft({
                            ...draft,
                            fingerprint: {
                              ...draft.fingerprint,
                              deviceMemory: Number(e.target.value),
                            },
                          })
                        }
                        className="w-full rounded-lg border border-slate-300 bg-white px-3 py-2 text-xs text-slate-900 dark:border-slate-700 dark:bg-slate-950 dark:text-slate-100"
                      >
                        {[4, 8, 16, 32].map((m) => (
                          <option key={m} value={m}>
                            {m} GB
                          </option>
                        ))}
                      </select>
                    </div>
                    <div>
                      <label className="mb-1.5 block text-xs font-medium text-slate-700 dark:text-slate-300">
                        WebGL Vendor (Desktop Engine Metadata)
                      </label>
                      <input
                        type="text"
                        value={draft.fingerprint.webglVendor}
                        onChange={(e) =>
                          setDraft({
                            ...draft,
                            fingerprint: { ...draft.fingerprint, webglVendor: e.target.value },
                          })
                        }
                        className="w-full rounded-lg border border-slate-300 bg-white px-3 py-2 font-mono text-xs text-slate-900 dark:border-slate-700 dark:bg-slate-950 dark:text-slate-100"
                      />
                    </div>
                    <div>
                      <label className="mb-1.5 block text-xs font-medium text-slate-700 dark:text-slate-300">
                        WebGL Renderer (Desktop Engine Metadata)
                      </label>
                      <input
                        type="text"
                        value={draft.fingerprint.webglRenderer}
                        onChange={(e) =>
                          setDraft({
                            ...draft,
                            fingerprint: { ...draft.fingerprint, webglRenderer: e.target.value },
                          })
                        }
                        className="w-full rounded-lg border border-slate-300 bg-white px-3 py-2 font-mono text-xs text-slate-900 dark:border-slate-700 dark:bg-slate-950 dark:text-slate-100"
                      />
                    </div>
                  </div>
                </div>
              )}

              {activeTab === 'fingerprint' && (
                <div className="space-y-5">
                  {/* Anti-Leak Guard Banner */}
                  <div className="flex flex-wrap items-center justify-between gap-2 rounded-lg border border-emerald-200 bg-emerald-50/70 px-3.5 py-2.5 text-xs dark:border-emerald-900/50 dark:bg-emerald-950/40">
                    <span className="font-medium text-emerald-900 dark:text-emerald-200">
                      Fail-Closed Anti-Leak Guard (locks WebRTC & unproxied requests)
                    </span>
                    <input
                      type="checkbox"
                      checked={draft.fingerprint.strictLeakGuard !== false}
                      onChange={(e) => {
                        const enabled = e.target.checked;
                        setDraft((prev) => ({
                          ...prev,
                          fingerprint: {
                            ...prev.fingerprint,
                            strictLeakGuard: enabled,
                            webrtcMode:
                              enabled && prev.fingerprint.webrtcMode === 'real'
                                ? 'disabled'
                                : prev.fingerprint.webrtcMode,
                            canvasMode: enabled ? 'noise' : prev.fingerprint.canvasMode,
                            audioMode: enabled ? 'noise' : prev.fingerprint.audioMode,
                          },
                        }));
                      }}
                      className="h-4 w-4 rounded border-emerald-400 text-emerald-600"
                    />
                  </div>

                  {/* WebRTC Row */}
                  <div className="grid grid-cols-1 items-center gap-3 sm:grid-cols-12">
                    <label className="text-xs font-medium text-slate-600 sm:col-span-3 dark:text-slate-400">
                      WebRTC
                    </label>
                    <div className="sm:col-span-9">
                      <div className="inline-flex flex-wrap items-center gap-1 rounded-lg bg-slate-100 p-1 dark:bg-slate-950">
                        {(
                          [
                            ['forward', 'Forward'],
                            ['replace', 'Replace'],
                            ['real', 'Real'],
                            ['disabled', 'Disabled'],
                            ['disable_udp', 'Disable UDP'],
                          ] as [WebRtcMode, string][]
                        ).map(([mode, label]) => {
                          const blocked =
                            mode === 'real' && draft.fingerprint.strictLeakGuard !== false;
                          return (
                            <button
                              key={mode}
                              type="button"
                              disabled={blocked}
                              onClick={() =>
                                setDraft((prev) => ({
                                  ...prev,
                                  fingerprint: { ...prev.fingerprint, webrtcMode: mode },
                                }))
                              }
                              className={`${segBtn(draft.fingerprint.webrtcMode === mode)} ${
                                blocked ? 'cursor-not-allowed opacity-40' : ''
                              }`}
                            >
                              {label}
                            </button>
                          );
                        })}
                      </div>
                    </div>
                  </div>

                  {/* Timezone Row */}
                  <div className="grid grid-cols-1 items-start gap-3 sm:grid-cols-12">
                    <label className="pt-2 text-xs font-medium text-slate-600 sm:col-span-3 dark:text-slate-400">
                      Timezone
                    </label>
                    <div className="space-y-2 sm:col-span-9">
                      <div className="inline-flex items-center gap-1 rounded-lg bg-slate-100 p-1 dark:bg-slate-950">
                        {(
                          [
                            ['ip', 'Based on IP'],
                            ['real', 'Real'],
                            ['custom', 'Custom'],
                          ] as const
                        ).map(([mode, label]) => (
                          <button
                            key={mode}
                            type="button"
                            onClick={() =>
                              setDraft((prev) => ({
                                ...prev,
                                fingerprint: { ...prev.fingerprint, timezoneMode: mode },
                                locale: {
                                  ...prev.locale,
                                  autoMatchTimezone: mode === 'ip',
                                  timezone:
                                    mode === 'ip' && prev.proxy.timezone
                                      ? prev.proxy.timezone
                                      : prev.locale.timezone,
                                },
                              }))
                            }
                            className={segBtn(draft.fingerprint.timezoneMode === mode)}
                          >
                            {label}
                          </button>
                        ))}
                      </div>
                      {draft.fingerprint.timezoneMode === 'custom' && (
                        <input
                          type="text"
                          value={draft.locale.timezone}
                          onChange={(e) =>
                            setDraft((prev) => ({
                              ...prev,
                              locale: { ...prev.locale, timezone: e.target.value },
                            }))
                          }
                          placeholder="America/New_York"
                          className="block w-full max-w-xs rounded-lg border border-slate-300 bg-white px-3 py-1.5 font-mono text-xs text-slate-900 dark:border-slate-700 dark:bg-slate-950 dark:text-slate-100"
                        />
                      )}
                    </div>
                  </div>

                  {/* Location Row */}
                  <div className="grid grid-cols-1 items-start gap-3 sm:grid-cols-12">
                    <label className="pt-2 text-xs font-medium text-slate-600 sm:col-span-3 dark:text-slate-400">
                      Location
                    </label>
                    <div className="space-y-2.5 sm:col-span-9">
                      <div className="inline-flex items-center gap-1 rounded-lg bg-slate-100 p-1 dark:bg-slate-950">
                        {(
                          [
                            ['ip', 'Based on IP'],
                            ['custom', 'Custom'],
                            ['block', 'Block'],
                          ] as const
                        ).map(([mode, label]) => (
                          <button
                            key={mode}
                            type="button"
                            onClick={() =>
                              setDraft((prev) => ({
                                ...prev,
                                fingerprint: { ...prev.fingerprint, locationMode: mode },
                                locale: {
                                  ...prev.locale,
                                  autoMatchGeolocation: mode === 'ip',
                                  geoPermission:
                                    mode === 'block'
                                      ? 'block'
                                      : prev.locale.geoPermission === 'block'
                                        ? 'ask'
                                        : prev.locale.geoPermission,
                                },
                              }))
                            }
                            className={segBtn(draft.fingerprint.locationMode === mode)}
                          >
                            {label}
                          </button>
                        ))}
                      </div>

                      {draft.fingerprint.locationMode !== 'block' && (
                        <div className="flex flex-wrap items-center gap-5 text-xs text-slate-700 dark:text-slate-300">
                          <label className="flex cursor-pointer items-center gap-2">
                            <input
                              type="radio"
                              name="geoPerm"
                              checked={draft.locale.geoPermission === 'ask'}
                              onChange={() =>
                                setDraft((prev) => ({
                                  ...prev,
                                  locale: { ...prev.locale, geoPermission: 'ask' },
                                }))
                              }
                              className="text-blue-600"
                            />
                            Ask each time
                          </label>
                          <label className="flex cursor-pointer items-center gap-2">
                            <input
                              type="radio"
                              name="geoPerm"
                              checked={draft.locale.geoPermission === 'allow'}
                              onChange={() =>
                                setDraft((prev) => ({
                                  ...prev,
                                  locale: { ...prev.locale, geoPermission: 'allow' },
                                }))
                              }
                              className="text-blue-600"
                            />
                            Always allow
                          </label>
                        </div>
                      )}

                      {draft.fingerprint.locationMode === 'custom' && (
                        <div className="flex max-w-xs gap-2">
                          <input
                            type="number"
                            step="0.0001"
                            value={draft.locale.latitude}
                            onChange={(e) =>
                              setDraft((prev) => ({
                                ...prev,
                                locale: { ...prev.locale, latitude: Number(e.target.value) },
                              }))
                            }
                            placeholder="Latitude"
                            className="w-1/2 rounded-lg border border-slate-300 bg-white px-2.5 py-1.5 font-mono text-xs dark:border-slate-700 dark:bg-slate-950"
                          />
                          <input
                            type="number"
                            step="0.0001"
                            value={draft.locale.longitude}
                            onChange={(e) =>
                              setDraft((prev) => ({
                                ...prev,
                                locale: { ...prev.locale, longitude: Number(e.target.value) },
                              }))
                            }
                            placeholder="Longitude"
                            className="w-1/2 rounded-lg border border-slate-300 bg-white px-2.5 py-1.5 font-mono text-xs dark:border-slate-700 dark:bg-slate-950"
                          />
                        </div>
                      )}
                    </div>
                  </div>

                  {/* Language Row */}
                  <div className="grid grid-cols-1 items-start gap-3 sm:grid-cols-12">
                    <label className="pt-2 text-xs font-medium text-slate-600 sm:col-span-3 dark:text-slate-400">
                      Language
                    </label>
                    <div className="space-y-2 sm:col-span-9">
                      <div className="inline-flex items-center gap-1 rounded-lg bg-slate-100 p-1 dark:bg-slate-950">
                        {(
                          [
                            ['ip', 'Based on IP'],
                            ['custom', 'Custom'],
                          ] as const
                        ).map(([mode, label]) => (
                          <button
                            key={mode}
                            type="button"
                            onClick={() =>
                              setDraft((prev) => ({
                                ...prev,
                                fingerprint: { ...prev.fingerprint, languageMode: mode },
                                locale: { ...prev.locale, autoMatchLanguage: mode === 'ip' },
                              }))
                            }
                            className={segBtn(draft.fingerprint.languageMode === mode)}
                          >
                            {label}
                          </button>
                        ))}
                      </div>
                      {draft.fingerprint.languageMode === 'custom' && (
                        <input
                          type="text"
                          value={draft.locale.acceptLanguage}
                          onChange={(e) => {
                            const val = e.target.value;
                            const langs = val
                              .split(',')
                              .map((part) => part.split(';')[0].trim())
                              .filter(Boolean);
                            setDraft((prev) => ({
                              ...prev,
                              locale: {
                                ...prev.locale,
                                acceptLanguage: val,
                                languages: langs.length ? langs : ['en-US'],
                              },
                            }));
                          }}
                          className="block w-full max-w-sm rounded-lg border border-slate-300 bg-white px-3 py-1.5 font-mono text-xs dark:border-slate-700 dark:bg-slate-950"
                        />
                      )}
                    </div>
                  </div>

                  {/* Display Language Row */}
                  <div className="grid grid-cols-1 items-center gap-3 sm:grid-cols-12">
                    <label className="text-xs font-medium text-slate-600 sm:col-span-3 dark:text-slate-400">
                      Display language
                    </label>
                    <div className="sm:col-span-9">
                      <div className="inline-flex items-center gap-1 rounded-lg bg-slate-100 p-1 dark:bg-slate-950">
                        {(
                          [
                            ['language', 'Based on Language'],
                            ['real', 'Real'],
                            ['custom', 'Custom'],
                          ] as const
                        ).map(([mode, label]) => (
                          <button
                            key={mode}
                            type="button"
                            onClick={() =>
                              setDraft((prev) => ({
                                ...prev,
                                fingerprint: { ...prev.fingerprint, displayLanguageMode: mode },
                              }))
                            }
                            className={segBtn(draft.fingerprint.displayLanguageMode === mode)}
                          >
                            {label}
                          </button>
                        ))}
                      </div>
                    </div>
                  </div>

                  {/* Screen Resolution Row */}
                  <div className="grid grid-cols-1 items-start gap-3 sm:grid-cols-12">
                    <label className="pt-2 text-xs font-medium text-slate-600 sm:col-span-3 dark:text-slate-400">
                      Screen Resolution
                    </label>
                    <div className="space-y-2.5 sm:col-span-9">
                      <div className="inline-flex items-center gap-1 rounded-lg bg-slate-100 p-1 dark:bg-slate-950">
                        {(
                          [
                            ['random', 'Random'],
                            ['predefined', 'Predefined'],
                            ['custom', 'Custom'],
                          ] as const
                        ).map(([mode, label]) => (
                          <button
                            key={mode}
                            type="button"
                            onClick={() => {
                              if (mode === 'random') {
                                const pick =
                                  SCREEN_RESOLUTIONS[
                                    Math.floor(Math.random() * SCREEN_RESOLUTIONS.length)
                                  ];
                                setDraft((prev) => ({
                                  ...prev,
                                  fingerprint: {
                                    ...prev.fingerprint,
                                    screenMode: mode,
                                    screenWidth: pick.w,
                                    screenHeight: pick.h,
                                    devicePixelRatio: pick.dpr,
                                  },
                                }));
                              } else {
                                setDraft((prev) => ({
                                  ...prev,
                                  fingerprint: { ...prev.fingerprint, screenMode: mode },
                                }));
                              }
                            }}
                            className={segBtn(draft.fingerprint.screenMode === mode)}
                          >
                            {label}
                          </button>
                        ))}
                      </div>

                      {draft.fingerprint.screenMode !== 'custom' ? (
                        <select
                          value={`${draft.fingerprint.screenWidth}x${draft.fingerprint.screenHeight}`}
                          onChange={(e) => {
                            const match = SCREEN_RESOLUTIONS.find(
                              (r) => `${r.w}x${r.h}` === e.target.value,
                            );
                            if (match) {
                              setDraft((prev) => ({
                                ...prev,
                                fingerprint: {
                                  ...prev.fingerprint,
                                  screenWidth: match.w,
                                  screenHeight: match.h,
                                  devicePixelRatio: match.dpr,
                                },
                              }));
                            }
                          }}
                          className="block w-full max-w-xs rounded-lg border border-slate-300 bg-white px-3 py-2 text-xs text-slate-900 dark:border-slate-700 dark:bg-slate-950 dark:text-slate-100"
                        >
                          {SCREEN_RESOLUTIONS.map((r) => (
                            <option key={r.label} value={`${r.w}x${r.h}`}>
                              {r.label}
                            </option>
                          ))}
                        </select>
                      ) : (
                        <div className="flex max-w-xs items-center gap-2">
                          <input
                            type="number"
                            value={draft.fingerprint.screenWidth}
                            onChange={(e) =>
                              setDraft((prev) => ({
                                ...prev,
                                fingerprint: {
                                  ...prev.fingerprint,
                                  screenWidth: Number(e.target.value) || 1920,
                                },
                              }))
                            }
                            className="w-1/2 rounded-lg border border-slate-300 bg-white px-2.5 py-1.5 font-mono text-xs dark:border-slate-700 dark:bg-slate-950"
                          />
                          <span className="text-xs text-slate-400">×</span>
                          <input
                            type="number"
                            value={draft.fingerprint.screenHeight}
                            onChange={(e) =>
                              setDraft((prev) => ({
                                ...prev,
                                fingerprint: {
                                  ...prev.fingerprint,
                                  screenHeight: Number(e.target.value) || 1080,
                                },
                              }))
                            }
                            className="w-1/2 rounded-lg border border-slate-300 bg-white px-2.5 py-1.5 font-mono text-xs dark:border-slate-700 dark:bg-slate-950"
                          />
                        </div>
                      )}
                    </div>
                  </div>
                </div>
              )}

              {activeTab === 'advanced' && (
                <div className="space-y-5">
                  <div className="grid grid-cols-1 gap-4 sm:grid-cols-3">
                    <div>
                      <label className="mb-1.5 block text-xs font-medium text-slate-700 dark:text-slate-300">
                        Canvas Mode (Desktop Engine)
                      </label>
                      <select
                        value={draft.fingerprint.canvasMode}
                        onChange={(e) =>
                          setDraft((prev) => ({
                            ...prev,
                            fingerprint: {
                              ...prev.fingerprint,
                              canvasMode: e.target.value as 'noise' | 'real',
                            },
                          }))
                        }
                        className="w-full rounded-lg border border-slate-300 bg-white px-3 py-2 text-xs dark:border-slate-700 dark:bg-slate-950"
                      >
                        <option value="noise">Noise (Per-Profile Seed)</option>
                        {draft.fingerprint.strictLeakGuard === false && (
                          <option value="real">Real</option>
                        )}
                      </select>
                    </div>
                    <div>
                      <label className="mb-1.5 block text-xs font-medium text-slate-700 dark:text-slate-300">
                        AudioContext (Desktop Engine)
                      </label>
                      <select
                        value={draft.fingerprint.audioMode}
                        onChange={(e) =>
                          setDraft((prev) => ({
                            ...prev,
                            fingerprint: {
                              ...prev.fingerprint,
                              audioMode: e.target.value as 'noise' | 'real',
                            },
                          }))
                        }
                        className="w-full rounded-lg border border-slate-300 bg-white px-3 py-2 text-xs dark:border-slate-700 dark:bg-slate-950"
                      >
                        <option value="noise">Noise (Per-Profile Seed)</option>
                        {draft.fingerprint.strictLeakGuard === false && (
                          <option value="real">Real</option>
                        )}
                      </select>
                    </div>
                    <div>
                      <label className="mb-1.5 block text-xs font-medium text-slate-700 dark:text-slate-300">
                        Do Not Track Header
                      </label>
                      <select
                        value={draft.fingerprint.doNotTrack}
                        onChange={(e) =>
                          setDraft((prev) => ({
                            ...prev,
                            fingerprint: {
                              ...prev.fingerprint,
                              doNotTrack: e.target.value as 'unspecified' | '1' | '0',
                            },
                          }))
                        }
                        className="w-full rounded-lg border border-slate-300 bg-white px-3 py-2 text-xs dark:border-slate-700 dark:bg-slate-950"
                      >
                        <option value="unspecified">Unspecified</option>
                        <option value="1">1 (Enabled)</option>
                        <option value="0">0 (Disabled)</option>
                      </select>
                    </div>
                  </div>

                  <div>
                    <label className="mb-2 block text-xs font-medium text-slate-700 dark:text-slate-300">
                      Attached Profile Extensions
                    </label>
                    <div className="grid grid-cols-1 gap-2 sm:grid-cols-2">
                      {extensions.map((ext) => {
                        const enabled = draft.extensions.includes(ext.id);
                        return (
                          <label
                            key={ext.id}
                            className="flex cursor-pointer items-center justify-between rounded-lg border border-slate-200 px-3 py-2 hover:bg-slate-50 dark:border-slate-800 dark:hover:bg-slate-800/60"
                          >
                            <div>
                              <div className="text-xs font-medium text-slate-900 dark:text-slate-100">
                                {ext.name}
                              </div>
                              <div className="text-[11px] text-slate-500 dark:text-slate-400">
                                {ext.category} · v{ext.version}
                              </div>
                            </div>
                            <input
                              type="checkbox"
                              checked={enabled}
                              onChange={(e) => {
                                const next = e.target.checked
                                  ? [...draft.extensions, ext.id]
                                  : draft.extensions.filter((id) => id !== ext.id);
                                setDraft((prev) => ({ ...prev, extensions: next }));
                              }}
                              className="h-4 w-4 rounded border-slate-300 text-blue-600"
                            />
                          </label>
                        );
                      })}
                    </div>
                  </div>

                  {/* Human Typing (Form-Fill Cadence) */}
                  <div className="rounded-xl border border-slate-200 bg-slate-50/70 p-4 dark:border-[#1E2433] dark:bg-slate-950">
                    <div className="flex flex-wrap items-center justify-between gap-3">
                      <div className="flex items-center gap-2.5">
                        <div className="flex h-8 w-8 items-center justify-center rounded-lg bg-blue-600/10 text-blue-600 dark:bg-blue-500/15 dark:text-blue-400">
                          <Keyboard className="h-4 w-4" />
                        </div>
                        <div>
                          <div className="text-xs font-semibold text-slate-900 dark:text-slate-100">
                            Human Typing (Form-Fill Cadence)
                          </div>
                          <div className="text-[11px] text-slate-500 dark:text-slate-400">
                            Simulates natural keystroke intervals, punctuation pauses, and optional corrections when filling forms.
                          </div>
                        </div>
                      </div>
                      <label className="flex cursor-pointer items-center gap-2 text-xs font-medium text-slate-700 dark:text-slate-200">
                        <input
                          type="checkbox"
                          checked={humanTyping.enabled}
                          onChange={(e) =>
                            setDraft((prev) => ({
                              ...prev,
                              fingerprint: {
                                ...prev.fingerprint,
                                humanTyping: {
                                  ...(prev.fingerprint.humanTyping || getDefaultHumanTyping()),
                                  enabled: e.target.checked,
                                },
                              },
                            }))
                          }
                          className="h-4 w-4 rounded border-slate-300 text-blue-600"
                        />
                        Enabled
                      </label>
                    </div>

                    {humanTyping.enabled && (
                      <div className="mt-4 grid grid-cols-1 gap-4 border-t border-slate-200 pt-4 sm:grid-cols-12 dark:border-slate-800">
                        <div className="sm:col-span-12">
                          <label className="mb-1.5 block text-[11px] font-medium text-slate-600 dark:text-slate-400">
                            Form Input Mode (When Pasting Text)
                          </label>
                          <div className="inline-flex flex-wrap items-center gap-1 rounded-lg bg-slate-200/70 p-1 dark:bg-slate-900">
                            <button
                              type="button"
                              onClick={() =>
                                setDraft((prev) => ({
                                  ...prev,
                                  fingerprint: {
                                    ...prev.fingerprint,
                                    humanTyping: {
                                      ...(prev.fingerprint.humanTyping || getDefaultHumanTyping()),
                                      pasteMode: 'typing',
                                    },
                                  },
                                }))
                              }
                              className={segBtn((humanTyping.pasteMode || 'typing') === 'typing')}
                            >
                              Typing Mode (Paste auto-types char-by-char)
                            </button>
                            <button
                              type="button"
                              onClick={() =>
                                setDraft((prev) => ({
                                  ...prev,
                                  fingerprint: {
                                    ...prev.fingerprint,
                                    humanTyping: {
                                      ...(prev.fingerprint.humanTyping || getDefaultHumanTyping()),
                                      pasteMode: 'paste',
                                    },
                                  },
                                }))
                              }
                              className={segBtn(humanTyping.pasteMode === 'paste')}
                            >
                              Paste Mode (Instant full paste)
                            </button>
                          </div>
                        </div>
                        <div className="sm:col-span-7">
                          <label className="mb-1.5 block text-[11px] font-medium text-slate-600 dark:text-slate-400">
                            Typing Speed Profile
                          </label>
                          <div className="inline-flex flex-wrap items-center gap-1 rounded-lg bg-slate-200/70 p-1 dark:bg-slate-900">
                            {(Object.keys(HUMAN_TYPING_PRESETS) as HumanTypingSpeed[]).map((key) => {
                              const preset = HUMAN_TYPING_PRESETS[key];
                              return (
                                <button
                                  key={key}
                                  type="button"
                                  onClick={() =>
                                    setDraft((prev) => ({
                                      ...prev,
                                      fingerprint: {
                                        ...prev.fingerprint,
                                        humanTyping: {
                                          ...(prev.fingerprint.humanTyping || getDefaultHumanTyping()),
                                          speedPreset: key,
                                          minDelayMs: preset.minDelayMs,
                                          maxDelayMs: preset.maxDelayMs,
                                          punctuationPauseMs: preset.punctuationPauseMs,
                                        },
                                      },
                                    }))
                                  }
                                  className={segBtn(humanTyping.speedPreset === key)}
                                >
                                  {key.charAt(0).toUpperCase() + key.slice(1)} ({preset.minDelayMs}–{preset.maxDelayMs}ms)
                                </button>
                              );
                            })}
                          </div>
                        </div>
                        <div className="sm:col-span-5">
                          <label className="mb-1.5 block text-[11px] font-medium text-slate-600 dark:text-slate-400">
                            Self-Correction Rate
                          </label>
                          <select
                            value={humanTyping.typoCorrectionRate}
                            onChange={(e) =>
                              setDraft((prev) => ({
                                ...prev,
                                fingerprint: {
                                  ...prev.fingerprint,
                                  humanTyping: {
                                    ...(prev.fingerprint.humanTyping || getDefaultHumanTyping()),
                                    typoCorrectionRate: Number(e.target.value),
                                  },
                                },
                              }))
                            }
                            className="w-full rounded-lg border border-slate-300 bg-white px-3 py-1.5 text-xs text-slate-900 dark:border-slate-700 dark:bg-slate-900 dark:text-slate-100"
                          >
                            <option value={0}>0% (No typos)</option>
                            <option value={0.02}>2% (Natural Backspace)</option>
                            <option value={0.04}>4% (Casual Typing)</option>
                            <option value={0.06}>6% (Relaxed Typing)</option>
                          </select>
                        </div>
                      </div>
                    )}
                  </div>

                  <p className="rounded-lg border border-slate-200 bg-slate-50 p-3 text-[11px] text-slate-600 dark:border-slate-800 dark:bg-slate-950 dark:text-slate-400">
                    Note: Documented web preview headers (<code className="font-mono">User-Agent</code>,{' '}
                    <code className="font-mono">Accept-Language</code>, <code className="font-mono">Sec-CH-UA</code>) and Electron Chromium partition APIs (
                    <code className="font-mono">session.fromPartition</code>, <code className="font-mono">setProxy</code>,{' '}
                    <code className="font-mono">setWebRTCIPHandlingPolicy</code>, <code className="font-mono">webContents.sendInputEvent</code>) are actively enforced. Low-level Canvas/WebGL hardware seeds are stored as desktop profile metadata and clearly marked as unsupported in web-only browser previews.
                  </p>
                </div>
              )}
            </div>
          </div>

          {/* Right Sticky Overview Sidebar */}
          <aside className="flex flex-col justify-between border-t border-slate-200 bg-slate-50 p-5 lg:col-span-4 lg:border-t-0 lg:border-l dark:border-[#1E2433] dark:bg-[#0D1018]">
            <div className="space-y-4 overflow-y-auto">
              <div className="flex items-start justify-between gap-2">
                <div>
                  <h3 className="font-display text-sm font-semibold text-slate-900 dark:text-white">
                    Overview
                  </h3>
                  <button
                    type="button"
                    onClick={handleRegenerateFingerprint}
                    className="mt-1.5 inline-flex items-center gap-1.5 text-xs font-medium text-blue-600 hover:text-blue-700 dark:text-blue-400"
                  >
                    <Shuffle className="h-3.5 w-3.5" />
                    New fingerprint
                  </button>
                </div>
                <button
                  type="button"
                  onClick={() => setDraft((prev) => hardenProfileAntiLeak(prev))}
                  className="btn-3d inline-flex items-center gap-1.5 rounded-lg bg-emerald-600 px-2.5 py-1.5 text-[11px] font-semibold text-white hover:bg-emerald-700 whitespace-nowrap"
                >
                  <ShieldCheck className="h-3.5 w-3.5" />
                  Max Anti-Leak Lock
                </button>
              </div>

              {/* Live Red/Green Anti-Leak Protection Meter */}
              <div className="rounded-xl border border-slate-200 bg-white p-3.5 dark:border-[#1E2433] dark:bg-[#10141F]">
                <div className="flex items-center justify-between gap-2">
                  <LiveSignalIndicator
                    variant={leakAudit.status === 'protected' ? 'green' : 'red'}
                    label={`${leakAudit.score}% Protection`}
                    compact
                  />
                  <span className="font-mono text-[11px] text-slate-500 tabular-nums dark:text-slate-400">
                    {leakAudit.riskCount === 0
                      ? 'Zero Risks'
                      : `${leakAudit.riskCount} Alert${leakAudit.riskCount > 1 ? 's' : ''}`}
                  </span>
                </div>
                <div className="mt-2 h-1.5 overflow-hidden rounded-full bg-slate-100 dark:bg-[#1A2030]">
                  <div
                    className={`h-full rounded-full transition-all duration-300 ${
                      leakAudit.status === 'protected' ? 'bg-emerald-500' : 'bg-red-500'
                    }`}
                    style={{ width: `${leakAudit.score}%` }}
                  />
                </div>
                <div className="mt-2.5 grid grid-cols-2 gap-1.5">
                  {leakAudit.checks.map((chk) => (
                    <div
                      key={chk.id}
                      className={`truncate text-[10px] font-medium ${
                        chk.ok
                          ? 'text-emerald-600 dark:text-emerald-400'
                          : 'text-red-600 dark:text-red-400'
                      }`}
                    >
                      {chk.ok ? '●' : '▲'} {chk.label}
                    </div>
                  ))}
                </div>
              </div>

              <div className="space-y-2.5 text-xs">
                {[
                  ['Platform / Tag', draft.platformAccount],
                  [
                    'Browser',
                    `${draft.fingerprint.browserName} ${draft.fingerprint.browserVersion.split('.')[0]} (${draft.fingerprint.os})`,
                  ],
                  [
                    'OS / Device',
                    `${draft.fingerprint.os} ${draft.fingerprint.osVersion} · ${draft.fingerprint.deviceModel}`,
                  ],
                  ['User-Agent', draft.fingerprint.userAgent],
                  ['WebRTC', draft.fingerprint.webrtcMode],
                  [
                    'Timezone',
                    draft.fingerprint.timezoneMode === 'ip'
                      ? `Based on IP (${draft.locale.timezone})`
                      : draft.locale.timezone,
                  ],
                  [
                    'Location',
                    draft.fingerprint.locationMode === 'block'
                      ? 'Blocked'
                      : `[${draft.locale.geoPermission}] ${draft.proxy.city || draft.proxy.countryCode || 'IP'}`,
                  ],
                  [
                    'Language',
                    draft.fingerprint.languageMode === 'ip'
                      ? `Based on IP (${draft.locale.languages[0]})`
                      : draft.locale.languages[0],
                  ],
                  ['Display language', draft.fingerprint.displayLanguageMode],
                  [
                    'Screen',
                    `${draft.fingerprint.screenWidth}x${draft.fingerprint.screenHeight} (@${draft.fingerprint.devicePixelRatio}x)`,
                  ],
                  [
                    'Human Typing',
                    humanTyping.enabled
                      ? `${(humanTyping.pasteMode || 'typing') === 'typing' ? 'Typing Mode' : 'Paste Mode'} · ${humanTyping.speedPreset.charAt(0).toUpperCase() + humanTyping.speedPreset.slice(1)} (${humanTyping.minDelayMs}-${humanTyping.maxDelayMs}ms)`
                      : 'Disabled',
                  ],
                ].map(([label, val]) => (
                  <div key={label} className="grid grid-cols-12 gap-2">
                    <span className="col-span-5 text-slate-500 dark:text-slate-400">{label}</span>
                    <span className="col-span-7 break-all font-mono text-[11px] text-slate-900 dark:text-slate-200">
                      {val}
                    </span>
                  </div>
                ))}
              </div>

              {/* Unified Profile, UA, Proxy & IP Risk Signal Panel */}
              <div className="space-y-2 border-t border-slate-200 pt-3 dark:border-slate-800">
                <div className="flex items-center justify-between gap-2">
                  <span className="text-[11px] font-semibold text-slate-600 dark:text-slate-400">
                    Live Risk & Mismatch Signals
                  </span>
                  <LiveSignalIndicator
                    variant={
                      riskAudit.status === 'high'
                        ? 'red'
                        : riskAudit.status === 'medium'
                          ? 'amber'
                          : 'green'
                    }
                    label={`Risk ${riskAudit.riskScore}/100`}
                    compact
                  />
                </div>
                {riskAudit.items
                  .filter((item) => item.severity !== 'ok')
                  .slice(0, 4)
                  .map((item) => (
                    <div
                      key={item.id}
                      className={`flex items-start gap-2 rounded-md border px-2.5 py-2 text-[11px] ${
                        item.severity === 'high'
                          ? 'border-red-200 bg-red-50/80 text-red-900 dark:border-red-900/50 dark:bg-red-950/35 dark:text-red-200'
                          : 'border-amber-200 bg-amber-50 text-amber-900 dark:border-amber-900/40 dark:bg-amber-950/30 dark:text-amber-200'
                      }`}
                    >
                      <AlertTriangle
                        className={`mt-0.5 h-3.5 w-3.5 shrink-0 ${
                          item.severity === 'high'
                            ? 'text-red-600 dark:text-red-400'
                            : 'text-amber-600 dark:text-amber-400'
                        }`}
                      />
                      <div>
                        <div className="font-semibold">{item.title}</div>
                        <div className="opacity-85">{item.detail}</div>
                      </div>
                    </div>
                  ))}
                {riskAudit.highCount === 0 && riskAudit.mediumCount === 0 && (
                  <div className="flex items-start gap-2 rounded-md border border-emerald-200 bg-emerald-50/70 px-2.5 py-2 text-[11px] text-emerald-900 dark:border-emerald-900/40 dark:bg-emerald-950/30 dark:text-emerald-200">
                    <CheckCircle2 className="mt-0.5 h-3.5 w-3.5 shrink-0 text-emerald-600 dark:text-emerald-400" />
                    <div>
                      <div className="font-medium">No UA, Proxy, or IP Risk Detected</div>
                      <div className="opacity-85">All active configuration signals look clean.</div>
                    </div>
                  </div>
                )}
              </div>

              {/* Consistency Audit */}
              <div className="space-y-2 border-t border-slate-200 pt-3 dark:border-slate-800">
                <div className="text-[11px] font-semibold text-slate-600 dark:text-slate-400">
                  Compatibility Check
                </div>
                {consistencyIssues.slice(0, 3).map((issue) => (
                  <div
                    key={issue.id}
                    className={`flex items-start gap-2 rounded-md border px-2.5 py-2 text-[11px] ${
                      issue.level === 'ok'
                        ? 'border-emerald-200 bg-emerald-50/70 text-emerald-900 dark:border-emerald-900/40 dark:bg-emerald-950/30 dark:text-emerald-200'
                        : 'border-amber-200 bg-amber-50 text-amber-900 dark:border-amber-900/40 dark:bg-amber-950/30 dark:text-amber-200'
                    }`}
                  >
                    {issue.level === 'ok' ? (
                      <CheckCircle2 className="mt-0.5 h-3.5 w-3.5 shrink-0 text-emerald-600 dark:text-emerald-400" />
                    ) : (
                      <AlertTriangle className="mt-0.5 h-3.5 w-3.5 shrink-0 text-amber-600 dark:text-amber-400" />
                    )}
                    <div>
                      <div className="font-medium">{issue.title}</div>
                      <div className="opacity-85">{issue.detail}</div>
                    </div>
                  </div>
                ))}
              </div>
            </div>

            {/* Footer Actions */}
            <div className="mt-5 flex flex-wrap items-center justify-start gap-2.5 border-t border-slate-200 pt-4 dark:border-slate-800">
              {onSaveAndOpen && (
                <button
                  type="button"
                  disabled={saving}
                  onClick={handleSaveAndOpenClick}
                  className="btn-3d rounded-lg bg-emerald-600 px-4 py-2 text-xs font-semibold text-white hover:bg-emerald-700 disabled:opacity-50 whitespace-nowrap"
                >
                  {saving ? 'Starting...' : 'Save & Start'}
                </button>
              )}
              <button
                type="submit"
                disabled={saving}
                className="btn-3d rounded-lg bg-blue-600 px-5 py-2 text-xs font-semibold text-white hover:bg-blue-700 disabled:opacity-50 whitespace-nowrap"
              >
                {saving ? 'Saving...' : 'OK'}
              </button>
              <button
                type="button"
                onClick={onClose}
                className="rounded-lg border border-slate-300 bg-white px-4 py-2 text-xs font-medium text-slate-700 transition-colors hover:bg-slate-50 whitespace-nowrap dark:border-slate-700 dark:bg-slate-900 dark:text-slate-300 dark:hover:bg-slate-800"
              >
                Cancel
              </button>
            </div>
          </aside>
        </form>
    </div>
  );

  if (embedded) {
    return cardShell;
  }

  return (
    <div className="fixed inset-0 z-50 flex items-center justify-center bg-slate-950/70 p-3 backdrop-blur-xs sm:p-4">
      {cardShell}
    </div>
  );
}
