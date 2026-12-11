import { APP_VERSION } from './apiClient';

export interface LyricWord {
  timeMs: number;
  text: string;
}

export interface LyricLine {
  timeMs: number;
  text: string;
  words?: LyricWord[];
}

export interface LyricsResult {
  ok: boolean;
  found: boolean;
  synced: boolean;
  trackName: string;
  artistName: string;
  lines: LyricLine[];
}

interface CacheEntry {
  expiresAt: number;
  value: LyricsResult;
}

const CACHE_MAX = 80;
const HIT_TTL_MS = 60 * 60 * 1000;
const MISS_TTL_MS = 10 * 60 * 1000;
const cache = new Map<string, CacheEntry>();
const inflight = new Map<string, Promise<LyricsResult>>();

const TIME_TAG_RE = /\[(\d{1,2}):(\d{2})(?:[.:](\d{1,3}))?\]/g;
const WORD_TAG_RE = /<(\d{1,2}):(\d{2})(?:[.:](\d{1,3}))?>/g;
const SPEED_EDIT_RE = /\b(slowed|sped\s*up|speed\s*up|nightcore|hardtekk|chipmunk|ultra\s*slowed|super\s*slowed)\b/i;
const SLOWED_HINT_RE = /\b(slowed|ultra\s*slowed|super\s*slowed|chopped)\b/i;
const FAST_HINT_RE = /\b(sped\s*up|speed\s*up|nightcore|hardtekk|chipmunk)\b/i;

function toMs(minStr: string, secStr: string, fracRaw?: string): number {
  const min = parseInt(minStr, 10) || 0;
  const sec = parseInt(secStr, 10) || 0;
  const f = fracRaw || '0';
  const ms =
    f.length === 1 ? parseInt(f, 10) * 100 : f.length === 2 ? parseInt(f, 10) * 10 : parseInt(f.slice(0, 3), 10);
  return min * 60_000 + sec * 1000 + ms;
}

export function parseSyncedLrc(raw: string): LyricLine[] {
  const out: LyricLine[] = [];
  for (const rawLine of String(raw || '').split(/\r?\n/)) {
    TIME_TAG_RE.lastIndex = 0;
    const stamps: number[] = [];
    let m: RegExpExecArray | null;
    while ((m = TIME_TAG_RE.exec(rawLine)) !== null) {
      stamps.push(toMs(m[1], m[2], m[3]));
    }
    if (stamps.length === 0) continue;
    const body = rawLine.replace(TIME_TAG_RE, '');

    // Parse Enhanced LRC inline word timestamps (<mm:ss.xx>word) when available
    WORD_TAG_RE.lastIndex = 0;
    const matches: Array<{ idx: number; end: number; ms: number }> = [];
    let wm: RegExpExecArray | null;
    while ((wm = WORD_TAG_RE.exec(body)) !== null) {
      matches.push({ idx: wm.index, end: wm.index + wm[0].length, ms: toMs(wm[1], wm[2], wm[3]) });
    }

    let parsedWords: LyricWord[] | undefined;
    if (matches.length >= 2) {
      const list: LyricWord[] = [];
      for (let i = 0; i < matches.length; i++) {
        const cur = matches[i];
        const nextIdx = i + 1 < matches.length ? matches[i + 1].idx : body.length;
        const seg = body.slice(cur.end, nextIdx).replace(/\s+/g, ' ').trim();
        if (!seg) continue;
        const toks = seg.split(' ').filter(Boolean);
        if (toks.length === 1) {
          list.push({ timeMs: cur.ms, text: toks[0] });
        } else {
          const nextMs = i + 1 < matches.length ? Math.max(cur.ms + 120, matches[i + 1].ms) : cur.ms + toks.length * 210;
          const step = (nextMs - cur.ms) / toks.length;
          for (let k = 0; k < toks.length; k++) {
            list.push({ timeMs: Math.round(cur.ms + k * step), text: toks[k] });
          }
        }
      }
      if (list.length >= 2) parsedWords = list;
    }

    const text = body.replace(WORD_TAG_RE, ' ').replace(/\s+/g, ' ').trim();
    for (const timeMs of stamps) {
      if (parsedWords && stamps.length === 1) {
        out.push({ timeMs, text, words: parsedWords });
      } else {
        out.push({ timeMs, text });
      }
    }
  }
  out.sort((a, b) => a.timeMs - b.timeMs);
  return out;
}

function scaleLines(lines: LyricLine[], ratio: number): LyricLine[] {
  if (!Number.isFinite(ratio) || Math.abs(ratio - 1) < 0.015) return lines;
  return lines.map((l) => ({
    timeMs: Math.max(0, Math.round(l.timeMs * ratio)),
    text: l.text,
    ...(l.words
      ? {
          words: l.words.map((w) => ({
            timeMs: Math.max(0, Math.round(w.timeMs * ratio)),
            text: w.text
          }))
        }
      : {})
  }));
}

function cleanTrackString(s: string, stripSpeedModifiers: boolean): string {
  const tagPattern = stripSpeedModifiers
    ? /\s*[\(\[][^\)\]]*(official|video|audio|lyric|söz|klip|remaster|live|canlı|hd|4k|visualizer|mv|sped\s*up|speed\s*up|slowed|reverb|tiktok|nightcore)[^\)\]]*[\)\]]/gi
    : /\s*[\(\[][^\)\]]*(official|video|audio|lyric|söz|klip|remaster|live|canlı|hd|4k|visualizer|mv|tiktok)[^\)\]]*[\)\]]/gi;
  return String(s || '')
    .replace(tagPattern, '')
    .replace(/\s+(feat\.?|ft\.?|featuring)\s+.+$/i, '')
    .replace(/\s+[-|]\s+(youtube|spotify|soundcloud|tiktok|music).*$/i, '')
    .replace(/\s+/g, ' ')
    .trim();
}

function splitArtistTitle(rawTitle: string, rawArtist: string, stripSpeedModifiers: boolean): { title: string; artist: string } {
  const cleanT = cleanTrackString(rawTitle, stripSpeedModifiers);
  const lowA = String(rawArtist || '').trim().toLowerCase();
  const genericSource = !lowA || ['chrome', 'opera', 'edge', 'firefox', 'brave', 'vivaldi', 'youtube', 'youtube music', 'medya', 'media'].includes(lowA);
  if (genericSource && cleanT.includes(' - ')) {
    const idx = cleanT.indexOf(' - ');
    const left = cleanT.slice(0, idx).trim();
    const right = cleanT.slice(idx + 3).trim();
    if (left.length >= 2 && right.length >= 2) {
      return { artist: left, title: right };
    }
  }
  return { title: cleanT, artist: genericSource ? '' : cleanTrackString(rawArtist, true).replace(/\s*-\s*topic$/i, '').trim() };
}

async function fetchJsonSafe(url: string, timeoutMs = 6000): Promise<any> {
  const ctrl = new AbortController();
  const timer = setTimeout(() => ctrl.abort(), timeoutMs);
  try {
    const res = await fetch(url, {
      headers: { 'User-Agent': `MoonweelLauncher/${APP_VERSION} (https://moonweel.net)` },
      signal: ctrl.signal
    });
    if (!res.ok) return null;
    return await res.json();
  } catch {
    return null;
  } finally {
    clearTimeout(timer);
  }
}

function setCached(key: string, value: LyricsResult): void {
  if (cache.size >= CACHE_MAX) {
    const first = cache.keys().next().value;
    if (first) cache.delete(first);
  }
  cache.set(key, {
    expiresAt: Date.now() + (value.found ? HIT_TTL_MS : MISS_TTL_MS),
    value
  });
}

function pickBestSearchMatch(items: any[], durationSec?: number, rawHint = ''): any | null {
  if (!Array.isArray(items) || items.length === 0) return null;
  const withSynced = items.filter((it) => typeof it?.syncedLyrics === 'string' && it.syncedLyrics.trim().length > 10);
  if (withSynced.length === 0) return null;
  if (typeof durationSec === 'number' && durationSec > 10) {
    const wantsSlowed = SLOWED_HINT_RE.test(rawHint);
    const wantsFast = FAST_HINT_RE.test(rawHint);
    withSynced.sort((a, b) => {
      const durA = Number(a?.duration || 0);
      const durB = Number(b?.duration || 0);
      const da = durA > 10 ? Math.abs(durA - durationSec) : 9999;
      const db = durB > 10 ? Math.abs(durB - durationSec) : 9999;
      // Prefer exact duration matches; when scaling a slowed/sped-up track from the original, favor the expected direction
      const penA = (wantsSlowed && durA > durationSec + 4) || (wantsFast && durA < durationSec - 4) ? 25 : 0;
      const penB = (wantsSlowed && durB > durationSec + 4) || (wantsFast && durB < durationSec - 4) ? 25 : 0;
      return (da + penA) - (db + penB);
    });
    return withSynced[0];
  }
  return withSynced[0];
}

function buildResult(
  item: any,
  fallbackTitle: string,
  fallbackArtist: string,
  durationSec: number | undefined,
  allowTempoScale: boolean
): LyricsResult | null {
  if (typeof item?.syncedLyrics !== 'string' || !item.syncedLyrics.trim()) return null;
  let lines = parseSyncedLrc(item.syncedLyrics);
  if (!lines.some((l) => l.text.length > 0)) return null;

  const lrcDur = Number(item?.duration || 0);
  if (allowTempoScale && typeof durationSec === 'number' && durationSec > 20 && lrcDur > 20) {
    const diff = Math.abs(durationSec - lrcDur);
    const ratio = durationSec / lrcDur;
    if (diff >= 2.5 && ratio >= 0.65 && ratio <= 1.5) {
      lines = scaleLines(lines, ratio);
    }
  }
  return {
    ok: true,
    found: true,
    synced: true,
    trackName: String(item.trackName || fallbackTitle),
    artistName: String(item.artistName || fallbackArtist),
    lines
  };
}

export async function fetchSyncedLyrics(params: {
  title: string;
  artist?: string;
  album?: string;
  durationSec?: number;
}): Promise<LyricsResult> {
  const rawTitle = params.title || '';
  const rawArtist = params.artist || '';
  const hasSpeedHint = SPEED_EDIT_RE.test(rawTitle);
  const exactVariant = splitArtistTitle(rawTitle, rawArtist, false);
  const baseVariant = hasSpeedHint ? splitArtistTitle(rawTitle, rawArtist, true) : exactVariant;
  const empty: LyricsResult = { ok: true, found: false, synced: false, trackName: exactVariant.title, artistName: exactVariant.artist, lines: [] };
  if (exactVariant.title.length < 2 && baseVariant.title.length < 2) return empty;

  const durBucket = typeof params.durationSec === 'number' && params.durationSec > 10 ? Math.round(params.durationSec / 2) : 0;
  const key = `${exactVariant.title.toLowerCase()}|${exactVariant.artist.toLowerCase()}|${durBucket}`;
  const hit = cache.get(key);
  if (hit && hit.expiresAt > Date.now()) {
    return hit.value;
  }
  const existing = inflight.get(key);
  if (existing) return existing;

  const work = (async (): Promise<LyricsResult> => {
    const dur = params.durationSec;

    // 1. Exact lookup preserving speed modifiers (matches native slowed/sped-up synced entries first)
    if (exactVariant.artist && exactVariant.title.length >= 2) {
      const qs = new URLSearchParams({ track_name: exactVariant.title, artist_name: exactVariant.artist });
      if (params.album && params.album.trim().length > 1) qs.set('album_name', params.album.trim());
      if (typeof dur === 'number' && dur > 10) qs.set('duration', String(Math.round(dur)));
      const exact = await fetchJsonSafe(`https://lrclib.net/api/get?${qs.toString()}`);
      const res = buildResult(exact, exactVariant.title, exactVariant.artist, dur, hasSpeedHint);
      if (res) {
        setCached(key, res);
        return res;
      }
    }

    // 2. Search preserving speed modifiers (if any) and require tight duration match when base fallback exists
    const qExact = exactVariant.artist ? `${exactVariant.artist} ${exactVariant.title}` : exactVariant.title;
    const listExact = await fetchJsonSafe(`https://lrclib.net/api/search?${new URLSearchParams({ q: qExact }).toString()}`);
    const bestExact = pickBestSearchMatch(listExact, dur, rawTitle);
    if (bestExact) {
      const exactDur = Number(bestExact?.duration || 0);
      const exactClose = !(typeof dur === 'number' && dur > 10 && exactDur > 10) || Math.abs(exactDur - dur) <= 4.5;
      if (exactClose || !hasSpeedHint || baseVariant.title === exactVariant.title) {
        const res = buildResult(bestExact, exactVariant.title, exactVariant.artist, dur, hasSpeedHint);
        if (res) {
          setCached(key, res);
          return res;
        }
      }
    }

    // 3. Speed-edit fallback: fetch base track synced lyrics and rescale timestamps proportionally to playing duration
    if (hasSpeedHint && baseVariant.title.length >= 2 && baseVariant.title.toLowerCase() !== exactVariant.title.toLowerCase()) {
      const qBase = baseVariant.artist ? `${baseVariant.artist} ${baseVariant.title}` : baseVariant.title;
      const listBase = await fetchJsonSafe(`https://lrclib.net/api/search?${new URLSearchParams({ q: qBase }).toString()}`);
      const bestBase = pickBestSearchMatch(listBase, dur, rawTitle);
      const res = buildResult(bestBase, baseVariant.title, baseVariant.artist, dur, true);
      if (res) {
        setCached(key, res);
        return res;
      }
    }

    if (bestExact) {
      const res = buildResult(bestExact, exactVariant.title, exactVariant.artist, dur, hasSpeedHint);
      if (res) {
        setCached(key, res);
        return res;
      }
    }

    setCached(key, empty);
    return empty;
  })().finally(() => {
    inflight.delete(key);
  });

  inflight.set(key, work);
  return work;
}
