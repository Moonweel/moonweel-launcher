import React from 'react';

const FLAKES = Array.from({ length: 28 }, (_, i) => {
  const seed = (i * 73 + 19) % 100;
  const left = `${((i * 3.57 + (seed % 7) * 0.41) % 98) + 1}%`;
  const size = i % 5 === 0 ? 4 : i % 2 === 0 ? 3 : 2;
  const dur = `${7.5 + (i % 6) * 1.45}s`;
  const delay = `-${((i * 0.93) % 9.5).toFixed(2)}s`;
  const drift = `${(i % 2 === 0 ? 1 : -1) * (14 + (i % 4) * 9)}px`;
  const opacity = i % 3 === 0 ? 0.55 : 0.34;
  return { left, size, dur, delay, drift, opacity };
});

/**
 * Lightweight GPU-composited winter snowfall overlay for the launcher UI.
 * Automatically freezes at 0% GPU/CPU when Minecraft is focused via html[data-game-idle='on'].
 */
export const WinterSnowBackdrop: React.FC = () => (
  <div aria-hidden="true" className="pointer-events-none fixed inset-0 z-[5] overflow-hidden">
    {/* Subtle icy frost sheen along top edge */}
    <div
      className="absolute inset-x-0 top-0 h-28 opacity-45"
      style={{
        background:
          'linear-gradient(180deg, rgba(125,211,252,0.10) 0%, rgba(56,189,248,0.03) 55%, transparent 100%)'
      }}
    />
    {FLAKES.map((f, idx) => (
      <span
        key={idx}
        className="mw-winter-flake absolute top-[-10px] rounded-full"
        style={
          {
            left: f.left,
            width: f.size,
            height: f.size,
            opacity: f.opacity,
            backgroundColor: idx % 3 === 0 ? '#bae6fd' : '#ffffff',
            boxShadow: idx % 4 === 0 ? '0 0 6px rgba(125,211,252,0.75)' : 'none',
            animationDuration: f.dur,
            animationDelay: f.delay,
            '--mw-snow-x': f.drift
          } as React.CSSProperties
        }
      />
    ))}
  </div>
);
