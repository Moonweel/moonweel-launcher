import React, { useEffect, useRef, useState } from 'react';
import { Send, Users, ChevronDown, ChevronUp, ShieldCheck, Server, MessageCircle } from 'lucide-react';
import { LauncherChatMessage } from '../types';

interface OverlayChatTabProps {
  playerName: string;
  activeLaunchers: number;
  users: string[];
  messages: LauncherChatMessage[];
  currentServer: string;
  tabBadge: boolean;
  selfNametag: boolean;
  chatEcho: boolean;
  sending: boolean;
  error: string;
  onSend: (text: string) => Promise<boolean>;
  onToggleTabBadge: (enabled: boolean) => void;
  onToggleSelfNametag: (enabled: boolean) => void;
  onToggleChatEcho: (enabled: boolean) => void;
}

const CompactSwitch: React.FC<{ checked: boolean; onChange: (v: boolean) => void }> = ({ checked, onChange }) => (
  <button
    type="button"
    onClick={() => onChange(!checked)}
    className={`relative w-8 h-[18px] rounded-full transition-colors shrink-0 ${checked ? 'mw-toggle-on' : 'bg-[#263554]'}`}
  >
    <span
      className={`absolute top-[2px] left-[2px] w-[14px] h-[14px] rounded-full transition-transform ${
        checked ? 'translate-x-[14px] bg-white shadow-sm' : 'translate-x-0 bg-slate-300'
      }`}
    />
  </button>
);

function formatClock(tsSec: number): string {
  if (!tsSec) return '';
  try {
    const ms = tsSec > 1e12 ? tsSec : tsSec * 1000;
    return new Date(ms).toLocaleTimeString('tr-TR', { hour: '2-digit', minute: '2-digit' });
  } catch {
    return '';
  }
}

export const OverlayChatTab: React.FC<OverlayChatTabProps> = ({
  playerName,
  activeLaunchers,
  users,
  messages,
  currentServer,
  tabBadge,
  selfNametag,
  chatEcho,
  sending,
  error,
  onSend,
  onToggleTabBadge,
  onToggleSelfNametag,
  onToggleChatEcho
}) => {
  const [draft, setDraft] = useState('');
  const [showUsers, setShowUsers] = useState(false);
  const feedRef = useRef<HTMLDivElement | null>(null);
  const inputRef = useRef<HTMLInputElement | null>(null);
  const stickBottomRef = useRef(true);

  const handleScroll = () => {
    const el = feedRef.current;
    if (!el) return;
    stickBottomRef.current = el.scrollHeight - el.scrollTop - el.clientHeight < 64;
  };

  useEffect(() => {
    const el = feedRef.current;
    if (!el) return;
    if (stickBottomRef.current) {
      el.scrollTop = el.scrollHeight;
    }
  }, [messages.length]);

  useEffect(() => {
    const el = feedRef.current;
    if (el) el.scrollTop = el.scrollHeight;
    inputRef.current?.focus();
  }, []);

  const hasValidNick = /^[A-Za-z0-9_]{3,16}$/.test((playerName || '').trim());
  const selfLow = (playerName || '').trim().toLowerCase();

  const handleSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    const text = draft.trim();
    if (!text || sending || !hasValidNick) return;
    stickBottomRef.current = true;
    const ok = await onSend(text);
    if (ok) {
      setDraft('');
      inputRef.current?.focus();
    }
  };

  return (
    <div className="flex flex-col h-[538px] gap-2.5">
      {/* Top Status & Quick Controls Bar */}
      <div className="rounded-xl bg-surface/85 border border-borderSubtle px-3 py-2 space-y-2 shrink-0">
        <div className="flex flex-wrap items-center justify-between gap-2">
          <div className="flex items-center gap-2 min-w-0">
            <button
              type="button"
              onClick={() => setShowUsers((v) => !v)}
              className="inline-flex items-center gap-1.5 h-7 px-2.5 rounded-lg bg-sky-500/14 hover:bg-sky-500/22 border border-sky-400/38 text-[11px] font-bold text-sky-100 transition-colors"
              title="Aktif Moonweel Launcher oyuncularını göster"
            >
              <span className="w-4 h-4 rounded-[4px] bg-gradient-to-br from-sky-400 to-blue-600 text-[9px] font-black text-white flex items-center justify-center shadow-[0_0_6px_rgba(56,189,248,0.5)]">
                M
              </span>
              <span className="tabular-nums text-white">{activeLaunchers}</span>
              <span className="text-sky-200/90">Launcher aktif</span>
              {showUsers ? <ChevronUp className="w-3 h-3 text-sky-300" /> : <ChevronDown className="w-3 h-3 text-sky-300" />}
            </button>

            {currentServer && (
              <span className="inline-flex items-center gap-1 h-7 px-2 rounded-lg bg-inputBg border border-borderSubtle text-[10.5px] font-mono text-slate-300 truncate max-w-[180px]">
                <Server className="w-3 h-3 text-slate-400 shrink-0" />
                <span className="truncate">{currentServer}</span>
              </span>
            )}
          </div>

          <div className="flex flex-wrap items-center gap-2.5 shrink-0">
            <label className="inline-flex items-center gap-1.5 text-[10.5px] font-semibold text-slate-200 cursor-pointer" title="TAB ve oyuncu isimlerinin başında Moonweel M simgesi">
              <span>TAB & İsim M</span>
              <CompactSwitch checked={tabBadge} onChange={onToggleTabBadge} />
            </label>
            <label className="inline-flex items-center gap-1.5 text-[10.5px] font-semibold text-slate-200 cursor-pointer" title="F5 üçüncü şahıs kamerada kendi adın, tagın ve alt bilgin görünsün">
              <span>F5 Kendi Adın</span>
              <CompactSwitch checked={selfNametag} onChange={onToggleSelfNametag} />
            </label>
            <label className="inline-flex items-center gap-1.5 text-[10.5px] font-semibold text-slate-200 cursor-pointer">
              <span>MC Sohbet</span>
              <CompactSwitch checked={chatEcho} onChange={onToggleChatEcho} />
            </label>
          </div>
        </div>

        {showUsers && (
          <div className="pt-2 border-t border-borderSubtle/70 flex flex-wrap items-center gap-1.5 max-h-[82px] overflow-y-auto">
            {users.length === 0 ? (
              <span className="text-[10.5px] text-slate-400 inline-flex items-center gap-1.5">
                <Users className="w-3 h-3" />
                Şu an aktif oturum bulunamadı — oyun açık olduğunda oyuncular burada görünür.
              </span>
            ) : (
              users.map((u) => {
                const isSelf = u.toLowerCase() === selfLow;
                return (
                  <span
                    key={u}
                    className={`inline-flex items-center gap-1 px-2 py-0.5 rounded-md text-[10.5px] font-semibold border ${
                      isSelf
                        ? 'bg-sky-500/20 border-sky-400/50 text-white'
                        : 'bg-inputBg border-borderSubtle text-slate-200'
                    }`}
                  >
                    <span className="w-3.5 h-3.5 rounded-[3px] bg-gradient-to-br from-sky-400 to-blue-600 text-[8px] font-black text-white flex items-center justify-center">
                      M
                    </span>
                    <span>{u}</span>
                  </span>
                );
              })
            )}
          </div>
        )}
      </div>

      {/* Live Messages Feed */}
      <div
        ref={feedRef}
        onScroll={handleScroll}
        data-testid="overlay-chat-feed"
        className="flex-1 min-h-0 overflow-y-auto rounded-xl bg-inputBg/75 border border-borderSubtle p-3 space-y-1.5"
      >
        {messages.length === 0 ? (
          <div className="h-full flex flex-col items-center justify-center text-center px-6 gap-2 text-slate-400">
            <div className="w-10 h-10 rounded-xl bg-sky-500/12 border border-sky-400/30 flex items-center justify-center text-sky-300">
              <MessageCircle className="w-5 h-5" />
            </div>
            <div className="text-[12.5px] font-bold text-slate-200">Moonweel Launcher Sohbeti</div>
            <p className="text-[11px] max-w-[340px] leading-relaxed">
              İlk mesajı gönder. Bu sohbet yalnızca Moonweel Launcher kullanan oyuncular arasında tüm sunuculardan ortak çalışır.
            </p>
          </div>
        ) : (
          messages.map((m) => {
            const isSelf = (m.username || '').toLowerCase() === selfLow;
            return (
              <div
                key={m.id}
                className={`rounded-lg px-2.5 py-1.5 border text-[12px] leading-snug ${
                  isSelf
                    ? 'bg-sky-500/12 border-sky-400/30'
                    : 'bg-surface/65 border-borderSubtle/65'
                }`}
              >
                <div className="flex items-center gap-1.5 flex-wrap">
                  <span className="w-4 h-4 rounded-[4px] bg-gradient-to-br from-sky-400 to-blue-600 text-[8.5px] font-black text-white inline-flex items-center justify-center shrink-0">
                    M
                  </span>
                  <span className={`font-extrabold text-[11.5px] ${isSelf ? 'text-sky-300' : 'text-white'}`}>
                    {m.username}
                  </span>
                  {m.server && (
                    <span className="text-[9.5px] font-mono px-1.5 py-px rounded bg-inputBg/90 border border-borderSubtle/70 text-slate-400">
                      {m.server}
                    </span>
                  )}
                  <span className="ml-auto text-[9.5px] font-mono text-slate-500 tabular-nums shrink-0">
                    {formatClock(m.ts)}
                  </span>
                </div>
                <p className="mt-0.5 pl-[22px] text-[12px] text-slate-100 break-words whitespace-pre-wrap selectable">
                  {m.text}
                </p>
              </div>
            );
          })
        )}
      </div>

      {/* Composer */}
      <div className="shrink-0 space-y-1.5">
        {error && (
          <div className="text-[10.5px] font-semibold text-amber-300 bg-amber-500/12 border border-amber-400/35 rounded-lg px-2.5 py-1">
            {error}
          </div>
        )}
        <form onSubmit={handleSubmit} className="flex items-center gap-2">
          <div className="relative flex-1">
            <input
              ref={inputRef}
              type="text"
              value={draft}
              onChange={(e) => setDraft(e.target.value)}
              maxLength={200}
              disabled={!hasValidNick || sending}
              placeholder={
                hasValidNick
                  ? 'Moonweel Launcher oyuncularına mesaj yaz...'
                  : 'Mesaj yazmak için önce ana launcher’dan kullanıcı adı belirle.'
              }
              className="w-full h-10 pl-3.5 pr-12 rounded-xl bg-inputBg border border-borderSubtle focus:border-accent outline-none text-[12.5px] text-white placeholder:text-slate-500 disabled:opacity-55 selectable"
            />
            {draft.length >= 140 && (
              <span className={`absolute right-3 top-1/2 -translate-y-1/2 text-[10px] font-mono tabular-nums ${draft.length >= 190 ? 'text-amber-300' : 'text-slate-400'}`}>
                {draft.length}/200
              </span>
            )}
          </div>
          <button
            type="submit"
            disabled={!hasValidNick || sending || !draft.trim()}
            className="h-10 px-4 rounded-xl mw-btn-primary font-bold text-[12px] inline-flex items-center gap-1.5 shrink-0 disabled:opacity-45 disabled:pointer-events-none"
          >
            <Send className="w-3.5 h-3.5" />
            <span>Gönder</span>
          </button>
        </form>
        <div className="flex items-center justify-between text-[10px] text-slate-400 px-0.5">
          <span className="inline-flex items-center gap-1">
            <ShieldCheck className="w-3 h-3 text-emerald-400 shrink-0" />
            Mesajlar oyun sunucusuna paket göndermez; her sunucuda güvenle kullanılır.
          </span>
          <span className="text-slate-500">TAB rozeti yalnızca Launcher kullanıcılarına görünür.</span>
        </div>
      </div>
    </div>
  );
};
