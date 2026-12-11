import React, { useEffect, useMemo, useState } from 'react';
import { X, Plus, Save, Search, Loader2, Sparkles, AlertCircle } from 'lucide-react';
import { LoaderType, Profile } from '../types';

interface CreateProfileModalProps {
  supportedVersions: string[];
  editProfile?: Profile | null;
  onClose: () => void;
  onSubmit: (payload: {
    name: string;
    mcVersion: string;
    loader: LoaderType;
    loaderVersion: string;
    iconColor: string;
    autoConnect: boolean;
  }) => Promise<boolean>;
}

const COLORS = ['#38bdf8', '#2563eb', '#c084fc', '#1bd96a', '#f59e0b', '#fb7185', '#2dd4bf'];

const LOADERS: { id: LoaderType; label: string; hint: string }[] = [
  { id: 'fabric', label: 'Fabric', hint: 'En yüksek FPS' },
  { id: 'quilt', label: 'Quilt', hint: 'Fabric uyumlu' },
  { id: 'neoforge', label: 'NeoForge', hint: 'Modern Forge' },
  { id: 'forge', label: 'Forge', hint: 'Klasik modlar' },
  { id: 'vanilla', label: 'Vanilla', hint: 'Modsuz saf' }
];

export const CreateProfileModal: React.FC<CreateProfileModalProps> = ({
  supportedVersions,
  editProfile,
  onClose,
  onSubmit
}) => {
  const isEdit = Boolean(editProfile);
  const [name, setName] = useState(editProfile?.name || '');
  const [mcVersion, setMcVersion] = useState(editProfile?.mcVersion || supportedVersions[0] || '1.21.11');
  const [loader, setLoader] = useState<LoaderType>(editProfile?.loader || 'fabric');
  const [loaderVersion, setLoaderVersion] = useState(editProfile?.loaderVersion || '');
  const [iconColor, setIconColor] = useState(editProfile?.iconColor || '#38bdf8');
  const [autoConnect, setAutoConnect] = useState(editProfile ? editProfile.autoConnect : true);
  const [includeSnapshots, setIncludeSnapshots] = useState(false);
  const [verSearch, setVerSearch] = useState('');
  const [allVersions, setAllVersions] = useState<{ id: string; type: string }[]>(
    supportedVersions.map((id) => ({ id, type: 'release' }))
  );
  const [loadingVers, setLoadingVers] = useState(false);
  const [loaderVers, setLoaderVers] = useState<string[]>([]);
  const [loadingLoaderVers, setLoadingLoaderVers] = useState(false);
  const [saving, setSaving] = useState(false);

  useEffect(() => {
    let cancelled = false;
    setLoadingVers(true);
    window.moonweel
      .listVersions(includeSnapshots)
      .then((r: any) => {
        if (!cancelled && r?.ok && Array.isArray(r.versions) && r.versions.length > 0) {
          setAllVersions(r.versions);
        }
      })
      .finally(() => {
        if (!cancelled) setLoadingVers(false);
      });
    return () => {
      cancelled = true;
    };
  }, [includeSnapshots]);

  useEffect(() => {
    if (loader === 'vanilla') {
      setLoaderVers([]);
      setLoaderVersion('');
      return;
    }
    let cancelled = false;
    setLoadingLoaderVers(true);
    window.moonweel
      .listLoaderVersions(loader, mcVersion)
      .then((r: any) => {
        if (!cancelled) {
          const list = r?.ok && Array.isArray(r.versions) ? r.versions : [];
          setLoaderVers(list);
          if (loaderVersion && !list.includes(loaderVersion)) {
            setLoaderVersion('');
          }
        }
      })
      .finally(() => {
        if (!cancelled) setLoadingLoaderVers(false);
      });
    return () => {
      cancelled = true;
    };
  }, [loader, mcVersion]);

  const filteredVersions = useMemo(() => {
    const q = verSearch.trim().toLowerCase();
    const list = q ? allVersions.filter((v) => v.id.toLowerCase().includes(q)) : allVersions;
    if (!list.some((v) => v.id === mcVersion)) {
      return [{ id: mcVersion, type: 'release' }, ...list];
    }
    return list;
  }, [allVersions, verSearch, mcVersion]);

  const loaderUnavailable = loader !== 'vanilla' && !loadingLoaderVers && loaderVers.length === 0;

  const handleSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!editProfile?.isOfficial && name.trim().length < 2) return;
    if (loaderUnavailable) return;
    setSaving(true);
    const ok = await onSubmit({
      name: editProfile?.isOfficial ? editProfile.name : name.trim(),
      mcVersion,
      loader,
      loaderVersion,
      iconColor,
      autoConnect
    });
    setSaving(false);
    if (ok) onClose();
  };

  return (
    <div className="mw-fade-in fixed inset-0 z-50 bg-black/70 backdrop-blur-sm flex items-center justify-center p-4">
      <div className="mw-modal-in w-full max-w-[490px] rounded-2xl bg-surface border border-borderSubtle shadow-2xl overflow-hidden">
        <div className="flex items-center justify-between px-5 py-4 border-b border-borderSubtle">
          <div>
            <h3 className="text-[15.5px] font-bold text-white">
              {isEdit ? 'Sürüm ve Yükleyiciyi Düzenle' : 'Yeni Profil Oluştur'}
            </h3>
            <p className="text-[11px] text-slate-400 mt-0.5">
              Tüm Mojang sürümleri · Fabric, Quilt, NeoForge, Forge veya Vanilla
            </p>
          </div>
          <button onClick={onClose} className="text-slate-400 hover:text-white">
            <X className="w-4 h-4" />
          </button>
        </div>

        <form onSubmit={handleSubmit} className="p-5 space-y-4 max-h-[82vh] overflow-y-auto">
          {!editProfile?.isOfficial && (
            <div>
              <label className="block text-[12px] font-medium text-slate-300 mb-1.5">Profil Adı</label>
              <input
                type="text"
                autoFocus={!isEdit}
                value={name}
                onChange={(e) => setName(e.target.value)}
                placeholder="Örn: Survival 1.21.4 veya Forge Paketim"
                maxLength={32}
                className="w-full h-10 px-3 rounded-xl bg-inputBg border border-borderSubtle focus:border-accent outline-none text-[13px] text-white selectable"
              />
            </div>
          )}

          {/* Mod Loader 5-way picker */}
          <div>
            <div className="flex items-center justify-between mb-1.5">
              <label className="text-[12px] font-medium text-slate-300">Mod Yükleyici</label>
              <button
                type="button"
                onClick={() => {
                  setMcVersion('1.21.11');
                  setLoader('fabric');
                  setLoaderVersion('');
                }}
                className="inline-flex items-center gap-1 text-[11px] font-semibold text-accent hover:underline"
              >
                <Sparkles className="w-3 h-3" />
                Önerilen: Fabric 1.21.11
              </button>
            </div>
            <div className="grid grid-cols-5 gap-1.5">
              {LOADERS.map((l) => {
                const active = loader === l.id;
                return (
                  <button
                    key={l.id}
                    type="button"
                    onClick={() => {
                      setLoader(l.id);
                      setLoaderVersion('');
                    }}
                    className={`rounded-xl px-1.5 py-2 border text-center transition-all ${
                      active
                        ? 'mw-btn-primary border-transparent'
                        : 'bg-inputBg border-borderSubtle text-slate-300 hover:bg-surfaceHover hover:text-white'
                    }`}
                  >
                    <div className="text-[11.5px] font-bold leading-tight">{l.label}</div>
                    <div className={`text-[9.5px] mt-0.5 leading-tight ${active ? 'text-white/85' : 'text-slate-500'}`}>
                      {l.hint}
                    </div>
                  </button>
                );
              })}
            </div>
          </div>

          {/* Minecraft Version Picker (full live Mojang list) */}
          <div className="space-y-2">
            <div className="flex items-center justify-between">
              <label className="text-[12px] font-medium text-slate-300">
                Minecraft Sürümü ({allVersions.length})
              </label>
              <label className="inline-flex items-center gap-1.5 text-[11.5px] text-slate-400 cursor-pointer">
                <input
                  type="checkbox"
                  checked={includeSnapshots}
                  onChange={(e) => setIncludeSnapshots(e.target.checked)}
                  className="mw-check"
                />
                Snapshotlar
              </label>
            </div>
            <div className="grid grid-cols-[1fr_1.1fr] gap-2">
              <div className="relative">
                <Search className="w-3.5 h-3.5 text-slate-400 absolute left-2.5 top-1/2 -translate-y-1/2" />
                <input
                  type="text"
                  value={verSearch}
                  onChange={(e) => setVerSearch(e.target.value)}
                  placeholder="Sürüm ara (1.20.4, 1.16.5...)"
                  className="w-full h-9 pl-8 pr-2.5 rounded-xl bg-inputBg border border-borderSubtle focus:border-accent outline-none text-[12px] text-white selectable"
                />
              </div>
              <select
                value={mcVersion}
                onChange={(e) => {
                  setMcVersion(e.target.value);
                  setLoaderVersion('');
                }}
                className="w-full h-9 px-2.5 rounded-xl bg-inputBg border border-borderSubtle focus:border-accent outline-none text-[12.5px] text-white"
              >
                {filteredVersions.slice(0, 140).map((v) => (
                  <option key={v.id} value={v.id}>
                    {v.id}
                    {v.id === '1.21.11' ? ' (Moonweel)' : v.type === 'snapshot' ? ' (snapshot)' : ''}
                  </option>
                ))}
              </select>
            </div>
            {loadingVers && (
              <div className="text-[11px] text-slate-400 flex items-center gap-1.5">
                <Loader2 className="w-3 h-3 animate-spin text-accent" />
                Mojang sürüm listesi güncelleniyor...
              </div>
            )}
          </div>

          {/* Loader Version Dropdown */}
          {loader !== 'vanilla' && (
            <div>
              <label className="block text-[12px] font-medium text-slate-300 mb-1.5">
                {LOADERS.find((x) => x.id === loader)?.label} Sürümü
              </label>
              {loadingLoaderVers ? (
                <div className="h-9 px-3 rounded-xl bg-inputBg border border-borderSubtle flex items-center gap-2 text-[12px] text-slate-400">
                  <Loader2 className="w-3.5 h-3.5 animate-spin text-accent" />
                  Uyumlu sürümler kontrol ediliyor...
                </div>
              ) : loaderUnavailable ? (
                <div className="rounded-xl bg-rose-500/15 border border-rose-400/35 px-3 py-2 text-[12px] text-rose-200 flex items-center gap-2">
                  <AlertCircle className="w-4 h-4 shrink-0 text-rose-400" />
                  Minecraft {mcVersion} için uyumlu {LOADERS.find((x) => x.id === loader)?.label} sürümü bulunamadı.
                </div>
              ) : (
                <select
                  value={loaderVersion}
                  onChange={(e) => setLoaderVersion(e.target.value)}
                  className="w-full h-9 px-3 rounded-xl bg-inputBg border border-borderSubtle focus:border-accent outline-none text-[12.5px] text-white"
                >
                  <option value="">Otomatik (Önerilen: {loaderVers[0]})</option>
                  {loaderVers.map((v) => (
                    <option key={v} value={v}>
                      {v}
                    </option>
                  ))}
                </select>
              )}
              {(loader === 'neoforge' || loader === 'forge') && !loaderUnavailable && (
                <p className="text-[10.5px] text-slate-400 mt-1">
                  İlk başlatmada resmi {loader === 'neoforge' ? 'NeoForge' : 'Forge'} kurulum aracı otomatik olarak çalıştırılır (20–60 sn).
                </p>
              )}
            </div>
          )}

          {!editProfile?.isOfficial && (
            <div>
              <label className="block text-[12px] font-medium text-slate-300 mb-1.5">Simge Rengi</label>
              <div className="flex items-center gap-2">
                {COLORS.map((c) => (
                  <button
                    key={c}
                    type="button"
                    onClick={() => setIconColor(c)}
                    className={`w-7 h-7 rounded-full transition-transform ${
                      iconColor === c ? 'ring-2 ring-white ring-offset-2 ring-offset-surface scale-110' : 'opacity-75 hover:opacity-100'
                    }`}
                    style={{ backgroundColor: c }}
                  />
                ))}
              </div>
            </div>
          )}

          <label className="flex items-center justify-between rounded-xl bg-inputBg border border-borderSubtle px-3.5 py-2.5 cursor-pointer">
            <div>
              <div className="text-[12.5px] font-medium text-white">Sunucuya otomatik bağlan</div>
              <div className="text-[11px] text-slate-400">Açılışta doğrudan moonweel.net adresine gir</div>
            </div>
            <input
              type="checkbox"
              checked={autoConnect}
              onChange={(e) => setAutoConnect(e.target.checked)}
              className="mw-check"
            />
          </label>

          <div className="flex items-center justify-end gap-2 pt-2">
            <button
              type="button"
              onClick={onClose}
              className="h-9 px-4 rounded-xl bg-surfaceHover text-slate-200 text-[12.5px] font-medium hover:bg-surfaceActive"
            >
              İptal
            </button>
            <button
              type="submit"
              disabled={saving || loaderUnavailable || (!editProfile?.isOfficial && name.trim().length < 2)}
              className="h-9 px-4 rounded-xl mw-btn-primary text-[12.5px] font-bold flex items-center gap-1.5 disabled:opacity-45"
            >
              {isEdit ? <Save className="w-4 h-4" /> : <Plus className="w-4 h-4" />}
              {isEdit ? 'Kaydet' : 'Oluştur'}
            </button>
          </div>
        </form>
      </div>
    </div>
  );
};
