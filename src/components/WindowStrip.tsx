import React, { useState } from 'react';
import { Minus, Square, X, Check, Copy, RefreshCw, Download, Loader2 } from 'lucide-react';
import { ServerStatus, UpdateState } from '../types';

interface WindowStripProps {
  appVersion: string;
  serverStatus: ServerStatus | null;
  updateState: UpdateState | null;
  installingUpdate: boolean;
  isMaximized: boolean;
  onCopyIp: () => void;
  onDownloadUpdate: () => void;
  onInstallUpdate: () => void;
}

/**
 * Minimal frameless top window chrome (38px).
 * Gives full drag surface along the top edge with restrained live server telemetry and crisp window controls.
 */
export const WindowStrip: React.FC<WindowStripProps> = ({
  appVersion,
  serverStatus,
  updateState,
  installingUpdate,
  isMaximized,
  onCopyIp,
  onDownloadUpdate,
  onInstallUpdate
}) => {
  const [copied, setCopied] = useState(false);
  const players = serverStatus?.server?.players ?? 0;
  const activeLaunchers = serverStatus?.activeLaunchers ?? 0;

  const handleCopy = () => {
    onCopyIp();
    setCopied(true);
    setTimeout(() => setCopied(false), 1600);
  };

  return (
    <header className="mw-drag relative z-30 h-[40px] shrink-0 px-5 flex items-center justify-between select-none">
      {/* Left: Ultra-minimal brand breadcrumb */}
      <div className="flex items-center gap-2.5 text-[11px] font-semibold tracking-wider text-slate-500">
        <span className="text-slate-300 font-extrabold tracking-[0.14em]">MOONWEEL</span>
        <span className="text-slate-600">/</span>
        <span className="tabular-nums text-slate-400">v{appVersion}</span>
      </div>

      {/* Right: Restrained live server pill + update action + native window controls */}
      <div className="mw-no-drag flex items-center gap-2">
        {updateState?.phase === 'ready' && (
          <button
            type="button"
            disabled={installingUpdate}
            onClick={onInstallUpdate}
            className="h-7 px-3 rounded-full bg-emerald-500/18 hover:bg-emerald-500/28 border border-emerald-400/45 text-emerald-200 text-[11px] font-bold inline-flex items-center gap-1.5 transition-colors disabled:opacity-60"
          >
            <RefreshCw className={`w-3 h-3 ${installingUpdate ? 'animate-spin' : ''}`} />
            {installingUpdate ? 'Başlatılıyor...' : `v${updateState.latestVersion} Güncelle`}
          </button>
        )}

        {updateState?.phase === 'available' && (
          <button
            type="button"
            onClick={onDownloadUpdate}
            className="h-7 px-3 rounded-full bg-sky-500/15 hover:bg-sky-500/25 border border-sky-400/40 text-sky-200 text-[11px] font-bold inline-flex items-center gap-1.5 transition-colors"
          >
            <Download className="w-3 h-3" />
            v{updateState.latestVersion} İndir
          </button>
        )}

        {updateState?.phase === 'downloading' && (
          <span className="h-7 px-3 rounded-full bg-white/[0.04] border border-white/10 text-sky-200 text-[11px] font-semibold inline-flex items-center gap-1.5 tabular-nums">
            <Loader2 className="w-3 h-3 animate-spin text-accent" />
            %{updateState.percent}
          </span>
        )}

        <button
          type="button"
          onClick={handleCopy}
          title="Sunucu adresini kopyala"
          className="h-7 px-2.5 rounded-full bg-white/[0.035] hover:bg-white/[0.07] border border-white/[0.08] text-[11px] font-semibold text-slate-300 inline-flex items-center gap-2 transition-colors tabular-nums"
        >
          <span className="inline-flex items-center gap-1.5">
            <span className={`w-1.5 h-1.5 rounded-full ${players > 0 ? 'bg-emerald-400' : 'bg-slate-500'}`} />
            <span className="text-white font-bold">{players}</span>
          </span>
          {activeLaunchers > 0 && (
            <>
              <span className="text-slate-600">·</span>
              <span className="inline-flex items-center gap-1 text-sky-300 font-bold">
                <span className="w-3.5 h-3.5 rounded-[3px] bg-sky-400/20 border border-sky-400/45 text-[8.5px] font-black text-sky-200 inline-flex items-center justify-center">
                  M
                </span>
                {activeLaunchers}
              </span>
            </>
          )}
          <span className="text-slate-600 hidden sm:inline">·</span>
          <span className="hidden sm:inline text-slate-400">moonweel.net</span>
          {copied ? <Check className="w-3 h-3 text-emerald-400" /> : <Copy className="w-3 h-3 text-slate-500" />}
        </button>

        <div className="flex items-center ml-1">
          <button
            type="button"
            onClick={() => window.moonweel.minimize()}
            className="w-8 h-7 rounded-md text-slate-400 hover:text-white hover:bg-white/[0.07] flex items-center justify-center transition-colors"
            title="Küçült"
          >
            <Minus className="w-3.5 h-3.5" />
          </button>
          <button
            type="button"
            onClick={() => window.moonweel.toggleMaximize()}
            className="w-8 h-7 rounded-md text-slate-400 hover:text-white hover:bg-white/[0.07] flex items-center justify-center transition-colors"
            title={isMaximized ? 'Pencereyi Geri Yükle' : 'Ekranı Kapla'}
          >
            <Square className="w-3 h-3" />
          </button>
          <button
            type="button"
            onClick={() => window.moonweel.close()}
            className="w-8 h-7 rounded-md text-slate-400 hover:text-white hover:bg-rose-500/80 flex items-center justify-center transition-colors"
            title="Kapat"
          >
            <X className="w-3.5 h-3.5" />
          </button>
        </div>
      </div>
    </header>
  );
};
