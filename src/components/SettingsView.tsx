import React, { useState } from 'react';
import { Download, KeyRound, LogOut, Moon, Shield, Sun, Upload } from 'lucide-react';
import type { AppSettings, ThemeMode, UiLanguage } from '../types/profile';

interface SettingsViewProps {
  settings: AppSettings;
  envPasscodeActive: boolean;
  authFetch: (url: string, init?: RequestInit) => Promise<Response>;
  onUpdateSettings: (partial: Partial<AppSettings>) => Promise<void>;
  onProfilesImported: () => Promise<void>;
  onLogout: () => void;
}

export default function SettingsView({
  settings,
  envPasscodeActive,
  authFetch,
  onUpdateSettings,
  onProfilesImported,
  onLogout,
}: SettingsViewProps) {
  const [currentPassword, setCurrentPassword] = useState('');
  const [newPassword, setNewPassword] = useState('');
  const [pwMessage, setPwMessage] = useState<string | null>(null);
  const [pwError, setPwError] = useState<string | null>(null);
  const [backupMsg, setBackupMsg] = useState<string | null>(null);

  const handlePasswordSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    setPwError(null);
    setPwMessage(null);
    const res = await authFetch('/api/auth/change-password', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ currentPassword, newPassword }),
    });
    const data = (await res.json()) as { error?: string };
    if (!res.ok) {
      setPwError(data.error || 'Could not update password.');
      return;
    }
    setCurrentPassword('');
    setNewPassword('');
    setPwMessage('Administrator password updated.');
  };

  const handleExportBackup = async () => {
    setBackupMsg(null);
    const res = await authFetch('/api/backup/export');
    if (!res.ok) return;
    const data = await res.json();
    const blob = new Blob([JSON.stringify(data, null, 2)], { type: 'application/json' });
    const url = URL.createObjectURL(blob);
    const a = document.createElement('a');
    a.href = url;
    a.download = `nexabrowser-backup-${new Date().toISOString().slice(0, 10)}.json`;
    a.click();
    URL.revokeObjectURL(url);
    setBackupMsg('Exported profiles & groups JSON (proxy passwords omitted for security).');
  };

  const handleImportBackup = async (e: React.ChangeEvent<HTMLInputElement>) => {
    const file = e.target.files?.[0];
    if (!file) return;
    setBackupMsg(null);
    try {
      const text = await file.text();
      const parsed = JSON.parse(text);
      const res = await authFetch('/api/backup/import', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify(parsed),
      });
      const data = (await res.json()) as { importedCount?: number; error?: string };
      if (!res.ok) {
        setBackupMsg(data.error || 'Import failed.');
        return;
      }
      await onProfilesImported();
      setBackupMsg(`Successfully imported ${data.importedCount || 0} profiles into SQLite.`);
    } catch {
      setBackupMsg('Invalid JSON backup file.');
    } finally {
      e.target.value = '';
    }
  };

  return (
    <div className="grid grid-cols-1 gap-6 lg:grid-cols-2">
      {/* Account Settings */}
      <div className="space-y-4 rounded-xl border border-slate-200 bg-white p-6 dark:border-[#1E2433] dark:bg-[#10141F]">
        <div className="flex items-center justify-between gap-3">
          <div>
            <h3 className="font-display text-sm font-semibold text-slate-900 dark:text-white">
              Account Settings
            </h3>
            <p className="mt-0.5 text-xs text-slate-500 dark:text-slate-400">
              Signed in as <span className="font-mono">{settings.accountEmail}</span>
            </p>
          </div>
          <button
            type="button"
            onClick={onLogout}
            className="inline-flex h-8 items-center gap-1.5 rounded-lg border border-slate-300 bg-white px-3 text-xs font-medium text-slate-700 hover:bg-slate-50 dark:border-[#242B3D] dark:bg-[#151A28] dark:text-slate-200 dark:hover:bg-[#1C2233]"
          >
            <LogOut className="h-3.5 w-3.5" />
            Sign Out
          </button>
        </div>

        {envPasscodeActive ? (
          <div className="rounded-lg border border-slate-200 bg-slate-50 p-3.5 text-xs text-slate-600 dark:border-[#1E2433] dark:bg-[#090B10] dark:text-slate-400">
            Workspace authentication is controlled by the <code className="font-mono">ADMIN_PASSCODE</code> environment variable.
          </div>
        ) : (
          <form onSubmit={handlePasswordSubmit} className="space-y-3 border-t border-slate-200 pt-4 dark:border-[#1E2433]">
            <div className="flex items-center gap-1.5 text-xs font-semibold text-slate-800 dark:text-slate-200">
              <KeyRound className="h-3.5 w-3.5 text-blue-600 dark:text-blue-400" />
              Change Administrator Password
            </div>
            {pwError && (
              <div className="rounded-md border border-red-200 bg-red-50 px-3 py-2 text-xs text-red-700 dark:border-red-900/50 dark:bg-red-950/40 dark:text-red-300">
                {pwError}
              </div>
            )}
            {pwMessage && (
              <div className="rounded-md border border-emerald-200 bg-emerald-50 px-3 py-2 text-xs text-emerald-700 dark:border-emerald-900/50 dark:bg-emerald-950/40 dark:text-emerald-300">
                {pwMessage}
              </div>
            )}
            <div className="grid grid-cols-1 gap-3 sm:grid-cols-2">
              <input
                type="password"
                required
                value={currentPassword}
                onChange={(e) => setCurrentPassword(e.target.value)}
                placeholder="Current password"
                className="h-9 rounded-lg border border-slate-300 bg-white px-3 text-xs text-slate-900 focus:border-blue-600 focus:outline-none dark:border-[#242B3D] dark:bg-[#090B10] dark:text-slate-100"
              />
              <input
                type="password"
                required
                minLength={8}
                value={newPassword}
                onChange={(e) => setNewPassword(e.target.value)}
                placeholder="New password (8+ chars)"
                className="h-9 rounded-lg border border-slate-300 bg-white px-3 text-xs text-slate-900 focus:border-blue-600 focus:outline-none dark:border-[#242B3D] dark:bg-[#090B10] dark:text-slate-100"
              />
            </div>
            <button
              type="submit"
              className="h-9 rounded-lg bg-blue-600 px-4 text-xs font-semibold text-white hover:bg-blue-700"
            >
              Update Password
            </button>
          </form>
        )}
      </div>

      {/* Theme & Language Settings */}
      <div className="space-y-4 rounded-xl border border-slate-200 bg-white p-6 dark:border-[#1E2433] dark:bg-[#10141F]">
        <div>
          <h3 className="font-display text-sm font-semibold text-slate-900 dark:text-white">
            Theme & Display Language
          </h3>
          <p className="mt-0.5 text-xs text-slate-500 dark:text-slate-400">
            Switch between modern dark dashboard and clean white light mode.
          </p>
        </div>

        <div className="grid grid-cols-2 gap-3">
          {(['dark', 'light'] as ThemeMode[]).map((mode) => {
            const active = settings.theme === mode;
            return (
              <button
                key={mode}
                type="button"
                onClick={() => onUpdateSettings({ theme: mode })}
                className={`flex h-11 items-center justify-center gap-2 rounded-lg border px-4 text-xs font-medium transition-colors ${
                  active
                    ? 'border-blue-600 bg-blue-50 text-blue-700 dark:bg-blue-950/50 dark:text-blue-300'
                    : 'border-slate-200 bg-white text-slate-700 hover:bg-slate-50 dark:border-[#242B3D] dark:bg-[#090B10] dark:text-slate-300 dark:hover:bg-[#151A28]'
                }`}
              >
                {mode === 'dark' ? <Moon className="h-4 w-4" /> : <Sun className="h-4 w-4" />}
                {mode === 'dark' ? 'Obsidian Dark' : 'Clean White Theme'}
              </button>
            );
          })}
        </div>

        <div>
          <label className="mb-1.5 block text-xs font-medium text-slate-700 dark:text-slate-300">
            Interface Language
          </label>
          <select
            value={settings.uiLanguage}
            onChange={(e) => onUpdateSettings({ uiLanguage: e.target.value as UiLanguage })}
            className="h-9 w-full rounded-lg border border-slate-300 bg-white px-3 text-xs text-slate-900 focus:border-blue-600 focus:outline-none dark:border-[#242B3D] dark:bg-[#090B10] dark:text-slate-100"
          >
            <option value="en">English (Default)</option>
            <option value="bn">বাংলা (Bengali)</option>
            <option value="es">Español (Spanish)</option>
            <option value="de">Deutsch (German)</option>
          </select>
        </div>
      </div>

      {/* Security Settings */}
      <div className="space-y-4 rounded-xl border border-slate-200 bg-white p-6 dark:border-[#1E2433] dark:bg-[#10141F]">
        <div className="flex items-center gap-2">
          <Shield className="h-4 w-4 text-emerald-600 dark:text-emerald-400" />
          <h3 className="font-display text-sm font-semibold text-slate-900 dark:text-white">
            Security & Anti-Leak Defaults
          </h3>
        </div>
        <label className="flex cursor-pointer items-center justify-between gap-4 rounded-lg border border-slate-200 p-4 dark:border-[#1E2433] dark:bg-[#0D1018]">
          <div>
            <div className="text-xs font-medium text-slate-900 dark:text-slate-100">
              Fail-Closed Anti-Leak Guard by Default
            </div>
            <div className="mt-0.5 text-[11px] text-slate-500 dark:text-slate-400">
              Blocks unproxied direct inspector requests and disables WebRTC Real mode on new profiles.
            </div>
          </div>
          <input
            type="checkbox"
            checked={settings.strictLeakGuardDefault}
            onChange={(e) => onUpdateSettings({ strictLeakGuardDefault: e.target.checked })}
            className="h-4 w-4 rounded border-slate-300 text-blue-600"
          />
        </label>
        <p className="text-xs leading-relaxed text-slate-500 dark:text-slate-400">
          Proxy passwords are stored strictly server-side in SQLite and are omitted from dashboard views, activity logs, and exported JSON backups.
        </p>
      </div>

      {/* Data Backup & Import / Export */}
      <div className="space-y-4 rounded-xl border border-slate-200 bg-white p-6 dark:border-[#1E2433] dark:bg-[#10141F]">
        <div>
          <h3 className="font-display text-sm font-semibold text-slate-900 dark:text-white">
            Data Backup & Import / Export Profiles
          </h3>
          <p className="mt-0.5 text-xs text-slate-500 dark:text-slate-400">
            Export your SQLite profiles and groups as JSON, or import profiles from a backup file.
          </p>
        </div>

        <div className="flex flex-wrap items-center gap-3">
          <button
            type="button"
            onClick={handleExportBackup}
            className="inline-flex h-9 items-center gap-1.5 rounded-lg bg-blue-600 px-4 text-xs font-semibold text-white hover:bg-blue-700"
          >
            <Download className="h-3.5 w-3.5" />
            Export Profiles JSON
          </button>

          <label className="inline-flex h-9 cursor-pointer items-center gap-1.5 rounded-lg border border-slate-300 bg-white px-4 text-xs font-medium text-slate-700 hover:bg-slate-50 dark:border-[#242B3D] dark:bg-[#151A28] dark:text-slate-200 dark:hover:bg-[#1C2233]">
            <Upload className="h-3.5 w-3.5" />
            Import Profiles JSON
            <input
              type="file"
              accept="application/json,.json"
              onChange={handleImportBackup}
              className="hidden"
            />
          </label>
        </div>

        {backupMsg && (
          <div className="rounded-lg border border-blue-200 bg-blue-50 px-3.5 py-2 text-xs text-blue-900 dark:border-blue-900/50 dark:bg-blue-950/40 dark:text-blue-200">
            {backupMsg}
          </div>
        )}
      </div>
    </div>
  );
}
