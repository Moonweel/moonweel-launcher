import React, { useEffect, useState } from 'react';

interface SplashIntroProps {
  ready: boolean;
  appVersion: string;
  username?: string;
  onlinePlayers?: number;
  reduced?: boolean;
  onDone: () => void;
}

const SPARKS = [
  { left: '10%', top: '76%', size: 2.5, delay: '0.0s', dur: '3.4s', dx: '12px' },
  { left: '16%', top: '86%', size: 2, delay: '0.4s', dur: '3.9s', dx: '-10px' },
  { left: '22%', top: '68%', size: 3, delay: '0.15s', dur: '3.2s', dx: '14px' },
  { left: '28%', top: '82%', size: 2, delay: '0.7s', dur: '3.8s', dx: '-8px' },
  { left: '34%', top: '74%', size: 2.5, delay: '0.25s', dur: '3.5s', dx: '10px' },
  { left: '39%', top: '90%', size: 3, delay: '0.55s', dur: '3.6s', dx: '-14px' },
  { left: '44%', top: '72%', size: 2, delay: '0.1s', dur: '3.1s', dx: '8px' },
  { left: '50%', top: '84%', size: 2.5, delay: '0.35s', dur: '3.7s', dx: '-6px' },
  { left: '56%', top: '70%', size: 3, delay: '0.2s', dur: '3.3s', dx: '12px' },
  { left: '61%', top: '88%', size: 2, delay: '0.6s', dur: '4.0s', dx: '-12px' },
  { left: '67%', top: '76%', size: 2.5, delay: '0.05s', dur: '3.4s', dx: '10px' },
  { left: '73%', top: '82%', size: 3, delay: '0.45s', dur: '3.5s', dx: '-10px' },
  { left: '79%', top: '71%', size: 2, delay: '0.3s', dur: '3.8s', dx: '14px' },
  { left: '84%', top: '85%', size: 2.5, delay: '0.65s', dur: '3.3s', dx: '-8px' },
  { left: '90%', top: '75%', size: 2, delay: '0.2s', dur: '3.9s', dx: '-12px' },
  { left: '48%', top: '64%', size: 2, delay: '0.5s', dur: '2.9s', dx: '9px' },
  { left: '31%', top: '62%', size: 1.8, delay: '0.8s', dur: '3.1s', dx: '-9px' },
  { left: '69%', top: '63%', size: 2.2, delay: '0.12s', dur: '3.2s', dx: '11px' }
];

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
  const [progress, setProgress] = useState(14);
  const [stageText, setStageText] = useState('Moonweel çekirdeği başlatılıyor...');

  useEffect(() => {
    const prefersReduced =
      reduced || (typeof window !== 'undefined' && window.matchMedia?.('(prefers-reduced-motion: reduce)').matches);

    if (prefersReduced) {
      setProgress(100);
      const t = setTimeout(() => setMinElapsed(true), 240);
      return () => clearTimeout(t);
    }

    const t1 = setTimeout(() => {
      setProgress(48);
      setStageText('Profiller ve mod kütüphanesi hazırlanıyor...');
    }, 320);
    const t2 = setTimeout(() => {
      setProgress(84);
      setStageText('F9 Hızlı Panel & gökyüzü stüdyosu bağlanıyor...');
    }, 860);
    const t3 = setTimeout(() => {
      setMinElapsed(true);
    }, 1480);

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
    const hold = setTimeout(() => setExiting(true), reduced ? 60 : 280);
    return () => clearTimeout(hold);
  }, [ready, minElapsed, exiting, username, reduced]);

  useEffect(() => {
    if (!exiting) return;
    const doneTimer = setTimeout(onDone, reduced ? 160 : 390);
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
      className={`mw-hero-keep-dark fixed inset-0 z-[100] flex flex-col items-center justify-center overflow-hidden select-none ${
        ready ? 'cursor-pointer' : 'cursor-default'
      } transition-[opacity,transform] duration-[380ms] ease-[cubic-bezier(0.22,1,0.36,1)] ${
        exiting ? 'opacity-0 scale-[1.045] pointer-events-none' : 'opacity-100 scale-100'
      }`}
      style={{
        background:
          'radial-gradient(ellipse 74% 60% at 50% 42%, rgb(var(--mw-accent-deep) / 0.30) 0%, #070e1f 52%, #030712 100%)'
      }}
    >
      {/* Drifting cosmic aurora orbs */}
      <div
        className="mw-orb-a pointer-events-none absolute -top-28 -left-24 w-[460px] h-[460px] rounded-full blur-[90px] opacity-55"
        style={{ background: 'radial-gradient(circle, rgb(var(--mw-accent-deep) / 0.65), transparent 70%)' }}
      />
      <div
        className="mw-orb-b pointer-events-none absolute -bottom-32 -right-20 w-[440px] h-[440px] rounded-full blur-[90px] opacity-45"
        style={{ background: 'radial-gradient(circle, rgb(var(--mw-accent) / 0.52), transparent 70%)' }}
      />

      {/* Receding subtle perspective floor grid */}
      <div className="pointer-events-none absolute inset-x-0 bottom-0 h-[44%] overflow-hidden opacity-35">
        <div
          className="mw-splash-grid absolute -inset-x-[35%] -top-[20%] bottom-[-60%]"
          style={{
            backgroundImage:
              'linear-gradient(to right, rgb(var(--mw-accent) / 0.22) 1px, transparent 1px), linear-gradient(to bottom, rgb(var(--mw-accent) / 0.22) 1px, transparent 1px)',
            backgroundSize: '48px 48px',
            maskImage: 'linear-gradient(to top, rgba(0,0,0,0.85) 0%, transparent 82%)',
            WebkitMaskImage: 'linear-gradient(to top, rgba(0,0,0,0.85) 0%, transparent 82%)'
          }}
        />
      </div>

      {/* Horizontal subtle horizon flare */}
      <div
        className="pointer-events-none absolute left-1/2 top-[43%] -translate-x-1/2 -translate-y-1/2 w-[560px] max-w-[85vw] h-[2px] opacity-60 mw-splash-flare"
        style={{
          background:
            'linear-gradient(90deg, transparent 0%, rgb(var(--mw-accent) / 0.65) 35%, rgba(255,255,255,0.92) 50%, rgb(var(--mw-accent) / 0.65) 65%, transparent 100%)'
        }}
      />

      {/* Pure-CSS rising starlight sparks */}
      {!reduced && (
        <div className="pointer-events-none absolute inset-0 overflow-hidden">
          {SPARKS.map((s, idx) => (
            <span
              key={idx}
              className="mw-splash-spark absolute rounded-full"
              style={
                {
                  left: s.left,
                  top: s.top,
                  width: s.size,
                  height: s.size,
                  backgroundColor: idx % 3 === 0 ? '#ffffff' : 'rgb(var(--mw-accent-hover))',
                  boxShadow: '0 0 8px rgb(var(--mw-accent) / 0.85)',
                  animationDelay: s.delay,
                  animationDuration: s.dur,
                  '--mw-dx': s.dx
                } as React.CSSProperties
              }
            />
          ))}
        </div>
      )}

      {/* Center Emblem + Orbital Rings */}
      <div className="relative z-10 flex flex-col items-center">
        <div className="relative w-32 h-32 flex items-center justify-center">
          {/* Radiating sonar pulse rings */}
          <span
            className="mw-splash-ring pointer-events-none absolute inset-2 rounded-full border"
            style={{ borderColor: 'rgb(var(--mw-accent) / 0.48)' }}
          />
          <span
            className="mw-splash-ring pointer-events-none absolute inset-2 rounded-full border"
            style={{ borderColor: 'rgb(var(--mw-accent-hover) / 0.34)', animationDelay: '0.78s' }}
          />
          {/* Dual counter-rotating precision orbital halos */}
          <svg
            viewBox="0 0 140 140"
            className="mw-splash-orbit pointer-events-none absolute inset-0 w-full h-full"
            aria-hidden="true"
          >
            <circle
              cx="70"
              cy="70"
              r="64"
              fill="none"
              stroke="rgb(var(--mw-accent) / 0.42)"
              strokeWidth="1.25"
              strokeDasharray="34 18 10 18"
              strokeLinecap="round"
            />
          </svg>
          <svg
            viewBox="0 0 140 140"
            className="mw-splash-orbit-rev pointer-events-none absolute inset-2.5 w-[calc(100%-20px)] h-[calc(100%-20px)]"
            aria-hidden="true"
          >
            <circle
              cx="70"
              cy="70"
              r="62"
              fill="none"
              stroke="rgb(var(--mw-accent-hover) / 0.32)"
              strokeWidth="1.2"
              strokeDasharray="16 28 48 28"
              strokeLinecap="round"
            />
          </svg>

          {/* Back glow core */}
          <div
            className="pointer-events-none absolute w-24 h-24 rounded-full blur-2xl opacity-70"
            style={{ background: 'rgb(var(--mw-accent) / 0.55)' }}
          />

          {/* Glass Emblem Tile */}
          <div
            className="mw-splash-logo relative w-[86px] h-[86px] rounded-[24px] overflow-hidden border flex items-center justify-center shadow-2xl"
            style={{
              borderColor: 'rgb(var(--mw-accent) / 0.62)',
              background: 'linear-gradient(145deg, #163268 0%, #09142c 62%, #060d1e 100%)',
              boxShadow:
                'inset 0 1px 0 rgba(255,255,255,0.34), 0 18px 46px -8px rgb(var(--mw-accent-deep) / 0.72), 0 0 28px rgb(var(--mw-accent) / 0.32)'
            }}
          >
            <img src="./logo.png" alt="Moonweel" className="relative z-10 w-12 h-12 object-contain drop-shadow-[0_6px_14px_rgba(0,0,0,0.55)]" />
            <span className="mw-splash-badge-glint pointer-events-none absolute inset-0" />
          </div>
        </div>

        {/* Masked Wordmark Reveal */}
        <div className="mt-5 overflow-hidden px-3">
          <h1
            className="mw-splash-word mw-word-shimmer font-black text-[34px] tracking-[0.22em] uppercase leading-none pl-[0.22em]"
            style={{
              backgroundImage:
                'linear-gradient(105deg, #e2e8f0 0%, #ffffff 30%, rgb(var(--mw-accent-hover)) 48%, #ffffff 66%, #cbd5e1 100%)',
              backgroundSize: '230% 100%',
              WebkitBackgroundClip: 'text',
              color: 'transparent'
            }}
          >
            MOONWEEL
          </h1>
        </div>

        <div className="mw-splash-sub mt-2.5 flex items-center gap-2 text-[10.5px] font-bold tracking-[0.22em] uppercase text-slate-300/90">
          <span>RESMİ İSTEMCİ</span>
          <span className="w-1 h-1 rounded-full" style={{ backgroundColor: 'rgb(var(--mw-accent))' }} />
          <span className="tabular-nums text-sky-200">v{appVersion}</span>
          {typeof onlinePlayers === 'number' && onlinePlayers > 0 && (
            <>
              <span className="w-1 h-1 rounded-full bg-emerald-400" />
              <span className="text-emerald-300 tabular-nums tracking-[0.12em]">{onlinePlayers} AKTİF</span>
            </>
          )}
        </div>

        {/* Sleek Liquid-Glow Loading Bar */}
        <div className="mw-splash-sub mt-7 w-[264px] space-y-2.5" style={{ animationDelay: '220ms' }}>
          <div className="relative h-[4px] w-full rounded-full bg-white/10 overflow-hidden">
            <div
              className="mw-progress-flow relative h-full rounded-full transition-[width] duration-[420ms] ease-[cubic-bezier(0.22,1,0.36,1)]"
              style={{
                width: `${progress}%`,
                boxShadow: '0 0 14px rgb(var(--mw-accent) / 0.85)'
              }}
            >
              <span className="absolute right-0 top-1/2 -translate-y-1/2 w-2.5 h-2.5 rounded-full bg-white shadow-[0_0_10px_#ffffff]" />
            </div>
          </div>
          <div className="text-center text-[11px] font-medium text-slate-300/80 h-4 tracking-wide">
            {stageText}
          </div>
        </div>
      </div>

      {/* Subtle Corner Skip Hint */}
      {ready && !exiting && (
        <div className="pointer-events-none absolute bottom-5 text-[10.5px] font-medium text-slate-400/70 tracking-wide mw-fade-in">
          Devam etmek için tıkla
        </div>
      )}
    </div>
  );
};
