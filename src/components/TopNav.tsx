import React, { useEffect, useLayoutEffect, useRef, useState } from 'react';
import {
  Play,
  Layers,
  Compass,
  Shirt,
  Gift,
  Image as ImageIcon,
  Settings,
  ChevronDown,
  Check,
  Copy,
  User,
  X,
  Minus,
  Square,
  RefreshCw,
  ArrowDownCircle,
  Download,
  Loader2,
  BadgeCheck,
  OctagonX,
  Terminal,
  Snowflake
} from 'lucide-react';
import {
  AccountType,
  AppLanguage,
  LaunchProgress,
  MicrosoftAccount,
  PageId,
  Profile,
  RunningInstance,
  ServerStatus,
  UpdateState
} from '../types';
import { SkinHeadAvatar } from './SkinViewer3D';

interface TopNavProps {
  page: PageId;
  appVersion?: string;
  language: AppLanguage;
  activeUsername: string;
  activeAccountType: AccountType;
  activeMicrosoftUuid: string;
  activeSkinDataUrl?: string | null;
  savedUsernames: string[];
  microsoftAccounts: MicrosoftAccount[];
  msConfigured: boolean;
  msLoggingIn: boolean;
  serverStatus: ServerStatus | null;
  rewardReadyDot: boolean;
  progress: LaunchProgress | null;
  updateState: UpdateState | null;
  installingUpdate?: boolean;
  winterTheme?: boolean;
  onToggleWinterTheme?: () => void;
  modUpdateCount: number;
  running: RunningInstance[];
  profiles: Profile[];
  isMaximized: boolean;
  onNavigate: (page: PageId) => void;
  onSetAccount: (username: string) => Promise<boolean>;
  onRemoveAccount: (username: string) => void;
  onMsLogin: () => void;
  onMsCancel: () => void;
  onMsSelect: (uuid: string) => void;
  onMsRemove: (uuid: string) => void;
  onOpenMsSettings: () => void;
  onCopyIp: () => void;
  onDownloadUpdate: () => void;
  onInstallUpdate: () => void;
  onUpdateMods: () => void;
  onOpenLogs: (profileId: string) => void;
  onStopProfile: (profileId: string) => void;
}

export const TopNav: React.FC<TopNavProps> = ({
  page,
  appVersion,
  language,
  activeUsername,
  activeAccountType,
  activeMicrosoftUuid,
  activeSkinDataUrl,
  savedUsernames,
  microsoftAccounts,
  msConfigured,
  msLoggingIn,
  serverStatus,
  rewardReadyDot,
  progress,
  updateState,
  installingUpdate = false,
  winterTheme = true,
  onToggleWinterTheme,
  modUpdateCount,
  running,
  profiles,
  isMaximized,
  onNavigate,
  onSetAccount,
  onRemoveAccount,
  onMsLogin,
  onMsCancel,
  onMsSelect,
  onMsRemove,
  onOpenMsSettings,
  onCopyIp,
  onDownloadUpdate,
  onInstallUpdate,
  onUpdateMods,
  onOpenLogs,
  onStopProfile
}) => {
  const en = language === 'en';
  const [menuOpen, setMenuOpen] = useState(false);
  const [authTab, setAuthTab] = useState<AccountType>(activeAccountType || 'offline');
  const [nickInput, setNickInput] = useState(activeUsername);
  const [imgErr, setImgErr] = useState(false);
  const [copiedIp, setCopiedIp] = useState(false);
  const popRef = useRef<HTMLDivElement | null>(null);
  const navRef = useRef<HTMLElement | null>(null);
  const tabRefs = useRef<Partial<Record<PageId, HTMLButtonElement | null>>>({});
  const [slider, setSlider] = useState<{ left: number; width: number; visible: boolean }>({
    left: 0,
    width: 0,
    visible: false
  });

  useLayoutEffect(() => {
    const sync = () => {
      const btn = tabRefs.current[page];
      if (!btn) {
        setSlider((s) => (s.visible ? { ...s, visible: false } : s));
        return;
      }
      setSlider({ left: btn.offsetLeft, width: btn.offsetWidth, visible: true });
    };
    sync();
    const ro = typeof ResizeObserver !== 'undefined' && navRef.current ? new ResizeObserver(sync) : null;
    if (ro && navRef.current) ro.observe(navRef.current);
    return () => ro?.disconnect();
  }, [page, language, rewardReadyDot]);

  useEffect(() => {
    setNickInput(activeUsername);
    setImgErr(false);
  }, [activeUsername]);

  useEffect(() => {
    setAuthTab(activeAccountType || 'offline');
  }, [activeAccountType]);

  useEffect(() => {
    if (!menuOpen) return;
    const onDoc = (e: MouseEvent) => {
      if (popRef.current && !popRef.current.contains(e.target as Node)) {
        setMenuOpen(false);
      }
    };
    const onKey = (e: KeyboardEvent) => {
      if (e.key === 'Escape') setMenuOpen(false);
    };
    document.addEventListener('mousedown', onDoc);
    window.addEventListener('keydown', onKey);
    return () => {
      document.removeEventListener('mousedown', onDoc);
      window.removeEventListener('keydown', onKey);
    };
  }, [menuOpen]);

  const online = serverStatus?.server?.online ?? false;
  const players = serverStatus?.server?.players ?? 0;
  const launcherPlayers = serverStatus?.activeLaunchers ?? 0;
  const firstRunning = running[0];
  const runningProfile = firstRunning ? profiles.find((p) => p.id === firstRunning.profileId) : null;

  const tabs: { id: PageId; label: string; icon: React.ReactNode; dot?: boolean }[] = [
    { id: 'home', label: en ? 'Play' : 'Oyna', icon: <Play className="w-3.5 h-3.5" strokeWidth={2.2} /> },
    { id: 'instance', label: en ? 'My Mods' : 'Modlarım', icon: <Layers className="w-3.5 h-3.5" strokeWidth={2} /> },
    { id: 'discover', label: en ? 'Discover' : 'Keşfet', icon: <Compass className="w-3.5 h-3.5" strokeWidth={2} /> },
    { id: 'skins', label: en ? 'Skins' : 'Skinler', icon: <Shirt className="w-3.5 h-3.5" strokeWidth={2} /> },
    { id: 'reward', label: en ? 'Reward' : 'Ödül', icon: <Gift className="w-3.5 h-3.5" strokeWidth={2} />, dot: rewardReadyDot },
    { id: 'screenshots', label: en ? 'Gallery' : 'Galeri', icon: <ImageIcon className="w-3.5 h-3.5" strokeWidth={2} /> }
  ];

  const handleSaveNick = async (e: React.FormEvent) => {
    e.preventDefault();
    const ok = await onSetAccount(nickInput.trim());
    if (ok) setMenuOpen(false);
  };

  const handleCopy = () => {
    onCopyIp();
    setCopiedIp(true);
    setTimeout(() => setCopiedIp(false), 1600);
  };

  return (
    <header className="mw-shell-top-in titlebar-drag h-[56px] shrink-0 bg-rail/95 border-b border-borderSubtle flex items-center justify-between px-4 gap-3 select-none z-50">
      {/* Left: Brand Identity + Live IP Pill */}
      <div className="titlebar-no-drag flex items-center gap-3 shrink-0">
        <button
          type="button"
          onClick={() => onNavigate('home')}
          className="flex items-center gap-2.5 group"
          title="Moonweel Launcher"
        >
          <div
            className="w-8 h-8 rounded-xl border border-accent/45 group-hover:border-accent flex items-center justify-center shadow-[0_4px_14px_rgba(37,99,235,0.28)] group-hover:shadow-[0_0_18px_rgb(var(--mw-accent)/0.55)] transition-all duration-200 group-hover:scale-105 group-active:scale-95"
            style={{ background: 'linear-gradient(145deg, #132852 0%, #091328 100%)' }}
          >
            <img src="./logo.png" alt="Moonweel" className="w-5 h-5 object-contain transition-transform duration-300 group-hover:scale-110" />
          </div>
          <div className="text-left leading-none hidden md:block">
            <div className="mw-brand-word font-black text-[14px] tracking-[0.09em] uppercase bg-gradient-to-r from-white via-sky-100 to-sky-300 bg-clip-text text-transparent">
              MOONWEEL
            </div>
            <div className="text-[9.5px] font-bold tracking-[0.14em] uppercase text-slate-400 mt-0.5 tabular-nums">
              CLIENT{appVersion ? ` · v${appVersion}` : ''}
            </div>
          </div>
        </button>

        <button
          type="button"
          onClick={handleCopy}
          title="moonweel.net IP adresini kopyala"
          className="hidden xl:inline-flex items-center gap-1.5 h-7 px-2.5 rounded-full bg-surface hover:bg-surfaceHover border border-borderSubtle text-[11px] font-semibold text-slate-200 transition-colors"
        >
          <span className={`w-2 h-2 rounded-full shrink-0 ${online ? 'bg-emerald-400 mw-live-dot shadow-[0_0_6px_rgba(52,211,153,0.75)]' : 'bg-slate-500'}`} />
          {copiedIp ? (
            <>
              <Check className="w-3 h-3 text-accent" />
              <span className="text-accent">Kopyalandı</span>
            </>
          ) : (
            <>
              <span className="tabular-nums font-bold text-white">{players}</span>
              <span className="text-slate-400">·</span>
              <span className="text-slate-300 font-mono text-[10.5px]">moonweel.net</span>
              <Copy className="w-2.5 h-2.5 text-slate-500" />
            </>
          )}
        </button>

        <div
          data-testid="active-launchers-pill"
          title={en ? 'Players currently using Moonweel Launcher' : 'Şu an Moonweel Launcher ile oynayan aktif oyuncu sayısı'}
          className="hidden lg:inline-flex items-center gap-1.5 h-7 px-2.5 rounded-full bg-sky-500/12 border border-sky-400/35 text-[11px] font-semibold text-sky-100"
        >
          <span className="w-4 h-4 rounded-[4px] bg-gradient-to-br from-sky-400 to-blue-600 text-[9px] font-black text-white inline-flex items-center justify-center shadow-[0_0_8px_rgba(56,189,248,0.55)] shrink-0">
            M
          </span>
          <span className="tabular-nums font-extrabold text-white">{launcherPlayers}</span>
          <span className="text-sky-200/85 text-[10.5px]">{en ? 'active' : 'aktif'}</span>
        </div>
      </div>

      {/* Center: Primary Labeled Navigation Ribbon with GPU Sliding Active Pill */}
      <nav ref={navRef} className="relative titlebar-no-drag flex items-center gap-0.5 p-1 rounded-xl bg-inputBg border border-borderSubtle">
        <span
          aria-hidden="true"
          className="mw-nav-slider mw-btn-primary pointer-events-none absolute top-1 bottom-1 left-0 rounded-lg"
          style={{
            width: slider.width,
            transform: `translate3d(${slider.left}px, 0, 0)`,
            opacity: slider.visible ? 1 : 0
          }}
        />
        {tabs.map((t) => {
          const active = page === t.id;
          return (
            <button
              key={t.id}
              ref={(el) => {
                tabRefs.current[t.id] = el;
              }}
              type="button"
              onClick={() => onNavigate(t.id)}
              title={t.label}
              className={`relative z-10 h-8 px-2.5 xl:px-3 rounded-lg text-[11.5px] xl:text-[12px] font-bold flex items-center gap-1.5 transition-colors duration-150 whitespace-nowrap ${
                active
                  ? 'text-white mw-keep-white'
                  : 'text-slate-300 hover:text-white hover:bg-surfaceHover/60'
              }`}
            >
              {t.icon}
              <span>{t.label}</span>
              {t.dot && !active && (
                <span className="w-1.5 h-1.5 rounded-full bg-purple-400 mw-live-dot shrink-0" />
              )}
            </button>
          );
        })}
      </nav>

      {/* Right: Status Chips + Account Dropdown + Settings + Window Controls */}
      <div className="titlebar-no-drag flex items-center gap-1.5 shrink-0">
        {progress && progress.active && (
          <div className="hidden xl:flex items-center gap-1.5 h-7 px-2.5 rounded-full bg-amber-500/15 border border-amber-400/40 text-amber-300 text-[11px] font-bold max-w-[175px]">
            <Loader2 className="w-3 h-3 shrink-0 animate-spin" />
            <span className="truncate">{progress.stage}</span>
            <span className="font-mono shrink-0">%{progress.percent}</span>
          </div>
        )}

        {!progress?.active && modUpdateCount > 0 && updateState?.phase !== 'ready' && (
          <button
            type="button"
            onClick={onUpdateMods}
            className="hidden xl:flex items-center gap-1 h-7 px-2.5 rounded-full bg-amber-500/15 hover:bg-amber-500/25 border border-amber-400/40 text-amber-300 text-[11px] font-bold transition-colors"
            title="Yüklü modları güncelle"
          >
            <Download className="w-3 h-3" />
            <span>{modUpdateCount}</span>
          </button>
        )}

        {updateState?.phase === 'available' && (
          <button
            type="button"
            onClick={onDownloadUpdate}
            className="flex items-center gap-1 h-7 px-2.5 rounded-full bg-accent/15 hover:bg-accent/25 border border-accent/50 text-accent text-[11px] font-bold transition-colors"
            title={`v${updateState.latestVersion} indir`}
          >
            <ArrowDownCircle className="w-3.5 h-3.5" />
            <span className="hidden xl:inline">v{updateState.latestVersion}</span>
          </button>
        )}

        {updateState?.phase === 'downloading' && (
          <div className="flex items-center gap-1 h-7 px-2.5 rounded-full bg-accent/15 border border-accent/45 text-accent text-[11px] font-bold">
            <Loader2 className="w-3 h-3 animate-spin" />
            <span>%{updateState.percent}</span>
          </div>
        )}

        {updateState?.phase === 'ready' && (
          <button
            type="button"
            disabled={installingUpdate}
            onClick={onInstallUpdate}
            className="mw-hover-lift mw-btn-sheen flex items-center gap-1.5 h-7 px-2.5 rounded-full bg-emerald-500/18 hover:bg-emerald-500/28 border border-emerald-400/65 text-emerald-200 text-[11px] font-bold disabled:opacity-70"
            title={`v${updateState.latestVersion} hazır — Tek tıkla güncelle`}
          >
            {installingUpdate ? <Loader2 className="w-3 h-3 shrink-0 animate-spin" /> : <RefreshCw className="w-3 h-3 shrink-0" />}
            <span>{installingUpdate ? 'Kuruluyor...' : `v${updateState.latestVersion} Güncelle`}</span>
          </button>
        )}

        {firstRunning && runningProfile && page !== 'home' && page !== 'instance' && (
          <div className="hidden xl:flex items-center gap-1 h-7 pl-2 pr-1 rounded-full bg-surface border border-emerald-400/35 text-[11px] font-semibold text-white">
            <span className="w-1.5 h-1.5 rounded-full bg-emerald-400" />
            <span className="max-w-[78px] truncate">{runningProfile.name}</span>
            <button
              type="button"
              onClick={() => onStopProfile(firstRunning.profileId)}
              className="w-5 h-5 rounded-full flex items-center justify-center text-rose-400 hover:bg-rose-500/20"
              title="Oyunu Durdur"
            >
              <OctagonX className="w-3 h-3" />
            </button>
            <button
              type="button"
              onClick={() => onOpenLogs(firstRunning.profileId)}
              className="w-5 h-5 rounded-full flex items-center justify-center text-slate-300 hover:bg-surfaceHover"
              title="Kayıtlar"
            >
              <Terminal className="w-3 h-3" />
            </button>
          </div>
        )}

        {/* Anchored Account Switcher Pill */}
        <div className="relative" ref={popRef}>
          <button
            type="button"
            onClick={() => setMenuOpen((v) => !v)}
            data-testid="account-menu-btn"
            className={`h-8 pl-1.5 pr-2.5 rounded-xl border flex items-center gap-2 transition-colors ${
              menuOpen || !activeUsername
                ? 'bg-accent/15 border-accent/55 text-white'
                : 'bg-surface hover:bg-surfaceHover border-borderSubtle text-white'
            }`}
            title={activeUsername ? `Hesap: ${activeUsername}` : 'Oyuncu adı belirle'}
          >
            <div className="w-5 h-5 rounded-md bg-[#090f1d] overflow-hidden shrink-0 flex items-center justify-center border border-accent/25">
              {activeSkinDataUrl ? (
                <SkinHeadAvatar src={activeSkinDataUrl} size={20} />
              ) : activeUsername && !imgErr ? (
                <img
                  src={`https://mc-heads.net/avatar/${encodeURIComponent(activeUsername)}/24`}
                  alt={activeUsername}
                  className="w-full h-full object-cover pixelated"
                  onError={() => setImgErr(true)}
                />
              ) : (
                <User className="w-3 h-3 text-accent" />
              )}
            </div>
            <span className="text-[12px] font-bold max-w-[92px] truncate">
              {activeUsername || (en ? 'Sign in' : 'Hesap Ekle')}
            </span>
            <ChevronDown className={`w-3 h-3 text-slate-400 transition-transform ${menuOpen ? 'rotate-180' : ''}`} />
          </button>

          {menuOpen && (
            <div className="mw-pop-down absolute right-0 mt-2 w-[272px] rounded-2xl bg-panel border border-borderSubtle shadow-2xl shadow-black/60 p-3.5 z-50 space-y-3">
              <div className="flex items-center justify-between">
                <span className="text-[11px] font-bold uppercase tracking-wider text-slate-400">
                  Oyuncu Hesabı
                </span>
                <span className="text-[10.5px] font-semibold text-accent">
                  {activeAccountType === 'microsoft' ? 'Premium' : 'AuthMe'}
                </span>
              </div>

              <div className="grid grid-cols-2 gap-1 p-0.5 rounded-lg bg-inputBg border border-borderSubtle">
                <button
                  type="button"
                  onClick={() => setAuthTab('offline')}
                  className={`h-7 rounded-md text-[11px] font-semibold transition-colors ${
                    authTab === 'offline' ? 'bg-accent/20 text-accent' : 'text-slate-400 hover:text-white'
                  }`}
                >
                  AuthMe
                </button>
                <button
                  type="button"
                  onClick={() => setAuthTab('microsoft')}
                  className={`h-7 rounded-md text-[11px] font-semibold transition-colors flex items-center justify-center gap-1 ${
                    authTab === 'microsoft' ? 'bg-accent/20 text-accent' : 'text-slate-400 hover:text-white'
                  }`}
                >
                  <svg viewBox="0 0 21 21" className="w-2.5 h-2.5 shrink-0" aria-hidden="true">
                    <rect x="1" y="1" width="9" height="9" fill="#f25022" />
                    <rect x="11" y="1" width="9" height="9" fill="#7fba00" />
                    <rect x="1" y="11" width="9" height="9" fill="#00a4ef" />
                    <rect x="11" y="11" width="9" height="9" fill="#ffb900" />
                  </svg>
                  Microsoft
                </button>
              </div>

              {authTab === 'offline' ? (
                <div className="space-y-2.5">
                  <form onSubmit={handleSaveNick} className="space-y-2">
                    <div className="relative">
                      <User className="w-3.5 h-3.5 text-slate-400 absolute left-2.5 top-1/2 -translate-y-1/2" />
                      <input
                        type="text"
                        value={nickInput}
                        onChange={(e) => setNickInput(e.target.value)}
                        placeholder="Oyun içi kullanıcı adın"
                        maxLength={16}
                        className="w-full h-9 pl-8 pr-2.5 rounded-xl bg-inputBg border border-borderSubtle focus:border-accent outline-none text-[12.5px] text-white placeholder:text-slate-500 selectable"
                      />
                    </div>
                    <button
                      type="submit"
                      className="w-full h-8 rounded-xl mw-btn-primary font-bold text-[12px] flex items-center justify-center gap-1.5"
                    >
                      <Check className="w-3.5 h-3.5" />
                      Kaydet ve Kullan
                    </button>
                  </form>

                  {savedUsernames.length > 0 && (
                    <div className="pt-2 border-t border-borderSubtle space-y-1">
                      <div className="text-[10.5px] text-slate-400 font-semibold">Kayıtlı hesaplar</div>
                      <div className="flex flex-wrap gap-1.5">
                        {savedUsernames.map((u) => {
                          const isCur = activeAccountType === 'offline' && u.toLowerCase() === activeUsername.toLowerCase();
                          return (
                            <div
                              key={u}
                              className={`inline-flex items-center gap-1 pl-2 pr-1 py-0.5 rounded-lg text-[11px] border ${
                                isCur
                                  ? 'bg-accent/15 border-accent/50 text-accent font-semibold'
                                  : 'bg-inputBg border-borderSubtle text-slate-200 hover:border-slate-500'
                              }`}
                            >
                              <button
                                type="button"
                                onClick={async () => {
                                  await onSetAccount(u);
                                  setMenuOpen(false);
                                }}
                                className="truncate max-w-[110px]"
                              >
                                {u}
                              </button>
                              <button
                                type="button"
                                onClick={() => onRemoveAccount(u)}
                                className="text-slate-500 hover:text-rose-400"
                                title="Kaldır"
                              >
                                <X className="w-2.5 h-2.5" />
                              </button>
                            </div>
                          );
                        })}
                      </div>
                    </div>
                  )}
                </div>
              ) : (
                <div className="space-y-2">
                  {microsoftAccounts.map((acc) => {
                    const isActive =
                      activeAccountType === 'microsoft' &&
                      activeMicrosoftUuid.toLowerCase() === acc.uuid.toLowerCase();
                    return (
                      <div
                        key={acc.uuid}
                        className={`flex items-center gap-2 p-1.5 rounded-xl border ${
                          isActive ? 'bg-accent/15 border-accent/45' : 'bg-inputBg border-borderSubtle'
                        }`}
                      >
                        <img
                          src={`https://mc-heads.net/avatar/${encodeURIComponent(acc.username)}/32`}
                          alt={acc.username}
                          className="w-7 h-7 rounded-md pixelated shrink-0"
                        />
                        <button
                          type="button"
                          onClick={() => {
                            onMsSelect(acc.uuid);
                            setMenuOpen(false);
                          }}
                          className="flex-1 min-w-0 text-left"
                        >
                          <div className="text-[12px] font-semibold text-white truncate flex items-center gap-1">
                            {acc.username}
                            <BadgeCheck className="w-3 h-3 text-accent shrink-0" />
                          </div>
                          <div className="text-[10px] text-slate-400">
                            {isActive ? 'Aktif · Premium' : 'Seçmek için tıkla'}
                          </div>
                        </button>
                        <button
                          type="button"
                          onClick={() => onMsRemove(acc.uuid)}
                          className="text-slate-500 hover:text-rose-400 p-1"
                          title="Kaldır"
                        >
                          <X className="w-3 h-3" />
                        </button>
                      </div>
                    );
                  })}

                  {msLoggingIn ? (
                    <button
                      type="button"
                      onClick={onMsCancel}
                      className="w-full h-8 rounded-xl bg-amber-500/15 border border-amber-400/40 text-amber-200 text-[11.5px] font-semibold flex items-center justify-center gap-1.5"
                    >
                      <Loader2 className="w-3.5 h-3.5 animate-spin" />
                      Bekleniyor (İptal)
                    </button>
                  ) : (
                    <button
                      type="button"
                      onClick={() => {
                        setMenuOpen(false);
                        onMsLogin();
                      }}
                      className="w-full h-8 rounded-xl bg-inputBg hover:bg-surfaceHover border border-borderSubtle text-white text-[12px] font-semibold flex items-center justify-center gap-2"
                    >
                      Microsoft ile Giriş Yap
                    </button>
                  )}

                  {!msConfigured && (
                    <p className="text-[10.5px] text-slate-400 leading-snug">
                      moonweel.net girişi için <strong>AuthMe</strong> sekmesini kullanabilirsin.{' '}
                      <button
                        type="button"
                        onClick={() => {
                          setMenuOpen(false);
                          onOpenMsSettings();
                        }}
                        className="text-accent font-semibold hover:underline"
                      >
                        Ayarlar
                      </button>
                    </p>
                  )}
                </div>
              )}
            </div>
          )}
        </div>

        {onToggleWinterTheme && (
          <button
            type="button"
            onClick={onToggleWinterTheme}
            title={winterTheme ? 'Yılbaşı Kış Havası Açık (kapatmak için tıkla)' : 'Yılbaşı Kış Havasını Aç'}
            className={`w-8 h-8 rounded-xl border flex items-center justify-center transition-colors ${
              winterTheme
                ? 'bg-sky-500/16 border-sky-400/50 text-sky-300 shadow-[0_0_12px_rgba(56,189,248,0.25)]'
                : 'bg-surface hover:bg-surfaceHover border-borderSubtle text-slate-400 hover:text-white'
            }`}
          >
            <Snowflake className="w-4 h-4" />
          </button>
        )}

        {/* Settings Button */}
        <button
          type="button"
          onClick={() => onNavigate('settings')}
          title={en ? 'Settings' : 'Ayarlar'}
          className={`group w-8 h-8 rounded-xl border flex items-center justify-center transition-colors ${
            page === 'settings'
              ? 'bg-accent/20 border-accent text-accent'
              : 'bg-surface hover:bg-surfaceHover border-borderSubtle text-slate-300 hover:text-white'
          }`}
        >
          <Settings className={`w-4 h-4 transition-transform duration-300 ${page === 'settings' ? 'rotate-45' : 'group-hover:rotate-45'}`} />
        </button>

        {/* Window Controls */}
        <div className="flex items-center ml-1 pl-1.5 border-l border-borderSubtle/80">
          <button
            type="button"
            onClick={() => window.moonweel.minimize()}
            className="w-7 h-7 rounded-md flex items-center justify-center text-slate-400 hover:text-white hover:bg-surfaceHover transition-colors"
            title={en ? 'Minimize' : 'Küçült'}
          >
            <Minus className="w-3.5 h-3.5" />
          </button>
          <button
            type="button"
            onClick={() => window.moonweel.maximize()}
            className="w-7 h-7 rounded-md flex items-center justify-center text-slate-400 hover:text-white hover:bg-surfaceHover transition-colors"
            title={isMaximized ? (en ? 'Restore' : 'Önceki boyut') : en ? 'Maximize' : 'Ekranı kapla'}
          >
            {isMaximized ? <Copy className="w-3 h-3" /> : <Square className="w-2.5 h-2.5" />}
          </button>
          <button
            type="button"
            onClick={() => window.moonweel.close()}
            className="w-7 h-7 rounded-md flex items-center justify-center text-slate-400 hover:text-white hover:bg-rose-600/90 transition-colors"
            title={en ? 'Close' : 'Kapat'}
          >
            <X className="w-3.5 h-3.5" />
          </button>
        </div>
      </div>
    </header>
  );
};
