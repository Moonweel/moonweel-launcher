import React, { useEffect, useRef, useState } from 'react';
import {
  Gift,
  Sparkles,
  Download,
  Check,
  ExternalLink,
  Crown,
  Pencil,
  Clock,
  ShieldCheck,
  SlidersHorizontal,
  ArrowRight,
  Shirt,
  Loader2,
  Compass
} from 'lucide-react';
import {
  ContentItem,
  Profile,
  RecommendedMod,
  RewardStatus,
  ServerNewsItem,
  ServerStatus,
  formatLastPlayed,
  formatPlaytime,
  loaderLabel
} from '../types';
import { SkinViewer3D } from './SkinViewer3D';

interface HomeViewProps {
  activeProfile: Profile;
  activeUsername: string;
  activeSkinDataUrl?: string | null;
  activeSkinVariant?: 'classic' | 'slim';
  installedItems: ContentItem[];
  serverStatus: ServerStatus | null;
  rewardStatus: RewardStatus | null;
  recommended: RecommendedMod[];
  installingSlug: string | null;
  overlayHotkey: string;
  onEditVersion: () => void;
  onOpenOverlay: () => void;
  onOpenSkins: () => void;
  onOpenReward: () => void;
  onOpenMods: () => void;
  onOpenDiscover: () => void;
  onInstallRecommendedMod: (slug: string) => void;
}

const FALLBACK_NEWS: ServerNewsItem[] = [
  {
    title: 'Moonweel Client v2.0 Yayında',
    summary: 'Tamamen yenilenmiş Moonweel arayüzü, F9 hızlı FPS/gökyüzü kontrol paneli ve 3D skin vitrini.',
    date: '10 Aralık 2026',
    tag: 'YENİ',
    url: 'https://moonweel.net/launcher/'
  },
  {
    title: 'Ücretsiz 1× Amethyst Key',
    summary: 'Resmi client üzerinden moonweel.net SMP sunucusuna gir, tek tıkla ödülünü hesabına al.',
    date: 'Aralık 2026',
    tag: 'ÖDÜL',
    url: 'https://moonweel.net/launcher/'
  },
  {
    title: 'Adil Oyun & Yüksek FPS',
    summary: 'Sodium, Lithium, FerriteCore ve Entity Culling desteği ile akıcı, hilesiz Survival PvP deneyimi.',
    date: 'Aralık 2026',
    tag: 'PERFORMANS',
    url: 'https://moonweel.net/kurallar/'
  }
];

const HERO_MOTES = [
  { left: '8%', top: '86%', size: 2.2, delay: '0.0s', dur: '5.6s', dx: '12px' },
  { left: '17%', top: '78%', size: 2, delay: '1.1s', dur: '6.2s', dx: '-8px' },
  { left: '26%', top: '90%', size: 2.6, delay: '2.0s', dur: '5.4s', dx: '10px' },
  { left: '36%', top: '82%', size: 1.8, delay: '0.6s', dur: '6.6s', dx: '-10px' },
  { left: '46%', top: '88%', size: 2.4, delay: '1.7s', dur: '5.8s', dx: '8px' },
  { left: '55%', top: '80%', size: 2, delay: '2.8s', dur: '6.1s', dx: '-12px' },
  { left: '66%', top: '86%', size: 2.6, delay: '0.9s', dur: '5.5s', dx: '11px' },
  { left: '74%', top: '92%', size: 2, delay: '2.3s', dur: '6.4s', dx: '-9px' },
  { left: '82%', top: '84%', size: 2.5, delay: '0.3s', dur: '5.2s', dx: '9px' },
  { left: '89%', top: '88%', size: 2, delay: '1.5s', dur: '5.9s', dx: '-11px' }
];

export const HomeView: React.FC<HomeViewProps> = ({
  activeProfile,
  activeUsername,
  activeSkinDataUrl,
  activeSkinVariant = 'classic',
  installedItems,
  serverStatus,
  rewardStatus,
  recommended,
  installingSlug,
  overlayHotkey,
  onEditVersion,
  onOpenOverlay,
  onOpenSkins,
  onOpenReward,
  onOpenMods,
  onOpenDiscover,
  onInstallRecommendedMod
}) => {
  const [rotX, setRotX] = useState(-5);
  const [rotY, setRotY] = useState(-24);
  const heroRef = useRef<HTMLElement | null>(null);
  const spotRafRef = useRef<number | null>(null);

  useEffect(() => {
    return () => {
      if (spotRafRef.current !== null) cancelAnimationFrame(spotRafRef.current);
    };
  }, []);

  const handleHeroMove = (e: React.MouseEvent<HTMLElement>) => {
    const el = heroRef.current;
    if (!el) return;
    const clientX = e.clientX;
    const clientY = e.clientY;
    if (spotRafRef.current !== null) return;
    spotRafRef.current = requestAnimationFrame(() => {
      spotRafRef.current = null;
      const rect = el.getBoundingClientRect();
      el.style.setProperty('--mx', `${Math.round(clientX - rect.left)}px`);
      el.style.setProperty('--my', `${Math.round(clientY - rect.top)}px`);
      el.style.setProperty('--spot-o', '1');
    });
  };

  const handleHeroLeave = () => {
    heroRef.current?.style.setProperty('--spot-o', '0');
  };

  const players = serverStatus?.server?.players ?? 0;
  const smpPlayers = serverStatus?.server?.smpPlayers ?? 0;
  const maxPlayers = serverStatus?.server?.maxPlayers ?? 2999;
  const claimed = Boolean(rewardStatus?.accountClaimed || rewardStatus?.deviceClaimed);
  const news = serverStatus?.news && serverStatus.news.length > 0 ? serverStatus.news : FALLBACK_NEWS;
  const heroArt = news.find((n) => n.image)?.image || '';

  const viewerSrc =
    activeSkinDataUrl ||
    (activeUsername
      ? `https://minotar.net/skin/${encodeURIComponent(activeUsername)}`
      : 'https://minotar.net/skin/MHF_Steve');

  const activeModCount = installedItems.filter((i) => i.type === 'mod' && i.enabled).length;
  const isModInstalled = (slug: string) => {
    const norm = slug.toLowerCase().replace(/[-_]/g, '');
    return installedItems.some(
      (i) =>
        i.modId.toLowerCase().replace(/[-_]/g, '') === norm ||
        i.filename.toLowerCase().replace(/[-_]/g, '').includes(norm)
    );
  };

  return (
    <div className="h-full overflow-y-auto px-6 py-4 space-y-4">
      {/* Full-Bleed Atmospheric Moonweel Stage with Live 3D Player Avatar */}
      <section
        ref={heroRef}
        onMouseMove={handleHeroMove}
        onMouseLeave={handleHeroLeave}
        className="mw-hero-keep-dark mw-stagger relative overflow-hidden rounded-3xl border border-accent/35 shadow-2xl shadow-black/40 min-h-[272px] flex items-center"
        style={{
          backgroundImage:
            'radial-gradient(ellipse 60% 80% at 84% 50%, rgb(var(--mw-accent) / 0.24), transparent 65%), radial-gradient(ellipse 55% 75% at 15% 15%, rgb(var(--mw-accent-deep) / 0.28), transparent 65%), linear-gradient(125deg, #071022 0%, #0d1d3b 50%, #151738 100%)'
        }}
      >
        {/* Top specular glass hairline */}
        <div
          className="pointer-events-none absolute inset-x-10 top-0 h-[1px] z-20 opacity-80"
          style={{
            background:
              'linear-gradient(90deg, transparent 0%, rgb(var(--mw-accent) / 0.7) 50%, transparent 100%)'
          }}
        />
        {heroArt && (
          <>
            <img
              src={heroArt}
              alt=""
              referrerPolicy="no-referrer"
              className="mw-hero-kenburns pointer-events-none absolute inset-0 w-full h-full object-cover opacity-35"
              onError={(e) => {
                e.currentTarget.style.display = 'none';
              }}
            />
            <div
              className="pointer-events-none absolute inset-0"
              style={{
                background:
                  'linear-gradient(95deg, rgba(7,14,29,0.93) 0%, rgba(10,22,46,0.80) 56%, rgba(8,16,34,0.70) 100%)'
              }}
            />
          </>
        )}

        {/* Ambient breathing aurora clouds */}
        <div
          className="mw-orb-a pointer-events-none absolute -top-24 left-[14%] w-72 h-72 rounded-full blur-3xl opacity-35"
          style={{ background: 'radial-gradient(circle, rgb(var(--mw-accent) / 0.55), transparent 70%)' }}
        />
        <div
          className="mw-orb-b pointer-events-none absolute -bottom-24 right-[10%] w-80 h-80 rounded-full blur-3xl opacity-35"
          style={{ background: 'radial-gradient(circle, rgb(var(--mw-accent-deep) / 0.6), transparent 70%)' }}
        />

        {/* Interactive pointer-tracking volumetric spotlight (zero re-renders) */}
        <div
          className="pointer-events-none absolute inset-0 transition-opacity duration-300"
          style={{
            opacity: 'var(--spot-o, 0)',
            background:
              'radial-gradient(380px circle at var(--mx, 50%) var(--my, 50%), rgb(var(--mw-accent) / 0.16), transparent 70%)'
          }}
        />

        {/* Gentle rising ambient starlight motes */}
        <div className="pointer-events-none absolute inset-0 overflow-hidden">
          {HERO_MOTES.map((m, i) => (
            <span
              key={i}
              className="mw-hero-mote absolute rounded-full"
              style={
                {
                  left: m.left,
                  top: m.top,
                  width: m.size,
                  height: m.size,
                  backgroundColor: i % 2 === 0 ? '#e0f2fe' : 'rgb(var(--mw-accent-hover))',
                  boxShadow: '0 0 7px rgb(var(--mw-accent) / 0.8)',
                  animationDelay: m.delay,
                  animationDuration: m.dur,
                  '--mw-dx': m.dx
                } as React.CSSProperties
              }
            />
          ))}
        </div>

        <div className="relative z-10 w-full px-8 py-6 flex items-center justify-between gap-8">
          {/* Left Editorial Pitch */}
          <div className="max-w-[660px] space-y-4">
            <div className="mw-stagger flex flex-wrap items-center gap-2" style={{ '--mw-delay': '40ms' } as React.CSSProperties}>
              <span className="inline-flex items-center gap-2 text-[11px] font-bold px-3 py-1 rounded-full bg-emerald-500/15 border border-emerald-400/35 text-emerald-200 mw-keep-white">
                <span className={`w-2 h-2 rounded-full bg-emerald-400 ${players > 0 ? 'mw-live-dot' : ''}`} />
                {players} / {maxPlayers} Çevrimiçi
                {smpPlayers > 0 ? ` · SMP ${smpPlayers}` : ''}
              </span>
              <span
                data-testid="home-active-launchers-pill"
                title="Şu an Moonweel Launcher ile oynayan aktif oyuncu sayısı"
                className="inline-flex items-center gap-1.5 text-[11px] font-bold px-2.5 py-1 rounded-full bg-sky-500/15 border border-sky-400/40 text-sky-100 mw-keep-white tabular-nums"
              >
                <span className="w-4 h-4 rounded-[4px] bg-gradient-to-br from-sky-400 to-blue-600 text-[9px] font-black text-white inline-flex items-center justify-center shadow-[0_0_8px_rgba(56,189,248,0.55)]">
                  M
                </span>
                {serverStatus?.activeLaunchers ?? 0} Launcher Aktif
              </span>
              {activeProfile.isOfficial && (
                <span className="inline-flex items-center gap-1 text-[10.5px] font-bold uppercase tracking-wider px-2.5 py-1 rounded-full bg-amber-400/15 border border-amber-400/40 text-amber-200 mw-keep-white">
                  <Crown className="w-3 h-3 text-amber-300" />
                  Resmi Sunucu Paketi
                </span>
              )}
              <span className="inline-flex items-center gap-1 text-[10.5px] font-semibold px-2.5 py-1 rounded-full bg-white/10 border border-white/15 text-sky-100 mw-keep-white">
                <ShieldCheck className="w-3 h-3 text-sky-300" />
                Hile Kalkanı Aktif
              </span>
            </div>

            <div className="mw-stagger" style={{ '--mw-delay': '95ms' } as React.CSSProperties}>
              <h1 className="text-[36px] font-black tracking-tight text-white leading-[1.06] drop-shadow-[0_4px_18px_rgba(0,0,0,0.45)]">
                {activeProfile.name}
              </h1>
              <p className="text-[13.5px] text-slate-300 mt-2 max-w-xl leading-relaxed">
                Yüksek FPS optimizasyonu, oyun içi <strong className="text-white">{overlayHotkey === 'off' ? 'Hızlı Panel' : `${overlayHotkey} Hızlı Paneli`}</strong>,
                Modrinth içerik kütüphanesi ve adil PvP korumasıyla <span className="font-semibold text-sky-200">moonweel.net</span>’e doğrudan bağlan.
              </p>
            </div>

            {/* Clean Metric / Action Row */}
            <div className="mw-stagger flex flex-wrap items-center gap-2.5 pt-1" style={{ '--mw-delay': '150ms' } as React.CSSProperties}>
              <button
                type="button"
                onClick={onEditVersion}
                className="mw-hover-lift mw-card-glare h-9 px-3.5 rounded-xl bg-white/10 hover:bg-white/16 border border-white/15 hover:border-white/30 text-[12px] font-bold text-white inline-flex items-center gap-1.5"
                title="Minecraft sürümünü veya mod yükleyiciyi değiştir"
              >
                {loaderLabel(activeProfile.loader)} {activeProfile.mcVersion}
                <Pencil className="w-3 h-3 text-sky-300" />
              </button>

              <button
                type="button"
                onClick={onOpenMods}
                className="mw-hover-lift mw-card-glare h-9 px-3.5 rounded-xl bg-white/10 hover:bg-white/16 border border-white/15 hover:border-white/30 text-[12px] font-semibold text-sky-100 inline-flex items-center gap-1.5"
              >
                <span className="font-bold text-white tabular-nums">{activeModCount}</span> aktif mod
              </button>

              <button
                type="button"
                onClick={onOpenOverlay}
                className="mw-hover-lift mw-card-glare h-9 px-3.5 rounded-xl bg-sky-500/20 hover:bg-sky-500/32 border border-sky-400/45 hover:shadow-[0_6px_18px_-4px_rgba(56,189,248,0.45)] text-[12px] font-bold text-white inline-flex items-center gap-1.5"
              >
                <SlidersHorizontal className="w-3.5 h-3.5 text-sky-300" />
                FPS & Gökyüzü Ayarları
              </button>

              <button
                type="button"
                onClick={onOpenReward}
                className="mw-hover-lift mw-card-glare h-9 px-3.5 rounded-xl bg-purple-500/25 hover:bg-purple-500/38 border border-purple-400/50 hover:shadow-[0_6px_18px_-4px_rgba(192,132,252,0.45)] text-[12px] font-bold text-white inline-flex items-center gap-1.5"
              >
                <Gift className="w-3.5 h-3.5 text-purple-200" />
                {claimed ? 'Ödül Alındı ✓' : 'Ücretsiz 1× Amethyst Key'}
              </button>
            </div>

            <div className="mw-stagger flex items-center gap-4 text-[11.5px] text-slate-300/85 pt-0.5" style={{ '--mw-delay': '205ms' } as React.CSSProperties}>
              <span className="inline-flex items-center gap-1.5">
                <Clock className="w-3.5 h-3.5 text-sky-300" />
                {formatPlaytime(activeProfile.playtimeSeconds)}
              </span>
              <span>·</span>
              <span>Son oynama: {formatLastPlayed(activeProfile.lastPlayed)}</span>
            </div>
          </div>

          {/* Right Live Interactive 3D Character Pedestal */}
          <div className="mw-stagger hidden md:flex flex-col items-center shrink-0 pr-2 relative" style={{ '--mw-delay': '130ms' } as React.CSSProperties}>
            {/* Subtle holographic glowing orbital ring positioned strictly outside preserve-3d, centered directly beneath boots */}
            <div className="pointer-events-none absolute bottom-[-20px] w-[158px] h-[158px] flex items-center justify-center" style={{ perspective: 420 }}>
              <div
                className="mw-pedestal-ring relative w-full h-full rounded-full border-2 flex items-center justify-center"
                style={{
                  borderColor: 'rgb(var(--mw-accent) / 0.58)',
                  background: 'radial-gradient(circle, rgb(var(--mw-accent) / 0.28) 0%, transparent 64%)',
                  boxShadow: '0 0 28px rgb(var(--mw-accent) / 0.45), inset 0 0 18px rgb(var(--mw-accent) / 0.24)'
                }}
              >
                <span
                  className="w-[68%] h-[68%] rounded-full border"
                  style={{ borderColor: 'rgb(var(--mw-accent-hover) / 0.36)' }}
                />
              </div>
            </div>
            <div className="-my-7 mw-avatar-float relative z-10">
              <SkinViewer3D
                src={viewerSrc}
                variant={activeSkinVariant}
                username={activeUsername || 'Oyuncu'}
                unit={6.0}
                rotX={rotX}
                rotY={rotY}
                onRotate={(rx, ry) => {
                  setRotX(rx);
                  setRotY(ry);
                }}
              />
            </div>
            <button
              type="button"
              onClick={onOpenSkins}
              className="mw-hover-lift mw-card-glare relative z-20 mt-2 h-7 px-3 rounded-full bg-white/10 hover:bg-white/22 border border-white/20 hover:border-accent/60 text-[11px] font-semibold text-white inline-flex items-center gap-1.5"
            >
              <Shirt className="w-3 h-3 text-sky-300" />
              Skini Özelleştir
            </button>
          </div>
        </div>
      </section>

      {/* Bottom Editorial Row: Landscape News Showcase + Quick Recommended FPS Mods */}
      <div className="grid grid-cols-1 xl:grid-cols-[minmax(0,1.55fr)_minmax(0,1fr)] gap-5">
        {/* Horizontal News Magazine Strip */}
        <section className="space-y-3">
          <div className="flex items-center justify-between">
            <h2 className="text-[14.5px] font-extrabold text-white tracking-tight">
              Sunucu Duyuruları
            </h2>
            <button
              type="button"
              onClick={() => window.moonweel.openExternal('https://moonweel.net')}
              className="text-[11.5px] font-semibold text-accent hover:underline inline-flex items-center gap-1"
            >
              moonweel.net
              <ExternalLink className="w-3 h-3" />
            </button>
          </div>

          <div className="grid grid-cols-1 md:grid-cols-3 gap-3">
            {news.slice(0, 3).map((item, idx) => (
              <div
                key={item.id || idx}
                onClick={() => item.url && window.moonweel.openExternal(item.url)}
                style={{ '--mw-delay': `${150 + idx * 65}ms` } as React.CSSProperties}
                className={`mw-stagger mw-hover-lift mw-card-glare group rounded-2xl overflow-hidden bg-surface border border-borderSubtle hover:border-accent/60 hover:shadow-[0_14px_28px_-14px_rgb(var(--mw-accent)/0.45)] flex flex-col ${
                  item.url ? 'cursor-pointer' : ''
                }`}
              >
                {item.image ? (
                  <div className="h-[116px] w-full bg-[#0c1424] overflow-hidden relative">
                    <img
                      src={item.image}
                      alt={item.title}
                      referrerPolicy="no-referrer"
                      className="w-full h-full object-cover group-hover:scale-[1.06] transition-transform duration-500 ease-out"
                      onError={(e) => {
                        (e.currentTarget.parentElement as HTMLElement).style.display = 'none';
                      }}
                    />
                    <div className="absolute inset-0 bg-gradient-to-t from-surface/75 via-transparent to-transparent" />
                    {item.tag && (
                      <span className="absolute top-2.5 left-2.5 text-[9.5px] font-extrabold tracking-wider px-2 py-0.5 rounded-md bg-[#071021]/85 text-white mw-keep-white border border-sky-400/40">
                        {item.tag}
                      </span>
                    )}
                  </div>
                ) : (
                  <div
                    className="h-[116px] w-full flex items-center justify-center relative"
                    style={{
                      background:
                        idx === 0
                          ? 'linear-gradient(135deg, #10254a 0%, #0b1830 100%)'
                          : idx === 1
                          ? 'linear-gradient(135deg, #2b1d4f 0%, #151b38 100%)'
                          : 'linear-gradient(135deg, #0e2c3f 0%, #0d1a2e 100%)'
                    }}
                  >
                    {idx === 0 ? (
                      <img src="./logo.png" alt="" className="w-11 h-11 object-contain" />
                    ) : idx === 1 ? (
                      <Gift className="w-9 h-9 text-purple-300" />
                    ) : (
                      <ShieldCheck className="w-9 h-9 text-sky-300" />
                    )}
                    {item.tag && (
                      <span className="absolute top-2.5 left-2.5 text-[9.5px] font-extrabold tracking-wider px-2 py-0.5 rounded-md bg-[#071021]/80 text-white mw-keep-white border border-sky-400/35">
                        {item.tag}
                      </span>
                    )}
                  </div>
                )}
                <div className="p-3 flex-1 flex flex-col justify-between">
                  <div>
                    <div className="text-[13px] font-bold text-white leading-snug">{item.title}</div>
                    <p className="text-[11.5px] text-slate-400 leading-relaxed mt-1 line-clamp-2">
                      {item.subtitle || item.summary || ''}
                    </p>
                  </div>
                  {item.date && <div className="text-[10.5px] text-slate-500 mt-2.5">{item.date}</div>}
                </div>
              </div>
            ))}
          </div>
        </section>

        {/* Compact Recommended Performance Stack */}
        <section className="space-y-3">
          <div className="flex items-center justify-between">
            <h2 className="text-[14.5px] font-extrabold text-white tracking-tight flex items-center gap-1.5">
              <Sparkles className="w-4 h-4 text-accent" />
              Önerilen FPS Modları
            </h2>
            <button
              type="button"
              onClick={onOpenDiscover}
              className="text-[11.5px] font-semibold text-accent hover:underline inline-flex items-center gap-1"
            >
              Keşfet
              <ArrowRight className="w-3 h-3" />
            </button>
          </div>

          <div
            className="mw-stagger rounded-2xl bg-surface border border-borderSubtle divide-y divide-borderSubtle/60 overflow-hidden"
            style={{ '--mw-delay': '220ms' } as React.CSSProperties}
          >
            {recommended.slice(0, 5).map((m: any) => {
              const installed = isModInstalled(m.slug);
              const busy = installingSlug === m.slug;
              const sub = m.description || m.summary || m.note || m.category || 'Performans optimizasyonu';
              return (
                <div key={m.slug} className="group px-3.5 py-2 flex items-center justify-between gap-3 hover:bg-surfaceHover/65 transition-colors duration-150">
                  <div className="min-w-0 leading-tight transition-transform duration-150 group-hover:translate-x-0.5">
                    <div className="text-[12.5px] font-bold text-white truncate">{m.name}</div>
                    <div className="text-[10.5px] text-slate-400 truncate mt-0.5">{sub}</div>
                  </div>
                  <button
                    type="button"
                    disabled={installed || busy}
                    onClick={() => onInstallRecommendedMod(m.slug)}
                    className={`mw-hover-lift h-7 px-2.5 rounded-lg text-[11px] font-bold inline-flex items-center gap-1 shrink-0 ${
                      installed
                        ? 'mw-installed-pill bg-emerald-500/15 text-emerald-300 border border-emerald-400/35'
                        : 'bg-accent/15 hover:bg-accent/25 text-accent border border-accent/40 disabled:opacity-50'
                    }`}
                  >
                    {busy ? <Loader2 className="w-3 h-3 animate-spin" /> : installed ? <Check className="w-3 h-3" /> : <Download className="w-3 h-3" />}
                    {installed ? 'Yüklü' : 'Kur'}
                  </button>
                </div>
              );
            })}
            {recommended.length === 0 && (
              <div className="p-6 text-center space-y-2">
                <Compass className="w-7 h-7 text-accent mx-auto" />
                <div className="text-[12px] text-slate-400">19.000+ uyumlu mod için Keşfet’e göz at.</div>
              </div>
            )}
          </div>
        </section>
      </div>
    </div>
  );
};
