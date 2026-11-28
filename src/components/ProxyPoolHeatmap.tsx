import React, { useMemo, useState } from 'react';
import {
  CartesianGrid,
  Cell,
  ReferenceArea,
  ReferenceLine,
  ResponsiveContainer,
  Scatter,
  ScatterChart,
  Tooltip,
  XAxis,
  YAxis,
  ZAxis,
} from 'recharts';
import { Globe, RefreshCw, ShieldCheck } from 'lucide-react';
import type { SavedProxy } from '../types/profile';

interface ProxyPoolHeatmapProps {
  proxies: SavedProxy[];
  onSelectProxy: (proxy: SavedProxy) => void;
  onScanProxy?: (proxy: SavedProxy) => Promise<void>;
  scanningProxyId?: string | null;
}

type NodeTier = 'optimal' | 'cleanSlow' | 'caution' | 'highRisk';
type HeatmapFilter = 'all' | 'lowRisk' | 'fast';

interface HeatmapNodeDatum {
  id: string;
  label: string;
  endpoint: string;
  country: string;
  countryCode: string;
  city: string;
  isp: string;
  latencyMs: number;
  hasMeasuredLatency: boolean;
  fraudScore: number;
  hasMeasuredFraud: boolean;
  blacklisted: boolean;
  isDatacenter: boolean;
  status: SavedProxy['status'];
  tier: NodeTier;
  tierLabel: string;
  bubbleWeight: number;
  proxy: SavedProxy;
}

interface RegionSummary {
  countryCode: string;
  country: string;
  totalNodes: number;
  cleanNodes: number;
  avgLatencyMs: number | null;
  avgFraudScore: number | null;
  bestProxy: SavedProxy | null;
  stabilityRank: number;
  tier: NodeTier;
}

const TIER_COLORS: Record<NodeTier, string> = {
  optimal: '#10B981',
  cleanSlow: '#2563EB',
  caution: '#D97706',
  highRisk: '#DC2626',
};

const TIER_LABELS: Record<NodeTier, string> = {
  optimal: 'Low Risk · Fast',
  cleanSlow: 'Low Risk · Moderate Latency',
  caution: 'Caution / Unscanned',
  highRisk: 'High Risk / Offline',
};

function classifyProxyNode(proxy: SavedProxy): NodeTier {
  const latency = typeof proxy.latencyMs === 'number' ? proxy.latencyMs : null;
  const fraud = typeof proxy.fraudScore === 'number' ? proxy.fraudScore : null;
  if (proxy.blacklisted || proxy.status === 'failed' || (fraud !== null && fraud >= 55)) {
    return 'highRisk';
  }
  if (
    fraud === null ||
    latency === null ||
    proxy.isDatacenterOrHosting ||
    proxy.fraudLevel === 'medium' ||
    fraud >= 25
  ) {
    return 'caution';
  }
  if (latency <= 180) {
    return 'optimal';
  }
  return 'cleanSlow';
}

function getHeatCellClasses(tier: NodeTier): string {
  switch (tier) {
    case 'optimal':
      return 'border-emerald-200 bg-emerald-50/75 text-emerald-950 dark:border-emerald-900/60 dark:bg-emerald-950/35 dark:text-emerald-100';
    case 'cleanSlow':
      return 'border-blue-200 bg-blue-50/75 text-blue-950 dark:border-blue-900/60 dark:bg-blue-950/35 dark:text-blue-100';
    case 'caution':
      return 'border-amber-200 bg-amber-50/75 text-amber-950 dark:border-amber-900/60 dark:bg-amber-950/35 dark:text-amber-100';
    case 'highRisk':
      return 'border-red-200 bg-red-50/75 text-red-950 dark:border-red-900/60 dark:bg-red-950/35 dark:text-red-100';
  }
}

interface CustomTooltipProps {
  active?: boolean;
  payload?: Array<{ payload?: HeatmapNodeDatum }>;
}

function HeatmapTooltip({ active, payload }: CustomTooltipProps) {
  if (!active || !payload || payload.length === 0 || !payload[0]?.payload) {
    return null;
  }
  const node = payload[0].payload;
  return (
    <div className="min-w-[220px] rounded-lg border border-slate-200 bg-white/95 p-3 text-xs shadow-lg backdrop-blur-xs dark:border-[#242B3D] dark:bg-[#0D1018]/95">
      <div className="font-semibold text-slate-900 dark:text-white">{node.label}</div>
      <div className="mt-0.5 font-mono text-[11px] text-slate-500 dark:text-slate-400">
        {node.endpoint}
      </div>
      <div className="mt-2 space-y-1 border-t border-slate-100 pt-2 tabular-nums dark:border-[#1E2433]">
        <div className="flex items-center justify-between gap-4">
          <span className="text-slate-500 dark:text-slate-400">Region</span>
          <span className="font-medium text-slate-800 dark:text-slate-200">
            {node.city ? `${node.city}, ` : ''}
            {node.countryCode}
          </span>
        </div>
        <div className="flex items-center justify-between gap-4">
          <span className="text-slate-500 dark:text-slate-400">Latency</span>
          <span className="font-mono font-semibold text-slate-900 dark:text-white">
            {node.hasMeasuredLatency ? `${node.latencyMs} ms` : 'Unmeasured'}
          </span>
        </div>
        <div className="flex items-center justify-between gap-4">
          <span className="text-slate-500 dark:text-slate-400">Fraud Score</span>
          <span
            className="font-mono font-semibold"
            style={{ color: TIER_COLORS[node.tier] }}
          >
            {node.hasMeasuredFraud
              ? `${node.fraudScore}/100${node.blacklisted ? ' (Blacklisted)' : ''}`
              : 'Not scanned'}
          </span>
        </div>
        <div className="flex items-center justify-between gap-4">
          <span className="text-slate-500 dark:text-slate-400">Classification</span>
          <span className="font-medium" style={{ color: TIER_COLORS[node.tier] }}>
            {node.tierLabel}
          </span>
        </div>
        {node.isp && (
          <div className="truncate pt-1 text-[10px] text-slate-500 dark:text-slate-400">
            {node.isp}
          </div>
        )}
      </div>
    </div>
  );
}

export default function ProxyPoolHeatmap({
  proxies,
  onSelectProxy,
  onScanProxy,
  scanningProxyId,
}: ProxyPoolHeatmapProps) {
  const [filterMode, setFilterMode] = useState<HeatmapFilter>('all');
  const [selectedRegion, setSelectedRegion] = useState<string>('ALL');
  const [focusedProxyId, setFocusedProxyId] = useState<string | null>(null);
  const [batchScanning, setBatchScanning] = useState(false);

  const allNodes = useMemo<HeatmapNodeDatum[]>(() => {
    return proxies.map((proxy) => {
      const hasMeasuredLatency = typeof proxy.latencyMs === 'number' && proxy.latencyMs >= 0;
      const hasMeasuredFraud = typeof proxy.fraudScore === 'number';
      const tier = classifyProxyNode(proxy);
      const latencyMs = hasMeasuredLatency
        ? Number(proxy.latencyMs)
        : proxy.status === 'failed'
          ? 480
          : 240;
      const fraudScore = hasMeasuredFraud
        ? Math.min(100, Math.max(0, Number(proxy.fraudScore)))
        : proxy.blacklisted
          ? 85
          : proxy.isDatacenterOrHosting
            ? 38
            : 30;

      return {
        id: proxy.id,
        label: proxy.label,
        endpoint: `${proxy.mode.toUpperCase()} · ${proxy.host}:${proxy.port}`,
        country: proxy.country || 'Unknown',
        countryCode: (proxy.countryCode || 'XX').toUpperCase(),
        city: proxy.city || '',
        isp: proxy.isp || '',
        latencyMs,
        hasMeasuredLatency,
        fraudScore,
        hasMeasuredFraud,
        blacklisted: Boolean(proxy.blacklisted),
        isDatacenter: Boolean(proxy.isDatacenterOrHosting),
        status: proxy.status,
        tier,
        tierLabel: TIER_LABELS[tier],
        bubbleWeight: tier === 'optimal' ? 170 : tier === 'highRisk' ? 160 : 120,
        proxy,
      };
    });
  }, [proxies]);

  const regionSummaries = useMemo<RegionSummary[]>(() => {
    const grouped = new Map<string, HeatmapNodeDatum[]>();
    for (const node of allNodes) {
      const key = node.countryCode || 'XX';
      const arr = grouped.get(key) || [];
      arr.push(node);
      grouped.set(key, arr);
    }

    const out: RegionSummary[] = [];
    for (const [countryCode, items] of grouped.entries()) {
      const measuredLat = items.filter((n) => n.hasMeasuredLatency).map((n) => n.latencyMs);
      const measuredFraud = items.filter((n) => n.hasMeasuredFraud).map((n) => n.fraudScore);
      const avgLatencyMs =
        measuredLat.length > 0
          ? Math.round(measuredLat.reduce((a, b) => a + b, 0) / measuredLat.length)
          : null;
      const avgFraudScore =
        measuredFraud.length > 0
          ? Math.round(measuredFraud.reduce((a, b) => a + b, 0) / measuredFraud.length)
          : null;
      const cleanNodes = items.filter(
        (n) => !n.blacklisted && n.status !== 'failed' && n.fraudScore < 25,
      ).length;

      const sortedCandidates = [...items].sort((a, b) => {
        const scoreA =
          (a.status === 'failed' ? 500 : 0) +
          (a.blacklisted ? 400 : 0) +
          a.fraudScore * 3 +
          a.latencyMs * 0.25;
        const scoreB =
          (b.status === 'failed' ? 500 : 0) +
          (b.blacklisted ? 400 : 0) +
          b.fraudScore * 3 +
          b.latencyMs * 0.25;
        return scoreA - scoreB;
      });

      const bestNode = sortedCandidates[0] || null;
      const regionTier: NodeTier =
        cleanNodes > 0 && (avgLatencyMs === null || avgLatencyMs <= 180) && (avgFraudScore === null || avgFraudScore < 25)
          ? 'optimal'
          : cleanNodes > 0 && (avgFraudScore === null || avgFraudScore < 35)
            ? 'cleanSlow'
            : items.every((n) => n.tier === 'highRisk')
              ? 'highRisk'
              : 'caution';

      const stabilityRank =
        (avgFraudScore ?? 35) * 2 + (avgLatencyMs ?? 240) * 0.25 - cleanNodes * 18;

      out.push({
        countryCode,
        country: items[0]?.country || countryCode,
        totalNodes: items.length,
        cleanNodes,
        avgLatencyMs,
        avgFraudScore,
        bestProxy: bestNode?.proxy || null,
        stabilityRank,
        tier: regionTier,
      });
    }

    return out.sort((a, b) => a.stabilityRank - b.stabilityRank);
  }, [allNodes]);

  const filteredNodes = useMemo(() => {
    return allNodes.filter((n) => {
      if (selectedRegion !== 'ALL' && n.countryCode !== selectedRegion) return false;
      if (filterMode === 'lowRisk') {
        return !n.blacklisted && n.status !== 'failed' && n.fraudScore < 25;
      }
      if (filterMode === 'fast') {
        return n.status !== 'failed' && n.latencyMs <= 150;
      }
      return true;
    });
  }, [allNodes, filterMode, selectedRegion]);

  const unscannedProxies = useMemo(
    () => proxies.filter((p) => typeof p.fraudScore !== 'number'),
    [proxies],
  );

  const focusedNode = useMemo(
    () =>
      allNodes.find((n) => n.id === focusedProxyId) ||
      filteredNodes[0] ||
      allNodes[0] ||
      null,
    [allNodes, filteredNodes, focusedProxyId],
  );

  const maxLatencyDomain = useMemo(() => {
    const maxObserved = filteredNodes.reduce((m, n) => Math.max(m, n.latencyMs), 250);
    return Math.max(300, Math.ceil((maxObserved + 40) / 50) * 50);
  }, [filteredNodes]);

  const optimalCount = useMemo(
    () => allNodes.filter((n) => n.tier === 'optimal').length,
    [allNodes],
  );

  const handleScanUnchecked = async () => {
    if (!onScanProxy || batchScanning || unscannedProxies.length === 0) return;
    setBatchScanning(true);
    try {
      for (const prx of unscannedProxies.slice(0, 6)) {
        await onScanProxy(prx);
      }
    } finally {
      setBatchScanning(false);
    }
  };

  return (
    <section className="card-3d rounded-xl border border-slate-200 bg-white p-6 dark:border-[#1E2433] dark:bg-[#10141F]">
      <div className="flex flex-wrap items-start justify-between gap-4 border-b border-slate-200 pb-4 dark:border-[#1E2433]">
        <div>
          <h3 className="font-display text-sm font-semibold text-slate-900 dark:text-white">
            Proxy Pool Latency &amp; Fraud-Score Heatmap
          </h3>
          <div className="mt-1 flex flex-wrap items-center gap-2 text-xs text-slate-500 tabular-nums dark:text-slate-400">
            <span>{proxies.length} Total Nodes</span>
            <span aria-hidden="true">·</span>
            <span>{regionSummaries.length} Regions</span>
            <span aria-hidden="true">·</span>
            <span className="font-medium text-emerald-700 dark:text-emerald-400">
              {optimalCount} Stable Low-Risk
            </span>
            {regionSummaries[0] && (
              <>
                <span aria-hidden="true">·</span>
                <span>
                  Top Region: {regionSummaries[0].country} ({regionSummaries[0].countryCode})
                </span>
              </>
            )}
          </div>
        </div>

        <div className="flex flex-wrap items-center gap-2">
          <div className="flex items-center gap-1 rounded-lg bg-slate-100 p-1 dark:bg-[#090B10]">
            {(
              [
                ['all', 'All Nodes'],
                ['lowRisk', 'Low Risk (<25)'],
                ['fast', 'Fast (<=150ms)'],
              ] as const
            ).map(([id, text]) => (
              <button
                key={id}
                type="button"
                onClick={() => setFilterMode(id)}
                className={`rounded-md px-2.5 py-1 text-xs font-medium transition-colors whitespace-nowrap shrink-0 ${
                  filterMode === id
                    ? 'bg-white text-slate-900 shadow-xs dark:bg-[#1A2133] dark:text-white'
                    : 'text-slate-600 hover:text-slate-900 dark:text-slate-400 dark:hover:text-slate-200'
                }`}
              >
                {text}
              </button>
            ))}
          </div>

          {selectedRegion !== 'ALL' && (
            <button
              type="button"
              onClick={() => setSelectedRegion('ALL')}
              className="rounded-lg border border-slate-200 bg-white px-2.5 py-1.5 text-xs font-medium text-slate-700 hover:bg-slate-50 whitespace-nowrap shrink-0 dark:border-[#242B3D] dark:bg-[#151A28] dark:text-slate-200"
            >
              Region: {selectedRegion} ×
            </button>
          )}

          {onScanProxy && unscannedProxies.length > 0 && (
            <button
              type="button"
              disabled={batchScanning || Boolean(scanningProxyId)}
              onClick={handleScanUnchecked}
              className="inline-flex h-8 items-center gap-1.5 rounded-lg border border-blue-200 bg-blue-50 px-3 text-xs font-medium text-blue-700 hover:bg-blue-100 disabled:opacity-50 whitespace-nowrap shrink-0 dark:border-blue-900/50 dark:bg-blue-950/40 dark:text-blue-300"
            >
              <RefreshCw
                className={`h-3.5 w-3.5 ${batchScanning || scanningProxyId ? 'animate-spin' : ''}`}
              />
              {batchScanning ? 'Scanning Pool...' : `Scan Unchecked (${unscannedProxies.length})`}
            </button>
          )}
        </div>
      </div>

      {proxies.length === 0 ? (
        <div className="py-12 text-center text-xs text-slate-500 dark:text-slate-400">
          Add and test proxies above to plot regional latency and DNSBL fraud-score stability.
        </div>
      ) : (
        <div className="mt-5 grid grid-cols-1 gap-6 xl:grid-cols-12">
          {/* Scatter Heatmap Viewport */}
          <div className="xl:col-span-7">
            <div className="mb-2 flex flex-wrap items-center justify-between gap-2 text-[11px] text-slate-500 dark:text-slate-400">
              <span>X: Latency (ms) · Y: IP Fraud Score (0–100) · Shaded Green = Target Stable Zone</span>
              <div className="flex flex-wrap items-center gap-3">
                <span className="inline-flex items-center gap-1.5">
                  <span className="h-2 w-2 rounded-xs bg-emerald-500" />
                  Low Risk
                </span>
                <span className="inline-flex items-center gap-1.5">
                  <span className="h-2 w-2 rounded-xs bg-blue-600" />
                  Moderate Latency
                </span>
                <span className="inline-flex items-center gap-1.5">
                  <span className="h-2 w-2 rounded-xs bg-amber-600" />
                  Caution
                </span>
                <span className="inline-flex items-center gap-1.5">
                  <span className="h-2 w-2 rounded-xs bg-red-600" />
                  High Risk
                </span>
              </div>
            </div>

            <div className="h-[290px] w-full rounded-lg border border-slate-200/80 bg-slate-50/50 p-2 dark:border-[#1E2433] dark:bg-[#090B10]">
              {filteredNodes.length === 0 ? (
                <div className="flex h-full flex-col items-center justify-center gap-2 text-xs text-slate-500 dark:text-slate-400">
                  <span>No proxy nodes match the active filter.</span>
                  <button
                    type="button"
                    onClick={() => {
                      setFilterMode('all');
                      setSelectedRegion('ALL');
                    }}
                    className="font-medium text-blue-600 hover:underline dark:text-blue-400"
                  >
                    Reset Heatmap Filters
                  </button>
                </div>
              ) : (
                <ResponsiveContainer width="100%" height="100%">
                  <ScatterChart margin={{ top: 14, right: 18, bottom: 12, left: 0 }}>
                    <CartesianGrid
                      strokeDasharray="3 3"
                      stroke="rgba(148, 163, 184, 0.22)"
                    />
                    <ReferenceArea
                      x1={0}
                      x2={Math.min(180, maxLatencyDomain)}
                      y1={0}
                      y2={25}
                      fill="#10B981"
                      fillOpacity={0.09}
                      stroke="#10B981"
                      strokeOpacity={0.25}
                    />
                    <ReferenceArea
                      x1={0}
                      x2={maxLatencyDomain}
                      y1={55}
                      y2={100}
                      fill="#EF4444"
                      fillOpacity={0.07}
                    />
                    <ReferenceLine
                      y={25}
                      stroke="#10B981"
                      strokeDasharray="4 4"
                      strokeOpacity={0.55}
                    />
                    <ReferenceLine
                      y={55}
                      stroke="#EF4444"
                      strokeDasharray="4 4"
                      strokeOpacity={0.45}
                    />
                    <XAxis
                      type="number"
                      dataKey="latencyMs"
                      name="Latency"
                      unit="ms"
                      domain={[0, maxLatencyDomain]}
                      tick={{ fontSize: 11, fill: '#94A3B8' }}
                      tickLine={false}
                      axisLine={{ stroke: 'rgba(148, 163, 184, 0.3)' }}
                    />
                    <YAxis
                      type="number"
                      dataKey="fraudScore"
                      name="Fraud Score"
                      domain={[0, 100]}
                      tick={{ fontSize: 11, fill: '#94A3B8' }}
                      tickLine={false}
                      axisLine={{ stroke: 'rgba(148, 163, 184, 0.3)' }}
                      width={36}
                    />
                    <ZAxis type="number" dataKey="bubbleWeight" range={[90, 220]} />
                    <Tooltip
                      cursor={{ strokeDasharray: '3 3', stroke: '#64748B' }}
                      content={<HeatmapTooltip />}
                    />
                    <Scatter
                      data={filteredNodes}
                      onClick={(entry: unknown) => {
                        const item = entry as HeatmapNodeDatum | undefined;
                        if (item?.id) {
                          setFocusedProxyId(item.id);
                        }
                      }}
                    >
                      {filteredNodes.map((node) => (
                        <Cell
                          key={node.id}
                          fill={TIER_COLORS[node.tier]}
                          fillOpacity={focusedNode?.id === node.id ? 0.98 : 0.78}
                          stroke={focusedNode?.id === node.id ? '#FFFFFF' : TIER_COLORS[node.tier]}
                          strokeWidth={focusedNode?.id === node.id ? 2 : 1}
                          className="cursor-pointer"
                        />
                      ))}
                    </Scatter>
                  </ScatterChart>
                </ResponsiveContainer>
              )}
            </div>

            {focusedNode && (
              <div className="mt-3 flex flex-wrap items-center justify-between gap-3 border-t border-slate-100 pt-3 text-xs dark:border-[#1E2433]">
                <div className="min-w-0">
                  <span className="font-semibold text-slate-900 dark:text-white">
                    {focusedNode.label}
                  </span>
                  <span className="mx-2 text-slate-400">·</span>
                  <span className="font-mono text-slate-600 tabular-nums dark:text-slate-300">
                    {focusedNode.hasMeasuredLatency ? `${focusedNode.latencyMs}ms` : 'Unmeasured'}
                  </span>
                  <span className="mx-2 text-slate-400">·</span>
                  <span
                    className="font-mono font-medium tabular-nums"
                    style={{ color: TIER_COLORS[focusedNode.tier] }}
                  >
                    {focusedNode.hasMeasuredFraud
                      ? `Score ${focusedNode.fraudScore}/100`
                      : 'Not scanned'}
                  </span>
                </div>
                <button
                  type="button"
                  onClick={() => onSelectProxy(focusedNode.proxy)}
                  className="inline-flex h-8 items-center gap-1.5 rounded-lg bg-blue-600 px-3 text-xs font-medium text-white hover:bg-blue-700 whitespace-nowrap shrink-0"
                >
                  <Globe className="h-3.5 w-3.5" />
                  Create Profile with Node
                </button>
              </div>
            )}
          </div>

          {/* Regional Stability Heatmap Matrix */}
          <div className="xl:col-span-5">
            <div className="mb-2 flex items-center justify-between text-[11px] text-slate-500 dark:text-slate-400">
              <span>Regional Stability Matrix (Click region to filter)</span>
              <span className="font-mono tabular-nums">{regionSummaries.length} Regions</span>
            </div>
            <div className="grid max-h-[340px] grid-cols-1 gap-2 overflow-y-auto pr-1 sm:grid-cols-2 xl:grid-cols-1">
              {regionSummaries.map((reg) => {
                const isSelected = selectedRegion === reg.countryCode;
                return (
                  <div
                    key={reg.countryCode}
                    className={`flex items-center justify-between gap-3 rounded-lg border px-3.5 py-2.5 transition-colors ${getHeatCellClasses(
                      reg.tier,
                    )} ${isSelected ? 'ring-2 ring-blue-500/60' : ''}`}
                  >
                    <button
                      type="button"
                      onClick={() =>
                        setSelectedRegion((prev) =>
                          prev === reg.countryCode ? 'ALL' : reg.countryCode,
                        )
                      }
                      className="min-w-0 flex-1 text-left"
                    >
                      <div className="flex items-center gap-2">
                        <span className="font-mono text-xs font-bold">{reg.countryCode}</span>
                        <span className="truncate text-xs font-semibold">{reg.country}</span>
                      </div>
                      <div className="mt-1 flex flex-wrap items-center gap-2 text-[11px] opacity-85 tabular-nums">
                        <span>
                          {reg.cleanNodes}/{reg.totalNodes} Clean
                        </span>
                        <span aria-hidden="true">·</span>
                        <span className="font-mono">
                          {reg.avgLatencyMs !== null ? `${reg.avgLatencyMs}ms avg` : 'No ping'}
                        </span>
                        <span aria-hidden="true">·</span>
                        <span className="font-mono">
                          {reg.avgFraudScore !== null ? `Risk ${reg.avgFraudScore}/100` : 'Unscanned'}
                        </span>
                      </div>
                    </button>

                    {reg.bestProxy && (
                      <button
                        type="button"
                        onClick={() => onSelectProxy(reg.bestProxy!)}
                        className="inline-flex h-7 items-center gap-1 rounded-md bg-white/90 px-2.5 text-[11px] font-semibold text-slate-900 shadow-xs hover:bg-white whitespace-nowrap shrink-0 dark:bg-[#090B10]/90 dark:text-slate-100 dark:hover:bg-[#090B10]"
                        title={`Use cleanest ${reg.countryCode} node: ${reg.bestProxy.label}`}
                      >
                        <ShieldCheck className="h-3 w-3 text-emerald-600 dark:text-emerald-400" />
                        Use Best
                      </button>
                    )}
                  </div>
                );
              })}
            </div>
          </div>
        </div>
      )}
    </section>
  );
}
