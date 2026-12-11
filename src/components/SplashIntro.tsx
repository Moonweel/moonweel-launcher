import React, { useEffect, useState } from 'react';

interface SplashIntroProps {
  ready: boolean;
  appVersion: string;
  username?: string;
  onlinePlayers?: number;
  reduced?: boolean;
  onDone: () => void;
}

const BRAND_LETTERS = ['M', 'O', 'O', 'N', 'W', 'E', 'E', 'L'];

export const SplashIntro: React.FC<SplashIntroProps> = ({
  ready,
  appVersion,
  username,
  onlinePlayers,
  reduced = false,
  onDone
}) => {
  const [minElapsed, setMinElapsed] = useState(false);
  const [exiting, setExiting] = useState(false);
  const [progress, setProgress] = useState(12);
  const [stageText, setStageText] = useState('Moonweel İstemcisi başlatılıyor...');

  useEffect(() => {
    const prefersReduced =
      reduced || (typeof window !== 'undefined' && window.matchMedia?.('(prefers-reduced-motion: reduce)').matches);

    if (prefersReduced) {
      setProgress(100);
      const t = setTimeout(() => setMinElapsed(true), 220);
      return () => clearTimeout(t);
    }

    const t1 = setTimeout(() => {
      setProgress(48);
      setStageText('Profiller ve eklenti köprüsü hazırlanıyor...');
    }, 360);
    const t2 = setTimeout(() => {
      setProgress(86);
      setStageText('F9 Hızlı Panel & canlı bağlantılar kuruluyor...');
    }, 940);
    const t3 = setTimeout(() => {
      setMinElapsed(true);
    }, 1620);

    return () => {
      clearTimeout(t1);
      clearTimeout(t2);
      clearTimeout(t3);
    };
  }, [reduced]);

  useEffect(() => {
    if (!ready || !minElapsed || exiting) return;
    setProgress(100);
    setStageText(username ? `Hoş geldin, ${username}` : 'Hazır · İyi oyunlar!');
    const hold = setTimeout(() => setExiting(true), reduced ? 60 : 320);
    return () => clearTimeout(hold);
  }, [ready, minElapsed, exiting, username, reduced]);

  useEffect(() => {
    if (!exiting) return;
    const doneTimer = setTimeout(onDone, reduced ? 160 : 420);
    return () => clearTimeout(doneTimer);
  }, [exiting, reduced, onDone]);

  const skip = () => {
    if (!ready || exiting) return;
    setProgress(100);
    setExiting(true);
  };

  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      if ((e.key === 'Escape' || e.key === 'Enter' || e.key === ' ') && ready && !exiting) {
        setProgress(100);
        setExiting(true);
      }
    };
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, [ready, exiting]);

  return (
    <div
      data-testid="splash-intro"
      onClick={skip}
      className={`mw-hero-keep-dark fixed inset-0 z-[100] flex flex-col items-center justify-center overflow-hidden select-none bg-[#040812] ${
        ready ? 'cursor-pointer' : 'cursor-default'
      } transition-[opacity,transform] duration-[420ms] ease-[cubic-bezier(0.22,1,0.36,1)] ${
        exiting ? 'opacity-0 scale-[1.03] pointer-events-none' : 'opacity-100 scale-100'
      }`}
    >
      {/* Solid studio backdrop with clean architectural spotlight (zero particles) */}
      <div
        className="pointer-events-none absolute inset-0"
        style={{
          background:
            'radial-gradient(ellipse 68% 54% at 50% 45%, rgb(var(--mw-accent-deep) / 0.34) 0%, #060d1e 52%, #03060f 100%)'
        }}
      />

      {/* Sweeping diagonal cinema studio beam */}
      <div className="mw-intro-beam pointer-events-none absolute -inset-y-24 w-[42%] left-1/2 -translate-x-1/2" />

      {/* Top & bottom cinema letterbox shutters */}
      <div
        className={`mw-intro-shutter-top pointer-events-none absolute inset-x-0 top-0 h-[44px] bg-[#02050c] border-b border-sky-400/20 transition-transform duration-[420ms] ease-[cubic-bezier(0.22,1,0.36,1)] ${
          exiting ? '-translate-y-full' : 'translate-y-0'
        }`}
      />
      <div
        className={`mw-intro-shutter-bot pointer-events-none absolute inset-x-0 bottom-0 h-[44px] bg-[#02050c] border-t border-sky-400/20 transition-transform duration-[420ms] ease-[cubic-bezier(0.22,1,0.36,1)] ${
          exiting ? 'translate-y-full' : 'translate-y-0'
        }`}
      />

      {/* Crisp horizontal anamorphic ignition streak */}
      <div
        className="mw-intro-slash pointer-events-none absolute left-1/2 top-[44%] -translate-x-1/2 -translate-y-1/2 w-[720px] max-w-[90vw] h-[2px]"
        style={{
          background:
            'linear-gradient(90deg, transparent 0%, rgb(var(--mw-accent) / 0.35) 22%, rgba(255,255,255,0.95) 50%, rgb(var(--mw-accent) / 0.35) 78%, transparent 100%)',
          boxShadow: '0 0 22px rgb(var(--mw-accent) / 0.7)'
        }}
      />

      {/* Center Emblem Stage */}
      <div className="relative z-10 flex flex-col items-center">
        <div className="relative w-[176px] h-[140px] flex items-center justify-center">
          {/* Converging geometric esports wing brackets */}
          <svg
            viewBox="0 0 42 84"
            className="mw-intro-wing-l pointer-events-none absolute left-0 w-[26px] h-[54px]"
            aria-hidden="true"
          >
            <path
              d="M34 6 L10 42 L34 78"
              fill="none"
              stroke="rgb(var(--mw-accent) / 0.78)"
              strokeWidth="2.4"
              strokeLinecap="round"
              strokeLinejoin="round"
            />
            <path
              d="M24 22 L12 42 L24 62"
              fill="none"
              stroke="rgba(255,255,255,0.45)"
              strokeWidth="1.3"
              strokeLinecap="round"
              strokeLinejoin="round"
            />
          </svg>
          <svg
            viewBox="0 0 42 84"
            className="mw-intro-wing-r pointer-events-none absolute right-0 w-[26px] h-[54px]"
            aria-hidden="true"
          >
            <path
              d="M8 6 L32 42 L8 78"
              fill="none"
              stroke="rgb(var(--mw-accent) / 0.78)"
              strokeWidth="2.4"
              strokeLinecap="round"
              strokeLinejoin="round"
            />
            <path
              d="M18 22 L30 42 L18 62"
              fill="none"
              stroke="rgba(255,255,255,0.45)"
              strokeWidth="1.3"
              strokeLinecap="round"
              strokeLinejoin="round"
            />
          </svg>

          {/* Self-drawing sapphire shield/frame stroke */}
          <svg
            viewBox="0 0 132 132"
            className="pointer-events-none absolute w-[124px] h-[124px]"
            aria-hidden="true"
          >
            <rect
              x="10"
              y="10"
              width="112"
              height="112"
              rx="30"
              fill="none"
              stroke="rgb(var(--mw-accent) / 0.65)"
              strokeWidth="1.8"
              className="mw-intro-frame-draw"
            />
          </svg>

          {/* Single clean ignition shockwave */}
          <span
            className="mw-intro-shockwave pointer-events-none absolute w-[96px] h-[96px] rounded-[26px] border"
            style={{ borderColor: 'rgb(var(--mw-accent) / 0.75)' }}
          />

          {/* Soft core backlighting */}
          <div
            className="mw-intro-coreglow pointer-events-none absolute w-24 h-24 rounded-full blur-2xl"
            style={{ background: 'rgb(var(--mw-accent) / 0.5)' }}
          />

          {/* Sculpted Moonweel Crest Tile */}
          <div
            className="mw-intro-crest relative w-[88px] h-[88px] rounded-[24px] overflow-hidden border flex items-center justify-center"
            style={{
              borderColor: 'rgb(var(--mw-accent) / 0.72)',
              background: 'linear-gradient(150deg, #163774 0%, #0a1632 58%, #050c1d 100%)',
              boxShadow:
                'inset 0 1px 0 rgba(255,255,255,0.42), 0 20px 50px -8px rgb(var(--mw-accent-deep) / 0.8), 0 0 32px rgb(var(--mw-accent) / 0.36)'
            }}
          >
            <img
              src="./logo.png"
              alt="Moonweel"
              className="relative z-10 w-[52px] h-[52px] object-contain drop-shadow-[0_6px_14px_rgba(0,0,0,0.6)]"
            />
            <span className="mw-splash-badge-glint pointer-events-none absolute inset-0" />
          </div>
        </div>

        {/* Staggered Letter-by-Letter Kinetic Title Card */}
        <div className="mt-4 overflow-hidden px-4 py-1">
          <h1
            aria-label="MOONWEEL"
            className="flex items-center justify-center font-black text-[38px] uppercase leading-none tracking-[0.2em] pl-[0.2em]"
          >
            {BRAND_LETTERS.map((ch, i) => (
              <span
                key={i}
                className="mw-intro-letter inline-block bg-gradient-to-b from-white via-sky-100 to-sky-300 bg-clip-text text-transparent drop-shadow-[0_6px_20px_rgba(56,189,248,0.32)]"
                style={{ animationDelay: `${260 + i * 42}ms` }}
              >
                {ch}
              </span>
            ))}
          </h1>
        </div>

        {/* Expanding Precision Laser Underline */}
        <div
          className="mw-intro-divider mt-2.5 h-[2px] w-[220px] rounded-full"
          style={{
            background:
              'linear-gradient(90deg, transparent 0%, rgb(var(--mw-accent)) 30%, #ffffff 50%, rgb(var(--mw-accent)) 70%, transparent 100%)',
            boxShadow: '0 0 12px rgb(var(--mw-accent) / 0.7)'
          }}
        />

        {/* Crisp Metadata Strip */}
        <div className="mw-intro-meta mt-3 flex items-center gap-2.5 text-[10.5px] font-bold tracking-[0.22em] uppercase text-slate-300">
          <span>RESMİ İSTEMCİ</span>
          <span className="w-1 h-1 rounded-full bg-sky-400" />
          <span className="tabular-nums text-sky-200">v{appVersion}</span>
          {typeof onlinePlayers === 'number' && onlinePlayers > 0 && (
            <>
              <span className="w-1 h-1 rounded-full bg-emerald-400" />
              <span className="text-emerald-300 tabular-nums tracking-[0.12em]">{onlinePlayers} AKTİF</span>
            </>
          )}
        </div>

        {/* Minimal Sleek Studio Progress Rail */}
        <div className="mw-intro-meta mt-7 w-[270px] space-y-2" style={{ animationDelay: '520ms' }}>
          <div className="relative h-[3px] w-full rounded-full bg-white/10 overflow-hidden">
            <div
              className="mw-progress-flow relative h-full rounded-full transition-[width] duration-[380ms] ease-[cubic-bezier(0.22,1,0.36,1)]"
              style={{
                width: `${progress}%`,
                boxShadow: '0 0 14px rgb(var(--mw-accent) / 0.85)'
              }}
            />
          </div>
          <div className="text-center text-[11px] font-medium text-slate-300/85 h-4 tracking-wide">
            {stageText}
          </div>
        </div>
      </div>

      {/* Subtle Skip Prompt inside bottom letterbox */}
      {ready && !exiting && (
        <div className="pointer-events-none absolute bottom-3.5 z-20 text-[10px] font-semibold uppercase tracking-[0.18em] text-slate-400/80 mw-fade-in">
          Geçmek için tıkla
        </div>
      )}
    </div>
  );
};
