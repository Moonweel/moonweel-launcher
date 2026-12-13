//! Minecraft launcher engine — 1:1 port of `electron/mc/launcher.ts`.
//!
//! Covers:
//! * Mojang version manifest + Fabric / Quilt / NeoForge / Forge loader catalogs.
//! * Mod/options Ultra FPS optimizer (`apply_ultra_fps_mod_configs`, `apply_ultra_fps_options`),
//!   Dynamic FPS crash healer, legacy ThreadTweak migration, Windows High-Performance GPU pref,
//!   bundled Moonweel Live Bridge (`moonweel-bridge-3.0.7.jar`, strictly scoped to MC 1.21.11),
//!   and Cubes Without Borders fallback for older versions.
//! * Full launch pipeline: per-profile concurrency lock, cached cheat/OpSec scan, Microsoft/offline
//!   account resolution, cached Java detection & Temurin auto-install, atomic version/loader JSON
//!   resolution (including headless NeoForge/Forge installer), bounded-concurrency SHA-1 verified
//!   downloads with `.mw-*-ok` fast-path stamps, native DLL extraction, JVM/game arg expansion,
//!   parallel Moonweel session & 20s heartbeat, async stdout/stderr log ring buffer, Win32 process
//!   priority boosting, playtime persistence, and early-crash stamp invalidation.
use anyhow::{anyhow, bail, Result};
use chrono::{SecondsFormat, Utc};
use futures_util::stream::{self, StreamExt};
use mw_accounts::ms_auth::get_valid_microsoft_session;
use mw_core::api::{
    end_launcher_session, fetch_blacklist, get_blacklist_fast, heartbeat_launcher_session,
    start_launcher_session, BlacklistPayload,
};
use mw_core::paths::{
    data_root, instance_dir, resource, shared_assets_dir, shared_libraries_dir, shared_versions_dir,
};
use mw_core::store::{
    ensure_instance_structure, jvm_preset, offline_uuid, snapshot, update, update_now,
    LauncherConfig, Profile, JVM_ULTRA,
};
use mw_core::util::{hidden_tokio_command, http, sha1_hex, write_file_atomic, CREATE_NO_WINDOW};
use mw_core::{now_ms, APP_VERSION};
use mw_tweaks::game_tweaks::{
    deduplicate_fps_config, is_skyboxify_installed, sync_active_sky_pack_if_outdated,
};
use once_cell::sync::Lazy;
use parking_lot::Mutex;
use regex::Regex;
use serde::{Deserialize, Serialize};
use serde_json::{json, Map, Value};
use sha1::Digest as _;
use std::collections::{HashMap, HashSet};
use std::fs::{self, File};
use std::io::{BufReader, Read};
use std::path::{Path, PathBuf};
use std::process::Stdio;
use std::sync::atomic::{AtomicUsize, Ordering};
use std::sync::Arc;
use std::time::{Duration, Instant, UNIX_EPOCH};
use tokio::io::{AsyncBufReadExt, AsyncWriteExt, BufWriter};
use tokio::sync::Notify;

use crate::cheat_scanner::{scan_mods_folder_typed, ModScanResult};
use crate::java::{detect_exact_or_compatible_java_info, install_temurin_java_typed, JavaInfo};
use crate::modrinth::install_modrinth_project_typed;

const BRIDGE_JAR_NAME: &str = "moonweel-bridge-3.0.8.jar";
// The bridge jar is compiled against Minecraft 1.21.11 intermediary names (new render pipeline,
// input records, Matrix3x2f GUI stack). Loading it on any other version crashes vanilla screens.
const BRIDGE_MC_VERSION: &str = "1.21.11";

const MOJANG_MANIFEST: &str = "https://piston-meta.mojang.com/mc/game/version_manifest_v2.json";
const FABRIC_META: &str = "https://meta.fabricmc.net/v2";
const QUILT_META: &str = "https://meta.quiltmc.org/v3";
const NEOFORGE_VERSIONS_API: &str =
    "https://maven.neoforged.net/api/maven/versions/releases/net/neoforged/neoforge";
const FORGE_PROMOS_API: &str =
    "https://files.minecraftforge.net/net/minecraftforge/forge/promotions_slim.json";
const RESOURCES_BASE: &str = "https://resources.download.minecraft.net";
const MAX_LOG_LINES: usize = 800;

fn launcher_user_agent() -> String {
    format!("MoonweelLauncher/{} (moonweel.net)", APP_VERSION)
}

fn supports_live_bridge(mc_version: &str) -> bool {
    mc_version == BRIDGE_MC_VERSION
}

fn iso_now() -> String {
    Utc::now().to_rfc3339_opts(SecondsFormat::Millis, true)
}

fn encode_uri_component(s: &str) -> String {
    let mut out = String::with_capacity(s.len());
    for b in s.bytes() {
        let unreserved = b.is_ascii_alphanumeric()
            || matches!(b, b'-' | b'_' | b'.' | b'!' | b'~' | b'*' | b'\'' | b'(' | b')');
        if unreserved {
            out.push(b as char);
        } else {
            out.push_str(&format!("%{:02X}", b));
        }
    }
    out
}

fn head_chars(s: &str, max_chars: usize) -> String {
    s.chars().take(max_chars).collect()
}

fn tail_chars(s: &str, max_chars: usize) -> String {
    let count = s.chars().count();
    if count <= max_chars {
        s.to_string()
    } else {
        s.chars().skip(count - max_chars).collect()
    }
}

fn append_tail(buf: &mut String, chunk: &str, max_chars: usize) {
    buf.push_str(chunk);
    if buf.chars().count() > max_chars {
        *buf = tail_chars(buf, max_chars);
    }
}

fn file_mtime_ms(meta: &fs::Metadata) -> i64 {
    meta.modified()
        .ok()
        .and_then(|t| t.duration_since(UNIX_EPOCH).ok())
        .map(|d| d.as_millis() as i64)
        .unwrap_or(0)
}

fn js_parse_int_prefix(s: &str) -> Option<i64> {
    let t = s.trim_start();
    let (neg, rest) = match t.as_bytes().first() {
        Some(b'-') => (true, &t[1..]),
        Some(b'+') => (false, &t[1..]),
        _ => (false, t),
    };
    let digits: String = rest.chars().take_while(|c| c.is_ascii_digit()).collect();
    if digits.is_empty() {
        return None;
    }
    let v: i64 = digits.parse().ok()?;
    Some(if neg { -v } else { v })
}

fn read_json_safe(p: &Path) -> Option<Value> {
    let raw = fs::read_to_string(p).ok()?;
    serde_json::from_str(raw.trim_start_matches('\u{feff}')).ok()
}

fn write_json_safe(p: &Path, val: &Value) {
    if let Some(parent) = p.parent() {
        let _ = fs::create_dir_all(parent);
    }
    if let Ok(s) = serde_json::to_string(val) {
        let _ = fs::write(p, s);
    }
}

fn obj_mut<'a>(m: &'a mut Map<String, Value>, k: &str) -> &'a mut Map<String, Value> {
    if !matches!(m.get(k), Some(Value::Object(_))) {
        m.insert(k.to_string(), Value::Object(Map::new()));
    }
    m.get_mut(k).and_then(Value::as_object_mut).unwrap()
}

fn join_rel(base: &Path, rel: &str) -> PathBuf {
    let mut out = base.to_path_buf();
    for seg in rel.split(['/', '\\']) {
        if !seg.is_empty() && seg != "." {
            out.push(seg);
        }
    }
    out
}

fn json_truthy(v: &Value) -> bool {
    match v {
        Value::Null => false,
        Value::Bool(b) => *b,
        Value::Number(n) => n.as_f64().map(|f| f != 0.0 && !f.is_nan()).unwrap_or(false),
        Value::String(s) => !s.is_empty(),
        Value::Array(_) | Value::Object(_) => true,
    }
}

fn json_str(v: Option<&Value>) -> Option<String> {
    match v {
        Some(Value::String(s)) if !s.is_empty() => Some(s.clone()),
        Some(Value::Number(n)) => Some(n.to_string()),
        _ => None,
    }
}

/// Insertion-order-preserving map matching JavaScript `Map` semantics (updating an existing key
/// replaces the value in-place without changing iteration order).
struct OrderedMap<V> {
    order: Vec<String>,
    map: HashMap<String, V>,
}

impl<V> OrderedMap<V> {
    fn new() -> Self {
        Self { order: Vec::new(), map: HashMap::new() }
    }
    fn insert(&mut self, key: String, val: V) {
        if !self.map.contains_key(&key) {
            self.order.push(key.clone());
        }
        self.map.insert(key, val);
    }
    fn iter(&self) -> impl Iterator<Item = (&String, &V)> {
        self.order.iter().filter_map(move |k| self.map.get(k).map(|v| (k, v)))
    }
}

// ---------------------------------------------------------------------------------------------
// Regexes & cached system metadata
// ---------------------------------------------------------------------------------------------

static RE_THREADTWEAK: Lazy<Regex> = Lazy::new(|| Regex::new(r"(?i)^threadtweak.*\.jar$").unwrap());
static RE_FULLSCREEN_TRUE: Lazy<Regex> = Lazy::new(|| Regex::new(r"(?m)^fullscreen:\s*true\s*$").unwrap());
static RE_LOG_ERROR: Lazy<Regex> =
    Lazy::new(|| Regex::new(r"(?i)/ERROR\]|Exception|FATAL|\[STDERR\]").unwrap());
static RE_LOG_WARN: Lazy<Regex> = Lazy::new(|| Regex::new(r"(?i)/WARN\]").unwrap());
static RE_USERNAME: Lazy<Regex> = Lazy::new(|| Regex::new(r"^[A-Za-z0-9_]{3,16}$").unwrap());
static RE_TEMPLATE_VAR: Lazy<Regex> = Lazy::new(|| Regex::new(r"\$\{([^}]+)\}").unwrap());
static RE_SPLIT_JVM: Lazy<Regex> = Lazy::new(|| Regex::new(r#""([^"]*)"|'([^']*)'|(\S+)"#).unwrap());
static RE_ZGEN: Lazy<Regex> = Lazy::new(|| Regex::new(r"-XX:\+ZGenerational\b").unwrap());
static RE_SIMD_MEM: Lazy<Regex> = Lazy::new(|| Regex::new(r"-XX:[+-]UseSIMDForMemoryOps\b").unwrap());
static RE_MULTI_SPACE: Lazy<Regex> = Lazy::new(|| Regex::new(r"\s+").unwrap());
static RE_G1_REGION: Lazy<Regex> = Lazy::new(|| Regex::new(r"-XX:G1HeapRegionSize=\S+").unwrap());
static RE_PRETOUCH: Lazy<Regex> = Lazy::new(|| Regex::new(r"-XX:\+AlwaysPreTouch\b").unwrap());
static RE_SURVIVOR: Lazy<Regex> = Lazy::new(|| Regex::new(r"-XX:SurvivorRatio=\S+").unwrap());
static RE_ASSET_STAMP_SANITIZE: Lazy<Regex> = Lazy::new(|| Regex::new(r"[^a-zA-Z0-9._-]").unwrap());
static RE_BADOPT_LOG: Lazy<Regex> = Lazy::new(|| Regex::new(r"(?m)^log_config:\s*true$").unwrap());

static RE_MC_LEAVES_MODE: Lazy<Regex> = Lazy::new(|| Regex::new(r"(?m)^leavesCullingMode\s*=.*$").unwrap());
static RE_MC_LEAVES_AMT: Lazy<Regex> = Lazy::new(|| Regex::new(r"(?m)^leavesCullingAmount\s*=.*$").unwrap());
static RE_MC_END_GW: Lazy<Regex> = Lazy::new(|| Regex::new(r"(?m)^endGatewayCulling\s*=.*$").unwrap());
static RE_MC_MANGROVE: Lazy<Regex> = Lazy::new(|| Regex::new(r"(?m)^includeMangroveRoots\s*=.*$").unwrap());
static RE_MC_IF_REND: Lazy<Regex> =
    Lazy::new(|| Regex::new(r"(?m)^useCustomItemFrameRenderer\s*=.*$").unwrap());
static RE_MC_IF_MAP: Lazy<Regex> = Lazy::new(|| Regex::new(r"(?m)^itemFrameMapCulling\s*=.*$").unwrap());
static RE_MC_PAINTING: Lazy<Regex> = Lazy::new(|| Regex::new(r"(?m)^paintingCulling\s*=.*$").unwrap());
static RE_MC_BLOCKSTATE: Lazy<Regex> =
    Lazy::new(|| Regex::new(r"(?m)^useBlockStateCulling\s*=.*$").unwrap());

static WINDOWS_OS_VER: Lazy<String> = Lazy::new(|| {
    use winreg::enums::HKEY_LOCAL_MACHINE;
    use winreg::RegKey;
    if let Ok(k) = RegKey::predef(HKEY_LOCAL_MACHINE)
        .open_subkey(r"SOFTWARE\Microsoft\Windows NT\CurrentVersion")
    {
        let major: u32 = k.get_value("CurrentMajorVersionNumber").unwrap_or(10);
        let minor: u32 = k.get_value("CurrentMinorVersionNumber").unwrap_or(0);
        let build: String = k.get_value("CurrentBuildNumber").unwrap_or_else(|_| "19045".into());
        return format!("{}.{}.{}", major, minor, build.trim());
    }
    "10.0.19045".to_string()
});

// ---------------------------------------------------------------------------------------------
// Public types & state
// ---------------------------------------------------------------------------------------------

#[derive(Clone)]
pub struct LaunchCallbacks {
    pub on_progress: Arc<dyn Fn(Value) + Send + Sync>,
    pub on_log: Arc<dyn Fn(Value) + Send + Sync>,
    pub on_state_change: Arc<dyn Fn() + Send + Sync>,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct LogEntry {
    pub profile_id: String,
    pub line: String,
    pub level: String,
    pub ts: i64,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct RunningInstanceInfo {
    pub profile_id: String,
    pub username: String,
    pub started_at: i64,
    pub session_id: Option<String>,
    #[serde(skip_serializing_if = "Option::is_none")]
    pub pid: Option<u32>,
}

struct ActiveProcess {
    info: RunningInstanceInfo,
    kill_notify: Arc<Notify>,
    heartbeat_abort: Option<tokio::task::AbortHandle>,
}

static ACTIVE_PROCESSES: Lazy<Mutex<HashMap<String, ActiveProcess>>> =
    Lazy::new(|| Mutex::new(HashMap::new()));
static LAUNCHING_PROFILES: Lazy<Mutex<HashSet<String>>> = Lazy::new(|| Mutex::new(HashSet::new()));
static LOG_BUFFERS: Lazy<Mutex<HashMap<String, Vec<LogEntry>>>> =
    Lazy::new(|| Mutex::new(HashMap::new()));
static GPU_PREF_APPLIED: Lazy<Mutex<HashSet<String>>> = Lazy::new(|| Mutex::new(HashSet::new()));

#[derive(Clone)]
struct ManifestEntry {
    id: String,
    r#type: String,
    #[allow(dead_code)]
    release_time: String,
    #[allow(dead_code)]
    url: String,
}

static CACHED_MANIFEST: Lazy<Mutex<Option<(i64, Vec<ManifestEntry>)>>> =
    Lazy::new(|| Mutex::new(None));

#[derive(Debug, Clone, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
struct JavaCacheEntry {
    path: String,
    size: u64,
    mtime_ms: i64,
    info: JavaInfo,
}

static JAVA_DETECT_CACHE: Lazy<Mutex<HashMap<String, JavaCacheEntry>>> =
    Lazy::new(|| Mutex::new(HashMap::new()));

const SENTINEL_AUTH_NAME: &str = "__MW_AUTH_NAME__";
const SENTINEL_AUTH_UUID: &str = "__MW_AUTH_UUID__";
const SENTINEL_AUTH_TOKEN: &str = "__MW_AUTH_TOKEN__";
const SENTINEL_AUTH_TYPE: &str = "__MW_AUTH_TYPE__";

#[derive(Clone)]
struct ReadyLaunchPlan {
    fingerprint: String,
    mods_sig: String,
    mod_count: usize,
    mods_hash: String,
    java_path: String,
    java_size: u64,
    java_mtime_ms: i64,
    version_id: String,
    client_jar_path: PathBuf,
    client_jar_size: u64,
    natives_dir: PathBuf,
    asset_stamp_path: PathBuf,
    jvm_args: Vec<String>,
    main_class: String,
    game_args_template: Vec<String>,
    mem_mb: i64,
    built_at: i64,
}

static READY_LAUNCH_PLANS: Lazy<Mutex<HashMap<String, ReadyLaunchPlan>>> =
    Lazy::new(|| Mutex::new(HashMap::new()));

/// Invalidate cached instant-launch plan(s) whenever mods, settings, or profiles change.
pub fn invalidate_launch_plan(profile_id: Option<&str>) {
    let mut g = READY_LAUNCH_PLANS.lock();
    match profile_id {
        Some(id) => {
            g.remove(id);
        }
        None => {
            g.clear();
        }
    }
}

fn compute_profile_fingerprint(profile: &Profile, cfg: &LauncherConfig) -> String {
    let raw = format!(
        "{}|{}|{}|{}|{}|{}|{}|{}|{}|{}|{}|{}|{}",
        profile.mc_version,
        profile.loader,
        profile.loader_version,
        cfg.settings.memory_mb,
        cfg.settings.java_path,
        cfg.settings.jvm_args,
        cfg.settings.fps_preset,
        cfg.settings.fullscreen,
        cfg.settings.width,
        cfg.settings.height,
        cfg.settings.high_priority,
        cfg.settings.overlay_hotkey,
        APP_VERSION
    );
    sha1_hex(raw.as_bytes())
}

fn compute_mods_sig(instance_dir: &Path, blacklist: &BlacklistPayload) -> Option<String> {
    let mods_dir = instance_dir.join("mods");
    let mut entries: Vec<String> = Vec::new();
    if mods_dir.exists() {
        let rd = fs::read_dir(&mods_dir).ok()?;
        let mut jar_names: Vec<String> = rd
            .flatten()
            .filter_map(|e| e.file_name().into_string().ok())
            .filter(|f| f.to_lowercase().ends_with(".jar"))
            .collect();
        jar_names.sort();
        for f in jar_names {
            let st = fs::metadata(mods_dir.join(&f)).ok()?;
            entries.push(format!("{}:{}:{}", f, st.len(), file_mtime_ms(&st)));
        }
    }
    let bl_sig = format!(
        "{}:{}:{}",
        blacklist.mod_ids.len(),
        blacklist.filename_tokens.len(),
        blacklist.entrypoint_prefixes.len()
    );
    let sig_input = format!("{}\n{}", bl_sig, entries.join("\n"));
    Some(sha1_hex(sig_input.as_bytes()))
}

fn try_get_ready_plan(
    profile: &Profile,
    cfg: &LauncherConfig,
    instance_dir: &Path,
    blacklist: &BlacklistPayload,
) -> Option<ReadyLaunchPlan> {
    let plan = READY_LAUNCH_PLANS.lock().get(&profile.id).cloned()?;
    if now_ms() - plan.built_at > 30 * 60 * 1000 {
        return None;
    }
    if plan.fingerprint != compute_profile_fingerprint(profile, cfg) {
        return None;
    }
    if compute_mods_sig(instance_dir, blacklist).as_deref() != Some(plan.mods_sig.as_str()) {
        return None;
    }
    let jst = fs::metadata(&plan.java_path).ok()?;
    if !jst.is_file() || jst.len() != plan.java_size || file_mtime_ms(&jst) != plan.java_mtime_ms {
        return None;
    }
    let cst = fs::metadata(&plan.client_jar_path).ok()?;
    if !cst.is_file() || cst.len() != plan.client_jar_size {
        return None;
    }
    if !plan.natives_dir.is_dir() {
        return None;
    }
    Some(plan)
}

/// One-time idempotent ModernFix fast-boot pass (cuts ~3–5s off Fabric bootstrap with zero FPS penalty).
fn apply_fast_boot_modernfix(instance_dir: &Path) {
    let cfg_dir = instance_dir.join("config");
    let marker = cfg_dir.join(".mw-fast-boot-v401");
    if marker.exists() {
        return;
    }
    let _ = fs::create_dir_all(&cfg_dir);
    let mf_path = cfg_dir.join("modernfix-mixins.properties");
    let extras = [
        ("mixin.perf.dynamic_entity_renderers", "true"),
        ("mixin.perf.clear_fabric_mapping_tables", "true"),
        ("mixin.perf.deduplicate_climate_parameters", "true"),
    ];
    if mf_path.exists() {
        if let Ok(mut txt) = fs::read_to_string(&mf_path) {
            let mut changed = false;
            for (k, v) in extras {
                let active_line = format!("{}=", k);
                let has_override = txt
                    .lines()
                    .any(|l| l.trim_start().starts_with(&active_line));
                if !has_override {
                    if !txt.ends_with('\n') && !txt.is_empty() {
                        txt.push('\n');
                    }
                    txt.push_str(&format!("{}={}\n", k, v));
                    changed = true;
                }
            }
            if changed {
                let _ = fs::write(&mf_path, txt);
            }
        }
    }
    let _ = fs::write(&marker, format!("{}\n", iso_now()));
}

// ---------------------------------------------------------------------------------------------
// Bridge mod & legacy migrations
// ---------------------------------------------------------------------------------------------

fn remove_bridge_jars(instance_dir: &Path) {
    let mods_dir = instance_dir.join("mods");
    let Ok(rd) = fs::read_dir(&mods_dir) else { return };
    for entry in rd.flatten() {
        if let Ok(name) = entry.file_name().into_string() {
            if name.starts_with("moonweel-bridge-") && name.ends_with(".jar") {
                let _ = fs::remove_file(entry.path());
            }
        }
    }
}

/// One-time non-destructive disable of legacy threadtweak JAR (lowers worker thread priority to 1 on hybrid CPUs).
fn migrate_legacy_thread_tweak(instance_dir: &Path, log: &dyn Fn(&str)) {
    let cfg_dir = instance_dir.join("config");
    let marker = cfg_dir.join(".mw-threadtweak-migrated");
    if marker.exists() {
        return;
    }
    let mods_dir = instance_dir.join("mods");
    if !mods_dir.exists() {
        return;
    }
    let Ok(rd) = fs::read_dir(&mods_dir) else { return };
    let mut disabled_any = false;
    for entry in rd.flatten() {
        let Ok(name) = entry.file_name().into_string() else { continue };
        if RE_THREADTWEAK.is_match(&name) {
            let src = entry.path();
            let dst = mods_dir.join(format!("{}.disabled", name));
            if !dst.exists() && fs::rename(&src, &dst).is_ok() {
                disabled_any = true;
                log(&format!(
                    "[Moonweel] Hybrid işlemci FPS kararlılığı için {} devre dışı bırakıldı (Modlarım’dan geri açılabilir).",
                    name
                ));
            }
        }
    }
    let _ = fs::create_dir_all(&cfg_dir);
    let _ = fs::write(&marker, format!("{} disabled={}\n", iso_now(), disabled_any));
}

/// Auto-copy the bundled lightweight Moonweel Live Bridge Fabric mod so F8/F9 tweaks apply instantaneously in-game.
fn ensure_moonweel_bridge_mod(instance_dir: &Path, profile: &Profile, log: &dyn Fn(&str)) {
    if (profile.loader != "fabric" && profile.loader != "quilt")
        || !supports_live_bridge(&profile.mc_version)
    {
        remove_bridge_jars(instance_dir);
        return;
    }
    let Some(src) = resource(BRIDGE_JAR_NAME) else { return };
    let mods_dir = instance_dir.join("mods");
    if fs::create_dir_all(&mods_dir).is_err() {
        return;
    }
    if let Ok(rd) = fs::read_dir(&mods_dir) {
        for entry in rd.flatten() {
            if let Ok(name) = entry.file_name().into_string() {
                if name.starts_with("moonweel-bridge-")
                    && name.ends_with(".jar")
                    && name != BRIDGE_JAR_NAME
                {
                    let _ = fs::remove_file(entry.path());
                }
            }
        }
    }
    if mods_dir.join(format!("{}.disabled", BRIDGE_JAR_NAME)).exists() {
        return;
    }
    let dst = mods_dir.join(BRIDGE_JAR_NAME);
    let Ok(src_size) = fs::metadata(&src).map(|m| m.len()) else { return };
    let needs_copy = match fs::metadata(&dst) {
        Ok(m) => m.len() != src_size,
        Err(_) => true,
    };
    if needs_copy && fs::copy(&src, &dst).is_ok() {
        log(&format!("[Moonweel] Anlık F9 köprüsü ({}) profile eklendi.", BRIDGE_JAR_NAME));
    }
}

// ---------------------------------------------------------------------------------------------
// Version & loader catalogs
// ---------------------------------------------------------------------------------------------

pub async fn fetch_minecraft_versions(include_snapshots: bool) -> Result<Vec<Value>> {
    let stale = {
        let g = CACHED_MANIFEST.lock();
        match &*g {
            Some((ts, _)) => now_ms() - *ts > 10 * 60 * 1000,
            None => true,
        }
    };

    if stale {
        match fetch_json(MOJANG_MANIFEST, 12_000).await {
            Ok(data) => {
                if let Some(arr) = data.get("versions").and_then(|v| v.as_array()) {
                    let parsed: Vec<ManifestEntry> = arr
                        .iter()
                        .filter_map(|v| {
                            Some(ManifestEntry {
                                id: v.get("id")?.as_str()?.to_string(),
                                r#type: v
                                    .get("type")
                                    .and_then(|x| x.as_str())
                                    .unwrap_or("release")
                                    .to_string(),
                                release_time: v
                                    .get("releaseTime")
                                    .and_then(|x| x.as_str())
                                    .unwrap_or("")
                                    .to_string(),
                                url: v.get("url").and_then(|x| x.as_str()).unwrap_or("").to_string(),
                            })
                        })
                        .collect();
                    *CACHED_MANIFEST.lock() = Some((now_ms(), parsed));
                }
            }
            Err(_) => {
                if CACHED_MANIFEST.lock().is_none() {
                    let fallback = [
                        "1.21.11", "1.21.8", "1.21.5", "1.21.4", "1.21.1", "1.20.4", "1.20.1",
                        "1.19.4", "1.18.2", "1.16.5", "1.12.2", "1.8.9",
                    ];
                    return Ok(fallback
                        .iter()
                        .map(|id| json!({ "id": id, "type": "release" }))
                        .collect());
                }
            }
        }
    }

    let g = CACHED_MANIFEST.lock();
    let list = g
        .as_ref()
        .map(|(_, versions)| {
            versions
                .iter()
                .filter(|v| v.r#type == "release" || (include_snapshots && v.r#type == "snapshot"))
                .map(|v| json!({ "id": v.id, "type": v.r#type }))
                .collect()
        })
        .unwrap_or_default();
    Ok(list)
}

fn neo_forge_prefix_for_mc(mc_version: &str) -> String {
    let parts: Vec<&str> = mc_version.split('.').collect();
    if parts.first().copied() == Some("1") && parts.len() >= 2 {
        let minor = parts[1];
        let patch = parts.get(2).copied().filter(|s| !s.is_empty()).unwrap_or("0");
        return format!("{}.{}.", minor, patch);
    }
    format!("{}.", mc_version)
}

pub async fn fetch_loader_versions(loader: &str, mc_version: &str) -> Result<Vec<String>> {
    if loader == "vanilla" {
        return Ok(Vec::new());
    }
    let res: Result<Vec<String>> = async {
        match loader {
            "fabric" => {
                let url = format!("{}/versions/loader/{}", FABRIC_META, encode_uri_component(mc_version));
                let data = fetch_json(&url, 10_000).await?;
                let Some(arr) = data.as_array() else { return Ok(Vec::new()) };
                Ok(arr
                    .iter()
                    .take(20)
                    .filter_map(|x| json_str(x.get("loader").and_then(|l| l.get("version"))))
                    .collect())
            }
            "quilt" => {
                let url = format!("{}/versions/loader/{}", QUILT_META, encode_uri_component(mc_version));
                let data = fetch_json(&url, 10_000).await?;
                let Some(arr) = data.as_array() else { return Ok(Vec::new()) };
                Ok(arr
                    .iter()
                    .take(20)
                    .filter_map(|x| json_str(x.get("loader").and_then(|l| l.get("version"))))
                    .collect())
            }
            "neoforge" => {
                let data = fetch_json(NEOFORGE_VERSIONS_API, 12_000).await?;
                let prefix = neo_forge_prefix_for_mc(mc_version);
                let mut matched: Vec<String> = data
                    .get("versions")
                    .and_then(|v| v.as_array())
                    .map(|arr| {
                        arr.iter()
                            .filter_map(|v| v.as_str())
                            .filter(|s| s.starts_with(&prefix))
                            .map(|s| s.to_string())
                            .collect()
                    })
                    .unwrap_or_default();
                matched.reverse();
                matched.truncate(20);
                Ok(matched)
            }
            "forge" => {
                let data = fetch_json(FORGE_PROMOS_API, 10_000).await?;
                let mut out = Vec::new();
                if let Some(promos) = data.get("promos").and_then(|v| v.as_object()) {
                    if let Some(rec) = json_str(promos.get(&format!("{}-recommended", mc_version))) {
                        out.push(rec);
                    }
                    if let Some(lat) = json_str(promos.get(&format!("{}-latest", mc_version))) {
                        if !out.contains(&lat) {
                            out.push(lat);
                        }
                    }
                }
                Ok(out)
            }
            _ => Ok(Vec::new()),
        }
    }
    .await;
    Ok(res.unwrap_or_default())
}

fn supports_quick_play(mc_version: &str) -> bool {
    let parts: Vec<i64> = mc_version
        .split('.')
        .map(|x| js_parse_int_prefix(x).unwrap_or(0))
        .collect();
    let major = parts.first().copied().unwrap_or(0);
    let minor = parts.get(1).copied().unwrap_or(0);
    if major >= 2 {
        return true; // 26.x+
    }
    major == 1 && minor >= 20
}

/// Seed servers.dat once (only if missing) so Multiplayer menu lists Moonweel Network alongside any user servers.
fn ensure_default_servers_dat(instance_dir: &Path) {
    let target = instance_dir.join("servers.dat");
    if target.exists() {
        return;
    }
    let mut out = Vec::new();
    let write_str = |buf: &mut Vec<u8>, s: &str| {
        let b = s.as_bytes();
        buf.extend_from_slice(&(b.len() as u16).to_be_bytes());
        buf.extend_from_slice(b);
    };
    out.extend_from_slice(&[0x0a, 0x00, 0x00]); // root TAG_Compound ""
    out.push(0x09); // TAG_List
    write_str(&mut out, "servers");
    out.push(0x0a); // element type TAG_Compound
    out.extend_from_slice(&1i32.to_be_bytes());
    out.push(0x08);
    write_str(&mut out, "name");
    write_str(&mut out, "Moonweel Network");
    out.push(0x08);
    write_str(&mut out, "ip");
    write_str(&mut out, "moonweel.net");
    out.push(0x01);
    write_str(&mut out, "acceptTextures");
    out.push(1);
    out.push(0x00); // end entry compound
    out.push(0x00); // end root compound
    let _ = fs::write(target, out);
}

/// Ensure Cubes Without Borders is available & defaults to Borderless fullscreen so F8/F9 opens above fullscreen Minecraft.
async fn ensure_borderless_overlay_support(
    instance_dir: &Path,
    profile: &Profile,
    wants_fullscreen: bool,
    blacklist: &BlacklistPayload,
    log: &(dyn Fn(&str) + Sync),
) {
    if !matches!(profile.loader.as_str(), "fabric" | "quilt" | "neoforge" | "forge") {
        return;
    }
    let mods_dir = instance_dir.join("mods");
    let _ = fs::create_dir_all(&mods_dir);

    let has_any_cwb = fs::read_dir(&mods_dir)
        .ok()
        .map(|rd| {
            rd.flatten().any(|e| {
                let low = e.file_name().to_string_lossy().to_lowercase();
                (low.ends_with(".jar") || low.ends_with(".jar.disabled"))
                    && (low.starts_with("cwb-") || low.contains("cubes-without-borders"))
            })
        })
        .unwrap_or(false);

    if !has_any_cwb {
        let install_fut = install_modrinth_project_typed(
            "cubes-without-borders",
            "mod",
            instance_dir,
            &profile.mc_version,
            &profile.loader,
            false,
            blacklist,
        );
        if let Ok(Ok(res)) = tokio::time::timeout(Duration::from_millis(7500), install_fut).await {
            if !res.installed.is_empty() {
                log("[Moonweel] Çerçevesiz tam ekran (Cubes Without Borders) eklendi — F9 oyun üstünde açılır.");
            }
        }
    }

    let has_enabled_cwb = fs::read_dir(&mods_dir)
        .ok()
        .map(|rd| {
            rd.flatten().any(|e| {
                let low = e.file_name().to_string_lossy().to_lowercase();
                low.ends_with(".jar")
                    && (low.starts_with("cwb-") || low.contains("cubes-without-borders"))
            })
        })
        .unwrap_or(false);
    if !has_enabled_cwb {
        return;
    }

    let cfg_dir = instance_dir.join("config");
    let _ = fs::create_dir_all(&cfg_dir);
    let cwb_path = cfg_dir.join("cwb.json");
    let opt_path = instance_dir.join("options.txt");
    let opt_raw = fs::read_to_string(&opt_path).unwrap_or_default();
    let opt_fs = wants_fullscreen || RE_FULLSCREEN_TRUE.is_match(&opt_raw);

    if !cwb_path.exists() {
        let obj = json!({
            "fullscreenMode": if opt_fs { "BORDERLESS" } else { "OFF" },
            "preferredFullscreenMode": "BORDERLESS",
            "borderlessFullscreenType": "minecraft:windowed",
            "pauseOnLostFocusDuringMultiplayer": false
        });
        if let Ok(s) = serde_json::to_string_pretty(&obj) {
            let _ = fs::write(&cwb_path, format!("{}\n", s));
        }
    } else if let Some(Value::Object(mut cur)) = read_json_safe(&cwb_path) {
        let mode = cur
            .get("fullscreenMode")
            .and_then(|v| v.as_str())
            .unwrap_or("OFF")
            .to_uppercase();
        let pref = cur
            .get("preferredFullscreenMode")
            .and_then(|v| v.as_str())
            .unwrap_or("")
            .to_uppercase();
        let mut dirty = false;
        if pref != "BORDERLESS" {
            cur.insert("preferredFullscreenMode".into(), json!("BORDERLESS"));
            dirty = true;
        }
        if mode == "EXCLUSIVE" || (mode == "OFF" && opt_fs) {
            cur.insert("fullscreenMode".into(), json!("BORDERLESS"));
            if !cur
                .get("borderlessFullscreenType")
                .map(json_truthy)
                .unwrap_or(false)
            {
                cur.insert("borderlessFullscreenType".into(), json!("minecraft:windowed"));
            }
            dirty = true;
        }
        if dirty {
            if let Ok(s) = serde_json::to_string_pretty(&Value::Object(cur)) {
                let _ = fs::write(&cwb_path, format!("{}\n", s));
            }
        }
    }

    if !opt_raw.is_empty() && RE_FULLSCREEN_TRUE.is_match(&opt_raw) {
        let replaced = RE_FULLSCREEN_TRUE.replace(&opt_raw, "fullscreen:false");
        let _ = fs::write(&opt_path, replaced.as_ref());
    }
}

async fn run_headless_installer(
    java_info: &JavaInfo,
    installer_jar: &Path,
    data_root_dir: &Path,
    on_line: &(dyn Fn(&str) + Send + Sync),
) -> Result<()> {
    let lower = java_info.path.to_ascii_lowercase();
    let java_exe = if lower.ends_with("javaw.exe") {
        let cand = format!("{}java.exe", &java_info.path[..java_info.path.len() - 9]);
        if Path::new(&cand).exists() {
            cand
        } else {
            java_info.path.clone()
        }
    } else {
        java_info.path.clone()
    };

    let stub = data_root_dir.join("launcher_profiles.json");
    if !stub.exists() {
        let s = serde_json::to_string_pretty(&json!({ "profiles": {}, "selectedProfile": "" }))?;
        let _ = fs::write(&stub, s);
    }

    let mut cmd = hidden_tokio_command(&java_exe);
    cmd.arg("-jar")
        .arg(installer_jar)
        .arg("--installClient")
        .arg(data_root_dir)
        .current_dir(data_root_dir)
        .stdin(Stdio::null())
        .stdout(Stdio::piped())
        .stderr(Stdio::piped())
        .kill_on_drop(true);

    let mut child = cmd.spawn()?;
    let mut out_reader = child.stdout.take().map(tokio::io::BufReader::new);
    let mut err_reader = child.stderr.take().map(tokio::io::BufReader::new);
    let mut out_buf = Vec::new();
    let mut err_buf = Vec::new();
    let mut tail = String::new();

    let run_fut = async {
        loop {
            tokio::select! {
                res = async { out_reader.as_mut().unwrap().read_until(b'\n', &mut out_buf).await }, if out_reader.is_some() => {
                    match res {
                        Ok(0) | Err(_) => { out_reader = None; }
                        Ok(_) => {
                            let txt = String::from_utf8_lossy(&out_buf).into_owned();
                            out_buf.clear();
                            append_tail(&mut tail, &txt, 600);
                            if let Some(line) = txt.lines().map(str::trim).filter(|s| !s.is_empty()).last() {
                                on_line(line);
                            }
                        }
                    }
                }
                res = async { err_reader.as_mut().unwrap().read_until(b'\n', &mut err_buf).await }, if err_reader.is_some() => {
                    match res {
                        Ok(0) | Err(_) => { err_reader = None; }
                        Ok(_) => {
                            let txt = String::from_utf8_lossy(&err_buf).into_owned();
                            err_buf.clear();
                            append_tail(&mut tail, &txt, 600);
                            if let Some(line) = txt.lines().map(str::trim).filter(|s| !s.is_empty()).last() {
                                on_line(line);
                            }
                        }
                    }
                }
                else => break,
            }
        }
        let status = child.wait().await?;
        Ok::<std::process::ExitStatus, anyhow::Error>(status)
    };

    let status = match tokio::time::timeout(Duration::from_secs(300), run_fut).await {
        Ok(r) => r?,
        Err(_) => bail!("Mod yükleyici kurulumu zaman aşımına uğradı (5 dk)."),
    };

    if status.success() {
        Ok(())
    } else {
        let code = status.code().map(|c| c.to_string()).unwrap_or_else(|| "null".into());
        bail!("Yükleyici hata koduyla kapandı ({}). {}", code, tail_chars(&tail, 180))
    }
}

// ---------------------------------------------------------------------------------------------
// Active processes, logs & Ultra FPS configuration
// ---------------------------------------------------------------------------------------------

pub fn get_running_instances() -> Vec<Value> {
    ACTIVE_PROCESSES
        .lock()
        .values()
        .filter_map(|a| serde_json::to_value(&a.info).ok())
        .collect()
}

pub fn get_launching_profile_ids() -> Vec<String> {
    LAUNCHING_PROFILES.lock().iter().cloned().collect()
}

const VALID_DYNAMIC_FPS_STATES: &[&str] =
    &["focused", "hovered", "unfocused", "invisible", "unplugged", "abandoned"];

/// Unconditionally heal `config/dynamic_fps.json` before every launch.
/// Dynamic FPS 3.x uses PowerState.INVISIBLE (not MINIMIZED); any invalid enum key crashes Minecraft on startup.
fn heal_dynamic_fps_config(instance_dir: &Path) {
    let df_path = instance_dir.join("config").join("dynamic_fps.json");
    if !df_path.exists() {
        return;
    }
    let raw = match fs::read_to_string(&df_path) {
        Ok(s) => s,
        Err(_) => {
            let _ = fs::remove_file(&df_path);
            return;
        }
    };
    let trimmed = raw.trim_start_matches('\u{feff}');
    let parsed: Result<Value, _> =
        if trimmed.trim().is_empty() { Ok(json!({})) } else { serde_json::from_str(trimmed) };
    let Ok(Value::Object(mut df)) = parsed else {
        let _ = fs::remove_file(&df_path);
        return;
    };

    let mut dirty = false;
    if let Some(Value::Object(states)) = df.get_mut("states") {
        if let Some(min_val) = states.remove("minimized") {
            let has_inv = states.get("invisible").map(json_truthy).unwrap_or(false);
            if !has_inv && min_val.is_object() {
                states.insert("invisible".into(), min_val);
            }
            dirty = true;
        }
        let invalid_keys: Vec<String> = states
            .keys()
            .filter(|k| !VALID_DYNAMIC_FPS_STATES.contains(&k.to_lowercase().as_str()))
            .cloned()
            .collect();
        for k in invalid_keys {
            states.remove(&k);
            dirty = true;
        }
    }
    if dirty {
        if let Ok(s) = serde_json::to_string_pretty(&Value::Object(df)) {
            let _ = fs::write(&df_path, format!("{}\n", s));
        }
    }
}

/// Tune MoreCulling, EntityCulling, Sodium Extra, ImmediatelyFast, Sodium, Dynamic FPS & BadOptimizations
/// configs safely without hiding PvP player nametags.
pub fn apply_ultra_fps_mod_configs(instance_dir: &Path) {
    let cfg_dir = instance_dir.join("config");
    if !cfg_dir.exists() {
        return;
    }
    let backup_once = |file_path: &Path| {
        let bak = PathBuf::from(format!("{}.pre-fps-bak", file_path.display()));
        if file_path.exists() && !bak.exists() {
            let _ = fs::copy(file_path, bak);
        }
    };

    // 1. moreculling.toml
    let mc_path = cfg_dir.join("moreculling.toml");
    if mc_path.exists() {
        backup_once(&mc_path);
        if let Ok(raw) = fs::read_to_string(&mc_path) {
            let mut mc = raw.trim_start_matches('\u{feff}').to_string();
            mc = RE_MC_LEAVES_MODE.replace(&mc, r#"leavesCullingMode = "DEPTH""#).into_owned();
            mc = RE_MC_LEAVES_AMT.replace(&mc, "leavesCullingAmount = 1").into_owned();
            mc = RE_MC_END_GW.replace(&mc, "endGatewayCulling = true").into_owned();
            mc = RE_MC_MANGROVE.replace(&mc, "includeMangroveRoots = true").into_owned();
            mc = RE_MC_IF_REND.replace(&mc, "useCustomItemFrameRenderer = true").into_owned();
            mc = RE_MC_IF_MAP.replace(&mc, "itemFrameMapCulling = true").into_owned();
            mc = RE_MC_PAINTING.replace(&mc, "paintingCulling = true").into_owned();
            mc = RE_MC_BLOCKSTATE.replace(&mc, "useBlockStateCulling = true").into_owned();
            let _ = fs::write(&mc_path, mc);
        }
    }

    // 2. entityculling.json
    let ec_path = cfg_dir.join("entityculling.json");
    if ec_path.exists() {
        backup_once(&ec_path);
        if let Some(Value::Object(mut ec)) = read_json_safe(&ec_path) {
            ec.insert("tracingDistance".into(), json!(48));
            ec.insert("sleepDelay".into(), json!(5));
            ec.insert("tickCulling".into(), json!(true));
            ec.insert("skipBlockEntityCulling".into(), json!(false));
            if let Ok(s) = serde_json::to_string_pretty(&Value::Object(ec)) {
                let _ = fs::write(&ec_path, format!("{}\n", s));
            }
        }
    }

    // 3. sodium-extra-options.json
    let se_path = cfg_dir.join("sodium-extra-options.json");
    if se_path.exists() {
        if let Some(Value::Object(mut se)) = read_json_safe(&se_path) {
            obj_mut(&mut se, "detail_settings").insert("rain_snow".into(), json!(false));
            {
                let rs = obj_mut(&mut se, "render_settings");
                rs.insert("limit_beacon_beam_height".into(), json!(true));
                let fs_obj = obj_mut(rs, "fog_settings");
                let atm = obj_mut(fs_obj, "atmospheric");
                atm.insert("affect_sky_fog".into(), json!(false));
                atm.insert("start_percent".into(), json!(300));
                atm.insert("affect_cloud_fog".into(), json!(false));
                atm.insert("cloud_fog_percent".into(), json!(0));
            }
            {
                let ps = obj_mut(&mut se, "particle_settings");
                ps.insert("rain_splash".into(), json!(false));
                ps.insert("block_breaking".into(), json!(false));
                ps.insert("bubble".into(), json!(false));
                ps.insert("water_drip".into(), json!(false));
                ps.insert("smoke".into(), json!(false));
            }
            obj_mut(&mut se, "animation_settings").insert("sculk_sensor".into(), json!(false));
            {
                let es = obj_mut(&mut se, "extra_settings");
                es.insert("recipe_toast".into(), json!(false));
                es.insert("tutorial_toast".into(), json!(false));
            }
            if let Ok(s) = serde_json::to_string_pretty(&Value::Object(se)) {
                let _ = fs::write(&se_path, format!("{}\n", s));
            }
        }
    }

    // 4. immediatelyfast.json
    let if_path = cfg_dir.join("immediatelyfast.json");
    if if_path.exists() {
        backup_once(&if_path);
        if let Some(Value::Object(mut ifc)) = read_json_safe(&if_path) {
            ifc.insert("enhanced_batching".into(), json!(true));
            ifc.insert("font_atlas_resizing".into(), json!(true));
            let atlas_sz = ifc
                .get("font_atlas_size")
                .and_then(|v| v.as_f64())
                .unwrap_or(0.0);
            if atlas_sz < 2048.0 {
                ifc.insert("font_atlas_size".into(), json!(2048));
            }
            ifc.insert("skip_text_translucency_sorting".into(), json!(true));
            ifc.insert("fast_text_lookup".into(), json!(true));
            ifc.insert("avoid_redundant_framebuffer_switching".into(), json!(true));
            ifc.insert("experimental_sign_text_buffering".into(), json!(true));
            ifc.insert("hud_batching".into(), json!(true));
            ifc.insert("map_atlas_generation".into(), json!(true));
            if let Ok(s) = serde_json::to_string_pretty(&Value::Object(ifc)) {
                let _ = fs::write(&if_path, format!("{}\n", s));
            }
        }
    }

    // 5. sodium-options.json
    let so_path = cfg_dir.join("sodium-options.json");
    if so_path.exists() {
        backup_once(&so_path);
        if let Some(Value::Object(mut so)) = read_json_safe(&so_path) {
            let cpus = std::thread::available_parallelism().map(|n| n.get()).unwrap_or(4);
            let optimal_chunk_threads = (cpus / 2).clamp(2, 8);
            {
                let perf = obj_mut(&mut so, "performance");
                let cur_threads = perf
                    .get("chunk_builder_threads")
                    .and_then(|v| v.as_i64())
                    .unwrap_or(0);
                if cur_threads == 0 {
                    perf.insert("chunk_builder_threads".into(), json!(optimal_chunk_threads));
                }
                perf.insert("chunk_build_defer_mode".into(), json!("ALWAYS"));
                perf.insert("animate_only_visible_textures".into(), json!(true));
                perf.insert("use_entity_culling".into(), json!(true));
                perf.insert("use_fog_occlusion".into(), json!(true));
                perf.insert("use_block_face_culling".into(), json!(true));
                perf.insert("use_no_error_g_l_context".into(), json!(true));
            }
            {
                let adv = obj_mut(&mut so, "advanced");
                adv.insert("enable_memory_tracing".into(), json!(false));
                adv.insert("use_advanced_staging_buffers".into(), json!(true));
                adv.insert("cpu_render_ahead_limit".into(), json!(3));
            }
            {
                let qual = obj_mut(&mut so, "quality");
                qual.insert("leaves_quality".into(), json!("FAST"));
                qual.insert("weather_quality".into(), json!("FAST"));
                qual.insert("enable_vignette".into(), json!(false));
                qual.insert("chunk_fade_in_duration".into(), json!(0));
            }
            if let Ok(s) = serde_json::to_string_pretty(&Value::Object(so)) {
                let _ = fs::write(&so_path, format!("{}\n", s));
            }
        }
    }

    // 6. dynamic_fps.json
    let df_path = cfg_dir.join("dynamic_fps.json");
    if df_path.exists() {
        if let Ok(raw) = fs::read_to_string(&df_path) {
            let trimmed = raw.trim_start_matches('\u{feff}');
            let parsed: Result<Value, _> = if trimmed.trim().is_empty() {
                Ok(json!({}))
            } else {
                serde_json::from_str(trimmed)
            };
            if let Ok(Value::Object(mut df)) = parsed {
                let states = obj_mut(&mut df, "states");
                states.remove("minimized");
                obj_mut(states, "hovered").insert("frame_rate_target".into(), json!(0));
                obj_mut(states, "invisible").insert("frame_rate_target".into(), json!(15));
                if let Ok(s) = serde_json::to_string_pretty(&Value::Object(df)) {
                    let _ = fs::write(&df_path, format!("{}\n", s));
                }
            }
        }
    }

    // 7. badoptimizations.txt
    let bo_path = cfg_dir.join("badoptimizations.txt");
    if bo_path.exists() {
        if let Ok(raw) = fs::read_to_string(&bo_path) {
            let bo = raw.trim_start_matches('\u{feff}');
            if RE_BADOPT_LOG.is_match(bo) {
                let updated = RE_BADOPT_LOG.replace(bo, "log_config: false");
                let _ = fs::write(&bo_path, updated.as_ref());
            }
        }
    }
}

fn ensure_windows_high_perf_gpu(exe_path: &str) {
    if exe_path.is_empty() {
        return;
    }
    let key = exe_path.to_lowercase();
    {
        let mut applied = GPU_PREF_APPLIED.lock();
        if !applied.insert(key) {
            return;
        }
    }
    use winreg::enums::HKEY_CURRENT_USER;
    use winreg::RegKey;
    if let Ok((subkey, _)) = RegKey::predef(HKEY_CURRENT_USER)
        .create_subkey(r"Software\Microsoft\DirectX\UserGpuPreferences")
    {
        let _ = subkey.set_value(exe_path, &"GpuPreference=2;");
    }
}

/// Write competitive high-FPS defaults (including MC 1.21.11 rendering keys) while keeping packs,
/// keybinds, FOV, volume and sensitivity untouched.
pub fn apply_ultra_fps_options(instance_dir: &Path) -> Value {
    let _ = fs::create_dir_all(instance_dir);
    let opt_path = instance_dir.join("options.txt");
    let orig_bak = instance_dir.join("options.txt.original.bak");
    let last_bak = instance_dir.join("options.txt.bak");
    let mut backup_created = false;
    let mut map: HashMap<String, String> = HashMap::new();
    let mut order: Vec<String> = Vec::new();

    if opt_path.exists() {
        if let Ok(raw_full) = fs::read_to_string(&opt_path) {
            let raw = raw_full.trim_start_matches('\u{feff}');
            if !orig_bak.exists() {
                let _ = fs::write(&orig_bak, raw);
            }
            let _ = fs::write(&last_bak, raw);
            backup_created = true;
            for raw_line in raw.split('\n') {
                let line = raw_line.strip_suffix('\r').unwrap_or(raw_line);
                if let Some(idx) = line.find(':') {
                    if idx > 0 {
                        let k = line[..idx].to_string();
                        let v = line[idx + 1..].to_string();
                        if !map.contains_key(&k) {
                            order.push(k.clone());
                        }
                        map.insert(k, v);
                    }
                }
            }
        }
    }

    let mut preset: Vec<(&str, &str)> = vec![
        ("graphicsPreset", "\"custom\""),
        ("improvedTransparency", "false"),
        ("cutoutLeaves", "false"),
        ("vignette", "false"),
        ("textureFiltering", "0"),
        ("maxAnisotropyBit", "0"),
        ("chunkSectionFadeInTime", "0.0"),
        ("weatherRadius", "3"),
        ("menuBackgroundBlurriness", "0"),
        ("renderDistance", "8"),
        ("simulationDistance", "5"),
        ("entityDistanceScaling", "0.5"),
        ("enableVsync", "false"),
        ("maxFps", "260"),
        ("particles", "2"),
        ("ao", "false"),
        ("renderClouds", "\"false\""),
        ("biomeBlendRadius", "0"),
        ("mipmapLevels", "0"),
        ("entityShadows", "false"),
        ("bobView", "false"),
        ("prioritizeChunkUpdates", "0"),
        ("inactivityFpsLimit", "\"minimized\""),
        ("syncChunkWrites", "false"),
    ];
    if map.contains_key("graphicsMode") {
        preset.push(("graphicsMode", "0"));
    }

    let mut updated_keys: usize = 0;
    for (k, v) in preset {
        if !map.contains_key(k) {
            order.push(k.to_string());
        }
        if map.get(k).map(|s| s.as_str()) != Some(v) {
            updated_keys += 1;
        }
        map.insert(k.to_string(), v.to_string());
    }

    let mut content = String::new();
    for k in &order {
        if let Some(v) = map.get(k) {
            content.push_str(k);
            content.push(':');
            content.push_str(v);
            content.push('\n');
        }
    }
    let _ = fs::write(&opt_path, content);
    apply_ultra_fps_mod_configs(instance_dir);
    json!({
        "ok": true,
        "updatedKeys": updated_keys,
        "backupCreated": backup_created
    })
}

pub fn get_profile_logs(profile_id: &str) -> Vec<Value> {
    LOG_BUFFERS
        .lock()
        .get(profile_id)
        .map(|list| list.iter().filter_map(|e| serde_json::to_value(e).ok()).collect())
        .unwrap_or_default()
}

fn push_log(cb: &LaunchCallbacks, profile_id: &str, line: &str, forced_level: Option<&str>) {
    let trimmed = line.trim_end_matches('\r');
    if trimmed.is_empty() {
        return;
    }
    let level = match forced_level {
        Some(l) => l,
        None => {
            if RE_LOG_ERROR.is_match(trimmed) {
                "error"
            } else if RE_LOG_WARN.is_match(trimmed) {
                "warn"
            } else {
                "info"
            }
        }
    };
    let entry = LogEntry {
        profile_id: profile_id.to_string(),
        line: trimmed.to_string(),
        level: level.to_string(),
        ts: now_ms(),
    };
    {
        let mut buffers = LOG_BUFFERS.lock();
        let buf = buffers.entry(profile_id.to_string()).or_default();
        buf.push(entry.clone());
        if buf.len() > MAX_LOG_LINES {
            let excess = buf.len() - MAX_LOG_LINES;
            buf.drain(0..excess);
        }
    }
    if let Ok(val) = serde_json::to_value(&entry) {
        (cb.on_log)(val);
    }
}

pub fn stop_instance(profile_id: &str) -> bool {
    let notify = {
        let g = ACTIVE_PROCESSES.lock();
        g.get(profile_id).map(|p| p.kill_notify.clone())
    };
    if let Some(n) = notify {
        n.notify_one();
        true
    } else {
        false
    }
}

pub async fn shutdown_all_sessions(hwid: &str) {
    let sids: Vec<String> = {
        let mut g = ACTIVE_PROCESSES.lock();
        let mut out = Vec::new();
        for proc in g.values_mut() {
            if let Some(h) = proc.heartbeat_abort.take() {
                h.abort();
            }
            if let Some(sid) = proc.info.session_id.clone() {
                out.push(sid);
            }
        }
        out
    };
    if sids.is_empty() {
        return;
    }
    let hwid_owned = hwid.to_string();
    let all = futures_util::future::join_all(sids.into_iter().map(move |sid| {
        let hw = hwid_owned.clone();
        async move {
            let _ = end_launcher_session(&sid, &hw).await;
        }
    }));
    let _ = tokio::time::timeout(Duration::from_millis(2000), all).await;
}

// ---------------------------------------------------------------------------------------------
// HTTP JSON & pooled download engine
// ---------------------------------------------------------------------------------------------

async fn fetch_json(url: &str, timeout_ms: u64) -> Result<Value> {
    let ua = launcher_user_agent();
    let mut last_err: Option<anyhow::Error> = None;
    for attempt in 1..=3u64 {
        let res = http()
            .get(url)
            .header("User-Agent", &ua)
            .timeout(Duration::from_millis(timeout_ms))
            .send()
            .await;
        match res {
            Ok(resp) => {
                if !resp.status().is_success() {
                    last_err = Some(anyhow!("HTTP {} ({})", resp.status().as_u16(), url));
                } else {
                    match resp.json::<Value>().await {
                        Ok(val) => return Ok(val),
                        Err(e) => last_err = Some(e.into()),
                    }
                }
            }
            Err(e) => last_err = Some(e.into()),
        }
        if attempt < 3 {
            tokio::time::sleep(Duration::from_millis(attempt * 600)).await;
        }
    }
    Err(last_err.unwrap_or_else(|| anyhow!("İstek başarısız ({})", url)))
}

#[derive(Debug, Clone)]
struct DownloadTask {
    url: String,
    dest: PathBuf,
    size: Option<u64>,
    sha1: Option<String>,
}

fn is_file_valid_fast(dest: &Path, expected_size: Option<u64>) -> bool {
    let Ok(meta) = fs::metadata(dest) else { return false };
    if !meta.is_file() {
        return false;
    }
    match expected_size {
        Some(sz) if sz > 0 => meta.len() == sz,
        _ => meta.len() > 0,
    }
}

async fn download_task(task: &DownloadTask) -> Result<()> {
    if is_file_valid_fast(&task.dest, task.size) {
        return Ok(());
    }
    if let Some(parent) = task.dest.parent() {
        tokio::fs::create_dir_all(parent).await?;
    }
    let rand_hex: u32 = rand::random::<u32>() & 0x00ff_ffff;
    let part = PathBuf::from(format!(
        "{}.{}.{:06x}.part",
        task.dest.display(),
        std::process::id(),
        rand_hex
    ));
    let file_name = task
        .dest
        .file_name()
        .and_then(|s| s.to_str())
        .unwrap_or("dosya")
        .to_string();
    let ua = launcher_user_agent();
    const IDLE: Duration = Duration::from_secs(30);

    let mut last_err: Option<anyhow::Error> = None;
    for attempt in 1..=3u64 {
        let attempt_res: Result<()> = async {
            let res = tokio::time::timeout(IDLE, http().get(&task.url).header("User-Agent", &ua).send())
                .await
                .map_err(|_| anyhow!("bağlantı 30 sn boyunca durdu (zaman aşımı)"))??;
            if !res.status().is_success() {
                bail!("HTTP {}", res.status().as_u16());
            }
            let file = tokio::fs::File::create(&part).await?;
            let mut writer = BufWriter::with_capacity(256 * 1024, file);
            let mut hasher = task.sha1.as_ref().map(|_| sha1::Sha1::new());
            let mut stream = res.bytes_stream();
            loop {
                let next = tokio::time::timeout(IDLE, stream.next())
                    .await
                    .map_err(|_| anyhow!("bağlantı 30 sn boyunca durdu (zaman aşımı)"))?;
                let Some(chunk) = next else { break };
                let chunk = chunk?;
                if let Some(h) = hasher.as_mut() {
                    h.update(&chunk);
                }
                writer.write_all(&chunk).await?;
            }
            writer.flush().await?;
            drop(writer);

            if let (Some(h), Some(expected)) = (hasher, task.sha1.as_ref()) {
                let actual = hex::encode(h.finalize());
                if !actual.eq_ignore_ascii_case(expected) {
                    bail!("SHA-1 uyuşmazlığı ({})", file_name);
                }
            }
            if tokio::fs::rename(&part, &task.dest).await.is_err() {
                tokio::fs::copy(&part, &task.dest).await?;
                let _ = tokio::fs::remove_file(&part).await;
            }
            Ok(())
        }
        .await;

        match attempt_res {
            Ok(()) => return Ok(()),
            Err(e) => {
                last_err = Some(e);
                let _ = tokio::fs::remove_file(&part).await;
                if attempt < 3 {
                    tokio::time::sleep(Duration::from_millis(attempt * 700)).await;
                }
            }
        }
    }
    let msg = last_err
        .map(|e| e.to_string())
        .unwrap_or_else(|| "bilinmeyen hata".into());
    bail!("{} indirilemedi: {}", file_name, msg)
}

async fn run_pool(
    tasks: Vec<DownloadTask>,
    concurrency: usize,
    on_step: &(dyn Fn(usize, usize) + Send + Sync),
) -> Result<()> {
    let pending: Vec<DownloadTask> = tasks
        .into_iter()
        .filter(|t| !is_file_valid_fast(&t.dest, t.size))
        .collect();
    let total = pending.len();
    if total == 0 {
        on_step(1, 1);
        return Ok(());
    }

    let done_counter = Arc::new(AtomicUsize::new(0));
    let last_emit = Arc::new(Mutex::new(Instant::now() - Duration::from_secs(1)));
    let limit = concurrency.max(1).min(total);

    let mut st = stream::iter(pending.into_iter().map(|task| async move {
        download_task(&task).await
    }))
    .buffer_unordered(limit);

    while let Some(res) = st.next().await {
        res?;
        let done = done_counter.fetch_add(1, Ordering::Relaxed) + 1;
        let should_emit = if done == total {
            true
        } else {
            let mut last = last_emit.lock();
            if last.elapsed() >= Duration::from_millis(120) {
                *last = Instant::now();
                true
            } else {
                false
            }
        };
        if should_emit {
            on_step(done, total);
        }
    }
    Ok(())
}

// ---------------------------------------------------------------------------------------------
// Mojang rules, Maven paths, natives extraction & argument expansion
// ---------------------------------------------------------------------------------------------

fn rules_allow(rules: Option<&Value>, features: &HashMap<String, bool>) -> bool {
    let Some(arr) = rules.and_then(|v| v.as_array()) else {
        return true;
    };
    if arr.is_empty() {
        return true;
    }
    let mut allowed = false;
    let host_arch = match std::env::consts::ARCH {
        "aarch64" => "arm64",
        "x86" => "x86",
        _ => "x64",
    };
    let os_ver = WINDOWS_OS_VER.as_str();

    for rule in arr {
        let mut matches = true;
        if let Some(os_obj) = rule.get("os").and_then(|v| v.as_object()) {
            if let Some(name) = os_obj.get("name").and_then(|v| v.as_str()) {
                if !name.is_empty() && name != "windows" {
                    matches = false;
                }
            }
            if let Some(arch) = os_obj.get("arch").and_then(|v| v.as_str()) {
                if !arch.is_empty() {
                    let req = arch.to_lowercase();
                    if req == "x86" && host_arch != "x86" {
                        matches = false;
                    }
                    if req == "arm64" && host_arch != "arm64" {
                        matches = false;
                    }
                    if (req == "x64" || req == "amd64") && host_arch != "x64" {
                        matches = false;
                    }
                }
            }
            if let Some(ver_pat) = os_obj.get("version").and_then(|v| v.as_str()) {
                if !ver_pat.is_empty() {
                    if let Ok(re) = Regex::new(ver_pat) {
                        if !re.is_match(os_ver) {
                            matches = false;
                        }
                    }
                }
            }
        }
        if let Some(feat_obj) = rule.get("features").and_then(|v| v.as_object()) {
            for (fk, fv) in feat_obj {
                let actual = features.get(fk).copied().unwrap_or(false);
                if actual != json_truthy(fv) {
                    matches = false;
                    break;
                }
            }
        }
        if matches {
            allowed = rule.get("action").and_then(|v| v.as_str()) == Some("allow");
        }
    }
    allowed
}

fn maven_to_relative_path(name: &str) -> (String, String, String) {
    let mut at_split = name.splitn(2, '@');
    let coords = at_split.next().unwrap_or("");
    let ext = at_split.next().filter(|s| !s.is_empty()).unwrap_or("jar");
    let parts: Vec<&str> = coords.split(':').collect();
    let group = parts.first().copied().unwrap_or("");
    let artifact = parts.get(1).copied().unwrap_or("");
    let version = parts.get(2).copied().unwrap_or("");
    let classifier = parts.get(3).copied().unwrap_or("");
    let group_path = group.replace('.', "/");
    let file_name = if classifier.is_empty() {
        format!("{}-{}.{}", artifact, version, ext)
    } else {
        format!("{}-{}-{}.{}", artifact, version, classifier, ext)
    };
    (
        format!("{}:{}:{}", group, artifact, classifier),
        format!("{}/{}/{}/{}", group_path, artifact, version, file_name),
        classifier.to_string(),
    )
}

fn is_wrong_windows_arch_classifier(classifier: &str) -> bool {
    let c = classifier.to_lowercase();
    if !c.starts_with("natives-") {
        return false;
    }
    if !c.contains("windows") {
        return true;
    }
    match std::env::consts::ARCH {
        "x86_64" => c.contains("arm64") || c.contains("x86"),
        "aarch64" => !c.contains("arm64"),
        _ => false,
    }
}

fn extract_natives_from_jar(jar_path: &Path, natives_dir: &Path, excludes: &[String]) {
    let Ok(f) = File::open(jar_path) else { return };
    let Ok(mut archive) = zip::ZipArchive::new(BufReader::new(f)) else { return };
    for i in 0..archive.len() {
        let Ok(mut entry) = archive.by_index(i) else { continue };
        if entry.is_dir() {
            continue;
        }
        let name = entry.name().replace('\\', "/");
        if name.starts_with("META-INF/") {
            continue;
        }
        if excludes.iter().any(|ex| name.starts_with(ex.as_str())) {
            continue;
        }
        let lower = name.to_lowercase();
        if !lower.ends_with(".dll") && !lower.ends_with(".so") && !lower.ends_with(".dylib") {
            continue;
        }
        let Some(base) = Path::new(&name).file_name() else { continue };
        let out_path = natives_dir.join(base);
        if !out_path.exists() {
            let mut buf = Vec::new();
            if entry.read_to_end(&mut buf).is_ok() {
                let _ = fs::write(&out_path, &buf);
            }
        }
    }
}

fn sub_vars(s: &str, vars: &HashMap<String, String>) -> String {
    RE_TEMPLATE_VAR
        .replace_all(s, |caps: &regex::Captures| {
            vars.get(&caps[1]).map(|v| v.as_str()).unwrap_or("")
        })
        .into_owned()
}

fn expand_args(
    raw_list: Option<&Value>,
    vars: &HashMap<String, String>,
    features: &HashMap<String, bool>,
) -> Vec<String> {
    let mut out = Vec::new();
    let Some(arr) = raw_list.and_then(|v| v.as_array()) else {
        return out;
    };
    for item in arr {
        if let Some(s) = item.as_str() {
            let v = sub_vars(s, vars);
            if !v.is_empty() || !s.contains("${") {
                out.push(v);
            }
        } else if let Some(obj) = item.as_object() {
            if !rules_allow(obj.get("rules"), features) {
                continue;
            }
            match obj.get("value") {
                Some(Value::String(raw)) => {
                    let v = sub_vars(raw, vars);
                    if !v.is_empty() || !raw.contains("${") {
                        out.push(v);
                    }
                }
                Some(Value::Array(vals)) => {
                    for val in vals {
                        if let Some(raw) = val.as_str() {
                            let v = sub_vars(raw, vars);
                            if !v.is_empty() || !raw.contains("${") {
                                out.push(v);
                            }
                        }
                    }
                }
                _ => {}
            }
        }
    }
    out
}

fn split_jvm_args(raw: &str) -> Vec<String> {
    let mut out = Vec::new();
    for caps in RE_SPLIT_JVM.captures_iter(raw) {
        let token = caps
            .get(1)
            .or_else(|| caps.get(2))
            .or_else(|| caps.get(3))
            .map(|m| m.as_str())
            .unwrap_or("");
        if !token.is_empty() {
            out.push(token.to_string());
        }
    }
    out
}

// ---------------------------------------------------------------------------------------------
// Mojang base version JSON & Loader overlays
// ---------------------------------------------------------------------------------------------

async fn resolve_base_version_json(mc_version: &str) -> Result<Value> {
    let versions_dir = shared_versions_dir();
    let base_dir = versions_dir.join(mc_version);
    let base_path = base_dir.join(format!("{}.json", mc_version));
    fs::create_dir_all(&base_dir)?;

    if base_path.exists() {
        if let Some(cached) = read_json_safe(&base_path) {
            if cached.get("id").map(json_truthy).unwrap_or(false) {
                return Ok(cached);
            }
        }
        let _ = fs::remove_file(&base_path);
    }

    let manifest = fetch_json(MOJANG_MANIFEST, 12_000).await?;
    let entry_url = manifest
        .get("versions")
        .and_then(|v| v.as_array())
        .and_then(|arr| {
            arr.iter()
                .find(|v| v.get("id").and_then(|x| x.as_str()) == Some(mc_version))
        })
        .and_then(|e| e.get("url"))
        .and_then(|u| u.as_str())
        .filter(|s| !s.is_empty())
        .ok_or_else(|| anyhow!("Minecraft {} sürümü Mojang listesinde bulunamadı.", mc_version))?
        .to_string();

    let base_json = fetch_json(&entry_url, 15_000).await?;
    let raw = serde_json::to_string(&base_json)?;
    write_file_atomic(&base_path, raw.as_bytes(), false)?;
    Ok(base_json)
}

async fn resolve_loader_overlay(
    profile: &mut Profile,
    java_info: &JavaInfo,
    emit: &(dyn Fn(&str, f64, &str) + Send + Sync),
    log: &(dyn Fn(&str) + Send + Sync),
) -> Result<(String, Option<Value>, String)> {
    let versions_dir = shared_versions_dir();
    if profile.loader == "vanilla" {
        return Ok((
            profile.mc_version.clone(),
            None,
            "https://libraries.minecraft.net".to_string(),
        ));
    }

    if profile.loader == "fabric" || profile.loader == "quilt" {
        let is_quilt = profile.loader == "quilt";
        let meta_base = if is_quilt { QUILT_META } else { FABRIC_META };
        let label = if is_quilt { "Quilt" } else { "Fabric" };
        let default_maven = if is_quilt {
            "https://maven.quiltmc.org/repository/release"
        } else {
            "https://maven.fabricmc.net"
        };

        let mut loader_ver = profile.loader_version.clone();
        if loader_ver.is_empty() {
            let url = format!(
                "{}/versions/loader/{}",
                meta_base,
                encode_uri_component(&profile.mc_version)
            );
            let data = fetch_json(&url, 12_000).await?;
            let loaders = data
                .as_array()
                .filter(|a| !a.is_empty())
                .ok_or_else(|| {
                    anyhow!(
                        "Minecraft {} için uyumlu {} sürümü bulunamadı.",
                        profile.mc_version,
                        label
                    )
                })?;
            let chosen = if is_quilt {
                loaders
                    .iter()
                    .find(|l| {
                        !l.get("loader")
                            .and_then(|x| x.get("version"))
                            .and_then(|v| v.as_str())
                            .unwrap_or("")
                            .contains("beta")
                    })
                    .unwrap_or(&loaders[0])
            } else {
                loaders
                    .iter()
                    .find(|l| {
                        l.get("loader")
                            .and_then(|x| x.get("stable"))
                            .and_then(|v| v.as_bool())
                            .unwrap_or(false)
                    })
                    .unwrap_or(&loaders[0])
            };
            loader_ver = json_str(chosen.get("loader").and_then(|x| x.get("version")))
                .ok_or_else(|| {
                    anyhow!(
                        "Minecraft {} için uyumlu {} sürümü bulunamadı.",
                        profile.mc_version,
                        label
                    )
                })?;
            profile.loader_version = loader_ver.clone();
            let pid = profile.id.clone();
            let lv = loader_ver.clone();
            update_now(|c| {
                if let Some(p) = c.profile_mut(&pid) {
                    p.loader_version = lv;
                }
            });
        }

        let version_id = format!("{}-loader-{}-{}", profile.loader, loader_ver, profile.mc_version);
        let dir = versions_dir.join(&version_id);
        let json_path = dir.join(format!("{}.json", version_id));
        fs::create_dir_all(&dir)?;

        let cached = if json_path.exists() { read_json_safe(&json_path) } else { None };
        let loader_json = match cached {
            Some(v) if v.get("id").map(json_truthy).unwrap_or(false) => v,
            _ => {
                if json_path.exists() {
                    let _ = fs::remove_file(&json_path);
                }
                let url = format!(
                    "{}/versions/loader/{}/{}/profile/json",
                    meta_base,
                    encode_uri_component(&profile.mc_version),
                    encode_uri_component(&loader_ver)
                );
                let fresh = fetch_json(&url, 15_000).await?;
                let raw = serde_json::to_string(&fresh)?;
                write_file_atomic(&json_path, raw.as_bytes(), false)?;
                fresh
            }
        };
        return Ok((version_id, Some(loader_json), default_maven.to_string()));
    }

    if profile.loader == "neoforge" || profile.loader == "forge" {
        let is_neo = profile.loader == "neoforge";
        let label = if is_neo { "NeoForge" } else { "Forge" };
        let mut loader_ver = profile.loader_version.clone();
        if loader_ver.is_empty() {
            let avail = fetch_loader_versions(&profile.loader, &profile.mc_version).await?;
            if avail.is_empty() {
                bail!("Minecraft {} için uyumlu {} sürümü bulunamadı.", profile.mc_version, label);
            }
            loader_ver = if is_neo {
                avail
                    .iter()
                    .find(|v| !v.contains("beta"))
                    .cloned()
                    .unwrap_or_else(|| avail[0].clone())
            } else {
                avail[0].clone()
            };
            profile.loader_version = loader_ver.clone();
            let pid = profile.id.clone();
            let lv = loader_ver.clone();
            update_now(|c| {
                if let Some(p) = c.profile_mut(&pid) {
                    p.loader_version = lv;
                }
            });
        }

        let version_id = if is_neo {
            format!("neoforge-{}", loader_ver)
        } else {
            format!("{}-forge-{}", profile.mc_version, loader_ver)
        };
        let json_path = versions_dir.join(&version_id).join(format!("{}.json", version_id));
        if json_path.exists() && read_json_safe(&json_path).is_none() {
            let _ = fs::remove_file(&json_path);
        }
        if !json_path.exists() {
            let root = data_root();
            let cache_dir = root.join("installers");
            fs::create_dir_all(&cache_dir)?;
            let installer_url = if is_neo {
                let enc = encode_uri_component(&loader_ver);
                format!(
                    "https://maven.neoforged.net/releases/net/neoforged/neoforge/{}/neoforge-{}-installer.jar",
                    enc, enc
                )
            } else {
                let enc = encode_uri_component(&format!("{}-{}", profile.mc_version, loader_ver));
                format!(
                    "https://maven.minecraftforge.net/net/minecraftforge/forge/{}/forge-{}-installer.jar",
                    enc, enc
                )
            };
            let installer_path = cache_dir.join(format!("{}-installer.jar", version_id));
            emit(&format!("{} kurulum paketi indiriliyor...", label), 41.0, &version_id);
            log(&format!(
                "[Moonweel] {} indiriliyor: {} (ilk seferde 1 kez kurulur)...",
                label, version_id
            ));
            download_task(&DownloadTask {
                url: installer_url,
                dest: installer_path.clone(),
                size: None,
                sha1: None,
            })
            .await?;
            emit(
                &format!("{} istemcisi kuruluyor...", label),
                44.0,
                "İlk kurulum 20-60 sn sürebilir",
            );
            run_headless_installer(java_info, &installer_path, &root, &|line| {
                emit(&format!("{} kuruluyor...", label), 44.0, &head_chars(line, 48));
            })
            .await?;
            if !json_path.exists() {
                bail!("{} kurulumu tamamlandı ancak {}.json bulunamadı.", label, version_id);
            }
            log(&format!("[Moonweel] {} {} başarıyla kuruldu.", label, loader_ver));
        }

        let loader_json = read_json_safe(&json_path)
            .ok_or_else(|| anyhow!("{}.json okunamadı.", version_id))?;
        let default_maven = if is_neo {
            "https://maven.neoforged.net/releases"
        } else {
            "https://maven.minecraftforge.net"
        };
        return Ok((version_id, Some(loader_json), default_maven.to_string()));
    }

    Ok((
        profile.mc_version.clone(),
        None,
        "https://libraries.minecraft.net".to_string(),
    ))
}

// ---------------------------------------------------------------------------------------------
// Fast caches (Java detection & clean mod scan) + Pre-warm
// ---------------------------------------------------------------------------------------------

fn java_cache_file() -> PathBuf {
    data_root().join(".mw-java-cache.json")
}

fn is_java_cache_entry_fresh(e: &JavaCacheEntry) -> bool {
    if e.path.is_empty() {
        return false;
    }
    let Ok(st) = fs::metadata(&e.path) else { return false };
    st.is_file() && st.len() == e.size && file_mtime_ms(&st) == e.mtime_ms
}

async fn detect_java_fast(req_major: u32, custom_path: Option<&str>) -> Option<JavaInfo> {
    let key = format!("{}:{}", req_major, custom_path.unwrap_or("").to_lowercase());
    if let Some(mem) = JAVA_DETECT_CACHE.lock().get(&key).cloned() {
        if is_java_cache_entry_fresh(&mem) {
            return Some(mem.info);
        }
    }

    let disk_val = read_json_safe(&java_cache_file());
    if let Some(entry_val) = disk_val.as_ref().and_then(|d| d.get(&key)) {
        if let Ok(entry) = serde_json::from_value::<JavaCacheEntry>(entry_val.clone()) {
            if is_java_cache_entry_fresh(&entry) {
                JAVA_DETECT_CACHE.lock().insert(key, entry.clone());
                return Some(entry.info);
            }
        }
    }

    let found = detect_exact_or_compatible_java_info(req_major, custom_path).await?;
    if let Ok(st) = fs::metadata(&found.path) {
        let entry = JavaCacheEntry {
            path: found.path.clone(),
            size: st.len(),
            mtime_ms: file_mtime_ms(&st),
            info: found.clone(),
        };
        JAVA_DETECT_CACHE.lock().insert(key.clone(), entry.clone());
        let mut next_disk = match disk_val {
            Some(Value::Object(m)) => m,
            _ => Map::new(),
        };
        if let Ok(v) = serde_json::to_value(&entry) {
            next_disk.insert(key, v);
            write_json_safe(&java_cache_file(), &Value::Object(next_disk));
        }
    }
    Some(found)
}

/// Reuse the last CLEAN mod scan whenever `mods/*.jar` names, sizes, mtimes and blacklist sizes are identical.
fn scan_mods_folder_fast(instance_dir: &Path, blacklist: &BlacklistPayload) -> ModScanResult {
    let mods_dir = instance_dir.join("mods");
    let cache_path = instance_dir.join("config").join(".mw-modscan-cache.json");

    let mut entries: Vec<String> = Vec::new();
    if mods_dir.exists() {
        let rd = match fs::read_dir(&mods_dir) {
            Ok(r) => r,
            Err(_) => return scan_mods_folder_typed(instance_dir, blacklist),
        };
        let mut jar_names: Vec<String> = rd
            .flatten()
            .filter_map(|e| e.file_name().into_string().ok())
            .filter(|f| f.to_lowercase().ends_with(".jar"))
            .collect();
        jar_names.sort();
        for f in jar_names {
            match fs::metadata(mods_dir.join(&f)) {
                Ok(st) => entries.push(format!("{}:{}:{}", f, st.len(), file_mtime_ms(&st))),
                Err(_) => return scan_mods_folder_typed(instance_dir, blacklist),
            }
        }
    }

    let bl_sig = format!(
        "{}:{}:{}",
        blacklist.mod_ids.len(),
        blacklist.filename_tokens.len(),
        blacklist.entrypoint_prefixes.len()
    );
    let sig_input = format!("{}\n{}", bl_sig, entries.join("\n"));
    let sig = sha1_hex(sig_input.as_bytes());

    if let Some(cached) = read_json_safe(&cache_path) {
        if cached.get("sig").and_then(|v| v.as_str()) == Some(sig.as_str()) {
            if let Some(res_val) = cached.get("result") {
                if let Ok(res) = serde_json::from_value::<ModScanResult>(res_val.clone()) {
                    if res.clean {
                        return res;
                    }
                }
            }
        }
    }

    let fresh = scan_mods_folder_typed(instance_dir, blacklist);
    if fresh.clean {
        if let Ok(res_val) = serde_json::to_value(&fresh) {
            write_json_safe(&cache_path, &json!({ "sig": sig, "result": res_val }));
        }
    }
    fresh
}

fn collect_merged_libraries(
    base_json: &Value,
    fabric_json: Option<&Value>,
    default_maven: &str,
    libs_dir: &Path,
) -> OrderedMap<LibEntry> {
    let mut lib_map: OrderedMap<LibEntry> = OrderedMap::new();
    let empty_features: HashMap<String, bool> = HashMap::new();
    let arch_bits = if std::env::consts::ARCH == "x86" { "32" } else { "64" };

    let mut add_libraries = |libs: Option<&Value>, default_repo: &str| {
        let Some(arr) = libs.and_then(|v| v.as_array()) else { return };
        for lib in arr {
            if !rules_allow(lib.get("rules"), &empty_features) {
                continue;
            }
            let name = lib.get("name").and_then(|v| v.as_str()).unwrap_or("");
            let (key, rel_path, classifier) = maven_to_relative_path(name);
            if is_wrong_windows_arch_classifier(&classifier) {
                continue;
            }
            let excludes: Vec<String> = lib
                .get("extract")
                .and_then(|e| e.get("exclude"))
                .and_then(|e| e.as_array())
                .map(|a| a.iter().filter_map(|x| x.as_str().map(|s| s.to_string())).collect())
                .unwrap_or_default();

            if let Some(art) = lib.get("downloads").and_then(|d| d.get("artifact")).and_then(|v| v.as_object()) {
                let art_rel = art
                    .get("path")
                    .and_then(|v| v.as_str())
                    .filter(|s| !s.is_empty())
                    .unwrap_or(&rel_path);
                let dest = join_rel(libs_dir, art_rel);
                let art_url = art.get("url").and_then(|v| v.as_str()).unwrap_or("");
                let is_win_native = classifier.to_lowercase().starts_with("natives-windows");
                if !art_url.is_empty() || dest.exists() {
                    lib_map.insert(
                        key.clone(),
                        LibEntry {
                            task: DownloadTask {
                                url: art_url.to_string(),
                                dest,
                                size: art.get("size").and_then(|v| v.as_u64()),
                                sha1: art.get("sha1").and_then(|v| v.as_str()).map(|s| s.to_string()),
                            },
                            extract_native: is_win_native,
                            excludes: excludes.clone(),
                        },
                    );
                }
            } else if !name.is_empty() && !lib.get("natives").map(json_truthy).unwrap_or(false) {
                let base_url = lib
                    .get("url")
                    .and_then(|v| v.as_str())
                    .filter(|s| !s.is_empty())
                    .unwrap_or(default_repo)
                    .trim_end_matches('/');
                let is_modern_native = classifier.to_lowercase().starts_with("natives-windows");
                lib_map.insert(
                    key.clone(),
                    LibEntry {
                        task: DownloadTask {
                            url: format!("{}/{}", base_url, rel_path),
                            dest: join_rel(libs_dir, &rel_path),
                            size: lib.get("size").and_then(|v| v.as_u64()),
                            sha1: lib.get("sha1").and_then(|v| v.as_str()).map(|s| s.to_string()),
                        },
                        extract_native: is_modern_native,
                        excludes: excludes.clone(),
                    },
                );
            }

            if let Some(raw_win_cls) = lib
                .get("natives")
                .and_then(|n| n.get("windows"))
                .and_then(|v| v.as_str())
                .filter(|s| !s.is_empty())
            {
                let win_cls = raw_win_cls.replace("${arch}", arch_bits);
                if let Some(cls) = lib
                    .get("downloads")
                    .and_then(|d| d.get("classifiers"))
                    .and_then(|c| c.get(&win_cls))
                {
                    if let Some(cls_url) = cls.get("url").and_then(|v| v.as_str()).filter(|s| !s.is_empty()) {
                        let cls_rel = cls
                            .get("path")
                            .and_then(|v| v.as_str())
                            .filter(|s| !s.is_empty())
                            .unwrap_or(&rel_path);
                        lib_map.insert(
                            format!("{}:legacy-native", key),
                            LibEntry {
                                task: DownloadTask {
                                    url: cls_url.to_string(),
                                    dest: join_rel(libs_dir, cls_rel),
                                    size: cls.get("size").and_then(|v| v.as_u64()),
                                    sha1: cls.get("sha1").and_then(|v| v.as_str()).map(|s| s.to_string()),
                                },
                                extract_native: true,
                                excludes,
                            },
                        );
                    }
                }
            }
        }
    };

    add_libraries(base_json.get("libraries"), "https://libraries.minecraft.net");
    if let Some(fj) = fabric_json {
        add_libraries(fj.get("libraries"), default_maven);
    }
    lib_map
}

fn build_templated_launch_args(
    cfg: &LauncherConfig,
    java_major: u32,
    base_json: &Value,
    fabric_json: Option<&Value>,
    lib_map: &OrderedMap<LibEntry>,
    client_jar_path: &Path,
    instance_dir: &Path,
    assets_dir: &Path,
    libs_dir: &Path,
    natives_dir: &Path,
    version_id: &str,
    asset_index_id: &str,
) -> Result<(Vec<String>, String, Vec<String>, i64)> {
    let mut cp_seen: HashSet<String> = HashSet::new();
    let mut cp_list: Vec<String> = Vec::new();
    for (k, v) in lib_map.iter() {
        if k.ends_with(":legacy-native") {
            continue;
        }
        let s = v.task.dest.to_string_lossy().to_string();
        if cp_seen.insert(s.clone()) {
            cp_list.push(s);
        }
    }
    let client_s = client_jar_path.to_string_lossy().to_string();
    if cp_seen.insert(client_s.clone()) {
        cp_list.push(client_s);
    }
    let classpath = cp_list.join(";");

    let mem_mb = (if cfg.settings.memory_mb > 0 { cfg.settings.memory_mb } else { 4096 })
        .clamp(1024, 32768);
    let mut features: HashMap<String, bool> = HashMap::new();
    features.insert("has_custom_resolution".into(), !cfg.settings.fullscreen);
    features.insert("is_demo_user".into(), false);
    features.insert("has_quick_plays_support".into(), false);
    features.insert("is_quick_play_singleplayer".into(), false);
    features.insert("is_quick_play_multiplayer".into(), false);
    features.insert("is_quick_play_realms".into(), false);

    let res_w = if cfg.settings.width > 0 { cfg.settings.width } else { 1280 };
    let res_h = if cfg.settings.height > 0 { cfg.settings.height } else { 720 };

    let mut vars: HashMap<String, String> = HashMap::new();
    vars.insert("auth_player_name".into(), SENTINEL_AUTH_NAME.into());
    vars.insert("version_name".into(), version_id.to_string());
    vars.insert("game_directory".into(), instance_dir.to_string_lossy().to_string());
    vars.insert("assets_root".into(), assets_dir.to_string_lossy().to_string());
    vars.insert("assets_index_name".into(), asset_index_id.to_string());
    vars.insert("auth_uuid".into(), SENTINEL_AUTH_UUID.into());
    vars.insert("auth_access_token".into(), SENTINEL_AUTH_TOKEN.into());
    vars.insert("clientid".into(), "moonweel".into());
    vars.insert("auth_xuid".into(), "0".into());
    vars.insert("user_type".into(), SENTINEL_AUTH_TYPE.into());
    vars.insert("user_properties".into(), "{}".into());
    vars.insert("version_type".into(), "Moonweel".into());
    vars.insert("natives_directory".into(), natives_dir.to_string_lossy().to_string());
    vars.insert("launcher_name".into(), "MoonweelLauncher".into());
    vars.insert("launcher_version".into(), APP_VERSION.to_string());
    vars.insert("classpath".into(), classpath.clone());
    vars.insert("classpath_separator".into(), ";".into());
    vars.insert("library_directory".into(), libs_dir.to_string_lossy().to_string());
    vars.insert("resolution_width".into(), res_w.to_string());
    vars.insert("resolution_height".into(), res_h.to_string());

    let mut raw_jvm = if !cfg.settings.fps_preset.is_empty() && cfg.settings.fps_preset != "custom" {
        jvm_preset(&cfg.settings.fps_preset)
            .map(|s| s.to_string())
            .unwrap_or_else(|| {
                if cfg.settings.jvm_args.is_empty() {
                    JVM_ULTRA.to_string()
                } else {
                    cfg.settings.jvm_args.clone()
                }
            })
    } else if !cfg.settings.jvm_args.is_empty() {
        cfg.settings.jvm_args.clone()
    } else {
        JVM_ULTRA.to_string()
    };

    if java_major < 17 {
        raw_jvm = "-XX:+UseG1GC -XX:+UnlockExperimentalVMOptions -XX:MaxGCPauseMillis=50".to_string();
    } else if java_major < 21 && raw_jvm.contains("ZGenerational") {
        raw_jvm = JVM_ULTRA.to_string();
    } else if java_major >= 24 && raw_jvm.contains("ZGenerational") {
        raw_jvm = RE_ZGEN.replace_all(&raw_jvm, "").trim().to_string();
    }
    if raw_jvm.contains("UseSIMDForMemoryOps") {
        let cleaned = RE_SIMD_MEM.replace_all(&raw_jvm, "");
        raw_jvm = RE_MULTI_SPACE.replace_all(&cleaned, " ").trim().to_string();
    }
    if mem_mb < 3072 {
        let s1 = RE_G1_REGION.replace_all(&raw_jvm, "");
        let s2 = RE_PRETOUCH.replace_all(&s1, "");
        let s3 = RE_SURVIVOR.replace_all(&s2, "");
        raw_jvm = s3.trim().to_string();
    }

    // 2 GB lazy initial heap (no AlwaysPreTouch => 0 ms OS commit, avoids G1 resize pauses during Fabric boot)
    let prealloc_xms = mem_mb.min(2048);
    let mut jvm_args: Vec<String> = vec![
        format!("-Xms{}M", prealloc_xms),
        format!("-Xmx{}M", mem_mb),
        "-Djava.net.preferIPv4Stack=true".into(),
        "-Dorg.lwjgl.util.NoChecks=true".into(),
        "-Duser.language=en".into(),
        "-Duser.country=US".into(),
        "-Dminecraft.launcher.brand=moonweel".into(),
        format!("-Dminecraft.launcher.version={}", APP_VERSION),
    ];
    jvm_args.extend(split_jvm_args(&raw_jvm));

    let base_jvm = expand_args(
        base_json.get("arguments").and_then(|a| a.get("jvm")),
        &vars,
        &features,
    );
    if !base_jvm.is_empty() {
        jvm_args.extend(base_jvm);
    } else {
        jvm_args.push(format!("-Djava.library.path={}", natives_dir.display()));
        jvm_args.push("-cp".into());
        jvm_args.push(classpath.clone());
    }
    if let Some(fj_jvm) = fabric_json
        .and_then(|f| f.get("arguments"))
        .and_then(|a| a.get("jvm"))
    {
        jvm_args.extend(expand_args(Some(fj_jvm), &vars, &features));
    }
    if !jvm_args.iter().any(|a| a == "-cp" || a == "-classpath") {
        jvm_args.push("-cp".into());
        jvm_args.push(classpath);
    }

    let main_class = fabric_json
        .and_then(|f| f.get("mainClass"))
        .and_then(|v| v.as_str())
        .filter(|s| !s.is_empty())
        .or_else(|| base_json.get("mainClass").and_then(|v| v.as_str()).filter(|s| !s.is_empty()))
        .ok_or_else(|| anyhow!("Minecraft mainClass bulunamadı."))?
        .to_string();

    let mut game_args: Vec<String> = Vec::new();
    if let Some(bg) = base_json.get("arguments").and_then(|a| a.get("game")) {
        game_args.extend(expand_args(Some(bg), &vars, &features));
    } else if let Some(legacy_args) = base_json.get("minecraftArguments").and_then(|v| v.as_str()) {
        let arr = Value::Array(
            legacy_args
                .split_whitespace()
                .map(|s| Value::String(s.to_string()))
                .collect(),
        );
        game_args.extend(expand_args(Some(&arr), &vars, &features));
    }
    if let Some(fg) = fabric_json
        .and_then(|f| f.get("arguments"))
        .and_then(|a| a.get("game"))
    {
        game_args.extend(expand_args(Some(fg), &vars, &features));
    }
    if cfg.settings.fullscreen {
        game_args.push("--fullscreen".into());
    }

    Ok((jvm_args, main_class, game_args, mem_mb))
}

fn materialize_game_args(
    template: &[String],
    auth_name: &str,
    auth_uuid: &str,
    auth_token: &str,
    auth_user_type: &str,
    mc_version: &str,
    quick_connect: bool,
) -> Vec<String> {
    let mut out: Vec<String> = template
        .iter()
        .map(|arg| {
            if arg == SENTINEL_AUTH_NAME {
                auth_name.to_string()
            } else if arg == SENTINEL_AUTH_UUID {
                auth_uuid.to_string()
            } else if arg == SENTINEL_AUTH_TOKEN {
                auth_token.to_string()
            } else if arg == SENTINEL_AUTH_TYPE {
                auth_user_type.to_string()
            } else if arg.contains("__MW_AUTH_") {
                arg.replace(SENTINEL_AUTH_NAME, auth_name)
                    .replace(SENTINEL_AUTH_UUID, auth_uuid)
                    .replace(SENTINEL_AUTH_TOKEN, auth_token)
                    .replace(SENTINEL_AUTH_TYPE, auth_user_type)
            } else {
                arg.clone()
            }
        })
        .collect();
    if quick_connect {
        if supports_quick_play(mc_version) {
            out.push("--quickPlayMultiplayer".into());
            out.push("moonweel.net:25565".into());
        } else {
            out.push("--server".into());
            out.push("moonweel.net".into());
            out.push("--port".into());
            out.push("25565".into());
        }
    }
    out
}

/// Silently pre-build an in-memory `ReadyLaunchPlan` for an already-installed profile so clicking
/// "Oyunu Başlat" spawns `javaw.exe` in ~10 ms without touching JSON/libs/assets again.
async fn prewarm_profile_launch_plan(profile: Profile, cfg: LauncherConfig) {
    let instance_dir = instance_dir(&profile.id);
    if !instance_dir.exists() {
        return;
    }
    let versions_dir = shared_versions_dir();
    let libs_dir = shared_libraries_dir();
    let assets_dir = shared_assets_dir();

    // Only prewarm locally cached versions — never trigger downloads silently during idle startup.
    let base_path = versions_dir.join(&profile.mc_version).join(format!("{}.json", profile.mc_version));
    let Some(base_json) = read_json_safe(&base_path) else { return };
    if !base_json.get("id").map(json_truthy).unwrap_or(false) {
        return;
    }
    let client_jar_path = versions_dir.join(&profile.mc_version).join(format!("{}.jar", profile.mc_version));
    let client_expected_size = base_json
        .get("downloads")
        .and_then(|d| d.get("client"))
        .and_then(|c| c.get("size"))
        .and_then(|v| v.as_u64());
    if !is_file_valid_fast(&client_jar_path, client_expected_size) {
        return;
    }
    let Ok(client_st) = fs::metadata(&client_jar_path) else { return };

    let (version_id, fabric_json, default_maven) = match profile.loader.as_str() {
        "vanilla" => (profile.mc_version.clone(), None, "https://libraries.minecraft.net".to_string()),
        "fabric" | "quilt" => {
            if profile.loader_version.is_empty() {
                return;
            }
            let vid = format!("{}-loader-{}-{}", profile.loader, profile.loader_version, profile.mc_version);
            let jp = versions_dir.join(&vid).join(format!("{}.json", vid));
            let Some(fj) = read_json_safe(&jp) else { return };
            let maven = if profile.loader == "quilt" {
                "https://maven.quiltmc.org/repository/release"
            } else {
                "https://maven.fabricmc.net"
            };
            (vid, Some(fj), maven.to_string())
        }
        "neoforge" | "forge" => {
            if profile.loader_version.is_empty() {
                return;
            }
            let vid = if profile.loader == "neoforge" {
                format!("neoforge-{}", profile.loader_version)
            } else {
                format!("{}-forge-{}", profile.mc_version, profile.loader_version)
            };
            let jp = versions_dir.join(&vid).join(format!("{}.json", vid));
            let Some(fj) = read_json_safe(&jp) else { return };
            let maven = if profile.loader == "neoforge" {
                "https://maven.neoforged.net/releases"
            } else {
                "https://maven.minecraftforge.net"
            };
            (vid, Some(fj), maven.to_string())
        }
        _ => return,
    };

    let req_java_major: u32 = base_json
        .get("javaVersion")
        .and_then(|j| j.get("majorVersion"))
        .and_then(|v| v.as_u64())
        .filter(|&n| n > 0)
        .map(|n| n as u32)
        .unwrap_or_else(|| {
            if profile.mc_version.starts_with("1.16")
                || profile.mc_version.starts_with("1.12")
                || profile.mc_version.starts_with("1.8")
            {
                8
            } else {
                21
            }
        });
    let use_custom_java = if req_java_major == 21 && !cfg.settings.java_path.is_empty() {
        Some(cfg.settings.java_path.as_str())
    } else {
        None
    };

    let (blacklist, java_opt) = tokio::join!(
        get_blacklist_fast(),
        detect_java_fast(req_java_major, use_custom_java)
    );
    let Some(java_info) = java_opt else { return };
    let Ok(java_st) = fs::metadata(&java_info.path) else { return };

    // Verify libraries, natives, and assets stamps are already valid on disk.
    let lib_map = collect_merged_libraries(&base_json, fabric_json.as_ref(), &default_maven, &libs_dir);
    let lib_tasks: Vec<DownloadTask> = lib_map
        .iter()
        .map(|(_, v)| v.task.clone())
        .filter(|t| !t.url.is_empty())
        .collect();
    let libs_stamp_path = versions_dir.join(&version_id).join(".mw-libs-ok.json");
    let libs_sig = sha1_hex(
        lib_tasks
            .iter()
            .map(|t| format!("{}:{}", t.dest.display(), t.size.unwrap_or(0)))
            .collect::<Vec<_>>()
            .join("\n")
            .as_bytes(),
    );
    let libs_ok = read_json_safe(&libs_stamp_path)
        .and_then(|st| {
            if st.get("sig").and_then(|v| v.as_str()) != Some(libs_sig.as_str()) {
                return Some(false);
            }
            let samples = st.get("samples")?.as_array()?;
            Some(samples.iter().all(|s| {
                let Some(dest) = s.get("dest").and_then(|v| v.as_str()) else { return false };
                is_file_valid_fast(Path::new(dest), s.get("size").and_then(|v| v.as_u64()))
            }))
        })
        .unwrap_or(false);
    if !libs_ok {
        return;
    }

    let natives_dir = versions_dir.join(&version_id).join("natives");
    let natives_stamp_path = natives_dir.join(".mw-natives-ok.json");
    if !natives_dir.is_dir() || !natives_stamp_path.exists() {
        return;
    }

    let asset_index_info = base_json.get("assetIndex");
    let asset_index_id = asset_index_info
        .and_then(|a| a.get("id"))
        .and_then(|v| v.as_str())
        .filter(|s| !s.is_empty())
        .or_else(|| base_json.get("assets").and_then(|v| v.as_str()).filter(|s| !s.is_empty()))
        .unwrap_or(&profile.mc_version)
        .to_string();
    let safe_asset_id = RE_ASSET_STAMP_SANITIZE.replace_all(&asset_index_id, "_");
    let asset_stamp_path = assets_dir.join(format!(".mw-assets-{}.ok.json", safe_asset_id));
    let asset_index_path = assets_dir.join("indexes").join(format!("{}.json", asset_index_id));
    let Ok(idx_st) = fs::metadata(&asset_index_path) else { return };
    let assets_ok = read_json_safe(&asset_stamp_path)
        .and_then(|st| {
            if st.get("indexSize").and_then(|v| v.as_u64()) != Some(idx_st.len()) {
                return Some(false);
            }
            if st.get("indexMtimeMs").and_then(|v| v.as_i64()) != Some(file_mtime_ms(&idx_st)) {
                return Some(false);
            }
            Some(true)
        })
        .unwrap_or(false);
    if !assets_ok {
        return;
    }

    // Do all idempotent pre-launch tweaks during idle warmup (never on Play click!)
    let inst_bg = instance_dir.clone();
    let prof_bg = profile.clone();
    let java_p_bg = java_info.path.clone();
    let bl_bg = blacklist.clone();
    let scan_res = tokio::task::spawn_blocking(move || {
        ensure_default_servers_dat(&inst_bg);
        deduplicate_fps_config(&inst_bg);
        ensure_windows_high_perf_gpu(&java_p_bg);
        migrate_legacy_thread_tweak(&inst_bg, &|_| {});
        heal_dynamic_fps_config(&inst_bg);
        apply_fast_boot_modernfix(&inst_bg);
        ensure_moonweel_bridge_mod(&inst_bg, &prof_bg, &|_| {});
        let scan = scan_mods_folder_fast(&inst_bg, &bl_bg);
        let sig = compute_mods_sig(&inst_bg, &bl_bg);
        (scan, sig)
    })
    .await;

    let Ok((scan, Some(mods_sig))) = scan_res else { return };
    if !scan.clean {
        return;
    }

    let Ok((jvm_args, main_class, game_args_template, mem_mb)) = build_templated_launch_args(
        &cfg,
        java_info.major,
        &base_json,
        fabric_json.as_ref(),
        &lib_map,
        &client_jar_path,
        &instance_dir,
        &assets_dir,
        &libs_dir,
        &natives_dir,
        &version_id,
        &asset_index_id,
    ) else {
        return;
    };

    let plan = ReadyLaunchPlan {
        fingerprint: compute_profile_fingerprint(&profile, &cfg),
        mods_sig,
        mod_count: scan.mod_count,
        mods_hash: scan.mods_hash,
        java_path: java_info.path,
        java_size: java_st.len(),
        java_mtime_ms: file_mtime_ms(&java_st),
        version_id,
        client_jar_path,
        client_jar_size: client_st.len(),
        natives_dir,
        asset_stamp_path,
        jvm_args,
        main_class,
        game_args_template,
        mem_mb,
        built_at: now_ms(),
    };
    READY_LAUNCH_PLANS.lock().insert(profile.id, plan);
}

/// Ensure Skyboxify (300 KB HD custom sky renderer) is installed on 1.21.11 Fabric/Quilt so every
/// player's F9 Gökyüzü gallery works out of the box. Respects `.jar.disabled` if user disabled it.
async fn ensure_skyboxify_mod(instance_dir: &Path, profile: &Profile, blacklist: &BlacklistPayload) {
    if !matches!(profile.loader.as_str(), "fabric" | "quilt") || !supports_live_bridge(&profile.mc_version) {
        return;
    }
    if is_skyboxify_installed(instance_dir) {
        return;
    }
    let mods_dir = instance_dir.join("mods");
    let has_disabled = fs::read_dir(&mods_dir)
        .ok()
        .map(|rd| {
            rd.flatten().any(|e| {
                let low = e.file_name().to_string_lossy().to_lowercase();
                low.contains("skyboxify") && low.ends_with(".disabled")
            })
        })
        .unwrap_or(false);
    if has_disabled {
        return;
    }
    let fut = install_modrinth_project_typed(
        "skyboxify",
        "mod",
        instance_dir,
        &profile.mc_version,
        &profile.loader,
        false,
        blacklist,
    );
    if let Ok(Ok(res)) = tokio::time::timeout(Duration::from_millis(5500), fut).await {
        if !res.installed.is_empty() {
            invalidate_launch_plan(Some(&profile.id));
        }
    }
}

/// Pre-warm blacklist, Java detection, active sky pack, and instant launch plan in the background
/// right after launcher startup so clicking Play spawns Minecraft in ~10 ms.
pub fn warm_launch_environment() {
    let cfg = snapshot();
    let active = cfg
        .profiles
        .iter()
        .find(|p| p.id == cfg.active_profile_id)
        .or_else(|| cfg.profiles.first())
        .cloned();
    let major: u32 = match active.as_ref() {
        Some(p)
            if p.mc_version.starts_with("1.16")
                || p.mc_version.starts_with("1.12")
                || p.mc_version.starts_with("1.8") =>
        {
            8
        }
        _ => 21,
    };
    let custom_java = if major == 21 && !cfg.settings.java_path.is_empty() {
        Some(cfg.settings.java_path.clone())
    } else {
        None
    };

    let active_dir = active.as_ref().map(|p| instance_dir(&p.id));
    if let Some(ref dir) = active_dir {
        heal_dynamic_fps_config(dir);
    }

    if let Ok(rt) = tokio::runtime::Handle::try_current() {
        rt.spawn(async {
            let _ = fetch_blacklist(true).await;
        });
        rt.spawn(async move {
            let _ = detect_java_fast(major, custom_java.as_deref()).await;
        });
        if let Some(dir) = active_dir {
            rt.spawn(async move {
                let _ = sync_active_sky_pack_if_outdated(&dir, APP_VERSION).await;
            });
        }
        if let Some(prof) = active {
            rt.spawn(async move {
                let dir = instance_dir(&prof.id);
                let bl = get_blacklist_fast().await;
                ensure_skyboxify_mod(&dir, &prof, &bl).await;
                prewarm_profile_launch_plan(prof, cfg).await;
            });
        }
    }
}

// ---------------------------------------------------------------------------------------------
// Win32 process priority helpers
// ---------------------------------------------------------------------------------------------

#[allow(dead_code)]
fn set_process_priority(pid: u32, priority_class: windows::Win32::System::Threading::PROCESS_CREATION_FLAGS) -> bool {
    use windows::Win32::Foundation::CloseHandle;
    use windows::Win32::System::Threading::{OpenProcess, SetPriorityClass, PROCESS_SET_INFORMATION};
    unsafe {
        let Ok(handle) = OpenProcess(PROCESS_SET_INFORMATION, false, pid) else {
            return false;
        };
        let ok = SetPriorityClass(handle, priority_class).is_ok();
        let _ = CloseHandle(handle);
        ok
    }
}

fn set_current_process_priority(
    priority_class: windows::Win32::System::Threading::PROCESS_CREATION_FLAGS,
) -> bool {
    use windows::Win32::System::Threading::{GetCurrentProcess, SetPriorityClass};
    unsafe { SetPriorityClass(GetCurrentProcess(), priority_class).is_ok() }
}

// ---------------------------------------------------------------------------------------------
// Main launch pipeline
// ---------------------------------------------------------------------------------------------

struct LaunchingGuard {
    profile_id: String,
    active: bool,
    on_state_change: Arc<dyn Fn() + Send + Sync>,
}

impl LaunchingGuard {
    fn disarm(&mut self) {
        self.active = false;
    }
}

impl Drop for LaunchingGuard {
    fn drop(&mut self) {
        if self.active {
            let removed = LAUNCHING_PROFILES.lock().remove(&self.profile_id);
            if removed {
                (self.on_state_change)();
            }
        }
    }
}

struct LibEntry {
    task: DownloadTask,
    extract_native: bool,
    excludes: Vec<String>,
}

enum EarlyLaunchStop {
    Blocked(Value),
    Err(anyhow::Error),
}

impl From<anyhow::Error> for EarlyLaunchStop {
    fn from(e: anyhow::Error) -> Self {
        Self::Err(e)
    }
}

impl From<std::io::Error> for EarlyLaunchStop {
    fn from(e: std::io::Error) -> Self {
        Self::Err(e.into())
    }
}

impl From<serde_json::Error> for EarlyLaunchStop {
    fn from(e: serde_json::Error) -> Self {
        Self::Err(e.into())
    }
}

pub async fn launch_profile(
    profile_id: &str,
    hwid: &str,
    cb: LaunchCallbacks,
    on_hide: Arc<dyn Fn() + Send + Sync>,
    on_show: Arc<dyn Fn() + Send + Sync>,
    quick_connect: bool,
) -> Value {
    let cfg = snapshot();
    let Some(mut profile) = cfg.profile(profile_id).cloned() else {
        return json!({ "ok": false, "error": "Profil bulunamadı." });
    };
    let username = cfg.active_username.trim().to_string();
    if !RE_USERNAME.is_match(&username) {
        return json!({
            "ok": false,
            "error": "Oyunu başlatmadan önce sağ panelden geçerli bir kullanıcı adı girin (3-16 karakter, harf/rakam/_)."
        });
    }
    if ACTIVE_PROCESSES.lock().contains_key(profile_id) {
        return json!({ "ok": false, "error": "Bu profil zaten çalışıyor." });
    }
    {
        let mut launching = LAUNCHING_PROFILES.lock();
        if launching.contains(profile_id) {
            return json!({ "ok": false, "error": "Bu profil zaten hazırlanıyor." });
        }
        launching.insert(profile_id.to_string());
    }

    let mut guard = LaunchingGuard {
        profile_id: profile_id.to_string(),
        active: true,
        on_state_change: cb.on_state_change.clone(),
    };

    LOG_BUFFERS.lock().insert(profile_id.to_string(), Vec::new());
    (cb.on_state_change)();

    let emit = |stage: &str, percent: f64, detail: &str, active: bool| {
        let pct = percent.round().clamp(0.0, 100.0) as i64;
        (cb.on_progress)(json!({
            "profileId": profile_id,
            "stage": stage,
            "percent": pct,
            "detail": detail,
            "active": active
        }));
    };

    let outcome: std::result::Result<Value, EarlyLaunchStop> = async {
        let launch_t0 = now_ms();
        let instance_dir = ensure_instance_structure(&profile.id);
        let libs_dir = shared_libraries_dir();
        let assets_dir = shared_assets_dir();
        let versions_dir = shared_versions_dir();

        // 0. Zero-wait blacklist & account auth (both instant when cached)
        let blacklist = get_blacklist_fast().await;
        let mut auth_name = username.clone();
        let mut auth_uuid = offline_uuid(&username);
        let mut auth_token = "0".to_string();
        let mut auth_user_type = "legacy".to_string();
        if cfg.active_account_type == "microsoft" && !cfg.active_microsoft_uuid.is_empty() {
            emit("Microsoft oturumu doğrulanıyor...", 8.0, &username, true);
            let ms = get_valid_microsoft_session().await?;
            auth_name = ms.username;
            auth_uuid = ms.uuid;
            auth_token = ms.access_token;
            auth_user_type = "msa".to_string();
            push_log(
                &cb,
                profile_id,
                &format!("[Moonweel] Microsoft (Premium) oturumu hazır: {}", auth_name),
                None,
            );
        }

        // FAST PATH: Pre-warmed ReadyLaunchPlan in memory (~2–15 ms total prep -> instant javaw.exe spawn!)
        let mut used_fast_path = false;
        let ready_plan: ReadyLaunchPlan = if let Some(cached_plan) =
            try_get_ready_plan(&profile, &cfg, &instance_dir, &blacklist)
        {
            used_fast_path = true;
            // Background sky refresh (never blocks spawn)
            let sky_dir = instance_dir.clone();
            tokio::spawn(async move {
                let _ = sync_active_sky_pack_if_outdated(&sky_dir, APP_VERSION).await;
            });
            cached_plan
        } else {
        // COLD PATH: Run mod scan, base version JSON, and Java detection in parallel
        emit("Başlatılıyor...", 12.0, "Hızlı güvenlik doğrulaması", true);
        let scan_dir = instance_dir.clone();
        let scan_bl = blacklist.clone();
        let scan_fut = async move {
            tokio::task::spawn_blocking(move || scan_mods_folder_fast(&scan_dir, &scan_bl))
                .await
                .map_err(|e| anyhow!(e.to_string()))
        };
        let base_fut = resolve_base_version_json(&profile.mc_version);
        let est_major: u32 = if profile.mc_version.starts_with("1.16")
            || profile.mc_version.starts_with("1.12")
            || profile.mc_version.starts_with("1.8")
        {
            8
        } else {
            21
        };
        let est_custom_java = if est_major == 21 && !cfg.settings.java_path.is_empty() {
            Some(cfg.settings.java_path.as_str())
        } else {
            None
        };
        let java_pre_fut = detect_java_fast(est_major, est_custom_java);

        let (scan_res, base_res, pre_java_opt) = tokio::join!(scan_fut, base_fut, java_pre_fut);
        let scan = scan_res?;
        if !scan.clean {
            push_log(
                &cb,
                profile_id,
                &format!("[Moonweel] {} adet yasaklı mod tespit edildi! Başlatma engellendi.", scan.hits.len()),
                Some("error"),
            );
            emit("Yasaklı mod engellendi", 0.0, "", false);
            return Err(EarlyLaunchStop::Blocked(json!({
                "ok": false,
                "blockedMods": scan.hits,
                "error": "Yasaklı modlar tespit edildi."
            })));
        }
        push_log(&cb, profile_id, &format!("[Moonweel] Tarama temiz ({} aktif mod).", scan.mod_count), None);

        let base_json = base_res?;
        let req_java_major: u32 = base_json
            .get("javaVersion")
            .and_then(|j| j.get("majorVersion"))
            .and_then(|v| v.as_u64())
            .filter(|&n| n > 0)
            .map(|n| n as u32)
            .unwrap_or(est_major);

        // 4. Ensure exact/compatible Java runtime (reuse parallel detection when major matches)
        let use_custom_java = if req_java_major == 21 && !cfg.settings.java_path.is_empty() {
            Some(cfg.settings.java_path.as_str())
        } else {
            None
        };
        let detected_java = if req_java_major == est_major && pre_java_opt.is_some() {
            pre_java_opt
        } else {
            detect_java_fast(req_java_major, use_custom_java).await
        };
        let java_info = match detected_java {
            Some(info) => info,
            None => {
                push_log(
                    &cb,
                    profile_id,
                    &format!(
                        "[Moonweel] Sistemde Java {} bulunamadı, Eclipse Temurin indiriliyor...",
                        req_java_major
                    ),
                    None,
                );
                let installed = install_temurin_java_typed(req_java_major, &|stage, pct| {
                    emit(stage, 14.0 + pct * 0.22, "İlk kurulumda yalnızca 1 kez indirilir", true);
                })
                .await?;
                if req_java_major == 21 && cfg.settings.java_path.is_empty() {
                    let jp = installed.path.clone();
                    update_now(|c| {
                        if c.settings.java_path.is_empty() {
                            c.settings.java_path = jp;
                        }
                    });
                }
                installed
            }
        };
        push_log(&cb, profile_id, &format!("[Moonweel] Java hazır: {}", java_info.version_text), None);

        // 5. Download client.jar (must exist before NeoForge/Forge headless installer processors)
        emit("Minecraft istemcisi hazırlanıyor...", 38.0, &format!("client {}", profile.mc_version), true);
        let client_info = base_json
            .get("downloads")
            .and_then(|d| d.get("client"))
            .ok_or_else(|| anyhow!("Minecraft client indirme bağlantısı alınamadı."))?;
        let client_url = client_info
            .get("url")
            .and_then(|v| v.as_str())
            .filter(|s| !s.is_empty())
            .ok_or_else(|| anyhow!("Minecraft client indirme bağlantısı alınamadı."))?
            .to_string();
        let client_jar_path = versions_dir
            .join(&profile.mc_version)
            .join(format!("{}.jar", profile.mc_version));
        download_task(&DownloadTask {
            url: client_url,
            dest: client_jar_path.clone(),
            size: client_info.get("size").and_then(|v| v.as_u64()),
            sha1: client_info.get("sha1").and_then(|v| v.as_str()).map(|s| s.to_string()),
        })
        .await?;

        // 6. Resolve / install chosen mod loader overlay (Fabric, Quilt, NeoForge, Forge, Vanilla)
        let (version_id, fabric_json, default_maven) = resolve_loader_overlay(
            &mut profile,
            &java_info,
            &|st, pct, det| emit(st, pct, det, true),
            &|l| push_log(&cb, profile_id, l, None),
        )
        .await?;

        // 7. Merge libraries (loader overrides identical group:artifact:classifier)
        let lib_map = collect_merged_libraries(&base_json, fabric_json.as_ref(), &default_maven, &libs_dir);

        let lib_tasks: Vec<DownloadTask> = lib_map
            .iter()
            .map(|(_, v)| v.task.clone())
            .filter(|t| !t.url.is_empty())
            .collect();
        let libs_stamp_path = versions_dir.join(&version_id).join(".mw-libs-ok.json");
        let libs_sig_input = lib_tasks
            .iter()
            .map(|t| format!("{}:{}", t.dest.display(), t.size.unwrap_or(0)))
            .collect::<Vec<_>>()
            .join("\n");
        let libs_sig = sha1_hex(libs_sig_input.as_bytes());
        let libs_stamp = read_json_safe(&libs_stamp_path);
        let libs_spot_ok = libs_stamp
            .as_ref()
            .and_then(|st| {
                if st.get("sig").and_then(|v| v.as_str()) != Some(libs_sig.as_str()) {
                    return Some(false);
                }
                let samples = st.get("samples")?.as_array()?;
                Some(samples.iter().all(|s| {
                    let Some(dest) = s.get("dest").and_then(|v| v.as_str()) else { return false };
                    let sz = s.get("size").and_then(|v| v.as_u64());
                    is_file_valid_fast(Path::new(dest), sz)
                }))
            })
            .unwrap_or(false);

        if !libs_spot_ok {
            emit(
                "Kütüphaneler indiriliyor...",
                46.0,
                &format!("{} dosya kontrol ediliyor", lib_tasks.len()),
                true,
            );
            run_pool(lib_tasks.clone(), 16, &|done, total| {
                emit(
                    "Kütüphaneler indiriliyor...",
                    46.0 + (done as f64 / total as f64) * 20.0,
                    &format!("{} / {}", done, total),
                    true,
                );
            })
            .await?;

            let step = (lib_tasks.len() / 8).max(1);
            let mut samples: Vec<Value> = Vec::new();
            let mut i = 0;
            while i < lib_tasks.len() {
                samples.push(json!({
                    "dest": lib_tasks[i].dest.to_string_lossy(),
                    "size": lib_tasks[i].size
                }));
                i += step;
            }
            if let Some(last) = lib_tasks.last() {
                samples.push(json!({
                    "dest": last.dest.to_string_lossy(),
                    "size": last.size
                }));
            }
            write_json_safe(
                &libs_stamp_path,
                &json!({ "sig": libs_sig, "count": lib_tasks.len(), "samples": samples }),
            );
        }

        // 8. Extract native DLLs (skip zip passes when exact native jars are already extracted)
        let natives_dir = versions_dir.join(&version_id).join("natives");
        fs::create_dir_all(&natives_dir)?;
        let native_extracts: Vec<(PathBuf, Vec<String>)> = lib_map
            .iter()
            .filter(|(_, item)| item.extract_native)
            .map(|(_, item)| (item.task.dest.clone(), item.excludes.clone()))
            .collect();
        let natives_stamp_path = natives_dir.join(".mw-natives-ok.json");
        let mut nat_parts: Vec<String> = native_extracts
            .iter()
            .map(|(dest, _)| {
                let base = dest.file_name().and_then(|s| s.to_str()).unwrap_or("");
                match fs::metadata(dest) {
                    Ok(st) => format!("{}:{}:{}", base, st.len(), file_mtime_ms(&st)),
                    Err(_) => base.to_string(),
                }
            })
            .collect();
        nat_parts.sort();
        let natives_sig = nat_parts.join("|");
        let natives_stamp = read_json_safe(&natives_stamp_path);
        let has_extracted_dll = native_extracts.is_empty()
            || fs::read_dir(&natives_dir)
                .ok()
                .map(|rd| {
                    rd.flatten()
                        .any(|e| e.file_name().to_string_lossy().to_lowercase().ends_with(".dll"))
                })
                .unwrap_or(false);

        if natives_stamp
            .as_ref()
            .and_then(|v| v.get("sig"))
            .and_then(|v| v.as_str())
            != Some(natives_sig.as_str())
            || !has_extracted_dll
        {
            let nd = natives_dir.clone();
            let list = native_extracts;
            tokio::task::spawn_blocking(move || {
                for (dest, excludes) in list {
                    extract_natives_from_jar(&dest, &nd, &excludes);
                }
            })
            .await
            .map_err(|e| anyhow!(e.to_string()))?;
            write_json_safe(&natives_stamp_path, &json!({ "sig": natives_sig }));
        }

        // 9. Download asset index & objects (fast stamp + 16-file integrity spot check)
        let asset_index_info = base_json.get("assetIndex");
        let asset_index_id = asset_index_info
            .and_then(|a| a.get("id"))
            .and_then(|v| v.as_str())
            .filter(|s| !s.is_empty())
            .or_else(|| base_json.get("assets").and_then(|v| v.as_str()).filter(|s| !s.is_empty()))
            .unwrap_or(&profile.mc_version)
            .to_string();
        let indexes_dir = assets_dir.join("indexes");
        let objects_dir = assets_dir.join("objects");
        fs::create_dir_all(&indexes_dir)?;
        fs::create_dir_all(&objects_dir)?;

        let asset_index_path = indexes_dir.join(format!("{}.json", asset_index_id));
        if let Some(idx_url) = asset_index_info
            .and_then(|a| a.get("url"))
            .and_then(|v| v.as_str())
            .filter(|s| !s.is_empty())
        {
            download_task(&DownloadTask {
                url: idx_url.to_string(),
                dest: asset_index_path.clone(),
                size: asset_index_info.and_then(|a| a.get("size")).and_then(|v| v.as_u64()),
                sha1: asset_index_info
                    .and_then(|a| a.get("sha1"))
                    .and_then(|v| v.as_str())
                    .map(|s| s.to_string()),
            })
            .await?;
        }

        let safe_asset_id = RE_ASSET_STAMP_SANITIZE.replace_all(&asset_index_id, "_");
        let asset_stamp_path = assets_dir.join(format!(".mw-assets-{}.ok.json", safe_asset_id));

        if asset_index_path.exists() {
            let idx_stat = fs::metadata(&asset_index_path)?;
            let idx_size = idx_stat.len();
            let idx_mtime = file_mtime_ms(&idx_stat);
            let asset_stamp = read_json_safe(&asset_stamp_path);
            let assets_spot_ok = asset_stamp
                .as_ref()
                .and_then(|st| {
                    if st.get("indexSize").and_then(|v| v.as_u64()) != Some(idx_size) {
                        return Some(false);
                    }
                    if st.get("indexMtimeMs").and_then(|v| v.as_i64()) != Some(idx_mtime) {
                        return Some(false);
                    }
                    let samples = st.get("samples")?.as_array()?;
                    if samples.is_empty() {
                        return Some(false);
                    }
                    Some(samples.iter().all(|s| {
                        let Some(rel) = s.get("rel").and_then(|v| v.as_str()) else { return false };
                        let sz = s.get("size").and_then(|v| v.as_u64());
                        is_file_valid_fast(&join_rel(&objects_dir, rel), sz)
                    }))
                })
                .unwrap_or(false);

            if !assets_spot_ok {
                emit("Oyun varlıkları kontrol ediliyor...", 68.0, "Ses ve dokular", true);
                let idx_data = read_json_safe(&asset_index_path)
                    .ok_or_else(|| anyhow!("Asset index okunamadı."))?;
                let mut seen_hashes = HashSet::new();
                let mut asset_tasks: Vec<DownloadTask> = Vec::new();
                if let Some(objects) = idx_data.get("objects").and_then(|v| v.as_object()) {
                    for obj in objects.values() {
                        let Some(hash) = obj.get("hash").and_then(|v| v.as_str()).filter(|s| s.len() >= 2) else {
                            continue;
                        };
                        if !seen_hashes.insert(hash.to_string()) {
                            continue;
                        }
                        let prefix = &hash[..2];
                        asset_tasks.push(DownloadTask {
                            url: format!("{}/{}/{}", RESOURCES_BASE, prefix, hash),
                            dest: objects_dir.join(prefix).join(hash),
                            size: obj.get("size").and_then(|v| v.as_u64()),
                            sha1: Some(hash.to_string()),
                        });
                    }
                }
                run_pool(asset_tasks.clone(), 24, &|done, total| {
                    emit(
                        "Oyun varlıkları indiriliyor...",
                        68.0 + (done as f64 / total as f64) * 24.0,
                        &format!("{} / {}", done, total),
                        true,
                    );
                })
                .await?;

                let step = (asset_tasks.len() / 16).max(1);
                let mut samples: Vec<Value> = Vec::new();
                let mut i = 0;
                while i < asset_tasks.len() {
                    let rel = asset_tasks[i]
                        .dest
                        .strip_prefix(&objects_dir)
                        .unwrap_or(&asset_tasks[i].dest)
                        .to_string_lossy()
                        .to_string();
                    samples.push(json!({
                        "rel": rel,
                        "size": asset_tasks[i].size.unwrap_or(0)
                    }));
                    i += step;
                }
                write_json_safe(
                    &asset_stamp_path,
                    &json!({
                        "indexSize": idx_size,
                        "indexMtimeMs": idx_mtime,
                        "total": asset_tasks.len(),
                        "samples": samples
                    }),
                );
            }
        }

        // 10. Ensure servers.dat, clean single FPS counter, threadtweak fix, Ultra FPS tuning, live bridge & borderless
        ensure_default_servers_dat(&instance_dir);
        deduplicate_fps_config(&instance_dir);
        let pending_ultra_marker = instance_dir.join("config").join(".mw-apply-ultra-fps-once");
        let is_fresh_options = !instance_dir.join("options.txt").exists();
        if pending_ultra_marker.exists() || is_fresh_options {
            let applied_res = apply_ultra_fps_options(&instance_dir);
            if pending_ultra_marker.exists() {
                let _ = fs::remove_file(&pending_ultra_marker);
            }
            let updated_keys = applied_res.get("updatedKeys").and_then(|v| v.as_i64()).unwrap_or(0);
            push_log(
                &cb,
                profile_id,
                &format!(
                    "[Moonweel] Ultra FPS ayarları uygulandı ({}{} ayar).",
                    if is_fresh_options { "ilk kurulum, V-Sync kapalı · " } else { "" },
                    updated_keys
                ),
                None,
            );
        }

        ensure_windows_high_perf_gpu(&java_info.path);
        migrate_legacy_thread_tweak(&instance_dir, &|l| push_log(&cb, profile_id, l, None));
        heal_dynamic_fps_config(&instance_dir);
        apply_fast_boot_modernfix(&instance_dir);

        if cfg.settings.fps_preset == "ultra" {
            let boost_marker = instance_dir.join("config").join(".mw-fps-boost-v309");
            if !boost_marker.exists() {
                apply_ultra_fps_mod_configs(&instance_dir);
                let cfg_dir = instance_dir.join("config");
                let _ = fs::create_dir_all(&cfg_dir);
                let mf_path = cfg_dir.join("modernfix-mixins.properties");
                if !mf_path.exists() {
                    let mf_content = [
                        "# Moonweel Ultra FPS ModernFix defaults",
                        "mixin.perf.dynamic_resources=true",
                        "mixin.perf.faster_item_rendering=true",
                        "mixin.perf.deduplicate_location=true",
                        "mixin.perf.compact_bit_storage=true",
                        "mixin.perf.clear_mixin_classinfo=true",
                    ]
                    .join("\n")
                        + "\n";
                    let _ = fs::write(&mf_path, mf_content);
                }

                // Safely unlock FPS-killing defaults on existing options.txt without touching keybinds, FOV, sensitivity, volume, language, or resource packs.
                let opt_p = instance_dir.join("options.txt");
                if opt_p.exists() {
                    if let Ok(raw_full) = fs::read_to_string(&opt_p) {
                        let raw_opt = raw_full.trim_start_matches('\u{feff}');
                        let bak_p = instance_dir.join("options.txt.pre-v308-fps.bak");
                        if !bak_p.exists() {
                            let _ = fs::write(&bak_p, raw_opt);
                        }
                        let mut map: HashMap<String, String> = HashMap::new();
                        let mut order: Vec<String> = Vec::new();
                        for raw_line in raw_opt.split('\n') {
                            let line = raw_line.strip_suffix('\r').unwrap_or(raw_line);
                            if let Some(idx) = line.find(':') {
                                if idx > 0 {
                                    let k = line[..idx].to_string();
                                    if !map.contains_key(&k) {
                                        order.push(k.clone());
                                    }
                                    map.insert(k, line[idx + 1..].to_string());
                                }
                            }
                        }
                        let has_graphics_mode = map.contains_key("graphicsMode");
                        let rd = map.get("renderDistance").and_then(|s| js_parse_int_prefix(s)).unwrap_or(0);
                        let sd = map.get("simulationDistance").and_then(|s| js_parse_int_prefix(s)).unwrap_or(0);
                        let ed = map
                            .get("entityDistanceScaling")
                            .and_then(|s| s.trim().parse::<f64>().ok())
                            .unwrap_or(0.0);
                        let mut set_opt = |k: &str, v: &str| {
                            if !map.contains_key(k) {
                                order.push(k.to_string());
                            }
                            map.insert(k.to_string(), v.to_string());
                        };
                        set_opt("enableVsync", "false");
                        set_opt("maxFps", "260");
                        set_opt("mipmapLevels", "0");
                        set_opt("entityShadows", "false");
                        set_opt("vignette", "false");
                        set_opt("renderClouds", "\"false\"");
                        set_opt("ao", "false");
                        set_opt("biomeBlendRadius", "0");
                        set_opt("improvedTransparency", "false");
                        set_opt("cutoutLeaves", "false");
                        set_opt("chunkSectionFadeInTime", "0.0");
                        set_opt("menuBackgroundBlurriness", "0");
                        set_opt("prioritizeChunkUpdates", "0");
                        set_opt("syncChunkWrites", "false");
                        if has_graphics_mode {
                            set_opt("graphicsMode", "0");
                        }
                        if rd > 10 {
                            set_opt("renderDistance", "8");
                        }
                        if sd > 8 {
                            set_opt("simulationDistance", "6");
                        }
                        if ed > 0.75 {
                            set_opt("entityDistanceScaling", "0.5");
                        }
                        let mut out_opt = String::new();
                        for k in &order {
                            if let Some(v) = map.get(k) {
                                out_opt.push_str(k);
                                out_opt.push(':');
                                out_opt.push_str(v);
                                out_opt.push('\n');
                            }
                        }
                        let _ = fs::write(&opt_p, out_opt);
                    }
                }
                let _ = fs::write(&boost_marker, format!("{}\n", iso_now()));
                push_log(
                    &cb,
                    profile_id,
                    "[Moonweel] Ultra FPS motoru v3.0.9 (ModernFix + ScalableLux + Sodium Extra + Mipmap 0) uygulandı.",
                    None,
                );
            }
        }

        // Non-blocking background install of core zero-conflict 1.21.11 FPS mods
        if profile.loader == "fabric" && profile.mc_version == "1.21.11" {
            let core_fps_marker = instance_dir.join("config").join(".mw-core-fps-mods-v309");
            if !core_fps_marker.exists() {
                let bg_dir = instance_dir.clone();
                let bg_mc = profile.mc_version.clone();
                let bg_loader = profile.loader.clone();
                let bg_bl = blacklist.clone();
                tokio::spawn(async move {
                    let mods_dir = bg_dir.join("mods");
                    let existing: Vec<String> = fs::read_dir(&mods_dir)
                        .ok()
                        .map(|rd| {
                            rd.flatten()
                                .map(|e| e.file_name().to_string_lossy().to_lowercase())
                                .collect()
                        })
                        .unwrap_or_default();
                    let wanted = [
                        ("scalablelux", "scalablelux"),
                        ("fast-ip-ping", "fast-ip-ping"),
                        ("modernfix-mvus", "modernfix"),
                        ("no-telemetry", "no-telemetry"),
                    ];
                    for (slug, needle) in wanted {
                        if existing.iter().any(|f| f.contains(needle)) {
                            continue;
                        }
                        let fut = install_modrinth_project_typed(
                            slug, "mod", &bg_dir, &bg_mc, &bg_loader, false, &bg_bl,
                        );
                        let _ = tokio::time::timeout(Duration::from_secs(9), fut).await;
                    }
                    let cfg_dir = bg_dir.join("config");
                    let _ = fs::create_dir_all(&cfg_dir);
                    let _ = fs::write(&core_fps_marker, format!("{}\n", iso_now()));
                });
            }
        }

        // Never block spawning javaw.exe on sky pack network/SHA checks — refresh in background for next reload
        {
            let sky_dir = instance_dir.clone();
            tokio::spawn(async move {
                let _ = sync_active_sky_pack_if_outdated(&sky_dir, APP_VERSION).await;
            });
        }

        ensure_moonweel_bridge_mod(&instance_dir, &profile, &|l| push_log(&cb, profile_id, l, None));
        ensure_skyboxify_mod(&instance_dir, &profile, &blacklist).await;
        let has_native_client = (profile.loader == "fabric" || profile.loader == "quilt")
            && supports_live_bridge(&profile.mc_version);
        if has_native_client {
            // One-time v3.0 migration: release legacy CWB forced borderless override so F11 uses TRUE Exclusive Fullscreen
            let f11_marker = instance_dir.join("config").join(".mw-true-f11-v3");
            if !f11_marker.exists() {
                let cwb_path = instance_dir.join("config").join("cwb.json");
                if let Some(Value::Object(mut cwb)) = read_json_safe(&cwb_path) {
                    let fm = cwb.get("fullscreenMode").and_then(|v| v.as_str()).unwrap_or("");
                    let pfm = cwb.get("preferredFullscreenMode").and_then(|v| v.as_str()).unwrap_or("");
                    if fm == "BORDERLESS" || pfm == "BORDERLESS" {
                        cwb.insert("fullscreenMode".into(), json!("OFF"));
                        cwb.insert("preferredFullscreenMode".into(), json!("OFF"));
                        if let Ok(s) = serde_json::to_string_pretty(&Value::Object(cwb)) {
                            let _ = fs::write(&cwb_path, format!("{}\n", s));
                        }
                        push_log(
                            &cb,
                            profile_id,
                            "[Moonweel] v3.0 Gerçek F11 Tam Ekran modu aktif edildi (yüksek FPS · Sağ Shift / F9 oyun içi native menü).",
                            None,
                        );
                    }
                }
                let _ = fs::create_dir_all(instance_dir.join("config"));
                let _ = fs::write(&f11_marker, format!("{}\n", iso_now()));
            }
        } else {
            let hotkey = if cfg.settings.overlay_hotkey.is_empty() {
                "F9"
            } else {
                cfg.settings.overlay_hotkey.as_str()
            };
            if hotkey != "off" {
                emit("Tam ekran F9 uyumu kontrol ediliyor...", 93.0, &profile.loader, true);
                ensure_borderless_overlay_support(
                    &instance_dir,
                    &profile,
                    cfg.settings.fullscreen,
                    &blacklist,
                    &|l| push_log(&cb, profile_id, l, None),
                )
                .await;
            }
        }

        // 11. Build templated JVM & Game command line and cache ReadyLaunchPlan for instant next launches
        let (jvm_args, main_class, game_args_template, mem_mb) = build_templated_launch_args(
            &cfg,
            java_info.major,
            &base_json,
            fabric_json.as_ref(),
            &lib_map,
            &client_jar_path,
            &instance_dir,
            &assets_dir,
            &libs_dir,
            &natives_dir,
            &version_id,
            &asset_index_id,
        )?;
        let java_st = fs::metadata(&java_info.path).ok();
        let client_st = fs::metadata(&client_jar_path).ok();
        let mods_sig = compute_mods_sig(&instance_dir, &blacklist).unwrap_or_default();
        let built_plan = ReadyLaunchPlan {
            fingerprint: compute_profile_fingerprint(&profile, &cfg),
            mods_sig,
            mod_count: scan.mod_count,
            mods_hash: scan.mods_hash,
            java_path: java_info.path,
            java_size: java_st.as_ref().map(|s| s.len()).unwrap_or(0),
            java_mtime_ms: java_st.as_ref().map(file_mtime_ms).unwrap_or(0),
            version_id,
            client_jar_path,
            client_jar_size: client_st.as_ref().map(|s| s.len()).unwrap_or(0),
            natives_dir,
            asset_stamp_path,
            jvm_args,
            main_class,
            game_args_template,
            mem_mb,
            built_at: now_ms(),
        };
        if !built_plan.mods_sig.is_empty() && built_plan.java_size > 0 && built_plan.client_jar_size > 0 {
            READY_LAUNCH_PLANS.lock().insert(profile.id.clone(), built_plan.clone());
        }
        built_plan
        }; // end fast/cold ReadyLaunchPlan resolution

        // Register verified launcher session in parallel — never block spawning javaw.exe on network RTT
        let sess_user = username.clone();
        let sess_hwid = hwid.to_string();
        let sess_mod_count = ready_plan.mod_count as i64;
        let sess_mods_hash = ready_plan.mods_hash.clone();
        let session_task = tokio::spawn(async move {
            start_launcher_session(&sess_user, &sess_hwid, sess_mod_count, &sess_mods_hash).await.ok()
        });

        let version_id = ready_plan.version_id;
        let asset_stamp_path = ready_plan.asset_stamp_path;
        let mem_mb = ready_plan.mem_mb;
        let game_args = materialize_game_args(
            &ready_plan.game_args_template,
            &auth_name,
            &auth_uuid,
            &auth_token,
            &auth_user_type,
            &profile.mc_version,
            quick_connect,
        );
        let mut full_args = ready_plan.jvm_args;
        full_args.push(ready_plan.main_class);
        full_args.extend(game_args);

        let prep_ms = now_ms() - launch_t0;
        let launch_detail = if quick_connect {
            "moonweel.net bağlanıyor".to_string()
        } else {
            format!("{} (ana menü)", profile.name)
        };
        emit("Minecraft başlatılıyor...", 98.0, &launch_detail, true);
        push_log(
            &cb,
            profile_id,
            &format!(
                "[Moonweel] {}başlatılıyor: {} ({}, {} MB RAM, hazırlık: {} ms)",
                if used_fast_path { "Anında " } else { "" },
                version_id,
                username,
                mem_mb,
                prep_ms
            ),
            None,
        );

        let mut cmd = hidden_tokio_command(&ready_plan.java_path);
        if cfg.settings.high_priority {
            use windows::Win32::System::Threading::HIGH_PRIORITY_CLASS;
            cmd.creation_flags(CREATE_NO_WINDOW | HIGH_PRIORITY_CLASS.0);
        }
        cmd.args(&full_args)
            .current_dir(&instance_dir)
            .stdin(Stdio::null())
            .stdout(Stdio::piped())
            .stderr(Stdio::piped());
        let mut child = cmd.spawn()?;
        let child_pid = child.id();

        if cfg.settings.high_priority {
            push_log(
                &cb,
                profile_id,
                "[Moonweel] Maksimum işlemci önceliği (HIGH · Turbo P-Core) doğrudan başlatmada aktif.",
                None,
            );
        }
        // Lower launcher process priority while Minecraft runs so launcher never competes for P-cores
        {
            use windows::Win32::System::Threading::BELOW_NORMAL_PRIORITY_CLASS;
            let _ = set_current_process_priority(BELOW_NORMAL_PRIORITY_CLASS);
        }

        let started_at = now_ms();
        let pid_str = profile_id.to_string();
        let pid_last = pid_str.clone();
        update(|c| {
            if let Some(p) = c.profile_mut(&pid_last) {
                p.last_played = Some(started_at);
            }
        });

        let kill_notify = Arc::new(Notify::new());
        ACTIVE_PROCESSES.lock().insert(
            pid_str.clone(),
            ActiveProcess {
                info: RunningInstanceInfo {
                    profile_id: pid_str.clone(),
                    username: username.clone(),
                    started_at,
                    session_id: None,
                    pid: child_pid,
                },
                kill_notify: kill_notify.clone(),
                heartbeat_abort: None,
            },
        );

        // Attach background session + 20s heartbeat handler
        {
            let cb_sess = cb.clone();
            let pid_sess = pid_str.clone();
            let hwid_sess = hwid.to_string();
            tokio::spawn(async move {
                let sess_res = session_task.await.ok().flatten();
                let ok = sess_res
                    .as_ref()
                    .and_then(|v| v.get("ok"))
                    .and_then(|v| v.as_bool())
                    .unwrap_or(false);
                let sid_opt = sess_res
                    .as_ref()
                    .and_then(|v| json_str(v.get("sessionId")));
                if ok {
                    if let Some(sid) = sid_opt {
                        let attached = {
                            let mut g = ACTIVE_PROCESSES.lock();
                            if let Some(live) = g.get_mut(&pid_sess) {
                                if live.info.started_at == started_at {
                                    live.info.session_id = Some(sid.clone());
                                    let hb_sid = sid.clone();
                                    let hb_hwid = hwid_sess.clone();
                                    let handle = tokio::spawn(async move {
                                        let mut iv = tokio::time::interval(Duration::from_secs(20));
                                        iv.tick().await; // skip immediate tick
                                        loop {
                                            iv.tick().await;
                                            let _ = heartbeat_launcher_session(&hb_sid, &hb_hwid).await;
                                        }
                                    });
                                    live.heartbeat_abort = Some(handle.abort_handle());
                                    true
                                } else {
                                    false
                                }
                            } else {
                                false
                            }
                        };
                        if attached {
                            push_log(
                                &cb_sess,
                                &pid_sess,
                                "[Moonweel] Resmi launcher oturumu doğrulandı (1× Amethyst Key hazır).",
                                None,
                            );
                            (cb_sess.on_state_change)();
                        } else {
                            let _ = end_launcher_session(&sid, &hwid_sess).await;
                        }
                        return;
                    }
                }
                let err_txt = sess_res
                    .as_ref()
                    .and_then(|v| v.get("error"))
                    .and_then(|v| v.as_str())
                    .filter(|s| !s.is_empty())
                    .unwrap_or("Bağlantı yanıt vermedi");
                push_log(
                    &cb_sess,
                    &pid_sess,
                    &format!("[Moonweel] Oturum uyarısı: {}", err_txt),
                    Some("warn"),
                );
            });
        }

        // Stream stdout & stderr asynchronously into ring buffer + callback
        let stdout_task = child.stdout.take().map(|out| {
            let cb_out = cb.clone();
            let pid_out = pid_str.clone();
            tokio::spawn(async move {
                let mut reader = tokio::io::BufReader::new(out);
                let mut buf = Vec::new();
                loop {
                    buf.clear();
                    match reader.read_until(b'\n', &mut buf).await {
                        Ok(0) | Err(_) => break,
                        Ok(_) => {
                            let s = String::from_utf8_lossy(&buf);
                            let line = s.trim_end_matches('\n').trim_end_matches('\r');
                            push_log(&cb_out, &pid_out, line, None);
                        }
                    }
                }
            })
        });

        let stderr_task = child.stderr.take().map(|err| {
            let cb_err = cb.clone();
            let pid_err = pid_str.clone();
            tokio::spawn(async move {
                let mut reader = tokio::io::BufReader::new(err);
                let mut buf = Vec::new();
                loop {
                    buf.clear();
                    match reader.read_until(b'\n', &mut buf).await {
                        Ok(0) | Err(_) => break,
                        Ok(_) => {
                            let s = String::from_utf8_lossy(&buf);
                            let line = s.trim_end_matches('\n').trim_end_matches('\r');
                            push_log(&cb_err, &pid_err, line, Some("error"));
                        }
                    }
                }
            })
        });

        // Monitor process exit & finalize
        {
            let cb_exit = cb.clone();
            let pid_exit = pid_str.clone();
            let hwid_exit = hwid.to_string();
            let ver_id_exit = version_id.clone();
            let asset_stamp_exit = asset_stamp_path.clone();
            let on_show_exit = on_show.clone();
            tokio::spawn(async move {
                let wait_res = tokio::select! {
                    r = child.wait() => r,
                    _ = kill_notify.notified() => {
                        let _ = child.start_kill();
                        match tokio::time::timeout(Duration::from_millis(3500), child.wait()).await {
                            Ok(r) => r,
                            Err(_) => {
                                let _ = child.kill().await;
                                child.wait().await
                            }
                        }
                    }
                };

                // Flush remaining piped log lines briefly without hanging on inherited handles
                if let Some(t) = stdout_task {
                    let _ = tokio::time::timeout(Duration::from_millis(500), t).await;
                }
                if let Some(t) = stderr_task {
                    let _ = tokio::time::timeout(Duration::from_millis(500), t).await;
                }

                let (entry_opt, now_empty) = {
                    let mut g = ACTIVE_PROCESSES.lock();
                    let removed = g.remove(&pid_exit);
                    (removed, g.is_empty())
                };
                let Some(entry) = entry_opt else { return };

                if now_empty {
                    use windows::Win32::System::Threading::NORMAL_PRIORITY_CLASS;
                    let _ = set_current_process_priority(NORMAL_PRIORITY_CLASS);
                }
                if let Some(h) = entry.heartbeat_abort {
                    h.abort();
                }

                let elapsed_sec = ((now_ms() - entry.info.started_at) as f64 / 1000.0)
                    .round()
                    .max(0.0) as i64;
                let pid_play = pid_exit.clone();
                update_now(|c| {
                    if let Some(p) = c.profile_mut(&pid_play) {
                        p.playtime_seconds += elapsed_sec;
                    }
                });

                if let Some(sid) = entry.info.session_id {
                    let hw = hwid_exit.clone();
                    tokio::spawn(async move {
                        let _ = end_launcher_session(&sid, &hw).await;
                    });
                }

                let crashed = match &wait_res {
                    Err(e) => {
                        push_log(
                            &cb_exit,
                            &pid_exit,
                            &format!("[Moonweel] Süreç hatası: {}", e),
                            Some("error"),
                        );
                        true
                    }
                    Ok(status) => {
                        let code = status.code().unwrap_or(0);
                        let mins = ((elapsed_sec as f64) / 60.0).round().max(1.0) as i64;
                        let lvl = if code != 0 { Some("warn") } else { Some("info") };
                        push_log(
                            &cb_exit,
                            &pid_exit,
                            &format!(
                                "[Moonweel] Oyun kapatıldı (çıkış kodu: {}, süre: {} dk).",
                                code, mins
                            ),
                            lvl,
                        );
                        code != 0
                    }
                };

                // If the game crashed quickly after launch, clear verification stamps so the next launch
                // automatically re-checks and repairs any missing/corrupt libraries or assets.
                if crashed && elapsed_sec <= 30 {
                    invalidate_launch_plan(Some(&pid_exit));
                    let stamp_dir = shared_versions_dir().join(&ver_id_exit);
                    if let Ok(rd) = fs::read_dir(&stamp_dir) {
                        for f in rd.flatten() {
                            if let Ok(name) = f.file_name().into_string() {
                                if name.starts_with(".mw-")
                                    && (name.ends_with("-ok") || name.ends_with("-ok.json"))
                                {
                                    let _ = fs::remove_file(f.path());
                                }
                            }
                        }
                    }
                    let _ = fs::remove_file(stamp_dir.join("natives").join(".mw-natives-ok.json"));
                    let _ = fs::remove_file(&asset_stamp_exit);
                    push_log(
                        &cb_exit,
                        &pid_exit,
                        "[Moonweel] Oyun erken kapandı — bir sonraki açılışta kütüphane ve dosyalar otomatik doğrulanıp onarılacak.",
                        Some("warn"),
                    );
                }

                (cb_exit.on_state_change)();
                if snapshot().settings.close_on_launch {
                    (on_show_exit)();
                }
            });
        }

        emit("Hazır", 100.0, "", false);
        LAUNCHING_PROFILES.lock().remove(profile_id);
        guard.disarm();
        (cb.on_state_change)();
        if snapshot().settings.close_on_launch {
            (on_hide)();
        }
        Ok(json!({ "ok": true, "sessionId": Value::Null }))
    }
    .await;

    match outcome {
        Ok(val) => val,
        Err(EarlyLaunchStop::Blocked(val)) => val,
        Err(EarlyLaunchStop::Err(err)) => {
            let msg = err.to_string();
            let msg = if msg.is_empty() {
                "Bilinmeyen başlatma hatası.".to_string()
            } else {
                msg
            };
            push_log(&cb, profile_id, &format!("[Moonweel] HATA: {}", msg), Some("error"));
            emit("Hata", 0.0, "", false);
            json!({ "ok": false, "error": msg })
        }
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn quick_play_and_neoforge_prefix() {
        assert!(supports_quick_play("1.21.11"));
        assert!(supports_quick_play("1.20.1"));
        assert!(supports_quick_play("26.1"));
        assert!(!supports_quick_play("1.19.4"));
        assert!(!supports_quick_play("1.8.9"));
        assert_eq!(neo_forge_prefix_for_mc("1.21.1"), "21.1.");
        assert_eq!(neo_forge_prefix_for_mc("1.21"), "21.0.");
        assert_eq!(neo_forge_prefix_for_mc("26.1"), "26.1.");
    }

    #[test]
    fn maven_and_jvm_split() {
        let (k, rel, cls) = maven_to_relative_path("org.lwjgl:lwjgl:3.3.3:natives-windows");
        assert_eq!(k, "org.lwjgl:lwjgl:natives-windows");
        assert_eq!(rel, "org/lwjgl/lwjgl/3.3.3/lwjgl-3.3.3-natives-windows.jar");
        assert_eq!(cls, "natives-windows");
        assert!(!is_wrong_windows_arch_classifier("natives-windows"));
        assert!(is_wrong_windows_arch_classifier("natives-linux"));
        assert_eq!(
            split_jvm_args(r#"-XX:+UseG1GC "-Dfoo=bar baz" '-Dqux=1'"#),
            vec!["-XX:+UseG1GC", "-Dfoo=bar baz", "-Dqux=1"]
        );
    }

    #[test]
    fn args_expansion_and_rules() {
        let mut vars = HashMap::new();
        vars.insert("auth_player_name".into(), "Steve".into());
        let mut feats = HashMap::new();
        feats.insert("has_custom_resolution".into(), true);
        let raw = json!([
            "--username",
            "${auth_player_name}",
            { "rules": [{ "action": "allow", "features": { "has_custom_resolution": true } }], "value": ["--width", "1280"] },
            { "rules": [{ "action": "allow", "os": { "name": "osx" } }], "value": "-XstartOnFirstThread" }
        ]);
        let expanded = expand_args(Some(&raw), &vars, &feats);
        assert_eq!(expanded, vec!["--username", "Steve", "--width", "1280"]);
    }

    #[test]
    fn ultra_fps_options_and_dynamic_fps_heal() {
        let dir = std::env::temp_dir().join(format!("mw-mc-launcher-test-{}", std::process::id()));
        let _ = fs::remove_dir_all(&dir);
        fs::create_dir_all(dir.join("config")).unwrap();
        fs::write(
            dir.join("options.txt"),
            "fov:0.5\nenableVsync:true\ngraphicsMode:2\nrenderDistance:16\n",
        )
        .unwrap();
        fs::write(
            dir.join("config").join("dynamic_fps.json"),
            r#"{"states":{"minimized":{"frame_rate_target":5},"bogus":{"frame_rate_target":1},"focused":{"frame_rate_target":0}}}"#,
        )
        .unwrap();

        heal_dynamic_fps_config(&dir);
        let healed = read_json_safe(&dir.join("config").join("dynamic_fps.json")).unwrap();
        assert!(healed["states"].get("minimized").is_none());
        assert!(healed["states"].get("bogus").is_none());
        assert_eq!(healed["states"]["invisible"]["frame_rate_target"], 5);

        let res = apply_ultra_fps_options(&dir);
        assert_eq!(res["ok"], true);
        assert_eq!(res["backupCreated"], true);
        assert!(res["updatedKeys"].as_u64().unwrap() >= 20);
        let opt = fs::read_to_string(dir.join("options.txt")).unwrap();
        assert!(opt.contains("fov:0.5\n"));
        assert!(opt.contains("enableVsync:false\n"));
        assert!(opt.contains("graphicsMode:0\n"));
        assert!(opt.contains("maxFps:260\n"));
        assert!(dir.join("options.txt.original.bak").exists());

        ensure_default_servers_dat(&dir);
        let nbt = fs::read(dir.join("servers.dat")).unwrap();
        assert!(nbt.windows(b"moonweel.net".len()).any(|w| w == b"moonweel.net"));

        let _ = fs::remove_dir_all(&dir);
    }
}
