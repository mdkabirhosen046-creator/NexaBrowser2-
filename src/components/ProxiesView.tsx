import React, { useState } from 'react';
import { Globe, Plus, RefreshCw, ShieldAlert, Trash2 } from 'lucide-react';
import type { IpFraudCheckResult, ProxyCheckResult, SavedProxy } from '../types/profile';
import { parseProxyString } from '../lib/fingerprint';
import LiveSignalIndicator from './LiveSignalIndicator';
import ProxyPoolHeatmap from './ProxyPoolHeatmap';

interface ProxiesViewProps {
  proxies: SavedProxy[];
  authFetch: (url: string, init?: RequestInit) => Promise<Response>;
  onAddProxy: (proxy: Omit<SavedProxy, 'id'>) => Promise<void>;
  onDeleteProxy: (id: string) => Promise<void>;
  onCreateProfileWithProxy: (proxy: SavedProxy) => void;
  onRefreshState?: () => Promise<void>;
}

export default function ProxiesView({
  proxies,
  authFetch,
  onAddProxy,
  onDeleteProxy,
  onCreateProfileWithProxy,
  onRefreshState,
}: ProxiesViewProps) {
  const [label, setLabel] = useState('');
  const [mode, setMode] = useState<'http' | 'https' | 'socks5'>('http');
  const [rawInput, setRawInput] = useState('');
  const [host, setHost] = useState('');
  const [port, setPort] = useState('');
  const [username, setUsername] = useState('');
  const [password, setPassword] = useState('');
  const [testing, setTesting] = useState(false);
  const [scanningProxyId, setScanningProxyId] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [lastCheck, setLastCheck] = useState<ProxyCheckResult | null>(null);
  const [lastFraud, setLastFraud] = useState<IpFraudCheckResult | null>(null);

  const handleQuickInput = (val: string) => {
    setRawInput(val);
    const parsed = parseProxyString(val);
    if (!parsed) return;
    if (parsed.mode) setMode(parsed.mode);
    setHost(parsed.host);
    setPort(parsed.port ? String(parsed.port) : '');
    setUsername(parsed.username);
    setPassword(parsed.password);
  };

  const handleVerifyAndAdd = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!host.trim() || !port.trim()) {
      setError('Proxy host and port are required.');
      return;
    }
    setTesting(true);
    setError(null);
    try {
      const [checkRes, fraudRes] = await Promise.all([
        authFetch('/api/proxy/check', {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({
            mode,
            host: host.trim(),
            port: Number(port),
            username: username.trim(),
            password,
          }),
        }),
        authFetch('/api/proxy/fraud-check', {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({
            host: host.trim(),
          }),
        }),
      ]);

      const data = await checkRes.json();
      if (!checkRes.ok) {
        setError(data.error || 'Proxy check failed.');
        setTesting(false);
        return;
      }
      const check = data as ProxyCheckResult;
      setLastCheck(check);

      let fraud: IpFraudCheckResult | null = null;
      if (fraudRes.ok) {
        fraud = (await fraudRes.json()) as IpFraudCheckResult;
        setLastFraud(fraud);
      } else {
        setLastFraud(null);
      }

      await onAddProxy({
        label: label.trim() || `${check.city || check.countryCode} · ${host.trim()}:${port.trim()}`,
        mode,
        host: host.trim(),
        port: Number(port),
        username: username.trim(),
        password,
        resolvedIp: check.resolvedIp,
        country: check.country,
        countryCode: check.countryCode,
        city: check.city,
        timezone: check.timezone,
        isp: check.isp,
        status: check.reachable || check.resolvedIp ? 'connected' : 'failed',
        latencyMs: check.latencyMs,
        lastCheckedAt: new Date().toISOString(),
        fraudScore: fraud ? fraud.riskScore : null,
        fraudLevel: fraud ? fraud.riskLevel : null,
        blacklisted: fraud ? fraud.blacklisted : false,
        isDatacenterOrHosting: fraud ? fraud.isDatacenterOrHosting : false,
        fraudSignals: fraud ? fraud.signals.map((s) => `${s.label}: ${s.detail}`) : [],
        lastFraudCheckAt: fraud ? fraud.checkedAt : null,
      });

      setLabel('');
      setRawInput('');
      setHost('');
      setPort('');
      setUsername('');
      setPassword('');
    } catch {
      setError('Failed to verify proxy.');
    } finally {
      setTesting(false);
    }
  };

  const handleScanExistingProxy = async (prx: SavedProxy) => {
    setScanningProxyId(prx.id);
    setError(null);
    try {
      const res = await authFetch('/api/proxy/fraud-check', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          host: prx.host || prx.resolvedIp,
          proxyId: prx.id,
        }),
      });
      const data = await res.json();
      if (!res.ok) {
        setError(data.error || 'Failed to check IP fraud score.');
        return;
      }
      setLastFraud(data as IpFraudCheckResult);
      if (onRefreshState) {
        await onRefreshState();
      }
    } catch {
      setError('Failed to run IP blacklist scan.');
    } finally {
      setScanningProxyId(null);
    }
  };

  return (
    <div className="space-y-6">
      <form
        onSubmit={handleVerifyAndAdd}
        className="card-3d space-y-4 rounded-xl border border-slate-200 bg-white p-6 dark:border-[#1E2433] dark:bg-[#10141F]"
      >
        <div>
          <h3 className="font-display text-sm font-semibold text-slate-900 dark:text-white">
            Test, Blacklist Scan & Save Proxy
          </h3>
          <p className="mt-0.5 text-xs text-slate-500 dark:text-slate-400">
            Tests real TCP/tunnel reachability, GeoIP location, DNSBL blacklist status, reverse DNS PTR, and hosting risk score. Passwords remain server-side encrypted.
          </p>
        </div>

        {error && (
          <div className="rounded-lg border border-red-200 bg-red-50 px-3 py-2 text-xs text-red-700 dark:border-red-900/50 dark:bg-red-950/40 dark:text-red-300">
            {error}
          </div>
        )}

        <div className="grid grid-cols-1 gap-3 md:grid-cols-12">
          <div className="md:col-span-4">
            <label className="mb-1 block text-xs font-medium text-slate-700 dark:text-slate-300">
              Quick Paste (ip:port:user:pass)
            </label>
            <input
              type="text"
              value={rawInput}
              onChange={(e) => handleQuickInput(e.target.value)}
              placeholder="104.28.14.92:8080:user:pass"
              className="h-9 w-full rounded-lg border border-slate-300 bg-white px-3 font-mono text-xs text-slate-900 focus:border-blue-600 focus:outline-none dark:border-[#242B3D] dark:bg-[#090B10] dark:text-slate-100"
            />
          </div>
          <div className="md:col-span-2">
            <label className="mb-1 block text-xs font-medium text-slate-700 dark:text-slate-300">
              Protocol
            </label>
            <select
              value={mode}
              onChange={(e) => setMode(e.target.value as 'http' | 'https' | 'socks5')}
              className="h-9 w-full rounded-lg border border-slate-300 bg-white px-3 text-xs text-slate-900 focus:border-blue-600 focus:outline-none dark:border-[#242B3D] dark:bg-[#090B10] dark:text-slate-100"
            >
              <option value="http">HTTP</option>
              <option value="https">HTTPS</option>
              <option value="socks5">SOCKS5</option>
            </select>
          </div>
          <div className="md:col-span-3">
            <label className="mb-1 block text-xs font-medium text-slate-700 dark:text-slate-300">
              Host / IP *
            </label>
            <input
              type="text"
              value={host}
              onChange={(e) => setHost(e.target.value)}
              placeholder="8.8.8.8"
              className="h-9 w-full rounded-lg border border-slate-300 bg-white px-3 font-mono text-xs text-slate-900 focus:border-blue-600 focus:outline-none dark:border-[#242B3D] dark:bg-[#090B10] dark:text-slate-100"
            />
          </div>
          <div className="md:col-span-1">
            <label className="mb-1 block text-xs font-medium text-slate-700 dark:text-slate-300">
              Port *
            </label>
            <input
              type="number"
              value={port}
              onChange={(e) => setPort(e.target.value)}
              placeholder="8080"
              className="h-9 w-full rounded-lg border border-slate-300 bg-white px-3 font-mono text-xs text-slate-900 tabular-nums focus:border-blue-600 focus:outline-none dark:border-[#242B3D] dark:bg-[#090B10] dark:text-slate-100"
            />
          </div>
          <div className="md:col-span-2">
            <label className="mb-1 block text-xs font-medium text-slate-700 dark:text-slate-300">
              Label
            </label>
            <input
              type="text"
              value={label}
              onChange={(e) => setLabel(e.target.value)}
              placeholder="US Gateway"
              className="h-9 w-full rounded-lg border border-slate-300 bg-white px-3 text-xs text-slate-900 focus:border-blue-600 focus:outline-none dark:border-[#242B3D] dark:bg-[#090B10] dark:text-slate-100"
            />
          </div>
        </div>

        <div className="flex flex-wrap items-center justify-between gap-3">
          <div className="flex flex-wrap items-center gap-3">
            <input
              type="text"
              value={username}
              onChange={(e) => setUsername(e.target.value)}
              placeholder="Username (optional)"
              className="h-9 rounded-lg border border-slate-300 bg-white px-3 font-mono text-xs text-slate-900 focus:border-blue-600 focus:outline-none dark:border-[#242B3D] dark:bg-[#090B10] dark:text-slate-100"
            />
            <input
              type="password"
              value={password}
              onChange={(e) => setPassword(e.target.value)}
              placeholder="Password (hidden)"
              className="h-9 rounded-lg border border-slate-300 bg-white px-3 font-mono text-xs text-slate-900 focus:border-blue-600 focus:outline-none dark:border-[#242B3D] dark:bg-[#090B10] dark:text-slate-100"
            />
          </div>

          <button
            type="submit"
            disabled={testing}
            className="btn-3d inline-flex h-9 items-center gap-1.5 rounded-lg bg-blue-600 px-4 text-xs font-semibold text-white hover:bg-blue-700 disabled:opacity-50 whitespace-nowrap shrink-0"
          >
            {testing ? <RefreshCw className="h-3.5 w-3.5 animate-spin" /> : <Plus className="h-3.5 w-3.5" />}
            {testing ? 'Scanning IP & Saving...' : 'Test, Blacklist Check & Save'}
          </button>
        </div>

        {lastCheck && (
          <div className="rounded-lg border border-emerald-200 bg-emerald-50 px-3.5 py-2 text-xs text-emerald-900 dark:border-emerald-900/50 dark:bg-emerald-950/40 dark:text-emerald-200">
            {lastCheck.checkNote}
          </div>
        )}

        {lastFraud && (
          <div
            className={`space-y-2 rounded-lg border p-3.5 text-xs ${
              lastFraud.blacklisted || lastFraud.riskLevel === 'high'
                ? 'border-red-200 bg-red-50/70 text-red-950 dark:border-red-900/50 dark:bg-red-950/35 dark:text-red-200'
                : lastFraud.riskLevel === 'medium'
                  ? 'border-amber-200 bg-amber-50/70 text-amber-950 dark:border-amber-900/50 dark:bg-amber-950/35 dark:text-amber-200'
                  : 'border-emerald-200 bg-emerald-50/70 text-emerald-950 dark:border-emerald-900/50 dark:bg-emerald-950/35 dark:text-emerald-200'
            }`}
          >
            <div className="flex flex-wrap items-center justify-between gap-2">
              <div className="flex items-center gap-2.5 font-semibold">
                <LiveSignalIndicator
                  variant={
                    lastFraud.blacklisted || lastFraud.riskLevel === 'high'
                      ? 'red'
                      : lastFraud.riskLevel === 'medium'
                        ? 'amber'
                        : 'green'
                  }
                  label={`IP Fraud Score: ${lastFraud.riskScore}/100 (${lastFraud.blacklisted ? 'BLACKLISTED' : lastFraud.riskLevel.toUpperCase()})`}
                  compact
                />
                <span className="font-mono text-[11px] opacity-80">{lastFraud.ip}</span>
              </div>
              <span className="font-mono text-[11px] opacity-75">
                {lastFraud.isp || 'ISP unknown'} {lastFraud.reverseDns ? `· PTR: ${lastFraud.reverseDns}` : ''}
              </span>
            </div>
            <div className="grid grid-cols-1 gap-1.5 sm:grid-cols-2">
              {lastFraud.signals.map((sig, i) => (
                <div key={i} className="text-[11px] opacity-90">
                  <span className="font-semibold">{sig.label}:</span> {sig.detail}
                </div>
              ))}
            </div>
          </div>
        )}
      </form>

      <ProxyPoolHeatmap
        proxies={proxies}
        onSelectProxy={onCreateProfileWithProxy}
        onScanProxy={handleScanExistingProxy}
        scanningProxyId={scanningProxyId}
      />

      <div className="card-3d overflow-hidden rounded-xl border border-slate-200 bg-white dark:border-[#1E2433] dark:bg-[#10141F]">
        <div className="border-b border-slate-200 px-6 py-4 dark:border-[#1E2433]">
          <h3 className="font-display text-sm font-semibold text-slate-900 dark:text-white">
            Saved Proxy Pool
          </h3>
        </div>
        <div className="overflow-x-auto">
          <table className="w-full border-collapse text-left text-xs">
            <thead>
              <tr className="border-b border-slate-200 bg-slate-50 text-slate-600 dark:border-[#1E2433] dark:bg-[#0D1018] dark:text-slate-400">
                <th className="px-5 py-3.5 font-semibold">Label</th>
                <th className="px-3 py-3.5 font-semibold">Protocol & Endpoint</th>
                <th className="px-3 py-3.5 font-semibold">Auth</th>
                <th className="px-3 py-3.5 font-semibold">Location & ISP</th>
                <th className="px-3 py-3.5 font-semibold">IP Fraud & Blacklist</th>
                <th className="px-3 py-3.5 font-semibold">Status</th>
                <th className="px-5 py-3.5 text-right font-semibold">Actions</th>
              </tr>
            </thead>
            <tbody className="divide-y divide-slate-200 dark:divide-[#1E2433]">
              {proxies.length === 0 && (
                <tr>
                  <td colSpan={7} className="px-6 py-10 text-center text-slate-500 dark:text-slate-400">
                    No saved proxies yet.
                  </td>
                </tr>
              )}
              {proxies.map((prx) => {
                const hasFraudScore = typeof prx.fraudScore === 'number';
                const riskVariant: 'green' | 'amber' | 'red' =
                  prx.blacklisted || prx.fraudLevel === 'high'
                    ? 'red'
                    : prx.fraudLevel === 'medium' || prx.isDatacenterOrHosting
                      ? 'amber'
                      : hasFraudScore
                        ? 'green'
                        : 'amber';
                const riskLabel = prx.blacklisted
                  ? `Blacklisted (${prx.fraudScore ?? 85}/100)`
                  : hasFraudScore
                    ? `Score ${prx.fraudScore}/100 (${(prx.fraudLevel || 'low').toUpperCase()})`
                    : 'Not Scanned';

                return (
                  <tr key={prx.id} className="transition-colors hover:bg-slate-50 dark:hover:bg-[#151A28]">
                    <td className="px-5 py-3.5 font-semibold text-slate-900 dark:text-slate-100">
                      {prx.label}
                    </td>
                    <td className="px-3 py-3.5 font-mono text-slate-700 tabular-nums dark:text-slate-300">
                      {prx.mode.toUpperCase()} · {prx.host}:{prx.port}
                    </td>
                    <td className="px-3 py-3.5 font-mono text-slate-600 dark:text-slate-400">
                      {prx.username || 'None'} {prx.hasPassword ? '· ••••••' : ''}
                    </td>
                    <td className="px-3 py-3.5">
                      <div className="font-medium text-slate-900 dark:text-slate-100">
                        {prx.city ? `${prx.city}, ` : ''}
                        {prx.country} ({prx.countryCode})
                      </div>
                      <div className="text-[11px] text-slate-500 dark:text-slate-400">
                        {prx.isp || prx.timezone}
                      </div>
                    </td>
                    <td
                      className="px-3 py-3.5"
                      title={prx.fraudSignals?.join('\n') || 'Click Blacklist Check to inspect DNSBL & hosting risk'}
                    >
                      <LiveSignalIndicator variant={riskVariant} label={riskLabel} compact />
                      {prx.isDatacenterOrHosting && !prx.blacklisted && (
                        <div className="mt-0.5 text-[10px] text-amber-600 dark:text-amber-400">
                          Datacenter / Hosting IP
                        </div>
                      )}
                    </td>
                    <td className="px-3 py-3.5 tabular-nums">
                      <LiveSignalIndicator
                        variant={prx.status === 'connected' ? 'green' : 'red'}
                        label={
                          prx.status === 'connected'
                            ? `Online${prx.latencyMs ? ` (${prx.latencyMs}ms)` : ''}`
                            : prx.status === 'failed'
                              ? 'Failed'
                              : 'Unchecked'
                        }
                      />
                    </td>
                    <td className="px-5 py-3.5 text-right">
                      <div className="inline-flex items-center gap-2">
                        <button
                          type="button"
                          disabled={scanningProxyId === prx.id}
                          onClick={() => handleScanExistingProxy(prx)}
                          className="inline-flex h-8 items-center gap-1 rounded-md border border-slate-200 bg-white px-2.5 text-xs font-medium text-slate-700 hover:border-blue-400 hover:text-blue-600 disabled:opacity-50 dark:border-[#242B3D] dark:bg-[#151A28] dark:text-slate-200 whitespace-nowrap"
                          title="Run DNSBL blacklist & fraud score check"
                        >
                          {scanningProxyId === prx.id ? (
                            <RefreshCw className="h-3.5 w-3.5 animate-spin" />
                          ) : (
                            <ShieldAlert className="h-3.5 w-3.5" />
                          )}
                          Blacklist Check
                        </button>
                        <button
                          type="button"
                          onClick={() => onCreateProfileWithProxy(prx)}
                          className="btn-3d inline-flex h-8 items-center gap-1.5 rounded-md border border-blue-200 bg-blue-50 px-3 text-xs font-medium text-blue-700 hover:bg-blue-100 dark:border-blue-900/50 dark:bg-blue-950/40 dark:text-blue-300 whitespace-nowrap"
                        >
                          <Globe className="h-3.5 w-3.5" />
                          Assign
                        </button>
                        <button
                          type="button"
                          onClick={() => onDeleteProxy(prx.id)}
                          className="flex h-8 w-8 items-center justify-center rounded-md border border-slate-200 text-slate-500 hover:border-red-200 hover:bg-red-50 hover:text-red-700 dark:border-[#242B3D] dark:text-slate-400 dark:hover:border-red-900/50 dark:hover:bg-red-950/40 dark:hover:text-red-400"
                          title="Delete proxy"
                        >
                          <Trash2 className="h-3.5 w-3.5" />
                        </button>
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
