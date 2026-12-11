import React, { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import {
  Zap,
  CloudSun,
  Box,
  Compass,
  X,
  ExternalLink,
  Search,
  Download,
  Check,
  Loader2,
  FolderOpen,
  Image as ImageIcon,
  Shirt,
  Gift,
  Copy,
  Radio,
  Sparkles,
  RefreshCw,
  Gamepad2,
  RotateCcw,
  Clock,
  CloudRain,
  Puzzle,
  ShieldAlert,
  Cpu,
  SkipBack,
  SkipForward,
  Play,
  Pause
} from 'lucide-react';
import { ContentItem, Profile, loaderLabel, modBadgeGradient } from '../types';
import { MusicHudCorner, MusicLyricsMode, MusicLyricsPosition, OverlayMediaState, OverlayMusicTab, SpotifyGlyph } from './OverlayMusicTab';

type OverlayTab = 'sky' | 'fps' | 'music' | 'addons' | 'mods' | 'quick';
type ModFilter = 'all' | 'mod' | 'resourcepack' | 'shader';
type ClientWeather = 'CLEAR' | 'RAIN' | 'THUNDER';

interface SkyEntry {
  id: string;
  name: string;
  tag: string;
  desc: string;
  filename: string;
  url: string;
  thumbUrl: string;
  sha256: string;
  sizeBytes: number;
  accent?: string;
}

interface QuickAddon {
  slug: string;
  name: string;
  desc: string;
  type: 'mod' | 'resourcepack';
  group: 'sky' | 'fps';
  matchIds: string[];
  badge?: string;
}

const TIME_PRESETS: { id: string; label: string; enabled: boolean; ticks?: number; cmd: string }[] = [
  { id: 'off', label: 'Sunucu', enabled: false, cmd: '/ctime off' },
  { id: 'sunrise', label: 'Şafak', enabled: true, ticks: 23200, cmd: '/ctime set 23200' },
  { id: 'day', label: 'Gündüz', enabled: true, ticks: 1000, cmd: '/ctime set day' },
  { id: 'noon', label: 'Öğle', enabled: true, ticks: 6000, cmd: '/ctime set noon' },
  { id: 'sunset', label: 'Batım', enabled: true, ticks: 12700, cmd: '/ctime set 12700' },
  { id: 'night', label: 'Gece', enabled: true, ticks: 18000, cmd: '/ctime set midnight' }
];

const WEATHER_PRESETS: { id: string; label: string; enabled: boolean; value?: ClientWeather; cmd: string }[] = [
  { id: 'off', label: 'Sunucu', enabled: false, cmd: '/cweather off' },
  { id: 'CLEAR', label: 'Açık', enabled: true, value: 'CLEAR', cmd: '/cweather clear' },
  { id: 'RAIN', label: 'Yağmur', enabled: true, value: 'RAIN', cmd: '/cweather rain' },
  { id: 'THUNDER', label: 'Fırtına', enabled: true, value: 'THUNDER', cmd: '/cweather thunder' }
];

const QUICK_ADDONS: QuickAddon[] = [
  { slug: 'skyboxify', name: 'Skyboxify', desc: 'Moonweel özel gökyüzü ve PvP skybox paketlerini çalıştırır.', type: 'mod', group: 'sky', matchIds: ['skyboxify'], badge: 'Gerekli' },
  { slug: 'time-weather-changer', name: 'Time & Weather Changer', desc: 'Oyun içi /ctime ve /cweather ile anlık saat & hava ayarı.', type: 'mod', group: 'sky', matchIds: ['timechanger', 'time-weather-changer'], badge: 'Gökyüzü' },
  { slug: 'dramatic-skys', name: 'Dramatic Skys', desc: 'Gerçekçi bulutlu ve canlı HD gökyüzü doku paketi.', type: 'resourcepack', group: 'sky', matchIds: ['dramatic'], badge: 'Paket' },
  { slug: 'iris', name: 'Iris Shaders', desc: 'Yüksek FPS ile Solas, Complementary gibi shader’ları açar (O).', type: 'mod', group: 'sky', matchIds: ['iris'], badge: 'Shader' },
  { slug: 'zoomify', name: 'Zoomify', desc: 'Akıcı OptiFine tarzı C tuşu yakınlaştırma modu.', type: 'mod', group: 'sky', matchIds: ['zoomify'] },
  { slug: 'cubes-without-borders', name: 'Cubes Without Borders', desc: 'Çerçevesiz tam ekran — F9 oyunu alta almadan açılır.', type: 'mod', group: 'fps', matchIds: ['cubes-without-borders', 'cwb'], badge: 'Önerilen' },
  { slug: 'ferrite-core', name: 'FerriteCore', desc: 'RAM kullanımını %40-50 azaltır, anlık takılmaları keser.', type: 'mod', group: 'fps', matchIds: ['ferritecore'], badge: '+FPS' },
  { slug: 'entityculling', name: 'Entity Culling', desc: 'Duvar arkasındaki mob ve sandıkları çizmez.', type: 'mod', group: 'fps', matchIds: ['entityculling'], badge: '+FPS' },
  { slug: 'moreculling', name: 'More Culling', desc: 'Görünmeyen yaprak, bayrak ve eşya yüzlerini atlar.', type: 'mod', group: 'fps', matchIds: ['moreculling'], badge: '+FPS' },
  { slug: 'badoptimizations', name: 'BadOptimizations', desc: 'Gereksiz ışık haritası ve gökyüzü CPU yükünü düşürür.', type: 'mod', group: 'fps', matchIds: ['badoptimizations'], badge: '+FPS' },
  { slug: 'particle-core', name: 'Particle Core', desc: 'Crystal PvP patlamalarında parçacık FPS düşüşünü azaltır.', type: 'mod', group: 'fps', matchIds: ['particle_core', 'particle-core'], badge: 'PvP +FPS' }
];

const Switch: React.FC<{ checked: boolean; onChange: (v: boolean) => void; compact?: boolean }> = ({ checked, onChange, compact }) => (
  <button
    type="button"
    onClick={() => onChange(!checked)}
    className={`relative rounded-full transition-colors shrink-0 ${
      compact ? 'w-8 h-[18px]' : 'w-9 h-5'
    } ${checked ? 'mw-toggle-on' : 'bg-[#263554]'}`}
  >
    <span
      className={`absolute rounded-full transition-transform ${
        compact
          ? `top-[2px] left-[2px] w-[14px] h-[14px] ${checked ? 'translate-x-[14px] bg-white shadow-sm' : 'translate-x-0 bg-slate-300'}`
          : `top-[2px] left-[2px] w-4 h-4 ${checked ? 'translate-x-4 bg-white shadow-sm' : 'translate-x-0 bg-slate-300'}`
      }`}
    />
  </button>
);

export const OverlayView: React.FC = () => {
  const [tab, setTab] = useState<OverlayTab>('sky');
  const [profile, setProfile] = useState<Profile | null>(null);
  const [hotkey, setHotkey] = useState('F9');
  const [memMb, setMemMb] = useState(4096);
  const [appVersion, setAppVersion] = useState('2.5.11');
  const overlayRootRef = useRef<HTMLDivElement | null>(null);

  useEffect(() => {
    let wasHidden = document.hidden;
    const replay = () => {
      const el = overlayRootRef.current;
      if (!el) return;
      el.classList.remove('mw-overlay-in');
      void el.offsetWidth;
      el.classList.add('mw-overlay-in');
    };
    const onVis = () => {
      if (wasHidden && !document.hidden) replay();
      wasHidden = document.hidden;
    };
    const onBlur = () => { wasHidden = true; };
    const onFocus = () => {
      if (wasHidden) {
        wasHidden = false;
        replay();
      }
    };
    document.addEventListener('visibilitychange', onVis);
    window.addEventListener('blur', onBlur);
    window.addEventListener('focus', onFocus);
    return () => {
      document.removeEventListener('visibilitychange', onVis);
      window.removeEventListener('blur', onBlur);
      window.removeEventListener('focus', onFocus);
    };
  }, []);
  const [gameRunning, setGameRunning] = useState(false);
  const [fixingBorderless, setFixingBorderless] = useState(false);
  const [players, setPlayers] = useState(0);
  const [tweaks, setTweaks] = useState<any>(null);
  const [media, setMedia] = useState<OverlayMediaState | null>(null);
  const [mediaReceivedAt, setMediaReceivedAt] = useState(() => Date.now());
  const [mediaLoading, setMediaLoading] = useState(false);
  const [mediaBusyCmd, setMediaBusyCmd] = useState<string | null>(null);
  const [musicHudEnabled, setMusicHudEnabled] = useState(true);
  const [musicHudCorner, setMusicHudCorner] = useState<MusicHudCorner>('top-right');
  const [musicHudInteractive, setMusicHudInteractive] = useState(true);
  const [musicSpotifyOnly, setMusicSpotifyOnly] = useState(false);
  const [musicLyricsEnabled, setMusicLyricsEnabled] = useState(true);
  const [musicLyricsMode, setMusicLyricsMode] = useState<MusicLyricsMode>('3d');
  const [musicLyricsPos, setMusicLyricsPos] = useState<MusicLyricsPosition>('side');
  const [musicLyricsOffsetMs, setMusicLyricsOffsetMs] = useState<number>(0);
  const [skies, setSkies] = useState<SkyEntry[]>([]);
  const [downloadedSkies, setDownloadedSkies] = useState<string[]>([]);
  const [loadingSkies, setLoadingSkies] = useState(true);
  const [applyingSkyId, setApplyingSkyId] = useState<string | null>(null);
  const [skyAppliedHint, setSkyAppliedHint] = useState(false);
  const [items, setItems] = useState<ContentItem[]>([]);
  const [modQuery, setModQuery] = useState('');
  const [modFilter, setModFilter] = useState<ModFilter>('all');
  const [installingSlug, setInstallingSlug] = useState<string | null>(null);
  const [discordStatus, setDiscordStatus] = useState<any>(null);
  const [notice, setNotice] = useState('');

  const flash = useCallback((msg: string) => {
    setNotice(msg);
    setTimeout(() => setNotice((cur) => (cur === msg ? '' : cur)), 3400);
  }, []);

  const loadAll = useCallback(async (forceCatalog = false) => {
    try {
      const init = await window.moonweel.init();
      const cfg = init?.config;
      const theme = cfg?.settings?.theme || 'sapphire';
      const resolved =
        theme === 'system' ? (window.matchMedia('(prefers-color-scheme: dark)').matches ? 'sapphire' : 'light') : theme;
      document.documentElement.setAttribute('data-theme', resolved);
      document.documentElement.setAttribute('data-accent', cfg?.settings?.accent || 'sky');
      document.documentElement.setAttribute('data-effects', cfg?.settings?.advancedRendering === false ? 'off' : 'on');
      setHotkey(cfg?.settings?.overlayHotkey || 'F9');
      setMemMb(cfg?.settings?.memoryMb || 4096);
      setMusicHudEnabled(Boolean(cfg?.settings?.musicHudEnabled));
      const c = cfg?.settings?.musicHudCorner;
      setMusicHudCorner(c === 'top-left' || c === 'bottom-left' || c === 'bottom-right' ? c : 'top-right');
      setMusicHudInteractive(cfg?.settings?.musicHudInteractive !== false);
      setMusicSpotifyOnly(Boolean(cfg?.settings?.musicSpotifyOnly));
      setMusicLyricsEnabled(cfg?.settings?.musicLyricsEnabled !== false);
      setMusicLyricsMode(cfg?.settings?.musicLyricsMode === '2d' ? '2d' : '3d');
      const lp = cfg?.settings?.musicLyricsPosition;
      setMusicLyricsPos(
        lp === 'front' || lp === 'bottom' ? 'front' : lp === 'sky' || lp === 'top' ? 'sky' : 'side'
      );
      const lo = Number(cfg?.settings?.musicLyricsOffsetMs ?? 0);
      setMusicLyricsOffsetMs(Number.isFinite(lo) ? Math.max(-3000, Math.min(3000, Math.round(lo))) : 0);
      if (init?.appVersion) setAppVersion(init.appVersion);

      const activeId = init?.running?.[0]?.profileId || cfg?.activeProfileId;
      setGameRunning(Array.isArray(init?.running) && init.running.length > 0);
      const prof = (cfg?.profiles || []).find((p: Profile) => p.id === activeId) || cfg?.profiles?.[0] || null;
      setProfile(prof);

      if (prof) {
        setLoadingSkies((prev) => prev && skies.length === 0);
        const [tw, ct, cat] = await Promise.all([
          window.moonweel.getGameTweaks(prof.id),
          window.moonweel.listContent(prof.id),
          window.moonweel.getSkyCatalog(prof.id, forceCatalog).catch(() => null)
        ]);
        if (tw?.ok) setTweaks(tw.tweaks);
        if (ct?.ok) setItems(ct.items || []);
        if (cat?.ok && Array.isArray(cat.skies)) {
          setSkies(cat.skies);
          setDownloadedSkies(cat.downloaded || []);
        }
        setLoadingSkies(false);
      }
      const [st, rpc] = await Promise.all([
        window.moonweel.getServerStatus().catch(() => null),
        window.moonweel.getDiscordStatus().catch(() => null)
      ]);
      if (st?.server?.players !== undefined) setPlayers(st.server.players);
      if (rpc) setDiscordStatus(rpc);
    } catch {
      setLoadingSkies(false);
    }
  }, [skies.length]);

  const emptyMediaStreakRef = useRef(0);
  const applyIncomingMedia = useCallback((snap: OverlayMediaState | null | undefined, explicit = false) => {
    if (!snap) return;
    if (snap.hasSession) {
      emptyMediaStreakRef.current = 0;
      setMedia(snap);
      setMediaReceivedAt(Date.now());
      return;
    }
    emptyMediaStreakRef.current += 1;
    setMedia((prev) => {
      if (!prev || !prev.hasSession) return snap;
      if (explicit || emptyMediaStreakRef.current >= 2) return snap;
      return prev;
    });
    setMediaReceivedAt(Date.now());
  }, []);

  const pullMedia = useCallback(async (showSpinner = false, force = false) => {
    if (!force && document.hidden) return;
    if (showSpinner) setMediaLoading(true);
    try {
      const snap = await window.moonweel.getMediaState?.();
      applyIncomingMedia(snap, showSpinner);
    } catch {
      // Non-fatal
    } finally {
      if (showSpinner) setMediaLoading(false);
    }
  }, [applyIncomingMedia]);

  const handleMediaCommand = useCallback(async (cmd: string, args?: Record<string, unknown>) => {
    setMediaBusyCmd(cmd);
    try {
      const snap = await window.moonweel.mediaCommand?.(cmd, args || {});
      applyIncomingMedia(snap, true);
    } finally {
      setMediaBusyCmd(null);
    }
  }, [applyIncomingMedia]);

  const handleOpenSpotify = useCallback(async (web = false) => {
    await window.moonweel.openSpotify?.(web);
    flash(web ? 'Spotify Web açılıyor...' : 'Spotify açılıyor...');
  }, [flash]);

  const handleToggleMusicHud = useCallback(async (enabled: boolean) => {
    setMusicHudEnabled(enabled);
    await window.moonweel.updateSettings({ musicHudEnabled: enabled });
    flash(enabled ? 'Oyun içi mini müzik kartı açıldı.' : 'Oyun içi mini müzik kartı kapatıldı.');
  }, [flash]);

  const handleChangeMusicCorner = useCallback(async (corner: MusicHudCorner) => {
    setMusicHudCorner(corner);
    await window.moonweel.updateSettings({ musicHudCorner: corner });
    const names: Record<MusicHudCorner, string> = {
      'top-right': 'Sağ Üst',
      'top-left': 'Sol Üst',
      'bottom-left': 'Sol Alt',
      'bottom-right': 'Sağ Alt'
    };
    flash(`Mini müzik kartı konumu: ${names[corner]}`);
  }, [flash]);

  const handleToggleMusicInteractive = useCallback(async (interactive: boolean) => {
    setMusicHudInteractive(interactive);
    await window.moonweel.updateSettings({ musicHudInteractive: interactive });
    flash(interactive ? 'Köşe müzik kartı tuşları tıklanabilir.' : 'Köşe müzik kartı PvP modunda (tıklama geçirgen).');
  }, [flash]);

  const handleToggleSpotifyOnly = useCallback(async (only: boolean) => {
    setMusicSpotifyOnly(only);
    await window.moonweel.updateSettings({ musicSpotifyOnly: only });
    pullMedia(true);
    flash(only ? 'Yalnızca Spotify takip ediliyor.' : 'Tüm müzik uygulamaları takip ediliyor.');
  }, [flash, pullMedia]);

  const handleToggleLyrics = useCallback(async (enabled: boolean) => {
    setMusicLyricsEnabled(enabled);
    await window.moonweel.updateSettings({ musicLyricsEnabled: enabled });
    flash(enabled ? '3D şarkı sözleri açıldı.' : 'Şarkı sözleri kapatıldı.');
  }, [flash]);

  const handleChangeLyricsMode = useCallback(async (mode: MusicLyricsMode) => {
    setMusicLyricsMode(mode);
    await window.moonweel.updateSettings({ musicLyricsMode: mode });
    flash(mode === '3d' ? 'Şarkı sözü modu: 3D Oyun İçi' : 'Şarkı sözü modu: 2D Ekran Üstü');
  }, [flash]);

  const handleChangeLyricsPos = useCallback(async (pos: MusicLyricsPosition) => {
    setMusicLyricsPos(pos);
    await window.moonweel.updateSettings({ musicLyricsPosition: pos });
    const names: Record<MusicLyricsPosition, string> = { side: 'Karakterin Yanında', front: 'Karakterin Önünde', sky: 'Gökyüzünde' };
    flash(`Şarkı sözü konumu: ${names[pos]}`);
  }, [flash]);

  const handleChangeLyricsOffset = useCallback(async (offsetMs: number) => {
    const clamped = Math.max(-3000, Math.min(3000, Math.round(offsetMs / 50) * 50));
    setMusicLyricsOffsetMs(clamped);
    await window.moonweel.updateSettings({ musicLyricsOffsetMs: clamped });
    flash(
      clamped === 0
        ? 'Söz senkronu sıfırlandı (0.00s)'
        : `Söz senkronu: ${clamped > 0 ? '+' : ''}${(clamped / 1000).toFixed(2)}s`
    );
  }, [flash]);

  useEffect(() => {
    pullMedia(false, true);
    const ms = tab === 'music' ? 1800 : 5000;
    const id = window.setInterval(() => {
      if (document.hidden) return;
      pullMedia(false, tab === 'music');
    }, ms);
    const unsubMedia = window.moonweel.onMediaUpdate
      ? window.moonweel.onMediaUpdate((snap: OverlayMediaState) => {
          applyIncomingMedia(snap, false);
        })
      : () => {};
    return () => {
      window.clearInterval(id);
      unsubMedia();
    };
  }, [tab, pullMedia, applyIncomingMedia]);

  useEffect(() => {
    loadAll();
    const unsub = window.moonweel.onOverlayRefresh
      ? window.moonweel.onOverlayRefresh(() => {
          loadAll();
          pullMedia(false, true);
        })
      : () => {};
    const onKey = (e: KeyboardEvent) => {
      if (e.key === 'Escape') {
        window.moonweel.hideOverlay();
      }
    };
    window.addEventListener('keydown', onKey);
    return () => {
      unsub();
      window.removeEventListener('keydown', onKey);
    };
  }, [loadAll, pullMedia]);

  const patchTweaks = async (partial: Record<string, unknown>, label?: string) => {
    if (!profile) return;
    setTweaks((prev: any) => (prev ? { ...prev, ...partial } : prev));
    const r = await window.moonweel.updateGameTweaks(profile.id, partial);
    if (r?.ok) {
      setTweaks(r.tweaks);
      if (label) flash(label);
    }
  };

  const applyPreset = async (id: 'ultra-fps' | 'balanced' | 'sky-visual', label: string) => {
    if (!profile) return;
    const r = await window.moonweel.applyGameTweakPreset(profile.id, id);
    if (r?.ok) {
      setTweaks(r.tweaks);
      flash(`${label} uygulandı!`);
    }
  };

  const handleSelectSky = async (sky: SkyEntry | null) => {
    if (!profile || applyingSkyId !== null) return;
    setApplyingSkyId(sky ? sky.id : '__vanilla__');
    try {
      const r = await window.moonweel.applyCustomSky(profile.id, sky ? sky.id : null);
      if (r?.ok) {
        setTweaks(r.tweaks);
        setDownloadedSkies(r.downloadedFilenames || []);
        setSkyAppliedHint(true);
        if (r.cleared) {
          flash(r.tweaks?.bridgeLive ? 'Varsayılan gökyüzü canlı yükleniyor...' : 'Varsayılan gökyüzü seçildi · Oyunda F3 + T bas.');
        } else if (r.skyboxifyAutoInstalled) {
          flash(`${r.skyName} + Skyboxify kuruldu · Oyunu yeniden başlat.`);
        } else if (!r.skyboxifyInstalled) {
          flash(`${r.skyName} seçildi · Eklentiler’den Skyboxify kur.`);
        } else {
          flash(r.tweaks?.bridgeLive ? `${r.skyName} oyuna canlı yükleniyor!` : `${r.skyName} aktif · Oyunda F3 + T bas veya yeniden başlat.`);
        }
        const ct = await window.moonweel.listContent(profile.id).catch(() => null);
        if (ct?.ok) setItems(ct.items || []);
      } else {
        flash(r?.error || 'Gökyüzü uygulanamadı.');
      }
    } finally {
      setApplyingSkyId(null);
    }
  };

  const isAddonInstalled = (addon: QuickAddon) =>
    items.some((it) => {
      const idLow = (it.modId || '').toLowerCase();
      const fnLow = (it.filename || '').toLowerCase();
      return addon.matchIds.some((m) => idLow === m || fnLow.includes(m));
    });

  const handleInstallAddon = async (addon: QuickAddon) => {
    if (!profile || installingSlug) return;
    setInstallingSlug(addon.slug);
    const r = await window.moonweel.installModrinth({
      profileId: profile.id,
      projectIdOrSlug: addon.slug,
      projectType: addon.type,
      crossMinor: addon.type === 'resourcepack'
    });
    setInstallingSlug(null);
    if (r?.ok) {
      const [ct, tw] = await Promise.all([
        window.moonweel.listContent(profile.id),
        window.moonweel.getGameTweaks(profile.id)
      ]);
      if (ct?.ok) setItems(ct.items || []);
      if (tw?.ok) setTweaks(tw.tweaks);
      flash(`${addon.name} kuruldu!`);
    } else {
      flash(r?.error || `${addon.name} kurulamadı.`);
    }
  };

  const handleToggleItem = async (it: ContentItem) => {
    if (!profile || it.blocked) return;
    const r = await window.moonweel.toggleContent(profile.id, it.folder, it.filename);
    if (r?.ok) {
      const ct = await window.moonweel.listContent(profile.id);
      if (ct?.ok) setItems(ct.items || []);
    }
  };

  const handleToggleDiscord = async (next: boolean) => {
    await window.moonweel.updateSettings({ discordRpc: next });
    const rpc = await window.moonweel.getDiscordStatus().catch(() => null);
    if (rpc) setDiscordStatus(rpc);
    flash(next ? 'Discord "Oynuyor" durumu açıldı.' : 'Discord "Oynuyor" durumu kapatıldı.');
  };

  const filteredItems = useMemo(() => {
    const q = modQuery.trim().toLowerCase();
    return items.filter((i) => {
      if (modFilter !== 'all' && i.type !== modFilter) return false;
      return (
        !q ||
        i.displayName.toLowerCase().includes(q) ||
        i.filename.toLowerCase().includes(q) ||
        i.modId.toLowerCase().includes(q)
      );
    });
  }, [items, modQuery, modFilter]);

  const activeSky = useMemo(
    () => skies.find((s) => s.filename === tweaks?.activeSkyFilename) || null,
    [skies, tweaks?.activeSkyFilename]
  );

  const activeTimePreset = useMemo(() => {
    if (!tweaks?.timeEnabled) return TIME_PRESETS[0];
    const t = Number(tweaks.clientTime ?? 1000);
    return (
      TIME_PRESETS.filter((p) => p.enabled).reduce((best, cur) =>
        Math.abs((cur.ticks ?? 0) - t) < Math.abs((best.ticks ?? 0) - t) ? cur : best
      ) || TIME_PRESETS[0]
    );
  }, [tweaks?.timeEnabled, tweaks?.clientTime]);

  const hotkeyLabel = hotkey === 'CommandOrControl+Shift+M' ? 'Ctrl+Shift+M' : hotkey;

  const isPresetActive = (id: 'ultra-fps' | 'balanced' | 'sky-visual') => {
    if (!tweaks) return false;
    if (id === 'ultra-fps') return tweaks.renderDistance <= 10 && tweaks.particles === 2 && !tweaks.skyFog;
    if (id === 'balanced') return tweaks.renderDistance === 12 && tweaks.particles === 1 && tweaks.renderClouds === 'fast';
    return tweaks.renderDistance >= 16 && tweaks.particles === 0 && !tweaks.skyFog;
  };

  return (
    <div ref={overlayRootRef} className="mw-overlay-in h-screen w-screen flex flex-col bg-canvas text-white border border-accent/50 overflow-hidden select-none shadow-2xl">
      {/* Compact Draggable Command Header (44px) */}
      <header className="titlebar-drag h-11 px-3.5 bg-rail border-b border-borderSubtle flex items-center justify-between gap-2.5 shrink-0">
        <div className="flex items-center gap-2 min-w-0">
          <div className="w-6 h-6 rounded-md bg-accent/15 border border-accent/35 flex items-center justify-center shrink-0">
            <img src="./logo.png" alt="Moonweel" className="w-4 h-4 object-contain" />
          </div>
          <span className="font-extrabold text-[13px] tracking-wider uppercase text-white">MOONWEEL</span>
          <span className="text-[10px] font-bold px-2 py-0.5 rounded-full bg-accent/15 border border-accent/40 text-accent shrink-0">
            Hızlı Panel v{appVersion}
          </span>
          {tweaks?.bridgeLive ? (
            <span
              data-testid="bridge-status-pill"
              title="Moonweel Live Bridge bağlı — değişiklikler oyuna ~0.2 sn'de canlı uygulanır"
              className="text-[10px] font-bold px-2 py-0.5 rounded-full bg-emerald-500/20 border border-emerald-400/45 text-emerald-300 inline-flex items-center gap-1 shrink-0"
            >
              <span className="w-1.5 h-1.5 rounded-full bg-emerald-400 mw-live-dot" />
              Canlı
            </span>
          ) : gameRunning ? (
            <span
              data-testid="bridge-status-pill"
              title="Bu oyun oturumu canlı köprü olmadan başlatılmış; anlık F9 için Minecraft'ı 1 kez kapatıp açın"
              className="text-[10px] font-bold px-2 py-0.5 rounded-full bg-amber-500/20 border border-amber-400/45 text-amber-300 inline-flex items-center gap-1 shrink-0"
            >
              <span className="w-1.5 h-1.5 rounded-full bg-amber-400" />
              Yeniden Başlat
            </span>
          ) : null}
          {profile && (
            <span className="text-[11px] text-slate-400 truncate hidden sm:inline">
              {profile.name} · {loaderLabel(profile.loader)} {profile.mcVersion}
            </span>
          )}
        </div>

        <div className="titlebar-no-drag flex items-center gap-1.5 shrink-0">
          {tweaks && tweaks.fullscreen && (!tweaks.cwbInstalled || tweaks.cwbExclusive) && profile && (
            <button
              type="button"
              disabled={fixingBorderless}
              onClick={async () => {
                setFixingBorderless(true);
                const r = await window.moonweel.enableBorderlessFullscreen(profile.id).catch(() => null);
                setFixingBorderless(false);
                if (r?.ok) {
                  setTweaks(r.tweaks);
                  flash(
                    r.installedMod
                      ? 'Çerçevesiz tam ekran kuruldu — sonraki açılışta F9 oyun üstünde açılır.'
                      : 'Çerçevesiz mod ayarlandı — oyunda F11 ile yenile.'
                  );
                }
              }}
              title="Tam ekranda F9 masaüstüne atıyorsa çerçevesiz tam ekrana (Cubes Without Borders) geçir"
              className="h-7 px-2 rounded-lg bg-amber-500/20 hover:bg-amber-500/30 border border-amber-400/45 text-amber-200 text-[10.5px] font-bold flex items-center gap-1 transition-colors"
            >
              {fixingBorderless ? <Loader2 className="w-3 h-3 animate-spin" /> : null}
              Çerçevesiz Düzelt
            </button>
          )}
          <span className="inline-flex items-center gap-1.5 text-[11px] font-bold text-slate-200 bg-surface border border-borderSubtle px-2.5 py-0.5 rounded-full tabular-nums">
            <Radio className="w-3 h-3 text-emerald-400" />
            {players}
          </span>
          <span className="text-[10px] font-mono px-2 py-0.5 rounded-md bg-surface border border-borderSubtle text-slate-300">
            {hotkeyLabel !== 'off' ? `${hotkeyLabel} / ESC` : 'ESC'}
          </span>
          <button
            type="button"
            onClick={() => window.moonweel.openMainFromOverlay('home')}
            className="h-7 px-2.5 rounded-lg bg-accent/15 hover:bg-accent/25 border border-accent/40 text-accent text-[11px] font-bold flex items-center gap-1 transition-colors"
          >
            <ExternalLink className="w-3 h-3" />
            Tam Launcher
          </button>
          <button
            type="button"
            onClick={() => window.moonweel.hideOverlay()}
            title="Kapat (ESC)"
            className="w-7 h-7 rounded-lg bg-surface hover:bg-rose-600/85 border border-borderSubtle text-slate-300 hover:text-white flex items-center justify-center transition-colors"
          >
            <X className="w-3.5 h-3.5" />
          </button>
        </div>
      </header>

      {/* Segmented Navigation Bar (42px) */}
      <nav className="h-[42px] px-3.5 flex items-center justify-between gap-2 shrink-0 border-b border-borderSubtle/70 bg-panel/70">
        <div className="flex items-center gap-1.5 overflow-x-auto">
          {(
            [
              { id: 'sky', label: 'Gökyüzü Stüdyosu', icon: <CloudSun className="w-3.5 h-3.5" />, badge: '6' },
              { id: 'fps', label: 'FPS & Grafik', icon: <Zap className="w-3.5 h-3.5" /> },
              {
                id: 'music',
                label: 'Müzik',
                icon: <SpotifyGlyph className={`w-3.5 h-3.5 ${media?.hasSession && media?.status === 'playing' ? 'text-[#1db954]' : ''}`} />,
                liveDot: Boolean(media?.hasSession && media?.status === 'playing')
              },
              { id: 'addons', label: 'Eklentiler', icon: <Puzzle className="w-3.5 h-3.5" /> },
              { id: 'mods', label: `Modlarım (${items.length})`, icon: <Box className="w-3.5 h-3.5" /> },
              { id: 'quick', label: 'Hızlı Erişim', icon: <Gamepad2 className="w-3.5 h-3.5" /> }
            ] as { id: OverlayTab; label: string; icon: React.ReactNode; badge?: string; liveDot?: boolean }[]
          ).map((t) => (
            <button
              key={t.id}
              type="button"
              data-testid={`overlay-tab-${t.id}`}
              onClick={() => setTab(t.id)}
              className={`h-[30px] px-2.5 rounded-lg text-[11.5px] font-semibold flex items-center gap-1.5 border transition-colors shrink-0 ${
                tab === t.id
                  ? 'bg-accent/20 border-accent/55 text-accent shadow-sm'
                  : 'bg-surface/65 border-borderSubtle text-slate-300 hover:bg-surfaceHover'
              }`}
            >
              {t.icon}
              {t.label}
              {t.badge && (
                <span className="text-[9.5px] font-extrabold px-1.5 py-px rounded-full bg-accent/25 text-accent leading-tight">
                  {t.badge}
                </span>
              )}
              {t.liveDot && (
                <span className="w-1.5 h-1.5 rounded-full bg-[#1db954] mw-live-dot shadow-[0_0_6px_#1db954]" />
              )}
            </button>
          ))}
        </div>

        {notice && (
          <span
            key={notice}
            data-testid="overlay-notice"
            className="mw-chip-in text-[11px] font-semibold text-accent bg-accent/10 border border-accent/30 px-2.5 py-0.5 rounded-full truncate max-w-[275px]"
          >
            {notice}
          </span>
        )}
      </nav>

      {/* Main Content */}
      <main data-testid="overlay-main" className="flex-1 overflow-y-auto p-3">
        <div key={tab} className="mw-tab-enter">
        {/* TAB 1: MOONWEEL GÖKYÜZÜ STÜDYOSU */}
        {tab === 'sky' && (
          <div className="space-y-2.5">
            {/* Active Sky Banner + Instant F3+T Hint */}
            <div className="flex items-center justify-between gap-2 rounded-xl bg-surface border border-borderSubtle px-3 py-1.5">
              <div className="flex items-center gap-2 min-w-0">
                <Sparkles className="w-3.5 h-3.5 text-accent shrink-0" />
                <span className="text-[11.5px] text-slate-300 shrink-0">Aktif Gökyüzü:</span>
                <span data-testid="active-sky-label" className="text-[12px] font-extrabold text-white truncate">
                  {activeSky ? activeSky.name : 'Varsayılan Minecraft'}
                </span>
                {tweaks && !tweaks.skyboxifyInstalled && (
                  <button
                    type="button"
                    onClick={() => setTab('addons')}
                    className="text-[10px] font-bold px-2 py-0.5 rounded-full bg-amber-500/20 border border-amber-400/40 text-amber-300 shrink-0 hover:bg-amber-500/30"
                  >
                    Skyboxify gerekli →
                  </button>
                )}
              </div>

              <div className="flex items-center gap-1.5 shrink-0">
                <span
                  className={`text-[10.5px] px-2 py-0.5 rounded-md border transition-colors ${
                    tweaks?.bridgeLive || skyAppliedHint
                      ? 'bg-emerald-500/20 border-emerald-400/45 text-emerald-300 font-bold'
                      : 'bg-inputBg border-borderSubtle text-slate-300'
                  }`}
                >
                  {tweaks?.bridgeLive ? (
                    'Otomatik Canlı Geçiş ✓'
                  ) : (
                    <>
                      Canlı yenile: <kbd className="font-mono font-extrabold text-white">F3</kbd> +{' '}
                      <kbd className="font-mono font-extrabold text-white">T</kbd>
                    </>
                  )}
                </span>
                <button
                  type="button"
                  data-testid="sky-reset-btn"
                  disabled={!activeSky || applyingSkyId !== null}
                  onClick={() => handleSelectSky(null)}
                  className="h-6 px-2 rounded-md bg-inputBg hover:bg-surfaceHover border border-borderSubtle text-[10.5px] font-semibold text-slate-200 inline-flex items-center gap-1 disabled:opacity-40 transition-colors"
                >
                  {applyingSkyId === '__vanilla__' ? (
                    <Loader2 className="w-3 h-3 animate-spin" />
                  ) : (
                    <RotateCcw className="w-3 h-3" />
                  )}
                  Varsayılan
                </button>
              </div>
            </div>

            {/* 3x2 Bespoke TikTok-Style Moonweel Sky Gallery */}
            {loadingSkies ? (
              <div className="h-[246px] rounded-xl bg-surface border border-borderSubtle flex items-center justify-center gap-2 text-[12px] text-slate-400">
                <Loader2 className="w-4 h-4 animate-spin text-accent" />
                Moonweel gökyüzü koleksiyonu yükleniyor...
              </div>
            ) : skies.length === 0 ? (
              <div className="h-[246px] rounded-xl bg-surface border border-borderSubtle flex flex-col items-center justify-center gap-2 text-[12px] text-slate-400">
                <span>Gökyüzü kataloğuna ulaşılamadı. İnternet bağlantını kontrol et.</span>
                <button
                  type="button"
                  onClick={() => loadAll(true)}
                  className="h-7 px-3 rounded-lg mw-btn-primary text-[11px] font-bold inline-flex items-center gap-1"
                >
                  <RefreshCw className="w-3 h-3" />
                  Tekrar Dene
                </button>
              </div>
            ) : (
              <div className="grid grid-cols-3 gap-2.5">
                {skies.map((sky, skyIdx) => {
                  const selected = tweaks?.activeSkyFilename === sky.filename;
                  const cached = downloadedSkies.includes(sky.filename);
                  const busy = applyingSkyId === sky.id;
                  const kb = Math.max(1, Math.round(sky.sizeBytes / 1024));
                  return (
                    <button
                      key={sky.id}
                      type="button"
                      data-testid={`sky-card-${sky.id}`}
                      disabled={applyingSkyId !== null}
                      onClick={() => handleSelectSky(sky)}
                      style={
                        {
                          '--mw-delay': `${skyIdx * 36}ms`,
                          ...(selected && sky.accent
                            ? { borderColor: sky.accent, boxShadow: `0 0 0 1px ${sky.accent}, 0 8px 22px -6px ${sky.accent}70` }
                            : {})
                        } as React.CSSProperties
                      }
                      className={`mw-sky-card mw-stagger mw-hover-lift mw-card-glare group relative h-[116px] rounded-xl overflow-hidden border text-left disabled:cursor-wait ${
                        selected ? 'border-accent' : 'border-borderSubtle hover:border-accent/65'
                      }`}
                    >
                      <img
                        src={sky.thumbUrl}
                        alt={sky.name}
                        loading="eager"
                        className="absolute inset-0 w-full h-full object-cover transition-transform duration-500 ease-out group-hover:scale-[1.08]"
                      />
                      <div className="absolute inset-0 bg-gradient-to-t from-[#050814]/95 via-[#050814]/25 to-[#050814]/30" />

                      {/* Top Badges */}
                      <div className="absolute top-2 left-2 right-2 flex items-center justify-between gap-1">
                        <span className="text-[9px] font-extrabold tracking-wider uppercase px-1.5 py-0.5 rounded-md bg-black/55 border border-white/15 text-white">
                          {sky.tag}
                        </span>
                        {selected ? (
                          <span className="text-[9.5px] font-extrabold px-2 py-0.5 rounded-full bg-emerald-500/25 border border-emerald-400/70 text-emerald-300 inline-flex items-center gap-1">
                            <Check className="w-2.5 h-2.5" />
                            Aktif
                          </span>
                        ) : cached ? (
                          <span className="text-[9px] font-semibold px-1.5 py-0.5 rounded-full bg-black/55 border border-white/15 text-slate-200">
                            Hazır
                          </span>
                        ) : (
                          <span className="text-[9px] font-semibold px-1.5 py-0.5 rounded-full bg-black/55 border border-white/15 text-slate-200 inline-flex items-center gap-0.5">
                            <Download className="w-2.5 h-2.5" />
                            {kb} KB
                          </span>
                        )}
                      </div>

                      {/* Bottom Title & Desc */}
                      <div className="absolute bottom-2 left-2.5 right-2.5">
                        <div className="text-[12.5px] font-extrabold text-white leading-tight drop-shadow">
                          {sky.name}
                        </div>
                        <div className="text-[10px] text-slate-200/85 truncate mt-0.5 drop-shadow">
                          {sky.desc}
                        </div>
                      </div>

                      {/* Downloading / Applying overlay */}
                      {busy && (
                        <div className="absolute inset-0 bg-black/60 flex items-center justify-center gap-1.5 text-[11px] font-bold text-white">
                          <Loader2 className="w-4 h-4 animate-spin text-accent" />
                          {cached ? 'Uygulanıyor...' : 'İndiriliyor...'}
                        </div>
                      )}
                    </button>
                  );
                })}
              </div>
            )}

            {/* Bottom 2-Column Atmosphere & Time/Weather Deck */}
            {tweaks && (
              <div className="grid grid-cols-12 gap-2.5">
                {/* Time & Weather Changer (7 cols) */}
                <div className="col-span-7 rounded-xl bg-surface border border-borderSubtle p-2.5 space-y-2">
                  <div className="flex items-center justify-between gap-2">
                    <span className="text-[11.5px] font-bold text-white inline-flex items-center gap-1.5">
                      <Clock className="w-3.5 h-3.5 text-accent" />
                      İstemci Saati & Hava (Time Changer)
                    </span>
                    <button
                      type="button"
                      onClick={() => {
                        window.moonweel.copyText(activeTimePreset.cmd);
                        flash(`Komut kopyalandı: ${activeTimePreset.cmd}`);
                      }}
                      title="Sohbete yapıştırıp oyunu kapatmadan anında uygula"
                      className="text-[10px] font-mono text-accent bg-accent/10 hover:bg-accent/20 border border-accent/30 px-2 py-0.5 rounded-md inline-flex items-center gap-1 transition-colors"
                    >
                      <Copy className="w-2.5 h-2.5" />
                      {activeTimePreset.cmd}
                    </button>
                  </div>

                  <div className="flex items-center gap-1">
                    {TIME_PRESETS.map((tp) => {
                      const on = activeTimePreset.id === tp.id;
                      return (
                        <button
                          key={tp.id}
                          type="button"
                          onClick={() =>
                            patchTweaks(
                              tp.enabled ? { timeEnabled: true, clientTime: tp.ticks } : { timeEnabled: false },
                              `Saat: ${tp.label} (anlık: ${tp.cmd})`
                            )
                          }
                          className={`flex-1 h-7 rounded-lg text-[10.5px] font-semibold border transition-colors ${
                            on
                              ? 'bg-accent/20 border-accent text-accent font-bold'
                              : 'bg-inputBg border-borderSubtle text-slate-300 hover:bg-surfaceHover'
                          }`}
                        >
                          {tp.label}
                        </button>
                      );
                    })}
                  </div>

                  <div className="flex items-center gap-1.5">
                    <CloudRain className="w-3.5 h-3.5 text-slate-400 shrink-0" />
                    {WEATHER_PRESETS.map((wp) => {
                      const on = wp.enabled
                        ? tweaks.weatherEnabled && tweaks.clientWeather === wp.value
                        : !tweaks.weatherEnabled;
                      return (
                        <button
                          key={wp.id}
                          type="button"
                          onClick={() =>
                            patchTweaks(
                              wp.enabled ? { weatherEnabled: true, clientWeather: wp.value } : { weatherEnabled: false },
                              `Hava: ${wp.label} (anlık: ${wp.cmd})`
                            )
                          }
                          className={`flex-1 h-[26px] rounded-lg text-[10.5px] font-semibold border transition-colors ${
                            on
                              ? 'bg-accent/20 border-accent text-accent font-bold'
                              : 'bg-inputBg border-borderSubtle text-slate-300 hover:bg-surfaceHover'
                          }`}
                        >
                          {wp.label}
                        </button>
                      );
                    })}
                  </div>

                  <div className="text-[10px] text-slate-400 truncate">
                    Kayıtlı saat sonraki açılışta uygulanır; oyun içindeyken sohbete <span className="font-mono text-slate-300">/ctime</span> veya <span className="font-mono text-slate-300">/cweather</span> yaz.
                  </div>
                </div>

                {/* Atmosphere & Skyboxify Toggles (5 cols) */}
                <div className="col-span-5 rounded-xl bg-surface border border-borderSubtle p-2.5 flex flex-col justify-between">
                  <div className="text-[11.5px] font-bold text-white mb-1.5 inline-flex items-center gap-1.5">
                    <CloudSun className="w-3.5 h-3.5 text-sky-400" />
                    Atmosfer & Skyboxify
                  </div>
                  <div className="grid grid-cols-2 gap-x-3 gap-y-1.5">
                    {[
                      { key: 'sky', label: 'Gökyüzü' },
                      { key: 'skyboxifySmooth', label: 'HD Yumuşatma' },
                      { key: 'skyboxifySunMoon', label: 'Kare Güneş/Ay' },
                      { key: 'stars', label: 'Vanilla Yıldız' },
                      { key: 'skyColors', label: 'Ufuk Rengi' },
                      { key: 'rainSnow', label: 'Yağmur / Kar' },
                      { key: 'skyFog', label: 'Gökyüzü Sisi' },
                      { key: 'cloudFog', label: 'Bulut Sisi' }
                    ].map((tg) => (
                      <div key={tg.key} className="flex items-center justify-between gap-1.5">
                        <span className="text-[10.5px] font-medium text-slate-200 truncate">{tg.label}</span>
                        <Switch compact checked={Boolean(tweaks[tg.key])} onChange={(v) => patchTweaks({ [tg.key]: v })} />
                      </div>
                    ))}
                  </div>
                </div>
              </div>
            )}
          </div>
        )}

        {/* TAB 2: FPS & GRAFİK (Compact No-Scroll Layout) */}
        {tab === 'fps' && tweaks && (
          <div className="space-y-2.5">
            <div className="grid grid-cols-3 gap-2">
              {(
                [
                  { id: 'ultra-fps', label: 'Ultra FPS (PvP)', sub: '10 chunk · minimal parçacık · sis kapalı', icon: <Zap className="w-3.5 h-3.5 text-accent" /> },
                  { id: 'balanced', label: 'Dengeli SMP', sub: '12 chunk · hızlı bulutlar · akıcı oyun', icon: <Sparkles className="w-3.5 h-3.5 text-sky-400" /> },
                  { id: 'sky-visual', label: 'Gökyüzü & Görsel', sub: '16 chunk · HD gökyüzü · sissiz ufuk', icon: <CloudSun className="w-3.5 h-3.5 text-amber-400" /> }
                ] as const
              ).map((pr) => {
                const active = isPresetActive(pr.id);
                return (
                  <button
                    key={pr.id}
                    type="button"
                    onClick={() => applyPreset(pr.id, pr.label)}
                    className={`px-3 py-2 rounded-xl border text-left transition-colors ${
                      active
                        ? 'bg-accent/15 border-accent/55'
                        : 'bg-surface hover:bg-surfaceHover border-borderSubtle'
                    }`}
                  >
                    <div className={`text-[12px] font-bold flex items-center gap-1.5 ${active ? 'text-accent' : 'text-white'}`}>
                      {pr.icon}
                      {pr.label}
                    </div>
                    <div className="text-[10.5px] text-slate-400 mt-0.5 truncate">{pr.sub}</div>
                  </button>
                );
              })}
            </div>

            <div className="grid grid-cols-2 gap-2">
              {[
                { key: 'renderDistance', label: 'Görüş Mesafesi', min: 4, max: 24, step: 1, disp: `${tweaks.renderDistance} chunk` },
                { key: 'simulationDistance', label: 'Simülasyon Mesafesi', min: 5, max: 16, step: 1, disp: `${tweaks.simulationDistance} chunk` },
                { key: 'maxFps', label: 'Maksimum FPS', min: 60, max: 260, step: 10, disp: tweaks.maxFps >= 260 ? 'Sınırsız' : `${tweaks.maxFps} FPS` },
                { key: 'fovDeg', label: 'Görüş Alanı (FOV)', min: 60, max: 110, step: 1, disp: `${tweaks.fovDeg}°` },
                { key: 'gammaPercent', label: 'Parlaklık', min: 0, max: 100, step: 5, disp: `%${tweaks.gammaPercent}` },
                { key: 'biomeBlendRadius', label: 'Biyom Geçişi', min: 0, max: 7, step: 1, disp: tweaks.biomeBlendRadius === 0 ? 'Kapalı (En Hızlı)' : `${tweaks.biomeBlendRadius * 2 + 1}×${tweaks.biomeBlendRadius * 2 + 1}` }
              ].map((s) => (
                <div key={s.key} className="rounded-xl bg-surface border border-borderSubtle px-3 py-2">
                  <div className="flex items-center justify-between text-[11.5px] mb-1.5">
                    <span className="font-semibold text-white">{s.label}</span>
                    <span className="font-mono text-accent font-bold tabular-nums">{s.disp}</span>
                  </div>
                  <input
                    type="range"
                    min={s.min}
                    max={s.max}
                    step={s.step}
                    value={tweaks[s.key]}
                    onChange={(e) => patchTweaks({ [s.key]: Number(e.target.value) })}
                    className="w-full mw-slider"
                  />
                </div>
              ))}
            </div>

            <div className="grid grid-cols-2 gap-2">
              <div className="rounded-xl bg-surface border border-borderSubtle px-3 py-2 flex items-center justify-between gap-2">
                <span className="text-[11.5px] font-semibold text-white">Bulutlar</span>
                <div className="flex gap-1">
                  {([['false', 'Kapalı'], ['fast', 'Hızlı'], ['true', 'Süslü']] as const).map(([v, lbl]) => (
                    <button
                      key={v}
                      type="button"
                      onClick={() => patchTweaks({ renderClouds: v }, `Bulutlar: ${lbl}`)}
                      className={`h-7 px-2.5 rounded-lg text-[11px] font-semibold border transition-colors ${
                        tweaks.renderClouds === v
                          ? 'bg-accent/20 border-accent text-accent'
                          : 'bg-inputBg border-borderSubtle text-slate-300 hover:bg-surfaceHover'
                      }`}
                    >
                      {lbl}
                    </button>
                  ))}
                </div>
              </div>
              <div className="rounded-xl bg-surface border border-borderSubtle px-3 py-2 flex items-center justify-between gap-2">
                <span className="text-[11.5px] font-semibold text-white">Parçacıklar</span>
                <div className="flex gap-1">
                  {([[0, 'Tümü'], [1, 'Az'], [2, 'Minimal']] as const).map(([v, lbl]) => (
                    <button
                      key={v}
                      type="button"
                      onClick={() => patchTweaks({ particles: v }, `Parçacıklar: ${lbl}`)}
                      className={`h-7 px-2.5 rounded-lg text-[11px] font-semibold border transition-colors ${
                        tweaks.particles === v
                          ? 'bg-accent/20 border-accent text-accent'
                          : 'bg-inputBg border-borderSubtle text-slate-300 hover:bg-surfaceHover'
                      }`}
                    >
                      {lbl}
                    </button>
                  ))}
                </div>
              </div>
            </div>

            <div className="grid grid-cols-3 gap-2">
              {[
                { key: 'enableVsync', label: 'V-Sync' },
                { key: 'entityShadows', label: 'Varlık Gölgeleri' },
                { key: 'showFps', label: 'Sol Üst FPS' },
                { key: 'showCoords', label: 'Koordinatlar' },
                { key: 'animations', label: 'Blok Animasyonu' },
                { key: 'fullscreen', label: 'Tam Ekran' }
              ].map((tg) => (
                <div key={tg.key} className="rounded-xl bg-surface border border-borderSubtle px-3 py-2 flex items-center justify-between gap-2">
                  <span className="text-[11.5px] font-medium text-slate-200 truncate">{tg.label}</span>
                  <div className="flex items-center gap-1.5 shrink-0">
                    {tg.key === 'showFps' && tweaks.showFps && (
                      <button
                        type="button"
                        data-testid="toggle-fps-extended"
                        onClick={() => patchTweaks({ showFpsExtended: !tweaks.showFpsExtended })}
                        title="Ortalama, %1 low ve %0.1 low detaylarını aç/kapat"
                        className={`h-5 px-1.5 rounded text-[9.5px] font-bold border transition-colors ${
                          tweaks.showFpsExtended
                            ? 'bg-accent/25 border-accent text-accent'
                            : 'bg-inputBg border-borderSubtle text-slate-400 hover:text-white'
                        }`}
                      >
                        avg/1%
                      </button>
                    )}
                    <Switch checked={Boolean(tweaks[tg.key])} onChange={(v) => patchTweaks({ [tg.key]: v })} />
                  </div>
                </div>
              ))}
            </div>
          </div>
        )}

        {/* TAB 3: SPOTIFY & MÜZİK KONTROLÜ */}
        {tab === 'music' && (
          <OverlayMusicTab
            media={media}
            receivedAt={mediaReceivedAt}
            loading={mediaLoading}
            busyCmd={mediaBusyCmd}
            hudEnabled={musicHudEnabled}
            hudCorner={musicHudCorner}
            hudInteractive={musicHudInteractive}
            spotifyOnly={musicSpotifyOnly}
            lyricsEnabled={musicLyricsEnabled}
            lyricsMode={musicLyricsMode}
            lyricsPosition={musicLyricsPos}
            lyricsOffsetMs={musicLyricsOffsetMs}
            onCommand={handleMediaCommand}
            onRefresh={() => pullMedia(true, true)}
            onOpenSpotify={handleOpenSpotify}
            onToggleHud={handleToggleMusicHud}
            onChangeCorner={handleChangeMusicCorner}
            onToggleInteractive={handleToggleMusicInteractive}
            onToggleSpotifyOnly={handleToggleSpotifyOnly}
            onToggleLyrics={handleToggleLyrics}
            onChangeLyricsMode={handleChangeLyricsMode}
            onChangeLyricsPos={handleChangeLyricsPos}
            onChangeLyricsOffset={handleChangeLyricsOffset}
          />
        )}

        {/* TAB 4: TEK TIKLA EKLENTİLER */}
        {tab === 'addons' && (
          <div className="space-y-3">
            {(['sky', 'fps'] as const).map((grp) => (
              <div key={grp}>
                <h3 className="text-[12px] font-bold text-slate-200 mb-1.5 flex items-center gap-1.5">
                  {grp === 'sky' ? <CloudSun className="w-3.5 h-3.5 text-sky-400" /> : <Zap className="w-3.5 h-3.5 text-accent" />}
                  {grp === 'sky' ? 'Gökyüzü, Zaman & Shader Eklentileri' : 'Ekstra FPS Boost Modları'}
                </h3>
                <div className="grid grid-cols-2 gap-2">
                  {QUICK_ADDONS.filter((a) => a.group === grp).map((addon) => {
                    const installed = isAddonInstalled(addon);
                    const busy = installingSlug === addon.slug;
                    return (
                      <div key={addon.slug} className="rounded-xl bg-surface border border-borderSubtle px-3 py-2 flex items-center justify-between gap-2.5">
                        <div className="min-w-0">
                          <div className="flex items-center gap-1.5">
                            <span className="text-[11.5px] font-bold text-white truncate">{addon.name}</span>
                            {addon.badge && (
                              <span className="text-[9px] font-bold px-1.5 py-0.5 rounded bg-accent/15 text-accent shrink-0">
                                {addon.badge}
                              </span>
                            )}
                          </div>
                          <div className="text-[10px] text-slate-400 truncate mt-0.5">{addon.desc}</div>
                        </div>
                        <button
                          type="button"
                          disabled={installed || busy}
                          onClick={() => handleInstallAddon(addon)}
                          className={`h-7 px-2.5 rounded-lg text-[10.5px] font-bold flex items-center gap-1 shrink-0 ${
                            installed
                              ? 'mw-installed-pill bg-emerald-500/15 text-emerald-300 border border-emerald-400/35'
                              : 'mw-btn-primary disabled:opacity-50'
                          }`}
                        >
                          {busy ? <Loader2 className="w-3 h-3 animate-spin" /> : installed ? <Check className="w-3 h-3" /> : <Download className="w-3 h-3" />}
                          {installed ? 'Yüklü' : 'Kur'}
                        </button>
                      </div>
                    );
                  })}
                </div>
              </div>
            ))}
          </div>
        )}

        {/* TAB 4: MODLARIM & PAKETLER */}
        {tab === 'mods' && (
          <div className="space-y-2.5">
            <div className="flex items-center gap-1.5">
              <div className="relative flex-1">
                <Search className="w-3.5 h-3.5 text-slate-400 absolute left-2.5 top-1/2 -translate-y-1/2" />
                <input
                  type="text"
                  value={modQuery}
                  onChange={(e) => setModQuery(e.target.value)}
                  placeholder="Mod, doku paketi veya shader ara..."
                  className="w-full h-8 pl-8 pr-3 rounded-lg bg-surface border border-borderSubtle focus:border-accent outline-none text-[12px] text-white selectable"
                />
              </div>
              <div className="flex items-center gap-1 bg-surface border border-borderSubtle rounded-lg p-0.5">
                {(
                  [
                    ['all', 'Tümü'],
                    ['mod', 'Mod'],
                    ['resourcepack', 'Doku'],
                    ['shader', 'Shader']
                  ] as const
                ).map(([fid, flbl]) => (
                  <button
                    key={fid}
                    type="button"
                    onClick={() => setModFilter(fid)}
                    className={`h-[26px] px-2 rounded-md text-[10.5px] font-semibold transition-colors ${
                      modFilter === fid ? 'bg-accent/20 text-accent' : 'text-slate-300 hover:bg-surfaceHover'
                    }`}
                  >
                    {flbl}
                  </button>
                ))}
              </div>
              <button
                type="button"
                onClick={() => loadAll()}
                title="Yenile"
                className="w-8 h-8 rounded-lg bg-surface hover:bg-surfaceHover border border-borderSubtle text-slate-200 flex items-center justify-center shrink-0"
              >
                <RefreshCw className="w-3.5 h-3.5" />
              </button>
              <button
                type="button"
                onClick={() => window.moonweel.openMainFromOverlay('discover', 'mod')}
                className="h-8 px-3 rounded-lg mw-btn-primary text-[11px] font-bold flex items-center gap-1 shrink-0"
              >
                <Compass className="w-3.5 h-3.5" />
                Modrinth
              </button>
            </div>

            <div className="rounded-xl bg-surface border border-borderSubtle divide-y divide-borderSubtle/60 overflow-hidden">
              {filteredItems.map((it) => (
                <div key={it.id} className={`px-3 py-2 flex items-center justify-between gap-3 ${!it.enabled ? 'opacity-55' : ''}`}>
                  <div className="flex items-center gap-2.5 min-w-0">
                    {it.iconDataUrl ? (
                      <img src={it.iconDataUrl} alt="" className="w-7 h-7 rounded-md object-cover shrink-0" />
                    ) : (
                      <div className={`w-7 h-7 rounded-md border bg-gradient-to-br flex items-center justify-center text-[10px] font-extrabold shrink-0 ${modBadgeGradient(it.displayName)}`}>
                        {it.displayName.slice(0, 2).toUpperCase()}
                      </div>
                    )}
                    <div className="min-w-0">
                      <div className="text-[12px] font-semibold text-white truncate">{it.displayName}</div>
                      <div className="text-[10px] text-slate-400 truncate">
                        {it.type === 'resourcepack' ? 'Doku Paketi' : it.type === 'shader' ? 'Shader' : it.version}
                      </div>
                    </div>
                  </div>
                  {it.blocked ? (
                    <span className="text-[10px] font-bold px-2 py-0.5 rounded-full bg-amber-500/15 border border-amber-400/35 text-amber-300 inline-flex items-center gap-1 shrink-0">
                      <ShieldAlert className="w-3 h-3" />
                      Yasaklı (Kapalı)
                    </span>
                  ) : (
                    <Switch checked={it.enabled} onChange={() => handleToggleItem(it)} />
                  )}
                </div>
              ))}
              {filteredItems.length === 0 && (
                <div className="py-10 text-center text-[12px] text-slate-400">Eşleşen içerik bulunamadı.</div>
              )}
            </div>
          </div>
        )}

        {/* TAB 5: HIZLI ERİŞİM */}
        {tab === 'quick' && (
          <div className="space-y-2.5">
            <div className="grid grid-cols-12 gap-2.5">
              <div className="col-span-8 rounded-xl bg-surface border border-borderSubtle p-3 flex items-center justify-between gap-3">
                <div className="min-w-0">
                  <div className="text-[12.5px] font-bold text-white flex items-center gap-2">
                    Discord “Oynuyor” Durumu
                    <span
                      className={`text-[9.5px] font-bold px-2 py-0.5 rounded-full shrink-0 ${
                        discordStatus?.connected
                          ? 'bg-emerald-500/20 text-emerald-300'
                          : discordStatus?.configured
                          ? 'bg-amber-500/20 text-amber-300'
                          : 'bg-slate-500/20 text-slate-300'
                      }`}
                    >
                      {discordStatus?.connected ? 'Bağlı' : discordStatus?.configured ? 'Bekleniyor' : 'App ID Gerekli'}
                    </span>
                  </div>
                  <div className="text-[10.5px] text-slate-400 mt-0.5 truncate">
                    {discordStatus?.configured
                      ? 'Profilinde Moonweel Launcher oynadığını canlı gösterir.'
                      : 'Ayarlar → Davranış kısmına Discord App ID eklenince açılır.'}
                  </div>
                </div>
                <Switch checked={discordStatus?.enabled !== false} onChange={handleToggleDiscord} />
              </div>

              <button
                type="button"
                onClick={() => window.moonweel.openMainFromOverlay('settings')}
                className="col-span-4 rounded-xl bg-surface hover:bg-surfaceHover border border-borderSubtle p-3 text-left flex items-center gap-2.5 transition-colors"
              >
                <div className="w-9 h-9 rounded-lg bg-accent/15 border border-accent/30 flex items-center justify-center shrink-0">
                  <Cpu className="w-4 h-4 text-accent" />
                </div>
                <div className="min-w-0">
                  <div className="text-[10.5px] text-slate-400">Ayrılan Bellek</div>
                  <div className="text-[13px] font-extrabold text-white tabular-nums">{(memMb / 1024).toFixed(1)} GB RAM</div>
                </div>
              </button>
            </div>

            <div className="grid grid-cols-3 gap-2.5">
              {[
                { label: 'Mod Keşfet', sub: '19.000+ Modrinth modu', icon: <Compass className="w-4 h-4 text-accent" />, onClick: () => window.moonweel.openMainFromOverlay('discover', 'mod') },
                { label: 'Doku & Gökyüzü', sub: '30.000+ kaynak paketi', icon: <CloudSun className="w-4 h-4 text-sky-400" />, onClick: () => window.moonweel.openMainFromOverlay('discover', 'resourcepack') },
                { label: '3D Skin Seçici', sub: 'Skin değiştir & uygula', icon: <Shirt className="w-4 h-4 text-indigo-300" />, onClick: () => window.moonweel.openMainFromOverlay('skins') },
                { label: '1× Amethyst Key', sub: 'Launcher ödülünü al', icon: <Gift className="w-4 h-4 text-purple-300" />, onClick: () => window.moonweel.openMainFromOverlay('reward') },
                { label: 'Klasörü Aç', sub: 'Profil oyun dosyaları', icon: <FolderOpen className="w-4 h-4 text-amber-300" />, onClick: () => profile && window.moonweel.openProfileFolder(profile.id) },
                { label: 'Ekran Görüntüleri', sub: 'F2 kayıtlarını aç', icon: <ImageIcon className="w-4 h-4 text-emerald-300" />, onClick: () => profile && window.moonweel.openProfileFolder(profile.id, 'screenshots') }
              ].map((card) => (
                <button
                  key={card.label}
                  type="button"
                  onClick={card.onClick}
                  className="p-3 rounded-xl bg-surface hover:bg-surfaceHover border border-borderSubtle text-left flex items-center gap-3 transition-colors"
                >
                  <div className="w-9 h-9 rounded-lg bg-inputBg border border-borderSubtle flex items-center justify-center shrink-0">
                    {card.icon}
                  </div>
                  <div className="min-w-0">
                    <div className="text-[12px] font-bold text-white truncate">{card.label}</div>
                    <div className="text-[10.5px] text-slate-400 truncate">{card.sub}</div>
                  </div>
                </button>
              ))}
            </div>

            <button
              type="button"
              onClick={() => {
                window.moonweel.copyText('moonweel.net');
                flash('moonweel.net kopyalandı!');
              }}
              className="w-full h-9 rounded-xl bg-surface hover:bg-surfaceHover border border-borderSubtle text-[12px] font-semibold text-slate-200 flex items-center justify-center gap-1.5 transition-colors"
            >
              <Copy className="w-3.5 h-3.5 text-accent" />
              Sunucu Adresini Kopyala (moonweel.net)
            </button>
          </div>
        )}
        </div>
      </main>

      {/* Compact Contextual Footer (30px) */}
      <footer className="h-[30px] px-3.5 bg-rail border-t border-borderSubtle text-[10px] text-slate-400 flex items-center justify-between gap-2 shrink-0">
        <span className="truncate">
          {tweaks?.bridgeLive
            ? 'Canlı bağlantı aktif — FPS, grafik, saat/hava ve gökyüzü değişiklikleri Minecraft’a anında uygulanır.'
            : gameRunning
            ? 'Bu oyun eski oturumla açılmış: anlık F9 desteği için Minecraft’ı 1 kez kapatıp tekrar başlat.'
            : tab === 'sky'
            ? 'Seçtiğin gökyüzü hazır kaydedilir; oyun açıkken otomatik canlı yüklenir.'
            : 'Ayarlar kaydedilir; Moonweel Live Bridge ile oyun içinde anında uygulanır.'}
        </span>
        {tab !== 'music' && media?.hasSession && media?.title ? (
          <div className="flex items-center gap-1.5 shrink-0 pl-2 border-l border-borderSubtle">
            <button
              type="button"
              onClick={() => setTab('music')}
              className="flex items-center gap-1.5 max-w-[230px] hover:text-white transition-colors"
              title="Müzik sekmesini aç"
            >
              {media.artDataUrl ? (
                <img src={media.artDataUrl} alt="" className="w-[18px] h-[18px] rounded object-cover shrink-0" />
              ) : (
                <SpotifyGlyph className="w-3.5 h-3.5 text-[#1db954] shrink-0" />
              )}
              <span className="truncate font-semibold text-slate-200">{media.title}</span>
              {media.artist && <span className="truncate text-slate-400">· {media.artist}</span>}
            </button>
            <button
              type="button"
              onClick={() => handleMediaCommand('prev')}
              className="w-5 h-5 rounded hover:bg-surfaceHover text-slate-300 hover:text-white flex items-center justify-center"
              title="Önceki"
            >
              <SkipBack className="w-2.5 h-2.5 fill-current" />
            </button>
            <button
              type="button"
              onClick={() => handleMediaCommand('toggle')}
              className="w-5 h-5 rounded hover:bg-surfaceHover text-white flex items-center justify-center"
              title={media.status === 'playing' ? 'Duraklat' : 'Oynat'}
            >
              {media.status === 'playing' ? <Pause className="w-2.5 h-2.5 fill-current" /> : <Play className="w-2.5 h-2.5 fill-current" />}
            </button>
            <button
              type="button"
              onClick={() => handleMediaCommand('next')}
              className="w-5 h-5 rounded hover:bg-surfaceHover text-slate-300 hover:text-white flex items-center justify-center"
              title="Sonraki"
            >
              <SkipForward className="w-2.5 h-2.5 fill-current" />
            </button>
          </div>
        ) : (
          <span className="text-slate-500 font-mono shrink-0">/ctime · /cweather</span>
        )}
      </footer>
    </div>
  );
};
