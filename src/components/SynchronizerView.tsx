import React, { useMemo, useState } from 'react';
import { FolderInput, Play, RefreshCw, Square } from 'lucide-react';
import type { BrowserProfile, ProfileGroup } from '../types/profile';

interface SynchronizerViewProps {
  profiles: BrowserProfile[];
  groups: ProfileGroup[];
  onBulkAction: (
    ids: string[],
    action: 'open' | 'close' | 'trash' | 'restore' | 'moveGroup',
    groupId?: string,
  ) => Promise<void>;
}

export default function SynchronizerView({
  profiles,
  groups,
  onBulkAction,
}: SynchronizerViewProps) {
  const nonTrashed = useMemo(() => profiles.filter((p) => !p.trashed), [profiles]);
  const [selectedIds, setSelectedIds] = useState<string[]>([]);
  const [targetGroupId, setTargetGroupId] = useState(groups[0]?.id || '');
  const [busy, setBusy] = useState(false);

  const toggleId = (id: string) => {
    setSelectedIds((prev) =>
      prev.includes(id) ? prev.filter((item) => item !== id) : [...prev, id],
    );
  };

  const toggleAll = () => {
    if (selectedIds.length === nonTrashed.length) {
      setSelectedIds([]);
    } else {
      setSelectedIds(nonTrashed.map((p) => p.id));
    }
  };

  const runSync = async (action: 'open' | 'close' | 'moveGroup') => {
    if (selectedIds.length === 0) return;
    setBusy(true);
    try {
      await onBulkAction(
        selectedIds,
        action,
        action === 'moveGroup' ? targetGroupId : undefined,
      );
    } finally {
      setBusy(false);
    }
  };

  return (
    <div className="space-y-6">
      <div className="flex flex-wrap items-center justify-between gap-4 rounded-xl border border-slate-200 bg-white p-6 dark:border-[#1E2433] dark:bg-[#10141F]">
        <div>
          <h2 className="font-display text-base font-semibold text-slate-900 dark:text-white">
            Multi-Profile Synchronizer
          </h2>
          <p className="mt-0.5 text-xs text-slate-500 dark:text-slate-400">
            Select multiple browser profiles to launch, stop, or reorganize groups in one synchronized action.
          </p>
        </div>

        <div className="flex flex-wrap items-center gap-2">
          <button
            type="button"
            disabled={busy || selectedIds.length === 0}
            onClick={() => runSync('open')}
            className="inline-flex h-9 items-center gap-1.5 rounded-lg bg-blue-600 px-3.5 text-xs font-semibold text-white hover:bg-blue-700 disabled:opacity-50"
          >
            {busy ? <RefreshCw className="h-3.5 w-3.5 animate-spin" /> : <Play className="h-3.5 w-3.5" />}
            Start ({selectedIds.length})
          </button>
          <button
            type="button"
            disabled={busy || selectedIds.length === 0}
            onClick={() => runSync('close')}
            className="inline-flex h-9 items-center gap-1.5 rounded-lg border border-slate-300 bg-white px-3.5 text-xs font-medium text-slate-700 hover:bg-slate-50 disabled:opacity-50 dark:border-[#242B3D] dark:bg-[#151A28] dark:text-slate-200"
          >
            <Square className="h-3.5 w-3.5" />
            Stop Selected
          </button>
          <div className="flex items-center gap-1.5">
            <select
              value={targetGroupId}
              onChange={(e) => setTargetGroupId(e.target.value)}
              className="h-9 rounded-lg border border-slate-300 bg-white px-3 text-xs text-slate-700 dark:border-[#242B3D] dark:bg-[#090B10] dark:text-slate-200"
            >
              {groups.map((g) => (
                <option key={g.id} value={g.id}>
                  {g.name}
                </option>
              ))}
            </select>
            <button
              type="button"
              disabled={busy || selectedIds.length === 0 || !targetGroupId}
              onClick={() => runSync('moveGroup')}
              className="inline-flex h-9 items-center gap-1.5 rounded-lg border border-slate-300 bg-white px-3 text-xs font-medium text-slate-700 hover:bg-slate-50 disabled:opacity-50 dark:border-[#242B3D] dark:bg-[#151A28] dark:text-slate-200"
            >
              <FolderInput className="h-3.5 w-3.5" />
              Move
            </button>
          </div>
        </div>
      </div>

      <div className="overflow-hidden rounded-xl border border-slate-200 bg-white dark:border-[#1E2433] dark:bg-[#10141F]">
        <table className="w-full border-collapse text-left text-xs">
          <thead>
            <tr className="border-b border-slate-200 bg-slate-50 text-slate-600 dark:border-[#1E2433] dark:bg-[#0D1018] dark:text-slate-400">
              <th className="w-10 px-4 py-3.5">
                <input
                  type="checkbox"
                  checked={nonTrashed.length > 0 && selectedIds.length === nonTrashed.length}
                  onChange={toggleAll}
                  aria-label="Select all profiles"
                  className="h-4 w-4 rounded border-slate-300 text-blue-600"
                />
              </th>
              <th className="px-3 py-3.5 font-semibold">Profile</th>
              <th className="px-3 py-3.5 font-semibold">Environment</th>
              <th className="px-3 py-3.5 font-semibold">Proxy</th>
              <th className="px-3 py-3.5 font-semibold">Human Typing</th>
              <th className="px-4 py-3.5 font-semibold">Status</th>
            </tr>
          </thead>
          <tbody className="divide-y divide-slate-200 dark:divide-[#1E2433]">
            {nonTrashed.map((p) => {
              const checked = selectedIds.includes(p.id);
              const ht = p.fingerprint.humanTyping;
              return (
                <tr
                  key={p.id}
                  onClick={() => toggleId(p.id)}
                  className={`cursor-pointer transition-colors hover:bg-slate-50 dark:hover:bg-[#151A28] ${
                    checked ? 'bg-blue-50/40 dark:bg-blue-950/25' : ''
                  }`}
                >
                  <td className="px-4 py-3.5" onClick={(e) => e.stopPropagation()}>
                    <input
                      type="checkbox"
                      checked={checked}
                      onChange={() => toggleId(p.id)}
                      className="h-4 w-4 rounded border-slate-300 text-blue-600"
                    />
                  </td>
                  <td className="px-3 py-3.5">
                    <div className="font-semibold text-slate-900 dark:text-slate-100">{p.name}</div>
                    <div className="font-mono text-[11px] text-slate-500">{p.id}</div>
                  </td>
                  <td className="px-3 py-3.5 text-slate-600 dark:text-slate-300">
                    {p.fingerprint.browserName} · {p.fingerprint.os}
                  </td>
                  <td className="px-3 py-3.5 font-mono text-slate-600 dark:text-slate-300">
                    {p.proxy.mode === 'direct' ? 'Direct' : `${p.proxy.countryCode} · ${p.proxy.host}`}
                  </td>
                  <td className="px-3 py-3.5 text-slate-600 dark:text-slate-300">
                    {ht?.enabled === false ? 'Disabled' : `Enabled (${ht?.speedPreset || 'natural'})`}
                  </td>
                  <td className="px-4 py-3.5">
                    <span
                      className={`font-medium ${
                        p.status === 'active'
                          ? 'text-emerald-600 dark:text-emerald-400'
                          : 'text-slate-500 dark:text-slate-400'
                      }`}
                    >
                      {p.status === 'active' ? 'Active' : 'Inactive'}
                    </span>
                  </td>
                </tr>
              );
            })}
          </tbody>
        </table>
      </div>
    </div>
  );
}
