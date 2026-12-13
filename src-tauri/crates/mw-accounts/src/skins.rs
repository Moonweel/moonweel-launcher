//! Skin library — 1:1 port of `electron/skins.ts` (same `skins/` dir, filenames, catalog & config
//! fields). Electron `nativeImage` work is done with the `image` crate (PNG decode/encode).
use crate::ms_auth::get_valid_microsoft_session;
use anyhow::{anyhow, bail, Result};
use base64::engine::general_purpose::STANDARD as B64;
use base64::Engine;
use image::ImageEncoder;
use mw_core::store::{self, SavedSkin};
use mw_core::{http, now_ms};
use once_cell::sync::Lazy;
use parking_lot::Mutex;
use rand::RngCore;
use regex::Regex;
use serde_json::{json, Map, Value};
use std::io::Read;
use std::path::{Path, PathBuf};
use std::time::Duration;

const PNG_SIG: [u8; 8] = [137, 80, 78, 71, 13, 10, 26, 10];
const MAX_LOCAL_BYTES: usize = 128 * 1024;
const MAX_UPLOAD_INPUT_BYTES: usize = 4 * 1024 * 1024;
const MAX_SERVER_PNG_BYTES: usize = 96 * 1024;
pub const SKIN_CATALOG_BASE: &str = "https://moonweel.net/launcher/skins-catalog/";
pub const SKIN_CATALOG_URL: &str = "https://moonweel.net/launcher/skins-catalog/catalog.json";

static SKIN_CAT_ID_RE: Lazy<Regex> = Lazy::new(|| Regex::new(r"^cat-[a-z0-9_]{2,20}$").unwrap());
static SHA256_RE: Lazy<Regex> = Lazy::new(|| Regex::new(r"(?i)^[0-9a-f]{64}$").unwrap());
static NICK_RE: Lazy<Regex> = Lazy::new(|| Regex::new(r"^[A-Za-z0-9_]{2,20}$").unwrap());
static OFFLINE_USER_RE: Lazy<Regex> = Lazy::new(|| Regex::new(r"^[A-Za-z0-9_]{3,16}$").unwrap());
static IMG_EXT_RE: Lazy<Regex> = Lazy::new(|| Regex::new(r"(?i)\.(png|webp|jpe?g|bmp)$").unwrap());
static DATA_URL_RE: Lazy<Regex> =
    Lazy::new(|| Regex::new(r"(?i)^data:image/(png|jpeg|jpg|webp|bmp);base64,([A-Za-z0-9+/=\s]+)$").unwrap());

struct CatalogCache {
    fetched_at: i64,
    categories: Vec<Value>,
    skins: Vec<Value>,
}

static CACHED_SKIN_CATALOG: Lazy<Mutex<Option<CatalogCache>>> = Lazy::new(|| Mutex::new(None));

// ---------------------------------------------------------------------------------------------
// small JS-compat helpers
// ---------------------------------------------------------------------------------------------

/// `String(v || fallback)` for a JSON value.
fn js_str_or(v: Option<&Value>, fallback: &str) -> String {
    match v {
        Some(Value::String(s)) if !s.is_empty() => s.clone(),
        Some(Value::Number(n)) if n.as_f64() != Some(0.0) => n.to_string(),
        Some(Value::Bool(true)) => "true".into(),
        Some(Value::Array(_)) | Some(Value::Object(_)) => {
            if matches!(v, Some(Value::Array(a)) if a.is_empty()) {
                String::new()
            } else {
                "[object Object]".into()
            }
        }
        _ => fallback.to_string(),
    }
}

/// JS `str.slice(0, n)` (by chars).
fn slice(s: &str, n: usize) -> String {
    s.chars().take(n).collect()
}

/// `path.basename(filename)`.
fn basename(filename: &str) -> String {
    filename.rsplit(['/', '\\']).next().unwrap_or("").to_string()
}

fn data_url(png: &[u8]) -> String {
    format!("data:image/png;base64,{}", B64.encode(png))
}

fn view_item(rec: &SavedSkin, data_url: String) -> Value {
    let mut v = serde_json::to_value(rec).unwrap_or_else(|_| Value::Object(Map::new()));
    if let Some(o) = v.as_object_mut() {
        o.insert("dataUrl".into(), Value::String(data_url));
    }
    v
}

fn variant_of(v: &str) -> &'static str {
    if v == "slim" {
        "slim"
    } else {
        "classic"
    }
}

fn read_u32_be(buf: &[u8], off: usize) -> u32 {
    u32::from_be_bytes([buf[off], buf[off + 1], buf[off + 2], buf[off + 3]])
}

async fn get_bytes(url: &str, timeout_ms: u64) -> Result<(reqwest::StatusCode, Vec<u8>)> {
    let res = http()
        .get(url)
        .header("User-Agent", mw_core::user_agent())
        .timeout(Duration::from_millis(timeout_ms))
        .send()
        .await?;
    let st = res.status();
    if !st.is_success() {
        return Ok((st, Vec::new()));
    }
    Ok((st, res.bytes().await?.to_vec()))
}

// ---------------------------------------------------------------------------------------------
// catalog
// ---------------------------------------------------------------------------------------------

/// `{ categories: SkinCatalogCategory[], skins: SkinCatalogEntry[] }` (10 min memory cache).
pub async fn fetch_skin_catalog(force: bool) -> Result<Value> {
    if !force {
        if let Some(c) = CACHED_SKIN_CATALOG.lock().as_ref() {
            if now_ms() - c.fetched_at < 10 * 60 * 1000 {
                return Ok(json!({ "categories": c.categories, "skins": c.skins }));
            }
        }
    }
    let url = format!("{}?t={}", SKIN_CATALOG_URL, now_ms() / 300_000);
    let res = http()
        .get(&url)
        .header("User-Agent", mw_core::user_agent())
        .timeout(Duration::from_millis(12_000))
        .send()
        .await?;
    if !res.status().is_success() {
        bail!("HTTP {}", res.status().as_u16());
    }
    let data: Value = res.json().await?;

    let categories: Vec<Value> = data
        .get("categories")
        .and_then(|v| v.as_array())
        .map(|arr| {
            arr.iter()
                .filter_map(|c| {
                    let id = c.get("id")?.as_str()?;
                    let label = c.get("label")?.as_str()?;
                    Some(json!({ "id": slice(id, 24), "label": slice(label, 32) }))
                })
                .collect()
        })
        .unwrap_or_default();

    let prefix_raw = format!("{}raw/", SKIN_CATALOG_BASE);
    let prefix_thumb = format!("{}thumb/", SKIN_CATALOG_BASE);
    let skins: Vec<Value> = data
        .get("skins")
        .and_then(|v| v.as_array())
        .map(|arr| {
            arr.iter()
                .filter_map(|raw| {
                    if !raw.is_object() {
                        return None;
                    }
                    let id = js_str_or(raw.get("id"), "").trim().to_string();
                    let url = js_str_or(raw.get("url"), "").trim().to_string();
                    let thumb_url = js_str_or(raw.get("thumbUrl"), "").trim().to_string();
                    let sha256 = js_str_or(raw.get("sha256"), "").trim().to_lowercase();
                    if !SKIN_CAT_ID_RE.is_match(&id) {
                        return None;
                    }
                    if !url.starts_with(&prefix_raw) || !thumb_url.starts_with(&prefix_thumb) {
                        return None;
                    }
                    if !SHA256_RE.is_match(&sha256) {
                        return None;
                    }
                    let name_or = js_str_or(raw.get("name"), "");
                    let source = if raw.get("sourceName").map(|v| js_str_or(Some(v), "")).unwrap_or_default().is_empty() {
                        name_or.clone()
                    } else {
                        js_str_or(raw.get("sourceName"), "")
                    };
                    Some(json!({
                        "id": id,
                        "name": slice(&js_str_or(raw.get("name"), &id), 28),
                        "sourceName": slice(&source, 20),
                        "category": slice(&js_str_or(raw.get("category"), "classic"), 24),
                        "variant": if raw.get("variant").and_then(|v| v.as_str()) == Some("slim") { "slim" } else { "classic" },
                        "url": url,
                        "thumbUrl": thumb_url,
                        "sha256": sha256
                    }))
                })
                .collect()
        })
        .unwrap_or_default();

    if !skins.is_empty() {
        *CACHED_SKIN_CATALOG.lock() = Some(CatalogCache { fetched_at: now_ms(), categories: categories.clone(), skins: skins.clone() });
    }
    Ok(json!({ "categories": categories, "skins": skins }))
}

pub async fn add_skin_from_catalog(catalog_skin_id: &str) -> Result<Value> {
    let id = catalog_skin_id.trim();
    if !SKIN_CAT_ID_RE.is_match(id) {
        bail!("Geçersiz katalog skin kimliği.");
    }
    let cat = fetch_skin_catalog(false).await?;
    let entry = cat["skins"]
        .as_array()
        .and_then(|a| a.iter().find(|s| s["id"].as_str() == Some(id)).cloned())
        .ok_or_else(|| anyhow!("Seçilen skin katalogda bulunamadı."))?;
    let e_name = entry["name"].as_str().unwrap_or_default().to_string();
    let e_source = entry["sourceName"].as_str().unwrap_or_default().to_string();
    let e_variant = entry["variant"].as_str().unwrap_or("classic").to_string();
    let e_url = entry["url"].as_str().unwrap_or_default().to_string();
    let e_sha = entry["sha256"].as_str().unwrap_or_default().to_string();

    // Reuse already-saved copy if user already imported the exact same skin
    let src_low = e_source.to_lowercase();
    let existing = store::snapshot().saved_skins.into_iter().find(|s| {
        s.source_name.as_deref().map(|n| !n.is_empty() && n.to_lowercase() == src_low).unwrap_or(false)
    });
    if let Some(existing) = existing {
        if let Some(existing_data) = read_skin_data_url(&existing.filename) {
            let sid = existing.id.clone();
            store::update_now(|c| c.active_skin_id = sid);
            return Ok(view_item(&existing, existing_data));
        }
    }

    let (st, buf) = get_bytes(&e_url, 12_000).await?;
    if !st.is_success() {
        bail!("Skin indirilemedi (HTTP {}).", st.as_u16());
    }
    let actual_sha = mw_core::util::sha256_hex(&buf).to_lowercase();
    if actual_sha != e_sha {
        bail!("Skin doğrulama hatası (SHA-256 uyuşmuyor).");
    }
    add_skin_from_buffer(&buf, &e_name, &e_variant, &e_source)
}

// ---------------------------------------------------------------------------------------------
// files & PNG handling
// ---------------------------------------------------------------------------------------------

/// `%APPDATA%\MoonweelLauncher\skins` (created on demand, like the TS `getSkinsDir`).
pub fn skins_dir() -> PathBuf {
    let dir = mw_core::paths::data_root().join("skins");
    let _ = std::fs::create_dir_all(&dir);
    dir
}

/// TS `validateSkinPng`: returns `(width, height)`.
pub fn validate_skin_png(buf: &[u8]) -> Result<(u32, u32)> {
    if buf.len() < 33 {
        bail!("Geçersiz PNG dosyası.");
    }
    if buf.len() > MAX_LOCAL_BYTES {
        bail!("Skin dosyası çok büyük (en fazla 128 KB).");
    }
    if buf[0..8] != PNG_SIG {
        bail!("Yalnızca gerçek PNG formatında skin dosyaları desteklenir.");
    }
    let width = read_u32_be(buf, 16);
    let height = read_u32_be(buf, 20);
    if width != 64 || (height != 64 && height != 32) {
        bail!("Geçersiz skin boyutu ({}×{}). Yalnızca 64×64 veya 64×32 Minecraft skin PNG kabul edilir.", width, height);
    }
    Ok((width, height))
}

/// Result of [`normalize_skin_buffer`].
pub struct NormalizedSkin {
    pub png: Vec<u8>,
    pub width: u32,
    pub height: u32,
    pub converted: bool,
}

/// TS `normalizeSkinBuffer`: accept 64×64 / 64×32 or HD square / 2:1 skin textures and convert
/// them to pixel-accurate 64×64 or 64×32 PNG bytes (nearest neighbour, identical sampling).
pub fn normalize_skin_buffer(buf: &[u8]) -> Result<NormalizedSkin> {
    if buf.len() < 33 {
        bail!("Geçersiz görsel dosyası.");
    }
    if buf.len() > MAX_UPLOAD_INPUT_BYTES {
        bail!("Görsel dosyası çok büyük (en fazla 4 MB).");
    }
    let is_png = buf[0..8] == PNG_SIG;
    if is_png && buf.len() <= MAX_SERVER_PNG_BYTES {
        let w = read_u32_be(buf, 16);
        let h = read_u32_be(buf, 20);
        if w == 64 && (h == 64 || h == 32) {
            return Ok(NormalizedSkin { png: buf.to_vec(), width: w, height: h, converted: false });
        }
    }
    let img = image::load_from_memory(buf)
        .map_err(|_| anyhow!("Skin dosyası okunamadı. Geçerli bir PNG, WebP veya JPG Minecraft skini seç."))?
        .to_rgba8();
    let (src_w, src_h) = img.dimensions();
    if src_w == 0 || src_h == 0 {
        bail!("Skin dosyası okunamadı. Geçerli bir PNG, WebP veya JPG Minecraft skini seç.");
    }
    let is_square = src_w == src_h && (64..=2048).contains(&src_w);
    let is_legacy = src_w == src_h * 2 && (64..=2048).contains(&src_w);
    if !is_square && !is_legacy {
        bail!(
            "Geçersiz skin boyutu ({}×{}). 64×64, 64×32 veya HD kare (128×128 / 256×256) Minecraft skin dokusu seç (ekran görüntüsü değil).",
            src_w,
            src_h
        );
    }
    let dst_w: u32 = 64;
    let dst_h: u32 = if is_legacy { 32 } else { 64 };
    let src = img.as_raw();
    let mut dst = vec![0u8; (dst_w * dst_h * 4) as usize];
    for y in 0..dst_h {
        let sy = (src_h - 1).min(((y as u64 * src_h as u64) / dst_h as u64) as u32);
        for x in 0..dst_w {
            let sx = (src_w - 1).min(((x as u64 * src_w as u64) / dst_w as u64) as u32);
            let si = ((sy * src_w + sx) * 4) as usize;
            let di = ((y * dst_w + x) * 4) as usize;
            dst[di..di + 4].copy_from_slice(&src[si..si + 4]);
        }
    }
    let mut out = Vec::new();
    image::codecs::png::PngEncoder::new(&mut out).write_image(&dst, dst_w, dst_h, image::ExtendedColorType::Rgba8)?;
    validate_skin_png(&out)?;
    Ok(NormalizedSkin { png: out, width: dst_w, height: dst_h, converted: src_w != dst_w || src_h != dst_h || !is_png })
}

fn read_skin_data_url(filename: &str) -> Option<String> {
    let full = skins_dir().join(basename(filename));
    if !full.exists() {
        return None;
    }
    std::fs::read(&full).ok().map(|b| data_url(&b))
}

/// `{ skins: SkinViewItem[], activeSkinId }` — drops records whose PNG vanished from disk.
pub fn list_saved_skins() -> Value {
    let dir = skins_dir();
    let cfg = store::snapshot();
    let mut valid: Vec<Value> = Vec::new();
    let mut kept: Vec<SavedSkin> = Vec::new();
    for s in &cfg.saved_skins {
        let full = dir.join(basename(&s.filename));
        if !full.exists() {
            continue;
        }
        let Some(du) = read_skin_data_url(&s.filename) else { continue };
        kept.push(s.clone());
        valid.push(view_item(s, du));
    }
    let mut active = cfg.active_skin_id.clone();
    if kept.len() != cfg.saved_skins.len() {
        let kept_ids: Vec<String> = kept.iter().map(|k| k.id.clone()).collect();
        active = store::update_now(|c| {
            c.saved_skins.retain(|s| kept_ids.contains(&s.id));
            if !c.active_skin_id.is_empty() && !c.saved_skins.iter().any(|k| k.id == c.active_skin_id) {
                c.active_skin_id = c.saved_skins.first().map(|k| k.id.clone()).unwrap_or_default();
            }
            c.active_skin_id.clone()
        });
    }
    json!({ "skins": valid, "activeSkinId": active })
}

fn new_skin_id() -> String {
    let mut n = now_ms().max(0) as u64;
    let mut b36 = Vec::new();
    loop {
        let d = (n % 36) as u8;
        b36.push(if d < 10 { b'0' + d } else { b'a' + d - 10 });
        n /= 36;
        if n == 0 {
            break;
        }
    }
    b36.reverse();
    let mut rnd = [0u8; 2];
    rand::thread_rng().fill_bytes(&mut rnd);
    format!("skin-{}-{}", String::from_utf8_lossy(&b36), hex::encode(rnd))
}

/// TS `addSkinFromBuffer`: normalise, write `<id>.png`, prepend to `savedSkins` (max 100),
/// make it active and return the `SkinViewItem`.
pub fn add_skin_from_buffer(raw: &[u8], raw_name: &str, variant: &str, source_name: &str) -> Result<Value> {
    let buf = normalize_skin_buffer(raw)?.png;
    let safe_var = variant_of(variant);
    let base = if raw_name.is_empty() { "Özel Skin" } else { raw_name };
    let mut name = slice(base.trim(), 32);
    if name.is_empty() {
        name = "Özel Skin".into();
    }
    let id = new_skin_id();
    let filename = format!("{}.png", id);
    std::fs::write(skins_dir().join(&filename), &buf)?;
    let rec = SavedSkin {
        id: id.clone(),
        name,
        filename,
        variant: safe_var.into(),
        source_name: Some(slice(source_name, 32)),
        created_at: now_ms(),
        extra: Map::new(),
    };
    let r2 = rec.clone();
    store::update_now(move |c| {
        c.saved_skins.insert(0, r2);
        c.saved_skins.truncate(100);
        c.active_skin_id = id;
    });
    Ok(view_item(&rec, data_url(&buf)))
}

/// `[{ id, label, variant, dataUrl? , lookup? }]` — vanilla default skins read from the newest
/// downloaded client jar, falling back to `MHF_*` lookups for Steve/Alex.
pub fn list_official_default_skins() -> Value {
    const DEFS: [(&str, &str, &str, Option<&str>); 9] = [
        ("steve", "Steve", "classic", Some("MHF_Steve")),
        ("alex", "Alex", "slim", Some("MHF_Alex")),
        ("ari", "Ari", "classic", None),
        ("efe", "Efe", "slim", None),
        ("kai", "Kai", "classic", None),
        ("makena", "Makena", "slim", None),
        ("noor", "Noor", "slim", None),
        ("sunny", "Sunny", "classic", None),
        ("zuri", "Zuri", "classic", None),
    ];
    const PROBE: &str = "assets/minecraft/textures/entity/player/wide/steve.png";

    let mut zip: Option<zip::ZipArchive<std::fs::File>> = None;
    let v_root = mw_core::paths::shared_versions_dir();
    if let Ok(rd) = std::fs::read_dir(&v_root) {
        let mut dirs: Vec<String> = rd.filter_map(|e| e.ok()).map(|e| e.file_name().to_string_lossy().to_string()).collect();
        dirs.sort();
        dirs.reverse();
        for d in dirs {
            let jar = v_root.join(&d).join(format!("{}.jar", d));
            if !jar.exists() {
                continue;
            }
            let Ok(f) = std::fs::File::open(&jar) else { continue };
            let Ok(mut z) = zip::ZipArchive::new(f) else { continue };
            if z.by_name(PROBE).is_ok() {
                zip = Some(z);
                break;
            }
        }
    }

    fn read_entry(z: &mut zip::ZipArchive<std::fs::File>, name: &str) -> Option<Vec<u8>> {
        let mut e = z.by_name(name).ok()?;
        let mut v = Vec::with_capacity(e.size() as usize);
        e.read_to_end(&mut v).ok()?;
        Some(v)
    }

    let mut out: Vec<Value> = Vec::new();
    for (key, label, variant, fallback) in DEFS {
        if let Some(z) = zip.as_mut() {
            let folder = if variant == "slim" { "slim" } else { "wide" };
            let data = read_entry(z, &format!("assets/minecraft/textures/entity/player/{}/{}.png", folder, key))
                .or_else(|| read_entry(z, &format!("assets/minecraft/textures/entity/player/wide/{}.png", key)));
            if let Some(bytes) = data {
                out.push(json!({ "id": format!("def-{}", key), "label": label, "variant": variant, "dataUrl": data_url(&bytes) }));
                continue;
            }
        }
        if let Some(lookup) = fallback {
            out.push(json!({ "id": format!("def-{}", key), "label": label, "variant": variant, "lookup": lookup }));
        }
    }
    Value::Array(out)
}

pub fn add_skin_from_file(path: &Path, variant: &str) -> Result<Value> {
    if path.as_os_str().is_empty() || !path.exists() {
        bail!("Seçilen dosya bulunamadı.");
    }
    let buf = std::fs::read(path)?;
    let file_name = path.file_name().map(|s| s.to_string_lossy().to_string()).unwrap_or_default();
    let base_name = IMG_EXT_RE.replace(&file_name, "").to_string();
    add_skin_from_buffer(&buf, &base_name, variant, "")
}

pub async fn add_skin_from_username(nick: &str, variant: &str, display_name: Option<String>) -> Result<Value> {
    let nick = nick.trim().to_string();
    if !NICK_RE.is_match(&nick) {
        bail!("Geçerli bir Minecraft kullanıcı adı girin.");
    }
    let enc: String = url::form_urlencoded::byte_serialize(nick.as_bytes()).collect();
    let urls = [format!("https://minotar.net/skin/{}", enc), format!("https://mc-heads.net/skin/{}", enc)];
    let name = display_name.filter(|d| !d.is_empty()).unwrap_or_else(|| nick.clone());
    let mut last_err = String::from("Skin indirilemedi.");
    for url in urls {
        match get_bytes(&url, 9000).await {
            Ok((st, _)) if !st.is_success() => {
                last_err = format!("Skin bulunamadı (HTTP {}).", st.as_u16());
                continue;
            }
            Ok((_, buf)) => match add_skin_from_buffer(&buf, &name, variant, &nick) {
                Ok(v) => return Ok(v),
                Err(e) => last_err = e.to_string(),
            },
            Err(e) => {
                let msg = e.to_string();
                if !msg.is_empty() {
                    last_err = msg;
                }
            }
        }
    }
    Err(anyhow!(last_err))
}

/// Node-style lenient base64 decode (stops at the first `=`, ignores dangling bits).
fn lenient_b64_decode(s: &str) -> Vec<u8> {
    use base64::engine::{general_purpose::GeneralPurpose, general_purpose::GeneralPurposeConfig, DecodePaddingMode};
    let cleaned: String = s.chars().filter(|c| !c.is_whitespace()).collect();
    let mut body = cleaned.split('=').next().unwrap_or("").to_string();
    if body.len() % 4 == 1 {
        body.pop();
    }
    let engine = GeneralPurpose::new(
        &base64::alphabet::STANDARD,
        GeneralPurposeConfig::new()
            .with_decode_padding_mode(DecodePaddingMode::Indifferent)
            .with_decode_allow_trailing_bits(true),
    );
    engine.decode(body.as_bytes()).unwrap_or_default()
}

pub async fn add_skin_from_data_url(data_url: &str, name: &str, variant: &str) -> Result<Value> {
    add_skin_from_data_url_with_source(data_url, name, variant, "")
}

/// Full TS signature (`sourceName` parameter).
pub fn add_skin_from_data_url_with_source(data_url: &str, name: &str, variant: &str, source_name: &str) -> Result<Value> {
    let caps = DATA_URL_RE
        .captures(data_url)
        .ok_or_else(|| anyhow!("Geçersiz görsel verisi (PNG, WebP veya JPG olmalı)."))?;
    let buf = lenient_b64_decode(&caps[2]);
    add_skin_from_buffer(&buf, name, variant, source_name)
}

pub fn select_saved_skin(skin_id: &str) -> bool {
    store::update_now(|c| {
        if skin_id.is_empty() {
            c.active_skin_id = String::new();
            return true;
        }
        if !c.saved_skins.iter().any(|s| s.id == skin_id) {
            return false;
        }
        c.active_skin_id = skin_id.to_string();
        true
    })
}

/// TS `updateSavedSkin` returns a boolean → `Ok(Value::Bool(..))`.
pub fn update_saved_skin(skin_id: &str, name: Option<String>, variant: Option<String>) -> Result<Value> {
    let found = store::snapshot().saved_skins.iter().any(|s| s.id == skin_id);
    if !found {
        return Ok(Value::Bool(false));
    }
    store::update_now(|c| {
        if let Some(rec) = c.saved_skins.iter_mut().find(|s| s.id == skin_id) {
            if let Some(n) = name.as_deref() {
                let n = slice(n.trim(), 32);
                if !n.is_empty() {
                    rec.name = n;
                }
            }
            if let Some(v) = variant.as_deref() {
                if v == "classic" || v == "slim" {
                    rec.variant = v.to_string();
                }
            }
        }
    });
    Ok(Value::Bool(true))
}

pub fn delete_saved_skin(skin_id: &str) -> bool {
    let removed = store::update_now(|c| {
        let rec = c.saved_skins.iter().find(|s| s.id == skin_id).cloned()?;
        c.saved_skins.retain(|s| s.id != skin_id);
        if c.active_skin_id == skin_id {
            c.active_skin_id = c.saved_skins.first().map(|s| s.id.clone()).unwrap_or_default();
        }
        Some(rec)
    });
    let Some(rec) = removed else { return false };
    let full = skins_dir().join(basename(&rec.filename));
    if full.exists() {
        let _ = std::fs::remove_file(full);
    }
    true
}

fn multipart_skin_body(variant: &str, png: &[u8]) -> (String, Vec<u8>) {
    let mut rnd = [0u8; 12];
    rand::thread_rng().fill_bytes(&mut rnd);
    let boundary = format!("----MoonweelFormBoundary{}", hex::encode(rnd));
    let mut body = Vec::with_capacity(png.len() + 512);
    body.extend_from_slice(
        format!("--{b}\r\nContent-Disposition: form-data; name=\"variant\"\r\n\r\n{v}\r\n", b = boundary, v = variant).as_bytes(),
    );
    body.extend_from_slice(
        format!(
            "--{b}\r\nContent-Disposition: form-data; name=\"file\"; filename=\"skin.png\"\r\nContent-Type: image/png\r\n\r\n",
            b = boundary
        )
        .as_bytes(),
    );
    body.extend_from_slice(png);
    body.extend_from_slice(format!("\r\n--{}--\r\n", boundary).as_bytes());
    (format!("multipart/form-data; boundary={}", boundary), body)
}

async fn upload_mojang_skin(variant: &str, png: &[u8]) -> Result<Option<u16>> {
    let sess = get_valid_microsoft_session().await?;
    let (ctype, body) = multipart_skin_body(variant, png);
    let res = http()
        .post("https://api.minecraftservices.com/minecraft/profile/skins")
        .timeout(Duration::from_secs(30))
        .header("Authorization", format!("Bearer {}", sess.access_token))
        .header("Content-Type", ctype)
        .body(body)
        .send()
        .await?;
    let st = res.status();
    Ok(if st.is_success() { None } else { Some(st.as_u16()) })
}

/// TS `applySkinLive`: `{ ok, target?: 'microsoft'|'server', queued?, code?, message?, error? }`.
pub async fn apply_skin_live(skin_id: &str, session_id: Option<String>, hwid: &str) -> Result<Value> {
    let cfg = store::snapshot();
    let Some(rec) = cfg.saved_skins.iter().find(|s| s.id == skin_id).cloned() else {
        return Ok(json!({ "ok": false, "error": "Skin bulunamadı." }));
    };
    let full = skins_dir().join(basename(&rec.filename));
    if !full.exists() {
        return Ok(json!({ "ok": false, "error": "Skin dosyası diskte bulunamadı." }));
    }
    let raw = std::fs::read(&full)?;
    let norm = normalize_skin_buffer(&raw)?;
    let buf = norm.png;
    if norm.converted {
        let _ = std::fs::write(&full, &buf);
    }

    let sid = skin_id.to_string();
    let (account_type, ms_uuid, active_username) = store::update_now(|c| {
        c.active_skin_id = sid;
        (c.active_account_type.clone(), c.active_microsoft_uuid.clone(), c.active_username.clone())
    });
    let variant = variant_of(&rec.variant);

    // 1. Microsoft (Premium) account -> official Mojang skin upload API
    if account_type == "microsoft" && !ms_uuid.is_empty() {
        return Ok(match upload_mojang_skin(variant, &buf).await {
            Ok(None) => json!({
                "ok": true,
                "target": "microsoft",
                "message": format!("\"{}\" Microsoft (Premium) hesabına başarıyla yüklendi!", rec.name)
            }),
            Ok(Some(status)) => json!({ "ok": false, "error": format!("Mojang skin yükleme hatası (HTTP {}).", status) }),
            Err(e) => {
                let msg = e.to_string();
                json!({ "ok": false, "error": if msg.is_empty() { "Mojang skin yüklenemedi.".to_string() } else { msg } })
            }
        });
    }

    // 2. AuthMe offline account -> verified Moonweel API + SkinsRestorer on SMP
    let username = active_username.trim().to_string();
    if !OFFLINE_USER_RE.is_match(&username) {
        return Ok(json!({ "ok": false, "error": "Önce sağ panelden geçerli bir kullanıcı adı kaydet." }));
    }
    let session_id = match session_id.filter(|s| !s.is_empty()) {
        Some(s) => s,
        None => {
            return Ok(json!({
                "ok": false,
                "code": "NO_SESSION",
                "error": "Skin launcher içinde kaydedildi. Moonweel SMP’ye girdiğinde otomatik uygulanacak."
            }))
        }
    };
    if buf.len() > MAX_SERVER_PNG_BYTES {
        return Ok(json!({ "ok": false, "error": "Sunucuya yüklenecek skin en fazla 96 KB olabilir." }));
    }
    let res = mw_core::api::apply_launcher_skin(&session_id, &username, hwid, variant, &B64.encode(&buf)).await?;
    let truthy = |v: Option<&Value>| match v {
        Some(Value::Bool(b)) => *b,
        Some(Value::Number(n)) => n.as_f64().map(|f| f != 0.0).unwrap_or(false),
        Some(Value::String(s)) => !s.is_empty(),
        Some(Value::Null) | None => false,
        Some(_) => true,
    };
    if truthy(res.get("ok")) {
        let msg = js_str_or(res.get("message"), "");
        let message = if msg.is_empty() { format!("\"{}\" Moonweel SMP karakterine uygulandı!", rec.name) } else { msg };
        return Ok(json!({ "ok": true, "target": "server", "message": message }));
    }
    let mut out = json!({ "ok": false });
    if let Some(code) = res.get("code").and_then(|c| c.as_str()) {
        out["code"] = json!(code);
    }
    let err = js_str_or(res.get("error"), "");
    out["error"] = json!(if err.is_empty() { "Sunucuda skin uygulanamadı.".to_string() } else { err });
    Ok(out)
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn upscale_hd_skin_and_keep_legacy() {
        let mut out = Vec::new();
        let img = vec![200u8; 128 * 128 * 4];
        image::codecs::png::PngEncoder::new(&mut out).write_image(&img, 128, 128, image::ExtendedColorType::Rgba8).unwrap();
        let n = normalize_skin_buffer(&out).unwrap();
        assert_eq!((n.width, n.height, n.converted), (64, 64, true));
        assert_eq!(validate_skin_png(&n.png).unwrap(), (64, 64));

        let mut legacy = Vec::new();
        let img = vec![10u8; 64 * 32 * 4];
        image::codecs::png::PngEncoder::new(&mut legacy).write_image(&img, 64, 32, image::ExtendedColorType::Rgba8).unwrap();
        let n = normalize_skin_buffer(&legacy).unwrap();
        assert_eq!((n.width, n.height, n.converted), (64, 32, false));
    }

    #[test]
    fn b64_lenient() {
        assert_eq!(lenient_b64_decode("aGVsbG8=\n"), b"hello");
        assert_eq!(lenient_b64_decode("aGVsbG8"), b"hello");
    }

    #[test]
    fn ids() {
        assert!(new_skin_id().starts_with("skin-"));
        assert_eq!(basename("a\\b/c.png"), "c.png");
    }
}
