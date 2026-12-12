export type LoaderType = 'fabric' | 'quilt' | 'neoforge' | 'forge' | 'vanilla';
export type AccountType = 'offline' | 'microsoft';
export type SkinVariant = 'classic' | 'slim';
export type ContentType = 'mod' | 'resourcepack' | 'shader';

export interface SavedSkinItem {
  id: string;
  name: string;
  filename: string;
  variant: SkinVariant;
  sourceName?: string;
  createdAt: number;
  dataUrl: string;
}

export const LOADER_LABELS: Record<LoaderType, string> = {
  fabric: 'Fabric',
  quilt: 'Quilt',
  neoforge: 'NeoForge',
  forge: 'Forge',
  vanilla: 'Vanilla'
};

export function loaderLabel(loader: string): string {
  return LOADER_LABELS[loader as LoaderType] || loader || 'Fabric';
}

export interface MicrosoftAccount {
  uuid: string;
  username: string;
  expiresAt: number;
  addedAt: number;
}
export type PageId = 'home' | 'instance' | 'discover' | 'skins' | 'reward' | 'screenshots' | 'panel' | 'settings';

export interface HudWidgetConfig {
  enabled: boolean;
  relX: number;
  relY: number;
  scale: number;
  style: number;
}

export interface HudConfigData {
  toggleSprint: boolean;
  fullbright: boolean;
  zoomEnabled: boolean;
  zoomFactor: number;
  snapToGrid: boolean;
  menuKeyCode: number;
  zoomKeyCode: number;
  hudEditorKeyCode: number;
  clientTime: string;
  clientWeather: string;
  fpsPreset?: string;
  widgets: Record<string, HudWidgetConfig>;
}
export type InstanceTab = 'content' | 'files' | 'worlds' | 'logs' | 'reward';
export type ThemeId = 'sapphire' | 'dark' | 'oled' | 'light' | 'system';
export type AccentId = 'sky' | 'indigo' | 'amethyst' | 'emerald' | 'gold';
export type FpsPreset = 'balanced' | 'ultra' | 'zgc' | 'custom';
export type AppLanguage = 'tr' | 'en';
export type StartPage = 'instance' | 'home';
export type UpdatePhase = 'idle' | 'checking' | 'available' | 'downloading' | 'ready' | 'up-to-date' | 'error';

export interface UpdateState {
  phase: UpdatePhase;
  currentVersion: string;
  latestVersion: string;
  notes: string;
  downloadUrl: string;
  sizeBytes: number;
  sha256: string;
  percent: number;
  downloadedPath: string;
  error: string;
  checkedAt: number | null;
}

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
  msClientId?: string;
  discordRpc?: boolean;
  discordClientId?: string;
  overlayHotkey?: string;
  musicHudEnabled?: boolean;
  musicHudCorner?: 'top-right' | 'top-left' | 'bottom-left' | 'bottom-right';
  musicHudInteractive?: boolean;
  musicSpotifyOnly?: boolean;
  musicLyricsEnabled?: boolean;
  musicLyricsMode?: '3d' | '2d';
  musicLyricsPosition?: 'side' | 'front' | 'sky' | 'top' | 'mid' | 'bottom';
  musicLyricsOffsetMs?: number;
  socialTabBadge?: boolean;
  socialSelfNametag?: boolean;
  socialChatEcho?: boolean;
  winterTheme?: boolean;
  winterSnowInGame?: boolean;
}

export interface LauncherChatMessage {
  id: number;
  username: string;
  server: string;
  text: string;
  ts: number;
}

export interface SocialStateSnapshot {
  activeLaunchers: number;
  users: string[];
  messages?: LauncherChatMessage[];
  currentServer?: string;
  tabBadge?: boolean;
  selfNametag?: boolean;
  chatEcho?: boolean;
  winterSnow?: boolean;
  newCount?: number;
}

export interface LauncherConfig {
  activeUsername: string;
  activeAccountType?: AccountType;
  activeMicrosoftUuid?: string;
  savedUsernames: string[];
  microsoftAccounts?: MicrosoftAccount[];
  pendingSkinId?: string;
  activeProfileId: string;
  installId: string;
  settings: LauncherSettings;
  profiles: Profile[];
}

export interface RunningInstance {
  profileId: string;
  username: string;
  startedAt: number;
  sessionId: string | null;
  pid?: number;
}

export interface LaunchProgress {
  profileId: string;
  stage: string;
  percent: number;
  detail?: string;
  active: boolean;
}

export interface LogEntry {
  profileId: string;
  line: string;
  level: 'info' | 'warn' | 'error';
  ts: number;
}

export interface ContentItem {
  id: string;
  folder: 'mods' | 'resourcepacks' | 'shaderpacks';
  type: ContentType;
  filename: string;
  displayName: string;
  modId: string;
  version: string;
  author: string;
  iconDataUrl: string | null;
  size: number;
  mtimeMs: number;
  enabled: boolean;
  blocked: boolean;
  blockedReason: string | null;
}

export interface BlockedModHit {
  filename: string;
  modId: string;
  modName: string;
  reason: string;
}

export interface ModrinthHit {
  project_id: string;
  slug: string;
  title: string;
  description: string;
  author: string;
  downloads: number;
  icon_url: string;
  categories: string[];
  project_type: ContentType;
  blocked: boolean;
}

export interface ServerNewsItem {
  id?: string;
  title: string;
  subtitle?: string;
  summary?: string;
  date?: string;
  image?: string;
  url?: string;
  tag?: string;
}

export interface ServerStatus {
  ok: boolean;
  server: {
    name: string;
    address: string;
    version: string;
    online: boolean;
    players: number;
    smpPlayers: number;
    maxPlayers: number;
  };
  reward: {
    enabled: boolean;
    label: string;
    totalClaimed: number;
  };
  activeLaunchers: number;
  release?: {
    version: string;
    downloadUrl?: string;
  };
  news: ServerNewsItem[];
}

export interface RecommendedMod {
  slug: string;
  name: string;
  category?: string;
  desc?: string;
  description?: string;
}

export interface RewardStatus {
  ok: boolean;
  needsUsername?: boolean;
  accountClaimed?: boolean;
  deviceClaimed?: boolean;
  ipLimitReached?: boolean;
  activeSession?: boolean;
  onlineOnSmp?: boolean;
  localSessionId?: string | null;
  claimedAt?: string | null;
  error?: string;
  rewardLabel?: string;
}

export interface ToastMessage {
  id: number;
  kind: 'success' | 'error' | 'info';
  text: string;
}

declare global {
  interface Window {
    moonweel: any;
  }
}

export function formatPlaytime(seconds: number): string {
  const s = Math.max(0, Math.floor(seconds || 0));
  if (s < 60) return '0 dk';
  const mins = Math.floor(s / 60);
  const hrs = Math.floor(mins / 60);
  const rem = mins % 60;
  if (hrs === 0) return `${mins} dk`;
  return rem > 0 ? `${hrs} sa ${rem} dk` : `${hrs} sa`;
}

export function formatLastPlayed(ts: number | null): string {
  if (!ts) return 'Henüz oynanmadı';
  const diff = Math.max(0, Math.floor((Date.now() - ts) / 1000));
  if (diff < 60) return 'Az önce';
  const mins = Math.floor(diff / 60);
  if (mins < 60) return `${mins} dk önce`;
  const hrs = Math.floor(mins / 60);
  if (hrs < 24) return `${hrs} sa önce`;
  const days = Math.floor(hrs / 24);
  if (days < 30) return `${days} gün önce`;
  return new Date(ts).toLocaleDateString('tr-TR');
}

export function formatBytes(bytes: number): string {
  if (!bytes || bytes < 1024) return `${bytes || 0} B`;
  if (bytes < 1024 * 1024) return `${(bytes / 1024).toFixed(1)} KB`;
  return `${(bytes / (1024 * 1024)).toFixed(2)} MB`;
}

export function formatDownloads(n: number): string {
  if (n >= 1_000_000) return `${(n / 1_000_000).toFixed(1)}M`;
  if (n >= 1_000) return `${(n / 1_000).toFixed(1)}B`;
  return String(n);
}

const AVATAR_PALETTE = [
  'from-emerald-500/25 to-teal-500/20 text-emerald-300 border-emerald-500/30',
  'from-sky-500/25 to-blue-500/20 text-sky-300 border-sky-500/30',
  'from-violet-500/25 to-purple-500/20 text-violet-300 border-violet-500/30',
  'from-amber-500/25 to-orange-500/20 text-amber-300 border-amber-500/30',
  'from-rose-500/25 to-pink-500/20 text-rose-300 border-rose-500/30',
  'from-cyan-500/25 to-indigo-500/20 text-cyan-300 border-cyan-500/30'
];

export function modBadgeGradient(seed: string): string {
  let h = 0;
  for (let i = 0; i < seed.length; i++) h = (h * 31 + seed.charCodeAt(i)) >>> 0;
  return AVATAR_PALETTE[h % AVATAR_PALETTE.length];
}
