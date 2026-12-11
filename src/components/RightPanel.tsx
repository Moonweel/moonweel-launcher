import React, { useState, useEffect } from 'react';
import {
  Check,
  Copy,
  Gift,
  Sparkles,
  User,
  X,
  ExternalLink,
  ShieldCheck,
  Radio,
  Loader2,
  Settings,
  BadgeCheck
} from 'lucide-react';
import { AccountType, MicrosoftAccount, RewardStatus, ServerNewsItem, ServerStatus } from '../types';
import { SkinHeadAvatar } from './SkinViewer3D';

interface RightPanelProps {
  activeUsername: string;
  activeAccountType: AccountType;
  activeMicrosoftUuid: string;
  activeSkinDataUrl?: string | null;
  savedUsernames: string[];
  microsoftAccounts: MicrosoftAccount[];
  msConfigured: boolean;
  msLoggingIn: boolean;
  serverStatus: ServerStatus | null;
  rewardStatus: RewardStatus | null;
  onSetAccount: (username: string) => Promise<boolean>;
  onRemoveAccount: (username: string) => void;
  onMsLogin: () => void;
  onMsCancel: () => void;
  onMsSelect: (uuid: string) => void;
  onMsRemove: (uuid: string) => void;
  onOpenMsSettings: () => void;
  onOpenReward: () => void;
  onCopyIp: () => void;
}

const FALLBACK_NEWS: ServerNewsItem[] = [
  {
    title: 'Moonweel Launcher v1.0 Yayında',
    summary: 'Modrinth tarzı Türkçe panel, tek tıkla 14 FPS modu ve ücretsiz 1× Amethyst Key ödülü.',
    date: '10 Aralık 2026',
    tag: 'YENİ',
    url: 'https://moonweel.net/launcher/'
  },
  {
    title: 'Hilesiz Adil Oyun Koruması',
    summary: 'Wurst, Meteor, Freecam ve OpSec gibi yasaklı modlar başlatma öncesi otomatik engellenir.',
    date: 'Aralık 2026',
    tag: 'GÜVENLİK',
    url: 'https://moonweel.net/kurallar/'
  }
];

export const RightPanel: React.FC<RightPanelProps> = ({
  activeUsername,
  activeAccountType,
  activeMicrosoftUuid,
  activeSkinDataUrl,
  savedUsernames,
  microsoftAccounts,
  msConfigured,
  msLoggingIn,
  serverStatus,
  rewardStatus,
  onSetAccount,
  onRemoveAccount,
  onMsLogin,
  onMsCancel,
  onMsSelect,
  onMsRemove,
  onOpenMsSettings,
  onOpenReward,
  onCopyIp
}) => {
  const [authTab, setAuthTab] = useState<AccountType>(activeAccountType || 'offline');
  const [input, setInput] = useState(activeUsername);
  const [editing, setEditing] = useState(!activeUsername);
  const [imgError, setImgError] = useState(false);
  const [copied, setCopied] = useState(false);

  useEffect(() => {
    setAuthTab(activeAccountType || 'offline');
  }, [activeAccountType]);

  useEffect(() => {
    setInput(activeUsername);
    setImgError(false);
    if (activeUsername) setEditing(false);
  }, [activeUsername]);

  const handleSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    const ok = await onSetAccount(input.trim());
    if (ok) setEditing(false);
  };

  const handleCopy = () => {
    onCopyIp();
    setCopied(true);
    setTimeout(() => setCopied(false), 1600);
  };

  const online = serverStatus?.server?.online ?? false;
  const players = serverStatus?.server?.players ?? 0;
  const smpPlayers = serverStatus?.server?.smpPlayers ?? 0;
  const maxPlayers = serverStatus?.server?.maxPlayers ?? 2999;
  const claimed = Boolean(rewardStatus?.accountClaimed || rewardStatus?.deviceClaimed);
  const news = serverStatus?.news && serverStatus.news.length > 0 ? serverStatus.news : FALLBACK_NEWS;

  return (
    <aside className="w-[266px] shrink-0 bg-panel border-l border-borderSubtle/80 flex flex-col overflow-y-auto p-3.5 gap-3.5">
      {/* Account Card (AuthMe Offline + Microsoft Premium) */}
      <div className="rounded-xl bg-surface/90 border border-borderSubtle p-3 shadow-sm">
        <div className="grid grid-cols-2 gap-1 p-0.5 rounded-lg bg-inputBg border border-borderSubtle mb-2.5">
          <button
            type="button"
            onClick={() => setAuthTab('offline')}
            className={`h-6 rounded-md text-[11px] font-semibold transition-colors ${
              authTab === 'offline' ? 'bg-accent/20 text-accent' : 'text-slate-400 hover:text-white'
            }`}
          >
            AuthMe
          </button>
          <button
            type="button"
            onClick={() => setAuthTab('microsoft')}
            className={`h-6 rounded-md text-[11px] font-semibold transition-colors flex items-center justify-center gap-1 ${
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

        {authTab === 'microsoft' ? (
          <div className="space-y-2">
            {microsoftAccounts.length > 0 && (
              <div className="space-y-1.5">
                {microsoftAccounts.map((acc) => {
                  const isActive =
                    activeAccountType === 'microsoft' &&
                    activeMicrosoftUuid.toLowerCase() === acc.uuid.toLowerCase();
                  return (
                    <div
                      key={acc.uuid}
                      className={`flex items-center gap-2 p-1.5 rounded-lg border transition-colors ${
                        isActive ? 'bg-accent/15 border-accent/45' : 'bg-inputBg border-borderSubtle hover:border-slate-500'
                      }`}
                    >
                      <img
                        src={`https://mc-heads.net/avatar/${encodeURIComponent(acc.username)}/36`}
                        alt={acc.username}
                        className="w-7 h-7 rounded-md pixelated shrink-0 bg-rail"
                      />
                      <button
                        type="button"
                        onClick={() => onMsSelect(acc.uuid)}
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
                        className="text-slate-500 hover:text-rose-400 p-0.5"
                        title="Hesabı kaldır"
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
                className="w-full h-8 rounded-lg bg-amber-500/15 hover:bg-amber-500/25 border border-amber-400/40 text-amber-200 text-[11.5px] font-semibold flex items-center justify-center gap-1.5"
              >
                <Loader2 className="w-3.5 h-3.5 animate-spin" />
                Tarayıcı bekleniyor (İptal)
              </button>
            ) : (
              <button
                type="button"
                onClick={onMsLogin}
                className="w-full h-8 rounded-lg bg-inputBg hover:bg-surfaceHover border border-borderSubtle hover:border-accent/50 text-white text-[12px] font-semibold flex items-center justify-center gap-2 transition-colors"
              >
                <svg viewBox="0 0 21 21" className="w-3.5 h-3.5 shrink-0" aria-hidden="true">
                  <rect x="1" y="1" width="9" height="9" fill="#f25022" />
                  <rect x="11" y="1" width="9" height="9" fill="#7fba00" />
                  <rect x="1" y="11" width="9" height="9" fill="#00a4ef" />
                  <rect x="11" y="11" width="9" height="9" fill="#ffb900" />
                </svg>
                Microsoft ile Giriş Yap
              </button>
            )}

            {!msConfigured && (
              <div className="rounded-lg bg-inputBg border border-borderSubtle p-2 text-[10.5px] text-slate-400 leading-snug">
                Azure Client ID henüz bağlı değil.{' '}
                <button
                  type="button"
                  onClick={onOpenMsSettings}
                  className="text-accent font-semibold hover:underline inline-flex items-center gap-0.5"
                >
                  <Settings className="w-2.5 h-2.5" />
                  Ayarlar’dan ekle
                </button>
              </div>
            )}
          </div>
        ) : (
          <>
            {!editing && activeUsername && activeAccountType === 'offline' ? (
              <div className="flex items-center gap-2.5">
                <div className="w-10 h-10 rounded-lg bg-[#090f1d] border border-accent/25 overflow-hidden shrink-0 flex items-center justify-center relative">
                  {activeSkinDataUrl ? (
                    <SkinHeadAvatar src={activeSkinDataUrl} size={40} />
                  ) : !imgError ? (
                    <img
                      src={`https://mc-heads.net/avatar/${encodeURIComponent(activeUsername)}/48`}
                      alt={activeUsername}
                      className="w-full h-full object-cover pixelated"
                      onError={() => setImgError(true)}
                    />
                  ) : (
                    <span className="text-sm font-bold text-accent">{activeUsername[0].toUpperCase()}</span>
                  )}
                </div>
                <div className="min-w-0 flex-1">
                  <div className="text-[13.5px] font-semibold text-white truncate">{activeUsername}</div>
                  <div className="text-[11px] text-slate-400">Çevrimdışı hesap</div>
                </div>
                <button
                  onClick={() => setEditing(true)}
                  className="text-[11.5px] font-medium px-2 py-1 rounded-md bg-surfaceHover hover:bg-surfaceActive text-slate-200 transition-colors"
                >
                  Değiştir
                </button>
              </div>
            ) : (
              <form onSubmit={handleSubmit} className="space-y-2">
                <div className="relative">
                  <User className="w-3.5 h-3.5 text-slate-400 absolute left-2.5 top-1/2 -translate-y-1/2" />
                  <input
                    type="text"
                    value={input}
                    onChange={(e) => setInput(e.target.value)}
                    placeholder="Oyun içi kullanıcı adın"
                    maxLength={16}
                    className="w-full h-8 pl-8 pr-2.5 rounded-lg bg-inputBg border border-borderSubtle focus:border-accent outline-none text-[12.5px] text-white placeholder:text-slate-500 selectable"
                  />
                </div>
                <div className="flex items-center gap-1.5">
                  <button
                    type="submit"
                    className="flex-1 h-7 rounded-lg mw-btn-primary font-semibold text-[12px] flex items-center justify-center gap-1"
                  >
                    <Check className="w-3.5 h-3.5" />
                    Kaydet
                  </button>
                  {activeUsername && activeAccountType === 'offline' && (
                    <button
                      type="button"
                      onClick={() => {
                        setInput(activeUsername);
                        setEditing(false);
                      }}
                      className="h-7 px-2.5 rounded-lg bg-surfaceHover text-slate-300 text-[12px] hover:bg-surfaceActive"
                    >
                      İptal
                    </button>
                  )}
                </div>
              </form>
            )}

            {savedUsernames.length > 0 && (savedUsernames.length > 1 || activeAccountType === 'microsoft') && (
              <div className="flex flex-wrap gap-1 mt-2.5 pt-2.5 border-t border-borderSubtle/70">
                {savedUsernames.map((u) => {
                  const isCur = activeAccountType === 'offline' && u.toLowerCase() === activeUsername.toLowerCase();
                  return (
                    <div
                      key={u}
                      className={`inline-flex items-center gap-1 pl-2 pr-1 py-0.5 rounded-md text-[11px] border transition-colors ${
                        isCur
                          ? 'bg-accent/15 border-accent/40 text-accent font-medium'
                          : 'bg-inputBg border-borderSubtle text-slate-300 hover:border-slate-500'
                      }`}
                    >
                      <button type="button" onClick={() => onSetAccount(u)} className="truncate max-w-[96px]">
                        {u}
                      </button>
                      <button
                        type="button"
                        onClick={() => onRemoveAccount(u)}
                        className="text-slate-500 hover:text-rose-400"
                        title="Listeden kaldır"
                      >
                        <X className="w-2.5 h-2.5" />
                      </button>
                    </div>
                  );
                })}
              </div>
            )}
          </>
        )}
      </div>

      {/* Live Server Status Card */}
      <div className="mw-hero-keep-dark rounded-xl bg-gradient-to-br from-[#12203b] via-[#13223e] to-[#10192d] border border-sky-400/25 p-3">
        <div className="flex items-center justify-between mb-1.5">
          <div className="flex items-center gap-1.5">
            <span className={`w-2 h-2 rounded-full ${online ? 'bg-emerald-400 shadow-[0_0_6px_rgba(52,211,153,0.75)]' : 'bg-slate-500'}`} />
            <span className="text-[12.5px] font-semibold text-white">moonweel.net</span>
          </div>
          <span className="text-[11px] font-mono text-sky-300/80">1.21.11</span>
        </div>
        <div className="flex items-baseline justify-between mb-2.5">
          <div>
            <span className="text-[20px] font-extrabold text-white tabular-nums">{players}</span>
            <span className="text-[11.5px] text-slate-400 ml-1">/ {maxPlayers} çevrimiçi</span>
          </div>
          {smpPlayers > 0 && (
            <span className="inline-flex items-center gap-1 text-[10.5px] font-semibold text-sky-200 bg-sky-500/15 border border-sky-400/30 px-1.5 py-0.5 rounded-md">
              <Radio className="w-2.5 h-2.5 text-sky-300" />
              SMP {smpPlayers}
            </span>
          )}
        </div>
        <button
          onClick={handleCopy}
          className="w-full h-7 rounded-lg bg-[#09101f] hover:bg-surfaceHover border border-borderSubtle text-[11.5px] font-medium text-slate-200 flex items-center justify-center gap-1.5 transition-colors"
        >
          {copied ? (
            <>
              <Check className="w-3.5 h-3.5 text-accent" />
              <span className="text-accent">IP Kopyalandı</span>
            </>
          ) : (
            <>
              <Copy className="w-3 h-3 text-zinc-400" />
              Sunucu Adresini Kopyala
            </>
          )}
        </button>
      </div>

      {/* Amethyst Key Reward Promo Card */}
      <button
        onClick={onOpenReward}
        className="mw-hero-keep-dark text-left rounded-xl p-3 border border-indigo-400/35 bg-gradient-to-br from-[#2a1d4f] via-[#171c3a] to-[#122b49] hover:border-sky-300/60 transition-all group shadow-sm"
      >
        <div className="flex items-center justify-between mb-1">
          <span className="inline-flex items-center gap-1 text-[10.5px] font-bold uppercase tracking-wider text-purple-300">
            <Sparkles className="w-3 h-3" />
            Launcher Ödülü
          </span>
          <span
            className={`text-[10px] font-semibold px-1.5 py-0.5 rounded-full ${
              claimed
                ? 'bg-emerald-500/20 text-emerald-300'
                : 'bg-purple-500/25 text-purple-200'
            }`}
          >
            {claimed ? 'Alındı' : 'Ücretsiz'}
          </span>
        </div>
        <div className="flex items-center gap-2 mt-1">
          <div className="w-8 h-8 rounded-lg bg-purple-500/20 border border-purple-400/30 flex items-center justify-center shrink-0 text-purple-200 group-hover:scale-105 transition-transform">
            <Gift className="w-4 h-4" />
          </div>
          <div className="min-w-0">
            <div className="text-[13px] font-bold text-white leading-tight">1× Amethyst Key</div>
            <div className="text-[11px] text-zinc-300/85 leading-snug mt-0.5">
              {claimed ? 'Ödülün hesabına teslim edildi.' : 'Oyuna gir ve tek tıkla al →'}
            </div>
          </div>
        </div>
      </button>

      {/* News Column (Modrinth right sidebar inspired) */}
      <div className="flex flex-col gap-2.5 pt-0.5">
        <div className="flex items-center justify-between">
          <h3 className="text-[13.5px] font-bold text-zinc-100">Duyurular</h3>
          <button
            onClick={() => window.moonweel.openExternal('https://moonweel.net')}
            className="text-[11px] text-zinc-400 hover:text-accent flex items-center gap-1 transition-colors"
          >
            Site
            <ExternalLink className="w-3 h-3" />
          </button>
        </div>

        {news.slice(0, 3).map((item, idx) => (
          <div
            key={item.id || idx}
            onClick={() => item.url && window.moonweel.openExternal(item.url)}
            className={`rounded-xl overflow-hidden bg-surface border border-borderSubtle hover:border-zinc-600 transition-all ${
              item.url ? 'cursor-pointer' : ''
            }`}
          >
            {item.image ? (
              <div className="h-[88px] w-full bg-[#101318] overflow-hidden relative">
                <img
                  src={item.image}
                  alt={item.title}
                  referrerPolicy="no-referrer"
                  className="w-full h-full object-cover"
                  onError={(e) => {
                    (e.currentTarget.parentElement as HTMLElement).style.display = 'none';
                  }}
                />
                <div className="absolute inset-0 bg-gradient-to-t from-surface/75 via-transparent to-transparent" />
                {item.tag && (
                  <span className="absolute top-2 left-2 text-[9.5px] font-bold tracking-wider px-1.5 py-0.5 rounded bg-[#071021]/85 text-white mw-keep-white border border-sky-400/40">
                    {item.tag}
                  </span>
                )}
              </div>
            ) : (
              <div
                className={`h-[76px] w-full flex items-center justify-center relative overflow-hidden ${
                  idx === 0
                    ? 'bg-gradient-to-br from-emerald-600/30 via-[#152424] to-sky-600/30'
                    : 'bg-gradient-to-br from-purple-600/25 via-[#1c1726] to-cyan-600/20'
                }`}
              >
                {idx === 0 ? (
                  <img src="./logo.png" alt="" className="w-10 h-10 object-contain drop-shadow-lg" />
                ) : (
                  <ShieldCheck className="w-9 h-9 text-purple-300/80" />
                )}
                {item.tag && (
                  <span className="absolute top-2 left-2 text-[9.5px] font-bold tracking-wider px-1.5 py-0.5 rounded bg-black/55 text-emerald-300 border border-emerald-400/25">
                    {item.tag}
                  </span>
                )}
              </div>
            )}
            <div className="p-2.5">
              <div className="text-[12.5px] font-semibold text-white leading-snug">{item.title}</div>
              <p className="text-[11px] text-zinc-400 leading-relaxed mt-1 line-clamp-3">
                {item.subtitle || item.summary || ''}
              </p>
              {item.date && <div className="text-[10px] text-zinc-500 mt-1.5">{item.date}</div>}
            </div>
          </div>
        ))}
      </div>
    </aside>
  );
};
