import React, { useMemo, useState } from 'react';
import {
  Copy,
  Edit3,
  Flame,
  FolderInput,
  Play,
  Plus,
  RefreshCw,
  RotateCcw,
  Search,
  ShieldAlert,
  Square,
  Trash2,
} from 'lucide-react';
import type { BrowserProfile, ProfileGroup } from '../types/profile';
import { evaluateProfileRisk } from '../lib/fingerprint';
import LiveSignalIndicator from './LiveSignalIndicator';

interface ProfilesTableViewProps {
  profiles: BrowserProfile[];
  groups: ProfileGroup[];
  loading: boolean;
  isTrashView?: boolean;
  onCreateNew: () => void;
  onEdit: (profile: BrowserProfile) => void;
  onDuplicate: (profile: BrowserProfile) => void;
  onOpenProfile: (id: string) => void;
  onCloseProfile: (id: string) => void;
  onTrashProfile: (id: string, permanent?: boolean, wipe?: boolean) => void;
  onRestoreProfile: (id: string) => void;
  onScanIpFraud?: (profile: BrowserProfile) => Promise<void>;
  onBulkAction: (
    ids: string[],
    action: 'open' | 'close' | 'trash' | 'restore' | 'moveGroup' | 'permanentDelete',
    groupId?: string,
  ) => Promise<void>;
}

function formatLastUsed(iso: string | null): string {
  if (!iso) return 'Never';
  const d = new Date(iso);
  if (Number.isNaN(d.getTime())) return 'Never';
  return d.toLocaleString('en-US', {
    month: 'short',
    day: 'numeric',
    hour: '2-digit',
    minute: '2-digit',
  });
}

export default function ProfilesTableView({
  profiles,
  groups,
  loading,
  isTrashView = false,
  onCreateNew,
  onEdit,
  onDuplicate,
  onOpenProfile,
  onCloseProfile,
  onTrashProfile,
  onRestoreProfile,
  onScanIpFraud,
  onBulkAction,
}: ProfilesTableViewProps) {
  const [search, setSearch] = useState('');
  const [groupFilter, setGroupFilter] = useState('all');
  const [osFilter, setOsFilter] = useState('all');
  const [statusFilter, setStatusFilter] = useState<'all' | 'active' | 'inactive' | 'risk'>('all');
  const [selectedIds, setSelectedIds] = useState<string[]>([]);
  const [bulkMoveGroupId, setBulkMoveGroupId] = useState('');
  const [confirmDeleteId, setConfirmDeleteId] = useState<string | null>(null);
  const [confirmBulkWipe, setConfirmBulkWipe] = useState(false);
  const [scanningId, setScanningId] = useState<string | null>(null);

  const groupNameMap = useMemo(() => {
    const map: Record<string, string> = {};
    groups.forEach((g) => {
      map[g.id] = g.name;
    });
    return map;
  }, [groups]);

  const riskMap = useMemo(() => {
    const map: Record<string, ReturnType<typeof evaluateProfileRisk>> = {};
    for (const p of profiles) {
      map[p.id] = evaluateProfileRisk(p);
    }
    return map;
  }, [profiles]);

  const filtered = useMemo(() => {
    const q = search.trim().toLowerCase();
    return profiles.filter((p) => {
      if (Boolean(p.trashed) !== isTrashView) return false;
      if (groupFilter !== 'all' && p.groupId !== groupFilter) return false;
      if (osFilter !== 'all' && p.fingerprint.os !== osFilter) return false;
      if (!isTrashView && statusFilter !== 'all') {
        if (statusFilter === 'risk') {
          if (riskMap[p.id]?.status === 'clean') return false;
        } else if (p.status !== statusFilter) {
          return false;
        }
      }
      if (q) {
        const hay = [
          p.id,
          String(p.serialNumber),
          p.name,
          p.platformAccount,
          p.notes,
          p.proxy.host,
          p.proxy.resolvedIp,
          p.proxy.country,
          p.proxy.city,
        ]
          .join(' ')
          .toLowerCase();
        if (!hay.includes(q)) return false;
      }
      return true;
    });
  }, [profiles, isTrashView, groupFilter, osFilter, statusFilter, search, riskMap]);

  const allVisibleSelected =
    filtered.length > 0 && filtered.every((p) => selectedIds.includes(p.id));

  const toggleAll = () => {
    if (allVisibleSelected) {
      setSelectedIds([]);
    } else {
      setSelectedIds(filtered.map((p) => p.id));
    }
  };

  const toggleOne = (id: string) => {
    setSelectedIds((prev) =>
      prev.includes(id) ? prev.filter((item) => item !== id) : [...prev, id],
    );
  };

  const runBulk = async (
    action: 'open' | 'close' | 'trash' | 'restore' | 'moveGroup' | 'permanentDelete',
    groupId?: string,
  ) => {
    if (selectedIds.length === 0) return;
    await onBulkAction(selectedIds, action, groupId);
    setSelectedIds([]);
    setConfirmBulkWipe(false);
  };

  const handleScanIp = async (profile: BrowserProfile) => {
    if (!onScanIpFraud || scanningId) return;
    setScanningId(profile.id);
    try {
      await onScanIpFraud(profile);
    } finally {
      setScanningId(null);
    }
  };

  return (
    <div className="space-y-4">
      {/* Filter Toolbar */}
      <div className="card-3d flex flex-wrap items-center justify-between gap-3 rounded-xl border border-slate-200 bg-white p-4 dark:border-[#1E2433] dark:bg-[#10141F]">
        <div className="flex flex-1 flex-wrap items-center gap-2.5">
          <div className="relative min-w-[220px] flex-1 sm:max-w-xs">
            <Search className="pointer-events-none absolute top-1/2 left-3 h-4 w-4 -translate-y-1/2 text-slate-400" />
            <input
              type="text"
              value={search}
              onChange={(e) => setSearch(e.target.value)}
              placeholder="Search profile, ID, IP, location..."
              className="h-9 w-full rounded-lg border border-slate-300 bg-white pr-3 pl-9 text-xs text-slate-900 transition-colors focus:border-blue-600 focus:outline-none dark:border-[#242B3D] dark:bg-[#090B10] dark:text-slate-100"
            />
          </div>

          <select
            value={groupFilter}
            onChange={(e) => setGroupFilter(e.target.value)}
            className="h-9 rounded-lg border border-slate-300 bg-white px-3 text-xs text-slate-700 focus:border-blue-600 focus:outline-none dark:border-[#242B3D] dark:bg-[#090B10] dark:text-slate-200"
          >
            <option value="all">All Groups</option>
            {groups.map((g) => (
              <option key={g.id} value={g.id}>
                {g.name}
              </option>
            ))}
          </select>

          <select
            value={osFilter}
            onChange={(e) => setOsFilter(e.target.value)}
            className="h-9 rounded-lg border border-slate-300 bg-white px-3 text-xs text-slate-700 focus:border-blue-600 focus:outline-none dark:border-[#242B3D] dark:bg-[#090B10] dark:text-slate-200"
          >
            <option value="all">All OS</option>
            <option value="Windows 11">Windows 11</option>
            <option value="Windows 10">Windows 10</option>
            <option value="macOS">macOS</option>
            <option value="Linux">Linux</option>
            <option value="Android">Android</option>
            <option value="iOS">iOS</option>
          </select>

          {!isTrashView && (
            <div className="flex h-9 items-center gap-1 rounded-lg bg-slate-100 p-1 dark:bg-[#090B10]">
              {(['all', 'active', 'inactive', 'risk'] as const).map((s) => (
                <button
                  key={s}
                  type="button"
                  onClick={() => setStatusFilter(s)}
                  className={`rounded-md px-2.5 py-1 text-xs font-medium capitalize transition-colors whitespace-nowrap shrink-0 ${
                    statusFilter === s
                      ? 'bg-white text-slate-900 shadow-xs dark:bg-[#171C2A] dark:text-white'
                      : 'text-slate-600 hover:text-slate-900 dark:text-slate-400 dark:hover:text-slate-100'
                  }`}
                >
                  {s === 'risk' ? 'At Risk' : s}
                </button>
              ))}
            </div>
          )}
        </div>

        {!isTrashView && (
          <button
            type="button"
            onClick={onCreateNew}
            className="btn-3d inline-flex h-9 items-center gap-1.5 rounded-lg bg-blue-600 px-4 text-xs font-semibold text-white hover:bg-blue-700 whitespace-nowrap shrink-0"
          >
            <Plus className="h-4 w-4" />
            New Profile
          </button>
        )}
      </div>

      {/* Bulk Action Bar */}
      {selectedIds.length > 0 && (
        <div className="flex flex-wrap items-center justify-between gap-3 rounded-xl border border-blue-200 bg-blue-50 px-4 py-2.5 text-xs dark:border-blue-900/50 dark:bg-blue-950/35">
          <span className="font-medium text-blue-950 tabular-nums dark:text-blue-200">
            {selectedIds.length} profile{selectedIds.length > 1 ? 's' : ''} selected
          </span>
          <div className="flex flex-wrap items-center gap-2">
            {!isTrashView ? (
              <>
                <button
                  type="button"
                  onClick={() => runBulk('open')}
                  className="h-8 rounded-md bg-blue-600 px-3 font-medium text-white hover:bg-blue-700"
                >
                  Start Selected
                </button>
                <button
                  type="button"
                  onClick={() => runBulk('close')}
                  className="h-8 rounded-md border border-slate-300 bg-white px-3 font-medium text-slate-700 hover:bg-slate-50 dark:border-[#242B3D] dark:bg-[#151A28] dark:text-slate-200"
                >
                  Stop Selected
                </button>
                <div className="flex items-center gap-1">
                  <select
                    value={bulkMoveGroupId}
                    onChange={(e) => setBulkMoveGroupId(e.target.value)}
                    className="h-8 rounded-md border border-slate-300 bg-white px-2.5 text-xs text-slate-700 dark:border-[#242B3D] dark:bg-[#151A28] dark:text-slate-200"
                  >
                    <option value="">Move to Group...</option>
                    {groups.map((g) => (
                      <option key={g.id} value={g.id}>
                        {g.name}
                      </option>
                    ))}
                  </select>
                  {bulkMoveGroupId && (
                    <button
                      type="button"
                      onClick={() => {
                        runBulk('moveGroup', bulkMoveGroupId);
                        setBulkMoveGroupId('');
                      }}
                      className="inline-flex h-8 items-center gap-1 rounded-md border border-slate-300 bg-white px-2.5 font-medium text-slate-700 hover:bg-slate-50 dark:border-[#242B3D] dark:bg-[#151A28] dark:text-slate-200"
                    >
                      <FolderInput className="h-3.5 w-3.5" />
                      Apply
                    </button>
                  )}
                </div>
                <button
                  type="button"
                  onClick={() => runBulk('trash')}
                  className="h-8 rounded-md border border-amber-300 bg-white px-3 font-medium text-amber-700 hover:bg-amber-50 dark:border-amber-900/50 dark:bg-[#151A28] dark:text-amber-400"
                >
                  Move to Trash
                </button>
              </>
            ) : (
              <button
                type="button"
                onClick={() => runBulk('restore')}
                className="h-8 rounded-md bg-blue-600 px-3 font-medium text-white hover:bg-blue-700"
              >
                Restore Selected
              </button>
            )}

            {!confirmBulkWipe ? (
              <button
                type="button"
                onClick={() => setConfirmBulkWipe(true)}
                className="inline-flex h-8 items-center gap-1 rounded-md border border-red-300 bg-red-50 px-3 font-semibold text-red-700 hover:bg-red-100 dark:border-red-900/60 dark:bg-red-950/50 dark:text-red-400"
              >
                <Flame className="h-3.5 w-3.5" />
                Wipe All Data
              </button>
            ) : (
              <div className="inline-flex items-center gap-1.5">
                <button
                  type="button"
                  onClick={() => runBulk('permanentDelete')}
                  className="h-8 rounded-md bg-red-600 px-3 font-semibold text-white hover:bg-red-700"
                >
                  Confirm Permanent Wipe ({selectedIds.length})
                </button>
                <button
                  type="button"
                  onClick={() => setConfirmBulkWipe(false)}
                  className="h-8 rounded-md border border-slate-300 bg-white px-2.5 font-medium text-slate-600 dark:border-[#242B3D] dark:bg-[#151A28] dark:text-slate-300"
                >
                  Cancel
                </button>
              </div>
            )}
          </div>
        </div>
      )}

      {/* Profile Table */}
      <div className="card-3d overflow-hidden rounded-xl border border-slate-200 bg-white dark:border-[#1E2433] dark:bg-[#10141F]">
        <div className="overflow-x-auto">
          <table className="w-full border-collapse text-left text-xs">
            <thead>
              <tr className="border-b border-slate-200 bg-slate-50 text-slate-600 dark:border-[#1E2433] dark:bg-[#0D1018] dark:text-slate-400">
                <th className="w-10 px-4 py-3.5">
                  <input
                    type="checkbox"
                    checked={allVisibleSelected}
                    onChange={toggleAll}
                    aria-label="Select all visible profiles"
                    className="h-4 w-4 rounded border-slate-300 text-blue-600"
                  />
                </th>
                <th className="min-w-[210px] px-3 py-3.5 font-semibold">Profile Name</th>
                <th className="min-w-[180px] px-3 py-3.5 font-semibold">Browser & UA</th>
                <th className="min-w-[210px] px-3 py-3.5 font-semibold">Proxy & IP</th>
                <th className="min-w-[220px] px-3 py-3.5 font-semibold">Fraud & Risk Signal</th>
                <th className="min-w-[95px] px-3 py-3.5 font-semibold">Status</th>
                <th className="min-w-[115px] px-3 py-3.5 font-semibold">Last Used</th>
                <th className="min-w-[240px] px-4 py-3.5 text-right font-semibold">Actions</th>
              </tr>
            </thead>
            <tbody className="divide-y divide-slate-200 dark:divide-[#1E2433]">
              {loading && (
                <tr>
                  <td colSpan={8} className="px-6 py-10 text-center text-slate-500 dark:text-slate-400">
                    Loading profiles from SQLite...
                  </td>
                </tr>
              )}

              {!loading && filtered.length === 0 && (
                <tr>
                  <td colSpan={8} className="px-6 py-12 text-center">
                    <div className="mx-auto max-w-sm space-y-2">
                      <p className="font-display text-sm font-semibold text-slate-900 dark:text-white">
                        {isTrashView ? 'Trash is empty' : 'No matching profiles found'}
                      </p>
                      <p className="text-xs text-slate-500 dark:text-slate-400">
                        {isTrashView
                          ? 'Deleted profiles appear here for recovery or permanent removal.'
                          : 'Create a browser profile to configure an isolated Chromium partition and proxy.'}
                      </p>
                      {!isTrashView && (
                        <button
                          type="button"
                          onClick={onCreateNew}
                          className="btn-3d mt-2 inline-flex h-9 items-center gap-1.5 rounded-lg bg-blue-600 px-4 text-xs font-medium text-white hover:bg-blue-700"
                        >
                          <Plus className="h-3.5 w-3.5" />
                          Create First Profile
                        </button>
                      )}
                    </div>
                  </td>
                </tr>
              )}

              {!loading &&
                filtered.map((p) => {
                  const checked = selectedIds.includes(p.id);
                  const isActive = p.status === 'active';
                  const risk = riskMap[p.id] || evaluateProfileRisk(p);
                  const topIssue = risk.items.find((i) => i.severity !== 'ok');
                  const proxyReady = p.proxy.mode !== 'direct' && Boolean(p.proxy.host);
                  const proxyHostForScan = (p.proxy.host || p.proxy.resolvedIp || '').trim();
                  const isConfirmingDelete = confirmDeleteId === p.id;
                  const isScanning = scanningId === p.id;

                  return (
                    <tr
                      key={p.id}
                      className={`transition-colors hover:bg-slate-50 dark:hover:bg-[#151A28] ${
                        checked ? 'bg-blue-50/40 dark:bg-blue-950/25' : ''
                      }`}
                    >
                      <td className="px-4 py-3.5">
                        <input
                          type="checkbox"
                          checked={checked}
                          onChange={() => toggleOne(p.id)}
                          aria-label={`Select ${p.name}`}
                          className="h-4 w-4 rounded border-slate-300 text-blue-600"
                        />
                      </td>
                      <td className="px-3 py-3.5">
                        <div className="font-semibold text-slate-900 dark:text-slate-100">
                          {p.name}
                        </div>
                        <div className="mt-0.5 flex flex-wrap items-center gap-1.5 text-[11px] text-slate-500 dark:text-slate-400">
                          <span className="font-mono">{p.id}</span>
                          <span aria-hidden="true">·</span>
                          <span>{groupNameMap[p.groupId] || 'Default'}</span>
                          <span aria-hidden="true">·</span>
                          <span className="font-mono">{p.platformAccount}</span>
                        </div>
                      </td>
                      <td className="px-3 py-3.5">
                        <div className="font-medium text-slate-900 dark:text-slate-100">
                          {p.fingerprint.browserName} {p.fingerprint.browserVersion.split('.')[0]} ·{' '}
                          {p.fingerprint.os}
                        </div>
                        <div className="mt-0.5 font-mono text-[11px] text-slate-500 tabular-nums dark:text-slate-400">
                          {p.fingerprint.screenWidth}x{p.fingerprint.screenHeight} · {p.locale.languages[0]} ·{' '}
                          {p.locale.timezone}
                        </div>
                      </td>
                      <td className="px-3 py-3.5">
                        <div className="flex items-center gap-2 font-medium text-slate-900 dark:text-slate-100">
                          <span>
                            {p.proxy.mode === 'direct'
                              ? 'Direct (No Proxy)'
                              : `${p.proxy.countryCode || 'IP'} · ${p.proxy.city || p.proxy.country || 'Proxy'}`}
                          </span>
                          {p.proxy.blacklisted && (
                            <span className="rounded bg-red-100 px-1.5 py-0.5 font-mono text-[10px] font-bold text-red-700 dark:bg-red-950/70 dark:text-red-300">
                              BLACKLISTED
                            </span>
                          )}
                        </div>
                        <div className="mt-0.5 flex flex-wrap items-center gap-2 font-mono text-[11px] text-slate-500 tabular-nums dark:text-slate-400">
                          <LiveSignalIndicator
                            variant={
                              !proxyReady || p.proxy.status === 'failed' || p.proxy.blacklisted
                                ? 'red'
                                : typeof p.proxy.fraudScore === 'number' && p.proxy.fraudScore >= 25
                                  ? 'amber'
                                  : 'green'
                            }
                            label={
                              p.proxy.mode === 'direct'
                                ? 'Unproxied'
                                : `${p.proxy.mode.toUpperCase()} ${p.proxy.host || '--'}${
                                    p.proxy.port ? `:${p.proxy.port}` : ''
                                  }`
                            }
                            compact
                          />
                          {onScanIpFraud && proxyHostForScan && !isTrashView && (
                            <button
                              type="button"
                              disabled={isScanning}
                              onClick={() => handleScanIp(p)}
                              className="inline-flex items-center gap-1 rounded border border-slate-200 bg-white px-1.5 py-0.5 font-sans text-[10px] font-medium text-slate-600 hover:border-blue-400 hover:text-blue-600 disabled:opacity-50 dark:border-[#242B3D] dark:bg-[#151A28] dark:text-slate-300"
                              title="Check proxy IP blacklist & fraud score"
                            >
                              {isScanning ? (
                                <RefreshCw className="h-2.5 w-2.5 animate-spin" />
                              ) : (
                                <ShieldAlert className="h-2.5 w-2.5" />
                              )}
                              IP Check
                            </button>
                          )}
                        </div>
                      </td>
                      <td className="px-3 py-3.5" title={risk.items.map((i) => `${i.title}: ${i.detail}`).join('\n')}>
                        <div className="flex flex-wrap items-center gap-2">
                          <LiveSignalIndicator
                            variant={
                              risk.status === 'high'
                                ? 'red'
                                : risk.status === 'medium'
                                  ? 'amber'
                                  : 'green'
                            }
                            label={
                              risk.status === 'high'
                                ? `High Risk (${risk.riskScore})`
                                : risk.status === 'medium'
                                  ? `Warn (${risk.riskScore})`
                                  : 'Clean Signal'
                            }
                            compact
                          />
                          {typeof p.proxy.fraudScore === 'number' && (
                            <span className="font-mono text-[10px] text-slate-500 dark:text-slate-400">
                              IP:{p.proxy.fraudScore}/100
                            </span>
                          )}
                        </div>
                        <div className="mt-0.5 truncate max-w-[230px] text-[11px] text-slate-500 dark:text-slate-400">
                          {topIssue ? topIssue.title : 'UA, Proxy, WebRTC & GeoIP aligned'}
                        </div>
                      </td>
                      <td className="px-3 py-3.5">
                        <LiveSignalIndicator
                          variant={isActive ? 'green' : 'red'}
                          label={isActive ? 'Live' : 'Stopped'}
                        />
                      </td>
                      <td className="px-3 py-3.5 text-slate-600 tabular-nums dark:text-slate-400">
                        {formatLastUsed(p.lastOpenedAt)}
                      </td>
                      <td className="px-4 py-3.5 text-right">
                        <div className="inline-flex items-center justify-end gap-1.5">
                          {!isTrashView ? (
                            isConfirmingDelete ? (
                              <>
                                <button
                                  type="button"
                                  onClick={() => {
                                    setConfirmDeleteId(null);
                                    onTrashProfile(p.id, true, true);
                                  }}
                                  className="inline-flex h-8 items-center gap-1 rounded-md bg-red-600 px-2.5 text-[11px] font-semibold text-white hover:bg-red-700 whitespace-nowrap"
                                  title="Permanently delete profile & auto-wipe all cookies, cache, credentials, and logs"
                                >
                                  <Flame className="h-3 w-3" />
                                  Wipe All Data
                                </button>
                                <button
                                  type="button"
                                  onClick={() => {
                                    setConfirmDeleteId(null);
                                    onTrashProfile(p.id, false, false);
                                  }}
                                  className="inline-flex h-8 items-center rounded-md border border-slate-300 bg-white px-2 text-[11px] font-medium text-slate-700 hover:bg-slate-50 dark:border-[#242B3D] dark:bg-[#151A28] dark:text-slate-200 whitespace-nowrap"
                                >
                                  Trash
                                </button>
                                <button
                                  type="button"
                                  onClick={() => setConfirmDeleteId(null)}
                                  className="inline-flex h-8 items-center rounded-md px-2 text-[11px] text-slate-500 hover:text-slate-800 dark:text-slate-400"
                                >
                                  Cancel
                                </button>
                              </>
                            ) : (
                              <>
                                <button
                                  type="button"
                                  onClick={() => onOpenProfile(p.id)}
                                  className={`btn-3d inline-flex h-8 items-center gap-1 rounded-md px-2.5 text-xs font-medium whitespace-nowrap shrink-0 ${
                                    isActive
                                      ? 'border border-emerald-300 bg-emerald-50 text-emerald-800 hover:bg-emerald-100 dark:border-emerald-800/70 dark:bg-emerald-950/50 dark:text-emerald-300'
                                      : 'bg-blue-600 text-white hover:bg-blue-700'
                                  }`}
                                >
                                  <Play className="h-3 w-3" />
                                  Start
                                </button>
                                <button
                                  type="button"
                                  disabled={!isActive}
                                  onClick={() => onCloseProfile(p.id)}
                                  className="inline-flex h-8 items-center gap-1 rounded-md border border-slate-200 bg-white px-2.5 text-xs font-medium text-slate-700 hover:bg-slate-50 disabled:cursor-not-allowed disabled:opacity-40 dark:border-[#242B3D] dark:bg-[#151A28] dark:text-slate-200 dark:hover:bg-[#1C2233]"
                                >
                                  <Square className="h-3 w-3" />
                                  Stop
                                </button>
                                <button
                                  type="button"
                                  onClick={() => onEdit(p)}
                                  className="flex h-8 w-8 items-center justify-center rounded-md border border-slate-200 bg-white text-slate-600 hover:bg-slate-100 hover:text-slate-900 dark:border-[#242B3D] dark:bg-[#151A28] dark:text-slate-300 dark:hover:bg-[#1C2233]"
                                  title="Edit profile"
                                >
                                  <Edit3 className="h-3.5 w-3.5" />
                                </button>
                                <button
                                  type="button"
                                  onClick={() => onDuplicate(p)}
                                  className="flex h-8 w-8 items-center justify-center rounded-md border border-slate-200 bg-white text-slate-600 hover:bg-slate-100 hover:text-slate-900 dark:border-[#242B3D] dark:bg-[#151A28] dark:text-slate-300 dark:hover:bg-[#1C2233]"
                                  title="Duplicate profile"
                                >
                                  <Copy className="h-3.5 w-3.5" />
                                </button>
                                <button
                                  type="button"
                                  onClick={() => setConfirmDeleteId(p.id)}
                                  className="flex h-8 w-8 items-center justify-center rounded-md border border-slate-200 bg-white text-slate-600 hover:border-red-200 hover:bg-red-50 hover:text-red-700 dark:border-[#242B3D] dark:bg-[#151A28] dark:text-slate-300 dark:hover:border-red-900/50 dark:hover:bg-red-950/40 dark:hover:text-red-400"
                                  title="Delete or wipe all profile data"
                                >
                                  <Trash2 className="h-3.5 w-3.5" />
                                </button>
                              </>
                            )
                          ) : (
                            <>
                              <button
                                type="button"
                                onClick={() => onRestoreProfile(p.id)}
                                className="inline-flex h-8 items-center gap-1 rounded-md border border-slate-300 bg-white px-2.5 text-xs font-medium text-slate-700 hover:bg-slate-50 dark:border-[#242B3D] dark:bg-[#151A28] dark:text-slate-200"
                              >
                                <RotateCcw className="h-3.5 w-3.5" />
                                Restore
                              </button>
                              <button
                                type="button"
                                onClick={() => onTrashProfile(p.id, true, true)}
                                className="inline-flex h-8 items-center gap-1 rounded-md border border-red-200 bg-red-50 px-2.5 text-xs font-medium text-red-700 hover:bg-red-100 dark:border-red-900/50 dark:bg-red-950/40 dark:text-red-400"
                              >
                                <Flame className="h-3.5 w-3.5" />
                                Wipe Permanently
                              </button>
                            </>
                          )}
                        </div>
                      </td>
                    </tr>
                  );
                })}
            </tbody>
          </table>
        </div>
      </div>
    </div>
  );
}
