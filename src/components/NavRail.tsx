import React, { useEffect, useRef, useState } from 'react';
import {
  Play,
  Square,
  Layers,
  Compass,
  Shirt,
  Gift,
  Image as ImageIcon,
  Settings,
  Snowflake,
  User,
  BadgeCheck,
  Check,
  X,
  Loader2,
  SlidersHorizontal
} from 'lucide-react';
import {
  AccountType,
  AppLanguage,
  MicrosoftAccount,
  PageId,
  RunningInstance
} from '../types';
import { SkinHeadAvatar } from './SkinViewer3D';

interface NavRailProps {
  page: PageId;
  language: AppLanguage;
  activeUsername: string;
  activeAccountType: AccountType;
  activeMicrosoftUuid: string;
  activeSkinDataUrl?: string | null;
  savedUsernames: string[];
  microsoftAccounts: MicrosoftAccount[];
  msConfigured: boolean;
  msLoggingIn: boolean;
  rewardReadyDot: boolean;
  modUpdateCount: number;
  winterTheme: boolean;
  running: RunningInstance[];
  isLaunching: boolean;
  onToggleWinterTheme: () => void;
  onNavigate: (page: PageId) => void;
  onQuickPlay: () => void;
  onQuickStop: () => void;
  onOpenOverlay: () => void;
  onSetAccount: (username: string) => Promise<boolean>;
  onRemoveAccount: (username: string) => void;
  onMsLogin: () => void;
  onMsCancel: () => void;
  onMsSelect: (uuid: string) => void;
  onMsRemove: (uuid: string) => void;
  onOpenMsSettings: () => void;
}

export const NavRail: React.FC<NavRailProps> = ({
  page,
  language,
  activeUsername,
  activeAccountType,
  activeMicrosoftUuid,
  activeSkinDataUrl,
  savedUsernames,
  microsoftAccounts,
  msConfigured,
  msLoggingIn,
  rewardReadyDot,
  modUpdateCount,
  winterTheme,
  running,
  isLaunching,
  onToggleWinterTheme,
  onNavigate,
  onQuickPlay,
  onQuickStop,
  onOpenOverlay,
  onSetAccount,
  onRemoveAccount,
  onMsLogin,
  onMsCancel,
  onMsSelect,
  onMsRemove,
  onOpenMsSettings
}) => {
  const en = language === 'en';
  const [accountOpen, setAccountOpen] = useState(false);
  const [authTab, setAuthTab] = useState<AccountType>(activeAccountType || 'offline');
  const [nickInput, setNickInput] = useState(activeUsername);
  const [imgErr, setImgErr] = useState(false);
  const popRef = useRef<HTMLDivElement | null>(null);

  useEffect(() => {
    setNickInput(activeUsername);
    setImgErr(false);
  }, [activeUsername, activeSkinDataUrl]);

  useEffect(() => {
    setAuthTab(activeAccountType || 'offline');
  }, [activeAccountType]);

  useEffect(() => {
    if (!accountOpen) return;
    const onDoc = (e: MouseEvent) => {
      if (popRef.current && !popRef.current.contains(e.target as Node)) setAccountOpen(false);
    };
    const onKey = (e: KeyboardEvent) => {
      if (e.key === 'Escape') setAccountOpen(false);
    };
    document.addEventListener('mousedown', onDoc);
    window.addEventListener('keydown', onKey);
    return () => {
      document.removeEventListener('mousedown', onDoc);
      window.removeEventListener('keydown', onKey);
    };
  }, [accountOpen]);

  const navItems: { id: PageId; label: string; icon: React.ReactNode; badge?: number; dot?: boolean }[] = [
    { id: 'home', label: en ? 'Play' : 'Oyna', icon: <Play className="w-[18px] h-[18px] fill-current" /> },
    { id: 'instance', label: en ? 'Mods' : 'Modlarım', icon: <Layers className="w-[18px] h-[18px]" />, badge: modUpdateCount > 0 ? modUpdateCount : undefined },
    { id: 'discover', label: en ? 'Discover' : 'Keşfet', icon: <Compass className="w-[18px] h-[18px]" /> },
    { id: 'skins', label: en ? 'Skins' : 'Skinler', icon: <Shirt className="w-[18px] h-[18px]" /> },
    { id: 'reward', label: en ? 'Reward' : 'Ödül', icon: <Gift className="w-[18px] h-[18px]" />, dot: rewardReadyDot },
    { id: 'screenshots', label: en ? 'Gallery' : 'Galeri', icon: <ImageIcon className="w-[18px] h-[18px]" /> }
  ];

  const isRunning = running.length > 0;
  const avatarFallback = activeUsername
    ? `https://mc-heads.net/avatar/${encodeURIComponent(activeUsername)}/36`
    : '';

  const submitNick = async (e: React.FormEvent) => {
    e.preventDefault();
    const clean = nickInput.trim();
    if (!clean) return;
    const ok = await onSetAccount(clean);
    if (ok) setAccountOpen(false);
  };

  return (
    <aside className="relative z-40 w-[64px] shrink-0 h-full bg-rail border-r border-borderSubtle/80 flex flex-col items-center py-3 select-none">
      {/* Top Moonweel Crest (draggable window area around it) */}
      <div className="mw-drag w-full flex flex-col items-center pb-3">
        <button
          type="button"
          onClick={() => onNavigate('home')}
          title="Moonweel Client v3.0"
          className="mw-no-drag group relative w-10 h-10 rounded-[13px] border border-sky-400/35 flex items-center justify-center transition-all duration-200 hover:border-sky-400/75 hover:shadow-[0_0_20px_-4px_rgba(56,189,248,0.55)]"
          style={{ background: 'linear-gradient(155deg, #132c5c 0%, #091326 70%, #050914 100%)' }}
        >
          <img
            src="./logo.png"
            alt="Moonweel"
            className="w-[22px] h-[22px] object-contain transition-transform duration-200 group-hover:scale-105"
          />
        </button>
      </div>

      {/* Primary Vertical Navigation Icons */}
      <nav className="flex-1 w-full flex flex-col items-center gap-1.5 pt-2">
        {navItems.map((item) => {
          const active = page === item.id;
          return (
            <button
              key={item.id}
              type="button"
              data-testid={`nav-${item.id}`}
              onClick={() => onNavigate(item.id)}
              title={item.label}
              className={`group relative w-11 h-11 rounded-[13px] flex items-center justify-center transition-all duration-150 ${
                active
                  ? 'bg-accent/16 text-white shadow-[inset_0_1px_0_rgba(255,255,255,0.08)]'
                  : 'text-slate-400 hover:text-white hover:bg-white/[0.05]'
              }`}
            >
              {/* Razor-thin glowing left active bar */}
              {active && (
                <span className="absolute -left-[10px] top-2.5 bottom-2.5 w-[3px] rounded-r-full bg-accent shadow-[0_0_12px_rgb(var(--mw-accent))]" />
              )}
              <span className={active ? 'text-accent' : ''}>{item.icon}</span>

              {item.dot && (
                <span className="absolute top-2 right-2 w-2 h-2 rounded-full bg-fuchsia-400 ring-2 ring-rail" />
              )}
              {typeof item.badge === 'number' && (
                <span className="absolute -top-0.5 -right-0.5 min-w-[16px] h-[16px] px-1 rounded-full bg-accent text-[#04101f] text-[9px] font-black flex items-center justify-center">
                  {item.badge}
                </span>
              )}

              {/* Hover floating label tooltip */}
              <span className="pointer-events-none opacity-0 translate-x-[-4px] group-hover:opacity-100 group-hover:translate-x-0 transition-all duration-150 absolute left-[54px] px-2.5 py-1 rounded-lg bg-[#0d1526]/95 border border-white/10 text-[11.5px] font-bold text-white whitespace-nowrap shadow-xl z-50">
                {item.label}
              </span>
            </button>
          );
        })}

        {/* Quick Play / Stop trigger when browsing away from Home */}
        {page !== 'home' && (
          <div className="pt-2 mt-1 border-t border-white/[0.06] w-8 flex justify-center">
            {isRunning ? (
              <button
                type="button"
                onClick={onQuickStop}
                title={en ? 'Stop Minecraft' : 'Minecraft’ı Durdur'}
                className="group relative w-10 h-10 rounded-[12px] bg-rose-500/18 hover:bg-rose-500/30 border border-rose-400/35 text-rose-300 flex items-center justify-center transition-colors"
              >
                <Square className="w-3.5 h-3.5 fill-current" />
                <span className="pointer-events-none opacity-0 group-hover:opacity-100 transition-opacity absolute left-[54px] px-2.5 py-1 rounded-lg bg-[#0d1526]/95 border border-rose-400/30 text-[11px] font-bold text-rose-200 whitespace-nowrap shadow-xl z-50">
                  {en ? 'Stop Game' : 'Oyunu Durdur'}
                </span>
              </button>
            ) : (
              <button
                type="button"
                disabled={isLaunching}
                onClick={onQuickPlay}
                title={en ? 'Quick Join moonweel.net' : 'Hızlı Başlat (moonweel.net)'}
                className="group relative w-10 h-10 rounded-[12px] bg-accent/18 hover:bg-accent/30 border border-accent/45 text-accent flex items-center justify-center transition-colors disabled:opacity-50"
              >
                {isLaunching ? <Loader2 className="w-4 h-4 animate-spin" /> : <Play className="w-4 h-4 fill-current ml-0.5" />}
                <span className="pointer-events-none opacity-0 group-hover:opacity-100 transition-opacity absolute left-[54px] px-2.5 py-1 rounded-lg bg-[#0d1526]/95 border border-accent/35 text-[11px] font-bold text-sky-100 whitespace-nowrap shadow-xl z-50">
                  {en ? 'Join moonweel.net' : 'moonweel.net’e Gir'}
                </span>
              </button>
            )}
          </div>
        )}
      </nav>

      {/* Bottom Utility Actions */}
      <div className="w-full flex flex-col items-center gap-1.5 pt-2 border-t border-white/[0.06]">
        <button
          type="button"
          data-testid="nav-panel"
          onClick={onOpenOverlay}
          title={en ? 'Client Control Center' : 'Client Kontrol Merkezi (Gökyüzü, Tuşlar, FPS, Spotify)'}
          className={`group relative w-11 h-11 rounded-[13px] flex items-center justify-center transition-all duration-150 ${
            page === 'panel'
              ? 'bg-accent/16 text-accent shadow-[inset_0_1px_0_rgba(255,255,255,0.08)]'
              : 'text-slate-400 hover:text-accent hover:bg-white/[0.05]'
          }`}
        >
          {page === 'panel' && (
            <span className="absolute -left-[10px] top-2.5 bottom-2.5 w-[3px] rounded-r-full bg-accent shadow-[0_0_12px_rgb(var(--mw-accent))]" />
          )}
          <SlidersHorizontal className="w-[17px] h-[17px]" />
          <span className="pointer-events-none opacity-0 group-hover:opacity-100 transition-opacity absolute left-[54px] px-2.5 py-1 rounded-lg bg-[#0d1526]/95 border border-white/10 text-[11px] font-bold text-white whitespace-nowrap shadow-xl z-50">
            {en ? 'Client Panel' : 'Client Paneli'}
          </span>
        </button>

        <button
          type="button"
          onClick={onToggleWinterTheme}
          title={winterTheme ? 'Yılbaşı kar efektini kapat' : 'Yılbaşı kar efektini aç'}
          className={`group relative w-10 h-10 rounded-[12px] flex items-center justify-center transition-colors ${
            winterTheme ? 'text-sky-300 bg-sky-500/12' : 'text-slate-500 hover:text-slate-200 hover:bg-white/[0.05]'
          }`}
        >
          <Snowflake className="w-[17px] h-[17px]" />
          <span className="pointer-events-none opacity-0 group-hover:opacity-100 transition-opacity absolute left-[54px] px-2.5 py-1 rounded-lg bg-[#0d1526]/95 border border-white/10 text-[11px] font-bold text-white whitespace-nowrap shadow-xl z-50">
            {winterTheme ? 'Kar: Açık' : 'Kar: Kapalı'}
          </span>
        </button>

        <button
          type="button"
          data-testid="nav-settings"
          onClick={() => onNavigate('settings')}
          title={en ? 'Settings' : 'Ayarlar'}
          className={`group relative w-10 h-10 rounded-[12px] flex items-center justify-center transition-colors ${
            page === 'settings'
              ? 'bg-accent/18 text-accent'
              : 'text-slate-400 hover:text-white hover:bg-white/[0.05]'
          }`}
        >
          {page === 'settings' && (
            <span className="absolute -left-[12px] top-2 bottom-2 w-[3px] rounded-r-full bg-accent shadow-[0_0_12px_rgb(var(--mw-accent))]" />
          )}
          <Settings className="w-[18px] h-[18px]" />
          <span className="pointer-events-none opacity-0 group-hover:opacity-100 transition-opacity absolute left-[54px] px-2.5 py-1 rounded-lg bg-[#0d1526]/95 border border-white/10 text-[11px] font-bold text-white whitespace-nowrap shadow-xl z-50">
            {en ? 'Settings' : 'Ayarlar'}
          </span>
        </button>

        {/* Account Avatar Trigger & Popover */}
        <div className="relative pt-1" ref={popRef}>
          <button
            type="button"
            data-testid="account-rail-btn"
            onClick={() => setAccountOpen((v) => !v)}
            title={activeUsername || (en ? 'Sign in' : 'Hesap Seç')}
            className={`relative w-10 h-10 rounded-[12px] border overflow-hidden flex items-center justify-center transition-all ${
              accountOpen
                ? 'border-accent ring-2 ring-accent/30'
                : 'border-white/15 hover:border-accent/60'
            }`}
          >
            {activeSkinDataUrl ? (
              <SkinHeadAvatar src={activeSkinDataUrl} size={38} />
            ) : avatarFallback && !imgErr ? (
              <img
                src={avatarFallback}
                alt={activeUsername}
                onError={() => setImgErr(true)}
                className="w-full h-full object-cover"
                style={{ imageRendering: 'pixelated' }}
              />
            ) : (
              <User className="w-4 h-4 text-slate-300" />
            )}
            <span
              className={`absolute bottom-0.5 right-0.5 w-2.5 h-2.5 rounded-full ring-2 ring-rail ${
                isRunning ? 'bg-emerald-400' : activeAccountType === 'microsoft' ? 'bg-sky-400' : 'bg-slate-400'
              }`}
            />
          </button>

          {accountOpen && (
            <div className="mw-pop-up absolute left-[58px] bottom-0 w-[308px] rounded-2xl bg-[#0a101d]/98 border border-white/12 shadow-[0_24px_64px_-12px_rgba(0,0,0,0.85)] p-3.5 z-50 space-y-3 backdrop-blur-xl">
              <div className="flex items-center justify-between">
                <div>
                  <div className="text-[13px] font-extrabold text-white">{activeUsername || 'Hesap Seçilmedi'}</div>
                  <div className="text-[11px] text-slate-400">
                    {activeAccountType === 'microsoft' ? 'Microsoft Premium Hesap' : 'Çevrimdışı / Moonweel Hesabı'}
                  </div>
                </div>
                <button
                  type="button"
                  onClick={() => setAccountOpen(false)}
                  className="w-7 h-7 rounded-lg text-slate-400 hover:text-white hover:bg-white/[0.06] flex items-center justify-center"
                >
                  <X className="w-3.5 h-3.5" />
                </button>
              </div>

              {/* Offline vs Microsoft switcher */}
              <div className="grid grid-cols-2 gap-1 p-1 rounded-xl bg-black/35 border border-white/[0.06]">
                <button
                  type="button"
                  onClick={() => setAuthTab('offline')}
                  className={`h-8 rounded-lg text-[11.5px] font-bold transition-colors ${
                    authTab === 'offline' ? 'bg-accent/20 text-sky-100' : 'text-slate-400 hover:text-white'
                  }`}
                >
                  Moonweel / Nick
                </button>
                <button
                  type="button"
                  onClick={() => setAuthTab('microsoft')}
                  className={`h-8 rounded-lg text-[11.5px] font-bold inline-flex items-center justify-center gap-1 transition-colors ${
                    authTab === 'microsoft' ? 'bg-accent/20 text-sky-100' : 'text-slate-400 hover:text-white'
                  }`}
                >
                  <BadgeCheck className="w-3.5 h-3.5" />
                  Microsoft
                </button>
              </div>

              {authTab === 'offline' ? (
                <div className="space-y-2.5">
                  <form onSubmit={submitNick} className="flex gap-1.5">
                    <input
                      type="text"
                      value={nickInput}
                      onChange={(e) => setNickInput(e.target.value)}
                      maxLength={16}
                      placeholder="Kullanıcı adın..."
                      className="flex-1 h-9 px-3 rounded-xl bg-black/40 border border-white/10 focus:border-accent/60 outline-none text-[12.5px] font-semibold text-white placeholder:text-slate-500"
                    />
                    <button
                      type="submit"
                      className="h-9 px-3.5 rounded-xl bg-accent hover:bg-accentHover text-[#04101e] font-extrabold text-[12px] shrink-0"
                    >
                      Seç
                    </button>
                  </form>

                  {savedUsernames.length > 0 && (
                    <div className="max-h-[150px] overflow-y-auto space-y-1">
                      {savedUsernames.map((name) => {
                        const sel = activeAccountType === 'offline' && activeUsername.toLowerCase() === name.toLowerCase();
                        return (
                          <div
                            key={name}
                            className={`flex items-center justify-between px-2.5 py-1.5 rounded-xl border ${
                              sel ? 'bg-accent/14 border-accent/40' : 'bg-white/[0.02] hover:bg-white/[0.05] border-transparent'
                            }`}
                          >
                            <button
                              type="button"
                              onClick={async () => {
                                await onSetAccount(name);
                                setAccountOpen(false);
                              }}
                              className="flex-1 flex items-center gap-2 text-left text-[12px] font-bold text-white truncate"
                            >
                              {sel && <Check className="w-3.5 h-3.5 text-accent shrink-0" />}
                              <span className="truncate">{name}</span>
                            </button>
                            <button
                              type="button"
                              onClick={() => onRemoveAccount(name)}
                              className="w-6 h-6 rounded-md text-slate-500 hover:text-rose-400 flex items-center justify-center"
                            >
                              <X className="w-3 h-3" />
                            </button>
                          </div>
                        );
                      })}
                    </div>
                  )}
                </div>
              ) : (
                <div className="space-y-2.5">
                  {microsoftAccounts.length > 0 && (
                    <div className="space-y-1 max-h-[130px] overflow-y-auto">
                      {microsoftAccounts.map((acc) => {
                        const sel = activeAccountType === 'microsoft' && activeMicrosoftUuid === acc.uuid;
                        return (
                          <div
                            key={acc.uuid}
                            className={`flex items-center justify-between px-2.5 py-1.5 rounded-xl border ${
                              sel ? 'bg-accent/14 border-accent/40' : 'bg-white/[0.02] hover:bg-white/[0.05] border-transparent'
                            }`}
                          >
                            <button
                              type="button"
                              onClick={() => {
                                onMsSelect(acc.uuid);
                                setAccountOpen(false);
                              }}
                              className="flex-1 flex items-center gap-2 text-left text-[12px] font-bold text-white truncate"
                            >
                              {sel && <Check className="w-3.5 h-3.5 text-accent shrink-0" />}
                              <span className="truncate">{acc.username}</span>
                            </button>
                            <button
                              type="button"
                              onClick={() => onMsRemove(acc.uuid)}
                              className="w-6 h-6 rounded-md text-slate-500 hover:text-rose-400 flex items-center justify-center"
                            >
                              <X className="w-3 h-3" />
                            </button>
                          </div>
                        );
                      })}
                    </div>
                  )}
                  {msLoggingIn ? (
                    <button
                      type="button"
                      onClick={onMsCancel}
                      className="w-full h-9 rounded-xl bg-rose-500/15 border border-rose-400/35 text-rose-200 text-[12px] font-bold inline-flex items-center justify-center gap-2"
                    >
                      <Loader2 className="w-3.5 h-3.5 animate-spin" />
                      Girişi İptal Et
                    </button>
                  ) : msConfigured ? (
                    <button
                      type="button"
                      onClick={onMsLogin}
                      className="w-full h-9 rounded-xl bg-accent hover:bg-accentHover text-[#04101e] text-[12px] font-extrabold"
                    >
                      Microsoft ile Giriş Yap
                    </button>
                  ) : (
                    <button
                      type="button"
                      onClick={() => {
                        setAccountOpen(false);
                        onOpenMsSettings();
                      }}
                      className="w-full h-9 rounded-xl bg-white/[0.06] hover:bg-white/[0.1] border border-white/10 text-slate-200 text-[12px] font-bold"
                    >
                      Microsoft Client ID Ayarla
                    </button>
                  )}
                </div>
              )}
            </div>
          )}
        </div>
      </div>
    </aside>
  );
};
