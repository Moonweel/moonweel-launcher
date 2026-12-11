import React from 'react';
import { ShieldAlert, PowerOff, Trash2, Play, X } from 'lucide-react';
import { BlockedModHit } from '../types';

interface CheatBlockedModalProps {
  hits: BlockedModHit[];
  onClose: () => void;
  onDisableOne: (filename: string) => void;
  onDeleteOne: (filename: string) => void;
  onDisableAllAndLaunch: () => void;
  onDeleteAllAndLaunch: () => void;
}

export const CheatBlockedModal: React.FC<CheatBlockedModalProps> = ({
  hits,
  onClose,
  onDisableOne,
  onDeleteOne,
  onDisableAllAndLaunch,
  onDeleteAllAndLaunch
}) => {
  return (
    <div className="mw-fade-in fixed inset-0 z-50 bg-black/75 backdrop-blur-sm flex items-center justify-center p-4">
      <div className="mw-modal-in w-full max-w-[540px] rounded-2xl bg-surface border border-rose-500/40 shadow-2xl overflow-hidden">
        <div className="flex items-center justify-between px-5 py-4 bg-rose-500/10 border-b border-rose-500/25">
          <div className="flex items-center gap-2.5">
            <ShieldAlert className="w-5 h-5 text-rose-400 shrink-0" />
            <div>
              <h3 className="text-[15px] font-bold text-white">Yasaklı Mod Tespit Edildi</h3>
              <p className="text-[11.5px] text-rose-200/80">
                Moonweel güvenlik kuralları gereği bu dosyalar etkinken oyun başlatılamaz.
              </p>
            </div>
          </div>
          <button onClick={onClose} className="text-zinc-400 hover:text-white">
            <X className="w-4 h-4" />
          </button>
        </div>

        <div className="p-4 max-h-[300px] overflow-y-auto space-y-2">
          {hits.map((h) => (
            <div
              key={h.filename}
              className="rounded-xl bg-[#12141a] border border-borderSubtle px-3.5 py-2.5 flex items-center justify-between gap-3"
            >
              <div className="min-w-0">
                <div className="text-[13px] font-semibold text-white truncate">{h.modName}</div>
                <div className="text-[11px] font-mono text-zinc-400 truncate">{h.filename}</div>
                <div className="text-[11px] text-rose-300 mt-0.5">{h.reason}</div>
              </div>
              <div className="flex items-center gap-1.5 shrink-0">
                <button
                  onClick={() => onDisableOne(h.filename)}
                  className="h-8 px-2.5 rounded-lg bg-amber-500/15 hover:bg-amber-500/25 border border-amber-400/30 text-amber-200 text-[11.5px] font-medium flex items-center gap-1"
                  title="Devre dışı bırak (.disabled)"
                >
                  <PowerOff className="w-3.5 h-3.5" />
                  Kapat
                </button>
                <button
                  onClick={() => onDeleteOne(h.filename)}
                  className="h-8 px-2.5 rounded-lg bg-rose-500/15 hover:bg-rose-500/25 border border-rose-400/30 text-rose-200 text-[11.5px] font-medium flex items-center gap-1"
                  title="Kalıcı olarak sil"
                >
                  <Trash2 className="w-3.5 h-3.5" />
                  Sil
                </button>
              </div>
            </div>
          ))}
        </div>

        <div className="px-5 py-3.5 bg-[#12141a] border-t border-borderSubtle flex flex-wrap items-center justify-end gap-2">
          <button
            onClick={onClose}
            className="h-9 px-3.5 rounded-xl bg-surfaceHover text-zinc-300 text-[12px] font-medium hover:bg-surfaceActive"
          >
            Kapat
          </button>
          <button
            onClick={onDeleteAllAndLaunch}
            className="h-9 px-3.5 rounded-xl bg-rose-500/20 hover:bg-rose-500/30 border border-rose-400/35 text-rose-200 text-[12px] font-semibold flex items-center gap-1.5"
          >
            <Trash2 className="w-3.5 h-3.5" />
            Tümünü Sil ve Başlat
          </button>
          <button
            onClick={onDisableAllAndLaunch}
            className="h-9 px-4 rounded-xl mw-btn-primary text-[12px] font-bold flex items-center gap-1.5"
          >
            <Play className="w-3.5 h-3.5 fill-current" />
            Tümünü Kapat ve Başlat
          </button>
        </div>
      </div>
    </div>
  );
};
