import React, { useEffect, useState } from 'react';
import { Disc3, Pause, Play, SkipBack, SkipForward } from 'lucide-react';
import { SpotifyGlyph } from './OverlayMusicTab';

interface HudMedia {
  hasSession?: boolean;
  isSpotify?: boolean;
  spotifyRunning?: boolean;
  appLabel?: string;
  status?: string;
  title?: string;
  artist?: string;
  positionMs?: number;
  durationMs?: number;
  lastUpdatedMs?: number;
  playbackRate?: number;
  nowMs?: number;
  artDataUrl?: string;
  accentColor?: string;
  canToggle?: boolean;
  canPrevious?: boolean;
  canNext?: boolean;
}

const formatClock = (ms: number): string => {
  const totalSec = Math.max(0, Math.floor(ms / 1000));
  const h = Math.floor(totalSec / 3600);
  const m = Math.floor((totalSec % 3600) / 60);
  const s = totalSec % 60;
  if (h > 0) return `${h}:${m < 10 ? '0' : ''}${m}:${s < 10 ? '0' : ''}${s}`;
  return `${m}:${s < 10 ? '0' : ''}${s}`;
};

export function computeLivePositionMs(
  media: { positionMs?: number; durationMs?: number; lastUpdatedMs?: number; nowMs?: number; playbackRate?: number } | null | undefined,
  playing: boolean,
  receivedAt: number,
  tick: number
): number {
  const duration = Math.max(0, Number(media?.durationMs || 0));
  const basePos = Math.max(0, Number(media?.positionMs || 0));
  if (!playing) return duration > 0 ? Math.min(duration, basePos) : basePos;
  const rate = typeof media?.playbackRate === 'number' && media.playbackRate > 0.1 && media.playbackRate <= 4 ? media.playbackRate : 1;
  const maxDrift = duration > 0 ? duration : 6 * 3600_000;
  const rawDrift = (Number(media?.nowMs || receivedAt)) - (Number(media?.lastUpdatedMs || receivedAt));
  const syncDrift = Math.max(0, Math.min(maxDrift, Number.isFinite(rawDrift) ? rawDrift : 0));
  const elapsed = Math.max(0, Math.min(15_000, tick - receivedAt));
  const pos = basePos + (syncDrift + elapsed) * rate;
  return duration > 0 ? Math.min(duration, Math.max(0, pos)) : Math.max(0, pos);
}

export const MusicHud: React.FC = () => {
  const [media, setMedia] = useState<HudMedia | null>(null);
  const [interactive, setInteractive] = useState(true);
  const [corner, setCorner] = useState<'top-right' | 'top-left' | 'bottom-left' | 'bottom-right'>('top-right');
  const [busy, setBusy] = useState(false);
  const [receivedAt, setReceivedAt] = useState(() => Date.now());
  const [tick, setTick] = useState(() => Date.now());

  useEffect(() => {
    document.documentElement.setAttribute('data-hud', 'transparent');

    window.moonweel.init?.().then((data: any) => {
      const s = data?.config?.settings;
      if (s) {
        setInteractive(s.musicHudInteractive !== false);
        if (s.musicHudCorner) setCorner(s.musicHudCorner);
      }
    }).catch(() => {});

    let alive = true;
    const pull = async () => {
      try {
        const res = await window.moonweel.getMediaState?.();
        if (alive && res) {
          setMedia(res);
          const now = Date.now();
          setReceivedAt(now);
          setTick(now);
        }
      } catch {}
    };
    pull();
    const pollId = window.setInterval(pull, 1800);
    const unsubMedia = window.moonweel.onMediaUpdate
      ? window.moonweel.onMediaUpdate((snap: HudMedia) => {
          setMedia(snap);
          const now = Date.now();
          setReceivedAt(now);
          setTick(now);
        })
      : () => {};
    const unsubState = window.moonweel.onStateChange
      ? window.moonweel.onStateChange((st: any) => {
          const s = st?.config?.settings;
          if (s) {
            setInteractive(s.musicHudInteractive !== false);
            if (s.musicHudCorner) setCorner(s.musicHudCorner);
          }
        })
      : () => {};

    return () => {
      alive = false;
      window.clearInterval(pollId);
      unsubMedia();
      unsubState();
    };
  }, []);

  const playing = Boolean(media?.hasSession && media?.status === 'playing');
  const hasTrack = Boolean(media?.hasSession && (media?.title || media?.artist));

  // Zero idle re-renders when paused or waiting for music
  useEffect(() => {
    if (!playing) return;
    setTick(Date.now());
    const id = window.setInterval(() => setTick(Date.now()), 250);
    return () => window.clearInterval(id);
  }, [playing]);

  const sendCmd = async (cmd: 'prev' | 'toggle' | 'next') => {
    if (!interactive || busy) return;
    setBusy(true);
    try {
      const res = await window.moonweel.mediaCommand?.(cmd);
      if (res) {
        setMedia(res);
        const now = Date.now();
        setReceivedAt(now);
        setTick(now);
      }
    } finally {
      setBusy(false);
    }
  };

  const accent = media?.accentColor || (media?.isSpotify ? '#1db954' : '#38bdf8');
  const duration = Math.max(0, Number(media?.durationMs || 0));
  const pos = computeLivePositionMs(media, playing, receivedAt, tick);
  const pct = duration > 0 ? Math.min(100, (pos / duration) * 100) : 0;

  const isRight = corner === 'top-right' || corner === 'bottom-right';
  const isBottom = corner === 'bottom-left' || corner === 'bottom-right';

  if (!hasTrack) {
    return (
      <div
        className={`w-screen h-screen bg-transparent select-none overflow-hidden flex ${isRight ? 'justify-end' : 'justify-start'} ${
          isBottom ? 'items-end' : 'items-start'
        }`}
      >
        <div
          className="inline-flex items-center gap-2 h-8 px-3 rounded-full border border-white/18"
          style={{
            background: 'linear-gradient(135deg, rgba(16, 22, 36, 0.56) 0%, rgba(8, 12, 22, 0.44) 100%)'
          }}
        >
          <SpotifyGlyph className="w-3.5 h-3.5 text-[#1db954] shrink-0" />
          <span
            className="text-[11px] font-bold text-white/92 tracking-tight whitespace-nowrap"
            style={{ textShadow: '0 1px 4px rgba(0,0,0,0.85)' }}
          >
            Spotify bekleniyor
          </span>
          <span className="text-[9.5px] font-mono text-white/75 px-1.5 py-[1px] rounded-full bg-white/12">F9</span>
        </div>
      </div>
    );
  }

  return (
    <div className="w-screen h-screen bg-transparent select-none overflow-hidden">
      {/* Zero outer box-shadow so transparent frameless Electron window never clips a dark rectangular edge */}
      <div
        className={`relative w-full h-full rounded-[16px] overflow-hidden flex items-center gap-2.5 px-2.5 border transition-opacity duration-200 ${
          playing ? 'opacity-100' : 'opacity-82'
        }`}
        style={{
          background: `linear-gradient(126deg, ${accent}2e 0%, rgba(12, 16, 28, 0.54) 50%, rgba(8, 11, 20, 0.44) 100%)`,
          borderColor: playing ? `${accent}72` : 'rgba(255, 255, 255, 0.20)',
          boxShadow: 'inset 0 1px 0 rgba(255, 255, 255, 0.22), inset 0 -1px 0 rgba(0, 0, 0, 0.28)',
          clipPath: 'inset(0 round 16px)',
          isolation: 'isolate'
        }}
      >
        {/* Soft album-art color aura strictly clipped inside the rounded glass border */}
        {media?.artDataUrl && (
          <img
            src={media.artDataUrl}
            alt=""
            aria-hidden="true"
            className="pointer-events-none absolute inset-0 w-full h-full object-cover opacity-[0.22] blur-xl scale-125 saturate-150"
          />
        )}

        {/* Crisp rounded album art */}
        <div className="relative z-10 w-[52px] h-[52px] rounded-[11px] overflow-hidden shrink-0 bg-black/35 border border-white/24 flex items-center justify-center">
          {media?.artDataUrl ? (
            <img src={media.artDataUrl} alt="" className="w-full h-full object-cover" />
          ) : media?.isSpotify ? (
            <SpotifyGlyph className="w-6 h-6 text-[#1db954]" />
          ) : (
            <Disc3
              className={`w-6 h-6 ${playing ? 'animate-spin' : ''}`}
              style={{ color: accent, animationDuration: '5s' }}
            />
          )}
          {playing && (
            <span className="absolute bottom-1 right-1 px-1 py-[2px] rounded-[5px] bg-black/62 inline-flex items-end gap-[1.5px] h-3.5">
              <span className="mw-eq-bar w-[2px] rounded-full" style={{ backgroundColor: accent, animationDelay: '0ms' }} />
              <span className="mw-eq-bar w-[2px] rounded-full" style={{ backgroundColor: '#ffffff', animationDelay: '160ms' }} />
              <span className="mw-eq-bar w-[2px] rounded-full" style={{ backgroundColor: accent, animationDelay: '310ms' }} />
            </span>
          )}
        </div>

        {/* Balanced title/artist + controls + live inline progress track */}
        <div className="relative z-10 min-w-0 flex-1 flex flex-col justify-center gap-1.5">
          <div className="flex items-center justify-between gap-2 min-w-0">
            <div className="min-w-0 flex-1">
              <div
                className="text-[12.5px] font-extrabold text-white truncate leading-tight tracking-tight"
                style={{ textShadow: '0 1px 6px rgba(0, 0, 0, 0.85)' }}
              >
                {media?.title || 'Bilinmeyen Parça'}
              </div>
              <div
                className="text-[10.5px] font-medium text-white/78 truncate leading-tight mt-[1px]"
                style={{ textShadow: '0 1px 5px rgba(0, 0, 0, 0.85)' }}
              >
                {media?.artist || media?.appLabel || ''}
              </div>
            </div>

            {interactive ? (
              <div className="flex items-center gap-0.5 shrink-0 pl-0.5">
                <button
                  type="button"
                  disabled={media?.canPrevious === false || busy}
                  onClick={() => sendCmd('prev')}
                  title="Önceki"
                  className="w-6 h-6 rounded-full flex items-center justify-center text-white/85 hover:text-white hover:bg-white/18 active:scale-90 transition-all disabled:opacity-30 cursor-pointer"
                >
                  <SkipBack className="w-3 h-3 fill-current" />
                </button>
                <button
                  type="button"
                  disabled={media?.canToggle === false || busy}
                  onClick={() => sendCmd('toggle')}
                  title={playing ? 'Duraklat' : 'Oynat'}
                  className="w-[26px] h-[26px] rounded-full bg-white text-[#080c16] hover:scale-105 active:scale-90 flex items-center justify-center transition-transform disabled:opacity-35 cursor-pointer"
                >
                  {playing ? (
                    <Pause className="w-3 h-3 fill-current" />
                  ) : (
                    <Play className="w-3 h-3 fill-current translate-x-[0.5px]" />
                  )}
                </button>
                <button
                  type="button"
                  disabled={media?.canNext === false || busy}
                  onClick={() => sendCmd('next')}
                  title="Sonraki"
                  className="w-6 h-6 rounded-full flex items-center justify-center text-white/85 hover:text-white hover:bg-white/18 active:scale-90 transition-all disabled:opacity-30 cursor-pointer"
                >
                  <SkipForward className="w-3 h-3 fill-current" />
                </button>
              </div>
            ) : media?.isSpotify ? (
              <SpotifyGlyph className="w-4 h-4 text-[#1db954] shrink-0 opacity-90" />
            ) : (
              <span className="text-[9px] font-bold uppercase tracking-wider text-white/70 px-1.5 py-0.5 rounded-full bg-white/12 shrink-0">
                {media?.appLabel || 'Canlı'}
              </span>
            )}
          </div>

          {/* Slim edge-to-edge timeline row inside the text column (exact live clock) */}
          <div className="flex items-center gap-1.5 min-w-0">
            <span
              className="text-[9.5px] font-mono font-semibold tabular-nums text-white/88 shrink-0"
              style={{ textShadow: '0 1px 4px rgba(0, 0, 0, 0.9)' }}
            >
              {formatClock(pos)}
            </span>
            <div className="relative flex-1 h-[3.5px] rounded-full bg-white/22">
              <div
                className="h-full rounded-full transition-[width] duration-200 ease-linear"
                style={{
                  width: `${pct}%`,
                  background: `linear-gradient(90deg, ${accent} 0%, #ffffff 115%)`
                }}
              />
              {duration > 0 && (
                <span
                  className="absolute top-1/2 -translate-y-1/2 -translate-x-1/2 w-[7px] h-[7px] rounded-full bg-white"
                  style={{ left: `${pct}%` }}
                />
              )}
            </div>
            <span
              className="text-[9.5px] font-mono tabular-nums text-white/68 shrink-0"
              style={{ textShadow: '0 1px 4px rgba(0, 0, 0, 0.9)' }}
            >
              {duration > 0 ? formatClock(duration) : '--:--'}
            </span>
          </div>
        </div>
      </div>
    </div>
  );
};
