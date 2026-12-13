//! Launcher config store — 1:1 port of `electron/store.ts` (same JSON file & schema).
use crate::paths::*;
use crate::util::write_file_atomic;
use anyhow::Result;
use md5::{Digest, Md5};
use once_cell::sync::Lazy;
use parking_lot::{Mutex, MutexGuard};
use serde::{Deserialize, Serialize};
use serde_json::{json, Map, Value};
use std::sync::atomic::{AtomicBool, Ordering};

pub const JVM_BALANCED: &str = "-XX:+UseG1GC -XX:+ParallelRefProcEnabled -XX:MaxGCPauseMillis=50 -XX:+DisableExplicitGC -XX:+PerfDisableSharedMem";
pub const JVM_ULTRA: &str = "-XX:+UseG1GC -XX:+ParallelRefProcEnabled -XX:MaxGCPauseMillis=20 -XX:+UnlockExperimentalVMOptions -XX:+DisableExplicitGC -XX:G1NewSizePercent=30 -XX:G1MaxNewSizePercent=45 -XX:G1HeapRegionSize=16M -XX:G1ReservePercent=20 -XX:G1HeapWastePercent=5 -XX:G1MixedGCCountTarget=4 -XX:InitiatingHeapOccupancyPercent=15 -XX:G1MixedGCLiveThresholdPercent=90 -XX:G1RSetUpdatingPauseTimePercent=5 -XX:SurvivorRatio=32 -XX:+PerfDisableSharedMem -XX:MaxTenuringThreshold=1 -XX:ReservedCodeCacheSize=512M -XX:+SegmentedCodeCache";
pub const JVM_ZGC: &str = "-XX:+UseZGC -XX:+ZGenerational -XX:+DisableExplicitGC -XX:+PerfDisableSharedMem";

/// `JVM_PRESETS[preset]` (None for `custom`/unknown).
pub fn jvm_preset(preset: &str) -> Option<&'static str> {
    match preset {
        "balanced" => Some(JVM_BALANCED),
        "ultra" => Some(JVM_ULTRA),
        "zgc" => Some(JVM_ZGC),
        _ => None,
    }
}

pub fn jvm_presets_json() -> Value {
    json!({ "balanced": JVM_BALANCED, "ultra": JVM_ULTRA, "zgc": JVM_ZGC })
}

#[derive(Debug, Clone, Serialize, Deserialize, Default)]
#[serde(rename_all = "camelCase", default)]
pub struct SavedSkin {
    #[serde(deserialize_with = "lenient::string")]
    pub id: String,
    #[serde(deserialize_with = "lenient::string")]
    pub name: String,
    #[serde(deserialize_with = "lenient::string")]
    pub filename: String,
    /// "classic" | "slim"
    #[serde(deserialize_with = "lenient::string")]
    pub variant: String,
    #[serde(skip_serializing_if = "Option::is_none")]
    pub source_name: Option<String>,
    #[serde(deserialize_with = "lenient::int")]
    pub created_at: i64,
    #[serde(flatten)]
    pub extra: Map<String, Value>,
}

#[derive(Debug, Clone, Serialize, Deserialize, Default)]
#[serde(rename_all = "camelCase", default)]
pub struct MicrosoftAccountRecord {
    #[serde(deserialize_with = "lenient::string")]
    pub uuid: String,
    #[serde(deserialize_with = "lenient::string")]
    pub username: String,
    #[serde(deserialize_with = "lenient::int")]
    pub expires_at: i64,
    #[serde(deserialize_with = "lenient::string")]
    pub encrypted_access: String,
    #[serde(deserialize_with = "lenient::string")]
    pub encrypted_refresh: String,
    #[serde(deserialize_with = "lenient::int")]
    pub added_at: i64,
    #[serde(flatten)]
    pub extra: Map<String, Value>,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
#[serde(rename_all = "camelCase", default)]
pub struct Profile {
    #[serde(deserialize_with = "lenient::string")]
    pub id: String,
    #[serde(deserialize_with = "lenient::string")]
    pub name: String,
    #[serde(deserialize_with = "lenient::string")]
    pub mc_version: String,
    /// fabric | quilt | neoforge | forge | vanilla
    #[serde(deserialize_with = "lenient::string")]
    pub loader: String,
    #[serde(deserialize_with = "lenient::string")]
    pub loader_version: String,
    #[serde(deserialize_with = "lenient::string")]
    pub icon_color: String,
    #[serde(deserialize_with = "lenient::boolean")]
    pub is_official: bool,
    #[serde(deserialize_with = "lenient::int")]
    pub playtime_seconds: i64,
    #[serde(deserialize_with = "lenient::opt_int")]
    pub last_played: Option<i64>,
    #[serde(deserialize_with = "lenient::int")]
    pub created_at: i64,
    #[serde(deserialize_with = "lenient::boolean")]
    pub auto_connect: bool,
    #[serde(flatten)]
    pub extra: Map<String, Value>,
}

impl Default for Profile {
    fn default() -> Self {
        Profile {
            id: "moonweel-smp".into(),
            name: "Moonweel SMP".into(),
            mc_version: "1.21.11".into(),
            loader: "fabric".into(),
            loader_version: String::new(),
            icon_color: "#38bdf8".into(),
            is_official: true,
            playtime_seconds: 0,
            last_played: None,
            created_at: crate::now_ms(),
            auto_connect: true,
            extra: Map::new(),
        }
    }
}

#[derive(Debug, Clone, Serialize, Deserialize)]
#[serde(rename_all = "camelCase", default)]
pub struct LauncherSettings {
    #[serde(deserialize_with = "lenient::int")]
    pub memory_mb: i64,
    #[serde(deserialize_with = "lenient::string")]
    pub java_path: String,
    #[serde(deserialize_with = "lenient::string")]
    pub jvm_args: String,
    #[serde(deserialize_with = "lenient::string")]
    pub fps_preset: String,
    #[serde(deserialize_with = "lenient::boolean")]
    pub high_priority: bool,
    #[serde(deserialize_with = "lenient::int")]
    pub width: i64,
    #[serde(deserialize_with = "lenient::int")]
    pub height: i64,
    #[serde(deserialize_with = "lenient::boolean")]
    pub fullscreen: bool,
    #[serde(deserialize_with = "lenient::boolean")]
    pub auto_connect_default: bool,
    #[serde(deserialize_with = "lenient::boolean")]
    pub close_on_launch: bool,
    #[serde(deserialize_with = "lenient::string")]
    pub theme: String,
    #[serde(deserialize_with = "lenient::string")]
    pub accent: String,
    #[serde(deserialize_with = "lenient::boolean")]
    pub advanced_rendering: bool,
    #[serde(deserialize_with = "lenient::string")]
    pub language: String,
    #[serde(deserialize_with = "lenient::string")]
    pub start_page: String,
    #[serde(deserialize_with = "lenient::boolean")]
    pub auto_update: bool,
    #[serde(deserialize_with = "lenient::boolean")]
    pub allow_cross_minor_packs: bool,
    #[serde(deserialize_with = "lenient::string")]
    pub ms_client_id: String,
    #[serde(deserialize_with = "lenient::boolean")]
    pub discord_rpc: bool,
    #[serde(deserialize_with = "lenient::string")]
    pub discord_client_id: String,
    #[serde(deserialize_with = "lenient::string")]
    pub overlay_hotkey: String,
    #[serde(deserialize_with = "lenient::boolean")]
    pub music_hud_enabled: bool,
    #[serde(deserialize_with = "lenient::string")]
    pub music_hud_corner: String,
    #[serde(deserialize_with = "lenient::boolean")]
    pub music_hud_interactive: bool,
    #[serde(deserialize_with = "lenient::boolean")]
    pub music_spotify_only: bool,
    #[serde(deserialize_with = "lenient::boolean")]
    pub music_lyrics_enabled: bool,
    #[serde(deserialize_with = "lenient::string")]
    pub music_lyrics_mode: String,
    #[serde(deserialize_with = "lenient::string")]
    pub music_lyrics_position: String,
    #[serde(deserialize_with = "lenient::int")]
    pub music_lyrics_offset_ms: i64,
    #[serde(deserialize_with = "lenient::boolean")]
    pub social_tab_badge: bool,
    #[serde(deserialize_with = "lenient::boolean")]
    pub social_self_nametag: bool,
    #[serde(deserialize_with = "lenient::boolean")]
    pub social_chat_echo: bool,
    #[serde(deserialize_with = "lenient::boolean")]
    pub winter_theme: bool,
    #[serde(deserialize_with = "lenient::boolean")]
    pub winter_snow_in_game: bool,
    #[serde(flatten)]
    pub extra: Map<String, Value>,
}

pub fn total_memory_bytes() -> u64 {
    use windows::Win32::System::SystemInformation::{GlobalMemoryStatusEx, MEMORYSTATUSEX};
    let mut st = MEMORYSTATUSEX { dwLength: std::mem::size_of::<MEMORYSTATUSEX>() as u32, ..Default::default() };
    unsafe {
        if GlobalMemoryStatusEx(&mut st).is_ok() {
            return st.ullTotalPhys;
        }
    }
    8 * 1024 * 1024 * 1024
}

impl Default for LauncherSettings {
    fn default() -> Self {
        let gb = total_memory_bytes() as f64 / (1024f64.powi(3));
        LauncherSettings {
            memory_mb: if gb >= 24.0 { 6144 } else if gb >= 12.0 { 4096 } else { 3072 },
            java_path: String::new(),
            jvm_args: JVM_ULTRA.into(),
            fps_preset: "ultra".into(),
            high_priority: true,
            width: 1280,
            height: 720,
            fullscreen: false,
            auto_connect_default: true,
            close_on_launch: false,
            theme: "sapphire".into(),
            accent: "sky".into(),
            advanced_rendering: true,
            language: "tr".into(),
            start_page: "home".into(),
            auto_update: true,
            allow_cross_minor_packs: true,
            ms_client_id: String::new(),
            discord_rpc: true,
            discord_client_id: String::new(),
            overlay_hotkey: "F9".into(),
            music_hud_enabled: true,
            music_hud_corner: "top-right".into(),
            music_hud_interactive: true,
            music_spotify_only: false,
            music_lyrics_enabled: true,
            music_lyrics_mode: "3d".into(),
            music_lyrics_position: "side".into(),
            music_lyrics_offset_ms: 0,
            social_tab_badge: true,
            social_self_nametag: true,
            social_chat_echo: true,
            winter_theme: true,
            winter_snow_in_game: true,
            extra: Map::new(),
        }
    }
}

#[derive(Debug, Clone, Serialize, Deserialize)]
#[serde(rename_all = "camelCase", default)]
pub struct LauncherConfig {
    #[serde(deserialize_with = "lenient::string")]
    pub active_username: String,
    /// "offline" | "microsoft"
    #[serde(deserialize_with = "lenient::string")]
    pub active_account_type: String,
    #[serde(deserialize_with = "lenient::string")]
    pub active_microsoft_uuid: String,
    #[serde(deserialize_with = "lenient::string_vec")]
    pub saved_usernames: Vec<String>,
    pub microsoft_accounts: Vec<MicrosoftAccountRecord>,
    pub saved_skins: Vec<SavedSkin>,
    #[serde(deserialize_with = "lenient::string")]
    pub active_skin_id: String,
    #[serde(skip_serializing_if = "Option::is_none")]
    pub pending_skin_id: Option<String>,
    #[serde(deserialize_with = "lenient::string")]
    pub active_profile_id: String,
    #[serde(deserialize_with = "lenient::string")]
    pub install_id: String,
    #[serde(deserialize_with = "lenient::opt_int")]
    pub ui_layout_version: Option<i64>,
    pub settings: LauncherSettings,
    pub profiles: Vec<Profile>,
    #[serde(flatten)]
    pub extra: Map<String, Value>,
}

impl Default for LauncherConfig {
    fn default() -> Self {
        LauncherConfig {
            active_username: String::new(),
            active_account_type: "offline".into(),
            active_microsoft_uuid: String::new(),
            saved_usernames: vec![],
            microsoft_accounts: vec![],
            saved_skins: vec![],
            active_skin_id: String::new(),
            pending_skin_id: None,
            active_profile_id: "moonweel-smp".into(),
            install_id: uuid::Uuid::new_v4().to_string(),
            ui_layout_version: Some(2),
            settings: LauncherSettings::default(),
            profiles: vec![Profile::default()],
            extra: Map::new(),
        }
    }
}

impl LauncherConfig {
    pub fn profile(&self, id: &str) -> Option<&Profile> {
        self.profiles.iter().find(|p| p.id == id)
    }
    pub fn profile_mut(&mut self, id: &str) -> Option<&mut Profile> {
        self.profiles.iter_mut().find(|p| p.id == id)
    }
}

/// Config clone stripped of encrypted OAuth tokens before crossing IPC into the renderer.
pub fn sanitize_config_for_renderer(cfg: &LauncherConfig) -> Value {
    let mut v = serde_json::to_value(cfg).unwrap_or(Value::Null);
    if let Some(obj) = v.as_object_mut() {
        let accs: Vec<Value> = cfg
            .microsoft_accounts
            .iter()
            .map(|a| json!({ "uuid": a.uuid, "username": a.username, "expiresAt": a.expires_at, "addedAt": a.added_at }))
            .collect();
        obj.insert("microsoftAccounts".into(), Value::Array(accs));
    }
    v
}

pub fn ensure_instance_structure(profile_id: &str) -> std::path::PathBuf {
    let dir = instance_dir(profile_id);
    for sub in ["", "mods", "resourcepacks", "shaderpacks", "saves", "screenshots", "logs", "config"] {
        let _ = std::fs::create_dir_all(dir.join(sub));
    }
    let servers = dir.join("servers.dat");
    if !servers.exists() {
        let _ = std::fs::write(&servers, build_moonweel_servers_dat());
    }
    dir
}

/// Uncompressed NBT servers.dat pre-loaded with Moonweel Network.
fn build_moonweel_servers_dat() -> Vec<u8> {
    let mut out = Vec::new();
    fn write_str(out: &mut Vec<u8>, s: &str) {
        out.extend_from_slice(&(s.len() as u16).to_be_bytes());
        out.extend_from_slice(s.as_bytes());
    }
    fn header(out: &mut Vec<u8>, t: u8, name: &str) {
        out.push(t);
        write_str(out, name);
    }
    header(&mut out, 10, "");
    header(&mut out, 9, "servers");
    out.push(10);
    out.extend_from_slice(&1i32.to_be_bytes());
    header(&mut out, 8, "name");
    write_str(&mut out, "Moonweel Network");
    header(&mut out, 8, "ip");
    write_str(&mut out, "moonweel.net");
    header(&mut out, 1, "acceptTextures");
    out.push(1);
    out.push(0);
    out.push(0);
    out
}

static CONFIG: Lazy<Mutex<LauncherConfig>> = Lazy::new(|| Mutex::new(LauncherConfig::default()));
static SAVE_PENDING: AtomicBool = AtomicBool::new(false);

fn try_parse(path: &std::path::Path) -> Option<Value> {
    let txt = std::fs::read_to_string(path).ok()?;
    let txt = txt.trim_start_matches('\u{feff}');
    if txt.trim().is_empty() {
        return None;
    }
    let v: Value = serde_json::from_str(txt).ok()?;
    v.is_object().then_some(v)
}

/// Load (with `.bak` recovery + layout migrations) and install as the global config.
pub fn load_config() -> LauncherConfig {
    let _ = std::fs::create_dir_all(data_root());
    let cp = config_path();
    let mut parsed = try_parse(&cp);
    if parsed.is_none() && cp.exists() {
        let corrupt = data_root().join(format!("config.corrupt-{}.json", crate::now_ms()));
        let _ = std::fs::rename(&cp, corrupt);
    }
    if parsed.is_none() {
        parsed = try_parse(&std::path::PathBuf::from(format!("{}.bak", cp.display())));
    }
    let mut cfg: LauncherConfig = match parsed {
        Some(v) => match serde_json::from_value::<LauncherConfig>(v.clone()) {
            Ok(c) => c,
            Err(_) => {
                // Never silently drop user data: keep the unparsable copy next to the new defaults.
                let keep = data_root().join(format!("config.unparsed-{}.json", crate::now_ms()));
                let _ = std::fs::write(keep, serde_json::to_string_pretty(&v).unwrap_or_default());
                LauncherConfig::default()
            }
        },
        None => LauncherConfig::default(),
    };
    if cfg.profiles.is_empty() {
        cfg.profiles = vec![Profile::default()];
    }
    if cfg.install_id.is_empty() {
        cfg.install_id = uuid::Uuid::new_v4().to_string();
    }
    let s = &mut cfg.settings;
    let mut ver = cfg.ui_layout_version.unwrap_or(1);
    if ver < 2 {
        s.start_page = "home".into();
        ver = 2;
    }
    if ver < 3 {
        s.music_hud_enabled = true;
        s.music_hud_corner = "top-right".into();
        s.music_hud_interactive = true;
        ver = 3;
    }
    if ver < 4 {
        s.music_lyrics_enabled = true;
        s.music_lyrics_position = "top".into();
        ver = 4;
    }
    if ver < 5 {
        s.music_hud_enabled = true;
        s.music_hud_corner = "top-right".into();
        s.music_hud_interactive = true;
        s.music_lyrics_enabled = true;
        s.music_lyrics_position = "top".into();
        ver = 5;
    }
    if ver < 7 {
        s.music_lyrics_enabled = true;
        s.music_lyrics_mode = "3d".into();
        s.music_lyrics_position = "side".into();
        ver = 7;
    }
    if ver < 8 {
        if s.overlay_hotkey.is_empty() || s.overlay_hotkey == "F8" {
            s.overlay_hotkey = "F9".into();
        }
        ver = 8;
    }
    cfg.ui_layout_version = Some(ver);
    if let Some(off) = cfg.profiles.iter_mut().find(|p| p.is_official) {
        if off.icon_color == "#1bd96a" {
            off.icon_color = "#38bdf8".into();
        }
    }
    if let Some(p) = jvm_preset(&cfg.settings.fps_preset) {
        cfg.settings.jvm_args = p.to_string();
    } else if cfg.settings.jvm_args.contains("UseSIMDForMemoryOps") {
        let re_cleaned: Vec<&str> = cfg
            .settings
            .jvm_args
            .split_whitespace()
            .filter(|t| !t.contains("UseSIMDForMemoryOps"))
            .collect();
        cfg.settings.jvm_args = re_cleaned.join(" ");
    }
    if !cfg.profiles.iter().any(|p| p.id == cfg.active_profile_id) {
        cfg.active_profile_id = cfg.profiles[0].id.clone();
    }
    for p in &cfg.profiles {
        ensure_instance_structure(&p.id);
    }
    let _ = save_config(&cfg);
    *CONFIG.lock() = cfg.clone();
    cfg
}

pub fn save_config(cfg: &LauncherConfig) -> Result<()> {
    SAVE_PENDING.store(false, Ordering::SeqCst);
    let _ = std::fs::create_dir_all(data_root());
    let txt = serde_json::to_string_pretty(cfg)?;
    write_file_atomic(&config_path(), txt.as_bytes(), true)
}

/// Direct lock on the global config (sync code only; never hold across `.await`).
pub fn config() -> MutexGuard<'static, LauncherConfig> {
    CONFIG.lock()
}

/// Cheap clone of the current config.
pub fn snapshot() -> LauncherConfig {
    CONFIG.lock().clone()
}

/// Mutate the global config and persist it (debounced 150ms).
pub fn update<R>(f: impl FnOnce(&mut LauncherConfig) -> R) -> R {
    let r = {
        let mut g = CONFIG.lock();
        f(&mut g)
    };
    save_config_soon();
    r
}

/// Mutate the global config and persist immediately.
pub fn update_now<R>(f: impl FnOnce(&mut LauncherConfig) -> R) -> R {
    let (r, snap) = {
        let mut g = CONFIG.lock();
        let r = f(&mut g);
        (r, g.clone())
    };
    let _ = save_config(&snap);
    r
}

pub fn save_config_soon() {
    if SAVE_PENDING.swap(true, Ordering::SeqCst) {
        return;
    }
    std::thread::spawn(|| {
        std::thread::sleep(std::time::Duration::from_millis(150));
        if SAVE_PENDING.load(Ordering::SeqCst) {
            let snap = snapshot();
            let _ = save_config(&snap);
        }
    });
}

pub fn flush_pending_config() {
    if SAVE_PENDING.load(Ordering::SeqCst) {
        let snap = snapshot();
        let _ = save_config(&snap);
    }
}

/// Mojang offline-mode UUID (`OfflinePlayer:<name>` MD5, version 3).
pub fn offline_uuid(username: &str) -> String {
    let mut h: [u8; 16] = Md5::digest(format!("OfflinePlayer:{}", username).as_bytes()).into();
    h[6] = (h[6] & 0x0f) | 0x30;
    h[8] = (h[8] & 0x3f) | 0x80;
    let x = hex::encode(h);
    format!("{}-{}-{}-{}-{}", &x[0..8], &x[8..12], &x[12..16], &x[16..20], &x[20..])
}

/// Tolerant field parsers so a single odd value (float playtime, null string...) never wipes the config.
mod lenient {
    use serde::{Deserialize, Deserializer};
    use serde_json::Value;

    pub fn string<'de, D: Deserializer<'de>>(d: D) -> Result<String, D::Error> {
        Ok(match Value::deserialize(d)? {
            Value::String(s) => s,
            Value::Null => String::new(),
            Value::Number(n) => n.to_string(),
            Value::Bool(b) => b.to_string(),
            _ => String::new(),
        })
    }
    fn to_int(v: &Value) -> Option<i64> {
        match v {
            Value::Number(n) => n.as_i64().or_else(|| n.as_f64().map(|f| f as i64)),
            Value::String(s) => s.trim().parse::<f64>().ok().map(|f| f as i64),
            Value::Bool(b) => Some(*b as i64),
            _ => None,
        }
    }
    pub fn int<'de, D: Deserializer<'de>>(d: D) -> Result<i64, D::Error> {
        Ok(to_int(&Value::deserialize(d)?).unwrap_or(0))
    }
    pub fn opt_int<'de, D: Deserializer<'de>>(d: D) -> Result<Option<i64>, D::Error> {
        Ok(to_int(&Value::deserialize(d)?))
    }
    pub fn boolean<'de, D: Deserializer<'de>>(d: D) -> Result<bool, D::Error> {
        Ok(match Value::deserialize(d)? {
            Value::Bool(b) => b,
            Value::Number(n) => n.as_f64().unwrap_or(0.0) != 0.0,
            Value::String(s) => matches!(s.as_str(), "true" | "1"),
            _ => false,
        })
    }
    pub fn string_vec<'de, D: Deserializer<'de>>(d: D) -> Result<Vec<String>, D::Error> {
        Ok(match Value::deserialize(d)? {
            Value::Array(a) => a.into_iter().filter_map(|v| v.as_str().map(|s| s.to_string())).collect(),
            _ => vec![],
        })
    }
}
