import React, { useEffect, useState } from 'react';

interface SplashIntroProps {
  ready: boolean;
  appVersion: string;
  username?: string;
  onlinePlayers?: number;
  reduced?: boolean;
  onDone: () => void;
}

/**
 * Moonweel Client v3.0 ultra-fast kinetic curtain reveal (~460 ms).
 * Never stalls the user with fake loading bars — opens straight into the full-bleed stage.
 */
export const SplashIntro: React.FC<SplashIntroProps> = ({
  ready,
  appVersion,
  reduced = false,
  onDone
}) => {
  const [minElapsed, setMinElapsed] = useState(false);
  const [exiting, setExiting] = useState(false);

  useEffect(() => {
    const prefersReduced =
      reduced || (typeof window !== 'undefined' && window.matchMedia?.('(prefers-reduced-motion: reduce)').matches);
    const t = setTimeout(() => setMinElapsed(true), prefersReduced ? 60 : 380);
    return () => clearTimeout(t);
  }, [reduced]);

  useEffect(() => {
    if (!ready || !minElapsed || exiting) return;
    setExiting(true);
  }, [ready, minElapsed, exiting]);

  useEffect(() => {
    if (!exiting) return;
    const doneTimer = setTimeout(onDone, reduced ? 100 : 240);
    return () => clearTimeout(doneTimer);
  }, [exiting, reduced, onDone]);

  return (
    <div
      data-testid="splash-intro"
      onClick={() => ready && setExiting(true)}
      className={`mw-hero-keep-dark fixed inset-0 z-[100] flex flex-col items-center justify-center overflow-hidden select-none bg-[#050811] transition-[opacity,transform] duration-[240ms] ease-out ${
        exiting ? 'opacity-0 scale-[1.02] pointer-events-none' : 'opacity-100 scale-100'
      }`}
    >
      <div
        className="pointer-events-none absolute inset-0"
        style={{
          background:
            'radial-gradient(ellipse 55% 45% at 50% 48%, rgb(var(--mw-accent-deep) / 0.22) 0%, #050811 65%)'
        }}
      />
      <div className="relative z-10 flex flex-col items-center gap-3.5">
        <div
          className="w-[68px] h-[68px] rounded-[20px] border border-sky-400/45 flex items-center justify-center shadow-[0_18px_42px_-10px_rgba(14,165,233,0.45)]"
          style={{ background: 'linear-gradient(155deg, #132c5c 0%, #091326 65%, #050914 100%)' }}
        >
          <img src="./logo.png" alt="Moonweel" className="w-[38px] h-[38px] object-contain" />
        </div>
        <div className="flex flex-col items-center gap-1">
          <div className="text-[19px] font-black tracking-[0.26em] pl-[0.26em] text-white">MOONWEEL</div>
          <div className="text-[10px] font-semibold tracking-[0.22em] text-slate-400 uppercase">
            CLIENT v{appVersion}
          </div>
        </div>
      </div>
    </div>
  );
};
