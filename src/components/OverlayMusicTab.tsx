import React, { useEffect, useRef, useState } from 'react';
import {
  Shuffle,
  SkipBack,
  Play,
  Pause,
  SkipForward,
  Repeat,
  Repeat1,
  Volume2,
  Volume1,
  VolumeX,
  ExternalLink,
  RefreshCw,
  Music2,
  Disc3,
  Pin,
  PinOff,
  MousePointerClick,
  Filter,
  PictureInPicture2,
  Globe,
  AlignCenter
} from 'lucide-react';

export interface OverlayMediaSession {
  appId: string;
  label: string;
  isSpotify: boolean;
  status: string;
  title: string;
  active: boolean;
}

export interface OverlayMediaState {
  ok?: boolean;
  available?: boolean;
  hasSession?: boolean;
  spotifyRunning?: boolean;
  sessions?: OverlayMediaSession[];
  nowMs?: number;
  appId?: string;
  appLabel?: string;
  isSpotify?: boolean;
  status?: string;
  title?: string;
  artist?: string;
  album?: string;
  positionMs?: number;
  durationMs?: number;
  lastUpdatedMs?: number;
  playbackRate?: number;
  shuffle?: boolean;
  repeat?: 'none' | 'list' | 'track';
  canToggle?: boolean;
  canPrevious?: boolean;
  canNext?: boolean;
  canSeek?: boolean;
  canShuffle?: boolean;
  canRepeat?: boolean;
  artKey?: string;
  artDataUrl?: string;
  accentColor?: string;
  hasVolume?: boolean;
  volume?: number;
  muted?: boolean;
  error?: string;
}

export type MusicHudCorner = 'top-right' | 'top-left' | 'bottom-left' | 'bottom-right';
export type MusicLyricsMode = '3d' | '2d';
export type MusicLyricsPosition = 'side' | 'front' | 'sky';

export const SpotifyGlyph: React.FC<{ className?: string }> = ({ className = 'w-4 h-4' }) => (
  <svg viewBox="0 0 24 24" fill="currentColor" className={className} aria-hidden="true">
    <path d="M12 2a10 10 0 1 0 0 20 10 10 0 0 0 0-20zm4.58 14.42a.75.75 0 0 1-1.03.25c-2.82-1.72-6.37-2.11-10.55-1.15a.75.75 0 0 1-.33-1.46c4.57-1.05 8.49-.6 11.66 1.33.35.22.46.68.25 1.03zm1.22-2.72a.94.94 0 0 1-1.29.31c-3.23-1.99-8.15-2.56-11.97-1.4a.94.94 0 1 1-.55-1.8c4.36-1.32 9.79-.68 13.5 1.6.44.27.58.85.31 1.29zm.1-2.83c-3.87-2.3-10.26-2.51-13.96-1.39a1.12 1.12 0 1 1-.65-2.15c4.25-1.29 11.31-1.04 15.76 1.6a1.12 1.12 0 0 1-1.15 1.94z" />
  </svg>
);

const formatTime = (ms: number): string => {
  const totalSec = Math.max(0, Math.floor(ms / 1000));
  const h = Math.floor(totalSec / 3600);
  const m = Math.floor((totalSec % 3600) / 60);
  const s = totalSec % 60;
  const pad = (n: number) => (n < 10 ? `0${n}` : `${n}`);
  return h > 0 ? `${h}:${pad(m)}:${pad(s)}` : `${pad(m)}:${pad(s)}`;
};

interface OverlayMusicTabProps {
  media: OverlayMediaState | null;
  receivedAt: number;
  loading: boolean;
  busyCmd: string | null;
  hudEnabled: boolean;
  hudCorner: MusicHudCorner;
  hudInteractive: boolean;
  spotifyOnly: boolean;
  lyricsEnabled: boolean;
  lyricsMode: MusicLyricsMode;
  lyricsPosition: MusicLyricsPosition;
  lyricsOffsetMs: number;
  onCommand: (cmd: string, args?: Record<string, unknown>) => Promise<void>;
  onRefresh: () => Promise<void>;
  onOpenSpotify: (web?: boolean) => Promise<void>;
  onToggleHud: (enabled: boolean) => Promise<void>;
  onChangeCorner: (corner: MusicHudCorner) => Promise<void>;
  onToggleInteractive: (interactive: boolean) => Promise<void>;
  onToggleSpotifyOnly: (only: boolean) => Promise<void>;
  onToggleLyrics: (enabled: boolean) => Promise<void>;
  onChangeLyricsMode: (mode: MusicLyricsMode) => Promise<void>;
  onChangeLyricsPos: (pos: MusicLyricsPosition) => Promise<void>;
  onChangeLyricsOffset: (offsetMs: number) => Promise<void>;
}

export const OverlayMusicTab: React.FC<OverlayMusicTabProps> = ({
  media,
  receivedAt,
  loading,
  busyCmd,
  hudEnabled,
  hudCorner,
  hudInteractive,
  spotifyOnly,
  lyricsEnabled,
  lyricsMode,
  lyricsPosition,
  lyricsOffsetMs,
  onCommand,
  onRefresh,
  onOpenSpotify,
  onToggleHud,
  onChangeCorner,
  onToggleInteractive,
  onToggleSpotifyOnly,
  onToggleLyrics,
  onChangeLyricsMode,
  onChangeLyricsPos,
  onChangeLyricsOffset
}) => {
  const [tick, setTick] = useState(() => Date.now());
  const [dragPosMs, setDragPosMs] = useState<number | null>(null);
  const [localVol, setLocalVol] = useState<number | null>(null);
  const volTimerRef = useRef<number | null>(null);
  const barRef = useRef<HTMLDivElement | null>(null);

  const isPlaying = Boolean(media?.hasSession && media?.status === 'playing');
  const accent = media?.accentColor || (media?.isSpotify ? '#1db954' : '#38bdf8');
  const durationMs = Math.max(0, Number(media?.durationMs || 0));

  useEffect(() => {
    if (!isPlaying) return;
    const id = window.setInterval(() => {
      if (document.hidden) return;
      setTick(Date.now());
    }, 250);
    return () => window.clearInterval(id);
  }, [isPlaying]);

  useEffect(() => {
    setLocalVol(null);
  }, [media?.appId]);

  useEffect(() => {
    return () => {
      if (volTimerRef.current) window.clearTimeout(volTimerRef.current);
    };
  }, []);

  const basePos = Math.max(0, Number(media?.positionMs || 0));
  const rate = typeof media?.playbackRate === 'number' && media.playbackRate > 0.1 && media.playbackRate <= 4 ? media.playbackRate : 1;
  const maxDrift = durationMs > 0 ? durationMs : 6 * 3600_000;
  const rawDrift = (media?.nowMs || receivedAt) - (media?.lastUpdatedMs || receivedAt);
  const syncDrift = isPlaying ? Math.max(0, Math.min(maxDrift, Number.isFinite(rawDrift) ? rawDrift : 0)) : 0;
  const elapsed = isPlaying ? Math.max(0, Math.min(15_000, tick - receivedAt)) : 0;
  const livePosMs = durationMs > 0 ? Math.min(durationMs, basePos + (syncDrift + elapsed) * rate) : basePos + (syncDrift + elapsed) * rate;
  const shownPosMs = dragPosMs !== null ? dragPosMs : livePosMs;
  const progressPct = durationMs > 0 ? Math.max(0, Math.min(100, (shownPosMs / durationMs) * 100)) : 0;

  const displayVol = localVol !== null ? localVol : (typeof media?.volume === 'number' ? media.volume : 100);
  const isMuted = Boolean(media?.muted || displayVol === 0);

  const calcMsFromClientX = (clientX: number): number => {
    const el = barRef.current;
    if (!el || durationMs <= 0) return 0;
    const rect = el.getBoundingClientRect();
    const ratio = Math.max(0, Math.min(1, (clientX - rect.left) / Math.max(1, rect.width)));
    return Math.round(ratio * durationMs);
  };

  const handleBarPointerDown = (e: React.PointerEvent<HTMLDivElement>) => {
    if (!media?.canSeek || durationMs <= 0) return;
    e.currentTarget.setPointerCapture(e.pointerId);
    setDragPosMs(calcMsFromClientX(e.clientX));
  };

  const handleBarPointerMove = (e: React.PointerEvent<HTMLDivElement>) => {
    if (dragPosMs === null) return;
    setDragPosMs(calcMsFromClientX(e.clientX));
  };

  const handleBarPointerUp = async (e: React.PointerEvent<HTMLDivElement>) => {
    if (dragPosMs === null) return;
    const target = calcMsFromClientX(e.clientX);
    try { e.currentTarget.releasePointerCapture(e.pointerId); } catch {}
    setDragPosMs(null);
    await onCommand('seek', { positionMs: target });
  };

  const handleVolumeChange = (nextVal: number) => {
    const clamped = Math.max(0, Math.min(100, Math.round(nextVal)));
    setLocalVol(clamped);
    if (volTimerRef.current) window.clearTimeout(volTimerRef.current);
    volTimerRef.current = window.setTimeout(() => {
      onCommand('volume', { level: clamped }).finally(() => setLocalVol(null));
    }, 60);
  };

  const nextRepeatMode = (): 'none' | 'list' | 'track' => {
    if (media?.repeat === 'list') return 'track';
    if (media?.repeat === 'track') return 'none';
    return 'list';
  };

  const repeatLabel =
    media?.repeat === 'track' ? 'Tek parça tekrarla' : media?.repeat === 'list' ? 'Listeyi tekrarla' : 'Tekrar kapalı';

  const sessions = media?.sessions || [];
  const hasTrack = Boolean(media?.hasSession && (media?.title || media?.artist));

  return (
    <div className="space-y-3 h-full flex flex-col justify-between" data-testid="overlay-music-view">
      {/* Main Glassmorphic Dynamic-Accent Spotify Stage */}
      {hasTrack ? (
        <section
          className="mw-hero-keep-dark relative flex-1 min-h-[340px] rounded-2xl overflow-hidden border flex flex-col justify-between p-5"
          style={{
            background: `radial-gradient(ellipse 75% 95% at 18% 28%, ${accent}42, transparent 66%), radial-gradient(ellipse 55% 75% at 88% 82%, ${accent}22, transparent 70%), linear-gradient(145deg, #070c17 0%, #0b1324 55%, #070b14 100%)`,
            borderColor: `${accent}48`,
            boxShadow: `inset 0 1px 0 rgba(255,255,255,0.09), 0 18px 40px rgba(0,0,0,0.42)`
          }}
        >
          {media?.artDataUrl && (
            <>
              <img
                src={media.artDataUrl}
                alt=""
                aria-hidden="true"
                className="pointer-events-none absolute inset-0 w-full h-full object-cover opacity-[0.17] blur-2xl scale-125"
              />
              <div
                className="pointer-events-none absolute inset-0"
                style={{
                  background: 'linear-gradient(180deg, rgba(6,10,19,0.52) 0%, rgba(7,12,23,0.72) 60%, rgba(6,10,19,0.92) 100%)'
                }}
              />
            </>
          )}

          {/* Top Source Strip */}
          <div className="relative z-10 flex items-center justify-between gap-2 flex-wrap">
            <div className="flex items-center gap-1.5 flex-wrap">
              <span
                className="inline-flex items-center gap-1.5 h-7 px-2.5 rounded-full text-[11px] font-bold border bg-black/40 text-white"
                style={{ borderColor: media?.isSpotify ? 'rgba(29,185,84,0.55)' : `${accent}66` }}
              >
                {media?.isSpotify ? (
                  <SpotifyGlyph className="w-3.5 h-3.5 text-[#1db954]" />
                ) : (
                  <Music2 className="w-3.5 h-3.5" style={{ color: accent }} />
                )}
                <span>{media?.appLabel || 'Spotify'}</span>
                <span className="text-white/35">·</span>
                <span className={isPlaying ? 'text-[#4ade80]' : 'text-slate-300'}>
                  {isPlaying ? 'Çalıyor' : 'Duraklatıldı'}
                </span>
              </span>

              {sessions.length > 1 &&
                sessions.map((s) => (
                  <button
                    key={s.appId}
                    type="button"
                    onClick={() => !s.active && onCommand('select', { appId: s.appId })}
                    className={`h-6 px-2 rounded-full text-[10.5px] font-semibold border transition-colors ${
                      s.active
                        ? 'bg-white/20 border-white/40 text-white'
                        : 'bg-black/30 hover:bg-white/10 border-white/12 text-slate-300'
                    }`}
                    title={s.title || s.label}
                  >
                    {s.label}
                  </button>
                ))}
            </div>

            <div className="flex items-center gap-1.5">
              <button
                type="button"
                onClick={() => onToggleHud(!hudEnabled)}
                className={`h-7 px-2.5 rounded-lg border text-[11px] font-bold inline-flex items-center gap-1.5 transition-colors ${
                  hudEnabled
                    ? 'bg-emerald-500/20 border-emerald-400/55 text-emerald-200 hover:bg-emerald-500/28'
                    : 'bg-sky-500/18 border-sky-400/50 text-sky-100 hover:bg-sky-500/28'
                }`}
                title="Minecraft ekranının köşesinde mini müzik kartını göster/gizle"
              >
                {hudEnabled ? <Pin className="w-3 h-3" /> : <PinOff className="w-3 h-3" />}
                {hudEnabled ? 'Köşede Sabit' : 'Sağ Üste Sabitle'}
              </button>
              <button
                type="button"
                onClick={() => onOpenSpotify(false)}
                className="h-7 px-2.5 rounded-lg bg-white/10 hover:bg-white/18 border border-white/15 text-[11px] font-semibold text-white inline-flex items-center gap-1.5 transition-colors"
              >
                <SpotifyGlyph className="w-3 h-3 text-[#1db954]" />
                Spotify’ı Aç
                <ExternalLink className="w-2.5 h-2.5 opacity-70" />
              </button>
              <button
                type="button"
                onClick={onRefresh}
                disabled={loading}
                title="Yenile"
                className="w-7 h-7 rounded-lg bg-white/10 hover:bg-white/18 border border-white/15 text-slate-200 flex items-center justify-center transition-colors disabled:opacity-50"
              >
                <RefreshCw className={`w-3.5 h-3.5 ${loading ? 'animate-spin' : ''}`} />
              </button>
            </div>
          </div>

          {/* Center Track Showcase + Interactive Scrub Bar */}
          <div className="relative z-10 flex items-center gap-6 my-auto py-3">
            <div
              className="w-[144px] h-[144px] rounded-2xl overflow-hidden shrink-0 border border-white/20 bg-[#0b1222] flex items-center justify-center relative"
              style={{ boxShadow: `0 20px 44px ${accent}48, 0 8px 18px rgba(0,0,0,0.55)` }}
            >
              {media?.artDataUrl ? (
                <img src={media.artDataUrl} alt={media.title || 'Albüm kapağı'} className="w-full h-full object-cover" />
              ) : media?.isSpotify ? (
                <SpotifyGlyph className="w-14 h-14 text-[#1db954]/90" />
              ) : (
                <Disc3
                  className={`w-14 h-14 ${isPlaying ? 'animate-spin' : ''}`}
                  style={{ color: accent, animationDuration: '6s' }}
                />
              )}
              {isPlaying && (
                <div className="absolute bottom-2 right-2 px-1.5 py-1 rounded-lg bg-black/65 border border-white/15 inline-flex items-end gap-[2.5px] h-5">
                  <span className="mw-eq-bar w-[2.5px] rounded-full" style={{ backgroundColor: accent, animationDelay: '0ms' }} />
                  <span className="mw-eq-bar w-[2.5px] rounded-full" style={{ backgroundColor: accent, animationDelay: '160ms' }} />
                  <span className="mw-eq-bar w-[2.5px] rounded-full" style={{ backgroundColor: accent, animationDelay: '320ms' }} />
                  <span className="mw-eq-bar w-[2.5px] rounded-full" style={{ backgroundColor: accent, animationDelay: '110ms' }} />
                </div>
              )}
            </div>

            <div className="min-w-0 flex-1 space-y-4">
              <div className="space-y-1">
                <h2
                  className="text-[26px] font-black tracking-tight text-white leading-tight truncate"
                  title={media?.title || ''}
                >
                  {media?.title || 'Bilinmeyen Parça'}
                </h2>
                <div className="text-[15px] font-semibold text-slate-100 truncate" title={media?.artist || ''}>
                  {media?.artist || media?.appLabel || ''}
                </div>
                {media?.album && (
                  <div className="text-[12.5px] font-medium text-slate-300/80 truncate" title={media.album}>
                    {media.album}
                  </div>
                )}
              </div>

              {/* Smooth Interactive Seek Timeline */}
              <div className="space-y-1.5">
                <div
                  ref={barRef}
                  data-testid="music-seek-bar"
                  onPointerDown={handleBarPointerDown}
                  onPointerMove={handleBarPointerMove}
                  onPointerUp={handleBarPointerUp}
                  onPointerCancel={handleBarPointerUp}
                  className={`group relative h-5 flex items-center touch-none ${media?.canSeek ? 'cursor-pointer' : 'cursor-default'}`}
                >
                  <div className="w-full h-[6px] group-hover:h-[7px] rounded-full bg-white/18 overflow-hidden transition-[height]">
                    <div
                      className="h-full rounded-full"
                      style={{
                        width: `${progressPct}%`,
                        background: `linear-gradient(90deg, ${accent} 0%, #ffffff 130%)`,
                        boxShadow: `0 0 12px ${accent}99`
                      }}
                    />
                  </div>
                  {durationMs > 0 && (
                    <div
                      className="absolute top-1/2 -translate-y-1/2 -translate-x-1/2 w-3.5 h-3.5 rounded-full bg-white shadow-[0_0_10px_rgba(255,255,255,0.85)] transition-transform group-hover:scale-125"
                      style={{ left: `${progressPct}%` }}
                    />
                  )}
                </div>
                <div className="flex items-center justify-between text-[11.5px] font-mono tabular-nums text-slate-300/90">
                  <span>{formatTime(shownPosMs)}</span>
                  <span>{durationMs > 0 ? formatTime(durationMs) : '--:--'}</span>
                </div>
              </div>
            </div>
          </div>

          {/* Bottom Transport Controls & Per-App Volume */}
          <div className="relative z-10 pt-3.5 border-t border-white/12 flex items-center justify-between gap-4">
            {/* Left indicator */}
            <div className="w-[215px] text-[10.5px] text-slate-300/80 truncate hidden sm:block">
              {media?.shuffle ? 'Karışık açık' : 'Sıralı çalma'} · {repeatLabel}
            </div>

            {/* Center 5-button cluster */}
            <div className="flex items-center gap-3">
              <button
                type="button"
                data-testid="music-btn-shuffle"
                disabled={media?.canShuffle === false || busyCmd === 'shuffle'}
                onClick={() => onCommand('shuffle', { enabled: !media?.shuffle })}
                title={media?.shuffle ? 'Karıştırmayı kapat' : 'Karıştır'}
                className="relative w-9 h-9 rounded-xl flex items-center justify-center hover:bg-white/12 transition-colors disabled:opacity-35"
                style={{ color: media?.shuffle ? accent : '#cbd5e1' }}
              >
                <Shuffle className="w-4 h-4" />
                {media?.shuffle && (
                  <span className="absolute bottom-1 w-1 h-1 rounded-full" style={{ backgroundColor: accent }} />
                )}
              </button>

              <button
                type="button"
                data-testid="music-btn-prev"
                disabled={media?.canPrevious === false || busyCmd === 'prev'}
                onClick={() => onCommand('prev')}
                title="Önceki parça"
                className="w-10 h-10 rounded-xl flex items-center justify-center text-white hover:bg-white/14 active:scale-95 transition-all disabled:opacity-35"
              >
                <SkipBack className="w-5 h-5 fill-current" />
              </button>

              <button
                type="button"
                data-testid="music-btn-toggle"
                disabled={media?.canToggle === false || busyCmd === 'toggle'}
                onClick={() => onCommand('toggle')}
                title={isPlaying ? 'Duraklat' : 'Oynat'}
                className="w-12 h-12 rounded-full bg-white hover:scale-[1.06] active:scale-95 text-[#060b16] flex items-center justify-center transition-transform disabled:opacity-45"
                style={{ boxShadow: `0 6px 24px ${accent}70` }}
              >
                {isPlaying ? (
                  <Pause className="w-5 h-5 fill-current" />
                ) : (
                  <Play className="w-5 h-5 fill-current translate-x-[1px]" />
                )}
              </button>

              <button
                type="button"
                data-testid="music-btn-next"
                disabled={media?.canNext === false || busyCmd === 'next'}
                onClick={() => onCommand('next')}
                title="Sonraki parça"
                className="w-10 h-10 rounded-xl flex items-center justify-center text-white hover:bg-white/14 active:scale-95 transition-all disabled:opacity-35"
              >
                <SkipForward className="w-5 h-5 fill-current" />
              </button>

              <button
                type="button"
                data-testid="music-btn-repeat"
                disabled={media?.canRepeat === false || busyCmd === 'repeat'}
                onClick={() => onCommand('repeat', { mode: nextRepeatMode() })}
                title={repeatLabel}
                className="relative w-9 h-9 rounded-xl flex items-center justify-center hover:bg-white/12 transition-colors disabled:opacity-35"
                style={{ color: media?.repeat && media.repeat !== 'none' ? accent : '#cbd5e1' }}
              >
                {media?.repeat === 'track' ? <Repeat1 className="w-4 h-4" /> : <Repeat className="w-4 h-4" />}
                {media?.repeat && media.repeat !== 'none' && (
                  <span className="absolute bottom-1 w-1 h-1 rounded-full" style={{ backgroundColor: accent }} />
                )}
              </button>
            </div>

            {/* Right per-app volume slider (never alters Minecraft audio) */}
            <div
              className="w-[215px] flex items-center justify-end gap-2"
              title={`Yalnızca ${media?.appLabel || 'müzik uygulaması'} sesini ayarlar — Minecraft sesi etkilenmez.`}
            >
              {media?.hasVolume ? (
                <>
                  <button
                    type="button"
                    onClick={() => onCommand('mute', { muted: !media.muted })}
                    className="w-7 h-7 rounded-lg flex items-center justify-center text-slate-200 hover:bg-white/12 transition-colors shrink-0"
                    title={isMuted ? 'Sesi aç' : 'Sessize al'}
                  >
                    {isMuted ? (
                      <VolumeX className="w-4 h-4 text-rose-400" />
                    ) : displayVol < 50 ? (
                      <Volume1 className="w-4 h-4" />
                    ) : (
                      <Volume2 className="w-4 h-4" />
                    )}
                  </button>
                  <input
                    type="range"
                    min={0}
                    max={100}
                    step={1}
                    value={media.muted ? 0 : displayVol}
                    onChange={(e) => handleVolumeChange(Number(e.target.value))}
                    className="w-[118px] accent-[#1db954] h-1.5 cursor-pointer"
                    style={{ accentColor: accent }}
                  />
                  <span className="w-8 text-right text-[11px] font-mono tabular-nums text-slate-200">
                    %{media.muted ? 0 : displayVol}
                  </span>
                </>
              ) : (
                <span className="text-[10.5px] text-slate-400">Ses ayarı çalarken aktif</span>
              )}
            </div>
          </div>
        </section>
      ) : media === null ? (
        <section
          className="mw-hero-keep-dark relative flex-1 min-h-[340px] rounded-2xl overflow-hidden border border-white/12 flex flex-col items-center justify-center text-center p-6 gap-3"
          style={{ background: 'linear-gradient(145deg, #070d18 0%, #0b1424 100%)' }}
        >
          <RefreshCw className="w-7 h-7 text-sky-400 animate-spin" />
          <div className="text-[13px] font-bold text-slate-200">Çalan müzik algılanıyor...</div>
        </section>
      ) : (
        <section
          className="mw-hero-keep-dark relative flex-1 min-h-[340px] rounded-2xl overflow-hidden border border-white/12 flex flex-col items-center justify-center text-center p-6 gap-4"
          style={{
            background:
              'radial-gradient(ellipse 65% 75% at 50% 26%, rgba(56,189,248,0.16), transparent 68%), linear-gradient(145deg, #070d18 0%, #0b1424 100%)'
          }}
        >
          <div className="w-14 h-14 rounded-2xl bg-sky-500/15 border border-sky-400/35 flex items-center justify-center">
            <Music2 className="w-7 h-7 text-sky-300" />
          </div>
          <div className="max-w-md space-y-1">
            <h2 className="text-[18px] font-black text-white tracking-tight">
              Çalan parça bekleniyor
            </h2>
            <p className="text-[12px] text-slate-300 leading-relaxed">
              Spotify, YouTube veya tarayıcıdan bir şarkı oynattığında burada otomatik görünür.
            </p>
          </div>
          <div className="flex items-center gap-2 flex-wrap justify-center pt-1">
            <button
              type="button"
              data-testid="music-open-spotify"
              onClick={() => onOpenSpotify(false)}
              className="h-9 px-4 rounded-xl bg-[#1db954] hover:bg-[#1ed760] text-[#041309] font-extrabold text-[12.5px] inline-flex items-center gap-2 shadow-[0_8px_22px_rgba(29,185,84,0.36)] transition-colors"
            >
              <SpotifyGlyph className="w-4 h-4" />
              {media?.spotifyRunning ? 'Spotify’ı Öne Getir' : 'Spotify’ı Aç'}
            </button>
            <button
              type="button"
              onClick={() => onOpenSpotify(true)}
              className="h-9 px-3.5 rounded-xl bg-white/10 hover:bg-white/16 border border-white/15 text-white font-semibold text-[12px] inline-flex items-center gap-1.5 transition-colors"
            >
              <Globe className="w-3.5 h-3.5 text-sky-300" />
              Spotify Web
            </button>
            <button
              type="button"
              onClick={onRefresh}
              disabled={loading}
              className="h-9 px-3 rounded-xl bg-white/8 hover:bg-white/15 border border-white/15 text-slate-200 font-semibold text-[12px] inline-flex items-center gap-1.5 transition-colors disabled:opacity-50"
            >
              <RefreshCw className={`w-3.5 h-3.5 ${loading ? 'animate-spin' : ''}`} />
              Yenile
            </button>
          </div>
        </section>
      )}

      {/* Compact Bottom Controls Row: Floating In-Game Corner HUD + Filter */}
      <div className="grid grid-cols-12 gap-2.5 shrink-0">
        <div className="col-span-7 rounded-xl bg-surface border border-borderSubtle p-3 flex flex-col justify-between gap-2">
          <div className="flex items-center justify-between gap-3">
            <div className="min-w-0">
              <div className="text-[12px] font-bold text-white flex items-center gap-1.5">
                <PictureInPicture2 className="w-3.5 h-3.5 text-[#1db954] shrink-0" />
                MC Ekranı Köşe Müzik Kartı
              </div>
              <div className="text-[10.5px] text-slate-400 truncate mt-0.5">
                Sadece Minecraft açıkken seçili köşede görünür (skor tablosunun üstünde).
              </div>
            </div>
            <button
              type="button"
              data-testid="music-hud-toggle"
              onClick={() => onToggleHud(!hudEnabled)}
              className={`relative w-9 h-5 rounded-full transition-colors shrink-0 ${hudEnabled ? 'mw-toggle-on' : 'bg-[#263554]'}`}
            >
              <span
                className={`absolute top-[2px] left-[2px] w-4 h-4 rounded-full transition-transform ${
                  hudEnabled ? 'translate-x-4 bg-white shadow-sm' : 'translate-x-0 bg-slate-300'
                }`}
              />
            </button>
          </div>

          <div className="flex items-center gap-1.5">
            {(
              [
                { id: 'top-right', label: 'Sağ Üst' },
                { id: 'top-left', label: 'Sol Üst' },
                { id: 'bottom-left', label: 'Sol Alt' },
                { id: 'bottom-right', label: 'Sağ Alt' }
              ] as { id: MusicHudCorner; label: string }[]
            ).map((c) => (
              <button
                key={c.id}
                type="button"
                onClick={() => onChangeCorner(c.id)}
                className={`flex-1 h-7 rounded-lg text-[10.5px] font-semibold border transition-colors ${
                  hudCorner === c.id
                    ? 'bg-accent/20 border-accent text-accent font-bold'
                    : 'bg-inputBg border-borderSubtle text-slate-300 hover:bg-surfaceHover'
                }`}
              >
                {c.label}
              </button>
            ))}
          </div>
        </div>

        <div className="col-span-5 rounded-xl bg-surface border border-borderSubtle p-3 flex flex-col justify-between gap-2">
          <div className="flex items-center justify-between gap-1.5 flex-wrap">
            <div className="min-w-0">
              <div className="text-[11px] font-bold text-white flex items-center gap-1.5">
                <AlignCenter className="w-3.5 h-3.5 text-violet-400 shrink-0" />
                3D Sözler
              </div>
            </div>
            <div className="flex items-center gap-1 shrink-0">
              {lyricsEnabled && (
                <button
                  type="button"
                  onClick={() => onChangeLyricsMode(lyricsMode === '3d' ? '2d' : '3d')}
                  title="3D oyun içi yüzen yazı veya 2D ekran üstü arasında geç"
                  className={`h-5 px-1.5 rounded text-[9.5px] font-extrabold border transition-colors ${
                    lyricsMode === '3d'
                      ? 'bg-sky-500/25 border-sky-400/65 text-sky-100'
                      : 'bg-inputBg border-borderSubtle text-slate-300 hover:text-white'
                  }`}
                >
                  {lyricsMode === '3d' ? '3D' : '2D'}
                </button>
              )}
              {lyricsEnabled &&
                (
                  [
                    { id: 'side', label: 'Yan' },
                    { id: 'front', label: 'Ön' },
                    { id: 'sky', label: 'Gök' }
                  ] as { id: MusicLyricsPosition; label: string }[]
                ).map((lp) => (
                  <button
                    key={lp.id}
                    type="button"
                    onClick={() => onChangeLyricsPos(lp.id)}
                    className={`h-5 px-1.5 rounded text-[9.5px] font-bold border transition-colors ${
                      lyricsPosition === lp.id
                        ? 'bg-violet-500/25 border-violet-400/60 text-violet-100'
                        : 'bg-inputBg border-borderSubtle text-slate-400 hover:text-white'
                    }`}
                  >
                    {lp.label}
                  </button>
                ))}
              <button
                type="button"
                onClick={() => onToggleLyrics(!lyricsEnabled)}
                className={`relative w-8 h-[18px] rounded-full transition-colors shrink-0 ml-0.5 ${lyricsEnabled ? 'mw-toggle-on' : 'bg-[#263554]'}`}
                title="Çalan şarkının senkronize sözlerini Minecraft dünyasında 3D olarak karakterinin yanında/önünde göster"
              >
                <span
                  className={`absolute top-[2px] left-[2px] w-3.5 h-3.5 rounded-full transition-transform ${
                    lyricsEnabled ? 'translate-x-[14px] bg-white' : 'translate-x-0 bg-slate-300'
                  }`}
                />
              </button>
            </div>
          </div>
          {lyricsEnabled && (
            <div className="flex items-center justify-between gap-1.5 pt-1 border-t border-white/6">
              <span className="text-[10px] font-semibold text-slate-400" title="Sözler geç geliyorsa +, erken geliyorsa − yap">
                Ritim Senkronu
              </span>
              <div className="flex items-center gap-1">
                <button
                  type="button"
                  onClick={() => onChangeLyricsOffset(Math.max(-3000, lyricsOffsetMs - 250))}
                  className="h-5 px-1.5 rounded text-[9.5px] font-bold border bg-inputBg border-borderSubtle text-slate-200 hover:bg-surfaceHover"
                  title="Sözleri 0.25 sn geciktir"
                >
                  −0.25s
                </button>
                <button
                  type="button"
                  onClick={() => lyricsOffsetMs !== 0 && onChangeLyricsOffset(0)}
                  className="h-5 min-w-[42px] px-1 rounded text-[9.5px] font-mono font-bold border bg-black/30 border-white/12 text-sky-200 hover:border-sky-400/50"
                  title="Sıfırla (0.00s)"
                >
                  {lyricsOffsetMs > 0 ? '+' : ''}
                  {(lyricsOffsetMs / 1000).toFixed(2)}s
                </button>
                <button
                  type="button"
                  onClick={() => onChangeLyricsOffset(Math.min(3000, lyricsOffsetMs + 250))}
                  className="h-5 px-1.5 rounded text-[9.5px] font-bold border bg-inputBg border-borderSubtle text-slate-200 hover:bg-surfaceHover"
                  title="Sözleri 0.25 sn öne al"
                >
                  +0.25s
                </button>
              </div>
            </div>
          )}
          <div className="flex items-center justify-between gap-2 pt-1.5 border-t border-white/8">
            <div className="min-w-0">
              <div className="text-[11px] font-bold text-white flex items-center gap-1.5">
                <MousePointerClick className="w-3.5 h-3.5 text-sky-400 shrink-0" />
                Kart Üstü Tuşlar
              </div>
            </div>
            <button
              type="button"
              onClick={() => onToggleInteractive(!hudInteractive)}
              className={`relative w-8 h-[18px] rounded-full transition-colors shrink-0 ${hudInteractive ? 'mw-toggle-on' : 'bg-[#263554]'}`}
            >
              <span
                className={`absolute top-[2px] left-[2px] w-3.5 h-3.5 rounded-full transition-transform ${
                  hudInteractive ? 'translate-x-[14px] bg-white' : 'translate-x-0 bg-slate-300'
                }`}
              />
            </button>
          </div>
          <div className="flex items-center justify-between gap-2 pt-1.5 border-t border-white/8">
            <div className="min-w-0">
              <div className="text-[11px] font-bold text-white flex items-center gap-1.5">
                <Filter className="w-3.5 h-3.5 text-[#1db954] shrink-0" />
                Sadece Spotify
              </div>
            </div>
            <button
              type="button"
              onClick={() => onToggleSpotifyOnly(!spotifyOnly)}
              className={`relative w-8 h-[18px] rounded-full transition-colors shrink-0 ${spotifyOnly ? 'mw-toggle-on' : 'bg-[#263554]'}`}
            >
              <span
                className={`absolute top-[2px] left-[2px] w-3.5 h-3.5 rounded-full transition-transform ${
                  spotifyOnly ? 'translate-x-[14px] bg-white' : 'translate-x-0 bg-slate-300'
                }`}
              />
            </button>
          </div>
        </div>
      </div>
    </div>
  );
};
