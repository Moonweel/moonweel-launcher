import fs from 'node:fs';
import path from 'node:path';
import { ChildProcessByStdio, spawn } from 'node:child_process';
import type { Readable, Writable } from 'node:stream';

export interface MediaSessionItem {
  appId: string;
  label: string;
  isSpotify: boolean;
  status: 'playing' | 'paused' | 'changing' | 'stopped' | 'closed';
  title: string;
  active: boolean;
}

export interface MediaSnapshot {
  ok: boolean;
  available: boolean;
  hasSession: boolean;
  spotifyRunning: boolean;
  sessions: MediaSessionItem[];
  nowMs: number;
  appId?: string;
  appLabel?: string;
  isSpotify?: boolean;
  status?: 'playing' | 'paused' | 'changing' | 'stopped' | 'closed';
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

export type MediaCommandName =
  | 'state'
  | 'toggle'
  | 'play'
  | 'pause'
  | 'next'
  | 'prev'
  | 'seek'
  | 'shuffle'
  | 'repeat'
  | 'volume'
  | 'mute'
  | 'select';

const ALLOWED_CMDS = new Set<MediaCommandName>([
  'state',
  'toggle',
  'play',
  'pause',
  'next',
  'prev',
  'seek',
  'shuffle',
  'repeat',
  'volume',
  'mute',
  'select'
]);

const IDLE_SHUTDOWN_MS = 30_000;
const REQUEST_TIMEOUT_MS = 2800;

interface PendingReq {
  resolve: (val: any) => void;
  timer: NodeJS.Timeout;
}

let helperProc: ChildProcessByStdio<Writable, Readable, null> | null = null;
let helperReadyPromise: Promise<boolean> | null = null;
let lineBuf = '';
let reqSeq = 1;
const pending = new Map<number, PendingReq>();
let idleTimer: NodeJS.Timeout | null = null;
let inflightState: Promise<MediaSnapshot> | null = null;

let cachedArtKey = '';
let cachedArtDataUrl = '';
let cachedAccent = '#38bdf8';

function resolveHelperExe(): string | null {
  const candidates = [
    path.join(process.resourcesPath || '', 'moonweel-media.exe'),
    path.join(__dirname, '..', 'build', 'moonweel-media.exe')
  ];
  for (const p of candidates) {
    if (p && fs.existsSync(p)) return p;
  }
  return null;
}

function emptySnapshot(available = true, error?: string): MediaSnapshot {
  return {
    ok: !error,
    available,
    hasSession: false,
    spotifyRunning: false,
    sessions: [],
    nowMs: Date.now(),
    ...(error ? { error } : {})
  };
}

function bumpIdleTimer() {
  if (idleTimer) clearTimeout(idleTimer);
  idleTimer = setTimeout(() => {
    shutdownMediaController();
  }, IDLE_SHUTDOWN_MS);
}

function failAllPending(reason: string) {
  for (const [id, p] of pending.entries()) {
    clearTimeout(p.timer);
    pending.delete(id);
    p.resolve({ ok: false, error: reason });
  }
}

function ensureHelper(): Promise<boolean> {
  if (helperProc && !helperProc.killed && helperReadyPromise) {
    return helperReadyPromise;
  }
  const exe = resolveHelperExe();
  if (!exe || process.platform !== 'win32') {
    return Promise.resolve(false);
  }

  lineBuf = '';
  helperReadyPromise = new Promise<boolean>((resolve) => {
    let settled = false;
    const finish = (ok: boolean) => {
      if (settled) return;
      settled = true;
      resolve(ok);
    };

    try {
      const child = spawn(exe, [], {
        windowsHide: true,
        stdio: ['pipe', 'pipe', 'ignore']
      });
      helperProc = child;

      const bootTimer = setTimeout(() => finish(false), 4500);

      child.stdout.on('data', (chunk: Buffer) => {
        lineBuf += chunk.toString('utf8');
        let nl = lineBuf.indexOf('\n');
        while (nl >= 0) {
          const line = lineBuf.slice(0, nl).trim();
          lineBuf = lineBuf.slice(nl + 1);
          nl = lineBuf.indexOf('\n');
          if (!line) continue;
          try {
            const msg = JSON.parse(line);
            if (!settled && typeof msg.ready === 'boolean') {
              clearTimeout(bootTimer);
              finish(msg.ready);
              continue;
            }
            const id = Number(msg.id || 0);
            const p = pending.get(id);
            if (p) {
              clearTimeout(p.timer);
              pending.delete(id);
              p.resolve(msg);
            }
          } catch {
            // Ignore malformed line
          }
        }
      });

      const onEnd = () => {
        clearTimeout(bootTimer);
        if (helperProc === child) {
          helperProc = null;
          helperReadyPromise = null;
        }
        failAllPending('Medya köprüsü kapandı.');
        finish(false);
      };
      child.on('error', onEnd);
      child.on('exit', onEnd);
    } catch {
      helperProc = null;
      helperReadyPromise = null;
      finish(false);
    }
  });
  return helperReadyPromise;
}

function sendRaw(payload: Record<string, unknown>): Promise<any> {
  return new Promise((resolve) => {
    if (!helperProc || helperProc.killed || !helperProc.stdin.writable) {
      resolve({ ok: false, error: 'Medya köprüsü hazır değil.' });
      return;
    }
    const id = reqSeq++;
    const timer = setTimeout(() => {
      pending.delete(id);
      resolve({ ok: false, error: 'Medya yanıt zaman aşımı.' });
    }, REQUEST_TIMEOUT_MS);
    pending.set(id, { resolve, timer });
    try {
      helperProc.stdin.write(JSON.stringify({ ...payload, id, lastArtKey: cachedArtKey }) + '\n', 'utf8');
    } catch {
      clearTimeout(timer);
      pending.delete(id);
      resolve({ ok: false, error: 'Medya komutu gönderilemedi.' });
    }
  });
}

function hydrateSnapshot(raw: any): MediaSnapshot {
  if (!raw || raw.ok === false) {
    return emptySnapshot(true, raw?.error);
  }
  const snap: MediaSnapshot = {
    ok: true,
    available: true,
    hasSession: Boolean(raw.hasSession),
    spotifyRunning: Boolean(raw.spotifyRunning),
    sessions: Array.isArray(raw.sessions) ? raw.sessions : [],
    nowMs: Number(raw.nowMs || Date.now())
  };
  if (snap.hasSession) {
    const artKey = String(raw.artKey || '');
    if (raw.artUnchanged && artKey && artKey === cachedArtKey) {
      snap.artDataUrl = cachedArtDataUrl;
      snap.accentColor = cachedAccent;
    } else {
      cachedArtKey = artKey;
      cachedArtDataUrl = typeof raw.artDataUrl === 'string' ? raw.artDataUrl : '';
      cachedAccent = typeof raw.accentColor === 'string' && /^#[0-9a-f]{6}$/i.test(raw.accentColor)
        ? raw.accentColor
        : (raw.isSpotify ? '#1db954' : '#38bdf8');
      snap.artDataUrl = cachedArtDataUrl;
      snap.accentColor = cachedAccent;
    }
    snap.appId = String(raw.appId || '');
    snap.appLabel = String(raw.appLabel || 'Medya');
    snap.isSpotify = Boolean(raw.isSpotify);
    snap.status = raw.status || 'paused';
    snap.title = String(raw.title || '');
    snap.artist = String(raw.artist || '');
    snap.album = String(raw.album || '');
    snap.positionMs = Number(raw.positionMs || 0);
    snap.durationMs = Number(raw.durationMs || 0);
    snap.lastUpdatedMs = Number(raw.lastUpdatedMs || snap.nowMs);
    snap.playbackRate = typeof raw.playbackRate === 'number' && raw.playbackRate > 0.1 ? raw.playbackRate : 1;
    snap.shuffle = Boolean(raw.shuffle);
    snap.repeat = raw.repeat === 'list' || raw.repeat === 'track' ? raw.repeat : 'none';
    snap.canToggle = Boolean(raw.canToggle);
    snap.canPrevious = Boolean(raw.canPrevious);
    snap.canNext = Boolean(raw.canNext);
    snap.canSeek = Boolean(raw.canSeek);
    snap.canShuffle = Boolean(raw.canShuffle);
    snap.canRepeat = Boolean(raw.canRepeat);
    snap.artKey = artKey;
    snap.hasVolume = Boolean(raw.hasVolume);
    snap.volume = typeof raw.volume === 'number' ? Math.max(0, Math.min(100, Math.round(raw.volume))) : 100;
    snap.muted = Boolean(raw.muted);
  }
  return snap;
}

export async function getMediaState(spotifyOnly = false): Promise<MediaSnapshot> {
  if (inflightState) return inflightState;
  inflightState = runMediaCommand('state', {}, spotifyOnly).finally(() => {
    inflightState = null;
  });
  return inflightState;
}

export async function runMediaCommand(cmd: string, args: Record<string, unknown> = {}, spotifyOnly = false): Promise<MediaSnapshot> {
  if (!ALLOWED_CMDS.has(cmd as MediaCommandName)) {
    return emptySnapshot(true, 'Geçersiz medya komutu.');
  }
  const ready = await ensureHelper();
  if (!ready) {
    return emptySnapshot(false, 'Windows medya denetleyicisi başlatılamadı.');
  }
  bumpIdleTimer();

  const clean: Record<string, unknown> = { cmd, spotifyOnly: Boolean(spotifyOnly) };
  if (cmd === 'seek' && typeof args.positionMs === 'number' && Number.isFinite(args.positionMs)) {
    clean.positionMs = Math.max(0, Math.round(args.positionMs));
  } else if (cmd === 'shuffle' && typeof args.enabled === 'boolean') {
    clean.enabled = args.enabled;
  } else if (cmd === 'repeat' && (args.mode === 'none' || args.mode === 'list' || args.mode === 'track')) {
    clean.mode = args.mode;
  } else if (cmd === 'volume' && typeof args.level === 'number' && Number.isFinite(args.level)) {
    clean.level = Math.max(0, Math.min(100, Math.round(args.level)));
  } else if (cmd === 'mute' && typeof args.muted === 'boolean') {
    clean.muted = args.muted;
  } else if (cmd === 'select' && typeof args.appId === 'string') {
    clean.appId = args.appId.slice(0, 220);
  }

  const raw = await sendRaw(clean);
  return hydrateSnapshot(raw);
}

export interface ForegroundInfo {
  fgPid: number;
  fgRect: { x: number; y: number; width: number; height: number } | null;
}

let inflightFg: Promise<ForegroundInfo | null> | null = null;
export async function getForegroundWindowInfo(): Promise<ForegroundInfo | null> {
  if (inflightFg) return inflightFg;
  inflightFg = (async () => {
    const ready = await ensureHelper();
    if (!ready) return null;
    bumpIdleTimer();
    const raw = await sendRaw({ cmd: 'fg' });
    if (!raw || raw.ok === false) return null;
    const fgPid = Number(raw.fgPid || 0);
    const r = raw.fgRect;
    const fgRect =
      r && typeof r.width === 'number' && typeof r.height === 'number' && r.width >= 200 && r.height >= 120
        ? { x: Math.round(r.x), y: Math.round(r.y), width: Math.round(r.width), height: Math.round(r.height) }
        : null;
    return { fgPid, fgRect };
  })().finally(() => {
    inflightFg = null;
  });
  return inflightFg;
}

export function shutdownMediaController(): void {
  if (idleTimer) {
    clearTimeout(idleTimer);
    idleTimer = null;
  }
  const child = helperProc;
  helperProc = null;
  helperReadyPromise = null;
  if (child && !child.killed) {
    try {
      child.stdin.write('{"id":0,"cmd":"quit"}\n');
      child.stdin.end();
    } catch {}
    setTimeout(() => {
      try {
        if (!child.killed) child.kill();
      } catch {}
    }, 300);
  }
  failAllPending('Kapatıldı.');
}
