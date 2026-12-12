import React, { useCallback, useEffect, useState } from 'react';
import {
  CloudSun,
  Crosshair,
  Gauge,
  Music,
  Keyboard,
  RotateCcw,
  RefreshCw,
  Check,
  Sparkles,
  Play,
  Pause,
  SkipBack,
  SkipForward,
  ExternalLink,
  SlidersHorizontal,
  Snowflake,
  Loader2,
  Sun,
  Zap
} from 'lucide-react';
import { HudConfigData, LauncherSettings, Profile, loaderLabel } from '../types';

type PanelTab = 'sky' | 'pvp' | 'fps' | 'spotify';
type KeySlot = 'menu' | 'zoom' | 'hud';

interface ClientPanelViewProps {
  profile: Profile;
  settings: LauncherSettings;
  isRunning: boolean;
  onUpdateSettings: (partial: Partial<LauncherSettings>) => void;
  onNotify: (kind: 'success' | 'error' | 'info', text: string) => void;
}

interface SkyItem {
  id: string;
  name: string;
  tag: string;
  desc: string;
  filename: string;
  thumbUrl: string;
  accent?: string;
}

const DEFAULT_HUD: HudConfigData = {
  toggleSprint: true,
  fullbright: false,
  zoomEnabled: true,
  zoomFactor: 0.24,
  snapToGrid: true,
  menuKeyCode: 298,
  zoomKeyCode: 67,
  hudEditorKeyCode: 0,
  clientTime: 'server',
  clientWeather: 'server',
  widgets: {
    fps: { enabled: true, relX: 0.012, relY: 0.018, scale: 1.0, style: 0 },
    cps: { enabled: true, relX: 0.012, relY: 0.068, scale: 1.0, style: 0 },
    sprint: { enabled: true, relX: 0.012, relY: 0.118, scale: 0.95, style: 0 },
    coords: { enabled: false, relX: 0.012, relY: 0.168, scale: 0.95, style: 0 },
    keystrokes: { enabled: false, relX: 0.012, relY: 0.235, scale: 1.0, style: 0 },
    pvp: { enabled: true, relX: 0.5, relY: 0.805, scale: 1.0, style: 0 },
    armor: { enabled: true, relX: 0.925, relY: 0.64, scale: 1.0, style: 0 },
    potions: { enabled: true, relX: 0.012, relY: 0.48, scale: 0.95, style: 0 }
  }
};

function glfwKeyName(code: number): string {
  if (!code || code <= 0) return 'Atanmadı';
  if (code >= 65 && code <= 90) return String.fromCharCode(code);
  if (code >= 48 && code <= 57) return String.fromCharCode(code);
  if (code >= 290 && code <= 301) return `F${code - 289}`;
  const map: Record<number, string> = {
    344: 'Sağ Shift',
    340: 'Sol Shift',
    341: 'Sol Ctrl',
    345: 'Sağ Ctrl',
    342: 'Sol Alt',
    346: 'Sağ Alt',
    258: 'Tab',
    260: 'Insert',
    261: 'Delete',
    268: 'Home',
    269: 'End',
    266: 'PgUp',
    267: 'PgDn',
    280: 'CapsLock',
    32: 'Boşluk',
    96: 'É / ~',
    45: '-',
    61: '=',
    91: '[',
    93: ']'
  };
  return map[code] || `Tuş #${code}`;
}

function browserEventToGlfw(e: KeyboardEvent): number | null {
  const code = e.code || '';
  if (/^Key([A-Z])$/.test(code)) return code.charCodeAt(3);
  if (/^Digit([0-9])$/.test(code)) return code.charCodeAt(5);
  const fMatch = /^F(\d{1,2})$/.exec(code);
  if (fMatch) {
    const n = Number(fMatch[1]);
    if (n >= 1 && n <= 12) return 289 + n;
  }
  const map: Record<string, number> = {
    ShiftRight: 344,
    ShiftLeft: 340,
    ControlLeft: 341,
    ControlRight: 345,
    AltLeft: 342,
    AltRight: 346,
    Tab: 258,
    Space: 32,
    CapsLock: 280,
    Insert: 260,
    Home: 268,
    End: 269,
    PageUp: 266,
    PageDown: 267,
    Backquote: 96,
    Minus: 45,
    Equal: 61,
    BracketLeft: 91,
    BracketRight: 93
  };
  return map[code] ?? null;
}

const PVP_MODULES: { id: string; title: string; desc: string; isWidget: boolean }[] = [
  { id: 'fps', title: 'FPS & Ping', desc: 'Canlı kare hızı ve sunucu gecikmesi', isWidget: true },
  { id: 'cps', title: 'CPS Sayacı', desc: 'Sol ve sağ tıklama hızı göstergesi', isWidget: true },
  { id: 'pvp', title: 'Totem & Pearl', desc: '3D ikonlu PvP envanter sayacı', isWidget: true },
  { id: 'armor', title: 'Zırh Dayanıklılığı', desc: 'Anlık zırh canı ve renkli bar', isWidget: true },
  { id: 'potions', title: 'İksir Süreleri', desc: 'Aktif efekt geri sayım listesi', isWidget: true },
  { id: 'keystrokes', title: 'Keystrokes', desc: 'WASD + LMB/RMB + Space göstergesi', isWidget: true },
  { id: 'coords', title: 'Koordinatlar', desc: 'XYZ konum ve pusula yönü', isWidget: true },
  { id: 'toggleSprint', title: 'Toggle Sprint', desc: 'Tek tuşla kesintisiz koşma modu', isWidget: false },
  { id: 'fullbright', title: 'Fullbright', desc: 'Mağara ve gecede tam aydınlık', isWidget: false },
  { id: 'zoom', title: 'Optic Zoom', desc: 'Akıcı yakınlaştırma (scroll ile ayarlı)', isWidget: false }
];

const TIME_CHIPS = [
  { id: 'server', label: 'Sunucu', ticks: -1 },
  { id: 'sunrise', label: 'Şafak', ticks: 23000 },
  { id: 'day', label: 'Gündüz', ticks: 1000 },
  { id: 'noon', label: 'Öğle', ticks: 6000 },
  { id: 'sunset', label: 'Batım', ticks: 12700 },
  { id: 'night', label: 'Gece', ticks: 18000 }
];

const WEATHER_CHIPS = [
  { id: 'server', label: 'Sunucu', tw: null },
  { id: 'clear', label: 'Açık', tw: 'CLEAR' },
  { id: 'rain', label: 'Yağmur', tw: 'RAIN' },
  { id: 'thunder', label: 'Fırtına', tw: 'THUNDER' }
];

const FPS_PRESETS: {
  id: 'turbo-fps' | 'ultra-fps' | 'balanced' | 'sky-visual';
  title: string;
  badge: string;
  specs: string;
  desc: string;
  bars: number;
}[] = [
  {
    id: 'turbo-fps',
    title: 'Ultra FPS Boost',
    badge: '1000+ FPS',
    specs: '6 Chunk · 0 Gölge · Sınırsız',
    desc: 'Minimum efekt, en düşük gecikme ve maksimum PvP kare hızı.',
    bars: 5
  },
  {
    id: 'ultra-fps',
    title: 'Ultra PvP',
    badge: 'ÖNERİLEN',
    specs: '10 Chunk · Net Görüş',
    desc: 'Yüksek FPS ile net görüş ve özel gökyüzü uyumu.',
    bars: 4
  },
  {
    id: 'balanced',
    title: 'Dengeli SMP',
    badge: 'STANDART',
    specs: '14 Chunk · Dengeli',
    desc: 'SMP keşif ve günlük oynanış için dengeli kalite.',
    bars: 3
  },
  {
    id: 'sky-visual',
    title: 'Görsel & HD Gökyüzü',
    badge: 'HD',
    specs: '16 Chunk · Tam Efekt',
    desc: 'HD gökyüzü, yıldızlar ve atmosfer efektleri ön planda.',
    bars: 2
  }
];

const CORNERS: { id: 'top-right' | 'top-left' | 'bottom-left' | 'bottom-right'; label: string }[] = [
  { id: 'top-right', label: 'Sağ Üst' },
  { id: 'top-left', label: 'Sol Üst' },
  { id: 'bottom-left', label: 'Sol Alt' },
  { id: 'bottom-right', label: 'Sağ Alt' }
];

const LYRIC_POSITIONS: { id: 'side' | 'front' | 'sky'; label: string }[] = [
  { id: 'side', label: 'Yanında' },
  { id: 'front', label: 'Önünde' },
  { id: 'sky', label: 'Gökyüzü' }
];

export const ClientPanelView: React.FC<ClientPanelViewProps> = ({
  profile,
  settings,
  isRunning,
  onUpdateSettings,
  onNotify
}) => {
  const [tab, setTab] = useState<PanelTab>('sky');
  const [skies, setSkies] = useState<SkyItem[]>([]);
  const [loadingSkies, setLoadingSkies] = useState(true);
  const [applyingSkyId, setApplyingSkyId] = useState<string | null>(null);
  const [tweaks, setTweaks] = useState<any>(null);
  const [hud, setHud] = useState<HudConfigData>(DEFAULT_HUD);
  const [capturing, setCapturing] = useState<KeySlot | null>(null);
  const [applyingPreset, setApplyingPreset] = useState<string | null>(null);
  const [media, setMedia] = useState<any>(null);

  const loadAll = useCallback(async (forceSkies = false) => {
    setLoadingSkies(true);
    try {
      const [twRes, hudRes, skyRes, medRes] = await Promise.all([
        window.moonweel.getGameTweaks?.(profile.id),
        window.moonweel.readHudConfig?.(profile.id),
        window.moonweel.getSkyCatalog?.(profile.id, forceSkies),
        window.moonweel.getMediaState?.()
      ]);
      if (twRes?.ok && twRes.tweaks) setTweaks(twRes.tweaks);
      if (hudRes?.ok && hudRes.hud) setHud(hudRes.hud);
      if (skyRes?.ok && Array.isArray(skyRes.skies)) setSkies(skyRes.skies);
      if (medRes) setMedia(medRes);
    } catch {}
    setLoadingSkies(false);
  }, [profile.id]);

  useEffect(() => {
    loadAll(false);
  }, [loadAll]);

  useEffect(() => {
    const unsub = window.moonweel.onMediaUpdate?.((snap: any) => {
      if (snap) setMedia(snap);
    });
    return () => {
      try { unsub?.(); } catch {}
    };
  }, []);

  const saveHud = useCallback(async (patch: Partial<HudConfigData> & { widgets?: any }, toastMsg?: string) => {
    setHud((prev) => ({
      ...prev,
      ...patch,
      widgets: patch.widgets ? { ...prev.widgets, ...patch.widgets } : prev.widgets
    }));
    const r = await window.moonweel.saveHudConfig?.(profile.id, patch);
    if (r?.ok && r.hud) setHud(r.hud);
    if (toastMsg) onNotify('success', toastMsg);
  }, [profile.id, onNotify]);

  // Interactive keybind capture listener
  useEffect(() => {
    if (!capturing) return;
    const onKeyDown = (e: KeyboardEvent) => {
      e.preventDefault();
      e.stopPropagation();
      if (e.code === 'Escape' || e.code === 'Backspace' || e.code === 'Delete') {
        if (capturing === 'menu') saveHud({ menuKeyCode: 298 }, 'Menü tuşu sıfırlandı (Sağ Shift / F9).');
        else if (capturing === 'zoom') saveHud({ zoomKeyCode: 0 }, 'Optic Zoom tuşu sıfırlandı (Atanmadı).');
        else saveHud({ hudEditorKeyCode: 0 }, 'HUD Editör tuşu sıfırlandı (Atanmadı).');
        setCapturing(null);
        return;
      }
      const glfw = browserEventToGlfw(e);
      if (!glfw) {
        onNotify('info', 'Bu tuş desteklenmiyor — harf, rakam, F1–F12 veya Shift/Ctrl/Alt seç.');
        return;
      }
      const name = glfwKeyName(glfw);
      if (capturing === 'menu') saveHud({ menuKeyCode: glfw }, `Oyun içi Menü tuşu: ${name}`);
      else if (capturing === 'zoom') saveHud({ zoomKeyCode: glfw }, `Optic Zoom tuşu: ${name}`);
      else saveHud({ hudEditorKeyCode: glfw }, `HUD Editör tuşu: ${name}`);
      setCapturing(null);
    };
    window.addEventListener('keydown', onKeyDown, true);
    return () => window.removeEventListener('keydown', onKeyDown, true);
  }, [capturing, saveHud, onNotify]);

  const handleApplySky = async (skyId: string | null, label: string) => {
    setApplyingSkyId(skyId || '__vanilla__');
    try {
      const r = await window.moonweel.applyCustomSky?.(profile.id, skyId);
      if (r?.ok) {
        if (r.tweaks) setTweaks(r.tweaks);
        onNotify('success', skyId ? `${label} gökyüzü uygulandı.` : 'Varsayılan Minecraft gökyüzüne dönüldü.');
      } else {
        onNotify('error', r?.error || 'Gökyüzü uygulanamadı.');
      }
    } finally {
      setApplyingSkyId(null);
    }
  };

  const handleUpdateTweaks = async (partial: Record<string, unknown>) => {
    setTweaks((prev: any) => (prev ? { ...prev, ...partial } : prev));
    const r = await window.moonweel.updateGameTweaks?.(profile.id, partial);
    if (r?.ok && r.tweaks) setTweaks(r.tweaks);
  };

  const handlePreset = async (presetId: 'turbo-fps' | 'ultra-fps' | 'balanced' | 'sky-visual', title: string) => {
    setApplyingPreset(presetId);
    try {
      const r = await window.moonweel.applyGameTweakPreset?.(profile.id, presetId);
      if (r?.ok && r.tweaks) {
        setTweaks(r.tweaks);
        setHud((prev) => ({ ...prev, fpsPreset: presetId }));
        onNotify('success', `${title} aktif edildi!`);
      }
    } finally {
      setApplyingPreset(null);
    }
  };

  const detectedFpsPreset: 'turbo-fps' | 'ultra-fps' | 'balanced' | 'sky-visual' = (() => {
    const saved = hud.fpsPreset;
    if (saved === 'turbo-fps' || saved === 'ultra-fps' || saved === 'balanced' || saved === 'sky-visual') {
      return saved;
    }
    const rd = Number(tweaks?.renderDistance ?? 10);
    const vs = Boolean(tweaks?.enableVsync);
    const sh = Boolean(tweaks?.entityShadows);
    const bb = Number(tweaks?.biomeBlendRadius ?? 1);
    if (!vs && !sh && rd <= 7 && bb === 0) return 'turbo-fps';
    if (!vs && !sh && rd <= 11) return 'ultra-fps';
    if (sh && rd >= 15) return 'sky-visual';
    return 'balanced';
  })();
  const isTurboFpsOn = detectedFpsPreset === 'turbo-fps';

  const toggleModule = (mod: { id: string; title: string; isWidget: boolean }) => {
    if (mod.isWidget) {
      const cur = hud.widgets[mod.id] || { enabled: false, relX: 0.02, relY: 0.05, scale: 1, style: 0 };
      const next = !cur.enabled;
      saveHud({ widgets: { [mod.id]: { ...cur, enabled: next } } });
      return;
    }
    if (mod.id === 'toggleSprint') saveHud({ toggleSprint: !hud.toggleSprint });
    else if (mod.id === 'fullbright') saveHud({ fullbright: !hud.fullbright });
    else if (mod.id === 'zoom') saveHud({ zoomEnabled: !hud.zoomEnabled });
  };

  const isModOn = (mod: { id: string; isWidget: boolean }): boolean => {
    if (mod.isWidget) return Boolean(hud.widgets[mod.id]?.enabled);
    if (mod.id === 'toggleSprint') return Boolean(hud.toggleSprint);
    if (mod.id === 'fullbright') return Boolean(hud.fullbright);
    if (mod.id === 'zoom') return Boolean(hud.zoomEnabled);
    return false;
  };

  const menuKeyDisplay = hud.menuKeyCode === 298 ? 'Sağ Shift / F9' : glfwKeyName(hud.menuKeyCode);
  const activeSkyFile = tweaks?.activeSkyFilename || null;

  const tabs: { id: PanelTab; label: string; icon: React.ReactNode }[] = [
    { id: 'sky', label: 'Gökyüzü', icon: <CloudSun className="w-4 h-4" /> },
    { id: 'pvp', label: 'PvP & Tuşlar', icon: <Crosshair className="w-4 h-4" /> },
    { id: 'fps', label: 'FPS & Atmosfer', icon: <Gauge className="w-4 h-4" /> },
    { id: 'spotify', label: 'Spotify & 3D Sözler', icon: <Music className="w-4 h-4" /> }
  ];

  const lyricsOffsetMs = Number(settings.musicLyricsOffsetMs ?? 0);

  return (
    <div className="h-full w-full flex flex-col overflow-hidden">
      {/* Header */}
      <div className="shrink-0 px-7 pt-5 pb-4 border-b border-white/[0.06] flex flex-wrap items-center justify-between gap-4">
        <div className="flex items-center gap-3.5">
          <div className="w-10 h-10 rounded-xl bg-accent/14 border border-accent/35 flex items-center justify-center text-accent">
            <SlidersHorizontal className="w-5 h-5" />
          </div>
          <div>
            <div className="flex items-center gap-2.5">
              <h1 className="text-[20px] font-black tracking-tight text-white">Client Kontrol Merkezi</h1>
              <span className="px-2 py-0.5 rounded-md bg-accent/14 border border-accent/30 text-[10px] font-extrabold uppercase tracking-wider text-sky-300">
                v3.0 Senkron
              </span>
              {isRunning && (
                <span className="inline-flex items-center gap-1.5 px-2 py-0.5 rounded-md bg-emerald-500/15 border border-emerald-400/30 text-[10.5px] font-bold text-emerald-300">
                  <span className="w-1.5 h-1.5 rounded-full bg-emerald-400 animate-pulse" />
                  Anlık Bağlı
                </span>
              )}
            </div>
            <p className="text-[12px] text-slate-400 mt-0.5">
              {profile.name} · {loaderLabel(profile.loader)} {profile.mcVersion} · Oyun içi menü:{' '}
              <span className="text-sky-300 font-bold">{menuKeyDisplay}</span>
            </p>
          </div>
        </div>

        {/* Segmented Tab Bar */}
        <div className="inline-flex items-center gap-1 p-1 rounded-xl bg-[#0a101e] border border-white/[0.07]">
          {tabs.map((t) => {
            const active = tab === t.id;
            return (
              <button
                key={t.id}
                type="button"
                onClick={() => {
                  setTab(t.id);
                  setCapturing(null);
                }}
                className={`h-9 px-3.5 rounded-lg text-[12.5px] font-bold inline-flex items-center gap-2 transition-all ${
                  active
                    ? 'bg-accent text-[#04101f] shadow-[0_6px_18px_-4px_rgba(56,189,248,0.5)]'
                    : 'text-slate-400 hover:text-white hover:bg-white/[0.04]'
                }`}
              >
                {t.icon}
                {t.label}
              </button>
            );
          })}
        </div>
      </div>

      {/* Scrollable Body */}
      <div className="flex-1 min-h-0 overflow-y-auto px-7 py-6">
        <div className="max-w-[1140px] mx-auto space-y-6">
          {/* ===================== TAB 1: GÖKYÜZÜ GALERİSİ ===================== */}
          {tab === 'sky' && (
            <>
              <div className="flex flex-wrap items-center justify-between gap-3">
                <div>
                  <h2 className="text-[15px] font-extrabold text-white">Shader Kalitesi HD Gökyüzü Galerisi</h2>
                  <p className="text-[12px] text-slate-400">
                    Tek tıkla uygula — diğer kaynak paketlerini bozmaz, oyunda F9 › Gökyüzü ile birebir senkronize çalışır.
                  </p>
                </div>
                <div className="flex items-center gap-2">
                  <button
                    type="button"
                    disabled={applyingSkyId !== null}
                    onClick={() => handleApplySky(null, 'Varsayılan')}
                    className={`h-9 px-3.5 rounded-xl border text-[12px] font-bold transition-colors ${
                      !activeSkyFile
                        ? 'bg-accent/18 border-accent/55 text-sky-200'
                        : 'bg-white/[0.03] hover:bg-white/[0.07] border-white/[0.09] text-slate-300'
                    }`}
                  >
                    Varsayılan (Vanilla)
                  </button>
                  <button
                    type="button"
                    onClick={() => loadAll(true)}
                    className="h-9 px-3 rounded-xl bg-white/[0.03] hover:bg-white/[0.07] border border-white/[0.09] text-[12px] font-semibold text-slate-300 inline-flex items-center gap-1.5"
                  >
                    <RefreshCw className={`w-3.5 h-3.5 ${loadingSkies ? 'animate-spin' : ''}`} />
                    Yenile
                  </button>
                </div>
              </div>

              {loadingSkies && skies.length === 0 ? (
                <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-3 gap-4">
                  {[0, 1, 2, 3, 4, 5].map((i) => (
                    <div key={i} className="h-[190px] rounded-2xl bg-white/[0.03] border border-white/[0.06] animate-pulse" />
                  ))}
                </div>
              ) : (
                <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-3 gap-4">
                  {skies.map((sky) => {
                    const active = activeSkyFile === sky.filename;
                    const busy = applyingSkyId === sky.id;
                    return (
                      <button
                        key={sky.id}
                        type="button"
                        disabled={applyingSkyId !== null}
                        onClick={() => handleApplySky(sky.id, sky.name)}
                        className={`group relative text-left overflow-hidden rounded-2xl border transition-all duration-200 bg-[#0b1222] ${
                          active
                            ? 'border-accent shadow-[0_0_28px_-8px_rgba(56,189,248,0.6)] ring-1 ring-accent/40'
                            : 'border-white/[0.08] hover:border-sky-400/45 hover:-translate-y-0.5'
                        }`}
                      >
                        <div className="relative h-[126px] w-full overflow-hidden bg-[#060a14]">
                          <img
                            src={sky.thumbUrl}
                            alt={sky.name}
                            referrerPolicy="no-referrer"
                            className="w-full h-full object-cover transition-transform duration-300 group-hover:scale-105"
                          />
                          <div className="absolute inset-0 bg-gradient-to-t from-[#0b1222] via-transparent to-black/25" />
                          <div className="absolute top-2.5 left-2.5 px-2 py-0.5 rounded-md bg-black/65 backdrop-blur-md border border-white/15 text-[10px] font-black tracking-wider text-sky-200">
                            {sky.tag}
                          </div>
                          {active && (
                            <div className="absolute top-2.5 right-2.5 px-2.5 py-0.5 rounded-full bg-accent text-[#04101f] text-[10.5px] font-black inline-flex items-center gap-1 shadow-lg">
                              <Check className="w-3 h-3 stroke-[3]" />
                              AKTİF
                            </div>
                          )}
                          {busy && (
                            <div className="absolute inset-0 bg-black/55 backdrop-blur-xs flex items-center justify-center gap-2 text-[12px] font-bold text-white">
                              <Loader2 className="w-4 h-4 animate-spin text-accent" />
                              Uygulanıyor...
                            </div>
                          )}
                        </div>
                        <div className="px-3.5 py-3">
                          <div className="text-[13.5px] font-extrabold text-white truncate">{sky.name}</div>
                          <div className="text-[11.5px] text-slate-400 truncate mt-0.5">{sky.desc}</div>
                        </div>
                      </button>
                    );
                  })}
                </div>
              )}

              {/* Skybox & Atmosphere quick switches */}
              <div className="grid grid-cols-2 lg:grid-cols-4 gap-3 pt-1">
                <ToggleCard
                  label="Yumuşak Geçiş"
                  desc="Skyboxify pürüzsüz blend"
                  checked={Boolean(tweaks?.skyboxifySmooth ?? true)}
                  onClick={() => handleUpdateTweaks({ skyboxifySmooth: !(tweaks?.skyboxifySmooth ?? true) })}
                />
                <ToggleCard
                  label="Güneş & Ay"
                  desc="Özel gökyüzünde göster"
                  checked={Boolean(tweaks?.skyboxifySunMoon ?? true)}
                  onClick={() => handleUpdateTweaks({ skyboxifySunMoon: !(tweaks?.skyboxifySunMoon ?? true) })}
                />
                <ToggleCard
                  label="Gökyüzü Sisi"
                  desc="Ufukta yumuşak sis"
                  checked={Boolean(tweaks?.skyFog ?? false)}
                  onClick={() => handleUpdateTweaks({ skyFog: !(tweaks?.skyFog ?? false) })}
                />
                <ToggleCard
                  label="Kar Yağışı (Yılbaşı)"
                  desc="Oyun içi kış atmosferi"
                  checked={settings.winterSnowInGame !== false}
                  onClick={() => onUpdateSettings({ winterSnowInGame: settings.winterSnowInGame === false })}
                />
              </div>
            </>
          )}

          {/* ===================== TAB 2: PVP HUD & TUŞ ATAMALARI ===================== */}
          {tab === 'pvp' && (
            <>
              {/* Clean Native PvP Loadout Studio Hero Banner (zero AI artwork) */}
              <div className="relative overflow-hidden rounded-2xl border border-sky-400/25 bg-gradient-to-br from-[#0b162b] via-[#081122] to-[#060c18] min-h-[124px] flex items-center justify-between gap-4 p-5">
                <div
                  className="pointer-events-none absolute inset-0 opacity-25"
                  style={{
                    backgroundImage:
                      'radial-gradient(circle at 82% 50%, rgba(56,189,248,0.34), transparent 55%), linear-gradient(rgba(148,163,184,0.08) 1px, transparent 1px), linear-gradient(90deg, rgba(148,163,184,0.08) 1px, transparent 1px)',
                    backgroundSize: '100% 100%, 24px 24px, 24px 24px'
                  }}
                />
                <div className="relative z-10 max-w-[540px] space-y-1.5">
                  <div className="inline-flex items-center gap-1.5 px-2.5 py-0.5 rounded-full bg-sky-500/18 border border-sky-400/40 text-[10px] font-black uppercase tracking-wider text-sky-200">
                    <Sparkles className="w-3 h-3" />
                    Native 3D PvP Stüdyosu
                  </div>
                  <h2 className="text-[18px] font-black tracking-tight text-white">
                    Totem, Pearl, Zırh & Özel Nişangah Hepsi Oyunda
                  </h2>
                  <p className="text-[12px] text-slate-300 leading-relaxed">
                    Oyunda <span className="text-sky-300 font-bold">{menuKeyDisplay}</span> basarak 3D ikonlu PvP menüsünü, nişangah stüdyosunu ve sürükle-bırak HUD editörünü açabilirsin.
                  </p>
                </div>
                <button
                  type="button"
                  disabled={applyingPreset !== null}
                  onClick={() => handlePreset(isTurboFpsOn ? 'ultra-fps' : 'turbo-fps', isTurboFpsOn ? 'Ultra PvP' : 'Ultra FPS Boost')}
                  className={`relative z-10 shrink-0 h-11 px-4 rounded-xl font-extrabold text-[12.5px] inline-flex items-center gap-2 border transition-all ${
                    isTurboFpsOn
                      ? 'bg-sky-500 text-[#03101f] border-sky-300 shadow-[0_0_28px_-4px_rgba(56,189,248,0.9)]'
                      : 'bg-[#091326]/90 hover:bg-[#10213f] text-sky-200 border-sky-400/40'
                  }`}
                >
                  <Zap className={`w-4 h-4 ${isTurboFpsOn ? 'fill-current' : ''}`} />
                  {isTurboFpsOn ? 'Ultra FPS Boost: AÇIK' : 'Ultra FPS Boost Aç'}
                </button>
              </div>

              {/* Keybinds Card */}
              <div className="rounded-2xl bg-[#0a1120] border border-sky-400/20 p-5 space-y-4">
                <div className="flex flex-wrap items-center justify-between gap-3">
                  <div className="flex items-center gap-3">
                    <div className="w-9 h-9 rounded-xl bg-sky-500/15 border border-sky-400/30 flex items-center justify-center text-sky-300">
                      <Keyboard className="w-4 h-4" />
                    </div>
                    <div>
                      <h2 className="text-[15px] font-extrabold text-white">Oyun İçi Tuş Atamaları</h2>
                      <p className="text-[12px] text-slate-400">
                        {capturing
                          ? 'Yeni tuşa bas — Sıfırlamak / kaldırmak için ESC.'
                          : 'Herhangi bir tuş kutusuna tıklayıp yeni tuşa bas, sıfırlamak için ESC bas. Minecraft açıkken anında güncellenir.'}
                      </p>
                    </div>
                  </div>
                  <button
                    type="button"
                    onClick={() => {
                      setCapturing(null);
                      saveHud(
                        { menuKeyCode: 298, zoomKeyCode: 67, hudEditorKeyCode: 0 },
                        'Tüm tuş atamaları varsayılana sıfırlandı.'
                      );
                    }}
                    className="h-8 px-3 rounded-lg bg-white/[0.04] hover:bg-white/[0.08] border border-white/[0.09] text-[11.5px] font-bold text-slate-300 inline-flex items-center gap-1.5"
                  >
                    <RotateCcw className="w-3.5 h-3.5" />
                    Varsayılanlara Sıfırla
                  </button>
                </div>

                <div className="grid grid-cols-1 md:grid-cols-3 gap-3">
                  {(
                    [
                      {
                        slot: 'menu' as KeySlot,
                        title: 'Oyun İçi Client Menüsü',
                        sub: hud.menuKeyCode === 298 ? 'Varsayılan: F9 + Sağ Shift' : 'Özel menü açma tuşu',
                        code: hud.menuKeyCode
                      },
                      {
                        slot: 'zoom' as KeySlot,
                        title: 'Optic Zoom Tuşu',
                        sub: 'Basılı tutarak yakınlaştır (scroll destekli)',
                        code: hud.zoomKeyCode
                      },
                      {
                        slot: 'hud' as KeySlot,
                        title: 'HUD Editör Kısayolu',
                        sub: 'Doğrudan sürükle-bırak HUD ekranını açar',
                        code: hud.hudEditorKeyCode
                      }
                    ]
                  ).map((item) => {
                    const listening = capturing === item.slot;
                    return (
                      <button
                        key={item.slot}
                        type="button"
                        onClick={() => setCapturing(listening ? null : item.slot)}
                        className={`p-3.5 rounded-xl border text-left flex items-center justify-between gap-3 transition-all ${
                          listening
                            ? 'bg-amber-500/16 border-amber-400 shadow-[0_0_24px_-6px_rgba(251,191,36,0.55)]'
                            : 'bg-[#070d19] hover:bg-[#0d1629] border-white/[0.08] hover:border-sky-400/45'
                        }`}
                      >
                        <div className="min-w-0">
                          <div className="text-[13px] font-bold text-white truncate">{item.title}</div>
                          <div className="text-[11px] text-slate-400 truncate mt-0.5">{item.sub}</div>
                        </div>
                        <span
                          className={`shrink-0 px-3 py-1.5 rounded-lg text-[12px] font-black border ${
                            listening
                              ? 'bg-amber-400 text-[#1a0f00] border-amber-300 animate-pulse'
                              : 'bg-sky-500/14 text-sky-300 border-sky-400/35'
                          }`}
                        >
                          {listening ? 'Tuşa bas...' : glfwKeyName(item.code)}
                        </span>
                      </button>
                    );
                  })}
                </div>
              </div>

              {/* 10 Native PvP / HUD Module Toggles */}
              <div className="space-y-3">
                <div className="flex items-center justify-between">
                  <div>
                    <h2 className="text-[15px] font-extrabold text-white">PvP HUD Modülleri</h2>
                    <p className="text-[12px] text-slate-400">
                      Konum ve boyutları oyunda <span className="text-slate-200 font-semibold">{menuKeyDisplay} › HUD Düzenle</span> ekranında sürükleyerek ayarlayabilirsin.
                    </p>
                  </div>
                </div>
                <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-3 gap-3">
                  {PVP_MODULES.map((m) => (
                    <ToggleCard
                      key={m.id}
                      label={m.id === 'zoom' ? `Optic Zoom (${glfwKeyName(hud.zoomKeyCode)})` : m.title}
                      desc={m.desc}
                      checked={isModOn(m)}
                      onClick={() => toggleModule(m)}
                    />
                  ))}
                </div>
              </div>
            </>
          )}

          {/* ===================== TAB 3: FPS & ATMOSFER ===================== */}
          {tab === 'fps' && (
            <>
              {/* Master Ultra FPS Boost Banner + 4 Photographic FPS Profile Cards */}
              <div className="space-y-3.5">
                <div className="flex flex-wrap items-center justify-between gap-3">
                  <div>
                    <h2 className="text-[16px] font-black text-white flex items-center gap-2">
                      Anlık FPS Boost & Profiller
                      {isTurboFpsOn && (
                        <span className="inline-flex items-center gap-1.5 px-2.5 py-0.5 rounded-full bg-sky-500/20 border border-sky-400/55 text-[10.5px] font-black text-sky-200 shadow-[0_0_16px_-2px_rgba(56,189,248,0.75)]">
                          <span className="w-1.5 h-1.5 rounded-full bg-sky-300 animate-pulse" />
                          ULTRA FPS AKTİF
                        </span>
                      )}
                    </h2>
                    <p className="text-[12px] text-slate-400 mt-0.5">
                      Aktif çalışan mod mavi ışıkla yanar ve oyun içi F9 menüsüyle anlık senkronize olur.
                    </p>
                  </div>
                  <button
                    type="button"
                    disabled={applyingPreset !== null}
                    onClick={() => handlePreset(isTurboFpsOn ? 'ultra-fps' : 'turbo-fps', isTurboFpsOn ? 'Ultra PvP' : 'Ultra FPS Boost')}
                    className={`h-10 px-4 rounded-xl font-black text-[12.5px] inline-flex items-center gap-2 border transition-all ${
                      isTurboFpsOn
                        ? 'bg-gradient-to-r from-sky-400 to-blue-500 text-[#03101f] border-sky-200 shadow-[0_0_30px_-4px_rgba(56,189,248,0.95)]'
                        : 'bg-[#0a1428] hover:bg-[#102242] text-sky-200 border-sky-400/40 hover:border-sky-300'
                    }`}
                  >
                    <Zap className={`w-4 h-4 ${isTurboFpsOn ? 'fill-current' : ''}`} />
                    {applyingPreset === 'turbo-fps'
                      ? 'Uygulanıyor...'
                      : isTurboFpsOn
                        ? 'Ultra FPS Boost AÇIK'
                        : 'Tek Tık FPS Boost'}
                  </button>
                </div>

                <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-4 gap-3.5">
                  {FPS_PRESETS.map((p) => {
                    const active = detectedFpsPreset === p.id;
                    const busy = applyingPreset === p.id;
                    return (
                      <button
                        key={p.id}
                        type="button"
                        disabled={applyingPreset !== null}
                        onClick={() => handlePreset(p.id, p.title)}
                        className={`group relative text-left overflow-hidden rounded-2xl border transition-all duration-200 bg-[#081020] ${
                          active
                            ? 'border-sky-400 ring-2 ring-sky-400/50 shadow-[0_0_34px_-6px_rgba(56,189,248,0.85)] -translate-y-0.5'
                            : 'border-white/[0.08] hover:border-sky-400/45 hover:-translate-y-0.5'
                        }`}
                      >
                        <div
                          className={`relative h-[104px] w-full overflow-hidden flex items-center justify-center ${
                            active
                              ? 'bg-gradient-to-br from-[#0c274d] via-[#091b38] to-[#061124]'
                              : 'bg-gradient-to-br from-[#0d172b] via-[#091121] to-[#060c18]'
                          }`}
                        >
                          <div
                            className="pointer-events-none absolute inset-0 opacity-20"
                            style={{
                              backgroundImage:
                                'linear-gradient(rgba(148,163,184,0.14) 1px, transparent 1px), linear-gradient(90deg, rgba(148,163,184,0.14) 1px, transparent 1px)',
                              backgroundSize: '18px 18px'
                            }}
                          />
                          <FpsPresetArtwork presetId={p.id} active={active} />
                          <div className="absolute top-2.5 left-2.5 px-2 py-0.5 rounded-md bg-black/55 border border-white/15 text-[9.5px] font-black tracking-wider text-sky-200">
                            {p.badge}
                          </div>
                          {active && (
                            <div className="absolute top-2.5 right-2.5 px-2.5 py-0.5 rounded-full bg-sky-400 text-[#03101f] text-[10px] font-black inline-flex items-center gap-1 shadow-[0_0_16px_rgba(56,189,248,0.85)]">
                              <Check className="w-3 h-3 stroke-[3]" />
                              AKTİF
                            </div>
                          )}
                          {/* Live 5-bar FPS gauge bottom-right */}
                          <div className="absolute bottom-2.5 right-3 flex items-end gap-1">
                            {[0, 1, 2, 3, 4].map((bi) => (
                              <span
                                key={bi}
                                className={`w-1 rounded-sm transition-colors ${
                                  bi < p.bars
                                    ? active
                                      ? 'bg-sky-300 shadow-[0_0_8px_rgba(56,189,248,0.9)]'
                                      : 'bg-sky-400/65'
                                    : 'bg-white/10'
                                }`}
                                style={{ height: `${6 + bi * 3}px` }}
                              />
                            ))}
                          </div>
                          {busy && (
                            <div className="absolute inset-0 bg-black/55 backdrop-blur-xs flex items-center justify-center gap-2 text-[12px] font-bold text-white">
                              <Loader2 className="w-4 h-4 animate-spin text-sky-300" />
                              Uygulanıyor...
                            </div>
                          )}
                        </div>
                        <div className={`px-3.5 py-3 space-y-1 ${active ? 'bg-gradient-to-b from-[#0b2040] to-[#081428]' : ''}`}>
                          <div className="flex items-center justify-between gap-2">
                            <span className="text-[13.5px] font-black text-white truncate">{p.title}</span>
                          </div>
                          <div className={`text-[10.5px] font-bold ${active ? 'text-sky-300' : 'text-sky-400/80'}`}>
                            {p.specs}
                          </div>
                          <p className="text-[11px] text-slate-400 leading-snug line-clamp-2">{p.desc}</p>
                        </div>
                        {active && (
                          <div className="h-[3px] w-full bg-gradient-to-r from-sky-300 via-sky-400 to-blue-500" />
                        )}
                      </button>
                    );
                  })}
                </div>
              </div>

              {/* Sliders */}
              <div className="grid grid-cols-1 md:grid-cols-2 gap-4">
                <div className="p-4 rounded-2xl bg-[#0a1120] border border-white/[0.08] space-y-2.5">
                  <div className="flex items-center justify-between">
                    <span className="text-[13px] font-bold text-white">Görüş Mesafesi (Render Distance)</span>
                    <span className="text-[13px] font-black text-sky-300 tabular-nums">{tweaks?.renderDistance ?? 12} Chunk</span>
                  </div>
                  <input
                    type="range"
                    min={4}
                    max={24}
                    value={tweaks?.renderDistance ?? 12}
                    onChange={(e) => handleUpdateTweaks({ renderDistance: Number(e.target.value) })}
                    className="w-full accent-sky-400"
                  />
                  <div className="flex justify-between text-[10.5px] text-slate-500">
                    <span>4 (Maks FPS)</span>
                    <span>12 (Önerilen)</span>
                    <span>24 (Uzak)</span>
                  </div>
                </div>

                <div className="p-4 rounded-2xl bg-[#0a1120] border border-white/[0.08] space-y-2.5">
                  <div className="flex items-center justify-between">
                    <span className="text-[13px] font-bold text-white">Görüş Açısı (FOV)</span>
                    <span className="text-[13px] font-black text-sky-300 tabular-nums">{tweaks?.fovDeg ?? 90}°</span>
                  </div>
                  <input
                    type="range"
                    min={60}
                    max={110}
                    value={tweaks?.fovDeg ?? 90}
                    onChange={(e) => handleUpdateTweaks({ fovDeg: Number(e.target.value) })}
                    className="w-full accent-sky-400"
                  />
                  <div className="flex justify-between text-[10.5px] text-slate-500">
                    <span>60°</span>
                    <span>90° (PvP)</span>
                    <span>110° (Quake Pro)</span>
                  </div>
                </div>
              </div>

              {/* Client Time & Weather */}
              <div className="grid grid-cols-1 lg:grid-cols-2 gap-4">
                <div className="p-4 rounded-2xl bg-[#0a1120] border border-white/[0.08] space-y-3">
                  <div className="flex items-center gap-2 text-[13px] font-bold text-white">
                    <Sun className="w-4 h-4 text-amber-300" />
                    İstemci Saati (Anlık)
                  </div>
                  <div className="grid grid-cols-3 sm:grid-cols-6 gap-1.5">
                    {TIME_CHIPS.map((tc) => {
                      const active = hud.clientTime === tc.id;
                      return (
                        <button
                          key={tc.id}
                          type="button"
                          onClick={() => {
                            saveHud({ clientTime: tc.id });
                            handleUpdateTweaks(
                              tc.id === 'server' ? { timeEnabled: false } : { timeEnabled: true, clientTime: tc.ticks }
                            );
                          }}
                          className={`h-8 rounded-lg text-[11.5px] font-bold border transition-colors ${
                            active
                              ? 'bg-accent text-[#04101f] border-accent'
                              : 'bg-white/[0.03] hover:bg-white/[0.07] border-white/[0.08] text-slate-300'
                          }`}
                        >
                          {tc.label}
                        </button>
                      );
                    })}
                  </div>
                </div>

                <div className="p-4 rounded-2xl bg-[#0a1120] border border-white/[0.08] space-y-3">
                  <div className="flex items-center gap-2 text-[13px] font-bold text-white">
                    <Snowflake className="w-4 h-4 text-sky-300" />
                    Hava Durumu (Anlık)
                  </div>
                  <div className="grid grid-cols-4 gap-1.5">
                    {WEATHER_CHIPS.map((wc) => {
                      const active = hud.clientWeather === wc.id;
                      return (
                        <button
                          key={wc.id}
                          type="button"
                          onClick={() => {
                            saveHud({ clientWeather: wc.id });
                            handleUpdateTweaks(
                              wc.id === 'server'
                                ? { weatherEnabled: false }
                                : { weatherEnabled: true, clientWeather: wc.tw }
                            );
                          }}
                          className={`h-8 rounded-lg text-[11.5px] font-bold border transition-colors ${
                            active
                              ? 'bg-accent text-[#04101f] border-accent'
                              : 'bg-white/[0.03] hover:bg-white/[0.07] border-white/[0.08] text-slate-300'
                          }`}
                        >
                          {wc.label}
                        </button>
                      );
                    })}
                  </div>
                </div>
              </div>

              {/* Extra switches */}
              <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-4 gap-3">
                <ToggleCard
                  label="V-Sync"
                  desc="Sınırsız FPS için kapalı tut"
                  checked={Boolean(tweaks?.enableVsync)}
                  onClick={() => handleUpdateTweaks({ enableVsync: !tweaks?.enableVsync })}
                />
                <ToggleCard
                  label="Varlık Gölgeleri"
                  desc="Kapalıyken PvP'de ekstra FPS"
                  checked={Boolean(tweaks?.entityShadows)}
                  onClick={() => handleUpdateTweaks({ entityShadows: !tweaks?.entityShadows })}
                />
                <ToggleCard
                  label="F5 Kendi Adın"
                  desc="Üçüncü şahısta kendi etiketini gör"
                  checked={settings.socialSelfNametag !== false}
                  onClick={() => onUpdateSettings({ socialSelfNametag: settings.socialSelfNametag === false })}
                />
                <ToggleCard
                  label="TAB M Rozeti"
                  desc="Moonweel oyuncularında M işareti"
                  checked={settings.socialTabBadge !== false}
                  onClick={() => onUpdateSettings({ socialTabBadge: settings.socialTabBadge === false })}
                />
              </div>
            </>
          )}

          {/* ===================== TAB 4: SPOTIFY & 3D ŞARKI SÖZLERİ ===================== */}
          {tab === 'spotify' && (
            <>
              {/* Live Now Playing Bar */}
              <div className="rounded-2xl bg-gradient-to-r from-[#0a1529] via-[#0b1324] to-[#0a1924] border border-emerald-400/20 p-5 flex flex-wrap items-center justify-between gap-4">
                <div className="flex items-center gap-4 min-w-0">
                  <div className="w-16 h-16 rounded-xl bg-[#060b14] border border-white/10 overflow-hidden shrink-0 flex items-center justify-center">
                    {media?.thumbnailDataUrl ? (
                      <img src={media.thumbnailDataUrl} alt="" className="w-full h-full object-cover" />
                    ) : (
                      <Music className="w-7 h-7 text-emerald-400/80" />
                    )}
                  </div>
                  <div className="min-w-0">
                    <div className="inline-flex items-center gap-1.5 text-[10.5px] font-extrabold uppercase tracking-wider text-emerald-300">
                      <span className={`w-1.5 h-1.5 rounded-full ${media?.hasSession ? 'bg-emerald-400 animate-pulse' : 'bg-slate-500'}`} />
                      {media?.hasSession ? (media.sourceName || 'Spotify Bağlı') : 'Müzik Bekleniyor'}
                    </div>
                    <div className="text-[16px] font-black text-white truncate mt-0.5">
                      {media?.title || 'Spotify veya müzik oynatıcısı aç'}
                    </div>
                    <div className="text-[12px] text-slate-400 truncate">
                      {media?.artist || 'Şarkı başladığında albüm kapağı ve 3D sözler oyunda otomatik görünür.'}
                    </div>
                  </div>
                </div>

                <div className="flex items-center gap-2">
                  <button
                    type="button"
                    onClick={() => window.moonweel.mediaCommand?.('prev')}
                    className="w-10 h-10 rounded-xl bg-white/[0.05] hover:bg-white/[0.1] border border-white/10 text-white flex items-center justify-center"
                    title="Önceki Parça"
                  >
                    <SkipBack className="w-4 h-4" />
                  </button>
                  <button
                    type="button"
                    onClick={() => window.moonweel.mediaCommand?.('playPause')}
                    className="w-11 h-11 rounded-xl bg-emerald-400 hover:bg-emerald-300 text-[#04140d] flex items-center justify-center shadow-lg shadow-emerald-950/50"
                    title="Oynat / Duraklat"
                  >
                    {media?.isPlaying ? <Pause className="w-5 h-5 fill-current" /> : <Play className="w-5 h-5 fill-current ml-0.5" />}
                  </button>
                  <button
                    type="button"
                    onClick={() => window.moonweel.mediaCommand?.('next')}
                    className="w-10 h-10 rounded-xl bg-white/[0.05] hover:bg-white/[0.1] border border-white/10 text-white flex items-center justify-center"
                    title="Sonraki Parça"
                  >
                    <SkipForward className="w-4 h-4" />
                  </button>
                  <button
                    type="button"
                    onClick={() => window.moonweel.openSpotify?.(false)}
                    className="h-10 px-3.5 rounded-xl bg-emerald-500/14 hover:bg-emerald-500/24 border border-emerald-400/30 text-emerald-200 text-[12px] font-bold inline-flex items-center gap-1.5 ml-1"
                  >
                    <ExternalLink className="w-3.5 h-3.5" />
                    Spotify Aç
                  </button>
                </div>
              </div>

              {/* HUD & 3D Lyrics Controls */}
              <div className="grid grid-cols-1 lg:grid-cols-2 gap-4">
                <div className="p-5 rounded-2xl bg-[#0a1120] border border-white/[0.08] space-y-4">
                  <ToggleCard
                    label="Oyun İçi Müzik HUD"
                    desc="F11 tam ekranda albüm kapağı ve canlı parça çubuğu"
                    checked={settings.musicHudEnabled !== false}
                    onClick={() => onUpdateSettings({ musicHudEnabled: settings.musicHudEnabled === false })}
                  />
                  <div className="space-y-2">
                    <div className="text-[12px] font-bold text-slate-300">Müzik HUD Köşesi</div>
                    <div className="grid grid-cols-4 gap-1.5">
                      {CORNERS.map((c) => {
                        const active = (settings.musicHudCorner || 'top-right') === c.id;
                        return (
                          <button
                            key={c.id}
                            type="button"
                            onClick={() => onUpdateSettings({ musicHudCorner: c.id })}
                            className={`h-8 rounded-lg text-[11.5px] font-bold border transition-colors ${
                              active
                                ? 'bg-accent text-[#04101f] border-accent'
                                : 'bg-white/[0.03] hover:bg-white/[0.07] border-white/[0.08] text-slate-300'
                            }`}
                          >
                            {c.label}
                          </button>
                        );
                      })}
                    </div>
                  </div>
                </div>

                <div className="p-5 rounded-2xl bg-[#0a1120] border border-white/[0.08] space-y-4">
                  <ToggleCard
                    label="Karaoke Şarkı Sözleri (Zıplayan Top)"
                    desc="Seçtiğin gökyüzünün renginde kelimelerin üstünde zıplayan top"
                    checked={settings.musicLyricsEnabled !== false}
                    onClick={() => onUpdateSettings({ musicLyricsEnabled: settings.musicLyricsEnabled === false })}
                  />

                  <div className="grid grid-cols-2 gap-3">
                    <div className="space-y-1.5">
                      <div className="text-[11.5px] font-bold text-slate-400">Görünüm Modu</div>
                      <div className="grid grid-cols-2 gap-1.5">
                        {(['3d', '2d'] as const).map((mode) => (
                          <button
                            key={mode}
                            type="button"
                            onClick={() => onUpdateSettings({ musicLyricsMode: mode })}
                            className={`h-8 rounded-lg text-[11.5px] font-bold border ${
                              (settings.musicLyricsMode || '3d') === mode
                                ? 'bg-accent text-[#04101f] border-accent'
                                : 'bg-white/[0.03] border-white/[0.08] text-slate-300'
                            }`}
                          >
                            {mode === '3d' ? '3D Dünya' : '2D Ekran'}
                          </button>
                        ))}
                      </div>
                    </div>

                    <div className="space-y-1.5">
                      <div className="text-[11.5px] font-bold text-slate-400">3D Konum</div>
                      <div className="grid grid-cols-3 gap-1">
                        {LYRIC_POSITIONS.map((lp) => (
                          <button
                            key={lp.id}
                            type="button"
                            onClick={() => onUpdateSettings({ musicLyricsPosition: lp.id })}
                            className={`h-8 rounded-lg text-[11px] font-bold border ${
                              (settings.musicLyricsPosition || 'side') === lp.id
                                ? 'bg-accent text-[#04101f] border-accent'
                                : 'bg-white/[0.03] border-white/[0.08] text-slate-300'
                            }`}
                          >
                            {lp.label}
                          </button>
                        ))}
                      </div>
                    </div>
                  </div>

                  {/* Live Rhythm Offset */}
                  <div className="flex items-center justify-between gap-2 pt-1 border-t border-white/[0.06]">
                    <div className="text-[12px] font-bold text-slate-300 inline-flex items-center gap-1.5">
                      <Sparkles className="w-3.5 h-3.5 text-sky-300" />
                      Ritim Senkronu
                    </div>
                    <div className="inline-flex items-center gap-1.5">
                      <button
                        type="button"
                        onClick={() => onUpdateSettings({ musicLyricsOffsetMs: Math.max(-3000, lyricsOffsetMs - 100) })}
                        className="h-7 px-2.5 rounded-lg bg-white/[0.05] hover:bg-white/[0.1] border border-white/10 text-[11.5px] font-bold text-white"
                      >
                        −100 ms
                      </button>
                      <button
                        type="button"
                        onClick={() => onUpdateSettings({ musicLyricsOffsetMs: 0 })}
                        className="h-7 min-w-[66px] px-2 rounded-lg bg-sky-500/14 border border-sky-400/30 text-[11.5px] font-black text-sky-200 tabular-nums"
                      >
                        {lyricsOffsetMs > 0 ? `+${lyricsOffsetMs}` : lyricsOffsetMs} ms
                      </button>
                      <button
                        type="button"
                        onClick={() => onUpdateSettings({ musicLyricsOffsetMs: Math.min(3000, lyricsOffsetMs + 100) })}
                        className="h-7 px-2.5 rounded-lg bg-white/[0.05] hover:bg-white/[0.1] border border-white/10 text-[11.5px] font-bold text-white"
                      >
                        +100 ms
                      </button>
                    </div>
                  </div>
                </div>
              </div>
            </>
          )}
        </div>
      </div>
    </div>
  );
};

const FpsPresetArtwork: React.FC<{
  presetId: 'turbo-fps' | 'ultra-fps' | 'balanced' | 'sky-visual';
  active: boolean;
}> = ({ presetId, active }) => {
  const stroke = active ? '#38bdf8' : '#7dd3fc';
  const dim = active ? 'rgba(56,189,248,0.28)' : 'rgba(148,163,184,0.18)';
  if (presetId === 'turbo-fps') {
    return (
      <svg viewBox="0 0 120 72" className="w-[104px] h-[64px] drop-shadow-[0_0_16px_rgba(56,189,248,0.45)]">
        <path d="M22 56 A38 38 0 1 1 98 56" fill="none" stroke={dim} strokeWidth="6" strokeLinecap="round" />
        <path d="M22 56 A38 38 0 1 1 95 45" fill="none" stroke={stroke} strokeWidth="6" strokeLinecap="round" />
        <polygon points="62,22 49,44 59,44 55,60 72,37 61,37" fill={active ? '#e0f2fe' : '#38bdf8'} />
      </svg>
    );
  }
  if (presetId === 'ultra-fps') {
    return (
      <svg viewBox="0 0 120 72" className="w-[104px] h-[64px] drop-shadow-[0_0_14px_rgba(56,189,248,0.35)]">
        <circle cx="60" cy="36" r="22" fill="none" stroke={dim} strokeWidth="2.5" />
        <circle cx="60" cy="36" r="12" fill="none" stroke={stroke} strokeWidth="2.5" />
        <line x1="60" y1="8" x2="60" y2="22" stroke={stroke} strokeWidth="2.5" strokeLinecap="round" />
        <line x1="60" y1="50" x2="60" y2="64" stroke={stroke} strokeWidth="2.5" strokeLinecap="round" />
        <line x1="32" y1="36" x2="46" y2="36" stroke={stroke} strokeWidth="2.5" strokeLinecap="round" />
        <line x1="74" y1="36" x2="88" y2="36" stroke={stroke} strokeWidth="2.5" strokeLinecap="round" />
        <circle cx="60" cy="36" r="3.2" fill="#ffffff" />
      </svg>
    );
  }
  if (presetId === 'balanced') {
    return (
      <svg viewBox="0 0 120 72" className="w-[104px] h-[64px] drop-shadow-[0_0_12px_rgba(56,189,248,0.3)]">
        <path d="M18 50 Q38 22 60 38 T102 28" fill="none" stroke={stroke} strokeWidth="3.2" strokeLinecap="round" />
        <path d="M18 58 Q42 36 64 48 T102 42" fill="none" stroke={dim} strokeWidth="2.5" strokeLinecap="round" />
        <circle cx="60" cy="38" r="4.5" fill={active ? '#e0f2fe' : '#38bdf8'} />
        <circle cx="88" cy="33" r="3" fill={stroke} />
      </svg>
    );
  }
  return (
    <svg viewBox="0 0 120 72" className="w-[104px] h-[64px] drop-shadow-[0_0_14px_rgba(56,189,248,0.35)]">
      <ellipse cx="60" cy="38" rx="34" ry="11" fill="none" stroke={dim} strokeWidth="2.5" transform="rotate(-14 60 38)" />
      <circle cx="60" cy="36" r="14" fill="none" stroke={stroke} strokeWidth="3" />
      <circle cx="88" cy="20" r="2.6" fill="#e0f2fe" />
      <circle cx="32" cy="24" r="2" fill={stroke} />
      <circle cx="94" cy="48" r="1.8" fill={stroke} />
    </svg>
  );
};

const ToggleCard: React.FC<{ label: string; desc: string; checked: boolean; onClick: () => void }> = ({
  label,
  desc,
  checked,
  onClick
}) => (
  <button
    type="button"
    onClick={onClick}
    className={`p-3.5 rounded-xl border text-left flex items-center justify-between gap-3 transition-all ${
      checked
        ? 'bg-[#0c1a30] border-sky-400/38 hover:border-sky-400/65'
        : 'bg-[#090f1d] border-white/[0.07] hover:border-white/[0.18]'
    }`}
  >
    <div className="min-w-0">
      <div className={`text-[13px] font-bold truncate ${checked ? 'text-white' : 'text-slate-300'}`}>{label}</div>
      <div className="text-[11px] text-slate-400 truncate mt-0.5">{desc}</div>
    </div>
    <div
      className={`w-10 h-5 rounded-full p-0.5 shrink-0 transition-colors ${
        checked ? 'bg-accent' : 'bg-slate-800'
      }`}
    >
      <div
        className={`w-4 h-4 rounded-full bg-white shadow transition-transform ${
          checked ? 'translate-x-5' : 'translate-x-0'
        }`}
      />
    </div>
  </button>
);
