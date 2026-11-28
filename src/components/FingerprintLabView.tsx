import React, { useMemo, useState } from 'react';
import { AlertTriangle, CheckCircle2, RefreshCw, Shield, Wand2 } from 'lucide-react';
import type { ProxyCheckResult } from '../types/profile';
import {
  UA_PRESETS,
  checkFingerprintConsistency,
  resolveLocaleFromGeo,
  synthesizeDeviceFromUserAgent,
} from '../lib/fingerprint';

interface FingerprintLabViewProps {
  authFetch: (url: string, init?: RequestInit) => Promise<Response>;
  onCreateProfileFromLab: (
    userAgent: string,
    proxyHost: string,
    proxyCheck: ProxyCheckResult | null,
  ) => void;
}

export default function FingerprintLabView({
  authFetch,
  onCreateProfileFromLab,
}: FingerprintLabViewProps) {
  const [uaInput, setUaInput] = useState(UA_PRESETS[0].userAgent);
  const [ipInput, setIpInput] = useState('8.8.8.8');
  const [checking, setChecking] = useState(false);
  const [geoResult, setGeoResult] = useState<ProxyCheckResult | null>(null);
  const [error, setError] = useState<string | null>(null);

  const synthesized = useMemo(() => synthesizeDeviceFromUserAgent(uaInput), [uaInput]);

  const locale = useMemo(() => {
    const code = geoResult?.countryCode || 'US';
    return resolveLocaleFromGeo(
      code,
      geoResult?.timezone || 'America/New_York',
      geoResult?.latitude ?? 40.7128,
      geoResult?.longitude ?? -74.006,
    );
  }, [geoResult]);

  const audit = useMemo(
    () =>
      checkFingerprintConsistency(
        synthesized,
        {
          autoMatchTimezone: true,
          timezone: locale.timezone,
          autoMatchLanguage: true,
          languages: locale.languages,
          acceptLanguage: locale.acceptLanguage,
          autoMatchGeolocation: true,
          geoPermission: 'allow',
          latitude: locale.latitude,
          longitude: locale.longitude,
          accuracy: 35,
        },
        geoResult?.countryCode || 'US',
        geoResult?.timezone || 'America/New_York',
        'http',
      ),
    [synthesized, locale, geoResult],
  );

  const [showHostSpecs, setShowHostSpecs] = useState(false);

  const hostSpecs = useMemo(() => {
    if (!showHostSpecs || typeof window === 'undefined') return null;
    let webgl = 'Unavailable';
    try {
      const canvas = document.createElement('canvas');
      const gl = canvas.getContext('webgl');
      if (gl) {
        const dbg = gl.getExtension('WEBGL_debug_renderer_info');
        webgl = dbg
          ? `${gl.getParameter(dbg.UNMASKED_VENDOR_WEBGL)} · ${gl.getParameter(
              dbg.UNMASKED_RENDERER_WEBGL,
            )}`
          : String(gl.getParameter(gl.RENDERER));
      }
    } catch {
      webgl = 'Blocked';
    }
    return {
      userAgent: navigator.userAgent,
      platform: navigator.platform,
      languages: navigator.languages.join(', '),
      timezone: Intl.DateTimeFormat().resolvedOptions().timeZone,
      screen: `${window.screen.width}x${window.screen.height} (@${window.devicePixelRatio}x)`,
      cores: navigator.hardwareConcurrency || 0,
      webgl,
    };
  }, [showHostSpecs]);

  const handleResolveIp = async () => {
    if (!ipInput.trim()) return;
    setChecking(true);
    setError(null);
    try {
      const res = await authFetch('/api/proxy/check', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ mode: 'http', host: ipInput.trim(), port: 443 }),
      });
      const data = await res.json();
      if (!res.ok) {
        setError(data.error || 'Could not resolve IP.');
      } else {
        setGeoResult(data as ProxyCheckResult);
      }
    } catch {
      setError('Failed to reach GeoIP endpoint.');
    } finally {
      setChecking(false);
    }
  };

  return (
    <div className="space-y-6">
      {/* Lab Input Card */}
      <div className="space-y-4 rounded-xl border border-slate-200 bg-white p-6 dark:border-[#1E2433] dark:bg-[#10141F]">
        <div className="flex flex-wrap items-center justify-between gap-3">
          <div>
            <h3 className="font-display text-sm font-semibold text-slate-900 dark:text-white">
              User-Agent & GeoIP Fingerprint Synthesizer
            </h3>
            <p className="mt-0.5 text-xs text-slate-500 dark:text-slate-400">
              Submit any User-Agent and IP/Proxy host to preview complete device details, automatic timezone/language matching, and compatibility checks.
            </p>
          </div>
          <button
            type="button"
            onClick={() => onCreateProfileFromLab(uaInput, ipInput, geoResult)}
            className="h-9 rounded-lg bg-blue-600 px-4 text-xs font-semibold text-white hover:bg-blue-700 whitespace-nowrap shrink-0"
          >
            Create Profile from Lab
          </button>
        </div>

        <div className="grid grid-cols-1 gap-4 lg:grid-cols-12">
          <div className="space-y-2 lg:col-span-8">
            <div className="flex items-center justify-between">
              <label className="text-xs font-medium text-slate-700 dark:text-slate-300">
                Target User-Agent
              </label>
              <button
                type="button"
                onClick={() => {
                  const pick = UA_PRESETS[Math.floor(Math.random() * UA_PRESETS.length)];
                  setUaInput(pick.userAgent);
                }}
                className="inline-flex items-center gap-1 text-xs font-medium text-blue-600 hover:text-blue-700 dark:text-blue-400 dark:hover:text-blue-300"
              >
                <Wand2 className="h-3.5 w-3.5" />
                Randomize UA
              </button>
            </div>
            <textarea
              rows={2}
              value={uaInput}
              onChange={(e) => setUaInput(e.target.value)}
              className="w-full rounded-lg border border-slate-300 bg-white px-3 py-2 font-mono text-xs text-slate-900 focus:border-blue-600 focus:outline-none dark:border-[#242B3D] dark:bg-[#090B10] dark:text-slate-100"
            />
          </div>

          <div className="space-y-2 lg:col-span-4">
            <label className="block text-xs font-medium text-slate-700 dark:text-slate-300">
              Proxy IP / Hostname (for Location Sync)
            </label>
            <div className="flex gap-2">
              <input
                type="text"
                value={ipInput}
                onChange={(e) => setIpInput(e.target.value)}
                placeholder="e.g., 103.108.140.1"
                className="h-9 flex-1 rounded-lg border border-slate-300 bg-white px-3 font-mono text-xs text-slate-900 focus:border-blue-600 focus:outline-none dark:border-[#242B3D] dark:bg-[#090B10] dark:text-slate-100"
              />
              <button
                type="button"
                disabled={checking}
                onClick={handleResolveIp}
                className="inline-flex h-9 items-center gap-1.5 rounded-lg border border-slate-300 bg-white px-3 text-xs font-medium text-slate-700 hover:bg-slate-50 whitespace-nowrap dark:border-[#242B3D] dark:bg-[#151A28] dark:text-slate-200 dark:hover:bg-[#1C2233]"
              >
                <RefreshCw className={`h-3.5 w-3.5 ${checking ? 'animate-spin' : ''}`} />
                Resolve
              </button>
            </div>
            {error && <p className="text-xs text-red-600 dark:text-red-400">{error}</p>}
            {geoResult && (
              <p className="text-[11px] text-emerald-700 dark:text-emerald-400">
                {geoResult.city ? `${geoResult.city}, ` : ''}
                {geoResult.country} · {geoResult.timezone}
              </p>
            )}
          </div>
        </div>
      </div>

      {/* Comparison Grid */}
      <div className="grid grid-cols-1 gap-6 lg:grid-cols-2">
        <div className="overflow-hidden rounded-xl border border-slate-200 bg-white dark:border-[#1E2433] dark:bg-[#10141F]">
          <div className="flex items-center justify-between border-b border-slate-200 px-5 py-3.5 dark:border-[#1E2433]">
            <h4 className="font-display text-sm font-semibold text-slate-900 dark:text-white">
              Synthesized Target Device Details
            </h4>
            <span className="inline-flex items-center gap-1 text-xs font-medium text-blue-700 dark:text-blue-400">
              <Shield className="h-3.5 w-3.5" />
              Profile Spec
            </span>
          </div>
          <div className="divide-y divide-slate-100 text-xs dark:divide-[#1E2433]">
            {[
              ['OS & Version', `${synthesized.os} (${synthesized.osVersion})`],
              ['Browser', `${synthesized.browserName} ${synthesized.browserVersion}`],
              ['Platform / Arch', `${synthesized.platform} · ${synthesized.architecture} (${synthesized.bitness}-bit)`],
              ['Device Model', synthesized.deviceModel],
              ['Screen / DPR', `${synthesized.screenWidth}x${synthesized.screenHeight} (@${synthesized.devicePixelRatio}x)`],
              ['CPU / RAM / Touch', `${synthesized.hardwareConcurrency} cores · ${synthesized.deviceMemory} GB · ${synthesized.maxTouchPoints} touch pts`],
              ['WebGL Vendor', synthesized.webglVendor],
              ['WebGL Renderer', synthesized.webglRenderer],
              ['Synced Timezone', locale.timezone],
              ['Synced Languages', locale.languages.join(', ')],
              ['Accept-Language', locale.acceptLanguage],
              ['Coordinates', `${locale.latitude.toFixed(4)}, ${locale.longitude.toFixed(4)}`],
              ['OS Fonts', synthesized.fonts.join(', ')],
            ].map(([k, v]) => (
              <div key={k} className="grid grid-cols-12 gap-2 px-5 py-2.5">
                <span className="col-span-4 text-slate-500 dark:text-slate-400">{k}</span>
                <span className="col-span-8 break-all font-mono text-slate-900 dark:text-slate-100">{v}</span>
              </div>
            ))}
          </div>
        </div>

        <div className="space-y-6">
          <div className="overflow-hidden rounded-xl border border-slate-200 bg-white dark:border-[#1E2433] dark:bg-[#10141F]">
            <div className="flex items-center justify-between gap-2 border-b border-slate-200 px-5 py-3.5 dark:border-[#1E2433]">
              <div>
                <h4 className="font-display text-sm font-semibold text-slate-900 dark:text-white">
                  Host Browser Probing ({showHostSpecs ? 'Visible' : 'Off'})
                </h4>
                <p className="text-xs text-slate-500 dark:text-slate-400">
                  Turned off by default to prevent probing local WebGL/Navigator values
                </p>
              </div>
              <button
                type="button"
                onClick={() => setShowHostSpecs((v) => !v)}
                className="h-8 rounded-md border border-slate-200 bg-slate-50 px-3 text-xs font-medium text-slate-700 hover:bg-slate-100 whitespace-nowrap dark:border-[#242B3D] dark:bg-[#151A28] dark:text-slate-200 dark:hover:bg-[#1C2233]"
              >
                {showHostSpecs ? 'Hide Host' : 'Inspect Host'}
              </button>
            </div>
            <div className="divide-y divide-slate-100 text-xs dark:divide-[#1E2433]">
              {!showHostSpecs && (
                <div className="px-5 py-4 text-xs text-slate-500 dark:text-slate-400">
                  Host browser probing is off. Only the synthesized profile parameters on the left are active.
                </div>
              )}
              {hostSpecs &&
                [
                  ['Host User-Agent', hostSpecs.userAgent],
                  ['Host Platform', hostSpecs.platform],
                  ['Host Timezone', hostSpecs.timezone],
                  ['Host Languages', hostSpecs.languages],
                  ['Host Screen', hostSpecs.screen],
                  ['Host CPU Cores', `${hostSpecs.cores} cores`],
                  ['Host WebGL', hostSpecs.webgl],
                ].map(([k, v]) => (
                  <div key={k} className="grid grid-cols-12 gap-2 px-5 py-2.5">
                    <span className="col-span-4 text-slate-500 dark:text-slate-400">{k}</span>
                    <span className="col-span-8 break-all font-mono text-slate-700 dark:text-slate-300">{v}</span>
                  </div>
                ))}
            </div>
          </div>

          <div className="rounded-xl border border-slate-200 bg-white p-5 dark:border-[#1E2433] dark:bg-[#10141F]">
            <h4 className="mb-3 font-display text-xs font-semibold text-slate-900 dark:text-white">
              Fingerprint Consistency Checks
            </h4>
            <div className="space-y-2">
              {audit.map((item) => (
                <div
                  key={item.id}
                  className={`flex items-start gap-2 rounded-lg border px-3 py-2 text-xs ${
                    item.level === 'ok'
                      ? 'border-emerald-200 bg-emerald-50/70 text-emerald-900 dark:border-emerald-900/50 dark:bg-emerald-950/35 dark:text-emerald-200'
                      : 'border-amber-200 bg-amber-50 text-amber-900 dark:border-amber-900/50 dark:bg-amber-950/35 dark:text-amber-200'
                  }`}
                >
                  {item.level === 'ok' ? (
                    <CheckCircle2 className="mt-0.5 h-3.5 w-3.5 shrink-0 text-emerald-600 dark:text-emerald-400" />
                  ) : (
                    <AlertTriangle className="mt-0.5 h-3.5 w-3.5 shrink-0 text-amber-600 dark:text-amber-400" />
                  )}
                  <div>
                    <div className="font-medium">{item.title}</div>
                    <div className="text-[11px] opacity-85">{item.detail}</div>
                  </div>
                </div>
              ))}
            </div>
          </div>
        </div>
      </div>
    </div>
  );
}
