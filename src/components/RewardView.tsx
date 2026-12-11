import React from 'react';
import {
  CheckCircle2,
  Circle,
  Gift,
  Play,
  ShieldCheck,
  Sparkles,
  Loader2,
  AlertCircle,
  RefreshCw
} from 'lucide-react';
import { RewardStatus } from '../types';

interface RewardViewProps {
  username: string;
  isRunningWithSession: boolean;
  rewardStatus: RewardStatus | null;
  claiming: boolean;
  claimMessage: { kind: 'success' | 'error'; text: string } | null;
  totalClaimed: number;
  onClaim: () => void;
  onRefresh: () => void;
  onLaunchOfficial: () => void;
  compact?: boolean;
}

export const RewardView: React.FC<RewardViewProps> = ({
  username,
  isRunningWithSession,
  rewardStatus,
  claiming,
  claimMessage,
  totalClaimed,
  onClaim,
  onRefresh,
  onLaunchOfficial,
  compact = false
}) => {
  const hasUser = /^[A-Za-z0-9_]{3,16}$/.test(username || '');
  const accountClaimed = Boolean(rewardStatus?.accountClaimed);
  const deviceClaimed = Boolean(rewardStatus?.deviceClaimed);
  const ipLimit = Boolean(rewardStatus?.ipLimitReached);
  const alreadyClaimed = accountClaimed || deviceClaimed;
  const sessionOk = isRunningWithSession || Boolean(rewardStatus?.activeSession || rewardStatus?.localSessionId);

  const steps = [
    {
      done: hasUser,
      title: 'Kullanıcı adını gir',
      desc: hasUser ? `Aktif hesap: ${username}` : 'Sağ panelden Moonweel kullanıcı adını kaydet.'
    },
    {
      done: sessionOk || alreadyClaimed,
      title: 'Launcher ile oyuna gir',
      desc: sessionOk
        ? 'Doğrulanmış launcher oturumu aktif. SMP sunucusunda (/smp) olduğundan emin ol.'
        : 'Moonweel SMP profilini "Oyna" butonuyla başlatıp lobi girişini tamamladıktan sonra SMP’ye geç.'
    },
    {
      done: alreadyClaimed,
      title: 'Tek tıkla anahtarını al',
      desc: alreadyClaimed
        ? '1× Amethyst Key ödülü daha önce teslim edildi.'
        : 'Aşağıdaki butona bastığında anahtarın anında oyun içi envanterine/kasana aktarılır.'
    }
  ];

  return (
    <div className={compact ? 'space-y-4' : 'max-w-[760px] mx-auto p-6 space-y-5'}>
      <div className="relative overflow-hidden rounded-2xl border border-indigo-400/35 bg-gradient-to-br from-purple-600/25 via-[#151c38] to-sky-500/20 p-6">
        <div className="flex flex-wrap items-center justify-between gap-4">
          <div className="flex items-center gap-4">
            <div className="w-16 h-16 rounded-2xl bg-purple-500/20 border border-purple-300/35 flex items-center justify-center shadow-lg shadow-purple-900/40 shrink-0">
              <Gift className="w-8 h-8 text-purple-200" />
            </div>
            <div>
              <div className="inline-flex items-center gap-1.5 text-[11px] font-bold uppercase tracking-wider text-purple-200 bg-purple-500/25 border border-purple-300/25 px-2.5 py-0.5 rounded-full mb-1.5">
                <Sparkles className="w-3 h-3" />
                Resmi Launcher Hediyesi
              </div>
              <h2 className="text-2xl font-extrabold text-white tracking-tight">1× Amethyst Key</h2>
              <p className="text-[13px] text-zinc-300 mt-0.5">
                Moonweel Launcher üzerinden SMP sunucusuna giren oyunculara tek seferlik hediye.
              </p>
            </div>
          </div>

          <button
            onClick={onRefresh}
            className="h-9 px-3 rounded-xl bg-black/30 hover:bg-black/45 border border-white/10 text-[12px] font-medium text-zinc-200 flex items-center gap-1.5 transition-colors"
          >
            <RefreshCw className="w-3.5 h-3.5" />
            Durumu Yenile
          </button>
        </div>

        {/* Progress Steps */}
        <div className="grid grid-cols-1 md:grid-cols-3 gap-3 mt-6">
          {steps.map((st, idx) => (
            <div
              key={idx}
              className={`rounded-xl p-3.5 border ${
                st.done
                  ? 'bg-emerald-500/10 border-emerald-400/35'
                  : 'bg-[#12141a]/80 border-borderSubtle'
              }`}
            >
              <div className="flex items-center gap-2 mb-1.5">
                {st.done ? (
                  <CheckCircle2 className="w-4 h-4 text-accent shrink-0" />
                ) : (
                  <Circle className="w-4 h-4 text-zinc-500 shrink-0" />
                )}
                <span className="text-[12.5px] font-semibold text-white">
                  {idx + 1}. {st.title}
                </span>
              </div>
              <p className="text-[11.5px] text-zinc-400 leading-relaxed">{st.desc}</p>
            </div>
          ))}
        </div>

        {/* Action Row */}
        <div className="mt-6 flex flex-wrap items-center gap-3">
          <button
            onClick={onClaim}
            disabled={claiming || alreadyClaimed || ipLimit || !hasUser || !sessionOk}
            className="h-11 px-6 rounded-full font-bold text-[13.5px] flex items-center gap-2 transition-all bg-gradient-to-r from-purple-500 via-blue-500 to-sky-400 text-white hover:brightness-110 disabled:opacity-45 disabled:cursor-not-allowed shadow-lg shadow-blue-950/50"
          >
            {claiming ? (
              <>
                <Loader2 className="w-4 h-4 animate-spin" />
                Kontrol ediliyor...
              </>
            ) : alreadyClaimed ? (
              <>
                <CheckCircle2 className="w-4 h-4" />
                Ödül Alındı
              </>
            ) : (
              <>
                <Gift className="w-4 h-4" />
                1× Amethyst Key Al
              </>
            )}
          </button>

          {!sessionOk && !alreadyClaimed && (
            <button
              onClick={onLaunchOfficial}
              className="h-11 px-5 rounded-full font-semibold text-[13px] bg-surface hover:bg-surfaceHover border border-borderSubtle text-white flex items-center gap-2 transition-colors"
            >
              <Play className="w-4 h-4 text-accent fill-accent" />
              Moonweel SMP Başlat
            </button>
          )}

          {totalClaimed > 0 && (
            <span className="text-[12px] text-zinc-300/80 ml-auto">
              Bugüne kadar <strong className="text-white">{totalClaimed}</strong> oyuncu aldı
            </span>
          )}
        </div>

        {claimMessage && (
          <div
            className={`mt-4 rounded-xl px-4 py-3 text-[12.5px] flex items-center gap-2.5 border ${
              claimMessage.kind === 'success'
                ? 'bg-emerald-500/15 border-emerald-400/40 text-emerald-200'
                : 'bg-rose-500/15 border-rose-400/40 text-rose-200'
            }`}
          >
            {claimMessage.kind === 'success' ? (
              <CheckCircle2 className="w-4 h-4 shrink-0 text-accent" />
            ) : (
              <AlertCircle className="w-4 h-4 shrink-0 text-rose-400" />
            )}
            <span>{claimMessage.text}</span>
          </div>
        )}

        {alreadyClaimed && !claimMessage && (
          <div className="mt-4 rounded-xl px-4 py-2.5 text-[12px] bg-emerald-500/10 border border-emerald-400/25 text-emerald-200">
            {accountClaimed
              ? `Bu hesap (${username}) 1× Amethyst Key ödülünü zaten aldı.`
              : 'Bu bilgisayar üzerinden 1× Amethyst Key ödülü daha önce alındı.'}
          </div>
        )}

        {ipLimit && !alreadyClaimed && (
          <div className="mt-4 rounded-xl px-4 py-2.5 text-[12px] bg-amber-500/10 border border-amber-400/30 text-amber-200">
            Bu internet bağlantısı için maksimum ödül sınırına (2 hesap) ulaşıldı.
          </div>
        )}
      </div>

      {/* Rules / Anti-farm note */}
      <div className="rounded-xl bg-surface border border-borderSubtle p-4 flex items-start gap-3">
        <ShieldCheck className="w-5 h-5 text-accent shrink-0 mt-0.5" />
        <div className="text-[12px] text-zinc-400 leading-relaxed space-y-1">
          <div className="font-semibold text-zinc-200">Adil Ödül Kuralları</div>
          <p>
            Yan hesap (alt farm) kullanımını önlemek için ödül <span className="text-zinc-200">hesap başına 1 kez</span> ve{' '}
            <span className="text-zinc-200">bilgisayar başına 1 kez</span> tanımlanır (aynı ağ/IP üzerinden en fazla 2 kez).
            Anahtarın teslim edilebilmesi için teslim anında SMP sunucusunda çevrimiçi olman gerekir.
          </p>
        </div>
      </div>
    </div>
  );
};
