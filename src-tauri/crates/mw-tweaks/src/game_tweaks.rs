//! Port of `electron/gameTweaks.ts`.
//!
//! All file formats / paths are identical to the Electron build:
//! * `options.txt` (order-preserving `key:value` lines, `options.txt.bak` backup once)
//! * `config/sodium-extra-options.json`, `config/skyboxify.json`, `config/fpsdisplay.json`,
//!   `config/cwb.json`, `config/timechanger.properties`
//! * Live Bridge: `config/moonweel-live.json` (patch command) / `config/moonweel-bridge-alive.json` (heartbeat)
//! * Sky packs: `resourcepacks/moonweel-sky-*.zip` + `resourcePacks` entry `file/<name>`.
//!
//! `GameTweaks` is represented as `serde_json::Value` with exactly the TS keys.
use crate::js;
use anyhow::{anyhow, bail, Result};
use once_cell::sync::Lazy;
use parking_lot::Mutex;
use regex::Regex;
use serde::{Deserialize, Serialize};
use serde_json::{json, Map, Value};
use std::collections::HashMap;
use std::path::{Path, PathBuf};
use std::sync::atomic::{AtomicI64, Ordering};
use std::time::Duration;

pub const SKY_BASE_URL: &str = "https://moonweel.net/launcher/skies/";
const MAX_SKY_ZIP_BYTES: usize = 15 * 1024 * 1024;
const CATALOG_TTL_MS: i64 = 5 * 60 * 1000;

static SKY_FILENAME_RE: Lazy<Regex> = Lazy::new(|| Regex::new(r"^moonweel-sky-[a-z0-9-]+\.zip$").unwrap());
static SKY_ID_RE: Lazy<Regex> = Lazy::new(|| Regex::new(r"^[a-z0-9-]{2,40}$").unwrap());
static SHA256_RE: Lazy<Regex> = Lazy::new(|| Regex::new(r"(?i)^[0-9a-f]{64}$").unwrap());
static ACCENT_RE: Lazy<Regex> = Lazy::new(|| Regex::new(r"^#[0-9a-fA-F]{6}$").unwrap());
static SKY_ENTRY_RE: Lazy<Regex> = Lazy::new(|| Regex::new(r"(?i)^file/moonweel-sky-[a-z0-9-]+\.zip$").unwrap());
static FILE_PREFIX_RE: Lazy<Regex> = Lazy::new(|| Regex::new(r"(?i)^file/").unwrap());
static BRIDGE_HUD_JAR_RE: Lazy<Regex> = Lazy::new(|| {
    Regex::new(r"(?i)^moonweel-bridge-(?:1\.0\.[2-9]|1\.[1-9][0-9]*\.[0-9]+|[2-9]\.[0-9]+\.[0-9]+)\.jar$").unwrap()
});
static BRIDGE_MENU_JAR_RE: Lazy<Regex> =
    Lazy::new(|| Regex::new(r"(?i)^moonweel-bridge-[2-9]\.[0-9]+\.[0-9]+\.jar$").unwrap());

/// Sky catalog entry (camelCase JSON identical to the TS `SkyCatalogEntry`).
#[derive(Debug, Clone, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct SkyCatalogEntry {
    pub id: String,
    pub name: String,
    pub tag: String,
    pub desc: String,
    pub filename: String,
    pub url: String,
    pub thumb_url: String,
    pub sha256: String,
    pub size_bytes: u64,
    pub accent: String,
}

// ---------------------------------------------------------------------------------------------
// Defaults & presets
// ---------------------------------------------------------------------------------------------

/// TS `DEFAULTS` (GameTweaks).
pub fn default_game_tweaks() -> Value {
    json!({
        "renderDistance": 12,
        "simulationDistance": 8,
        "maxFps": 260,
        "enableVsync": false,
        "entityShadows": false,
        "renderClouds": "false",
        "particles": 1,
        "biomeBlendRadius": 1,
        "mipmapLevels": 4,
        "fovDeg": 90,
        "gammaPercent": 100,
        "fullscreen": false,
        "sky": true,
        "sun": true,
        "moon": true,
        "stars": true,
        "rainSnow": true,
        "skyColors": true,
        "skyFog": false,
        "cloudFog": false,
        "animations": true,
        "showFps": true,
        "showFpsExtended": false,
        "showCoords": false,
        "activeSkyFilename": null,
        "skyboxifyInstalled": false,
        "skyboxifySmooth": true,
        "skyboxifySunMoon": true,
        "timechangerInstalled": false,
        "timeEnabled": false,
        "clientTime": 1000,
        "weatherEnabled": false,
        "clientWeather": "CLEAR",
        "cwbInstalled": false,
        "cwbExclusive": false,
        "bridgeInstalled": false,
        "bridgeLive": false
    })
}

// DEFAULTS used by the readers
const D_RENDER_DISTANCE: f64 = 12.0;
const D_SIMULATION_DISTANCE: f64 = 8.0;
const D_MAX_FPS: f64 = 260.0;
const D_PARTICLES: f64 = 1.0;
const D_BIOME_BLEND: f64 = 1.0;
const D_MIPMAP: f64 = 4.0;
const D_CLIENT_TIME: i64 = 1000;

/// Preset ids, in TS declaration order.
pub const GAME_TWEAK_PRESET_IDS: [&str; 4] = ["turbo-fps", "ultra-fps", "balanced", "sky-visual"];

/// `GAME_TWEAK_PRESETS[id]` (partial GameTweaks), exact TS values.
pub fn tweak_preset(id: &str) -> Option<Value> {
    let v = match id {
        "turbo-fps" => json!({
            "renderDistance": 6,
            "simulationDistance": 5,
            "maxFps": 260,
            "enableVsync": false,
            "entityShadows": false,
            "renderClouds": "false",
            "particles": 2,
            "biomeBlendRadius": 0,
            "mipmapLevels": 0,
            "entityDistanceScaling": 0.5,
            "weatherRadius": 3,
            "fpsPreset": "turbo-fps",
            "sky": true,
            "sun": true,
            "moon": true,
            "stars": true,
            "rainSnow": false,
            "skyColors": true,
            "skyFog": false,
            "cloudFog": false,
            "animations": false,
            "showFps": true
        }),
        "ultra-fps" => json!({
            "renderDistance": 10,
            "simulationDistance": 6,
            "maxFps": 260,
            "enableVsync": false,
            "entityShadows": false,
            "renderClouds": "false",
            "particles": 1,
            "biomeBlendRadius": 1,
            "mipmapLevels": 2,
            "entityDistanceScaling": 0.75,
            "weatherRadius": 5,
            "fpsPreset": "ultra-fps",
            "sky": true,
            "sun": true,
            "moon": true,
            "stars": true,
            "rainSnow": true,
            "skyColors": true,
            "skyFog": false,
            "cloudFog": false,
            "animations": true,
            "showFps": true
        }),
        "balanced" => json!({
            "renderDistance": 14,
            "simulationDistance": 8,
            "maxFps": 260,
            "enableVsync": false,
            "entityShadows": false,
            "renderClouds": "fast",
            "particles": 0,
            "biomeBlendRadius": 2,
            "mipmapLevels": 4,
            "entityDistanceScaling": 1,
            "weatherRadius": 8,
            "fpsPreset": "balanced",
            "sky": true,
            "sun": true,
            "moon": true,
            "stars": true,
            "rainSnow": true,
            "skyColors": true,
            "skyFog": true,
            "cloudFog": false,
            "animations": true,
            "showFps": true
        }),
        "sky-visual" => json!({
            "renderDistance": 16,
            "simulationDistance": 10,
            "maxFps": 260,
            "enableVsync": false,
            "entityShadows": true,
            "renderClouds": "false",
            "particles": 0,
            "biomeBlendRadius": 3,
            "mipmapLevels": 4,
            "entityDistanceScaling": 1.25,
            "weatherRadius": 10,
            "fpsPreset": "sky-visual",
            "sky": true,
            "sun": true,
            "moon": true,
            "stars": true,
            "rainSnow": false,
            "skyColors": true,
            "skyFog": false,
            "cloudFog": false,
            "skyboxifySmooth": true,
            "animations": true,
            "showFps": true
        }),
        _ => return None,
    };
    Some(v)
}

/// Whole `GAME_TWEAK_PRESETS` record as JSON.
pub fn game_tweak_presets_json() -> Value {
    let mut m = Map::new();
    for id in GAME_TWEAK_PRESET_IDS {
        m.insert(id.to_string(), tweak_preset(id).unwrap());
    }
    Value::Object(m)
}

// ---------------------------------------------------------------------------------------------
// File helpers
// ---------------------------------------------------------------------------------------------

fn read_text(p: &Path) -> Option<String> {
    std::fs::read(p).ok().map(|b| String::from_utf8_lossy(&b).into_owned())
}

/// TS `readJsonObj`: `{}` when missing/invalid (non-object JSON is coerced to `{}`).
fn read_json_obj(p: &Path) -> Map<String, Value> {
    match read_text(p).and_then(|s| serde_json::from_str::<Value>(&s).ok()) {
        Some(Value::Object(m)) => m,
        _ => Map::new(),
    }
}

/// `JSON.stringify(v, null, 2)` (+ optional trailing newline), plain write like `fs.writeFileSync`.
fn write_json_pretty(p: &Path, v: &Map<String, Value>, trailing_newline: bool) -> Result<()> {
    let mut s = serde_json::to_string_pretty(v)?;
    if trailing_newline {
        s.push('\n');
    }
    std::fs::write(p, s)?;
    Ok(())
}

/// Get-or-create a nested object (`obj.k = obj.k || {}`).
fn obj_entry<'a>(m: &'a mut Map<String, Value>, k: &str) -> &'a mut Map<String, Value> {
    let needs_reset = !matches!(m.get(k), Some(Value::Object(_)));
    if needs_reset {
        m.insert(k.to_string(), Value::Object(Map::new()));
    }
    m.get_mut(k).and_then(Value::as_object_mut).unwrap()
}

fn backup_options_once(dir: &Path) -> PathBuf {
    let opt = dir.join("options.txt");
    let bak = dir.join("options.txt.bak");
    if opt.exists() && !bak.exists() {
        let _ = std::fs::copy(&opt, &bak);
    }
    opt
}

struct OptionsMap {
    order: Vec<String>,
    map: HashMap<String, String>,
    quoted_clouds: bool,
}

impl OptionsMap {
    fn get(&self, k: &str) -> Option<&str> {
        self.map.get(k).map(|s| s.as_str())
    }
    fn set(&mut self, k: &str, v: impl Into<String>) {
        if !self.map.contains_key(k) {
            self.order.push(k.to_string());
        }
        self.map.insert(k.to_string(), v.into());
    }
}

fn parse_options_map(opt: &Path) -> OptionsMap {
    let mut out = OptionsMap { order: vec![], map: HashMap::new(), quoted_clouds: true };
    let raw = match read_text(opt) {
        Some(r) => r,
        None => return out,
    };
    for line in raw.split('\n') {
        let line = line.strip_suffix('\r').unwrap_or(line);
        if line.trim().is_empty() {
            continue;
        }
        let idx = match line.find(':') {
            Some(i) if i > 0 => i,
            _ => continue,
        };
        let k = &line[..idx];
        let v = &line[idx + 1..];
        if k == "renderClouds" {
            out.quoted_clouds = v.starts_with('"');
        }
        if !out.map.contains_key(k) {
            out.order.push(k.to_string());
        }
        out.map.insert(k.to_string(), v.to_string());
    }
    out
}

fn write_options_map(opt: &Path, parsed: &OptionsMap) -> Result<()> {
    let mut out = parsed
        .order
        .iter()
        .map(|k| format!("{}:{}", k, parsed.map.get(k).map(|s| s.as_str()).unwrap_or("undefined")))
        .collect::<Vec<_>>()
        .join("\n");
    out.push('\n');
    mw_core::util::write_file_atomic(opt, out.as_bytes(), false)
}

fn parse_pack_list(raw: Option<&str>, fallback: &[&str]) -> Vec<String> {
    let fb = || fallback.iter().map(|s| s.to_string()).collect::<Vec<_>>();
    let raw = match raw {
        Some(r) if !r.is_empty() => r,
        _ => return fb(),
    };
    match serde_json::from_str::<Value>(raw.trim()) {
        Ok(Value::Array(a)) => a.into_iter().filter_map(|x| x.as_str().map(|s| s.to_string())).collect(),
        _ => fb(),
    }
}

fn is_moonweel_sky_entry(entry: &str) -> bool {
    SKY_ENTRY_RE.is_match(entry.trim())
}

fn list_mod_files(dir: &Path) -> Option<Vec<String>> {
    let rd = std::fs::read_dir(dir.join("mods")).ok()?;
    Some(rd.filter_map(|e| e.ok()).filter_map(|e| e.file_name().to_str().map(|s| s.to_string())).collect())
}

fn has_mod_jar_matching(dir: &Path, needle: &str) -> bool {
    let low_needle = needle.to_lowercase();
    list_mod_files(dir)
        .map(|files| {
            files.iter().any(|f| {
                let low = f.to_lowercase();
                low.ends_with(".jar") && low.contains(&low_needle)
            })
        })
        .unwrap_or(false)
}

pub fn is_skybox_ify_installed(dir: &Path) -> bool {
    has_mod_jar_matching(dir, "skyboxify")
}

/// Alias with the TS-style name.
pub fn is_skyboxify_installed(dir: &Path) -> bool {
    is_skybox_ify_installed(dir)
}

pub fn is_cwb_installed(dir: &Path) -> bool {
    list_mod_files(dir)
        .map(|files| {
            files.iter().any(|f| {
                let low = f.to_lowercase();
                low.ends_with(".jar") && (low.starts_with("cwb-") || low.contains("cubes-without-borders"))
            })
        })
        .unwrap_or(false)
}

// ---------------------------------------------------------------------------------------------
// Live bridge
// ---------------------------------------------------------------------------------------------

static LIVE_SEQ: AtomicI64 = AtomicI64::new(0);

/// Write `config/moonweel-live.json` = `{"seq","ts","patch"}` atomically; returns the new seq
/// (`max(prevSeq + 1, now)`). Returns 0 if the file could not be written.
pub fn write_live_bridge_patch(dir: &Path, patch: &Value) -> i64 {
    try_write_live_bridge_patch(dir, patch).unwrap_or(0)
}

pub fn try_write_live_bridge_patch(dir: &Path, patch: &Value) -> Result<i64> {
    let cfg = dir.join("config");
    std::fs::create_dir_all(&cfg)?;
    let cmd = cfg.join("moonweel-live.json");
    let now = mw_core::now_ms();
    let mut prev_seq = LIVE_SEQ.load(Ordering::SeqCst);
    if cmd.exists() {
        if let Some(Value::Object(prev)) = read_text(&cmd).and_then(|s| serde_json::from_str::<Value>(&s).ok()) {
            if let Some(n) = prev.get("seq").and_then(Value::as_f64) {
                if n > prev_seq as f64 {
                    prev_seq = n as i64;
                }
            }
        }
    }
    let seq = (prev_seq + 1).max(now);
    LIVE_SEQ.store(seq, Ordering::SeqCst);
    // Keep the TS key order: {"seq":..,"ts":..,"patch":..}
    let payload = format!(
        "{{\"seq\":{},\"ts\":{},\"patch\":{}}}\n",
        seq,
        now,
        serde_json::to_string(patch).unwrap_or_else(|_| "{}".into())
    );
    let tmp = PathBuf::from(format!("{}.tmp", cmd.display()));
    std::fs::write(&tmp, &payload)?;
    if std::fs::rename(&tmp, &cmd).is_err() {
        std::fs::write(&cmd, &payload)?;
        let _ = std::fs::remove_file(&tmp);
    }
    Ok(seq)
}

fn read_alive(dir: &Path) -> Option<Value> {
    let p = dir.join("config").join("moonweel-bridge-alive.json");
    if !p.exists() {
        return None;
    }
    read_text(&p).and_then(|s| serde_json::from_str::<Value>(&s).ok())
}

fn alive_ts_pid(data: &Value) -> (f64, f64) {
    let ts = js::number_or_zero(data.get("ts"));
    let pid = js::number_or_zero(data.get("pid"));
    (ts, pid)
}

pub fn is_bridge_live(dir: &Path) -> bool {
    match read_alive(dir) {
        Some(data) => {
            let (ts, _) = alive_ts_pid(&data);
            ts > 0.0 && (mw_core::now_ms() as f64 - ts).abs() <= 8000.0
        }
        None => false,
    }
}

fn fresh_alive_flag(dir: &Path, expected_pid: Option<u32>, flag: &str) -> Option<bool> {
    let data = read_alive(dir)?;
    let (ts, pid) = alive_ts_pid(&data);
    let fresh = ts > 0.0 && (mw_core::now_ms() as f64 - ts).abs() <= 12000.0;
    let exp = expected_pid.unwrap_or(0);
    let pid_ok = exp == 0 || pid == 0.0 || pid.is_nan() || pid == exp as f64;
    if fresh && pid_ok {
        return Some(data.get(flag).and_then(Value::as_bool) == Some(true));
    }
    None
}

pub fn has_native_bridge_overlay(dir: &Path, expected_pid: Option<u32>) -> bool {
    if let Some(v) = fresh_alive_flag(dir, expected_pid, "nativeHud") {
        return v;
    }
    list_mod_files(dir).map(|f| f.iter().any(|f| BRIDGE_HUD_JAR_RE.is_match(f))).unwrap_or(false)
}

pub fn has_native_client_menu(dir: &Path, expected_pid: Option<u32>) -> bool {
    if let Some(v) = fresh_alive_flag(dir, expected_pid, "nativeClientMenu") {
        return v;
    }
    list_mod_files(dir).map(|f| f.iter().any(|f| BRIDGE_MENU_JAR_RE.is_match(f))).unwrap_or(false)
}

// ---------------------------------------------------------------------------------------------
// Sky packs
// ---------------------------------------------------------------------------------------------

fn sha256_file_lower(p: &Path) -> Option<String> {
    mw_core::util::sha256_file(p).ok().map(|s| s.to_lowercase())
}

/// Write `buf` to `<dst>.tmp` then rename (copy fallback), like the TS sky writers.
fn write_tmp_rename(dst: &Path, buf: &[u8]) -> Result<()> {
    if let Some(parent) = dst.parent() {
        std::fs::create_dir_all(parent)?;
    }
    let tmp = PathBuf::from(format!("{}.tmp", dst.display()));
    std::fs::write(&tmp, buf)?;
    if std::fs::rename(&tmp, dst).is_err() {
        std::fs::copy(&tmp, dst)?;
        let _ = std::fs::remove_file(&tmp);
    }
    Ok(())
}

async fn fetch_bytes(url: &str, app_version: &str, timeout_ms: u64) -> Result<(u16, Vec<u8>)> {
    let res = mw_core::util::http()
        .get(url)
        .header(reqwest::header::USER_AGENT, format!("MoonweelLauncher/{}", app_version))
        .timeout(Duration::from_millis(timeout_ms))
        .send()
        .await?;
    let status = res.status().as_u16();
    if !res.status().is_success() {
        return Ok((status, Vec::new()));
    }
    let bytes = res.bytes().await?;
    Ok((status, bytes.to_vec()))
}

/// Silently update the single currently-active Moonweel sky zip before MC launches if the
/// catalog SHA-256 changed. Returns the sky name when updated.
pub async fn sync_active_sky_pack_if_outdated(dir: &Path, app_version: &str) -> Option<String> {
    let opt = dir.join("options.txt");
    if !opt.exists() {
        return None;
    }
    let parsed = parse_options_map(&opt);
    let packs = parse_pack_list(parsed.get("resourcePacks"), &[]);
    let active = packs.iter().rev().find(|p| is_moonweel_sky_entry(p))?;
    let filename = FILE_PREFIX_RE.replace(active, "").trim().to_string();
    if !SKY_FILENAME_RE.is_match(&filename) {
        return None;
    }
    let dst = dir.join("resourcepacks").join(&filename);
    let catalog = try_fetch_sky_catalog(app_version, false).await.ok()?;
    let entry = catalog.into_iter().find(|s| s.filename == filename)?;
    if dst.exists() && sha256_file_lower(&dst).as_deref() == Some(entry.sha256.as_str()) {
        return None;
    }
    let (status, buf) = fetch_bytes(&entry.url, app_version, 12_000).await.ok()?;
    if !(200..300).contains(&status) {
        return None;
    }
    if buf.is_empty() || buf.len() > MAX_SKY_ZIP_BYTES {
        return None;
    }
    let actual = mw_core::util::sha256_hex(&buf).to_lowercase();
    if actual != entry.sha256 {
        return None;
    }
    write_tmp_rename(&dst, &buf).ok()?;
    Some(entry.name)
}

/// If Sodium Extra shows FPS and FPS Display is also enabled, disable FPS Display.
pub fn deduplicate_fps_config(dir: &Path) {
    let se_path = dir.join("config").join("sodium-extra-options.json");
    let fp_path = dir.join("config").join("fpsdisplay.json");
    if !se_path.exists() || !fp_path.exists() {
        return;
    }
    let se = read_json_obj(&se_path);
    let mut fp = read_json_obj(&fp_path);
    let se_show = se.get("extra_settings").and_then(|e| e.get("show_fps")).and_then(Value::as_bool) == Some(true);
    if se_show && fp.get("enabled").and_then(Value::as_bool) == Some(true) {
        fp.insert("enabled".into(), Value::Bool(false));
        let _ = write_json_pretty(&fp_path, &fp, true);
    }
}

fn write_cwb(dir: &Path, fullscreen_mode: &str) {
    let cwb_path = dir.join("config").join("cwb.json");
    let mut cur = read_json_obj(&cwb_path);
    cur.insert("fullscreenMode".into(), json!(fullscreen_mode));
    cur.insert("preferredFullscreenMode".into(), json!("BORDERLESS"));
    if !js::truthy(cur.get("borderlessFullscreenType")) {
        cur.insert("borderlessFullscreenType".into(), json!("minecraft:windowed"));
    }
    cur.insert("pauseOnLostFocusDuringMultiplayer".into(), Value::Bool(false));
    let _ = write_json_pretty(&cwb_path, &cur, true);
}

/// Returns GameTweaks.
pub fn enable_borderless_fullscreen(dir: &Path) -> Value {
    let _ = std::fs::create_dir_all(dir.join("config"));
    if is_cwb_installed(dir) {
        write_cwb(dir, "BORDERLESS");
    } else {
        update_game_tweaks(dir, &json!({ "fullscreen": false }));
    }
    write_live_bridge_patch(dir, &json!({ "borderless": true }));
    read_game_tweaks(dir)
}

pub fn list_downloaded_sky_filenames(dir: &Path) -> Vec<String> {
    let rp = dir.join("resourcepacks");
    match std::fs::read_dir(rp) {
        Ok(rd) => rd
            .filter_map(|e| e.ok())
            .filter_map(|e| e.file_name().to_str().map(|s| s.to_string()))
            .filter(|f| SKY_FILENAME_RE.is_match(f))
            .collect(),
        Err(_) => vec![],
    }
}

// ---------------------------------------------------------------------------------------------
// TimeChanger
// ---------------------------------------------------------------------------------------------

#[derive(Debug, Clone)]
struct TimeChangerState {
    time_enabled: bool,
    client_time: i64,
    weather_enabled: bool,
    client_weather: String,
}

fn read_time_changer_props(p: &Path) -> TimeChangerState {
    let mut out = TimeChangerState {
        time_enabled: false,
        client_time: D_CLIENT_TIME,
        weather_enabled: false,
        client_weather: "CLEAR".into(),
    };
    let raw = match read_text(p) {
        Some(r) => r,
        None => return out,
    };
    for line in raw.split('\n') {
        let line = line.strip_suffix('\r').unwrap_or(line);
        let trimmed = line.trim();
        if trimmed.is_empty() || trimmed.starts_with('#') {
            continue;
        }
        let eq = match trimmed.find('=') {
            Some(i) if i > 0 => i,
            _ => continue,
        };
        let k = trimmed[..eq].trim();
        let v = trimmed[eq + 1..].trim();
        match k {
            "timeEnabled" => out.time_enabled = v == "true",
            "time" => out.client_time = js::clamp(js::parse_int(v), 0.0, 24000.0) as i64,
            "weatherEnabled" => out.weather_enabled = v == "true",
            "weather" if v == "CLEAR" || v == "RAIN" || v == "THUNDER" => out.client_weather = v.to_string(),
            _ => {}
        }
    }
    out
}

fn write_time_changer_props(p: &Path, s: &TimeChangerState) -> Result<()> {
    let content = [
        format!("weatherEnabled = {}", if s.weather_enabled { "true" } else { "false" }),
        format!("weather = {}", s.client_weather),
        format!("timeEnabled = {}", if s.time_enabled { "true" } else { "false" }),
        format!("time = {}", js::clamp(s.client_time as f64, 0.0, 24000.0) as i64),
    ]
    .join("\n")
        + "\n";
    std::fs::write(p, content)?;
    Ok(())
}

fn active_sky_from_map(dir: &Path, map: &OptionsMap) -> Option<String> {
    let packs = parse_pack_list(map.get("resourcePacks"), &[]);
    for p in packs.iter().rev() {
        if is_moonweel_sky_entry(p) {
            // TS: packs[i].slice('file/'.length) (no trim)
            let fname: String = p.chars().skip(5).collect();
            if dir.join("resourcepacks").join(&fname).exists() {
                return Some(fname);
            }
        }
    }
    None
}

// ---------------------------------------------------------------------------------------------
// Read / update
// ---------------------------------------------------------------------------------------------

fn obj_path<'a>(v: &'a Map<String, Value>, keys: &[&str]) -> Option<&'a Value> {
    let mut cur = v.get(keys[0])?;
    for k in &keys[1..] {
        cur = cur.get(*k)?;
    }
    Some(cur)
}

/// Returns GameTweaks JSON (exact TS keys).
pub fn read_game_tweaks(dir: &Path) -> Value {
    let cfg = dir.join("config");
    let opts = parse_options_map(&dir.join("options.txt"));
    let se = read_json_obj(&cfg.join("sodium-extra-options.json"));
    let sb = read_json_obj(&cfg.join("skyboxify.json"));
    let tc = read_time_changer_props(&cfg.join("timechanger.properties"));
    let fp = read_json_obj(&cfg.join("fpsdisplay.json"));
    let cwb = read_json_obj(&cfg.join("cwb.json"));
    let cwb_installed = is_cwb_installed(dir);
    let has_sodium_extra =
        has_mod_jar_matching(dir, "sodium-extra") || cfg.join("sodium-extra-options.json").exists();

    let num = |k: &str, def: f64| -> f64 {
        let v = js::parse_float(opts.get(k).unwrap_or(""));
        if v.is_finite() {
            v
        } else {
            def
        }
    };
    let bool_opt = |k: &str, def: bool| -> bool {
        match opts.get(k) {
            None => def,
            Some(v) => v.replace('"', "").trim() == "true",
        }
    };
    let raw_clouds = opts.get("renderClouds").unwrap_or("false").replace('"', "").trim().to_string();
    let render_clouds = match raw_clouds.as_str() {
        "true" | "fast" | "false" => raw_clouds.clone(),
        _ => "false".to_string(),
    };

    let det = |k: &str| obj_path(&se, &["detail_settings", k]).and_then(Value::as_bool);
    let anim = obj_path(&se, &["animation_settings", "animation"]).and_then(Value::as_bool);
    let fog = |k: &str| obj_path(&se, &["render_settings", "fog_settings", "atmospheric", k]);
    let extra = |k: &str| obj_path(&se, &["extra_settings", k]).and_then(Value::as_bool);

    let sky_fog = match fog("affect_sky_fog").and_then(Value::as_bool) {
        Some(b) => b,
        None => match fog("start_percent").and_then(Value::as_f64) {
            Some(n) => n <= 120.0,
            None => false,
        },
    };
    let cloud_fog = match fog("affect_cloud_fog").and_then(Value::as_bool) {
        Some(b) => b,
        None => match fog("cloud_fog_percent").and_then(Value::as_f64) {
            Some(n) => n > 0.0,
            None => false,
        },
    };
    let show_fps = if has_sodium_extra {
        extra("show_fps").unwrap_or(true)
    } else {
        fp.get("enabled").and_then(Value::as_bool).unwrap_or(true)
    };
    let skyboxify_smooth = if js::truthy(sb.get("filteringMode")) {
        sb.get("filteringMode").and_then(Value::as_str) == Some("LINEAR")
    } else {
        false
    };
    let cwb_exclusive = cwb_installed && js::str_or(cwb.get("fullscreenMode"), "").to_uppercase() == "EXCLUSIVE";

    let c = |n: f64, lo: f64, hi: f64| js::clamp(n, lo, hi) as i64;

    json!({
        "renderDistance": c(num("renderDistance", D_RENDER_DISTANCE), 4.0, 32.0),
        "simulationDistance": c(num("simulationDistance", D_SIMULATION_DISTANCE), 5.0, 16.0),
        "maxFps": c(num("maxFps", D_MAX_FPS), 30.0, 260.0),
        "enableVsync": bool_opt("enableVsync", false),
        "entityShadows": bool_opt("entityShadows", false),
        "renderClouds": render_clouds,
        "particles": c(num("particles", D_PARTICLES), 0.0, 2.0),
        "biomeBlendRadius": c(num("biomeBlendRadius", D_BIOME_BLEND), 0.0, 7.0),
        "mipmapLevels": c(num("mipmapLevels", D_MIPMAP), 0.0, 4.0),
        "fovDeg": c(70.0 + num("fov", 0.5) * 40.0, 60.0, 110.0),
        "gammaPercent": c(num("gamma", 1.0) * 100.0, 0.0, 100.0),
        "fullscreen": bool_opt("fullscreen", false),
        "sky": det("sky").unwrap_or(true),
        "sun": det("sun").unwrap_or(true),
        "moon": det("moon").unwrap_or(true),
        "stars": det("stars").unwrap_or(true),
        "rainSnow": det("rain_snow").unwrap_or(true),
        "skyColors": det("sky_colors").unwrap_or(true),
        "skyFog": sky_fog,
        "cloudFog": cloud_fog,
        "animations": anim.unwrap_or(true),
        "showFps": show_fps,
        "showFpsExtended": extra("show_f_p_s_extended").unwrap_or(false),
        "showCoords": extra("show_coords").unwrap_or(false),
        "activeSkyFilename": active_sky_from_map(dir, &opts),
        "skyboxifyInstalled": is_skybox_ify_installed(dir),
        "skyboxifySmooth": skyboxify_smooth,
        "skyboxifySunMoon": sb.get("renderSunMoon").and_then(Value::as_bool).unwrap_or(true),
        "timechangerInstalled": has_mod_jar_matching(dir, "timechanger"),
        "timeEnabled": tc.time_enabled,
        "clientTime": tc.client_time,
        "weatherEnabled": tc.weather_enabled,
        "clientWeather": tc.client_weather,
        "cwbInstalled": cwb_installed,
        "cwbExclusive": cwb_exclusive,
        "bridgeInstalled": has_mod_jar_matching(dir, "moonweel-bridge"),
        "bridgeLive": is_bridge_live(dir)
    })
}

/// Apply a partial GameTweaks object; returns the fresh GameTweaks.
pub fn update_game_tweaks(dir: &Path, partial: &Value) -> Value {
    let empty = Map::new();
    let p = partial.as_object().unwrap_or(&empty);
    let cfg = dir.join("config");
    let _ = std::fs::create_dir_all(&cfg);
    let opt_path = backup_options_once(dir);
    let mut parsed = parse_options_map(&opt_path);

    let num = |k: &str| p.get(k).and_then(Value::as_f64);
    let boolean = |k: &str| p.get(k).and_then(Value::as_bool);
    let int_str = |n: f64, lo: f64, hi: f64| (js::clamp(n, lo, hi) as i64).to_string();

    let mut touched = false;
    if let Some(n) = num("renderDistance") {
        parsed.set("renderDistance", int_str(n, 4.0, 32.0));
        touched = true;
    }
    if let Some(n) = num("simulationDistance") {
        parsed.set("simulationDistance", int_str(n, 5.0, 16.0));
        touched = true;
    }
    if let Some(n) = num("maxFps") {
        parsed.set("maxFps", int_str(n, 30.0, 260.0));
        touched = true;
    }
    if let Some(b) = boolean("enableVsync") {
        parsed.set("enableVsync", b.to_string());
        touched = true;
    }
    if let Some(b) = boolean("entityShadows") {
        parsed.set("entityShadows", b.to_string());
        touched = true;
    }
    if let Some(rc) = p.get("renderClouds").and_then(Value::as_str) {
        if rc == "false" || rc == "fast" || rc == "true" {
            let v = if parsed.quoted_clouds { format!("\"{}\"", rc) } else { rc.to_string() };
            parsed.set("renderClouds", v);
            touched = true;
        }
    }
    if let Some(n) = num("particles") {
        parsed.set("particles", int_str(n, 0.0, 2.0));
        touched = true;
    }
    if let Some(n) = num("biomeBlendRadius") {
        parsed.set("biomeBlendRadius", int_str(n, 0.0, 7.0));
        touched = true;
    }
    if let Some(n) = num("mipmapLevels") {
        parsed.set("mipmapLevels", int_str(n, 0.0, 4.0));
        touched = true;
    }
    if let Some(n) = num("entityDistanceScaling") {
        parsed.set("entityDistanceScaling", js::to_fixed(0.5f64.max(5.0f64.min(n)), 2));
        touched = true;
    }
    if let Some(n) = num("weatherRadius") {
        parsed.set("weatherRadius", int_str(n, 3.0, 10.0));
        touched = true;
    }
    if let Some(n) = num("fovDeg") {
        let raw = js::to_fixed((js::clamp(n, 60.0, 110.0) - 70.0) / 40.0, 2);
        parsed.set("fov", raw);
        touched = true;
    }
    if let Some(n) = num("gammaPercent") {
        parsed.set("gamma", js::to_fixed(js::clamp(n, 0.0, 100.0) / 100.0, 2));
        touched = true;
    }
    if let Some(b) = boolean("fullscreen") {
        parsed.set("fullscreen", b.to_string());
        touched = true;
        if is_cwb_installed(dir) {
            write_cwb(dir, if b { "BORDERLESS" } else { "OFF" });
        }
    }
    if touched {
        let _ = write_options_map(&opt_path, &parsed);
    }

    // sodium-extra-options.json (preserving unrelated keys) + FPS Display de-duplication
    const SE_KEYS: [&str; 12] = [
        "sky", "sun", "moon", "stars", "rainSnow", "skyColors", "skyFog", "cloudFog", "animations", "showFps",
        "showFpsExtended", "showCoords",
    ];
    if SE_KEYS.iter().any(|k| boolean(k).is_some()) {
        let se_path = cfg.join("sodium-extra-options.json");
        let fp_path = cfg.join("fpsdisplay.json");
        let has_sodium_extra = has_mod_jar_matching(dir, "sodium-extra") || se_path.exists();
        let mut se = read_json_obj(&se_path);
        obj_entry(&mut se, "detail_settings");
        obj_entry(&mut se, "animation_settings");
        {
            let rs = obj_entry(&mut se, "render_settings");
            let fs_ = obj_entry(rs, "fog_settings");
            obj_entry(fs_, "atmospheric");
        }
        obj_entry(&mut se, "extra_settings");

        {
            let det = obj_entry(&mut se, "detail_settings");
            for (pk, sk) in [
                ("sky", "sky"),
                ("sun", "sun"),
                ("moon", "moon"),
                ("stars", "stars"),
                ("rainSnow", "rain_snow"),
                ("skyColors", "sky_colors"),
            ] {
                if let Some(b) = boolean(pk) {
                    det.insert(sk.into(), Value::Bool(b));
                }
            }
        }
        {
            let atm = obj_entry(obj_entry(obj_entry(&mut se, "render_settings"), "fog_settings"), "atmospheric");
            if let Some(b) = boolean("skyFog") {
                atm.insert("affect_sky_fog".into(), Value::Bool(b));
                atm.insert("start_percent".into(), json!(if b { 100 } else { 300 }));
            }
            if let Some(b) = boolean("cloudFog") {
                atm.insert("affect_cloud_fog".into(), Value::Bool(b));
                atm.insert("cloud_fog_percent".into(), json!(if b { 100 } else { 0 }));
            }
        }
        if let Some(b) = boolean("animations") {
            obj_entry(&mut se, "animation_settings").insert("animation".into(), Value::Bool(b));
        }
        {
            let extra = obj_entry(&mut se, "extra_settings");
            if let Some(b) = boolean("showFps") {
                extra.insert("show_fps".into(), Value::Bool(b));
                if fp_path.exists() {
                    let mut fp = read_json_obj(&fp_path);
                    // Never leave both Sodium Extra AND FPS Display active overlapping in the corner
                    fp.insert("enabled".into(), Value::Bool(if has_sodium_extra { false } else { b }));
                    let _ = write_json_pretty(&fp_path, &fp, true);
                }
            }
            if let Some(b) = boolean("showFpsExtended") {
                extra.insert("show_f_p_s_extended".into(), Value::Bool(b));
            }
            if let Some(b) = boolean("showCoords") {
                extra.insert("show_coords".into(), Value::Bool(b));
            }
        }
        let _ = write_json_pretty(&se_path, &se, false);
    }

    // skyboxify.json
    let smooth = boolean("skyboxifySmooth");
    let sun_moon = boolean("skyboxifySunMoon");
    if smooth.is_some() || sun_moon.is_some() {
        let sb_path = cfg.join("skyboxify.json");
        let mut sb = read_json_obj(&sb_path);
        for (k, def) in [
            ("enabled", true),
            ("renderSky", true),
            ("renderStars", false),
            ("showOverworldForUnknownDimension", true),
            ("debug", false),
        ] {
            if !matches!(sb.get(k), Some(Value::Bool(_))) {
                sb.insert(k.into(), Value::Bool(def));
            }
        }
        if let Some(b) = smooth {
            sb.insert("filteringMode".into(), json!(if b { "LINEAR" } else { "NEAREST" }));
        }
        if let Some(b) = sun_moon {
            sb.insert("renderSunMoon".into(), Value::Bool(b));
        }
        let _ = write_json_pretty(&sb_path, &sb, false);
    }

    // timechanger.properties
    let weather = p
        .get("clientWeather")
        .and_then(Value::as_str)
        .filter(|w| *w == "CLEAR" || *w == "RAIN" || *w == "THUNDER");
    if boolean("timeEnabled").is_some() || num("clientTime").is_some() || boolean("weatherEnabled").is_some() || weather.is_some()
    {
        let tc_path = cfg.join("timechanger.properties");
        let mut cur = read_time_changer_props(&tc_path);
        if let Some(b) = boolean("timeEnabled") {
            cur.time_enabled = b;
        }
        if let Some(n) = num("clientTime") {
            cur.client_time = js::clamp(n, 0.0, 24000.0) as i64;
        }
        if let Some(b) = boolean("weatherEnabled") {
            cur.weather_enabled = b;
        }
        if let Some(w) = weather {
            cur.client_weather = w.to_string();
        }
        let _ = write_time_changer_props(&tc_path, &cur);
    }

    // Differential patch to the Moonweel Live Bridge in the running JVM (~200 ms apply)
    if !p.is_empty() {
        let _ = try_write_live_bridge_patch(dir, &Value::Object(p.clone()));
    }

    read_game_tweaks(dir)
}

// ---------------------------------------------------------------------------------------------
// Sky catalog
// ---------------------------------------------------------------------------------------------

static CATALOG: Lazy<Mutex<Option<(i64, Vec<SkyCatalogEntry>)>>> = Lazy::new(|| Mutex::new(None));

fn truncate_chars(s: &str, n: usize) -> String {
    // JS String#slice counts UTF-16 units; for BMP text this equals chars.
    let mut units = 0;
    let mut out = String::new();
    for c in s.chars() {
        units += c.len_utf16();
        if units > n {
            break;
        }
        out.push(c);
    }
    out
}

fn sanitize_sky_entry(raw: &Value) -> Option<SkyCatalogEntry> {
    if !raw.is_object() {
        return None;
    }
    let id = js::str_or(raw.get("id"), "").trim().to_string();
    let filename = js::str_or(raw.get("filename"), "").trim().to_string();
    let url = js::str_or(raw.get("url"), "").trim().to_string();
    let thumb_url = js::str_or(raw.get("thumbUrl"), "").trim().to_string();
    let sha256 = js::str_or(raw.get("sha256"), "").trim().to_lowercase();
    let size_bytes = js::number_or_zero(raw.get("sizeBytes"));
    if !SKY_ID_RE.is_match(&id) {
        return None;
    }
    if !SKY_FILENAME_RE.is_match(&filename) {
        return None;
    }
    if !url.starts_with(SKY_BASE_URL) || !thumb_url.starts_with(SKY_BASE_URL) {
        return None;
    }
    if !SHA256_RE.is_match(&sha256) {
        return None;
    }
    if !size_bytes.is_finite() || size_bytes <= 0.0 || size_bytes > MAX_SKY_ZIP_BYTES as f64 {
        return None;
    }
    let accent = match raw.get("accent").and_then(Value::as_str) {
        Some(a) if ACCENT_RE.is_match(a) => a.to_string(),
        _ => "#38bdf8".to_string(),
    };
    let name = if js::truthy(raw.get("name")) { js::to_js_string(&raw["name"]) } else { id.clone() };
    Some(SkyCatalogEntry {
        name: truncate_chars(&name, 40),
        tag: truncate_chars(&js::str_or(raw.get("tag"), ""), 16),
        desc: truncate_chars(&js::str_or(raw.get("desc"), ""), 120),
        id,
        filename,
        url,
        thumb_url,
        sha256,
        size_bytes: js::round(size_bytes) as u64,
        accent,
    })
}

/// Typed catalog fetch (5 min cache unless `force`); errors like the TS (`HTTP <status>`, network).
pub async fn try_fetch_sky_catalog(app_version: &str, force: bool) -> Result<Vec<SkyCatalogEntry>> {
    if !force {
        if let Some((at, skies)) = CATALOG.lock().as_ref() {
            if mw_core::now_ms() - at < CATALOG_TTL_MS {
                return Ok(skies.clone());
            }
        }
    }
    let url = format!("{}catalog.json?t={}", SKY_BASE_URL, mw_core::now_ms() / 60000);
    let res = mw_core::util::http()
        .get(&url)
        .header(reqwest::header::USER_AGENT, format!("MoonweelLauncher/{}", app_version))
        .timeout(Duration::from_millis(10_000))
        .send()
        .await?;
    if !res.status().is_success() {
        bail!("HTTP {}", res.status().as_u16());
    }
    let data: Value = res.json().await?;
    let list: Vec<SkyCatalogEntry> = match data.get("skies") {
        Some(Value::Array(a)) => a.iter().filter_map(sanitize_sky_entry).collect(),
        _ => vec![],
    };
    if !list.is_empty() {
        *CATALOG.lock() = Some((mw_core::now_ms(), list.clone()));
    }
    Ok(list)
}

/// Catalog as JSON entries (empty on error — use `try_fetch_sky_catalog` to get the error).
pub async fn fetch_sky_catalog(app_version: &str, force: bool) -> Vec<Value> {
    match try_fetch_sky_catalog(app_version, force).await {
        Ok(list) => list.into_iter().filter_map(|e| serde_json::to_value(e).ok()).collect(),
        Err(_) => vec![],
    }
}

/// Result-returning JSON variant (for `tweaks:skyCatalog` error reporting).
pub async fn fetch_sky_catalog_json(app_version: &str, force: bool) -> Result<Vec<Value>> {
    let list = try_fetch_sky_catalog(app_version, force).await?;
    Ok(list.into_iter().filter_map(|e| serde_json::to_value(e).ok()).collect())
}

/// TS `applyCustomSkyPack(instanceDir, skyId, appVersion)`. `sky_id` None/empty clears the sky.
/// Returns `{tweaks, cleared, fromCache, filename, skyName, skyboxifyInstalled, downloadedFilenames}`.
pub async fn apply_custom_sky_pack(dir: &Path, sky_id: Option<&str>, app_version: &str) -> Result<Value> {
    apply_custom_sky_pack_opts(dir, sky_id, app_version, true).await
}

/// Same as `apply_custom_sky_pack`, with optional suppression of `moonweel-live.json` trigger
/// (used when the in-game Bridge already applied the local sky pack directly in 0 ms).
pub async fn apply_custom_sky_pack_opts(
    dir: &Path,
    sky_id: Option<&str>,
    app_version: &str,
    trigger_live_reload: bool,
) -> Result<Value> {
    let cfg = dir.join("config");
    std::fs::create_dir_all(&cfg)?;
    let rp_dir = dir.join("resourcepacks");
    std::fs::create_dir_all(&rp_dir)?;

    let opt_path = backup_options_once(dir);
    let mut parsed = parse_options_map(&opt_path);

    let sky_id = sky_id.filter(|s| !s.is_empty());
    let sky_id = match sky_id {
        None => {
            let cur = parse_pack_list(parsed.get("resourcePacks"), &["vanilla"]);
            let next: Vec<String> = cur.into_iter().filter(|p| !is_moonweel_sky_entry(p)).collect();
            parsed.set("resourcePacks", serde_json::to_string(&next)?);
            if parsed.map.contains_key("incompatibleResourcePacks") {
                let inc = parse_pack_list(parsed.get("incompatibleResourcePacks"), &[]);
                let inc: Vec<String> = inc.into_iter().filter(|p| !is_moonweel_sky_entry(p)).collect();
                parsed.set("incompatibleResourcePacks", serde_json::to_string(&inc)?);
            }
            write_options_map(&opt_path, &parsed)?;

            let sb_path = cfg.join("skyboxify.json");
            if sb_path.exists() {
                let mut sb = read_json_obj(&sb_path);
                sb.insert("renderSunMoon".into(), Value::Bool(true));
                write_json_pretty(&sb_path, &sb, false)?;
            }
            if trigger_live_reload {
                let _ = try_write_live_bridge_patch(
                    dir,
                    &json!({ "applySky": true, "skyPack": "", "skyboxifySunMoon": true }),
                );
            }
            return Ok(json!({
                "tweaks": read_game_tweaks(dir),
                "cleared": true,
                "fromCache": true,
                "filename": null,
                "skyName": null,
                "skyboxifyInstalled": is_skybox_ify_installed(dir),
                "downloadedFilenames": list_downloaded_sky_filenames(dir)
            }));
        }
        Some(s) => s,
    };

    let catalog = try_fetch_sky_catalog(app_version, false).await?;
    let entry = match catalog.into_iter().find(|s| s.id == sky_id) {
        Some(e) => e,
        None => {
            let fresh = try_fetch_sky_catalog(app_version, true).await?;
            fresh
                .into_iter()
                .find(|s| s.id == sky_id)
                .ok_or_else(|| anyhow!("Seçilen gökyüzü paketi katalogda bulunamadı."))?
        }
    };

    let dst = rp_dir.join(&entry.filename);
    let disabled = PathBuf::from(format!("{}.disabled", dst.display()));
    if disabled.exists() {
        let _ = std::fs::remove_file(&disabled);
    }

    let mut from_cache = false;
    if dst.exists() && sha256_file_lower(&dst).as_deref() == Some(entry.sha256.as_str()) {
        from_cache = true;
    }

    if !from_cache {
        let (status, buf) = fetch_bytes(&entry.url, app_version, 25_000).await?;
        if !(200..300).contains(&status) {
            bail!("Gökyüzü indirilemedi (HTTP {}).", status);
        }
        if buf.is_empty() || buf.len() > MAX_SKY_ZIP_BYTES {
            bail!("Gökyüzü paketi boyutu geçersiz.");
        }
        let actual = mw_core::util::sha256_hex(&buf).to_lowercase();
        if actual != entry.sha256 {
            bail!("Gökyüzü paketi doğrulama hatası (SHA-256 uyuşmuyor).");
        }
        write_tmp_rename(&dst, &buf)?;
    }

    // New Moonweel sky pack on top (end) of resourcePacks, user packs kept intact
    let cur = parse_pack_list(parsed.get("resourcePacks"), &["vanilla"]);
    let mut next: Vec<String> = cur.into_iter().filter(|p| !is_moonweel_sky_entry(p)).collect();
    if !next.iter().any(|p| p == "vanilla") {
        next.insert(0, "vanilla".into());
    }
    next.push(format!("file/{}", entry.filename));
    parsed.set("resourcePacks", serde_json::to_string(&next)?);
    if parsed.map.contains_key("incompatibleResourcePacks") {
        let inc = parse_pack_list(parsed.get("incompatibleResourcePacks"), &[]);
        let inc: Vec<String> = inc.into_iter().filter(|p| !is_moonweel_sky_entry(p)).collect();
        parsed.set("incompatibleResourcePacks", serde_json::to_string(&inc)?);
    }
    write_options_map(&opt_path, &parsed)?;

    // Sodium Extra sky rendering + sky colors ON
    let se_path = cfg.join("sodium-extra-options.json");
    let mut se = read_json_obj(&se_path);
    let det = obj_entry(&mut se, "detail_settings");
    det.insert("sky".into(), Value::Bool(true));
    det.insert("sky_colors".into(), Value::Bool(true));
    write_json_pretty(&se_path, &se, false)?;

    // Skyboxify: smooth custom cubemap, suppress vanilla square sun/moon overlap
    let sb_path = cfg.join("skyboxify.json");
    let mut sb = read_json_obj(&sb_path);
    sb.insert("enabled".into(), Value::Bool(true));
    sb.insert("renderSky".into(), Value::Bool(true));
    sb.insert("renderSunMoon".into(), Value::Bool(false));
    sb.insert("renderStars".into(), Value::Bool(false));
    sb.insert("showOverworldForUnknownDimension".into(), Value::Bool(true));
    sb.insert("filteringMode".into(), json!("LINEAR"));
    if !matches!(sb.get("debug"), Some(Value::Bool(_))) {
        sb.insert("debug".into(), Value::Bool(false));
    }
    write_json_pretty(&sb_path, &sb, false)?;

    if trigger_live_reload {
        let _ = try_write_live_bridge_patch(
            dir,
            &json!({
                "applySky": true,
                "skyPack": entry.filename,
                "sky": true,
                "skyColors": true,
                "skyboxifySmooth": true,
                "skyboxifySunMoon": false
            }),
        );
    }

    Ok(json!({
        "tweaks": read_game_tweaks(dir),
        "cleared": false,
        "fromCache": from_cache,
        "filename": entry.filename,
        "skyName": entry.name,
        "skyboxifyInstalled": is_skybox_ify_installed(dir),
        "downloadedFilenames": list_downloaded_sky_filenames(dir)
    }))
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn options_roundtrip_and_tweaks() {
        let dir = std::env::temp_dir().join(format!("mw-tweaks-test-{}", std::process::id()));
        let _ = std::fs::remove_dir_all(&dir);
        std::fs::create_dir_all(&dir).unwrap();
        std::fs::write(
            dir.join("options.txt"),
            "version:3955\r\nrenderDistance:9\r\nrenderClouds:\"fast\"\r\nfov:0.0\r\ngamma:0.5\r\nresourcePacks:[\"vanilla\"]\r\n",
        )
        .unwrap();
        let t = read_game_tweaks(&dir);
        assert_eq!(t["renderDistance"], 9);
        assert_eq!(t["renderClouds"], "fast");
        assert_eq!(t["fovDeg"], 70);
        assert_eq!(t["gammaPercent"], 50);
        let t2 = update_game_tweaks(
            &dir,
            &json!({"renderDistance": 40, "renderClouds": "true", "fovDeg": 90, "entityDistanceScaling": 0.75, "showFps": false, "clientTime": 6000}),
        );
        assert_eq!(t2["renderDistance"], 32);
        assert_eq!(t2["fovDeg"], 90);
        assert_eq!(t2["showFps"], false);
        assert_eq!(t2["clientTime"], 6000);
        let txt = std::fs::read_to_string(dir.join("options.txt")).unwrap();
        assert_eq!(
            txt,
            "version:3955\nrenderDistance:32\nrenderClouds:\"true\"\nfov:0.50\ngamma:0.5\nresourcePacks:[\"vanilla\"]\nentityDistanceScaling:0.75\n"
        );
        assert!(dir.join("options.txt.bak").exists());
        let live: Value =
            serde_json::from_str(&std::fs::read_to_string(dir.join("config/moonweel-live.json")).unwrap()).unwrap();
        assert!(live["seq"].as_i64().unwrap() > 0);
        assert_eq!(live["patch"]["renderDistance"], 40);
        let _ = std::fs::remove_dir_all(&dir);
    }

    #[test]
    fn presets() {
        assert_eq!(tweak_preset("balanced").unwrap()["renderClouds"], "fast");
        assert!(tweak_preset("nope").is_none());
        assert_eq!(default_game_tweaks().as_object().unwrap().len(), 37);
    }
}
