import fs from 'node:fs';
import path from 'node:path';
import os from 'node:os';
import crypto from 'node:crypto';
import { app, BrowserWindow, clipboard, dialog, globalShortcut, ipcMain, Menu, nativeImage, screen, shell } from 'electron';
import {
  JVM_PRESETS,
  LauncherConfig,
  LoaderType,
  ensureInstanceStructure,
  flushPendingConfig,
  getDataRoot,
  getInstanceDir,
  loadConfig,
  sanitizeConfigForRenderer,
  saveConfig,
  saveConfigSoon
} from './store';
import {
  cancelMicrosoftLogin,
  resolveMicrosoftClientId,
  startMicrosoftLogin
} from './msAuth';
import {
  addSkinFromCatalog,
  addSkinFromDataUrl,
  addSkinFromFile,
  addSkinFromUsername,
  applySkinLive,
  deleteSavedSkin,
  fetchSkinCatalog,
  listOfficialDefaultSkins,
  listSavedSkins,
  selectSavedSkin,
  updateSavedSkin
} from './skins';
import { discordRpc } from './discordRpc';
import { getForegroundWindowInfo, getMediaState, runMediaCommand, shutdownMediaController } from './mediaController';
import { fetchSyncedLyrics } from './lyrics';
import {
  GAME_TWEAK_PRESETS,
  TweakPresetId,
  applyCustomSkyPack,
  enableBorderlessFullscreen,
  fetchSkyCatalog,
  hasNativeBridgeOverlay,
  hasNativeClientMenu,
  isCwbInstalled,
  isSkyboxifyInstalled,
  listDownloadedSkyFilenames,
  readGameTweaks,
  updateGameTweaks
} from './gameTweaks';
import {
  UpdateState,
  checkForUpdates,
  consumeJustUpdatedInfo,
  consumeUpdateFailedInfo,
  downloadUpdate,
  getUpdateState,
  installDownloadedUpdate,
  isUpdateHandedOff,
  recentlyFailedToInstall,
  setUpdateListener,
  startUpdateScheduler
} from './updater';
import { getMachineHwid, getSecondaryBoardId } from './hwid';
import {
  APP_VERSION,
  LauncherChatMessage,
  claimLauncherReward,
  fetchBlacklist,
  fetchModpack,
  fetchRewardStatus,
  fetchServerStatus,
  pollLauncherChat,
  sendLauncherChat
} from './apiClient';
import { ParsedModMeta, checkSingleMod, parseModJarMeta, scanModsFolder } from './mc/cheatScanner';
import { detectBestJavaAsync, installTemurinJava21, probeJavaAsync } from './mc/javaManager';
import {
  ContentType,
  checkFolderUpdates,
  folderForContentType,
  installModrinthProject,
  searchModrinth
} from './mc/modrinth';
import {
  LaunchProgress,
  LogEntry,
  applyUltraFpsOptions,
  fetchLoaderVersions,
  fetchMinecraftVersions,
  getLaunchingProfileIds,
  getProfileLogs,
  getRunningInstances,
  launchProfile,
  shutdownAllSessions,
  stopInstance,
  warmLaunchEnvironment
} from './mc/launcher';

const ALLOWED_FOLDERS = new Set(['mods', 'resourcepacks', 'shaderpacks']);
const ALLOWED_LOADERS = new Set<LoaderType>(['fabric', 'quilt', 'neoforge', 'forge', 'vanilla']);
const SUPPORTED_VERSIONS = ['1.21.11', '1.21.8', '1.21.5', '1.21.4', '1.21.1', '1.20.4', '1.20.1', '1.19.4', '1.18.2', '1.16.5', '1.12.2', '1.8.9'];
const MC_VER_RE = /^[A-Za-z0-9._-]{2,24}$/;
const UUID_RE = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
const DISCORD_ID_RE = /^\d{17,22}$/;
const VALID_HOTKEYS = new Set(['F8', 'F9', 'Insert', 'CommandOrControl+Shift+M', 'Alt+M', 'off']);

let mainWindow: BrowserWindow | null = null;
let overlayWindow: BrowserWindow | null = null;
let musicHudWindow: BrowserWindow | null = null;
let lyricsHudWindow: BrowserWindow | null = null;
let config: LauncherConfig;
let machineHwid = '';
let machineBoardId = '';
let cachedPlayers = 0;
let cachedRemoteDiscordId = '';
let overlayHotkeyRegistered = false;
const launcherStartedAt = Math.floor(Date.now() / 1000);
const modMetaCache = new Map<string, { sig: string; meta: ParsedModMeta | null }>();

function getCachedModMeta(fullPath: string, size: number, mtimeMs: number): ParsedModMeta | null {
  const sig = `${size}:${mtimeMs}`;
  const hit = modMetaCache.get(fullPath);
  if (hit && hit.sig === sig) return hit.meta;
  const meta = parseModJarMeta(fullPath);
  if (modMetaCache.size >= 400) {
    const firstKey = modMetaCache.keys().next().value;
    if (firstKey) modMetaCache.delete(firstKey);
  }
  modMetaCache.set(fullPath, { sig, meta });
  return meta;
}

app.setAppUserModelId('net.moonweel.launcher');

const gotLock = process.env.MOONWEEL_CAPTURE_PATH ? true : app.requestSingleInstanceLock();
if (!gotLock) {
  app.quit();
}

function sendToRenderer(channel: string, payload: unknown) {
  if (mainWindow && !mainWindow.isDestroyed()) {
    mainWindow.webContents.send(channel, payload);
  }
}

function syncDiscordRpc() {
  if (!config || process.env.MOONWEEL_CAPTURE_PATH) return;
  const enabled = config.settings?.discordRpc !== false;
  const localId = String(config.settings?.discordClientId || '').trim();
  const appId = DISCORD_ID_RE.test(localId) ? localId : cachedRemoteDiscordId;
  discordRpc.configure(enabled, appId);
  if (!enabled || !appId) return;

  const running = getRunningInstances();
  const first = running[0];
  const prof = first ? config.profiles.find((p) => p.id === first.profileId) : null;
  const loaderNames: Record<string, string> = { fabric: 'Fabric', quilt: 'Quilt', neoforge: 'NeoForge', forge: 'Forge', vanilla: 'Vanilla' };
  const playerTxt = cachedPlayers > 0 ? ` · ${cachedPlayers} çevrimiçi` : '';

  if (first && prof) {
    discordRpc.setPresence({
      details: `${prof.name} · ${loaderNames[prof.loader] || prof.loader} ${prof.mcVersion}`,
      state: `moonweel.net · ${first.username}${playerTxt}`,
      startTimestamp: Math.floor((first.startedAt || Date.now()) / 1000),
      largeImageUrl: 'https://moonweel.net/launcher/icon.png',
      largeImageText: `Moonweel Launcher v${APP_VERSION}`,
      buttons: [
        { label: 'Launcher’ı İndir', url: 'https://moonweel.net/launcher/' },
        { label: 'Discord', url: 'https://discord.gg/moonweel' }
      ]
    });
  } else {
    discordRpc.setPresence({
      details: 'Launcher’da geziniyor',
      state: `moonweel.net${playerTxt}`,
      startTimestamp: launcherStartedAt,
      largeImageUrl: 'https://moonweel.net/launcher/icon.png',
      largeImageText: `Moonweel Launcher v${APP_VERSION}`,
      buttons: [
        { label: 'Launcher’ı İndir', url: 'https://moonweel.net/launcher/' },
        { label: 'Discord', url: 'https://discord.gg/moonweel' }
      ]
    });
  }
}

function toggleOverlayWindow(forceShow?: boolean): boolean {
  if (overlayWindow && !overlayWindow.isDestroyed()) {
    const visible = overlayWindow.isVisible();
    if (forceShow === false || (forceShow === undefined && visible)) {
      try { overlayWindow.blur(); } catch {}
      overlayWindow.hide();
      syncMusicHudWindow();
      syncSocialBridgePump();
      if ((!config?.settings?.musicHudEnabled && config?.settings?.musicLyricsEnabled === false) || getRunningInstances().length === 0) {
        shutdownMediaController();
      }
      return false;
    }
    const disp = screen.getDisplayNearestPoint(screen.getCursorScreenPoint());
    const { x, y, width, height } = disp.workArea;
    const w = Math.min(1020, width - 24);
    const h = Math.min(646, height - 24);
    overlayWindow.setBounds({
      x: Math.round(x + (width - w) / 2),
      y: Math.round(y + (height - h) / 2),
      width: w,
      height: h
    });
    overlayWindow.webContents.send('overlay:refresh');
    overlayWindow.setVisibleOnAllWorkspaces(true, { visibleOnFullScreen: true });
    overlayWindow.setAlwaysOnTop(true, 'screen-saver', 1);
    overlayWindow.show();
    overlayWindow.moveTop();
    overlayWindow.focus();
    const wantSpot = Boolean(config?.settings?.musicSpotifyOnly);
    if (lastNativeSnap?.hasSession && lastNativeSnapSpotifyOnly === wantSpot) {
      try { overlayWindow.webContents.send('media:update', lastNativeSnap); } catch {}
    }
    getMediaState(wantSpot).then((snap) => broadcastMediaUpdate(snap)).catch(() => {});
    syncMusicHudWindow();
    syncSocialBridgePump();
    pollSocialState(true).catch(() => {});
    return true;
  }

  if (forceShow === false) return false;
  const disp = screen.getDisplayNearestPoint(screen.getCursorScreenPoint());
  const { x, y, width, height } = disp.workArea;
  const w = Math.min(1020, width - 24);
  const h = Math.min(646, height - 24);
  overlayWindow = new BrowserWindow({
    x: Math.round(x + (width - w) / 2),
    y: Math.round(y + (height - h) / 2),
    width: w,
    height: h,
    resizable: false,
    minimizable: false,
    maximizable: false,
    fullscreenable: false,
    frame: false,
    titleBarStyle: 'hidden',
    backgroundColor: '#0b1222',
    alwaysOnTop: true,
    skipTaskbar: true,
    icon: resolveWindowIcon(),
    show: false,
    webPreferences: {
      preload: path.join(__dirname, 'preload.js'),
      contextIsolation: true,
      nodeIntegration: false,
      sandbox: false,
      backgroundThrottling: !process.env.MOONWEEL_CAPTURE_PATH
    }
  });
  overlayWindow.on('closed', () => {
    overlayWindow = null;
    syncSocialBridgePump();
  });
  overlayWindow.once('ready-to-show', () => {
    if (!overlayWindow || overlayWindow.isDestroyed()) return;
    overlayWindow.setVisibleOnAllWorkspaces(true, { visibleOnFullScreen: true });
    overlayWindow.setAlwaysOnTop(true, 'screen-saver', 1);
    overlayWindow.show();
    overlayWindow.moveTop();
    overlayWindow.focus();
    const wantSpot = Boolean(config?.settings?.musicSpotifyOnly);
    if (lastNativeSnap?.hasSession && lastNativeSnapSpotifyOnly === wantSpot) {
      try { overlayWindow.webContents.send('media:update', lastNativeSnap); } catch {}
    }
    getMediaState(wantSpot).then((snap) => broadcastMediaUpdate(snap)).catch(() => {});
    syncMusicHudWindow();
    syncSocialBridgePump();
    pollSocialState(true).catch(() => {});
  });
  const devUrl = process.env.VITE_DEV_SERVER_URL;
  if (devUrl) {
    overlayWindow.loadURL(`${devUrl}?overlay=1`);
  } else {
    overlayWindow.loadFile(path.join(__dirname, '..', 'dist', 'index.html'), { query: { overlay: '1' } });
  }
  return true;
}

let nativeMediaTimer: NodeJS.Timeout | null = null;
let nativeMediaSeq = 0;
let nativeArtSeq = 0;
let lastNativeArtKey = '';
let lastNativeArtPng: Buffer | null = null;
let lastNativeLyricsKey = '';
let lastNativeLyricsLines: Array<{ t: number; s: string; w?: Array<{ t: number; s: string }> }> = [];
let lastNativeSnap: any = null;
let lastNativeSnapSpotifyOnly = false;
let lastNativeSnapAt = 0;
let lastNativeSig = '';
let lastNativeExpectedAnchor = 0;
let lastNativeWrittenAt = 0;

function getNativeBridgeInstanceDirs(): string[] {
  const dirs: string[] = [];
  for (const r of getRunningInstances()) {
    const dir = getInstanceDir(r.profileId);
    if (hasNativeBridgeOverlay(dir, r.pid)) {
      if (!dirs.includes(dir)) dirs.push(dir);
    }
  }
  return dirs;
}

function isNativeBridgeHandlingOverlays(): boolean {
  const live = getRunningInstances();
  if (live.length === 0) return false;
  return live.every((r) => hasNativeBridgeOverlay(getInstanceDir(r.profileId), r.pid));
}

function isNativeClientMenuRunning(): boolean {
  const live = getRunningInstances();
  if (live.length === 0) return false;
  return live.some((r) => hasNativeClientMenu(getInstanceDir(r.profileId), r.pid));
}

function writeFileAtomicSafe(targetPath: string, data: string | Buffer): void {
  const tmp = `${targetPath}.tmp`;
  fs.writeFileSync(tmp, data);
  try {
    fs.renameSync(tmp, targetPath);
  } catch {
    fs.writeFileSync(targetPath, data);
    try { fs.unlinkSync(tmp); } catch {}
  }
}

function pushNativeMediaSnapshot(snap: any, force = false): void {
  const dirs = getNativeBridgeInstanceDirs();
  if (dirs.length === 0) return;
  if (snap) lastNativeSnap = snap;
  const s = snap || lastNativeSnap;
  const now = Date.now();
  const hudEnabled = Boolean(config?.settings?.musicHudEnabled);
  const hudCorner = String(config?.settings?.musicHudCorner || 'top-right');
  const lyricsEnabled = config?.settings?.musicLyricsEnabled !== false;
  const lyricsMode = config?.settings?.musicLyricsMode === '2d' ? '2d' : '3d';
  const rawLp = String(config?.settings?.musicLyricsPosition || 'side');
  const lyricsPos = rawLp === 'front' || rawLp === 'bottom' ? 'front' : rawLp === 'sky' || rawLp === 'top' ? 'sky' : 'side';
  const rawOff = Number(config?.settings?.musicLyricsOffsetMs ?? 0);
  const lyricsOffsetMs = Number.isFinite(rawOff) ? Math.max(-3000, Math.min(3000, Math.round(rawOff))) : 0;
  const overlayHotkey = String(config?.settings?.overlayHotkey || 'F9').trim() || 'F9';

  const title = String(s?.title || '').trim();
  const artist = String(s?.artist || '').trim();
  const album = String(s?.album || '').trim();
  const hasTrack = Boolean(s?.hasSession && (title || artist));
  const playing = Boolean(hasTrack && s?.status === 'playing');
  const durationMs = Math.max(0, Number(s?.durationMs || 0));
  const positionMs = Math.max(0, Number(s?.positionMs || 0));
  const rate = typeof s?.playbackRate === 'number' && s.playbackRate > 0.1 && s.playbackRate <= 4 ? s.playbackRate : 1;
  const maxDrift = durationMs > 0 ? durationMs : 6 * 3600_000;
  const rawDrift = Number(s?.nowMs || now) - Number(s?.lastUpdatedMs || now);
  const syncDrift = playing ? Math.max(0, Math.min(maxDrift, Number.isFinite(rawDrift) ? rawDrift : 0)) : 0;
  const anchorMs = now - Math.round(syncDrift);
  const effectiveOrigin = playing ? anchorMs - Math.round(positionMs / rate) : positionMs;

  // Fetch synced lyrics once per track/duration bucket change (handles late duration populate from browser SMTC)
  const durBucket = durationMs > 10_000 ? Math.round(durationMs / 2000) : 0;
  const lyricsKey = lyricsEnabled && hasTrack && title ? `${title.toLowerCase()}|${artist.toLowerCase()}|${durBucket}` : '';
  if (lyricsKey !== lastNativeLyricsKey) {
    lastNativeLyricsKey = lyricsKey;
    lastNativeLyricsLines = [];
    if (lyricsKey) {
      const reqKey = lyricsKey;
      fetchSyncedLyrics({
        title,
        artist,
        album,
        durationSec: durationMs > 0 ? durationMs / 1000 : undefined
      })
        .then((res) => {
          if (reqKey !== lastNativeLyricsKey) return;
          lastNativeLyricsLines =
            res?.found && Array.isArray(res.lines)
              ? res.lines.map((l) => ({
                  t: Math.max(0, Math.round(l.timeMs)),
                  s: String(l.text || ''),
                  ...(Array.isArray(l.words) && l.words.length >= 2
                    ? { w: l.words.map((wd) => ({ t: Math.max(0, Math.round(wd.timeMs)), s: String(wd.text || '') })) }
                    : {})
                }))
              : [];
          pushNativeMediaSnapshot(lastNativeSnap, true);
        })
        .catch(() => {});
    }
  }

  // Decode album art to crisp 64x64 PNG bytes only when artwork key changes (Minecraft NativeImage requires PNG)
  const artKey = hasTrack && s?.artDataUrl ? String(s.artKey || s.artDataUrl.slice(0, 64)) : '';
  let artChanged = false;
  if (artKey !== lastNativeArtKey) {
    lastNativeArtKey = artKey;
    if (!artKey) {
      lastNativeArtPng = null;
      nativeArtSeq = 0;
    } else {
      try {
        const img = nativeImage.createFromDataURL(String(s.artDataUrl));
        if (!img.isEmpty()) {
          lastNativeArtPng = img.resize({ width: 64, height: 64, quality: 'good' }).toPNG();
          nativeArtSeq += 1;
          artChanged = true;
        }
      } catch {}
    }
  }

  const sig = JSON.stringify([
    hudEnabled, hudCorner, lyricsEnabled, lyricsMode, lyricsPos, lyricsOffsetMs, overlayHotkey,
    hasTrack, playing, Boolean(s?.isSpotify), String(s?.appLabel || ''),
    title, artist, String(s?.accentColor || ''), durationMs, rate,
    nativeArtSeq, lastNativeLyricsKey, lastNativeLyricsLines.length
  ]);
  const timelineJumped = Math.abs(effectiveOrigin - lastNativeExpectedAnchor) > 280;
  if (!force && !artChanged && !timelineJumped && sig === lastNativeSig && now - lastNativeWrittenAt < 10000) {
    return;
  }
  lastNativeSig = sig;
  lastNativeExpectedAnchor = effectiveOrigin;
  lastNativeWrittenAt = now;

  const payload = JSON.stringify({
    seq: ++nativeMediaSeq,
    ts: now,
    hudEnabled,
    hudCorner,
    lyricsEnabled,
    lyricsMode,
    lyricsPos,
    lyricsOffsetMs,
    hotkey: overlayHotkey,
    hasTrack,
    playing,
    isSpotify: Boolean(s?.isSpotify),
    appLabel: String(s?.appLabel || 'Spotify'),
    title,
    artist,
    accent: String(s?.accentColor || (s?.isSpotify ? '#1db954' : '#38bdf8')),
    positionMs,
    durationMs,
    anchorMs,
    rate,
    artSeq: nativeArtSeq,
    lines: lyricsEnabled ? lastNativeLyricsLines : []
  });

  for (const dir of dirs) {
    try {
      const cfgDir = path.join(dir, 'config');
      fs.mkdirSync(cfgDir, { recursive: true });
      const artPath = path.join(cfgDir, 'moonweel-album-art.png');
      if (nativeArtSeq > 0 && lastNativeArtPng && (artChanged || !fs.existsSync(artPath))) {
        writeFileAtomicSafe(artPath, lastNativeArtPng);
      }
      writeFileAtomicSafe(path.join(cfgDir, 'moonweel-media-live.json'), payload);
    } catch {}
  }
}

function syncNativeMediaPump(): void {
  const dirs = getNativeBridgeInstanceDirs();
  const anyHudOn =
    Boolean(config?.settings?.musicHudEnabled) ||
    config?.settings?.musicLyricsEnabled !== false ||
    isNativeClientMenuRunning();
  if (dirs.length === 0) {
    if (nativeMediaTimer) {
      clearInterval(nativeMediaTimer);
      nativeMediaTimer = null;
    }
    return;
  }
  if (!anyHudOn) {
    if (nativeMediaTimer) {
      clearInterval(nativeMediaTimer);
      nativeMediaTimer = null;
    }
    pushNativeMediaSnapshot(lastNativeSnap, true);
    const ov = Boolean(overlayWindow && !overlayWindow.isDestroyed() && overlayWindow.isVisible());
    if (!ov) shutdownMediaController();
    return;
  }
  const tick = async () => {
    try {
      const wantSpot = Boolean(config?.settings?.musicSpotifyOnly);
      const snap = await getMediaState(wantSpot);
      if (snap) {
        if (snap.hasSession) {
          lastNativeSnap = snap;
          lastNativeSnapSpotifyOnly = wantSpot;
          lastNativeSnapAt = Date.now();
        }
        pushNativeMediaSnapshot(snap, false);
        if (overlayWindow && !overlayWindow.isDestroyed() && overlayWindow.isVisible()) {
          overlayWindow.webContents.send('media:update', snap);
        }
      }
    } catch {}
  };
  pushNativeMediaSnapshot(lastNativeSnap, true);
  if (!nativeMediaTimer) {
    tick().catch(() => {});
    nativeMediaTimer = setInterval(() => {
      if (!isNativeBridgeHandlingOverlays()) {
        syncHudFocusWatcher();
        syncMusicHudWindow();
        syncLyricsHudWindow();
      }
      tick().catch(() => {});
    }, 1800);
  }
}

function broadcastMediaUpdate(snap: any): void {
  if (snap?.hasSession) {
    lastNativeSnap = snap;
    lastNativeSnapSpotifyOnly = Boolean(config?.settings?.musicSpotifyOnly);
    lastNativeSnapAt = Date.now();
  }
  pushNativeMediaSnapshot(snap, true);
  if (overlayWindow && !overlayWindow.isDestroyed() && overlayWindow.isVisible()) {
    overlayWindow.webContents.send('media:update', snap);
  }
  if (musicHudWindow && !musicHudWindow.isDestroyed() && musicHudWindow.isVisible()) {
    musicHudWindow.webContents.send('media:update', snap);
  }
  if (lyricsHudWindow && !lyricsHudWindow.isDestroyed() && lyricsHudWindow.isVisible()) {
    lyricsHudWindow.webContents.send('media:update', snap);
  }
}

// Live Moonweel Launcher social bridge: active player list (TAB M icon) & client-side cross-server chat
let socialTimer: NodeJS.Timeout | null = null;
let socialTimerMode: 'none' | 'fast' | 'slow' = 'none';
let socialPollInFlight = false;
let lastSocialPollAt = 0;
let lastSocialChatId = 0;
let socialSeeded = false;
let socialActiveCount = 0;
let socialOnlineUsers: string[] = [];
let socialMessages: LauncherChatMessage[] = [];
let socialCurrentServer = '';
let lastSocialFileSig = '';

function readCurrentMcServer(): string {
  for (const r of getRunningInstances()) {
    try {
      const p = path.join(getInstanceDir(r.profileId), 'config', 'moonweel-server-now.txt');
      if (fs.existsSync(p)) {
        const txt = fs.readFileSync(p, 'utf8').trim().slice(0, 36);
        if (txt) return txt;
      }
    } catch {}
  }
  return '';
}

function writeSocialBridgeFiles(force = false): void {
  const running = getRunningInstances();
  if (running.length === 0) return;
  const dirs = Array.from(new Set(running.map((r) => getInstanceDir(r.profileId)))).sort();
  const selfName = (running[0]?.username || config?.activeUsername || '').trim();
  const showTabBadge = config?.settings?.socialTabBadge !== false;
  const showSelfNametag = config?.settings?.socialSelfNametag !== false;
  const echoChat = config?.settings?.socialChatEcho !== false;
  const winterSnow = config?.settings?.winterSnowInGame !== false;
  const inbox = socialMessages.slice(-25).map((m) => ({
    id: m.id,
    u: m.username,
    s: m.server || '',
    t: m.text
  }));
  const payload = JSON.stringify({
    self: selfName,
    showTabBadge,
    showSelfNametag,
    echoChat,
    winterSnow,
    users: socialOnlineUsers,
    inbox
  });
  const sig = `${dirs.join('|')}::${payload}`;
  if (!force && sig === lastSocialFileSig) return;
  lastSocialFileSig = sig;
  for (const dir of dirs) {
    try {
      const cfgDir = path.join(dir, 'config');
      fs.mkdirSync(cfgDir, { recursive: true });
      writeFileAtomicSafe(path.join(cfgDir, 'moonweel-social.json'), payload);
    } catch {}
  }
}

function broadcastSocialUpdate(newCount = 0, notifyMain = false): void {
  const tabBadge = config?.settings?.socialTabBadge !== false;
  const selfNametag = config?.settings?.socialSelfNametag !== false;
  const chatEcho = config?.settings?.socialChatEcho !== false;
  const winterSnow = config?.settings?.winterSnowInGame !== false;
  if (overlayWindow && !overlayWindow.isDestroyed() && overlayWindow.isVisible()) {
    try {
      overlayWindow.webContents.send('social:update', {
        activeLaunchers: socialActiveCount,
        users: socialOnlineUsers,
        messages: socialMessages,
        currentServer: socialCurrentServer,
        tabBadge,
        selfNametag,
        chatEcho,
        winterSnow,
        newCount
      });
    } catch {}
  }
  if (notifyMain && mainWindow && !mainWindow.isDestroyed()) {
    try {
      mainWindow.webContents.send('social:update', {
        activeLaunchers: socialActiveCount,
        users: socialOnlineUsers,
        currentServer: socialCurrentServer
      });
    } catch {}
  }
}

function appendSocialMessages(incoming: LauncherChatMessage[]): number {
  if (!Array.isArray(incoming) || incoming.length === 0) return 0;
  const seen = new Set(socialMessages.map((m) => m.id));
  let added = 0;
  for (const m of incoming) {
    if (!m || typeof m.id !== 'number' || !m.username || !m.text) continue;
    if (m.id > lastSocialChatId) lastSocialChatId = m.id;
    if (seen.has(m.id)) continue;
    seen.add(m.id);
    socialMessages.push({
      id: m.id,
      username: String(m.username).slice(0, 20),
      server: String(m.server || '').slice(0, 36),
      text: String(m.text).slice(0, 320),
      ts: Number(m.ts || Math.floor(Date.now() / 1000))
    });
    added++;
  }
  if (socialMessages.length > 80) {
    socialMessages = socialMessages.slice(-80);
  }
  return added;
}

async function pollSocialState(force = false): Promise<void> {
  if (process.env.MOONWEEL_CAPTURE_PATH) return;
  const now = Date.now();
  if (socialPollInFlight) return;
  if (!force && now - lastSocialPollAt < 2200) return;
  socialPollInFlight = true;
  try {
    socialCurrentServer = readCurrentMcServer();
    const res = await pollLauncherChat(lastSocialChatId, lastSocialChatId === 0 ? 40 : 60);
    lastSocialPollAt = Date.now();
    if (!res?.ok) return;
    const prevCount = socialActiveCount;
    const prevUsersKey = socialOnlineUsers.join(',');
    if (typeof res.activeLaunchers === 'number' && Number.isFinite(res.activeLaunchers)) {
      socialActiveCount = Math.max(0, Math.floor(res.activeLaunchers));
    }
    if (Array.isArray(res.users)) {
      socialOnlineUsers = res.users
        .filter((u): u is string => typeof u === 'string' && u.trim().length > 0)
        .map((u) => u.trim().slice(0, 20));
    }
    const added = appendSocialMessages(Array.isArray(res.messages) ? res.messages : []);
    const unreadDelta = socialSeeded ? added : 0;
    socialSeeded = true;
    const countChanged = socialActiveCount !== prevCount;
    const usersChanged = socialOnlineUsers.join(',') !== prevUsersKey;
    writeSocialBridgeFiles(false);
    if (added > 0 || countChanged || usersChanged || force) {
      broadcastSocialUpdate(unreadDelta, countChanged || force);
    }
  } catch {
    // Non-fatal transient network failure
  } finally {
    socialPollInFlight = false;
  }
}

let chatOutboxTimer: NodeJS.Timeout | null = null;
let chatOutboxBusy = false;
let clientActionBusy = false;
const downloadedSkyThumbCache = new Set<string>();

async function syncNativeSkyBridgeForDir(instanceDir: string, forceCatalog = false): Promise<void> {
  try {
    const catalog = await fetchSkyCatalog(APP_VERSION, forceCatalog);
    if (!Array.isArray(catalog) || catalog.length === 0) return;
    const tw = readGameTweaks(instanceDir);
    const cfgDir = path.join(instanceDir, 'config');
    const thumbsDir = path.join(cfgDir, 'moonweel-sky-thumbs');
    fs.mkdirSync(thumbsDir, { recursive: true });

    const payload = JSON.stringify({
      active: tw.activeSkyFilename || '',
      skyboxifySmooth: tw.skyboxifySmooth !== false,
      skyboxifySunMoon: tw.skyboxifySunMoon !== false,
      skyFog: Boolean(tw.skyFog),
      skies: catalog.map((s) => ({
        id: s.id,
        name: s.name,
        tag: s.tag,
        filename: s.filename,
        thumb: `${s.id}.png`,
        accent: s.accent || '#38bdf8'
      }))
    });
    writeFileAtomicSafe(path.join(cfgDir, 'moonweel-skies.json'), payload);

    // Download & resize compact 192x96 PNG thumbnails in the background for crisp zero-lag GPU rendering inside F9
    for (const s of catalog) {
      const dst = path.join(thumbsDir, `${s.id}.png`);
      const marker = path.join(thumbsDir, `${s.id}.url`);
      const cacheKey = `${dst}::${s.thumbUrl}`;
      if (downloadedSkyThumbCache.has(cacheKey) && fs.existsSync(dst)) continue;
      let prevUrl = '';
      try {
        if (fs.existsSync(marker)) prevUrl = fs.readFileSync(marker, 'utf8').trim();
      } catch {}
      if (fs.existsSync(dst) && prevUrl === s.thumbUrl && !forceCatalog) {
        downloadedSkyThumbCache.add(cacheKey);
        continue;
      }
      try {
        const res = await fetch(s.thumbUrl, {
          headers: { 'User-Agent': `MoonweelLauncher/${APP_VERSION}` }
        });
        if (!res.ok) continue;
        const buf = Buffer.from(await res.arrayBuffer());
        if (buf.length < 32) continue;
        const img = nativeImage.createFromBuffer(buf);
        const pngOut = !img.isEmpty() ? img.resize({ width: 192, height: 96, quality: 'good' }).toPNG() : buf;
        writeFileAtomicSafe(dst, pngOut);
        writeFileAtomicSafe(marker, s.thumbUrl);
        downloadedSkyThumbCache.add(cacheKey);
      } catch {}
    }
  } catch {}
}

function syncNativeSkyBridgeAll(forceCatalog = false): void {
  if (process.env.MOONWEEL_CAPTURE_PATH) return;
  const dirs = Array.from(new Set(getRunningInstances().map((r) => getInstanceDir(r.profileId))));
  for (const dir of dirs) {
    syncNativeSkyBridgeForDir(dir, forceCatalog).catch(() => {});
  }
}

async function drainNativeClientActions(): Promise<void> {
  if (clientActionBusy || process.env.MOONWEEL_CAPTURE_PATH) return;
  const running = getRunningInstances();
  if (running.length === 0) return;
  clientActionBusy = true;
  try {
    for (const r of running) {
      const instanceDir = getInstanceDir(r.profileId);
      const actPath = path.join(instanceDir, 'config', 'moonweel-client-action.json');
      if (!fs.existsSync(actPath)) continue;
      let raw = '';
      try {
        raw = fs.readFileSync(actPath, 'utf8');
        fs.unlinkSync(actPath);
      } catch {
        continue;
      }
      if (!raw.trim()) continue;
      let act: any = null;
      try {
        act = JSON.parse(raw);
      } catch {
        continue;
      }
      const type = String(act?.type || '');
      if (type === 'applySky') {
        const skyId = String(act?.skyId || '').trim();
        try {
          await applyCustomSkyPack(instanceDir, skyId || null, APP_VERSION);
          await syncNativeSkyBridgeForDir(instanceDir, false);
        } catch {}
      } else if (type === 'mediaCommand') {
        const cmd = String(act?.cmd || '');
        if (cmd === 'prev' || cmd === 'playpause' || cmd === 'next') {
          try {
            await runMediaCommand(cmd as 'prev' | 'playpause' | 'next');
            setTimeout(async () => {
              try {
                const snap = await getMediaState(Boolean(config?.settings?.musicSpotifyOnly));
                if (snap) broadcastMediaUpdate(snap);
              } catch {}
            }, 220);
          } catch {}
        }
      } else if (type === 'updateSettings' && act?.settings && typeof act.settings === 'object') {
        const s = act.settings;
        let touched = false;
        let mediaTouched = false;
        let socialTouched = false;
        if (typeof s.musicHudEnabled === 'boolean') { config.settings.musicHudEnabled = s.musicHudEnabled; touched = mediaTouched = true; }
        if (typeof s.musicHudCorner === 'string' && ['top-right', 'top-left', 'bottom-left', 'bottom-right'].includes(s.musicHudCorner)) {
          config.settings.musicHudCorner = s.musicHudCorner as any;
          touched = mediaTouched = true;
        }
        if (typeof s.musicLyricsEnabled === 'boolean') { config.settings.musicLyricsEnabled = s.musicLyricsEnabled; touched = mediaTouched = true; }
        if (s.musicLyricsMode === '3d' || s.musicLyricsMode === '2d') { config.settings.musicLyricsMode = s.musicLyricsMode; touched = mediaTouched = true; }
        if (typeof s.musicLyricsPosition === 'string' && ['side', 'front', 'sky', 'top', 'mid', 'bottom'].includes(s.musicLyricsPosition)) {
          config.settings.musicLyricsPosition = s.musicLyricsPosition as any;
          touched = mediaTouched = true;
        }
        if (typeof s.musicLyricsOffsetMs === 'number' && Number.isFinite(s.musicLyricsOffsetMs)) {
          config.settings.musicLyricsOffsetMs = Math.max(-3000, Math.min(3000, Math.round(s.musicLyricsOffsetMs)));
          touched = mediaTouched = true;
        }
        if (typeof s.winterSnowInGame === 'boolean') { config.settings.winterSnowInGame = s.winterSnowInGame; touched = socialTouched = true; }
        if (typeof s.socialTabBadge === 'boolean') { config.settings.socialTabBadge = s.socialTabBadge; touched = socialTouched = true; }
        if (typeof s.socialSelfNametag === 'boolean') { config.settings.socialSelfNametag = s.socialSelfNametag; touched = socialTouched = true; }
        if (typeof s.socialChatEcho === 'boolean') { config.settings.socialChatEcho = s.socialChatEcho; touched = socialTouched = true; }
        if (touched) {
          saveConfigSoon(config);
          if (mediaTouched) {
            syncNativeMediaPump();
            pushNativeMediaSnapshot(lastNativeSnap, true);
          }
          if (socialTouched) {
            writeSocialBridgeFiles(true);
          }
          emitState();
        }
      } else if (type === 'openScreenshots') {
        const ssDir = path.join(instanceDir, 'screenshots');
        fs.mkdirSync(ssDir, { recursive: true });
        shell.openPath(ssDir).catch(() => {});
      }
    }
  } finally {
    clientActionBusy = false;
  }
}

async function drainNativeChatOutbox(): Promise<void> {
  if (chatOutboxBusy || process.env.MOONWEEL_CAPTURE_PATH) return;
  const running = getRunningInstances();
  if (running.length === 0) return;
  chatOutboxBusy = true;
  try {
    for (const r of running) {
      const outboxPath = path.join(getInstanceDir(r.profileId), 'config', 'moonweel-chat-outbox.json');
      if (!fs.existsSync(outboxPath)) continue;
      let raw = '';
      try {
        raw = fs.readFileSync(outboxPath, 'utf8');
        fs.unlinkSync(outboxPath);
      } catch {
        continue;
      }
      if (!raw.trim()) continue;
      try {
        const parsed = JSON.parse(raw);
        const text = String(parsed?.text || '').trim().slice(0, 320);
        const srv = String(parsed?.server || socialCurrentServer || '').trim().slice(0, 36);
        const uname = (r.username || config?.activeUsername || '').trim();
        if (text && /^[A-Za-z0-9_]{3,16}$/.test(uname)) {
          const sent = await sendLauncherChat({
            username: uname,
            hwid: machineHwid,
            sessionId: r.sessionId || null,
            server: srv,
            text
          });
          if (sent?.ok && sent.message) {
            appendSocialMessages([sent.message]);
            writeSocialBridgeFiles(true);
            broadcastSocialUpdate(0, false);
          }
        }
      } catch {}
    }
  } finally {
    chatOutboxBusy = false;
  }
}

function stopSocialBridgePump(): void {
  if (socialTimer) {
    clearInterval(socialTimer);
    socialTimer = null;
  }
  if (chatOutboxTimer) {
    clearInterval(chatOutboxTimer);
    chatOutboxTimer = null;
  }
  socialTimerMode = 'none';
}

function syncSocialBridgePump(): void {
  if (process.env.MOONWEEL_CAPTURE_PATH) return;
  const hasRunning = getRunningInstances().length > 0;
  const overlayVisible = Boolean(overlayWindow && !overlayWindow.isDestroyed() && overlayWindow.isVisible());
  const mainAlive = Boolean(mainWindow && !mainWindow.isDestroyed());
  const nextMode: 'none' | 'fast' | 'slow' = hasRunning || overlayVisible ? 'fast' : mainAlive ? 'slow' : 'none';
  if (hasRunning) {
    writeSocialBridgeFiles(false);
    if (!chatOutboxTimer) {
      chatOutboxTimer = setInterval(() => {
        drainNativeChatOutbox().catch(() => {});
        drainNativeClientActions().catch(() => {});
      }, 350);
    }
  } else if (chatOutboxTimer) {
    clearInterval(chatOutboxTimer);
    chatOutboxTimer = null;
  }
  if (nextMode === socialTimerMode) return;
  stopSocialBridgePump();
  socialTimerMode = nextMode;
  if (nextMode === 'none') return;
  const periodMs = nextMode === 'fast' ? 4000 : 25000;
  pollSocialState(nextMode === 'fast').catch(() => {});
  socialTimer = setInterval(() => {
    if (nextMode === 'slow' && mainWindow && !mainWindow.isDestroyed() && mainWindow.isMinimized()) return;
    pollSocialState(false).catch(() => {});
  }, periodMs);
  if (hasRunning && !chatOutboxTimer) {
    chatOutboxTimer = setInterval(() => {
      drainNativeChatOutbox().catch(() => {});
      drainNativeClientActions().catch(() => {});
    }, 350);
  }
}

let lastMcClientRect: Electron.Rectangle | null = null;
let mcForegroundActive = false;
let hudFocusTimer: NodeJS.Timeout | null = null;
let hudReliftTimer: NodeJS.Timeout | null = null;

function boundsChangedEnough(a: Electron.Rectangle, b: Electron.Rectangle): boolean {
  return Math.abs(a.x - b.x) >= 2 || Math.abs(a.y - b.y) >= 2 || Math.abs(a.width - b.width) >= 2 || Math.abs(a.height - b.height) >= 2;
}

function getHudAnchorRect(): Electron.Rectangle {
  if (lastMcClientRect && lastMcClientRect.width >= 360 && lastMcClientRect.height >= 200) {
    return lastMcClientRect;
  }
  const wa = screen.getPrimaryDisplay().workArea;
  return { x: wa.x, y: wa.y + 30, width: wa.width, height: Math.max(200, wa.height - 30) };
}

function computeLyricsHudBounds(pos: string): Electron.Rectangle {
  const anchor = getHudAnchorRect();
  const wide = anchor.width >= 1260;
  const w = wide ? Math.min(640, anchor.width - 660) : Math.max(260, Math.min(720, anchor.width - 48));
  const h = 84;
  const bx = Math.round(anchor.x + (anchor.width - w) / 2);
  if (pos === 'mid') return { x: bx, y: Math.round(anchor.y + 148), width: w, height: h };
  if (pos === 'bottom') return { x: bx, y: Math.round(anchor.y + anchor.height - h - 86), width: w, height: h };
  // Never overlap the top-right 308x72 MusicHud even on compact windowed screens
  const topY = wide ? anchor.y + 56 : anchor.y + 92;
  return { x: bx, y: Math.round(topY), width: w, height: h };
}

function computeMusicHudBounds(corner: string): Electron.Rectangle {
  const anchor = getHudAnchorRect();
  const w = Math.min(308, Math.max(240, anchor.width - 24));
  const h = 72;
  const pad = 12;
  if (corner === 'top-left') return { x: Math.round(anchor.x + pad), y: Math.round(anchor.y + pad), width: w, height: h };
  if (corner === 'bottom-left') return { x: Math.round(anchor.x + pad), y: Math.round(anchor.y + anchor.height - h - pad), width: w, height: h };
  if (corner === 'bottom-right') return { x: Math.round(anchor.x + anchor.width - w - pad), y: Math.round(anchor.y + anchor.height - h - pad), width: w, height: h };
  return { x: Math.round(anchor.x + anchor.width - w - pad), y: Math.round(anchor.y + pad), width: w, height: h };
}

function syncHudFocusWatcher(): void {
  const running = getRunningInstances();
  const anyHudOn = Boolean(config?.settings?.musicHudEnabled) || config?.settings?.musicLyricsEnabled !== false;
  if (running.length === 0 || !anyHudOn || isNativeBridgeHandlingOverlays()) {
    if (hudFocusTimer) {
      clearInterval(hudFocusTimer);
      hudFocusTimer = null;
    }
    if (hudReliftTimer) {
      clearTimeout(hudReliftTimer);
      hudReliftTimer = null;
    }
    mcForegroundActive = false;
    lastMcClientRect = null;
    return;
  }
  if (hudFocusTimer) return;
  let zeroFgStreak = 0;
  const pollFg = async () => {
    const live = getRunningInstances();
    if (live.length === 0) {
      syncHudFocusWatcher();
      syncMusicHudWindow();
      syncLyricsHudWindow();
      return;
    }
    const info = await getForegroundWindowInfo();
    if (!info) return;
    if (info.fgPid === 0) {
      zeroFgStreak++;
      if (zeroFgStreak < 2) return;
    } else {
      zeroFgStreak = 0;
    }
    const mcPids = new Set(live.map((r) => Number(r.pid || 0)).filter((p) => p > 0));
    const isMc = mcPids.has(info.fgPid);
    const overlayVisible = Boolean(overlayWindow && !overlayWindow.isDestroyed() && overlayWindow.isVisible());
    let rectMoved = false;
    if (isMc && info.fgRect) {
      try {
        const dip = screen.screenToDipRect(null, info.fgRect);
        if (dip.width >= 360 && dip.height >= 200) {
          rectMoved = !lastMcClientRect || boundsChangedEnough(lastMcClientRect, dip);
          lastMcClientRect = dip;
        }
      } catch {
        rectMoved = !lastMcClientRect || boundsChangedEnough(lastMcClientRect, info.fgRect);
        lastMcClientRect = info.fgRect;
      }
    }
    const nextActive = isMc || (overlayVisible && info.fgPid === process.pid);
    if (nextActive !== mcForegroundActive || rectMoved) {
      mcForegroundActive = nextActive;
      syncMusicHudWindow();
      syncLyricsHudWindow();
      // Re-assert z-order briefly after F11 fullscreen/window resize in case GLFW reclaims top-most.
      if (isMc && rectMoved) {
        if (hudReliftTimer) clearTimeout(hudReliftTimer);
        hudReliftTimer = setTimeout(() => {
          hudReliftTimer = null;
          if (!mcForegroundActive) return;
          if (lyricsHudWindow && !lyricsHudWindow.isDestroyed() && lyricsHudWindow.isVisible()) {
            lyricsHudWindow.setAlwaysOnTop(true, 'screen-saver', 1);
            lyricsHudWindow.moveTop();
          }
          if (musicHudWindow && !musicHudWindow.isDestroyed() && musicHudWindow.isVisible()) {
            musicHudWindow.setAlwaysOnTop(true, 'screen-saver', 1);
            musicHudWindow.moveTop();
          }
        }, 450);
      }
    }
  };
  pollFg().catch(() => {});
  hudFocusTimer = setInterval(() => {
    pollFg().catch(() => {});
  }, 350);
}

function syncLyricsHudWindow(): void {
  if (process.env.MOONWEEL_CAPTURE_PATH) return;
  const enabled = config?.settings?.musicLyricsEnabled !== false;
  const hasRunning = getRunningInstances().length > 0;
  if (!enabled || !hasRunning || isNativeBridgeHandlingOverlays()) {
    if (lyricsHudWindow && !lyricsHudWindow.isDestroyed()) {
      try { lyricsHudWindow.destroy(); } catch {}
    }
    lyricsHudWindow = null;
    return;
  }
  const visibleNow = mcForegroundActive;
  const pos = String(config?.settings?.musicLyricsPosition || 'top');
  const bounds = computeLyricsHudBounds(pos);
  if (lyricsHudWindow && !lyricsHudWindow.isDestroyed()) {
    if (!visibleNow) {
      if (lyricsHudWindow.isVisible()) lyricsHudWindow.hide();
      return;
    }
    if (boundsChangedEnough(lyricsHudWindow.getBounds(), bounds)) {
      lyricsHudWindow.setBounds(bounds);
    }
    lyricsHudWindow.setVisibleOnAllWorkspaces(true, { visibleOnFullScreen: true });
    lyricsHudWindow.setAlwaysOnTop(true, 'screen-saver', 1);
    lyricsHudWindow.setIgnoreMouseEvents(true);
    if (!lyricsHudWindow.isVisible()) lyricsHudWindow.showInactive();
    lyricsHudWindow.moveTop();
    return;
  }
  if (!visibleNow) return;
  lyricsHudWindow = new BrowserWindow({
    ...bounds,
    frame: false,
    thickFrame: false,
    transparent: true,
    backgroundColor: '#00000000',
    hasShadow: false,
    roundedCorners: false,
    resizable: false,
    minimizable: false,
    maximizable: false,
    fullscreenable: false,
    focusable: false,
    alwaysOnTop: true,
    skipTaskbar: true,
    show: false,
    webPreferences: {
      preload: path.join(__dirname, 'preload.js'),
      contextIsolation: true,
      nodeIntegration: false,
      sandbox: false,
      backgroundThrottling: !process.env.MOONWEEL_CAPTURE_PATH
    }
  });
  lyricsHudWindow.setIgnoreMouseEvents(true);
  lyricsHudWindow.on('closed', () => {
    lyricsHudWindow = null;
  });
  lyricsHudWindow.once('ready-to-show', () => {
    if (!lyricsHudWindow || lyricsHudWindow.isDestroyed() || !mcForegroundActive) return;
    lyricsHudWindow.setVisibleOnAllWorkspaces(true, { visibleOnFullScreen: true });
    lyricsHudWindow.setAlwaysOnTop(true, 'screen-saver', 1);
    lyricsHudWindow.setIgnoreMouseEvents(true);
    lyricsHudWindow.showInactive();
    lyricsHudWindow.moveTop();
  });
  const devUrl = process.env.VITE_DEV_SERVER_URL;
  if (devUrl) {
    lyricsHudWindow.loadURL(`${devUrl}?lyricshud=1`);
  } else {
    lyricsHudWindow.loadFile(path.join(__dirname, '..', 'dist', 'index.html'), { query: { lyricshud: '1' } });
  }
}

function syncMusicHudWindow(): void {
  if (process.env.MOONWEEL_CAPTURE_PATH) return;
  const enabled = Boolean(config?.settings?.musicHudEnabled);
  const overlayVisible = Boolean(overlayWindow && !overlayWindow.isDestroyed() && overlayWindow.isVisible());
  const hasRunning = getRunningInstances().length > 0;
  if (!enabled || (!hasRunning && !overlayVisible) || isNativeBridgeHandlingOverlays()) {
    if (musicHudWindow && !musicHudWindow.isDestroyed()) {
      try { musicHudWindow.destroy(); } catch {}
    }
    musicHudWindow = null;
    if (!overlayVisible && !(lyricsHudWindow && !lyricsHudWindow.isDestroyed()) && !hasRunning) {
      shutdownMediaController();
    }
    return;
  }
  const visibleNow = mcForegroundActive || overlayVisible;
  const corner = String(config?.settings?.musicHudCorner || 'top-right');
  const interactive = config?.settings?.musicHudInteractive !== false;
  const bounds = computeMusicHudBounds(corner);
  if (musicHudWindow && !musicHudWindow.isDestroyed()) {
    if (!visibleNow) {
      if (musicHudWindow.isVisible()) musicHudWindow.hide();
      return;
    }
    if (boundsChangedEnough(musicHudWindow.getBounds(), bounds)) {
      musicHudWindow.setBounds(bounds);
    }
    musicHudWindow.setVisibleOnAllWorkspaces(true, { visibleOnFullScreen: true });
    musicHudWindow.setAlwaysOnTop(true, 'screen-saver', 1);
    musicHudWindow.setIgnoreMouseEvents(!interactive);
    try { musicHudWindow.webContents.send('launcher:state', { config: sanitizeConfigForRenderer(config) }); } catch {}
    if (!musicHudWindow.isVisible()) musicHudWindow.showInactive();
    musicHudWindow.moveTop();
    return;
  }
  if (!visibleNow) return;
  musicHudWindow = new BrowserWindow({
    ...bounds,
    frame: false,
    thickFrame: false,
    transparent: true,
    backgroundColor: '#00000000',
    hasShadow: false,
    roundedCorners: false,
    resizable: false,
    minimizable: false,
    maximizable: false,
    fullscreenable: false,
    focusable: false,
    alwaysOnTop: true,
    skipTaskbar: true,
    show: false,
    webPreferences: {
      preload: path.join(__dirname, 'preload.js'),
      contextIsolation: true,
      nodeIntegration: false,
      sandbox: false,
      backgroundThrottling: !process.env.MOONWEEL_CAPTURE_PATH
    }
  });
  musicHudWindow.setIgnoreMouseEvents(!interactive);
  musicHudWindow.on('closed', () => {
    musicHudWindow = null;
  });
  musicHudWindow.once('ready-to-show', () => {
    const ov = Boolean(overlayWindow && !overlayWindow.isDestroyed() && overlayWindow.isVisible());
    if (!musicHudWindow || musicHudWindow.isDestroyed() || (!mcForegroundActive && !ov)) return;
    musicHudWindow.setVisibleOnAllWorkspaces(true, { visibleOnFullScreen: true });
    musicHudWindow.setAlwaysOnTop(true, 'screen-saver', 1);
    musicHudWindow.setIgnoreMouseEvents(!interactive);
    musicHudWindow.showInactive();
    musicHudWindow.moveTop();
  });
  const devUrl = process.env.VITE_DEV_SERVER_URL;
  if (devUrl) {
    musicHudWindow.loadURL(`${devUrl}?musichud=1`);
  } else {
    musicHudWindow.loadFile(path.join(__dirname, '..', 'dist', 'index.html'), { query: { musichud: '1' } });
  }
}

function registerOverlayHotkey(): void {
  try { globalShortcut.unregisterAll(); } catch {}
  overlayHotkeyRegistered = false;
  // v3.0.2: Native in-game client handles its own customizable menu keybind directly inside Minecraft's
  // OpenGL pipeline (true F11 Exclusive Fullscreen), and the launcher uses the integrated v3.0 Client Panel page.
  // Never hijack F9 globally with the legacy detached Electron popup.
}

let lastGamePrioState: boolean | null = null;
function syncElectronGamePriority(gameRunning: boolean): void {
  if (lastGamePrioState === gameRunning) return;
  lastGamePrioState = gameRunning;
  const target = gameRunning ? os.constants.priority.PRIORITY_BELOW_NORMAL : os.constants.priority.PRIORITY_NORMAL;
  try { os.setPriority(process.pid, target); } catch {}
  try {
    for (const metric of app.getAppMetrics()) {
      if (metric.type === 'GPU' || metric.type === 'Tab' || metric.type === 'Utility') {
        try { os.setPriority(metric.pid, target); } catch {}
      }
    }
  } catch {}
}

let pendingSkinTimer: NodeJS.Timeout | null = null;
let pendingSkinAttempts = 0;

function stopPendingSkinSync(): void {
  if (pendingSkinTimer) {
    clearTimeout(pendingSkinTimer);
    pendingSkinTimer = null;
  }
  pendingSkinAttempts = 0;
}

function schedulePendingSkinSync(delayMs = 3000): void {
  if (!config?.pendingSkinId || config.activeAccountType === 'microsoft') {
    stopPendingSkinSync();
    return;
  }
  const nick = (config.activeUsername || '').trim().toLowerCase();
  const run = getRunningInstances().find((r) => r.username.toLowerCase() === nick && r.sessionId);
  if (!run?.sessionId) {
    stopPendingSkinSync();
    return;
  }
  if (pendingSkinTimer || pendingSkinAttempts >= 24) return;
  pendingSkinTimer = setTimeout(async () => {
    pendingSkinTimer = null;
    const targetId = config?.pendingSkinId || '';
    if (!targetId) {
      pendingSkinAttempts = 0;
      return;
    }
    const curNick = (config.activeUsername || '').trim().toLowerCase();
    const curRun = getRunningInstances().find((r) => r.username.toLowerCase() === curNick && r.sessionId);
    if (!curRun?.sessionId) {
      pendingSkinAttempts = 0;
      return;
    }
    pendingSkinAttempts++;
    try {
      const res = await applySkinLive(config, targetId, curRun.sessionId, machineHwid);
      if (res.ok) {
        config.pendingSkinId = '';
        saveConfig(config);
        pendingSkinAttempts = 0;
        sendToRenderer('launcher:toast', { kind: 'success', text: res.message || 'Seçili skinin Moonweel SMP’de uygulandı!' });
        emitState();
        return;
      }
      if (res.code === 'NOT_IN_SMP' || res.code === 'NO_SESSION') {
        schedulePendingSkinSync(8000);
        return;
      }
      // Hard failure (e.g. IP mismatch or missing file) — stop retrying
      pendingSkinAttempts = 0;
    } catch {
      schedulePendingSkinSync(10000);
    }
  }, delayMs);
}

async function tryApplyOrQueueSkin(skinId: string): Promise<{ ok: boolean; target?: 'microsoft' | 'server'; queued?: boolean; message?: string; error?: string }> {
  const nick = (config.activeUsername || '').trim().toLowerCase();
  const run = getRunningInstances().find((r) => r.username.toLowerCase() === nick && r.sessionId);
  const res = await applySkinLive(config, skinId, run?.sessionId || null, machineHwid);
  if (res.ok) {
    config.pendingSkinId = '';
    saveConfig(config);
    stopPendingSkinSync();
    return { ...res, queued: false };
  }
  if (config.activeAccountType !== 'microsoft' && (res.code === 'NO_SESSION' || res.code === 'NOT_IN_SMP')) {
    config.pendingSkinId = skinId;
    saveConfig(config);
    pendingSkinAttempts = 0;
    if (run?.sessionId) {
      schedulePendingSkinSync(7000);
    }
    return {
      ok: true,
      queued: true,
      message:
        res.code === 'NOT_IN_SMP'
          ? 'Skin kaydedildi! /smp’ye geçtiğinde otomatik uygulanacak.'
          : 'Skin kaydedildi ve sıraya alındı — Moonweel SMP’ye girdiğinde otomatik uygulanacak.'
    };
  }
  return { ...res, queued: false };
}

let autoRewardTimer: NodeJS.Timeout | null = null;
let autoRewardAttempts = 0;
const autoRewardDoneSessions = new Set<string>();

function stopAutoRewardClaim(): void {
  if (autoRewardTimer) {
    clearTimeout(autoRewardTimer);
    autoRewardTimer = null;
  }
  autoRewardAttempts = 0;
}

function scheduleAutoRewardClaim(delayMs = 34000): void {
  const run = getRunningInstances().find((r) => Boolean(r.sessionId) && /^[A-Za-z0-9_]{3,16}$/.test(r.username));
  if (!run?.sessionId) {
    stopAutoRewardClaim();
    return;
  }
  const key = `${run.username.toLowerCase()}:${run.sessionId}`;
  if (autoRewardDoneSessions.has(key) || autoRewardTimer || autoRewardAttempts >= 20) return;

  const elapsedMs = Date.now() - (run.startedAt || Date.now());
  const waitMs = autoRewardAttempts === 0 ? Math.max(4000, 34000 - elapsedMs) : delayMs;

  autoRewardTimer = setTimeout(async () => {
    autoRewardTimer = null;
    const live = getRunningInstances().find((r) => r.sessionId === run.sessionId);
    if (!live?.sessionId) {
      autoRewardAttempts = 0;
      return;
    }
    autoRewardAttempts++;
    try {
      const stRes = await fetchRewardStatus(live.username, machineHwid, machineBoardId);
      const st = String(stRes?.status || '').toUpperCase();
      if (st === 'CLAIMED_USER' || st === 'CLAIMED_HWID' || st === 'CLAIMED_IP' || st === 'CLAIMED_ALT' || st === 'CLAIMED_SUBNET' || st === 'INVALID_USER') {
        autoRewardDoneSessions.add(key);
        autoRewardAttempts = 0;
        return;
      }
      const claimRes = await claimLauncherReward(live.sessionId, live.username, machineHwid, machineBoardId);
      if (claimRes?.ok) {
        autoRewardDoneSessions.add(key);
        autoRewardAttempts = 0;
        sendToRenderer('launcher:toast', {
          kind: 'success',
          text: claimRes.message || `1× Amethyst Key otomatik olarak ${live.username} hesabına tanımlandı!`
        });
        emitState();
        return;
      }
      const code = String(claimRes?.code || '').toUpperCase();
      if (code === 'NOT_ON_SMP' || code === 'TOO_EARLY' || code === 'RATE_LIMIT') {
        scheduleAutoRewardClaim(16000);
        return;
      }
      // Terminal anti-alt rejection or already claimed — never spam retries
      autoRewardDoneSessions.add(key);
      autoRewardAttempts = 0;
    } catch {
      scheduleAutoRewardClaim(20000);
    }
  }, waitMs);
}

let lastHudRunState: boolean | null = null;
function emitState() {
  const running = getRunningInstances();
  const isRunning = running.length > 0;
  syncElectronGamePriority(isRunning);
  if (lastHudRunState !== isRunning) {
    lastHudRunState = isRunning;
    if (isRunning && isNativeClientMenuRunning()) {
      // Hibernate Electron overlay windows while native client runs in true F11 Fullscreen (~0% GPU/CPU)
      if (overlayWindow && !overlayWindow.isDestroyed()) {
        try { overlayWindow.destroy(); } catch {}
        overlayWindow = null;
      }
    }
    registerOverlayHotkey();
    syncNativeMediaPump();
    if (isRunning) syncNativeSkyBridgeAll(true);
    syncHudFocusWatcher();
    syncMusicHudWindow();
    syncLyricsHudWindow();
    syncSocialBridgePump();
  }
  if (isRunning) {
    writeSocialBridgeFiles(false);
  }
  if (isRunning && config?.pendingSkinId && running.some((r) => Boolean(r.sessionId))) {
    schedulePendingSkinSync(3000);
  } else if (!isRunning) {
    stopPendingSkinSync();
  }
  if (isRunning && running.some((r) => Boolean(r.sessionId))) {
    scheduleAutoRewardClaim(34000);
  } else if (!isRunning) {
    stopAutoRewardClaim();
  }
  sendToRenderer('launcher:state', {
    config: sanitizeConfigForRenderer(config),
    running,
    launching: getLaunchingProfileIds(),
    isMaximized: mainWindow?.isMaximized() ?? false
  });
  syncDiscordRpc();
}

function emitProgress(p: LaunchProgress) {
  sendToRenderer('launcher:progress', p);
}

function emitLog(entry: LogEntry) {
  if (
    getRunningInstances().length > 0 &&
    (!mainWindow || mainWindow.isDestroyed() || !mainWindow.isVisible() || mainWindow.isMinimized() || !mainWindow.isFocused())
  ) {
    return;
  }
  sendToRenderer('launcher:log', entry);
}

function resolveInside(baseDir: string, rel: string): string {
  const full = path.resolve(baseDir, rel || '.');
  const normBase = path.resolve(baseDir);
  if (full !== normBase && !full.startsWith(normBase + path.sep)) {
    throw new Error('Geçersiz dosya yolu.');
  }
  return full;
}

function safeFileName(name: string): string {
  const base = path.basename(name);
  if (!base || base === '.' || base === '..') throw new Error('Geçersiz dosya adı.');
  return base;
}

function resolveWindowIcon(): Electron.NativeImage | undefined {
  const candidates = [
    path.join(process.resourcesPath || '', 'icon.ico'),
    path.join(process.resourcesPath || '', 'icon.png'),
    path.join(__dirname, '..', 'build', 'icon.ico'),
    path.join(__dirname, '..', 'build', 'icon.png'),
    path.join(app.getAppPath(), 'build', 'icon.ico'),
    path.join(app.getAppPath(), 'build', 'icon.png')
  ];
  for (const c of candidates) {
    if (c && fs.existsSync(c)) {
      const img = nativeImage.createFromPath(c);
      if (!img.isEmpty()) return img;
    }
  }
  return undefined;
}

function createWindow() {
  Menu.setApplicationMenu(null);
  const capturePath = process.env.MOONWEEL_CAPTURE_PATH || '';
  const winIcon = resolveWindowIcon();
  mainWindow = new BrowserWindow({
    width: 1280,
    height: 780,
    minWidth: 1024,
    minHeight: 660,
    frame: false,
    titleBarStyle: 'hidden',
    backgroundColor: '#080b13',
    icon: winIcon,
    show: !capturePath,
    webPreferences: {
      preload: path.join(__dirname, 'preload.js'),
      contextIsolation: true,
      nodeIntegration: false,
      sandbox: false,
      backgroundThrottling: !process.env.MOONWEEL_CAPTURE_PATH
    }
  });
  if (winIcon) {
    mainWindow.setIcon(winIcon);
  }

  mainWindow.webContents.setWindowOpenHandler(({ url }) => {
    if (url.startsWith('https://') || url.startsWith('http://')) {
      shell.openExternal(url).catch(() => {});
    }
    return { action: 'deny' };
  });

  mainWindow.on('maximize', () => emitState());
  mainWindow.on('unmaximize', () => emitState());
  mainWindow.on('closed', () => {
    mainWindow = null;
    if (overlayWindow && !overlayWindow.isDestroyed()) {
      try { overlayWindow.destroy(); } catch {}
      overlayWindow = null;
    }
    if (musicHudWindow && !musicHudWindow.isDestroyed()) {
      try { musicHudWindow.destroy(); } catch {}
      musicHudWindow = null;
    }
    if (lyricsHudWindow && !lyricsHudWindow.isDestroyed()) {
      try { lyricsHudWindow.destroy(); } catch {}
      lyricsHudWindow = null;
    }
    if (hudFocusTimer) {
      clearInterval(hudFocusTimer);
      hudFocusTimer = null;
    }
    if (hudReliftTimer) {
      clearTimeout(hudReliftTimer);
      hudReliftTimer = null;
    }
    stopSocialBridgePump();
    shutdownMediaController();
  });
  mainWindow.on('ready-to-show', () => {
    if (!capturePath) mainWindow?.show();
  });

  const devUrl = process.env.VITE_DEV_SERVER_URL;
  if (devUrl) {
    mainWindow.loadURL(devUrl);
  } else {
    mainWindow.loadFile(path.join(__dirname, '..', 'dist', 'index.html'));
  }

  if (capturePath) {
    mainWindow.webContents.on('did-finish-load', async () => {
      try {
        await mainWindow!.webContents.insertCSS('*, *::before, *::after { animation: none !important; transition: none !important; }');
      } catch {}
      await new Promise((r) => setTimeout(r, 2400));
      try {
        await mainWindow!.webContents.executeJavaScript(`
          Promise.race([
            Promise.all(Array.from(document.images).map(img => img.complete && img.naturalWidth > 0 ? Promise.resolve() : new Promise(res => { img.onload = res; img.onerror = res; }))),
            new Promise(res => setTimeout(res, 7000))
          ])
        `);
      } catch {}
      await new Promise((r) => setTimeout(r, 500));
      try {
        const img = await mainWindow!.webContents.capturePage();
        fs.mkdirSync(path.dirname(capturePath), { recursive: true });
        fs.writeFileSync(capturePath, img.toPNG());
      } finally {
        app.exit(0);
      }
    });
  }
}

function registerIpc() {
  ipcMain.handle('app:init', () => ({
    config: sanitizeConfigForRenderer(config),
    appVersion: APP_VERSION,
    osVersion: `Windows ${os.release()}`,
    jvmPresets: JVM_PRESETS,
    updateState: getUpdateState(),
    dataRoot: getDataRoot(),
    hwidShort: machineHwid.slice(0, 12).toUpperCase(),
    supportedVersions: SUPPORTED_VERSIONS,
    running: getRunningInstances(),
    launching: getLaunchingProfileIds(),
    isMaximized: mainWindow?.isMaximized() ?? false,
    demoMode: Boolean(process.env.MOONWEEL_CAPTURE_DEMO),
    capturePage: process.env.MOONWEEL_CAPTURE_PAGE || '',
    justUpdated: consumeJustUpdatedInfo(),
    updateFailed: consumeUpdateFailedInfo()
  }));

  ipcMain.handle('window:minimize', () => mainWindow?.minimize());
  ipcMain.handle('window:maximize', () => {
    if (!mainWindow) return false;
    if (mainWindow.isMaximized()) mainWindow.unmaximize();
    else mainWindow.maximize();
    return mainWindow.isMaximized();
  });
  ipcMain.handle('window:close', () => mainWindow?.close());
  ipcMain.handle('window:isMaximized', () => mainWindow?.isMaximized() ?? false);
  ipcMain.handle('window:openExternal', (_ev, url: string) => {
    if (typeof url === 'string' && (url.startsWith('https://') || url.startsWith('http://'))) {
      return shell.openExternal(url);
    }
    return false;
  });
  ipcMain.handle('window:openPath', (_ev, target: string) => {
    const root = path.resolve(getDataRoot());
    const resolved = path.resolve(target || root);
    if (resolved === root || resolved.startsWith(root + path.sep)) {
      try {
        // Folders open normally; files are only revealed in Explorer (never executed: no .exe/.jar launch via IPC)
        if (fs.statSync(resolved).isDirectory()) return shell.openPath(resolved);
        shell.showItemInFolder(resolved);
        return '';
      } catch {
        return '';
      }
    }
    return '';
  });
  ipcMain.handle('window:copyText', (_ev, text: string) => {
    clipboard.writeText(String(text || ''));
    return true;
  });

  // Account (AuthMe offline + Microsoft OAuth2 PKCE)
  ipcMain.handle('account:set', (_ev, raw: string) => {
    const nick = String(raw || '').trim();
    if (!/^[A-Za-z0-9_]{3,16}$/.test(nick)) {
      return { ok: false, error: 'Kullanıcı adı 3-16 karakter olmalı ve yalnızca harf, rakam veya _ içermelidir.' };
    }
    config.activeAccountType = 'offline';
    config.activeUsername = nick;
    const filtered = config.savedUsernames.filter((u) => u.toLowerCase() !== nick.toLowerCase());
    config.savedUsernames = [nick, ...filtered].slice(0, 8);
    saveConfigSoon(config, 150);
    emitState();
    return { ok: true, config: sanitizeConfigForRenderer(config) };
  });

  ipcMain.handle('account:remove', (_ev, nick: string) => {
    const low = String(nick || '').toLowerCase();
    config.savedUsernames = config.savedUsernames.filter((u) => u.toLowerCase() !== low);
    if (config.activeAccountType !== 'microsoft' && config.activeUsername.toLowerCase() === low) {
      config.activeUsername = config.savedUsernames[0] || '';
    }
    saveConfigSoon(config, 150);
    emitState();
    return { ok: true, config: sanitizeConfigForRenderer(config) };
  });

  ipcMain.handle('account:msStatus', async () => {
    const cid = await resolveMicrosoftClientId(config);
    return { ok: true, configured: Boolean(cid) };
  });

  ipcMain.handle('account:msLogin', async () => {
    try {
      const r = await startMicrosoftLogin(config);
      if (r.ok) {
        emitState();
        return { ...r, config: sanitizeConfigForRenderer(config) };
      }
      return r;
    } catch (err: any) {
      return { ok: false, error: String(err?.message || 'Microsoft girişi başarısız.') };
    }
  });

  ipcMain.handle('account:msCancel', () => {
    cancelMicrosoftLogin();
    return { ok: true };
  });

  ipcMain.handle('account:msSelect', (_ev, uuid: string) => {
    const acc = (config.microsoftAccounts || []).find((a) => a.uuid.toLowerCase() === String(uuid || '').toLowerCase());
    if (!acc) return { ok: false, error: 'Microsoft hesabı bulunamadı.' };
    config.activeAccountType = 'microsoft';
    config.activeMicrosoftUuid = acc.uuid;
    config.activeUsername = acc.username;
    saveConfigSoon(config, 150);
    emitState();
    return { ok: true, config: sanitizeConfigForRenderer(config) };
  });

  ipcMain.handle('account:msRemove', (_ev, uuid: string) => {
    const low = String(uuid || '').toLowerCase();
    config.microsoftAccounts = (config.microsoftAccounts || []).filter((a) => a.uuid.toLowerCase() !== low);
    if (config.activeAccountType === 'microsoft' && config.activeMicrosoftUuid.toLowerCase() === low) {
      if (config.microsoftAccounts.length > 0) {
        config.activeMicrosoftUuid = config.microsoftAccounts[0].uuid;
        config.activeUsername = config.microsoftAccounts[0].username;
      } else {
        config.activeAccountType = 'offline';
        config.activeMicrosoftUuid = '';
        config.activeUsername = config.savedUsernames[0] || '';
      }
    }
    saveConfigSoon(config, 150);
    emitState();
    return { ok: true, config: sanitizeConfigForRenderer(config) };
  });

  // Settings & System
  const VALID_THEMES = new Set(['sapphire', 'dark', 'oled', 'light', 'system']);
  const VALID_ACCENTS = new Set(['sky', 'indigo', 'amethyst', 'emerald', 'gold']);
  const VALID_PRESETS = new Set(['balanced', 'ultra', 'zgc', 'custom']);

  ipcMain.handle('settings:update', (_ev, partial: Record<string, unknown>) => {
    const s = config.settings;
    if (typeof partial.memoryMb === 'number') s.memoryMb = Math.max(1536, Math.min(32768, Math.round(partial.memoryMb)));
    if (typeof partial.javaPath === 'string') s.javaPath = partial.javaPath.trim();
    if (typeof partial.fpsPreset === 'string' && VALID_PRESETS.has(partial.fpsPreset)) {
      s.fpsPreset = partial.fpsPreset as any;
      if (partial.fpsPreset !== 'custom' && typeof partial.jvmArgs !== 'string') {
        s.jvmArgs = JVM_PRESETS[partial.fpsPreset as keyof typeof JVM_PRESETS];
      }
    }
    if (typeof partial.jvmArgs === 'string') s.jvmArgs = partial.jvmArgs;
    if (typeof partial.highPriority === 'boolean') s.highPriority = partial.highPriority;
    if (typeof partial.width === 'number') s.width = Math.max(640, Math.min(7680, Math.round(partial.width)));
    if (typeof partial.height === 'number') s.height = Math.max(480, Math.min(4320, Math.round(partial.height)));
    if (typeof partial.fullscreen === 'boolean') s.fullscreen = partial.fullscreen;
    if (typeof partial.autoConnectDefault === 'boolean') s.autoConnectDefault = partial.autoConnectDefault;
    if (typeof partial.closeOnLaunch === 'boolean') s.closeOnLaunch = partial.closeOnLaunch;
    if (typeof partial.theme === 'string' && VALID_THEMES.has(partial.theme)) s.theme = partial.theme as any;
    if (typeof partial.accent === 'string' && VALID_ACCENTS.has(partial.accent)) s.accent = partial.accent as any;
    if (typeof partial.advancedRendering === 'boolean') s.advancedRendering = partial.advancedRendering;
    if (partial.language === 'tr' || partial.language === 'en') s.language = partial.language;
    if (partial.startPage === 'instance' || partial.startPage === 'home') s.startPage = partial.startPage;
    if (typeof partial.autoUpdate === 'boolean') s.autoUpdate = partial.autoUpdate;
    if (typeof partial.allowCrossMinorPacks === 'boolean') s.allowCrossMinorPacks = partial.allowCrossMinorPacks;
    if (typeof partial.msClientId === 'string') {
      const cleaned = partial.msClientId.trim();
      if (cleaned === '' || UUID_RE.test(cleaned)) s.msClientId = cleaned;
    }
    if (typeof partial.discordRpc === 'boolean') s.discordRpc = partial.discordRpc;
    if (typeof partial.discordClientId === 'string') {
      const cleaned = partial.discordClientId.trim();
      if (cleaned === '' || DISCORD_ID_RE.test(cleaned)) s.discordClientId = cleaned;
    }
    let hotkeyChanged = false;
    let musicHudChanged = false;
    if (typeof partial.overlayHotkey === 'string' && VALID_HOTKEYS.has(partial.overlayHotkey)) {
      if (s.overlayHotkey !== partial.overlayHotkey) hotkeyChanged = true;
      s.overlayHotkey = partial.overlayHotkey;
    }
    if (typeof partial.musicHudEnabled === 'boolean' && s.musicHudEnabled !== partial.musicHudEnabled) {
      s.musicHudEnabled = partial.musicHudEnabled;
      musicHudChanged = true;
    }
    if (
      (partial.musicHudCorner === 'top-right' ||
        partial.musicHudCorner === 'top-left' ||
        partial.musicHudCorner === 'bottom-left' ||
        partial.musicHudCorner === 'bottom-right') &&
      s.musicHudCorner !== partial.musicHudCorner
    ) {
      s.musicHudCorner = partial.musicHudCorner;
      musicHudChanged = true;
    }
    if (typeof partial.musicHudInteractive === 'boolean' && s.musicHudInteractive !== partial.musicHudInteractive) {
      s.musicHudInteractive = partial.musicHudInteractive;
      musicHudChanged = true;
    }
    let spotifyFilterChanged = false;
    if (typeof partial.musicSpotifyOnly === 'boolean' && s.musicSpotifyOnly !== partial.musicSpotifyOnly) {
      s.musicSpotifyOnly = partial.musicSpotifyOnly;
      spotifyFilterChanged = true;
    }
    let lyricsHudChanged = false;
    if (typeof partial.musicLyricsEnabled === 'boolean' && s.musicLyricsEnabled !== partial.musicLyricsEnabled) {
      s.musicLyricsEnabled = partial.musicLyricsEnabled;
      lyricsHudChanged = true;
    }
    if ((partial.musicLyricsMode === '3d' || partial.musicLyricsMode === '2d') && s.musicLyricsMode !== partial.musicLyricsMode) {
      s.musicLyricsMode = partial.musicLyricsMode;
      lyricsHudChanged = true;
    }
    if (
      (partial.musicLyricsPosition === 'side' ||
        partial.musicLyricsPosition === 'front' ||
        partial.musicLyricsPosition === 'sky' ||
        partial.musicLyricsPosition === 'top' ||
        partial.musicLyricsPosition === 'mid' ||
        partial.musicLyricsPosition === 'bottom') &&
      s.musicLyricsPosition !== partial.musicLyricsPosition
    ) {
      s.musicLyricsPosition = partial.musicLyricsPosition;
      lyricsHudChanged = true;
    }
    if (typeof partial.musicLyricsOffsetMs === 'number' && Number.isFinite(partial.musicLyricsOffsetMs)) {
      const clamped = Math.max(-3000, Math.min(3000, Math.round(partial.musicLyricsOffsetMs / 50) * 50));
      if (s.musicLyricsOffsetMs !== clamped) {
        s.musicLyricsOffsetMs = clamped;
        lyricsHudChanged = true;
        pushNativeMediaSnapshot(lastNativeSnap, true);
      }
    }
    let socialChanged = false;
    if (typeof partial.socialTabBadge === 'boolean' && s.socialTabBadge !== partial.socialTabBadge) {
      s.socialTabBadge = partial.socialTabBadge;
      socialChanged = true;
    }
    if (typeof partial.socialSelfNametag === 'boolean' && s.socialSelfNametag !== partial.socialSelfNametag) {
      s.socialSelfNametag = partial.socialSelfNametag;
      socialChanged = true;
    }
    if (typeof partial.socialChatEcho === 'boolean' && s.socialChatEcho !== partial.socialChatEcho) {
      s.socialChatEcho = partial.socialChatEcho;
      socialChanged = true;
    }
    if (typeof partial.winterTheme === 'boolean') {
      s.winterTheme = partial.winterTheme;
    }
    if (typeof partial.winterSnowInGame === 'boolean' && s.winterSnowInGame !== partial.winterSnowInGame) {
      s.winterSnowInGame = partial.winterSnowInGame;
      socialChanged = true;
    }
    saveConfigSoon(config, 150);
    if (hotkeyChanged) registerOverlayHotkey();
    if (socialChanged) {
      writeSocialBridgeFiles(true);
      broadcastSocialUpdate(0, true);
    }
    if (musicHudChanged || lyricsHudChanged) {
      syncNativeMediaPump();
      syncHudFocusWatcher();
    }
    if (musicHudChanged) syncMusicHudWindow();
    if (lyricsHudChanged) syncLyricsHudWindow();
    if (spotifyFilterChanged) {
      getMediaState(Boolean(s.musicSpotifyOnly)).then((snap) => broadcastMediaUpdate(snap)).catch(() => {});
    }
    emitState();
    return { ok: true, config: sanitizeConfigForRenderer(config) };
  });

  ipcMain.handle('settings:optimizeRam', () => {
    const totalGb = os.totalmem() / (1024 ** 3);
    const recommendedMb = totalGb >= 28 ? 8192 : totalGb >= 14 ? 6144 : totalGb >= 10 ? 4608 : totalGb >= 7 ? 3584 : 2560;
    config.settings.memoryMb = recommendedMb;
    config.settings.fpsPreset = totalGb >= 14 ? 'ultra' : 'balanced';
    config.settings.jvmArgs = JVM_PRESETS[config.settings.fpsPreset];
    config.settings.highPriority = true;
    saveConfig(config);
    emitState();
    return { ok: true, memoryMb: recommendedMb, fpsPreset: config.settings.fpsPreset, config: sanitizeConfigForRenderer(config) };
  });

  // Auto-updater
  ipcMain.handle('updater:getState', () => getUpdateState());
  ipcMain.handle('updater:check', (_ev, autoDownload = false) =>
    checkForUpdates({ autoDownload: Boolean(autoDownload), silent: false })
  );
  ipcMain.handle('updater:download', () => downloadUpdate());
  ipcMain.handle('updater:openFolder', () => {
    const dir = path.join(getDataRoot(), 'updates');
    fs.mkdirSync(dir, { recursive: true });
    return shell.openPath(dir);
  });
  ipcMain.handle('updater:install', () =>
    installDownloadedUpdate({
      relaunch: true,
      onBeforeExit: () => {
        try { globalShortcut.unregisterAll(); } catch {}
        discordRpc.shutdown();
        if (overlayWindow && !overlayWindow.isDestroyed()) {
          try { overlayWindow.destroy(); } catch {}
          overlayWindow = null;
        }
        if (musicHudWindow && !musicHudWindow.isDestroyed()) {
          try { musicHudWindow.destroy(); } catch {}
          musicHudWindow = null;
        }
        stopSocialBridgePump();
        shutdownMediaController();
        flushPendingConfig();
      }
    })
  );

  ipcMain.handle('settings:systemInfo', async () => {
    const totalRamMb = Math.round(os.totalmem() / (1024 * 1024));
    const freeRamMb = Math.round(os.freemem() / (1024 * 1024));
    const [java, customJava] = await Promise.all([
      detectBestJavaAsync(21, config.settings.javaPath),
      config.settings.javaPath ? probeJavaAsync(config.settings.javaPath) : Promise.resolve(null)
    ]);
    return {
      totalRamMb,
      freeRamMb,
      cpuModel: os.cpus()[0]?.model?.trim() || 'Bilinmiyor',
      cpuCores: os.cpus().length || 1,
      arch: process.arch,
      dataRoot: getDataRoot(),
      hwidShort: machineHwid.slice(0, 12).toUpperCase(),
      java,
      customJava
    };
  });

  ipcMain.handle('settings:detectJava', async () => {
    const java = await detectBestJavaAsync(21, undefined, true);
    if (java) {
      config.settings.javaPath = java.path;
      saveConfig(config);
      emitState();
    }
    return { ok: Boolean(java), java };
  });

  ipcMain.handle('settings:browseJava', async () => {
    const res = await dialog.showOpenDialog(mainWindow!, {
      title: 'javaw.exe veya java.exe seçin',
      filters: [{ name: 'Java Çalıştırılabilir', extensions: ['exe'] }],
      properties: ['openFile']
    });
    if (res.canceled || !res.filePaths[0]) return { ok: false };
    const info = await probeJavaAsync(res.filePaths[0]);
    if (!info) return { ok: false, error: 'Seçilen dosya geçerli bir Java çalıştırılabilir dosyası değil.' };
    config.settings.javaPath = info.path;
    saveConfig(config);
    emitState();
    return { ok: true, java: info };
  });

  ipcMain.handle('settings:installJava', async () => {
    try {
      const info = await installTemurinJava21((stage, percent) => {
        emitProgress({ profileId: '__java__', stage, percent, detail: 'Eclipse Temurin 21 JRE', active: percent < 100 });
      });
      emitProgress({ profileId: '__java__', stage: 'Java 21 hazır', percent: 100, active: false });
      config.settings.javaPath = info.path;
      saveConfig(config);
      emitState();
      return { ok: true, java: info };
    } catch (err: any) {
      emitProgress({ profileId: '__java__', stage: '', percent: 0, active: false });
      return { ok: false, error: String(err?.message || err) };
    }
  });

  // Profiles
  ipcMain.handle('profile:create', (_ev, payload: any) => {
    const name = String(payload?.name || '').trim().slice(0, 32);
    if (name.length < 2) return { ok: false, error: 'Profil adı en az 2 karakter olmalıdır.' };
    const rawVer = String(payload?.mcVersion || '1.21.11').trim();
    const mcVersion = MC_VER_RE.test(rawVer) ? rawVer : '1.21.11';
    const rawLoader = String(payload?.loader || 'fabric') as LoaderType;
    const loader: LoaderType = ALLOWED_LOADERS.has(rawLoader) ? rawLoader : 'fabric';
    const rawLoaderVer = String(payload?.loaderVersion || '').trim();
    const loaderVersion = rawLoaderVer && MC_VER_RE.test(rawLoaderVer) ? rawLoaderVer : '';
    const iconColor = /^#[0-9a-fA-F]{6}$/.test(payload?.iconColor || '') ? payload.iconColor : '#38bdf8';
    const slug = name.toLowerCase().replace(/[^a-z0-9]+/g, '-').replace(/^-|-$/g, '') || 'profil';
    const id = `${slug}-${crypto.randomBytes(2).toString('hex')}`;
    const profile = {
      id,
      name,
      mcVersion,
      loader,
      loaderVersion,
      iconColor,
      isOfficial: false,
      playtimeSeconds: 0,
      lastPlayed: null,
      createdAt: Date.now(),
      autoConnect: payload?.autoConnect !== false
    };
    config.profiles.push(profile);
    config.activeProfileId = id;
    ensureInstanceStructure(id);
    saveConfig(config);
    emitState();
    return { ok: true, profile, config: sanitizeConfigForRenderer(config) };
  });

  ipcMain.handle('profile:delete', (_ev, profileId: string) => {
    const p = config.profiles.find((x) => x.id === profileId);
    if (!p) return { ok: false, error: 'Profil bulunamadı.' };
    if (p.isOfficial) return { ok: false, error: 'Resmi Moonweel SMP profili silinemez.' };
    if (getRunningInstances().some((r) => r.profileId === profileId)) {
      return { ok: false, error: 'Çalışan bir profili silmeden önce oyunu durdurun.' };
    }
    config.profiles = config.profiles.filter((x) => x.id !== profileId);
    if (config.activeProfileId === profileId) {
      config.activeProfileId = config.profiles[0].id;
    }
    saveConfig(config);
    try {
      fs.rmSync(getInstanceDir(profileId), { recursive: true, force: true });
    } catch {}
    emitState();
    return { ok: true, config: sanitizeConfigForRenderer(config) };
  });

  ipcMain.handle('profile:update', (_ev, profileId: string, partial: Record<string, unknown>) => {
    const p = config.profiles.find((x) => x.id === profileId);
    if (!p) return { ok: false, error: 'Profil bulunamadı.' };
    if (typeof partial.name === 'string' && !p.isOfficial) {
      const n = partial.name.trim().slice(0, 32);
      if (n.length >= 2) p.name = n;
    }
    let resetLoaderVer = false;
    if (typeof partial.mcVersion === 'string') {
      const v = partial.mcVersion.trim();
      if (MC_VER_RE.test(v) && v !== p.mcVersion) {
        p.mcVersion = v;
        resetLoaderVer = true;
      }
    }
    if (typeof partial.loader === 'string' && ALLOWED_LOADERS.has(partial.loader as LoaderType)) {
      if (partial.loader !== p.loader) {
        p.loader = partial.loader as LoaderType;
        resetLoaderVer = true;
      }
    }
    if (typeof partial.loaderVersion === 'string') {
      const lv = partial.loaderVersion.trim();
      p.loaderVersion = lv && MC_VER_RE.test(lv) ? lv : '';
    } else if (resetLoaderVer) {
      p.loaderVersion = '';
    }
    if (typeof partial.autoConnect === 'boolean') p.autoConnect = partial.autoConnect;
    if (typeof partial.iconColor === 'string' && /^#[0-9a-fA-F]{6}$/.test(partial.iconColor)) {
      p.iconColor = partial.iconColor;
    }
    saveConfigSoon(config, 150);
    emitState();
    return { ok: true, config: sanitizeConfigForRenderer(config) };
  });

  ipcMain.handle('profile:select', (_ev, profileId: string) => {
    if (config.profiles.some((p) => p.id === profileId)) {
      config.activeProfileId = profileId;
      saveConfig(config);
      emitState();
    }
    return { ok: true, activeProfileId: config.activeProfileId };
  });

  ipcMain.handle('profile:openFolder', (_ev, profileId: string, sub?: string) => {
    try {
      const base = ensureInstanceStructure(profileId);
      const target = sub ? resolveInside(base, sub) : base;
      if (fs.existsSync(target) && !fs.statSync(target).isDirectory()) {
        shell.showItemInFolder(target); // never execute a file through this IPC
        return '';
      }
      fs.mkdirSync(target, { recursive: true });
      return shell.openPath(target);
    } catch {
      return '';
    }
  });

  // Content management
  ipcMain.handle('profile:listContent', async (_ev, profileId: string) => {
    const base = ensureInstanceStructure(profileId);
    const bl = await fetchBlacklist(false);
    const items: any[] = [];
    const specs: { folder: 'mods' | 'resourcepacks' | 'shaderpacks'; type: ContentType; exts: string[] }[] = [
      { folder: 'mods', type: 'mod', exts: ['.jar', '.jar.disabled'] },
      { folder: 'resourcepacks', type: 'resourcepack', exts: ['.zip', '.zip.disabled'] },
      { folder: 'shaderpacks', type: 'shader', exts: ['.zip', '.zip.disabled'] }
    ];
    for (const sp of specs) {
      const dir = path.join(base, sp.folder);
      if (!fs.existsSync(dir)) continue;
      for (const f of fs.readdirSync(dir)) {
        const low = f.toLowerCase();
        if (!sp.exts.some((e) => low.endsWith(e))) continue;
        const full = path.join(dir, f);
        let stat: fs.Stats;
        try {
          stat = fs.statSync(full);
          if (!stat.isFile()) continue;
        } catch {
          continue;
        }
        const enabled = !low.endsWith('.disabled');
        const cleanName = enabled ? f : f.slice(0, -'.disabled'.length);
        const meta = sp.type === 'mod' ? getCachedModMeta(full, stat.size, stat.mtimeMs) : null;
        const blockedHit = sp.type === 'mod' ? checkSingleMod(cleanName, meta, bl) : null;
        items.push({
          id: `${sp.folder}/${f}`,
          folder: sp.folder,
          type: sp.type,
          filename: f,
          displayName: meta?.name || cleanName.replace(/\.(jar|zip)$/i, ''),
          modId: meta?.modId || '',
          version: meta?.version || (sp.type === 'mod' ? '-' : 'Paket'),
          author: meta?.author || (sp.type === 'resourcepack' ? 'Doku Paketi' : sp.type === 'shader' ? 'Gölgelendirici' : 'Yerel Mod'),
          iconDataUrl: meta?.iconDataUrl || null,
          size: stat.size,
          mtimeMs: stat.mtimeMs,
          enabled,
          blocked: Boolean(blockedHit),
          blockedReason: blockedHit?.reason || null
        });
      }
    }
    return { ok: true, items };
  });

  ipcMain.handle('profile:toggleContent', (_ev, profileId: string, folder: string, filename: string) => {
    if (!ALLOWED_FOLDERS.has(folder)) return { ok: false, error: 'Geçersiz klasör.' };
    const safe = safeFileName(filename);
    const dir = path.join(ensureInstanceStructure(profileId), folder);
    const src = path.join(dir, safe);
    if (!fs.existsSync(src)) return { ok: false, error: 'Dosya bulunamadı.' };
    const isDisabled = safe.toLowerCase().endsWith('.disabled');
    const nextName = isDisabled ? safe.slice(0, -'.disabled'.length) : `${safe}.disabled`;
    const dst = path.join(dir, nextName);
    if (fs.existsSync(dst)) fs.unlinkSync(dst);
    fs.renameSync(src, dst);
    return { ok: true, filename: nextName, enabled: isDisabled };
  });

  ipcMain.handle('profile:deleteContent', (_ev, profileId: string, folder: string, filename: string) => {
    if (!ALLOWED_FOLDERS.has(folder)) return { ok: false, error: 'Geçersiz klasör.' };
    const safe = safeFileName(filename);
    const full = path.join(ensureInstanceStructure(profileId), folder, safe);
    if (fs.existsSync(full)) fs.unlinkSync(full);
    return { ok: true };
  });

  ipcMain.handle('profile:uploadContent', async (_ev, profileId: string, folder: string, incomingPaths?: string[]) => {
    const base = ensureInstanceStructure(profileId);
    let paths = Array.isArray(incomingPaths) ? incomingPaths.filter((p) => typeof p === 'string' && p.length > 0) : [];
    if (paths.length === 0) {
      const res = await dialog.showOpenDialog(mainWindow!, {
        title: 'Mod (.jar), Doku Paketi veya Shader (.zip) Ekle',
        filters: [
          { name: 'Minecraft İçerikleri', extensions: ['jar', 'zip'] },
          { name: 'Tüm Dosyalar', extensions: ['*'] }
        ],
        properties: ['openFile', 'multiSelections']
      });
      if (res.canceled || res.filePaths.length === 0) return { ok: true, added: [], blocked: [] };
      paths = res.filePaths;
    }

    const bl = await fetchBlacklist(false);
    const added: string[] = [];
    const blocked: { filename: string; reason: string }[] = [];

    for (const src of paths) {
      if (!fs.existsSync(src)) continue;
      const name = path.basename(src);
      const low = name.toLowerCase();
      let destFolder = ALLOWED_FOLDERS.has(folder) ? folder : 'mods';
      if (low.endsWith('.jar')) destFolder = 'mods';
      else if (low.endsWith('.zip') && destFolder === 'mods') destFolder = 'resourcepacks';
      else if (!low.endsWith('.jar') && !low.endsWith('.zip')) continue;

      if (destFolder === 'mods') {
        const meta = parseModJarMeta(src);
        const hit = checkSingleMod(name, meta, bl);
        if (hit) {
          blocked.push({ filename: name, reason: hit.reason });
          continue;
        }
      }
      const dst = path.join(base, destFolder, name);
      fs.copyFileSync(src, dst);
      added.push(name);
    }
    return { ok: true, added, blocked };
  });

  ipcMain.handle('profile:listFiles', (_ev, profileId: string, relDir = '') => {
    const base = ensureInstanceStructure(profileId);
    const target = resolveInside(base, relDir);
    if (!fs.existsSync(target)) return { ok: true, relDir: '', entries: [] };
    const raw = fs.readdirSync(target, { withFileTypes: true });
    const entries = raw
      .map((e) => {
        const full = path.join(target, e.name);
        let size = 0;
        let mtimeMs = 0;
        try {
          const st = fs.statSync(full);
          size = st.size;
          mtimeMs = st.mtimeMs;
        } catch {}
        return {
          name: e.name,
          relPath: relDir ? `${relDir}/${e.name}` : e.name,
          fullPath: full,
          isDir: e.isDirectory(),
          size,
          mtimeMs
        };
      })
      .sort((a, b) => (a.isDir === b.isDir ? a.name.localeCompare(b.name, 'tr') : a.isDir ? -1 : 1));
    return { ok: true, relDir, entries };
  });

  ipcMain.handle('profile:listWorlds', (_ev, profileId: string) => {
    const savesDir = path.join(ensureInstanceStructure(profileId), 'saves');
    if (!fs.existsSync(savesDir)) return { ok: true, worlds: [] };
    const worlds = fs
      .readdirSync(savesDir, { withFileTypes: true })
      .filter((d) => d.isDirectory())
      .map((d) => {
        const full = path.join(savesDir, d.name);
        const st = fs.statSync(full);
        const iconPath = path.join(full, 'icon.png');
        let iconDataUrl: string | null = null;
        if (fs.existsSync(iconPath)) {
          try {
            iconDataUrl = `data:image/png;base64,${fs.readFileSync(iconPath).toString('base64')}`;
          } catch {}
        }
        return { name: d.name, fullPath: full, mtimeMs: st.mtimeMs, iconDataUrl };
      })
      .sort((a, b) => b.mtimeMs - a.mtimeMs);
    return { ok: true, worlds };
  });

  ipcMain.handle('profile:deleteWorld', (_ev, profileId: string, folderName: string) => {
    const safe = safeFileName(folderName);
    const target = path.join(ensureInstanceStructure(profileId), 'saves', safe);
    if (fs.existsSync(target)) fs.rmSync(target, { recursive: true, force: true });
    return { ok: true };
  });

  ipcMain.handle('profile:listScreenshots', (_ev, profileId?: string) => {
    const profiles = profileId ? config.profiles.filter((p) => p.id === profileId) : config.profiles;
    const found: { profileId: string; profileName: string; filename: string; fullPath: string; mtimeMs: number; size: number; dataUrl: string }[] = [];
    for (const p of profiles) {
      const dir = path.join(ensureInstanceStructure(p.id), 'screenshots');
      if (!fs.existsSync(dir)) continue;
      for (const f of fs.readdirSync(dir)) {
        if (!f.toLowerCase().endsWith('.png')) continue;
        const full = path.join(dir, f);
        try {
          const st = fs.statSync(full);
          if (!st.isFile() || st.size > 12 * 1024 * 1024) continue;
          found.push({ profileId: p.id, profileName: p.name, filename: f, fullPath: full, mtimeMs: st.mtimeMs, size: st.size, dataUrl: '' });
        } catch {}
      }
    }
    found.sort((a, b) => b.mtimeMs - a.mtimeMs);
    const sliced = found.slice(0, 24).map((item) => {
      try {
        const img = nativeImage.createFromPath(item.fullPath);
        if (!img.isEmpty()) {
          const thumb = img.getSize().width > 420 ? img.resize({ width: 420, quality: 'good' }) : img;
          item.dataUrl = `data:image/jpeg;base64,${thumb.toJPEG(78).toString('base64')}`;
        }
      } catch {}
      return item;
    });
    return { ok: true, screenshots: sliced };
  });

  ipcMain.handle('profile:readScreenshotFull', (_ev, fullPath: string) => {
    try {
      const root = path.resolve(getDataRoot());
      const resolved = path.resolve(String(fullPath || ''));
      if (!resolved.startsWith(root + path.sep) || !resolved.toLowerCase().endsWith('.png')) {
        return { ok: false, error: 'Geçersiz dosya yolu.' };
      }
      const st = fs.statSync(resolved);
      if (!st.isFile() || st.size > 20 * 1024 * 1024) {
        return { ok: false, error: 'Ekran görüntüsü okunamadı.' };
      }
      return { ok: true, dataUrl: `data:image/png;base64,${fs.readFileSync(resolved).toString('base64')}` };
    } catch {
      return { ok: false, error: 'Ekran görüntüsü açılamadı.' };
    }
  });

  ipcMain.handle('profile:readLatestLog', (_ev, profileId: string) => {
    const logPath = path.join(ensureInstanceStructure(profileId), 'logs', 'latest.log');
    if (!fs.existsSync(logPath)) return { ok: true, content: '', exists: false };
    try {
      const raw = fs.readFileSync(logPath, 'utf8');
      const lines = raw.split(/\r?\n/);
      return { ok: true, content: lines.slice(-600).join('\n'), exists: true };
    } catch (err: any) {
      return { ok: false, error: String(err?.message || err), content: '', exists: false };
    }
  });

  ipcMain.handle('profile:checkUpdates', async (_ev, profileId: string) => {
    const p = config.profiles.find((x) => x.id === profileId);
    if (!p) return { ok: false, updates: [] };
    try {
      const updates = await checkFolderUpdates(ensureInstanceStructure(p.id), p.mcVersion, p.loader);
      return { ok: true, updates };
    } catch (err: any) {
      return { ok: false, error: String(err?.message || err), updates: [] };
    }
  });

  ipcMain.handle('profile:updateAll', async (_ev, profileId: string) => {
    const p = config.profiles.find((x) => x.id === profileId);
    if (!p) return { ok: false, error: 'Profil bulunamadı.' };
    try {
      emitProgress({ profileId, stage: 'Güncellemeler kontrol ediliyor...', percent: 10, active: true });
      const dir = ensureInstanceStructure(p.id);
      const updates = await checkFolderUpdates(dir, p.mcVersion, p.loader);
      if (updates.length === 0) {
        emitProgress({ profileId, stage: '', percent: 0, active: false });
        return { ok: true, updated: 0 };
      }
      let count = 0;
      for (const u of updates) {
        count++;
        emitProgress({
          profileId,
          stage: `Modlar güncelleniyor (${count}/${updates.length})`,
          percent: 15 + Math.round((count / updates.length) * 80),
          detail: u.newFilename,
          active: true
        });
        const res = await fetch(u.downloadUrl, { headers: { 'User-Agent': `MoonweelLauncher/${APP_VERSION}` } });
        if (!res.ok) continue;
        const buf = Buffer.from(await res.arrayBuffer());
        const wasDisabled = u.filename.endsWith('.disabled');
        const oldPath = path.join(dir, 'mods', u.filename);
        const newPath = path.join(dir, 'mods', wasDisabled ? `${u.newFilename}.disabled` : u.newFilename);
        fs.writeFileSync(newPath, buf);
        if (oldPath !== newPath && fs.existsSync(oldPath)) {
          fs.unlinkSync(oldPath);
        }
      }
      emitProgress({ profileId, stage: '', percent: 0, active: false });
      return { ok: true, updated: count };
    } catch (err: any) {
      emitProgress({ profileId, stage: '', percent: 0, active: false });
      return { ok: false, error: String(err?.message || err) };
    }
  });

  ipcMain.handle('profile:applyFpsOptions', (_ev, profileId: string) => {
    const dir = ensureInstanceStructure(profileId);
    return applyUltraFpsOptions(dir);
  });

  ipcMain.handle('profile:installRecommended', async (_ev, profileId: string, mode: 'full' | 'lite' = 'full') => {
    const p = config.profiles.find((x) => x.id === profileId);
    if (!p) return { ok: false, error: 'Profil bulunamadı.' };
    if (p.loader !== 'fabric') {
      return { ok: false, error: 'Önerilen FPS paketi Fabric profilleri içindir.' };
    }
    try {
      emitProgress({ profileId, stage: 'Önerilen paket listesi alınıyor...', percent: 5, active: true });
      const pack = await fetchModpack();
      const allMods: { slug: string; name: string; category?: string; lite?: boolean }[] = Array.isArray(pack?.mods) ? pack.mods : [];
      const mods =
        mode === 'lite'
          ? allMods.filter((m) => m.lite || m.category === 'Optimizasyon' || m.slug === 'fabric-api')
          : allMods;
      if (mods.length === 0) {
        emitProgress({ profileId, stage: '', percent: 0, active: false });
        return { ok: false, error: 'Önerilen mod listesi boş.' };
      }
      const bl = await fetchBlacklist(false);
      const instanceDir = ensureInstanceStructure(p.id);
      const visited = new Set<string>();
      const installed: string[] = [];
      const skipped: string[] = [];

      for (let i = 0; i < mods.length; i++) {
        const m = mods[i];
        emitProgress({
          profileId,
          stage: `Önerilen modlar kuruluyor (${i + 1}/${mods.length})`,
          percent: Math.round(((i + 0.5) / mods.length) * 95),
          detail: m.name || m.slug,
          active: true
        });
        try {
          const r = await installModrinthProject({
            projectIdOrSlug: m.slug,
            projectType: 'mod',
            instanceDir,
            mcVersion: p.mcVersion,
            loader: p.loader,
            blacklist: bl,
            visited
          });
          installed.push(...r.installed);
          if (r.skipped) skipped.push(r.skipped);
        } catch (err: any) {
          skipped.push(`${m.name || m.slug}: ${err?.message || 'hata'}`);
        }
      }
      emitProgress({ profileId, stage: '', percent: 0, active: false });
      return { ok: true, installedCount: installed.length, skipped };
    } catch (err: any) {
      emitProgress({ profileId, stage: '', percent: 0, active: false });
      return { ok: false, error: String(err?.message || err) };
    }
  });

  ipcMain.handle('profile:scanCheats', async (_ev, profileId: string) => {
    const bl = await fetchBlacklist(true);
    return scanModsFolder(ensureInstanceStructure(profileId), bl);
  });

  // Skins
  ipcMain.handle('skins:list', () => ({ ok: true, ...listSavedSkins(config) }));
  ipcMain.handle('skins:listDefaults', () => ({ ok: true, skins: listOfficialDefaultSkins() }));
  ipcMain.handle('skins:addDataUrl', async (_ev, dataUrl: string, name: string, variant?: 'classic' | 'slim') => {
    try {
      const skin = await addSkinFromDataUrl(config, name, variant || 'classic', dataUrl);
      const apply = await tryApplyOrQueueSkin(skin.id);
      emitState();
      return { ok: true, skin, apply };
    } catch (e: any) {
      return { ok: false, error: String(e?.message || e) };
    }
  });
  ipcMain.handle('skins:pickFiles', async () => {
    const res = await dialog.showOpenDialog(mainWindow!, {
      title: 'Minecraft Skin (PNG / WebP / JPG — 64×64, 64×32 veya HD) Seç',
      filters: [{ name: 'Skin Görseli', extensions: ['png', 'webp', 'jpg', 'jpeg'] }],
      properties: ['openFile', 'multiSelections']
    });
    if (res.canceled || res.filePaths.length === 0) return { ok: true, added: 0, errors: [] };
    let added = 0;
    let lastSkinId = '';
    const errors: string[] = [];
    for (const fp of res.filePaths) {
      try {
        const s = addSkinFromFile(config, fp, 'classic');
        lastSkinId = s.id;
        added++;
      } catch (e: any) {
        errors.push(`${path.basename(fp)}: ${e?.message || 'hata'}`);
      }
    }
    const apply = lastSkinId ? await tryApplyOrQueueSkin(lastSkinId) : undefined;
    if (added > 0) emitState();
    return { ok: true, added, errors, apply };
  });
  ipcMain.handle('skins:addFiles', async (_ev, paths: string[]) => {
    let added = 0;
    let lastSkinId = '';
    const errors: string[] = [];
    for (const fp of Array.isArray(paths) ? paths : []) {
      if (typeof fp !== 'string') continue;
      try {
        const s = addSkinFromFile(config, fp, 'classic');
        lastSkinId = s.id;
        added++;
      } catch (e: any) {
        errors.push(`${path.basename(fp)}: ${e?.message || 'hata'}`);
      }
    }
    const apply = lastSkinId ? await tryApplyOrQueueSkin(lastSkinId) : undefined;
    if (added > 0) emitState();
    return { ok: true, added, errors, apply };
  });
  ipcMain.handle('skins:addByName', async (_ev, nick: string, variant: 'classic' | 'slim' = 'classic', displayName?: string) => {
    try {
      const skin = await addSkinFromUsername(config, nick, variant, displayName);
      const apply = await tryApplyOrQueueSkin(skin.id);
      emitState();
      return { ok: true, skin, apply };
    } catch (e: any) {
      return { ok: false, error: String(e?.message || 'Skin alınamadı.') };
    }
  });
  ipcMain.handle('skins:catalog', async (_ev, force = false) => {
    try {
      const data = await fetchSkinCatalog(Boolean(force));
      return { ok: true, categories: data.categories, skins: data.skins };
    } catch (e: any) {
      return { ok: false, categories: [], skins: [], error: String(e?.message || 'Skin kütüphanesi yüklenemedi.') };
    }
  });
  ipcMain.handle('skins:addFromCatalog', async (_ev, catalogSkinId: string) => {
    try {
      const skin = await addSkinFromCatalog(config, catalogSkinId);
      const apply = await tryApplyOrQueueSkin(skin.id);
      emitState();
      return { ok: true, skin, apply };
    } catch (e: any) {
      return { ok: false, error: String(e?.message || 'Skin eklenemedi.') };
    }
  });
  ipcMain.handle('skins:select', (_ev, skinId: string) => {
    const ok = selectSavedSkin(config, skinId);
    if (ok) emitState();
    return { ok };
  });
  ipcMain.handle('skins:update', (_ev, skinId: string, patch: { name?: string; variant?: 'classic' | 'slim' }) => {
    const ok = updateSavedSkin(config, skinId, patch || {});
    if (ok) emitState();
    return { ok };
  });
  ipcMain.handle('skins:delete', (_ev, skinId: string) => {
    if (config.pendingSkinId === skinId) {
      config.pendingSkinId = '';
    }
    const ok = deleteSavedSkin(config, skinId);
    if (ok) emitState();
    return { ok };
  });
  ipcMain.handle('skins:apply', async (_ev, skinId: string) => {
    const res = await tryApplyOrQueueSkin(skinId);
    emitState();
    return res;
  });

  // Modrinth
  ipcMain.handle('modrinth:search', async (_ev, params: any) => {
    try {
      const bl = await fetchBlacklist(false);
      const res = await searchModrinth({
        query: String(params?.query || ''),
        projectType: (params?.projectType || 'mod') as ContentType,
        mcVersion: String(params?.mcVersion || '1.21.11'),
        loader: String(params?.loader || 'fabric'),
        category: params?.category ? String(params.category) : undefined,
        index: params?.index ? String(params.index) : 'downloads',
        limit: Number(params?.limit || 30),
        offset: Number(params?.offset || 0),
        crossMinor: Boolean(params?.crossMinor),
        blacklist: bl
      });
      return { ok: true, ...res };
    } catch (err: any) {
      return { ok: false, error: String(err?.message || err), hits: [], total_hits: 0 };
    }
  });

  ipcMain.handle('modrinth:install', async (_ev, params: { profileId: string; projectIdOrSlug: string; projectType: ContentType; crossMinor?: boolean }) => {
    const p = config.profiles.find((x) => x.id === params.profileId);
    if (!p) return { ok: false, error: 'Profil bulunamadı.' };
    try {
      const bl = await fetchBlacklist(false);
      const res = await installModrinthProject({
        projectIdOrSlug: params.projectIdOrSlug,
        projectType: params.projectType,
        instanceDir: ensureInstanceStructure(p.id),
        mcVersion: p.mcVersion,
        loader: p.loader,
        crossMinor: params.crossMinor !== false && config.settings.allowCrossMinorPacks,
        blacklist: bl
      });
      if (res.skipped && res.installed.length === 0) {
        return { ok: false, error: `${res.skipped}` };
      }
      // Post-install verify against blacklist JAR metadata
      if (params.projectType === 'mod') {
        const folder = path.join(getInstanceDir(p.id), folderForContentType('mod'));
        for (const fn of res.installed) {
          const full = path.join(folder, fn);
          const meta = parseModJarMeta(full);
          const hit = checkSingleMod(fn, meta, bl);
          if (hit) {
            try { fs.unlinkSync(full); } catch {}
            return { ok: false, error: `Güvenlik engeli: ${hit.reason}` };
          }
        }
      }
      return { ok: true, installed: res.installed };
    } catch (err: any) {
      return { ok: false, error: String(err?.message || err) };
    }
  });

  // Minecraft runner & version lists
  ipcMain.handle('mc:listVersions', async (_ev, includeSnapshots = false) => {
    const versions = await fetchMinecraftVersions(Boolean(includeSnapshots));
    return { ok: true, versions };
  });
  ipcMain.handle('mc:listLoaderVersions', async (_ev, loader: string, mcVersion: string) => {
    const safeLoader: LoaderType = ALLOWED_LOADERS.has(loader as LoaderType) ? (loader as LoaderType) : 'fabric';
    const versions = await fetchLoaderVersions(safeLoader, String(mcVersion || '1.21.11'));
    return { ok: true, versions };
  });
  ipcMain.handle('mc:launch', (_ev, profileId: string, quickConnect?: boolean) =>
    launchProfile(
      config,
      profileId,
      machineHwid,
      { onProgress: emitProgress, onLog: emitLog, onStateChange: emitState },
      () => mainWindow?.hide(),
      () => {
        mainWindow?.show();
        mainWindow?.focus();
      },
      typeof quickConnect === 'boolean' ? quickConnect : false
    )
  );
  ipcMain.handle('mc:stop', (_ev, profileId: string) => ({ ok: stopInstance(profileId) }));
  ipcMain.handle('mc:getLogs', (_ev, profileId: string) => ({ ok: true, logs: getProfileLogs(profileId) }));

  // Quick In-Game Overlay, Game Tweaks, Native HUD/Keybind Bridge & Discord RPC
  const DEFAULT_HUD_CONFIG = () => ({
    toggleSprint: true,
    hudVersion: 2,
    fullbright: false,
    zoomEnabled: true,
    zoomFactor: 0.24,
    snapToGrid: true,
    menuKeyCode: 298,
    zoomKeyCode: 67,
    hudEditorKeyCode: 0,
    clientTime: 'server',
    clientWeather: 'server',
    fpsPreset: '',
    crosshairEnabled: false,
    crosshairStyle: 2,
    crosshairSize: 4,
    crosshairThickness: 1,
    crosshairGap: 2,
    crosshairOutline: true,
    crosshairDot: false,
    crosshairTargetRed: true,
    crosshairColor: 0xffffff,
    widgets: {
      fps: { enabled: true, relX: 0.012, relY: 0.018, scale: 1.0, style: 0 },
      cps: { enabled: true, relX: 0.012, relY: 0.068, scale: 1.0, style: 0 },
      sprint: { enabled: true, relX: 0.012, relY: 0.118, scale: 0.95, style: 0 },
      coords: { enabled: false, relX: 0.012, relY: 0.168, scale: 0.95, style: 0 },
      keystrokes: { enabled: false, relX: 0.012, relY: 0.235, scale: 1.0, style: 0 },
      pvp: { enabled: true, relX: 0.5, relY: 0.805, scale: 1.0, style: 0 },
      armor: { enabled: true, relX: 0.925, relY: 0.64, scale: 1.0, style: 0 },
      potions: { enabled: true, relX: 0.012, relY: 0.48, scale: 0.95, style: 0 }
    } as Record<string, { enabled: boolean; relX: number; relY: number; scale: number; style: number }>
  });

  const readHudConfigFile = (profileId: string) => {
    const dir = ensureInstanceStructure(profileId);
    const hudFile = path.join(dir, 'config', 'moonweel-hud.json');
    const base = DEFAULT_HUD_CONFIG();
    try {
      if (fs.existsSync(hudFile)) {
        const parsed = JSON.parse(fs.readFileSync(hudFile, 'utf8'));
        if (parsed && typeof parsed === 'object') {
          if (typeof parsed.hudVersion === 'number') base.hudVersion = Math.round(parsed.hudVersion);
          if (typeof parsed.toggleSprint === 'boolean') base.toggleSprint = parsed.toggleSprint;
          if (typeof parsed.fullbright === 'boolean') base.fullbright = parsed.fullbright;
          if (typeof parsed.zoomEnabled === 'boolean') base.zoomEnabled = parsed.zoomEnabled;
          if (typeof parsed.zoomFactor === 'number') base.zoomFactor = Math.max(0.12, Math.min(0.6, parsed.zoomFactor));
          if (typeof parsed.snapToGrid === 'boolean') base.snapToGrid = parsed.snapToGrid;
          if (typeof parsed.menuKeyCode === 'number' && parsed.menuKeyCode > 0) base.menuKeyCode = Math.round(parsed.menuKeyCode);
          if (typeof parsed.zoomKeyCode === 'number' && parsed.zoomKeyCode >= 0) base.zoomKeyCode = Math.round(parsed.zoomKeyCode);
          if (typeof parsed.hudEditorKeyCode === 'number' && parsed.hudEditorKeyCode >= 0) base.hudEditorKeyCode = Math.round(parsed.hudEditorKeyCode);
          if (typeof parsed.clientTime === 'string' && parsed.clientTime) base.clientTime = parsed.clientTime;
          if (typeof parsed.clientWeather === 'string' && parsed.clientWeather) base.clientWeather = parsed.clientWeather;
          if (typeof parsed.fpsPreset === 'string') base.fpsPreset = parsed.fpsPreset;
          if (typeof parsed.crosshairEnabled === 'boolean') base.crosshairEnabled = parsed.crosshairEnabled;
          if (typeof parsed.crosshairStyle === 'number') base.crosshairStyle = Math.max(0, Math.min(7, Math.round(parsed.crosshairStyle)));
          if (typeof parsed.crosshairSize === 'number') base.crosshairSize = Math.max(2, Math.min(10, Math.round(parsed.crosshairSize)));
          if (typeof parsed.crosshairThickness === 'number') base.crosshairThickness = Math.max(1, Math.min(3, Math.round(parsed.crosshairThickness)));
          if (typeof parsed.crosshairGap === 'number') base.crosshairGap = Math.max(0, Math.min(8, Math.round(parsed.crosshairGap)));
          if (typeof parsed.crosshairOutline === 'boolean') base.crosshairOutline = parsed.crosshairOutline;
          if (typeof parsed.crosshairDot === 'boolean') base.crosshairDot = parsed.crosshairDot;
          if (typeof parsed.crosshairTargetRed === 'boolean') base.crosshairTargetRed = parsed.crosshairTargetRed;
          if (typeof parsed.crosshairColor === 'number') base.crosshairColor = Math.round(parsed.crosshairColor) & 0xffffff;
          if (parsed.widgets && typeof parsed.widgets === 'object') {
            for (const key of Object.keys(base.widgets)) {
              const w = parsed.widgets[key];
              if (w && typeof w === 'object') {
                if (typeof w.enabled === 'boolean') base.widgets[key].enabled = w.enabled;
                if (typeof w.relX === 'number') base.widgets[key].relX = Math.max(0, Math.min(0.98, w.relX));
                if (typeof w.relY === 'number') base.widgets[key].relY = Math.max(0, Math.min(0.98, w.relY));
                if (typeof w.scale === 'number') base.widgets[key].scale = Math.max(0.6, Math.min(1.75, w.scale));
                if (typeof w.style === 'number') base.widgets[key].style = Math.abs(Math.round(w.style)) % 4;
              }
            }
          }
        }
      }
    } catch {}
    return { hudFile, hud: base };
  };

  ipcMain.handle('hud:read', (_ev, profileId: string) => {
    const { hud } = readHudConfigFile(profileId || config.activeProfileId);
    return { ok: true, hud };
  });

  ipcMain.handle('hud:save', (_ev, profileId: string, patch: Record<string, unknown>) => {
    const pid = profileId || config.activeProfileId;
    const { hudFile, hud } = readHudConfigFile(pid);
    const p = patch || {};
    if (typeof p.toggleSprint === 'boolean') hud.toggleSprint = p.toggleSprint;
    if (typeof p.fullbright === 'boolean') hud.fullbright = p.fullbright;
    if (typeof p.zoomEnabled === 'boolean') hud.zoomEnabled = p.zoomEnabled;
    if (typeof p.zoomFactor === 'number') hud.zoomFactor = Math.max(0.12, Math.min(0.6, p.zoomFactor));
    if (typeof p.snapToGrid === 'boolean') hud.snapToGrid = p.snapToGrid;
    if (typeof p.menuKeyCode === 'number' && p.menuKeyCode >= 32 && p.menuKeyCode <= 346 && p.menuKeyCode !== 343) hud.menuKeyCode = Math.round(p.menuKeyCode);
    if (typeof p.zoomKeyCode === 'number' && (p.zoomKeyCode === 0 || (p.zoomKeyCode >= 32 && p.zoomKeyCode <= 346 && p.zoomKeyCode !== 343))) hud.zoomKeyCode = Math.round(p.zoomKeyCode);
    if (typeof p.hudEditorKeyCode === 'number' && (p.hudEditorKeyCode === 0 || (p.hudEditorKeyCode >= 32 && p.hudEditorKeyCode <= 346 && p.hudEditorKeyCode !== 343))) {
      hud.hudEditorKeyCode = Math.round(p.hudEditorKeyCode);
    }
    if (typeof p.clientTime === 'string' && p.clientTime) hud.clientTime = p.clientTime;
    if (typeof p.clientWeather === 'string' && p.clientWeather) hud.clientWeather = p.clientWeather;
    if (typeof p.fpsPreset === 'string') hud.fpsPreset = p.fpsPreset;
    if (typeof p.crosshairEnabled === 'boolean') hud.crosshairEnabled = p.crosshairEnabled;
    if (typeof p.crosshairStyle === 'number') hud.crosshairStyle = Math.max(0, Math.min(7, Math.round(p.crosshairStyle)));
    if (typeof p.crosshairSize === 'number') hud.crosshairSize = Math.max(2, Math.min(10, Math.round(p.crosshairSize)));
    if (typeof p.crosshairThickness === 'number') hud.crosshairThickness = Math.max(1, Math.min(3, Math.round(p.crosshairThickness)));
    if (typeof p.crosshairGap === 'number') hud.crosshairGap = Math.max(0, Math.min(8, Math.round(p.crosshairGap)));
    if (typeof p.crosshairOutline === 'boolean') hud.crosshairOutline = p.crosshairOutline;
    if (typeof p.crosshairDot === 'boolean') hud.crosshairDot = p.crosshairDot;
    if (typeof p.crosshairTargetRed === 'boolean') hud.crosshairTargetRed = p.crosshairTargetRed;
    if (typeof p.crosshairColor === 'number') hud.crosshairColor = Math.round(p.crosshairColor) & 0xffffff;
    if (p.widgets && typeof p.widgets === 'object') {
      const pw = p.widgets as Record<string, any>;
      for (const key of Object.keys(hud.widgets)) {
        const w = pw[key];
        if (w && typeof w === 'object') {
          if (typeof w.enabled === 'boolean') hud.widgets[key].enabled = w.enabled;
          if (typeof w.relX === 'number') hud.widgets[key].relX = Math.max(0, Math.min(0.98, w.relX));
          if (typeof w.relY === 'number') hud.widgets[key].relY = Math.max(0, Math.min(0.98, w.relY));
          if (typeof w.scale === 'number') hud.widgets[key].scale = Math.max(0.6, Math.min(1.75, w.scale));
          if (typeof w.style === 'number') hud.widgets[key].style = Math.abs(Math.round(w.style)) % 4;
        }
      }
    }
    try {
      fs.mkdirSync(path.dirname(hudFile), { recursive: true });
      fs.writeFileSync(hudFile, JSON.stringify(hud, null, 2) + '\n', 'utf8');
    } catch {}
    return { ok: true, hud };
  });

  ipcMain.handle('overlay:toggle', () => {
    toggleOverlayWindow(false);
    if (mainWindow && !mainWindow.isDestroyed()) {
      if (mainWindow.isMinimized()) mainWindow.restore();
      mainWindow.show();
      mainWindow.focus();
      sendToRenderer('launcher:navigate', { page: 'panel' });
    }
    return { ok: true, visible: true };
  });
  ipcMain.handle('overlay:hide', () => ({ ok: true, visible: toggleOverlayWindow(false) }));
  ipcMain.handle('overlay:openMain', (_ev, page?: string, discoverType?: string) => {
    toggleOverlayWindow(false);
    if (mainWindow && !mainWindow.isDestroyed()) {
      if (mainWindow.isMinimized()) mainWindow.restore();
      mainWindow.show();
      mainWindow.focus();
      if (page) sendToRenderer('launcher:navigate', { page, discoverType });
    }
    return { ok: true };
  });
  ipcMain.handle('overlay:getHotkeyStatus', () => ({
    hotkey: config.settings.overlayHotkey || 'F9',
    registered: overlayHotkeyRegistered
  }));
  ipcMain.handle('tweaks:get', (_ev, profileId: string) => ({
    ok: true,
    tweaks: readGameTweaks(ensureInstanceStructure(profileId))
  }));
  ipcMain.handle('tweaks:update', (_ev, profileId: string, partial: Record<string, unknown>) => ({
    ok: true,
    tweaks: updateGameTweaks(ensureInstanceStructure(profileId), (partial || {}) as any)
  }));
  ipcMain.handle('tweaks:preset', (_ev, profileId: string, presetId: TweakPresetId) => {
    const preset = GAME_TWEAK_PRESETS[presetId];
    if (!preset) return { ok: false, error: 'Geçersiz hazır ayar.' };
    const pid = profileId || config.activeProfileId;
    const dir = ensureInstanceStructure(pid);
    if (presetId === 'ultra-fps' || presetId === 'turbo-fps') {
      try { applyUltraFpsOptions(dir); } catch {}
    }
    try {
      const { hudFile, hud } = readHudConfigFile(pid);
      hud.fpsPreset = presetId;
      fs.mkdirSync(path.dirname(hudFile), { recursive: true });
      fs.writeFileSync(hudFile, JSON.stringify(hud, null, 2) + '\n', 'utf8');
    } catch {}
    return { ok: true, tweaks: updateGameTweaks(dir, { ...preset, fpsPreset: presetId }) };
  });
  ipcMain.handle('tweaks:enableBorderless', async (_ev, profileId: string) => {
    const p = config.profiles.find((x) => x.id === profileId);
    if (!p) return { ok: false, error: 'Profil bulunamadı.' };
    const dir = ensureInstanceStructure(p.id);
    let installedMod = false;
    if (!isCwbInstalled(dir) && (p.loader === 'fabric' || p.loader === 'quilt' || p.loader === 'neoforge' || p.loader === 'forge')) {
      try {
        const bl = await fetchBlacklist(false);
        const r = await installModrinthProject({
          projectIdOrSlug: 'cubes-without-borders',
          projectType: 'mod',
          instanceDir: dir,
          mcVersion: p.mcVersion,
          loader: p.loader,
          crossMinor: false,
          blacklist: bl
        });
        installedMod = r.installed.length > 0;
      } catch {}
    }
    const tweaks = enableBorderlessFullscreen(dir);
    return { ok: true, tweaks, installedMod };
  });
  ipcMain.handle('tweaks:skyCatalog', async (_ev, profileId?: string, force = false) => {
    try {
      const skies = await fetchSkyCatalog(APP_VERSION, Boolean(force));
      const downloaded = profileId ? listDownloadedSkyFilenames(ensureInstanceStructure(profileId)) : [];
      return { ok: true, skies, downloaded };
    } catch (err: any) {
      return { ok: false, skies: [], downloaded: [], error: String(err?.message || 'Gökyüzü kataloğu alınamadı.') };
    }
  });
  ipcMain.handle('tweaks:applySky', async (_ev, profileId: string, skyId: string | null) => {
    const p = config.profiles.find((x) => x.id === profileId);
    if (!p) return { ok: false, error: 'Profil bulunamadı.' };
    const dir = ensureInstanceStructure(p.id);
    try {
      const res = await applyCustomSkyPack(dir, skyId, APP_VERSION);
      let skyboxifyAutoInstalled = false;
      if (skyId && !res.skyboxifyInstalled && (p.loader === 'fabric' || p.loader === 'quilt')) {
        try {
          const bl = await fetchBlacklist(false);
          const inst = await installModrinthProject({
            projectIdOrSlug: 'skyboxify',
            projectType: 'mod',
            instanceDir: dir,
            mcVersion: p.mcVersion,
            loader: p.loader,
            crossMinor: false,
            blacklist: bl
          });
          if (inst.installed.length > 0 && isSkyboxifyInstalled(dir)) {
            skyboxifyAutoInstalled = true;
            res.skyboxifyInstalled = true;
            res.tweaks = readGameTweaks(dir);
          }
        } catch {}
      }
      return { ok: true, ...res, skyboxifyAutoInstalled };
    } catch (err: any) {
      return { ok: false, error: String(err?.message || 'Gökyüzü uygulanamadı.') };
    }
  });
  ipcMain.handle('discord:status', () => discordRpc.getStatus());
  ipcMain.handle('discord:test', () => {
    syncDiscordRpc();
    return discordRpc.getStatus();
  });
  ipcMain.handle('media:state', async () => {
    const wantSpot = Boolean(config?.settings?.musicSpotifyOnly);
    const snap = await getMediaState(wantSpot);
    const now = Date.now();
    if (snap?.hasSession) {
      lastNativeSnap = snap;
      lastNativeSnapSpotifyOnly = wantSpot;
      lastNativeSnapAt = now;
      return snap;
    }
    if (lastNativeSnap?.hasSession && lastNativeSnapSpotifyOnly === wantSpot && now - lastNativeSnapAt < 6500) {
      return lastNativeSnap;
    }
    return snap;
  });
  ipcMain.handle('media:command', async (_ev, cmd: string, args?: Record<string, unknown>) => {
    const snap = await runMediaCommand(String(cmd || 'state'), args || {}, Boolean(config?.settings?.musicSpotifyOnly));
    broadcastMediaUpdate(snap);
    return snap;
  });
  ipcMain.handle('lyrics:get', async (_ev, params: { title?: string; artist?: string; album?: string; durationSec?: number }) => {
    return await fetchSyncedLyrics({
      title: String(params?.title || ''),
      artist: typeof params?.artist === 'string' ? params.artist : '',
      album: typeof params?.album === 'string' ? params.album : '',
      durationSec: typeof params?.durationSec === 'number' ? params.durationSec : undefined
    });
  });
  ipcMain.handle('media:openSpotify', async (_ev, webFallback = false) => {
    if (webFallback) {
      await shell.openExternal('https://open.spotify.com').catch(() => {});
      return { ok: true, target: 'web' };
    }
    try {
      await shell.openExternal('spotify:');
      return { ok: true, target: 'app' };
    } catch {
      await shell.openExternal('https://open.spotify.com').catch(() => {});
      return { ok: true, target: 'web' };
    }
  });

  // Moonweel Launcher Social (active count, TAB M badge & client-side global chat)
  ipcMain.handle('social:get', async () => {
    if (Date.now() - lastSocialPollAt > 3000) {
      await pollSocialState(false);
    } else {
      socialCurrentServer = readCurrentMcServer();
    }
    return {
      ok: true,
      activeLaunchers: socialActiveCount,
      users: socialOnlineUsers,
      messages: socialMessages,
      currentServer: socialCurrentServer,
      tabBadge: config?.settings?.socialTabBadge !== false,
      selfNametag: config?.settings?.socialSelfNametag !== false,
      chatEcho: config?.settings?.socialChatEcho !== false,
      winterSnow: config?.settings?.winterSnowInGame !== false
    };
  });
  ipcMain.handle('social:send', async (_ev, rawText: string) => {
    const text = String(rawText || '').replace(/[\x00-\x1f\x7f]/g, ' ').trim().slice(0, 320);
    if (!text) return { ok: false, error: 'Mesaj boş olamaz.' };
    const running = getRunningInstances();
    const run = running.find((r) => Boolean(r.sessionId)) || running[0];
    const nick = (run?.username || config.activeUsername || '').trim();
    if (!/^[A-Za-z0-9_]{3,16}$/.test(nick)) {
      return { ok: false, error: 'Önce geçerli bir kullanıcı adı belirle.' };
    }
    const server = readCurrentMcServer();
    socialCurrentServer = server;
    try {
      const res = await sendLauncherChat({
        username: nick,
        hwid: machineHwid,
        sessionId: run?.sessionId || null,
        server,
        text
      });
      if (res?.ok && res.message) {
        appendSocialMessages([res.message]);
        if (typeof res.activeLaunchers === 'number' && Number.isFinite(res.activeLaunchers)) {
          socialActiveCount = Math.max(0, Math.floor(res.activeLaunchers));
        }
        writeSocialBridgeFiles(true);
        broadcastSocialUpdate(0, true);
        return { ok: true, message: res.message, activeLaunchers: socialActiveCount };
      }
      const code = String(res?.code || '').toUpperCase();
      return {
        ok: false,
        code,
        error: res?.error || (code === 'RATE_LIMIT' ? 'Çok hızlı mesaj gönderiyorsun, biraz bekle.' : 'Mesaj gönderilemedi.')
      };
    } catch {
      return { ok: false, error: 'Sohbet sunucusuna bağlanılamadı.' };
    }
  });

  // Moonweel API
  ipcMain.handle('api:status', async () => {
    const st = await fetchServerStatus();
    if (st?.server && typeof st.server.players === 'number') {
      cachedPlayers = st.server.players;
    }
    if (typeof st?.activeLaunchers === 'number' && Number.isFinite(st.activeLaunchers)) {
      socialActiveCount = Math.max(0, Math.floor(st.activeLaunchers));
    }
    const rDid = String(st?.discordClientId || '').trim();
    if (DISCORD_ID_RE.test(rDid)) {
      cachedRemoteDiscordId = rDid;
    }
    syncDiscordRpc();
    return st;
  });
  ipcMain.handle('api:modpack', async () => {
    try {
      return await fetchModpack();
    } catch {
      return { ok: false, mods: [] };
    }
  });
  ipcMain.handle('api:rewardStatus', async () => {
    const nick = (config.activeUsername || '').trim();
    if (!nick) {
      return { ok: true, needsUsername: true, accountClaimed: false, deviceClaimed: false, activeSession: false };
    }
    try {
      const res = await fetchRewardStatus(nick, machineHwid, machineBoardId);
      const localRunning = getRunningInstances().find((r) => r.username.toLowerCase() === nick.toLowerCase() && r.sessionId);
      const st = String(res?.status || '').toUpperCase();
      return {
        ...res,
        accountClaimed: st === 'CLAIMED_USER',
        deviceClaimed: st === 'CLAIMED_HWID',
        ipLimitReached: st === 'CLAIMED_IP' || st === 'CLAIMED_ALT' || st === 'CLAIMED_SUBNET',
        activeSession: Boolean(res?.hasActiveSession || st === 'READY' || localRunning?.sessionId),
        localSessionId: localRunning?.sessionId || null
      };
    } catch {
      return { ok: false, error: 'Ödül sunucusuna ulaşılamadı.' };
    }
  });
  ipcMain.handle('api:claimReward', async () => {
    const nick = (config.activeUsername || '').trim();
    if (!/^[A-Za-z0-9_]{3,16}$/.test(nick)) {
      return { ok: false, error: 'Önce geçerli bir kullanıcı adı girin.' };
    }
    const running = getRunningInstances().find((r) => r.username.toLowerCase() === nick.toLowerCase());
    if (!running || !running.sessionId) {
      return { ok: false, error: 'Ödülü almak için önce Moonweel Launcher üzerinden bu kullanıcı adıyla oyunu başlatıp SMP sunucusuna girin.' };
    }
    try {
      return await claimLauncherReward(running.sessionId, nick, machineHwid, machineBoardId);
    } catch {
      return { ok: false, error: 'Ödül sunucusuna bağlanılamadı. İnternetinizi kontrol edip tekrar deneyin.' };
    }
  });
}

app.on('second-instance', () => {
  if (mainWindow) {
    if (mainWindow.isMinimized()) mainWindow.restore();
    mainWindow.show();
    mainWindow.focus();
  }
});

app.whenReady().then(() => {
  config = loadConfig();
  machineHwid = getMachineHwid(config.installId);
  machineBoardId = getSecondaryBoardId();
  setUpdateListener((st: UpdateState) => sendToRenderer('launcher:update', st));
  registerIpc();
  createWindow();
  if (!process.env.MOONWEEL_CAPTURE_PATH) {
    startUpdateScheduler(() => Boolean(config?.settings?.autoUpdate));
    setTimeout(() => warmLaunchEnvironment(config), 900);
    registerOverlayHotkey();
    syncMusicHudWindow();
    setTimeout(() => syncSocialBridgePump(), 1500);
    setTimeout(() => {
      detectBestJavaAsync(21, config?.settings?.javaPath).catch(() => {});
      syncDiscordRpc();
    }, 1200);
  }
});

let quittingNow = false;
app.on('before-quit', (ev) => {
  if (quittingNow) return;
  quittingNow = true;
  ev.preventDefault();
  try { globalShortcut.unregisterAll(); } catch {}
  discordRpc.shutdown();
  if (overlayWindow && !overlayWindow.isDestroyed()) {
    try { overlayWindow.destroy(); } catch {}
    overlayWindow = null;
  }
  if (musicHudWindow && !musicHudWindow.isDestroyed()) {
    try { musicHudWindow.destroy(); } catch {}
    musicHudWindow = null;
  }
  stopSocialBridgePump();
  shutdownMediaController();
  flushPendingConfig();
  cancelMicrosoftLogin();
  const runningNow = getRunningInstances();
  const tasks: Promise<unknown>[] = [shutdownAllSessions(machineHwid).catch(() => {})];
  if (
    !isUpdateHandedOff() &&
    app.isPackaged &&
    config?.settings?.autoUpdate &&
    runningNow.length === 0 &&
    getUpdateState().phase === 'ready' &&
    !recentlyFailedToInstall(getUpdateState().latestVersion)
  ) {
    tasks.push(installDownloadedUpdate({ relaunch: false }).catch(() => {}));
  }
  Promise.race([
    Promise.allSettled(tasks),
    new Promise((resolve) => setTimeout(resolve, 7500))
  ]).finally(() => {
    app.exit(0);
  });
});

app.on('window-all-closed', () => {
  if (process.platform !== 'darwin') app.quit();
});
