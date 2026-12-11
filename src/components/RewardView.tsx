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
  RefreshCw,
  Pickaxe,
  Axe,
  Shovel,
  Trees,
  FlaskConical,
  KeyRound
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

const AMETHYST_CRATE_LOOT = [
  {
    name: 'Ametist Matkap',
    tag: '3×3 KAZMA',
    featured: true,
    enchants: 'Verimlilik V · Tamir · Kırılmazlık III',
    desc: 'Tek kırışta 3×3 (9 blok) kazar · 3 Gün',
    accent: 'from-fuchsia-500/25 to-purple-600/15 border-fuchsia-400/40 text-fuchsia-300',
    icon: Pickaxe
  },
  {
    name: 'Ametist Satış Baltası',
    tag: 'OTO SATIŞ',
    featured: false,
    enchants: 'Verimlilik V · Tamir',
    desc: 'Sandıktaki tüm eşyaları tek tıkla satar · 3 Gün',
    accent: 'from-violet-500/20 to-sky-500/10 border-violet-400/30 text-violet-300',
    icon: Axe
  },
  {
    name: 'Ametist Ağaç Baltası',
    tag: 'TEK VURUŞ',
    featured: false,
    enchants: 'Verimlilik V · İpeksi · Tamir',
    desc: 'Ağaçları tek vuruşta tamamen devirir · 3 Gün',
    accent: 'from-emerald-500/18 to-violet-500/10 border-emerald-400/28 text-emerald-300',
    icon: Trees
  },
  {
    name: 'Ametist Kürek',
    tag: '3×3 KÜREK',
    featured: false,
    enchants: 'Verimlilik V · Tamir',
    desc: 'Tek kırışta 3×3 (9 blok) toprak/kum kazar · 3 Gün',
    accent: 'from-sky-500/18 to-indigo-500/12 border-sky-400/28 text-sky-300',
    icon: Shovel
  },
  {
    name: 'Parçacık Takviyesi',
    tag: '4× TAKVİYE',
    featured: false,
    enchants: '24 Saat · 4× Çarpan',
    desc: '24 saat boyunca 4 kat Parçacık üretimi sağlar',
    accent: 'from-amber-500/20 to-fuchsia-500/12 border-amber-400/32 text-amber-300',
    icon: FlaskConical
  }
];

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
      desc: hasUser ? `Aktif hesap: ${username}` : 'Sol alttaki hesap simgesinden Moonweel adını kaydet.'
    },
    {
      done: sessionOk || alreadyClaimed,
      title: 'Launcher ile SMP’ye gir',
      desc: sessionOk
        ? 'Doğrulanmış launcher oturumu aktif. SMP (/smp) içinde olduğundan emin ol.'
        : 'Moonweel SMP profilini başlatıp lobi girişinden sonra /smp’ye geç.'
    },
    {
      done: alreadyClaimed,
      title: 'Tek tıkla anahtarını al',
      desc: alreadyClaimed
        ? '1× Amethyst Key ödülü hesabına teslim edildi.'
        : 'Butona bastığında anahtarın anında SMP envanterine/kasana düşer.'
    }
  ];

  return (
    <div className={compact ? 'space-y-4' : 'max-w-[1080px] mx-auto px-7 py-6 space-y-5'}>
      {/* Cinematic Amethyst Key & 3D Pickaxe Showcase Hero */}
      <div className="relative overflow-hidden rounded-[22px] border border-fuchsia-400/30 bg-[#080c19] shadow-[0_24px_70px_-20px_rgba(139,92,246,0.45)] min-h-[285px]">
        {/* Full-bleed 3D Amethyst Pickaxe & Key Render */}
        <img
          src="./amethyst-hero.jpg"
          alt="Moonweel Amethyst Kazma ve Anahtar"
          className="pointer-events-none select-none absolute inset-y-0 right-0 w-full md:w-[66%] h-full object-cover object-center"
        />

        {/* Architectural Obsidian-Violet Directional Gradient Mask */}
        <div
          className="pointer-events-none absolute inset-0"
          style={{
            background:
              'linear-gradient(96deg, #070b17 0%, rgba(7,11,23,0.97) 36%, rgba(10,14,31,0.78) 55%, rgba(10,14,31,0.22) 78%, rgba(7,11,23,0.12) 100%), radial-gradient(ellipse 46% 65% at 80% 50%, rgba(168,85,247,0.18) 0%, transparent 72%)'
          }}
        />
        {/* Crisp Top Highlight Line */}
        <div className="pointer-events-none absolute inset-x-10 top-0 h-[1px] bg-gradient-to-r from-transparent via-fuchsia-400/70 to-transparent" />

        {/* Refresh Button Top-Right */}
        <button
          type="button"
          onClick={onRefresh}
          className="absolute top-4 right-4 z-20 h-9 px-3.5 rounded-xl bg-black/55 hover:bg-black/75 backdrop-blur-md border border-white/15 text-[12px] font-bold text-slate-100 inline-flex items-center gap-1.5 transition-colors"
        >
          <RefreshCw className="w-3.5 h-3.5 text-fuchsia-300" />
          Durumu Yenile
        </button>

        {/* Artwork Floating Tag Bottom-Right */}
        <div className="hidden md:inline-flex items-center gap-2 absolute bottom-4 right-4 z-20 px-3 py-1.5 rounded-xl bg-black/60 backdrop-blur-md border border-fuchsia-300/30 text-[11.5px] font-bold text-fuchsia-100">
          <Pickaxe className="w-3.5 h-3.5 text-fuchsia-300" />
          <span>3×3 Ametist Matkap · Amethyst Kasası</span>
        </div>

        {/* Left Editorial Hero Content */}
        <div className="relative z-10 p-6 md:p-8 max-w-[580px] flex flex-col justify-between min-h-[285px]">
          <div className="space-y-3">
            <div className="inline-flex items-center gap-2 px-3 py-1 rounded-full bg-fuchsia-500/20 border border-fuchsia-300/35 text-[11px] font-extrabold uppercase tracking-wider text-fuchsia-200">
              <Sparkles className="w-3.5 h-3.5 text-fuchsia-300" />
              Resmi Launcher Hediyesi
            </div>

            <div className="space-y-1.5">
              <h2 className="text-[32px] md:text-[38px] font-black tracking-tight text-white leading-[1.02] flex items-center gap-3">
                <span>1× Amethyst Key</span>
              </h2>
              <p className="text-[13.5px] text-slate-300 leading-relaxed max-w-[490px]">
                Moonweel Launcher ile SMP sunucusuna katılan oyunculara özel ücretsiz kasa anahtarı.{' '}
                <span className="text-fuchsia-200 font-semibold">3×3 Ametist Matkap</span>, Satış Baltası ve 4× Parçacık Takviyesi kazanma şansı!
              </p>
            </div>
          </div>

          {/* CTA Action Row */}
          <div className="pt-5 space-y-3">
            <div className="flex flex-wrap items-center gap-3">
              <button
                type="button"
                onClick={onClaim}
                disabled={claiming || alreadyClaimed || ipLimit || !hasUser || !sessionOk}
                className="h-12 px-7 rounded-2xl font-black text-[13.5px] tracking-wide inline-flex items-center gap-2.5 transition-all bg-gradient-to-r from-fuchsia-500 via-purple-500 to-sky-400 text-white hover:brightness-110 disabled:opacity-50 disabled:cursor-not-allowed shadow-[0_14px_34px_-8px_rgba(168,85,247,0.65)]"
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
                    <KeyRound className="w-4 h-4" />
                    1× Amethyst Key Al
                  </>
                )}
              </button>

              {!sessionOk && !alreadyClaimed && (
                <button
                  type="button"
                  onClick={onLaunchOfficial}
                  className="h-12 px-5 rounded-2xl font-bold text-[13px] bg-white/[0.06] hover:bg-white/[0.11] border border-white/15 text-white inline-flex items-center gap-2 transition-colors backdrop-blur-md"
                >
                  <Play className="w-4 h-4 text-accent fill-accent" />
                  Moonweel SMP Başlat
                </button>
              )}
            </div>

            <div className="flex flex-wrap items-center gap-3 text-[12px] text-slate-300">
              {totalClaimed > 0 && (
                <span className="inline-flex items-center gap-1.5 px-2.5 py-1 rounded-lg bg-white/[0.05] border border-white/10">
                  <Gift className="w-3.5 h-3.5 text-fuchsia-300" />
                  Bugüne kadar <strong className="text-white tabular-nums">{totalClaimed}</strong> oyuncu aldı
                </span>
              )}
              {alreadyClaimed && !claimMessage && (
                <span className="inline-flex items-center gap-1.5 text-emerald-300 font-semibold">
                  <CheckCircle2 className="w-3.5 h-3.5" />
                  {accountClaimed
                    ? `${username} hesabı ödülünü aldı`
                    : 'Bu bilgisayar ödülü daha önce aldı'}
                </span>
              )}
            </div>
          </div>
        </div>
      </div>

      {/* Live Claim / Warning Feedback */}
      {claimMessage && (
        <div
          className={`rounded-xl px-4 py-3 text-[12.5px] flex items-center gap-2.5 border ${
            claimMessage.kind === 'success'
              ? 'bg-emerald-500/14 border-emerald-400/40 text-emerald-200'
              : 'bg-rose-500/14 border-rose-400/40 text-rose-200'
          }`}
        >
          {claimMessage.kind === 'success' ? (
            <CheckCircle2 className="w-4 h-4 shrink-0 text-emerald-300" />
          ) : (
            <AlertCircle className="w-4 h-4 shrink-0 text-rose-400" />
          )}
          <span>{claimMessage.text}</span>
        </div>
      )}

      {ipLimit && !alreadyClaimed && (
        <div className="rounded-xl px-4 py-2.5 text-[12px] bg-amber-500/10 border border-amber-400/30 text-amber-200 flex items-center gap-2">
          <AlertCircle className="w-4 h-4 shrink-0 text-amber-300" />
          Bu internet bağlantısı için maksimum ödül sınırına (2 hesap) ulaşıldı.
        </div>
      )}

      {/* Real Amethyst Crate Rewards Showcase */}
      <div className="space-y-3">
        <div className="flex items-center justify-between gap-2">
          <div>
            <h3 className="text-[15px] font-extrabold text-white">Amethyst Kasasından Neler Çıkar?</h3>
            <p className="text-[12px] text-slate-400">
              Moonweel SMP <span className="text-fuchsia-200 font-semibold">/warp kasa</span> Amethyst Kasası’ndaki gerçek özel eşyalar ve büyüler.
            </p>
          </div>
          <span className="px-2.5 py-1 rounded-lg bg-fuchsia-500/12 border border-fuchsia-400/25 text-[11px] font-bold text-fuchsia-200">
            5 Özel Ödül
          </span>
        </div>

        <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-5 gap-3">
          {AMETHYST_CRATE_LOOT.map((item) => {
            const Icon = item.icon;
            return (
              <div
                key={item.name}
                className={`relative rounded-2xl p-3.5 border bg-gradient-to-b ${item.accent} bg-[#0a1020] flex flex-col justify-between gap-2.5 transition-transform duration-150 hover:-translate-y-0.5`}
              >
                <div className="flex items-center justify-between gap-2">
                  <div className="w-9 h-9 rounded-xl bg-black/40 border border-white/10 flex items-center justify-center">
                    <Icon className="w-4 h-4" />
                  </div>
                  <span className="px-2 py-0.5 rounded-md bg-black/45 border border-white/10 text-[9.5px] font-black tracking-wider text-white/90">
                    {item.tag}
                  </span>
                </div>
                <div className="space-y-1">
                  <div className="text-[13px] font-extrabold text-white leading-snug">{item.name}</div>
                  <div className="text-[10.5px] font-semibold text-fuchsia-200/85 leading-snug">{item.enchants}</div>
                  <p className="text-[11px] text-slate-300/85 leading-relaxed pt-0.5">{item.desc}</p>
                </div>
              </div>
            );
          })}
        </div>
      </div>

      {/* 3-Step Delivery Progress */}
      <div className="grid grid-cols-1 md:grid-cols-3 gap-3">
        {steps.map((st, idx) => (
          <div
            key={idx}
            className={`rounded-2xl p-4 border ${
              st.done
                ? 'bg-emerald-500/[0.08] border-emerald-400/30'
                : 'bg-[#0a101f] border-white/[0.07]'
            }`}
          >
            <div className="flex items-center gap-2 mb-1.5">
              {st.done ? (
                <CheckCircle2 className="w-4 h-4 text-emerald-400 shrink-0" />
              ) : (
                <Circle className="w-4 h-4 text-slate-500 shrink-0" />
              )}
              <span className="text-[13px] font-bold text-white">
                {idx + 1}. {st.title}
              </span>
            </div>
            <p className="text-[11.5px] text-slate-400 leading-relaxed">{st.desc}</p>
          </div>
        ))}
      </div>

      {/* Rules / Anti-farm note */}
      <div className="rounded-2xl bg-[#090f1d] border border-white/[0.07] p-4 flex items-start gap-3">
        <ShieldCheck className="w-5 h-5 text-accent shrink-0 mt-0.5" />
        <div className="text-[12px] text-slate-400 leading-relaxed space-y-0.5">
          <div className="font-bold text-slate-200">Adil Ödül Kuralları</div>
          <p>
            Yan hesap (alt farm) kullanımını önlemek için ödül <span className="text-slate-200 font-medium">hesap başına 1 kez</span> ve{' '}
            <span className="text-slate-200 font-medium">bilgisayar başına 1 kez</span> tanımlanır (aynı ağ/IP üzerinden en fazla 2 kez).
            Anahtarın teslim edilebilmesi için teslim anında SMP sunucusunda çevrimiçi olman gerekir.
          </p>
        </div>
      </div>
    </div>
  );
};
