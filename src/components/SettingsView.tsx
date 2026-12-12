import React, { useEffect, useState } from 'react';
import {
  Paintbrush,
  Zap,
  SlidersHorizontal,
  Languages,
  User,
  Coffee,
  Monitor,
  RefreshCw,
  FolderOpen,
  Copy,
  Download,
  Search,
  ExternalLink,
  CheckCircle2,
  AlertTriangle,
  Loader2,
  Moon,
  Sun,
  Sparkles,
  Laptop,
  ShieldCheck,
  Gauge,
  Trash2
} from 'lucide-react';
import {
  AccentId,
  AppLanguage,
  FpsPreset,
  LauncherSettings,
  Profile,
  ThemeId,
  UpdateState,
  formatBytes
} from '../types';

export type SettingsSection = 'appearance' | 'performance' | 'behavior' | 'language' | 'account' | 'java' | 'window' | 'updates';

interface SettingsViewProps {
  initialSection?: SettingsSection;
  settings: LauncherSettings;
  activeProfile: Profile;
  activeUsername: string;
  savedUsernames: string[];
  appVersion: string;
  osVersion: string;
  dataRoot: string;
  hwidShort: string;
  updateState: UpdateState | null;
  installingUpdate?: boolean;
  installingPack: boolean;
  onUpdateSettings: (partial: Partial<LauncherSettings>) => void;
  onSetAccount: (username: string) => Promise<boolean>;
  onRemoveAccount: (username: string) => void;
  onOptimizeRam: () => void;
  onApplyFpsOptions: () => void;
  onInstallRecommended: (mode: 'full' | 'lite') => void;
  onCheckUpdates: () => void;
  onDownloadUpdate: () => void;
  onInstallUpdate: () => void;
  onCopyText: (text: string, label?: string) => void;
  onNotify: (kind: 'success' | 'error' | 'info', text: string) => void;
}

const RES_PRESETS = [
  { label: '1280 × 720 (HD)', w: 1280, h: 720 },
  { label: '1600 × 900', w: 1600, h: 900 },
  { label: '1920 × 1080 (Full HD)', w: 1920, h: 1080 },
  { label: '2560 × 1440 (2K)', w: 2560, h: 1440 }
];

const ACCENT_OPTIONS: { id: AccentId; label: string; color: string; deep: string }[] = [
  { id: 'sky', label: 'Buz Mavisi', color: '#38bdf8', deep: '#2563eb' },
  { id: 'indigo', label: 'Kraliyet', color: '#818cf8', deep: '#4f46e5' },
  { id: 'amethyst', label: 'Ametist', color: '#c084fc', deep: '#9333ea' },
  { id: 'emerald', label: 'Zümrüt', color: '#1bd96a', deep: '#059669' },
  { id: 'gold', label: 'Altın', color: '#fbbf24', deep: '#d97706' }
];

const Switch: React.FC<{ checked: boolean; onChange: (v: boolean) => void }> = ({ checked, onChange }) => (
  <button
    type="button"
    onClick={() => onChange(!checked)}
    className={`relative w-11 h-6 rounded-full transition-all shrink-0 ${
      checked ? 'mw-toggle-on' : 'bg-borderSubtle'
    }`}
  >
    <span
      className={`absolute top-[3px] left-[3px] w-[18px] h-[18px] rounded-full transition-transform ${
        checked ? 'translate-x-[20px] bg-white shadow-sm' : 'translate-x-0 bg-slate-300'
      }`}
    />
  </button>
);

export const SettingsView: React.FC<SettingsViewProps> = ({
  initialSection,
  settings,
  activeProfile,
  activeUsername,
  savedUsernames,
  appVersion,
  osVersion,
  dataRoot,
  hwidShort,
  updateState,
  installingUpdate = false,
  installingPack,
  onUpdateSettings,
  onSetAccount,
  onRemoveAccount,
  onOptimizeRam,
  onApplyFpsOptions,
  onInstallRecommended,
  onCheckUpdates,
  onDownloadUpdate,
  onInstallUpdate,
  onCopyText,
  onNotify
}) => {
  const [section, setSection] = useState<SettingsSection>(initialSection || 'appearance');
  const [sysInfo, setSysInfo] = useState<any>(null);
  const [installingJava, setInstallingJava] = useState(false);
  const [nickInput, setNickInput] = useState(activeUsername);
  const [msCidInput, setMsCidInput] = useState(settings.msClientId || '');
  const [dcIdInput, setDcIdInput] = useState(settings.discordClientId || '');
  const [dcStatus, setDcStatus] = useState<any>(null);
  const en = settings.language === 'en';

  useEffect(() => {
    if (initialSection) setSection(initialSection);
  }, [initialSection]);

  useEffect(() => {
    setMsCidInput(settings.msClientId || '');
  }, [settings.msClientId]);

  useEffect(() => {
    setDcIdInput(settings.discordClientId || '');
  }, [settings.discordClientId]);

  useEffect(() => {
    if (section === 'behavior') {
      window.moonweel.getDiscordStatus?.().then((s: any) => setDcStatus(s)).catch(() => {});
    }
  }, [section, settings.discordRpc, settings.discordClientId]);

  const loadInfo = () => {
    window.moonweel.getSystemInfo().then((info: any) => setSysInfo(info));
  };

  useEffect(() => {
    loadInfo();
  }, [settings.javaPath]);

  useEffect(() => {
    setNickInput(activeUsername);
  }, [activeUsername]);

  const totalRamMb = sysInfo?.totalRamMb || 16384;
  const maxSliderMb = Math.max(4096, Math.min(24576, Math.floor((totalRamMb * 0.8) / 512) * 512));

  const groups: { title: string; items: { id: SettingsSection; label: string; icon: React.ReactNode; badge?: string }[] }[] = [
    {
      title: en ? 'DISPLAY' : 'GÖRÜNÜM',
      items: [
        { id: 'appearance', label: en ? 'Appearance' : 'Görünüm', icon: <Paintbrush className="w-4 h-4" /> },
        { id: 'behavior', label: en ? 'Behavior' : 'Davranış', icon: <SlidersHorizontal className="w-4 h-4" /> },
        { id: 'language', label: en ? 'Language' : 'Dil', icon: <Languages className="w-4 h-4" /> }
      ]
    },
    {
      title: en ? 'PERFORMANCE' : 'PERFORMANS',
      items: [
        { id: 'performance', label: en ? 'FPS Booster' : 'FPS Güçlendirici', icon: <Zap className="w-4 h-4" />, badge: 'ULTRA' }
      ]
    },
    {
      title: en ? 'ACCOUNT' : 'HESAP',
      items: [
        { id: 'account', label: en ? 'Profile & Device' : 'Profil ve Cihaz', icon: <User className="w-4 h-4" /> }
      ]
    },
    {
      title: en ? 'INSTANCE DEFAULTS' : 'OYUN VARSAYILANLARI',
      items: [
        { id: 'java', label: en ? 'Java and Memory' : 'Java ve Bellek', icon: <Coffee className="w-4 h-4" /> },
        { id: 'window', label: en ? 'Window' : 'Pencere', icon: <Monitor className="w-4 h-4" /> }
      ]
    },
    {
      title: en ? 'SYSTEM' : 'SİSTEM',
      items: [
        {
          id: 'updates',
          label: en ? 'Updates' : 'Güncellemeler',
          icon: <RefreshCw className="w-4 h-4" />,
          badge: updateState?.phase === 'ready' || updateState?.phase === 'available' ? 'YENİ' : undefined
        }
      ]
    }
  ];

  const themeCards: {
    id: ThemeId;
    label: string;
    icon: React.ReactNode;
    bg: string;
    card: string;
    box: string;
    line1: string;
    line2: string;
  }[] = [
    {
      id: 'sapphire',
      label: en ? 'Sapphire' : 'Safir Mavi',
      icon: <Sparkles className="w-3.5 h-3.5 text-sky-400" />,
      bg: '#0c1322',
      card: '#13203a',
      box: '#1d325a',
      line1: '#e0f2fe',
      line2: '#38bdf8'
    },
    {
      id: 'dark',
      label: en ? 'Dark' : 'Koyu',
      icon: <Moon className="w-3.5 h-3.5 text-slate-300" />,
      bg: '#16181d',
      card: '#23262e',
      box: '#323743',
      line1: '#e5e7eb',
      line2: '#9ca3af'
    },
    {
      id: 'oled',
      label: 'OLED',
      icon: <Moon className="w-3.5 h-3.5 text-indigo-300" />,
      bg: '#000000',
      card: '#0d0f14',
      box: '#1a1e29',
      line1: '#f8fafc',
      line2: '#64748b'
    },
    {
      id: 'light',
      label: en ? 'Light' : 'Açık',
      icon: <Sun className="w-3.5 h-3.5 text-amber-500" />,
      bg: '#eef2f7',
      card: '#ffffff',
      box: '#dbe4f0',
      line1: '#1e293b',
      line2: '#64748b'
    },
    {
      id: 'system',
      label: en ? 'Sync with system' : 'Sisteme uy',
      icon: <Laptop className="w-3.5 h-3.5 text-sky-400" />,
      bg: 'linear-gradient(135deg, #0c1322 50%, #eef2f7 50%)',
      card: '#ffffff',
      box: '#cbd5e1',
      line1: '#0f172a',
      line2: '#38bdf8'
    }
  ];

  const fpsPresets: { id: FpsPreset; title: string; badge: string; desc: string }[] = [
    {
      id: 'ultra',
      title: 'Ultra FPS (G1GC Pro)',
      badge: en ? 'Recommended' : 'Önerilen',
      desc: 'Hızlı açılış (-Xms1G) ve 20ms altı G1GC düşük gecikme ayarıyla maksimum FPS ve akıcı PvP performansı sunar.'
    },
    {
      id: 'zgc',
      title: 'Düşük Takılma (Java 21 ZGC)',
      badge: '6 GB+ RAM',
      desc: 'Java 21 Generational ZGC çöp toplayıcı ile Crystal PvP sırasında anlık drop ve takılmaları minimuma indirir.'
    },
    {
      id: 'balanced',
      title: 'Dengeli (Düşük RAM)',
      badge: '4–8 GB PC',
      desc: 'RAM kullanımını daha tutumlu tutar; arka planda tarayıcı veya Discord açık düşük bellekli sistemler için idealdir.'
    },
    {
      id: 'custom',
      title: 'Özel JVM Argümanları',
      badge: 'İleri',
      desc: 'Java ve Bellek sekmesindeki kendi özel başlatma bayraklarını aynen kullanır.'
    }
  ];

  const handleDetectJava = async () => {
    const r = await window.moonweel.detectJava();
    if (r?.ok && r.java) {
      onNotify('success', `Java ${r.java.versionText} algılandı.`);
      loadInfo();
    } else {
      onNotify('info', 'Sistemde Java 21+ bulunamadı. "Temurin Java 21 Kur" butonunu kullanabilirsiniz.');
    }
  };

  const handleBrowseJava = async () => {
    const r = await window.moonweel.browseJava();
    if (r?.ok && r.java) {
      onNotify('success', `Java ${r.java.versionText} seçildi.`);
      loadInfo();
    } else if (r?.error) {
      onNotify('error', r.error);
    }
  };

  const handleInstallJava = async () => {
    setInstallingJava(true);
    const r = await window.moonweel.installJava();
    setInstallingJava(false);
    if (r?.ok && r.java) {
      onNotify('success', `Eclipse Temurin Java ${r.java.versionText} kuruldu.`);
      loadInfo();
    } else {
      onNotify('error', r?.error || 'Java 21 indirilemedi.');
    }
  };

  return (
    <div className="h-full flex overflow-hidden">
      {/* Left Categorized Navigation (Modrinth Settings inspired) */}
      <aside className="w-[218px] shrink-0 border-r border-borderSubtle bg-panel/70 flex flex-col justify-between p-3.5 overflow-y-auto">
        <div className="space-y-4">
          <div className="px-2 pt-0.5 text-[16px] font-extrabold text-white tracking-tight">
            {en ? 'Settings' : 'Ayarlar'}
          </div>
          {groups.map((g) => (
            <div key={g.title} className="space-y-1">
              <div className="px-2 text-[10px] font-bold uppercase tracking-wider text-slate-500">
                {g.title}
              </div>
              {g.items.map((it) => {
                const active = section === it.id;
                return (
                  <button
                    key={it.id}
                    onClick={() => setSection(it.id)}
                    className={`w-full h-9 px-2.5 rounded-lg text-[12.5px] font-semibold flex items-center justify-between transition-colors ${
                      active
                        ? 'bg-accent/20 text-accent border border-accent/35'
                        : 'text-slate-300 border border-transparent hover:bg-surfaceHover hover:text-white'
                    }`}
                  >
                    <span className="flex items-center gap-2.5 truncate">
                      {it.icon}
                      <span className="truncate">{it.label}</span>
                    </span>
                    {it.badge && (
                      <span className="text-[9.5px] font-extrabold px-1.5 py-0.5 rounded bg-accent/20 text-accent">
                        {it.badge}
                      </span>
                    )}
                  </button>
                );
              })}
            </div>
          ))}
        </div>

        <div className="pt-4 mt-4 border-t border-borderSubtle flex items-center gap-2.5 px-1.5">
          <img src="./logo.png" alt="Moonweel" className="w-6 h-6 object-contain shrink-0" />
          <div className="min-w-0 text-[10.5px] leading-tight text-slate-400">
            <div className="font-semibold text-slate-200 truncate">Moonweel v{appVersion}</div>
            <div className="truncate">{osVersion || 'Windows x64'}</div>
          </div>
        </div>
      </aside>

      {/* Right Content Pane */}
      <div className="flex-1 overflow-y-auto p-6">
        <div className="max-w-[680px] space-y-6">
          {section === 'appearance' && (
            <>
              <div>
                <h2 className="text-[18px] font-extrabold text-white">
                  {en ? 'Color theme' : 'Renk teması'}
                </h2>
                <p className="text-[12.5px] text-slate-400 mt-0.5">
                  {en
                    ? 'Select your preferred color theme across Moonweel Launcher.'
                    : 'Moonweel Launcher genelinde kullanmak istediğin temayı seç.'}
                </p>

                <div className="grid grid-cols-2 sm:grid-cols-3 gap-3 mt-4">
                  {themeCards.map((tc) => {
                    const active = settings.theme === tc.id;
                    return (
                      <button
                        key={tc.id}
                        type="button"
                        onClick={() => onUpdateSettings({ theme: tc.id })}
                        className={`rounded-xl overflow-hidden border text-left transition-all bg-surface ${
                          active
                            ? 'border-accent ring-2 ring-accent/30'
                            : 'border-borderSubtle hover:border-slate-500'
                        }`}
                      >
                        <div
                          className="h-[88px] p-3 flex items-center justify-center"
                          style={{ background: tc.bg }}
                        >
                          <div
                            className="w-full h-full rounded-lg p-2.5 flex items-center gap-2.5 border border-black/15 shadow-sm"
                            style={{ backgroundColor: tc.card }}
                          >
                            <div className="w-8 h-8 rounded-md shrink-0" style={{ backgroundColor: tc.box }} />
                            <div className="flex-1 space-y-1.5">
                              <div className="h-2 rounded-full w-4/5" style={{ backgroundColor: tc.line1 }} />
                              <div className="h-2 rounded-full w-3/5" style={{ backgroundColor: tc.line2 }} />
                            </div>
                          </div>
                        </div>
                        <div className="px-3 py-2 flex items-center gap-2 text-[12.5px] font-semibold text-white">
                          <span
                            className={`w-4 h-4 rounded-full border-2 flex items-center justify-center shrink-0 ${
                              active ? 'border-accent' : 'border-slate-500'
                            }`}
                          >
                            {active && <span className="w-2 h-2 rounded-full bg-accent" />}
                          </span>
                          <span className="truncate">{tc.label}</span>
                          <span className="ml-auto shrink-0">{tc.icon}</span>
                        </div>
                      </button>
                    );
                  })}
                </div>
              </div>

              <div className="pt-5 border-t border-borderSubtle">
                <h3 className="text-[14.5px] font-bold text-white">
                  {en ? 'Accent color' : 'Vurgu rengi'}
                </h3>
                <p className="text-[12px] text-slate-400 mt-0.5">
                  {en ? 'Customize primary buttons, tabs, and toggle switches.' : 'Butonlar, sekmeler ve mod anahtarlarının ana rengini belirle.'}
                </p>
                <div className="flex flex-wrap gap-2.5 mt-3">
                  {ACCENT_OPTIONS.map((ac) => {
                    const active = settings.accent === ac.id;
                    return (
                      <button
                        key={ac.id}
                        type="button"
                        onClick={() => onUpdateSettings({ accent: ac.id })}
                        className={`h-9 px-3 rounded-xl border flex items-center gap-2 text-[12px] font-semibold transition-all ${
                          active
                            ? 'bg-surfaceActive border-accent text-white'
                            : 'bg-surface border-borderSubtle text-slate-300 hover:bg-surfaceHover'
                        }`}
                      >
                        <span
                          className="w-4 h-4 rounded-full shrink-0"
                          style={{ background: `linear-gradient(135deg, ${ac.color}, ${ac.deep})` }}
                        />
                        {ac.label}
                      </button>
                    );
                  })}
                </div>
              </div>

              <div className="pt-5 border-t border-borderSubtle flex items-center justify-between gap-4">
                <div>
                  <div className="text-[14px] font-bold text-white">
                    {en ? 'Advanced rendering' : 'Gelişmiş görsel efektler'}
                  </div>
                  <p className="text-[12px] text-slate-400 mt-0.5">
                    {en
                      ? 'Enables atmospheric glows and blur effects. Turn off on low-end PCs to save GPU memory.'
                      : 'Arka plan ışıldaması ve bulanıklık efektlerini açar. Eski bilgisayarlarda kapatırsan launcher daha az GPU tüketir.'}
                  </p>
                </div>
                <Switch
                  checked={settings.advancedRendering}
                  onChange={(v) => onUpdateSettings({ advancedRendering: v })}
                />
              </div>
            </>
          )}

          {section === 'performance' && (
            <>
              <div className="flex flex-wrap items-start justify-between gap-3">
                <div>
                  <h2 className="text-[18px] font-extrabold text-white flex items-center gap-2">
                    <Gauge className="w-5 h-5 text-accent" />
                    {en ? 'FPS Booster' : 'FPS Güçlendirici Motor'}
                  </h2>
                  <p className="text-[12.5px] text-slate-400 mt-0.5">
                    Java 21 GC optimizasyonu, yüksek CPU önceliği ve 1.21.11 performans modlarıyla en akıcı kare hızı.
                  </p>
                </div>
                <button
                  onClick={onOptimizeRam}
                  className="h-9 px-4 rounded-xl mw-btn-primary text-[12px] font-bold flex items-center gap-1.5"
                >
                  <Zap className="w-3.5 h-3.5" />
                  Otomatik Optimize Et
                </button>
              </div>

              {/* JVM Profile Cards */}
              <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
                {fpsPresets.map((fp) => {
                  const active = settings.fpsPreset === fp.id;
                  return (
                    <button
                      key={fp.id}
                      type="button"
                      onClick={() => onUpdateSettings({ fpsPreset: fp.id })}
                      className={`text-left rounded-xl p-3.5 border transition-all ${
                        active
                          ? 'bg-accent/15 border-accent ring-1 ring-accent/40'
                          : 'bg-surface border-borderSubtle hover:bg-surfaceHover'
                      }`}
                    >
                      <div className="flex items-center justify-between gap-2 mb-1">
                        <span className="text-[13px] font-bold text-white">{fp.title}</span>
                        <span className="text-[10px] font-bold px-1.5 py-0.5 rounded bg-accent/20 text-accent shrink-0">
                          {fp.badge}
                        </span>
                      </div>
                      <p className="text-[11.5px] text-slate-400 leading-relaxed">{fp.desc}</p>
                    </button>
                  );
                })}
              </div>

              {/* CPU Priority Toggle */}
              <div className="rounded-xl bg-surface border border-borderSubtle p-4 flex items-center justify-between gap-4">
                <div>
                  <div className="text-[13.5px] font-bold text-white">Yüksek işlemci (CPU) önceliği</div>
                  <p className="text-[11.5px] text-slate-400 mt-0.5">
                    Minecraft sürecini Normal Üstü öncelikle çalıştırır; arka plandaki Discord ve tarayıcı kaynaklı FPS düşüşlerini azaltır.
                  </p>
                </div>
                <Switch
                  checked={settings.highPriority}
                  onChange={(v) => onUpdateSettings({ highPriority: v })}
                />
              </div>

              {/* 1-Click FPS Presets for active profile */}
              <div className="rounded-xl bg-surface border border-borderSubtle p-4 space-y-3">
                <div className="text-[13.5px] font-bold text-white">
                  Tek Tıkla Profil Optimizasyonu ({activeProfile.name})
                </div>
                <div className="grid grid-cols-1 sm:grid-cols-3 gap-2.5">
                  <button
                    onClick={() => onInstallRecommended('full')}
                    disabled={installingPack || activeProfile.loader !== 'fabric'}
                    className="h-10 px-3 rounded-xl mw-btn-primary text-[12px] font-bold flex items-center justify-center gap-1.5 disabled:opacity-45"
                  >
                    {installingPack ? <Loader2 className="w-3.5 h-3.5 animate-spin" /> : <Download className="w-3.5 h-3.5" />}
                    Ultra FPS + PvP (23)
                  </button>
                  <button
                    onClick={() => onInstallRecommended('lite')}
                    disabled={installingPack || activeProfile.loader !== 'fabric'}
                    className="h-10 px-3 rounded-xl bg-surfaceHover hover:bg-surfaceActive border border-accent/40 text-accent text-[12px] font-bold flex items-center justify-center gap-1.5 disabled:opacity-45"
                  >
                    <Zap className="w-3.5 h-3.5" />
                    Saf FPS Lite (15)
                  </button>
                  <button
                    onClick={onApplyFpsOptions}
                    className="h-10 px-3 rounded-xl bg-surfaceHover hover:bg-surfaceActive border border-borderSubtle text-white text-[12px] font-semibold flex items-center justify-center gap-1.5"
                  >
                    <SlidersHorizontal className="w-3.5 h-3.5 text-accent" />
                    options.txt FPS Ayarı
                  </button>
                </div>
                <p className="text-[11px] text-slate-400 leading-relaxed">
                  <strong>options.txt FPS Ayarı:</strong> Tuş atamalarına, fare hassasiyetine, FOV ve ses ayarlarına dokunmaz; mevcut dosyanı <span className="font-mono">options.txt.bak</span> olarak yedekleyip yalnızca grafik/görüş/gölge/VSync ayarlarını yüksek FPS için optimize eder.
                </p>
              </div>

              <div className="rounded-xl bg-surface/60 border border-borderSubtle p-3.5 flex items-start gap-2.5 text-[11.5px] text-slate-400">
                <ShieldCheck className="w-4 h-4 text-accent shrink-0 mt-0.5" />
                <span>
                  En yüksek gerçek FPS artışı <strong>Sodium + Lithium + ImmediatelyFast + Entity/More Culling + BadOptimizations + Krypton + ThreadTweak</strong> paketi ve <strong>Oyun açılınca launcher’ı gizle</strong> seçeneğinin birlikte kullanılmasıyla elde edilir.
                </span>
              </div>
            </>
          )}

          {section === 'behavior' && (
            <div className="space-y-4">
              <div>
                <h2 className="text-[18px] font-extrabold text-white">{en ? 'Behavior' : 'Davranış'}</h2>
                <p className="text-[12.5px] text-slate-400 mt-0.5">Launcher açılış ve oyun başlatma alışkanlıkları.</p>
              </div>

              <div className="rounded-xl bg-surface border border-borderSubtle divide-y divide-borderSubtle">
                <div className="p-4 flex items-center justify-between gap-4">
                  <div>
                    <div className="text-[13.5px] font-semibold text-white">Oyun açılınca launcher’ı gizle</div>
                    <div className="text-[11.5px] text-slate-400">Oyun açıkken RAM ve GPU tasarrufu sağlar; kapanınca geri gelir.</div>
                  </div>
                  <Switch checked={settings.closeOnLaunch} onChange={(v) => onUpdateSettings({ closeOnLaunch: v })} />
                </div>
                <div className="p-4 flex items-center justify-between gap-4">
                  <div>
                    <div className="text-[13.5px] font-semibold text-white">Otomatik güncelleme indir</div>
                    <div className="text-[11.5px] text-slate-400">Yeni sürüm çıktığında arka planda indirip üst çubukta hazır butonunu gösterir.</div>
                  </div>
                  <Switch checked={settings.autoUpdate} onChange={(v) => onUpdateSettings({ autoUpdate: v })} />
                </div>
                <div className="p-4 flex items-center justify-between gap-4">
                  <div>
                    <div className="text-[13.5px] font-semibold text-white">Doku & Shader’larda tüm 1.21.x sürümleri göster</div>
                    <div className="text-[11.5px] text-slate-400">Keşfet ekranında 30.000+ PvP ve FPS doku paketine erişim sağlar.</div>
                  </div>
                  <Switch
                    checked={settings.allowCrossMinorPacks}
                    onChange={(v) => onUpdateSettings({ allowCrossMinorPacks: v })}
                  />
                </div>
                <div className="p-4 flex items-center justify-between gap-4">
                  <div>
                    <div className="text-[13.5px] font-semibold text-white">Açılış ekranı</div>
                    <div className="text-[11.5px] text-slate-400">Uygulama açıldığında hangi sayfanın geleceğini seç.</div>
                  </div>
                  <select
                    value={settings.startPage}
                    onChange={(e) => onUpdateSettings({ startPage: e.target.value as any })}
                    className="h-9 px-3 rounded-lg bg-inputBg border border-borderSubtle text-[12.5px] text-white outline-none focus:border-accent"
                  >
                    <option value="home">Oyna (Ana Vitrin & 3D Karakter)</option>
                    <option value="instance">Modlarım (Aktif Profil)</option>
                  </select>
                </div>
                <div className="p-4 flex items-center justify-between gap-4">
                  <div>
                    <div className="text-[13.5px] font-semibold text-white">Oyun içi Hızlı Panel kısayol tuşu</div>
                    <div className="text-[11.5px] text-slate-400">
                      FPS, gökyüzü, shader ve modları oyun içindeyken tek tuşla açar (<em>Cubes Without Borders</em> ile çerçevesiz tam ekranda en akıcı çalışır).
                    </div>
                  </div>
                  <div className="flex items-center gap-2 shrink-0">
                    <select
                      value={settings.overlayHotkey || 'F9'}
                      onChange={(e) => onUpdateSettings({ overlayHotkey: e.target.value })}
                      className="h-9 px-3 rounded-lg bg-inputBg border border-borderSubtle text-[12.5px] text-white outline-none focus:border-accent"
                    >
                      <option value="F9">F9 (Önerilen)</option>
                      <option value="F8">F8</option>
                      <option value="Insert">Insert</option>
                      <option value="Alt+M">Alt + M</option>
                      <option value="CommandOrControl+Shift+M">Ctrl + Shift + M</option>
                      <option value="off">Kapalı</option>
                    </select>
                    <button
                      type="button"
                      onClick={() => window.moonweel.toggleOverlay?.()}
                      className="h-9 px-3 rounded-lg bg-surfaceHover hover:bg-surfaceActive border border-accent/40 text-accent text-[12px] font-semibold"
                    >
                      Test Et
                    </button>
                  </div>
                </div>
              </div>

              {/* Discord Rich Presence Card */}
              <div className="rounded-xl bg-surface border border-borderSubtle p-4 space-y-3">
                <div className="flex items-center justify-between gap-4">
                  <div>
                    <div className="text-[13.5px] font-bold text-white flex items-center gap-2">
                      Discord “Oynuyor” Durumu (Rich Presence)
                      <span
                        className={`text-[10px] font-bold px-2 py-0.5 rounded-full ${
                          dcStatus?.connected
                            ? 'bg-emerald-500/20 text-emerald-300'
                            : dcStatus?.configured
                            ? 'bg-amber-500/20 text-amber-300'
                            : 'bg-slate-500/20 text-slate-300'
                        }`}
                      >
                        {dcStatus?.connected ? 'Bağlı' : dcStatus?.configured ? 'Discord Bekleniyor' : 'App ID Bekleniyor'}
                      </span>
                    </div>
                    <div className="text-[11.5px] text-slate-400 mt-0.5">
                      Discord profilinde canlı olarak <strong>Moonweel Launcher</strong>, sürüm, oyuncu sayısı ve geçen süreyi gösterir.
                    </div>
                  </div>
                  <Switch
                    checked={settings.discordRpc !== false}
                    onChange={(v) => onUpdateSettings({ discordRpc: v })}
                  />
                </div>
                <div className="flex items-center gap-2">
                  <input
                    type="text"
                    value={dcIdInput}
                    onChange={(e) => setDcIdInput(e.target.value)}
                    placeholder="İsteğe bağlı özel Discord Application ID (18-19 haneli sayı)"
                    className="flex-1 h-9 px-3 rounded-lg bg-inputBg border border-borderSubtle focus:border-accent outline-none text-[12px] text-white font-mono selectable"
                  />
                  <button
                    type="button"
                    onClick={async () => {
                      const clean = dcIdInput.trim();
                      if (clean && !/^\d{17,22}$/.test(clean)) {
                        onNotify('error', 'Geçerli bir Discord Application ID (17-22 haneli sayı) girin.');
                        return;
                      }
                      await onUpdateSettings({ discordClientId: clean });
                      const st = await window.moonweel.reconnectDiscord?.();
                      setDcStatus(st);
                      onNotify('success', clean ? 'Discord Application ID kaydedildi.' : 'Sunucu varsayılanına dönüldü.');
                    }}
                    className="h-9 px-3.5 rounded-lg mw-btn-primary text-[12px] font-bold"
                  >
                    Kaydet
                  </button>
                </div>
                <p className="text-[10.5px] text-slate-400">
                  Sunucu tarafında tanımlandığında boş bırakman yeterlidir; otomatik bağlanır. Discord Developer Portal ücretsizdir ve kart gerektirmez.
                </p>
              </div>
            </div>
          )}

          {section === 'language' && (
            <div className="space-y-4">
              <div>
                <h2 className="text-[18px] font-extrabold text-white">{en ? 'Language' : 'Dil'}</h2>
                <p className="text-[12.5px] text-slate-400 mt-0.5">
                  {en ? 'Choose your preferred interface language.' : 'Tercih ettiğin arayüz dilini seç.'}
                </p>
              </div>
              <div className="grid grid-cols-2 gap-3">
                {(
                  [
                    { id: 'tr', title: 'Türkçe', sub: 'Varsayılan · Türkiye' },
                    { id: 'en', title: 'English', sub: 'Temel menü & başlıklar' }
                  ] as { id: AppLanguage; title: string; sub: string }[]
                ).map((l) => {
                  const active = settings.language === l.id;
                  return (
                    <button
                      key={l.id}
                      onClick={() => onUpdateSettings({ language: l.id })}
                      className={`p-4 rounded-xl border text-left transition-all ${
                        active ? 'bg-accent/15 border-accent' : 'bg-surface border-borderSubtle hover:bg-surfaceHover'
                      }`}
                    >
                      <div className="text-[14px] font-bold text-white">{l.title}</div>
                      <div className="text-[11.5px] text-slate-400 mt-0.5">{l.sub}</div>
                    </button>
                  );
                })}
              </div>
            </div>
          )}

          {section === 'account' && (
            <div className="space-y-4">
              <div>
                <h2 className="text-[18px] font-extrabold text-white">Profil ve Cihaz</h2>
                <p className="text-[12.5px] text-slate-400 mt-0.5">AuthMe çevrimdışı kullanıcı adları ve veri klasörü.</p>
              </div>
              <form
                onSubmit={async (e) => {
                  e.preventDefault();
                  await onSetAccount(nickInput.trim());
                }}
                className="rounded-xl bg-surface border border-borderSubtle p-4 space-y-3"
              >
                <label className="block text-[12px] font-semibold text-slate-300">Aktif Kullanıcı Adı</label>
                <div className="flex gap-2">
                  <input
                    type="text"
                    value={nickInput}
                    onChange={(e) => setNickInput(e.target.value)}
                    maxLength={16}
                    placeholder="Örn: moonweel"
                    className="flex-1 h-9 px-3 rounded-lg bg-inputBg border border-borderSubtle focus:border-accent outline-none text-[13px] text-white selectable"
                  />
                  <button type="submit" className="h-9 px-4 rounded-lg mw-btn-primary text-[12.5px] font-bold">
                    Kaydet
                  </button>
                </div>
                {savedUsernames.length > 0 && (
                  <div className="pt-2 space-y-1.5">
                    <div className="text-[11px] text-slate-400">Kayıtlı hesaplar</div>
                    {savedUsernames.map((u) => (
                      <div
                        key={u}
                        className="flex items-center justify-between px-3 py-1.5 rounded-lg bg-inputBg border border-borderSubtle text-[12.5px]"
                      >
                        <button type="button" onClick={() => onSetAccount(u)} className="font-medium text-white hover:text-accent">
                          {u} {u.toLowerCase() === activeUsername.toLowerCase() ? '· Aktif' : ''}
                        </button>
                        <button type="button" onClick={() => onRemoveAccount(u)} className="text-slate-400 hover:text-rose-400">
                          <Trash2 className="w-3.5 h-3.5" />
                        </button>
                      </div>
                    ))}
                  </div>
                )}
              </form>

              <div className="rounded-xl bg-surface border border-borderSubtle p-4 space-y-2.5">
                <div className="text-[13.5px] font-bold text-white flex items-center gap-2">
                  <svg viewBox="0 0 21 21" className="w-4 h-4 shrink-0" aria-hidden="true">
                    <rect x="1" y="1" width="9" height="9" fill="#f25022" />
                    <rect x="11" y="1" width="9" height="9" fill="#7fba00" />
                    <rect x="1" y="11" width="9" height="9" fill="#00a4ef" />
                    <rect x="11" y="11" width="9" height="9" fill="#ffb900" />
                  </svg>
                  Microsoft Girişi (Azure OAuth2 PKCE)
                </div>
                <p className="text-[11.5px] text-slate-400 leading-relaxed">
                  Resmi Microsoft/Xbox Live girişi için Mojang onaylı Azure Uygulama Kimliği (Client ID) gerekir. Sunucu sahibi bunu bir kez sunucudaki <span className="font-mono text-slate-300">ms_client_id.txt</span> dosyasına yazarsa tüm oyuncularda otomatik aktif olur. Test için buraya da girebilirsin:
                </p>
                <div className="flex gap-2">
                  <input
                    type="text"
                    value={msCidInput}
                    onChange={(e) => setMsCidInput(e.target.value)}
                    placeholder="xxxxxxxx-xxxx-xxxx-xxxx-xxxxxxxxxxxx"
                    className="flex-1 h-9 px-3 rounded-lg bg-inputBg border border-borderSubtle focus:border-accent outline-none text-[12px] font-mono text-white selectable"
                  />
                  <button
                    type="button"
                    onClick={() => {
                      const v = msCidInput.trim();
                      if (v && !/^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i.test(v)) {
                        onNotify('error', 'Geçerli bir UUID formatında Azure Client ID girin.');
                        return;
                      }
                      onUpdateSettings({ msClientId: v });
                      onNotify('success', v ? 'Azure Client ID kaydedildi.' : 'Yerel Azure Client ID temizlendi.');
                    }}
                    className="h-9 px-4 rounded-lg mw-btn-primary text-[12px] font-bold shrink-0"
                  >
                    Kaydet
                  </button>
                </div>
                <div className="flex flex-wrap items-center gap-3 text-[11px] text-slate-400 pt-0.5">
                  <button
                    type="button"
                    onClick={() => onCopyText('http://127.0.0.1:25595/callback', 'Redirect URI kopyalandı')}
                    className="inline-flex items-center gap-1 text-slate-300 hover:text-accent"
                  >
                    <Copy className="w-3 h-3" />
                    Redirect: <span className="font-mono">http://127.0.0.1:25595/callback</span>
                  </button>
                  <button
                    type="button"
                    onClick={() => window.moonweel.openExternal('https://portal.azure.com/#view/Microsoft_AAD_RegisteredApps/ApplicationsListBlade')}
                    className="inline-flex items-center gap-1 text-accent hover:underline"
                  >
                    Azure Portal <ExternalLink className="w-3 h-3" />
                  </button>
                  <button
                    type="button"
                    onClick={() => window.moonweel.openExternal('https://aka.ms/mce-reviewappid')}
                    className="inline-flex items-center gap-1 text-accent hover:underline"
                  >
                    Mojang Onay Formu <ExternalLink className="w-3 h-3" />
                  </button>
                </div>
              </div>

              <div className="rounded-xl bg-surface border border-borderSubtle p-4 space-y-2 text-[12px] text-slate-400">
                <div className="flex items-center justify-between gap-2">
                  <span>Veri dizini: <span className="font-mono text-slate-200">{dataRoot}</span></span>
                  <button
                    onClick={() => window.moonweel.openPath(dataRoot)}
                    className="h-8 px-3 rounded-lg bg-surfaceHover hover:bg-surfaceActive text-white font-medium flex items-center gap-1.5 shrink-0"
                  >
                    <FolderOpen className="w-3.5 h-3.5 text-accent" />
                    Aç
                  </button>
                </div>
                <div className="flex items-center gap-2">
                  <span>Cihaz referansı (HWID): <span className="font-mono text-slate-200">{hwidShort}</span></span>
                  <button onClick={() => onCopyText(hwidShort, 'Cihaz referansı kopyalandı')} className="text-slate-400 hover:text-accent">
                    <Copy className="w-3.5 h-3.5" />
                  </button>
                </div>
              </div>
            </div>
          )}

          {section === 'java' && (
            <div className="space-y-4">
              <div>
                <h2 className="text-[18px] font-extrabold text-white">Java ve Bellek</h2>
                <p className="text-[12.5px] text-slate-400 mt-0.5">RAM miktarı, Java 21 çalışma zamanı ve JVM parametreleri.</p>
              </div>

              <div className="rounded-xl bg-surface border border-borderSubtle p-5 space-y-3">
                <div className="flex items-center justify-between">
                  <span className="text-[13.5px] font-bold text-white">Bellek (RAM) Ayırma</span>
                  <span className="text-[14px] font-bold font-mono text-accent">
                    {(settings.memoryMb / 1024).toFixed(1)} GB ({settings.memoryMb} MB)
                  </span>
                </div>
                <input
                  type="range"
                  min={1536}
                  max={maxSliderMb}
                  step={512}
                  value={Math.min(settings.memoryMb, maxSliderMb)}
                  onChange={(e) => onUpdateSettings({ memoryMb: Number(e.target.value) })}
                  className="w-full mw-slider"
                />
                <div className="flex items-center justify-between text-[11px] text-slate-400">
                  <span>1.5 GB</span>
                  <span>Toplam: {(totalRamMb / 1024).toFixed(0)} GB (Önerilen: 4–6 GB)</span>
                  <span>{(maxSliderMb / 1024).toFixed(0)} GB</span>
                </div>
              </div>

              <div className="rounded-xl bg-surface border border-borderSubtle p-5 space-y-3">
                <div className="flex items-center justify-between gap-2">
                  <span className="text-[13.5px] font-bold text-white">Java 21 Çalışma Zamanı</span>
                  {sysInfo?.java ? (
                    <span className="inline-flex items-center gap-1 text-[11.5px] font-semibold text-accent bg-accent/15 border border-accent/30 px-2.5 py-0.5 rounded-full">
                      <CheckCircle2 className="w-3.5 h-3.5" />
                      Java {sysInfo.java.versionText}
                    </span>
                  ) : (
                    <span className="inline-flex items-center gap-1 text-[11.5px] font-semibold text-amber-300 bg-amber-500/15 border border-amber-400/30 px-2.5 py-0.5 rounded-full">
                      <AlertTriangle className="w-3.5 h-3.5" />
                      Oyna’ya basınca otomatik kurulur
                    </span>
                  )}
                </div>
                <input
                  type="text"
                  value={settings.javaPath}
                  onChange={(e) => onUpdateSettings({ javaPath: e.target.value })}
                  placeholder="Otomatik (javaw.exe yolu)"
                  className="w-full h-9 px-3 rounded-lg bg-inputBg border border-borderSubtle focus:border-accent outline-none text-[12px] font-mono text-slate-200 selectable"
                />
                <div className="flex flex-wrap gap-2">
                  <button
                    onClick={handleDetectJava}
                    className="h-8 px-3 rounded-lg bg-surfaceHover hover:bg-surfaceActive border border-borderSubtle text-[12px] font-medium text-white flex items-center gap-1.5"
                  >
                    <Search className="w-3.5 h-3.5" />
                    Otomatik Bul
                  </button>
                  <button
                    onClick={handleBrowseJava}
                    className="h-8 px-3 rounded-lg bg-surfaceHover hover:bg-surfaceActive border border-borderSubtle text-[12px] font-medium text-white flex items-center gap-1.5"
                  >
                    <FolderOpen className="w-3.5 h-3.5" />
                    Gözat
                  </button>
                  <button
                    onClick={handleInstallJava}
                    disabled={installingJava}
                    className="h-8 px-3.5 rounded-lg mw-btn-primary text-[12px] font-bold flex items-center gap-1.5 disabled:opacity-60"
                  >
                    {installingJava ? <Loader2 className="w-3.5 h-3.5 animate-spin" /> : <Download className="w-3.5 h-3.5" />}
                    {installingJava ? 'İndiriliyor...' : 'Temurin Java 21 Kur'}
                  </button>
                </div>
              </div>

              <div className="rounded-xl bg-surface border border-borderSubtle p-5 space-y-2">
                <div className="flex items-center justify-between">
                  <label className="text-[12.5px] font-bold text-white">JVM Argümanları</label>
                  <span className="text-[11px] font-semibold text-accent uppercase">{settings.fpsPreset}</span>
                </div>
                <textarea
                  rows={3}
                  value={settings.jvmArgs}
                  onChange={(e) => onUpdateSettings({ fpsPreset: 'custom', jvmArgs: e.target.value })}
                  className="w-full p-2.5 rounded-lg bg-inputBg border border-borderSubtle focus:border-accent outline-none text-[11.5px] font-mono text-slate-200 selectable resize-none"
                />
              </div>
            </div>
          )}

          {section === 'window' && (
            <div className="space-y-4">
              <div>
                <h2 className="text-[18px] font-extrabold text-white">Pencere</h2>
                <p className="text-[12.5px] text-slate-400 mt-0.5">Minecraft başlangıç çözünürlüğü ve tam ekran tercihi.</p>
              </div>
              <div className="rounded-xl bg-surface border border-borderSubtle p-5 space-y-4">
                <div className="flex flex-wrap gap-2">
                  {RES_PRESETS.map((r) => {
                    const active = settings.width === r.w && settings.height === r.h;
                    return (
                      <button
                        key={r.label}
                        onClick={() => onUpdateSettings({ width: r.w, height: r.h })}
                        className={`h-9 px-3.5 rounded-lg text-[12px] font-semibold border ${
                          active ? 'bg-accent/15 border-accent text-accent' : 'bg-inputBg border-borderSubtle text-slate-300 hover:bg-surfaceHover'
                        }`}
                      >
                        {r.label}
                      </button>
                    );
                  })}
                </div>
                <div className="grid grid-cols-2 gap-3">
                  <div>
                    <label className="block text-[11.5px] text-slate-400 mb-1">Genişlik (px)</label>
                    <input
                      type="number"
                      min={640}
                      max={7680}
                      value={settings.width}
                      onChange={(e) => onUpdateSettings({ width: Number(e.target.value) || 1280 })}
                      className="w-full h-9 px-3 rounded-lg bg-inputBg border border-borderSubtle text-[13px] text-white outline-none focus:border-accent"
                    />
                  </div>
                  <div>
                    <label className="block text-[11.5px] text-slate-400 mb-1">Yükseklik (px)</label>
                    <input
                      type="number"
                      min={480}
                      max={4320}
                      value={settings.height}
                      onChange={(e) => onUpdateSettings({ height: Number(e.target.value) || 720 })}
                      className="w-full h-9 px-3 rounded-lg bg-inputBg border border-borderSubtle text-[13px] text-white outline-none focus:border-accent"
                    />
                  </div>
                </div>
                <div className="flex items-center justify-between pt-2 border-t border-borderSubtle">
                  <span className="text-[13px] font-medium text-white">Tam ekranda başlat</span>
                  <Switch checked={settings.fullscreen} onChange={(v) => onUpdateSettings({ fullscreen: v })} />
                </div>
              </div>
            </div>
          )}

          {section === 'updates' && (
            <div className="space-y-4">
              <div>
                <h2 className="text-[18px] font-extrabold text-white">Güncellemeler</h2>
                <p className="text-[12.5px] text-slate-400 mt-0.5">
                  Yeni Moonweel Launcher sürümleri HTTPS ve SHA-256 imzasıyla doğrulanarak otomatik kurulur.
                </p>
              </div>
              <div className="rounded-xl bg-surface border border-borderSubtle p-5 space-y-4">
                <div className="flex items-center justify-between gap-3">
                  <div>
                    <div className="text-[15px] font-bold text-white">Moonweel Launcher v{appVersion}</div>
                    <div className="text-[12px] text-slate-400 mt-0.5">
                      {updateState?.phase === 'ready'
                        ? `v${updateState.latestVersion} indirildi ve doğrulandı — kuruluma hazır!`
                        : updateState?.phase === 'available'
                        ? `Yeni sürüm mevcut: v${updateState.latestVersion} (${formatBytes(updateState.sizeBytes)})`
                        : updateState?.phase === 'downloading'
                        ? `v${updateState.latestVersion} indiriliyor... %${updateState.percent}`
                        : updateState?.phase === 'checking'
                        ? 'Sunucu kontrol ediliyor...'
                        : updateState?.phase === 'error'
                        ? updateState.error
                        : 'En güncel sürümü kullanıyorsun.'}
                    </div>
                  </div>
                  <div className="flex items-center gap-2 shrink-0">
                    {updateState?.phase === 'ready' ? (
                      <button
                        disabled={installingUpdate}
                        onClick={onInstallUpdate}
                        className="h-9 px-4 rounded-xl bg-emerald-500 hover:bg-emerald-400 text-[#05140c] text-[12.5px] font-bold flex items-center gap-1.5 disabled:opacity-65"
                      >
                        {installingUpdate ? <Loader2 className="w-3.5 h-3.5 animate-spin" /> : <RefreshCw className="w-3.5 h-3.5" />}
                        {installingUpdate ? 'Güncelleyici Başlatılıyor...' : 'Tek Tıkla Güncelle'}
                      </button>
                    ) : updateState?.phase === 'available' ? (
                      <button
                        onClick={onDownloadUpdate}
                        className="h-9 px-4 rounded-xl mw-btn-primary text-[12.5px] font-bold flex items-center gap-1.5"
                      >
                        <Download className="w-3.5 h-3.5" />
                        İndir (v{updateState.latestVersion})
                      </button>
                    ) : (
                      <button
                        onClick={onCheckUpdates}
                        disabled={updateState?.phase === 'checking' || updateState?.phase === 'downloading'}
                        className="h-9 px-4 rounded-xl mw-btn-primary text-[12.5px] font-bold flex items-center gap-1.5 disabled:opacity-55"
                      >
                        {updateState?.phase === 'checking' || updateState?.phase === 'downloading' ? (
                          <Loader2 className="w-3.5 h-3.5 animate-spin" />
                        ) : (
                          <RefreshCw className="w-3.5 h-3.5" />
                        )}
                        Güncelleme Kontrol Et
                      </button>
                    )}
                  </div>
                </div>

                {updateState?.phase === 'downloading' && (
                  <div className="h-2 rounded-full bg-inputBg overflow-hidden">
                    <div
                      className="h-full rounded-full bg-gradient-to-r from-accentDeep to-accent transition-all duration-200"
                      style={{ width: `${updateState.percent}%` }}
                    />
                  </div>
                )}

                {updateState?.notes && (
                  <div className="rounded-lg bg-inputBg border border-borderSubtle p-3 text-[12px] text-slate-300">
                    <div className="text-[10.5px] font-bold uppercase tracking-wider text-slate-400 mb-1">
                      Sürüm Notları (v{updateState.latestVersion})
                    </div>
                    {updateState.notes}
                  </div>
                )}

                <div className="flex items-center justify-between pt-3 border-t border-borderSubtle">
                  <span className="text-[12.5px] text-slate-200">Yeni sürümleri arka planda otomatik indir</span>
                  <Switch checked={settings.autoUpdate} onChange={(v) => onUpdateSettings({ autoUpdate: v })} />
                </div>

                <div className="flex flex-wrap items-center gap-4">
                  <button
                    onClick={() => window.moonweel.openExternal('https://moonweel.net/launcher/')}
                    className="text-[12px] text-accent hover:underline inline-flex items-center gap-1"
                  >
                    İndirme sayfasını tarayıcıda aç
                    <ExternalLink className="w-3 h-3" />
                  </button>
                  {(updateState?.phase === 'error' || updateState?.phase === 'ready') && (
                    <button
                      onClick={() => window.moonweel.openUpdatesFolder?.()}
                      className="text-[12px] text-slate-400 hover:text-white hover:underline inline-flex items-center gap-1"
                    >
                      Güncelleme klasörünü aç
                    </button>
                  )}
                </div>
              </div>
            </div>
          )}
        </div>
      </div>
    </div>
  );
};
