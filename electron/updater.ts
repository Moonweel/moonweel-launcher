import fs from 'node:fs';
import path from 'node:path';
import crypto from 'node:crypto';
import { execFileSync, spawn } from 'node:child_process';
import { Readable } from 'node:stream';
import { pipeline } from 'node:stream/promises';
import { app, shell } from 'electron';
import { APP_VERSION, fetchServerStatus } from './apiClient';
import { getDataRoot } from './store';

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

const ALLOWED_PREFIX = 'https://moonweel.net/launcher/download/';

let state: UpdateState = {
  phase: 'idle',
  currentVersion: APP_VERSION,
  latestVersion: APP_VERSION,
  notes: '',
  downloadUrl: '',
  sizeBytes: 0,
  sha256: '',
  percent: 0,
  downloadedPath: '',
  error: '',
  checkedAt: null
};

let downloadInFlight = false;
let installInFlight = false;
let listener: ((s: UpdateState) => void) | null = null;
let pollTimer: NodeJS.Timeout | null = null;

function notify() {
  if (listener) listener({ ...state });
}

export function setUpdateListener(cb: (s: UpdateState) => void) {
  listener = cb;
}

export function getUpdateState(): UpdateState {
  return { ...state };
}

export function compareSemver(a: string, b: string): number {
  const pa = String(a || '0.0.0').replace(/^v/i, '').split('.').map((x) => parseInt(x, 10) || 0);
  const pb = String(b || '0.0.0').replace(/^v/i, '').split('.').map((x) => parseInt(x, 10) || 0);
  for (let i = 0; i < 3; i++) {
    const da = pa[i] || 0;
    const db = pb[i] || 0;
    if (da > db) return 1;
    if (da < db) return -1;
  }
  return 0;
}

function extractInstallerVersion(fileName: string): string | null {
  const m = /^MoonweelLauncher-Setup-(\d+\.\d+\.\d+)\.exe$/i.exec(String(fileName || '').trim());
  return m ? m[1] : null;
}

function normalizeNestedInstallDir(dirPath: string): string {
  const cleaned = String(dirPath || '').replace(/[\\/]+$/, '');
  return cleaned.replace(/([\\/]+Programs)(?:[\\/]+Moonweel)+([\\/]+Moonweel Launcher)$/i, '$1$2');
}

function getUpdatesDir(): string {
  const dir = path.join(getDataRoot(), 'updates');
  fs.mkdirSync(dir, { recursive: true });
  return dir;
}

function sha256File(filePath: string): Promise<string> {
  return new Promise((resolve, reject) => {
    const hash = crypto.createHash('sha256');
    const stream = fs.createReadStream(filePath);
    stream.on('data', (chunk) => hash.update(chunk));
    stream.on('end', () => resolve(hash.digest('hex')));
    stream.on('error', reject);
  });
}

export async function checkForUpdates(opts: { autoDownload?: boolean; silent?: boolean; timeoutMs?: number; allowDuringInstall?: boolean } = {}): Promise<UpdateState> {
  if (downloadInFlight || (installInFlight && !opts.allowDuringInstall)) return getUpdateState();
  const before: UpdateState = { ...state };
  if (!opts.silent) {
    state = { ...state, phase: 'checking', error: '' };
    notify();
  }
  try {
    const res = await fetchServerStatus(opts.timeoutMs || 7000);
    if (installInFlight && !opts.allowDuringInstall) return getUpdateState();
    const rel = res?.release;
    if (!res || res.ok === false || rel?.offline || !rel?.version) {
      // Server unreachable: never report "up to date" and never drop an already prepared update
      throw new Error('Güncelleme sunucusuna ulaşılamadı. İnternet bağlantını kontrol et.');
    }
    const win = rel?.windows;
    const latest = String(rel?.version || APP_VERSION).trim();
    const notes = String(rel?.notes || '').trim();

    const winCandidate = {
      url: String(win?.url || '').trim(),
      sha: String(win?.sha256 || '').trim().toLowerCase(),
      size: Number(win?.sizeBytes || win?.size || 0)
    };
    const rootCandidate = {
      url: String(rel?.url || '').trim(),
      sha: String(rel?.sha256 || '').trim().toLowerCase(),
      size: Number(rel?.sizeBytes || rel?.size || 0)
    };
    const isValidForLatest = (c: { url: string; sha: string }) => {
      if (!c.url.startsWith(ALLOWED_PREFIX) || !/^[a-f0-9]{64}$/.test(c.sha)) return false;
      const fv = extractInstallerVersion(path.basename(c.url));
      return !fv || compareSemver(fv, latest) === 0;
    };
    const picked = isValidForLatest(winCandidate)
      ? winCandidate
      : isValidForLatest(rootCandidate)
        ? rootCandidate
        : { url: '', sha: '', size: 0 };
    const { url, sha, size } = picked;

    if (
      compareSemver(latest, APP_VERSION) > 0 &&
      url.startsWith(ALLOWED_PREFIX) &&
      /^[a-f0-9]{64}$/.test(sha)
    ) {
      const safeFile = path.basename(url);
      const targetPath = path.join(getUpdatesDir(), safeFile);
      // Reuse if already downloaded & SHA-256 matches
      if (fs.existsSync(targetPath)) {
        try {
          const existingSha = await sha256File(targetPath);
          if (existingSha === sha) {
            state = {
              phase: 'ready',
              currentVersion: APP_VERSION,
              latestVersion: latest,
              notes,
              downloadUrl: url,
              sizeBytes: size,
              sha256: sha,
              percent: 100,
              downloadedPath: targetPath,
              error: '',
              checkedAt: Date.now()
            };
            notify();
            return getUpdateState();
          }
          fs.unlinkSync(targetPath);
        } catch {}
      }

      state = {
        phase: 'available',
        currentVersion: APP_VERSION,
        latestVersion: latest,
        notes,
        downloadUrl: url,
        sizeBytes: size,
        sha256: sha,
        percent: 0,
        downloadedPath: '',
        error: '',
        checkedAt: Date.now()
      };
      notify();

      if (opts.autoDownload) {
        return await downloadUpdate();
      }
      return getUpdateState();
    }

    state = {
      ...state,
      phase: 'up-to-date',
      latestVersion: latest,
      notes,
      error: '',
      checkedAt: Date.now()
    };
    notify();
    return getUpdateState();
  } catch (err: any) {
    // Keep a prepared/visible update intact when a re-check fails (e.g. offline)
    const keepPhase = before.phase === 'ready' || before.phase === 'available';
    if (keepPhase && (before.phase !== 'ready' || (before.downloadedPath && fs.existsSync(before.downloadedPath)))) {
      state = { ...before };
      notify();
    } else if (!opts.silent) {
      state = {
        ...state,
        phase: 'error',
        error: String(err?.message || 'Güncelleme sunucusuna ulaşılamadı.'),
        checkedAt: Date.now()
      };
      notify();
    }
    return getUpdateState();
  }
}

export async function downloadUpdate(): Promise<UpdateState> {
  if (downloadInFlight) return getUpdateState();
  if (!state.downloadUrl || !state.downloadUrl.startsWith(ALLOWED_PREFIX) || !/^[a-f0-9]{64}$/.test(state.sha256)) {
    return { ...state, phase: 'error', error: 'Geçerli bir güncelleme paketi bulunamadı.' };
  }

  downloadInFlight = true;
  const dir = getUpdatesDir();
  const safeFile = path.basename(state.downloadUrl);
  const finalPath = path.join(dir, safeFile);
  const partPath = `${finalPath}.part`;

  state = { ...state, phase: 'downloading', percent: 1, error: '' };
  notify();

  try {
    // Clean only leftover .part files before downloading; preserve previously verified .exe until the new one is verified & renamed.
    for (const f of fs.readdirSync(dir)) {
      if (f.endsWith('.part') && f !== `${safeFile}.part`) {
        try { fs.unlinkSync(path.join(dir, f)); } catch {}
      }
    }

    // Abort if the connection stalls (no bytes for 30 s) or the whole download exceeds 20 min,
    // so a dead connection can never leave the updater stuck at "downloading x%" forever.
    const ctrl = new AbortController();
    const IDLE_MS = 30_000;
    const OVERALL_MS = 20 * 60_000;
    let idleTimer: NodeJS.Timeout | null = setTimeout(() => ctrl.abort(), IDLE_MS);
    const overallTimer = setTimeout(() => ctrl.abort(), OVERALL_MS);
    const bumpIdle = () => {
      if (idleTimer) clearTimeout(idleTimer);
      idleTimer = setTimeout(() => ctrl.abort(), IDLE_MS);
    };
    try {
      const res = await fetch(state.downloadUrl, {
        headers: { 'User-Agent': `MoonweelLauncher/${APP_VERSION}` },
        redirect: 'follow',
        signal: ctrl.signal
      });
      if (!res.ok || !res.body) {
        throw new Error(`Güncelleme indirilemedi (HTTP ${res.status}).`);
      }
      const total = Number(res.headers.get('content-length') || state.sizeBytes || 0);
      let received = 0;
      let lastEmit = 0;
      const nodeStream = Readable.fromWeb(res.body as any);
      nodeStream.on('data', (chunk: Buffer) => {
        bumpIdle();
        received += chunk.length;
        const now = Date.now();
        if (total > 0 && now - lastEmit >= 200) {
          lastEmit = now;
          const pct = Math.min(98, Math.max(1, Math.round((received / total) * 98)));
          state = { ...state, percent: pct };
          notify();
        }
      });
      await pipeline(nodeStream, fs.createWriteStream(partPath));
    } catch (e: any) {
      if (ctrl.signal.aborted) {
        throw new Error('Güncelleme indirmesi zaman aşımına uğradı (bağlantı durdu). Tekrar denenecek.');
      }
      throw e;
    } finally {
      if (idleTimer) clearTimeout(idleTimer);
      clearTimeout(overallTimer);
    }

    if (state.sizeBytes > 0) {
      const actualSize = fs.statSync(partPath).size;
      if (actualSize !== state.sizeBytes) {
        fs.unlinkSync(partPath);
        throw new Error('İndirilen dosya boyutu doğrulanamadı.');
      }
    }

    const actualSha = await sha256File(partPath);
    if (actualSha !== state.sha256) {
      fs.unlinkSync(partPath);
      throw new Error('Güncelleme SHA-256 güvenlik doğrulamasından geçemedi.');
    }

    if (fs.existsSync(finalPath)) fs.unlinkSync(finalPath);
    fs.renameSync(partPath, finalPath);

    // Clean older cached installers only after the newest package is safely verified & in place
    for (const f of fs.readdirSync(dir)) {
      if (
        (f.endsWith('.exe') || f.endsWith('.part')) &&
        f !== safeFile &&
        !/^moonweel-updater.*\.exe$/i.test(f)
      ) {
        try { fs.unlinkSync(path.join(dir, f)); } catch {}
      }
    }

    state = {
      ...state,
      phase: 'ready',
      percent: 100,
      downloadedPath: finalPath,
      error: ''
    };
    notify();
    return getUpdateState();
  } catch (err: any) {
    try { if (fs.existsSync(partPath)) fs.unlinkSync(partPath); } catch {}
    state = {
      ...state,
      phase: 'error',
      percent: 0,
      error: String(err?.message || 'Güncelleme indirilirken hata oluştu.')
    };
    notify();
    return getUpdateState();
  } finally {
    downloadInFlight = false;
  }
}

let updateHandedOff = false;

export function isUpdateHandedOff(): boolean {
  return updateHandedOff;
}

export function consumeJustUpdatedInfo(): { from: string; to: string; ts: number } | null {
  try {
    const p = path.join(getUpdatesDir(), 'just-updated.json');
    if (!fs.existsSync(p)) return null;
    const raw = JSON.parse(fs.readFileSync(p, 'utf8'));
    try { fs.unlinkSync(p); } catch {}
    if (raw && typeof raw.to === 'string' && compareSemver(APP_VERSION, raw.to) >= 0) {
      return { from: String(raw.from || ''), to: String(raw.to), ts: Number(raw.ts || Date.now()) };
    }
  } catch {}
  return null;
}

const UPDATER_HELPER_NAME = 'moonweel-updater.exe';

function resolveBundledUpdaterExe(): string | null {
  const candidates = [
    path.join(process.resourcesPath || '', UPDATER_HELPER_NAME),
    path.join(__dirname, '..', 'build', UPDATER_HELPER_NAME),
    path.join(__dirname, '..', '..', 'build', UPDATER_HELPER_NAME)
  ];
  for (const c of candidates) {
    if (c && fs.existsSync(c)) return c;
  }
  return null;
}

async function waitForFile(filePath: string, timeoutMs: number): Promise<boolean> {
  const deadline = Date.now() + timeoutMs;
  while (Date.now() < deadline) {
    if (fs.existsSync(filePath)) return true;
    await new Promise((resolve) => setTimeout(resolve, 60));
  }
  return fs.existsSync(filePath);
}

function isProcessRunning(imageName: string): boolean {
  if (process.platform !== 'win32') return false;
  try {
    const out = execFileSync('tasklist', ['/FI', `IMAGENAME eq ${imageName}`, '/NH', '/FO', 'CSV'], {
      encoding: 'utf8',
      timeout: 3000,
      windowsHide: true
    });
    return out.toLowerCase().includes(imageName.toLowerCase());
  } catch {
    return false;
  }
}

export interface UpdateFailureInfo {
  to: string;
  code: number;
  ts: number;
}

/** Reads (and clears) the marker the native helper writes when an install attempt fails. */
export function consumeUpdateFailedInfo(): UpdateFailureInfo | null {
  try {
    const p = path.join(getUpdatesDir(), 'update-failed.json');
    if (!fs.existsSync(p)) return null;
    const raw = JSON.parse(fs.readFileSync(p, 'utf8'));
    try { fs.unlinkSync(p); } catch {}
    if (raw && typeof raw.to === 'string') {
      const info = { to: String(raw.to), code: Number(raw.code || 0), ts: Number(raw.ts || Date.now()) };
      lastFailure = info;
      return info;
    }
  } catch {}
  return null;
}

let lastFailure: UpdateFailureInfo | null = null;

/** True when this exact version failed to install recently, so quit-time silent installs don't loop. */
export function recentlyFailedToInstall(version: string): boolean {
  if (!lastFailure) return false;
  return lastFailure.to === version && Date.now() - lastFailure.ts < 6 * 60 * 60 * 1000;
}

export async function installDownloadedUpdate(opts: { relaunch?: boolean; onBeforeExit?: () => void } = {}): Promise<{ ok: boolean; error?: string }> {
  const relaunch = opts.relaunch !== false;
  if (installInFlight) {
    return { ok: false, error: 'Güncelleme kurulumu zaten başlatıldı.' };
  }
  if (state.phase !== 'ready' || !state.downloadedPath || !fs.existsSync(state.downloadedPath)) {
    return { ok: false, error: 'İndirilmiş hazır güncelleme bulunamadı.' };
  }
  if (!app.isPackaged) {
    return { ok: false, error: 'Geliştirme modunda otomatik kurulum çalıştırılamaz.' };
  }

  installInFlight = true;
  try {
    // Always re-check if an even newer version dropped while the cached package was waiting,
    // so clicking "Güncelle" jumps straight to the latest release in a single step (never intermediate versions).
    if (relaunch) {
      const prevState = { ...state };
      try {
        const fresh = await checkForUpdates({
          autoDownload: false,
          silent: true,
          timeoutMs: 2600,
          allowDuringInstall: true
        });
        const isNewer = compareSemver(fresh.latestVersion, prevState.latestVersion) > 0;
        if (isNewer && fresh.phase === 'available') {
          const dl = await downloadUpdate();
          if (dl.phase !== 'ready' || !dl.downloadedPath || !fs.existsSync(dl.downloadedPath)) {
            state = prevState;
            notify();
          }
        } else if (isNewer && fresh.phase === 'ready' && fresh.downloadedPath && fs.existsSync(fresh.downloadedPath)) {
          // Newer package was already verified on disk by checkForUpdates; proceed with it directly.
        } else if (state.phase !== 'ready' || !state.downloadedPath || !fs.existsSync(state.downloadedPath)) {
          state = prevState;
          notify();
        }
      } catch {
        state = prevState;
        notify();
      }
    }

    const targetPath = state.downloadedPath;
    const targetVersion = state.latestVersion;
    const targetSha = state.sha256;

    if (!targetPath || !fs.existsSync(targetPath)) {
      // The cached package was replaced on the server during the re-check: fetch it fresh instead of crashing with ENOENT
      checkForUpdates({ autoDownload: true, silent: true, allowDuringInstall: true }).catch(() => {});
      return { ok: false, error: 'Güncelleme paketi yenilendi; en son sürüm indiriliyor, birazdan tekrar dene.' };
    }
    const fileVer = extractInstallerVersion(path.basename(targetPath));
    if (fileVer && compareSemver(fileVer, targetVersion) !== 0) {
      return { ok: false, error: `Güncelleme paketi sürümü uyuşmuyor (paket v${fileVer}, hedef v${targetVersion}).` };
    }
    const actualSha = await sha256File(targetPath);
    if (actualSha !== targetSha) {
      return { ok: false, error: 'Güncelleme dosyasının SHA-256 imzası uyuşmuyor.' };
    }
    const dir = getUpdatesDir();
    const exeName = path.basename(process.execPath);
    const sourceInstallDir = path.dirname(process.execPath);
    const installDir = normalizeNestedInstallDir(sourceInstallDir);
    const relaunchExe = path.join(installDir, exeName);
    const bundledHelper = resolveBundledUpdaterExe();

    if (!bundledHelper) {
      if (relaunch) await shell.openPath(targetPath);
      return { ok: false, error: 'Yardımcı güncelleyici bulunamadı; kurulum penceresi doğrudan açıldı.' };
    }

    // Clean stale staged updaters from older versions before staging fresh helper
    const safeTargetVer = String(targetVersion || 'latest').replace(/[^0-9A-Za-z._-]/g, '');
    const stagedUpdaterName = `moonweel-updater-${safeTargetVer}.exe`;
    for (const f of fs.readdirSync(dir)) {
      if (/^moonweel-updater.*\.exe$/i.test(f) && f.toLowerCase() !== stagedUpdaterName.toLowerCase()) {
        try { fs.unlinkSync(path.join(dir, f)); } catch {}
      }
    }

    // Stage native updater outside installDir so it locks zero application files during NSIS replace.
    const stagedUpdater = path.join(dir, stagedUpdaterName);
    try {
      fs.copyFileSync(bundledHelper, stagedUpdater);
    } catch {
      if (!fs.existsSync(stagedUpdater)) throw new Error('Güncelleyici çalışma klasörüne kopyalanamadı.');
    }

    const jobPath = path.join(dir, 'update-job.json');
    const logPath = path.join(dir, 'updater.log');
    const markerPath = path.join(dir, 'just-updated.json');
    const readyFlagPath = path.join(dir, 'updater.ready');
    const legacyPs1 = path.join(dir, 'apply-update.ps1');
    try { if (fs.existsSync(readyFlagPath)) fs.unlinkSync(readyFlagPath); } catch {}
    try { if (fs.existsSync(legacyPs1)) fs.unlinkSync(legacyPs1); } catch {}

    // Release media helper & shortcuts BEFORE launching updater so resources\moonweel-media.exe is never locked.
    if (relaunch) {
      try { opts.onBeforeExit?.(); } catch {}
      await new Promise((resolve) => setTimeout(resolve, 180));
    }

    const jobPayload = {
      installerPath: targetPath,
      installerSha256: targetSha,
      sourceInstallDir,
      installDir,
      relaunchExe,
      fromVersion: APP_VERSION,
      toVersion: targetVersion,
      logPath,
      markerPath,
      readyFlagPath,
      processName: path.basename(relaunchExe, path.extname(relaunchExe)),
      parentPid: process.pid,
      relaunch
    };
    fs.writeFileSync(jobPath, JSON.stringify(jobPayload, null, 2), 'utf8');

    // Launch strategy 1: explorer.exe (breaks Windows Job Object coupling so updater survives app.exit(0))
    try {
      const child = spawn('explorer.exe', [stagedUpdater], { detached: true, stdio: 'ignore' });
      child.unref();
    } catch {}

    let booted = await waitForFile(readyFlagPath, 4200);
    // Launch strategy 2: ShellExecute via Electron shell.openPath
    // (only if the first helper is not merely slow to start, e.g. antivirus scanning it; two helpers
    // running the same job would fight over the NSIS install and corrupt it)
    if (!booted && !isProcessRunning(stagedUpdaterName)) {
      try { await shell.openPath(stagedUpdater); } catch {}
      booted = await waitForFile(readyFlagPath, 2600);
    }
    if (!booted && isProcessRunning(stagedUpdaterName)) {
      booted = await waitForFile(readyFlagPath, 8000);
    }
    // Launch strategy 3: Direct detached spawn (works on Windows systems with custom Explorer policies)
    if (!booted && !isProcessRunning(stagedUpdaterName)) {
      try {
        const direct = spawn(stagedUpdater, [jobPath], { detached: true, stdio: 'ignore', windowsHide: false });
        direct.unref();
      } catch {}
      booted = await waitForFile(readyFlagPath, 2600);
    }

    if (!booted) {
      try {
        fs.appendFileSync(logPath, `[${new Date().toISOString()}] Handshake timeout; opening interactive installer fallback.\r\n`, 'utf8');
      } catch {}
      if (relaunch) {
        await shell.openPath(targetPath);
      }
      return { ok: false, error: 'Otomatik güncelleyici başlatılamadığı için kurulum penceresi doğrudan açıldı.' };
    }

    updateHandedOff = true;
    if (relaunch) {
      setTimeout(() => {
        app.exit(0);
      }, 120);
    }
    return { ok: true };
  } catch (err: any) {
    return { ok: false, error: String(err?.message || 'Güncelleme başlatılamadı.') };
  } finally {
    if (!updateHandedOff) installInFlight = false;
  }
}

export function startUpdateScheduler(shouldAutoDownload: () => boolean) {
  if (pollTimer) clearInterval(pollTimer);
  setTimeout(() => {
    checkForUpdates({ autoDownload: shouldAutoDownload(), silent: true }).catch(() => {});
  }, 2500);
  pollTimer = setInterval(() => {
    checkForUpdates({ autoDownload: shouldAutoDownload(), silent: true }).catch(() => {});
  }, 5 * 60 * 1000);
}
