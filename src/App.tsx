import React, { Suspense, lazy, useCallback, useEffect, useMemo, useState } from 'react';
import { motion } from 'motion/react';
import {
  ChevronDown,
  ChevronRight,
  FolderKanban,
  Globe,
  Keyboard,
  Layers,
  LayoutDashboard,
  LogOut,
  Menu,
  MonitorSmartphone,
  Moon,
  Plus,
  Puzzle,
  RefreshCw,
  Repeat,
  Settings,
  Sun,
  Trash2,
  X,
} from 'lucide-react';
import type {
  AppSettings,
  AppStatePayload,
  AuthStatus,
  BrowserProfile,
  ProxyCheckResult,
  SavedProxy,
  ThemeMode,
  UiLanguage,
} from './types/profile';
import {
  UA_PRESETS,
  buildElectronLaunchConfig,
  derivePlatformTagFromUserAgent,
  evaluateProfileRisk,
  hardenProfileAntiLeak,
  resolveLocaleFromGeo,
  synthesizeDeviceFromUserAgent,
} from './lib/fingerprint';
import AuthGate from './components/AuthGate';
import LiveSignalIndicator from './components/LiveSignalIndicator';
import ProfilesTableView from './components/ProfilesTableView';

const DashboardView = lazy(() => import('./components/DashboardView'));
const ProfileEditorModal = lazy(() => import('./components/ProfileEditorModal'));
const ProfileBrowserWorkspace = lazy(() => import('./components/ProfileBrowserWorkspace'));
const ProxiesView = lazy(() => import('./components/ProxiesView'));
const FingerprintLabView = lazy(() => import('./components/FingerprintLabView'));
const GroupsView = lazy(() =>
  import('./components/GroupsAndExtensionsView').then((m) => ({ default: m.GroupsView })),
);
const ExtensionsView = lazy(() =>
  import('./components/GroupsAndExtensionsView').then((m) => ({ default: m.ExtensionsView })),
);
const SettingsView = lazy(() => import('./components/SettingsView'));
const HumanTypingView = lazy(() => import('./components/HumanTypingView'));
const SynchronizerView = lazy(() => import('./components/SynchronizerView'));

type NavSection =
  | 'dashboard'
  | 'profiles'
  | 'groups'
  | 'proxies'
  | 'extensions'
  | 'trash'
  | 'typing'
  | 'sync'
  | 'lab'
  | 'settings';

const UI_TEXT: Record<
  UiLanguage,
  {
    newProfile: string;
    workspaceGroup: string;
    automationGroup: string;
    systemGroup: string;
    nav: Record<NavSection, string>;
    headers: Record<NavSection, string>;
  }
> = {
  en: {
    newProfile: 'New Profile',
    workspaceGroup: 'Workspace',
    automationGroup: 'Automation',
    systemGroup: 'System',
    nav: {
      dashboard: 'Dashboard',
      profiles: 'Profiles',
      groups: 'Groups',
      proxies: 'Proxies',
      extensions: 'Extensions',
      trash: 'Trash',
      typing: 'Human Typing',
      sync: 'Synchronizer',
      lab: 'Fingerprint Lab',
      settings: 'Settings',
    },
    headers: {
      dashboard: 'Dashboard / Overview & Usage Statistics',
      profiles: 'Profiles / All Browser Profiles',
      groups: 'Groups / Workspace Organization',
      proxies: 'Proxies / Proxy Pool & GeoIP',
      extensions: 'Extensions / Profile Add-ons',
      trash: 'Trash / Deleted Profiles',
      typing: 'Automation / Human Typing Studio',
      sync: 'Automation / Multi-Profile Synchronizer',
      lab: 'Automation / Fingerprint Lab',
      settings: 'Settings / Account, Theme & Backup',
    },
  },
  bn: {
    newProfile: 'নতুন প্রোফাইল',
    workspaceGroup: 'ওয়ার্কস্পেস',
    automationGroup: 'অটোমেশন',
    systemGroup: 'সিস্টেম',
    nav: {
      dashboard: 'ড্যাশবোর্ড',
      profiles: 'প্রোফাইল',
      groups: 'গ্রুপ',
      proxies: 'প্রক্সি',
      extensions: 'এক্সটেনশন',
      trash: 'ট্র্যাশ',
      typing: 'হিউম্যান টাইপিং',
      sync: 'সিনক্রোনাইজার',
      lab: 'ফিঙ্গারপ্রিন্ট ল্যাব',
      settings: 'সেটিংস',
    },
    headers: {
      dashboard: 'ড্যাশবোর্ড / ওভারভিউ ও পরিসংখ্যান',
      profiles: 'প্রোফাইল / সব ব্রাউজার প্রোফাইল',
      groups: 'গ্রুপ / ওয়ার্কস্পেস ম্যানেজমেন্ট',
      proxies: 'প্রক্সি / প্রক্সি পুল ও লোকেশন',
      extensions: 'এক্সটেনশন / ব্রাউজার অ্যাড-অন',
      trash: 'ট্র্যাশ / ডিলিট করা প্রোফাইল',
      typing: 'অটোমেশন / হিউম্যান টাইপিং স্টুডিও',
      sync: 'অটোমেশন / মাল্টি-প্রোফাইল সিনক্রোনাইজার',
      lab: 'অটোমেশন / ডিভাইস সিন্থেসিস',
      settings: 'সেটিংস / অ্যাকাউন্ট, থিম ও ব্যাকআপ',
    },
  },
  es: {
    newProfile: 'Nuevo Perfil',
    workspaceGroup: 'Espacio de trabajo',
    automationGroup: 'Automatización',
    systemGroup: 'Sistema',
    nav: {
      dashboard: 'Panel',
      profiles: 'Perfiles',
      groups: 'Grupos',
      proxies: 'Proxies',
      extensions: 'Extensiones',
      trash: 'Papelera',
      typing: 'Escritura Humana',
      sync: 'Sincronizador',
      lab: 'Laboratorio FP',
      settings: 'Ajustes',
    },
    headers: {
      dashboard: 'Panel / Resumen y Estadísticas',
      profiles: 'Perfiles / Todos los Perfiles',
      groups: 'Grupos / Organización',
      proxies: 'Proxies / Pool y GeoIP',
      extensions: 'Extensiones / Complementos',
      trash: 'Papelera / Perfiles Eliminados',
      typing: 'Automatización / Escritura Humana',
      sync: 'Automatización / Sincronizador',
      lab: 'Automatización / Laboratorio FP',
      settings: 'Ajustes / Cuenta, Tema y Respaldo',
    },
  },
  de: {
    newProfile: 'Neues Profil',
    workspaceGroup: 'Arbeitsbereich',
    automationGroup: 'Automatisierung',
    systemGroup: 'System',
    nav: {
      dashboard: 'Dashboard',
      profiles: 'Profile',
      groups: 'Gruppen',
      proxies: 'Proxys',
      extensions: 'Erweiterungen',
      trash: 'Papierkorb',
      typing: 'Human Typing',
      sync: 'Synchronizer',
      lab: 'Fingerprint-Labor',
      settings: 'Einstellungen',
    },
    headers: {
      dashboard: 'Dashboard / Übersicht & Statistiken',
      profiles: 'Profile / Alle Browser-Profile',
      groups: 'Gruppen / Arbeitsbereich',
      proxies: 'Proxys / Proxy-Pool & GeoIP',
      extensions: 'Erweiterungen / Add-ons',
      trash: 'Papierkorb / Gelöschte Profile',
      typing: 'Automatisierung / Human Typing',
      sync: 'Automatisierung / Synchronizer',
      lab: 'Automatisierung / Gerätesynthese',
      settings: 'Einstellungen / Konto, Design & Backup',
    },
  },
};

const NAV_STORAGE_KEY = 'nexa_active_nav';
const THEME_STORAGE_KEY = 'nexa_theme';
const VALID_NAVS: NavSection[] = [
  'dashboard',
  'profiles',
  'groups',
  'proxies',
  'extensions',
  'trash',
  'typing',
  'sync',
  'lab',
  'settings',
];

function readStoredTheme(): ThemeMode {
  try {
    const saved = window.localStorage.getItem(THEME_STORAGE_KEY);
    return saved === 'dark' || saved === 'light' ? saved : 'dark';
  } catch {
    return 'dark';
  }
}

function writeStoredTheme(theme: ThemeMode): void {
  try {
    window.localStorage.setItem(THEME_STORAGE_KEY, theme);
  } catch {
    // Ignore storage restrictions
  }
}

function readStoredNav(): NavSection {
  try {
    const saved = window.localStorage.getItem(NAV_STORAGE_KEY) as NavSection | null;
    return saved && VALID_NAVS.includes(saved) ? saved : 'profiles';
  } catch {
    return 'profiles';
  }
}

export default function App() {
  const [token, setToken] = useState<string | null>(null);
  const [authStatus, setAuthStatus] = useState<AuthStatus | null>(null);
  const [authChecking, setAuthChecking] = useState(true);
  const [preAuthTheme, setPreAuthTheme] = useState<ThemeMode>(() => readStoredTheme());

  const [state, setState] = useState<AppStatePayload>({
    profiles: [],
    proxies: [],
    groups: [],
    extensions: [],
    activityLogs: [],
    settings: {
      theme: readStoredTheme(),
      uiLanguage: 'en',
      strictLeakGuardDefault: true,
      accountEmail: 'admin@nexabrowser.local',
    },
  });
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [activeNav, setActiveNav] = useState<NavSection>(() => readStoredNav());
  const [automationOpen, setAutomationOpen] = useState(true);
  const [mobileMenuOpen, setMobileMenuOpen] = useState(false);

  const [editorOpen, setEditorOpen] = useState(false);
  const [editingProfile, setEditingProfile] = useState<BrowserProfile | null>(null);
  const [workspaceVisible, setWorkspaceVisible] = useState(false);
  const [activeWorkspaceProfileId, setActiveWorkspaceProfileId] = useState<string | null>(null);

  const activeTheme: ThemeMode = token ? state.settings.theme : preAuthTheme;

  useEffect(() => {
    document.documentElement.classList.toggle('dark', activeTheme === 'dark');
    writeStoredTheme(activeTheme);
  }, [activeTheme]);

  useEffect(() => {
    try {
      window.localStorage.setItem(NAV_STORAGE_KEY, activeNav);
    } catch {
      // Ignore storage restrictions
    }
  }, [activeNav]);

  const checkAuthStatus = useCallback(async (currentToken?: string | null) => {
    if (!currentToken) setAuthChecking(true);
    try {
      const headers: Record<string, string> = {};
      if (currentToken) headers.Authorization = `Bearer ${currentToken}`;
      const res = await fetch('/api/auth/status', {
        credentials: 'same-origin',
        headers,
      });
      if (res.ok) {
        const status = (await res.json()) as AuthStatus;
        setAuthStatus(status);
        if (status.authenticated && status.token) {
          setToken((prev) => prev || status.token || null);
        } else if (!status.authenticated && currentToken) {
          setToken(null);
        }
      }
    } catch {
      setError('Unable to reach NexaBrowser server.');
    } finally {
      setAuthChecking(false);
    }
  }, []);

  useEffect(() => {
    void checkAuthStatus(null);
  }, [checkAuthStatus]);

  const authFetch = useCallback(
    async (url: string, init?: RequestInit): Promise<Response> => {
      const headers = new Headers(init?.headers || {});
      headers.set('X-Requested-With', 'NexaBrowser');
      if (token) {
        headers.set('Authorization', `Bearer ${token}`);
      }
      const res = await fetch(url, { ...init, credentials: 'same-origin', headers });
      if (res.status === 401) {
        setToken(null);
        void checkAuthStatus(null);
      }
      return res;
    },
    [token, checkAuthStatus],
  );

  const loadState = useCallback(async () => {
    if (!token) return;
    setLoading(true);
    setError(null);
    try {
      const res = await authFetch('/api/state');
      if (!res.ok) {
        if (res.status === 401) return;
        throw new Error('Failed to load workspace state');
      }
      const data = (await res.json()) as AppStatePayload;
      setState(data);
      if (data.settings?.theme === 'dark' || data.settings?.theme === 'light') {
        setPreAuthTheme(data.settings.theme);
        writeStoredTheme(data.settings.theme);
      }
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Unable to load workspace');
    } finally {
      setLoading(false);
    }
  }, [token, authFetch]);

  useEffect(() => {
    if (token) {
      loadState();
    }
  }, [token, loadState]);

  const nonTrashedCount = useMemo(
    () => state.profiles.filter((p) => !p.trashed).length,
    [state.profiles],
  );
  const trashedCount = useMemo(
    () => state.profiles.filter((p) => p.trashed).length,
    [state.profiles],
  );
  const activeSessions = useMemo(
    () => state.profiles.filter((p) => !p.trashed && p.status === 'active'),
    [state.profiles],
  );
  const riskProfileCount = useMemo(
    () =>
      state.profiles.filter((p) => !p.trashed && evaluateProfileRisk(p).status !== 'clean').length,
    [state.profiles],
  );

  const handleUpdateSettings = async (partial: Partial<AppSettings>) => {
    if (partial.theme) {
      writeStoredTheme(partial.theme);
      setPreAuthTheme(partial.theme);
    }
    setState((prev) => ({ ...prev, settings: { ...prev.settings, ...partial } }));
    const res = await authFetch('/api/settings', {
      method: 'PUT',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify(partial),
    });
    if (res.ok) {
      const updated = (await res.json()) as AppSettings;
      setState((prev) => ({ ...prev, settings: updated }));
      if (updated.theme) {
        writeStoredTheme(updated.theme);
        setPreAuthTheme(updated.theme);
      }
    }
  };

  const handleSaveProfile = async (
    payload: Omit<
      BrowserProfile,
      'id' | 'serialNumber' | 'createdAt' | 'lastOpenedAt' | 'status' | 'trashed'
    > & { id?: string },
  ): Promise<BrowserProfile> => {
    if (payload.id) {
      const res = await authFetch(`/api/profiles/${payload.id}`, {
        method: 'PUT',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify(payload),
      });
      if (!res.ok) {
        const err = await res.json();
        throw new Error(err.error || 'Failed to update profile');
      }
      const updated = (await res.json()) as BrowserProfile;
      setState((prev) => ({
        ...prev,
        profiles: prev.profiles.map((p) => (p.id === updated.id ? updated : p)),
      }));
      void loadState();
      return updated;
    } else {
      const res = await authFetch('/api/profiles', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify(payload),
      });
      if (!res.ok) {
        const err = await res.json();
        throw new Error(err.error || 'Failed to create profile');
      }
      const created = (await res.json()) as BrowserProfile;
      setState((prev) => ({
        ...prev,
        profiles: [created, ...prev.profiles],
      }));
      void loadState();
      return created;
    }
  };

  const handleFocusProfileWindow = async (profile: BrowserProfile) => {
    setActiveWorkspaceProfileId(profile.id);
    if (window.nexaDesktop) {
      try {
        const config = JSON.parse(buildElectronLaunchConfig(profile));
        await window.nexaDesktop.launchProfile(config);
        return;
      } catch {
        // Fall back to workspace drawer only if native launch fails
      }
    }
    setWorkspaceVisible(true);
  };

  const handleOpenProfile = async (id: string) => {
    const res = await authFetch(`/api/profiles/${id}/open`, { method: 'POST' });
    if (res.ok) {
      const updated = (await res.json()) as BrowserProfile;
      setState((prev) => ({
        ...prev,
        profiles: prev.profiles.map((p) => (p.id === updated.id ? updated : p)),
      }));
      await handleFocusProfileWindow(updated);
      void loadState();
    }
  };

  const handleCloseProfile = async (id: string) => {
    if (window.nexaDesktop) {
      try {
        await window.nexaDesktop.stopProfile(id);
      } catch {
        // Ignore IPC close errors
      }
    }
    const res = await authFetch(`/api/profiles/${id}/close`, { method: 'POST' });
    if (res.ok) {
      const updated = (await res.json()) as BrowserProfile;
      setState((prev) => {
        const nextProfiles = prev.profiles.map((p) => (p.id === updated.id ? updated : p));
        const stillRunning = nextProfiles.filter((p) => !p.trashed && p.status === 'active');
        if (stillRunning.length === 0) {
          setWorkspaceVisible(false);
          setActiveWorkspaceProfileId(null);
        } else if (activeWorkspaceProfileId === id) {
          setActiveWorkspaceProfileId(stillRunning[0].id);
        }
        return { ...prev, profiles: nextProfiles };
      });
      void loadState();
    }
  };

  const handleDuplicateProfile = async (profile: BrowserProfile) => {
    await handleSaveProfile({
      name: `${profile.name} (Copy)`,
      groupId: profile.groupId,
      platformAccount: profile.platformAccount,
      notes: profile.notes,
      proxy: { ...profile.proxy, password: '', hasPassword: false },
      fingerprint: synthesizeDeviceFromUserAgent(profile.fingerprint.userAgent, {
        webrtcMode: profile.fingerprint.webrtcMode,
        canvasMode: profile.fingerprint.canvasMode,
        audioMode: profile.fingerprint.audioMode,
        clientRectsMode: profile.fingerprint.clientRectsMode,
        doNotTrack: profile.fingerprint.doNotTrack,
        strictLeakGuard: profile.fingerprint.strictLeakGuard,
      }),
      locale: { ...profile.locale },
      cookieStorage: {
        partitionKey: `persist:copy-${Date.now()}`,
        cookiesCount: 0,
        localStorageKeys: 0,
        cacheSizeMb: 0,
      },
      extensions: [...profile.extensions],
      bookmarks: [...profile.bookmarks],
    });
  };

  const handleTrashProfile = async (id: string, permanent = false, wipe = false) => {
    const targetProfile = state.profiles.find((p) => p.id === id);
    const shouldWipe = permanent || wipe || Boolean(targetProfile?.trashed);

    if (shouldWipe && window.nexaDesktop) {
      try {
        await window.nexaDesktop.stopProfile(id);
      } catch {
        // Ignore stop errors
      }
    }

    const query = wipe ? '?permanent=true&wipe=true' : permanent ? '?permanent=true' : '';
    const res = await authFetch(`/api/profiles/${id}${query}`, {
      method: 'DELETE',
    });

    if (res.ok) {
      const data = (await res.json()) as { wipedPartitionKey?: string | null };
      if (shouldWipe && window.nexaDesktop) {
        try {
          await window.nexaDesktop.wipeProfileSession(
            data.wipedPartitionKey || targetProfile?.cookieStorage.partitionKey || '',
            id,
          );
        } catch {
          // Ignore disk wipe errors on web preview
        }
      }
      if (activeWorkspaceProfileId === id) {
        setActiveWorkspaceProfileId(null);
        setWorkspaceVisible(false);
      }
      await loadState();
    }
  };

  const handleRestoreProfile = async (id: string) => {
    const res = await authFetch(`/api/profiles/${id}/restore`, { method: 'POST' });
    if (res.ok) {
      await loadState();
    }
  };

  const handleFraudScanProfile = async (profile: BrowserProfile) => {
    const host = (profile.proxy.host || profile.proxy.resolvedIp || '').trim();
    if (!host) return;
    const res = await authFetch('/api/proxy/fraud-check', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        host,
        port: profile.proxy.port,
        profileId: profile.id,
      }),
    });
    if (res.ok) {
      await loadState();
    }
  };

  const handleBulkAction = async (
    ids: string[],
    action: 'open' | 'close' | 'trash' | 'restore' | 'moveGroup' | 'permanentDelete',
    groupId?: string,
  ) => {
    const targetPartitions = ids
      .map((id) => ({
        id,
        partitionKey:
          state.profiles.find((p) => p.id === id)?.cookieStorage.partitionKey || '',
      }));

    if ((action === 'permanentDelete' || action === 'close' || action === 'trash') && window.nexaDesktop) {
      await Promise.allSettled(ids.map((id) => window.nexaDesktop!.stopProfile(id)));
    }

    const res = await authFetch('/api/profiles/bulk', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ ids, action, groupId }),
    });
    if (res.ok) {
      const data = (await res.json()) as { wipedPartitions?: string[] };
      if (action === 'permanentDelete' && window.nexaDesktop) {
        await Promise.allSettled(
          targetPartitions.map((item, idx) =>
            window.nexaDesktop!.wipeProfileSession(
              data.wipedPartitions?.[idx] || item.partitionKey,
              item.id,
            ),
          ),
        );
      }
      if (
        (action === 'permanentDelete' || action === 'trash' || action === 'close') &&
        activeWorkspaceProfileId &&
        ids.includes(activeWorkspaceProfileId)
      ) {
        setActiveWorkspaceProfileId(null);
        setWorkspaceVisible(false);
      }
      await loadState();
      if (action === 'open' && ids.length > 0) {
        setActiveWorkspaceProfileId(ids[0]);
        if (window.nexaDesktop) {
          const targets = state.profiles.filter((p) => ids.includes(p.id));
          await Promise.allSettled(
            targets.map((profile) => {
              const config = JSON.parse(buildElectronLaunchConfig(profile));
              return window.nexaDesktop!.launchProfile(config);
            }),
          );
        } else {
          setWorkspaceVisible(true);
        }
      }
    }
  };

  const handleUpdateRunningProfile = async (updatedProfile: BrowserProfile) => {
    await handleSaveProfile(updatedProfile);
  };

  const handleAddProxy = async (proxy: Omit<SavedProxy, 'id'>) => {
    const res = await authFetch('/api/proxies', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify(proxy),
    });
    if (res.ok) {
      await loadState();
    }
  };

  const handleDeleteProxy = async (id: string) => {
    const res = await authFetch(`/api/proxies/${id}`, { method: 'DELETE' });
    if (res.ok) {
      await loadState();
    }
  };

  const handleCreateProfileWithProxy = (prx: SavedProxy) => {
    const geo = resolveLocaleFromGeo(prx.countryCode, prx.timezone);
    const fp = synthesizeDeviceFromUserAgent(UA_PRESETS[0].userAgent, {
      strictLeakGuard: state.settings.strictLeakGuardDefault,
      webrtcMode: state.settings.strictLeakGuardDefault ? 'disabled' : 'replace',
    });
    setEditingProfile({
      id: '',
      serialNumber: 0,
      name: `${prx.city || prx.countryCode} Profile`,
      groupId: state.groups[0]?.id || 'grp-ecom',
      platformAccount: derivePlatformTagFromUserAgent(fp.userAgent),
      notes: '',
      proxy: {
        mode: prx.mode,
        host: prx.host,
        port: prx.port,
        username: prx.username,
        password: '',
        hasPassword: prx.hasPassword,
        resolvedIp: prx.resolvedIp,
        country: prx.country,
        countryCode: prx.countryCode,
        region: '',
        city: prx.city,
        isp: prx.isp,
        asn: '',
        latitude: geo.latitude,
        longitude: geo.longitude,
        timezone: geo.timezone,
        status: prx.status,
        latencyMs: prx.latencyMs,
        lastCheckedAt: prx.lastCheckedAt,
        checkNote: `Loaded from saved proxy (${prx.label})`,
        fraudScore: prx.fraudScore ?? null,
        fraudLevel: prx.fraudLevel ?? null,
        blacklisted: prx.blacklisted ?? false,
        isDatacenterOrHosting: prx.isDatacenterOrHosting ?? false,
        fraudSignals: prx.fraudSignals ?? [],
        lastFraudCheckAt: prx.lastFraudCheckAt ?? null,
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
        partitionKey: 'persist:pending',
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
    });
    setEditorOpen(true);
  };

  const handleCreateProfileFromLab = (
    userAgent: string,
    proxyHost: string,
    proxyCheck: ProxyCheckResult | null,
  ) => {
    const fp = synthesizeDeviceFromUserAgent(userAgent, {
      strictLeakGuard: state.settings.strictLeakGuardDefault,
      webrtcMode: state.settings.strictLeakGuardDefault ? 'disabled' : 'replace',
    });
    const code = proxyCheck?.countryCode || 'US';
    const geo = resolveLocaleFromGeo(
      code,
      proxyCheck?.timezone || 'America/New_York',
      proxyCheck?.latitude ?? 40.7128,
      proxyCheck?.longitude ?? -74.006,
    );
    setEditingProfile({
      id: '',
      serialNumber: 0,
      name: `${fp.os} ${fp.browserName} — ${proxyCheck?.city || code}`,
      groupId: state.groups[0]?.id || 'grp-ecom',
      platformAccount: derivePlatformTagFromUserAgent(userAgent),
      notes: '',
      proxy: {
        mode: 'http',
        host: proxyHost,
        port: 8080,
        username: '',
        password: '',
        hasPassword: false,
        resolvedIp: proxyCheck?.resolvedIp || proxyHost,
        country: proxyCheck?.country || 'United States',
        countryCode: code,
        region: proxyCheck?.region || '',
        city: proxyCheck?.city || '',
        isp: proxyCheck?.isp || '',
        asn: proxyCheck?.asn || '',
        latitude: geo.latitude,
        longitude: geo.longitude,
        timezone: geo.timezone,
        status: proxyCheck ? 'connected' : 'unchecked',
        latencyMs: proxyCheck?.latencyMs ?? null,
        lastCheckedAt: proxyCheck ? new Date().toISOString() : null,
        checkNote: proxyCheck?.checkNote || '',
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
        partitionKey: 'persist:pending',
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
    });
    setEditorOpen(true);
  };

  const handleCreateGroup = async (name: string, description: string) => {
    const res = await authFetch('/api/groups', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ name, description }),
    });
    if (res.ok) {
      await loadState();
    }
  };

  const handleDeleteGroup = async (id: string) => {
    const res = await authFetch(`/api/groups/${id}`, { method: 'DELETE' });
    if (res.ok) {
      await loadState();
    }
  };

  const handleHardenRiskyProfiles = async (ids: string[]) => {
    const idSet = new Set(ids);
    const targets = state.profiles.filter((p) => idSet.has(p.id) && !p.trashed);
    await Promise.all(
      targets.map(async (profile) => {
        const hardened = hardenProfileAntiLeak(profile);
        await authFetch(`/api/profiles/${profile.id}`, {
          method: 'PUT',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({
            name: hardened.name,
            groupId: hardened.groupId,
            platformAccount: hardened.platformAccount,
            notes: hardened.notes,
            proxy: hardened.proxy,
            fingerprint: hardened.fingerprint,
            locale: hardened.locale,
            cookieStorage: hardened.cookieStorage,
            extensions: hardened.extensions,
            bookmarks: hardened.bookmarks,
          }),
        });
      }),
    );
    await loadState();
  };

  if (!token && authChecking && !authStatus) {
    return (
      <div className="flex min-h-screen items-center justify-center bg-[#F6F8FB] text-xs text-slate-500 dark:bg-[#090B10] dark:text-slate-400">
        Loading NexaBrowser workspace...
      </div>
    );
  }

  if (!token) {
    return (
      <AuthGate
        authStatus={
          authStatus || {
            setupRequired: false,
            envPasscodeActive: false,
            authenticated: false,
            accountEmail: 'admin@nexabrowser.local',
          }
        }
        theme={preAuthTheme}
        onToggleTheme={() =>
          setPreAuthTheme((t) => {
            const next: ThemeMode = t === 'dark' ? 'light' : 'dark';
            writeStoredTheme(next);
            return next;
          })
        }
        onAuthenticated={(newToken, email) => {
          setToken(newToken);
          setAuthStatus((prev) => ({
            setupRequired: false,
            envPasscodeActive: prev?.envPasscodeActive ?? false,
            authenticated: true,
            accountEmail: email,
          }));
          setState((prev) => ({
            ...prev,
            settings: { ...prev.settings, theme: preAuthTheme, accountEmail: email },
          }));
          void fetch('/api/settings', {
            method: 'PUT',
            credentials: 'same-origin',
            headers: {
              'Content-Type': 'application/json',
              'X-Requested-With': 'NexaBrowser',
              Authorization: `Bearer ${newToken}`,
            },
            body: JSON.stringify({ theme: preAuthTheme }),
          });
        }}
      />
    );
  }

  const labels = UI_TEXT[state.settings.uiLanguage] || UI_TEXT.en;

  const workspaceNavItems: {
    id: NavSection;
    label: string;
    icon: React.ComponentType<{ className?: string }>;
    count?: number;
  }[] = [
    { id: 'dashboard', label: labels.nav.dashboard, icon: LayoutDashboard },
    { id: 'profiles', label: labels.nav.profiles, icon: Layers, count: nonTrashedCount },
    { id: 'groups', label: labels.nav.groups, icon: FolderKanban, count: state.groups.length },
    { id: 'proxies', label: labels.nav.proxies, icon: Globe, count: state.proxies.length },
    { id: 'extensions', label: labels.nav.extensions, icon: Puzzle, count: state.extensions.length },
    { id: 'trash', label: labels.nav.trash, icon: Trash2, count: trashedCount },
  ];

  const automationNavItems: {
    id: NavSection;
    label: string;
    icon: React.ComponentType<{ className?: string }>;
  }[] = [
    { id: 'typing', label: labels.nav.typing, icon: Keyboard },
    { id: 'sync', label: labels.nav.sync, icon: Repeat },
    { id: 'lab', label: labels.nav.lab, icon: MonitorSmartphone },
  ];

  const renderNavButton = (item: {
    id: NavSection;
    label: string;
    icon: React.ComponentType<{ className?: string }>;
    count?: number;
  }) => {
    const Icon = item.icon;
    const active = !editorOpen && activeNav === item.id;
    return (
      <button
        key={item.id}
        type="button"
        onClick={() => {
          setEditorOpen(false);
          setEditingProfile(null);
          setActiveNav(item.id);
          setMobileMenuOpen(false);
        }}
        className={`flex h-9 w-full items-center justify-between rounded-lg px-3 text-xs font-medium transition-colors whitespace-nowrap ${
          active
            ? 'bg-blue-600/10 text-blue-600 dark:bg-blue-500/15 dark:text-blue-400'
            : 'text-slate-600 hover:bg-slate-100 hover:text-slate-900 dark:text-slate-400 dark:hover:bg-[#171C2A] dark:hover:text-slate-100'
        }`}
      >
        <span className="flex items-center gap-2.5">
          <Icon
            className={`h-4 w-4 ${
              active ? 'text-blue-600 dark:text-blue-400' : 'text-slate-400 dark:text-slate-500'
            }`}
          />
          {item.label}
        </span>
        {typeof item.count === 'number' && (
          <span
            className={`font-mono text-[11px] tabular-nums ${
              active ? 'text-blue-600 dark:text-blue-400' : 'text-slate-400 dark:text-slate-500'
            }`}
          >
            {item.count}
          </span>
        )}
      </button>
    );
  };

  const renderSidebarContent = () => (
    <div className="flex h-full flex-col justify-between bg-white dark:bg-[#0D1018]">
      <div className="min-h-0 flex-1 overflow-y-auto">
        {/* Brand Zone */}
        <div className="flex h-14 items-center justify-between border-b border-slate-200 px-5 dark:border-[#1E2433]">
          <div className="flex items-center gap-2.5">
            <svg viewBox="0 0 32 32" className="h-7 w-7 shrink-0" aria-hidden="true">
              <rect width="32" height="32" rx="8" fill="#2563EB" />
              <path
                d="M9 10.5C9 9.67 9.67 9 10.5 9h11c.83 0 1.5.67 1.5 1.5v11c0 .83-.67 1.5-1.5 1.5h-11A1.5 1.5 0 0 1 9 21.5v-11Z"
                fill="none"
                stroke="#FFFFFF"
                strokeWidth="1.8"
              />
              <path d="M9 14h14M14 9v14" stroke="#93C5FD" strokeWidth="1.6" />
            </svg>
            <span className="font-display text-base font-bold tracking-tight text-slate-900 whitespace-nowrap dark:text-white">
              NexaBrowser
            </span>
          </div>
          <button
            type="button"
            onClick={() => setMobileMenuOpen(false)}
            className="rounded-md p-1 text-slate-500 lg:hidden dark:text-slate-400"
            aria-label="Close sidebar"
          >
            <X className="h-5 w-5" />
          </button>
        </div>

        {/* AdsPower-Style Split Primary Action CTA */}
        <div className="p-4">
          <button
            type="button"
            onClick={() => {
              setEditingProfile(null);
              setEditorOpen(true);
              setMobileMenuOpen(false);
            }}
            className="btn-3d flex h-10 w-full items-center justify-between overflow-hidden rounded-lg bg-blue-600 text-xs font-semibold text-white hover:bg-blue-700 whitespace-nowrap"
          >
            <span className="flex-1 px-4 text-center">{labels.newProfile}</span>
            <span className="flex h-full w-10 items-center justify-center border-l border-blue-500/70 bg-blue-700/60">
              <Plus className="h-4 w-4" />
            </span>
          </button>
        </div>

        {/* Organized Navigation Groups */}
        <div className="space-y-4 px-3 pb-4">
          <nav className="space-y-0.5">{workspaceNavItems.map(renderNavButton)}</nav>

          {/* Collapsible Automation Section (Human Typing, Synchronizer, Fingerprint Lab) */}
          <div className="border-t border-slate-200 pt-3 dark:border-[#1E2433]">
            <button
              type="button"
              onClick={() => setAutomationOpen((prev) => !prev)}
              className="mb-1.5 flex w-full items-center justify-between px-3 text-[11px] font-medium text-slate-400 hover:text-slate-600 dark:text-slate-500 dark:hover:text-slate-300"
            >
              <span>{labels.automationGroup}</span>
              {automationOpen ? (
                <ChevronDown className="h-3.5 w-3.5" />
              ) : (
                <ChevronRight className="h-3.5 w-3.5" />
              )}
            </button>
            {automationOpen && (
              <nav className="space-y-0.5">{automationNavItems.map(renderNavButton)}</nav>
            )}
          </div>

          <div className="border-t border-slate-200 pt-3 dark:border-[#1E2433]">
            <nav className="space-y-0.5">
              {renderNavButton({ id: 'settings', label: labels.nav.settings, icon: Settings })}
            </nav>
          </div>
        </div>
      </div>

      {/* Bottom Workspace & Active Session Resume */}
      <div className="border-t border-slate-200 p-4 dark:border-[#1E2433]">
        {activeSessions.length > 0 ? (
          <div className="space-y-2">
            <div className="flex items-center justify-between text-[11px] font-medium text-slate-500 dark:text-slate-400">
              <span>Running Windows</span>
              <span className="font-mono tabular-nums">{activeSessions.length}</span>
            </div>
            <div className="space-y-1.5">
              {activeSessions.slice(0, 3).map((rp) => (
                <button
                  key={rp.id}
                  type="button"
                  onClick={() => {
                    void handleFocusProfileWindow(rp);
                  }}
                  className="flex h-8 w-full items-center justify-between rounded-lg border border-emerald-200 bg-emerald-50 px-2.5 text-left text-xs text-emerald-900 transition-colors hover:bg-emerald-100 dark:border-emerald-900/50 dark:bg-emerald-950/40 dark:text-emerald-200 dark:hover:bg-emerald-950/70"
                >
                  <span className="truncate font-medium">{rp.name}</span>
                  <span className="ml-2 font-mono text-[10px] text-emerald-700 dark:text-emerald-400">
                    Focus
                  </span>
                </button>
              ))}
            </div>
          </div>
        ) : (
          <div className="space-y-1.5 text-xs">
            <div className="flex items-center justify-between text-slate-500 tabular-nums dark:text-slate-400">
              <span>Saved Profiles</span>
              <span className="font-mono font-semibold text-slate-900 dark:text-slate-200">
                {nonTrashedCount}
              </span>
            </div>
            <div className="flex items-center justify-between text-slate-500 tabular-nums dark:text-slate-400">
              <span>Saved Proxies</span>
              <span className="font-mono font-semibold text-slate-900 dark:text-slate-200">
                {state.proxies.length}
              </span>
            </div>
          </div>
        )}
      </div>
    </div>
  );

  return (
    <div className="flex min-h-screen bg-[#F6F8FB] text-slate-900 dark:bg-[#090B10] dark:text-slate-100">
      {/* Desktop Sidebar */}
      <aside className="hidden w-[248px] shrink-0 border-r border-slate-200 lg:block dark:border-[#1E2433]">
        <div className="sticky top-0 h-screen">{renderSidebarContent()}</div>
      </aside>

      {/* Mobile Drawer Sidebar */}
      {mobileMenuOpen && (
        <div className="fixed inset-0 z-50 flex lg:hidden">
          <div
            className="fixed inset-0 bg-slate-950/60"
            onClick={() => setMobileMenuOpen(false)}
          />
          <aside className="relative z-10 w-64 border-r border-slate-200 bg-white dark:border-[#1E2433] dark:bg-[#0D1018]">
            {renderSidebarContent()}
          </aside>
        </div>
      )}

      {/* Main Content */}
      <div className="flex min-w-0 flex-1 flex-col">
        {/* Top Bar */}
        <header className="sticky top-0 z-20 flex h-14 items-center justify-between gap-4 border-b border-slate-200 bg-white/90 px-6 backdrop-blur-sm dark:border-[#1E2433] dark:bg-[#0D1018]/90">
          <div className="flex items-center gap-3">
            <button
              type="button"
              onClick={() => setMobileMenuOpen(true)}
              className="rounded-md p-1.5 text-slate-600 hover:bg-slate-100 lg:hidden dark:text-slate-300 dark:hover:bg-[#171C2A]"
              aria-label="Open navigation"
            >
              <Menu className="h-5 w-5" />
            </button>
            <h1 className="font-display text-sm font-semibold text-slate-900 dark:text-white">
              {editorOpen
                ? editingProfile
                  ? `Profiles / Edit Browser Profile · ${editingProfile.id}`
                  : 'Profiles / New Browser Profile'
                : labels.headers[activeNav]}
            </h1>
          </div>

          <div className="flex items-center gap-3 shrink-0">
            <div className="hidden items-center gap-3 xl:flex">
              <LiveSignalIndicator
                variant={activeSessions.length > 0 ? 'green' : 'red'}
                label={`${activeSessions.length} Live`}
                compact
              />
              <LiveSignalIndicator
                variant={riskProfileCount > 0 ? 'red' : 'green'}
                label={riskProfileCount > 0 ? `${riskProfileCount} Risk` : 'Shield Locked'}
                compact
              />
            </div>

            {activeSessions.length > 0 && (
              <button
                type="button"
                onClick={() => {
                  const target =
                    activeSessions.find((p) => p.id === activeWorkspaceProfileId) ||
                    activeSessions[0];
                  if (target) {
                    void handleFocusProfileWindow(target);
                  }
                }}
                className="btn-3d inline-flex h-8 items-center rounded-lg border border-emerald-300 bg-emerald-50 px-3 text-xs font-medium text-emerald-800 hover:bg-emerald-100 whitespace-nowrap shrink-0 tabular-nums dark:border-emerald-800/70 dark:bg-emerald-950/50 dark:text-emerald-300"
              >
                Active Sessions ({activeSessions.length})
              </button>
            )}

            <button
              type="button"
              onClick={() =>
                handleUpdateSettings({
                  theme: state.settings.theme === 'dark' ? 'light' : 'dark',
                })
              }
              className="btn-3d inline-flex h-8 items-center gap-1.5 rounded-lg border border-slate-200 bg-white px-3 text-xs font-medium text-slate-700 hover:bg-slate-50 whitespace-nowrap shrink-0 dark:border-[#242B3D] dark:bg-[#151A28] dark:text-slate-200 dark:hover:bg-[#1C2233]"
              title="Toggle Light / Dark theme"
            >
              {state.settings.theme === 'dark' ? (
                <Sun className="h-3.5 w-3.5" />
              ) : (
                <Moon className="h-3.5 w-3.5" />
              )}
              {state.settings.theme === 'dark' ? 'Light' : 'Dark'}
            </button>

            <button
              type="button"
              onClick={loadState}
              className="btn-3d inline-flex h-8 items-center gap-1.5 rounded-lg border border-slate-200 bg-white px-3 text-xs font-medium text-slate-700 hover:bg-slate-50 whitespace-nowrap shrink-0 dark:border-[#242B3D] dark:bg-[#151A28] dark:text-slate-200 dark:hover:bg-[#1C2233]"
            >
              <RefreshCw className={`h-3.5 w-3.5 ${loading ? 'animate-spin' : ''}`} />
              Refresh
            </button>

            <button
              type="button"
              onClick={() => {
                void fetch('/api/auth/logout', {
                  method: 'POST',
                  credentials: 'same-origin',
                  headers: { 'X-Requested-With': 'NexaBrowser' },
                });
                setToken(null);
                setWorkspaceVisible(false);
                setActiveWorkspaceProfileId(null);
                void checkAuthStatus(null);
              }}
              className="btn-3d inline-flex h-8 items-center gap-1.5 rounded-lg border border-slate-200 bg-white px-3 text-xs font-medium text-slate-700 hover:border-red-300 hover:text-red-600 whitespace-nowrap shrink-0 dark:border-[#242B3D] dark:bg-[#151A28] dark:text-slate-200 dark:hover:border-red-900/60 dark:hover:text-red-400"
              title="Sign Out to 3D Login Portal"
            >
              <LogOut className="h-3.5 w-3.5" />
              Sign Out
            </button>
          </div>
        </header>

        <main className="perspective-1000 flex-1 p-6">
          {error && (
            <div className="mb-5 rounded-lg border border-red-200 bg-red-50 px-4 py-3 text-xs text-red-700 dark:border-red-900/50 dark:bg-red-950/40 dark:text-red-300">
              {error}
            </div>
          )}

          <Suspense
            fallback={
              <div className="rounded-xl border border-slate-200 bg-white p-10 text-center text-xs text-slate-500 dark:border-[#1E2433] dark:bg-[#10141F] dark:text-slate-400">
                Loading view...
              </div>
            }
          >
            {editorOpen ? (
              <ProfileEditorModal
                isOpen={editorOpen}
                embedded
                initialProfile={editingProfile}
                groups={state.groups}
                extensions={state.extensions}
                defaultStrictLeakGuard={state.settings.strictLeakGuardDefault}
                authFetch={authFetch}
                onClose={() => {
                  setEditorOpen(false);
                  setEditingProfile(null);
                }}
                onSave={handleSaveProfile}
                onSaveAndOpen={async (payload) => {
                  const saved = await handleSaveProfile(payload);
                  await handleOpenProfile(saved.id);
                }}
              />
            ) : (
              <motion.div
                key={activeNav}
                initial={{ opacity: 0, y: 8, rotateX: 1.5 }}
                animate={{ opacity: 1, y: 0, rotateX: 0 }}
                transition={{ duration: 0.24, ease: [0.22, 1, 0.36, 1] }}
              >
                {activeNav === 'dashboard' && (
                  <DashboardView
                    profiles={state.profiles}
                    proxies={state.proxies}
                    groups={state.groups}
                    activityLogs={state.activityLogs}
                    darkMode={activeTheme === 'dark'}
                    onNavigateProfiles={() => setActiveNav('profiles')}
                    onCreateNewProfile={() => {
                      setEditingProfile(null);
                      setEditorOpen(true);
                    }}
                    onOpenProfile={handleOpenProfile}
                    onHardenRiskyProfiles={handleHardenRiskyProfiles}
                  />
                )}

                {activeNav === 'profiles' && (
                  <ProfilesTableView
                    profiles={state.profiles}
                    groups={state.groups}
                    loading={loading}
                    onCreateNew={() => {
                      setEditingProfile(null);
                      setEditorOpen(true);
                    }}
                    onEdit={(p) => {
                      setEditingProfile(p);
                      setEditorOpen(true);
                    }}
                    onDuplicate={handleDuplicateProfile}
                    onOpenProfile={handleOpenProfile}
                    onCloseProfile={handleCloseProfile}
                    onTrashProfile={handleTrashProfile}
                    onRestoreProfile={handleRestoreProfile}
                    onScanIpFraud={handleFraudScanProfile}
                    onBulkAction={handleBulkAction}
                  />
                )}

                {activeNav === 'trash' && (
                  <ProfilesTableView
                    profiles={state.profiles}
                    groups={state.groups}
                    loading={loading}
                    isTrashView
                    onCreateNew={() => {}}
                    onEdit={() => {}}
                    onDuplicate={() => {}}
                    onOpenProfile={() => {}}
                    onCloseProfile={() => {}}
                    onTrashProfile={handleTrashProfile}
                    onRestoreProfile={handleRestoreProfile}
                    onScanIpFraud={handleFraudScanProfile}
                    onBulkAction={handleBulkAction}
                  />
                )}

                {activeNav === 'proxies' && (
                  <ProxiesView
                    proxies={state.proxies}
                    authFetch={authFetch}
                    onAddProxy={handleAddProxy}
                    onDeleteProxy={handleDeleteProxy}
                    onCreateProfileWithProxy={handleCreateProfileWithProxy}
                    onRefreshState={loadState}
                  />
                )}

                {activeNav === 'typing' && <HumanTypingView profiles={state.profiles} />}

                {activeNav === 'sync' && (
                  <SynchronizerView
                    profiles={state.profiles}
                    groups={state.groups}
                    onBulkAction={handleBulkAction}
                  />
                )}

                {activeNav === 'lab' && (
                  <FingerprintLabView
                    authFetch={authFetch}
                    onCreateProfileFromLab={handleCreateProfileFromLab}
                  />
                )}

                {activeNav === 'groups' && (
                  <GroupsView
                    groups={state.groups}
                    profiles={state.profiles}
                    onCreateGroup={handleCreateGroup}
                    onDeleteGroup={handleDeleteGroup}
                  />
                )}

                {activeNav === 'extensions' && (
                  <ExtensionsView extensions={state.extensions} profiles={state.profiles} />
                )}

                {activeNav === 'settings' && (
                  <SettingsView
                    settings={state.settings}
                    envPasscodeActive={Boolean(authStatus?.envPasscodeActive)}
                    authFetch={authFetch}
                    onUpdateSettings={handleUpdateSettings}
                    onProfilesImported={loadState}
                    onLogout={() => {
                      void fetch('/api/auth/logout', {
                        method: 'POST',
                        credentials: 'same-origin',
                        headers: { 'X-Requested-With': 'NexaBrowser' },
                      });
                      setToken(null);
                      setWorkspaceVisible(false);
                      setActiveWorkspaceProfileId(null);
                      void checkAuthStatus(null);
                    }}
                  />
                )}
              </motion.div>
            )}
          </Suspense>
        </main>
      </div>

      {/* Active Launched Browser Workspace */}
      {workspaceVisible && activeSessions.length > 0 && (
        <Suspense fallback={null}>
          <ProfileBrowserWorkspace
            openProfiles={activeSessions}
            activeProfileId={activeWorkspaceProfileId}
            authFetch={authFetch}
            onSelectProfile={(id) => setActiveWorkspaceProfileId(id)}
            onCloseProfile={handleCloseProfile}
            onMinimizeWorkspace={() => setWorkspaceVisible(false)}
            onUpdateProfile={handleUpdateRunningProfile}
          />
        </Suspense>
      )}
    </div>
  );
}
