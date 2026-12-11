import React from 'react';
import {
  ChevronLeft,
  ChevronRight,
  Download,
  Minus,
  Square,
  Copy,
  X,
  Terminal,
  OctagonX,
  RefreshCw,
  ArrowDownCircle,
  Loader2
} from 'lucide-react';
import { AppLanguage, LaunchProgress, PageId, Profile, RunningInstance, UpdateState } from '../types';

interface TitleBarProps {
  page: PageId;
  language: AppLanguage;
  activeProfile: Profile;
  canGoBack: boolean;
  canGoForward: boolean;
  onBack: () => void;
  onForward: () => void;
  progress: LaunchProgress | null;
  updateState: UpdateState | null;
  modUpdateCount: number;
  running: RunningInstance[];
  profiles: Profile[];
  isMaximized: boolean;
  onDownloadUpdate: () => void;
  onInstallUpdate: () => void;
  onUpdateMods: () => void;
  onOpenLogs: (profileId: string) => void;
  onStopProfile: (profileId: string) => void;
  onGoHome: () => void;
}

const PAGE_LABELS_TR: Record<PageId, string> = {
  home: 'Ana Sayfa',
  instance: 'Profil',
  discover: 'İçerik Keşfet',
  skins: 'Skin Seçici',
  reward: 'Amethyst Key Ödülü',
  screenshots: 'Ekran Görüntüleri',
  panel: 'Client Paneli',
  settings: 'Ayarlar'
};

const PAGE_LABELS_EN: Record<PageId, string> = {
  home: 'Home',
  instance: 'Instance',
  discover: 'Discover',
  skins: 'Skin Selector',
  reward: 'Amethyst Key Reward',
  screenshots: 'Screenshots',
  panel: 'Client Panel',
  settings: 'Settings'
};

export const TitleBar: React.FC<TitleBarProps> = ({
  page,
  language,
  activeProfile,
  canGoBack,
  canGoForward,
  onBack,
  onForward,
  progress,
  updateState,
  modUpdateCount,
  running,
  profiles,
  isMaximized,
  onDownloadUpdate,
  onInstallUpdate,
  onUpdateMods,
  onOpenLogs,
  onStopProfile,
  onGoHome
}) => {
  const firstRunning = running[0];
  const runningProfile = firstRunning ? profiles.find((p) => p.id === firstRunning.profileId) : null;
  const labels = language === 'en' ? PAGE_LABELS_EN : PAGE_LABELS_TR;

  return (
    <header className="titlebar-drag h-[42px] shrink-0 bg-rail border-b border-borderSubtle/80 flex items-center justify-between px-3 select-none z-40">
      {/* Left: Brand + History + Breadcrumb */}
      <div className="flex items-center gap-2.5 min-w-0">
        <button
          onClick={onGoHome}
          className="titlebar-no-drag flex items-center gap-2 pr-1 rounded-md hover:opacity-90 transition-opacity"
          title="Moonweel Launcher"
        >
          <img
            src="./logo.png"
            alt="Moonweel"
            className="w-6 h-6 object-contain"
          />
          <span className="mw-brand-word font-extrabold text-[14px] tracking-[0.06em] uppercase bg-gradient-to-r from-white via-sky-100 to-sky-300 bg-clip-text text-transparent">
            MOONWEEL
          </span>
        </button>

        <div className="titlebar-no-drag flex items-center gap-1 ml-1">
          <button
            onClick={onBack}
            disabled={!canGoBack}
            className="w-6 h-6 rounded-full flex items-center justify-center bg-surface border border-borderSubtle/70 text-slate-300 hover:bg-surfaceHover hover:text-white disabled:opacity-30 disabled:cursor-default transition-colors"
            title={language === 'en' ? 'Back' : 'Geri'}
          >
            <ChevronLeft className="w-3.5 h-3.5" />
          </button>
          <button
            onClick={onForward}
            disabled={!canGoForward}
            className="w-6 h-6 rounded-full flex items-center justify-center bg-surface border border-borderSubtle/70 text-slate-300 hover:bg-surfaceHover hover:text-white disabled:opacity-30 disabled:cursor-default transition-colors"
            title={language === 'en' ? 'Forward' : 'İleri'}
          >
            <ChevronRight className="w-3.5 h-3.5" />
          </button>
        </div>

        <div className="flex items-center gap-1.5 text-[12px] font-semibold text-slate-100 bg-surface border border-borderSubtle px-2.5 py-0.5 rounded-full truncate ml-1">
          <span className="w-1.5 h-1.5 rounded-full bg-accent shrink-0" />
          <span className="truncate">{page === 'instance' ? activeProfile.name : labels[page]}</span>
        </div>
      </div>

      {/* Right: Download / Mod updates / Auto-updater / Running chips + Window Controls */}
      <div className="titlebar-no-drag flex items-center gap-2 shrink-0">
        {progress && progress.active && (
          <div className="flex items-center gap-2 h-7 px-2.5 rounded-full bg-amber-500/15 border border-amber-400/40 text-amber-300 text-[11.5px] font-semibold max-w-[260px]">
            <Loader2 className="w-3.5 h-3.5 shrink-0 animate-spin" />
            <span className="truncate">{progress.stage}</span>
            <span className="font-mono text-[11px] shrink-0">%{progress.percent}</span>
          </div>
        )}

        {!progress?.active && modUpdateCount > 0 && (
          <button
            onClick={onUpdateMods}
            className="flex items-center gap-1.5 h-7 px-2.5 rounded-full bg-amber-500/15 hover:bg-amber-500/25 border border-amber-400/40 text-amber-300 text-[11.5px] font-semibold transition-colors"
            title={language === 'en' ? 'Update installed mods' : 'Yüklü modları güncelle'}
          >
            <Download className="w-3.5 h-3.5" />
            <span>
              {modUpdateCount} {language === 'en' ? 'mod update' : 'mod güncellemesi'}
            </span>
          </button>
        )}

        {updateState?.phase === 'available' && (
          <button
            onClick={onDownloadUpdate}
            className="flex items-center gap-1.5 h-7 px-3 rounded-full bg-accent/15 hover:bg-accent/25 border border-accent/50 text-accent text-[11.5px] font-bold transition-colors"
            title={updateState.notes || `v${updateState.latestVersion}`}
          >
            <ArrowDownCircle className="w-3.5 h-3.5" />
            <span>
              {language === 'en' ? `Update v${updateState.latestVersion}` : `v${updateState.latestVersion} İndir`}
            </span>
          </button>
        )}

        {updateState?.phase === 'downloading' && (
          <div className="flex items-center gap-1.5 h-7 px-3 rounded-full bg-accent/15 border border-accent/45 text-accent text-[11.5px] font-bold">
            <Loader2 className="w-3.5 h-3.5 animate-spin" />
            <span>
              {language === 'en' ? 'Updating' : 'Güncelleniyor'} %{updateState.percent}
            </span>
          </div>
        )}

        {updateState?.phase === 'ready' && (
          <button
            onClick={onInstallUpdate}
            className="flex items-center gap-1.5 h-7 px-3 rounded-full bg-emerald-500/15 hover:bg-emerald-500/25 border border-emerald-400/60 text-emerald-300 text-[11.5px] font-bold transition-colors"
            title={`Moonweel Launcher v${updateState.latestVersion} hazır — SHA-256 doğrulandı`}
          >
            <RefreshCw className="w-3.5 h-3.5" />
            <span>{language === 'en' ? 'Reload to update' : 'Yeniden başlat ve güncelle'}</span>
          </button>
        )}

        {firstRunning && runningProfile && (
          <div className="flex items-center gap-1.5 h-7 pl-2.5 pr-1.5 rounded-full bg-surface border border-borderSubtle text-[12px] text-zinc-100">
            <span className="w-2 h-2 rounded-full bg-emerald-400" />
            <span className="font-medium max-w-[120px] truncate">{runningProfile.name}</span>
            <button
              onClick={() => onStopProfile(firstRunning.profileId)}
              className="w-5 h-5 rounded-full flex items-center justify-center text-rose-400 hover:bg-rose-500/20 transition-colors"
              title={language === 'en' ? 'Stop game' : 'Oyunu Durdur'}
            >
              <OctagonX className="w-3.5 h-3.5" />
            </button>
            <button
              onClick={() => onOpenLogs(firstRunning.profileId)}
              className="w-5 h-5 rounded-full flex items-center justify-center text-slate-300 hover:bg-surfaceHover transition-colors"
              title={language === 'en' ? 'Open logs' : 'Kayıtları Aç'}
            >
              <Terminal className="w-3.5 h-3.5" />
            </button>
          </div>
        )}

        <div className="flex items-center ml-1">
          <button
            onClick={() => window.moonweel.minimize()}
            className="w-8 h-8 rounded-md flex items-center justify-center text-slate-400 hover:text-white hover:bg-surfaceHover transition-colors"
            title={language === 'en' ? 'Minimize' : 'Simge durumuna küçült'}
          >
            <Minus className="w-4 h-4" />
          </button>
          <button
            onClick={() => window.moonweel.maximize()}
            className="w-8 h-8 rounded-md flex items-center justify-center text-slate-400 hover:text-white hover:bg-surfaceHover transition-colors"
            title={isMaximized ? (language === 'en' ? 'Restore' : 'Küçült') : language === 'en' ? 'Maximize' : 'Ekranı kapla'}
          >
            {isMaximized ? <Copy className="w-3.5 h-3.5" /> : <Square className="w-3 h-3" />}
          </button>
          <button
            onClick={() => window.moonweel.close()}
            className="w-8 h-8 rounded-md flex items-center justify-center text-slate-400 hover:text-white hover:bg-rose-600/90 transition-colors"
            title={language === 'en' ? 'Close' : 'Kapat'}
          >
            <X className="w-4 h-4" />
          </button>
        </div>
      </div>
    </header>
  );
};
