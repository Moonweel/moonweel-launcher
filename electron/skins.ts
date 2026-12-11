import fs from 'node:fs';
import path from 'node:path';
import crypto from 'node:crypto';
import AdmZip from 'adm-zip';
import { nativeImage } from 'electron';
import { LauncherConfig, SavedSkin, SkinVariant, getDataRoot, getSharedVersionsDir, saveConfig } from './store';
import { getValidMicrosoftSession } from './msAuth';
import { APP_VERSION, applyLauncherSkin } from './apiClient';

const PNG_SIG = Buffer.from([137, 80, 78, 71, 13, 10, 26, 10]);
const MAX_LOCAL_BYTES = 128 * 1024;
const MAX_UPLOAD_INPUT_BYTES = 4 * 1024 * 1024;
const MAX_SERVER_PNG_BYTES = 96 * 1024;
const SKIN_CATALOG_BASE = 'https://moonweel.net/launcher/skins-catalog/';
const SKIN_CATALOG_URL = `${SKIN_CATALOG_BASE}catalog.json`;
const SKIN_CAT_ID_RE = /^cat-[a-z0-9_]{2,20}$/;
const SHA256_RE = /^[0-9a-f]{64}$/i;

export interface SkinCatalogCategory {
  id: string;
  label: string;
}

export interface SkinCatalogEntry {
  id: string;
  name: string;
  sourceName: string;
  category: string;
  variant: SkinVariant;
  url: string;
  thumbUrl: string;
  sha256: string;
}

let cachedSkinCatalog: { fetchedAt: number; categories: SkinCatalogCategory[]; skins: SkinCatalogEntry[] } | null = null;

export async function fetchSkinCatalog(force = false): Promise<{ categories: SkinCatalogCategory[]; skins: SkinCatalogEntry[] }> {
  if (!force && cachedSkinCatalog && Date.now() - cachedSkinCatalog.fetchedAt < 10 * 60 * 1000) {
    return { categories: cachedSkinCatalog.categories, skins: cachedSkinCatalog.skins };
  }
  const ctrl = new AbortController();
  const timer = setTimeout(() => ctrl.abort(), 12000);
  try {
    const res = await fetch(`${SKIN_CATALOG_URL}?t=${Math.floor(Date.now() / 300000)}`, {
      headers: { 'User-Agent': `MoonweelLauncher/${APP_VERSION}` },
      signal: ctrl.signal
    });
    if (!res.ok) throw new Error(`HTTP ${res.status}`);
    const data: any = await res.json();
    const categories: SkinCatalogCategory[] = Array.isArray(data?.categories)
      ? data.categories
          .filter((c: any) => c && typeof c.id === 'string' && typeof c.label === 'string')
          .map((c: any) => ({ id: c.id.slice(0, 24), label: c.label.slice(0, 32) }))
      : [];
    const skins: SkinCatalogEntry[] = Array.isArray(data?.skins)
      ? data.skins
          .map((raw: any): SkinCatalogEntry | null => {
            if (!raw || typeof raw !== 'object') return null;
            const id = String(raw.id || '').trim();
            const url = String(raw.url || '').trim();
            const thumbUrl = String(raw.thumbUrl || '').trim();
            const sha256 = String(raw.sha256 || '').trim().toLowerCase();
            if (!SKIN_CAT_ID_RE.test(id)) return null;
            if (!url.startsWith(`${SKIN_CATALOG_BASE}raw/`) || !thumbUrl.startsWith(`${SKIN_CATALOG_BASE}thumb/`)) return null;
            if (!SHA256_RE.test(sha256)) return null;
            return {
              id,
              name: String(raw.name || id).slice(0, 28),
              sourceName: String(raw.sourceName || raw.name || '').slice(0, 20),
              category: String(raw.category || 'classic').slice(0, 24),
              variant: raw.variant === 'slim' ? 'slim' : 'classic',
              url,
              thumbUrl,
              sha256
            };
          })
          .filter((x: SkinCatalogEntry | null): x is SkinCatalogEntry => Boolean(x))
      : [];
    if (skins.length > 0) {
      cachedSkinCatalog = { fetchedAt: Date.now(), categories, skins };
    }
    return { categories, skins };
  } finally {
    clearTimeout(timer);
  }
}

export async function addSkinFromCatalog(cfg: LauncherConfig, catalogSkinId: string): Promise<SkinViewItem> {
  const id = String(catalogSkinId || '').trim();
  if (!SKIN_CAT_ID_RE.test(id)) {
    throw new Error('Geçersiz katalog skin kimliği.');
  }
  const { skins } = await fetchSkinCatalog(false);
  const entry = skins.find((s) => s.id === id);
  if (!entry) {
    throw new Error('Seçilen skin katalogda bulunamadı.');
  }
  // Reuse already-saved copy if user already imported the exact same skin
  const existing = (cfg.savedSkins || []).find(
    (s) => s.sourceName && s.sourceName.toLowerCase() === entry.sourceName.toLowerCase()
  );
  if (existing) {
    const existingData = readSkinDataUrl(existing.filename);
    if (existingData) {
      cfg.activeSkinId = existing.id;
      saveConfig(cfg);
      return { ...existing, dataUrl: existingData };
    }
  }
  const ctrl = new AbortController();
  const timer = setTimeout(() => ctrl.abort(), 12000);
  let buf: Buffer;
  try {
    const res = await fetch(entry.url, {
      headers: { 'User-Agent': `MoonweelLauncher/${APP_VERSION}` },
      signal: ctrl.signal
    });
    if (!res.ok) throw new Error(`Skin indirilemedi (HTTP ${res.status}).`);
    buf = Buffer.from(await res.arrayBuffer());
  } finally {
    clearTimeout(timer);
  }
  const actualSha = crypto.createHash('sha256').update(buf).digest('hex').toLowerCase();
  if (actualSha !== entry.sha256) {
    throw new Error('Skin doğrulama hatası (SHA-256 uyuşmuyor).');
  }
  return addSkinFromBuffer(cfg, buf, entry.name, entry.variant, entry.sourceName);
}

export interface SkinViewItem extends SavedSkin {
  dataUrl: string;
}

export function getSkinsDir(): string {
  const dir = path.join(getDataRoot(), 'skins');
  fs.mkdirSync(dir, { recursive: true });
  return dir;
}

export function validateSkinPng(buf: Buffer): { width: number; height: number } {
  if (!Buffer.isBuffer(buf) || buf.length < 33) {
    throw new Error('Geçersiz PNG dosyası.');
  }
  if (buf.length > MAX_LOCAL_BYTES) {
    throw new Error('Skin dosyası çok büyük (en fazla 128 KB).');
  }
  if (!buf.subarray(0, 8).equals(PNG_SIG)) {
    throw new Error('Yalnızca gerçek PNG formatında skin dosyaları desteklenir.');
  }
  const width = buf.readUInt32BE(16);
  const height = buf.readUInt32BE(20);
  if (width !== 64 || (height !== 64 && height !== 32)) {
    throw new Error(`Geçersiz skin boyutu (${width}×${height}). Yalnızca 64×64 veya 64×32 Minecraft skin PNG kabul edilir.`);
  }
  return { width, height };
}

/**
 * Accept PNG/WebP/JPG/BMP Minecraft skin files (64×64, 64×32 or HD square/2:1 such as 128×128 / 256×256)
 * and convert them into crisp pixel-accurate 64×64 or 64×32 PNG bytes ready for Mojang and SkinsRestorer.
 */
export function normalizeSkinBuffer(buf: Buffer): { png: Buffer; width: number; height: number; converted: boolean } {
  if (!Buffer.isBuffer(buf) || buf.length < 33) {
    throw new Error('Geçersiz görsel dosyası.');
  }
  if (buf.length > MAX_UPLOAD_INPUT_BYTES) {
    throw new Error('Görsel dosyası çok büyük (en fazla 4 MB).');
  }
  if (buf.subarray(0, 8).equals(PNG_SIG) && buf.length <= MAX_SERVER_PNG_BYTES) {
    const w = buf.readUInt32BE(16);
    const h = buf.readUInt32BE(20);
    if (w === 64 && (h === 64 || h === 32)) {
      return { png: buf, width: w, height: h, converted: false };
    }
  }
  const img = nativeImage.createFromBuffer(buf);
  if (img.isEmpty()) {
    throw new Error('Skin dosyası okunamadı. Geçerli bir PNG, WebP veya JPG Minecraft skini seç.');
  }
  const { width: srcW, height: srcH } = img.getSize();
  const isSquare = srcW === srcH && srcW >= 64 && srcW <= 2048;
  const isLegacy = srcW === srcH * 2 && srcW >= 64 && srcW <= 2048;
  if (!isSquare && !isLegacy) {
    throw new Error(
      `Geçersiz skin boyutu (${srcW}×${srcH}). 64×64, 64×32 veya HD kare (128×128 / 256×256) Minecraft skin dokusu seç (ekran görüntüsü değil).`
    );
  }
  const dstW = 64;
  const dstH = isLegacy ? 32 : 64;
  const srcBmp = img.toBitmap();
  const dstBmp = Buffer.allocUnsafe(dstW * dstH * 4);
  for (let y = 0; y < dstH; y++) {
    const sy = Math.min(srcH - 1, Math.floor((y * srcH) / dstH));
    for (let x = 0; x < dstW; x++) {
      const sx = Math.min(srcW - 1, Math.floor((x * srcW) / dstW));
      const si = (sy * srcW + sx) * 4;
      const di = (y * dstW + x) * 4;
      dstBmp[di] = srcBmp[si];
      dstBmp[di + 1] = srcBmp[si + 1];
      dstBmp[di + 2] = srcBmp[si + 2];
      dstBmp[di + 3] = srcBmp[si + 3];
    }
  }
  const outPng = nativeImage.createFromBitmap(dstBmp, { width: dstW, height: dstH }).toPNG();
  validateSkinPng(outPng);
  return { png: outPng, width: dstW, height: dstH, converted: srcW !== dstW || srcH !== dstH || !buf.subarray(0, 8).equals(PNG_SIG) };
}

function readSkinDataUrl(filename: string): string | null {
  const full = path.join(getSkinsDir(), path.basename(filename));
  if (!fs.existsSync(full)) return null;
  try {
    const buf = fs.readFileSync(full);
    return `data:image/png;base64,${buf.toString('base64')}`;
  } catch {
    return null;
  }
}

export function listSavedSkins(cfg: LauncherConfig): { skins: SkinViewItem[]; activeSkinId: string } {
  const dir = getSkinsDir();
  const valid: SkinViewItem[] = [];
  const kept: SavedSkin[] = [];
  for (const s of cfg.savedSkins || []) {
    const full = path.join(dir, path.basename(s.filename));
    if (!fs.existsSync(full)) continue;
    const dataUrl = readSkinDataUrl(s.filename);
    if (!dataUrl) continue;
    kept.push(s);
    valid.push({ ...s, dataUrl });
  }
  if (kept.length !== (cfg.savedSkins || []).length) {
    cfg.savedSkins = kept;
    if (cfg.activeSkinId && !kept.some((k) => k.id === cfg.activeSkinId)) {
      cfg.activeSkinId = kept[0]?.id || '';
    }
    saveConfig(cfg);
  }
  return { skins: valid, activeSkinId: cfg.activeSkinId || '' };
}

export function addSkinFromBuffer(
  cfg: LauncherConfig,
  rawBuf: Buffer,
  rawName: string,
  variant: SkinVariant = 'classic',
  sourceName = ''
): SkinViewItem {
  const { png: buf } = normalizeSkinBuffer(rawBuf);
  const safeVar: SkinVariant = variant === 'slim' ? 'slim' : 'classic';
  const name = String(rawName || 'Özel Skin').trim().slice(0, 32) || 'Özel Skin';
  const id = `skin-${Date.now().toString(36)}-${crypto.randomBytes(2).toString('hex')}`;
  const filename = `${id}.png`;
  fs.writeFileSync(path.join(getSkinsDir(), filename), buf);
  const rec: SavedSkin = {
    id,
    name,
    filename,
    variant: safeVar,
    sourceName: sourceName.slice(0, 32),
    createdAt: Date.now()
  };
  cfg.savedSkins = [rec, ...(cfg.savedSkins || [])].slice(0, 100);
  cfg.activeSkinId = id;
  saveConfig(cfg);
  return { ...rec, dataUrl: `data:image/png;base64,${buf.toString('base64')}` };
}

export function listOfficialDefaultSkins(): { id: string; label: string; variant: SkinVariant; dataUrl?: string; lookup?: string }[] {
  const defs: { key: string; label: string; variant: SkinVariant; fallbackLookup?: string }[] = [
    { key: 'steve', label: 'Steve', variant: 'classic', fallbackLookup: 'MHF_Steve' },
    { key: 'alex', label: 'Alex', variant: 'slim', fallbackLookup: 'MHF_Alex' },
    { key: 'ari', label: 'Ari', variant: 'classic' },
    { key: 'efe', label: 'Efe', variant: 'slim' },
    { key: 'kai', label: 'Kai', variant: 'classic' },
    { key: 'makena', label: 'Makena', variant: 'slim' },
    { key: 'noor', label: 'Noor', variant: 'slim' },
    { key: 'sunny', label: 'Sunny', variant: 'classic' },
    { key: 'zuri', label: 'Zuri', variant: 'classic' }
  ];
  let zip: AdmZip | null = null;
  try {
    const vRoot = getSharedVersionsDir();
    if (fs.existsSync(vRoot)) {
      const dirs = fs.readdirSync(vRoot).sort().reverse();
      for (const d of dirs) {
        const jar = path.join(vRoot, d, `${d}.jar`);
        if (fs.existsSync(jar)) {
          zip = new AdmZip(jar);
          if (zip.getEntry('assets/minecraft/textures/entity/player/wide/steve.png')) break;
          zip = null;
        }
      }
    }
  } catch {
    zip = null;
  }

  const out: { id: string; label: string; variant: SkinVariant; dataUrl?: string; lookup?: string }[] = [];
  for (const d of defs) {
    if (zip) {
      const folder = d.variant === 'slim' ? 'slim' : 'wide';
      const entry =
        zip.getEntry(`assets/minecraft/textures/entity/player/${folder}/${d.key}.png`) ||
        zip.getEntry(`assets/minecraft/textures/entity/player/wide/${d.key}.png`);
      if (entry) {
        out.push({
          id: `def-${d.key}`,
          label: d.label,
          variant: d.variant,
          dataUrl: `data:image/png;base64,${entry.getData().toString('base64')}`
        });
        continue;
      }
    }
    if (d.fallbackLookup) {
      out.push({ id: `def-${d.key}`, label: d.label, variant: d.variant, lookup: d.fallbackLookup });
    }
  }
  return out;
}

export function addSkinFromFile(cfg: LauncherConfig, filePath: string, variant: SkinVariant = 'classic'): SkinViewItem {
  if (!filePath || !fs.existsSync(filePath)) {
    throw new Error('Seçilen dosya bulunamadı.');
  }
  const buf = fs.readFileSync(filePath);
  const baseName = path.basename(filePath).replace(/\.(png|webp|jpe?g|bmp)$/i, '');
  return addSkinFromBuffer(cfg, buf, baseName, variant);
}

export async function addSkinFromUsername(
  cfg: LauncherConfig,
  rawNick: string,
  variant: SkinVariant = 'classic',
  displayName?: string
): Promise<SkinViewItem> {
  const nick = String(rawNick || '').trim();
  if (!/^[A-Za-z0-9_]{2,20}$/.test(nick)) {
    throw new Error('Geçerli bir Minecraft kullanıcı adı girin.');
  }
  const urls = [
    `https://minotar.net/skin/${encodeURIComponent(nick)}`,
    `https://mc-heads.net/skin/${encodeURIComponent(nick)}`
  ];
  let lastErr = 'Skin indirilemedi.';
  for (const url of urls) {
    try {
      const ctrl = new AbortController();
      const t = setTimeout(() => ctrl.abort(), 9000);
      const res = await fetch(url, {
        headers: { 'User-Agent': `MoonweelLauncher/${APP_VERSION}` },
        signal: ctrl.signal
      });
      clearTimeout(t);
      if (!res.ok) {
        lastErr = `Skin bulunamadı (HTTP ${res.status}).`;
        continue;
      }
      const buf = Buffer.from(await res.arrayBuffer());
      return addSkinFromBuffer(cfg, buf, displayName || nick, variant, nick);
    } catch (e: any) {
      lastErr = String(e?.message || lastErr);
    }
  }
  throw new Error(lastErr);
}

export async function addSkinFromDataUrl(
  cfg: LauncherConfig,
  name: string,
  variant: SkinVariant,
  dataUrl: string,
  sourceName = ''
): Promise<SkinViewItem> {
  const m = String(dataUrl || '').match(/^data:image\/(png|jpeg|jpg|webp|bmp);base64,([A-Za-z0-9+/=\s]+)$/i);
  if (!m) throw new Error('Geçersiz görsel verisi (PNG, WebP veya JPG olmalı).');
  const buf = Buffer.from(m[2].replace(/\s+/g, ''), 'base64');
  return addSkinFromBuffer(cfg, buf, name, variant, sourceName);
}

export function selectSavedSkin(cfg: LauncherConfig, skinId: string): boolean {
  if (!skinId) {
    cfg.activeSkinId = '';
    saveConfig(cfg);
    return true;
  }
  if (!(cfg.savedSkins || []).some((s) => s.id === skinId)) return false;
  cfg.activeSkinId = skinId;
  saveConfig(cfg);
  return true;
}

export function updateSavedSkin(
  cfg: LauncherConfig,
  skinId: string,
  patch: { name?: string; variant?: SkinVariant }
): boolean {
  const rec = (cfg.savedSkins || []).find((s) => s.id === skinId);
  if (!rec) return false;
  if (typeof patch.name === 'string') {
    const n = patch.name.trim().slice(0, 32);
    if (n) rec.name = n;
  }
  if (patch.variant === 'classic' || patch.variant === 'slim') {
    rec.variant = patch.variant;
  }
  saveConfig(cfg);
  return true;
}

export function deleteSavedSkin(cfg: LauncherConfig, skinId: string): boolean {
  const rec = (cfg.savedSkins || []).find((s) => s.id === skinId);
  if (!rec) return false;
  cfg.savedSkins = (cfg.savedSkins || []).filter((s) => s.id !== skinId);
  if (cfg.activeSkinId === skinId) {
    cfg.activeSkinId = cfg.savedSkins[0]?.id || '';
  }
  saveConfig(cfg);
  try {
    const full = path.join(getSkinsDir(), path.basename(rec.filename));
    if (fs.existsSync(full)) fs.unlinkSync(full);
  } catch {}
  return true;
}

export async function applySkinLive(
  cfg: LauncherConfig,
  skinId: string,
  activeSessionId: string | null,
  hwid: string
): Promise<{ ok: boolean; target?: 'microsoft' | 'server'; queued?: boolean; code?: string; message?: string; error?: string }> {
  const rec = (cfg.savedSkins || []).find((s) => s.id === skinId);
  if (!rec) return { ok: false, error: 'Skin bulunamadı.' };
  const full = path.join(getSkinsDir(), path.basename(rec.filename));
  if (!fs.existsSync(full)) return { ok: false, error: 'Skin dosyası diskte bulunamadı.' };
  const rawBuf = fs.readFileSync(full);
  const { png: buf, converted } = normalizeSkinBuffer(rawBuf);
  if (converted) {
    try { fs.writeFileSync(full, buf); } catch {}
  }

  cfg.activeSkinId = skinId;
  saveConfig(cfg);

  // 1. Microsoft (Premium) account -> official Mojang skin upload API
  if (cfg.activeAccountType === 'microsoft' && cfg.activeMicrosoftUuid) {
    try {
      const sess = await getValidMicrosoftSession(cfg);
      const form = new FormData();
      form.set('variant', rec.variant === 'slim' ? 'slim' : 'classic');
      form.set('file', new Blob([new Uint8Array(buf)], { type: 'image/png' }), 'skin.png');
      const res = await fetch('https://api.minecraftservices.com/minecraft/profile/skins', {
        method: 'POST',
        headers: { Authorization: `Bearer ${sess.accessToken}` },
        body: form
      });
      if (!res.ok) {
        return { ok: false, error: `Mojang skin yükleme hatası (HTTP ${res.status}).` };
      }
      return {
        ok: true,
        target: 'microsoft',
        message: `"${rec.name}" Microsoft (Premium) hesabına başarıyla yüklendi!`
      };
    } catch (e: any) {
      return { ok: false, error: String(e?.message || 'Mojang skin yüklenemedi.') };
    }
  }

  // 2. AuthMe offline account -> verified Moonweel API + SkinsRestorer 15 on SMP
  const username = (cfg.activeUsername || '').trim();
  if (!/^[A-Za-z0-9_]{3,16}$/.test(username)) {
    return { ok: false, error: 'Önce sağ panelden geçerli bir kullanıcı adı kaydet.' };
  }
  if (!activeSessionId) {
    return {
      ok: false,
      code: 'NO_SESSION',
      error: 'Skin launcher içinde kaydedildi. Moonweel SMP’ye girdiğinde otomatik uygulanacak.'
    };
  }
  if (buf.length > MAX_SERVER_PNG_BYTES) {
    return { ok: false, error: 'Sunucuya yüklenecek skin en fazla 96 KB olabilir.' };
  }
  const res = await applyLauncherSkin(
    activeSessionId,
    username,
    hwid,
    rec.variant === 'slim' ? 'slim' : 'classic',
    buf.toString('base64')
  );
  if (res?.ok) {
    return { ok: true, target: 'server', message: res.message || `"${rec.name}" Moonweel SMP karakterine uygulandı!` };
  }
  return { ok: false, code: typeof res?.code === 'string' ? res.code : undefined, error: res?.error || 'Sunucuda skin uygulanamadı.' };
}
