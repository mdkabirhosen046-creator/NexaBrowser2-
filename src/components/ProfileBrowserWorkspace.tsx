import React, { useEffect, useMemo, useState } from 'react';
import {
  ArrowLeft,
  ArrowRight,
  Bookmark,
  Check,
  Clipboard,
  Code2,
  Copy,
  FileText,
  Globe,
  Info,
  Keyboard,
  Monitor,
  Play,
  Plus,
  RefreshCw,
  ShieldCheck,
  Square,
  X,
} from 'lucide-react';
import type { BrowserProfile, InputBehaviorMode, WebInspectResult } from '../types/profile';
import {
  buildElectronLaunchConfig,
  getDefaultHumanTyping,
} from '../lib/fingerprint';

interface ProfileBrowserWorkspaceProps {
  openProfiles: BrowserProfile[];
  activeProfileId: string | null;
  authFetch: (url: string, init?: RequestInit) => Promise<Response>;
  onSelectProfile: (id: string) => void;
  onCloseProfile: (id: string) => void;
  onMinimizeWorkspace: () => void;
  onUpdateProfile: (profile: BrowserProfile) => Promise<void>;
}

interface BrowserTab {
  id: string;
  title: string;
  url: string;
  inspectResult?: WebInspectResult | null;
  loading?: boolean;
  error?: string | null;
}

const ProfileClock = React.memo(function ProfileClock({ timezone }: { timezone: string }) {
  const [tick, setTick] = useState(() => Date.now());
  useEffect(() => {
    const id = setInterval(() => setTick(Date.now()), 1000);
    return () => clearInterval(id);
  }, []);

  const formatted = useMemo(() => {
    try {
      return new Intl.DateTimeFormat('en-US', {
        timeZone: timezone || 'UTC',
        hour: '2-digit',
        minute: '2-digit',
        second: '2-digit',
        weekday: 'short',
      }).format(new Date(tick));
    } catch {
      return 'Invalid TZ';
    }
  }, [timezone, tick]);

  return <>{formatted}</>;
});

const INSPECT_CACHE_TTL_MS = 30_000;

export default function ProfileBrowserWorkspace({
  openProfiles,
  activeProfileId,
  authFetch,
  onSelectProfile,
  onCloseProfile,
  onMinimizeWorkspace,
  onUpdateProfile,
}: ProfileBrowserWorkspaceProps) {
  const activeProfile = useMemo(
    () => openProfiles.find((p) => p.id === activeProfileId) || openProfiles[0] || null,
    [openProfiles, activeProfileId],
  );

  const [tabsByProfile, setTabsByProfile] = useState<Record<string, BrowserTab[]>>({});
  const [activeTabByProfile, setActiveTabByProfile] = useState<Record<string, string>>({});
  const [addressInput, setAddressInput] = useState('about:fingerprint');
  const [notesDraft, setNotesDraft] = useState('');
  const [savingNotes, setSavingNotes] = useState(false);
  const [newBookmarkTitle, setNewBookmarkTitle] = useState('');
  const [newBookmarkUrl, setNewBookmarkUrl] = useState('');
  const [copiedExport, setCopiedExport] = useState(false);
  const [desktopNotice, setDesktopNotice] = useState<string | null>(null);
  const [typingInput, setTypingInput] = useState(
    'Full Name: Alex Mercer\nEmail: alex.mercer@storefront-ops.com\nCompany: Northstar Goods LLC',
  );
  const [typingOutput, setTypingOutput] = useState('');
  const [isTypingPreview, setIsTypingPreview] = useState(false);
  const typingCancelRef = React.useRef(false);
  const abortControllersRef = React.useRef<Record<string, AbortController>>({});
  const inspectCacheRef = React.useRef<
    Map<string, { result: WebInspectResult; cachedAt: number }>
  >(new Map());

  const hasElectronBridge = typeof window !== 'undefined' && Boolean(window.nexaDesktop);

  useEffect(() => {
    const controllers = abortControllersRef.current;
    return () => {
      Object.values(controllers).forEach((c) => c.abort());
    };
  }, []);

  useEffect(() => {
    if (!activeProfile) return;
    setNotesDraft(activeProfile.notes || '');
    setTabsByProfile((prev) => {
      if (prev[activeProfile.id] && prev[activeProfile.id].length > 0) return prev;
      return {
        ...prev,
        [activeProfile.id]: [
          {
            id: 'tab-fp',
            title: 'Fingerprint Check',
            url: 'about:fingerprint',
          },
          {
            id: 'tab-notes',
            title: 'Workspace & Bookmarks',
            url: 'about:notes',
          },
        ],
      };
    });
    setActiveTabByProfile((prev) => {
      if (prev[activeProfile.id]) return prev;
      return { ...prev, [activeProfile.id]: 'tab-fp' };
    });

    const firstBookmark = activeProfile.bookmarks?.find((b) => /^https?:\/\//i.test(b.url));
    const canFetchSafely =
      activeProfile.proxy.mode !== 'direct' || activeProfile.fingerprint.strictLeakGuard === false;
    if (firstBookmark && canFetchSafely) {
      const cacheKey = `${activeProfile.id}::${firstBookmark.url}`;
      const existing = inspectCacheRef.current.get(cacheKey);
      if (!existing || Date.now() - existing.cachedAt >= INSPECT_CACHE_TTL_MS) {
        const timer = window.setTimeout(() => {
          void authFetch('/api/browser/inspect', {
            method: 'POST',
            headers: { 'Content-Type': 'application/json' },
            body: JSON.stringify({ profileId: activeProfile.id, url: firstBookmark.url }),
          })
            .then(async (r) => {
              if (!r.ok) return;
              const data = (await r.json()) as WebInspectResult;
              if (data.ok) {
                inspectCacheRef.current.set(cacheKey, { result: data, cachedAt: Date.now() });
              }
            })
            .catch(() => {});
        }, 120);
        return () => window.clearTimeout(timer);
      }
    }
  }, [activeProfile, authFetch]);

  const currentTabs = activeProfile ? tabsByProfile[activeProfile.id] || [] : [];
  const currentTabId = activeProfile ? activeTabByProfile[activeProfile.id] || '' : '';
  const currentTab = currentTabs.find((t) => t.id === currentTabId) || currentTabs[0] || null;

  useEffect(() => {
    if (currentTab) {
      setAddressInput(currentTab.url);
    }
  }, [currentTab?.id, currentTab?.url]);

  const [showHostSpecs, setShowHostSpecs] = useState(false);

  const hostFingerprint = useMemo(() => {
    if (!showHostSpecs || typeof window === 'undefined') return null;
    return {
      userAgent: navigator.userAgent,
      platform: navigator.platform,
      languages: navigator.languages.join(', '),
      timezone: Intl.DateTimeFormat().resolvedOptions().timeZone,
      screen: `${window.screen.width}x${window.screen.height} (@${window.devicePixelRatio}x)`,
      cores: navigator.hardwareConcurrency || 0,
    };
  }, [showHostSpecs]);

  if (!activeProfile) return null;

  const navigateTab = async (rawTarget: string, tabIdOverride?: string, bypassCache = false) => {
    const target = rawTarget.trim();
    if (!target || !activeProfile) return;

    const targetTabId = tabIdOverride || currentTab?.id;
    if (!targetTabId) return;

    const prevController = abortControllersRef.current[targetTabId];
    if (prevController) {
      prevController.abort();
      delete abortControllersRef.current[targetTabId];
    }

    if (target.startsWith('about:')) {
      const label =
        target === 'about:fingerprint'
          ? 'Fingerprint Check'
          : target === 'about:notes'
            ? 'Workspace & Bookmarks'
            : target === 'about:typing'
              ? 'Human Typing'
              : target === 'about:export'
                ? 'Electron Partition Config'
                : target;
      setTabsByProfile((prev) => ({
        ...prev,
        [activeProfile.id]: (prev[activeProfile.id] || []).map((t) =>
          t.id === targetTabId ? { ...t, url: target, title: label, loading: false, error: null } : t,
        ),
      }));
      setAddressInput(target);
      return;
    }

    const normalizedUrl = /^https?:\/\//i.test(target) ? target : `https://${target}`;
    setAddressInput(normalizedUrl);

    const cacheKey = `${activeProfile.id}::${normalizedUrl}`;
    const cached = !bypassCache ? inspectCacheRef.current.get(cacheKey) : undefined;
    if (cached && Date.now() - cached.cachedAt < INSPECT_CACHE_TTL_MS) {
      setTabsByProfile((prev) => ({
        ...prev,
        [activeProfile.id]: (prev[activeProfile.id] || []).map((t) =>
          t.id === targetTabId
            ? {
                ...t,
                url: normalizedUrl,
                loading: false,
                title:
                  cached.result.pageTitle ||
                  normalizedUrl.replace(/^https?:\/\//, '').split('/')[0],
                inspectResult: cached.result,
                error: cached.result.error || null,
              }
            : t,
        ),
      }));
      return;
    }

    const controller = new AbortController();
    abortControllersRef.current[targetTabId] = controller;

    setTabsByProfile((prev) => ({
      ...prev,
      [activeProfile.id]: (prev[activeProfile.id] || []).map((t) =>
        t.id === targetTabId
          ? {
              ...t,
              url: normalizedUrl,
              title: normalizedUrl.replace(/^https?:\/\//, '').split('/')[0],
              loading: true,
              error: null,
            }
          : t,
      ),
    }));

    try {
      const res = await authFetch('/api/browser/inspect', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          profileId: activeProfile.id,
          url: normalizedUrl,
          bypassCache,
        }),
        signal: controller.signal,
      });
      if (controller.signal.aborted) return;
      const data = (await res.json()) as WebInspectResult & { error?: string };
      if (res.ok && data.ok) {
        if (inspectCacheRef.current.size >= 50) {
          inspectCacheRef.current.clear();
        }
        inspectCacheRef.current.set(cacheKey, { result: data, cachedAt: Date.now() });
      }
      setTabsByProfile((prev) => ({
        ...prev,
        [activeProfile.id]: (prev[activeProfile.id] || []).map((t) =>
          t.id === targetTabId
            ? {
                ...t,
                loading: false,
                title: data.pageTitle || normalizedUrl.replace(/^https?:\/\//, '').split('/')[0],
                inspectResult: res.ok ? data : null,
                error: !res.ok ? data.error || 'Request failed.' : data.error || null,
              }
            : t,
        ),
      }));
    } catch (err) {
      if (err instanceof DOMException && err.name === 'AbortError') return;
      setTabsByProfile((prev) => ({
        ...prev,
        [activeProfile.id]: (prev[activeProfile.id] || []).map((t) =>
          t.id === targetTabId
            ? { ...t, loading: false, error: 'Unable to contact inspection server.' }
            : t,
        ),
      }));
    } finally {
      if (abortControllersRef.current[targetTabId] === controller) {
        delete abortControllersRef.current[targetTabId];
      }
    }
  };

  const openNewTab = (initialUrl = 'about:fingerprint', title = 'New Tab') => {
    const id = `tab-${Date.now()}`;
    setTabsByProfile((prev) => ({
      ...prev,
      [activeProfile.id]: [...(prev[activeProfile.id] || []), { id, title, url: initialUrl }],
    }));
    setActiveTabByProfile((prev) => ({ ...prev, [activeProfile.id]: id }));
    if (!initialUrl.startsWith('about:')) {
      void navigateTab(initialUrl, id);
    }
  };

  const closeTab = (tabId: string) => {
    const inflight = abortControllersRef.current[tabId];
    if (inflight) {
      inflight.abort();
      delete abortControllersRef.current[tabId];
    }
    const list = currentTabs.filter((t) => t.id !== tabId);
    if (list.length === 0) {
      const fallback: BrowserTab = {
        id: `tab-${Date.now()}`,
        title: 'Fingerprint Check',
        url: 'about:fingerprint',
      };
      setTabsByProfile((prev) => ({ ...prev, [activeProfile.id]: [fallback] }));
      setActiveTabByProfile((prev) => ({ ...prev, [activeProfile.id]: fallback.id }));
      return;
    }
    setTabsByProfile((prev) => ({ ...prev, [activeProfile.id]: list }));
    if (currentTabId === tabId) {
      setActiveTabByProfile((prev) => ({ ...prev, [activeProfile.id]: list[list.length - 1].id }));
    }
  };

  const handleSaveNotes = async () => {
    setSavingNotes(true);
    try {
      await onUpdateProfile({ ...activeProfile, notes: notesDraft });
    } finally {
      setSavingNotes(false);
    }
  };

  const handleAddBookmark = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!newBookmarkTitle.trim() || !newBookmarkUrl.trim()) return;
    const url = /^https?:\/\//i.test(newBookmarkUrl.trim())
      ? newBookmarkUrl.trim()
      : `https://${newBookmarkUrl.trim()}`;
    await onUpdateProfile({
      ...activeProfile,
      bookmarks: [...activeProfile.bookmarks, { title: newBookmarkTitle.trim(), url }],
    });
    setNewBookmarkTitle('');
    setNewBookmarkUrl('');
  };

  const handleLaunchDesktopWindow = async () => {
    if (!window.nexaDesktop) return;
    setDesktopNotice(null);
    try {
      const activeUrl = currentTab && !currentTab.url.startsWith('about:') ? currentTab.url : undefined;
      const config = JSON.parse(buildElectronLaunchConfig(activeProfile, activeUrl));
      const res = await window.nexaDesktop.launchProfile(config);
      if (res.ok) {
        setDesktopNotice(`Opened isolated Chromium window (${res.partition || activeProfile.cookieStorage.partitionKey}) at ${config.startUrl}.`);
      }
    } catch {
      setDesktopNotice('Failed to open desktop Chromium partition.');
    }
  };

  const runHumanTypedInsertion = async (
    textToType: string,
    initialPrefix = '',
    suffix = '',
  ) => {
    if (!textToType) return;
    const cfg = activeProfile.fingerprint.humanTyping || getDefaultHumanTyping();
    typingCancelRef.current = false;
    setIsTypingPreview(true);

    let buffer = initialPrefix;
    setTypingOutput(buffer + suffix);
    const sleep = (ms: number) => new Promise((r) => setTimeout(r, ms));
    for (let i = 0; i < textToType.length; i++) {
      if (typingCancelRef.current) break;
      const ch = textToType[i];
      if (
        cfg.typoCorrectionRate > 0 &&
        /[a-zA-Z]/.test(ch) &&
        Math.random() < cfg.typoCorrectionRate
      ) {
        const wrong = ch === 'a' ? 's' : 'e';
        buffer += wrong;
        setTypingOutput(buffer + suffix);
        await sleep(80 + Math.random() * 90);
        if (typingCancelRef.current) break;
        buffer = buffer.slice(0, -1);
        setTypingOutput(buffer + suffix);
        await sleep(60 + Math.random() * 70);
      }
      buffer += ch;
      setTypingOutput(buffer + suffix);
      const isPause = ch === '.' || ch === ',' || ch === '\n' || ch === ' ';
      const base =
        cfg.minDelayMs +
        Math.random() * Math.max(10, cfg.maxDelayMs - cfg.minDelayMs);
      await sleep(isPause ? base + cfg.punctuationPauseMs * 0.45 : base);
    }
    setIsTypingPreview(false);
  };

  const handleStartHumanTypingPreview = async () => {
    if (!typingInput || isTypingPreview) return;
    const cfg = activeProfile.fingerprint.humanTyping || getDefaultHumanTyping();
    if ((cfg.pasteMode || 'typing') === 'paste') {
      setTypingOutput(typingInput);
      return;
    }
    await runHumanTypedInsertion(typingInput);
  };

  const handleWorkspaceFieldPaste = async (e: React.ClipboardEvent<HTMLTextAreaElement>) => {
    const cfg = activeProfile.fingerprint.humanTyping || getDefaultHumanTyping();
    if ((cfg.pasteMode || 'typing') === 'paste') {
      return;
    }
    const pasted = e.clipboardData?.getData('text/plain');
    if (!pasted) return;
    e.preventDefault();
    if (isTypingPreview) return;
    const el = e.currentTarget;
    const val = el.value || '';
    const start = typeof el.selectionStart === 'number' ? el.selectionStart : val.length;
    const end = typeof el.selectionEnd === 'number' ? el.selectionEnd : val.length;
    await runHumanTypedInsertion(pasted, val.slice(0, start), val.slice(end));
  };

  const handleChangePasteMode = async (mode: InputBehaviorMode) => {
    const baseCfg = activeProfile.fingerprint.humanTyping || getDefaultHumanTyping();
    await onUpdateProfile({
      ...activeProfile,
      fingerprint: {
        ...activeProfile.fingerprint,
        humanTyping: {
          ...baseCfg,
          pasteMode: mode,
        },
      },
    });
  };

  const handleDispatchDesktopTyping = async () => {
    if (!window.nexaDesktop || !typingInput) return;
    const cfg = activeProfile.fingerprint.humanTyping || getDefaultHumanTyping();
    setDesktopNotice(null);
    const res = await window.nexaDesktop.humanType(activeProfile.id, typingInput, {
      minDelayMs: cfg.minDelayMs,
      maxDelayMs: cfg.maxDelayMs,
      punctuationPauseMs: cfg.punctuationPauseMs,
      typoCorrectionRate: cfg.typoCorrectionRate,
    });
    if (res.ok) {
      setDesktopNotice(`Typed ${res.typedChars ?? typingInput.length} characters into native Chromium window.`);
    } else {
      setDesktopNotice(res.error || 'Open the native Chromium window first, focus a form field, then dispatch.');
    }
  };

  const electronLaunchConfig = buildElectronLaunchConfig(activeProfile);

  return (
    <div className="fixed inset-0 z-40 flex flex-col bg-slate-950/75 p-2 backdrop-blur-xs sm:p-4">
      <div className="flex min-h-0 flex-1 flex-col overflow-hidden rounded-2xl border border-slate-300 bg-white shadow-2xl dark:border-[#1E2433] dark:bg-[#10141F]">
        {/* Profile Window Switcher Bar */}
        <div className="flex items-center justify-between gap-4 border-b border-slate-200 bg-slate-900 px-3 py-2 text-white dark:border-[#1E2433] dark:bg-[#090B10]">
          <div className="flex min-w-0 items-center gap-1.5 overflow-x-auto">
            {openProfiles.map((prof) => {
              const isSelected = prof.id === activeProfile.id;
              return (
                <div
                  key={prof.id}
                  className={`flex items-center gap-2 rounded-md px-3 py-1.5 text-xs font-medium transition-colors whitespace-nowrap shrink-0 ${
                    isSelected
                      ? 'bg-blue-600 text-white'
                      : 'bg-slate-800 text-slate-300 hover:bg-slate-700'
                  }`}
                >
                  <button
                    type="button"
                    onClick={() => onSelectProfile(prof.id)}
                    className="flex items-center gap-1.5"
                  >
                    <span className="font-mono text-[11px] opacity-80">{prof.id}</span>
                    <span className="max-w-[160px] truncate">{prof.name}</span>
                  </button>
                  <button
                    type="button"
                    onClick={() => onCloseProfile(prof.id)}
                    className="rounded p-0.5 opacity-75 hover:bg-white/15 hover:opacity-100"
                    title="Stop profile session"
                  >
                    <X className="h-3 w-3" />
                  </button>
                </div>
              );
            })}
          </div>

          <div className="flex items-center gap-2 shrink-0">
            {hasElectronBridge && (
              <button
                type="button"
                onClick={handleLaunchDesktopWindow}
                className="inline-flex items-center gap-1.5 rounded-md bg-emerald-600 px-3 py-1 text-xs font-medium text-white hover:bg-emerald-700 whitespace-nowrap"
              >
                <Monitor className="h-3.5 w-3.5" />
                Open Native Window
              </button>
            )}
            <button
              type="button"
              onClick={onMinimizeWorkspace}
              className="rounded-md border border-slate-700 bg-slate-800 px-3 py-1 text-xs font-medium text-slate-200 hover:bg-slate-700 whitespace-nowrap"
            >
              Back to Console
            </button>
            <button
              type="button"
              onClick={() => onCloseProfile(activeProfile.id)}
              className="rounded-md bg-red-600/90 px-3 py-1 text-xs font-medium text-white hover:bg-red-600 whitespace-nowrap"
            >
              Stop Profile
            </button>
          </div>
        </div>

        {/* Browser Tabs Row */}
        <div className="flex items-center gap-1 border-b border-slate-200 bg-slate-100 px-2 pt-2 dark:border-slate-800 dark:bg-slate-950">
          {currentTabs.map((tab) => {
            const active = tab.id === currentTab?.id;
            return (
              <div
                key={tab.id}
                className={`group flex max-w-[220px] items-center gap-2 rounded-t-lg border border-b-0 px-3 py-1.5 text-xs transition-colors ${
                  active
                    ? 'border-slate-200 bg-white font-medium text-slate-900 dark:border-slate-800 dark:bg-slate-900 dark:text-slate-100'
                    : 'border-transparent bg-slate-200/70 text-slate-600 hover:bg-slate-200 dark:bg-slate-900/50 dark:text-slate-400 dark:hover:bg-slate-800'
                }`}
              >
                <button
                  type="button"
                  onClick={() => setActiveTabByProfile((p) => ({ ...p, [activeProfile.id]: tab.id }))}
                  className="truncate"
                >
                  {tab.title}
                </button>
                <button
                  type="button"
                  onClick={() => closeTab(tab.id)}
                  className="rounded p-0.5 text-slate-400 hover:bg-slate-200 hover:text-slate-800 dark:hover:bg-slate-700 dark:hover:text-slate-200"
                  aria-label="Close tab"
                >
                  <X className="h-3 w-3" />
                </button>
              </div>
            );
          })}
          <button
            type="button"
            onClick={() => openNewTab('https://example.com', 'Example.com')}
            className="mb-1 rounded-md p-1.5 text-slate-600 hover:bg-slate-200 dark:text-slate-400 dark:hover:bg-slate-800"
            title="New Inspector Tab"
          >
            <Plus className="h-3.5 w-3.5" />
          </button>
        </div>

        {/* Address Bar & Active Identity Strip */}
        <div className="space-y-2 border-b border-slate-200 bg-white px-3 py-2.5 dark:border-slate-800 dark:bg-slate-900">
          <div className="flex flex-wrap items-center gap-2">
            <div className="flex items-center gap-1">
              <button
                type="button"
                onClick={() => navigateTab('about:fingerprint')}
                className="rounded-md p-1.5 text-slate-500 hover:bg-slate-100 dark:text-slate-400 dark:hover:bg-slate-800"
                title="Fingerprint Home"
              >
                <ArrowLeft className="h-4 w-4" />
              </button>
              <button
                type="button"
                onClick={() => navigateTab('about:notes')}
                className="rounded-md p-1.5 text-slate-500 hover:bg-slate-100 dark:text-slate-400 dark:hover:bg-slate-800"
                title="Workspace Notes"
              >
                <ArrowRight className="h-4 w-4" />
              </button>
              <button
                type="button"
                onClick={() => currentTab && navigateTab(currentTab.url, currentTab.id, true)}
                className="rounded-md p-1.5 text-slate-500 hover:bg-slate-100 dark:text-slate-400 dark:hover:bg-slate-800"
                title="Reload"
              >
                <RefreshCw className={`h-4 w-4 ${currentTab?.loading ? 'animate-spin text-blue-600 dark:text-blue-400' : ''}`} />
              </button>
            </div>

            <form
              onSubmit={(e) => {
                e.preventDefault();
                navigateTab(addressInput);
              }}
              className="flex min-w-[240px] flex-1 items-center gap-2"
            >
              <input
                type="text"
                value={addressInput}
                onChange={(e) => setAddressInput(e.target.value)}
                placeholder="Enter https:// URL or about:fingerprint"
                className="w-full rounded-lg border border-slate-300 bg-slate-50 px-3 py-1.5 font-mono text-xs text-slate-900 focus:border-blue-600 focus:bg-white focus:outline-none dark:border-slate-700 dark:bg-slate-950 dark:text-slate-100 dark:focus:bg-slate-950"
              />
              <button
                type="button"
                onClick={async () => {
                  try {
                    const text = await navigator.clipboard.readText();
                    if (text) setAddressInput(text);
                  } catch {
                    // Ignore clipboard permissions error
                  }
                }}
                className="rounded-lg border border-slate-300 bg-white px-2.5 py-1.5 text-xs font-medium text-slate-700 hover:bg-slate-50 dark:border-slate-700 dark:bg-slate-800 dark:text-slate-200 dark:hover:bg-slate-700 whitespace-nowrap shrink-0"
                title="Paste URL from clipboard"
              >
                Paste
              </button>
              <button
                type="button"
                onClick={() => {
                  navigator.clipboard?.writeText(addressInput);
                }}
                className="rounded-lg border border-slate-300 bg-white px-2.5 py-1.5 text-xs font-medium text-slate-700 hover:bg-slate-50 dark:border-slate-700 dark:bg-slate-800 dark:text-slate-200 dark:hover:bg-slate-700 whitespace-nowrap shrink-0"
                title="Copy current address"
              >
                Copy
              </button>
              <button
                type="submit"
                className="rounded-lg bg-blue-600 px-3.5 py-1.5 text-xs font-medium text-white hover:bg-blue-700 whitespace-nowrap shrink-0"
              >
                Go
              </button>
            </form>

            {/* Unboxed active profile telemetry metadata */}
            <div className="flex flex-wrap items-center gap-2 text-xs text-slate-600 dark:text-slate-400">
              <span className="font-medium text-slate-900 dark:text-slate-100">
                {activeProfile.proxy.city ? `${activeProfile.proxy.city}, ` : ''}
                {activeProfile.proxy.countryCode || 'Direct'}
              </span>
              <span aria-hidden="true">·</span>
              <span className="font-mono tabular-nums">
                {activeProfile.proxy.resolvedIp || activeProfile.proxy.host || 'Direct'}
              </span>
              <span aria-hidden="true">·</span>
              <span className="tabular-nums">
                {activeProfile.locale.timezone} (<ProfileClock timezone={activeProfile.locale.timezone} />)
              </span>
              <span aria-hidden="true">·</span>
              <span className="font-mono">{activeProfile.locale.languages[0]}</span>
            </div>
          </div>

          {/* Bookmarks & Quick Built-in Views */}
          <div className="flex flex-wrap items-center gap-2 text-xs">
            <button
              type="button"
              onClick={() => navigateTab('about:fingerprint')}
              className="inline-flex items-center gap-1 rounded px-2 py-1 text-slate-600 hover:bg-slate-100 hover:text-slate-900 dark:text-slate-300 dark:hover:bg-slate-800 dark:hover:text-slate-100"
            >
              <ShieldCheck className="h-3.5 w-3.5 text-blue-600 dark:text-blue-400" />
              Fingerprint Check
            </button>
            <button
              type="button"
              onClick={() => navigateTab('about:notes')}
              className="inline-flex items-center gap-1 rounded px-2 py-1 text-slate-600 hover:bg-slate-100 hover:text-slate-900 dark:text-slate-300 dark:hover:bg-slate-800 dark:hover:text-slate-100"
            >
              <FileText className="h-3.5 w-3.5 text-slate-500 dark:text-slate-400" />
              Notes & Bookmarks
            </button>
            <button
              type="button"
              onClick={() => navigateTab('about:typing')}
              className="inline-flex items-center gap-1 rounded px-2 py-1 text-slate-600 hover:bg-slate-100 hover:text-slate-900 dark:text-slate-300 dark:hover:bg-slate-800 dark:hover:text-slate-100"
            >
              <Keyboard className="h-3.5 w-3.5 text-blue-600 dark:text-blue-400" />
              Human Typing
            </button>
            <button
              type="button"
              onClick={() => navigateTab('about:export')}
              className="inline-flex items-center gap-1 rounded px-2 py-1 text-slate-600 hover:bg-slate-100 hover:text-slate-900 dark:text-slate-300 dark:hover:bg-slate-800 dark:hover:text-slate-100"
            >
              <Code2 className="h-3.5 w-3.5 text-slate-500 dark:text-slate-400" />
              Electron Partition Config
            </button>
            <span className="text-slate-300 dark:text-slate-700">|</span>
            {activeProfile.bookmarks.map((bm, i) => (
              <button
                key={`${bm.url}-${i}`}
                type="button"
                onClick={() => navigateTab(bm.url)}
                className="inline-flex items-center gap-1 rounded px-2 py-1 text-slate-600 hover:bg-slate-100 hover:text-slate-900 dark:text-slate-300 dark:hover:bg-slate-800 dark:hover:text-slate-100"
              >
                <Bookmark className="h-3 w-3 text-slate-400" />
                {bm.title}
              </button>
            ))}
          </div>
        </div>

        {/* Viewport Body */}
        <div className="min-h-0 flex-1 overflow-y-auto bg-slate-50 p-5 dark:bg-slate-950">
          {desktopNotice && (
            <div className="mx-auto mb-4 max-w-5xl rounded-lg border border-emerald-200 bg-emerald-50 px-4 py-2.5 text-xs text-emerald-900 dark:border-emerald-900/50 dark:bg-emerald-950/50 dark:text-emerald-200">
              {desktopNotice}
            </div>
          )}

          {currentTab?.url === 'about:fingerprint' && (
            <div className="mx-auto max-w-5xl space-y-5">
              {/* Honest Technical Boundary Note */}
              <div className="flex items-start gap-3 rounded-lg border border-blue-200 bg-blue-50/80 px-4 py-3 text-xs text-blue-950 dark:border-blue-900/50 dark:bg-blue-950/40 dark:text-blue-200">
                <Info className="mt-0.5 h-4 w-4 shrink-0 text-blue-600 dark:text-blue-400" />
                <div>
                  <span className="font-semibold">Web Preview Inspector vs. Electron Desktop Chromium:</span>{' '}
                  In web preview mode, this workspace routes outbound requests through the fail-closed server proxy inspector with your profile&apos;s <code className="font-mono">User-Agent</code>, <code className="font-mono">Accept-Language</code>, and <code className="font-mono">Sec-CH-UA</code> headers. Running NexaBrowser via Electron Desktop launches an isolated Chromium <code className="font-mono">BrowserWindow</code> on partition <code className="font-mono">{activeProfile.cookieStorage.partitionKey}</code> with separate cookies, cache, history, proxy routing, and WebRTC policy.
                </div>
              </div>

              <div className="grid grid-cols-1 gap-5 lg:grid-cols-2">
                {/* Active Profile Spec */}
                <div className="rounded-lg border border-slate-200 bg-white dark:border-slate-800 dark:bg-slate-900">
                  <div className="flex items-center justify-between border-b border-slate-200 px-4 py-3 dark:border-slate-800">
                    <div>
                      <h3 className="text-sm font-semibold text-slate-900 dark:text-slate-100">
                        Active Profile Identity ({activeProfile.id})
                      </h3>
                      <p className="text-xs text-slate-500 dark:text-slate-400">
                        Partition {activeProfile.cookieStorage.partitionKey}
                      </p>
                    </div>
                    <span className="text-xs font-medium text-emerald-700 dark:text-emerald-400">
                      Isolated
                    </span>
                  </div>
                  <div className="divide-y divide-slate-100 text-xs dark:divide-slate-800">
                    {[
                      ['User-Agent', activeProfile.fingerprint.userAgent],
                      ['OS & Browser', `${activeProfile.fingerprint.os} · ${activeProfile.fingerprint.browserName} ${activeProfile.fingerprint.browserVersion}`],
                      ['navigator.platform', activeProfile.fingerprint.platform],
                      ['Device Model', activeProfile.fingerprint.deviceModel],
                      ['Screen & DPR', `${activeProfile.fingerprint.screenWidth}x${activeProfile.fingerprint.screenHeight} (@${activeProfile.fingerprint.devicePixelRatio}x)`],
                      ['CPU / Memory', `${activeProfile.fingerprint.hardwareConcurrency} cores · ${activeProfile.fingerprint.deviceMemory} GB`],
                      ['WebGL Vendor', activeProfile.fingerprint.webglVendor],
                      ['WebGL Renderer', activeProfile.fingerprint.webglRenderer],
                      ['Proxy IP & Region', `${activeProfile.proxy.resolvedIp || activeProfile.proxy.host || 'Direct'} · ${activeProfile.proxy.city || 'Local'}, ${activeProfile.proxy.country || 'Direct'}`],
                      ['Timezone', activeProfile.locale.timezone],
                      ['Accept-Language', activeProfile.locale.acceptLanguage],
                      ['Geolocation', `${activeProfile.locale.latitude.toFixed(4)}, ${activeProfile.locale.longitude.toFixed(4)} (±${activeProfile.locale.accuracy}m)`],
                      ['Cookie Storage', `${activeProfile.cookieStorage.partitionKey} (${activeProfile.cookieStorage.cookiesCount} cookies · ${activeProfile.cookieStorage.cacheSizeMb} MB cache)`],
                      ['WebRTC Policy', activeProfile.fingerprint.webrtcMode],
                      ['Canvas / WebGL Mode', `${activeProfile.fingerprint.canvasMode} · ${activeProfile.fingerprint.clientRectsMode}`],
                    ].map(([k, v]) => (
                      <div key={k} className="grid grid-cols-12 gap-2 px-4 py-2.5">
                        <span className="col-span-4 font-medium text-slate-500 dark:text-slate-400">{k}</span>
                        <span className="col-span-8 break-all font-mono text-slate-900 dark:text-slate-100">{v}</span>
                      </div>
                    ))}
                  </div>
                </div>

                {/* Host Browser Comparison */}
                <div className="space-y-5">
                  <div className="rounded-lg border border-slate-200 bg-white dark:border-slate-800 dark:bg-slate-900">
                    <div className="flex items-center justify-between gap-2 border-b border-slate-200 px-4 py-3 dark:border-slate-800">
                      <div>
                        <h3 className="text-sm font-semibold text-slate-900 dark:text-slate-100">
                          Host Browser Probing ({showHostSpecs ? 'Visible' : 'Off'})
                        </h3>
                        <p className="text-xs text-slate-500 dark:text-slate-400">
                          Host fingerprinting is off by default so real device parameters stay masked.
                        </p>
                      </div>
                      <button
                        type="button"
                        onClick={() => setShowHostSpecs((v) => !v)}
                        className="rounded-md border border-slate-200 bg-slate-50 px-2.5 py-1 text-xs font-medium text-slate-700 hover:bg-slate-100 whitespace-nowrap dark:border-slate-700 dark:bg-slate-800 dark:text-slate-200 dark:hover:bg-slate-700"
                      >
                        {showHostSpecs ? 'Hide Host' : 'Inspect Host'}
                      </button>
                    </div>
                    <div className="divide-y divide-slate-100 text-xs dark:divide-slate-800">
                      {!showHostSpecs && (
                        <div className="px-4 py-4 text-xs text-slate-500 dark:text-slate-400">
                          Host browser properties are not being queried. Anti-Leak Guard is{' '}
                          <span className="font-semibold text-emerald-700 dark:text-emerald-400">
                            {activeProfile.fingerprint.strictLeakGuard !== false ? 'Active (Fail-Closed)' : 'Custom'}
                          </span>
                          .
                        </div>
                      )}
                      {hostFingerprint && (
                        <>
                          <div className="grid grid-cols-12 gap-2 px-4 py-2.5">
                            <span className="col-span-4 text-slate-500 dark:text-slate-400">Host User-Agent</span>
                            <span className="col-span-8 break-all font-mono text-slate-600 dark:text-slate-300">
                              {hostFingerprint.userAgent}
                            </span>
                          </div>
                          <div className="grid grid-cols-12 gap-2 px-4 py-2.5">
                            <span className="col-span-4 text-slate-500 dark:text-slate-400">Host Platform</span>
                            <span className="col-span-8 font-mono text-slate-600 dark:text-slate-300">
                              {hostFingerprint.platform}
                            </span>
                          </div>
                          <div className="grid grid-cols-12 gap-2 px-4 py-2.5">
                            <span className="col-span-4 text-slate-500 dark:text-slate-400">Host Timezone</span>
                            <span className="col-span-8 font-mono text-slate-600 dark:text-slate-300">
                              {hostFingerprint.timezone}
                            </span>
                          </div>
                          <div className="grid grid-cols-12 gap-2 px-4 py-2.5">
                            <span className="col-span-4 text-slate-500 dark:text-slate-400">Host Languages</span>
                            <span className="col-span-8 font-mono text-slate-600 dark:text-slate-300">
                              {hostFingerprint.languages}
                            </span>
                          </div>
                          <div className="grid grid-cols-12 gap-2 px-4 py-2.5">
                            <span className="col-span-4 text-slate-500 dark:text-slate-400">Host Screen</span>
                            <span className="col-span-8 font-mono text-slate-600 dark:text-slate-300">
                              {hostFingerprint.screen}
                            </span>
                          </div>
                        </>
                      )}
                    </div>
                  </div>

                  {/* Quick Test Links */}
                  <div className="rounded-lg border border-slate-200 bg-white p-4 dark:border-slate-800 dark:bg-slate-900">
                    <h4 className="mb-2 text-xs font-semibold text-slate-900 dark:text-slate-100">
                      Run Live Request Header Verification
                    </h4>
                    <p className="mb-3 text-xs text-slate-500 dark:text-slate-400">
                      Send a real outbound request carrying this profile&apos;s User-Agent, Accept-Language,
                      and Sec-CH-UA headers to verify what target servers receive.
                    </p>
                    <div className="flex flex-wrap gap-2">
                      <button
                        type="button"
                        onClick={() => openNewTab('https://example.com', 'Example.com')}
                        className="inline-flex items-center gap-1.5 rounded-lg bg-blue-600 px-3 py-2 text-xs font-medium text-white hover:bg-blue-700"
                      >
                        <Globe className="h-3.5 w-3.5" />
                        Fetch example.com
                      </button>
                      <button
                        type="button"
                        onClick={() => openNewTab('https://1.1.1.1/cdn-cgi/trace', 'Cloudflare Trace')}
                        className="inline-flex items-center gap-1.5 rounded-lg border border-slate-300 bg-white px-3 py-2 text-xs font-medium text-slate-700 hover:bg-slate-50 dark:border-slate-700 dark:bg-slate-800 dark:text-slate-200 dark:hover:bg-slate-700"
                      >
                        Cloudflare Trace
                      </button>
                      <button
                        type="button"
                        onClick={() => openNewTab('https://httpbin.org/anything', 'HTTPBin Echo')}
                        className="inline-flex items-center gap-1.5 rounded-lg border border-slate-300 bg-white px-3 py-2 text-xs font-medium text-slate-700 hover:bg-slate-50 dark:border-slate-700 dark:bg-slate-800 dark:text-slate-200 dark:hover:bg-slate-700"
                      >
                        Test on httpbin.org/anything
                      </button>
                    </div>
                  </div>
                </div>
              </div>
            </div>
          )}

          {currentTab?.url === 'about:notes' && (
            <div className="mx-auto grid max-w-4xl grid-cols-1 gap-5 md:grid-cols-2">
              <div className="rounded-lg border border-slate-200 bg-white p-5 dark:border-slate-800 dark:bg-slate-900">
                <h3 className="mb-1 text-sm font-semibold text-slate-900 dark:text-slate-100">
                  Profile Workspace Notes
                </h3>
                <p className="mb-3 text-xs text-slate-500 dark:text-slate-400">
                  Saved persistently in SQLite for {activeProfile.name} ({activeProfile.id}).
                </p>
                <textarea
                  rows={8}
                  value={notesDraft}
                  onChange={(e) => setNotesDraft(e.target.value)}
                  placeholder="Record account details, workflow tasks, or QA observations..."
                  className="w-full rounded-lg border border-slate-300 bg-white p-3 text-xs text-slate-900 focus:border-blue-600 focus:outline-none dark:border-slate-700 dark:bg-slate-950 dark:text-slate-100"
                />
                <div className="mt-3 flex justify-end">
                  <button
                    type="button"
                    disabled={savingNotes}
                    onClick={handleSaveNotes}
                    className="rounded-lg bg-blue-600 px-4 py-2 text-xs font-medium text-white hover:bg-blue-700 disabled:opacity-50"
                  >
                    {savingNotes ? 'Saving...' : 'Save Notes'}
                  </button>
                </div>
              </div>

              <div className="rounded-lg border border-slate-200 bg-white p-5 dark:border-slate-800 dark:bg-slate-900">
                <h3 className="mb-1 text-sm font-semibold text-slate-900 dark:text-slate-100">
                  Profile Bookmarks
                </h3>
                <p className="mb-3 text-xs text-slate-500 dark:text-slate-400">
                  Quickly inspect target URLs under this profile&apos;s headers.
                </p>
                <div className="mb-4 space-y-2">
                  {activeProfile.bookmarks.map((bm, i) => (
                    <div
                      key={`${bm.url}-${i}`}
                      className="flex items-center justify-between rounded-lg border border-slate-200 px-3 py-2 text-xs dark:border-slate-800"
                    >
                      <button
                        type="button"
                        onClick={() => openNewTab(bm.url, bm.title)}
                        className="truncate font-medium text-blue-600 hover:underline dark:text-blue-400"
                      >
                        {bm.title}
                      </button>
                      <span className="ml-2 truncate font-mono text-[11px] text-slate-400">
                        {bm.url}
                      </span>
                    </div>
                  ))}
                </div>

                <form onSubmit={handleAddBookmark} className="space-y-2 border-t border-slate-200 pt-3 dark:border-slate-800">
                  <input
                    type="text"
                    value={newBookmarkTitle}
                    onChange={(e) => setNewBookmarkTitle(e.target.value)}
                    placeholder="Bookmark title"
                    className="w-full rounded-lg border border-slate-300 bg-white px-3 py-1.5 text-xs text-slate-900 focus:border-blue-600 focus:outline-none dark:border-slate-700 dark:bg-slate-950 dark:text-slate-100"
                  />
                  <div className="flex gap-2">
                    <input
                      type="text"
                      value={newBookmarkUrl}
                      onChange={(e) => setNewBookmarkUrl(e.target.value)}
                      placeholder="https://..."
                      className="flex-1 rounded-lg border border-slate-300 bg-white px-3 py-1.5 font-mono text-xs text-slate-900 focus:border-blue-600 focus:outline-none dark:border-slate-700 dark:bg-slate-950 dark:text-slate-100"
                    />
                    <button
                      type="submit"
                      className="rounded-lg border border-slate-300 bg-white px-3 py-1.5 text-xs font-medium text-slate-700 hover:bg-slate-50 dark:border-slate-700 dark:bg-slate-800 dark:text-slate-200 dark:hover:bg-slate-700"
                    >
                      Add
                    </button>
                  </div>
                </form>
              </div>
            </div>
          )}

          {currentTab?.url === 'about:typing' && (() => {
            const cfg = activeProfile.fingerprint.humanTyping || getDefaultHumanTyping();
            const currentPasteMode: InputBehaviorMode = cfg.pasteMode || 'typing';
            return (
              <div className="mx-auto max-w-4xl space-y-4 rounded-lg border border-slate-200 bg-white p-5 dark:border-slate-800 dark:bg-slate-900">
                <div className="flex flex-wrap items-center justify-between gap-3 border-b border-slate-200 pb-3 dark:border-slate-800">
                  <div>
                    <h3 className="text-sm font-semibold text-slate-900 dark:text-slate-100">
                      Human Typing Form-Fill ({cfg.speedPreset.charAt(0).toUpperCase() + cfg.speedPreset.slice(1)} · {cfg.minDelayMs}–{cfg.maxDelayMs}ms)
                    </h3>
                    <p className="text-xs text-slate-500 dark:text-slate-400">
                      Uses {activeProfile.name}&apos;s saved cadence profile ({Math.round(cfg.typoCorrectionRate * 100)}% typo correction).
                    </p>
                  </div>
                  <div className="flex flex-wrap items-center gap-2">
                    <div className="grid grid-cols-2 gap-1 rounded-lg bg-slate-100 p-1 dark:bg-slate-950">
                      <button
                        type="button"
                        onClick={() => handleChangePasteMode('typing')}
                        className={`inline-flex items-center gap-1 rounded-md px-2.5 py-1 text-xs font-medium transition-colors ${
                          currentPasteMode === 'typing'
                            ? 'bg-emerald-600 text-white shadow-xs'
                            : 'text-slate-600 hover:text-slate-900 dark:text-slate-400 dark:hover:text-slate-100'
                        }`}
                      >
                        <Keyboard className="h-3 w-3" />
                        Typing
                      </button>
                      <button
                        type="button"
                        onClick={() => handleChangePasteMode('paste')}
                        className={`inline-flex items-center gap-1 rounded-md px-2.5 py-1 text-xs font-medium transition-colors ${
                          currentPasteMode === 'paste'
                            ? 'bg-blue-600 text-white shadow-xs'
                            : 'text-slate-600 hover:text-slate-900 dark:text-slate-400 dark:hover:text-slate-100'
                        }`}
                      >
                        <Clipboard className="h-3 w-3" />
                        Paste
                      </button>
                    </div>
                    {isTypingPreview ? (
                      <button
                        type="button"
                        onClick={() => {
                          typingCancelRef.current = true;
                          setIsTypingPreview(false);
                        }}
                        className="inline-flex items-center gap-1.5 rounded-lg bg-red-600 px-3 py-1.5 text-xs font-medium text-white hover:bg-red-700"
                      >
                        <Square className="h-3.5 w-3.5" />
                        Stop
                      </button>
                    ) : (
                      <button
                        type="button"
                        onClick={handleStartHumanTypingPreview}
                        className="inline-flex items-center gap-1.5 rounded-lg bg-blue-600 px-3.5 py-1.5 text-xs font-medium text-white hover:bg-blue-700"
                      >
                        <Play className="h-3.5 w-3.5" />
                        {currentPasteMode === 'typing' ? 'Type Form Fill' : 'Instant Paste Fill'}
                      </button>
                    )}
                    {hasElectronBridge && (
                      <button
                        type="button"
                        onClick={handleDispatchDesktopTyping}
                        className="inline-flex items-center gap-1.5 rounded-lg bg-emerald-600 px-3.5 py-1.5 text-xs font-medium text-white hover:bg-emerald-700"
                      >
                        <Monitor className="h-3.5 w-3.5" />
                        Type in Chromium Window
                      </button>
                    )}
                  </div>
                </div>

                <div className="grid grid-cols-1 gap-4 md:grid-cols-2">
                  <div>
                    <label className="mb-1.5 block text-xs font-medium text-slate-700 dark:text-slate-300">
                      Form Text Source
                    </label>
                    <textarea
                      rows={7}
                      value={typingInput}
                      onChange={(e) => setTypingInput(e.target.value)}
                      className="w-full rounded-lg border border-slate-300 bg-white p-3 font-mono text-xs text-slate-900 focus:border-blue-600 focus:outline-none dark:border-slate-700 dark:bg-slate-950 dark:text-slate-100"
                    />
                  </div>
                  <div>
                    <div className="mb-1.5 flex items-center justify-between gap-2">
                      <label className="block text-xs font-medium text-slate-700 dark:text-slate-300">
                        Live Target Form Box ({currentPasteMode === 'typing' ? 'Paste → Auto-Types' : 'Instant Paste'})
                      </label>
                    </div>
                    <textarea
                      rows={7}
                      value={typingOutput}
                      onChange={(e) => {
                        if (!isTypingPreview) setTypingOutput(e.target.value);
                      }}
                      onPaste={handleWorkspaceFieldPaste}
                      placeholder={
                        currentPasteMode === 'typing'
                          ? 'Paste any text (Ctrl+V) here to auto-type char-by-char instead of instant paste...'
                          : 'Paste any text (Ctrl+V) here for instant clipboard paste...'
                      }
                      className="w-full rounded-lg border border-slate-200 bg-slate-50 p-3 font-mono text-xs text-slate-900 focus:border-blue-600 focus:outline-none dark:border-slate-800 dark:bg-slate-950 dark:text-slate-100"
                    />
                  </div>
                </div>
              </div>
            );
          })()}

          {currentTab?.url === 'about:export' && (
            <div className="mx-auto max-w-4xl space-y-4 rounded-lg border border-slate-200 bg-white p-5 dark:border-slate-800 dark:bg-slate-900">
              <div className="flex flex-wrap items-center justify-between gap-3">
                <div>
                  <h3 className="text-sm font-semibold text-slate-900 dark:text-slate-100">
                    Electron Chromium Isolated Partition Configuration
                  </h3>
                  <p className="text-xs text-slate-500 dark:text-slate-400">
                    Used by <code className="font-mono">electron/main.ts</code> to launch an isolated Chromium <code className="font-mono">session.fromPartition(&quot;{activeProfile.cookieStorage.partitionKey}&quot;)</code> window. Proxy passwords remain redacted.
                  </p>
                </div>
                <button
                  type="button"
                  onClick={() => {
                    navigator.clipboard?.writeText(electronLaunchConfig);
                    setCopiedExport(true);
                    setTimeout(() => setCopiedExport(false), 2000);
                  }}
                  className="inline-flex items-center gap-1.5 rounded-lg bg-blue-600 px-3.5 py-2 text-xs font-medium text-white hover:bg-blue-700"
                >
                  {copiedExport ? <Check className="h-3.5 w-3.5" /> : <Copy className="h-3.5 w-3.5" />}
                  {copiedExport ? 'Copied JSON' : 'Copy Partition Config'}
                </button>
              </div>
              <pre className="overflow-x-auto rounded-lg border border-slate-200 bg-slate-950 p-4 font-mono text-xs text-slate-100 dark:border-slate-800">
                {electronLaunchConfig}
              </pre>
            </div>
          )}

          {currentTab && !currentTab.url.startsWith('about:') && (
            <div className="mx-auto max-w-5xl space-y-4">
              {currentTab.loading && (
                <div className="rounded-lg border border-slate-200 bg-white p-6 text-center text-xs text-slate-500 dark:border-slate-800 dark:bg-slate-900 dark:text-slate-400">
                  Fetching {currentTab.url} with profile headers...
                </div>
              )}

              {currentTab.error && (
                <div className="flex flex-wrap items-center justify-between gap-3 rounded-lg border border-red-200 bg-red-50 px-4 py-3 text-xs text-red-800 dark:border-red-900/50 dark:bg-red-950/50 dark:text-red-300">
                  <span>{currentTab.error}</span>
                  <button
                    type="button"
                    onClick={() => navigateTab(currentTab.url, currentTab.id, true)}
                    className="inline-flex h-7 items-center gap-1 rounded bg-red-600 px-3 font-medium text-white hover:bg-red-700 whitespace-nowrap"
                  >
                    <RefreshCw className="h-3 w-3" />
                    Retry Request
                  </button>
                </div>
              )}

              {currentTab.inspectResult && !currentTab.loading && (
                <div className="space-y-4">
                  {/* Explanation Banner */}
                  <div className="flex items-center justify-between gap-3 rounded-lg border border-blue-200 bg-blue-50/80 px-4 py-2.5 text-xs text-blue-900 dark:border-blue-900/50 dark:bg-blue-950/40 dark:text-blue-200">
                    <div className="flex items-center gap-2">
                      <Globe className="h-4 w-4 shrink-0 text-blue-600 dark:text-blue-400" />
                      <span>
                        <strong className="font-semibold">Anti-Detect Proxy & Header Inspector:</strong> This view checks outbound headers, TLS fingerprints, and response payloads. To browse interactive web apps directly, click <strong className="font-semibold">Open Native Window</strong> above.
                      </span>
                    </div>
                    <button
                      type="button"
                      onClick={() => window.open(currentTab.inspectResult?.finalUrl || currentTab.url, '_blank')}
                      className="inline-flex items-center gap-1 rounded-md bg-blue-600 px-3 py-1 text-xs font-medium text-white hover:bg-blue-700 whitespace-nowrap shrink-0"
                    >
                      Open in Browser ↗
                    </button>
                  </div>

                  {/* Status Bar */}
                  <div className="flex flex-wrap items-center justify-between gap-3 rounded-lg border border-slate-200 bg-white px-4 py-3 dark:border-slate-800 dark:bg-slate-900">
                    <div>
                      <div className="text-sm font-semibold text-slate-900 dark:text-slate-100">
                        {currentTab.inspectResult.pageTitle}
                      </div>
                      <div className="font-mono text-xs text-slate-500 dark:text-slate-400">
                        {currentTab.inspectResult.finalUrl}
                      </div>
                    </div>
                    <div className="flex flex-wrap items-center gap-3 text-xs tabular-nums">
                      <span
                        className={`font-medium ${
                          currentTab.inspectResult.ok
                            ? 'text-emerald-700 dark:text-emerald-400'
                            : 'text-amber-700 dark:text-amber-400'
                        }`}
                      >
                        HTTP {currentTab.inspectResult.statusCode} {currentTab.inspectResult.statusText}
                      </span>
                      <span className="text-slate-400">·</span>
                      <span className="font-mono text-slate-600 dark:text-slate-400">
                        {currentTab.inspectResult.elapsedMs} ms
                      </span>
                      <span className="text-slate-400">·</span>
                      <span className="font-medium text-blue-700 dark:text-blue-400">
                        {currentTab.inspectResult.usedProxy
                          ? `Routed via ${currentTab.inspectResult.proxyHostUsed || 'Proxy'}`
                          : 'Direct Mode'}
                      </span>
                      {currentTab.inspectResult.detectedLang && (
                        <>
                          <span className="text-slate-400">·</span>
                          <span className="font-mono text-slate-600 dark:text-slate-400">
                            lang=&quot;{currentTab.inspectResult.detectedLang}&quot;
                          </span>
                        </>
                      )}
                    </div>
                  </div>

                  {/* Sent Headers vs Response Headers */}
                  <div className="grid grid-cols-1 gap-4 lg:grid-cols-2">
                    <div className="rounded-lg border border-slate-200 bg-white dark:border-slate-800 dark:bg-slate-900">
                      <div className="border-b border-slate-200 px-4 py-2.5 text-xs font-semibold text-slate-900 dark:border-slate-800 dark:text-slate-100">
                        Profile Headers Emitted
                      </div>
                      <div className="divide-y divide-slate-100 p-3 font-mono text-[11px] dark:divide-slate-800">
                        {Object.entries(currentTab.inspectResult.sentHeaders).map(([k, v]) => (
                          <div key={k} className="py-1.5">
                            <span className="font-semibold text-slate-700 dark:text-slate-300">{k}: </span>
                            <span className="break-all text-slate-600 dark:text-slate-400">{v}</span>
                          </div>
                        ))}
                      </div>
                    </div>
                    <div className="rounded-lg border border-slate-200 bg-white dark:border-slate-800 dark:bg-slate-900">
                      <div className="border-b border-slate-200 px-4 py-2.5 text-xs font-semibold text-slate-900 dark:border-slate-800 dark:text-slate-100">
                        Upstream Response Headers
                      </div>
                      <div className="max-h-56 divide-y divide-slate-100 overflow-y-auto p-3 font-mono text-[11px] dark:divide-slate-800">
                        {Object.entries(currentTab.inspectResult.responseHeaders).map(([k, v]) => (
                          <div key={k} className="py-1.5">
                            <span className="font-semibold text-slate-700 dark:text-slate-300">{k}: </span>
                            <span className="break-all text-slate-600 dark:text-slate-400">{v}</span>
                          </div>
                        ))}
                      </div>
                    </div>
                  </div>

                  {/* Page Content Preview */}
                  <div className="rounded-lg border border-slate-200 bg-white dark:border-slate-800 dark:bg-slate-900">
                    <div className="border-b border-slate-200 px-4 py-2.5 text-xs font-semibold text-slate-900 dark:border-slate-800 dark:text-slate-100">
                      {currentTab.inspectResult.jsonPayload
                        ? 'JSON Response Payload'
                        : 'Sanitized Page Content Preview'}
                    </div>
                    <pre className="max-h-96 overflow-auto p-4 font-mono text-xs whitespace-pre-wrap text-slate-800 dark:text-slate-200">
                      {currentTab.inspectResult.textPreview || 'No readable text content returned.'}
                    </pre>
                  </div>
                </div>
              )}
            </div>
          )}
        </div>
      </div>
    </div>
  );
}
