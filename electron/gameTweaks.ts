import crypto from 'node:crypto';
import fs from 'node:fs';
import path from 'node:path';

export type CloudMode = 'false' | 'fast' | 'true';
export type ClientWeather = 'CLEAR' | 'RAIN' | 'THUNDER';
export type TweakPresetId = 'turbo-fps' | 'ultra-fps' | 'balanced' | 'sky-visual';

export const SKY_BASE_URL = 'https://moonweel.net/launcher/skies/';
const SKY_CATALOG_URL = `${SKY_BASE_URL}catalog.json`;
const SKY_FILENAME_RE = /^moonweel-sky-[a-z0-9-]+\.zip$/;
const SKY_ID_RE = /^[a-z0-9-]{2,40}$/;
const SHA256_RE = /^[0-9a-f]{64}$/i;
const MAX_SKY_ZIP_BYTES = 15 * 1024 * 1024;

export interface SkyCatalogEntry {
  id: string;
  name: string;
  tag: string;
  desc: string;
  filename: string;
  url: string;
  thumbUrl: string;
  sha256: string;
  sizeBytes: number;
  accent?: string;
}

export interface GameTweaks {
  // options.txt
  renderDistance: number;
  simulationDistance: number;
  maxFps: number; // 260 = Unlimited
  enableVsync: boolean;
  entityShadows: boolean;
  renderClouds: CloudMode;
  particles: number; // 0 = All, 1 = Decreased, 2 = Minimal
  biomeBlendRadius: number;
  mipmapLevels: number;
  entityDistanceScaling?: number;
  weatherRadius?: number;
  fpsPreset?: string;
  fovDeg: number; // 60 - 110
  gammaPercent: number; // 0 - 100
  fullscreen: boolean;
  // config/sodium-extra-options.json
  sky: boolean;
  sun: boolean;
  moon: boolean;
  stars: boolean;
  rainSnow: boolean;
  skyColors: boolean;
  skyFog: boolean;
  cloudFog: boolean;
  animations: boolean;
  showFps: boolean;
  showFpsExtended: boolean;
  showCoords: boolean;
  // config/skyboxify.json & active resourcePacks entry
  activeSkyFilename: string | null;
  skyboxifyInstalled: boolean;
  skyboxifySmooth: boolean;
  skyboxifySunMoon: boolean;
  // config/timechanger.properties
  timechangerInstalled: boolean;
  timeEnabled: boolean;
  clientTime: number; // 0 - 24000 ticks
  weatherEnabled: boolean;
  clientWeather: ClientWeather;
  // config/cwb.json (Cubes Without Borders borderless fullscreen for F8 overlay)
  cwbInstalled: boolean;
  cwbExclusive: boolean;
  // Moonweel Live Bridge companion mod status
  bridgeInstalled: boolean;
  bridgeLive: boolean;
}

const DEFAULTS: GameTweaks = {
  renderDistance: 12,
  simulationDistance: 8,
  maxFps: 260,
  enableVsync: false,
  entityShadows: false,
  renderClouds: 'false',
  particles: 1,
  biomeBlendRadius: 1,
  mipmapLevels: 4,
  fovDeg: 90,
  gammaPercent: 100,
  fullscreen: false,
  sky: true,
  sun: true,
  moon: true,
  stars: true,
  rainSnow: true,
  skyColors: true,
  skyFog: false,
  cloudFog: false,
  animations: true,
  showFps: true,
  showFpsExtended: false,
  showCoords: false,
  activeSkyFilename: null,
  skyboxifyInstalled: false,
  skyboxifySmooth: true,
  skyboxifySunMoon: true,
  timechangerInstalled: false,
  timeEnabled: false,
  clientTime: 1000,
  weatherEnabled: false,
  clientWeather: 'CLEAR',
  cwbInstalled: false,
  cwbExclusive: false,
  bridgeInstalled: false,
  bridgeLive: false
};

export const GAME_TWEAK_PRESETS: Record<TweakPresetId, Partial<GameTweaks>> = {
  'turbo-fps': {
    renderDistance: 6,
    simulationDistance: 5,
    maxFps: 260,
    enableVsync: false,
    entityShadows: false,
    renderClouds: 'false',
    particles: 2,
    biomeBlendRadius: 0,
    mipmapLevels: 0,
    entityDistanceScaling: 0.5,
    weatherRadius: 3,
    fpsPreset: 'turbo-fps',
    sky: true,
    sun: true,
    moon: true,
    stars: true,
    rainSnow: false,
    skyColors: true,
    skyFog: false,
    cloudFog: false,
    animations: false,
    showFps: true
  },
  'ultra-fps': {
    renderDistance: 10,
    simulationDistance: 6,
    maxFps: 260,
    enableVsync: false,
    entityShadows: false,
    renderClouds: 'false',
    particles: 1,
    biomeBlendRadius: 1,
    mipmapLevels: 2,
    entityDistanceScaling: 0.75,
    weatherRadius: 5,
    fpsPreset: 'ultra-fps',
    sky: true,
    sun: true,
    moon: true,
    stars: true,
    rainSnow: true,
    skyColors: true,
    skyFog: false,
    cloudFog: false,
    animations: true,
    showFps: true
  },
  balanced: {
    renderDistance: 14,
    simulationDistance: 8,
    maxFps: 260,
    enableVsync: false,
    entityShadows: false,
    renderClouds: 'fast',
    particles: 0,
    biomeBlendRadius: 2,
    mipmapLevels: 4,
    entityDistanceScaling: 1.0,
    weatherRadius: 8,
    fpsPreset: 'balanced',
    sky: true,
    sun: true,
    moon: true,
    stars: true,
    rainSnow: true,
    skyColors: true,
    skyFog: true,
    cloudFog: false,
    animations: true,
    showFps: true
  },
  'sky-visual': {
    renderDistance: 16,
    simulationDistance: 10,
    maxFps: 260,
    enableVsync: false,
    entityShadows: true,
    renderClouds: 'false',
    particles: 0,
    biomeBlendRadius: 3,
    mipmapLevels: 4,
    entityDistanceScaling: 1.25,
    weatherRadius: 10,
    fpsPreset: 'sky-visual',
    sky: true,
    sun: true,
    moon: true,
    stars: true,
    rainSnow: false,
    skyColors: true,
    skyFog: false,
    cloudFog: false,
    skyboxifySmooth: true,
    animations: true,
    showFps: true
  }
};

function clamp(n: number, min: number, max: number): number {
  if (!Number.isFinite(n)) return min;
  return Math.max(min, Math.min(max, Math.round(n)));
}

function backupOptionsOnce(instanceDir: string): string {
  const optPath = path.join(instanceDir, 'options.txt');
  const bakPath = path.join(instanceDir, 'options.txt.bak');
  if (fs.existsSync(optPath) && !fs.existsSync(bakPath)) {
    try { fs.copyFileSync(optPath, bakPath); } catch {}
  }
  return optPath;
}

function parseOptionsMap(optPath: string): { order: string[]; map: Map<string, string>; quotedClouds: boolean } {
  const order: string[] = [];
  const map = new Map<string, string>();
  let quotedClouds = true;
  if (!fs.existsSync(optPath)) return { order, map, quotedClouds };
  const raw = fs.readFileSync(optPath, 'utf8');
  for (const line of raw.split(/\r?\n/)) {
    if (!line.trim()) continue;
    const idx = line.indexOf(':');
    if (idx <= 0) continue;
    const k = line.slice(0, idx);
    const v = line.slice(idx + 1);
    if (k === 'renderClouds') quotedClouds = v.startsWith('"');
    if (!map.has(k)) order.push(k);
    map.set(k, v);
  }
  return { order, map, quotedClouds };
}

function writeOptionsMap(optPath: string, parsed: { order: string[]; map: Map<string, string> }): void {
  const out = parsed.order.map((k) => `${k}:${parsed.map.get(k)}`).join('\n') + '\n';
  fs.writeFileSync(optPath, out, 'utf8');
}

function parsePackList(raw: string | undefined, fallback: string[]): string[] {
  if (!raw) return [...fallback];
  try {
    const arr = JSON.parse(raw.trim());
    if (Array.isArray(arr)) {
      return arr.filter((x): x is string => typeof x === 'string');
    }
  } catch {}
  return [...fallback];
}

function isMoonweelSkyEntry(entry: string): boolean {
  return /^file\/moonweel-sky-[a-z0-9-]+\.zip$/i.test(entry.trim());
}

function hasModJarMatching(instanceDir: string, needle: string): boolean {
  const modsDir = path.join(instanceDir, 'mods');
  if (!fs.existsSync(modsDir)) return false;
  const lowNeedle = needle.toLowerCase();
  try {
    return fs.readdirSync(modsDir).some((f) => {
      const low = f.toLowerCase();
      return low.endsWith('.jar') && low.includes(lowNeedle);
    });
  } catch {
    return false;
  }
}

export function isSkyboxifyInstalled(instanceDir: string): boolean {
  return hasModJarMatching(instanceDir, 'skyboxify');
}

export function isCwbInstalled(instanceDir: string): boolean {
  const modsDir = path.join(instanceDir, 'mods');
  if (!fs.existsSync(modsDir)) return false;
  try {
    return fs.readdirSync(modsDir).some((f) => {
      const low = f.toLowerCase();
      return low.endsWith('.jar') && (low.startsWith('cwb-') || low.includes('cubes-without-borders'));
    });
  } catch {
    return false;
  }
}

let liveSeqCounter = 0;

export function writeLiveBridgePatch(instanceDir: string, patch: Record<string, unknown>): number {
  const cfgDir = path.join(instanceDir, 'config');
  fs.mkdirSync(cfgDir, { recursive: true });
  const cmdPath = path.join(cfgDir, 'moonweel-live.json');
  const now = Date.now();
  let prevSeq = liveSeqCounter;
  if (fs.existsSync(cmdPath)) {
    try {
      const prev = JSON.parse(fs.readFileSync(cmdPath, 'utf8'));
      if (typeof prev?.seq === 'number' && prev.seq > prevSeq) prevSeq = prev.seq;
    } catch {}
  }
  const seq = Math.max(prevSeq + 1, now);
  liveSeqCounter = seq;
  const payload = JSON.stringify({ seq, ts: now, patch });
  const tmpPath = `${cmdPath}.tmp`;
  fs.writeFileSync(tmpPath, payload + '\n', 'utf8');
  try {
    fs.renameSync(tmpPath, cmdPath);
  } catch {
    fs.writeFileSync(cmdPath, payload + '\n', 'utf8');
    try { fs.unlinkSync(tmpPath); } catch {}
  }
  return seq;
}

export function isBridgeLive(instanceDir: string): boolean {
  const alivePath = path.join(instanceDir, 'config', 'moonweel-bridge-alive.json');
  if (!fs.existsSync(alivePath)) return false;
  try {
    const data = JSON.parse(fs.readFileSync(alivePath, 'utf8'));
    const ts = Number(data?.ts || 0);
    return ts > 0 && Math.abs(Date.now() - ts) <= 8000;
  } catch {
    return false;
  }
}

export function hasNativeBridgeOverlay(instanceDir: string, expectedPid?: number): boolean {
  const alivePath = path.join(instanceDir, 'config', 'moonweel-bridge-alive.json');
  if (fs.existsSync(alivePath)) {
    try {
      const data = JSON.parse(fs.readFileSync(alivePath, 'utf8'));
      const ts = Number(data?.ts || 0);
      const pid = Number(data?.pid || 0);
      const fresh = ts > 0 && Math.abs(Date.now() - ts) <= 12000;
      const pidOk = !expectedPid || !pid || pid === expectedPid;
      if (fresh && pidOk) {
        return data?.nativeHud === true;
      }
    } catch {}
  }
  try {
    const modsDir = path.join(instanceDir, 'mods');
    return fs.readdirSync(modsDir).some((f) => /^moonweel-bridge-(?:1\.0\.[2-9]|1\.[1-9]\d*\.\d+|[2-9]\.\d+\.\d+)\.jar$/i.test(f));
  } catch {
    return false;
  }
}

export function hasNativeClientMenu(instanceDir: string, expectedPid?: number): boolean {
  const alivePath = path.join(instanceDir, 'config', 'moonweel-bridge-alive.json');
  if (fs.existsSync(alivePath)) {
    try {
      const data = JSON.parse(fs.readFileSync(alivePath, 'utf8'));
      const ts = Number(data?.ts || 0);
      const pid = Number(data?.pid || 0);
      const fresh = ts > 0 && Math.abs(Date.now() - ts) <= 12000;
      const pidOk = !expectedPid || !pid || pid === expectedPid;
      if (fresh && pidOk) {
        return data?.nativeClientMenu === true;
      }
    } catch {}
  }
  try {
    const modsDir = path.join(instanceDir, 'mods');
    return fs.readdirSync(modsDir).some((f) => /^moonweel-bridge-[2-9]\.\d+\.\d+\.jar$/i.test(f));
  } catch {
    return false;
  }
}

/** Silently update the single currently-active Moonweel sky zip before MC launches if catalog SHA-256 changed. */
export async function syncActiveSkyPackIfOutdated(instanceDir: string, appVersion: string): Promise<string | null> {
  try {
    const optPath = path.join(instanceDir, 'options.txt');
    if (!fs.existsSync(optPath)) return null;
    const parsed = parseOptionsMap(optPath);
    const packs = parsePackList(parsed.map.get('resourcePacks'), []);
    const activeEntry = [...packs].reverse().find((p) => isMoonweelSkyEntry(p));
    if (!activeEntry) return null;
    const filename = activeEntry.replace(/^file\//i, '').trim();
    if (!SKY_FILENAME_RE.test(filename)) return null;
    const dstPath = path.join(instanceDir, 'resourcepacks', filename);
    const catalog = await fetchSkyCatalog(appVersion, false);
    const entry = catalog.find((s) => s.filename === filename);
    if (!entry) return null;
    if (fs.existsSync(dstPath) && sha256File(dstPath) === entry.sha256) return null;

    const ctrl = new AbortController();
    const timer = setTimeout(() => ctrl.abort(), 12000);
    let buf: Buffer;
    try {
      const res = await fetch(entry.url, {
        headers: { 'User-Agent': `MoonweelLauncher/${appVersion}` },
        signal: ctrl.signal
      });
      if (!res.ok) return null;
      const ab = await res.arrayBuffer();
      if (ab.byteLength <= 0 || ab.byteLength > MAX_SKY_ZIP_BYTES) return null;
      buf = Buffer.from(ab);
    } finally {
      clearTimeout(timer);
    }
    const actualSha = crypto.createHash('sha256').update(buf).digest('hex').toLowerCase();
    if (actualSha !== entry.sha256) return null;
    fs.mkdirSync(path.dirname(dstPath), { recursive: true });
    const tmpPath = `${dstPath}.tmp`;
    fs.writeFileSync(tmpPath, buf);
    try {
      fs.renameSync(tmpPath, dstPath);
    } catch {
      fs.copyFileSync(tmpPath, dstPath);
      try { fs.unlinkSync(tmpPath); } catch {}
    }
    return entry.name;
  } catch {
    return null;
  }
}

export function deduplicateFpsConfig(instanceDir: string): void {
  const sePath = path.join(instanceDir, 'config', 'sodium-extra-options.json');
  const fpPath = path.join(instanceDir, 'config', 'fpsdisplay.json');
  if (!fs.existsSync(sePath) || !fs.existsSync(fpPath)) return;
  try {
    const se = readJsonObj(sePath);
    const fp = readJsonObj(fpPath);
    if (se?.extra_settings?.show_fps === true && fp?.enabled === true) {
      fp.enabled = false;
      fs.writeFileSync(fpPath, JSON.stringify(fp, null, 2) + '\n', 'utf8');
    }
  } catch {}
}

export function enableBorderlessFullscreen(instanceDir: string): GameTweaks {
  fs.mkdirSync(path.join(instanceDir, 'config'), { recursive: true });
  if (isCwbInstalled(instanceDir)) {
    const cwbPath = path.join(instanceDir, 'config', 'cwb.json');
    const cur = readJsonObj(cwbPath);
    cur.fullscreenMode = 'BORDERLESS';
    cur.preferredFullscreenMode = 'BORDERLESS';
    cur.borderlessFullscreenType = cur.borderlessFullscreenType || 'minecraft:windowed';
    cur.pauseOnLostFocusDuringMultiplayer = false;
    fs.writeFileSync(cwbPath, JSON.stringify(cur, null, 2) + '\n', 'utf8');
  } else {
    updateGameTweaks(instanceDir, { fullscreen: false });
  }
  writeLiveBridgePatch(instanceDir, { borderless: true });
  return readGameTweaks(instanceDir);
}

export function listDownloadedSkyFilenames(instanceDir: string): string[] {
  const rpDir = path.join(instanceDir, 'resourcepacks');
  if (!fs.existsSync(rpDir)) return [];
  try {
    return fs.readdirSync(rpDir).filter((f) => SKY_FILENAME_RE.test(f));
  } catch {
    return [];
  }
}

function readJsonObj(cfgPath: string): any {
  if (!fs.existsSync(cfgPath)) return {};
  try {
    return JSON.parse(fs.readFileSync(cfgPath, 'utf8')) || {};
  } catch {
    return {};
  }
}

function readTimeChangerProps(cfgPath: string): {
  timeEnabled: boolean;
  clientTime: number;
  weatherEnabled: boolean;
  clientWeather: ClientWeather;
} {
  const out = {
    timeEnabled: DEFAULTS.timeEnabled,
    clientTime: DEFAULTS.clientTime,
    weatherEnabled: DEFAULTS.weatherEnabled,
    clientWeather: DEFAULTS.clientWeather as ClientWeather
  };
  if (!fs.existsSync(cfgPath)) return out;
  try {
    const raw = fs.readFileSync(cfgPath, 'utf8');
    for (const line of raw.split(/\r?\n/)) {
      const trimmed = line.trim();
      if (!trimmed || trimmed.startsWith('#')) continue;
      const eq = trimmed.indexOf('=');
      if (eq <= 0) continue;
      const k = trimmed.slice(0, eq).trim();
      const v = trimmed.slice(eq + 1).trim();
      if (k === 'timeEnabled') out.timeEnabled = v === 'true';
      else if (k === 'time') out.clientTime = clamp(parseInt(v, 10), 0, 24000);
      else if (k === 'weatherEnabled') out.weatherEnabled = v === 'true';
      else if (k === 'weather' && (v === 'CLEAR' || v === 'RAIN' || v === 'THUNDER')) {
        out.clientWeather = v;
      }
    }
  } catch {}
  return out;
}

function writeTimeChangerProps(
  cfgPath: string,
  state: { timeEnabled: boolean; clientTime: number; weatherEnabled: boolean; clientWeather: ClientWeather }
): void {
  const content = [
    `weatherEnabled = ${state.weatherEnabled ? 'true' : 'false'}`,
    `weather = ${state.clientWeather}`,
    `timeEnabled = ${state.timeEnabled ? 'true' : 'false'}`,
    `time = ${clamp(state.clientTime, 0, 24000)}`
  ].join('\n') + '\n';
  fs.writeFileSync(cfgPath, content, 'utf8');
}

function getActiveSkyFromMap(instanceDir: string, map: Map<string, string>): string | null {
  const packs = parsePackList(map.get('resourcePacks'), []);
  for (let i = packs.length - 1; i >= 0; i--) {
    if (isMoonweelSkyEntry(packs[i])) {
      const fn = packs[i].slice('file/'.length);
      if (fs.existsSync(path.join(instanceDir, 'resourcepacks', fn))) {
        return fn;
      }
    }
  }
  return null;
}

export function readGameTweaks(instanceDir: string): GameTweaks {
  const { map } = parseOptionsMap(path.join(instanceDir, 'options.txt'));
  const se = readJsonObj(path.join(instanceDir, 'config', 'sodium-extra-options.json'));
  const sb = readJsonObj(path.join(instanceDir, 'config', 'skyboxify.json'));
  const tc = readTimeChangerProps(path.join(instanceDir, 'config', 'timechanger.properties'));
  const fp = readJsonObj(path.join(instanceDir, 'config', 'fpsdisplay.json'));
  const cwb = readJsonObj(path.join(instanceDir, 'config', 'cwb.json'));
  const cwbInstalled = isCwbInstalled(instanceDir);
  const hasSodiumExtra = hasModJarMatching(instanceDir, 'sodium-extra') || fs.existsSync(path.join(instanceDir, 'config', 'sodium-extra-options.json'));

  const num = (k: string, def: number) => {
    const v = parseFloat(String(map.get(k) ?? ''));
    return Number.isFinite(v) ? v : def;
  };
  const boolOpt = (k: string, def: boolean) => {
    if (!map.has(k)) return def;
    return String(map.get(k)).replace(/"/g, '').trim() === 'true';
  };
  const rawClouds = String(map.get('renderClouds') ?? DEFAULTS.renderClouds).replace(/"/g, '').trim();
  const renderClouds: CloudMode = rawClouds === 'true' || rawClouds === 'fast' || rawClouds === 'false' ? rawClouds : 'false';

  const det = se.detail_settings || {};
  const anim = se.animation_settings || {};
  const fog = se.render_settings?.fog_settings?.atmospheric || {};
  const extra = se.extra_settings || {};

  return {
    renderDistance: clamp(num('renderDistance', DEFAULTS.renderDistance), 4, 32),
    simulationDistance: clamp(num('simulationDistance', DEFAULTS.simulationDistance), 5, 16),
    maxFps: clamp(num('maxFps', DEFAULTS.maxFps), 30, 260),
    enableVsync: boolOpt('enableVsync', DEFAULTS.enableVsync),
    entityShadows: boolOpt('entityShadows', DEFAULTS.entityShadows),
    renderClouds,
    particles: clamp(num('particles', DEFAULTS.particles), 0, 2),
    biomeBlendRadius: clamp(num('biomeBlendRadius', DEFAULTS.biomeBlendRadius), 0, 7),
    mipmapLevels: clamp(num('mipmapLevels', DEFAULTS.mipmapLevels), 0, 4),
    fovDeg: clamp(70 + num('fov', 0.5) * 40, 60, 110),
    gammaPercent: clamp(num('gamma', 1.0) * 100, 0, 100),
    fullscreen: boolOpt('fullscreen', DEFAULTS.fullscreen),
    sky: typeof det.sky === 'boolean' ? det.sky : DEFAULTS.sky,
    sun: typeof det.sun === 'boolean' ? det.sun : DEFAULTS.sun,
    moon: typeof det.moon === 'boolean' ? det.moon : DEFAULTS.moon,
    stars: typeof det.stars === 'boolean' ? det.stars : DEFAULTS.stars,
    rainSnow: typeof det.rain_snow === 'boolean' ? det.rain_snow : DEFAULTS.rainSnow,
    skyColors: typeof det.sky_colors === 'boolean' ? det.sky_colors : DEFAULTS.skyColors,
    skyFog: typeof fog.affect_sky_fog === 'boolean' ? fog.affect_sky_fog : typeof fog.start_percent === 'number' ? fog.start_percent <= 120 : DEFAULTS.skyFog,
    cloudFog: typeof fog.affect_cloud_fog === 'boolean' ? fog.affect_cloud_fog : typeof fog.cloud_fog_percent === 'number' ? fog.cloud_fog_percent > 0 : DEFAULTS.cloudFog,
    animations: typeof anim.animation === 'boolean' ? anim.animation : DEFAULTS.animations,
    showFps: hasSodiumExtra
      ? (typeof extra.show_fps === 'boolean' ? extra.show_fps : DEFAULTS.showFps)
      : (typeof fp.enabled === 'boolean' ? fp.enabled : DEFAULTS.showFps),
    showFpsExtended: typeof extra.show_f_p_s_extended === 'boolean' ? extra.show_f_p_s_extended : DEFAULTS.showFpsExtended,
    showCoords: typeof extra.show_coords === 'boolean' ? extra.show_coords : DEFAULTS.showCoords,
    activeSkyFilename: getActiveSkyFromMap(instanceDir, map),
    skyboxifyInstalled: isSkyboxifyInstalled(instanceDir),
    skyboxifySmooth: sb.filteringMode ? sb.filteringMode === 'LINEAR' : false,
    skyboxifySunMoon: typeof sb.renderSunMoon === 'boolean' ? sb.renderSunMoon : true,
    timechangerInstalled: hasModJarMatching(instanceDir, 'timechanger'),
    timeEnabled: tc.timeEnabled,
    clientTime: tc.clientTime,
    weatherEnabled: tc.weatherEnabled,
    clientWeather: tc.clientWeather,
    cwbInstalled,
    cwbExclusive: cwbInstalled && String(cwb.fullscreenMode || '').toUpperCase() === 'EXCLUSIVE',
    bridgeInstalled: hasModJarMatching(instanceDir, 'moonweel-bridge'),
    bridgeLive: isBridgeLive(instanceDir)
  };
}

export function updateGameTweaks(instanceDir: string, partial: Partial<GameTweaks>): GameTweaks {
  fs.mkdirSync(path.join(instanceDir, 'config'), { recursive: true });
  const optPath = backupOptionsOnce(instanceDir);

  const parsed = parseOptionsMap(optPath);
  const setOpt = (k: string, val: string) => {
    if (!parsed.map.has(k)) parsed.order.push(k);
    parsed.map.set(k, val);
  };

  let optTouched = false;
  if (typeof partial.renderDistance === 'number') { setOpt('renderDistance', String(clamp(partial.renderDistance, 4, 32))); optTouched = true; }
  if (typeof partial.simulationDistance === 'number') { setOpt('simulationDistance', String(clamp(partial.simulationDistance, 5, 16))); optTouched = true; }
  if (typeof partial.maxFps === 'number') { setOpt('maxFps', String(clamp(partial.maxFps, 30, 260))); optTouched = true; }
  if (typeof partial.enableVsync === 'boolean') { setOpt('enableVsync', String(partial.enableVsync)); optTouched = true; }
  if (typeof partial.entityShadows === 'boolean') { setOpt('entityShadows', String(partial.entityShadows)); optTouched = true; }
  if (partial.renderClouds === 'false' || partial.renderClouds === 'fast' || partial.renderClouds === 'true') {
    setOpt('renderClouds', parsed.quotedClouds ? `"${partial.renderClouds}"` : partial.renderClouds);
    optTouched = true;
  }
  if (typeof partial.particles === 'number') { setOpt('particles', String(clamp(partial.particles, 0, 2))); optTouched = true; }
  if (typeof partial.biomeBlendRadius === 'number') { setOpt('biomeBlendRadius', String(clamp(partial.biomeBlendRadius, 0, 7))); optTouched = true; }
  if (typeof partial.mipmapLevels === 'number') { setOpt('mipmapLevels', String(clamp(partial.mipmapLevels, 0, 4))); optTouched = true; }
  if (typeof partial.entityDistanceScaling === 'number') { setOpt('entityDistanceScaling', Math.max(0.5, Math.min(5.0, partial.entityDistanceScaling)).toFixed(2)); optTouched = true; }
  if (typeof partial.weatherRadius === 'number') { setOpt('weatherRadius', String(clamp(partial.weatherRadius, 3, 10))); optTouched = true; }
  if (typeof partial.fovDeg === 'number') {
    const rawFov = ((clamp(partial.fovDeg, 60, 110) - 70) / 40).toFixed(2);
    setOpt('fov', rawFov);
    optTouched = true;
  }
  if (typeof partial.gammaPercent === 'number') {
    setOpt('gamma', (clamp(partial.gammaPercent, 0, 100) / 100).toFixed(2));
    optTouched = true;
  }
  if (typeof partial.fullscreen === 'boolean') {
    setOpt('fullscreen', String(partial.fullscreen));
    optTouched = true;
    if (isCwbInstalled(instanceDir)) {
      const cwbPath = path.join(instanceDir, 'config', 'cwb.json');
      const cur = readJsonObj(cwbPath);
      cur.fullscreenMode = partial.fullscreen ? 'BORDERLESS' : 'OFF';
      cur.preferredFullscreenMode = 'BORDERLESS';
      cur.borderlessFullscreenType = cur.borderlessFullscreenType || 'minecraft:windowed';
      cur.pauseOnLostFocusDuringMultiplayer = false;
      fs.writeFileSync(cwbPath, JSON.stringify(cur, null, 2) + '\n', 'utf8');
    }
  }

  if (optTouched) {
    writeOptionsMap(optPath, parsed);
  }

  // Update sodium-extra-options.json cleanly while preserving unrelated keys & eliminating duplicate FPS Display overlay
  const seKeys: (keyof GameTweaks)[] = ['sky', 'sun', 'moon', 'stars', 'rainSnow', 'skyColors', 'skyFog', 'cloudFog', 'animations', 'showFps', 'showFpsExtended', 'showCoords'];
  if (seKeys.some((k) => typeof partial[k] === 'boolean')) {
    const sePath = path.join(instanceDir, 'config', 'sodium-extra-options.json');
    const fpPath = path.join(instanceDir, 'config', 'fpsdisplay.json');
    const hasSodiumExtra = hasModJarMatching(instanceDir, 'sodium-extra') || fs.existsSync(sePath);
    const se = readJsonObj(sePath);
    se.detail_settings = se.detail_settings || {};
    se.animation_settings = se.animation_settings || {};
    se.render_settings = se.render_settings || {};
    se.render_settings.fog_settings = se.render_settings.fog_settings || {};
    se.render_settings.fog_settings.atmospheric = se.render_settings.fog_settings.atmospheric || {};
    se.extra_settings = se.extra_settings || {};

    if (typeof partial.sky === 'boolean') se.detail_settings.sky = partial.sky;
    if (typeof partial.sun === 'boolean') se.detail_settings.sun = partial.sun;
    if (typeof partial.moon === 'boolean') se.detail_settings.moon = partial.moon;
    if (typeof partial.stars === 'boolean') se.detail_settings.stars = partial.stars;
    if (typeof partial.rainSnow === 'boolean') se.detail_settings.rain_snow = partial.rainSnow;
    if (typeof partial.skyColors === 'boolean') se.detail_settings.sky_colors = partial.skyColors;
    if (typeof partial.skyFog === 'boolean') {
      se.render_settings.fog_settings.atmospheric.affect_sky_fog = partial.skyFog;
      se.render_settings.fog_settings.atmospheric.start_percent = partial.skyFog ? 100 : 300;
    }
    if (typeof partial.cloudFog === 'boolean') {
      se.render_settings.fog_settings.atmospheric.affect_cloud_fog = partial.cloudFog;
      se.render_settings.fog_settings.atmospheric.cloud_fog_percent = partial.cloudFog ? 100 : 0;
    }
    if (typeof partial.animations === 'boolean') se.animation_settings.animation = partial.animations;
    if (typeof partial.showFps === 'boolean') {
      se.extra_settings.show_fps = partial.showFps;
      if (fs.existsSync(fpPath)) {
        const fp = readJsonObj(fpPath);
        // Never leave both Sodium Extra AND FPS Display active overlapping in the corner
        fp.enabled = hasSodiumExtra ? false : partial.showFps;
        fs.writeFileSync(fpPath, JSON.stringify(fp, null, 2) + '\n', 'utf8');
      }
    }
    if (typeof partial.showFpsExtended === 'boolean') se.extra_settings.show_f_p_s_extended = partial.showFpsExtended;
    if (typeof partial.showCoords === 'boolean') se.extra_settings.show_coords = partial.showCoords;

    fs.writeFileSync(sePath, JSON.stringify(se, null, 2), 'utf8');
  }

  // Update skyboxify.json cleanly while preserving unrelated keys
  if (typeof partial.skyboxifySmooth === 'boolean' || typeof partial.skyboxifySunMoon === 'boolean') {
    const sbPath = path.join(instanceDir, 'config', 'skyboxify.json');
    const sb = readJsonObj(sbPath);
    if (typeof sb.enabled !== 'boolean') sb.enabled = true;
    if (typeof sb.renderSky !== 'boolean') sb.renderSky = true;
    if (typeof sb.renderStars !== 'boolean') sb.renderStars = false;
    if (typeof sb.showOverworldForUnknownDimension !== 'boolean') sb.showOverworldForUnknownDimension = true;
    if (typeof sb.debug !== 'boolean') sb.debug = false;
    if (typeof partial.skyboxifySmooth === 'boolean') {
      sb.filteringMode = partial.skyboxifySmooth ? 'LINEAR' : 'NEAREST';
    }
    if (typeof partial.skyboxifySunMoon === 'boolean') {
      sb.renderSunMoon = partial.skyboxifySunMoon;
    }
    fs.writeFileSync(sbPath, JSON.stringify(sb, null, 2), 'utf8');
  }

  // Update timechanger.properties cleanly
  if (
    typeof partial.timeEnabled === 'boolean' ||
    typeof partial.clientTime === 'number' ||
    typeof partial.weatherEnabled === 'boolean' ||
    partial.clientWeather === 'CLEAR' ||
    partial.clientWeather === 'RAIN' ||
    partial.clientWeather === 'THUNDER'
  ) {
    const tcPath = path.join(instanceDir, 'config', 'timechanger.properties');
    const cur = readTimeChangerProps(tcPath);
    if (typeof partial.timeEnabled === 'boolean') cur.timeEnabled = partial.timeEnabled;
    if (typeof partial.clientTime === 'number') cur.clientTime = clamp(partial.clientTime, 0, 24000);
    if (typeof partial.weatherEnabled === 'boolean') cur.weatherEnabled = partial.weatherEnabled;
    if (partial.clientWeather === 'CLEAR' || partial.clientWeather === 'RAIN' || partial.clientWeather === 'THUNDER') {
      cur.clientWeather = partial.clientWeather;
    }
    writeTimeChangerProps(tcPath, cur);
  }

  // Push differential patch directly to Moonweel Live Bridge inside the running Minecraft JVM (~200 ms apply)
  const livePatch: Record<string, unknown> = {};
  for (const [k, v] of Object.entries(partial)) {
    if (v !== undefined) livePatch[k] = v;
  }
  if (Object.keys(livePatch).length > 0) {
    try { writeLiveBridgePatch(instanceDir, livePatch); } catch {}
  }

  return readGameTweaks(instanceDir);
}

let cachedCatalog: { fetchedAt: number; skies: SkyCatalogEntry[] } | null = null;

function sanitizeSkyEntry(raw: any): SkyCatalogEntry | null {
  if (!raw || typeof raw !== 'object') return null;
  const id = String(raw.id || '').trim();
  const filename = String(raw.filename || '').trim();
  const url = String(raw.url || '').trim();
  const thumbUrl = String(raw.thumbUrl || '').trim();
  const sha256 = String(raw.sha256 || '').trim().toLowerCase();
  const sizeBytes = Number(raw.sizeBytes || 0);
  if (!SKY_ID_RE.test(id)) return null;
  if (!SKY_FILENAME_RE.test(filename)) return null;
  if (!url.startsWith(SKY_BASE_URL) || !thumbUrl.startsWith(SKY_BASE_URL)) return null;
  if (!SHA256_RE.test(sha256)) return null;
  if (!Number.isFinite(sizeBytes) || sizeBytes <= 0 || sizeBytes > MAX_SKY_ZIP_BYTES) return null;
  return {
    id,
    name: String(raw.name || id).slice(0, 40),
    tag: String(raw.tag || '').slice(0, 16),
    desc: String(raw.desc || '').slice(0, 120),
    filename,
    url,
    thumbUrl,
    sha256,
    sizeBytes: Math.round(sizeBytes),
    accent: typeof raw.accent === 'string' && /^#[0-9a-fA-F]{6}$/.test(raw.accent) ? raw.accent : '#38bdf8'
  };
}

export async function fetchSkyCatalog(appVersion: string, force = false): Promise<SkyCatalogEntry[]> {
  if (!force && cachedCatalog && Date.now() - cachedCatalog.fetchedAt < 5 * 60 * 1000) {
    return cachedCatalog.skies;
  }
  const ctrl = new AbortController();
  const timer = setTimeout(() => ctrl.abort(), 10000);
  try {
    const res = await fetch(`${SKY_CATALOG_URL}?t=${Math.floor(Date.now() / 60000)}`, {
      headers: { 'User-Agent': `MoonweelLauncher/${appVersion}` },
      signal: ctrl.signal
    });
    if (!res.ok) throw new Error(`HTTP ${res.status}`);
    const data: any = await res.json();
    const list = Array.isArray(data?.skies) ? data.skies.map(sanitizeSkyEntry).filter(Boolean) as SkyCatalogEntry[] : [];
    if (list.length > 0) {
      cachedCatalog = { fetchedAt: Date.now(), skies: list };
    }
    return list;
  } finally {
    clearTimeout(timer);
  }
}

function sha256File(filePath: string): string {
  const hash = crypto.createHash('sha256');
  hash.update(fs.readFileSync(filePath));
  return hash.digest('hex').toLowerCase();
}

export async function applyCustomSkyPack(
  instanceDir: string,
  skyId: string | null,
  appVersion: string
): Promise<{
  tweaks: GameTweaks;
  cleared: boolean;
  fromCache: boolean;
  filename: string | null;
  skyName: string | null;
  skyboxifyInstalled: boolean;
  downloadedFilenames: string[];
}> {
  fs.mkdirSync(path.join(instanceDir, 'config'), { recursive: true });
  const rpDir = path.join(instanceDir, 'resourcepacks');
  fs.mkdirSync(rpDir, { recursive: true });

  const optPath = backupOptionsOnce(instanceDir);
  const parsed = parseOptionsMap(optPath);
  const setOpt = (k: string, val: string) => {
    if (!parsed.map.has(k)) parsed.order.push(k);
    parsed.map.set(k, val);
  };

  if (!skyId) {
    const curPacks = parsePackList(parsed.map.get('resourcePacks'), ['vanilla']);
    const nextPacks = curPacks.filter((p) => !isMoonweelSkyEntry(p));
    setOpt('resourcePacks', JSON.stringify(nextPacks));
    if (parsed.map.has('incompatibleResourcePacks')) {
      const curInc = parsePackList(parsed.map.get('incompatibleResourcePacks'), []);
      setOpt('incompatibleResourcePacks', JSON.stringify(curInc.filter((p) => !isMoonweelSkyEntry(p))));
    }
    writeOptionsMap(optPath, parsed);

    const sbPath = path.join(instanceDir, 'config', 'skyboxify.json');
    if (fs.existsSync(sbPath)) {
      const sb = readJsonObj(sbPath);
      sb.renderSunMoon = true;
      fs.writeFileSync(sbPath, JSON.stringify(sb, null, 2), 'utf8');
    }

    try {
      writeLiveBridgePatch(instanceDir, { applySky: true, skyPack: '', skyboxifySunMoon: true });
    } catch {}

    return {
      tweaks: readGameTweaks(instanceDir),
      cleared: true,
      fromCache: true,
      filename: null,
      skyName: null,
      skyboxifyInstalled: isSkyboxifyInstalled(instanceDir),
      downloadedFilenames: listDownloadedSkyFilenames(instanceDir)
    };
  }

  const catalog = await fetchSkyCatalog(appVersion, false);
  const entry = catalog.find((s) => s.id === skyId);
  if (!entry) {
    throw new Error('Seçilen gökyüzü paketi katalogda bulunamadı.');
  }

  const dstPath = path.join(rpDir, entry.filename);
  const disabledPath = `${dstPath}.disabled`;
  if (fs.existsSync(disabledPath)) {
    try { fs.unlinkSync(disabledPath); } catch {}
  }

  let fromCache = false;
  if (fs.existsSync(dstPath)) {
    try {
      if (sha256File(dstPath) === entry.sha256) {
        fromCache = true;
      }
    } catch {}
  }

  if (!fromCache) {
    const ctrl = new AbortController();
    const timer = setTimeout(() => ctrl.abort(), 25000);
    let buf: Buffer;
    try {
      const res = await fetch(entry.url, {
        headers: { 'User-Agent': `MoonweelLauncher/${appVersion}` },
        signal: ctrl.signal
      });
      if (!res.ok) throw new Error(`Gökyüzü indirilemedi (HTTP ${res.status}).`);
      const ab = await res.arrayBuffer();
      if (ab.byteLength <= 0 || ab.byteLength > MAX_SKY_ZIP_BYTES) {
        throw new Error('Gökyüzü paketi boyutu geçersiz.');
      }
      buf = Buffer.from(ab);
    } finally {
      clearTimeout(timer);
    }
    const actualSha = crypto.createHash('sha256').update(buf).digest('hex').toLowerCase();
    if (actualSha !== entry.sha256) {
      throw new Error('Gökyüzü paketi doğrulama hatası (SHA-256 uyuşmuyor).');
    }
    const tmpPath = `${dstPath}.tmp`;
    fs.writeFileSync(tmpPath, buf);
    try {
      fs.renameSync(tmpPath, dstPath);
    } catch {
      // Fallback when existing target is replaced on Windows
      fs.copyFileSync(tmpPath, dstPath);
      try { fs.unlinkSync(tmpPath); } catch {}
    }
  }

  // Place new Moonweel sky pack at the top (end) of Minecraft resourcePacks while keeping user packs intact
  const curPacks = parsePackList(parsed.map.get('resourcePacks'), ['vanilla']);
  const nextPacks = curPacks.filter((p) => !isMoonweelSkyEntry(p));
  if (!nextPacks.includes('vanilla')) nextPacks.unshift('vanilla');
  nextPacks.push(`file/${entry.filename}`);
  setOpt('resourcePacks', JSON.stringify(nextPacks));

  if (parsed.map.has('incompatibleResourcePacks')) {
    const curInc = parsePackList(parsed.map.get('incompatibleResourcePacks'), []);
    setOpt('incompatibleResourcePacks', JSON.stringify(curInc.filter((p) => !isMoonweelSkyEntry(p))));
  }
  writeOptionsMap(optPath, parsed);

  // Ensure Sodium Extra sky rendering is turned ON
  const sePath = path.join(instanceDir, 'config', 'sodium-extra-options.json');
  const se = readJsonObj(sePath);
  se.detail_settings = se.detail_settings || {};
  se.detail_settings.sky = true;
  fs.writeFileSync(sePath, JSON.stringify(se, null, 2), 'utf8');

  // Configure Skyboxify for crisp smooth custom cubemap & suppress square vanilla sun/moon overlap
  const sbPath = path.join(instanceDir, 'config', 'skyboxify.json');
  const sb = readJsonObj(sbPath);
  sb.enabled = true;
  sb.renderSky = true;
  sb.renderSunMoon = false;
  sb.renderStars = false;
  sb.showOverworldForUnknownDimension = true;
  sb.filteringMode = 'LINEAR';
  if (typeof sb.debug !== 'boolean') sb.debug = false;
  fs.writeFileSync(sbPath, JSON.stringify(sb, null, 2), 'utf8');

  try {
    writeLiveBridgePatch(instanceDir, {
      applySky: true,
      skyPack: entry.filename,
      sky: true,
      skyboxifySmooth: true,
      skyboxifySunMoon: false
    });
  } catch {}

  return {
    tweaks: readGameTweaks(instanceDir),
    cleared: false,
    fromCache,
    filename: entry.filename,
    skyName: entry.name,
    skyboxifyInstalled: isSkyboxifyInstalled(instanceDir),
    downloadedFilenames: listDownloadedSkyFilenames(instanceDir)
  };
}
