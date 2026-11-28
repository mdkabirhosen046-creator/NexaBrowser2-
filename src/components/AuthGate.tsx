import React, { Suspense, lazy, useEffect, useState } from 'react';
import { AnimatePresence, motion } from 'motion/react';
import { ArrowRight, Globe, Layers, Lock, Moon, ShieldCheck, Sun, UserPlus } from 'lucide-react';
import type { AuthStatus, ThemeMode } from '../types/profile';
import LiveSignalIndicator from './LiveSignalIndicator';

const SecurityShield3D = lazy(() => import('./SecurityShield3D'));

interface AuthGateProps {
  authStatus: AuthStatus;
  theme: ThemeMode;
  onToggleTheme: () => void;
  onAuthenticated: (token: string, email: string) => void;
}

export default function AuthGate({
  authStatus,
  theme,
  onToggleTheme,
  onAuthenticated,
}: AuthGateProps) {
  const [authMode, setAuthMode] = useState<'signin' | 'signup'>(
    authStatus.setupRequired ? 'signup' : 'signin',
  );
  const [email, setEmail] = useState(authStatus.accountEmail || 'admin@nexabrowser.local');
  const [password, setPassword] = useState('');
  const [confirmPassword, setConfirmPassword] = useState('');
  const [submitting, setSubmitting] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [tilt, setTilt] = useState({ rx: 0, ry: 0 });

  useEffect(() => {
    if (authStatus.setupRequired) {
      setAuthMode('signup');
    }
  }, [authStatus.setupRequired]);

  const isSignUp = !authStatus.envPasscodeActive && authMode === 'signup';

  const handleSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    setError(null);

    if (isSignUp && password !== confirmPassword) {
      setError('Passwords do not match.');
      return;
    }

    setSubmitting(true);
    try {
      const endpoint = isSignUp
        ? authStatus.setupRequired
          ? '/api/auth/setup'
          : '/api/auth/register'
        : '/api/auth/login';
      const res = await fetch(endpoint, {
        method: 'POST',
        credentials: 'same-origin',
        headers: {
          'Content-Type': 'application/json',
          'X-Requested-With': 'NexaBrowser',
        },
        body: JSON.stringify({ email, password }),
      });
      const data = (await res.json()) as {
        token?: string;
        accountEmail?: string;
        error?: string;
      };
      if (!res.ok || !data.token) {
        setError(data.error || 'Authentication failed.');
        return;
      }
      onAuthenticated(data.token, data.accountEmail || email);
    } catch {
      setError('Unable to reach authentication server.');
    } finally {
      setSubmitting(false);
    }
  };

  return (
    <div className="flex min-h-screen flex-col bg-[#F6F8FB] text-slate-900 transition-colors duration-200 dark:bg-[#090B10] dark:text-slate-100">
      {/* Minimal Header */}
      <header className="flex items-center justify-between border-b border-slate-200/80 px-6 py-4 dark:border-[#1E2433]">
        <div className="flex items-center gap-3">
          <svg viewBox="0 0 32 32" className="h-8 w-8 shrink-0" aria-hidden="true">
            <rect width="32" height="32" rx="8" fill="#2563EB" />
            <path
              d="M9 10.5C9 9.67 9.67 9 10.5 9h11c.83 0 1.5.67 1.5 1.5v11c0 .83-.67 1.5-1.5 1.5h-11A1.5 1.5 0 0 1 9 21.5v-11Z"
              fill="none"
              stroke="#FFFFFF"
              strokeWidth="1.8"
            />
            <path d="M9 14h14M14 9v14" stroke="#93C5FD" strokeWidth="1.6" />
          </svg>
          <span className="font-display text-lg font-bold tracking-tight whitespace-nowrap">
            NexaBrowser
          </span>
        </div>

        <div className="flex items-center gap-4">
          <div className="hidden items-center gap-4 sm:flex">
            <LiveSignalIndicator variant="green" label="Isolation Vault Ready" compact />
            <LiveSignalIndicator variant="red" label="WebRTC Leak Blocked" compact />
          </div>
          <button
            type="button"
            onClick={onToggleTheme}
            className="btn-3d inline-flex h-9 items-center gap-2 rounded-lg border border-slate-200 bg-white px-3.5 text-xs font-medium text-slate-700 hover:bg-slate-50 dark:border-[#242B3D] dark:bg-[#111520] dark:text-slate-200 dark:hover:bg-[#181E2E]"
          >
            {theme === 'dark' ? <Sun className="h-3.5 w-3.5" /> : <Moon className="h-3.5 w-3.5" />}
            {theme === 'dark' ? 'Light Theme' : 'Dark Theme'}
          </button>
        </div>
      </header>

      {/* Split-Frame Interactive 3D Workspace Sign-In / Sign-Up */}
      <main
        className="perspective-1000 mx-auto flex w-full max-w-6xl flex-1 items-center px-6 py-8"
        onPointerMove={(e) => {
          const rect = e.currentTarget.getBoundingClientRect();
          const nx = (e.clientX - rect.left) / Math.max(rect.width, 1) - 0.5;
          const ny = (e.clientY - rect.top) / Math.max(rect.height, 1) - 0.5;
          setTilt({ rx: -ny * 3.2, ry: nx * 3.8 });
        }}
        onPointerLeave={() => setTilt({ rx: 0, ry: 0 })}
      >
        <motion.div
          initial={{ opacity: 0, rotateY: 8, scale: 0.96 }}
          animate={{ opacity: 1, rotateX: tilt.rx, rotateY: tilt.ry, scale: 1 }}
          transition={{ type: 'spring', stiffness: 160, damping: 22 }}
          style={{ transformStyle: 'preserve-3d' }}
          className="card-3d grid w-full grid-cols-1 overflow-hidden rounded-2xl border border-slate-200 bg-white lg:grid-cols-12 dark:border-[#1E2433] dark:bg-[#10141F]"
        >
          {/* Left 3D Core & Protection Telemetry Column */}
          <div className="flex flex-col justify-between border-b border-slate-200 bg-slate-50/80 p-7 lg:col-span-7 lg:border-r lg:border-b-0 dark:border-[#1E2433] dark:bg-[#0D1019]">
            <div className="space-y-2">
              <h1 className="font-display text-2xl font-bold tracking-tight text-slate-900 sm:text-3xl dark:text-white">
                3D Anti-Leak Browser Vault
              </h1>
              <p className="text-xs leading-relaxed text-slate-600 sm:text-sm dark:text-slate-400">
                Isolated Chromium partitions, fail-closed HTTP/HTTPS/SOCKS5 proxy routing, and real-time GeoIP + fingerprint alignment persisted in SQLite.
              </p>
            </div>

            {/* Interactive Three.js WebGL 3D Core */}
            <div className="my-5 overflow-hidden rounded-xl border border-slate-200 dark:border-[#1E2433]">
              <Suspense
                fallback={
                  <div className="h-60 sm:h-64 w-full animate-pulse bg-slate-100 dark:bg-[#111520]" />
                }
              >
                <SecurityShield3D
                  healthyCount={isSignUp ? 4 : 3}
                  alertCount={isSignUp ? 0 : 1}
                  darkMode={theme === 'dark'}
                  heightClass="h-60 sm:h-64"
                />
              </Suspense>
            </div>

            {/* Live Red & Green Shield Telemetry */}
            <div className="grid grid-cols-1 gap-3 sm:grid-cols-3">
              <div className="card-3d rounded-xl border border-slate-200 bg-white p-3.5 dark:border-[#1E2433] dark:bg-[#10141F]">
                <LiveSignalIndicator variant="green" label="Partition Lock" compact />
                <div className="mt-1.5 flex items-center gap-1.5 text-[11px] text-slate-500 dark:text-slate-400">
                  <Layers className="h-3.5 w-3.5 shrink-0 text-emerald-500" />
                  <span>Separate cookies & cache</span>
                </div>
              </div>
              <div className="card-3d rounded-xl border border-slate-200 bg-white p-3.5 dark:border-[#1E2433] dark:bg-[#10141F]">
                <LiveSignalIndicator variant="green" label="GeoIP & Timezone" compact />
                <div className="mt-1.5 flex items-center gap-1.5 text-[11px] text-slate-500 dark:text-slate-400">
                  <Globe className="h-3.5 w-3.5 shrink-0 text-emerald-500" />
                  <span>Synced to verified proxy</span>
                </div>
              </div>
              <div className="card-3d rounded-xl border border-slate-200 bg-white p-3.5 dark:border-[#1E2433] dark:bg-[#10141F]">
                <LiveSignalIndicator variant="red" label="Direct Leak Guard" compact />
                <div className="mt-1.5 flex items-center gap-1.5 text-[11px] text-slate-500 dark:text-slate-400">
                  <ShieldCheck className="h-3.5 w-3.5 shrink-0 text-red-500" />
                  <span>Blocks unproxied WebRTC</span>
                </div>
              </div>
            </div>
          </div>

          {/* Right 3D Form Column with Sign In / Sign Up Switcher */}
          <div className="perspective-1000 flex flex-col justify-center p-8 lg:col-span-5">
            {!authStatus.envPasscodeActive && (
              <div className="mb-6 grid grid-cols-2 gap-1.5 rounded-xl border border-slate-200 bg-slate-100 p-1 dark:border-[#1E2433] dark:bg-[#090B10]">
                <button
                  type="button"
                  onClick={() => {
                    setAuthMode('signin');
                    setError(null);
                  }}
                  className={`flex h-9 items-center justify-center gap-1.5 rounded-lg text-xs font-semibold transition-all ${
                    authMode === 'signin'
                      ? 'btn-3d bg-white text-blue-600 dark:bg-[#151A28] dark:text-blue-400'
                      : 'text-slate-600 hover:text-slate-900 dark:text-slate-400 dark:hover:text-slate-100'
                  }`}
                >
                  <Lock className="h-3.5 w-3.5" />
                  Sign In
                </button>
                <button
                  type="button"
                  onClick={() => {
                    setAuthMode('signup');
                    setError(null);
                  }}
                  className={`flex h-9 items-center justify-center gap-1.5 rounded-lg text-xs font-semibold transition-all ${
                    authMode === 'signup'
                      ? 'btn-3d bg-white text-emerald-600 dark:bg-[#151A28] dark:text-emerald-400'
                      : 'text-slate-600 hover:text-slate-900 dark:text-slate-400 dark:hover:text-slate-100'
                  }`}
                >
                  <UserPlus className="h-3.5 w-3.5" />
                  Sign Up
                </button>
              </div>
            )}

            <AnimatePresence mode="wait">
              <motion.form
                key={isSignUp ? 'signup' : 'signin'}
                onSubmit={handleSubmit}
                initial={{ opacity: 0, rotateY: isSignUp ? 12 : -12, scale: 0.97 }}
                animate={{ opacity: 1, rotateY: 0, scale: 1 }}
                exit={{ opacity: 0, rotateY: isSignUp ? -12 : 12, scale: 0.97 }}
                transition={{ duration: 0.24, ease: [0.22, 1, 0.36, 1] }}
                className="flex flex-col justify-center space-y-5"
              >
                <div className="space-y-1.5">
                  <div className="flex items-center justify-between gap-2">
                    <div className="flex items-center gap-2 font-display text-lg font-semibold text-slate-900 dark:text-white">
                      {isSignUp ? (
                        <UserPlus className="h-4 w-4 text-emerald-600 dark:text-emerald-400" />
                      ) : (
                        <Lock className="h-4 w-4 text-blue-600 dark:text-blue-400" />
                      )}
                      {isSignUp
                        ? authStatus.setupRequired
                          ? 'Create Admin Account'
                          : 'Create Workspace Account'
                        : 'Sign In to Workspace'}
                    </div>
                    <LiveSignalIndicator
                      variant={error ? 'red' : 'green'}
                      label={error ? 'Auth Alert' : 'Vault Encrypted'}
                      compact
                    />
                  </div>
                  <p className="text-xs leading-relaxed text-slate-500 dark:text-slate-400">
                    {isSignUp
                      ? 'Create credentials in your encrypted SQLite vault to unlock isolated browser profiles.'
                      : authStatus.envPasscodeActive
                        ? 'Enter the configured environment passcode to unlock your session.'
                        : 'Sign in with your workspace email and password; your session stays active on refresh.'}
                  </p>
                </div>

                {error && (
                  <div className="flex items-center justify-between gap-2 rounded-lg border border-red-200 bg-red-50 px-3.5 py-2.5 text-xs text-red-700 dark:border-red-900/60 dark:bg-red-950/40 dark:text-red-300">
                    <span>{error}</span>
                    <LiveSignalIndicator variant="red" label="Blocked" compact />
                  </div>
                )}

                <div className="space-y-4">
                  {!authStatus.envPasscodeActive && (
                    <div>
                      <label className="mb-1.5 block text-xs font-medium text-slate-700 dark:text-slate-300">
                        Account Email
                      </label>
                      <input
                        type="email"
                        required
                        value={email}
                        onChange={(e) => setEmail(e.target.value)}
                        placeholder="you@nexabrowser.local"
                        className="h-10 w-full rounded-lg border border-slate-300 bg-white px-3.5 text-sm text-slate-900 transition-colors focus:border-blue-600 focus:outline-none dark:border-[#242B3D] dark:bg-[#090B10] dark:text-slate-100"
                      />
                    </div>
                  )}

                  <div>
                    <label className="mb-1.5 block text-xs font-medium text-slate-700 dark:text-slate-300">
                      {authStatus.envPasscodeActive ? 'Workspace Passcode' : 'Password'}
                    </label>
                    <input
                      type="password"
                      required
                      minLength={authStatus.envPasscodeActive ? 1 : isSignUp ? 8 : 6}
                      value={password}
                      onChange={(e) => setPassword(e.target.value)}
                      placeholder={isSignUp ? 'Minimum 8 characters' : 'Enter password'}
                      className="h-10 w-full rounded-lg border border-slate-300 bg-white px-3.5 text-sm text-slate-900 transition-colors focus:border-blue-600 focus:outline-none dark:border-[#242B3D] dark:bg-[#090B10] dark:text-slate-100"
                    />
                  </div>

                  {isSignUp && (
                    <div>
                      <label className="mb-1.5 block text-xs font-medium text-slate-700 dark:text-slate-300">
                        Confirm Password
                      </label>
                      <input
                        type="password"
                        required
                        minLength={8}
                        value={confirmPassword}
                        onChange={(e) => setConfirmPassword(e.target.value)}
                        placeholder="Re-enter password"
                        className="h-10 w-full rounded-lg border border-slate-300 bg-white px-3.5 text-sm text-slate-900 transition-colors focus:border-blue-600 focus:outline-none dark:border-[#242B3D] dark:bg-[#090B10] dark:text-slate-100"
                      />
                    </div>
                  )}
                </div>

                <button
                  type="submit"
                  disabled={submitting}
                  className={`btn-3d inline-flex h-11 w-full items-center justify-center gap-2 rounded-lg px-4 text-sm font-semibold text-white disabled:opacity-50 ${
                    isSignUp
                      ? 'bg-emerald-600 hover:bg-emerald-700'
                      : 'bg-blue-600 hover:bg-blue-700'
                  }`}
                >
                  {submitting
                    ? 'Verifying...'
                    : isSignUp
                      ? 'Create Account & Enter Workspace'
                      : 'Sign In'}
                  <ArrowRight className="h-4 w-4" />
                </button>

                <div className="border-t border-slate-200 pt-3 text-[11px] text-slate-500 dark:border-[#1E2433] dark:text-slate-400">
                  Session tokens persist in HttpOnly cookies so browser refreshes keep your workspace open.
                </div>
              </motion.form>
            </AnimatePresence>
          </div>
        </motion.div>
      </main>
    </div>
  );
}
