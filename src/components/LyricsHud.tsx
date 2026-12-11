import React, { useEffect, useRef, useState } from 'react';
import { computeLivePositionMs } from './MusicHud';

interface HudMedia {
  hasSession?: boolean;
  isSpotify?: boolean;
  status?: string;
  title?: string;
  artist?: string;
  album?: string;
  positionMs?: number;
  durationMs?: number;
  lastUpdatedMs?: number;
  playbackRate?: number;
  nowMs?: number;
  accentColor?: string;
}

interface LyricLine {
  timeMs: number;
  text: string;
}

function findActiveIndex(lines: LyricLine[], posMs: number): number {
  let lo = 0;
  let hi = lines.length - 1;
  let ans = -1;
  while (lo <= hi) {
    const mid = (lo + hi) >> 1;
    if (lines[mid].timeMs <= posMs) {
      ans = mid;
      lo = mid + 1;
    } else {
      hi = mid - 1;
    }
  }
  return ans;
}

export const LyricsHud: React.FC = () => {
  const [media, setMedia] = useState<HudMedia | null>(null);
  const [receivedAt, setReceivedAt] = useState(() => Date.now());
  const [tick, setTick] = useState(() => Date.now());
  const [lines, setLines] = useState<LyricLine[]>([]);
  const lastTrackKeyRef = useRef('');

  useEffect(() => {
    document.documentElement.setAttribute('data-hud', 'transparent');

    let alive = true;
    const pull = async () => {
      try {
        const res = await window.moonweel.getMediaState?.();
        if (alive && res) {
          setMedia(res);
          setReceivedAt(Date.now());
        }
      } catch {}
    };
    pull();
    const pollId = window.setInterval(pull, 2400);
    const unsub = window.moonweel.onMediaUpdate
      ? window.moonweel.onMediaUpdate((snap: HudMedia) => {
          setMedia(snap);
          setReceivedAt(Date.now());
        })
      : () => {};

    return () => {
      alive = false;
      window.clearInterval(pollId);
      unsub();
    };
  }, []);

  const title = (media?.title || '').trim();
  const artist = (media?.artist || '').trim();
  const album = (media?.album || '').trim();
  const durationMs = Math.max(0, Number(media?.durationMs || 0));
  const playing = Boolean(media?.hasSession && media?.status === 'playing' && title);

  useEffect(() => {
    const key = title ? `${title.toLowerCase()}|${artist.toLowerCase()}` : '';
    if (key === lastTrackKeyRef.current) return;
    lastTrackKeyRef.current = key;
    if (!key) {
      setLines([]);
      return;
    }
    let cancelled = false;
    setLines([]);
    window.moonweel
      .getLyrics?.({
        title,
        artist,
        album,
        durationSec: durationMs > 0 ? Math.round(durationMs / 1000) : undefined
      })
      .then((res: any) => {
        if (cancelled) return;
        if (res?.found && Array.isArray(res.lines)) {
          setLines(res.lines);
        } else {
          setLines([]);
        }
      })
      .catch(() => {
        if (!cancelled) setLines([]);
      });
    return () => {
      cancelled = true;
    };
  }, [title, artist, album, durationMs]);

  // Zero idle re-renders when paused or when a track has no synced lyrics
  useEffect(() => {
    if (!playing || lines.length === 0) return;
    setTick(Date.now());
    const id = window.setInterval(() => setTick(Date.now()), 140);
    return () => window.clearInterval(id);
  }, [playing, lines.length]);

  if (!playing || lines.length === 0) {
    return null;
  }

  // Slight 180 ms lead compensates for GSMTC timeline reporting latency so lyrics feel locked to the beat
  const posMs = computeLivePositionMs(media, playing, receivedAt, tick) + 180;

  const idx = findActiveIndex(lines, posMs);
  if (idx < 0) return null;

  const current = lines[idx]?.text || '';
  if (!current) return null;

  let next = '';
  for (let i = idx + 1; i < Math.min(lines.length, idx + 3); i++) {
    if (lines[i].text) {
      next = lines[i].text;
      break;
    }
  }

  const accent = media?.accentColor || (media?.isSpotify ? '#1db954' : '#38bdf8');

  return (
    <div className="w-screen h-screen select-none pointer-events-none overflow-hidden flex flex-col items-center justify-center px-6 text-center">
      <div
        key={`${idx}-${current}`}
        className="mw-lyric-in max-w-full flex flex-col items-center gap-1"
      >
        <div
          className="text-[22px] font-black tracking-[-0.015em] text-white leading-tight max-w-full truncate px-3"
          style={{
            textShadow: `0 2px 10px rgba(0, 0, 0, 0.92), 0 0 22px ${accent}cc, 0 0 6px rgba(0, 0, 0, 0.95)`
          }}
        >
          {current}
        </div>
        {next && (
          <div
            className="text-[12.5px] font-semibold tracking-tight text-white/62 leading-tight max-w-[88%] truncate px-2"
            style={{
              textShadow: '0 1px 8px rgba(0, 0, 0, 0.92), 0 0 4px rgba(0, 0, 0, 0.95)'
            }}
          >
            {next}
          </div>
        )}
      </div>
    </div>
  );
};
