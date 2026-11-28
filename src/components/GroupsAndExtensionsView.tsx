import React, { useState } from 'react';
import { FolderPlus, Puzzle, Trash2 } from 'lucide-react';
import type { BrowserProfile, ExtensionItem, ProfileGroup } from '../types/profile';

interface GroupsViewProps {
  groups: ProfileGroup[];
  profiles: BrowserProfile[];
  onCreateGroup: (name: string, description: string) => Promise<void>;
  onDeleteGroup: (id: string) => Promise<void>;
}

export function GroupsView({
  groups,
  profiles,
  onCreateGroup,
  onDeleteGroup,
}: GroupsViewProps) {
  const [name, setName] = useState('');
  const [description, setDescription] = useState('');
  const [submitting, setSubmitting] = useState(false);

  const handleCreate = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!name.trim()) return;
    setSubmitting(true);
    try {
      await onCreateGroup(name.trim(), description.trim());
      setName('');
      setDescription('');
    } finally {
      setSubmitting(false);
    }
  };

  return (
    <div className="space-y-6">
      <form
        onSubmit={handleCreate}
        className="flex flex-wrap items-end gap-3 rounded-xl border border-slate-200 bg-white p-6 dark:border-[#1E2433] dark:bg-[#10141F]"
      >
        <div className="min-w-[200px] flex-1">
          <label className="mb-1 block text-xs font-medium text-slate-700 dark:text-slate-300">
            Group Name *
          </label>
          <input
            type="text"
            required
            value={name}
            onChange={(e) => setName(e.target.value)}
            placeholder="e.g., E-Commerce EU"
            className="h-9 w-full rounded-lg border border-slate-300 bg-white px-3 text-xs text-slate-900 focus:border-blue-600 focus:outline-none dark:border-[#242B3D] dark:bg-[#090B10] dark:text-slate-100"
          />
        </div>
        <div className="min-w-[240px] flex-[2]">
          <label className="mb-1 block text-xs font-medium text-slate-700 dark:text-slate-300">
            Description
          </label>
          <input
            type="text"
            value={description}
            onChange={(e) => setDescription(e.target.value)}
            placeholder="Team or regional scope"
            className="h-9 w-full rounded-lg border border-slate-300 bg-white px-3 text-xs text-slate-900 focus:border-blue-600 focus:outline-none dark:border-[#242B3D] dark:bg-[#090B10] dark:text-slate-100"
          />
        </div>
        <button
          type="submit"
          disabled={submitting}
          className="inline-flex h-9 items-center gap-1.5 rounded-lg bg-blue-600 px-4 text-xs font-semibold text-white hover:bg-blue-700 disabled:opacity-50 whitespace-nowrap shrink-0"
        >
          <FolderPlus className="h-3.5 w-3.5" />
          Add Group
        </button>
      </form>

      <div className="grid grid-cols-1 gap-4 md:grid-cols-2 lg:grid-cols-3">
        {groups.map((grp) => {
          const count = profiles.filter((p) => !p.trashed && p.groupId === grp.id).length;
          return (
            <div
              key={grp.id}
              className="flex flex-col justify-between rounded-xl border border-slate-200 bg-white p-5 dark:border-[#1E2433] dark:bg-[#10141F]"
            >
              <div>
                <div className="flex items-start justify-between gap-2">
                  <h4 className="font-display text-sm font-semibold text-slate-900 dark:text-white">
                    {grp.name}
                  </h4>
                  {groups.length > 1 && (
                    <button
                      type="button"
                      onClick={() => onDeleteGroup(grp.id)}
                      className="rounded p-1 text-slate-400 hover:bg-red-50 hover:text-red-700 dark:hover:bg-red-950/40 dark:hover:text-red-400"
                      title="Delete group"
                    >
                      <Trash2 className="h-3.5 w-3.5" />
                    </button>
                  )}
                </div>
                <p className="mt-1.5 text-xs text-slate-500 dark:text-slate-400">
                  {grp.description || 'No description provided.'}
                </p>
              </div>
              <div className="mt-4 border-t border-slate-100 pt-3 text-xs font-medium text-slate-700 tabular-nums dark:border-[#1E2433] dark:text-slate-300">
                {count} active profile{count === 1 ? '' : 's'}
              </div>
            </div>
          );
        })}
      </div>
    </div>
  );
}

interface ExtensionsViewProps {
  extensions: ExtensionItem[];
  profiles: BrowserProfile[];
}

export function ExtensionsView({ extensions, profiles }: ExtensionsViewProps) {
  return (
    <div className="grid grid-cols-1 gap-4 md:grid-cols-2">
      {extensions.map((ext) => {
        const usedBy = profiles.filter(
          (p) => !p.trashed && p.extensions.includes(ext.id),
        ).length;
        return (
          <div
            key={ext.id}
            className="flex items-start gap-4 rounded-xl border border-slate-200 bg-white p-5 dark:border-[#1E2433] dark:bg-[#10141F]"
          >
            <div className="rounded-lg border border-slate-200 bg-slate-50 p-2.5 text-blue-600 dark:border-[#242B3D] dark:bg-[#090B10] dark:text-blue-400">
              <Puzzle className="h-5 w-5" />
            </div>
            <div className="flex-1">
              <div className="flex items-center justify-between gap-2">
                <h4 className="font-display text-sm font-semibold text-slate-900 dark:text-white">
                  {ext.name}
                </h4>
                <span className="font-mono text-xs text-slate-500 dark:text-slate-400">
                  v{ext.version}
                </span>
              </div>
              <p className="mt-1 text-xs text-slate-600 dark:text-slate-400">{ext.description}</p>
              <div className="mt-2.5 flex items-center gap-2 text-[11px] text-slate-500 tabular-nums dark:text-slate-400">
                <span>{ext.category}</span>
                <span aria-hidden="true">·</span>
                <span>
                  Assigned to {usedBy} profile{usedBy === 1 ? '' : 's'}
                </span>
              </div>
            </div>
          </div>
        );
      })}
    </div>
  );
}
