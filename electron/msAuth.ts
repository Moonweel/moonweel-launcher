import http from 'node:http';
import crypto from 'node:crypto';
import { safeStorage, shell } from 'electron';
import { LauncherConfig, MicrosoftAccountRecord, saveConfig } from './store';
import { fetchServerStatus } from './apiClient';

const CALLBACK_PORT = 25595;
const REDIRECT_URI = `http://127.0.0.1:${CALLBACK_PORT}/callback`;
const UUID_RE = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

let activeServer: http.Server | null = null;
let cachedRemoteClientId = '';

function b64url(buf: Buffer): string {
  return buf.toString('base64').replace(/\+/g, '-').replace(/\//g, '_').replace(/=+$/, '');
}

function formatUuid(raw: string): string {
  const clean = raw.replace(/-/g, '').toLowerCase();
  if (clean.length !== 32) return raw;
  return `${clean.slice(0, 8)}-${clean.slice(8, 12)}-${clean.slice(12, 16)}-${clean.slice(16, 20)}-${clean.slice(20)}`;
}

function protectToken(plain: string): string {
  if (!safeStorage.isEncryptionAvailable()) {
    throw new Error('Bu sistemde güvenli OS token şifrelemesi (DPAPI) kullanılamıyor.');
  }
  return safeStorage.encryptString(plain).toString('base64');
}

function unprotectToken(enc: string): string {
  if (!enc || !safeStorage.isEncryptionAvailable()) return '';
  try {
    return safeStorage.decryptString(Buffer.from(enc, 'base64'));
  } catch {
    return '';
  }
}

export async function resolveMicrosoftClientId(cfg: LauncherConfig): Promise<string> {
  const local = String(cfg.settings?.msClientId || '').trim();
  if (UUID_RE.test(local)) return local;
  if (UUID_RE.test(cachedRemoteClientId)) return cachedRemoteClientId;
  try {
    const st = await fetchServerStatus();
    const remote = String(st?.microsoftClientId || '').trim();
    if (UUID_RE.test(remote)) {
      cachedRemoteClientId = remote;
      return remote;
    }
  } catch {
    // Ignore transient network errors
  }
  return '';
}

function callbackHtml(ok: boolean, title: string, desc: string): string {
  const color = ok ? '#38bdf8' : '#fb7185';
  return `<!doctype html><html lang="tr"><head><meta charset="utf-8"><title>${title}</title>
  <style>body{margin:0;min-height:100vh;display:flex;align-items:center;justify-content:center;background:#070b14;color:#eef3fb;font-family:Inter,Segoe UI,sans-serif}
  .card{max-width:420px;padding:32px;border-radius:16px;background:#0f172a;border:1px solid rgba(148,184,240,.2);text-align:center}
  h2{margin:0 0 10px;color:${color};font-size:20px}p{margin:0;color:#94a3b8;font-size:14px;line-height:1.55}</style>
  </head><body><div class="card"><h2>${title}</h2><p>${desc}</p></div></body></html>`;
}

async function exchangeMsTokenToMinecraft(msAccessToken: string): Promise<{
  uuid: string;
  username: string;
  mcAccessToken: string;
  expiresAt: number;
}> {
  // 1. Xbox Live authentication
  const xblRes = await fetch('https://user.auth.xboxlive.com/user/authenticate', {
    method: 'POST',
    headers: { 'Content-Type': 'application/json', Accept: 'application/json' },
    body: JSON.stringify({
      Properties: {
        AuthMethod: 'RPS',
        SiteName: 'user.auth.xboxlive.com',
        RpsTicket: `d=${msAccessToken}`
      },
      RelyingParty: 'http://auth.xboxlive.com',
      TokenType: 'JWT'
    })
  });
  if (!xblRes.ok) throw new Error(`Xbox Live doğrulaması başarısız (HTTP ${xblRes.status}).`);
  const xbl: any = await xblRes.json();
  const xblToken = xbl?.Token;
  const uhs = xbl?.DisplayClaims?.xui?.[0]?.uhs;
  if (!xblToken || !uhs) throw new Error('Xbox Live jetonu alınamadı.');

  // 2. XSTS token for Minecraft Services
  const xstsRes = await fetch('https://xsts.auth.xboxlive.com/xsts/authorize', {
    method: 'POST',
    headers: { 'Content-Type': 'application/json', Accept: 'application/json' },
    body: JSON.stringify({
      Properties: { SandboxId: 'RETAIL', UserTokens: [xblToken] },
      RelyingParty: 'rp://api.minecraftservices.com/',
      TokenType: 'JWT'
    })
  });
  const xsts: any = await xstsRes.json();
  if (!xstsRes.ok) {
    const xerr = Number(xsts?.XErr || 0);
    if (xerr === 2148916233) throw new Error('Bu Microsoft hesabında Xbox profili yok. Önce xbox.com üzerinden bir profil oluşturun.');
    if (xerr === 2148916235) throw new Error('Xbox Live bu hesap bölgesinde kullanılamıyor.');
    if (xerr === 2148916238) throw new Error('18 yaş altı hesaplarda Microsoft Aile grubu onayı gerekiyor.');
    throw new Error(`XSTS doğrulaması başarısız (kod: ${xerr || xstsRes.status}).`);
  }
  const xstsToken = xsts?.Token;
  if (!xstsToken) throw new Error('XSTS jetonu alınamadı.');

  // 3. Minecraft Services login
  const mcRes = await fetch('https://api.minecraftservices.com/authentication/login_with_xbox', {
    method: 'POST',
    headers: { 'Content-Type': 'application/json', Accept: 'application/json' },
    body: JSON.stringify({ identityToken: `XBL3.0 x=${uhs};${xstsToken}` })
  });
  if (!mcRes.ok) {
    throw new Error(
      `Minecraft OAuth reddedildi (HTTP ${mcRes.status}). Azure uygulamanızın Mojang tarafından (aka.ms/mce-reviewappid) onaylı olduğundan emin olun.`
    );
  }
  const mcAuth: any = await mcRes.json();
  const mcAccessToken = mcAuth?.access_token;
  const expiresIn = Number(mcAuth?.expires_in || 86400);
  if (!mcAccessToken) throw new Error('Minecraft erişim jetonu alınamadı.');

  // 4. Fetch Java Edition profile (confirms ownership)
  const profRes = await fetch('https://api.minecraftservices.com/minecraft/profile', {
    headers: { Authorization: `Bearer ${mcAccessToken}` }
  });
  if (profRes.status === 404) {
    throw new Error('Bu Microsoft hesabında Minecraft: Java Edition sahipliği bulunamadı.');
  }
  if (!profRes.ok) throw new Error(`Minecraft profili alınamadı (HTTP ${profRes.status}).`);
  const prof: any = await profRes.json();
  if (!prof?.id || !prof?.name) throw new Error('Geçersiz Minecraft profil yanıtı.');

  return {
    uuid: formatUuid(String(prof.id)),
    username: String(prof.name),
    mcAccessToken,
    expiresAt: Date.now() + Math.max(300, expiresIn - 300) * 1000
  };
}

export function cancelMicrosoftLogin() {
  if (activeServer) {
    try { activeServer.close(); } catch {}
    activeServer = null;
  }
}

export async function startMicrosoftLogin(cfg: LauncherConfig): Promise<{
  ok: boolean;
  code?: string;
  account?: { uuid: string; username: string };
  error?: string;
}> {
  const clientId = await resolveMicrosoftClientId(cfg);
  if (!clientId) {
    return {
      ok: false,
      code: 'NOT_CONFIGURED',
      error: 'Microsoft girişi için Azure Uygulama Kimliği (Client ID) henüz tanımlanmamış.'
    };
  }

  cancelMicrosoftLogin();
  const verifier = b64url(crypto.randomBytes(48));
  const challenge = b64url(crypto.createHash('sha256').update(verifier).digest());
  const state = b64url(crypto.randomBytes(16));

  const code = await new Promise<string>((resolve, reject) => {
    let settled = false;
    const finish = (fn: () => void) => {
      if (settled) return;
      settled = true;
      clearTimeout(timeout);
      cancelMicrosoftLogin();
      fn();
    };

    const server = http.createServer((req, res) => {
      const urlObj = new URL(req.url || '/', `http://127.0.0.1:${CALLBACK_PORT}`);
      if (urlObj.pathname !== '/callback') {
        res.writeHead(404);
        res.end();
        return;
      }
      const err = urlObj.searchParams.get('error');
      const errDesc = urlObj.searchParams.get('error_description');
      const gotState = urlObj.searchParams.get('state');
      const authCode = urlObj.searchParams.get('code');

      if (err) {
        res.writeHead(200, { 'Content-Type': 'text/html; charset=utf-8' });
        res.end(callbackHtml(false, 'Giriş İptal Edildi', 'Microsoft oturumu tamamlanmadı. Bu sekmeyi kapatabilirsin.'));
        finish(() => reject(new Error(errDesc || 'Microsoft girişi iptal edildi.')));
        return;
      }
      if (!authCode || gotState !== state) {
        res.writeHead(400, { 'Content-Type': 'text/html; charset=utf-8' });
        res.end(callbackHtml(false, 'Güvenlik Hatası', 'OAuth doğrulama durumu eşleşmedi. Launcher’dan tekrar dene.'));
        finish(() => reject(new Error('OAuth güvenlik durumu (state) eşleşmedi.')));
        return;
      }
      res.writeHead(200, { 'Content-Type': 'text/html; charset=utf-8' });
      res.end(callbackHtml(true, 'Giriş Başarılı!', 'Moonweel Launcher’a dönebilir, bu sekmeyi kapatabilirsin.'));
      finish(() => resolve(authCode));
    });

    activeServer = server;
    server.on('error', (e: any) => {
      finish(() => reject(new Error(`Yerel OAuth portu (${CALLBACK_PORT}) dinlenemedi: ${e?.message || e}`)));
    });

    const timeout = setTimeout(() => {
      finish(() => reject(new Error('Microsoft girişi zaman aşımına uğradı (3 dk). Tekrar dene.')));
    }, 180_000);

    server.listen(CALLBACK_PORT, '127.0.0.1', () => {
      const params = new URLSearchParams({
        client_id: clientId,
        response_type: 'code',
        redirect_uri: REDIRECT_URI,
        response_mode: 'query',
        scope: 'XboxLive.signin offline_access',
        code_challenge: challenge,
        code_challenge_method: 'S256',
        state,
        prompt: 'select_account'
      });
      shell.openExternal(`https://login.microsoftonline.com/consumers/oauth2/v2.0/authorize?${params}`).catch((e) => {
        finish(() => reject(new Error(`Tarayıcı açılamadı: ${e?.message || e}`)));
      });
    });
  });

  const tokRes = await fetch('https://login.microsoftonline.com/consumers/oauth2/v2.0/token', {
    method: 'POST',
    headers: { 'Content-Type': 'application/x-www-form-urlencoded' },
    body: new URLSearchParams({
      client_id: clientId,
      grant_type: 'authorization_code',
      code,
      redirect_uri: REDIRECT_URI,
      code_verifier: verifier,
      scope: 'XboxLive.signin offline_access'
    })
  });
  const tok: any = await tokRes.json();
  if (!tokRes.ok || !tok?.access_token) {
    return { ok: false, error: tok?.error_description || 'Microsoft erişim jetonu alınamadı.' };
  }

  const mc = await exchangeMsTokenToMinecraft(tok.access_token);
  const record: MicrosoftAccountRecord = {
    uuid: mc.uuid,
    username: mc.username,
    expiresAt: mc.expiresAt,
    encryptedAccess: protectToken(mc.mcAccessToken),
    encryptedRefresh: protectToken(String(tok.refresh_token || '')),
    addedAt: Date.now()
  };

  cfg.microsoftAccounts = [
    record,
    ...(cfg.microsoftAccounts || []).filter((a) => a.uuid.toLowerCase() !== mc.uuid.toLowerCase())
  ].slice(0, 6);
  cfg.activeAccountType = 'microsoft';
  cfg.activeMicrosoftUuid = mc.uuid;
  cfg.activeUsername = mc.username;
  saveConfig(cfg);

  return { ok: true, account: { uuid: mc.uuid, username: mc.username } };
}

export async function getValidMicrosoftSession(cfg: LauncherConfig): Promise<{
  username: string;
  uuid: string;
  accessToken: string;
}> {
  const rec = (cfg.microsoftAccounts || []).find(
    (a) => a.uuid.toLowerCase() === String(cfg.activeMicrosoftUuid || '').toLowerCase()
  );
  if (!rec) {
    throw new Error('Seçili Microsoft hesabı bulunamadı. Lütfen sağ panelden tekrar giriş yapın.');
  }

  const cachedAccess = unprotectToken(rec.encryptedAccess);
  if (cachedAccess && rec.expiresAt > Date.now() + 60_000) {
    return { username: rec.username, uuid: rec.uuid, accessToken: cachedAccess };
  }

  const refreshToken = unprotectToken(rec.encryptedRefresh);
  const clientId = await resolveMicrosoftClientId(cfg);
  if (!refreshToken || !clientId) {
    throw new Error('Microsoft oturumunun süresi doldu. Sağ panelden tekrar "Microsoft ile Giriş Yap" kullanın.');
  }

  const tokRes = await fetch('https://login.microsoftonline.com/consumers/oauth2/v2.0/token', {
    method: 'POST',
    headers: { 'Content-Type': 'application/x-www-form-urlencoded' },
    body: new URLSearchParams({
      client_id: clientId,
      grant_type: 'refresh_token',
      refresh_token: refreshToken,
      scope: 'XboxLive.signin offline_access'
    })
  });
  const tok: any = await tokRes.json();
  if (!tokRes.ok || !tok?.access_token) {
    throw new Error('Microsoft oturumu yenilenemedi. Lütfen tekrar giriş yapın.');
  }

  const mc = await exchangeMsTokenToMinecraft(tok.access_token);
  rec.username = mc.username;
  rec.expiresAt = mc.expiresAt;
  rec.encryptedAccess = protectToken(mc.mcAccessToken);
  if (tok.refresh_token) {
    rec.encryptedRefresh = protectToken(String(tok.refresh_token));
  }
  cfg.activeUsername = mc.username;
  saveConfig(cfg);
  return { username: mc.username, uuid: mc.uuid, accessToken: mc.mcAccessToken };
}
