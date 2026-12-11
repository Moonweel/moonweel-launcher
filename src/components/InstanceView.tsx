import React, { useEffect, useMemo, useRef, useState } from 'react';
import {
  Play,
  Square,
  Box,
  FolderOpen,
  Globe,
  Terminal,
  Gift,
  Search,
  Upload,
  Compass,
  RefreshCw,
  Download,
  Trash2,
  Sparkles,
  Clock,
  Tag,
  ShieldAlert,
  ChevronRight,
  ArrowLeft,
  FileText,
  Folder,
  Copy,
  Wifi,
  Loader2,
  Power,
  PowerOff,
  CheckSquare,
  Crown,
  Pencil,
  SlidersHorizontal
} from 'lucide-react';
import {
  ContentItem,
  InstanceTab,
  LaunchProgress,
  LogEntry,
  Profile,
  RewardStatus,
  formatBytes,
  formatLastPlayed,
  formatPlaytime,
  loaderLabel,
  modBadgeGradient
} from '../types';
import { RewardView } from './RewardView';

interface InstanceViewProps {
  profile: Profile;
  activeTab: InstanceTab;
  onTabChange: (tab: InstanceTab) => void;
  items: ContentItem[];
  loadingItems: boolean;
  isRunning: boolean;
  isRunningWithSession: boolean;
  isLaunching: boolean;
  progress: LaunchProgress | null;
  logs: LogEntry[];
  username: string;
  rewardStatus: RewardStatus | null;
  claimingReward: boolean;
  claimMessage: { kind: 'success' | 'error'; text: string } | null;
  totalClaimed: number;
  installingPack: boolean;
  updatingAll: boolean;
  onLaunch: () => void;
  onStop: () => void;
  onRefreshContent: () => void;
  onToggleItem: (item: ContentItem) => void;
  onDeleteItem: (item: ContentItem) => void;
  onBulkToggle: (items: ContentItem[], enable: boolean) => void;
  onBulkDelete: (items: ContentItem[]) => void;
  onUploadFiles: (folder: string, paths?: string[]) => void;
  onOpenDiscover: (type: 'mod' | 'resourcepack' | 'shader') => void;
  onUpdateAll: () => void;
  onInstallRecommended: (mode?: 'full' | 'lite') => void;
  onApplyFpsOptions: () => void;
  onEditVersion: () => void;
  onOpenOverlay: () => void;
  overlayHotkey?: string;
  onToggleAutoConnect: (val: boolean) => void;
  onDeleteProfile: () => void;
  onClaimReward: () => void;
  onRefreshReward: () => void;
  onCopyText: (text: string, label?: string) => void;
}

type TypeFilter = 'all' | 'mod' | 'resourcepack' | 'shader';
type SortMode = 'name-asc' | 'name-desc' | 'enabled' | 'recent';

export const InstanceView: React.FC<InstanceViewProps> = ({
  profile,
  activeTab,
  onTabChange,
  items,
  loadingItems,
  isRunning,
  isRunningWithSession,
  isLaunching,
  progress,
  logs,
  username,
  rewardStatus,
  claimingReward,
  claimMessage,
  totalClaimed,
  installingPack,
  updatingAll,
  onLaunch,
  onStop,
  onRefreshContent,
  onToggleItem,
  onDeleteItem,
  onBulkToggle,
  onBulkDelete,
  onUploadFiles,
  onOpenDiscover,
  onUpdateAll,
  onInstallRecommended,
  onApplyFpsOptions,
  onEditVersion,
  onOpenOverlay,
  overlayHotkey = 'F9',
  onToggleAutoConnect,
  onDeleteProfile,
  onClaimReward,
  onRefreshReward,
  onCopyText
}) => {
  const [query, setQuery] = useState('');
  const [filter, setFilter] = useState<TypeFilter>('all');
  const [sort, setSort] = useState<SortMode>('name-asc');
  const [selectedIds, setSelectedIds] = useState<Set<string>>(new Set());
  const [dragging, setDragging] = useState(false);

  // Files tab state
  const [relDir, setRelDir] = useState('');
  const [fileEntries, setFileEntries] = useState<any[]>([]);
  // Worlds tab state
  const [worlds, setWorlds] = useState<any[]>([]);
  // Disk log fallback
  const [latestLogText, setLatestLogText] = useState('');
  const [logFilter, setLogFilter] = useState<'all' | 'warn' | 'error'>('all');
  const [logSearch, setLogSearch] = useState('');
  const logEndRef = useRef<HTMLDivElement | null>(null);

  useEffect(() => {
    setSelectedIds(new Set());
    setRelDir('');
  }, [profile.id]);

  useEffect(() => {
    if (activeTab === 'files') {
      window.moonweel.listFiles(profile.id, relDir).then((r: any) => {
        if (r?.ok) setFileEntries(r.entries || []);
      });
    } else if (activeTab === 'worlds') {
      window.moonweel.listWorlds(profile.id).then((r: any) => {
        if (r?.ok) setWorlds(r.worlds || []);
      });
    } else if (activeTab === 'logs' && logs.length === 0) {
      window.moonweel.readLatestLog(profile.id).then((r: any) => {
        if (r?.ok) setLatestLogText(r.content || '');
      });
    }
  }, [activeTab, profile.id, relDir, logs.length]);

  useEffect(() => {
    if (activeTab === 'logs') {
      logEndRef.current?.scrollIntoView({ behavior: 'auto' });
    }
  }, [logs.length, activeTab]);

  const filteredItems = useMemo(() => {
    const q = query.trim().toLowerCase();
    const list = items.filter((it) => {
      if (filter !== 'all' && it.type !== filter) return false;
      if (!q) return true;
      return (
        it.displayName.toLowerCase().includes(q) ||
        it.filename.toLowerCase().includes(q) ||
        it.author.toLowerCase().includes(q) ||
        it.modId.toLowerCase().includes(q)
      );
    });
    list.sort((a, b) => {
      if (sort === 'name-desc') return b.displayName.localeCompare(a.displayName, 'tr');
      if (sort === 'enabled') return Number(b.enabled) - Number(a.enabled) || a.displayName.localeCompare(b.displayName, 'tr');
      if (sort === 'recent') return b.mtimeMs - a.mtimeMs;
      return a.displayName.localeCompare(b.displayName, 'tr');
    });
    return list;
  }, [items, query, filter, sort]);

  const selectedList = useMemo(
    () => items.filter((it) => selectedIds.has(it.id)),
    [items, selectedIds]
  );

  const modCount = items.filter((i) => i.type === 'mod').length;
  const rpCount = items.filter((i) => i.type === 'resourcepack').length;
  const shCount = items.filter((i) => i.type === 'shader').length;
  const myProgress = progress && progress.active && (progress.profileId === profile.id || progress.profileId === '__java__') ? progress : null;

  const toggleSelectAll = () => {
    if (selectedIds.size === filteredItems.length && filteredItems.length > 0) {
      setSelectedIds(new Set());
    } else {
      setSelectedIds(new Set(filteredItems.map((i) => i.id)));
    }
  };

  const toggleOneSelect = (id: string) => {
    setSelectedIds((prev) => {
      const next = new Set(prev);
      if (next.has(id)) next.delete(id);
      else next.add(id);
      return next;
    });
  };

  const handleDrop = (e: React.DragEvent) => {
    e.preventDefault();
    setDragging(false);
    const files = Array.from(e.dataTransfer.files || []);
    const paths = files.map((f) => window.moonweel.getPathForFile(f)).filter(Boolean);
    if (paths.length > 0) {
      const folder = filter === 'resourcepack' ? 'resourcepacks' : filter === 'shader' ? 'shaderpacks' : 'mods';
      onUploadFiles(folder, paths);
    }
  };

  const displayLogs = useMemo(() => {
    const q = logSearch.trim().toLowerCase();
    return logs.filter((l) => {
      if (logFilter !== 'all' && l.level !== logFilter) return false;
      if (q && !l.line.toLowerCase().includes(q)) return false;
      return true;
    });
  }, [logs, logFilter, logSearch]);

  const initials = profile.name
    .split(/\s+/)
    .slice(0, 2)
    .map((w) => w[0]?.toUpperCase() || '')
    .join('');

  const tabs: { id: InstanceTab; label: string; icon: React.ReactNode; badge?: number }[] = [
    { id: 'content', label: 'İçerik', icon: <Box className="w-4 h-4" /> },
    { id: 'files', label: 'Dosyalar', icon: <FolderOpen className="w-4 h-4" /> },
    { id: 'worlds', label: 'Dünyalar', icon: <Globe className="w-4 h-4" /> },
    { id: 'logs', label: 'Kayıtlar', icon: <Terminal className="w-4 h-4" />, badge: logs.some((l) => l.level === 'error') ? logs.filter((l) => l.level === 'error').length : undefined },
    { id: 'reward', label: 'Ödül', icon: <Gift className="w-4 h-4 text-purple-300" /> }
  ];

  return (
    <div
      className="h-full flex flex-col overflow-hidden relative"
      onDragOver={(e) => {
        if (activeTab === 'content') {
          e.preventDefault();
          setDragging(true);
        }
      }}
      onDragLeave={(e) => {
        if (e.currentTarget.contains(e.relatedTarget as Node)) return;
        setDragging(false);
      }}
      onDrop={handleDrop}
    >
      {dragging && (
        <div className="absolute inset-3 z-30 rounded-2xl border-2 border-dashed border-sky-400 bg-[#081328]/92 backdrop-blur-sm flex flex-col items-center justify-center pointer-events-none">
          <Upload className="w-10 h-10 text-sky-300 mb-2" />
          <div className="text-lg font-bold text-white">Dosyaları buraya bırak</div>
          <div className="text-sm text-slate-300 mt-0.5">.jar modlar veya .zip doku/shader paketleri otomatik eklenir</div>
        </div>
      )}

      {/* Signature Moonweel Sapphire Hero Header */}
      <div className="px-6 pt-4 pb-3 shrink-0">
        <div
          className="mw-hero-keep-dark relative overflow-hidden rounded-2xl border border-accent/25 px-5 py-4 shadow-lg shadow-black/25"
          style={{
            backgroundImage:
              'radial-gradient(circle at 92% 0%, rgba(56,189,248,0.18), transparent 45%), radial-gradient(circle at 22% 110%, rgba(37,99,235,0.22), transparent 48%), linear-gradient(90deg, #0f2142 0%, #131e38 52%, #1a1a3d 100%)'
          }}
        >
          <div className="relative flex items-center justify-between gap-4">
            <div className="flex items-center gap-4 min-w-0">
              <div
                className="w-[62px] h-[62px] rounded-2xl border border-sky-400/40 flex items-center justify-center overflow-hidden shrink-0 shadow-[0_6px_18px_rgba(37,99,235,0.3)]"
                style={
                  profile.isOfficial
                    ? { background: 'linear-gradient(145deg, #132852 0%, #091328 100%)' }
                    : { backgroundColor: `${profile.iconColor}24` }
                }
              >
                {profile.isOfficial ? (
                  <img src="./logo.png" alt={profile.name} className="w-11 h-11 object-contain" />
                ) : (
                  <span className="text-xl font-extrabold" style={{ color: profile.iconColor }}>
                    {initials || 'M'}
                  </span>
                )}
              </div>
              <div className="min-w-0">
                <div className="flex items-center gap-2">
                  <h1 className="text-[22px] font-extrabold text-white tracking-tight truncate">
                    {profile.name}
                  </h1>
                  {profile.isOfficial && (
                    <span className="inline-flex items-center gap-1 text-[10px] font-bold uppercase tracking-wider px-2 py-0.5 rounded-full bg-amber-400/15 text-amber-300 border border-amber-400/40 shrink-0">
                      <Crown className="w-3 h-3" />
                      Resmi
                    </span>
                  )}
                </div>
                <div className="flex flex-wrap items-center gap-x-3 gap-y-1 text-[12.5px] text-slate-300/85 mt-1">
                  <button
                    type="button"
                    onClick={onEditVersion}
                    title="Minecraft sürümünü veya mod yükleyiciyi değiştir (Fabric, Quilt, NeoForge, Forge, Vanilla)"
                    className="inline-flex items-center gap-1.5 text-sky-200 font-semibold px-2 py-0.5 -ml-2 rounded-lg hover:bg-white/10 transition-colors"
                  >
                    <Tag className="w-3.5 h-3.5 text-sky-300" />
                    {loaderLabel(profile.loader)} {profile.mcVersion}
                    <Pencil className="w-3 h-3 text-sky-300/75" />
                  </button>
                  <span className="text-slate-500">•</span>
                  <span className="inline-flex items-center gap-1.5">
                    <Clock className="w-3.5 h-3.5 text-slate-400" />
                    {formatPlaytime(profile.playtimeSeconds)}
                  </span>
                  <span className="text-slate-500">•</span>
                  <span className="text-slate-400">Son oynama: {formatLastPlayed(profile.lastPlayed)}</span>
                </div>
              </div>
            </div>

            {/* Right Header Controls */}
            <div className="flex items-center gap-2 shrink-0">
              <button
                onClick={onOpenOverlay}
                title="Oyun içi FPS, Gökyüzü ve Mod Hızlı Panelini aç"
                className="h-9 px-3 rounded-xl border border-accent/40 bg-[#0b1222]/75 hover:bg-accent/20 text-sky-100 text-[12px] font-semibold flex items-center gap-1.5 transition-colors"
              >
                <SlidersHorizontal className="w-3.5 h-3.5 text-sky-300" />
                Hızlı Panel
                {overlayHotkey !== 'off' && (
                  <span className="text-[10px] font-mono px-1.5 py-0.2 rounded bg-white/10 text-sky-200">
                    {overlayHotkey === 'CommandOrControl+Shift+M' ? 'Ctrl+⇧+M' : overlayHotkey}
                  </span>
                )}
              </button>

              <button
                onClick={() => onToggleAutoConnect(!profile.autoConnect)}
                title="Açılışta moonweel.net sunucusuna otomatik bağlan"
                className={`h-9 px-3 rounded-xl border text-[12px] font-semibold flex items-center gap-1.5 backdrop-blur-sm transition-colors ${
                  profile.autoConnect
                    ? 'bg-sky-500/20 border-sky-400/45 text-sky-200'
                    : 'bg-[#0b1222]/70 border-borderSubtle text-slate-400 hover:text-slate-200'
                }`}
              >
                <Wifi className="w-3.5 h-3.5" />
                Oto Bağlan
              </button>

              {!profile.isOfficial && (
                <button
                  onClick={onDeleteProfile}
                  title="Profili Sil"
                  className="w-9 h-9 rounded-xl bg-[#0b1222]/70 hover:bg-rose-500/20 border border-borderSubtle hover:border-rose-400/40 text-slate-400 hover:text-rose-300 flex items-center justify-center transition-colors"
                >
                  <Trash2 className="w-4 h-4" />
                </button>
              )}
            </div>
          </div>
        </div>

        {/* Active Launch / Install Progress Bar */}
        {myProgress && (
          <div className="mt-3 rounded-xl bg-surface border border-sky-400/25 px-3.5 py-2">
            <div className="flex items-center justify-between text-[11.5px] mb-1.5">
              <span className="font-medium text-sky-50">{myProgress.stage}</span>
              <span className="text-sky-300/80 font-mono">
                {myProgress.detail ? `${myProgress.detail} · ` : ''}%{myProgress.percent}
              </span>
            </div>
            <div className="h-1.5 w-full rounded-full bg-[#090f1d] overflow-hidden">
              <div
                className="h-full rounded-full bg-gradient-to-r from-blue-500 via-sky-400 to-cyan-300 transition-all duration-150"
                style={{ width: `${myProgress.percent}%` }}
              />
            </div>
          </div>
        )}

        {/* Segmented Frosted Navigation Dock */}
        <div className="inline-flex items-center gap-1 p-1 rounded-xl bg-[#0a101e] border border-borderSubtle mt-3.5">
          {tabs.map((t) => {
            const active = activeTab === t.id;
            return (
              <button
                key={t.id}
                onClick={() => onTabChange(t.id)}
                className={`h-8 px-3.5 rounded-lg text-[12.5px] font-semibold flex items-center gap-2 transition-all ${
                  active
                    ? 'bg-accent/20 text-accent border border-accent/40'
                    : 'text-slate-400 border border-transparent hover:bg-surfaceHover/60 hover:text-slate-100'
                }`}
              >
                {t.icon}
                {t.label}
                {t.badge !== undefined && t.badge > 0 && (
                  <span className="text-[10px] font-bold px-1.5 py-0.2 rounded-full bg-rose-500/25 text-rose-300">
                    {t.badge}
                  </span>
                )}
              </button>
            );
          })}
        </div>
      </div>

      {/* Tab Body */}
      <div className="flex-1 overflow-y-auto px-6 pb-6">
        {activeTab === 'content' && (
          <div className="space-y-3">
            {/* Search & Action Toolbar */}
            <div className="flex flex-wrap items-center gap-2.5">
              <div className="relative flex-1 min-w-[200px]">
                <Search className="w-4 h-4 text-zinc-400 absolute left-3 top-1/2 -translate-y-1/2" />
                <input
                  type="text"
                  value={query}
                  onChange={(e) => setQuery(e.target.value)}
                  placeholder={`${items.length} projede ara...`}
                  className="w-full h-9 pl-9 pr-3 rounded-xl bg-surface border border-borderSubtle focus:border-accent outline-none text-[13px] text-white placeholder:text-zinc-500 selectable"
                />
              </div>

              <button
                onClick={() =>
                  onUploadFiles(
                    filter === 'resourcepack' ? 'resourcepacks' : filter === 'shader' ? 'shaderpacks' : 'mods'
                  )
                }
                className="h-9 px-3.5 rounded-xl bg-surface hover:bg-surfaceHover border border-borderSubtle text-[12.5px] font-semibold text-zinc-100 flex items-center gap-2 transition-colors"
              >
                <Upload className="w-3.5 h-3.5" />
                Dosya Yükle
              </button>

              <button
                onClick={() => onOpenDiscover(filter === 'all' ? 'mod' : filter)}
                className="h-9 px-4 rounded-xl mw-btn-primary text-[12.5px] font-bold flex items-center gap-2"
              >
                <Compass className="w-4 h-4" />
                İçerik Keşfet
              </button>
            </div>

            {/* Sort + Filter Pills + Utility Actions */}
            <div className="flex flex-wrap items-center justify-between gap-2">
              <div className="flex flex-wrap items-center gap-1.5">
                <select
                  value={sort}
                  onChange={(e) => setSort(e.target.value as SortMode)}
                  className="h-8 px-2.5 rounded-lg bg-surface border border-borderSubtle text-[12px] font-medium text-zinc-200 outline-none focus:border-accent"
                >
                  <option value="name-asc">Ad (A-Z)</option>
                  <option value="name-desc">Ad (Z-A)</option>
                  <option value="enabled">Aktif Önce</option>
                  <option value="recent">Son Eklenen</option>
                </select>

                {(
                  [
                    { id: 'all', label: `Tümü (${items.length})` },
                    { id: 'mod', label: `Modlar${modCount ? ` (${modCount})` : ''}` },
                    { id: 'resourcepack', label: `Doku Paketleri${rpCount ? ` (${rpCount})` : ''}` },
                    { id: 'shader', label: `Gölgelendiriciler${shCount ? ` (${shCount})` : ''}` }
                  ] as { id: TypeFilter; label: string }[]
                ).map((pill) => (
                  <button
                    key={pill.id}
                    onClick={() => setFilter(pill.id)}
                    className={`h-8 px-3 rounded-full text-[12px] font-medium border transition-colors ${
                      filter === pill.id
                        ? 'bg-accent/15 border-accent/55 text-accent'
                        : 'bg-surface border-borderSubtle text-zinc-300 hover:bg-surfaceHover'
                    }`}
                  >
                    {pill.label}
                  </button>
                ))}
              </div>

              <div className="flex items-center gap-3 text-[12px] font-medium">
                {profile.loader === 'fabric' && (
                  <button
                    onClick={() => onInstallRecommended('full')}
                    disabled={installingPack}
                    className="inline-flex items-center gap-1 text-accent hover:opacity-85 disabled:opacity-50"
                  >
                    <Sparkles className="w-3.5 h-3.5" />
                    {installingPack ? 'Kuruluyor...' : 'Ultra FPS Paketi (23)'}
                  </button>
                )}
                <button
                  onClick={onUpdateAll}
                  disabled={updatingAll || modCount === 0}
                  className="inline-flex items-center gap-1 text-accent hover:text-accentHover disabled:opacity-40"
                >
                  <Download className="w-3.5 h-3.5" />
                  {updatingAll ? 'Kontrol...' : 'Tümünü Güncelle'}
                </button>
                <button
                  onClick={onRefreshContent}
                  className="inline-flex items-center gap-1 text-zinc-300 hover:text-white"
                >
                  <RefreshCw className={`w-3.5 h-3.5 ${loadingItems ? 'animate-spin' : ''}`} />
                  Yenile
                </button>
              </div>
            </div>

            {/* Bulk Action Bar */}
            {selectedList.length > 0 && (
              <div className="rounded-xl bg-accent/10 border border-accent/35 px-3.5 py-2 flex items-center justify-between text-[12px]">
                <span className="font-semibold text-accent flex items-center gap-1.5">
                  <CheckSquare className="w-4 h-4" />
                  {selectedList.length} öğe seçildi
                </span>
                <div className="flex items-center gap-2">
                  <button
                    onClick={() => {
                      onBulkToggle(selectedList, true);
                      setSelectedIds(new Set());
                    }}
                    className="px-2.5 py-1 rounded-lg bg-surface hover:bg-surfaceHover text-emerald-300 flex items-center gap-1"
                  >
                    <Power className="w-3.5 h-3.5" /> Aç
                  </button>
                  <button
                    onClick={() => {
                      onBulkToggle(selectedList, false);
                      setSelectedIds(new Set());
                    }}
                    className="px-2.5 py-1 rounded-lg bg-surface hover:bg-surfaceHover text-amber-300 flex items-center gap-1"
                  >
                    <PowerOff className="w-3.5 h-3.5" /> Kapat
                  </button>
                  <button
                    onClick={() => {
                      onBulkDelete(selectedList);
                      setSelectedIds(new Set());
                    }}
                    className="px-2.5 py-1 rounded-lg bg-rose-500/20 hover:bg-rose-500/30 text-rose-200 flex items-center gap-1"
                  >
                    <Trash2 className="w-3.5 h-3.5" /> Sil
                  </button>
                </div>
              </div>
            )}

            {/* Empty First-Run Card */}
            {items.length === 0 && !loadingItems ? (
              <div className="rounded-2xl bg-surface border border-borderSubtle p-8 text-center">
                <div className="w-12 h-12 rounded-2xl bg-accent/15 border border-accent/30 text-accent flex items-center justify-center mx-auto mb-3">
                  <Sparkles className="w-6 h-6" />
                </div>
                <h3 className="text-[16px] font-bold text-white">Henüz yüklü içerik yok</h3>
                <p className="text-[12.5px] text-zinc-400 max-w-md mx-auto mt-1 leading-relaxed">
                  {profile.loader === 'fabric'
                    ? 'Yüksek FPS için Sodium, Lithium, Simple Voice Chat ve daha fazlasını içeren önerilen Moonweel paketini tek tıkla kurabilir ya da Modrinth’ten dilediğin modu ekleyebilirsin.'
                    : 'Doku paketi eklemek için .zip dosyalarını sürükleyip bırakabilir veya İçerik Keşfet’i kullanabilirsin.'}
                </p>
                <div className="flex flex-wrap items-center justify-center gap-2.5 mt-5">
                  {profile.loader === 'fabric' && (
                    <>
                      <button
                        onClick={() => onInstallRecommended('full')}
                        disabled={installingPack}
                        className="h-10 px-5 rounded-xl mw-btn-primary font-bold text-[13px] flex items-center gap-2 disabled:opacity-60"
                      >
                        {installingPack ? <Loader2 className="w-4 h-4 animate-spin" /> : <Download className="w-4 h-4" />}
                        Ultra FPS + PvP Paketi (23 Mod)
                      </button>
                      <button
                        onClick={() => onInstallRecommended('lite')}
                        disabled={installingPack}
                        className="h-10 px-4 rounded-xl bg-surfaceHover hover:bg-surfaceActive border border-accent/40 text-accent font-bold text-[13px] flex items-center gap-2 disabled:opacity-60"
                      >
                        Saf FPS Lite (15 Mod)
                      </button>
                    </>
                  )}
                  <button
                    onClick={onApplyFpsOptions}
                    className="h-10 px-4 rounded-xl bg-surfaceHover hover:bg-surfaceActive border border-borderSubtle text-zinc-100 font-semibold text-[13px]"
                  >
                    options.txt FPS Ayarı
                  </button>
                  <button
                    onClick={() => onOpenDiscover(profile.loader === 'fabric' ? 'mod' : 'resourcepack')}
                    className="h-10 px-4 rounded-xl bg-surfaceHover hover:bg-surfaceActive border border-borderSubtle text-zinc-100 font-semibold text-[13px] flex items-center gap-2 transition-colors"
                  >
                    <Compass className="w-4 h-4 text-accent" />
                    Keşfet (19.000+ Mod)
                  </button>
                </div>
              </div>
            ) : (
              /* Modrinth-Style Project Table */
              <div className="rounded-2xl bg-surface/85 border border-borderSubtle overflow-hidden shadow-lg shadow-black/20">
                <div className="grid grid-cols-[36px_minmax(0,1.4fr)_minmax(0,1fr)_104px] items-center px-3.5 py-2.5 bg-[#0e1629] border-b border-borderSubtle text-[12px] font-semibold text-slate-400">
                  <input
                    type="checkbox"
                    checked={filteredItems.length > 0 && selectedIds.size === filteredItems.length}
                    onChange={toggleSelectAll}
                    className="mw-check"
                  />
                  <span>Proje</span>
                  <span>Sürüm</span>
                  <span className="text-right pr-1">İşlemler</span>
                </div>

                {filteredItems.length === 0 ? (
                  <div className="py-10 text-center text-[13px] text-zinc-400">
                    Aramanla eşleşen içerik bulunamadı.
                  </div>
                ) : (
                  <div className="divide-y divide-borderSubtle/70">
                    {filteredItems.map((it) => (
                      <div
                        key={it.id}
                        className={`grid grid-cols-[36px_minmax(0,1.4fr)_minmax(0,1fr)_104px] items-center px-3.5 py-2.5 transition-colors hover:bg-surfaceHover/65 ${
                          !it.enabled ? 'opacity-55' : ''
                        } ${it.blocked && it.enabled ? 'bg-rose-500/10' : ''}`}
                      >
                        <input
                          type="checkbox"
                          checked={selectedIds.has(it.id)}
                          onChange={() => toggleOneSelect(it.id)}
                          className="mw-check"
                        />

                        <div className="flex items-center gap-3 min-w-0 pr-3">
                          {it.iconDataUrl ? (
                            <img
                              src={it.iconDataUrl}
                              alt=""
                              className="w-10 h-10 rounded-lg object-cover border border-borderSubtle bg-[#101318] shrink-0"
                            />
                          ) : (
                            <div
                              className={`w-10 h-10 rounded-lg border bg-gradient-to-br flex items-center justify-center shrink-0 text-[13px] font-extrabold ${modBadgeGradient(
                                it.displayName
                              )}`}
                            >
                              {it.displayName.slice(0, 2).toUpperCase()}
                            </div>
                          )}
                          <div className="min-w-0">
                            <div className="flex items-center gap-2">
                              <span className="text-[13.5px] font-semibold text-white truncate">
                                {it.displayName}
                              </span>
                              {it.blocked && (
                                <span
                                  title={it.blockedReason || 'Yasaklı mod'}
                                  className={`inline-flex items-center gap-1 text-[10px] font-bold px-1.5 py-0.5 rounded border shrink-0 ${
                                    it.enabled
                                      ? 'bg-rose-500/20 text-rose-300 border-rose-400/35'
                                      : 'bg-amber-500/15 text-amber-300 border-amber-400/30'
                                  }`}
                                >
                                  <ShieldAlert className="w-3 h-3" />
                                  {it.enabled ? 'Yasaklı' : 'Yasaklı (Kapalı)'}
                                </span>
                              )}
                            </div>
                            <div className="text-[11.5px] text-zinc-400 truncate">{it.author}</div>
                          </div>
                        </div>

                        <div className="min-w-0 pr-3">
                          <div className="text-[12.5px] font-medium text-zinc-100 truncate">{it.version}</div>
                          <div className="text-[11px] font-mono text-zinc-400 truncate">{it.filename}</div>
                        </div>

                        <div className="flex items-center justify-end gap-2.5">
                          <button
                            onClick={() => onToggleItem(it)}
                            title={it.enabled ? 'Devre dışı bırak' : 'Etkinleştir'}
                            className={`relative w-10 h-[22px] rounded-full transition-all shrink-0 ${
                              it.enabled ? 'mw-toggle-on' : 'bg-[#263554]'
                            }`}
                          >
                            <span
                              className={`absolute top-[3px] left-[3px] w-4 h-4 rounded-full transition-transform ${
                                it.enabled ? 'translate-x-[18px] bg-white shadow-sm' : 'translate-x-0 bg-slate-300'
                              }`}
                            />
                          </button>
                          <button
                            onClick={() => onDeleteItem(it)}
                            title="Sil"
                            className="w-7 h-7 rounded-lg flex items-center justify-center text-zinc-400 hover:text-rose-400 hover:bg-rose-500/15 transition-colors"
                          >
                            <Trash2 className="w-4 h-4" />
                          </button>
                        </div>
                      </div>
                    ))}
                  </div>
                )}
              </div>
            )}
          </div>
        )}

        {activeTab === 'files' && (
          <div className="space-y-3">
            <div className="flex items-center justify-between gap-2">
              <div className="flex items-center gap-1.5 text-[12.5px] text-zinc-300">
                {relDir && (
                  <button
                    onClick={() => setRelDir(relDir.split('/').slice(0, -1).join('/'))}
                    className="h-8 px-2.5 rounded-lg bg-surface hover:bg-surfaceHover border border-borderSubtle flex items-center gap-1"
                  >
                    <ArrowLeft className="w-3.5 h-3.5" />
                    Üst Klasör
                  </button>
                )}
                <span className="font-mono text-zinc-400 px-2">
                  /{profile.id}
                  {relDir ? `/${relDir}` : ''}
                </span>
              </div>
              <button
                onClick={() => window.moonweel.openProfileFolder(profile.id, relDir)}
                className="h-8 px-3 rounded-lg bg-surface hover:bg-surfaceHover border border-borderSubtle text-[12px] font-medium text-zinc-200 flex items-center gap-1.5"
              >
                <FolderOpen className="w-3.5 h-3.5 text-accent" />
                Klasörü Explorer’da Aç
              </button>
            </div>
            <div className="rounded-xl bg-surface border border-borderSubtle divide-y divide-borderSubtle/70 overflow-hidden">
              {fileEntries.map((entry) => (
                <button
                  key={entry.relPath}
                  onClick={() => {
                    if (entry.isDir) setRelDir(entry.relPath);
                    else window.moonweel.openPath(entry.fullPath);
                  }}
                  className="w-full px-4 py-2.5 flex items-center justify-between text-left hover:bg-surfaceHover/65 transition-colors"
                >
                  <div className="flex items-center gap-2.5 min-w-0">
                    {entry.isDir ? (
                      <Folder className="w-4 h-4 text-amber-300 shrink-0" />
                    ) : (
                      <FileText className="w-4 h-4 text-zinc-400 shrink-0" />
                    )}
                    <span className="text-[13px] text-zinc-100 truncate">{entry.name}</span>
                  </div>
                  <div className="flex items-center gap-3 text-[11.5px] text-zinc-400 shrink-0">
                    <span>{entry.isDir ? 'Klasör' : formatBytes(entry.size)}</span>
                    {entry.isDir && <ChevronRight className="w-3.5 h-3.5" />}
                  </div>
                </button>
              ))}
              {fileEntries.length === 0 && (
                <div className="py-8 text-center text-[13px] text-zinc-400">Bu klasör boş.</div>
              )}
            </div>
          </div>
        )}

        {activeTab === 'worlds' && (
          <div className="space-y-3">
            <div className="flex items-center justify-between">
              <div className="text-[12.5px] text-zinc-400">Tek oyunculu kayıtlı dünyalar ({worlds.length})</div>
              <button
                onClick={() => window.moonweel.openProfileFolder(profile.id, 'saves')}
                className="h-8 px-3 rounded-lg bg-surface hover:bg-surfaceHover border border-borderSubtle text-[12px] font-medium text-zinc-200 flex items-center gap-1.5"
              >
                <FolderOpen className="w-3.5 h-3.5 text-accent" />
                saves Klasörünü Aç
              </button>
            </div>
            {worlds.length === 0 ? (
              <div className="rounded-xl bg-surface border border-borderSubtle py-12 text-center text-[13px] text-zinc-400">
                Bu profilde henüz tek oyunculu dünya yok.
              </div>
            ) : (
              <div className="grid grid-cols-1 md:grid-cols-2 gap-3">
                {worlds.map((w) => (
                  <div
                    key={w.name}
                    className="rounded-xl bg-surface border border-borderSubtle p-3 flex items-center justify-between gap-3"
                  >
                    <div className="flex items-center gap-3 min-w-0">
                      {w.iconDataUrl ? (
                        <img src={w.iconDataUrl} alt="" className="w-12 h-12 rounded-lg object-cover border border-borderSubtle" />
                      ) : (
                        <div className="w-12 h-12 rounded-lg bg-[#111317] border border-borderSubtle flex items-center justify-center">
                          <Globe className="w-5 h-5 text-zinc-500" />
                        </div>
                      )}
                      <div className="min-w-0">
                        <div className="text-[13.5px] font-semibold text-white truncate">{w.name}</div>
                        <div className="text-[11px] text-zinc-400">
                          {new Date(w.mtimeMs).toLocaleString('tr-TR')}
                        </div>
                      </div>
                    </div>
                    <button
                      onClick={async () => {
                        await window.moonweel.deleteWorld(profile.id, w.name);
                        setWorlds((prev) => prev.filter((x) => x.name !== w.name));
                      }}
                      className="w-8 h-8 rounded-lg flex items-center justify-center text-zinc-400 hover:text-rose-400 hover:bg-rose-500/15"
                      title="Dünyayı Sil"
                    >
                      <Trash2 className="w-4 h-4" />
                    </button>
                  </div>
                ))}
              </div>
            )}
          </div>
        )}

        {activeTab === 'logs' && (
          <div className="flex flex-col h-[calc(100vh-225px)] gap-2.5">
            <div className="flex flex-wrap items-center justify-between gap-2 shrink-0">
              <div className="flex items-center gap-1.5">
                {(['all', 'warn', 'error'] as const).map((lvl) => (
                  <button
                    key={lvl}
                    onClick={() => setLogFilter(lvl)}
                    className={`h-8 px-3 rounded-lg text-[12px] font-medium border ${
                      logFilter === lvl
                        ? 'bg-accent/15 border-accent/45 text-accent'
                        : 'bg-surface border-borderSubtle text-zinc-300'
                    }`}
                  >
                    {lvl === 'all' ? 'Tümü' : lvl === 'warn' ? 'Uyarılar' : 'Hatalar'}
                  </button>
                ))}
                <input
                  type="text"
                  value={logSearch}
                  onChange={(e) => setLogSearch(e.target.value)}
                  placeholder="Kayıtta ara..."
                  className="h-8 px-2.5 rounded-lg bg-surface border border-borderSubtle text-[12px] text-white outline-none focus:border-accent selectable"
                />
              </div>
              <div className="flex items-center gap-2">
                <button
                  onClick={() => {
                    const txt = logs.length > 0 ? logs.map((l) => l.line).join('\n') : latestLogText;
                    onCopyText(txt, 'Kayıtlar kopyalandı');
                  }}
                  className="h-8 px-3 rounded-lg bg-surface hover:bg-surfaceHover border border-borderSubtle text-[12px] text-zinc-200 flex items-center gap-1.5"
                >
                  <Copy className="w-3.5 h-3.5" />
                  Kopyala
                </button>
                <button
                  onClick={() => window.moonweel.openProfileFolder(profile.id, 'logs')}
                  className="h-8 px-3 rounded-lg bg-surface hover:bg-surfaceHover border border-borderSubtle text-[12px] text-zinc-200 flex items-center gap-1.5"
                >
                  <FolderOpen className="w-3.5 h-3.5" />
                  latest.log
                </button>
              </div>
            </div>
            <div className="flex-1 rounded-xl bg-[#080d18] border border-borderSubtle p-3 overflow-y-auto font-mono text-[11.5px] leading-relaxed selectable">
              {displayLogs.length > 0 ? (
                displayLogs.map((l, i) => (
                  <div
                    key={i}
                    className={`whitespace-pre-wrap break-all ${
                      l.level === 'error'
                        ? 'text-rose-400'
                        : l.level === 'warn'
                        ? 'text-amber-300'
                        : l.line.startsWith('[Moonweel]')
                        ? 'text-accent'
                        : 'text-zinc-300'
                    }`}
                  >
                    {l.line}
                  </div>
                ))
              ) : latestLogText ? (
                <pre className="whitespace-pre-wrap break-all text-zinc-400 m-0">{latestLogText}</pre>
              ) : (
                <div className="text-zinc-500">
                  Henüz aktif oturum kaydı yok. Oyunu başlattığında canlı günlük burada akacak.
                </div>
              )}
              <div ref={logEndRef} />
            </div>
          </div>
        )}

        {activeTab === 'reward' && (
          <RewardView
            compact
            username={username}
            isRunningWithSession={isRunningWithSession}
            rewardStatus={rewardStatus}
            claiming={claimingReward}
            claimMessage={claimMessage}
            totalClaimed={totalClaimed}
            onClaim={onClaimReward}
            onRefresh={onRefreshReward}
            onLaunchOfficial={onLaunch}
          />
        )}
      </div>
    </div>
  );
};
