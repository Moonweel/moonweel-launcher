import React, { useEffect, useMemo, useState } from 'react';
import {
  Plus,
  Check,
  Trash2,
  Pencil,
  RotateCcw,
  Sparkles,
  Download,
  Loader2,
  Upload,
  MoveHorizontal,
  Shirt,
  Copy,
  X,
  CheckCircle2,
  AlertCircle,
  Search,
  RefreshCw,
  ChevronDown
} from 'lucide-react';
import { AccountType, SavedSkinItem, SkinVariant } from '../types';
import { SkinThumb, SkinViewer3D } from './SkinViewer3D';

interface SkinSelectorViewProps {
  username: string;
  accountType: AccountType;
  isRunningWithSession: boolean;
  skins: SavedSkinItem[];
  activeSkinId: string;
  pendingSkinId?: string;
  onRefresh: () => Promise<void>;
  onSelect: (skinId: string) => Promise<void>;
  onNotify: (kind: 'success' | 'error' | 'info', text: string) => void;
  onCopyText: (text: string, label?: string) => void;
}

interface DefaultSkinEntry {
  id: string;
  label: string;
  variant: SkinVariant;
  dataUrl?: string;
  lookup?: string;
}

interface CatalogCategory {
  id: string;
  label: string;
}

interface CatalogSkinEntry {
  id: string;
  name: string;
  sourceName: string;
  category: string;
  variant: SkinVariant;
  url: string;
  thumbUrl: string;
  sha256: string;
}

const FALLBACK_DEFAULTS: DefaultSkinEntry[] = [
  { id: 'def-steve', label: 'Steve', lookup: 'MHF_Steve', variant: 'classic' },
  { id: 'def-alex', label: 'Alex', lookup: 'MHF_Alex', variant: 'slim' }
];

const PAGE_STEP = 45;

export const SkinSelectorView: React.FC<SkinSelectorViewProps> = ({
  username,
  accountType,
  isRunningWithSession,
  skins,
  activeSkinId,
  pendingSkinId,
  onRefresh,
  onSelect,
  onNotify,
  onCopyText
}) => {
  const [rotX, setRotX] = useState(-6);
  const [rotY, setRotY] = useState(-22);
  const [autoSpin, setAutoSpin] = useState(false);
  const [dragging, setDragging] = useState(false);
  const [nickQuery, setNickQuery] = useState('');
  const [fetchingNick, setFetchingNick] = useState(false);
  const [addingDefId, setAddingDefId] = useState<string | null>(null);
  const [applying, setApplying] = useState(false);
  const [applyBanner, setApplyBanner] = useState<{ kind: 'success' | 'error'; text: string } | null>(null);
  const [editingSkin, setEditingSkin] = useState<SavedSkinItem | null>(null);
  const [editName, setEditName] = useState('');
  const [editVariant, setEditVariant] = useState<SkinVariant>('classic');
  const [defaultSkins, setDefaultSkins] = useState<DefaultSkinEntry[]>(FALLBACK_DEFAULTS);
  const [catalogCats, setCatalogCats] = useState<CatalogCategory[]>([]);
  const [catalogSkins, setCatalogSkins] = useState<CatalogSkinEntry[]>([]);
  const [loadingCatalog, setLoadingCatalog] = useState(true);
  const [catFilter, setCatFilter] = useState<string>('all');
  const [catalogQuery, setCatalogQuery] = useState('');
  const [visibleCount, setVisibleCount] = useState(PAGE_STEP);
  const [addingCatId, setAddingCatId] = useState<string | null>(null);
  const [previewOverride, setPreviewOverride] = useState<{ src: string; variant: SkinVariant } | null>(null);
  const [showDefaults, setShowDefaults] = useState(false);

  const loadCatalog = (force = false) => {
    setLoadingCatalog(true);
    window.moonweel
      .getSkinCatalog?.(force)
      .then((r: any) => {
        if (r?.ok && Array.isArray(r.skins)) {
          setCatalogCats(r.categories || []);
          setCatalogSkins(r.skins);
        }
      })
      .catch(() => {})
      .finally(() => setLoadingCatalog(false));
  };

  useEffect(() => {
    window.moonweel
      .listDefaultSkins?.()
      .then((r: any) => {
        if (r?.ok && Array.isArray(r.skins) && r.skins.length > 0) setDefaultSkins(r.skins);
      })
      .catch(() => {});
    loadCatalog(false);
  }, []);

  const filteredCatalog = useMemo(() => {
    const q = catalogQuery.trim().toLowerCase();
    return catalogSkins.filter((s) => {
      if (catFilter !== 'all' && s.category !== catFilter) return false;
      if (!q) return true;
      return s.name.toLowerCase().includes(q) || s.sourceName.toLowerCase().includes(q);
    });
  }, [catalogSkins, catFilter, catalogQuery]);

  const catCounts = useMemo(() => {
    const m: Record<string, number> = {};
    for (const s of catalogSkins) m[s.category] = (m[s.category] || 0) + 1;
    return m;
  }, [catalogSkins]);

  const savedBySource = useMemo(() => {
    const m = new Map<string, SavedSkinItem>();
    for (const s of skins) {
      if (s.sourceName) m.set(s.sourceName.toLowerCase(), s);
    }
    return m;
  }, [skins]);

  useEffect(() => {
    if (!autoSpin) return;
    let raf = 0;
    let last = performance.now();
    const isActive = () => !document.hidden && document.hasFocus();
    const tick = (now: number) => {
      if (!isActive()) {
        raf = 0;
        return;
      }
      const dt = Math.min(0.1, (now - last) / 1000);
      last = now;
      setRotY((y) => (y + dt * 42) % 360);
      raf = requestAnimationFrame(tick);
    };
    const sync = () => {
      if (isActive() && !raf) {
        last = performance.now();
        raf = requestAnimationFrame(tick);
      } else if (!isActive() && raf) {
        cancelAnimationFrame(raf);
        raf = 0;
      }
    };
    sync();
    document.addEventListener('visibilitychange', sync);
    window.addEventListener('focus', sync);
    window.addEventListener('blur', sync);
    return () => {
      if (raf) cancelAnimationFrame(raf);
      document.removeEventListener('visibilitychange', sync);
      window.removeEventListener('focus', sync);
      window.removeEventListener('blur', sync);
    };
  }, [autoSpin]);

  const activeSkin = skins.find((s) => s.id === activeSkinId) || skins[0] || null;
  const fallbackSrc = username
    ? `https://minotar.net/skin/${encodeURIComponent(username)}`
    : 'https://minotar.net/skin/MHF_Steve';
  const viewerSrc = previewOverride?.src || activeSkin?.dataUrl || fallbackSrc;
  const viewerVariant: SkinVariant = previewOverride?.variant || activeSkin?.variant || 'classic';

  const showApplyFeedback = (
    apply: { ok?: boolean; queued?: boolean; message?: string; error?: string } | undefined,
    fallbackSuccess: string
  ) => {
    if (apply?.ok) {
      const msg = apply.message || fallbackSuccess;
      setApplyBanner({ kind: 'success', text: msg });
      onNotify(apply.queued ? 'info' : 'success', msg);
    } else if (apply?.error) {
      setApplyBanner({ kind: 'error', text: apply.error });
      onNotify('info', `${fallbackSuccess} (${apply.error})`);
    } else {
      setApplyBanner(null);
      onNotify('success', fallbackSuccess);
    }
  };

  const handlePickCatalogSkin = async (entry: CatalogSkinEntry) => {
    setPreviewOverride({ src: entry.url, variant: entry.variant });
    setApplyBanner(null);
    const existing = savedBySource.get(entry.sourceName.toLowerCase());
    if (existing) {
      await onSelect(existing.id);
      const ap = await window.moonweel.applySkin(existing.id);
      showApplyFeedback(ap, `"${entry.name}" seçildi.`);
      setPreviewOverride(null);
      return;
    }
    if (addingCatId) return;
    setAddingCatId(entry.id);
    const r = await window.moonweel.addSkinFromCatalog(entry.id);
    setAddingCatId(null);
    if (r?.ok) {
      await onRefresh();
      setPreviewOverride(null);
      showApplyFeedback(r.apply, `"${entry.name}" kaydedildi.`);
    } else {
      setPreviewOverride(null);
      onNotify('error', r?.error || `${entry.name} yüklenemedi.`);
    }
  };

  const handlePickFiles = async () => {
    const r = await window.moonweel.pickSkinFiles();
    if (r?.added > 0) {
      await onRefresh();
      showApplyFeedback(r.apply, `${r.added} skin eklendi.`);
    }
    if (r?.errors?.length) {
      setApplyBanner({ kind: 'error', text: r.errors[0] });
      onNotify('error', r.errors[0]);
    }
  };

  const readFileAsDataUrl = (file: File): Promise<string> =>
    new Promise((resolve, reject) => {
      const fr = new FileReader();
      fr.onload = () => resolve(String(fr.result || ''));
      fr.onerror = () => reject(new Error('Dosya okunamadı.'));
      fr.readAsDataURL(file);
    });

  const handleDrop = async (e: React.DragEvent) => {
    e.preventDefault();
    setDragging(false);
    const files = Array.from(e.dataTransfer.files || []);
    if (files.length === 0) return;
    const paths = files.map((f) => window.moonweel.getPathForFile(f)).filter(Boolean);
    if (paths.length > 0) {
      const r = await window.moonweel.addSkinFiles(paths);
      if (r?.added > 0) {
        await onRefresh();
        showApplyFeedback(r.apply, `${r.added} skin eklendi.`);
      }
      if (r?.errors?.length) {
        setApplyBanner({ kind: 'error', text: r.errors[0] });
        onNotify('error', r.errors[0]);
      }
      return;
    }
    // Fallback when dragging directly from a browser or virtual folder without a local disk path
    let added = 0;
    let lastApply: any;
    let firstErr = '';
    for (const file of files) {
      try {
        const dataUrl = await readFileAsDataUrl(file);
        const cleanName = (file.name || 'Özel Skin').replace(/\.(png|webp|jpe?g|bmp)$/i, '');
        const r = await window.moonweel.addSkinDataUrl(dataUrl, cleanName, 'classic');
        if (r?.ok) {
          added++;
          lastApply = r.apply;
        } else if (!firstErr) {
          firstErr = r?.error || 'Skin yüklenemedi.';
        }
      } catch (err: any) {
        if (!firstErr) firstErr = String(err?.message || 'Skin okunamadı.');
      }
    }
    if (added > 0) {
      await onRefresh();
      showApplyFeedback(lastApply, `${added} skin eklendi.`);
    }
    if (firstErr) {
      setApplyBanner({ kind: 'error', text: firstErr });
      onNotify('error', firstErr);
    }
  };

  const handleFetchByNick = async (e: React.FormEvent) => {
    e.preventDefault();
    const q = nickQuery.trim();
    if (!q) return;
    setFetchingNick(true);
    const r = await window.moonweel.addSkinByName(q, 'classic');
    setFetchingNick(false);
    if (r?.ok) {
      setNickQuery('');
      await onRefresh();
      showApplyFeedback(r.apply, `"${q}" skini kaydedildi!`);
    } else {
      setApplyBanner({ kind: 'error', text: r?.error || 'Skin indirilemedi.' });
      onNotify('error', r?.error || 'Skin indirilemedi.');
    }
  };

  const handlePickDefault = async (def: DefaultSkinEntry) => {
    const existing = skins.find((s) => s.name.toLowerCase() === def.label.toLowerCase());
    if (existing) {
      await onSelect(existing.id);
      const ap = await window.moonweel.applySkin(existing.id);
      showApplyFeedback(ap, `${def.label} seçildi.`);
      return;
    }
    setAddingDefId(def.id);
    const r = def.dataUrl
      ? await window.moonweel.addSkinDataUrl(def.dataUrl, def.label, def.variant)
      : await window.moonweel.addSkinByName(def.lookup || 'MHF_Steve', def.variant, def.label);
    setAddingDefId(null);
    if (r?.ok) {
      await onRefresh();
      showApplyFeedback(r.apply, `${def.label} seçildi.`);
    } else {
      onNotify('error', r?.error || `${def.label} yüklenemedi.`);
    }
  };

  const handleApplyLive = async () => {
    if (!activeSkin) {
      onNotify('info', 'Önce bir skin ekle veya listeden seç.');
      return;
    }
    setApplying(true);
    setApplyBanner(null);
    const r = await window.moonweel.applySkin(activeSkin.id);
    setApplying(false);
    if (r?.ok) {
      const msg = r.message || 'Skin başarıyla uygulandı!';
      setApplyBanner({ kind: 'success', text: msg });
      onNotify('success', msg);
    } else {
      const msg = r?.error || 'Skin uygulanamadı.';
      setApplyBanner({ kind: 'error', text: msg });
    }
  };

  const openEditor = (s: SavedSkinItem) => {
    setEditingSkin(s);
    setEditName(s.name);
    setEditVariant(s.variant);
  };

  const saveEditor = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!editingSkin) return;
    await window.moonweel.updateSkin(editingSkin.id, { name: editName.trim(), variant: editVariant });
    setEditingSkin(null);
    await onRefresh();
    onNotify('success', 'Skin güncellendi.');
  };

  const handleDelete = async (s: SavedSkinItem) => {
    await window.moonweel.deleteSkin(s.id);
    await onRefresh();
    onNotify('info', `"${s.name}" silindi.`);
  };

  return (
    <div
      className="h-full flex overflow-hidden relative"
      onDragOver={(e) => {
        e.preventDefault();
        setDragging(true);
      }}
      onDragLeave={(e) => {
        if (e.currentTarget.contains(e.relatedTarget as Node)) return;
        setDragging(false);
      }}
      onDrop={handleDrop}
    >
      {dragging && (
        <div className="absolute inset-3 z-30 rounded-2xl border-2 border-dashed border-accent bg-[#081328]/90 backdrop-blur-sm flex flex-col items-center justify-center pointer-events-none">
          <Upload className="w-10 h-10 text-accent mb-2" />
          <div className="text-lg font-bold text-white mw-keep-white">Skin PNG dosyasını bırak</div>
          <div className="text-sm text-slate-300 mt-0.5">64×64 veya 64×32 Minecraft skin dosyaları desteklenir</div>
        </div>
      )}

      {/* Left Column: Live 3D Interactive Minecraft Model */}
      <div className="w-[274px] shrink-0 border-r border-borderSubtle/80 bg-panel/45 flex flex-col items-center justify-between p-5">
        <div className="w-full flex items-center justify-between">
          <h1 className="text-[17px] font-extrabold text-white flex items-center gap-2">
            <Shirt className="w-4 h-4 text-accent" />
            Skin seçici
          </h1>
          <span className="text-[10.5px] font-semibold px-2 py-0.5 rounded-md bg-surface border border-borderSubtle text-slate-300">
            {viewerVariant === 'slim' ? 'Slim (3px)' : 'Classic (4px)'}
          </span>
        </div>

        <div className="flex flex-col items-center my-auto">
          <SkinViewer3D
            src={viewerSrc}
            variant={viewerVariant}
            username={username || 'Oyuncu'}
            rotX={rotX}
            rotY={rotY}
            onRotate={(rx, ry) => {
              setAutoSpin(false);
              setRotX(rx);
              setRotY(ry);
            }}
          />

          <div className="flex items-center gap-1.5 text-[11.5px] text-slate-400 mt-1">
            <MoveHorizontal className="w-3.5 h-3.5" />
            Sürükle ve döndür
          </div>

          <div className="flex items-center gap-1.5 mt-2.5">
            <button
              type="button"
              onClick={() => {
                setAutoSpin(false);
                setRotX(-6);
                setRotY(-22);
              }}
              className="h-7 px-2.5 rounded-lg bg-surface hover:bg-surfaceHover border border-borderSubtle text-[11px] font-medium text-slate-200"
            >
              Ön
            </button>
            <button
              type="button"
              onClick={() => {
                setAutoSpin(false);
                setRotX(-6);
                setRotY(158);
              }}
              className="h-7 px-2.5 rounded-lg bg-surface hover:bg-surfaceHover border border-borderSubtle text-[11px] font-medium text-slate-200"
            >
              Arka
            </button>
            <button
              type="button"
              onClick={() => setAutoSpin((v) => !v)}
              className={`h-7 px-2.5 rounded-lg border text-[11px] font-medium inline-flex items-center gap-1 transition-colors ${
                autoSpin
                  ? 'bg-accent/20 border-accent text-accent'
                  : 'bg-surface hover:bg-surfaceHover border-borderSubtle text-slate-200'
              }`}
              title="Otomatik döndür"
            >
              <RotateCcw className="w-3 h-3" />
              Döndür
            </button>
          </div>
        </div>

        <div className="w-full space-y-2">
          {!activeSkin && username ? (
            <button
              type="button"
              disabled={fetchingNick}
              onClick={async () => {
                setFetchingNick(true);
                const r = await window.moonweel.addSkinByName(username, 'classic');
                setFetchingNick(false);
                if (r?.ok) {
                  setApplyBanner(null);
                  await onRefresh();
                  onNotify('success', `${username} skini kaydedildi.`);
                } else {
                  onNotify('error', r?.error || 'Skin indirilemedi.');
                }
              }}
              className="w-full h-10 rounded-xl mw-btn-primary text-[12.5px] font-bold flex items-center justify-center gap-2 disabled:opacity-45 px-3"
            >
              {fetchingNick ? <Loader2 className="w-4 h-4 animate-spin" /> : <Plus className="w-4 h-4 shrink-0" />}
              <span className="truncate">Kendi Skinimi ({username}) Kaydet</span>
            </button>
          ) : (
            <button
              type="button"
              onClick={handleApplyLive}
              disabled={applying || !activeSkin}
              className="w-full h-10 rounded-xl mw-btn-primary text-[13px] font-bold flex items-center justify-center gap-2 disabled:opacity-45"
            >
              {applying ? <Loader2 className="w-4 h-4 animate-spin" /> : <Sparkles className="w-4 h-4" />}
              {applying
                ? 'Uygulanıyor...'
                : accountType === 'microsoft'
                ? 'Mojang Hesabına Yükle'
                : 'Moonweel SMP’de Uygula'}
            </button>
          )}

          {activeSkin && (
            <div className="flex gap-1.5">
              <button
                type="button"
                onClick={() => openEditor(activeSkin)}
                className="flex-1 h-8 rounded-lg bg-surface hover:bg-surfaceHover border border-borderSubtle text-[11.5px] font-semibold text-slate-200 flex items-center justify-center gap-1.5"
              >
                <Pencil className="w-3 h-3" />
                Skini düzenle
              </button>
              {activeSkin.sourceName && accountType === 'offline' && (
                <button
                  type="button"
                  onClick={() => onCopyText(`/skin ${activeSkin.sourceName}`, '/skin komutu kopyalandı')}
                  className="h-8 px-2.5 rounded-lg bg-surface hover:bg-surfaceHover border border-borderSubtle text-[11px] text-slate-300 flex items-center gap-1"
                  title={`/skin ${activeSkin.sourceName} kopyala`}
                >
                  <Copy className="w-3 h-3" />
                  /skin
                </button>
              )}
            </div>
          )}

          <p className="text-[10.5px] text-slate-400 text-center leading-snug">
            {accountType === 'microsoft'
              ? 'Microsoft (Premium) skinin resmi Mojang profiline işlenir.'
              : pendingSkinId && activeSkin && pendingSkinId === activeSkin.id
              ? 'Sırada — Moonweel SMP’ye girdiğinde otomatik uygulanacak.'
              : isRunningWithSession
              ? 'Oturum aktif — skin yüklediğinde veya tıkladığında SMP’de anında değişir.'
              : 'Skin yüklediğinde sıraya alınır, SMP’ye girince otomatik uygulanır.'}
          </p>
        </div>
      </div>

      {/* Right Column: Saved Skins + Import by Nick + Default Skins */}
      <div className="flex-1 overflow-y-auto p-6 space-y-6">
        {/* Import by Minecraft username */}
        <div className="flex flex-wrap items-center justify-between gap-3">
          <div>
            <div className="text-[14px] font-bold text-white">İsimden skin çek veya görsel yükle</div>
            <div className="text-[11.5px] text-slate-400">
              64×64, 64×32 ve HD (128×128+) PNG / WebP / JPG skinler otomatik dönüştürülür ve SMP’ye uygulanır.
            </div>
          </div>
          <div className="flex items-center gap-2 flex-wrap">
            <button
              type="button"
              onClick={handlePickFiles}
              className="h-9 px-3.5 rounded-xl bg-surface hover:bg-surfaceHover border border-accent/45 text-[12px] font-bold text-white flex items-center gap-1.5 transition-colors"
            >
              <Upload className="w-3.5 h-3.5 text-accent" />
              PNG Yükle
            </button>
            <form onSubmit={handleFetchByNick} className="flex items-center gap-2">
              <input
                type="text"
                value={nickQuery}
                onChange={(e) => setNickQuery(e.target.value)}
                placeholder="Oyuncu adı (ör: Dream)"
                maxLength={20}
                className="w-[180px] h-9 px-3 rounded-xl bg-surface border border-borderSubtle focus:border-accent outline-none text-[12.5px] text-white placeholder:text-slate-500 selectable"
              />
              <button
                type="submit"
                disabled={fetchingNick || !nickQuery.trim()}
                className="h-9 px-3.5 rounded-xl mw-btn-primary text-[12px] font-bold flex items-center gap-1.5 disabled:opacity-45"
              >
                {fetchingNick ? <Loader2 className="w-3.5 h-3.5 animate-spin" /> : <Download className="w-3.5 h-3.5" />}
                Çek
              </button>
            </form>
          </div>
        </div>

        {applyBanner && (
          <div
            className={`rounded-xl px-4 py-2.5 text-[12px] flex items-center gap-2 border ${
              applyBanner.kind === 'success'
                ? 'bg-emerald-500/15 border-emerald-400/40 text-emerald-200'
                : 'bg-amber-500/15 border-amber-400/40 text-amber-200'
            }`}
          >
            {applyBanner.kind === 'success' ? (
              <CheckCircle2 className="w-4 h-4 text-emerald-400 shrink-0" />
            ) : (
              <AlertCircle className="w-4 h-4 text-amber-400 shrink-0" />
            )}
            <span>{applyBanner.text}</span>
          </div>
        )}

        {/* Saved Skins Grid */}
        <section>
          <div className="flex items-center justify-between mb-3">
            <h2 className="text-[13.5px] font-bold text-slate-200">
              Kayıtlı skinler ({skins.length})
            </h2>
            {username && !skins.some((s) => s.sourceName?.toLowerCase() === username.toLowerCase()) && (
              <button
                type="button"
                onClick={async () => {
                  setFetchingNick(true);
                  const r = await window.moonweel.addSkinByName(username, 'classic');
                  setFetchingNick(false);
                  if (r?.ok) {
                    await onRefresh();
                    onNotify('success', `${username} skini eklendi.`);
                  }
                }}
                className="text-[11.5px] font-semibold text-accent hover:underline"
              >
                + Kendi skinimi ({username}) kaydet
              </button>
            )}
          </div>

          <div className="grid grid-cols-3 lg:grid-cols-4 xl:grid-cols-5 gap-3">
            {/* Dashed Add Skin Card */}
            <button
              type="button"
              onClick={handlePickFiles}
              className="h-[188px] rounded-2xl border-2 border-dashed border-borderSubtle hover:border-accent/65 bg-surface/35 hover:bg-accent/10 flex flex-col items-center justify-center gap-1.5 text-slate-300 hover:text-accent transition-all px-2 text-center"
            >
              <Plus className="w-6 h-6" />
              <span className="text-[12.5px] font-bold">Skin ekle</span>
              <span className="text-[10.5px] text-slate-500">Sürükle ve bırak</span>
            </button>

            {skins.map((s) => {
              const selected = activeSkin?.id === s.id;
              return (
                <div
                  key={s.id}
                  onClick={() => {
                    onSelect(s.id);
                    setApplyBanner(null);
                  }}
                  className={`group relative h-[188px] rounded-2xl border p-3 flex flex-col items-center justify-between cursor-pointer transition-all ${
                    selected
                      ? 'bg-accent/15 border-accent ring-1 ring-accent/40'
                      : 'bg-surface border-borderSubtle hover:bg-surfaceHover hover:border-slate-500'
                  }`}
                >
                  {selected && (
                    <span className="absolute top-2.5 right-2.5 w-5 h-5 rounded-full mw-btn-primary flex items-center justify-center">
                      <Check className="w-3 h-3 stroke-[3]" />
                    </span>
                  )}

                  <div className="absolute top-2 left-2 flex flex-col gap-1 opacity-0 group-hover:opacity-100 transition-opacity">
                    <button
                      type="button"
                      onClick={(e) => {
                        e.stopPropagation();
                        openEditor(s);
                      }}
                      className="w-6 h-6 rounded-md bg-black/55 hover:bg-black/80 text-white flex items-center justify-center"
                      title="Düzenle"
                    >
                      <Pencil className="w-3 h-3" />
                    </button>
                    <button
                      type="button"
                      onClick={(e) => {
                        e.stopPropagation();
                        handleDelete(s);
                      }}
                      className="w-6 h-6 rounded-md bg-black/55 hover:bg-rose-600 text-white flex items-center justify-center"
                      title="Sil"
                    >
                      <Trash2 className="w-3 h-3" />
                    </button>
                  </div>

                  <div className="flex-1 flex items-center justify-center">
                    <SkinThumb src={s.dataUrl} variant={s.variant} height={126} />
                  </div>
                  <div className="w-full text-center truncate text-[11.5px] font-semibold text-white pt-1">
                    {s.name}
                  </div>
                </div>
              );
            })}
          </div>
        </section>

        {/* Curated 300+ Moonweel Skin Library */}
        <section className="space-y-3" data-testid="skin-library-section">
          <div className="flex flex-wrap items-center justify-between gap-2.5">
            <div className="flex items-center gap-2">
              <h2 className="text-[14px] font-extrabold text-white">
                Skin Kütüphanesi
              </h2>
              <span
                data-testid="skin-library-count"
                className="text-[10.5px] font-bold px-2 py-0.5 rounded-full bg-accent/15 border border-accent/40 text-accent tabular-nums"
              >
                {catalogSkins.length} skin
              </span>
            </div>
            <div className="relative w-[220px]">
              <Search className="w-3.5 h-3.5 text-slate-400 absolute left-3 top-1/2 -translate-y-1/2" />
              <input
                type="text"
                data-testid="skin-library-search"
                value={catalogQuery}
                onChange={(e) => {
                  setCatalogQuery(e.target.value);
                  setVisibleCount(PAGE_STEP);
                }}
                placeholder="Kütüphanede ara..."
                className="w-full h-8 pl-8 pr-7 rounded-xl bg-surface border border-borderSubtle focus:border-accent outline-none text-[12px] text-white placeholder:text-slate-500 selectable"
              />
              {catalogQuery && (
                <button
                  type="button"
                  onClick={() => {
                    setCatalogQuery('');
                    setVisibleCount(PAGE_STEP);
                  }}
                  className="absolute right-2 top-1/2 -translate-y-1/2 text-slate-400 hover:text-white"
                >
                  <X className="w-3.5 h-3.5" />
                </button>
              )}
            </div>
          </div>

          {catalogCats.length > 0 && (
            <div className="flex flex-wrap items-center gap-1.5">
              <button
                type="button"
                onClick={() => {
                  setCatFilter('all');
                  setVisibleCount(PAGE_STEP);
                }}
                className={`h-7 px-2.5 rounded-full text-[11px] font-semibold border transition-colors ${
                  catFilter === 'all'
                    ? 'bg-accent/20 border-accent/60 text-accent font-bold'
                    : 'bg-surface border-borderSubtle text-slate-300 hover:bg-surfaceHover'
                }`}
              >
                Tümü ({catalogSkins.length})
              </button>
              {catalogCats.map((c) => {
                const cnt = catCounts[c.id] || 0;
                if (cnt === 0) return null;
                const on = catFilter === c.id;
                return (
                  <button
                    key={c.id}
                    type="button"
                    data-testid={`skin-cat-${c.id}`}
                    onClick={() => {
                      setCatFilter(c.id);
                      setVisibleCount(PAGE_STEP);
                    }}
                    className={`h-7 px-2.5 rounded-full text-[11px] font-semibold border transition-colors ${
                      on
                        ? 'bg-accent/20 border-accent/60 text-accent font-bold'
                        : 'bg-surface border-borderSubtle text-slate-300 hover:bg-surfaceHover'
                    }`}
                  >
                    {c.label} ({cnt})
                  </button>
                );
              })}
            </div>
          )}

          {loadingCatalog ? (
            <div className="h-[180px] rounded-2xl bg-surface border border-borderSubtle flex items-center justify-center gap-2 text-[12.5px] text-slate-400">
              <Loader2 className="w-4 h-4 animate-spin text-accent" />
              Skin kütüphanesi yükleniyor...
            </div>
          ) : catalogSkins.length === 0 ? (
            <div className="h-[140px] rounded-2xl bg-surface border border-borderSubtle flex flex-col items-center justify-center gap-2 text-[12px] text-slate-400">
              <span>Skin kütüphanesi alınamadı. İnternet bağlantını kontrol et.</span>
              <button
                type="button"
                onClick={() => loadCatalog(true)}
                className="h-7 px-3 rounded-lg mw-btn-primary text-[11px] font-bold inline-flex items-center gap-1"
              >
                <RefreshCw className="w-3 h-3" />
                Tekrar Dene
              </button>
            </div>
          ) : filteredCatalog.length === 0 ? (
            <div className="py-10 rounded-2xl bg-surface border border-borderSubtle text-center text-[12.5px] text-slate-400">
              “{catalogQuery}” ile eşleşen skin bulunamadı. Üstteki kutudan istediğin Minecraft nickiyle doğrudan çekebilirsin.
            </div>
          ) : (
            <>
              <div className="grid grid-cols-3 sm:grid-cols-4 lg:grid-cols-5 xl:grid-cols-6 gap-2.5">
                {filteredCatalog.slice(0, visibleCount).map((entry) => {
                  const saved = savedBySource.get(entry.sourceName.toLowerCase());
                  const isActive = Boolean(saved && activeSkin?.id === saved.id);
                  const busy = addingCatId === entry.id;
                  return (
                    <button
                      key={entry.id}
                      type="button"
                      data-testid={`catalog-skin-${entry.id}`}
                      disabled={busy}
                      onClick={() => handlePickCatalogSkin(entry)}
                      className={`group relative h-[156px] rounded-2xl border p-2.5 flex flex-col items-center justify-between transition-all disabled:cursor-wait ${
                        isActive
                          ? 'bg-accent/15 border-accent ring-1 ring-accent/40'
                          : 'bg-surface hover:bg-surfaceHover border-borderSubtle hover:border-accent/55'
                      }`}
                    >
                      {isActive ? (
                        <span className="absolute top-2 right-2 w-4 h-4 rounded-full mw-btn-primary flex items-center justify-center">
                          <Check className="w-2.5 h-2.5 stroke-[3]" />
                        </span>
                      ) : saved ? (
                        <span className="absolute top-1.5 right-1.5 text-[8.5px] font-bold px-1.5 py-px rounded bg-emerald-500/20 text-emerald-300 border border-emerald-400/30">
                          Kayıtlı
                        </span>
                      ) : null}

                      <div className="flex-1 flex items-center justify-center">
                        {busy ? (
                          <Loader2 className="w-5 h-5 animate-spin text-accent" />
                        ) : (
                          <img
                            src={entry.thumbUrl}
                            alt={entry.name}
                            loading="lazy"
                            style={{ imageRendering: 'pixelated' }}
                            className="h-[104px] w-auto object-contain drop-shadow-[0_6px_10px_rgba(0,0,0,0.45)] transition-transform duration-150 group-hover:scale-105"
                          />
                        )}
                      </div>
                      <div className="w-full text-center truncate text-[11px] font-semibold text-slate-200 group-hover:text-white">
                        {entry.name}
                      </div>
                    </button>
                  );
                })}
              </div>

              {visibleCount < filteredCatalog.length && (
                <div className="flex items-center justify-center gap-2 pt-1">
                  <button
                    type="button"
                    onClick={() => setVisibleCount((n) => n + 60)}
                    className="h-9 px-5 rounded-xl bg-surface hover:bg-surfaceHover border border-borderSubtle hover:border-accent/50 text-[12px] font-bold text-white transition-colors"
                  >
                    Daha fazla göster ({filteredCatalog.length - visibleCount} kaldı)
                  </button>
                  <button
                    type="button"
                    onClick={() => setVisibleCount(filteredCatalog.length)}
                    className="h-9 px-4 rounded-xl bg-accent/15 hover:bg-accent/25 border border-accent/40 text-[12px] font-bold text-accent transition-colors"
                  >
                    Hepsini Göster ({filteredCatalog.length})
                  </button>
                </div>
              )}
            </>
          )}
        </section>

        {/* Official Mojang Starter Skins (Collapsible so 300+ library shines first) */}
        <section>
          <button
            type="button"
            onClick={() => setShowDefaults((v) => !v)}
            className="flex items-center gap-1.5 text-[13px] font-bold text-slate-300 hover:text-white mb-2.5 transition-colors"
          >
            <ChevronDown className={`w-4 h-4 transition-transform ${showDefaults ? 'rotate-180' : '-rotate-90'}`} />
            Resmi Mojang varsayılan skinleri ({defaultSkins.length})
          </button>
          {showDefaults && (
            <div className="grid grid-cols-3 lg:grid-cols-5 xl:grid-cols-6 gap-2.5">
              {defaultSkins.map((def) => {
                const busy = addingDefId === def.id;
                const thumbSrc = def.dataUrl || `https://minotar.net/skin/${encodeURIComponent(def.lookup || 'MHF_Steve')}`;
                return (
                  <button
                    key={def.id}
                    type="button"
                    disabled={busy}
                    onClick={() => handlePickDefault(def)}
                    className="relative h-[156px] rounded-2xl bg-surface hover:bg-surfaceHover border border-borderSubtle hover:border-accent/50 p-2.5 flex flex-col items-center justify-between transition-all disabled:opacity-60"
                  >
                    <div className="flex-1 flex items-center justify-center">
                      {busy ? (
                        <Loader2 className="w-5 h-5 animate-spin text-accent" />
                      ) : (
                        <SkinThumb src={thumbSrc} variant={def.variant} height={104} />
                      )}
                    </div>
                    <div className="text-[11px] font-semibold text-slate-200">{def.label}</div>
                  </button>
                );
              })}
            </div>
          )}
        </section>
      </div>

      {/* Edit Skin Name / Arm Model Modal */}
      {editingSkin && (
        <div className="fixed inset-0 z-50 bg-black/70 backdrop-blur-sm flex items-center justify-center p-4">
          <div className="w-full max-w-[360px] rounded-2xl bg-surface border border-borderSubtle shadow-2xl overflow-hidden">
            <div className="flex items-center justify-between px-4 py-3.5 border-b border-borderSubtle">
              <h3 className="text-[14.5px] font-bold text-white">Skini Düzenle</h3>
              <button onClick={() => setEditingSkin(null)} className="text-slate-400 hover:text-white">
                <X className="w-4 h-4" />
              </button>
            </div>
            <form onSubmit={saveEditor} className="p-4 space-y-4">
              <div>
                <label className="block text-[12px] font-medium text-slate-300 mb-1.5">Skin Adı</label>
                <input
                  type="text"
                  value={editName}
                  onChange={(e) => setEditName(e.target.value)}
                  maxLength={32}
                  className="w-full h-9 px-3 rounded-xl bg-inputBg border border-borderSubtle focus:border-accent outline-none text-[13px] text-white selectable"
                />
              </div>
              <div>
                <label className="block text-[12px] font-medium text-slate-300 mb-1.5">Kol Modeli</label>
                <div className="grid grid-cols-2 gap-2">
                  {(
                    [
                      { id: 'classic', label: 'Classic (Geniş · 4px)' },
                      { id: 'slim', label: 'Slim / Alex (İnce · 3px)' }
                    ] as { id: SkinVariant; label: string }[]
                  ).map((m) => (
                    <button
                      key={m.id}
                      type="button"
                      onClick={() => setEditVariant(m.id)}
                      className={`h-9 px-2 rounded-xl border text-[11.5px] font-semibold ${
                        editVariant === m.id
                          ? 'mw-btn-primary border-transparent'
                          : 'bg-inputBg border-borderSubtle text-slate-300 hover:bg-surfaceHover'
                      }`}
                    >
                      {m.label}
                    </button>
                  ))}
                </div>
              </div>
              <div className="flex justify-end gap-2">
                <button
                  type="button"
                  onClick={() => setEditingSkin(null)}
                  className="h-8 px-3.5 rounded-lg bg-surfaceHover text-slate-200 text-[12px] font-medium"
                >
                  İptal
                </button>
                <button type="submit" className="h-8 px-4 rounded-lg mw-btn-primary text-[12px] font-bold">
                  Kaydet
                </button>
              </div>
            </form>
          </div>
        </div>
      )}
    </div>
  );
};
