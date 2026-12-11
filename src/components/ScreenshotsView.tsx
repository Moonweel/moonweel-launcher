import React, { useEffect, useState } from 'react';
import { Image as ImageIcon, FolderOpen, RefreshCw, X } from 'lucide-react';
import { Profile } from '../types';

interface ScreenshotsViewProps {
  activeProfile: Profile;
}

export const ScreenshotsView: React.FC<ScreenshotsViewProps> = ({ activeProfile }) => {
  const [shots, setShots] = useState<any[]>([]);
  const [loading, setLoading] = useState(true);
  const [preview, setPreview] = useState<any | null>(null);
  const [previewSrc, setPreviewSrc] = useState<string>('');

  const openPreview = (shot: any) => {
    setPreview(shot);
    setPreviewSrc(shot.dataUrl || '');
    window.moonweel
      .readScreenshotFull?.(shot.fullPath)
      .then((r: any) => {
        if (r?.ok && r.dataUrl) {
          setPreview((cur: any) => {
            if (cur?.fullPath === shot.fullPath) setPreviewSrc(r.dataUrl);
            return cur;
          });
        }
      })
      .catch(() => {});
  };

  const load = () => {
    setLoading(true);
    window.moonweel
      .listScreenshots()
      .then((r: any) => {
        if (r?.ok) setShots(r.screenshots || []);
      })
      .finally(() => setLoading(false));
  };

  useEffect(() => {
    load();
  }, []);

  return (
    <div className="h-full overflow-y-auto p-6 space-y-4">
      <div className="flex items-center justify-between gap-3">
        <div>
          <h1 className="text-[20px] font-extrabold text-white flex items-center gap-2">
            <ImageIcon className="w-5 h-5 text-accent" />
            Ekran Görüntüleri
          </h1>
          <p className="text-[12px] text-zinc-400 mt-0.5">
            Oyun içinde F2 ile çektiğin tüm ekran görüntüleri ({shots.length})
          </p>
        </div>
        <div className="flex items-center gap-2">
          <button
            onClick={load}
            className="h-9 px-3 rounded-xl bg-surface hover:bg-surfaceHover border border-borderSubtle text-[12px] text-zinc-200 flex items-center gap-1.5"
          >
            <RefreshCw className={`w-3.5 h-3.5 ${loading ? 'animate-spin' : ''}`} />
            Yenile
          </button>
          <button
            onClick={() => window.moonweel.openProfileFolder(activeProfile.id, 'screenshots')}
            className="h-9 px-3.5 rounded-xl bg-surface hover:bg-surfaceHover border border-borderSubtle text-[12px] text-zinc-200 flex items-center gap-1.5"
          >
            <FolderOpen className="w-3.5 h-3.5 text-accent" />
            Klasörü Aç
          </button>
        </div>
      </div>

      {shots.length === 0 && !loading ? (
        <div className="rounded-2xl bg-surface border border-borderSubtle py-16 text-center">
          <ImageIcon className="w-10 h-10 text-zinc-600 mx-auto mb-2.5" />
          <div className="text-[14px] font-semibold text-zinc-200">Henüz ekran görüntüsü yok</div>
          <div className="text-[12px] text-zinc-400 mt-1">Minecraft içinde F2 tuşuna bastığında burada görünür.</div>
        </div>
      ) : (
        <div className="grid grid-cols-2 lg:grid-cols-3 gap-3">
          {shots.map((s) => (
            <button
              key={s.fullPath}
              onClick={() => openPreview(s)}
              className="group rounded-xl overflow-hidden bg-surface border border-borderSubtle hover:border-accent/60 text-left transition-all"
            >
              <div className="aspect-video bg-[#0f1116] overflow-hidden">
                {s.dataUrl && (
                  <img
                    src={s.dataUrl}
                    alt={s.filename}
                    className="w-full h-full object-cover group-hover:scale-[1.03] transition-transform duration-200"
                  />
                )}
              </div>
              <div className="px-3 py-2">
                <div className="text-[12px] font-medium text-zinc-100 truncate">{s.filename}</div>
                <div className="text-[10.5px] text-zinc-400">{s.profileName}</div>
              </div>
            </button>
          ))}
        </div>
      )}

      {preview && (
        <div
          onClick={() => setPreview(null)}
          className="fixed inset-0 z-50 bg-black/85 backdrop-blur-sm flex items-center justify-center p-6"
        >
          <div onClick={(e) => e.stopPropagation()} className="max-w-5xl w-full space-y-3">
            <div className="flex items-center justify-between text-zinc-200">
              <span className="text-[13px] font-medium">{preview.filename}</span>
              <button
                onClick={() => setPreview(null)}
                className="w-8 h-8 rounded-lg bg-surface hover:bg-surfaceHover flex items-center justify-center"
              >
                <X className="w-4 h-4" />
              </button>
            </div>
            <img src={previewSrc || preview.dataUrl} alt={preview.filename} className="w-full max-h-[80vh] object-contain rounded-xl border border-borderSubtle" />
          </div>
        </div>
      )}
    </div>
  );
};
