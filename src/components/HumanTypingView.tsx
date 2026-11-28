import React, { useEffect, useMemo, useRef, useState } from 'react';
import { Clipboard, Keyboard, Monitor, Play, RotateCcw, Square } from 'lucide-react';
import type { BrowserProfile, HumanTypingConfig, InputBehaviorMode } from '../types/profile';
import { HUMAN_TYPING_PRESETS, getDefaultHumanTyping } from '../lib/fingerprint';

interface HumanTypingViewProps {
  profiles: BrowserProfile[];
  initialProfileId?: string | null;
}

interface FormFieldTarget {
  id: string;
  label: string;
  sourceText: string;
  typedValue: string;
}

const DEFAULT_FORM_FIELDS: Array<{ id: string; label: string; sourceText: string }> = [
  { id: 'fullName', label: 'Full Name', sourceText: 'Daniel Brooks' },
  { id: 'email', label: 'Email Address', sourceText: 'd.brooks.store@example.com' },
  { id: 'phone', label: 'Phone Number', sourceText: '+1 (212) 555-0194' },
  { id: 'address', label: 'Street Address', sourceText: '415 Madison Ave, New York, NY 10017' },
  {
    id: 'bio',
    label: 'Account Bio / Form Notes',
    sourceText: 'Verified store operations manager based in New York.',
  },
];

const ADJACENT_KEYS = 'asdfghjklqwertyuiopzxcvbnm';

function sleep(ms: number) {
  return new Promise((resolve) => setTimeout(resolve, ms));
}

function randomInt(min: number, max: number) {
  return Math.floor(Math.random() * (max - min + 1)) + min;
}

export default function HumanTypingView({ profiles, initialProfileId }: HumanTypingViewProps) {
  const nonTrashed = useMemo(() => profiles.filter((p) => !p.trashed), [profiles]);
  const [selectedProfileId, setSelectedProfileId] = useState<string>(
    initialProfileId || nonTrashed[0]?.id || '',
  );

  const selectedProfile = useMemo(
    () => nonTrashed.find((p) => p.id === selectedProfileId) || nonTrashed[0] || null,
    [nonTrashed, selectedProfileId],
  );

  const [config, setConfig] = useState<HumanTypingConfig>(() =>
    selectedProfile?.fingerprint.humanTyping || getDefaultHumanTyping('natural'),
  );

  useEffect(() => {
    if (selectedProfile?.fingerprint.humanTyping) {
      setConfig({
        ...getDefaultHumanTyping('natural'),
        ...selectedProfile.fingerprint.humanTyping,
      });
    }
  }, [selectedProfile?.id]);

  const inputMode: InputBehaviorMode = config.pasteMode || 'typing';

  const [fields, setFields] = useState<FormFieldTarget[]>(() =>
    DEFAULT_FORM_FIELDS.map((f) => ({ ...f, typedValue: '' })),
  );
  const [isRunning, setIsRunning] = useState(false);
  const [activeFieldId, setActiveFieldId] = useState<string | null>(null);
  const [lastDelayMs, setLastDelayMs] = useState<number | null>(null);
  const [charsTyped, setCharsTyped] = useState(0);
  const [typosCorrected, setTyposCorrected] = useState(0);
  const [statusMessage, setStatusMessage] = useState<string | null>(null);

  const cancelRef = useRef(false);
  const hasElectronBridge = typeof window !== 'undefined' && Boolean(window.nexaDesktop);

  const updatePreset = (preset: HumanTypingConfig['speedPreset']) => {
    setConfig((prev) => ({
      ...prev,
      ...HUMAN_TYPING_PRESETS[preset],
    }));
  };

  const setInputMode = (mode: InputBehaviorMode) => {
    setConfig((prev) => ({ ...prev, pasteMode: mode }));
    setStatusMessage(
      mode === 'typing'
        ? 'Typing Mode active: Pasting text into any form field types character-by-character.'
        : 'Paste Mode active: Pasting text into form fields inserts immediately.',
    );
  };

  const handleResetFields = () => {
    cancelRef.current = true;
    setIsRunning(false);
    setActiveFieldId(null);
    setCharsTyped(0);
    setTyposCorrected(0);
    setLastDelayMs(null);
    setStatusMessage(null);
    setFields((prev) => prev.map((f) => ({ ...f, typedValue: '' })));
  };

  const typeTextIntoField = async (
    fieldId: string,
    textToInsert: string,
    initialPrefix: string,
    suffix: string,
  ) => {
    cancelRef.current = false;
    setIsRunning(true);
    setActiveFieldId(fieldId);
    setStatusMessage(
      `Typing Mode: Converting pasted ${textToInsert.length} chars into human keystrokes...`,
    );

    let current = initialPrefix;
    let addedChars = 0;
    let addedTypos = 0;

    for (const ch of textToInsert) {
      if (cancelRef.current) break;

      if (/[a-z]/i.test(ch) && Math.random() < config.typoCorrectionRate) {
        const wrong = ADJACENT_KEYS[Math.floor(Math.random() * ADJACENT_KEYS.length)];
        current += wrong;
        setFields((prev) =>
          prev.map((f) => (f.id === fieldId ? { ...f, typedValue: current + suffix } : f)),
        );
        await sleep(randomInt(config.minDelayMs + 45, config.maxDelayMs + 80));
        if (cancelRef.current) break;
        current = current.slice(0, -1);
        addedTypos += 1;
        setTyposCorrected((t) => t + 1);
        setFields((prev) =>
          prev.map((f) => (f.id === fieldId ? { ...f, typedValue: current + suffix } : f)),
        );
        await sleep(randomInt(config.minDelayMs, config.maxDelayMs));
      }

      current += ch;
      addedChars += 1;
      const isBoundary = ch === ' ' || ch === '.' || ch === ',' || ch === '@';
      const waitMs =
        randomInt(config.minDelayMs, config.maxDelayMs) +
        (isBoundary ? config.punctuationPauseMs : 0);
      setLastDelayMs(waitMs);
      setCharsTyped((c) => c + 1);
      setFields((prev) =>
        prev.map((f) => (f.id === fieldId ? { ...f, typedValue: current + suffix } : f)),
      );
      await sleep(waitMs);
    }

    setActiveFieldId(null);
    setIsRunning(false);
    setStatusMessage(
      cancelRef.current
        ? 'Human typing paused.'
        : `Typed pasted content (${addedChars} keystrokes, ${addedTypos} typo corrections).`,
    );
  };

  const handleTargetFieldPaste = async (
    e: React.ClipboardEvent<HTMLInputElement>,
    fieldId: string,
  ) => {
    if (inputMode === 'paste') {
      setStatusMessage('Paste Mode: Text pasted instantaneously.');
      return;
    }
    const pasted = e.clipboardData?.getData('text/plain');
    if (!pasted) return;
    e.preventDefault();
    if (isRunning) return;

    const el = e.currentTarget;
    const val = el.value || '';
    const start = typeof el.selectionStart === 'number' ? el.selectionStart : val.length;
    const end = typeof el.selectionEnd === 'number' ? el.selectionEnd : val.length;
    const prefix = val.slice(0, start);
    const suffix = val.slice(end);
    const cleanText = pasted.replace(/\r?\n/g, ' ');
    await typeTextIntoField(fieldId, cleanText, prefix, suffix);
  };

  const handleRunHumanFill = async () => {
    cancelRef.current = false;
    setIsRunning(true);
    setCharsTyped(0);
    setTyposCorrected(0);
    if (inputMode === 'paste') {
      setFields((prev) => prev.map((f) => ({ ...f, typedValue: f.sourceText })));
      setIsRunning(false);
      setStatusMessage(`Paste Mode: Filled ${fields.length} form fields instantaneously.`);
      return;
    }

    setStatusMessage('Typing Mode: Typing form fields with natural keystroke intervals...');
    setFields((prev) => prev.map((f) => ({ ...f, typedValue: '' })));

    let totalChars = 0;
    let totalTypos = 0;

    for (const field of fields) {
      if (cancelRef.current) break;
      setActiveFieldId(field.id);
      let current = '';

      for (const ch of field.sourceText) {
        if (cancelRef.current) break;

        if (/[a-z]/i.test(ch) && Math.random() < config.typoCorrectionRate) {
          const wrong = ADJACENT_KEYS[Math.floor(Math.random() * ADJACENT_KEYS.length)];
          current += wrong;
          setFields((prev) =>
            prev.map((f) => (f.id === field.id ? { ...f, typedValue: current } : f)),
          );
          await sleep(randomInt(config.minDelayMs + 45, config.maxDelayMs + 80));
          if (cancelRef.current) break;
          current = current.slice(0, -1);
          totalTypos += 1;
          setTyposCorrected(totalTypos);
          setFields((prev) =>
            prev.map((f) => (f.id === field.id ? { ...f, typedValue: current } : f)),
          );
          await sleep(randomInt(config.minDelayMs, config.maxDelayMs));
        }

        current += ch;
        totalChars += 1;
        const isBoundary = ch === ' ' || ch === '.' || ch === ',' || ch === '@';
        const waitMs =
          randomInt(config.minDelayMs, config.maxDelayMs) +
          (isBoundary ? config.punctuationPauseMs : 0);
        setLastDelayMs(waitMs);
        setCharsTyped(totalChars);
        setFields((prev) =>
          prev.map((f) => (f.id === field.id ? { ...f, typedValue: current } : f)),
        );
        await sleep(waitMs);
      }

      if (!cancelRef.current) {
        await sleep(randomInt(220, 420));
      }
    }

    setActiveFieldId(null);
    setIsRunning(false);
    setStatusMessage(
      cancelRef.current
        ? 'Human typing paused.'
        : `Completed filling ${fields.length} form fields (${totalChars} keystrokes, ${totalTypos} typo corrections).`,
    );
  };

  const handleDispatchDesktopTyping = async () => {
    if (!window.nexaDesktop || !selectedProfile) return;
    setStatusMessage('Dispatching native Chromium keystrokes to active profile window...');
    const combined = fields.map((f) => f.sourceText).join('\n');
    const res = await window.nexaDesktop.humanType(selectedProfile.id, combined, config);
    if (res.ok) {
      setStatusMessage(
        `Typed ${res.typedChars || combined.length} native keystrokes into ${selectedProfile.name}.`,
      );
    } else {
      setStatusMessage(res.error || 'Open the profile window in Electron first.');
    }
  };

  const avgMs = Math.round((config.minDelayMs + config.maxDelayMs) / 2);
  const estimatedWpm = Math.round(60000 / (avgMs * 5));

  return (
    <div className="space-y-6">
      {/* Configuration Header Card */}
      <div className="rounded-xl border border-slate-200 bg-white p-6 dark:border-[#1E2433] dark:bg-[#10141F]">
        <div className="flex flex-wrap items-center justify-between gap-4 border-b border-slate-200 pb-4 dark:border-[#1E2433]">
          <div>
            <h2 className="font-display text-base font-semibold text-slate-900 dark:text-white">
              Human Typing Form-Fill Engine
            </h2>
            <p className="mt-0.5 text-xs text-slate-500 dark:text-slate-400">
              Simulates realistic human keystroke timing, word-boundary pauses, and optional typo corrections instead of instant clipboard pasting.
            </p>
          </div>
          <div className="flex flex-wrap items-center gap-2">
            {!isRunning ? (
              <button
                type="button"
                onClick={handleRunHumanFill}
                className="inline-flex h-9 items-center gap-1.5 rounded-lg bg-blue-600 px-4 text-xs font-semibold text-white hover:bg-blue-700 whitespace-nowrap"
              >
                <Play className="h-3.5 w-3.5" />
                Start Human Typing Fill
              </button>
            ) : (
              <button
                type="button"
                onClick={() => {
                  cancelRef.current = true;
                }}
                className="inline-flex h-9 items-center gap-1.5 rounded-lg bg-red-600 px-4 text-xs font-semibold text-white hover:bg-red-700 whitespace-nowrap"
              >
                <Square className="h-3.5 w-3.5" />
                Stop Typing
              </button>
            )}
            <button
              type="button"
              onClick={handleResetFields}
              className="inline-flex h-9 items-center gap-1.5 rounded-lg border border-slate-300 bg-white px-3 text-xs font-medium text-slate-700 hover:bg-slate-50 dark:border-[#242B3D] dark:bg-[#151A28] dark:text-slate-200 dark:hover:bg-[#1C2233]"
            >
              <RotateCcw className="h-3.5 w-3.5" />
              Reset
            </button>
            {hasElectronBridge && selectedProfile && (
              <button
                type="button"
                onClick={handleDispatchDesktopTyping}
                className="inline-flex h-9 items-center gap-1.5 rounded-lg border border-emerald-300 bg-emerald-50 px-3 text-xs font-medium text-emerald-800 hover:bg-emerald-100 dark:border-emerald-800/60 dark:bg-emerald-950/40 dark:text-emerald-300"
              >
                <Monitor className="h-3.5 w-3.5" />
                Type in Desktop Window
              </button>
            )}
          </div>
        </div>

        {/* Cadence & Input Mode Controls */}
        <div className="mt-5 grid grid-cols-1 gap-4 md:grid-cols-12">
          <div className="md:col-span-3">
            <label className="mb-1.5 block text-xs font-medium text-slate-700 dark:text-slate-300">
              Target Profile
            </label>
            <select
              value={selectedProfile?.id || ''}
              onChange={(e) => setSelectedProfileId(e.target.value)}
              className="h-9 w-full rounded-lg border border-slate-300 bg-white px-3 text-xs text-slate-900 focus:border-blue-600 focus:outline-none dark:border-[#242B3D] dark:bg-[#090B10] dark:text-slate-100"
            >
              {nonTrashed.map((p) => (
                <option key={p.id} value={p.id}>
                  {p.name} ({p.id})
                </option>
              ))}
            </select>
          </div>

          <div className="md:col-span-3">
            <label className="mb-1.5 block text-xs font-medium text-slate-700 dark:text-slate-300">
              Form Input Mode (Paste Behavior)
            </label>
            <div className="grid grid-cols-2 gap-1 rounded-lg bg-slate-100 p-1 dark:bg-[#090B10]">
              <button
                type="button"
                onClick={() => setInputMode('typing')}
                className={`inline-flex items-center justify-center gap-1 rounded-md py-1 text-xs font-medium transition-colors ${
                  inputMode === 'typing'
                    ? 'bg-emerald-600 text-white shadow-xs'
                    : 'text-slate-600 hover:text-slate-900 dark:text-slate-400 dark:hover:text-slate-100'
                }`}
              >
                <Keyboard className="h-3 w-3" />
                Typing
              </button>
              <button
                type="button"
                onClick={() => setInputMode('paste')}
                className={`inline-flex items-center justify-center gap-1 rounded-md py-1 text-xs font-medium transition-colors ${
                  inputMode === 'paste'
                    ? 'bg-blue-600 text-white shadow-xs'
                    : 'text-slate-600 hover:text-slate-900 dark:text-slate-400 dark:hover:text-slate-100'
                }`}
              >
                <Clipboard className="h-3 w-3" />
                Paste
              </button>
            </div>
          </div>

          <div className="md:col-span-2">
            <label className="mb-1.5 block text-xs font-medium text-slate-700 dark:text-slate-300">
              Speed (~{estimatedWpm} WPM)
            </label>
            <div className="grid grid-cols-3 gap-1 rounded-lg bg-slate-100 p-1 dark:bg-[#090B10]">
              {(['careful', 'natural', 'fast'] as const).map((preset) => (
                <button
                  key={preset}
                  type="button"
                  onClick={() => updatePreset(preset)}
                  className={`rounded-md py-1 text-xs font-medium capitalize transition-colors ${
                    config.speedPreset === preset
                      ? 'bg-white text-blue-600 shadow-xs dark:bg-[#171C2A] dark:text-blue-400'
                      : 'text-slate-600 hover:text-slate-900 dark:text-slate-400 dark:hover:text-slate-100'
                  }`}
                >
                  {preset}
                </button>
              ))}
            </div>
          </div>

          <div className="md:col-span-2">
            <label className="mb-1.5 block text-xs font-medium text-slate-700 dark:text-slate-300">
              Key Delay (ms)
            </label>
            <div className="flex h-9 items-center gap-1.5 font-mono text-xs tabular-nums">
              <input
                type="number"
                min={25}
                max={300}
                value={config.minDelayMs}
                onChange={(e) =>
                  setConfig((prev) => ({ ...prev, minDelayMs: Number(e.target.value) || 50 }))
                }
                className="h-9 w-1/2 rounded-lg border border-slate-300 bg-white px-2 text-center dark:border-[#242B3D] dark:bg-[#090B10]"
              />
              <span className="text-slate-400">-</span>
              <input
                type="number"
                min={40}
                max={500}
                value={config.maxDelayMs}
                onChange={(e) =>
                  setConfig((prev) => ({ ...prev, maxDelayMs: Number(e.target.value) || 150 }))
                }
                className="h-9 w-1/2 rounded-lg border border-slate-300 bg-white px-2 text-center dark:border-[#242B3D] dark:bg-[#090B10]"
              />
            </div>
          </div>

          <div className="md:col-span-2">
            <label className="mb-1.5 block text-xs font-medium text-slate-700 dark:text-slate-300">
              Typo Correction (%)
            </label>
            <select
              value={String(config.typoCorrectionRate)}
              onChange={(e) =>
                setConfig((prev) => ({ ...prev, typoCorrectionRate: Number(e.target.value) }))
              }
              className="h-9 w-full rounded-lg border border-slate-300 bg-white px-3 text-xs text-slate-900 dark:border-[#242B3D] dark:bg-[#090B10] dark:text-slate-100"
            >
              <option value="0">0% (Off)</option>
              <option value="0.02">2% (Realistic)</option>
              <option value="0.04">4% (Natural)</option>
              <option value="0.06">6% (Casual)</option>
            </select>
          </div>
        </div>

        {/* Live Telemetry Strip */}
        <div className="mt-4 flex flex-wrap items-center justify-between gap-3 rounded-lg border border-slate-200 bg-slate-50 px-4 py-2.5 text-xs dark:border-[#1E2433] dark:bg-[#090B10]">
          <div className="flex items-center gap-2 text-slate-700 dark:text-slate-300">
            <Keyboard className="h-4 w-4 text-blue-600 dark:text-blue-400" />
            <span>{statusMessage || 'Edit source values below and press Start Human Typing Fill.'}</span>
          </div>
          <div className="flex items-center gap-4 font-mono text-[11px] text-slate-500 tabular-nums dark:text-slate-400">
            <span>Typed: {charsTyped}</span>
            <span>Typos fixed: {typosCorrected}</span>
            <span>Last interval: {lastDelayMs ? `${lastDelayMs}ms` : '--'}</span>
          </div>
        </div>
      </div>

      {/* Form Source vs Live Human-Typed Output */}
      <div className="grid grid-cols-1 gap-6 lg:grid-cols-2">
        <div className="rounded-xl border border-slate-200 bg-white p-6 dark:border-[#1E2433] dark:bg-[#10141F]">
          <h3 className="mb-4 font-display text-sm font-semibold text-slate-900 dark:text-white">
            1. Form Data to Type (Editable)
          </h3>
          <div className="space-y-3.5">
            {fields.map((field) => (
              <div key={field.id}>
                <label className="mb-1 block text-xs font-medium text-slate-700 dark:text-slate-300">
                  {field.label}
                </label>
                <input
                  type="text"
                  disabled={isRunning}
                  value={field.sourceText}
                  onChange={(e) => {
                    const val = e.target.value;
                    setFields((prev) =>
                      prev.map((f) => (f.id === field.id ? { ...f, sourceText: val } : f)),
                    );
                  }}
                  className="h-9 w-full rounded-lg border border-slate-300 bg-white px-3 text-xs text-slate-900 focus:border-blue-600 focus:outline-none disabled:opacity-60 dark:border-[#242B3D] dark:bg-[#090B10] dark:text-slate-100"
                />
              </div>
            ))}
          </div>
        </div>

        <div className="rounded-xl border border-slate-200 bg-white p-6 dark:border-[#1E2433] dark:bg-[#10141F]">
          <div className="mb-4 flex flex-wrap items-center justify-between gap-2">
            <h3 className="font-display text-sm font-semibold text-slate-900 dark:text-white">
              2. Live Target Form (Paste Here to Test {inputMode === 'typing' ? 'Typing' : 'Paste'} Mode)
            </h3>
            <span
              className={`rounded-md px-2 py-0.5 text-[10px] font-semibold ${
                inputMode === 'typing'
                  ? 'bg-emerald-500/10 text-emerald-600 dark:text-emerald-400'
                  : 'bg-blue-500/10 text-blue-600 dark:text-blue-400'
              }`}
            >
              {inputMode === 'typing' ? 'Ctrl+V → Auto-Types' : 'Ctrl+V → Instant Paste'}
            </span>
          </div>
          <div className="space-y-3.5">
            {fields.map((field) => {
              const isFocused = activeFieldId === field.id;
              return (
                <div key={field.id}>
                  <div className="mb-1 flex items-center justify-between">
                    <label className="text-xs font-medium text-slate-700 dark:text-slate-300">
                      {field.label}
                    </label>
                    {isFocused && (
                      <span className="font-mono text-[11px] font-medium text-blue-600 dark:text-blue-400">
                        Typing...
                      </span>
                    )}
                  </div>
                  <input
                    type="text"
                    disabled={isRunning && activeFieldId !== field.id}
                    value={field.typedValue}
                    onChange={(e) => {
                      if (isRunning) return;
                      const val = e.target.value;
                      setFields((prev) =>
                        prev.map((f) => (f.id === field.id ? { ...f, typedValue: val } : f)),
                      );
                    }}
                    onPaste={(e) => handleTargetFieldPaste(e, field.id)}
                    placeholder={
                      inputMode === 'typing'
                        ? 'Paste text (Ctrl+V) here to auto-type char-by-char...'
                        : 'Paste text (Ctrl+V) here for instant paste...'
                    }
                    className={`h-9 w-full rounded-lg border px-3 text-xs transition-colors focus:border-blue-600 focus:outline-none ${
                      isFocused
                        ? 'border-blue-600 bg-blue-50/40 text-slate-900 dark:border-blue-500 dark:bg-blue-950/20 dark:text-white'
                        : 'border-slate-200 bg-slate-50 text-slate-900 dark:border-[#1E2433] dark:bg-[#090B10] dark:text-slate-100'
                    }`}
                  />
                </div>
              );
            })}
          </div>
        </div>
      </div>
    </div>
  );
}
