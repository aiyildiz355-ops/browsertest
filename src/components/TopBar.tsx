import React from 'react';
import { Video, Square } from 'lucide-react';

export type WorkbenchTab =
  | 'browser'
  | 'scraper'
  | 'scripts'
  | 'extensions'
  | 'automation'
  | 'loadtest'
  | 'privacy'
  | 'profiles'
  | 'plugins'
  | 'recordings'
  | 'export';

interface TopBarProps {
  activeTab: WorkbenchTab;
  onSelectTab: (tab: WorkbenchTab) => void;
  isVideoRecording: boolean;
  recordingDurationSec: number;
  onToggleVideoRecording: () => void;
}

const TOP_LINKS: Array<{ id: WorkbenchTab; label: string }> = [
  { id: 'browser', label: 'Browser' },
  { id: 'scraper', label: 'Data Scraper' },
  { id: 'scripts', label: 'Script Guard' },
  { id: 'automation', label: 'Automation' },
  { id: 'loadtest', label: 'Load Test' },
];

export const TopBar: React.FC<TopBarProps> = ({
  activeTab,
  onSelectTab,
  isVideoRecording,
  recordingDurationSec,
  onToggleVideoRecording,
}) => {
  const formatTime = (sec: number) => {
    const m = Math.floor(sec / 60);
    const s = sec % 60;
    return `${String(m).padStart(2, '0')}:${String(s).padStart(2, '0')}`;
  };

  return (
    <header className="h-14 shrink-0 border-b border-slate-200 dark:border-slate-800 bg-white dark:bg-slate-950 px-4 lg:px-6 flex items-center justify-between gap-8">
      <button
        type="button"
        onClick={() => onSelectTab('browser')}
        className="font-display text-lg font-bold tracking-tight text-slate-900 dark:text-slate-100 whitespace-nowrap shrink-0 focus-visible:outline-2 focus-visible:outline-blue-600 rounded"
      >
        PrismQA
      </button>

      <nav aria-label="Primary sections" className="hidden md:flex items-center gap-6 overflow-x-auto">
        {TOP_LINKS.map((link) => {
          const active = activeTab === link.id;
          return (
            <button
              key={link.id}
              type="button"
              onClick={() => onSelectTab(link.id)}
              className={`py-1.5 text-sm font-medium whitespace-nowrap shrink-0 border-b-2 transition-colors ${
                active
                  ? 'border-blue-600 text-slate-950 dark:text-white'
                  : 'border-transparent text-slate-600 dark:text-slate-400 hover:text-slate-900 dark:hover:text-slate-200'
              }`}
            >
              {link.label}
            </button>
          );
        })}
      </nav>

      <div className="flex items-center shrink-0">
        <button
          type="button"
          onClick={onToggleVideoRecording}
          className={`inline-flex items-center gap-2 px-4 py-2 rounded-lg text-xs font-semibold whitespace-nowrap shrink-0 transition-colors focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-blue-600 ${
            isVideoRecording
              ? 'bg-red-600 hover:bg-red-700 text-white'
              : 'bg-blue-600 hover:bg-blue-700 text-white'
          }`}
        >
          {isVideoRecording ? (
            <>
              <Square className="w-3.5 h-3.5 fill-current" aria-hidden="true" />
              <span className="tabular-nums">Stop Video ({formatTime(recordingDurationSec)})</span>
            </>
          ) : (
            <>
              <Video className="w-3.5 h-3.5" aria-hidden="true" />
              <span>Record Session</span>
            </>
          )}
        </button>
      </div>
    </header>
  );
};
