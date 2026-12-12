import crypto from 'node:crypto';
import { app } from 'electron';
import { getSigningKey } from './signingKey';

export const API_BASE = 'https://moonweel.net/api/launcher';

// Single source of truth: the version baked into package.json by electron-builder.
// (A hardcoded copy here could drift from the installer version and cause endless update loops.)
const FALLBACK_APP_VERSION = '3.0.19';
export const APP_VERSION: string = (() => {
  try {
    const v = String(app?.getVersion?.() || '').trim();
    if (/^\d+\.\d+\.\d+$/.test(v) && v !== '0.0.0') return v;
  } catch {}
  return FALLBACK_APP_VERSION;
})();

function canonicalJson(obj: Record<string, unknown>): string {
  const sorted: Record<string, unknown> = {};
  for (const k of Object.keys(obj).sort()) {
    sorted[k] = obj[k];
  }
  return JSON.stringify(sorted);
}

function signPayload(payload: Record<string, unknown>): Record<string, unknown> {
  const full: Record<string, unknown> = {
    ...payload,
    ts: Math.floor(Date.now() / 1000),
    nonce: crypto.randomBytes(16).toString('hex')
  };
  const sig = crypto
    .createHmac('sha256', getSigningKey())
    .update(canonicalJson(full), 'utf8')
    .digest('hex');
  return { ...full, sig };
}

async function getJson<T>(url: string, timeoutMs = 10000): Promise<T> {
  const ctrl = new AbortController();
  const timer = setTimeout(() => ctrl.abort(), timeoutMs);
  try {
    const res = await fetch(url, {
      headers: { 'User-Agent': `MoonweelLauncher/${APP_VERSION}` },
      signal: ctrl.signal
    });
    const data = await res.json();
    return data as T;
  } finally {
    clearTimeout(timer);
  }
}

async function postSigned<T>(endpoint: string, payload: Record<string, unknown>): Promise<T> {
  const ctrl = new AbortController();
  const timer = setTimeout(() => ctrl.abort(), 12000);
  try {
    const body = signPayload(payload);
    const res = await fetch(`${API_BASE}${endpoint}`, {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        'User-Agent': `MoonweelLauncher/${APP_VERSION}`
      },
      body: JSON.stringify(body),
      signal: ctrl.signal
    });
    const data = await res.json();
    return data as T;
  } finally {
    clearTimeout(timer);
  }
}

export interface BlacklistPayload {
  version: number;
  modIds: string[];
  filenameTokens: string[];
  entrypointPrefixes: string[];
}

export const FALLBACK_BLACKLIST: BlacklistPayload = {
  version: 1,
  modIds: [
    'wurst', 'wurst7', 'meteor-client', 'meteor', 'anubis', 'anubis-client',
    'opsec', 'opsec-ce', 'opsec_ce', 'opsec-enhanced',
    'exploitpreventer', 'exploit-preventer', 'moddetectionpreventer', 'mod-detection-preventer',
    'clientspoofer', 'client-spoofer', 'brandspoofer', 'brand-spoofer',
    'freecam', 'simplefreecam', 'simple-freecam', 'betterfreecam', 'better-freecam', 'camerautils',
    'advanced-xray', 'xray', 'xray-mod', 'chestesp', 'chest-esp', 'storageesp',
    'baritone', 'baritone-meteor', 'baritone-api', 'fabritone',
    'liquidbounce', 'krypton_client', 'krypton-client', 'thunderhack',
    'aristois', 'emc', 'bleachhack', 'doomsday', 'doomsdayclient', 'boze',
    'shoreline', 'mioclient', 'mio', 'catlean', 'rusherhack', 'future',
    'kamiblue', 'impact', 'coffee', 'lumina', 'nursultan', 'argon', 'prestige', 'donutclient',
    'trouser-streak', 'glazed', 'meteor-rejects', 'rejects', 'blackout', 'venomhack',
    'banana-plus', 'numby-hack', 'higtools', 'bephax', 'bepmine', 'jeff-mod',
    'borers', 'reaper', 'vector-addon', 'saturn-addon', 'litematica-printer',
    'ui-utils', 'uiutils', 'seedcracker', 'seedcrackerx',
    'worlddownloader', 'world-downloader', 'simple-world-downloader', 'swd',
    'killaura', 'autoclicker', 'autoclicker-fabric', 'auto-clicker', 'autofish', 'autoswitch', 'antiafk',
    'autototem', 'auto-totem', 'marlow-crystal', 'cw-crystal', 'autocrystal'
  ],
  filenameTokens: [
    'wurst', 'meteor-client', 'meteor_client', 'anubisclient', 'anubis-client',
    'opsec', 'exploitpreventer', 'moddetectionpreventer', 'clientspoofer', 'brandspoofer',
    'freecam', 'camerautils', 'xray', 'chestesp', 'baritone', 'fabritone',
    'liquidbounce', 'krypton_client', 'krypton-client', 'thunderhack', 'aristois',
    'bleachhack', 'doomsday', 'boze-', 'shoreline', 'mioclient', 'catlean',
    'trouser-streak', 'trouserstreak', 'glazed-', 'meteor-rejects', 'blackout-addon',
    'venomhack', 'banana-plus', 'numby-hack', 'higtools', 'bephax', 'bepmine',
    'litematica-printer', 'ui-utils', 'uiutils', 'seedcracker', 'worlddownloader',
    'killaura', 'autoclicker', 'auto-clicker', 'autofish', 'autototem', 'donutclient',
    'nursultan', 'prestige-client'
  ],
  entrypointPrefixes: [
    'net.wurstclient', 'meteordevelopment.meteorclient', 'net.ccbluex.liquidbounce',
    'dev.opsec', 'com.aurickk.opsec', 'net.xolt.freecam', 'eu.ha3.mc.freecam',
    'thunder.hack', 'me.bleachhack', 'baritone.launch', 'kaptainwutax.seedcracker',
    'org.uiutils', 'de.maxhenkel.camerautils'
  ]
};

let cachedBlacklist: BlacklistPayload = FALLBACK_BLACKLIST;
let blacklistFetchedAt = 0;

export async function fetchBlacklist(force = false): Promise<BlacklistPayload> {
  if (!force && Date.now() - blacklistFetchedAt < 15 * 60 * 1000) {
    return cachedBlacklist;
  }
  try {
    const res = await getJson<BlacklistPayload>(`${API_BASE}/blacklist`, 6000);
    if (res && Array.isArray(res.modIds) && res.modIds.length > 0) {
      cachedBlacklist = res;
      blacklistFetchedAt = Date.now();
    }
  } catch {
    // Use offline fallback list if server unreachable
  }
  return cachedBlacklist;
}

/** Return the in-memory blacklist immediately when fresh (or after a short 650ms race) and refresh asynchronously so launching never stalls. */
export async function getBlacklistFast(): Promise<BlacklistPayload> {
  if (blacklistFetchedAt > 0 && Date.now() - blacklistFetchedAt < 15 * 60 * 1000) {
    return cachedBlacklist;
  }
  const refresh = fetchBlacklist(true);
  if (blacklistFetchedAt > 0) {
    refresh.catch(() => {});
    return cachedBlacklist;
  }
  await Promise.race([refresh, new Promise((r) => setTimeout(r, 650))]);
  return cachedBlacklist;
}

export async function fetchServerStatus(timeoutMs = 7000): Promise<any> {
  try {
    const bust = `_t=${Date.now()}`;
    return await getJson(`${API_BASE}/status?${bust}`, timeoutMs);
  } catch {
    return {
      ok: false,
      server: { name: 'Moonweel Network', address: 'moonweel.net', version: '1.21.11', online: false, players: 0, smpPlayers: 0, maxPlayers: 2999 },
      reward: { enabled: true, label: '1× Amethyst Key', totalClaimed: 0 },
      activeLaunchers: 0,
      // `offline` lets the updater tell "server unreachable" apart from "already up to date"
      release: { version: APP_VERSION, offline: true },
      news: []
    };
  }
}

export async function fetchModpack(): Promise<any> {
  return await getJson(`${API_BASE}/modpack`, 8000);
}

export async function fetchRewardStatus(username: string, hwid: string, boardId = ''): Promise<any> {
  const params: Record<string, string> = { username, hwid };
  if (boardId) params.boardId = boardId;
  const q = new URLSearchParams(params).toString();
  return await getJson(`${API_BASE}/reward/status?${q}`, 7000);
}

export async function startLauncherSession(username: string, hwid: string, modCount: number, modsHash: string): Promise<any> {
  return await postSigned('/session/start', {
    username,
    hwid,
    appVersion: APP_VERSION,
    modCount,
    modsHash
  });
}

export async function heartbeatLauncherSession(sessionId: string, hwid: string): Promise<any> {
  return await postSigned('/session/heartbeat', { sessionId, hwid });
}

export async function endLauncherSession(sessionId: string, hwid: string): Promise<any> {
  return await postSigned('/session/end', { sessionId, hwid });
}

export async function claimLauncherReward(sessionId: string, username: string, hwid: string, boardId = ''): Promise<any> {
  const payload: Record<string, unknown> = { sessionId, username, hwid };
  if (boardId) payload.boardId = boardId;
  return await postSigned('/reward/claim', payload);
}

export async function applyLauncherSkin(
  sessionId: string,
  username: string,
  hwid: string,
  variant: 'classic' | 'slim',
  pngBase64: string
): Promise<any> {
  const pngSha256 = crypto.createHash('sha256').update(Buffer.from(pngBase64, 'base64')).digest('hex');
  return await postSigned('/skin/apply', {
    sessionId,
    username,
    hwid,
    variant,
    pngSha256,
    pngBase64
  });
}

export interface LauncherChatMessage {
  id: number;
  username: string;
  server: string;
  text: string;
  ts: number;
}

export async function pollLauncherChat(afterId = 0, limit = 40): Promise<{
  ok: boolean;
  activeLaunchers?: number;
  users?: string[];
  serverTs?: number;
  messages?: LauncherChatMessage[];
  error?: string;
}> {
  return await postSigned('/chat/poll', {
    afterId: Math.max(0, Math.floor(afterId || 0)),
    limit: Math.max(1, Math.min(80, Math.floor(limit || 40)))
  });
}

export async function sendLauncherChat(params: {
  username: string;
  hwid: string;
  sessionId?: string | null;
  server?: string;
  text: string;
}): Promise<{
  ok: boolean;
  activeLaunchers?: number;
  message?: LauncherChatMessage;
  error?: string;
  code?: string;
}> {
  const payload: Record<string, unknown> = {
    username: params.username,
    hwid: params.hwid,
    server: params.server || '',
    text: params.text
  };
  if (params.sessionId) payload.sessionId = params.sessionId;
  return await postSigned('/chat/send', payload);
}
