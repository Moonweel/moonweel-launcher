import fs from 'node:fs';
import path from 'node:path';
import os from 'node:os';
import crypto from 'node:crypto';
import { ChildProcess, spawn } from 'node:child_process';
import AdmZip from 'adm-zip';
import {
  JVM_PRESETS,
  LauncherConfig,
  LoaderType,
  Profile,
  ensureInstanceStructure,
  getDataRoot,
  getInstanceDir,
  getSharedAssetsDir,
  getSharedLibrariesDir,
  getSharedVersionsDir,
  offlineUuid,
  saveConfig,
  writeFileAtomic
} from '../store';
import { getValidMicrosoftSession } from '../msAuth';
import {
  APP_VERSION,
  BlacklistPayload,
  endLauncherSession,
  fetchBlacklist,
  getBlacklistFast,
  heartbeatLauncherSession,
  startLauncherSession
} from '../apiClient';
import { BlockedModHit, ModScanResult, scanModsFolder } from './cheatScanner';
import { JavaInfo, detectExactOrCompatibleJavaAsync, installTemurinJava } from './javaManager';
import { installModrinthProject } from './modrinth';
import { deduplicateFpsConfig, syncActiveSkyPackIfOutdated } from '../gameTweaks';

const BRIDGE_JAR_NAME = 'moonweel-bridge-3.0.6.jar';

// The bridge jar is compiled against Minecraft 1.21.11 intermediary names (new render pipeline,
// input records, Matrix3x2f GUI stack). Loading it on any other version crashes vanilla screens.
const BRIDGE_MC_VERSION = '1.21.11';

function supportsLiveBridge(mcVersion: string): boolean {
  return mcVersion === BRIDGE_MC_VERSION;
}

function removeBridgeJars(instanceDir: string): void {
  try {
    const modsDir = path.join(instanceDir, 'mods');
    if (!fs.existsSync(modsDir)) return;
    for (const f of fs.readdirSync(modsDir)) {
      if (f.startsWith('moonweel-bridge-') && f.endsWith('.jar')) {
        try { fs.unlinkSync(path.join(modsDir, f)); } catch {}
      }
    }
  } catch {
    // Non-fatal
  }
}

/** One-time non-destructive disable of legacy threadtweak JAR (lowers worker thread priority to 1 on hybrid CPUs). */
function migrateLegacyThreadTweak(instanceDir: string, log: (line: string) => void): void {
  try {
    const cfgDir = path.join(instanceDir, 'config');
    const marker = path.join(cfgDir, '.mw-threadtweak-migrated');
    if (fs.existsSync(marker)) return;
    const modsDir = path.join(instanceDir, 'mods');
    if (!fs.existsSync(modsDir)) return;
    let disabledAny = false;
    for (const f of fs.readdirSync(modsDir)) {
      if (/^threadtweak.*\.jar$/i.test(f)) {
        const src = path.join(modsDir, f);
        const dst = `${src}.disabled`;
        if (!fs.existsSync(dst)) {
          fs.renameSync(src, dst);
          disabledAny = true;
          log(`[Moonweel] Hybrid işlemci FPS kararlılığı için ${f} devre dışı bırakıldı (Modlarım’dan geri açılabilir).`);
        }
      }
    }
    fs.mkdirSync(cfgDir, { recursive: true });
    fs.writeFileSync(marker, `${new Date().toISOString()} disabled=${disabledAny}\n`, 'utf8');
  } catch {
    // Non-fatal if jar is locked
  }
}

/** Auto-copy the bundled lightweight Moonweel Live Bridge Fabric mod so F8 tweaks apply instantaneously in-game. */
function ensureMoonweelBridgeMod(instanceDir: string, profile: Profile, log: (line: string) => void): void {
  if ((profile.loader !== 'fabric' && profile.loader !== 'quilt') || !supportsLiveBridge(profile.mcVersion)) {
    // Clean up bridge jars copied into incompatible profiles by older launcher builds
    removeBridgeJars(instanceDir);
    return;
  }
  const candidates = [
    path.join(process.resourcesPath || '', BRIDGE_JAR_NAME),
    path.join(__dirname, '..', '..', 'build', BRIDGE_JAR_NAME)
  ];
  const src = candidates.find((p) => p && fs.existsSync(p));
  if (!src) return;
  try {
    const modsDir = path.join(instanceDir, 'mods');
    fs.mkdirSync(modsDir, { recursive: true });
    // Remove older bridge versions if present
    for (const f of fs.readdirSync(modsDir)) {
      if (f.startsWith('moonweel-bridge-') && f.endsWith('.jar') && f !== BRIDGE_JAR_NAME) {
        try { fs.unlinkSync(path.join(modsDir, f)); } catch {}
      }
    }
    if (fs.existsSync(path.join(modsDir, `${BRIDGE_JAR_NAME}.disabled`))) {
      return; // Respect manual disable
    }
    const dst = path.join(modsDir, BRIDGE_JAR_NAME);
    const srcSize = fs.statSync(src).size;
    if (!fs.existsSync(dst) || fs.statSync(dst).size !== srcSize) {
      fs.copyFileSync(src, dst);
      log(`[Moonweel] Anlık F9 köprüsü (${BRIDGE_JAR_NAME}) profile eklendi.`);
    }
  } catch {
    // Non-fatal if jar is locked
  }
}

const MOJANG_MANIFEST = 'https://piston-meta.mojang.com/mc/game/version_manifest_v2.json';
const FABRIC_META = 'https://meta.fabricmc.net/v2';
const QUILT_META = 'https://meta.quiltmc.org/v3';
const NEOFORGE_VERSIONS_API = 'https://maven.neoforged.net/api/maven/versions/releases/net/neoforged/neoforge';
const FORGE_PROMOS_API = 'https://files.minecraftforge.net/net/minecraftforge/forge/promotions_slim.json';
const RESOURCES_BASE = 'https://resources.download.minecraft.net';
const USER_AGENT = `MoonweelLauncher/${APP_VERSION} (moonweel.net)`;

let cachedManifest: { fetchedAt: number; versions: { id: string; type: string; releaseTime: string; url: string }[] } | null = null;

export async function fetchMinecraftVersions(includeSnapshots = false): Promise<{ id: string; type: string }[]> {
  if (!cachedManifest || Date.now() - cachedManifest.fetchedAt > 10 * 60 * 1000) {
    try {
      const data: any = await fetchJson(MOJANG_MANIFEST, 12000);
      if (Array.isArray(data?.versions)) {
        cachedManifest = { fetchedAt: Date.now(), versions: data.versions };
      }
    } catch {
      if (!cachedManifest) {
        return ['1.21.11', '1.21.8', '1.21.5', '1.21.4', '1.21.1', '1.20.4', '1.20.1', '1.19.4', '1.18.2', '1.16.5', '1.12.2', '1.8.9'].map(
          (id) => ({ id, type: 'release' })
        );
      }
    }
  }
  return cachedManifest!.versions
    .filter((v) => v.type === 'release' || (includeSnapshots && v.type === 'snapshot'))
    .map((v) => ({ id: v.id, type: v.type }));
}

function neoForgePrefixForMc(mcVersion: string): string {
  const parts = mcVersion.split('.');
  if (parts[0] === '1' && parts.length >= 2) {
    const minor = parts[1];
    const patch = parts[2] || '0';
    return `${minor}.${patch}.`;
  }
  return `${mcVersion}.`;
}

export async function fetchLoaderVersions(loader: LoaderType, mcVersion: string): Promise<string[]> {
  if (loader === 'vanilla') return [];
  try {
    if (loader === 'fabric') {
      const list: any[] = await fetchJson(`${FABRIC_META}/versions/loader/${encodeURIComponent(mcVersion)}`, 10000);
      return Array.isArray(list) ? list.slice(0, 20).map((x) => String(x.loader?.version || '')).filter(Boolean) : [];
    }
    if (loader === 'quilt') {
      const list: any[] = await fetchJson(`${QUILT_META}/versions/loader/${encodeURIComponent(mcVersion)}`, 10000);
      return Array.isArray(list) ? list.slice(0, 20).map((x) => String(x.loader?.version || '')).filter(Boolean) : [];
    }
    if (loader === 'neoforge') {
      const data: any = await fetchJson(NEOFORGE_VERSIONS_API, 12000);
      const prefix = neoForgePrefixForMc(mcVersion);
      const matched = (data?.versions || []).filter((v: string) => typeof v === 'string' && v.startsWith(prefix));
      return matched.reverse().slice(0, 20);
    }
    if (loader === 'forge') {
      const data: any = await fetchJson(FORGE_PROMOS_API, 10000);
      const promos = data?.promos || {};
      const out: string[] = [];
      if (promos[`${mcVersion}-recommended`]) out.push(String(promos[`${mcVersion}-recommended`]));
      if (promos[`${mcVersion}-latest`] && !out.includes(String(promos[`${mcVersion}-latest`]))) {
        out.push(String(promos[`${mcVersion}-latest`]));
      }
      return out;
    }
  } catch {
    return [];
  }
  return [];
}

function supportsQuickPlay(mcVersion: string): boolean {
  const parts = mcVersion.split('.').map((x) => parseInt(x, 10) || 0);
  if (parts[0] >= 2) return true; // 26.x+
  return parts[0] === 1 && parts[1] >= 20;
}

/** Seed servers.dat once (only if missing) so Multiplayer menu lists Moonweel Network alongside any user servers. */
function ensureDefaultServersDat(instanceDir: string): void {
  const target = path.join(instanceDir, 'servers.dat');
  if (fs.existsSync(target)) return;
  try {
    const strBytes = (s: string) => {
      const b = Buffer.from(s, 'utf8');
      const len = Buffer.alloc(2);
      len.writeUInt16BE(b.length, 0);
      return Buffer.concat([len, b]);
    };
    const tagStr = (name: string, val: string) => Buffer.concat([Buffer.from([0x08]), strBytes(name), strBytes(val)]);
    const tagByte = (name: string, val: number) => Buffer.concat([Buffer.from([0x01]), strBytes(name), Buffer.from([val & 0xff])]);
    const count = Buffer.alloc(4);
    count.writeInt32BE(1, 0);
    const nbt = Buffer.concat([
      Buffer.from([0x0a, 0x00, 0x00]), // root TAG_Compound ""
      Buffer.from([0x09]),             // TAG_List
      strBytes('servers'),
      Buffer.from([0x0a]),             // element type TAG_Compound
      count,
      tagStr('name', 'Moonweel Network'),
      tagStr('ip', 'moonweel.net'),
      tagByte('acceptTextures', 1),
      Buffer.from([0x00]),             // end entry compound
      Buffer.from([0x00])              // end root compound
    ]);
    fs.writeFileSync(target, nbt);
  } catch {
    // Non-fatal
  }
}

/** Ensure Cubes Without Borders is available & defaults to Borderless fullscreen so F8 opens above fullscreen Minecraft. */
async function ensureBorderlessOverlaySupport(
  instanceDir: string,
  profile: Profile,
  wantsFullscreen: boolean,
  blacklist: any,
  log: (line: string) => void
): Promise<void> {
  if (profile.loader !== 'fabric' && profile.loader !== 'quilt' && profile.loader !== 'neoforge' && profile.loader !== 'forge') {
    return;
  }
  const modsDir = path.join(instanceDir, 'mods');
  fs.mkdirSync(modsDir, { recursive: true });
  const hasAnyCwb = (() => {
    try {
      return fs.readdirSync(modsDir).some((f) => {
        const low = f.toLowerCase();
        return (
          (low.endsWith('.jar') || low.endsWith('.jar.disabled')) &&
          (low.startsWith('cwb-') || low.includes('cubes-without-borders'))
        );
      });
    } catch {
      return false;
    }
  })();

  if (!hasAnyCwb) {
    try {
      const timeout = new Promise<null>((resolve) => setTimeout(() => resolve(null), 7500));
      const res = await Promise.race([
        installModrinthProject({
          projectIdOrSlug: 'cubes-without-borders',
          projectType: 'mod',
          instanceDir,
          mcVersion: profile.mcVersion,
          loader: profile.loader,
          crossMinor: false,
          blacklist
        }),
        timeout
      ]);
      if (res && res.installed.length > 0) {
        log(`[Moonweel] Çerçevesiz tam ekran (Cubes Without Borders) eklendi — F9 oyun üstünde açılır.`);
      }
    } catch {
      // Non-fatal if offline or unsupported on older MC version
    }
  }

  // Only configure active CWB (respect user if they manually disabled the JAR)
  const hasEnabledCwb = (() => {
    try {
      return fs.readdirSync(modsDir).some((f) => {
        const low = f.toLowerCase();
        return low.endsWith('.jar') && (low.startsWith('cwb-') || low.includes('cubes-without-borders'));
      });
    } catch {
      return false;
    }
  })();
  if (!hasEnabledCwb) return;

  const cfgDir = path.join(instanceDir, 'config');
  fs.mkdirSync(cfgDir, { recursive: true });
  const cwbPath = path.join(cfgDir, 'cwb.json');
  const optPath = path.join(instanceDir, 'options.txt');
  let optRaw = '';
  let optFs = wantsFullscreen;
  try {
    if (fs.existsSync(optPath)) {
      optRaw = fs.readFileSync(optPath, 'utf8');
      if (/^fullscreen:\s*true\s*$/m.test(optRaw)) optFs = true;
    }
  } catch {}
  if (!fs.existsSync(cwbPath)) {
    try {
      fs.writeFileSync(
        cwbPath,
        JSON.stringify(
          {
            fullscreenMode: optFs ? 'BORDERLESS' : 'OFF',
            preferredFullscreenMode: 'BORDERLESS',
            borderlessFullscreenType: 'minecraft:windowed',
            pauseOnLostFocusDuringMultiplayer: false
          },
          null,
          2
        ) + '\n',
        'utf8'
      );
    } catch {}
  } else {
    try {
      const cur = JSON.parse(fs.readFileSync(cwbPath, 'utf8')) || {};
      const mode = String(cur.fullscreenMode || 'OFF').toUpperCase();
      let dirty = false;
      if (String(cur.preferredFullscreenMode || '').toUpperCase() !== 'BORDERLESS') {
        cur.preferredFullscreenMode = 'BORDERLESS';
        dirty = true;
      }
      if (mode === 'EXCLUSIVE' || (mode === 'OFF' && optFs)) {
        cur.fullscreenMode = 'BORDERLESS';
        cur.borderlessFullscreenType = cur.borderlessFullscreenType || 'minecraft:windowed';
        dirty = true;
      }
      if (dirty) {
        fs.writeFileSync(cwbPath, JSON.stringify(cur, null, 2) + '\n', 'utf8');
      }
    } catch {}
  }
  if (optRaw && /^fullscreen:\s*true\s*$/m.test(optRaw)) {
    try {
      fs.writeFileSync(optPath, optRaw.replace(/^fullscreen:\s*true\s*$/m, 'fullscreen:false'), 'utf8');
    } catch {}
  }
}

function runHeadlessInstaller(javaInfo: JavaInfo, installerJar: string, dataRoot: string, onLine: (l: string) => void): Promise<void> {
  const javaExe = javaInfo.path.toLowerCase().endsWith('javaw.exe') && fs.existsSync(javaInfo.path.slice(0, -9) + 'java.exe')
    ? javaInfo.path.slice(0, -9) + 'java.exe'
    : javaInfo.path;
  const stub = path.join(dataRoot, 'launcher_profiles.json');
  if (!fs.existsSync(stub)) {
    fs.writeFileSync(stub, JSON.stringify({ profiles: {}, selectedProfile: '' }, null, 2), 'utf8');
  }
  return new Promise((resolve, reject) => {
    const child = spawn(javaExe, ['-jar', installerJar, '--installClient', dataRoot], {
      cwd: dataRoot,
      windowsHide: true,
      stdio: ['ignore', 'pipe', 'pipe']
    });
    const timer = setTimeout(() => {
      try { child.kill(); } catch {}
      reject(new Error('Mod yükleyici kurulumu zaman aşımına uğradı (5 dk).'));
    }, 300_000);
    let tail = '';
    const onData = (buf: Buffer) => {
      const txt = buf.toString('utf8');
      tail = (tail + txt).slice(-600);
      const line = txt.split(/\r?\n/).map((s) => s.trim()).filter(Boolean).pop();
      if (line) onLine(line);
    };
    child.stdout?.on('data', onData);
    child.stderr?.on('data', onData);
    child.on('error', (err) => {
      clearTimeout(timer);
      reject(err);
    });
    child.on('close', (code) => {
      clearTimeout(timer);
      if (code === 0) resolve();
      else reject(new Error(`Yükleyici hata koduyla kapandı (${code}). ${tail.slice(-180)}`));
    });
  });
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

export interface RunningInstanceInfo {
  profileId: string;
  username: string;
  startedAt: number;
  sessionId: string | null;
  pid: number | undefined;
}

export interface LaunchCallbacks {
  onProgress: (p: LaunchProgress) => void;
  onLog: (entry: LogEntry) => void;
  onStateChange: () => void;
}

export interface LaunchResult {
  ok: boolean;
  error?: string;
  blockedMods?: BlockedModHit[];
  sessionId?: string | null;
}

interface ActiveProcess {
  info: RunningInstanceInfo;
  child: ChildProcess;
  heartbeatTimer: NodeJS.Timeout | null;
}

const activeProcesses = new Map<string, ActiveProcess>();
const launchingProfiles = new Set<string>();
const logBuffers = new Map<string, LogEntry[]>();
const MAX_LOG_LINES = 800;

export function getRunningInstances(): RunningInstanceInfo[] {
  return Array.from(activeProcesses.values()).map((a) => a.info);
}

export function getLaunchingProfileIds(): string[] {
  return Array.from(launchingProfiles);
}

const VALID_DYNAMIC_FPS_STATES = new Set(['focused', 'hovered', 'unfocused', 'invisible', 'unplugged', 'abandoned']);

/**
 * Unconditionally heal config/dynamic_fps.json before every launch.
 * Dynamic FPS 3.x uses PowerState.INVISIBLE (not MINIMIZED); any invalid enum key crashes Minecraft on startup.
 */
function healDynamicFpsConfig(instanceDir: string): void {
  try {
    const dfPath = path.join(instanceDir, 'config', 'dynamic_fps.json');
    if (!fs.existsSync(dfPath)) return;
    const raw = fs.readFileSync(dfPath, 'utf8').replace(/^\uFEFF/, '');
    const df = JSON.parse(raw || '{}');
    if (!df || typeof df !== 'object') return;
    let dirty = false;
    if (df.states && typeof df.states === 'object') {
      if ('minimized' in df.states) {
        if (!df.states.invisible && df.states.minimized && typeof df.states.minimized === 'object') {
          df.states.invisible = df.states.minimized;
        }
        delete df.states.minimized;
        dirty = true;
      }
      for (const k of Object.keys(df.states)) {
        if (!VALID_DYNAMIC_FPS_STATES.has(k.toLowerCase())) {
          delete df.states[k];
          dirty = true;
        }
      }
    }
    if (dirty) {
      fs.writeFileSync(dfPath, JSON.stringify(df, null, 2) + '\n', 'utf8');
    }
  } catch {
    try {
      fs.unlinkSync(path.join(instanceDir, 'config', 'dynamic_fps.json'));
    } catch {}
  }
}

/** Tune MoreCulling, EntityCulling and Sodium Extra configs safely without hiding PvP player nametags. */
export function applyUltraFpsModConfigs(instanceDir: string): void {
  const cfgDir = path.join(instanceDir, 'config');
  if (!fs.existsSync(cfgDir)) return;
  const backupOnce = (filePath: string) => {
    const bak = `${filePath}.pre-fps-bak`;
    if (fs.existsSync(filePath) && !fs.existsSync(bak)) {
      try { fs.copyFileSync(filePath, bak); } catch {}
    }
  };
  try {
    const mcPath = path.join(cfgDir, 'moreculling.toml');
    if (fs.existsSync(mcPath)) {
      backupOnce(mcPath);
      let mc = fs.readFileSync(mcPath, 'utf8').replace(/^\uFEFF/, '');
      mc = mc.replace(/^leavesCullingMode\s*=.*$/m, 'leavesCullingMode = "DEPTH"');
      mc = mc.replace(/^leavesCullingAmount\s*=.*$/m, 'leavesCullingAmount = 1');
      mc = mc.replace(/^endGatewayCulling\s*=.*$/m, 'endGatewayCulling = true');
      mc = mc.replace(/^includeMangroveRoots\s*=.*$/m, 'includeMangroveRoots = true');
      mc = mc.replace(/^useCustomItemFrameRenderer\s*=.*$/m, 'useCustomItemFrameRenderer = true');
      mc = mc.replace(/^itemFrameMapCulling\s*=.*$/m, 'itemFrameMapCulling = true');
      mc = mc.replace(/^paintingCulling\s*=.*$/m, 'paintingCulling = true');
      mc = mc.replace(/^useBlockStateCulling\s*=.*$/m, 'useBlockStateCulling = true');
      fs.writeFileSync(mcPath, mc, 'utf8');
    }
  } catch {}
  try {
    const ecPath = path.join(cfgDir, 'entityculling.json');
    if (fs.existsSync(ecPath)) {
      backupOnce(ecPath);
      const ec = JSON.parse(fs.readFileSync(ecPath, 'utf8').replace(/^\uFEFF/, ''));
      ec.tracingDistance = 48;
      ec.sleepDelay = 5;
      ec.tickCulling = true;
      ec.skipBlockEntityCulling = false;
      fs.writeFileSync(ecPath, JSON.stringify(ec, null, 2) + '\n', 'utf8');
    }
  } catch {}
  try {
    const sePath = path.join(cfgDir, 'sodium-extra-options.json');
    if (fs.existsSync(sePath)) {
      const se = JSON.parse(fs.readFileSync(sePath, 'utf8').replace(/^\uFEFF/, ''));
      se.detail_settings = se.detail_settings || {};
      se.detail_settings.rain_snow = false;
      se.render_settings = se.render_settings || {};
      se.render_settings.limit_beacon_beam_height = true;
      se.render_settings.fog_settings = se.render_settings.fog_settings || {};
      se.render_settings.fog_settings.atmospheric = se.render_settings.fog_settings.atmospheric || {};
      se.render_settings.fog_settings.atmospheric.affect_sky_fog = false;
      se.render_settings.fog_settings.atmospheric.start_percent = 300;
      se.render_settings.fog_settings.atmospheric.affect_cloud_fog = false;
      se.render_settings.fog_settings.atmospheric.cloud_fog_percent = 0;
      se.particle_settings = se.particle_settings || {};
      se.particle_settings.rain_splash = false;
      se.particle_settings.block_breaking = false;
      se.particle_settings.bubble = false;
      se.particle_settings.water_drip = false;
      se.particle_settings.smoke = false;
      se.animation_settings = se.animation_settings || {};
      se.animation_settings.sculk_sensor = false;
      se.extra_settings = se.extra_settings || {};
      se.extra_settings.recipe_toast = false;
      se.extra_settings.tutorial_toast = false;
      fs.writeFileSync(sePath, JSON.stringify(se, null, 2) + '\n', 'utf8');
    }
  } catch {}
  try {
    const ifPath = path.join(cfgDir, 'immediatelyfast.json');
    if (fs.existsSync(ifPath)) {
      backupOnce(ifPath);
      const ifc = JSON.parse(fs.readFileSync(ifPath, 'utf8').replace(/^\uFEFF/, ''));
      ifc.enhanced_batching = true;
      ifc.font_atlas_resizing = true;
      if (Number(ifc.font_atlas_size || 0) < 2048) ifc.font_atlas_size = 2048;
      ifc.skip_text_translucency_sorting = true;
      ifc.fast_text_lookup = true;
      ifc.avoid_redundant_framebuffer_switching = true;
      ifc.experimental_sign_text_buffering = true;
      ifc.hud_batching = true;
      ifc.map_atlas_generation = true;
      fs.writeFileSync(ifPath, JSON.stringify(ifc, null, 2) + '\n', 'utf8');
    }
  } catch {}
  try {
    const soPath = path.join(cfgDir, 'sodium-options.json');
    if (fs.existsSync(soPath)) {
      backupOnce(soPath);
      const so = JSON.parse(fs.readFileSync(soPath, 'utf8').replace(/^\uFEFF/, ''));
      const optimalChunkThreads = Math.max(2, Math.min(8, Math.floor(os.cpus().length / 2)));
      so.performance = so.performance || {};
      if (!so.performance.chunk_builder_threads || Number(so.performance.chunk_builder_threads) === 0) {
        so.performance.chunk_builder_threads = optimalChunkThreads;
      }
      so.performance.chunk_build_defer_mode = 'ALWAYS';
      so.performance.animate_only_visible_textures = true;
      so.performance.use_entity_culling = true;
      so.performance.use_fog_occlusion = true;
      so.performance.use_block_face_culling = true;
      so.performance.use_no_error_g_l_context = true;
      so.advanced = so.advanced || {};
      so.advanced.enable_memory_tracing = false;
      so.advanced.use_advanced_staging_buffers = true;
      so.advanced.cpu_render_ahead_limit = 3;
      so.quality = so.quality || {};
      so.quality.leaves_quality = 'FAST';
      so.quality.weather_quality = 'FAST';
      so.quality.enable_vignette = false;
      so.quality.chunk_fade_in_duration = 0;
      fs.writeFileSync(soPath, JSON.stringify(so, null, 2) + '\n', 'utf8');
    }
  } catch {}
  try {
    // Ensure Dynamic FPS never throttles hovered windowed gameplay and only uses valid PowerState keys
    const dfPath = path.join(cfgDir, 'dynamic_fps.json');
    if (fs.existsSync(dfPath)) {
      const df = JSON.parse(fs.readFileSync(dfPath, 'utf8').replace(/^\uFEFF/, '') || '{}');
      df.states = df.states || {};
      delete df.states.minimized;
      df.states.hovered = { ...(df.states.hovered || {}), frame_rate_target: 0 };
      df.states.invisible = { ...(df.states.invisible || {}), frame_rate_target: 15 };
      fs.writeFileSync(dfPath, JSON.stringify(df, null, 2) + '\n', 'utf8');
    }
  } catch {}
  try {
    const boPath = path.join(cfgDir, 'badoptimizations.txt');
    if (fs.existsSync(boPath)) {
      let bo = fs.readFileSync(boPath, 'utf8').replace(/^\uFEFF/, '');
      if (/^log_config:\s*true$/m.test(bo)) {
        bo = bo.replace(/^log_config:\s*true$/m, 'log_config: false');
        fs.writeFileSync(boPath, bo, 'utf8');
      }
    }
  } catch {}
}

const gpuPrefAppliedPaths = new Set<string>();
function ensureWindowsHighPerfGpu(exePath: string): void {
  if (process.platform !== 'win32' || !exePath) return;
  const key = exePath.toLowerCase();
  if (gpuPrefAppliedPaths.has(key)) return;
  gpuPrefAppliedPaths.add(key);
  try {
    const child = spawn(
      'reg',
      ['add', 'HKCU\\Software\\Microsoft\\DirectX\\UserGpuPreferences', '/v', exePath, '/t', 'REG_SZ', '/d', 'GpuPreference=2;', '/f'],
      { windowsHide: true, stdio: 'ignore' }
    );
    child.unref();
  } catch {}
}

/** Write competitive high-FPS defaults (including MC 1.21.11 rendering keys) while keeping packs, keybinds, FOV, volume and sensitivity untouched. */
export function applyUltraFpsOptions(instanceDir: string): { ok: boolean; updatedKeys: number; backupCreated: boolean } {
  fs.mkdirSync(instanceDir, { recursive: true });
  const optPath = path.join(instanceDir, 'options.txt');
  const origBak = path.join(instanceDir, 'options.txt.original.bak');
  const lastBak = path.join(instanceDir, 'options.txt.bak');
  let backupCreated = false;
  const map = new Map<string, string>();
  const order: string[] = [];

  if (fs.existsSync(optPath)) {
    const raw = fs.readFileSync(optPath, 'utf8').replace(/^\uFEFF/, '');
    if (!fs.existsSync(origBak)) fs.writeFileSync(origBak, raw, 'utf8');
    fs.writeFileSync(lastBak, raw, 'utf8');
    backupCreated = true;
    for (const line of raw.split(/\r?\n/)) {
      const idx = line.indexOf(':');
      if (idx > 0) {
        const k = line.slice(0, idx);
        const v = line.slice(idx + 1);
        if (!map.has(k)) order.push(k);
        map.set(k, v);
      }
    }
  }

  const preset: Record<string, string> = {
    graphicsPreset: '"custom"',
    improvedTransparency: 'false',
    cutoutLeaves: 'false',
    vignette: 'false',
    textureFiltering: '0',
    maxAnisotropyBit: '0',
    chunkSectionFadeInTime: '0.0',
    weatherRadius: '3',
    menuBackgroundBlurriness: '0',
    renderDistance: '8',
    simulationDistance: '5',
    entityDistanceScaling: '0.5',
    enableVsync: 'false',
    maxFps: '260',
    particles: '2',
    ao: 'false',
    renderClouds: '"false"',
    biomeBlendRadius: '0',
    mipmapLevels: '0',
    entityShadows: 'false',
    bobView: 'false',
    prioritizeChunkUpdates: '0',
    inactivityFpsLimit: '"minimized"',
    syncChunkWrites: 'false'
  };
  if (map.has('graphicsMode')) {
    preset.graphicsMode = '0';
  }

  let updatedKeys = 0;
  for (const [k, v] of Object.entries(preset)) {
    if (!map.has(k)) order.push(k);
    if (map.get(k) !== v) updatedKeys++;
    map.set(k, v);
  }

  const content = order.map((k) => `${k}:${map.get(k)}`).join('\n') + '\n';
  fs.writeFileSync(optPath, content, 'utf8');
  applyUltraFpsModConfigs(instanceDir);
  return { ok: true, updatedKeys, backupCreated };
}

export function getProfileLogs(profileId: string): LogEntry[] {
  return logBuffers.get(profileId) || [];
}

function pushLog(cb: LaunchCallbacks, profileId: string, line: string, forcedLevel?: 'info' | 'warn' | 'error') {
  const trimmed = line.replace(/\r$/, '');
  if (!trimmed) return;
  let level: 'info' | 'warn' | 'error' = forcedLevel || 'info';
  if (!forcedLevel) {
    if (/\/ERROR\]|Exception|FATAL|\[STDERR\]/i.test(trimmed)) level = 'error';
    else if (/\/WARN\]/i.test(trimmed)) level = 'warn';
  }
  const entry: LogEntry = { profileId, line: trimmed, level, ts: Date.now() };
  let buf = logBuffers.get(profileId);
  if (!buf) {
    buf = [];
    logBuffers.set(profileId, buf);
  }
  buf.push(entry);
  if (buf.length > MAX_LOG_LINES) {
    buf.splice(0, buf.length - MAX_LOG_LINES);
  }
  cb.onLog(entry);
}

export function stopInstance(profileId: string): boolean {
  const proc = activeProcesses.get(profileId);
  if (!proc) return false;
  try {
    proc.child.kill();
    setTimeout(() => {
      if (activeProcesses.has(profileId) && proc.child.pid) {
        try {
          process.kill(proc.child.pid, 'SIGKILL');
        } catch {
          // Process already exited
        }
      }
    }, 3500);
    return true;
  } catch {
    return false;
  }
}

export async function shutdownAllSessions(hwid: string): Promise<void> {
  const tasks: Promise<unknown>[] = [];
  for (const proc of activeProcesses.values()) {
    if (proc.heartbeatTimer) clearInterval(proc.heartbeatTimer);
    if (proc.info.sessionId) {
      tasks.push(endLauncherSession(proc.info.sessionId, hwid).catch(() => {}));
    }
  }
  await Promise.race([Promise.all(tasks), new Promise((r) => setTimeout(r, 2000))]);
}

async function fetchJson<T>(url: string, timeoutMs = 15000): Promise<T> {
  let lastErr: unknown;
  for (let attempt = 1; attempt <= 3; attempt++) {
    const ctrl = new AbortController();
    const timer = setTimeout(() => ctrl.abort(), timeoutMs);
    try {
      const res = await fetch(url, { headers: { 'User-Agent': USER_AGENT }, signal: ctrl.signal });
      if (!res.ok) throw new Error(`HTTP ${res.status} (${url})`);
      return (await res.json()) as T;
    } catch (err) {
      lastErr = err;
      if (attempt < 3) await new Promise((r) => setTimeout(r, attempt * 600));
    } finally {
      clearTimeout(timer);
    }
  }
  throw lastErr;
}

interface DownloadTask {
  url: string;
  dest: string;
  size?: number;
  sha1?: string;
}

function isFileValidFast(task: DownloadTask): boolean {
  try {
    const stat = fs.statSync(task.dest);
    if (!stat.isFile()) return false;
    if (typeof task.size === 'number' && task.size > 0) {
      return stat.size === task.size;
    }
    return stat.size > 0;
  } catch {
    return false;
  }
}

async function downloadFile(task: DownloadTask): Promise<void> {
  if (isFileValidFast(task)) return;
  fs.mkdirSync(path.dirname(task.dest), { recursive: true });
  const part = `${task.dest}.${process.pid}.${Math.random().toString(16).slice(2, 8)}.part`;

  let lastErr: unknown;
  for (let attempt = 1; attempt <= 3; attempt++) {
    // Idle timeout (resets on every chunk) instead of a fixed 45 s for the whole body:
    // slow connections can finish large files (client.jar ~30 MB), dead connections still abort.
    const ctrl = new AbortController();
    const IDLE_MS = 30000;
    let timer: NodeJS.Timeout = setTimeout(() => ctrl.abort(), IDLE_MS);
    const bump = () => {
      clearTimeout(timer);
      timer = setTimeout(() => ctrl.abort(), IDLE_MS);
    };
    try {
      const res = await fetch(task.url, { headers: { 'User-Agent': USER_AGENT }, signal: ctrl.signal });
      if (!res.ok || !res.body) throw new Error(`HTTP ${res.status}`);
      const hash = task.sha1 ? crypto.createHash('sha1') : null;
      const out = fs.createWriteStream(part);
      let writeErr: unknown = null;
      out.on('error', (e) => {
        writeErr = e;
        ctrl.abort();
      });
      try {
        const reader = (res.body as any).getReader();
        for (;;) {
          const { done, value } = await reader.read();
          if (done) break;
          bump();
          const chunk = Buffer.from(value);
          hash?.update(chunk);
          if (!out.write(chunk)) {
            await new Promise<void>((resolve) => {
              out.once('drain', () => resolve());
              out.once('error', () => resolve());
            });
          }
          if (writeErr) throw writeErr;
        }
      } finally {
        await new Promise<void>((resolve) => out.end(() => resolve()));
      }
      if (writeErr) throw writeErr;
      if (hash && task.sha1) {
        const actual = hash.digest('hex');
        if (actual.toLowerCase() !== task.sha1.toLowerCase()) {
          throw new Error(`SHA-1 uyuşmazlığı (${path.basename(task.dest)})`);
        }
      }
      fs.renameSync(part, task.dest);
      return;
    } catch (err) {
      lastErr = ctrl.signal.aborted ? new Error('bağlantı 30 sn boyunca durdu (zaman aşımı)') : err;
      try {
        if (fs.existsSync(part)) fs.unlinkSync(part);
      } catch {}
      if (attempt < 3) await new Promise((r) => setTimeout(r, attempt * 700));
    } finally {
      clearTimeout(timer);
    }
  }
  throw new Error(`${path.basename(task.dest)} indirilemedi: ${String((lastErr as any)?.message || lastErr)}`);
}

async function runPool(
  tasks: DownloadTask[],
  concurrency: number,
  onStep: (done: number, total: number) => void
): Promise<void> {
  const pending = tasks.filter((t) => !isFileValidFast(t));
  const total = pending.length;
  if (total === 0) {
    onStep(1, 1);
    return;
  }
  let idx = 0;
  let done = 0;
  let lastEmit = 0;

  const workers = Array.from({ length: Math.min(concurrency, total) }, async () => {
    while (idx < total) {
      const current = pending[idx++];
      await downloadFile(current);
      done++;
      const now = Date.now();
      if (done === total || now - lastEmit >= 120) {
        lastEmit = now;
        onStep(done, total);
      }
    }
  });
  await Promise.all(workers);
}

function rulesAllow(rules: any[] | undefined, features: Record<string, boolean> = {}): boolean {
  if (!Array.isArray(rules) || rules.length === 0) return true;
  let allowed = false;
  const hostArch = process.arch === 'arm64' ? 'arm64' : process.arch === 'ia32' ? 'x86' : 'x64';
  const osVer = os.release();

  for (const rule of rules) {
    let matches = true;
    if (rule.os) {
      if (rule.os.name && rule.os.name !== 'windows') matches = false;
      if (rule.os.arch) {
        const reqArch = String(rule.os.arch).toLowerCase();
        if (reqArch === 'x86' && hostArch !== 'x86') matches = false;
        if (reqArch === 'arm64' && hostArch !== 'arm64') matches = false;
        if ((reqArch === 'x64' || reqArch === 'amd64') && hostArch !== 'x64') matches = false;
      }
      if (rule.os.version) {
        try {
          if (!new RegExp(rule.os.version).test(osVer)) matches = false;
        } catch {
          // Ignore malformed regex
        }
      }
    }
    if (rule.features && typeof rule.features === 'object') {
      for (const [fk, fv] of Object.entries(rule.features)) {
        if (Boolean(features[fk]) !== Boolean(fv)) {
          matches = false;
          break;
        }
      }
    }
    if (matches) {
      allowed = rule.action === 'allow';
    }
  }
  return allowed;
}

function mavenToRelativePath(name: string): { key: string; relPath: string; classifier: string } {
  const [coords, ext = 'jar'] = name.split('@');
  const parts = coords.split(':');
  const group = parts[0] || '';
  const artifact = parts[1] || '';
  const version = parts[2] || '';
  const classifier = parts[3] || '';
  const groupPath = group.replace(/\./g, '/');
  const fileName = `${artifact}-${version}${classifier ? `-${classifier}` : ''}.${ext}`;
  return {
    key: `${group}:${artifact}:${classifier}`,
    relPath: `${groupPath}/${artifact}/${version}/${fileName}`,
    classifier
  };
}

function isWrongWindowsArchClassifier(classifier: string): boolean {
  const c = classifier.toLowerCase();
  if (!c.startsWith('natives-')) return false;
  if (!c.includes('windows')) return true;
  if (process.arch === 'x64' && (c.includes('arm64') || c.includes('x86'))) return true;
  if (process.arch === 'arm64' && !c.includes('arm64')) return true;
  return false;
}

function extractNativesFromJar(jarPath: string, nativesDir: string, excludes: string[] = []): void {
  try {
    const zip = new AdmZip(jarPath);
    for (const entry of zip.getEntries()) {
      if (entry.isDirectory) continue;
      const name = entry.entryName.replace(/\\/g, '/');
      if (name.startsWith('META-INF/')) continue;
      if (excludes.some((ex) => name.startsWith(ex))) continue;
      const lower = name.toLowerCase();
      if (!lower.endsWith('.dll') && !lower.endsWith('.so') && !lower.endsWith('.dylib')) continue;
      const outPath = path.join(nativesDir, path.basename(name));
      if (!fs.existsSync(outPath)) {
        fs.writeFileSync(outPath, entry.getData());
      }
    }
  } catch {
    // Non-fatal if jar has no extractable natives
  }
}

function expandArgs(rawList: any[] | undefined, vars: Record<string, string>, features: Record<string, boolean>): string[] {
  const out: string[] = [];
  if (!Array.isArray(rawList)) return out;
  const sub = (s: string) => s.replace(/\$\{([^}]+)\}/g, (_, k) => (k in vars ? vars[k] : ''));
  for (const item of rawList) {
    if (typeof item === 'string') {
      const v = sub(item);
      if (v !== '' || !item.includes('${')) out.push(v);
    } else if (item && typeof item === 'object') {
      if (!rulesAllow(item.rules, features)) continue;
      const vals = Array.isArray(item.value) ? item.value : [item.value];
      for (const raw of vals) {
        if (typeof raw === 'string') {
          const v = sub(raw);
          if (v !== '' || !raw.includes('${')) out.push(v);
        }
      }
    }
  }
  return out;
}

function splitJvmArgs(raw: string): string[] {
  const result: string[] = [];
  const regex = /"([^"]*)"|'([^']*)'|(\S+)/g;
  let m: RegExpExecArray | null;
  while ((m = regex.exec(raw)) !== null) {
    result.push(m[1] ?? m[2] ?? m[3]);
  }
  return result.filter(Boolean);
}

async function resolveBaseVersionJson(profile: Profile): Promise<any> {
  const versionsDir = getSharedVersionsDir();
  const baseDir = path.join(versionsDir, profile.mcVersion);
  const basePath = path.join(baseDir, `${profile.mcVersion}.json`);
  fs.mkdirSync(baseDir, { recursive: true });

  if (fs.existsSync(basePath)) {
    const cached = readJsonSafe(basePath);
    if (cached && cached.id) return cached;
    // Truncated/corrupt cache would break every launch: drop it and fetch a fresh copy
    try { fs.unlinkSync(basePath); } catch {}
  }
  const manifest: any = await fetchJson(MOJANG_MANIFEST, 12000);
  const entry = (manifest.versions || []).find((v: any) => v.id === profile.mcVersion);
  if (!entry?.url) {
    throw new Error(`Minecraft ${profile.mcVersion} sürümü Mojang listesinde bulunamadı.`);
  }
  const baseJson = await fetchJson(entry.url, 15000);
  writeFileAtomic(basePath, JSON.stringify(baseJson));
  return baseJson;
}

async function resolveLoaderOverlay(
  profile: Profile,
  javaInfo: JavaInfo,
  saveCfg: () => void,
  emit: (stage: string, percent: number, detail?: string) => void,
  log: (line: string) => void
): Promise<{ versionId: string; loaderJson: any | null; defaultMaven: string }> {
  const versionsDir = getSharedVersionsDir();
  if (profile.loader === 'vanilla') {
    return { versionId: profile.mcVersion, loaderJson: null, defaultMaven: 'https://libraries.minecraft.net' };
  }

  if (profile.loader === 'fabric' || profile.loader === 'quilt') {
    const isQuilt = profile.loader === 'quilt';
    const metaBase = isQuilt ? QUILT_META : FABRIC_META;
    const label = isQuilt ? 'Quilt' : 'Fabric';
    const defaultMaven = isQuilt ? 'https://maven.quiltmc.org/repository/release' : 'https://maven.fabricmc.net';

    let loaderVer = profile.loaderVersion;
    if (!loaderVer) {
      const loaders: any[] = await fetchJson(`${metaBase}/versions/loader/${encodeURIComponent(profile.mcVersion)}`, 12000);
      if (!Array.isArray(loaders) || loaders.length === 0) {
        throw new Error(`Minecraft ${profile.mcVersion} için uyumlu ${label} sürümü bulunamadı.`);
      }
      const chosen = isQuilt
        ? loaders.find((l) => !String(l.loader?.version || '').includes('beta')) || loaders[0]
        : loaders.find((l) => l.loader?.stable) || loaders[0];
      loaderVer = String(chosen.loader.version);
      profile.loaderVersion = loaderVer;
      saveCfg();
    }

    const versionId = `${profile.loader}-loader-${loaderVer}-${profile.mcVersion}`;
    const dir = path.join(versionsDir, versionId);
    const jsonPath = path.join(dir, `${versionId}.json`);
    fs.mkdirSync(dir, { recursive: true });
    let loaderJson: any = fs.existsSync(jsonPath) ? readJsonSafe(jsonPath) : null;
    if (!loaderJson || !loaderJson.id) {
      try { if (fs.existsSync(jsonPath)) fs.unlinkSync(jsonPath); } catch {}
      loaderJson = await fetchJson(
        `${metaBase}/versions/loader/${encodeURIComponent(profile.mcVersion)}/${encodeURIComponent(loaderVer)}/profile/json`,
        15000
      );
      writeFileAtomic(jsonPath, JSON.stringify(loaderJson));
    }
    return { versionId, loaderJson, defaultMaven };
  }

  if (profile.loader === 'neoforge' || profile.loader === 'forge') {
    const isNeo = profile.loader === 'neoforge';
    const label = isNeo ? 'NeoForge' : 'Forge';
    let loaderVer = profile.loaderVersion;
    if (!loaderVer) {
      const avail = await fetchLoaderVersions(profile.loader, profile.mcVersion);
      if (avail.length === 0) {
        throw new Error(`Minecraft ${profile.mcVersion} için uyumlu ${label} sürümü bulunamadı.`);
      }
      loaderVer = isNeo ? avail.find((v) => !v.includes('beta')) || avail[0] : avail[0];
      profile.loaderVersion = loaderVer;
      saveCfg();
    }

    const versionId = isNeo ? `neoforge-${loaderVer}` : `${profile.mcVersion}-forge-${loaderVer}`;
    const jsonPath = path.join(versionsDir, versionId, `${versionId}.json`);
    if (fs.existsSync(jsonPath) && !readJsonSafe(jsonPath)) {
      // Corrupt installer output: remove so the headless installer runs again
      try { fs.unlinkSync(jsonPath); } catch {}
    }
    if (!fs.existsSync(jsonPath)) {
      const dataRoot = getDataRoot();
      const cacheDir = path.join(dataRoot, 'installers');
      fs.mkdirSync(cacheDir, { recursive: true });
      const installerUrl = isNeo
        ? `https://maven.neoforged.net/releases/net/neoforged/neoforge/${encodeURIComponent(loaderVer)}/neoforge-${encodeURIComponent(loaderVer)}-installer.jar`
        : `https://maven.minecraftforge.net/net/minecraftforge/forge/${encodeURIComponent(`${profile.mcVersion}-${loaderVer}`)}/forge-${encodeURIComponent(`${profile.mcVersion}-${loaderVer}`)}-installer.jar`;
      const installerPath = path.join(cacheDir, `${versionId}-installer.jar`);
      emit(`${label} kurulum paketi indiriliyor...`, 41, versionId);
      log(`[Moonweel] ${label} indiriliyor: ${versionId} (ilk seferde 1 kez kurulur)...`);
      await downloadFile({ url: installerUrl, dest: installerPath });
      emit(`${label} istemcisi kuruluyor...`, 44, 'İlk kurulum 20-60 sn sürebilir');
      await runHeadlessInstaller(javaInfo, installerPath, dataRoot, (line) => {
        emit(`${label} kuruluyor...`, 44, line.slice(0, 48));
      });
      if (!fs.existsSync(jsonPath)) {
        throw new Error(`${label} kurulumu tamamlandı ancak ${versionId}.json bulunamadı.`);
      }
      log(`[Moonweel] ${label} ${loaderVer} başarıyla kuruldu.`);
    }
    const loaderJson = JSON.parse(fs.readFileSync(jsonPath, 'utf8'));
    const defaultMaven = isNeo ? 'https://maven.neoforged.net/releases' : 'https://maven.minecraftforge.net';
    return { versionId, loaderJson, defaultMaven };
  }

  return { versionId: profile.mcVersion, loaderJson: null, defaultMaven: 'https://libraries.minecraft.net' };
}

const javaDetectCache = new Map<string, { path: string; size: number; mtimeMs: number; info: JavaInfo }>();

function getJavaCacheFile(): string {
  return path.join(getDataRoot(), '.mw-java-cache.json');
}

function readJsonSafe(p: string): any {
  try {
    if (!fs.existsSync(p)) return null;
    return JSON.parse(fs.readFileSync(p, 'utf8'));
  } catch {
    return null;
  }
}

function writeJsonSafe(p: string, obj: unknown): void {
  try {
    fs.mkdirSync(path.dirname(p), { recursive: true });
    fs.writeFileSync(p, JSON.stringify(obj), 'utf8');
  } catch {}
}

async function detectJavaFast(reqMajor: number, customPath?: string): Promise<JavaInfo | null> {
  const key = `${reqMajor}:${(customPath || '').toLowerCase()}`;
  const isEntryFresh = (e: { path: string; size: number; mtimeMs: number; info: JavaInfo } | undefined | null) => {
    if (!e?.path || !e.info) return false;
    try {
      const st = fs.statSync(e.path);
      return st.isFile() && st.size === e.size && Math.trunc(st.mtimeMs) === Math.trunc(e.mtimeMs);
    } catch {
      return false;
    }
  };
  const mem = javaDetectCache.get(key);
  if (isEntryFresh(mem)) return mem!.info;

  const disk = readJsonSafe(getJavaCacheFile());
  if (disk && isEntryFresh(disk[key])) {
    javaDetectCache.set(key, disk[key]);
    return disk[key].info;
  }

  const found = await detectExactOrCompatibleJavaAsync(reqMajor, customPath);
  if (found) {
    try {
      const st = fs.statSync(found.path);
      const entry = { path: found.path, size: st.size, mtimeMs: Math.trunc(st.mtimeMs), info: found };
      javaDetectCache.set(key, entry);
      const nextDisk = disk && typeof disk === 'object' ? disk : {};
      nextDisk[key] = entry;
      writeJsonSafe(getJavaCacheFile(), nextDisk);
    } catch {}
  }
  return found;
}

/** Reuse the last CLEAN mod scan whenever mods/*.jar names, sizes, mtimes and blacklist sizes are byte-identical. */
function scanModsFolderFast(instanceDir: string, blacklist: BlacklistPayload): ModScanResult {
  const modsDir = path.join(instanceDir, 'mods');
  const cachePath = path.join(instanceDir, 'config', '.mw-modscan-cache.json');
  let entries: string[] = [];
  try {
    if (fs.existsSync(modsDir)) {
      entries = fs
        .readdirSync(modsDir)
        .filter((f) => f.toLowerCase().endsWith('.jar'))
        .sort()
        .map((f) => {
          const st = fs.statSync(path.join(modsDir, f));
          return `${f}:${st.size}:${Math.trunc(st.mtimeMs)}`;
        });
    }
  } catch {
    return scanModsFolder(instanceDir, blacklist);
  }
  const blSig = `${blacklist.modIds.length}:${blacklist.filenameTokens.length}:${blacklist.entrypointPrefixes.length}`;
  const sig = crypto.createHash('sha1').update(`${blSig}\n${entries.join('\n')}`).digest('hex');
  const cached = readJsonSafe(cachePath);
  if (cached && cached.sig === sig && cached.result?.clean === true && typeof cached.result.modsHash === 'string') {
    return cached.result as ModScanResult;
  }
  const fresh = scanModsFolder(instanceDir, blacklist);
  if (fresh.clean) {
    writeJsonSafe(cachePath, { sig, result: fresh });
  }
  return fresh;
}

/** Pre-warm blacklist, Java detection, and active sky pack in the background right after launcher startup so clicking Play is instant. */
export function warmLaunchEnvironment(cfg: LauncherConfig): void {
  fetchBlacklist(true).catch(() => {});
  const active = cfg.profiles.find((p) => p.id === cfg.activeProfileId) || cfg.profiles[0];
  const major = active?.mcVersion?.startsWith('1.16') || active?.mcVersion?.startsWith('1.12') || active?.mcVersion?.startsWith('1.8') ? 8 : 21;
  detectJavaFast(major, major === 21 ? cfg.settings.javaPath : undefined).catch(() => {});
  if (active) {
    try {
      const dir = getInstanceDir(active.id);
      healDynamicFpsConfig(dir);
      syncActiveSkyPackIfOutdated(dir, APP_VERSION).catch(() => {});
    } catch {}
  }
}

export async function launchProfile(
  cfg: LauncherConfig,
  profileId: string,
  hwid: string,
  cb: LaunchCallbacks,
  onWindowHide?: () => void,
  onWindowShow?: () => void,
  quickConnectOverride?: boolean
): Promise<LaunchResult> {
  const profile = cfg.profiles.find((p) => p.id === profileId);
  if (!profile) return { ok: false, error: 'Profil bulunamadı.' };
  const username = (cfg.activeUsername || '').trim();
  if (!/^[A-Za-z0-9_]{3,16}$/.test(username)) {
    return { ok: false, error: 'Oyunu başlatmadan önce sağ panelden geçerli bir kullanıcı adı girin (3-16 karakter, harf/rakam/_).' };
  }
  if (activeProcesses.has(profileId)) {
    return { ok: false, error: 'Bu profil zaten çalışıyor.' };
  }
  if (launchingProfiles.has(profileId)) {
    return { ok: false, error: 'Bu profil zaten hazırlanıyor.' };
  }

  launchingProfiles.add(profileId);
  logBuffers.set(profileId, []);
  cb.onStateChange();

  const emit = (stage: string, percent: number, detail = '', active = true) => {
    cb.onProgress({ profileId, stage, percent: Math.max(0, Math.min(100, Math.round(percent))), detail, active });
  };

  try {
    const launchT0 = Date.now();
    const instanceDir = ensureInstanceStructure(profile.id);
    const libsDir = getSharedLibrariesDir();
    const assetsDir = getSharedAssetsDir();
    const versionsDir = getSharedVersionsDir();

    // 1. Pre-launch cheat & OpSec scan (instant dir-signature cache when mods/*.jar are unchanged)
    emit('Başlatılıyor...', 12, 'Hızlı güvenlik doğrulaması');
    const blacklist = await getBlacklistFast();
    const scan = scanModsFolderFast(instanceDir, blacklist);
    if (!scan.clean) {
      pushLog(cb, profileId, `[Moonweel] ${scan.hits.length} adet yasaklı mod tespit edildi! Başlatma engellendi.`, 'error');
      emit('Yasaklı mod engellendi', 0, '', false);
      return { ok: false, blockedMods: scan.hits, error: 'Yasaklı modlar tespit edildi.' };
    }
    pushLog(cb, profileId, `[Moonweel] Tarama temiz (${scan.modCount} aktif mod).`);

    // 2. Resolve account (Microsoft OAuth2 or AuthMe offline)
    let authName = username;
    let authUuid = offlineUuid(username);
    let authToken = '0';
    let authUserType = 'legacy';
    if (cfg.activeAccountType === 'microsoft' && cfg.activeMicrosoftUuid) {
      emit('Microsoft oturumu doğrulanıyor...', 8, username);
      const ms = await getValidMicrosoftSession(cfg);
      authName = ms.username;
      authUuid = ms.uuid;
      authToken = ms.accessToken;
      authUserType = 'msa';
      pushLog(cb, profileId, `[Moonweel] Microsoft (Premium) oturumu hazır: ${authName}`);
    }

    // 3. Resolve Mojang base version metadata
    const loaderLabelMap: Record<LoaderType, string> = {
      fabric: 'Fabric',
      quilt: 'Quilt',
      neoforge: 'NeoForge',
      forge: 'Forge',
      vanilla: 'Vanilla'
    };
    emit('Sürüm bilgileri alınıyor...', 11, `${loaderLabelMap[profile.loader] || profile.loader} ${profile.mcVersion}`);
    const baseJson = await resolveBaseVersionJson(profile);
    const reqJavaMajor = Number(baseJson?.javaVersion?.majorVersion || (profile.mcVersion.startsWith('1.16') || profile.mcVersion.startsWith('1.12') || profile.mcVersion.startsWith('1.8') ? 8 : 21));

    // 4. Ensure exact/compatible Java runtime (8 / 17 / 21 / 25) via stat-validated cache
    const useCustomJava = reqJavaMajor === 21 ? cfg.settings.javaPath : undefined;
    let javaInfo = await detectJavaFast(reqJavaMajor, useCustomJava);
    if (!javaInfo) {
      pushLog(cb, profileId, `[Moonweel] Sistemde Java ${reqJavaMajor} bulunamadı, Eclipse Temurin indiriliyor...`);
      javaInfo = await installTemurinJava(reqJavaMajor, (stage, pct) => {
        emit(stage, 14 + pct * 0.22, 'İlk kurulumda yalnızca 1 kez indirilir');
      });
      if (reqJavaMajor === 21 && !cfg.settings.javaPath) {
        cfg.settings.javaPath = javaInfo.path;
        saveConfig(cfg);
      }
    }
    pushLog(cb, profileId, `[Moonweel] Java hazır: ${javaInfo.versionText}`);

    // 5. Download client.jar (must exist before NeoForge/Forge headless installer processors)
    emit('Minecraft istemcisi hazırlanıyor...', 38, `client ${profile.mcVersion}`);
    const clientInfo = baseJson?.downloads?.client;
    if (!clientInfo?.url) {
      throw new Error('Minecraft client indirme bağlantısı alınamadı.');
    }
    const clientJarPath = path.join(versionsDir, profile.mcVersion, `${profile.mcVersion}.jar`);
    await downloadFile({
      url: clientInfo.url,
      dest: clientJarPath,
      size: clientInfo.size,
      sha1: clientInfo.sha1
    });

    // 6. Resolve / install chosen mod loader overlay (Fabric, Quilt, NeoForge, Forge, Vanilla)
    const { versionId, loaderJson: fabricJson, defaultMaven } = await resolveLoaderOverlay(
      profile,
      javaInfo,
      () => saveConfig(cfg),
      (st, pct, det) => emit(st, pct, det || ''),
      (l) => pushLog(cb, profileId, l)
    );

    // 5. Merge libraries (Fabric overrides identical group:artifact)
    const libMap = new Map<string, { task: DownloadTask; extractNative: boolean; excludes: string[] }>();
    const nativeExtracts: { dest: string; excludes: string[] }[] = [];

    const addLibraries = (libs: any[] | undefined, defaultRepo: string) => {
      if (!Array.isArray(libs)) return;
      for (const lib of libs) {
        if (!rulesAllow(lib.rules)) continue;
        const name: string = lib.name || '';
        const { key, relPath, classifier } = mavenToRelativePath(name);
        if (isWrongWindowsArchClassifier(classifier)) continue;

        if (lib.downloads?.artifact) {
          const art = lib.downloads.artifact;
          const dest = path.join(libsDir, (art.path || relPath).replace(/\//g, path.sep));
          const isWinNative = classifier.toLowerCase().startsWith('natives-windows');
          // NeoForge/Forge installer writes patched local artifacts with empty url ""
          if (art.url || fs.existsSync(dest)) {
            libMap.set(key, {
              task: { url: art.url || '', dest, size: art.size, sha1: art.sha1 },
              extractNative: isWinNative,
              excludes: lib.extract?.exclude || []
            });
          }
        } else if (name && !lib.natives) {
          const baseUrl = String(lib.url || defaultRepo).replace(/\/+$/, '');
          const dest = path.join(libsDir, relPath.replace(/\//g, path.sep));
          libMap.set(key, {
            task: { url: `${baseUrl}/${relPath}`, dest, size: lib.size, sha1: lib.sha1 },
            extractNative: classifier.toLowerCase().startsWith('natives-windows'),
            excludes: lib.extract?.exclude || []
          });
        }

        // Legacy Mojang natives map
        if (lib.natives?.windows && lib.downloads?.classifiers) {
          const clsKey = String(lib.natives.windows).replace('${arch}', process.arch === 'ia32' ? '32' : '64');
          const cls = lib.downloads.classifiers[clsKey];
          if (cls?.url) {
            const dest = path.join(libsDir, (cls.path || relPath).replace(/\//g, path.sep));
            libMap.set(`${key}:legacy-native`, {
              task: { url: cls.url, dest, size: cls.size, sha1: cls.sha1 },
              extractNative: true,
              excludes: lib.extract?.exclude || []
            });
          }
        }
      }
    };

    addLibraries(baseJson.libraries, 'https://libraries.minecraft.net');
    if (fabricJson) {
      addLibraries(fabricJson.libraries, defaultMaven);
    }

    const libTasks = Array.from(libMap.values()).map((v) => v.task).filter((t) => Boolean(t.url));
    const libsStampPath = path.join(versionsDir, versionId, '.mw-libs-ok.json');
    const libsSig = crypto
      .createHash('sha1')
      .update(libTasks.map((t) => `${t.dest}:${t.size || 0}`).join('\n'))
      .digest('hex');
    const libsStamp = readJsonSafe(libsStampPath);
    const libsSpotOk =
      libsStamp?.sig === libsSig &&
      Array.isArray(libsStamp.samples) &&
      libsStamp.samples.every((s: { dest: string; size?: number }) => isFileValidFast({ url: '', dest: s.dest, size: s.size }));
    if (!libsSpotOk) {
      emit('Kütüphaneler indiriliyor...', 46, `${libTasks.length} dosya kontrol ediliyor`);
      await runPool(libTasks, 16, (done, total) => {
        emit('Kütüphaneler indiriliyor...', 46 + (done / total) * 20, `${done} / ${total}`);
      });
      const step = Math.max(1, Math.floor(libTasks.length / 8));
      const samples: { dest: string; size?: number }[] = [];
      for (let i = 0; i < libTasks.length; i += step) samples.push({ dest: libTasks[i].dest, size: libTasks[i].size });
      if (libTasks.length > 0) {
        const last = libTasks[libTasks.length - 1];
        samples.push({ dest: last.dest, size: last.size });
      }
      writeJsonSafe(libsStampPath, { sig: libsSig, count: libTasks.length, samples });
    }

    // Extract native DLLs (skip AdmZip passes when exact native jars are already extracted)
    const nativesDir = path.join(versionsDir, versionId, 'natives');
    fs.mkdirSync(nativesDir, { recursive: true });
    for (const item of libMap.values()) {
      if (item.extractNative) {
        nativeExtracts.push({ dest: item.task.dest, excludes: item.excludes });
      }
    }
    const nativesStampPath = path.join(nativesDir, '.mw-natives-ok.json');
    const nativesSig = nativeExtracts
      .map((n) => {
        try {
          const st = fs.statSync(n.dest);
          return `${path.basename(n.dest)}:${st.size}:${Math.trunc(st.mtimeMs)}`;
        } catch {
          return path.basename(n.dest);
        }
      })
      .sort()
      .join('|');
    const nativesStamp = readJsonSafe(nativesStampPath);
    const hasExtractedDll = (() => {
      try {
        return nativeExtracts.length === 0 || fs.readdirSync(nativesDir).some((f) => f.toLowerCase().endsWith('.dll'));
      } catch {
        return false;
      }
    })();
    if (nativesStamp?.sig !== nativesSig || !hasExtractedDll) {
      for (const nat of nativeExtracts) {
        extractNativesFromJar(nat.dest, nativesDir, nat.excludes);
      }
      writeJsonSafe(nativesStampPath, { sig: nativesSig });
    }

    // 6. Download asset index & objects (fast stamp + 16-file integrity spot check skips ~4,200 statSync calls)
    const assetIndexInfo = baseJson.assetIndex;
    const assetIndexId = String(assetIndexInfo?.id || baseJson.assets || profile.mcVersion);
    const indexesDir = path.join(assetsDir, 'indexes');
    const objectsDir = path.join(assetsDir, 'objects');
    fs.mkdirSync(indexesDir, { recursive: true });
    fs.mkdirSync(objectsDir, { recursive: true });

    const assetIndexPath = path.join(indexesDir, `${assetIndexId}.json`);
    if (assetIndexInfo?.url) {
      await downloadFile({
        url: assetIndexInfo.url,
        dest: assetIndexPath,
        size: assetIndexInfo.size,
        sha1: assetIndexInfo.sha1
      });
    }
    if (fs.existsSync(assetIndexPath)) {
      const idxStat = fs.statSync(assetIndexPath);
      const assetStampPath = path.join(assetsDir, `.mw-assets-${assetIndexId.replace(/[^a-zA-Z0-9._-]/g, '_')}.ok.json`);
      const assetStamp = readJsonSafe(assetStampPath);
      const assetsSpotOk =
        assetStamp &&
        assetStamp.indexSize === idxStat.size &&
        assetStamp.indexMtimeMs === Math.trunc(idxStat.mtimeMs) &&
        Array.isArray(assetStamp.samples) &&
        assetStamp.samples.length > 0 &&
        assetStamp.samples.every((s: { rel: string; size: number }) =>
          isFileValidFast({ url: '', dest: path.join(objectsDir, s.rel), size: s.size })
        );
      if (!assetsSpotOk) {
        emit('Oyun varlıkları kontrol ediliyor...', 68, 'Ses ve dokular');
        const idxData = JSON.parse(fs.readFileSync(assetIndexPath, 'utf8'));
        const objects: Record<string, { hash: string; size: number }> = idxData.objects || {};
        const seenHashes = new Set<string>();
        const assetTasks: DownloadTask[] = [];
        for (const obj of Object.values(objects)) {
          if (!obj?.hash || seenHashes.has(obj.hash)) continue;
          seenHashes.add(obj.hash);
          const prefix = obj.hash.slice(0, 2);
          assetTasks.push({
            url: `${RESOURCES_BASE}/${prefix}/${obj.hash}`,
            dest: path.join(objectsDir, prefix, obj.hash),
            size: obj.size,
            sha1: obj.hash
          });
        }
        await runPool(assetTasks, 24, (done, total) => {
          emit('Oyun varlıkları indiriliyor...', 68 + (done / total) * 24, `${done} / ${total}`);
        });
        const step = Math.max(1, Math.floor(assetTasks.length / 16));
        const samples: { rel: string; size: number }[] = [];
        for (let i = 0; i < assetTasks.length; i += step) {
          samples.push({ rel: path.relative(objectsDir, assetTasks[i].dest), size: assetTasks[i].size || 0 });
        }
        writeJsonSafe(assetStampPath, {
          indexSize: idxStat.size,
          indexMtimeMs: Math.trunc(idxStat.mtimeMs),
          total: assetTasks.length,
          samples
        });
      }
    }

    // 7. Ensure servers.dat, clean single FPS counter, threadtweak fix, live F8 bridge mod & borderless fullscreen support
    ensureDefaultServersDat(instanceDir);
    deduplicateFpsConfig(instanceDir);
    const pendingUltraMarker = path.join(instanceDir, 'config', '.mw-apply-ultra-fps-once');
    const isFreshOptions = !fs.existsSync(path.join(instanceDir, 'options.txt'));
    if (fs.existsSync(pendingUltraMarker) || isFreshOptions) {
      try {
        const appliedRes = applyUltraFpsOptions(instanceDir);
        if (fs.existsSync(pendingUltraMarker)) fs.unlinkSync(pendingUltraMarker);
        pushLog(
          cb,
          profileId,
          `[Moonweel] Ultra FPS ayarları uygulandı (${isFreshOptions ? 'ilk kurulum, V-Sync kapalı · ' : ''}${appliedRes.updatedKeys} ayar).`
        );
      } catch {}
    }
    ensureWindowsHighPerfGpu(javaInfo.path);
    migrateLegacyThreadTweak(instanceDir, (l) => pushLog(cb, profileId, l));
    healDynamicFpsConfig(instanceDir);
    if (cfg.settings.fpsPreset === 'ultra') {
      try {
        const boostMarker = path.join(instanceDir, 'config', '.mw-fps-boost-v309');
        if (!fs.existsSync(boostMarker)) {
          applyUltraFpsModConfigs(instanceDir);
          // Write high-FPS ModernFix tuning if not yet configured
          const mfPath = path.join(instanceDir, 'config', 'modernfix-mixins.properties');
          if (!fs.existsSync(mfPath)) {
            fs.mkdirSync(path.join(instanceDir, 'config'), { recursive: true });
            fs.writeFileSync(
              mfPath,
              [
                '# Moonweel Ultra FPS ModernFix defaults',
                'mixin.perf.dynamic_resources=true',
                'mixin.perf.faster_item_rendering=true',
                'mixin.perf.deduplicate_location=true',
                'mixin.perf.compact_bit_storage=true',
                'mixin.perf.clear_mixin_classinfo=true'
              ].join('\n') + '\n',
              'utf8'
            );
          }
          // Safely unlock FPS-killing defaults (V-Sync, FPS cap, clouds, shadows, AO, mipmaps, huge render distance)
          // on existing options.txt without touching keybinds, FOV, sensitivity, volume, language, or resource packs.
          const optP = path.join(instanceDir, 'options.txt');
          if (fs.existsSync(optP)) {
            const bakP = path.join(instanceDir, 'options.txt.pre-v308-fps.bak');
            const rawOpt = fs.readFileSync(optP, 'utf8').replace(/^\uFEFF/, '');
            if (!fs.existsSync(bakP)) fs.writeFileSync(bakP, rawOpt, 'utf8');
            const map = new Map<string, string>();
            const order: string[] = [];
            for (const line of rawOpt.split(/\r?\n/)) {
              const idx = line.indexOf(':');
              if (idx > 0) {
                const k = line.slice(0, idx);
                if (!map.has(k)) order.push(k);
                map.set(k, line.slice(idx + 1));
              }
            }
            const setOpt = (k: string, v: string) => {
              if (!map.has(k)) order.push(k);
              map.set(k, v);
            };
            setOpt('enableVsync', 'false');
            setOpt('maxFps', '260');
            setOpt('mipmapLevels', '0');
            setOpt('entityShadows', 'false');
            setOpt('vignette', 'false');
            setOpt('renderClouds', '"false"');
            setOpt('ao', 'false');
            setOpt('biomeBlendRadius', '0');
            setOpt('improvedTransparency', 'false');
            setOpt('cutoutLeaves', 'false');
            setOpt('chunkSectionFadeInTime', '0.0');
            setOpt('menuBackgroundBlurriness', '0');
            setOpt('prioritizeChunkUpdates', '0');
            setOpt('syncChunkWrites', 'false');
            if (map.has('graphicsMode')) setOpt('graphicsMode', '0');
            const rd = parseInt(map.get('renderDistance') || '0', 10);
            if (rd > 10) setOpt('renderDistance', '8');
            const sd = parseInt(map.get('simulationDistance') || '0', 10);
            if (sd > 8) setOpt('simulationDistance', '6');
            const ed = parseFloat(map.get('entityDistanceScaling') || '0');
            if (ed > 0.75) setOpt('entityDistanceScaling', '0.5');
            fs.writeFileSync(optP, order.map((k) => `${k}:${map.get(k)}`).join('\n') + '\n', 'utf8');
          }
          fs.mkdirSync(path.join(instanceDir, 'config'), { recursive: true });
          fs.writeFileSync(boostMarker, new Date().toISOString() + '\n', 'utf8');
          pushLog(cb, profileId, '[Moonweel] Ultra FPS motoru v3.0.9 (ModernFix + ScalableLux + Sodium Extra + Mipmap 0) uygulandı.');
        }
      } catch {}
    }
    // Non-blocking background install of core zero-conflict 1.21.11 FPS mods (ModernFix + ScalableLux + Fast-IP-Ping + No-Telemetry)
    if (profile.loader === 'fabric' && profile.mcVersion === '1.21.11') {
      const coreFpsMarker = path.join(instanceDir, 'config', '.mw-core-fps-mods-v309');
      if (!fs.existsSync(coreFpsMarker)) {
        (async () => {
          try {
            const modsDir = path.join(instanceDir, 'mods');
            const existing = fs.existsSync(modsDir) ? fs.readdirSync(modsDir).map((f) => f.toLowerCase()) : [];
            const wanted = [
              { slug: 'scalablelux', match: 'scalablelux' },
              { slug: 'fast-ip-ping', match: 'fast-ip-ping' },
              { slug: 'modernfix-mvus', match: 'modernfix' },
              { slug: 'no-telemetry', match: 'no-telemetry' }
            ];
            for (const w of wanted) {
              if (existing.some((f) => f.includes(w.match))) continue;
              await Promise.race([
                installModrinthProject({
                  projectIdOrSlug: w.slug,
                  projectType: 'mod',
                  instanceDir,
                  mcVersion: profile.mcVersion,
                  loader: profile.loader,
                  crossMinor: false,
                  blacklist
                }),
                new Promise<null>((r) => setTimeout(() => r(null), 9000))
              ]);
            }
            fs.mkdirSync(path.join(instanceDir, 'config'), { recursive: true });
            fs.writeFileSync(coreFpsMarker, new Date().toISOString() + '\n', 'utf8');
          } catch {}
        })().catch(() => {});
      }
    }
    // Never block spawning javaw.exe on sky pack network/SHA checks — refresh in background for next reload
    syncActiveSkyPackIfOutdated(instanceDir, APP_VERSION).catch(() => null);
    ensureMoonweelBridgeMod(instanceDir, profile, (l) => pushLog(cb, profileId, l));
    const hasNativeClient = (profile.loader === 'fabric' || profile.loader === 'quilt') && supportsLiveBridge(profile.mcVersion);
    if (hasNativeClient) {
      // One-time v3.0 migration: release legacy Cubes Without Borders forced borderless override so F11 uses TRUE Exclusive Fullscreen (higher real FPS).
      try {
        const f11Marker = path.join(instanceDir, 'config', '.mw-true-f11-v3');
        if (!fs.existsSync(f11Marker)) {
          const cwbPath = path.join(instanceDir, 'config', 'cwb.json');
          if (fs.existsSync(cwbPath)) {
            const cwb = JSON.parse(fs.readFileSync(cwbPath, 'utf8') || '{}');
            if (cwb.fullscreenMode === 'BORDERLESS' || cwb.preferredFullscreenMode === 'BORDERLESS') {
              cwb.fullscreenMode = 'OFF';
              cwb.preferredFullscreenMode = 'OFF';
              fs.writeFileSync(cwbPath, JSON.stringify(cwb, null, 2) + '\n', 'utf8');
              pushLog(cb, profileId, '[Moonweel] v3.0 Gerçek F11 Tam Ekran modu aktif edildi (yüksek FPS · Sağ Shift / F9 oyun içi native menü).');
            }
          }
          fs.mkdirSync(path.join(instanceDir, 'config'), { recursive: true });
          fs.writeFileSync(f11Marker, new Date().toISOString() + '\n', 'utf8');
        }
      } catch {}
    } else if ((cfg.settings.overlayHotkey || 'F9') !== 'off') {
      emit('Tam ekran F9 uyumu kontrol ediliyor...', 93, profile.loader);
      await ensureBorderlessOverlaySupport(instanceDir, profile, Boolean(cfg.settings.fullscreen), blacklist, (l) =>
        pushLog(cb, profileId, l)
      );
    }

    // 7b. Register verified launcher session in parallel — never block spawning javaw.exe on network RTT
    const sessionPromise = startLauncherSession(username, hwid, scan.modCount, scan.modsHash).catch(() => null);
    const sessionId: string | null = null;

    // 8. Build JVM & Game command line
    const cpSet = new Set<string>();
    for (const [k, v] of libMap.entries()) {
      if (k.endsWith(':legacy-native')) continue;
      cpSet.add(v.task.dest);
    }
    cpSet.add(clientJarPath);
    const classpath = Array.from(cpSet).join(';');

    const memMb = Math.max(1024, Math.min(32768, Math.round(cfg.settings.memoryMb || 4096)));
    const features: Record<string, boolean> = {
      has_custom_resolution: !cfg.settings.fullscreen,
      is_demo_user: false,
      has_quick_plays_support: false,
      is_quick_play_singleplayer: false,
      is_quick_play_multiplayer: false,
      is_quick_play_realms: false
    };
    const vars: Record<string, string> = {
      auth_player_name: authName,
      version_name: versionId,
      game_directory: instanceDir,
      assets_root: assetsDir,
      assets_index_name: assetIndexId,
      auth_uuid: authUuid,
      auth_access_token: authToken,
      clientid: 'moonweel',
      auth_xuid: '0',
      user_type: authUserType,
      user_properties: '{}',
      version_type: 'Moonweel',
      natives_directory: nativesDir,
      launcher_name: 'MoonweelLauncher',
      launcher_version: APP_VERSION,
      classpath,
      classpath_separator: ';',
      library_directory: libsDir,
      resolution_width: String(cfg.settings.width || 1280),
      resolution_height: String(cfg.settings.height || 720)
    };

    let rawJvm =
      cfg.settings.fpsPreset && cfg.settings.fpsPreset !== 'custom' && JVM_PRESETS[cfg.settings.fpsPreset]
        ? JVM_PRESETS[cfg.settings.fpsPreset]
        : cfg.settings.jvmArgs || JVM_PRESETS.ultra;
    if (javaInfo.major < 17) {
      rawJvm = '-XX:+UseG1GC -XX:+UnlockExperimentalVMOptions -XX:MaxGCPauseMillis=50';
    } else if (javaInfo.major < 21 && rawJvm.includes('ZGenerational')) {
      rawJvm = JVM_PRESETS.ultra;
    } else if (javaInfo.major >= 24 && rawJvm.includes('ZGenerational')) {
      rawJvm = rawJvm.replace(/-XX:\+ZGenerational\b/g, '').trim();
    }
    if (rawJvm.includes('UseSIMDForMemoryOps')) {
      rawJvm = rawJvm.replace(/-XX:[+-]UseSIMDForMemoryOps\b/g, '').replace(/\s+/g, ' ').trim();
    }
    if (memMb < 3072) {
      rawJvm = rawJvm
        .replace(/-XX:G1HeapRegionSize=\S+/g, '')
        .replace(/-XX:\+AlwaysPreTouch\b/g, '')
        .replace(/-XX:SurvivorRatio=\S+/g, '')
        .trim();
    }
    // Start with a snappy 1 GB initial heap so JVM boots instantly instead of zero-touching 3 GB before main()
    const preallocXms = Math.min(1024, memMb);
    const jvmArgs: string[] = [
      `-Xms${preallocXms}M`,
      `-Xmx${memMb}M`,
      '-Djava.net.preferIPv4Stack=true',
      '-Dorg.lwjgl.util.NoChecks=true',
      '-Duser.language=en',
      '-Duser.country=US',
      '-Dminecraft.launcher.brand=moonweel',
      `-Dminecraft.launcher.version=${APP_VERSION}`,
      ...splitJvmArgs(rawJvm)
    ];

    const baseJvm = expandArgs(baseJson?.arguments?.jvm, vars, features);
    if (baseJvm.length > 0) {
      jvmArgs.push(...baseJvm);
    } else {
      jvmArgs.push(`-Djava.library.path=${nativesDir}`, '-cp', classpath);
    }
    if (fabricJson?.arguments?.jvm) {
      jvmArgs.push(...expandArgs(fabricJson.arguments.jvm, vars, features));
    }
    if (!jvmArgs.includes('-cp') && !jvmArgs.includes('-classpath')) {
      jvmArgs.push('-cp', classpath);
    }

    const mainClass = String(fabricJson?.mainClass || baseJson.mainClass);
    let gameArgs: string[] = [];
    if (baseJson?.arguments?.game) {
      gameArgs.push(...expandArgs(baseJson.arguments.game, vars, features));
    } else if (typeof baseJson.minecraftArguments === 'string') {
      gameArgs.push(...expandArgs(baseJson.minecraftArguments.split(/\s+/), vars, features));
    }
    if (fabricJson?.arguments?.game) {
      gameArgs.push(...expandArgs(fabricJson.arguments.game, vars, features));
    }
    if (cfg.settings.fullscreen) {
      gameArgs.push('--fullscreen');
    }
    const shouldConnect = typeof quickConnectOverride === 'boolean' ? quickConnectOverride : false;
    if (shouldConnect) {
      if (supportsQuickPlay(profile.mcVersion)) {
        gameArgs.push('--quickPlayMultiplayer', 'moonweel.net:25565');
      } else {
        gameArgs.push('--server', 'moonweel.net', '--port', '25565');
      }
    }

    const prepMs = Date.now() - launchT0;
    const fullArgs = [...jvmArgs, mainClass, ...gameArgs];
    emit('Minecraft başlatılıyor...', 98, shouldConnect ? 'moonweel.net bağlanıyor' : `${profile.name} (ana menü)`);
    pushLog(cb, profileId, `[Moonweel] Başlatılıyor: ${versionId} (${username}, ${memMb} MB RAM, hazırlık: ${prepMs} ms)`);

    const child = spawn(javaInfo.path, fullArgs, {
      cwd: instanceDir,
      windowsHide: false,
      stdio: ['ignore', 'pipe', 'pipe']
    });

    if (cfg.settings.highPriority && child.pid) {
      try {
        os.setPriority(child.pid, os.constants.priority.PRIORITY_HIGH);
        pushLog(cb, profileId, '[Moonweel] Maksimum işlemci önceliği (HIGH · Turbo P-Core) etkinleştirildi.');
      } catch {
        try {
          os.setPriority(child.pid, os.constants.priority.PRIORITY_ABOVE_NORMAL);
          pushLog(cb, profileId, '[Moonweel] Yüksek işlemci önceliği etkinleştirildi.');
        } catch {}
      }
    }
    // Lower Electron main process priority while Minecraft runs so launcher never competes for P-cores
    try {
      os.setPriority(process.pid, os.constants.priority.PRIORITY_BELOW_NORMAL);
    } catch {}

    const startedAt = Date.now();
    profile.lastPlayed = startedAt;
    saveConfig(cfg);

    activeProcesses.set(profileId, {
      info: { profileId, username, startedAt, sessionId, pid: child.pid },
      child,
      heartbeatTimer: null
    });

    sessionPromise.then((sessRes) => {
      if (sessRes?.ok && sessRes.sessionId) {
        const sid = String(sessRes.sessionId);
        const live = activeProcesses.get(profileId);
        if (!live || live.info.startedAt !== startedAt) {
          endLauncherSession(sid, hwid).catch(() => {});
          return;
        }
        live.info.sessionId = sid;
        live.heartbeatTimer = setInterval(() => {
          heartbeatLauncherSession(sid, hwid).catch(() => {});
        }, 20000);
        pushLog(cb, profileId, '[Moonweel] Resmi launcher oturumu doğrulandı (1× Amethyst Key hazır).');
        cb.onStateChange();
      } else {
        pushLog(cb, profileId, `[Moonweel] Oturum uyarısı: ${sessRes?.error || 'Bağlantı yanıt vermedi'}`, 'warn');
      }
    });

    let outRem = '';
    child.stdout?.on('data', (chunk: Buffer) => {
      outRem += chunk.toString('utf8');
      const lines = outRem.split('\n');
      outRem = lines.pop() || '';
      for (const l of lines) pushLog(cb, profileId, l);
    });

    let errRem = '';
    child.stderr?.on('data', (chunk: Buffer) => {
      errRem += chunk.toString('utf8');
      const lines = errRem.split('\n');
      errRem = lines.pop() || '';
      for (const l of lines) pushLog(cb, profileId, l, 'error');
    });

    const finalize = (code: number | null, errMsg?: string) => {
      const entry = activeProcesses.get(profileId);
      if (!entry) return;
      activeProcesses.delete(profileId);
      if (activeProcesses.size === 0) {
        try {
          os.setPriority(process.pid, os.constants.priority.PRIORITY_NORMAL);
        } catch {}
      }
      if (entry.heartbeatTimer) clearInterval(entry.heartbeatTimer);
      if (outRem) pushLog(cb, profileId, outRem);
      if (errRem) pushLog(cb, profileId, errRem, 'error');
      const elapsedSec = Math.max(0, Math.round((Date.now() - entry.info.startedAt) / 1000));
      profile.playtimeSeconds = (profile.playtimeSeconds || 0) + elapsedSec;
      saveConfig(cfg);
      if (entry.info.sessionId) {
        endLauncherSession(entry.info.sessionId, hwid).catch(() => {});
      }
      if (errMsg) {
        pushLog(cb, profileId, `[Moonweel] Süreç hatası: ${errMsg}`, 'error');
      } else {
        pushLog(
          cb,
          profileId,
          `[Moonweel] Oyun kapatıldı (çıkış kodu: ${code ?? 0}, süre: ${Math.max(1, Math.round(elapsedSec / 60))} dk).`,
          code && code !== 0 ? 'warn' : 'info'
        );
      }
      // If the game crashed quickly after launch, clear verification stamps so the next launch
      // automatically re-checks and repairs any missing/corrupt libraries or assets.
      if ((errMsg || (code !== null && code !== 0)) && elapsedSec <= 30) {
        try {
          const stampDir = path.join(getSharedVersionsDir(), versionId);
          for (const f of fs.readdirSync(stampDir)) {
            if (f.startsWith('.mw-') && f.endsWith('-ok')) {
              try { fs.unlinkSync(path.join(stampDir, f)); } catch {}
            }
          }
          pushLog(cb, profileId, '[Moonweel] Oyun erken kapandı — bir sonraki açılışta kütüphane ve dosyalar otomatik doğrulanıp onarılacak.', 'warn');
        } catch {}
      }
      cb.onStateChange();
      if (cfg.settings.closeOnLaunch && onWindowShow) onWindowShow();
    };

    child.on('error', (err) => finalize(-1, err.message));
    child.on('close', (code) => finalize(code));

    emit('Hazır', 100, '', false);
    launchingProfiles.delete(profileId);
    cb.onStateChange();
    if (cfg.settings.closeOnLaunch && onWindowHide) onWindowHide();
    return { ok: true, sessionId };
  } catch (err: any) {
    const msg = String(err?.message || err || 'Bilinmeyen başlatma hatası.');
    pushLog(cb, profileId, `[Moonweel] HATA: ${msg}`, 'error');
    emit('Hata', 0, '', false);
    return { ok: false, error: msg };
  } finally {
    if (launchingProfiles.has(profileId)) {
      launchingProfiles.delete(profileId);
      cb.onStateChange();
    }
  }
}
