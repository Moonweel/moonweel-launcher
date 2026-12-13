//! Microsoft account login — 1:1 port of `electron/msAuth.ts`.
//!
//! OAuth2 authorization-code + PKCE through the system browser with a loopback redirect
//! (`http://127.0.0.1:25595/callback`), then Xbox Live → XSTS → Minecraft Services token exchange
//! and Java Edition profile fetch. Tokens are stored DPAPI-protected via `mw_core::secret`;
//! legacy Electron `safeStorage` blobs are still readable and transparently re-saved as DPAPI.
use anyhow::{anyhow, bail, Result};
use base64::engine::general_purpose::URL_SAFE_NO_PAD;
use base64::Engine;
use mw_core::secret::{is_legacy, protect_token, unprotect_token};
use mw_core::store::{self, MicrosoftAccountRecord};
use mw_core::{http, now_ms};
use once_cell::sync::Lazy;
use parking_lot::Mutex;
use rand::RngCore;
use regex::Regex;
use serde_json::{json, Value};
use sha2::{Digest, Sha256};
use std::time::Duration;
use tokio::io::{AsyncReadExt, AsyncWriteExt};
use tokio::net::{TcpListener, TcpStream};
use tokio::sync::{mpsc, oneshot};

pub const CALLBACK_PORT: u16 = 25595;
pub const REDIRECT_URI: &str = "http://127.0.0.1:25595/callback";
const SCOPE: &str = "XboxLive.signin offline_access";
const AUTHORIZE_URL: &str = "https://login.microsoftonline.com/consumers/oauth2/v2.0/authorize";
const TOKEN_URL: &str = "https://login.microsoftonline.com/consumers/oauth2/v2.0/token";
const LOGIN_TIMEOUT: Duration = Duration::from_millis(180_000);
const HTTP_TIMEOUT: Duration = Duration::from_secs(30);

static UUID_RE: Lazy<Regex> = Lazy::new(|| {
    Regex::new(r"(?i)^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$").unwrap()
});

static CACHED_REMOTE_CLIENT_ID: Lazy<Mutex<String>> = Lazy::new(|| Mutex::new(String::new()));

/// Equivalent of the TS `activeServer`: (generation, cancel signal) of the running loopback server.
static ACTIVE_SERVER: Lazy<Mutex<Option<(u64, oneshot::Sender<()>)>>> = Lazy::new(|| Mutex::new(None));
static GENERATION: Lazy<Mutex<u64>> = Lazy::new(|| Mutex::new(0));

#[derive(Debug, Clone)]
pub struct MsSession {
    pub username: String,
    pub uuid: String,
    pub access_token: String,
}

impl MsSession {
    /// Same shape as the TS `{ username, uuid, accessToken }`.
    pub fn to_json(&self) -> Value {
        json!({ "username": self.username, "uuid": self.uuid, "accessToken": self.access_token })
    }
}

fn b64url(buf: &[u8]) -> String {
    URL_SAFE_NO_PAD.encode(buf)
}

fn random_bytes(n: usize) -> Vec<u8> {
    let mut v = vec![0u8; n];
    rand::thread_rng().fill_bytes(&mut v);
    v
}

fn format_uuid(raw: &str) -> String {
    let clean = raw.replace('-', "").to_lowercase();
    if clean.len() != 32 || !clean.is_ascii() {
        return raw.to_string();
    }
    format!("{}-{}-{}-{}-{}", &clean[0..8], &clean[8..12], &clean[12..16], &clean[16..20], &clean[20..])
}

/// TS `protectToken`: throws when OS encryption is unavailable.
fn protect_token_checked(plain: &str) -> Result<String> {
    let enc = protect_token(plain);
    if enc.is_empty() && !plain.is_empty() {
        bail!("Bu sistemde güvenli OS token şifrelemesi (DPAPI) kullanılamıyor.");
    }
    Ok(enc)
}

/// JS truthy string conversion of a JSON value (`String(v || '')`).
fn js_str(v: Option<&Value>) -> String {
    match v {
        Some(Value::String(s)) => s.clone(),
        Some(Value::Number(n)) => {
            if n.as_f64() == Some(0.0) {
                String::new()
            } else {
                n.to_string()
            }
        }
        Some(Value::Bool(true)) => "true".into(),
        _ => String::new(),
    }
}

fn js_num(v: Option<&Value>) -> Option<f64> {
    match v {
        Some(Value::Number(n)) => n.as_f64(),
        Some(Value::String(s)) => s.trim().parse::<f64>().ok(),
        _ => None,
    }
}

pub async fn resolve_microsoft_client_id() -> String {
    let local = store::config().settings.ms_client_id.trim().to_string();
    if UUID_RE.is_match(&local) {
        return local;
    }
    let cached = CACHED_REMOTE_CLIENT_ID.lock().clone();
    if UUID_RE.is_match(&cached) {
        return cached;
    }
    let st = mw_core::api::fetch_server_status(7000).await;
    let remote = js_str(st.get("microsoftClientId")).trim().to_string();
    if UUID_RE.is_match(&remote) {
        *CACHED_REMOTE_CLIENT_ID.lock() = remote.clone();
        return remote;
    }
    String::new()
}

fn callback_html(ok: bool, title: &str, desc: &str) -> String {
    let color = if ok { "#38bdf8" } else { "#fb7185" };
    format!(
        r#"<!doctype html><html lang="tr"><head><meta charset="utf-8"><title>{title}</title>
  <style>body{{margin:0;min-height:100vh;display:flex;align-items:center;justify-content:center;background:#070b14;color:#eef3fb;font-family:Inter,Segoe UI,sans-serif}}
  .card{{max-width:420px;padding:32px;border-radius:16px;background:#0f172a;border:1px solid rgba(148,184,240,.2);text-align:center}}
  h2{{margin:0 0 10px;color:{color};font-size:20px}}p{{margin:0;color:#94a3b8;font-size:14px;line-height:1.55}}</style>
  </head><body><div class="card"><h2>{title}</h2><p>{desc}</p></div></body></html>"#
    )
}

struct McAuth {
    uuid: String,
    username: String,
    mc_access_token: String,
    expires_at: i64,
}

async fn post_json(url: &str, body: Value) -> Result<(reqwest::StatusCode, Value)> {
    let res = http()
        .post(url)
        .timeout(HTTP_TIMEOUT)
        .header("Content-Type", "application/json")
        .header("Accept", "application/json")
        .body(serde_json::to_string(&body)?)
        .send()
        .await?;
    let status = res.status();
    let v = res.json::<Value>().await.unwrap_or(Value::Null);
    Ok((status, v))
}

async fn exchange_ms_token_to_minecraft(ms_access_token: &str) -> Result<McAuth> {
    // 1. Xbox Live authentication
    let (st, xbl) = post_json(
        "https://user.auth.xboxlive.com/user/authenticate",
        json!({
            "Properties": {
                "AuthMethod": "RPS",
                "SiteName": "user.auth.xboxlive.com",
                "RpsTicket": format!("d={}", ms_access_token)
            },
            "RelyingParty": "http://auth.xboxlive.com",
            "TokenType": "JWT"
        }),
    )
    .await?;
    if !st.is_success() {
        bail!("Xbox Live doğrulaması başarısız (HTTP {}).", st.as_u16());
    }
    let xbl_token = js_str(xbl.get("Token"));
    let uhs = js_str(xbl.pointer("/DisplayClaims/xui/0/uhs"));
    if xbl_token.is_empty() || uhs.is_empty() {
        bail!("Xbox Live jetonu alınamadı.");
    }

    // 2. XSTS token for Minecraft Services
    let (st, xsts) = post_json(
        "https://xsts.auth.xboxlive.com/xsts/authorize",
        json!({
            "Properties": { "SandboxId": "RETAIL", "UserTokens": [xbl_token] },
            "RelyingParty": "rp://api.minecraftservices.com/",
            "TokenType": "JWT"
        }),
    )
    .await?;
    if !st.is_success() {
        let xerr = js_num(xsts.get("XErr")).unwrap_or(0.0) as i64;
        match xerr {
            2148916233 => bail!("Bu Microsoft hesabında Xbox profili yok. Önce xbox.com üzerinden bir profil oluşturun."),
            2148916235 => bail!("Xbox Live bu hesap bölgesinde kullanılamıyor."),
            2148916238 => bail!("18 yaş altı hesaplarda Microsoft Aile grubu onayı gerekiyor."),
            _ => {}
        }
        let code = if xerr != 0 { xerr.to_string() } else { st.as_u16().to_string() };
        bail!("XSTS doğrulaması başarısız (kod: {}).", code);
    }
    let xsts_token = js_str(xsts.get("Token"));
    if xsts_token.is_empty() {
        bail!("XSTS jetonu alınamadı.");
    }

    // 3. Minecraft Services login
    let (st, mc_auth) = post_json(
        "https://api.minecraftservices.com/authentication/login_with_xbox",
        json!({ "identityToken": format!("XBL3.0 x={};{}", uhs, xsts_token) }),
    )
    .await?;
    if !st.is_success() {
        bail!(
            "Minecraft OAuth reddedildi (HTTP {}). Azure uygulamanızın Mojang tarafından (aka.ms/mce-reviewappid) onaylı olduğundan emin olun.",
            st.as_u16()
        );
    }
    let mc_access_token = js_str(mc_auth.get("access_token"));
    let expires_in = js_num(mc_auth.get("expires_in")).filter(|n| *n != 0.0 && n.is_finite()).unwrap_or(86400.0);
    if mc_access_token.is_empty() {
        bail!("Minecraft erişim jetonu alınamadı.");
    }

    // 4. Fetch Java Edition profile (confirms ownership)
    let prof_res = http()
        .get("https://api.minecraftservices.com/minecraft/profile")
        .timeout(HTTP_TIMEOUT)
        .header("Authorization", format!("Bearer {}", mc_access_token))
        .send()
        .await?;
    let st = prof_res.status();
    if st.as_u16() == 404 {
        bail!("Bu Microsoft hesabında Minecraft: Java Edition sahipliği bulunamadı.");
    }
    if !st.is_success() {
        bail!("Minecraft profili alınamadı (HTTP {}).", st.as_u16());
    }
    let prof: Value = prof_res.json().await.unwrap_or(Value::Null);
    let id = js_str(prof.get("id"));
    let name = js_str(prof.get("name"));
    if id.is_empty() || name.is_empty() {
        bail!("Geçersiz Minecraft profil yanıtı.");
    }

    let secs = (expires_in - 300.0).max(300.0);
    Ok(McAuth {
        uuid: format_uuid(&id),
        username: name,
        mc_access_token,
        expires_at: now_ms() + (secs * 1000.0) as i64,
    })
}

pub fn cancel_microsoft_login() {
    if let Some((_, tx)) = ACTIVE_SERVER.lock().take() {
        let _ = tx.send(());
    }
}

fn clear_active(gen: u64) {
    let mut g = ACTIVE_SERVER.lock();
    if matches!(&*g, Some((id, _)) if *id == gen) {
        *g = None;
    }
}

/// Outcome of a single `/callback` hit: `Ok(code)` or `Err(message)`.
type CallbackOutcome = std::result::Result<String, String>;

async fn write_response(stream: &mut TcpStream, status: &str, html: Option<&str>) {
    let body = html.unwrap_or("");
    let mut head = format!("HTTP/1.1 {}\r\n", status);
    if html.is_some() {
        head.push_str("Content-Type: text/html; charset=utf-8\r\n");
    }
    head.push_str(&format!("Content-Length: {}\r\nConnection: close\r\n\r\n", body.len()));
    let _ = stream.write_all(head.as_bytes()).await;
    let _ = stream.write_all(body.as_bytes()).await;
    let _ = stream.flush().await;
    let _ = stream.shutdown().await;
}

/// Minimal HTTP/1.x request handler for the loopback redirect.
/// Returns `Some(outcome)` when the request was a `/callback` hit that settles the login.
async fn handle_connection(mut stream: TcpStream, state: String) -> Option<CallbackOutcome> {
    let mut buf = Vec::with_capacity(2048);
    let mut chunk = [0u8; 2048];
    let read = async {
        loop {
            let n = stream.read(&mut chunk).await.ok()?;
            if n == 0 {
                break;
            }
            buf.extend_from_slice(&chunk[..n]);
            if buf.windows(4).any(|w| w == b"\r\n\r\n") || buf.len() > 32 * 1024 {
                break;
            }
        }
        Some(())
    };
    tokio::time::timeout(Duration::from_secs(15), read).await.ok()??;
    let head = String::from_utf8_lossy(&buf).to_string();
    let target = head.lines().next()?.split_whitespace().nth(1).unwrap_or("/").to_string();
    let url = url::Url::parse(&format!("http://127.0.0.1:{}", CALLBACK_PORT))
        .and_then(|b| b.join(&target))
        .ok();
    let url = match url {
        Some(u) if u.path() == "/callback" => u,
        _ => {
            write_response(&mut stream, "404 Not Found", None).await;
            return None;
        }
    };
    let param = |k: &str| url.query_pairs().find(|(n, _)| n == k).map(|(_, v)| v.to_string());
    let err = param("error").filter(|s| !s.is_empty());
    let err_desc = param("error_description").filter(|s| !s.is_empty());
    let got_state = param("state");
    let auth_code = param("code").filter(|s| !s.is_empty());

    if err.is_some() {
        let html = callback_html(false, "Giriş İptal Edildi", "Microsoft oturumu tamamlanmadı. Bu sekmeyi kapatabilirsin.");
        write_response(&mut stream, "200 OK", Some(&html)).await;
        return Some(Err(err_desc.unwrap_or_else(|| "Microsoft girişi iptal edildi.".into())));
    }
    let code = match auth_code {
        Some(c) if got_state.as_deref() == Some(state.as_str()) => c,
        _ => {
            let html = callback_html(false, "Güvenlik Hatası", "OAuth doğrulama durumu eşleşmedi. Launcher’dan tekrar dene.");
            write_response(&mut stream, "400 Bad Request", Some(&html)).await;
            return Some(Err("OAuth güvenlik durumu (state) eşleşmedi.".into()));
        }
    };
    let html = callback_html(true, "Giriş Başarılı!", "Moonweel Launcher’a dönebilir, bu sekmeyi kapatabilirsin.");
    write_response(&mut stream, "200 OK", Some(&html)).await;
    Some(Ok(code))
}

/// Runs the loopback server until the browser hits `/callback`, the user cancels, or 3 minutes pass.
async fn wait_for_auth_code(client_id: &str, challenge: &str, state: &str) -> Result<String> {
    let gen = {
        let mut g = GENERATION.lock();
        *g += 1;
        *g
    };
    let (cancel_tx, mut cancel_rx) = oneshot::channel::<()>();
    *ACTIVE_SERVER.lock() = Some((gen, cancel_tx));

    // A just-cancelled previous attempt may still be releasing the port: retry briefly.
    let mut attempt = 0;
    let listener = loop {
        match TcpListener::bind(("127.0.0.1", CALLBACK_PORT)).await {
            Ok(l) => break l,
            Err(_) if attempt < 10 => {
                attempt += 1;
                tokio::time::sleep(Duration::from_millis(100)).await;
            }
            Err(e) => {
                clear_active(gen);
                bail!("Yerel OAuth portu ({}) dinlenemedi: {}", CALLBACK_PORT, e);
            }
        }
    };

    let query = url::form_urlencoded::Serializer::new(String::new())
        .append_pair("client_id", client_id)
        .append_pair("response_type", "code")
        .append_pair("redirect_uri", REDIRECT_URI)
        .append_pair("response_mode", "query")
        .append_pair("scope", SCOPE)
        .append_pair("code_challenge", challenge)
        .append_pair("code_challenge_method", "S256")
        .append_pair("state", state)
        .append_pair("prompt", "select_account")
        .finish();
    if !mw_core::util::open_external(&format!("{}?{}", AUTHORIZE_URL, query)) {
        clear_active(gen);
        bail!("Tarayıcı açılamadı: {}", "varsayılan tarayıcı başlatılamadı");
    }

    let (tx, mut rx) = mpsc::unbounded_channel::<CallbackOutcome>();
    let deadline = tokio::time::sleep(LOGIN_TIMEOUT);
    tokio::pin!(deadline);
    let result: Result<String> = loop {
        tokio::select! {
            _ = &mut cancel_rx => break Err(anyhow!("Microsoft girişi iptal edildi.")),
            _ = &mut deadline => break Err(anyhow!("Microsoft girişi zaman aşımına uğradı (3 dk). Tekrar dene.")),
            Some(outcome) = rx.recv() => break outcome.map_err(|e| anyhow!(e)),
            acc = listener.accept() => match acc {
                Ok((stream, _)) => {
                    let tx = tx.clone();
                    let st = state.to_string();
                    tokio::spawn(async move {
                        if let Some(o) = handle_connection(stream, st).await {
                            let _ = tx.send(o);
                        }
                    });
                }
                Err(e) => break Err(anyhow!("Yerel OAuth portu ({}) dinlenemedi: {}", CALLBACK_PORT, e)),
            },
        }
    };
    drop(listener);
    clear_active(gen);
    result
}

/// TS `startMicrosoftLogin`: `{ ok, code?, account?: { uuid, username }, error? }`.
/// Flow errors (cancel / timeout / state mismatch / Xbox errors) are returned as `Err` exactly
/// where the TS threw; the caller (IPC handler) wraps them into `{ ok:false, error }`.
pub async fn start_microsoft_login() -> Result<Value> {
    let client_id = resolve_microsoft_client_id().await;
    if client_id.is_empty() {
        return Ok(json!({
            "ok": false,
            "code": "NOT_CONFIGURED",
            "error": "Microsoft girişi için Azure Uygulama Kimliği (Client ID) henüz tanımlanmamış."
        }));
    }

    cancel_microsoft_login();
    let verifier = b64url(&random_bytes(48));
    let challenge = b64url(&Sha256::digest(verifier.as_bytes()));
    let state = b64url(&random_bytes(16));

    let code = wait_for_auth_code(&client_id, &challenge, &state).await?;

    let res = http()
        .post(TOKEN_URL)
        .timeout(HTTP_TIMEOUT)
        .form(&[
            ("client_id", client_id.as_str()),
            ("grant_type", "authorization_code"),
            ("code", code.as_str()),
            ("redirect_uri", REDIRECT_URI),
            ("code_verifier", verifier.as_str()),
            ("scope", SCOPE),
        ])
        .send()
        .await?;
    let ok = res.status().is_success();
    let tok: Value = res.json().await.unwrap_or(Value::Null);
    let ms_access = js_str(tok.get("access_token"));
    if !ok || ms_access.is_empty() {
        let desc = js_str(tok.get("error_description"));
        return Ok(json!({
            "ok": false,
            "error": if desc.is_empty() { "Microsoft erişim jetonu alınamadı.".to_string() } else { desc }
        }));
    }

    let mc = exchange_ms_token_to_minecraft(&ms_access).await?;
    let record = MicrosoftAccountRecord {
        uuid: mc.uuid.clone(),
        username: mc.username.clone(),
        expires_at: mc.expires_at,
        encrypted_access: protect_token_checked(&mc.mc_access_token)?,
        encrypted_refresh: protect_token_checked(&js_str(tok.get("refresh_token")))?,
        added_at: now_ms(),
        extra: Default::default(),
    };

    let low = mc.uuid.to_lowercase();
    store::update_now(|c| {
        let mut list = vec![record];
        list.extend(c.microsoft_accounts.drain(..).filter(|a| a.uuid.to_lowercase() != low));
        list.truncate(6);
        c.microsoft_accounts = list;
        c.active_account_type = "microsoft".into();
        c.active_microsoft_uuid = mc.uuid.clone();
        c.active_username = mc.username.clone();
    });

    Ok(json!({ "ok": true, "account": { "uuid": mc.uuid, "username": mc.username } }))
}

/// Re-encrypt any legacy Electron `safeStorage` tokens of the given account with DPAPI
/// (only fields whose plaintext was read successfully).
fn migrate_record_tokens(uuid_low: &str, access_plain: &str, refresh_plain: &str) {
    store::update_now(|c| {
        if let Some(r) = c.microsoft_accounts.iter_mut().find(|a| a.uuid.to_lowercase() == uuid_low) {
            if is_legacy(&r.encrypted_access) && !access_plain.is_empty() {
                let enc = protect_token(access_plain);
                if !enc.is_empty() {
                    r.encrypted_access = enc;
                }
            }
            if is_legacy(&r.encrypted_refresh) && !refresh_plain.is_empty() {
                let enc = protect_token(refresh_plain);
                if !enc.is_empty() {
                    r.encrypted_refresh = enc;
                }
            }
        }
    });
}

/// Extra helper for the app shell: migrate every stored legacy (Electron safeStorage) token to DPAPI.
/// Returns the number of accounts that were updated.
pub fn migrate_legacy_microsoft_tokens() -> usize {
    let accounts = store::snapshot().microsoft_accounts;
    let mut n = 0;
    for a in accounts {
        if !is_legacy(&a.encrypted_access) && !is_legacy(&a.encrypted_refresh) {
            continue;
        }
        let acc = if is_legacy(&a.encrypted_access) { unprotect_token(&a.encrypted_access) } else { String::new() };
        let rf = if is_legacy(&a.encrypted_refresh) { unprotect_token(&a.encrypted_refresh) } else { String::new() };
        if acc.is_empty() && rf.is_empty() {
            continue;
        }
        migrate_record_tokens(&a.uuid.to_lowercase(), &acc, &rf);
        n += 1;
    }
    n
}

pub async fn get_valid_microsoft_session() -> Result<MsSession> {
    let cfg = store::snapshot();
    let active_low = cfg.active_microsoft_uuid.to_lowercase();
    let rec = cfg
        .microsoft_accounts
        .iter()
        .find(|a| a.uuid.to_lowercase() == active_low)
        .cloned()
        .ok_or_else(|| anyhow!("Seçili Microsoft hesabı bulunamadı. Lütfen sağ panelden tekrar giriş yapın."))?;
    let rec_low = rec.uuid.to_lowercase();

    let cached_access = unprotect_token(&rec.encrypted_access);
    let refresh_token = unprotect_token(&rec.encrypted_refresh);
    let legacy_access = is_legacy(&rec.encrypted_access) && !cached_access.is_empty();
    let legacy_refresh = is_legacy(&rec.encrypted_refresh) && !refresh_token.is_empty();
    if legacy_access || legacy_refresh {
        migrate_record_tokens(&rec_low, &cached_access, &refresh_token);
    }

    if !cached_access.is_empty() && rec.expires_at > now_ms() + 60_000 {
        return Ok(MsSession { username: rec.username, uuid: rec.uuid, access_token: cached_access });
    }

    let client_id = resolve_microsoft_client_id().await;
    if refresh_token.is_empty() || client_id.is_empty() {
        bail!("Microsoft oturumunun süresi doldu. Sağ panelden tekrar \"Microsoft ile Giriş Yap\" kullanın.");
    }

    let res = http()
        .post(TOKEN_URL)
        .timeout(HTTP_TIMEOUT)
        .form(&[
            ("client_id", client_id.as_str()),
            ("grant_type", "refresh_token"),
            ("refresh_token", refresh_token.as_str()),
            ("scope", SCOPE),
        ])
        .send()
        .await?;
    let ok = res.status().is_success();
    let tok: Value = res.json().await.unwrap_or(Value::Null);
    let ms_access = js_str(tok.get("access_token"));
    if !ok || ms_access.is_empty() {
        bail!("Microsoft oturumu yenilenemedi. Lütfen tekrar giriş yapın.");
    }

    let mc = exchange_ms_token_to_minecraft(&ms_access).await?;
    let enc_access = protect_token_checked(&mc.mc_access_token)?;
    let new_refresh = js_str(tok.get("refresh_token"));
    let enc_refresh = if new_refresh.is_empty() { None } else { Some(protect_token_checked(&new_refresh)?) };
    store::update_now(|c| {
        if let Some(r) = c.microsoft_accounts.iter_mut().find(|a| a.uuid.to_lowercase() == rec_low) {
            r.username = mc.username.clone();
            r.expires_at = mc.expires_at;
            r.encrypted_access = enc_access;
            if let Some(er) = enc_refresh {
                r.encrypted_refresh = er;
            }
        }
        c.active_username = mc.username.clone();
    });
    Ok(MsSession { username: mc.username, uuid: mc.uuid, access_token: mc.mc_access_token })
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn uuid_format() {
        assert_eq!(format_uuid("069A79F444E94726A5BEFCA90E38AAF5"), "069a79f4-44e9-4726-a5be-fca90e38aaf5");
        assert_eq!(format_uuid("short"), "short");
    }
}
