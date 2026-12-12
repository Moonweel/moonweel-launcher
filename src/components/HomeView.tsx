import React, { useEffect, useRef, useState } from 'react';
import {
  Play,
  Square,
  ChevronDown,
  Plus,
  Pencil,
  Check,
  Crown,
  Loader2,
  Shirt,
  Terminal,
  ArrowUpRight,
  SlidersHorizontal,
  Sparkles,
  Zap
} from 'lucide-react';
import {
  AccountType,
  ContentItem,
  LaunchProgress,
  Profile,
  RewardStatus,
  RunningInstance,
  ServerStatus,
  formatPlaytime,
  loaderLabel
} from '../types';
import { SkinViewer3D } from './SkinViewer3D';

interface HomeViewProps {
  profiles: Profile[];
  activeProfile: Profile;
  activeUsername: string;
  activeAccountType: AccountType;
  activeSkinDataUrl?: string | null;
  activeSkinVariant?: 'classic' | 'slim';
  installedItems: ContentItem[];
  serverStatus: ServerStatus | null;
  rewardStatus: RewardStatus | null;
  running: RunningInstance[];
  isRunning: boolean;
  isLaunching: boolean;
  progress: LaunchProgress | null;
  onSelectProfile: (profileId: string) => void;
  onCreateProfile: () => void;
  onEditVersion: () => void;
  onLaunchMenu: () => void;
  onLaunchServer: () => void;
  onStop: () => void;
  onOpenOverlay: () => void;
  onOpenSkins: () => void;
  onOpenReward: () => void;
  onOpenMods: () => void;
  onOpenLogs: () => void;
}

export const HomeView: React.FC<HomeViewProps> = ({
  profiles,
  activeProfile,
  activeUsername,
  activeAccountType,
  activeSkinDataUrl,
  activeSkinVariant = 'classic',
  installedItems,
  serverStatus,
  rewardStatus,
  running,
  isRunning,
  isLaunching,
  progress,
  onSelectProfile,
  onCreateProfile,
  onEditVersion,
  onLaunchMenu,
  onLaunchServer,
  onStop,
  onOpenOverlay,
  onOpenSkins,
  onOpenReward,
  onOpenMods,
  onOpenLogs
}) => {
  const [rotX, setRotX] = useState(-4);
  const [rotY, setRotY] = useState(-22);
  const [profileMenuOpen, setProfileMenuOpen] = useState(false);
  const [ultraFpsActive, setUltraFpsActive] = useState(false);
  const [togglingFps, setTogglingFps] = useState(false);
  const profilePopRef = useRef<HTMLDivElement | null>(null);

  useEffect(() => {
    let alive = true;
    (async () => {
      try {
        const [hudRes, twRes] = await Promise.all([
          window.moonweel.readHudConfig?.(activeProfile.id),
          window.moonweel.getGameTweaks?.(activeProfile.id)
        ]);
        if (!alive) return;
        const fp = hudRes?.hud?.fpsPreset;
        if (fp) {
          setUltraFpsActive(fp === 'turbo-fps');
        } else if (twRes?.ok && twRes.tweaks) {
          const t = twRes.tweaks;
          setUltraFpsActive(!t.enableVsync && !t.entityShadows && Number(t.renderDistance ?? 10) <= 7 && Number(t.biomeBlendRadius ?? 1) === 0);
        }
      } catch {}
    })();
    return () => { alive = false; };
  }, [activeProfile.id, isRunning]);

  const handleToggleUltraFps = async () => {
    if (togglingFps) return;
    setTogglingFps(true);
    const nextPreset = ultraFpsActive ? 'ultra-fps' : 'turbo-fps';
    try {
      const r = await window.moonweel.applyGameTweakPreset?.(activeProfile.id, nextPreset);
      if (r?.ok) {
        setUltraFpsActive(nextPreset === 'turbo-fps');
      }
    } finally {
      setTogglingFps(false);
    }
  };

  useEffect(() => {
    if (!profileMenuOpen) return;
    const onDoc = (e: MouseEvent) => {
      if (profilePopRef.current && !profilePopRef.current.contains(e.target as Node)) {
        setProfileMenuOpen(false);
      }
    };
    const onKey = (e: KeyboardEvent) => {
      if (e.key === 'Escape') setProfileMenuOpen(false);
    };
    document.addEventListener('mousedown', onDoc);
    window.addEventListener('keydown', onKey);
    return () => {
      document.removeEventListener('mousedown', onDoc);
      window.removeEventListener('keydown', onKey);
    };
  }, [profileMenuOpen]);

  const players = serverStatus?.server?.players ?? 0;
  const smpPlayers = serverStatus?.server?.smpPlayers ?? 0;
  const activeLaunchers = serverStatus?.activeLaunchers ?? 0;
  const claimed = Boolean(rewardStatus?.accountClaimed || rewardStatus?.deviceClaimed);
  const latestNews = serverStatus?.news?.[0] || null;
  const heroArt = serverStatus?.news?.find((n) => n.image)?.image || '';

  const activeModCount = installedItems.filter((i) => i.type === 'mod' && i.enabled).length;
  const viewerSrc =
    activeSkinDataUrl ||
    (activeUsername
      ? `https://minotar.net/skin/${encodeURIComponent(activeUsername)}`
      : 'https://minotar.net/skin/MHF_Steve');

  const myProgress =
    progress && progress.active && (progress.profileId === activeProfile.id || progress.profileId === '__java__')
      ? progress
      : null;

  return (
    <div className="relative h-full w-full flex flex-col overflow-hidden select-none">
      {/* Full-Bleed Architectural Studio Backdrop */}
      <div className="pointer-events-none absolute inset-0 z-0 overflow-hidden">
        {heroArt && (
          <img
            src={heroArt}
            alt=""
            referrerPolicy="no-referrer"
            onError={(e) => {
              e.currentTarget.style.display = 'none';
            }}
            className="absolute inset-0 w-full h-full object-cover opacity-[0.13] scale-[1.03]"
          />
        )}
        <div
          className="absolute inset-0"
          style={{
            background:
              'radial-gradient(ellipse 52% 68% at 76% 46%, rgb(var(--mw-accent-deep) / 0.20) 0%, transparent 66%), radial-gradient(ellipse 46% 52% at 18% 14%, rgb(var(--mw-accent) / 0.08) 0%, transparent 60%), linear-gradient(95deg, rgb(var(--mw-canvas)) 0%, rgb(var(--mw-canvas) / 0.94) 52%, rgb(var(--mw-canvas) / 0.72) 100%)'
          }}
        />
      </div>

      {/* Main Split Stage (Left Editorial Launch Console · Right 3D Character Pedestal) */}
      <div className="relative z-10 flex-1 min-h-0 px-10 lg:px-14 flex items-center justify-between gap-10">
        {/* Left Editorial Hero */}
        <div className="max-w-[580px] flex-1 space-y-6">
          {/* Restrained Live Eyebrow */}
          <div className="flex items-center gap-3 text-[11.5px] font-semibold text-slate-400">
            <span className="inline-flex items-center gap-2 text-emerald-300 font-bold tabular-nums">
              <span className={`w-2 h-2 rounded-full bg-emerald-400 ${players > 0 ? 'mw-live-dot' : ''}`} />
              {players} Çevrimiçi
              {smpPlayers > 0 && <span className="text-slate-400 font-medium">· SMP {smpPlayers}</span>}
            </span>
            {activeLaunchers > 0 && (
              <>
                <span className="text-slate-700">/</span>
                <span className="inline-flex items-center gap-1.5 text-sky-300 font-bold tabular-nums">
                  <span className="w-4 h-4 rounded-[4px] bg-sky-400/20 border border-sky-400/40 text-[9px] font-black text-sky-200 inline-flex items-center justify-center">
                    M
                  </span>
                  {activeLaunchers} Client Aktif
                </span>
              </>
            )}
          </div>

          {/* Sculptural Title & Pitch */}
          <div className="space-y-3">
            <h1 className="text-[48px] lg:text-[56px] font-black tracking-[-0.03em] text-white leading-[0.98]">
              {activeProfile.name}
            </h1>
            <p className="text-[14px] text-slate-400 max-w-[470px] leading-relaxed">
              Minecraft içi <span className="text-slate-200 font-semibold">Sağ Shift / F9 Native PvP Client</span>,
              sürükle-bırak HUD editörü ve gerçek F11 tam ekran FPS motoruyla sıfır gecikmeli deneyim.
            </p>
          </div>

          {/* Inline Profile Selector Pill */}
          <div className="relative inline-block" ref={profilePopRef}>
            <div className="inline-flex items-center gap-1.5">
              <button
                type="button"
                data-testid="profile-dock-btn"
                onClick={() => setProfileMenuOpen((v) => !v)}
                className={`h-9 pl-2.5 pr-3 rounded-xl border text-[12px] font-semibold inline-flex items-center gap-2.5 transition-colors ${
                  profileMenuOpen
                    ? 'bg-accent/14 border-accent/55 text-white'
                    : 'bg-white/[0.04] hover:bg-white/[0.075] border-white/[0.09] text-slate-200'
                }`}
              >
                <span className="w-2 h-2 rounded-full bg-accent" />
                <span className="font-bold text-white">{loaderLabel(activeProfile.loader)} {activeProfile.mcVersion}</span>
                <span className="text-slate-500">·</span>
                <span className="text-slate-400 tabular-nums">{activeModCount} mod</span>
                {activeProfile.playtimeSeconds > 0 && (
                  <>
                    <span className="text-slate-500 hidden sm:inline">·</span>
                    <span className="text-slate-400 hidden sm:inline tabular-nums">{formatPlaytime(activeProfile.playtimeSeconds)}</span>
                  </>
                )}
                <ChevronDown className={`w-3.5 h-3.5 text-slate-400 transition-transform ${profileMenuOpen ? 'rotate-180' : ''}`} />
              </button>

              <button
                type="button"
                onClick={onEditVersion}
                title="Minecraft sürümünü veya yükleyiciyi düzenle"
                className="w-9 h-9 rounded-xl bg-white/[0.04] hover:bg-white/[0.08] border border-white/[0.09] text-slate-400 hover:text-white flex items-center justify-center transition-colors"
              >
                <Pencil className="w-3.5 h-3.5" />
              </button>
            </div>

            {profileMenuOpen && (
              <div className="mw-pop-up absolute left-0 top-[44px] w-[300px] rounded-2xl bg-[#0a101d]/98 border border-white/12 shadow-[0_24px_64px_-12px_rgba(0,0,0,0.85)] p-2 z-50 space-y-1 backdrop-blur-xl">
                <div className="px-2.5 py-1.5 flex items-center justify-between text-[10.5px] font-bold uppercase tracking-wider text-slate-500">
                  <span>Profiller ({profiles.length})</span>
                  <button
                    type="button"
                    onClick={() => {
                      setProfileMenuOpen(false);
                      onEditVersion();
                    }}
                    className="text-accent hover:underline normal-case"
                  >
                    Düzenle
                  </button>
                </div>
                <div className="max-h-[210px] overflow-y-auto space-y-1">
                  {profiles.map((p) => {
                    const selected = p.id === activeProfile.id;
                    const pRun = running.some((r) => r.profileId === p.id);
                    return (
                      <button
                        key={p.id}
                        type="button"
                        onClick={() => {
                          onSelectProfile(p.id);
                          setProfileMenuOpen(false);
                        }}
                        className={`w-full px-2.5 py-2 rounded-xl border flex items-center gap-2.5 text-left transition-colors ${
                          selected
                            ? 'bg-accent/14 border-accent/45'
                            : 'bg-transparent hover:bg-white/[0.05] border-transparent'
                        }`}
                      >
                        <div
                          className="w-7 h-7 rounded-lg flex items-center justify-center shrink-0 border border-white/10"
                          style={
                            p.isOfficial
                              ? { background: 'linear-gradient(145deg, #132852 0%, #091328 100%)' }
                              : { backgroundColor: `${p.iconColor}22` }
                          }
                        >
                          {p.isOfficial ? (
                            <img src="./logo.png" alt="" className="w-4 h-4 object-contain" />
                          ) : (
                            <span className="text-[10px] font-black" style={{ color: p.iconColor }}>
                              {p.name.slice(0, 2).toUpperCase()}
                            </span>
                          )}
                        </div>
                        <div className="flex-1 min-w-0 leading-tight">
                          <div className="text-[12px] font-bold text-white truncate flex items-center gap-1.5">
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
                    setProfileMenuOpen(false);
                    onCreateProfile();
                  }}
                  className="w-full h-9 mt-1 rounded-xl border border-dashed border-white/12 hover:border-accent/55 hover:bg-accent/10 text-slate-300 hover:text-accent text-[12px] font-bold flex items-center justify-center gap-1.5 transition-colors"
                >
                  <Plus className="w-3.5 h-3.5" />
                  Yeni Profil Oluştur
                </button>
              </div>
            )}
          </div>

          {/* Primary Launch Controls */}
          <div className="flex flex-wrap items-center gap-3 pt-1">
            {isRunning ? (
              <>
                <button
                  type="button"
                  onClick={onStop}
                  className="h-[52px] min-w-[210px] px-7 rounded-2xl bg-gradient-to-r from-rose-500 to-pink-600 hover:brightness-110 text-white mw-keep-white font-black text-[14px] tracking-wide inline-flex items-center justify-center gap-2.5 shadow-[0_14px_34px_-8px_rgba(244,63,94,0.55)] transition-all"
                >
                  <Square className="w-4 h-4 fill-current" />
                  OYUNU DURDUR
                </button>
                <button
                  type="button"
                  onClick={handleToggleUltraFps}
                  disabled={togglingFps}
                  title="Oyun açıkken tek tıkla Ultra FPS Boost aç / kapat"
                  className={`h-[52px] px-4 rounded-2xl border font-extrabold text-[12.5px] inline-flex items-center justify-center gap-2 transition-all ${
                    ultraFpsActive
                      ? 'bg-gradient-to-r from-sky-400 to-blue-500 text-[#03101f] border-sky-200 shadow-[0_0_28px_-4px_rgba(56,189,248,0.9)]'
                      : 'bg-white/[0.04] hover:bg-sky-500/15 border-sky-400/30 hover:border-sky-300 text-sky-200'
                  }`}
                >
                  <Zap className={`w-4 h-4 ${ultraFpsActive ? 'fill-current' : ''}`} />
                  <span>{ultraFpsActive ? 'Ultra FPS: AÇIK' : 'FPS Boost'}</span>
                </button>
                <button
                  type="button"
                  onClick={onOpenLogs}
                  className="h-[52px] px-5 rounded-2xl bg-white/[0.05] hover:bg-white/[0.09] border border-white/[0.1] text-slate-200 text-[13px] font-bold inline-flex items-center gap-2 transition-colors"
                >
                  <Terminal className="w-4 h-4 text-accent" />
                  Canlı Kayıtlar
                </button>
              </>
            ) : isLaunching ? (
              <div className="relative overflow-hidden h-[52px] min-w-[340px] px-6 rounded-2xl bg-[#0d1c36] border border-accent/50 text-white font-extrabold text-[13px] inline-flex items-center justify-center gap-3">
                {myProgress && (
                  <span
                    className="absolute inset-y-0 left-0 bg-accent/25 transition-all duration-150"
                    style={{ width: `${Math.max(5, myProgress.percent)}%` }}
                  />
                )}
                <span className="relative z-10 flex items-center gap-2.5 truncate">
                  <Loader2 className="w-4 h-4 animate-spin text-accent shrink-0" />
                  <span className="truncate">
                    {myProgress ? `${myProgress.stage} · %${myProgress.percent}` : 'Minecraft başlatılıyor...'}
                  </span>
                </span>
              </div>
            ) : (
              <>
                <button
                  type="button"
                  data-testid="launch-server-btn"
                  onClick={onLaunchServer}
                  className="group h-[52px] px-7 rounded-2xl bg-gradient-to-r from-[#0ea5e9] via-[#2563eb] to-[#1d4ed8] hover:brightness-110 text-white mw-keep-white font-black text-[14px] tracking-wide inline-flex items-center justify-center gap-2.5 shadow-[inset_0_1px_0_rgba(255,255,255,0.30),0_16px_40px_-10px_rgba(37,99,235,0.65)] hover:translate-y-[-1px] active:translate-y-0 transition-all"
                >
                  <img
                    src="./logo.png"
                    alt=""
                    className="w-[18px] h-[18px] object-contain drop-shadow-[0_2px_6px_rgba(0,0,0,0.45)] transition-transform duration-200 group-hover:scale-110"
                  />
                  <span>moonweel.net’e Gir</span>
                </button>

                <button
                  type="button"
                  data-testid="launch-menu-btn"
                  onClick={onLaunchMenu}
                  title="Minecraft ana menüsünü aç (diğer sunucular ve tek oyunculu)"
                  className="group h-[52px] px-6 rounded-2xl bg-white/[0.05] hover:bg-white/[0.095] border border-white/[0.11] hover:border-white/25 text-white font-extrabold text-[13.5px] inline-flex items-center justify-center gap-2 transition-all"
                >
                  <Play className="w-3.5 h-3.5 fill-current text-accent transition-transform duration-200 group-hover:translate-x-0.5" />
                  <span>Oyunu Başlat</span>
                </button>

                <button
                  type="button"
                  onClick={handleToggleUltraFps}
                  disabled={togglingFps}
                  title="Tek tıkla Ultra FPS Boost aç / kapat (oyun açıkken anında etki eder)"
                  className={`h-[52px] px-4 rounded-2xl border font-extrabold text-[12.5px] inline-flex items-center justify-center gap-2 transition-all ${
                    ultraFpsActive
                      ? 'bg-gradient-to-r from-sky-400 to-blue-500 text-[#03101f] border-sky-200 shadow-[0_0_28px_-4px_rgba(56,189,248,0.9)]'
                      : 'bg-white/[0.04] hover:bg-sky-500/15 border-sky-400/30 hover:border-sky-300 text-sky-200'
                  }`}
                >
                  <Zap className={`w-4 h-4 ${ultraFpsActive ? 'fill-current' : ''}`} />
                  <span>{ultraFpsActive ? 'Ultra FPS: AÇIK' : 'FPS Boost'}</span>
                </button>

                <button
                  type="button"
                  onClick={onOpenOverlay}
                  title="Oyun öncesi gökyüzü, FPS ve Spotify ayarları"
                  className="h-[52px] w-[52px] rounded-2xl bg-white/[0.035] hover:bg-white/[0.08] border border-white/[0.09] hover:border-accent/45 text-slate-300 hover:text-accent flex items-center justify-center transition-colors"
                >
                  <SlidersHorizontal className="w-[18px] h-[18px]" />
                </button>
              </>
            )}
          </div>

          {/* Restrained 3-Item Native Engine Spec Strip */}
          <div className="pt-4 border-t border-white/[0.07] grid grid-cols-3 gap-4 max-w-[520px]">
            <div>
              <div className="text-[11px] font-mono font-bold text-accent tracking-wide">SAĞ SHIFT / F9</div>
              <div className="text-[11.5px] text-slate-400 mt-0.5">Oyun içi PvP & HUD Editör</div>
            </div>
            <div>
              <div className="text-[11px] font-mono font-bold text-white tracking-wide">GERÇEK F11</div>
              <div className="text-[11.5px] text-slate-400 mt-0.5">Tam ekran · 0% Launcher yükü</div>
            </div>
            <div>
              <div className="text-[11px] font-mono font-bold text-white tracking-wide">TOTEM · ZIRH · C</div>
              <div className="text-[11.5px] text-slate-400 mt-0.5">PvP Sayaç & Optic Zoom</div>
            </div>
          </div>
        </div>

        {/* Right Full-Height 3D Character Showcase Pedestal */}
        <div className="relative shrink-0 w-[300px] lg:w-[360px] h-full flex flex-col items-center justify-center">
          <div className="relative w-[260px] h-[320px] lg:w-[290px] lg:h-[348px] flex items-center justify-center cursor-grab active:cursor-grabbing">
            {/* Grounded Architectural Spotlight Pedestal directly under feet */}
            <div
              className="pointer-events-none absolute bottom-[18px] w-[220px] h-[44px] rounded-[100%] blur-2xl opacity-55"
              style={{ background: 'radial-gradient(circle, rgb(var(--mw-accent) / 0.55), transparent 72%)' }}
            />
            <div
              className="pointer-events-none absolute bottom-[26px] w-[190px] h-[24px] rounded-[100%] border border-sky-400/25"
              style={{ background: 'radial-gradient(ellipse, rgb(var(--mw-accent) / 0.14), transparent 74%)' }}
            />
            <div className="relative z-10 w-full h-full flex items-center justify-center">
              <SkinViewer3D
                src={viewerSrc}
                variant={activeSkinVariant}
                username=""
                unit={8.8}
                rotX={rotX}
                rotY={rotY}
                onRotate={(rx, ry) => {
                  setRotX(rx);
                  setRotY(ry);
                }}
              />
            </div>
          </div>

          {/* Clean Nameplate & Quick Skin Studio Action (well clear of pedestal) */}
          <div className="relative z-10 mt-1 flex flex-col items-center gap-2">
            <div className="flex items-center gap-2">
              <span className="text-[14.5px] font-extrabold text-white tracking-tight">
                {activeUsername || 'Oyuncu'}
              </span>
              <span className="text-[9.5px] font-bold uppercase tracking-wider px-2 py-0.5 rounded-full bg-white/[0.06] border border-white/[0.1] text-slate-300">
                {activeAccountType === 'microsoft' ? 'Premium' : 'Moonweel'}
              </span>
            </div>
            <button
              type="button"
              onClick={onOpenSkins}
              className="h-7 px-3.5 rounded-full bg-white/[0.04] hover:bg-white/[0.09] border border-white/[0.09] text-[11px] font-semibold text-slate-300 hover:text-white inline-flex items-center gap-1.5 transition-colors"
            >
              <Shirt className="w-3 h-3 text-accent" />
              Skin Stüdyosu
            </button>
          </div>
        </div>
      </div>

      {/* Bottom Photographic Glass Telemetry Strip */}
      <footer className="relative z-10 h-[62px] shrink-0 mx-10 lg:mx-14 mb-5 rounded-2xl bg-white/[0.028] border border-white/[0.075] px-4 flex items-center justify-between gap-4 backdrop-blur-md">
        <button
          type="button"
          onClick={onOpenMods}
          className="group flex items-center gap-3 text-left hover:text-white transition-colors min-w-0"
        >
          <div
            className={`relative w-10 h-9 rounded-lg border shrink-0 flex items-center justify-center transition-all ${
              ultraFpsActive
                ? 'bg-sky-500/20 border-sky-400/60 text-sky-300 shadow-[0_0_16px_-4px_rgba(56,189,248,0.7)]'
                : 'bg-white/[0.04] border-white/[0.1] text-sky-300/80 group-hover:border-sky-400/40'
            }`}
          >
            <Zap className={`w-4 h-4 ${ultraFpsActive ? 'fill-current' : ''}`} />
          </div>
          <div className="leading-tight min-w-0">
            <div className="text-[12px] font-bold text-white tabular-nums">{activeModCount} Aktif Mod</div>
            <div className="text-[10.5px] text-sky-300/90 truncate">
              {ultraFpsActive ? '⚡ Ultra FPS Boost Aktif' : 'Ultra FPS & Moonweel Engine 2.0'}
            </div>
          </div>
        </button>

        <span className="w-px h-7 bg-white/[0.08] shrink-0" />

        <button
          type="button"
          onClick={onOpenReward}
          className="group flex items-center gap-3 text-left hover:text-white transition-colors min-w-0"
        >
          <div className="relative w-12 h-9 rounded-lg overflow-hidden border border-fuchsia-400/40 shrink-0 bg-[#0f081a]">
            <img src="./amethyst-hero.jpg" alt="" className="w-full h-full object-cover group-hover:scale-110 transition-transform" />
          </div>
          <div className="leading-tight min-w-0">
            <div className="text-[12px] font-bold text-white">1× Amethyst Key</div>
            <div className="text-[10.5px] text-slate-400 truncate">
              {claimed ? 'Hesabına tanımlandı' : 'İlk girişte ücretsiz otomatik ödül'}
            </div>
          </div>
        </button>

        <span className="w-px h-7 bg-white/[0.08] shrink-0 hidden md:block" />

        {latestNews ? (
          <button
            type="button"
            onClick={() => latestNews.url && window.moonweel.openExternal(latestNews.url)}
            className="group hidden md:flex items-center gap-3 text-left hover:text-white transition-colors min-w-0 max-w-[340px]"
          >
            <div className="relative w-12 h-9 rounded-lg overflow-hidden border border-white/15 shrink-0 bg-[#060c18]">
              {latestNews.image ? (
                <img
                  src={latestNews.image}
                  alt=""
                  referrerPolicy="no-referrer"
                  className="w-full h-full object-cover group-hover:scale-110 transition-transform"
                />
              ) : (
                <div className="w-full h-full flex items-center justify-center">
                  <Sparkles className="w-4 h-4 text-sky-300" />
                </div>
              )}
            </div>
            <div className="leading-tight min-w-0">
              <div className="text-[12px] font-bold text-white truncate">{latestNews.title}</div>
              <div className="text-[10.5px] text-slate-400 truncate">{latestNews.summary}</div>
            </div>
            <ArrowUpRight className="w-3.5 h-3.5 text-slate-500 shrink-0" />
          </button>
        ) : (
          <div className="hidden md:flex items-center gap-2 text-[11.5px] text-slate-400">
            <Sparkles className="w-4 h-4 text-accent" />
            <span>Hile Kalkanı Aktif · Açık Kaynak</span>
          </div>
        )}
      </footer>
    </div>
  );
};
