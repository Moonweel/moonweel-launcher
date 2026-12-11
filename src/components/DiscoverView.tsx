import React, { useEffect, useState } from 'react';
import {
  Search,
  Download,
  Check,
  ShieldAlert,
  Loader2,
  Compass,
  ChevronLeft,
  ChevronRight,
  Sparkles
} from 'lucide-react';
import { ContentItem, ContentType, ModrinthHit, Profile, formatDownloads, loaderLabel } from '../types';

interface DiscoverViewProps {
  profile: Profile;
  initialType: ContentType;
  installedItems: ContentItem[];
  crossMinorDefault: boolean;
  onToggleCrossMinor: (v: boolean) => void;
  onInstalled: () => void;
  onNotify: (kind: 'success' | 'error' | 'info', text: string) => void;
}

const PAGE_SIZE = 30;

const CATEGORIES_BY_TYPE: Record<ContentType, { id: string; label: string }[]> = {
  mod: [
    { id: '', label: 'Tümü' },
    { id: 'optimization', label: 'Optimizasyon / FPS' },
    { id: 'utility', label: 'Yardımcı' },
    { id: 'game-mechanics', label: 'Oyun İçi' },
    { id: 'decoration', label: 'Dekorasyon' },
    { id: 'social', label: 'Sosyal / Ses' },
    { id: 'equipment', label: 'Ekipman' },
    { id: 'adventure', label: 'Macera' },
    { id: 'library', label: 'Kütüphane' }
  ],
  resourcepack: [
    { id: '', label: 'Tümü' },
    { id: 'combat', label: 'PvP / Savaş' },
    { id: '16x', label: '16x' },
    { id: '32x', label: '32x' },
    { id: '64x', label: '64x' },
    { id: 'simplistic', label: 'Sade / FPS' },
    { id: 'tweaks', label: 'İnce Ayarlar' },
    { id: 'gui', label: 'GUI / Menü' },
    { id: 'utility', label: 'Yardımcı' },
    { id: 'realistic', label: 'Gerçekçi' }
  ],
  shader: [
    { id: '', label: 'Tümü' },
    { id: 'potato', label: 'Çok Düşük PC' },
    { id: 'low', label: 'Düşük' },
    { id: 'medium', label: 'Orta' },
    { id: 'high', label: 'Yüksek' },
    { id: 'vanilla-like', label: 'Vanilla Tarzı' },
    { id: 'semi-realistic', label: 'Yarı Gerçekçi' },
    { id: 'realistic', label: 'Gerçekçi' },
    { id: 'fantasy', label: 'Fantastik' }
  ]
};

const QUICK_RP_SEARCHES = ['PvP 16x', 'FPS Boost', 'Low Fire', 'Crystal PvP', 'Short Sword', 'Dark GUI', 'Clear Water'];
const QUICK_MOD_SEARCHES = ['FPS', 'PvP', 'HUD', 'Crosshair', 'Minimap', 'Voice', 'Zoom'];

export const DiscoverView: React.FC<DiscoverViewProps> = ({
  profile,
  initialType,
  installedItems,
  crossMinorDefault,
  onToggleCrossMinor,
  onInstalled,
  onNotify
}) => {
  const [projectType, setProjectType] = useState<ContentType>(initialType);
  const [query, setQuery] = useState('');
  const [debounced, setDebounced] = useState('');
  const [category, setCategory] = useState('');
  const [sort, setSort] = useState('downloads');
  const [pageIdx, setPageIdx] = useState(0);
  const [hits, setHits] = useState<ModrinthHit[]>([]);
  const [totalHits, setTotalHits] = useState(0);
  const [loading, setLoading] = useState(false);
  const [loadingMore, setLoadingMore] = useState(false);
  const [installingId, setInstallingId] = useState<string | null>(null);
  const [justInstalled, setJustInstalled] = useState<Set<string>>(new Set());

  useEffect(() => {
    setProjectType(initialType);
    setCategory('');
    setPageIdx(0);
  }, [initialType]);

  useEffect(() => {
    const t = setTimeout(() => {
      setDebounced(query);
      setPageIdx(0);
    }, 260);
    return () => clearTimeout(t);
  }, [query]);

  const fetchPage = async (offset: number, append: boolean) => {
    if (append) setLoadingMore(true);
    else setLoading(true);
    try {
      const res = await window.moonweel.searchModrinth({
        query: debounced,
        projectType,
        mcVersion: profile.mcVersion,
        loader: profile.loader,
        category: category || undefined,
        index: debounced.trim() && sort === 'downloads' ? 'relevance' : sort,
        limit: PAGE_SIZE,
        offset,
        crossMinor: projectType !== 'mod' && crossMinorDefault
      });
      if (res?.ok) {
        setTotalHits(Number(res.total_hits || 0));
        if (append) {
          setHits((prev) => {
            const seen = new Set(prev.map((x) => x.project_id));
            const next = [...prev];
            for (const h of res.hits || []) {
              if (!seen.has(h.project_id)) {
                seen.add(h.project_id);
                next.push(h);
              }
            }
            return next;
          });
        } else {
          setHits(res.hits || []);
        }
      } else {
        onNotify('error', res?.error || 'Modrinth araması başarısız.');
      }
    } finally {
      setLoading(false);
      setLoadingMore(false);
    }
  };

  useEffect(() => {
    fetchPage(pageIdx * PAGE_SIZE, false);
  }, [debounced, projectType, category, sort, pageIdx, profile.mcVersion, profile.loader, crossMinorDefault]);

  const isAlreadyInstalled = (hit: ModrinthHit) => {
    if (justInstalled.has(hit.project_id)) return true;
    const slug = hit.slug.toLowerCase();
    const title = hit.title.toLowerCase();
    return installedItems.some(
      (i) =>
        i.modId.toLowerCase() === slug ||
        i.filename.toLowerCase().includes(slug) ||
        i.displayName.toLowerCase() === title
    );
  };

  const handleInstall = async (hit: ModrinthHit) => {
    if (hit.blocked) return;
    if (hit.project_type === 'mod' && profile.loader === 'vanilla') {
      onNotify('error', 'Vanilla profile mod kurulamaz. Moonweel SMP (Fabric) profilini seçin.');
      return;
    }
    setInstallingId(hit.project_id);
    const res = await window.moonweel.installModrinth({
      profileId: profile.id,
      projectIdOrSlug: hit.project_id,
      projectType: hit.project_type,
      crossMinor: projectType !== 'mod' && crossMinorDefault
    });
    setInstallingId(null);
    if (res?.ok) {
      setJustInstalled((prev) => new Set(prev).add(hit.project_id));
      const extra = (res.installed?.length || 1) - 1;
      onNotify('success', `${hit.title} kuruldu${extra > 0 ? ` (+${extra} bağımlılık)` : ''}.`);
      onInstalled();
    } else {
      onNotify('error', res?.error || `${hit.title} kurulamadı.`);
    }
  };

  const categories = CATEGORIES_BY_TYPE[projectType];
  const quickTags = projectType === 'resourcepack' ? QUICK_RP_SEARCHES : projectType === 'mod' ? QUICK_MOD_SEARCHES : [];
  const totalPages = Math.max(1, Math.min(200, Math.ceil(totalHits / PAGE_SIZE)));
  const currentOffsetEnd = pageIdx * PAGE_SIZE + hits.length;
  const hasMore = currentOffsetEnd < totalHits;
  const typeWord = projectType === 'mod' ? 'mod' : projectType === 'resourcepack' ? 'doku paketi' : 'gölgelendirici';

  const quickPageNums = (() => {
    const start = Math.max(0, Math.min(pageIdx - 2, totalPages - 5));
    const end = Math.min(totalPages, start + 5);
    const arr: number[] = [];
    for (let i = start; i < end; i++) arr.push(i);
    return arr;
  })();

  return (
    <div className="h-full flex flex-col overflow-hidden p-5 gap-3">
      {/* Compact Header */}
      <div className="flex flex-wrap items-center justify-between gap-2.5 shrink-0">
        <div>
          <div className="flex items-center gap-2.5">
            <h1 className="text-[19px] font-extrabold text-white flex items-center gap-2">
              <Compass className="w-5 h-5 text-accent" />
              İçerik Keşfet
            </h1>
            {totalHits > 0 && (
              <span className="text-[11px] font-bold px-2.5 py-0.5 rounded-full bg-accent/15 border border-accent/35 text-accent tabular-nums">
                {totalHits.toLocaleString('tr-TR')} {typeWord}
              </span>
            )}
          </div>
          <p className="text-[11.5px] text-slate-400 mt-0.5">
            Hedef: <span className="text-slate-200 font-semibold">{profile.name}</span> ·{' '}
            {loaderLabel(profile.loader)}{' '}
            {projectType !== 'mod' && crossMinorDefault && profile.mcVersion.startsWith('1.21')
              ? '1.21.x (tümü)'
              : profile.mcVersion}
          </p>
        </div>

        <div className="flex items-center gap-1 p-1 rounded-xl bg-surface border border-borderSubtle">
          {(
            [
              { id: 'mod', label: 'Modlar' },
              { id: 'resourcepack', label: 'Doku Paketleri' },
              { id: 'shader', label: 'Gölgelendiriciler' }
            ] as { id: ContentType; label: string }[]
          ).map((t) => (
            <button
              key={t.id}
              onClick={() => {
                setProjectType(t.id);
                setCategory('');
                setPageIdx(0);
              }}
              className={`h-8 px-3 rounded-lg text-[12px] font-semibold transition-colors ${
                projectType === t.id ? 'mw-btn-primary text-white' : 'text-slate-300 hover:text-white'
              }`}
            >
              {t.label}
            </button>
          ))}
        </div>
      </div>

      {/* Search + Sort + Cross-Minor Toggle */}
      <div className="flex flex-wrap items-center gap-2 shrink-0">
        <div className="relative flex-1 min-w-[200px]">
          <Search className="w-4 h-4 text-slate-400 absolute left-3 top-1/2 -translate-y-1/2" />
          <input
            type="text"
            value={query}
            onChange={(e) => setQuery(e.target.value)}
            placeholder={
              projectType === 'resourcepack'
                ? '30.000+ doku paketinde ara... (ör: PvP 16x, Low Fire, Bare Bones)'
                : projectType === 'shader'
                ? 'Gölgelendirici ara... (ör: Complementary, MakeUp, BSL)'
                : '19.000+ modda ara... (ör: Sodium, Iris, Voice Chat, Crosshair)'
            }
            className="w-full h-9 pl-9 pr-3 rounded-xl bg-surface border border-borderSubtle focus:border-accent outline-none text-[12.5px] text-white placeholder:text-slate-500 selectable"
          />
        </div>

        {projectType !== 'mod' && profile.mcVersion.startsWith('1.21') && (
          <label className="h-9 px-3 rounded-xl bg-surface border border-borderSubtle flex items-center gap-2 text-[11.5px] font-medium text-slate-200 cursor-pointer shrink-0">
            <input
              type="checkbox"
              checked={crossMinorDefault}
              onChange={(e) => {
                onToggleCrossMinor(e.target.checked);
                setPageIdx(0);
              }}
              className="mw-check"
            />
            Tüm 1.21.x
          </label>
        )}

        <select
          value={sort}
          onChange={(e) => {
            setSort(e.target.value);
            setPageIdx(0);
          }}
          className="h-9 px-3 rounded-xl bg-surface border border-borderSubtle text-[12px] text-slate-200 outline-none focus:border-accent"
        >
          <option value="downloads">En Çok İndirilen</option>
          <option value="relevance">En İlgili</option>
          <option value="follows">En Popüler</option>
          <option value="updated">Yeni Güncellenen</option>
          <option value="newest">En Yeni</option>
        </select>
      </div>

      {/* Category Chips + Quick Search Pills */}
      <div className="flex flex-wrap items-center gap-1.5 shrink-0">
        {categories.map((c) => (
          <button
            key={c.id}
            onClick={() => {
              setCategory(c.id);
              setPageIdx(0);
            }}
            className={`h-7 px-2.5 rounded-full text-[11.5px] font-medium border transition-colors ${
              category === c.id
                ? 'bg-accent/15 border-accent text-accent font-semibold'
                : 'bg-surface border-borderSubtle text-slate-300 hover:bg-surfaceHover'
            }`}
          >
            {c.label}
          </button>
        ))}

        {quickTags.length > 0 && (
          <span className="h-4 w-px bg-borderSubtle mx-1" />
        )}
        {quickTags.map((tag) => (
          <button
            key={tag}
            onClick={() => {
              setQuery(query === tag ? '' : tag);
              setPageIdx(0);
            }}
            className={`h-7 px-2.5 rounded-full text-[11px] font-semibold inline-flex items-center gap-1 border transition-colors ${
              query.toLowerCase() === tag.toLowerCase()
                ? 'bg-purple-500/25 border-purple-400 text-purple-200'
                : 'bg-surface/60 border-borderSubtle/80 text-slate-400 hover:text-white hover:border-accent/50'
            }`}
          >
            <Sparkles className="w-2.5 h-2.5 text-accent" />
            {tag}
          </button>
        ))}
      </div>

      {/* Results List */}
      <div className="flex-1 overflow-y-auto space-y-2 pr-1">
        {loading ? (
          <div className="h-48 flex items-center justify-center text-slate-400 gap-2 text-[13px]">
            <Loader2 className="w-5 h-5 animate-spin text-accent" />
            Modrinth arşivinden getiriliyor...
          </div>
        ) : hits.length === 0 ? (
          <div className="rounded-xl bg-surface border border-borderSubtle py-12 text-center text-[13px] text-slate-400">
            Seçili filtrelerle eşleşen sonuç bulunamadı.
          </div>
        ) : (
          <>
            {hits.map((hit) => {
              const installed = isAlreadyInstalled(hit);
              const busy = installingId === hit.project_id;
              return (
                <div
                  key={hit.project_id}
                  className="rounded-xl bg-surface border border-borderSubtle hover:border-accent/45 p-3 flex items-center justify-between gap-4 transition-colors"
                >
                  <div className="flex items-start gap-3 min-w-0">
                    {hit.icon_url ? (
                      <img
                        src={hit.icon_url}
                        alt=""
                        loading="lazy"
                        className="w-11 h-11 rounded-xl object-cover bg-inputBg border border-borderSubtle shrink-0"
                      />
                    ) : (
                      <div className="w-11 h-11 rounded-xl bg-inputBg border border-borderSubtle flex items-center justify-center text-slate-400 font-bold text-[12px] shrink-0">
                        {hit.title.slice(0, 2).toUpperCase()}
                      </div>
                    )}
                    <div className="min-w-0">
                      <div className="flex items-center gap-2 flex-wrap">
                        <span className="text-[13.5px] font-bold text-white">{hit.title}</span>
                        <span className="text-[11px] text-slate-400">· {hit.author}</span>
                      </div>
                      <p className="text-[11.5px] text-slate-400 line-clamp-2 mt-0.5 leading-relaxed">
                        {hit.description}
                      </p>
                    </div>
                  </div>

                  <div className="flex flex-col items-end gap-1.5 shrink-0">
                    <span className="text-[11px] text-slate-400 font-mono">
                      {formatDownloads(hit.downloads)} indirme
                    </span>
                    {hit.blocked ? (
                      <span className="h-8 px-3 rounded-lg bg-rose-500/15 border border-rose-400/35 text-rose-300 text-[12px] font-semibold flex items-center gap-1.5">
                        <ShieldAlert className="w-3.5 h-3.5" />
                        Yasaklı
                      </span>
                    ) : installed ? (
                      <span className="h-8 px-3 rounded-lg bg-accent/15 border border-accent/35 text-accent text-[12px] font-semibold flex items-center gap-1.5">
                        <Check className="w-3.5 h-3.5" />
                        Kurulu
                      </span>
                    ) : (
                      <button
                        onClick={() => handleInstall(hit)}
                        disabled={busy}
                        className="h-8 px-3.5 rounded-lg mw-btn-primary text-[12px] font-bold flex items-center gap-1.5 disabled:opacity-55"
                      >
                        {busy ? <Loader2 className="w-3.5 h-3.5 animate-spin" /> : <Download className="w-3.5 h-3.5" />}
                        {busy ? 'İniyor' : 'Kur'}
                      </button>
                    )}
                  </div>
                </div>
              );
            })}

            {/* Load More + Page Navigation (access hundreds & thousands of items) */}
            <div className="pt-3 pb-2 flex flex-wrap items-center justify-between gap-3">
              <span className="text-[11.5px] text-slate-400 tabular-nums">
                Gösterilen: <strong className="text-white">{pageIdx * PAGE_SIZE + 1}–{currentOffsetEnd}</strong> /{' '}
                {totalHits.toLocaleString('tr-TR')}
              </span>

              {hasMore && (
                <button
                  onClick={() => fetchPage(currentOffsetEnd, true)}
                  disabled={loadingMore}
                  className="h-9 px-5 rounded-xl mw-btn-primary text-[12.5px] font-bold flex items-center gap-2 disabled:opacity-55"
                >
                  {loadingMore && <Loader2 className="w-3.5 h-3.5 animate-spin" />}
                  {loadingMore ? 'Yükleniyor...' : `Daha Fazla Yükle (+${PAGE_SIZE})`}
                </button>
              )}

              <div className="flex items-center gap-1">
                <button
                  onClick={() => setPageIdx((p) => Math.max(0, p - 1))}
                  disabled={pageIdx === 0}
                  className="w-8 h-8 rounded-lg bg-surface border border-borderSubtle flex items-center justify-center text-slate-300 hover:bg-surfaceHover disabled:opacity-35"
                  title="Önceki sayfa"
                >
                  <ChevronLeft className="w-4 h-4" />
                </button>
                {quickPageNums.map((n) => (
                  <button
                    key={n}
                    onClick={() => setPageIdx(n)}
                    className={`min-w-[32px] h-8 px-2 rounded-lg text-[12px] font-semibold border transition-colors ${
                      n === pageIdx
                        ? 'bg-accent/20 border-accent text-accent'
                        : 'bg-surface border-borderSubtle text-slate-300 hover:bg-surfaceHover'
                    }`}
                  >
                    {n + 1}
                  </button>
                ))}
                <button
                  onClick={() => setPageIdx((p) => Math.min(totalPages - 1, p + 1))}
                  disabled={pageIdx >= totalPages - 1}
                  className="w-8 h-8 rounded-lg bg-surface border border-borderSubtle flex items-center justify-center text-slate-300 hover:bg-surfaceHover disabled:opacity-35"
                  title="Sonraki sayfa"
                >
                  <ChevronRight className="w-4 h-4" />
                </button>
              </div>
            </div>
          </>
        )}
      </div>
    </div>
  );
};
