//! Moonweel launcher API client — port of `electron/apiClient.ts` (same endpoints & HMAC signing).
use crate::util::http;
use crate::APP_VERSION;
use anyhow::Result;
use hmac::{Hmac, Mac};
use once_cell::sync::Lazy;
use parking_lot::Mutex;
use rand::RngCore;
use serde::{Deserialize, Serialize};
use serde_json::{json, Map, Value};
use sha2::Sha256;
use std::time::Duration;

pub const API_BASE: &str = "https://moonweel.net/api/launcher";

include!(concat!(env!("OUT_DIR"), "/signing_key.rs"));

fn signing_key() -> Vec<u8> {
    D.iter().enumerate().map(|(i, b)| b ^ M[i % M.len()]).collect()
}

/// JS `JSON.stringify` of an object with top-level keys sorted (nested values untouched).
fn canonical_json(obj: &Map<String, Value>) -> String {
    let mut keys: Vec<&String> = obj.keys().collect();
    keys.sort();
    let mut out = String::from("{");
    for (i, k) in keys.iter().enumerate() {
        if i > 0 {
            out.push(',');
        }
        out.push_str(&serde_json::to_string(k).unwrap());
        out.push(':');
        out.push_str(&js_stringify(&obj[*k]));
    }
    out.push('}');
    out
}

/// serde_json output matches JSON.stringify for strings/ints/bools/null; floats with integral value
/// must print without `.0` like JS does.
fn js_stringify(v: &Value) -> String {
    match v {
        Value::Number(n) => {
            if let Some(f) = n.as_f64() {
                if n.is_f64() && f.fract() == 0.0 && f.abs() < 1e15 {
                    return format!("{}", f as i64);
                }
            }
            n.to_string()
        }
        Value::Array(a) => format!("[{}]", a.iter().map(js_stringify).collect::<Vec<_>>().join(",")),
        Value::Object(o) => {
            let parts: Vec<String> = o
                .iter()
                .map(|(k, v)| format!("{}:{}", serde_json::to_string(k).unwrap(), js_stringify(v)))
                .collect();
            format!("{{{}}}", parts.join(","))
        }
        other => serde_json::to_string(other).unwrap(),
    }
}

fn sign_payload(mut payload: Map<String, Value>) -> Map<String, Value> {
    let mut nonce = [0u8; 16];
    rand::thread_rng().fill_bytes(&mut nonce);
    payload.insert("ts".into(), json!(crate::now_secs()));
    payload.insert("nonce".into(), json!(hex::encode(nonce)));
    let mut mac = Hmac::<Sha256>::new_from_slice(&signing_key()).expect("hmac key");
    mac.update(canonical_json(&payload).as_bytes());
    let sig = hex::encode(mac.finalize().into_bytes());
    payload.insert("sig".into(), json!(sig));
    payload
}

pub async fn get_json(url: &str, timeout_ms: u64) -> Result<Value> {
    crate::util::get_json(url, timeout_ms).await
}

pub async fn post_signed(endpoint: &str, payload: Value) -> Result<Value> {
    let map = match payload {
        Value::Object(m) => m,
        _ => Map::new(),
    };
    let body = sign_payload(map);
    // Send exactly the canonical bytes we signed? The server re-canonicalises, so plain JSON is fine.
    let res = http()
        .post(format!("{}{}", API_BASE, endpoint))
        .timeout(Duration::from_millis(12_000))
        .header("Content-Type", "application/json")
        .body(serde_json::to_string(&Value::Object(body))?)
        .send()
        .await?;
    Ok(res.json::<Value>().await?)
}

#[derive(Debug, Clone, Serialize, Deserialize)]
#[serde(rename_all = "camelCase", default)]
pub struct BlacklistPayload {
    pub version: i64,
    pub mod_ids: Vec<String>,
    pub filename_tokens: Vec<String>,
    pub entrypoint_prefixes: Vec<String>,
}

impl Default for BlacklistPayload {
    fn default() -> Self {
        fallback_blacklist()
    }
}

fn s(v: &[&str]) -> Vec<String> {
    v.iter().map(|x| x.to_string()).collect()
}

pub fn fallback_blacklist() -> BlacklistPayload {
    BlacklistPayload {
        version: 1,
        mod_ids: s(&[
            "wurst", "wurst7", "meteor-client", "meteor", "anubis", "anubis-client",
            "opsec", "opsec-ce", "opsec_ce", "opsec-enhanced",
            "exploitpreventer", "exploit-preventer", "moddetectionpreventer", "mod-detection-preventer",
            "clientspoofer", "client-spoofer", "brandspoofer", "brand-spoofer",
            "freecam", "simplefreecam", "simple-freecam", "betterfreecam", "better-freecam", "camerautils",
            "advanced-xray", "xray", "xray-mod", "chestesp", "chest-esp", "storageesp",
            "baritone", "baritone-meteor", "baritone-api", "fabritone",
            "liquidbounce", "krypton_client", "krypton-client", "thunderhack",
            "aristois", "emc", "bleachhack", "doomsday", "doomsdayclient", "boze",
            "shoreline", "mioclient", "mio", "catlean", "rusherhack", "future",
            "kamiblue", "impact", "coffee", "lumina", "nursultan", "argon", "prestige", "donutclient",
            "trouser-streak", "glazed", "meteor-rejects", "rejects", "blackout", "venomhack",
            "banana-plus", "numby-hack", "higtools", "bephax", "bepmine", "jeff-mod",
            "borers", "reaper", "vector-addon", "saturn-addon", "litematica-printer",
            "ui-utils", "uiutils", "seedcracker", "seedcrackerx",
            "worlddownloader", "world-downloader", "simple-world-downloader", "swd",
            "killaura", "autoclicker", "autoclicker-fabric", "auto-clicker", "autofish", "autoswitch", "antiafk",
            "autototem", "auto-totem", "marlow-crystal", "cw-crystal", "autocrystal",
        ]),
        filename_tokens: s(&[
            "wurst", "meteor-client", "meteor_client", "anubisclient", "anubis-client",
            "opsec", "exploitpreventer", "moddetectionpreventer", "clientspoofer", "brandspoofer",
            "freecam", "camerautils", "xray", "chestesp", "baritone", "fabritone",
            "liquidbounce", "krypton_client", "krypton-client", "thunderhack", "aristois",
            "bleachhack", "doomsday", "boze-", "shoreline", "mioclient", "catlean",
            "trouser-streak", "trouserstreak", "glazed-", "meteor-rejects", "blackout-addon",
            "venomhack", "banana-plus", "numby-hack", "higtools", "bephax", "bepmine",
            "litematica-printer", "ui-utils", "uiutils", "seedcracker", "worlddownloader",
            "killaura", "autoclicker", "auto-clicker", "autofish", "autototem", "donutclient",
            "nursultan", "prestige-client",
        ]),
        entrypoint_prefixes: s(&[
            "net.wurstclient", "meteordevelopment.meteorclient", "net.ccbluex.liquidbounce",
            "dev.opsec", "com.aurickk.opsec", "net.xolt.freecam", "eu.ha3.mc.freecam",
            "thunder.hack", "me.bleachhack", "baritone.launch", "kaptainwutax.seedcracker",
            "org.uiutils", "de.maxhenkel.camerautils",
        ]),
    }
}

struct BlacklistCache {
    list: BlacklistPayload,
    fetched_at: i64,
    from_disk: bool,
}

fn blacklist_cache_path() -> std::path::PathBuf {
    crate::paths::data_root().join(".mw-blacklist-cache.json")
}

fn load_blacklist_disk_cache() -> Option<BlacklistPayload> {
    let raw = std::fs::read_to_string(blacklist_cache_path()).ok()?;
    let bl: BlacklistPayload = serde_json::from_str(&raw).ok()?;
    (!bl.mod_ids.is_empty()).then_some(bl)
}

static BLACKLIST: Lazy<Mutex<BlacklistCache>> = Lazy::new(|| {
    if let Some(disk) = load_blacklist_disk_cache() {
        Mutex::new(BlacklistCache { list: disk, fetched_at: 0, from_disk: true })
    } else {
        Mutex::new(BlacklistCache { list: fallback_blacklist(), fetched_at: 0, from_disk: false })
    }
});

const BL_TTL: i64 = 15 * 60 * 1000;

pub async fn fetch_blacklist(force: bool) -> BlacklistPayload {
    {
        let c = BLACKLIST.lock();
        if !force && c.fetched_at > 0 && crate::now_ms() - c.fetched_at < BL_TTL {
            return c.list.clone();
        }
    }
    if let Ok(v) = get_json(&format!("{}/blacklist", API_BASE), 6000).await {
        if let Ok(bl) = serde_json::from_value::<BlacklistPayload>(v) {
            if !bl.mod_ids.is_empty() {
                if let Ok(raw) = serde_json::to_vec(&bl) {
                    let _ = crate::util::write_file_atomic(&blacklist_cache_path(), &raw, false);
                }
                let mut c = BLACKLIST.lock();
                c.list = bl;
                c.fetched_at = crate::now_ms();
                c.from_disk = true;
            }
        }
    }
    BLACKLIST.lock().list.clone()
}

/// Zero-wait blacklist: returns in-memory or disk-cached blacklist in 0 ms and refreshes asynchronously.
pub async fn get_blacklist_fast() -> BlacklistPayload {
    let (fetched_at, from_disk) = {
        let c = BLACKLIST.lock();
        (c.fetched_at, c.from_disk)
    };
    if fetched_at > 0 && crate::now_ms() - fetched_at < BL_TTL {
        return BLACKLIST.lock().list.clone();
    }
    let refresh = tokio::spawn(fetch_blacklist(true));
    if fetched_at > 0 || from_disk {
        return BLACKLIST.lock().list.clone();
    }
    let _ = tokio::time::timeout(Duration::from_millis(220), refresh).await;
    BLACKLIST.lock().list.clone()
}

pub fn offline_status() -> Value {
    json!({
        "ok": false,
        "server": { "name": "Moonweel Network", "address": "moonweel.net", "version": "1.21.11", "online": false, "players": 0, "smpPlayers": 0, "maxPlayers": 2999 },
        "reward": { "enabled": true, "label": "1× Amethyst Key", "totalClaimed": 0 },
        "activeLaunchers": 0,
        "release": { "version": APP_VERSION, "offline": true },
        "news": []
    })
}

pub async fn fetch_server_status(timeout_ms: u64) -> Value {
    let url = format!("{}/status?_t={}", API_BASE, crate::now_ms());
    match get_json(&url, timeout_ms).await {
        Ok(v) if v.is_object() => v,
        _ => offline_status(),
    }
}

pub async fn fetch_modpack() -> Result<Value> {
    get_json(&format!("{}/modpack", API_BASE), 8000).await
}

pub async fn fetch_reward_status(username: &str, hwid: &str, board_id: &str) -> Result<Value> {
    let mut u = url::Url::parse(&format!("{}/reward/status", API_BASE))?;
    {
        let mut q = u.query_pairs_mut();
        q.append_pair("username", username);
        q.append_pair("hwid", hwid);
        if !board_id.is_empty() {
            q.append_pair("boardId", board_id);
        }
    }
    get_json(u.as_str(), 7000).await
}

pub async fn start_launcher_session(username: &str, hwid: &str, mod_count: i64, mods_hash: &str) -> Result<Value> {
    post_signed(
        "/session/start",
        json!({ "username": username, "hwid": hwid, "appVersion": APP_VERSION, "modCount": mod_count, "modsHash": mods_hash }),
    )
    .await
}

pub async fn heartbeat_launcher_session(session_id: &str, hwid: &str) -> Result<Value> {
    post_signed("/session/heartbeat", json!({ "sessionId": session_id, "hwid": hwid })).await
}

pub async fn end_launcher_session(session_id: &str, hwid: &str) -> Result<Value> {
    post_signed("/session/end", json!({ "sessionId": session_id, "hwid": hwid })).await
}

pub async fn claim_launcher_reward(session_id: &str, username: &str, hwid: &str, board_id: &str) -> Result<Value> {
    let mut p = json!({ "sessionId": session_id, "username": username, "hwid": hwid });
    if !board_id.is_empty() {
        p["boardId"] = json!(board_id);
    }
    post_signed("/reward/claim", p).await
}

pub async fn apply_launcher_skin(session_id: &str, username: &str, hwid: &str, variant: &str, png_base64: &str) -> Result<Value> {
    use base64::Engine;
    let raw = base64::engine::general_purpose::STANDARD.decode(png_base64).unwrap_or_default();
    let png_sha256 = crate::util::sha256_hex(&raw);
    post_signed(
        "/skin/apply",
        json!({ "sessionId": session_id, "username": username, "hwid": hwid, "variant": variant, "pngSha256": png_sha256, "pngBase64": png_base64 }),
    )
    .await
}

#[derive(Debug, Clone, Serialize, Deserialize, Default)]
#[serde(rename_all = "camelCase", default)]
pub struct LauncherChatMessage {
    pub id: i64,
    pub username: String,
    pub server: String,
    pub text: String,
    pub ts: i64,
}

pub async fn poll_launcher_chat(after_id: i64, limit: i64) -> Result<Value> {
    post_signed("/chat/poll", json!({ "afterId": after_id.max(0), "limit": limit.clamp(1, 80) })).await
}

pub async fn send_launcher_chat(username: &str, hwid: &str, session_id: Option<&str>, server: &str, text: &str) -> Result<Value> {
    let mut p = json!({ "username": username, "hwid": hwid, "server": server, "text": text });
    if let Some(sid) = session_id.filter(|s| !s.is_empty()) {
        p["sessionId"] = json!(sid);
    }
    post_signed("/chat/send", p).await
}
