import fs from 'node:fs';
import fsp from 'node:fs/promises';
import path from 'node:path';
import { execFile } from 'node:child_process';
import { promisify } from 'node:util';
import { pipeline } from 'node:stream/promises';
import { Readable } from 'node:stream';
import { getRuntimeDir } from '../store';

const execFileAsync = promisify(execFile);

export interface JavaInfo {
  path: string;
  major: number;
  versionText: string;
}

const probeCache = new Map<string, { mtimeMs: number; info: JavaInfo | null }>();
let scanCache: { ts: number; list: JavaInfo[] } | null = null;
let scanInFlight: Promise<JavaInfo[]> | null = null;
const SCAN_TTL_MS = 5 * 60 * 1000;
const MS_JAVA_DIR_RE = /(jdk|jre|java|openjdk|temurin|zulu|corretto|bellsoft|microsoft-jdk)/i;

function parseVersionString(exePath: string, ver: string): JavaInfo | null {
  const cleaned = String(ver || '').trim();
  if (!cleaned) return null;
  const parts = cleaned.split(/[._+-]/);
  let major = parseInt(parts[0], 10);
  if (major === 1 && parts[1]) major = parseInt(parts[1], 10);
  if (!Number.isFinite(major) || major < 7 || major > 99) return null;
  const preferJavaw =
    exePath.toLowerCase().endsWith('java.exe') && fs.existsSync(exePath.slice(0, -8) + 'javaw.exe')
      ? exePath.slice(0, -8) + 'javaw.exe'
      : exePath;
  return { path: preferJavaw, major, versionText: cleaned };
}

/** Fast non-blocking probe (~0.1ms): reads standard OpenJDK/Oracle <javaHome>/release without spawning java.exe */
async function readReleaseFile(exePath: string): Promise<JavaInfo | null> {
  try {
    const javaHome = path.dirname(path.dirname(exePath));
    const relPath = path.join(javaHome, 'release');
    const txt = await fsp.readFile(relPath, 'utf8');
    const m = txt.match(/^JAVA_VERSION="([^"]+)"/m) || txt.match(/^JAVA_RUNTIME_VERSION="([^"]+)"/m);
    if (m) return parseVersionString(exePath, m[1]);
  } catch {
    // Fallback to execFileAsync below if release file missing
  }
  return null;
}

export async function probeJavaAsync(exePath: string): Promise<JavaInfo | null> {
  if (!exePath) return null;
  let stat: fs.Stats;
  try {
    stat = await fsp.stat(exePath);
    if (!stat.isFile()) return null;
  } catch {
    return null;
  }

  const key = exePath.toLowerCase();
  const cached = probeCache.get(key);
  if (cached && cached.mtimeMs === stat.mtimeMs) {
    return cached.info;
  }

  let info = await readReleaseFile(exePath);
  if (!info) {
    const checkExe = key.endsWith('javaw.exe') ? exePath.slice(0, -9) + 'java.exe' : exePath;
    const target = fs.existsSync(checkExe) ? checkExe : exePath;
    try {
      const { stdout, stderr } = await execFileAsync(target, ['-version'], {
        encoding: 'utf8',
        timeout: 4000,
        windowsHide: true
      });
      const m = `${stdout || ''}\n${stderr || ''}`.match(/version "([^"]+)"/);
      if (m) info = parseVersionString(exePath, m[1]);
    } catch (err: any) {
      const combined = `${err?.stdout || ''}\n${err?.stderr || ''}`;
      const m = combined.match(/version "([^"]+)"/);
      if (m) info = parseVersionString(exePath, m[1]);
    }
  }

  probeCache.set(key, { mtimeMs: stat.mtimeMs, info });
  return info;
}

async function findBinInDirAsync(baseDir: string, maxDepth = 3, filterTopLevel = false): Promise<string[]> {
  const found: string[] = [];
  if (!baseDir) return found;
  const walk = async (dir: string, depth: number) => {
    if (depth > maxDepth) return;
    let entries: fs.Dirent[];
    try {
      entries = await fsp.readdir(dir, { withFileTypes: true });
    } catch {
      return;
    }
    for (const e of entries) {
      if (!e.isDirectory()) continue;
      if (filterTopLevel && depth === 0 && !MS_JAVA_DIR_RE.test(e.name)) continue;
      const full = path.join(dir, e.name);
      const direct = path.join(full, 'bin', 'javaw.exe');
      try {
        await fsp.access(direct, fs.constants.F_OK);
        found.push(direct);
      } catch {
        await walk(full, depth + 1);
      }
    }
  };
  await walk(baseDir, 0);
  return found;
}

async function scanAllJavasAsync(forceRefresh = false): Promise<JavaInfo[]> {
  if (!forceRefresh && scanCache && Date.now() - scanCache.ts < SCAN_TTL_MS) {
    return scanCache.list;
  }
  if (!forceRefresh && scanInFlight) {
    return scanInFlight;
  }
  scanInFlight = (async () => {
    const appData = process.env.APPDATA || '';
    const localAppData = process.env.LOCALAPPDATA || '';
    const programFiles = process.env.ProgramFiles || 'C:\\Program Files';

    const roots: { dir: string; maxDepth: number; filterTop?: boolean }[] = [
      { dir: getRuntimeDir(), maxDepth: 3 },
      { dir: path.join(appData, 'ModrinthApp', 'meta', 'java_versions'), maxDepth: 2 },
      { dir: path.join(appData, 'PrismLauncher', 'java'), maxDepth: 2 },
      { dir: path.join(appData, '.minecraft', 'runtime'), maxDepth: 4 },
      { dir: path.join(appData, '.tlauncher', 'jvms'), maxDepth: 3 },
      { dir: path.join(localAppData, 'Packages', 'Microsoft.4297127D64EC6_8wekyb3d8bbwe', 'LocalCache', 'Local', 'runtime'), maxDepth: 4 },
      { dir: path.join(programFiles, 'Eclipse Adoptium'), maxDepth: 2 },
      { dir: path.join(programFiles, 'Java'), maxDepth: 2 },
      { dir: path.join(programFiles, 'Microsoft'), maxDepth: 2, filterTop: true },
      { dir: path.join(programFiles, 'Zulu'), maxDepth: 2 },
      { dir: path.join(programFiles, 'BellSoft'), maxDepth: 2 },
      { dir: path.join(programFiles, 'Amazon Corretto'), maxDepth: 2 }
    ];

    const perRoot = await Promise.all(roots.map((r) => findBinInDirAsync(r.dir, r.maxDepth, Boolean(r.filterTop))));
    const uniquePaths = new Set<string>(perRoot.flat());
    if (process.env.JAVA_HOME) {
      uniquePaths.add(path.join(process.env.JAVA_HOME, 'bin', 'javaw.exe'));
    }

    const probed = await Promise.all(Array.from(uniquePaths).map((exe) => probeJavaAsync(exe)));
    const list = probed.filter((x): x is JavaInfo => x !== null);
    scanCache = { ts: Date.now(), list };
    return list;
  })().finally(() => {
    scanInFlight = null;
  });
  return scanInFlight;
}

export async function detectBestJavaAsync(
  minMajor = 21,
  customPath?: string,
  forceRefresh = false
): Promise<JavaInfo | null> {
  if (customPath) {
    const p = await probeJavaAsync(customPath);
    if (p && p.major >= minMajor) return p;
  }
  const all = await scanAllJavasAsync(forceRefresh);
  const candidates = all.filter((j) => j.major >= minMajor);
  candidates.sort((a, b) => {
    if (a.major === minMajor && b.major !== minMajor) return -1;
    if (b.major === minMajor && a.major !== minMajor) return 1;
    return Math.abs(a.major - minMajor) - Math.abs(b.major - minMajor);
  });
  return candidates[0] || null;
}

export async function detectExactOrCompatibleJavaAsync(
  requiredMajor: number,
  customPath?: string
): Promise<JavaInfo | null> {
  if (requiredMajor <= 8) {
    const all = await scanAllJavasAsync(false);
    return all.find((j) => j.major === 8) || null;
  }
  return detectBestJavaAsync(requiredMajor, customPath, false);
}

export function invalidateJavaCache(): void {
  scanCache = null;
}

const inFlightJavaInstalls = new Map<number, Promise<JavaInfo>>();

export async function installTemurinJava(
  major: number,
  onProgress: (stage: string, percent: number) => void
): Promise<JavaInfo> {
  const targetMajor = major <= 8 ? 8 : major <= 17 ? 17 : major <= 21 ? 21 : 25;
  const existing = inFlightJavaInstalls.get(targetMajor);
  if (existing) {
    onProgress(`Java ${targetMajor} kurulumu zaten devam ediyor...`, 40);
    return existing;
  }
  const job = runTemurinInstall(targetMajor, onProgress).finally(() => {
    inFlightJavaInstalls.delete(targetMajor);
  });
  inFlightJavaInstalls.set(targetMajor, job);
  return job;
}

async function runTemurinInstall(
  targetMajor: number,
  onProgress: (stage: string, percent: number) => void
): Promise<JavaInfo> {
  const runtimeDir = getRuntimeDir();
  const targetDir = path.join(runtimeDir, `java-${targetMajor}`);
  await fsp.mkdir(runtimeDir, { recursive: true });
  const zipPath = path.join(runtimeDir, `temurin-jre-${targetMajor}.${process.pid}.zip.part`);
  const stagingDir = path.join(runtimeDir, `java-${targetMajor}.staging-${process.pid}`);

  onProgress(`Java ${targetMajor} (Temurin) indiriliyor...`, 5);
  const url = `https://api.adoptium.net/v3/binary/latest/${targetMajor}/ga/windows/x64/jre/hotspot/normal/eclipse?project=jdk`;

  // Idle timeout resets on every chunk (30s) + overall 15m cap so stalled connections never hang forever
  const ctrl = new AbortController();
  const IDLE_MS = 30_000;
  let idleTimer: NodeJS.Timeout = setTimeout(() => ctrl.abort(), IDLE_MS);
  const overallTimer = setTimeout(() => ctrl.abort(), 15 * 60_000);
  const bumpIdle = () => {
    clearTimeout(idleTimer);
    idleTimer = setTimeout(() => ctrl.abort(), IDLE_MS);
  };

  try {
    const res = await fetch(url, {
      headers: { 'User-Agent': 'MoonweelLauncher/3.0' },
      redirect: 'follow',
      signal: ctrl.signal
    });
    if (!res.ok || !res.body) {
      throw new Error(`Java ${targetMajor} indirilemedi (HTTP ${res.status}).`);
    }
    const total = Number(res.headers.get('content-length') || '0');
    let received = 0;
    let lastEmit = 0;
    const nodeStream = Readable.fromWeb(res.body as any);
    nodeStream.on('data', (chunk: Buffer) => {
      bumpIdle();
      received += chunk.length;
      const now = Date.now();
      if (total > 0 && now - lastEmit >= 180) {
        lastEmit = now;
        const pct = Math.min(78, Math.round((received / total) * 73) + 5);
        const mb = (received / (1024 * 1024)).toFixed(1);
        const totMb = (total / (1024 * 1024)).toFixed(1);
        onProgress(`Java ${targetMajor} indiriliyor... (${mb} / ${totMb} MB)`, pct);
      }
    });
    await pipeline(nodeStream, fs.createWriteStream(zipPath));
    if (total > 0 && fs.statSync(zipPath).size !== total) {
      throw new Error(`Java ${targetMajor} indirmesi eksik tamamlandı.`);
    }
  } catch (e: any) {
    try { if (fs.existsSync(zipPath)) await fsp.unlink(zipPath); } catch {}
    if (ctrl.signal.aborted) {
      throw new Error(`Java ${targetMajor} indirmesi zaman aşımına uğradı (bağlantı durdu). Tekrar dene.`);
    }
    throw e;
  } finally {
    clearTimeout(idleTimer);
    clearTimeout(overallTimer);
  }

  // Extract into staging directory first so an existing working Java is never wiped by a failed extract
  onProgress(`Java ${targetMajor} dosyaları çıkarılıyor...`, 82);
  if (fs.existsSync(stagingDir)) {
    await fsp.rm(stagingDir, { recursive: true, force: true });
  }
  await fsp.mkdir(stagingDir, { recursive: true });
  let fakePct = 82;
  const tick = setInterval(() => {
    fakePct = Math.min(93, fakePct + 1);
    onProgress(`Java ${targetMajor} dosyaları çıkarılıyor...`, fakePct);
  }, 900);
  try {
    const tarExe = path.join(process.env.SystemRoot || 'C:\\Windows', 'System32', 'tar.exe');
    let extracted = false;
    if (fs.existsSync(tarExe)) {
      try {
        await execFileAsync(tarExe, ['-xf', zipPath, '-C', stagingDir], {
          timeout: 180000,
          windowsHide: true
        });
        extracted = true;
      } catch {
        // Fall back to PowerShell Expand-Archive below
      }
    }
    if (!extracted) {
      await execFileAsync(
        'powershell.exe',
        ['-NoProfile', '-Command', `Expand-Archive -LiteralPath '${zipPath.replace(/'/g, "''")}' -DestinationPath '${stagingDir.replace(/'/g, "''")}' -Force`],
        { timeout: 180000, windowsHide: true }
      );
    }
  } catch (e) {
    try { await fsp.rm(stagingDir, { recursive: true, force: true }); } catch {}
    throw e;
  } finally {
    clearInterval(tick);
    try { if (fs.existsSync(zipPath)) await fsp.unlink(zipPath); } catch {}
  }

  onProgress(`Java ${targetMajor} doğrulanıyor...`, 95);
  const stagedExes = await findBinInDirAsync(stagingDir, 3);
  let validStaged = false;
  for (const exe of stagedExes) {
    const info = await probeJavaAsync(exe);
    if (info && info.major >= targetMajor) {
      validStaged = true;
      break;
    }
  }
  if (!validStaged) {
    try { await fsp.rm(stagingDir, { recursive: true, force: true }); } catch {}
    throw new Error(`Java ${targetMajor} çıkarıldı ancak geçerli javaw.exe bulunamadı.`);
  }

  if (fs.existsSync(targetDir)) {
    await fsp.rm(targetDir, { recursive: true, force: true });
  }
  await fsp.rename(stagingDir, targetDir);

  invalidateJavaCache();
  const exes = await findBinInDirAsync(targetDir, 3);
  for (const exe of exes) {
    const info = await probeJavaAsync(exe);
    if (info && info.major >= targetMajor) {
      onProgress(`Java ${targetMajor} hazır!`, 100);
      return info;
    }
  }
  throw new Error(`Java ${targetMajor} kuruldu ancak javaw.exe bulunamadı.`);
}

export async function installTemurinJava21(
  onProgress: (stage: string, percent: number) => void
): Promise<JavaInfo> {
  return installTemurinJava(21, onProgress);
}
