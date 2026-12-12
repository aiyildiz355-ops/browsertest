import React from 'react';
import {
  Globe,
  Code2,
  Shield,
  Layers,
  Puzzle,
  Film,
  ArrowLeftRight,
  Lock,
  Unlock,
  Sun,
  Moon,
  WifiOff,
  Wifi,
  Database,
  FileCode2,
  Blocks,
  Activity,
} from 'lucide-react';
import type { WorkbenchTab } from './TopBar';
import type { BrowserProfile, VaultStateSummary } from '../shared/types';

interface SidebarNavProps {
  activeTab: WorkbenchTab;
  onSelectTab: (tab: WorkbenchTab) => void;
  profiles: BrowserProfile[];
  activeProfile: BrowserProfile;
  onActivateProfile: (id: string) => void;
  proxyPort: number;
  vault: VaultStateSummary;
  darkMode: boolean;
  onToggleDarkMode: () => void;
  onToggleOfflineMode: () => void;
  networkCount: number;
  scrapeCount: number;
  scriptEventsCount: number;
  extensionsCount: number;
  loadTestCount: number;
  recordingsCount: number;
}

const NAV_ITEMS: Array<{ id: WorkbenchTab; label: string; icon: React.ComponentType<{ className?: string }> }> = [
  { id: 'browser', label: 'Browser & Proxy', icon: Globe },
  { id: 'scraper', label: 'Data & Storage Scraper', icon: Database },
  { id: 'scripts', label: 'Script Build Guard', icon: FileCode2 },
  { id: 'extensions', label: 'Chromium Extensions', icon: Blocks },
  { id: 'automation', label: 'Macros & AI Tests', icon: Code2 },
  { id: 'loadtest', label: 'Load Testing', icon: Activity },
  { id: 'privacy', label: 'Privacy & Headers', icon: Shield },
  { id: 'profiles', label: 'Profiles & Vault', icon: Layers },
  { id: 'plugins', label: 'Proxy Plugins', icon: Puzzle },
  { id: 'recordings', label: 'Recordings', icon: Film },
  { id: 'export', label: 'Export & Import', icon: ArrowLeftRight },
];

export const SidebarNav: React.FC<SidebarNavProps> = ({
  activeTab,
  onSelectTab,
  profiles,
  activeProfile,
  onActivateProfile,
  proxyPort,
  vault,
  darkMode,
  onToggleDarkMode,
  onToggleOfflineMode,
  networkCount,
  scrapeCount,
  scriptEventsCount,
  extensionsCount,
  loadTestCount,
  recordingsCount,
}) => {
  return (
    <aside className="w-full lg:w-60 shrink-0 border-b lg:border-b-0 lg:border-r border-slate-200 dark:border-slate-800 bg-slate-50 dark:bg-slate-900/60 flex flex-col justify-between">
      <div className="p-3 space-y-4">
        <div>
          <label
            htmlFor="sidebar-profile-select"
            className="block text-xs font-medium text-slate-600 dark:text-slate-400 mb-1.5"
          >
            Active Browser Profile
          </label>
          <select
            id="sidebar-profile-select"
            value={activeProfile.id}
            onChange={(e) => onActivateProfile(e.target.value)}
            className="w-full rounded-lg border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-900 px-2.5 py-2 text-xs font-medium text-slate-900 dark:text-slate-100 focus-visible:outline-2 focus-visible:outline-blue-600"
          >
            {profiles.map((p) => (
              <option key={p.id} value={p.id}>
                {p.name}
              </option>
            ))}
          </select>
          <div className="mt-1.5 text-xs text-slate-500 dark:text-slate-400 tabular-nums flex items-center gap-1.5 truncate">
            <span>Proxy :{proxyPort || '—'}</span>
            <span aria-hidden="true">·</span>
            <span>{activeProfile.viewportWidth}×{activeProfile.viewportHeight}</span>
          </div>
        </div>

        <nav aria-label="Workbench navigation" className="flex lg:flex-col gap-1 overflow-x-auto pb-1 lg:pb-0">
          {NAV_ITEMS.map((item) => {
            const Icon = item.icon;
            const active = activeTab === item.id;
            let countText: string | null = null;
            if (item.id === 'browser' && networkCount > 0) countText = String(networkCount);
            else if (item.id === 'scraper' && scrapeCount > 0) countText = String(scrapeCount);
            else if (item.id === 'scripts' && scriptEventsCount > 0) countText = String(scriptEventsCount);
            else if (item.id === 'extensions' && extensionsCount > 0) countText = String(extensionsCount);
            else if (item.id === 'loadtest' && loadTestCount > 0) countText = String(loadTestCount);
            else if (item.id === 'recordings' && recordingsCount > 0) countText = String(recordingsCount);

            return (
              <button
                key={item.id}
                type="button"
                onClick={() => onSelectTab(item.id)}
                className={`flex items-center justify-between gap-2.5 px-3 py-2 rounded-lg text-xs font-medium whitespace-nowrap shrink-0 transition-colors ${
                  active
                    ? 'bg-blue-600 text-white'
                    : 'text-slate-700 dark:text-slate-300 hover:bg-slate-200/70 dark:hover:bg-slate-800'
                }`}
              >
                <span className="flex items-center gap-2.5">
                  <Icon className="w-4 h-4 shrink-0" aria-hidden="true" />
                  <span>{item.label}</span>
                </span>
                {countText && (
                  <span
                    className={`tabular-nums text-[11px] ${
                      active ? 'text-blue-100' : 'text-slate-500 dark:text-slate-400'
                    }`}
                  >
                    {countText}
                  </span>
                )}
              </button>
            );
          })}
        </nav>
      </div>

      <div className="hidden lg:block p-3 border-t border-slate-200 dark:border-slate-800 space-y-2">
        <div className="flex items-center justify-between text-xs text-slate-600 dark:text-slate-400 px-1">
          <span className="flex items-center gap-1.5">
            {vault.unlocked ? (
              <Unlock className="w-3.5 h-3.5 text-emerald-600 dark:text-emerald-400" aria-hidden="true" />
            ) : (
              <Lock className="w-3.5 h-3.5 text-amber-600 dark:text-amber-400" aria-hidden="true" />
            )}
            <span>{vault.unlocked ? 'Vault Encrypted' : 'Vault Locked'}</span>
          </span>
          <span className="tabular-nums text-[11px] text-slate-500">AES-256</span>
        </div>

        <div className="grid grid-cols-2 gap-1.5">
          <button
            type="button"
            onClick={onToggleOfflineMode}
            className={`flex items-center justify-center gap-1.5 px-2.5 py-2 rounded-lg border text-xs font-medium whitespace-nowrap transition-colors ${
              activeProfile.offlineMode
                ? 'border-amber-500/60 bg-amber-500/10 text-amber-700 dark:text-amber-300'
                : 'border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-900 text-slate-700 dark:text-slate-300 hover:bg-slate-100 dark:hover:bg-slate-800'
            }`}
          >
            {activeProfile.offlineMode ? (
              <WifiOff className="w-3.5 h-3.5" aria-hidden="true" />
            ) : (
              <Wifi className="w-3.5 h-3.5" aria-hidden="true" />
            )}
            <span>{activeProfile.offlineMode ? 'Offline' : 'Online'}</span>
          </button>

          <button
            type="button"
            onClick={onToggleDarkMode}
            aria-label={darkMode ? 'Switch to light theme' : 'Switch to dark theme'}
            className="flex items-center justify-center gap-1.5 px-2.5 py-2 rounded-lg border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-900 text-slate-700 dark:text-slate-300 hover:bg-slate-100 dark:hover:bg-slate-800 text-xs font-medium whitespace-nowrap transition-colors"
          >
            {darkMode ? <Sun className="w-3.5 h-3.5" aria-hidden="true" /> : <Moon className="w-3.5 h-3.5" aria-hidden="true" />}
            <span>{darkMode ? 'Light' : 'Dark'}</span>
          </button>
        </div>
      </div>
    </aside>
  );
};
