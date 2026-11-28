import React, { Suspense, lazy, useMemo, useState } from 'react';
import {
  Activity,
  ArrowUpRight,
  Globe,
  Layers,
  Play,
  Plus,
  ShieldCheck,
  Square,
} from 'lucide-react';
import type {
  ActivityLogItem,
  BrowserProfile,
  ProfileGroup,
  SavedProxy,
} from '../types/profile';
import { calculateLeakScore, evaluateProfileRisk } from '../lib/fingerprint';
import LiveSignalIndicator from './LiveSignalIndicator';

const SecurityShield3D = lazy(() => import('./SecurityShield3D'));

interface DashboardViewProps {
  profiles: BrowserProfile[];
  proxies: SavedProxy[];
  groups: ProfileGroup[];
  activityLogs: ActivityLogItem[];
  darkMode?: boolean;
  onNavigateProfiles: () => void;
  onCreateNewProfile: () => void;
  onOpenProfile: (id: string) => void;
  onHardenRiskyProfiles?: (ids: string[]) => Promise<void>;
}

export default function DashboardView({
  profiles,
  proxies,
  groups,
  activityLogs,
  darkMode = false,
  onNavigateProfiles,
  onCreateNewProfile,
  onOpenProfile,
  onHardenRiskyProfiles,
}: DashboardViewProps) {
  const [hardening, setHardening] = useState(false);

  const nonTrashed = useMemo(() => profiles.filter((p) => !p.trashed), [profiles]);
  const activeProfiles = useMemo(
    () => nonTrashed.filter((p) => p.status === 'active'),
    [nonTrashed],
  );
  const inactiveProfiles = useMemo(
    () => nonTrashed.filter((p) => p.status !== 'active'),
    [nonTrashed],
  );

  const leakSummary = useMemo(() => {
    const audits = nonTrashed.map((p) => ({
      profile: p,
      audit: calculateLeakScore(p),
      risk: evaluateProfileRisk(p),
    }));
    const protectedList = audits.filter(
      (x) => x.audit.status === 'protected' && x.risk.status === 'clean',
    );
    const riskyList = audits.filter(
      (x) => x.audit.status !== 'protected' || x.risk.status !== 'clean',
    );
    const highRiskList = audits.filter((x) => x.risk.status === 'high');
    const avgScore = audits.length
      ? Math.round(audits.reduce((sum, x) => sum + x.audit.score, 0) / audits.length)
      : 100;
    return { audits, protectedList, riskyList, highRiskList, avgScore };
  }, [nonTrashed]);

  const browserBreakdown = useMemo(() => {
    const counts: Record<string, number> = {};
    for (const p of nonTrashed) {
      const key = p.fingerprint.browserName || 'Chromium';
      counts[key] = (counts[key] || 0) + 1;
    }
    return Object.entries(counts).sort((a, b) => b[1] - a[1]);
  }, [nonTrashed]);

  const osBreakdown = useMemo(() => {
    const counts: Record<string, number> = {};
    for (const p of nonTrashed) {
      const key = p.fingerprint.os || 'Windows 11';
      counts[key] = (counts[key] || 0) + 1;
    }
    return Object.entries(counts).sort((a, b) => b[1] - a[1]);
  }, [nonTrashed]);

  const groupBreakdown = useMemo(() => {
    return groups.map((g) => ({
      id: g.id,
      name: g.name,
      count: nonTrashed.filter((p) => p.groupId === g.id).length,
    }));
  }, [groups, nonTrashed]);

  const connectedProxies = proxies.filter((p) => p.status === 'connected').length;
  const failedProxies = proxies.filter((p) => p.status === 'failed').length;
  const blacklistedProxies = proxies.filter((p) => p.blacklisted || p.fraudLevel === 'high').length;

  const handleHardenAll = async () => {
    if (!onHardenRiskyProfiles || leakSummary.riskyList.length === 0) return;
    setHardening(true);
    try {
      await onHardenRiskyProfiles(leakSummary.riskyList.map((r) => r.profile.id));
    } finally {
      setHardening(false);
    }
  };

  return (
    <div className="space-y-6">
      {/* Unified 4-Column Architectural KPI Strip with 3D Depth & Red/Green Live Signals */}
      <div className="card-3d grid grid-cols-1 divide-y divide-slate-200 overflow-hidden rounded-xl border border-slate-200 bg-white sm:grid-cols-2 sm:divide-x sm:divide-y-0 xl:grid-cols-4 dark:divide-[#1E2433] dark:border-[#1E2433] dark:bg-[#10141F]">
        <div className="p-5">
          <div className="flex items-center justify-between text-xs font-medium text-slate-500 dark:text-slate-400">
            <span>Total Browser Profiles</span>
            <Layers className="h-4 w-4 text-blue-600 dark:text-blue-400" />
          </div>
          <div className="mt-3 font-display text-3xl font-bold tracking-tight text-slate-900 tabular-nums dark:text-white">
            {nonTrashed.length}
          </div>
          <div className="mt-2">
            <LiveSignalIndicator
              variant="green"
              label={`${leakSummary.protectedList.length} Protected`}
              compact
            />
          </div>
        </div>

        <div className="p-5">
          <div className="flex items-center justify-between text-xs font-medium text-slate-500 dark:text-slate-400">
            <span>Active Profiles</span>
            <Play className="h-4 w-4 text-emerald-600 dark:text-emerald-400" />
          </div>
          <div className="mt-3 font-display text-3xl font-bold tracking-tight text-emerald-600 tabular-nums dark:text-emerald-400">
            {activeProfiles.length}
          </div>
          <div className="mt-2">
            <LiveSignalIndicator
              variant={activeProfiles.length > 0 ? 'green' : 'red'}
              label={activeProfiles.length > 0 ? 'Live Sessions Running' : 'No Active Window'}
              compact
            />
          </div>
        </div>

        <div className="p-5">
          <div className="flex items-center justify-between text-xs font-medium text-slate-500 dark:text-slate-400">
            <span>Inactive / Leak Alerts</span>
            <Square className="h-4 w-4 text-red-500" />
          </div>
          <div className="mt-3 font-display text-3xl font-bold tracking-tight text-slate-900 tabular-nums dark:text-white">
            {inactiveProfiles.length}
          </div>
          <div className="mt-2">
            <LiveSignalIndicator
              variant={leakSummary.riskyList.length > 0 ? 'red' : 'green'}
              label={
                leakSummary.riskyList.length > 0
                  ? `${leakSummary.riskyList.length} Profiles Need Hardening`
                  : 'All Profiles Hardened'
              }
              compact
            />
          </div>
        </div>

        <div className="p-5">
          <div className="flex items-center justify-between text-xs font-medium text-slate-500 dark:text-slate-400">
            <span>Total Proxies</span>
            <Globe className="h-4 w-4 text-blue-600 dark:text-blue-400" />
          </div>
          <div className="mt-3 font-display text-3xl font-bold tracking-tight text-slate-900 tabular-nums dark:text-white">
            {proxies.length}
          </div>
          <div className="mt-2">
            <LiveSignalIndicator
              variant={failedProxies > 0 || blacklistedProxies > 0 ? 'red' : 'green'}
              label={
                blacklistedProxies > 0
                  ? `${blacklistedProxies} Flagged · ${connectedProxies} Online`
                  : `${connectedProxies} Online · ${failedProxies} Offline`
              }
              compact
            />
          </div>
        </div>
      </div>

      {/* 3D Live Anti-Leak & Protection Center */}
      <section className="card-3d overflow-hidden rounded-xl border border-slate-200 bg-white dark:border-[#1E2433] dark:bg-[#10141F]">
        <div className="grid grid-cols-1 lg:grid-cols-12">
          <div className="border-b border-slate-200 p-4 lg:col-span-5 lg:border-r lg:border-b-0 dark:border-[#1E2433]">
            <Suspense
              fallback={
                <div className="h-60 sm:h-64 w-full animate-pulse rounded-xl bg-slate-100 dark:bg-[#111520]" />
              }
            >
              <SecurityShield3D
                healthyCount={leakSummary.protectedList.length + activeProfiles.length + connectedProxies}
                alertCount={leakSummary.riskyList.length + failedProxies + blacklistedProxies}
                darkMode={darkMode}
                heightClass="h-60 sm:h-64"
              />
            </Suspense>
          </div>

          <div className="flex flex-col justify-between p-6 lg:col-span-7">
            <div className="flex flex-wrap items-start justify-between gap-4">
              <div>
                <div className="flex items-center gap-2">
                  <ShieldCheck className="h-4 w-4 text-emerald-600 dark:text-emerald-400" />
                  <h2 className="font-display text-base font-semibold text-slate-900 dark:text-white">
                    Live Anti-Leak Protection Audit
                  </h2>
                </div>
                <p className="mt-1 text-xs text-slate-500 dark:text-slate-400">
                  Real-time telemetry across proxy tunnels, WebRTC policy locks, GeoIP timezone alignment, and per-profile Canvas/Audio seeds.
                </p>
              </div>

              <div className="text-right">
                <div className="font-display text-3xl font-bold text-slate-900 tabular-nums dark:text-white">
                  {leakSummary.avgScore}%
                </div>
                <LiveSignalIndicator
                  variant={leakSummary.avgScore >= 85 ? 'green' : 'red'}
                  label={leakSummary.avgScore >= 85 ? 'Shield Hardened' : 'Leak Risks Detected'}
                  compact
                />
              </div>
            </div>

            <div className="my-5 grid grid-cols-1 gap-3 sm:grid-cols-3">
              <div className="rounded-lg border border-slate-200 bg-slate-50/70 p-3.5 dark:border-[#1E2433] dark:bg-[#0D1018]">
                <LiveSignalIndicator
                  variant="green"
                  label={`${leakSummary.protectedList.length} Protected`}
                  compact
                />
                <div className="mt-1 text-[11px] text-slate-500 dark:text-slate-400">
                  WebRTC + GeoIP + Seeds locked
                </div>
              </div>
              <div className="rounded-lg border border-slate-200 bg-slate-50/70 p-3.5 dark:border-[#1E2433] dark:bg-[#0D1018]">
                <LiveSignalIndicator
                  variant={
                    leakSummary.highRiskList.length > 0
                      ? 'red'
                      : leakSummary.riskyList.length > 0
                        ? 'amber'
                        : 'green'
                  }
                  label={`${leakSummary.riskyList.length} Risk Signals`}
                  compact
                />
                <div className="mt-1 text-[11px] text-slate-500 dark:text-slate-400">
                  UA, Proxy, IP blacklist, or WebRTC alerts
                </div>
              </div>
              <div className="rounded-lg border border-slate-200 bg-slate-50/70 p-3.5 dark:border-[#1E2433] dark:bg-[#0D1018]">
                <LiveSignalIndicator
                  variant={failedProxies > 0 || blacklistedProxies > 0 ? 'red' : 'green'}
                  label={`${connectedProxies}/${proxies.length} Clean Proxies`}
                  compact
                />
                <div className="mt-1 text-[11px] text-slate-500 dark:text-slate-400">
                  {blacklistedProxies > 0
                    ? `${blacklistedProxies} proxy IP flagged`
                    : 'Fail-closed gateway guard active'}
                </div>
              </div>
            </div>

            <div className="flex flex-wrap items-center justify-between gap-3 border-t border-slate-200 pt-4 dark:border-[#1E2433]">
              <span className="text-[11px] text-slate-500 dark:text-slate-400">
                1-click hardening locks WebRTC, Strict Leak Guard, Canvas/Audio noise, GeoIP locale, and Human Typing.
              </span>
              {onHardenRiskyProfiles && (
                <button
                  type="button"
                  disabled={hardening || leakSummary.riskyList.length === 0}
                  onClick={handleHardenAll}
                  className="btn-3d inline-flex h-9 items-center gap-1.5 rounded-lg bg-emerald-600 px-4 text-xs font-semibold text-white hover:bg-emerald-700 disabled:cursor-not-allowed disabled:opacity-50 whitespace-nowrap"
                >
                  <ShieldCheck className="h-3.5 w-3.5" />
                  {hardening
                    ? 'Hardening...'
                    : leakSummary.riskyList.length > 0
                      ? `Harden ${leakSummary.riskyList.length} Risk Profile${leakSummary.riskyList.length > 1 ? 's' : ''}`
                      : 'All Profiles Locked'}
                </button>
              )}
            </div>
          </div>
        </div>
      </section>

      {/* Main Split: Usage Statistics + Quick Launch & Recent Activity */}
      <div className="grid grid-cols-1 gap-6 lg:grid-cols-12">
        {/* Left Column */}
        <div className="space-y-6 lg:col-span-7">
          <section className="card-3d rounded-xl border border-slate-200 bg-white p-6 dark:border-[#1E2433] dark:bg-[#10141F]">
            <div className="mb-6 flex flex-wrap items-center justify-between gap-3">
              <div>
                <h2 className="font-display text-base font-semibold text-slate-900 dark:text-white">
                  Profile Usage Statistics
                </h2>
                <p className="mt-0.5 text-xs text-slate-500 dark:text-slate-400">
                  Distribution across browser engines, operating systems, and groups
                </p>
              </div>
              <div className="flex items-center gap-2">
                <button
                  type="button"
                  onClick={onNavigateProfiles}
                  className="btn-3d inline-flex h-8 items-center gap-1 rounded-lg border border-slate-200 bg-white px-3 text-xs font-medium text-slate-700 hover:bg-slate-50 whitespace-nowrap dark:border-[#242B3D] dark:bg-[#151A28] dark:text-slate-200 dark:hover:bg-[#1C2233]"
                >
                  All Profiles
                  <ArrowUpRight className="h-3.5 w-3.5" />
                </button>
                <button
                  type="button"
                  onClick={onCreateNewProfile}
                  className="btn-3d inline-flex h-8 items-center gap-1 rounded-lg bg-blue-600 px-3 text-xs font-medium text-white hover:bg-blue-700 whitespace-nowrap"
                >
                  <Plus className="h-3.5 w-3.5" />
                  New Profile
                </button>
              </div>
            </div>

            <div className="grid grid-cols-1 gap-6 md:grid-cols-2">
              {/* Browser Engines */}
              <div className="space-y-3">
                <h3 className="text-xs font-semibold text-slate-700 dark:text-slate-300">
                  Browser Engines
                </h3>
                {browserBreakdown.length === 0 ? (
                  <p className="text-xs text-slate-500">No profiles created yet.</p>
                ) : (
                  browserBreakdown.map(([name, count]) => {
                    const pct = nonTrashed.length ? Math.round((count / nonTrashed.length) * 100) : 0;
                    return (
                      <div key={name} className="space-y-1.5">
                        <div className="flex justify-between text-xs tabular-nums">
                          <span className="font-medium text-slate-800 dark:text-slate-200">
                            {name}
                          </span>
                          <span className="font-mono text-slate-500 dark:text-slate-400">
                            {count} · {pct}%
                          </span>
                        </div>
                        <div className="h-1.5 overflow-hidden rounded-full bg-slate-100 dark:bg-[#1A2030]">
                          <div
                            className="h-full rounded-full bg-blue-600 dark:bg-blue-500"
                            style={{ width: `${pct}%` }}
                          />
                        </div>
                      </div>
                    );
                  })
                )}
              </div>

              {/* Operating Systems */}
              <div className="space-y-3">
                <h3 className="text-xs font-semibold text-slate-700 dark:text-slate-300">
                  Operating Systems
                </h3>
                {osBreakdown.length === 0 ? (
                  <p className="text-xs text-slate-500">No profiles created yet.</p>
                ) : (
                  osBreakdown.map(([name, count]) => {
                    const pct = nonTrashed.length ? Math.round((count / nonTrashed.length) * 100) : 0;
                    return (
                      <div key={name} className="space-y-1.5">
                        <div className="flex justify-between text-xs tabular-nums">
                          <span className="font-medium text-slate-800 dark:text-slate-200">
                            {name}
                          </span>
                          <span className="font-mono text-slate-500 dark:text-slate-400">
                            {count} · {pct}%
                          </span>
                        </div>
                        <div className="h-1.5 overflow-hidden rounded-full bg-slate-100 dark:bg-[#1A2030]">
                          <div
                            className="h-full rounded-full bg-emerald-600 dark:bg-emerald-500"
                            style={{ width: `${pct}%` }}
                          />
                        </div>
                      </div>
                    );
                  })
                )}
              </div>
            </div>

            {/* Groups Summary Strip */}
            <div className="mt-6 border-t border-slate-200 pt-5 dark:border-[#1E2433]">
              <h3 className="mb-3 text-xs font-semibold text-slate-700 dark:text-slate-300">
                Profiles by Group
              </h3>
              <div className="grid grid-cols-1 divide-y divide-slate-200 overflow-hidden rounded-lg border border-slate-200 sm:grid-cols-3 sm:divide-x sm:divide-y-0 dark:divide-[#1E2433] dark:border-[#1E2433]">
                {groupBreakdown.map((g) => (
                  <div
                    key={g.id}
                    className="flex items-center justify-between px-3.5 py-2.5 text-xs dark:bg-[#0D1019]"
                  >
                    <span className="truncate font-medium text-slate-700 dark:text-slate-300">
                      {g.name}
                    </span>
                    <span className="ml-2 font-mono font-semibold text-blue-600 tabular-nums dark:text-blue-400">
                      {g.count}
                    </span>
                  </div>
                ))}
              </div>
            </div>
          </section>

          {/* Quick Launch Profiles */}
          <section className="card-3d overflow-hidden rounded-xl border border-slate-200 bg-white dark:border-[#1E2433] dark:bg-[#10141F]">
            <div className="flex items-center justify-between border-b border-slate-200 px-6 py-4 dark:border-[#1E2433]">
              <h3 className="font-display text-sm font-semibold text-slate-900 dark:text-white">
                Quick Launch Profiles
              </h3>
              <span className="text-xs text-slate-500 tabular-nums dark:text-slate-400">
                {Math.min(nonTrashed.length, 4)} of {nonTrashed.length}
              </span>
            </div>
            {nonTrashed.length === 0 ? (
              <p className="px-6 py-8 text-center text-xs text-slate-500">
                Create a profile to launch it here.
              </p>
            ) : (
              <div className="divide-y divide-slate-200 dark:divide-[#1E2433]">
                {nonTrashed.slice(0, 4).map((p) => {
                  const risk = evaluateProfileRisk(p);
                  return (
                    <div
                      key={p.id}
                      className="flex items-center justify-between gap-4 px-6 py-3.5 text-xs transition-colors hover:bg-slate-50 dark:hover:bg-[#151A28]"
                    >
                      <div className="min-w-0">
                        <div className="flex flex-wrap items-center gap-2.5">
                          <span className="truncate font-semibold text-slate-900 dark:text-slate-100">
                            {p.name}
                          </span>
                          <LiveSignalIndicator
                            variant={p.status === 'active' ? 'green' : 'red'}
                            label={p.status === 'active' ? 'Live' : 'Stopped'}
                            compact
                          />
                          <LiveSignalIndicator
                            variant={
                              risk.status === 'high'
                                ? 'red'
                                : risk.status === 'medium'
                                  ? 'amber'
                                  : 'green'
                            }
                            label={
                              risk.status === 'clean'
                                ? 'Clean Signal'
                                : `Risk ${risk.riskScore}/100`
                            }
                            compact
                          />
                        </div>
                        <div className="mt-1 truncate text-[11px] text-slate-500 dark:text-slate-400">
                          {p.fingerprint.browserName} · {p.fingerprint.os} ·{' '}
                          {p.proxy.city || p.proxy.countryCode || 'Direct'} ·{' '}
                          <span className="font-mono">{p.cookieStorage.partitionKey}</span>
                        </div>
                      </div>
                      <button
                        type="button"
                        onClick={() => onOpenProfile(p.id)}
                        className={`btn-3d inline-flex h-8 items-center gap-1.5 rounded-lg px-3 text-xs font-medium whitespace-nowrap shrink-0 ${
                          p.status === 'active'
                            ? 'border border-emerald-300 bg-emerald-50 text-emerald-700 hover:bg-emerald-100 dark:border-emerald-800/70 dark:bg-emerald-950/50 dark:text-emerald-300'
                            : 'bg-blue-600 text-white hover:bg-blue-700'
                        }`}
                      >
                        <Play className="h-3 w-3" />
                        {p.status === 'active' ? 'Focus' : 'Start'}
                      </button>
                    </div>
                  );
                })}
              </div>
            )}
          </section>
        </div>

        {/* Right Column: Recent Activity */}
        <section className="card-3d flex flex-col overflow-hidden rounded-xl border border-slate-200 bg-white lg:col-span-5 dark:border-[#1E2433] dark:bg-[#10141F]">
          <div className="flex items-center justify-between border-b border-slate-200 px-6 py-4 dark:border-[#1E2433]">
            <div className="flex items-center gap-2">
              <Activity className="h-4 w-4 text-blue-600 dark:text-blue-400" />
              <h2 className="font-display text-sm font-semibold text-slate-900 dark:text-white">
                Recent Activity
              </h2>
            </div>
            <span className="font-mono text-[11px] text-slate-500 tabular-nums dark:text-slate-400">
              {activityLogs.length} events
            </span>
          </div>

          <div className="max-h-[520px] flex-1 divide-y divide-slate-200 overflow-y-auto dark:divide-[#1E2433]">
            {activityLogs.length === 0 ? (
              <p className="px-6 py-12 text-center text-xs text-slate-500">
                No activity recorded yet.
              </p>
            ) : (
              activityLogs.map((log) => (
                <div key={log.id} className="px-6 py-3.5 text-xs">
                  <div className="flex items-center justify-between gap-2">
                    <span className="font-semibold text-slate-900 dark:text-slate-100">
                      {log.targetName || log.action}
                    </span>
                    <span className="font-mono text-[11px] text-slate-500 tabular-nums dark:text-slate-400">
                      {new Date(log.createdAt).toLocaleTimeString([], {
                        hour: '2-digit',
                        minute: '2-digit',
                      })}
                    </span>
                  </div>
                  <div className="mt-1 text-[11px] text-slate-500 dark:text-slate-400">
                    {log.action} · {log.detail}
                  </div>
                </div>
              ))
            )}
          </div>
        </section>
      </div>
    </div>
  );
}
