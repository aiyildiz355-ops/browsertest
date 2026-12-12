import React, { useEffect, useRef, useState } from 'react';
import {
  ArrowLeft,
  ArrowRight,
  RotateCw,
  Circle,
  Square,
  Save,
  ShieldAlert,
  Play,
  ExternalLink,
  Plus,
  X,
  AppWindow,
} from 'lucide-react';
import { SANDBOX_TARGETS, VIEWPORT_PRESETS } from '../shared/defaults';
import type { BrowserProfile, BrowserTabInfo } from '../shared/types';
import type { BrowserRuntimeStatus, ScreencastFrame } from '../hooks/useWorkbenchSocket';

interface BrowserViewportProps {
  profile: BrowserProfile;
  browserStatus: BrowserRuntimeStatus;
  latestFrame: ScreencastFrame | null;
  challengePaused: { selector: string; url: string } | null;
  canvasRef: React.RefObject<HTMLCanvasElement | null>;
  isPopout?: boolean;
  onNavigate: (url: string) => void;
  onBrowserAction: (action: 'back' | 'forward' | 'reload' | 'restart' | 'resume-challenge' | 'stop-automation') => void;
  onCreateTab: (url?: string) => void;
  onActivateTab: (tabId: string) => void;
  onCloseTab: (tabId: string) => void;
  onToggleMacroRecord: () => void;
  onSaveSession: () => void;
  onChangeViewport: (width: number, height: number) => void;
  sendMouse: (payload: {
    type: 'mouseMoved' | 'mousePressed' | 'mouseReleased' | 'mouseWheel';
    x: number;
    y: number;
    button?: 'left' | 'right' | 'middle';
    clickCount?: number;
    deltaX?: number;
    deltaY?: number;
  }) => void;
  sendKey: (payload: { type: 'keyDown' | 'keyUp' | 'char'; key: string; code?: string; text?: string }) => void;
}

export const BrowserViewport: React.FC<BrowserViewportProps> = ({
  profile,
  browserStatus,
  latestFrame,
  challengePaused,
  canvasRef,
  isPopout = false,
  onNavigate,
  onBrowserAction,
  onCreateTab,
  onActivateTab,
  onCloseTab,
  onToggleMacroRecord,
  onSaveSession,
  onChangeViewport,
  sendMouse,
  sendKey,
}) => {
  const [urlInput, setUrlInput] = useState(browserStatus.currentUrl || '/sandbox/shop');
  const lastMoveSentRef = useRef(0);

  useEffect(() => {
    if (browserStatus.currentUrl && browserStatus.currentUrl !== 'about:blank') {
      setUrlInput(browserStatus.currentUrl);
    }
  }, [browserStatus.currentUrl]);

  useEffect(() => {
    const canvas = canvasRef.current;
    if (!canvas || !latestFrame?.data) return;
    const ctx = canvas.getContext('2d');
    if (!ctx) return;

    const img = new Image();
    img.onload = () => {
      if (canvas.width !== profile.viewportWidth || canvas.height !== profile.viewportHeight) {
        canvas.width = profile.viewportWidth;
        canvas.height = profile.viewportHeight;
      }
      ctx.drawImage(img, 0, 0, canvas.width, canvas.height);
    };
    img.src = `data:image/jpeg;base64,${latestFrame.data}`;
  }, [latestFrame, profile.viewportWidth, profile.viewportHeight, canvasRef]);

  const toViewportCoords = (e: React.MouseEvent<HTMLCanvasElement>) => {
    const canvas = canvasRef.current;
    if (!canvas) return { x: 0, y: 0 };
    const rect = canvas.getBoundingClientRect();
    const scaleX = profile.viewportWidth / Math.max(1, rect.width);
    const scaleY = profile.viewportHeight / Math.max(1, rect.height);
    return {
      x: Math.max(0, Math.min(profile.viewportWidth, (e.clientX - rect.left) * scaleX)),
      y: Math.max(0, Math.min(profile.viewportHeight, (e.clientY - rect.top) * scaleY)),
    };
  };

  const handleSubmitUrl = (e: React.FormEvent) => {
    e.preventDefault();
    onNavigate(urlInput);
  };

  const handleKeyDown = (e: React.KeyboardEvent<HTMLCanvasElement>) => {
    e.preventDefault();
    if (e.key.length === 1 && !e.ctrlKey && !e.metaKey && !e.altKey) {
      sendKey({ type: 'keyDown', key: e.key, code: e.code });
      sendKey({ type: 'char', key: e.key, text: e.key });
    } else {
      sendKey({ type: 'keyDown', key: e.key, code: e.code });
    }
  };

  const handleKeyUp = (e: React.KeyboardEvent<HTMLCanvasElement>) => {
    e.preventDefault();
    sendKey({ type: 'keyUp', key: e.key, code: e.code });
  };

  const currentPresetValue = `${profile.viewportWidth}x${profile.viewportHeight}`;
  const tabs: BrowserTabInfo[] =
    browserStatus.tabs && browserStatus.tabs.length > 0
      ? browserStatus.tabs
      : [{ id: 'tab-default', url: browserStatus.currentUrl, title: 'Active Tab', active: true }];

  return (
    <section
      aria-label="Built-in Chromium Browser"
      className="border border-slate-200 dark:border-slate-800 rounded-xl bg-white dark:bg-slate-900 overflow-hidden flex flex-col"
    >
      {/* Chromium Tab Strip */}
      <div className="px-2.5 pt-2 border-b border-slate-200 dark:border-slate-800 bg-slate-100 dark:bg-slate-950 flex items-center justify-between gap-2 overflow-x-auto">
        <div className="flex items-center gap-1 min-w-0 overflow-x-auto" role="tablist" aria-label="Chromium browser tabs">
          {tabs.map((tab, idx) => (
            <div
              key={tab.id}
              role="tab"
              aria-selected={tab.active}
              className={`group flex items-center gap-1.5 px-3 py-1.5 rounded-t-lg border border-b-0 text-xs max-w-[200px] shrink-0 transition-colors ${
                tab.active
                  ? 'bg-white dark:bg-slate-900 border-slate-300 dark:border-slate-700 text-slate-900 dark:text-slate-100 font-semibold'
                  : 'bg-slate-200/70 dark:bg-slate-900/40 border-transparent text-slate-600 dark:text-slate-400 hover:bg-slate-200 dark:hover:bg-slate-800'
              }`}
            >
              <button
                type="button"
                onClick={() => onActivateTab(tab.id)}
                className="truncate text-left flex-1 focus-visible:outline-none"
                title={tab.url}
              >
                {tab.title && tab.title !== 'about:blank' ? tab.title : `Tab ${idx + 1}`}
              </button>
              {tabs.length > 1 && (
                <button
                  type="button"
                  onClick={() => onCloseTab(tab.id)}
                  aria-label={`Close tab ${tab.title || idx + 1}`}
                  className="p-0.5 rounded hover:bg-slate-300 dark:hover:bg-slate-700 text-slate-500 hover:text-slate-900 dark:hover:text-slate-100 shrink-0"
                >
                  <X className="w-3 h-3" />
                </button>
              )}
            </div>
          ))}
          <button
            type="button"
            onClick={() => onCreateTab('/sandbox/shop')}
            aria-label="Open new browser tab"
            data-testid="new-browser-tab-btn"
            className="inline-flex items-center gap-1 px-2.5 py-1.5 rounded-t-lg text-xs font-medium text-slate-600 dark:text-slate-300 hover:bg-slate-200 dark:hover:bg-slate-800 whitespace-nowrap shrink-0"
          >
            <Plus className="w-3.5 h-3.5" aria-hidden="true" />
            <span>New Tab</span>
          </button>
        </div>

        {!isPopout && (
          <a
            href="/?popout=1"
            target="_blank"
            rel="noopener noreferrer"
            data-testid="open-new-window-link"
            className="inline-flex items-center gap-1.5 px-2.5 py-1 mb-1 rounded-md border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-900 text-xs font-medium text-slate-700 dark:text-slate-200 hover:bg-slate-100 dark:hover:bg-slate-800 whitespace-nowrap shrink-0"
          >
            <AppWindow className="w-3.5 h-3.5" aria-hidden="true" />
            <span>Open in New Window</span>
          </a>
        )}
      </div>

      {/* Browser Address & Controls Bar */}
      <div className="p-2.5 border-b border-slate-200 dark:border-slate-800 bg-slate-50 dark:bg-slate-950/70 flex flex-wrap items-center gap-2">
        <div className="flex items-center gap-1">
          <button
            type="button"
            onClick={() => onBrowserAction('back')}
            aria-label="Browser Back"
            className="p-2 rounded-lg border border-slate-200 dark:border-slate-800 bg-white dark:bg-slate-900 text-slate-700 dark:text-slate-300 hover:bg-slate-100 dark:hover:bg-slate-800"
          >
            <ArrowLeft className="w-3.5 h-3.5" />
          </button>
          <button
            type="button"
            onClick={() => onBrowserAction('forward')}
            aria-label="Browser Forward"
            className="p-2 rounded-lg border border-slate-200 dark:border-slate-800 bg-white dark:bg-slate-900 text-slate-700 dark:text-slate-300 hover:bg-slate-100 dark:hover:bg-slate-800"
          >
            <ArrowRight className="w-3.5 h-3.5" />
          </button>
          <button
            type="button"
            onClick={() => onBrowserAction('reload')}
            aria-label="Reload Page"
            className="p-2 rounded-lg border border-slate-200 dark:border-slate-800 bg-white dark:bg-slate-900 text-slate-700 dark:text-slate-300 hover:bg-slate-100 dark:hover:bg-slate-800"
          >
            <RotateCw className="w-3.5 h-3.5" />
          </button>
        </div>

        <form onSubmit={handleSubmitUrl} className="flex-1 min-w-[200px] flex items-center gap-1.5">
          <label htmlFor="browser-address-bar" className="sr-only">
            Target URL
          </label>
          <input
            id="browser-address-bar"
            type="text"
            value={urlInput}
            onChange={(e) => setUrlInput(e.target.value)}
            placeholder="Enter https://... or /sandbox/shop"
            className="flex-1 rounded-lg border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-900 px-3 py-1.5 text-xs font-mono text-slate-900 dark:text-slate-100 focus-visible:outline-2 focus-visible:outline-blue-600"
          />
          <button
            type="submit"
            className="px-3 py-1.5 rounded-lg bg-slate-900 dark:bg-slate-100 text-white dark:text-slate-900 text-xs font-semibold whitespace-nowrap shrink-0 hover:opacity-90"
          >
            Go
          </button>
        </form>

        <div className="flex flex-wrap items-center gap-1.5">
          <label htmlFor="viewport-preset-select" className="sr-only">
            Viewport preset
          </label>
          <select
            id="viewport-preset-select"
            value={currentPresetValue}
            onChange={(e) => {
              const [w, h] = e.target.value.split('x').map(Number);
              if (w && h) onChangeViewport(w, h);
            }}
            className="rounded-lg border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-900 px-2.5 py-1.5 text-xs text-slate-700 dark:text-slate-200"
          >
            {VIEWPORT_PRESETS.map((v) => (
              <option key={v.id} value={`${v.width}x${v.height}`}>
                {v.label}
              </option>
            ))}
          </select>

          <button
            type="button"
            onClick={onToggleMacroRecord}
            className={`inline-flex items-center gap-1.5 px-3 py-1.5 rounded-lg border text-xs font-medium whitespace-nowrap shrink-0 transition-colors ${
              browserStatus.isMacroRecording
                ? 'border-red-500 bg-red-600 text-white'
                : 'border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-900 text-slate-700 dark:text-slate-200 hover:bg-slate-100 dark:hover:bg-slate-800'
            }`}
          >
            {browserStatus.isMacroRecording ? (
              <>
                <Square className="w-3 h-3 fill-current" aria-hidden="true" />
                <span>Stop Macro</span>
              </>
            ) : (
              <>
                <Circle className="w-3 h-3 text-red-500 fill-red-500" aria-hidden="true" />
                <span>Record Macro</span>
              </>
            )}
          </button>

          <button
            type="button"
            onClick={onSaveSession}
            className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-lg border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-900 text-slate-700 dark:text-slate-200 hover:bg-slate-100 dark:hover:bg-slate-800 text-xs font-medium whitespace-nowrap shrink-0"
          >
            <Save className="w-3.5 h-3.5" aria-hidden="true" />
            <span>Save Session</span>
          </button>
        </div>
      </div>

      {/* Sandbox Target Shortcuts */}
      <div className="px-3 py-1.5 border-b border-slate-200 dark:border-slate-800 bg-slate-50/50 dark:bg-slate-900 flex items-center justify-between gap-4 overflow-x-auto">
        <div className="flex items-center gap-3 text-xs">
          <span className="text-slate-500 dark:text-slate-400 whitespace-nowrap shrink-0">Built-in Targets:</span>
          {SANDBOX_TARGETS.map((t) => (
            <button
              key={t.id}
              type="button"
              onClick={() => {
                setUrlInput(t.path);
                onNavigate(t.path);
              }}
              className="inline-flex items-center gap-1 text-blue-600 dark:text-blue-400 hover:underline whitespace-nowrap shrink-0 font-medium"
            >
              <span>{t.label}</span>
              <ExternalLink className="w-3 h-3" aria-hidden="true" />
            </button>
          ))}
        </div>
        <div className="text-xs text-slate-500 dark:text-slate-400 whitespace-nowrap shrink-0 tabular-nums">
          WebRTC: {profile.webrtcMode} · {profile.fingerprint.enabled ? 'Fingerprint Spoof On' : 'Native Fingerprint'}
        </div>
      </div>

      {/* Challenge Pause Alert Banner */}
      {challengePaused && (
        <div
          role="alert"
          className="px-4 py-2.5 bg-amber-50 dark:bg-amber-950/60 border-b border-amber-300 dark:border-amber-800 flex flex-wrap items-center justify-between gap-3"
        >
          <div className="flex items-center gap-2 text-xs text-amber-900 dark:text-amber-200">
            <ShieldAlert className="w-4 h-4 shrink-0 text-amber-600 dark:text-amber-400" aria-hidden="true" />
            <span>
              Automation paused at challenge gate ({challengePaused.selector}). Complete manual verification in the
              viewport below, then resume.
            </span>
          </div>
          <div className="flex items-center gap-2">
            <button
              type="button"
              onClick={() => onBrowserAction('resume-challenge')}
              className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-lg bg-emerald-600 hover:bg-emerald-700 text-white text-xs font-semibold whitespace-nowrap"
            >
              <Play className="w-3 h-3 fill-current" aria-hidden="true" />
              <span>Resume Automation</span>
            </button>
            <button
              type="button"
              onClick={() => onBrowserAction('stop-automation')}
              className="px-3 py-1.5 rounded-lg border border-amber-400 dark:border-amber-700 text-xs font-medium text-amber-900 dark:text-amber-200 whitespace-nowrap"
            >
              Abort
            </button>
          </div>
        </div>
      )}

      {/* Interactive Chromium Screencast Viewport */}
      <div
        className={`bg-slate-950 flex items-center justify-center p-3 overflow-auto ${
          isPopout ? 'flex-1 min-h-[540px]' : 'min-h-[360px] max-h-[540px]'
        }`}
      >
        <div className="relative border border-slate-800 rounded-lg overflow-hidden bg-slate-900 shadow-sm">
          {!latestFrame && (
            <div className="w-[640px] max-w-full h-[360px] flex flex-col items-center justify-center text-slate-400 text-xs gap-2 p-6 text-center">
              <span>{browserStatus.running ? 'Rendering live Chromium viewport...' : 'Starting Chromium engine...'}</span>
              <button
                type="button"
                onClick={() => onBrowserAction('restart')}
                className="px-3 py-1.5 rounded-lg border border-slate-700 text-slate-200 hover:bg-slate-800 text-xs"
              >
                Relaunch Chromium
              </button>
            </div>
          )}
          <canvas
            ref={canvasRef}
            data-testid="chromium-viewport-canvas"
            tabIndex={0}
            aria-label="Interactive Chromium Browser Viewport"
            width={profile.viewportWidth}
            height={profile.viewportHeight}
            style={{
              display: latestFrame ? 'block' : 'none',
              maxWidth: '100%',
              maxHeight: isPopout ? '78vh' : '490px',
              width: 'auto',
              height: 'auto',
              cursor: 'pointer',
            }}
            onMouseMove={(e) => {
              const now = Date.now();
              if (now - lastMoveSentRef.current < 45) return;
              lastMoveSentRef.current = now;
              const { x, y } = toViewportCoords(e);
              sendMouse({ type: 'mouseMoved', x, y });
            }}
            onMouseDown={(e) => {
              e.currentTarget.focus();
              const { x, y } = toViewportCoords(e);
              sendMouse({ type: 'mousePressed', x, y, button: e.button === 2 ? 'right' : 'left', clickCount: 1 });
            }}
            onMouseUp={(e) => {
              const { x, y } = toViewportCoords(e);
              sendMouse({ type: 'mouseReleased', x, y, button: e.button === 2 ? 'right' : 'left', clickCount: 1 });
            }}
            onWheel={(e) => {
              const { x, y } = toViewportCoords(e);
              sendMouse({ type: 'mouseWheel', x, y, deltaX: e.deltaX, deltaY: e.deltaY });
            }}
            onKeyDown={handleKeyDown}
            onKeyUp={handleKeyUp}
            onContextMenu={(e) => e.preventDefault()}
          />
        </div>
      </div>
    </section>
  );
};
