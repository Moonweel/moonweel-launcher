import fs from 'node:fs';
import path from 'node:path';
import os from 'node:os';
import crypto from 'node:crypto';
import { app } from 'electron';

export type LoaderType = 'fabric' | 'quilt' | 'neoforge' | 'forge' | 'vanilla';
export type AccountType = 'offline' | 'microsoft';
export type SkinVariant = 'classic' | 'slim';
export type ThemeId = 'sapphire' | 'dark' | 'oled' | 'light' | 'system';

export interface SavedSkin {
  id: string;
  name: string;
  filename: string;
  variant: SkinVariant;
  sourceName?: string;
  createdAt: number;
}

export interface MicrosoftAccountRecord {
  uuid: string;
  username: string;
  expiresAt: number;
  encryptedAccess: string;
  encryptedRefresh: string;
  addedAt: number;
}
export type AccentId = 'sky' | 'indigo' | 'amethyst' | 'emerald' | 'gold';
export type FpsPreset = 'balanced' | 'ultra' | 'zgc' | 'custom';
export type AppLanguage = 'tr' | 'en';
export type StartPage = 'instance' | 'home';

export const JVM_PRESETS: Record<Exclude<FpsPreset, 'custom'>, string> = {
  balanced:
    '-XX:+UseG1GC -XX:+ParallelRefProcEnabled -XX:MaxGCPauseMillis=50 -XX:+DisableExplicitGC -XX:+PerfDisableSharedMem',
  ultra:
    '-XX:+UseG1GC -XX:+ParallelRefProcEnabled -XX:MaxGCPauseMillis=20 -XX:+UnlockExperimentalVMOptions -XX:+DisableExplicitGC -XX:G1NewSizePercent=30 -XX:G1MaxNewSizePercent=45 -XX:G1HeapRegionSize=16M -XX:G1ReservePercent=20 -XX:G1HeapWastePercent=5 -XX:G1MixedGCCountTarget=4 -XX:InitiatingHeapOccupancyPercent=15 -XX:G1MixedGCLiveThresholdPercent=90 -XX:G1RSetUpdatingPauseTimePercent=5 -XX:SurvivorRatio=32 -XX:+PerfDisableSharedMem -XX:MaxTenuringThreshold=1 -XX:ReservedCodeCacheSize=512M -XX:+SegmentedCodeCache',
  zgc:
    '-XX:+UseZGC -XX:+ZGenerational -XX:+DisableExplicitGC -XX:+PerfDisableSharedMem'
};

export interface Profile {
  id: string;
  name: string;
  mcVersion: string;
  loader: LoaderType;
  loaderVersion: string;
  iconColor: string;
  isOfficial: boolean;
  playtimeSeconds: number;
  lastPlayed: number | null;
  createdAt: number;
  autoConnect: boolean;
}

export interface LauncherSettings {
  memoryMb: number;
  javaPath: string;
  jvmArgs: string;
  fpsPreset: FpsPreset;
  highPriority: boolean;
  width: number;
  height: number;
  fullscreen: boolean;
  autoConnectDefault: boolean;
  closeOnLaunch: boolean;
  theme: ThemeId;
  accent: AccentId;
  advancedRendering: boolean;
  language: AppLanguage;
  startPage: StartPage;
  autoUpdate: boolean;
  allowCrossMinorPacks: boolean;
  msClientId: string;
  discordRpc: boolean;
  discordClientId: string;
  overlayHotkey: string;
  musicHudEnabled: boolean;
  musicHudCorner: 'top-right' | 'top-left' | 'bottom-left' | 'bottom-right';
  musicHudInteractive: boolean;
  musicSpotifyOnly: boolean;
  musicLyricsEnabled: boolean;
  musicLyricsMode: '3d' | '2d';
  musicLyricsPosition: 'side' | 'front' | 'sky' | 'top' | 'mid' | 'bottom';
  musicLyricsOffsetMs: number;
  socialTabBadge: boolean;
  socialSelfNametag: boolean;
  socialChatEcho: boolean;
  winterTheme: boolean;
  winterSnowInGame: boolean;
}

export interface LauncherConfig {
  activeUsername: string;
  activeAccountType: AccountType;
  activeMicrosoftUuid: string;
  savedUsernames: string[];
  microsoftAccounts: MicrosoftAccountRecord[];
  savedSkins: SavedSkin[];
  activeSkinId: string;
  pendingSkinId?: string;
  activeProfileId: string;
  installId: string;
  uiLayoutVersion?: number;
  settings: LauncherSettings;
  profiles: Profile[];
}

/** Safe config clone stripped of encrypted OAuth tokens before crossing IPC into renderer */
export function sanitizeConfigForRenderer(cfg: LauncherConfig): any {
  return {
    ...cfg,
    microsoftAccounts: (cfg.microsoftAccounts || []).map((a) => ({
      uuid: a.uuid,
      username: a.username,
      expiresAt: a.expiresAt,
      addedAt: a.addedAt
    }))
  };
}

export function getDataRoot(): string {
  return path.join(app.getPath('appData'), 'MoonweelLauncher');
}

export function getInstancesRoot(): string {
  return path.join(getDataRoot(), 'instances');
}

export function getInstanceDir(profileId: string): string {
  const safe = profileId.replace(/[^a-zA-Z0-9_-]/g, '');
  return path.join(getInstancesRoot(), safe || 'moonweel-smp');
}

export function getSharedAssetsDir(): string {
  return path.join(getDataRoot(), 'assets');
}

export function getSharedLibrariesDir(): string {
  return path.join(getDataRoot(), 'libraries');
}

export function getSharedVersionsDir(): string {
  return path.join(getDataRoot(), 'versions');
}

export function getRuntimeDir(): string {
  return path.join(getDataRoot(), 'runtime');
}

function getConfigPath(): string {
  return path.join(getDataRoot(), 'config.json');
}

function defaultProfile(): Profile {
  return {
    id: 'moonweel-smp',
    name: 'Moonweel SMP',
    mcVersion: '1.21.11',
    loader: 'fabric',
    loaderVersion: '',
    iconColor: '#38bdf8',
    isOfficial: true,
    playtimeSeconds: 0,
    lastPlayed: null,
    createdAt: Date.now(),
    autoConnect: true
  };
}

function defaultConfig(): LauncherConfig {
  return {
    activeUsername: '',
    activeAccountType: 'offline',
    activeMicrosoftUuid: '',
    savedUsernames: [],
    microsoftAccounts: [],
    savedSkins: [],
    activeSkinId: '',
    activeProfileId: 'moonweel-smp',
    installId: crypto.randomUUID(),
    uiLayoutVersion: 2,
    settings: {
      memoryMb: (() => {
        const gb = os.totalmem() / (1024 ** 3);
        return gb >= 24 ? 6144 : gb >= 12 ? 4096 : 3072;
      })(),
      javaPath: '',
      jvmArgs: JVM_PRESETS.ultra,
      fpsPreset: 'ultra',
      highPriority: true,
      width: 1280,
      height: 720,
      fullscreen: false,
      autoConnectDefault: true,
      closeOnLaunch: false,
      theme: 'sapphire',
      accent: 'sky',
      advancedRendering: true,
      language: 'tr',
      startPage: 'home',
      autoUpdate: true,
      allowCrossMinorPacks: true,
      msClientId: '',
      discordRpc: true,
      discordClientId: '',
      overlayHotkey: 'F9',
      musicHudEnabled: true,
      musicHudCorner: 'top-right',
      musicHudInteractive: true,
      musicSpotifyOnly: false,
      musicLyricsEnabled: true,
      musicLyricsMode: '3d',
      musicLyricsPosition: 'side',
      musicLyricsOffsetMs: 0,
      socialTabBadge: true,
      socialSelfNametag: true,
      socialChatEcho: true,
      winterTheme: true,
      winterSnowInGame: true
    },
    profiles: [defaultProfile()]
  };
}

export function ensureInstanceStructure(profileId: string): string {
  const dir = getInstanceDir(profileId);
  for (const sub of ['', 'mods', 'resourcepacks', 'shaderpacks', 'saves', 'screenshots', 'logs', 'config']) {
    fs.mkdirSync(path.join(dir, sub), { recursive: true });
  }
  const serversDat = path.join(dir, 'servers.dat');
  if (!fs.existsSync(serversDat)) {
    fs.writeFileSync(serversDat, buildMoonweelServersDat());
  }
  return dir;
}

/** Build uncompressed Minecraft NBT servers.dat pre-loaded with Moonweel Network */
function buildMoonweelServersDat(): Buffer {
  const parts: Buffer[] = [];
  const writeStr = (s: string) => {
    const b = Buffer.from(s, 'utf8');
    const len = Buffer.alloc(2);
    len.writeUInt16BE(b.length, 0);
    parts.push(len, b);
  };
  const writeTagHeader = (type: number, name: string) => {
    parts.push(Buffer.from([type]));
    writeStr(name);
  };
  writeTagHeader(10, ''); // Root TAG_Compound
  writeTagHeader(9, 'servers'); // TAG_List
  parts.push(Buffer.from([10])); // List element type: TAG_Compound
  const count = Buffer.alloc(4);
  count.writeInt32BE(1, 0);
  parts.push(count);
  // Entry 0
  writeTagHeader(8, 'name');
  writeStr('Moonweel Network');
  writeTagHeader(8, 'ip');
  writeStr('moonweel.net');
  writeTagHeader(1, 'acceptTextures');
  parts.push(Buffer.from([1])); // auto-accept server resource pack
  parts.push(Buffer.from([0])); // End entry compound
  parts.push(Buffer.from([0])); // End root compound
  return Buffer.concat(parts);
}

export function loadConfig(): LauncherConfig {
  fs.mkdirSync(getDataRoot(), { recursive: true });
  const cp = getConfigPath();
  let cfg = defaultConfig();
  const tryParse = (file: string): any | null => {
    try {
      if (!fs.existsSync(file)) return null;
      const txt = fs.readFileSync(file, 'utf8');
      if (!txt.trim()) return null;
      const obj = JSON.parse(txt);
      return obj && typeof obj === 'object' ? obj : null;
    } catch {
      return null;
    }
  };
  let parsed = tryParse(cp);
  if (!parsed && fs.existsSync(cp)) {
    // Corrupted (e.g. power loss mid-write): keep the broken file for recovery instead of overwriting it,
    // and fall back to the last good backup so profiles, accounts and skins survive.
    try { fs.renameSync(cp, cp.replace(/\.json$/i, `.corrupt-${Date.now()}.json`)); } catch {}
  }
  if (!parsed) parsed = tryParse(`${cp}.bak`);
  if (parsed) {
    cfg = {
      ...cfg,
      ...parsed,
      settings: { ...cfg.settings, ...(parsed.settings || {}) },
      profiles: Array.isArray(parsed.profiles) && parsed.profiles.length > 0 ? parsed.profiles : cfg.profiles
    };
  }
  if ((cfg.uiLayoutVersion || 1) < 2) {
    cfg.settings.startPage = 'home';
    cfg.uiLayoutVersion = 2;
  }
  if ((cfg.uiLayoutVersion || 2) < 3) {
    cfg.settings.musicHudEnabled = true;
    cfg.settings.musicHudCorner = 'top-right';
    cfg.settings.musicHudInteractive = true;
    cfg.uiLayoutVersion = 3;
  }
  if ((cfg.uiLayoutVersion || 3) < 4) {
    cfg.settings.musicLyricsEnabled = true;
    cfg.settings.musicLyricsPosition = 'top';
    cfg.uiLayoutVersion = 4;
  }
  if ((cfg.uiLayoutVersion || 4) < 5) {
    cfg.settings.musicHudEnabled = true;
    cfg.settings.musicHudCorner = 'top-right';
    cfg.settings.musicHudInteractive = true;
    cfg.settings.musicLyricsEnabled = true;
    cfg.settings.musicLyricsPosition = 'top';
    cfg.uiLayoutVersion = 5;
  }
  if ((cfg.uiLayoutVersion || 5) < 6) {
    cfg.settings.musicLyricsEnabled = true;
    cfg.settings.musicLyricsMode = '3d';
    cfg.settings.musicLyricsPosition = 'side';
    cfg.uiLayoutVersion = 6;
  }
  if ((cfg.uiLayoutVersion || 6) < 7) {
    cfg.settings.musicLyricsEnabled = true;
    cfg.settings.musicLyricsMode = '3d';
    cfg.settings.musicLyricsPosition = 'side';
    cfg.uiLayoutVersion = 7;
  }
  if ((cfg.uiLayoutVersion || 7) < 8) {
    if (!cfg.settings.overlayHotkey || cfg.settings.overlayHotkey === 'F8') {
      cfg.settings.overlayHotkey = 'F9';
    }
    cfg.uiLayoutVersion = 8;
  }
  const official = cfg.profiles.find((p) => p.isOfficial);
  if (official && official.iconColor === '#1bd96a') {
    official.iconColor = '#38bdf8';
  }
  if (cfg.settings.fpsPreset !== 'custom' && JVM_PRESETS[cfg.settings.fpsPreset]) {
    cfg.settings.jvmArgs = JVM_PRESETS[cfg.settings.fpsPreset];
  } else if (typeof cfg.settings.jvmArgs === 'string' && cfg.settings.jvmArgs.includes('UseSIMDForMemoryOps')) {
    cfg.settings.jvmArgs = cfg.settings.jvmArgs.replace(/-XX:[+-]UseSIMDForMemoryOps\b/g, '').replace(/\s+/g, ' ').trim();
  }
  if (!cfg.profiles.some((p) => p.id === cfg.activeProfileId)) {
    cfg.activeProfileId = cfg.profiles[0].id;
  }
  for (const p of cfg.profiles) {
    ensureInstanceStructure(p.id);
  }
  saveConfig(cfg);
  return cfg;
}

let pendingSaveTimer: NodeJS.Timeout | null = null;
let pendingSaveCfg: LauncherConfig | null = null;

export function saveConfig(cfg: LauncherConfig): void {
  pendingSaveCfg = null;
  if (pendingSaveTimer) {
    clearTimeout(pendingSaveTimer);
    pendingSaveTimer = null;
  }
  fs.mkdirSync(getDataRoot(), { recursive: true });
  const cp = getConfigPath();
  writeFileAtomic(cp, JSON.stringify(cfg, null, 2), true);
}

/**
 * Crash-safe write: write a temp file, then rename over the target (rename is atomic on NTFS),
 * optionally keeping the previous good copy as `<file>.bak`.
 */
export function writeFileAtomic(target: string, data: string, keepBackup = false): void {
  const tmp = `${target}.tmp-${process.pid}`;
  fs.writeFileSync(tmp, data, 'utf8');
  if (keepBackup && fs.existsSync(target)) {
    try { fs.copyFileSync(target, `${target}.bak`); } catch {}
  }
  try {
    fs.renameSync(tmp, target);
  } catch {
    // Target briefly locked (antivirus/indexer): fall back to direct write, then drop the temp file
    fs.writeFileSync(target, data, 'utf8');
    try { fs.unlinkSync(tmp); } catch {}
  }
}

export function saveConfigSoon(cfg: LauncherConfig, delayMs = 150): void {
  pendingSaveCfg = cfg;
  if (pendingSaveTimer) clearTimeout(pendingSaveTimer);
  pendingSaveTimer = setTimeout(() => {
    if (pendingSaveCfg) saveConfig(pendingSaveCfg);
  }, delayMs);
}

export function flushPendingConfig(): void {
  if (pendingSaveCfg) saveConfig(pendingSaveCfg);
}

export function offlineUuid(username: string): string {
  const hash = crypto.createHash('md5').update(`OfflinePlayer:${username}`, 'utf8').digest();
  hash[6] = (hash[6] & 0x0f) | 0x30;
  hash[8] = (hash[8] & 0x3f) | 0x80;
  const hex = hash.toString('hex');
  return `${hex.slice(0, 8)}-${hex.slice(8, 12)}-${hex.slice(12, 16)}-${hex.slice(16, 20)}-${hex.slice(20)}`;
}
