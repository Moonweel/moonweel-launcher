//! Global runtime state, event emitters, Discord RPC sync, process priority,
//! pending skin auto-sync, and auto reward claim timers.
use mw_accounts::skins;
use mw_core::api::{self, LauncherChatMessage};
use mw_core::store::{self, sanitize_config_for_renderer};
use mw_core::{now_ms, now_secs, APP_VERSION};
use mw_mc::cheat_scanner::{parse_mod_jar_meta, ParsedModMeta};
use mw_mc::launcher::{get_launching_profile_ids, get_running_instances};
use mw_services::discord_rpc;
use once_cell::sync::{Lazy, OnceCell};
use parking_lot::Mutex;
use regex::Regex;
use serde_json::{json, Value};
use std::collections::{HashMap, HashSet, VecDeque};
use std::path::Path;
use std::sync::atomic::AtomicBool;
use std::time::Duration;
use tauri::{AppHandle, Emitter, Manager};

pub const SUPPORTED_VERSIONS: &[&str] = &[
    "1.21.11", "1.21.8", "1.21.5", "1.21.4", "1.21.1", "1.20.4", "1.20.1", "1.19.4", "1.18.2",
    "1.16.5", "1.12.2", "1.8.9",
];

pub static MC_VER_RE: Lazy<Regex> =
    Lazy::new(|| Regex::new(r"^[A-Za-z0-9._-]{2,24}$").unwrap());
pub static UUID_RE: Lazy<Regex> = Lazy::new(|| {
    Regex::new(r"(?i)^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$").unwrap()
});
pub static DISCORD_ID_RE: Lazy<Regex> = Lazy::new(|| Regex::new(r"^\d{17,22}$").unwrap());
pub static USERNAME_RE: Lazy<Regex> = Lazy::new(|| Regex::new(r"^[A-Za-z0-9_]{3,16}$").unwrap());
pub static HEX_COLOR_RE: Lazy<Regex> = Lazy::new(|| Regex::new(r"^#[0-9a-fA-F]{6}$").unwrap());

pub static APP_HANDLE: OnceCell<AppHandle> = OnceCell::new();
pub static LAUNCHER_STARTED_AT: Lazy<i64> = Lazy::new(now_secs);
pub static QUITTING_NOW: AtomicBool = AtomicBool::new(false);

#[derive(Debug, Clone, Copy, PartialEq, Eq)]
pub struct DipRect {
    pub x: i32,
    pub y: i32,
    pub width: i32,
    pub height: i32,
}

#[derive(Debug, Clone)]
pub struct RunningInst {
    pub profile_id: String,
    pub username: String,
    pub pid: Option<u32>,
    pub started_at: i64,
    pub session_id: Option<String>,
}

pub fn running_instances_parsed() -> Vec<RunningInst> {
    get_running_instances()
        .into_iter()
        .map(|v| RunningInst {
            profile_id: v
                .get("profileId")
                .and_then(Value::as_str)
                .unwrap_or("")
                .to_string(),
            username: v
                .get("username")
                .and_then(Value::as_str)
                .unwrap_or("")
                .to_string(),
            pid: v
                .get("pid")
                .and_then(Value::as_u64)
                .and_then(|n| if n > 0 { Some(n as u32) } else { None }),
            started_at: v
                .get("startedAt")
                .and_then(Value::as_i64)
                .unwrap_or_else(now_ms),
            session_id: v
                .get("sessionId")
                .and_then(Value::as_str)
                .filter(|s| !s.is_empty())
                .map(|s| s.to_string()),
        })
        .collect()
}

pub fn is_capture_mode() -> bool {
    std::env::var("MOONWEEL_CAPTURE_PATH")
        .map(|s| !s.is_empty())
        .unwrap_or(false)
}

pub fn app_handle() -> Option<AppHandle> {
    APP_HANDLE.get().cloned()
}

#[derive(Debug, Clone, Copy, PartialEq, Eq)]
pub enum SocialMode {
    None,
    Fast,
    Slow,
}

pub struct ModMetaEntry {
    pub sig: String,
    pub meta: Option<ParsedModMeta>,
}

pub struct RuntimeState {
    pub machine_hwid: String,
    pub machine_board_id: String,
    pub cached_players: i64,
    pub cached_remote_discord_id: String,
    pub overlay_hotkey_registered: bool,
    pub last_game_prio_state: Option<bool>,
    pub last_hud_run_state: Option<bool>,

    // Mod JAR metadata cache (bounded FIFO 400 entries)
    pub mod_meta_cache: HashMap<String, ModMetaEntry>,
    pub mod_meta_order: VecDeque<String>,

    // Native media bridge state
    pub native_media_task: Option<tauri::async_runtime::JoinHandle<()>>,
    pub native_media_seq: i64,
    pub native_art_seq: i64,
    pub last_native_art_key: String,
    pub last_native_art_png: Option<Vec<u8>>,
    pub last_native_lyrics_key: String,
    pub last_native_lyrics_lines: Vec<Value>,
    pub last_native_snap: Option<Value>,
    pub last_native_snap_spotify_only: bool,
    pub last_native_snap_at: i64,
    pub last_native_sig: String,
    pub last_native_expected_anchor: i64,
    pub last_native_written_at: i64,

    // Social bridge state
    pub social_task: Option<tauri::async_runtime::JoinHandle<()>>,
    pub social_mode: SocialMode,
    pub social_poll_in_flight: bool,
    pub last_social_poll_at: i64,
    pub last_social_chat_id: i64,
    pub social_seeded: bool,
    pub social_active_count: i64,
    pub social_online_users: Vec<String>,
    pub social_messages: Vec<LauncherChatMessage>,
    pub social_current_server: String,
    pub last_social_file_sig: String,

    // Chat outbox / client actions drain
    pub chat_outbox_task: Option<tauri::async_runtime::JoinHandle<()>>,
    pub chat_outbox_busy: bool,
    pub client_action_busy: bool,
    pub downloaded_sky_thumb_cache: HashSet<String>,

    // HUD focus watcher state
    pub last_mc_client_rect: Option<DipRect>,
    pub mc_foreground_active: bool,
    pub hud_focus_task: Option<tauri::async_runtime::JoinHandle<()>>,
    pub hud_relift_task: Option<tauri::async_runtime::JoinHandle<()>>,

    // Pending skin auto-sync
    pub pending_skin_task: Option<tauri::async_runtime::JoinHandle<()>>,
    pub pending_skin_attempts: u32,

    // Auto reward claim
    pub auto_reward_task: Option<tauri::async_runtime::JoinHandle<()>>,
    pub auto_reward_attempts: u32,
    pub auto_reward_done_sessions: HashSet<String>,
}

impl Default for RuntimeState {
    fn default() -> Self {
        Self {
            machine_hwid: String::new(),
            machine_board_id: String::new(),
            cached_players: 0,
            cached_remote_discord_id: String::new(),
            overlay_hotkey_registered: false,
            last_game_prio_state: None,
            last_hud_run_state: None,
            mod_meta_cache: HashMap::new(),
            mod_meta_order: VecDeque::new(),
            native_media_task: None,
            native_media_seq: 0,
            native_art_seq: 0,
            last_native_art_key: String::new(),
            last_native_art_png: None,
            last_native_lyrics_key: String::new(),
            last_native_lyrics_lines: Vec::new(),
            last_native_snap: None,
            last_native_snap_spotify_only: false,
            last_native_snap_at: 0,
            last_native_sig: String::new(),
            last_native_expected_anchor: 0,
            last_native_written_at: 0,
            social_task: None,
            social_mode: SocialMode::None,
            social_poll_in_flight: false,
            last_social_poll_at: 0,
            last_social_chat_id: 0,
            social_seeded: false,
            social_active_count: 0,
            social_online_users: Vec::new(),
            social_messages: Vec::new(),
            social_current_server: String::new(),
            last_social_file_sig: String::new(),
            chat_outbox_task: None,
            chat_outbox_busy: false,
            client_action_busy: false,
            downloaded_sky_thumb_cache: HashSet::new(),
            last_mc_client_rect: None,
            mc_foreground_active: false,
            hud_focus_task: None,
            hud_relift_task: None,
            pending_skin_task: None,
            pending_skin_attempts: 0,
            auto_reward_task: None,
            auto_reward_attempts: 0,
            auto_reward_done_sessions: HashSet::new(),
        }
    }
}

pub static STATE: Lazy<Mutex<RuntimeState>> = Lazy::new(|| Mutex::new(RuntimeState::default()));

pub fn machine_hwid() -> String {
    STATE.lock().machine_hwid.clone()
}

pub fn machine_board_id() -> String {
    STATE.lock().machine_board_id.clone()
}

pub fn get_cached_mod_meta(full_path: &Path, size: u64, mtime_ms: i64) -> Option<ParsedModMeta> {
    let key = full_path.to_string_lossy().to_string();
    let sig = format!("{}:{}", size, mtime_ms);
    {
        let st = STATE.lock();
        if let Some(hit) = st.mod_meta_cache.get(&key) {
            if hit.sig == sig {
                return hit.meta.clone();
            }
        }
    }
    let meta = parse_mod_jar_meta(full_path);
    let mut st = STATE.lock();
    if !st.mod_meta_cache.contains_key(&key) {
        if st.mod_meta_cache.len() >= 400 {
            if let Some(oldest) = st.mod_meta_order.pop_front() {
                st.mod_meta_cache.remove(&oldest);
            }
        }
        st.mod_meta_order.push_back(key.clone());
    }
    st.mod_meta_cache.insert(key, ModMetaEntry { sig, meta: meta.clone() });
    meta
}

pub fn emit_to_window(label: &str, channel: &str, payload: Value) {
    if let Some(app) = app_handle() {
        let _ = app.emit_to(label, channel, payload);
    }
}

pub fn emit_to_main(channel: &str, payload: Value) {
    emit_to_window("main", channel, payload);
}

pub fn emit_progress(payload: Value) {
    emit_to_main("launcher:progress", payload);
}

pub fn emit_log(entry: Value) {
    if !get_running_instances().is_empty() {
        let main_active = app_handle()
            .and_then(|app| app.get_webview_window("main"))
            .map(|w| {
                let vis = w.is_visible().unwrap_or(false);
                let min = w.is_minimized().unwrap_or(false);
                let foc = w.is_focused().unwrap_or(false);
                vis && !min && foc
            })
            .unwrap_or(false);
        if !main_active {
            return;
        }
    }
    emit_to_main("launcher:log", entry);
}

pub fn sync_discord_rpc() {
    if is_capture_mode() {
        return;
    }
    let cfg = store::snapshot();
    let enabled = cfg.settings.discord_rpc;
    let local_id = cfg.settings.discord_client_id.trim().to_string();
    let (remote_id, cached_players) = {
        let st = STATE.lock();
        (st.cached_remote_discord_id.clone(), st.cached_players)
    };
    let app_id = if DISCORD_ID_RE.is_match(&local_id) {
        local_id
    } else {
        remote_id
    };
    discord_rpc::configure(enabled, &app_id);
    if !enabled || app_id.is_empty() {
        return;
    }

    let running = running_instances_parsed();
    let player_txt = if cached_players > 0 {
        format!(" · {} çevrimiçi", cached_players)
    } else {
        String::new()
    };

    let buttons = json!([
        { "label": "Launcher’ı İndir", "url": "https://moonweel.net/launcher/" },
        { "label": "Discord", "url": "https://discord.gg/moonweel" }
    ]);

    if let Some(first) = running.first() {
        if let Some(prof) = cfg.profile(&first.profile_id) {
            let loader_name = match prof.loader.as_str() {
                "fabric" => "Fabric",
                "quilt" => "Quilt",
                "neoforge" => "NeoForge",
                "forge" => "Forge",
                "vanilla" => "Vanilla",
                other => other,
            };
            discord_rpc::set_activity(Some(json!({
                "details": format!("{} · {} {}", prof.name, loader_name, prof.mc_version),
                "state": format!("moonweel.net · {}{}", first.username, player_txt),
                "startTimestamp": first.started_at / 1000,
                "largeImageUrl": "https://moonweel.net/launcher/icon.png",
                "largeImageText": format!("Moonweel Launcher v{}", APP_VERSION),
                "buttons": buttons
            })));
            return;
        }
    }

    discord_rpc::set_activity(Some(json!({
        "details": "Launcher’da geziniyor",
        "state": format!("moonweel.net{}", player_txt),
        "startTimestamp": *LAUNCHER_STARTED_AT,
        "largeImageUrl": "https://moonweel.net/launcher/icon.png",
        "largeImageText": format!("Moonweel Launcher v{}", APP_VERSION),
        "buttons": buttons
    })));
}

/// Lowers launcher + WebView2 child process priority while Minecraft is running.
pub fn sync_process_priority(game_running: bool) {
    {
        let mut st = STATE.lock();
        if st.last_game_prio_state == Some(game_running) {
            return;
        }
        st.last_game_prio_state = Some(game_running);
    }

    use windows::Win32::Foundation::CloseHandle;
    use windows::Win32::System::Diagnostics::ToolHelp::{
        CreateToolhelp32Snapshot, Process32FirstW, Process32NextW, PROCESSENTRY32W,
        TH32CS_SNAPPROCESS,
    };
    use windows::Win32::System::Threading::{
        GetCurrentProcess, OpenProcess, SetPriorityClass, BELOW_NORMAL_PRIORITY_CLASS,
        NORMAL_PRIORITY_CLASS, PROCESS_SET_INFORMATION,
    };

    let prio = if game_running {
        BELOW_NORMAL_PRIORITY_CLASS
    } else {
        NORMAL_PRIORITY_CLASS
    };

    unsafe {
        let _ = SetPriorityClass(GetCurrentProcess(), prio);

        // Also adjust WebView2 child processes spawned by this launcher
        let my_pid = std::process::id();
        if let Ok(snap) = CreateToolhelp32Snapshot(TH32CS_SNAPPROCESS, 0) {
            let mut pe = PROCESSENTRY32W {
                dwSize: std::mem::size_of::<PROCESSENTRY32W>() as u32,
                ..Default::default()
            };
            let mut direct_children: HashSet<u32> = HashSet::new();
            let mut all_procs: Vec<(u32, u32)> = Vec::new();
            if Process32FirstW(snap, &mut pe).is_ok() {
                loop {
                    all_procs.push((pe.th32ProcessID, pe.th32ParentProcessID));
                    if pe.th32ParentProcessID == my_pid {
                        direct_children.insert(pe.th32ProcessID);
                    }
                    if Process32NextW(snap, &mut pe).is_err() {
                        break;
                    }
                }
            }
            let _ = CloseHandle(snap);

            let mut targets: Vec<u32> = direct_children.iter().copied().collect();
            for (pid, ppid) in &all_procs {
                if direct_children.contains(ppid) {
                    targets.push(*pid);
                }
            }
            for pid in targets {
                if let Ok(h) = OpenProcess(PROCESS_SET_INFORMATION, false, pid) {
                    let _ = SetPriorityClass(h, prio);
                    let _ = CloseHandle(h);
                }
            }
        }
    }
}

pub fn stop_pending_skin_sync() {
    let mut st = STATE.lock();
    if let Some(h) = st.pending_skin_task.take() {
        h.abort();
    }
    st.pending_skin_attempts = 0;
}

pub fn schedule_pending_skin_sync(delay_ms: u64) {
    let cfg = store::snapshot();
    let pending = cfg.pending_skin_id.as_deref().unwrap_or("");
    if pending.is_empty() || cfg.active_account_type == "microsoft" {
        stop_pending_skin_sync();
        return;
    }
    let nick = cfg.active_username.trim().to_lowercase();
    let has_run = running_instances_parsed()
        .iter()
        .any(|r| r.username.to_lowercase() == nick && r.session_id.is_some());
    if !has_run {
        stop_pending_skin_sync();
        return;
    }

    let mut st = STATE.lock();
    if st.pending_skin_task.is_some() || st.pending_skin_attempts >= 24 {
        return;
    }
    let handle = tauri::async_runtime::spawn(async move {
        tokio::time::sleep(Duration::from_millis(delay_ms)).await;
        {
            STATE.lock().pending_skin_task = None;
        }
        let cfg = store::snapshot();
        let target_id = cfg.pending_skin_id.clone().unwrap_or_default();
        if target_id.is_empty() {
            STATE.lock().pending_skin_attempts = 0;
            return;
        }
        let cur_nick = cfg.active_username.trim().to_lowercase();
        let cur_run = running_instances_parsed()
            .into_iter()
            .find(|r| r.username.to_lowercase() == cur_nick && r.session_id.is_some());
        let Some(cur_run) = cur_run else {
            STATE.lock().pending_skin_attempts = 0;
            return;
        };
        let Some(sess_id) = cur_run.session_id else {
            STATE.lock().pending_skin_attempts = 0;
            return;
        };
        {
            STATE.lock().pending_skin_attempts += 1;
        }
        let hwid = machine_hwid();
        match skins::apply_skin_live(&target_id, Some(sess_id), &hwid).await {
            Ok(res) => {
                if res.get("ok").and_then(Value::as_bool).unwrap_or(false) {
                    store::update_now(|c| {
                        c.pending_skin_id = Some(String::new());
                    });
                    STATE.lock().pending_skin_attempts = 0;
                    let msg = res
                        .get("message")
                        .and_then(Value::as_str)
                        .unwrap_or("Seçili skinin Moonweel SMP’de uygulandı!");
                    emit_to_main("launcher:toast", json!({ "kind": "success", "text": msg }));
                    emit_state();
                    return;
                }
                let code = res.get("code").and_then(Value::as_str).unwrap_or("");
                if code == "NOT_IN_SMP" || code == "NO_SESSION" {
                    schedule_pending_skin_sync(8000);
                    return;
                }
                STATE.lock().pending_skin_attempts = 0;
            }
            Err(_) => {
                schedule_pending_skin_sync(10_000);
            }
        }
    });
    st.pending_skin_task = Some(handle);
}

pub async fn try_apply_or_queue_skin(skin_id: &str) -> Value {
    let cfg = store::snapshot();
    let nick = cfg.active_username.trim().to_lowercase();
    let run_sess = running_instances_parsed()
        .into_iter()
        .find(|r| r.username.to_lowercase() == nick && r.session_id.is_some())
        .and_then(|r| r.session_id);
    let hwid = machine_hwid();

    let mut res = match skins::apply_skin_live(skin_id, run_sess.clone(), &hwid).await {
        Ok(v) => v,
        Err(e) => json!({ "ok": false, "error": e.to_string() }),
    };

    if res.get("ok").and_then(Value::as_bool).unwrap_or(false) {
        store::update_now(|c| {
            c.pending_skin_id = Some(String::new());
        });
        stop_pending_skin_sync();
        if let Some(obj) = res.as_object_mut() {
            obj.insert("queued".into(), Value::Bool(false));
        }
        return res;
    }

    let code = res.get("code").and_then(Value::as_str).unwrap_or("");
    if cfg.active_account_type != "microsoft" && (code == "NO_SESSION" || code == "NOT_IN_SMP") {
        let sid = skin_id.to_string();
        store::update_now(|c| {
            c.pending_skin_id = Some(sid);
        });
        STATE.lock().pending_skin_attempts = 0;
        if run_sess.is_some() {
            schedule_pending_skin_sync(7000);
        }
        let message = if code == "NOT_IN_SMP" {
            "Skin kaydedildi! /smp’ye geçtiğinde otomatik uygulanacak."
        } else {
            "Skin kaydedildi ve sıraya alındı — Moonweel SMP’ye girdiğinde otomatik uygulanacak."
        };
        return json!({
            "ok": true,
            "queued": true,
            "message": message
        });
    }

    if let Some(obj) = res.as_object_mut() {
        obj.insert("queued".into(), Value::Bool(false));
    }
    res
}

pub fn stop_auto_reward_claim() {
    let mut st = STATE.lock();
    if let Some(h) = st.auto_reward_task.take() {
        h.abort();
    }
    st.auto_reward_attempts = 0;
}

pub fn schedule_auto_reward_claim(delay_ms: u64) {
    let run = running_instances_parsed()
        .into_iter()
        .find(|r| r.session_id.is_some() && USERNAME_RE.is_match(&r.username));
    let Some(run) = run else {
        stop_auto_reward_claim();
        return;
    };
    let Some(run_sid) = run.session_id.clone() else {
        stop_auto_reward_claim();
        return;
    };
    let key = format!("{}:{}", run.username.to_lowercase(), run_sid);

    let mut st = STATE.lock();
    if st.auto_reward_done_sessions.contains(&key)
        || st.auto_reward_task.is_some()
        || st.auto_reward_attempts >= 20
    {
        return;
    }

    let elapsed_ms = (now_ms() - run.started_at).max(0) as u64;
    let wait_ms = if st.auto_reward_attempts == 0 {
        34_000u64.saturating_sub(elapsed_ms).max(4000)
    } else {
        delay_ms
    };

    let handle = tauri::async_runtime::spawn(async move {
        tokio::time::sleep(Duration::from_millis(wait_ms)).await;
        {
            STATE.lock().auto_reward_task = None;
        }
        let live = running_instances_parsed()
            .into_iter()
            .find(|r| r.session_id.as_deref() == Some(run_sid.as_str()));
        let Some(live) = live else {
            STATE.lock().auto_reward_attempts = 0;
            return;
        };
        let Some(live_sid) = live.session_id else {
            STATE.lock().auto_reward_attempts = 0;
            return;
        };
        {
            STATE.lock().auto_reward_attempts += 1;
        }
        let hwid = machine_hwid();
        let board = machine_board_id();
        match api::fetch_reward_status(&live.username, &hwid, &board).await {
            Ok(st_res) => {
                let status = st_res
                    .get("status")
                    .and_then(Value::as_str)
                    .unwrap_or("")
                    .to_uppercase();
                if matches!(
                    status.as_str(),
                    "CLAIMED_USER"
                        | "CLAIMED_HWID"
                        | "CLAIMED_IP"
                        | "CLAIMED_ALT"
                        | "CLAIMED_SUBNET"
                        | "INVALID_USER"
                ) {
                    let mut st = STATE.lock();
                    st.auto_reward_done_sessions.insert(key);
                    st.auto_reward_attempts = 0;
                    return;
                }
                match api::claim_launcher_reward(&live_sid, &live.username, &hwid, &board).await {
                    Ok(claim_res) => {
                        if claim_res.get("ok").and_then(Value::as_bool).unwrap_or(false) {
                            {
                                let mut st = STATE.lock();
                                st.auto_reward_done_sessions.insert(key);
                                st.auto_reward_attempts = 0;
                            }
                            let msg = claim_res
                                .get("message")
                                .and_then(Value::as_str)
                                .map(|s| s.to_string())
                                .unwrap_or_else(|| {
                                    format!(
                                        "1× Amethyst Key otomatik olarak {} hesabına tanımlandı!",
                                        live.username
                                    )
                                });
                            emit_to_main(
                                "launcher:toast",
                                json!({ "kind": "success", "text": msg }),
                            );
                            emit_state();
                            return;
                        }
                        let code = claim_res
                            .get("code")
                            .and_then(Value::as_str)
                            .unwrap_or("")
                            .to_uppercase();
                        if matches!(code.as_str(), "NOT_ON_SMP" | "TOO_EARLY" | "RATE_LIMIT") {
                            schedule_auto_reward_claim(16_000);
                            return;
                        }
                        let mut st = STATE.lock();
                        st.auto_reward_done_sessions.insert(key);
                        st.auto_reward_attempts = 0;
                    }
                    Err(_) => {
                        schedule_auto_reward_claim(20_000);
                    }
                }
            }
            Err(_) => {
                schedule_auto_reward_claim(20_000);
            }
        }
    });
    st.auto_reward_task = Some(handle);
}

pub fn emit_state() {
    let running = get_running_instances();
    let is_running = !running.is_empty();
    sync_process_priority(is_running);

    let run_state_changed = {
        let mut st = STATE.lock();
        if st.last_hud_run_state != Some(is_running) {
            st.last_hud_run_state = Some(is_running);
            true
        } else {
            false
        }
    };

    if run_state_changed {
        if is_running && crate::bridges::is_native_client_menu_running() {
            if let Some(app) = app_handle() {
                if let Some(ov) = app.get_webview_window("overlay") {
                    let _ = ov.destroy();
                }
            }
        }
        crate::hotkeys::register_overlay_hotkey();
        crate::bridges::sync_native_media_pump();
        if is_running {
            crate::bridges::sync_native_sky_bridge_all(true);
        }
        crate::windows::sync_hud_focus_watcher();
        crate::windows::sync_music_hud_window();
        crate::windows::sync_lyrics_hud_window();
        crate::bridges::sync_social_bridge_pump();
    }

    if is_running {
        crate::bridges::write_social_bridge_files(false);
    }

    let cfg = store::snapshot();
    let has_session = running.iter().any(|r| {
        r.get("sessionId")
            .and_then(Value::as_str)
            .map(|s| !s.is_empty())
            .unwrap_or(false)
    });

    if is_running && !cfg.pending_skin_id.as_deref().unwrap_or("").is_empty() && has_session {
        schedule_pending_skin_sync(3000);
    } else if !is_running {
        stop_pending_skin_sync();
    }

    if is_running && has_session {
        schedule_auto_reward_claim(34_000);
    } else if !is_running {
        stop_auto_reward_claim();
    }

    let is_maximized = app_handle()
        .and_then(|app| app.get_webview_window("main"))
        .and_then(|w| w.is_maximized().ok())
        .unwrap_or(false);

    emit_to_main(
        "launcher:state",
        json!({
            "config": sanitize_config_for_renderer(&cfg),
            "running": running,
            "launching": get_launching_profile_ids(),
            "isMaximized": is_maximized
        }),
    );
    sync_discord_rpc();
}

pub fn free_memory_bytes() -> u64 {
    use windows::Win32::System::SystemInformation::{GlobalMemoryStatusEx, MEMORYSTATUSEX};
    let mut st = MEMORYSTATUSEX {
        dwLength: std::mem::size_of::<MEMORYSTATUSEX>() as u32,
        ..Default::default()
    };
    unsafe {
        if GlobalMemoryStatusEx(&mut st).is_ok() {
            return st.ullAvailPhys;
        }
    }
    0
}

pub fn os_version_string() -> String {
    let ver = sysinfo::System::os_version().unwrap_or_else(|| "10.0".to_string());
    if ver.starts_with("Windows") {
        ver
    } else {
        format!("Windows {}", ver)
    }
}

pub fn node_arch_string() -> &'static str {
    match std::env::consts::ARCH {
        "x86_64" => "x64",
        "aarch64" => "arm64",
        "x86" => "ia32",
        other => other,
    }
}
