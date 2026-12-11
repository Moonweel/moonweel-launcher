import React, { useEffect, useRef, useState } from 'react';
import {
  Play,
  Square,
  ChevronUp,
  Plus,
  Pencil,
  SlidersHorizontal,
  Layers,
  Terminal,
  Crown,
  Loader2,
  Check
} from 'lucide-react';
import { LaunchProgress, Profile, RunningInstance, loaderLabel } from '../types';

interface LaunchDockProps {
  profiles: Profile[];
  activeProfile: Profile;
  running: RunningInstance[];
  isRunning: boolean;
  isLaunching: boolean;
  progress: LaunchProgress | null;
  modCount: number;
  overlayHotkey: string;
  onSelectProfile: (profileId: string) => void;
  onCreateProfile: () => void;
  onEditProfile: () => void;
  onLaunchMenu: () => void;
  onLaunchServer: () => void;
  onStop: () => void;
  onOpenOverlay: () => void;
  onOpenMods: () => void;
  onOpenLogs: () => void;
}

export const LaunchDock: React.FC<LaunchDockProps> = ({
  profiles,
  activeProfile,
  running,
  isRunning,
  isLaunching,
  progress,
  modCount,
  overlayHotkey,
  onSelectProfile,
  onCreateProfile,
  onEditProfile,
  onLaunchMenu,
  onLaunchServer,
  onStop,
  onOpenOverlay,
  onOpenMods,
  onOpenLogs
}) => {
  const [open, setOpen] = useState(false);
  const popRef = useRef<HTMLDivElement | null>(null);

  useEffect(() => {
    if (!open) return;
    const onDoc = (e: MouseEvent) => {
      if (popRef.current && !popRef.current.contains(e.target as Node)) setOpen(false);
    };
    const onKey = (e: KeyboardEvent) => {
      if (e.key === 'Escape') setOpen(false);
    };
    document.addEventListener('mousedown', onDoc);
    window.addEventListener('keydown', onKey);
    return () => {
      document.removeEventListener('mousedown', onDoc);
      window.removeEventListener('keydown', onKey);
    };
  }, [open]);

  const myProgress =
    progress && progress.active && (progress.profileId === activeProfile.id || progress.profileId === '__java__')
      ? progress
      : null;

  const hkLabel = overlayHotkey === 'CommandOrControl+Shift+M' ? 'Ctrl+⇧+M' : overlayHotkey;

  return (
    <footer className="mw-shell-dock-in relative h-[74px] shrink-0 bg-rail/95 border-t border-borderSubtle px-5 flex items-center justify-between gap-4 select-none z-40">
      {/* Live thin progress bar along top edge of dock */}
      {myProgress && (
        <div className="absolute inset-x-0 top-0 h-[3px] bg-inputBg overflow-hidden">
          <div
            className="mw-progress-flow h-full transition-all duration-150"
            style={{ width: `${Math.max(4, myProgress.percent)}%` }}
          />
        </div>
      )}

      {/* Left: Upward Profile Selector + Auto-Connect */}
      <div className="flex items-center gap-2 min-w-0 flex-1">
        <div className="relative" ref={popRef}>
          <button
            type="button"
            onClick={() => setOpen((v) => !v)}
            data-testid="profile-dock-btn"
            className={`h-11 pl-2 pr-3 rounded-xl border flex items-center gap-2.5 transition-colors max-w-[260px] ${
              open
                ? 'bg-accent/15 border-accent/55'
                : 'bg-surface hover:bg-surfaceHover border-borderSubtle'
            }`}
          >
            <div
              className="w-8 h-8 rounded-lg border border-sky-400/35 flex items-center justify-center shrink-0"
              style={
                activeProfile.isOfficial
                  ? { background: 'linear-gradient(145deg, #132852 0%, #091328 100%)' }
                  : { backgroundColor: `${activeProfile.iconColor}26` }
              }
            >
              {activeProfile.isOfficial ? (
                <img src="./logo.png" alt={activeProfile.name} className="w-5 h-5 object-contain" />
              ) : (
                <span className="text-[11px] font-extrabold" style={{ color: activeProfile.iconColor }}>
                  {activeProfile.name.slice(0, 2).toUpperCase()}
                </span>
              )}
            </div>
            <div className="text-left min-w-0 leading-tight">
              <div className="text-[12.5px] font-bold text-white truncate">{activeProfile.name}</div>
              <div className="text-[10.5px] text-slate-400 truncate">
                {loaderLabel(activeProfile.loader)} {activeProfile.mcVersion}
              </div>
            </div>
            <ChevronUp className={`w-3.5 h-3.5 text-slate-400 shrink-0 transition-transform ${open ? 'rotate-180' : ''}`} />
          </button>

          {open && (
            <div className="mw-pop-up absolute left-0 bottom-[52px] w-[290px] rounded-2xl bg-panel border border-borderSubtle shadow-2xl shadow-black/65 p-2 z-50 space-y-1">
              <div className="px-2.5 py-1.5 flex items-center justify-between text-[10.5px] font-bold uppercase tracking-wider text-slate-400">
                <span>Profillerin ({profiles.length})</span>
                <button
                  type="button"
                  onClick={() => {
                    setOpen(false);
                    onEditProfile();
                  }}
                  className="text-accent hover:underline inline-flex items-center gap-1 normal-case"
                >
                  <Pencil className="w-2.5 h-2.5" />
                  Sürümü düzenle
                </button>
              </div>
              <div className="max-h-[240px] overflow-y-auto space-y-1">
                {profiles.map((p) => {
                  const selected = p.id === activeProfile.id;
                  const pRun = running.some((r) => r.profileId === p.id);
                  return (
                    <button
                      key={p.id}
                      type="button"
                      onClick={() => {
                        onSelectProfile(p.id);
                        setOpen(false);
                      }}
                      className={`w-full p-2 rounded-xl border flex items-center gap-2.5 text-left transition-colors ${
                        selected
                          ? 'bg-accent/15 border-accent/50'
                          : 'bg-surface/60 hover:bg-surfaceHover border-transparent'
                      }`}
                    >
                      <div
                        className="w-8 h-8 rounded-lg flex items-center justify-center shrink-0 border border-borderSubtle"
                        style={
                          p.isOfficial
                            ? { background: 'linear-gradient(145deg, #132852 0%, #091328 100%)' }
                            : { backgroundColor: `${p.iconColor}24` }
                        }
                      >
                        {p.isOfficial ? (
                          <img src="./logo.png" alt={p.name} className="w-5 h-5 object-contain" />
                        ) : (
                          <span className="text-[11px] font-extrabold" style={{ color: p.iconColor }}>
                            {p.name.slice(0, 2).toUpperCase()}
                          </span>
                        )}
                      </div>
                      <div className="flex-1 min-w-0 leading-tight">
                        <div className="text-[12.5px] font-bold text-white truncate flex items-center gap-1.5">
                          {p.name}
                          {p.isOfficial && <Crown className="w-3 h-3 text-amber-400 shrink-0" />}
                          {pRun && <span className="w-1.5 h-1.5 rounded-full bg-emerald-400 shrink-0" />}
                        </div>
                        <div className="text-[10.5px] text-slate-400">
                          {loaderLabel(p.loader)} {p.mcVersion}
                        </div>
                      </div>
                      {selected && <Check className="w-3.5 h-3.5 text-accent shrink-0" />}
                    </button>
                  );
                })}
              </div>
              <button
                type="button"
                onClick={() => {
                  setOpen(false);
                  onCreateProfile();
                }}
                className="w-full h-9 mt-1 rounded-xl border border-dashed border-borderSubtle hover:border-accent/60 hover:bg-accent/10 text-slate-300 hover:text-accent text-[12px] font-bold flex items-center justify-center gap-1.5 transition-colors"
              >
                <Plus className="w-3.5 h-3.5" />
                Yeni Profil Oluştur
              </button>
            </div>
          )}
        </div>
      </div>

      {/* Center: Dual Launch Actions (Normal Main Menu + Direct moonweel.net Join) */}
      <div className="flex items-center gap-2 shrink-0">
        {isRunning ? (
          <>
            <button
              type="button"
              onClick={onStop}
              className="h-12 min-w-[230px] px-8 rounded-2xl bg-gradient-to-r from-rose-500 to-pink-600 hover:brightness-110 text-white mw-keep-white font-black text-[14px] tracking-wide flex items-center justify-center gap-2.5 shadow-lg shadow-rose-950/50 transition-all"
            >
              <Square className="w-4 h-4 fill-current" />
              OYUNU DURDUR
            </button>
            <button
              type="button"
              onClick={onOpenLogs}
              title="Canlı oyun kayıtlarını aç"
              className="h-12 px-3.5 rounded-2xl bg-surface hover:bg-surfaceHover border border-borderSubtle text-slate-200 flex items-center gap-1.5 text-[12px] font-semibold"
            >
              <Terminal className="w-4 h-4 text-accent" />
              <span className="hidden lg:inline">Kayıtlar</span>
            </button>
          </>
        ) : isLaunching ? (
          <button
            type="button"
            disabled
            className="relative overflow-hidden h-12 min-w-[300px] px-7 rounded-2xl mw-btn-primary font-extrabold text-[13px] flex items-center justify-center gap-2.5 cursor-wait"
          >
            {myProgress && (
              <span
                className="absolute inset-y-0 left-0 bg-black/20 transition-all duration-200"
                style={{ width: `${myProgress.percent}%` }}
              />
            )}
            <span className="relative z-10 flex items-center gap-2.5 truncate max-w-[300px]">
              <Loader2 className="w-4 h-4 animate-spin shrink-0" />
              <span className="truncate">
                {myProgress ? `${myProgress.stage} (%${myProgress.percent})` : 'Hazırlanıyor...'}
              </span>
            </span>
          </button>
        ) : (
          <>
            <button
              type="button"
              data-testid="launch-menu-btn"
              onClick={onLaunchMenu}
              title="Minecraft ana menüsünü aç (Tek Oyunculu / Çok Oyunculu / diğer sunucular)"
              className="group mw-hover-lift mw-card-glare h-12 px-5 rounded-2xl bg-surface hover:bg-surfaceHover border border-borderSubtle hover:border-accent/55 text-white font-extrabold text-[13px] tracking-wide flex items-center justify-center gap-2 whitespace-nowrap"
            >
              <Play className="w-3.5 h-3.5 fill-current text-accent shrink-0 transition-transform duration-200 group-hover:translate-x-0.5" />
              <span>Oyunu Başlat</span>
            </button>
            <button
              type="button"
              data-testid="launch-server-btn"
              onClick={onLaunchServer}
              title="Minecraft’ı aç ve doğrudan moonweel.net sunucusuna bağlan"
              className="group mw-btn-primary mw-btn-sheen mw-hover-lift h-12 px-5 lg:px-6 rounded-2xl font-black text-[13px] tracking-wide flex items-center justify-center gap-2 whitespace-nowrap"
            >
              <img src="./logo.png" alt="" className="w-4 h-4 object-contain shrink-0 transition-transform duration-200 group-hover:scale-110" />
              <span>moonweel.net’e Gir</span>
            </button>
          </>
        )}
      </div>

      {/* Right: Quick Overlay (F8) + Mod Count Shortcut */}
      <div className="flex items-center justify-end gap-2 min-w-0 flex-1">
        <button
          type="button"
          onClick={onOpenMods}
          className="hidden sm:inline-flex items-center gap-1.5 h-9 px-3 rounded-xl bg-surface hover:bg-surfaceHover border border-borderSubtle text-[12px] font-semibold text-slate-200 transition-colors"
          title="Yüklü modları yönet"
        >
          <Layers className="w-3.5 h-3.5 text-accent" />
          <span className="tabular-nums">{modCount}</span>
          <span className="text-slate-400 hidden lg:inline">mod</span>
        </button>

        <button
          type="button"
          onClick={onOpenOverlay}
          className="mw-hover-lift mw-card-glare inline-flex items-center gap-1.5 h-9 px-3.5 rounded-xl bg-surface hover:bg-surfaceHover border border-accent/40 hover:border-accent text-[12px] font-bold text-accent shrink-0"
          title="FPS, Gökyüzü ve Mod Hızlı Panelini aç"
        >
          <SlidersHorizontal className="w-3.5 h-3.5" />
          <span>Hızlı Panel</span>
          {overlayHotkey !== 'off' && (
            <span className="text-[10px] font-mono px-1.5 py-0.2 rounded bg-accent/15 text-accent">
              {hkLabel}
            </span>
          )}
        </button>
      </div>
    </footer>
  );
};
