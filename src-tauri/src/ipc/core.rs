//! IPC handlers: App, Window, Account, Settings, System/Java, Auto-updater, Moonweel API.
use crate::bridges::{
    broadcast_media_update, broadcast_social_update, push_native_media_snapshot,
    stop_social_bridge_pump, sync_native_media_pump, write_social_bridge_files,
};
use crate::hotkeys::{is_valid_hotkey, register_overlay_hotkey, unregister_all_hotkeys};
use crate::ipc::{arg_bool, arg_str, arg_val, pick_single_file, resolve_within_data_root};
use crate::state::{
    emit_progress, emit_state, free_memory_bytes, machine_board_id, machine_hwid,
    node_arch_string, os_version_string, running_instances_parsed, sync_discord_rpc,
    DISCORD_ID_RE, STATE, SUPPORTED_VERSIONS, USERNAME_RE, UUID_RE,
};
use crate::windows::{
    destroy_aux_windows, sync_hud_focus_watcher, sync_lyrics_hud_window, sync_music_hud_window,
};
use mw_accounts::ms_auth;
use mw_core::api;
use mw_core::hwid::{cpu_model, logical_cores};
use mw_core::paths::data_root;
use mw_core::store::{
    self, flush_pending_config, jvm_preset, jvm_presets_json, sanitize_config_for_renderer,
    total_memory_bytes,
};
use mw_core::util::{open_external, open_path};
use mw_core::APP_VERSION;
use mw_mc::java::{detect_best_java, install_temurin_java21, probe_java};
use mw_mc::launcher::{get_launching_profile_ids, get_running_instances};
use mw_services::discord_rpc;
use mw_services::media::{get_media_state, shutdown_media_controller};
use mw_services::updater;
use serde_json::{json, Value};
use std::fs;
use std::path::Path;
use tauri::{AppHandle, Manager};
use tauri_plugin_clipboard_manager::ClipboardExt;

const VALID_THEMES: &[&str] = &["sapphire", "dark", "oled", "light", "system"];
const VALID_ACCENTS: &[&str] = &["sky", "indigo", "amethyst", "emerald", "gold"];
const VALID_PRESETS: &[&str] = &["balanced", "ultra", "zgc", "custom"];

// -----------------------------------------------------------------------------
// App & Window
// -----------------------------------------------------------------------------

pub fn app_init(app: &AppHandle) -> Result<Value, String> {
    let cfg = store::snapshot();
    let hwid = machine_hwid();
    let hwid_short: String = hwid.chars().take(12).collect::<String>().to_uppercase();
    let is_maximized = app
        .get_webview_window("main")
        .and_then(|w| w.is_maximized().ok())
        .unwrap_or(false);
    let demo_mode = std::env::var("MOONWEEL_CAPTURE_DEMO")
        .map(|s| !s.is_empty())
        .unwrap_or(false);
    let capture_page = std::env::var("MOONWEEL_CAPTURE_PAGE").unwrap_or_default();

    Ok(json!({
        "config": sanitize_config_for_renderer(&cfg),
        "appVersion": APP_VERSION,
        "osVersion": os_version_string(),
        "jvmPresets": jvm_presets_json(),
        "updateState": updater::get_update_state(),
        "dataRoot": data_root().to_string_lossy(),
        "hwidShort": hwid_short,
        "supportedVersions": SUPPORTED_VERSIONS,
        "running": get_running_instances(),
        "launching": get_launching_profile_ids(),
        "isMaximized": is_maximized,
        "demoMode": demo_mode,
        "capturePage": capture_page,
        "justUpdated": updater::consume_just_updated_info(),
        "updateFailed": updater::consume_update_failed_info()
    }))
}

pub fn window_minimize(app: &AppHandle) -> Result<Value, String> {
    if let Some(w) = app.get_webview_window("main") {
        let _ = w.minimize();
    }
    Ok(Value::Null)
}

pub fn window_maximize(app: &AppHandle) -> Result<Value, String> {
    if let Some(w) = app.get_webview_window("main") {
        if w.is_maximized().unwrap_or(false) {
            let _ = w.unmaximize();
        } else {
            let _ = w.maximize();
        }
        return Ok(Value::Bool(w.is_maximized().unwrap_or(false)));
    }
    Ok(Value::Bool(false))
}

pub fn window_close(app: &AppHandle) -> Result<Value, String> {
    if let Some(w) = app.get_webview_window("main") {
        let _ = w.close();
    }
    Ok(Value::Null)
}

pub fn window_is_maximized(app: &AppHandle) -> Result<Value, String> {
    let m = app
        .get_webview_window("main")
        .and_then(|w| w.is_maximized().ok())
        .unwrap_or(false);
    Ok(Value::Bool(m))
}

pub fn window_open_external(args: &[Value]) -> Result<Value, String> {
    let url = arg_str(args, 0);
    if url.starts_with("https://") || url.starts_with("http://") {
        return Ok(Value::Bool(open_external(&url)));
    }
    Ok(Value::Bool(false))
}

pub fn window_open_path(args: &[Value]) -> Result<Value, String> {
    let target = arg_str(args, 0);
    if let Some(resolved) = resolve_within_data_root(&target, true) {
        if resolved.exists() {
            // open_path opens folders in Explorer and ONLY reveals files (never executes)
            let _ = open_path(&resolved);
        }
    }
    Ok(Value::String(String::new()))
}

pub fn window_copy_text(app: &AppHandle, args: &[Value]) -> Result<Value, String> {
    let text = arg_str(args, 0);
    let _ = app.clipboard().write_text(text);
    Ok(Value::Bool(true))
}

// -----------------------------------------------------------------------------
// Account (AuthMe offline + Microsoft OAuth2 PKCE)
// -----------------------------------------------------------------------------

pub fn account_set(args: &[Value]) -> Result<Value, String> {
    let nick = arg_str(args, 0).trim().to_string();
    if !USERNAME_RE.is_match(&nick) {
        return Ok(json!({
            "ok": false,
            "error": "Kullanıcı adı 3-16 karakter olmalı ve yalnızca harf, rakam veya _ içermelidir."
        }));
    }
    let cfg = store::update(|c| {
        c.active_account_type = "offline".into();
        c.active_username = nick.clone();
        let low = nick.to_lowercase();
        let mut next = vec![nick];
        next.extend(
            c.saved_usernames
                .drain(..)
                .filter(|u| u.to_lowercase() != low),
        );
        next.truncate(8);
        c.saved_usernames = next;
        c.clone()
    });
    emit_state();
    Ok(json!({ "ok": true, "config": sanitize_config_for_renderer(&cfg) }))
}

pub fn account_remove(args: &[Value]) -> Result<Value, String> {
    let low = arg_str(args, 0).to_lowercase();
    let cfg = store::update(|c| {
        c.saved_usernames.retain(|u| u.to_lowercase() != low);
        if c.active_account_type != "microsoft" && c.active_username.to_lowercase() == low {
            c.active_username = c.saved_usernames.first().cloned().unwrap_or_default();
        }
        c.clone()
    });
    emit_state();
    Ok(json!({ "ok": true, "config": sanitize_config_for_renderer(&cfg) }))
}

pub async fn account_ms_status() -> Result<Value, String> {
    let cid = ms_auth::resolve_microsoft_client_id().await;
    Ok(json!({ "ok": true, "configured": !cid.is_empty() }))
}

pub async fn account_ms_login() -> Result<Value, String> {
    match ms_auth::start_microsoft_login().await {
        Ok(mut res) => {
            if res.get("ok").and_then(Value::as_bool).unwrap_or(false) {
                emit_state();
                let cfg = store::snapshot();
                if let Some(obj) = res.as_object_mut() {
                    obj.insert("config".into(), sanitize_config_for_renderer(&cfg));
                }
            }
            Ok(res)
        }
        Err(e) => {
            let msg = e.to_string();
            Ok(json!({
                "ok": false,
                "error": if msg.is_empty() { "Microsoft girişi başarısız.".to_string() } else { msg }
            }))
        }
    }
}

pub fn account_ms_cancel() -> Result<Value, String> {
    ms_auth::cancel_microsoft_login();
    Ok(json!({ "ok": true }))
}

pub fn account_ms_select(args: &[Value]) -> Result<Value, String> {
    let low = arg_str(args, 0).to_lowercase();
    let res = store::update(|c| {
        let Some(acc) = c
            .microsoft_accounts
            .iter()
            .find(|a| a.uuid.to_lowercase() == low)
            .cloned()
        else {
            return None;
        };
        c.active_account_type = "microsoft".into();
        c.active_microsoft_uuid = acc.uuid;
        c.active_username = acc.username;
        Some(c.clone())
    });
    match res {
        Some(cfg) => {
            emit_state();
            Ok(json!({ "ok": true, "config": sanitize_config_for_renderer(&cfg) }))
        }
        None => Ok(json!({ "ok": false, "error": "Microsoft hesabı bulunamadı." })),
    }
}

pub fn account_ms_remove(args: &[Value]) -> Result<Value, String> {
    let low = arg_str(args, 0).to_lowercase();
    let cfg = store::update(|c| {
        c.microsoft_accounts.retain(|a| a.uuid.to_lowercase() != low);
        if c.active_account_type == "microsoft" && c.active_microsoft_uuid.to_lowercase() == low {
            if let Some(first) = c.microsoft_accounts.first() {
                c.active_microsoft_uuid = first.uuid.clone();
                c.active_username = first.username.clone();
            } else {
                c.active_account_type = "offline".into();
                c.active_microsoft_uuid.clear();
                c.active_username = c.saved_usernames.first().cloned().unwrap_or_default();
            }
        }
        c.clone()
    });
    emit_state();
    Ok(json!({ "ok": true, "config": sanitize_config_for_renderer(&cfg) }))
}

// -----------------------------------------------------------------------------
// Settings & System
// -----------------------------------------------------------------------------

pub fn settings_update(args: &[Value]) -> Result<Value, String> {
    let partial_val = arg_val(args, 0);
    let empty_map = serde_json::Map::new();
    let partial = partial_val.as_object().unwrap_or(&empty_map);

    let (
        cfg,
        hotkey_changed,
        music_hud_changed,
        spotify_filter_changed,
        lyrics_hud_changed,
        lyrics_offset_changed,
        social_changed,
    ) = store::update(|c| {
        let s = &mut c.settings;
        if let Some(n) = partial.get("memoryMb").and_then(Value::as_f64) {
            if n.is_finite() {
                s.memory_mb = (n.round() as i64).clamp(1536, 32768);
            }
        }
        if let Some(v) = partial.get("javaPath").and_then(Value::as_str) {
            s.java_path = v.trim().to_string();
        }
        if let Some(v) = partial.get("fpsPreset").and_then(Value::as_str) {
            if VALID_PRESETS.contains(&v) {
                s.fps_preset = v.to_string();
                if v != "custom" && !partial.get("jvmArgs").map(|x| x.is_string()).unwrap_or(false)
                {
                    if let Some(p) = jvm_preset(v) {
                        s.jvm_args = p.to_string();
                    }
                }
            }
        }
        if let Some(v) = partial.get("jvmArgs").and_then(Value::as_str) {
            s.jvm_args = v.to_string();
        }
        if let Some(b) = partial.get("highPriority").and_then(Value::as_bool) {
            s.high_priority = b;
        }
        if let Some(n) = partial.get("width").and_then(Value::as_f64) {
            if n.is_finite() {
                s.width = (n.round() as i64).clamp(640, 7680);
            }
        }
        if let Some(n) = partial.get("height").and_then(Value::as_f64) {
            if n.is_finite() {
                s.height = (n.round() as i64).clamp(480, 4320);
            }
        }
        if let Some(b) = partial.get("fullscreen").and_then(Value::as_bool) {
            s.fullscreen = b;
        }
        if let Some(b) = partial.get("autoConnectDefault").and_then(Value::as_bool) {
            s.auto_connect_default = b;
        }
        if let Some(b) = partial.get("closeOnLaunch").and_then(Value::as_bool) {
            s.close_on_launch = b;
        }
        if let Some(v) = partial.get("theme").and_then(Value::as_str) {
            if VALID_THEMES.contains(&v) {
                s.theme = v.to_string();
            }
        }
        if let Some(v) = partial.get("accent").and_then(Value::as_str) {
            if VALID_ACCENTS.contains(&v) {
                s.accent = v.to_string();
            }
        }
        if let Some(b) = partial.get("advancedRendering").and_then(Value::as_bool) {
            s.advanced_rendering = b;
        }
        if let Some(v) = partial.get("language").and_then(Value::as_str) {
            if v == "tr" || v == "en" {
                s.language = v.to_string();
            }
        }
        if let Some(v) = partial.get("startPage").and_then(Value::as_str) {
            if v == "instance" || v == "home" {
                s.start_page = v.to_string();
            }
        }
        if let Some(b) = partial.get("autoUpdate").and_then(Value::as_bool) {
            s.auto_update = b;
        }
        if let Some(b) = partial.get("allowCrossMinorPacks").and_then(Value::as_bool) {
            s.allow_cross_minor_packs = b;
        }
        if let Some(v) = partial.get("msClientId").and_then(Value::as_str) {
            let cleaned = v.trim();
            if cleaned.is_empty() || UUID_RE.is_match(cleaned) {
                s.ms_client_id = cleaned.to_string();
            }
        }
        if let Some(b) = partial.get("discordRpc").and_then(Value::as_bool) {
            s.discord_rpc = b;
        }
        if let Some(v) = partial.get("discordClientId").and_then(Value::as_str) {
            let cleaned = v.trim();
            if cleaned.is_empty() || DISCORD_ID_RE.is_match(cleaned) {
                s.discord_client_id = cleaned.to_string();
            }
        }

        let mut hotkey_changed = false;
        let mut music_hud_changed = false;
        if let Some(v) = partial.get("overlayHotkey").and_then(Value::as_str) {
            if is_valid_hotkey(v) {
                if s.overlay_hotkey != v {
                    hotkey_changed = true;
                }
                s.overlay_hotkey = v.to_string();
            }
        }
        if let Some(b) = partial.get("musicHudEnabled").and_then(Value::as_bool) {
            if s.music_hud_enabled != b {
                s.music_hud_enabled = b;
                music_hud_changed = true;
            }
        }
        if let Some(v) = partial.get("musicHudCorner").and_then(Value::as_str) {
            if matches!(v, "top-right" | "top-left" | "bottom-left" | "bottom-right")
                && s.music_hud_corner != v
            {
                s.music_hud_corner = v.to_string();
                music_hud_changed = true;
            }
        }
        if let Some(b) = partial.get("musicHudInteractive").and_then(Value::as_bool) {
            if s.music_hud_interactive != b {
                s.music_hud_interactive = b;
                music_hud_changed = true;
            }
        }

        let mut spotify_filter_changed = false;
        if let Some(b) = partial.get("musicSpotifyOnly").and_then(Value::as_bool) {
            if s.music_spotify_only != b {
                s.music_spotify_only = b;
                spotify_filter_changed = true;
            }
        }

        let mut lyrics_hud_changed = false;
        let mut lyrics_offset_changed = false;
        if let Some(b) = partial.get("musicLyricsEnabled").and_then(Value::as_bool) {
            if s.music_lyrics_enabled != b {
                s.music_lyrics_enabled = b;
                lyrics_hud_changed = true;
            }
        }
        if let Some(v) = partial.get("musicLyricsMode").and_then(Value::as_str) {
            if (v == "3d" || v == "2d") && s.music_lyrics_mode != v {
                s.music_lyrics_mode = v.to_string();
                lyrics_hud_changed = true;
            }
        }
        if let Some(v) = partial.get("musicLyricsPosition").and_then(Value::as_str) {
            if matches!(v, "side" | "front" | "sky" | "top" | "mid" | "bottom")
                && s.music_lyrics_position != v
            {
                s.music_lyrics_position = v.to_string();
                lyrics_hud_changed = true;
            }
        }
        if let Some(n) = partial.get("musicLyricsOffsetMs").and_then(Value::as_f64) {
            if n.is_finite() {
                let clamped = (((n / 50.0).round() as i64) * 50).clamp(-3000, 3000);
                if s.music_lyrics_offset_ms != clamped {
                    s.music_lyrics_offset_ms = clamped;
                    lyrics_hud_changed = true;
                    lyrics_offset_changed = true;
                }
            }
        }

        let mut social_changed = false;
        if let Some(b) = partial.get("socialTabBadge").and_then(Value::as_bool) {
            if s.social_tab_badge != b {
                s.social_tab_badge = b;
                social_changed = true;
            }
        }
        if let Some(b) = partial.get("socialSelfNametag").and_then(Value::as_bool) {
            if s.social_self_nametag != b {
                s.social_self_nametag = b;
                social_changed = true;
            }
        }
        if let Some(b) = partial.get("socialChatEcho").and_then(Value::as_bool) {
            if s.social_chat_echo != b {
                s.social_chat_echo = b;
                social_changed = true;
            }
        }
        if let Some(b) = partial.get("winterTheme").and_then(Value::as_bool) {
            s.winter_theme = b;
        }
        if let Some(b) = partial.get("winterSnowInGame").and_then(Value::as_bool) {
            if s.winter_snow_in_game != b {
                s.winter_snow_in_game = b;
                social_changed = true;
            }
        }

        (
            c.clone(),
            hotkey_changed,
            music_hud_changed,
            spotify_filter_changed,
            lyrics_hud_changed,
            lyrics_offset_changed,
            social_changed,
        )
    });

    if lyrics_offset_changed {
        push_native_media_snapshot(None, true);
    }
    if hotkey_changed {
        register_overlay_hotkey();
    }
    if social_changed {
        write_social_bridge_files(true);
        broadcast_social_update(0, true);
    }
    if music_hud_changed || lyrics_hud_changed {
        sync_native_media_pump();
        sync_hud_focus_watcher();
    }
    if music_hud_changed {
        sync_music_hud_window();
    }
    if lyrics_hud_changed {
        sync_lyrics_hud_window();
    }
    if spotify_filter_changed {
        let spot = cfg.settings.music_spotify_only;
        tauri::async_runtime::spawn(async move {
            let snap = get_media_state(spot).await;
            broadcast_media_update(snap);
        });
    }
    if partial.keys().any(|k| {
        matches!(
            k.as_str(),
            "memoryMb"
                | "javaPath"
                | "jvmArgs"
                | "fpsPreset"
                | "fullscreen"
                | "width"
                | "height"
                | "highPriority"
                | "overlayHotkey"
        )
    }) {
        mw_mc::launcher::invalidate_launch_plan(None);
        mw_mc::launcher::warm_launch_environment();
    }
    emit_state();
    Ok(json!({ "ok": true, "config": sanitize_config_for_renderer(&cfg) }))
}

pub fn settings_optimize_ram() -> Result<Value, String> {
    let total_gb = total_memory_bytes() as f64 / (1024f64.powi(3));
    let recommended_mb = if total_gb >= 28.0 {
        8192
    } else if total_gb >= 14.0 {
        6144
    } else if total_gb >= 10.0 {
        4608
    } else if total_gb >= 7.0 {
        3584
    } else {
        2560
    };
    let preset = if total_gb >= 14.0 { "ultra" } else { "balanced" };
    let cfg = store::update_now(|c| {
        c.settings.memory_mb = recommended_mb;
        c.settings.fps_preset = preset.into();
        if let Some(p) = jvm_preset(preset) {
            c.settings.jvm_args = p.to_string();
        }
        c.settings.high_priority = true;
        c.clone()
    });
    emit_state();
    Ok(json!({
        "ok": true,
        "memoryMb": recommended_mb,
        "fpsPreset": cfg.settings.fps_preset,
        "config": sanitize_config_for_renderer(&cfg)
    }))
}

pub async fn settings_system_info() -> Result<Value, String> {
    let total_ram_mb = (total_memory_bytes() as f64 / (1024.0 * 1024.0)).round() as i64;
    let free_ram_mb = (free_memory_bytes() as f64 / (1024.0 * 1024.0)).round() as i64;
    let java_path = store::snapshot().settings.java_path;
    let custom_opt = if java_path.is_empty() {
        None
    } else {
        Some(java_path.as_str())
    };
    let (java, custom_java) = tokio::join!(
        detect_best_java(21, custom_opt, false),
        async {
            if let Some(p) = custom_opt {
                probe_java(Path::new(p)).await
            } else {
                None
            }
        }
    );
    let model = cpu_model();
    let cpu_str = if model.is_empty() || model == "cpu" {
        "Bilinmiyor".to_string()
    } else {
        model
    };
    let hwid_short: String = machine_hwid().chars().take(12).collect::<String>().to_uppercase();

    Ok(json!({
        "totalRamMb": total_ram_mb,
        "freeRamMb": free_ram_mb,
        "cpuModel": cpu_str,
        "cpuCores": logical_cores().max(1),
        "arch": node_arch_string(),
        "dataRoot": data_root().to_string_lossy(),
        "hwidShort": hwid_short,
        "java": java,
        "customJava": custom_java
    }))
}

pub async fn settings_detect_java() -> Result<Value, String> {
    let java = detect_best_java(21, None, true).await;
    if let Some(ref info) = java {
        if let Some(p) = info.get("path").and_then(Value::as_str) {
            let p_str = p.to_string();
            store::update_now(|c| {
                c.settings.java_path = p_str;
            });
            emit_state();
        }
    }
    Ok(json!({ "ok": java.is_some(), "java": java }))
}

pub async fn settings_browse_java(app: &AppHandle) -> Result<Value, String> {
    let Some(chosen) = pick_single_file(
        app,
        "javaw.exe veya java.exe seçin",
        &[("Java Çalıştırılabilir", &["exe"])],
    )
    .await
    else {
        return Ok(json!({ "ok": false }));
    };
    let Some(info) = probe_java(&chosen).await else {
        return Ok(json!({
            "ok": false,
            "error": "Seçilen dosya geçerli bir Java çalıştırılabilir dosyası değil."
        }));
    };
    if let Some(p) = info.get("path").and_then(Value::as_str) {
        let p_str = p.to_string();
        store::update_now(|c| {
            c.settings.java_path = p_str;
        });
        emit_state();
    }
    Ok(json!({ "ok": true, "java": info }))
}

pub async fn settings_install_java() -> Result<Value, String> {
    match install_temurin_java21(|p| {
        let stage = p.get("stage").and_then(Value::as_str).unwrap_or("");
        let percent = p.get("percent").and_then(Value::as_f64).unwrap_or(0.0);
        emit_progress(json!({
            "profileId": "__java__",
            "stage": stage,
            "percent": percent,
            "detail": "Eclipse Temurin 21 JRE",
            "active": percent < 100.0
        }));
    })
    .await
    {
        Ok(info) => {
            emit_progress(json!({
                "profileId": "__java__",
                "stage": "Java 21 hazır",
                "percent": 100,
                "active": false
            }));
            if let Some(p) = info.get("path").and_then(Value::as_str) {
                let p_str = p.to_string();
                store::update_now(|c| {
                    c.settings.java_path = p_str;
                });
                emit_state();
            }
            Ok(json!({ "ok": true, "java": info }))
        }
        Err(e) => {
            emit_progress(json!({
                "profileId": "__java__",
                "stage": "",
                "percent": 0,
                "active": false
            }));
            Ok(json!({ "ok": false, "error": e.to_string() }))
        }
    }
}

// -----------------------------------------------------------------------------
// Auto-updater
// -----------------------------------------------------------------------------

pub fn updater_get_state() -> Result<Value, String> {
    Ok(updater::get_update_state())
}

pub async fn updater_check(args: &[Value]) -> Result<Value, String> {
    let auto_dl = arg_bool(args, 0, false);
    Ok(updater::check_for_updates(auto_dl, false, None, false).await)
}

pub async fn updater_download() -> Result<Value, String> {
    Ok(updater::download_update().await)
}

pub fn updater_open_folder() -> Result<Value, String> {
    let dir = data_root().join("updates");
    let _ = fs::create_dir_all(&dir);
    let _ = open_path(&dir);
    Ok(Value::String(String::new()))
}

pub async fn updater_install(app: &AppHandle) -> Result<Value, String> {
    let app_clone = app.clone();
    let res = updater::install_downloaded_update(
        true,
        Some(Box::new(move || {
            unregister_all_hotkeys();
            discord_rpc::shutdown();
            destroy_aux_windows(&app_clone);
            stop_social_bridge_pump();
            shutdown_media_controller();
            flush_pending_config();
            // Do NOT call app_clone.exit(0) here! on_before_exit runs BEFORE update-job.json is written
            // and BEFORE moonweel-updater.exe spawns; install_downloaded_update exits after handshake.
        })),
    )
    .await;
    Ok(res)
}

// -----------------------------------------------------------------------------
// Moonweel API
// -----------------------------------------------------------------------------

pub async fn api_status() -> Result<Value, String> {
    let st = api::fetch_server_status(7000).await;
    {
        let mut rt = STATE.lock();
        if let Some(p) = st
            .get("server")
            .and_then(|s| s.get("players"))
            .and_then(Value::as_i64)
        {
            rt.cached_players = p;
        }
        if let Some(al) = st.get("activeLaunchers").and_then(Value::as_f64) {
            if al.is_finite() {
                rt.social_active_count = (al.floor() as i64).max(0);
            }
        }
        if let Some(did) = st.get("discordClientId").and_then(Value::as_str) {
            let trimmed = did.trim();
            if DISCORD_ID_RE.is_match(trimmed) {
                rt.cached_remote_discord_id = trimmed.to_string();
            }
        }
    }
    sync_discord_rpc();
    Ok(st)
}

pub async fn api_modpack() -> Result<Value, String> {
    match api::fetch_modpack().await {
        Ok(v) => Ok(v),
        Err(_) => Ok(json!({ "ok": false, "mods": [] })),
    }
}

pub async fn api_reward_status() -> Result<Value, String> {
    let nick = store::snapshot().active_username.trim().to_string();
    if nick.is_empty() {
        return Ok(json!({
            "ok": true,
            "needsUsername": true,
            "accountClaimed": false,
            "deviceClaimed": false,
            "activeSession": false
        }));
    }
    let hwid = machine_hwid();
    let board = machine_board_id();
    match api::fetch_reward_status(&nick, &hwid, &board).await {
        Ok(mut res) => {
            let low = nick.to_lowercase();
            let local_sess = running_instances_parsed()
                .into_iter()
                .find(|r| r.username.to_lowercase() == low && r.session_id.is_some())
                .and_then(|r| r.session_id);
            let status = res
                .get("status")
                .and_then(Value::as_str)
                .unwrap_or("")
                .to_uppercase();
            let has_active_sess = res
                .get("hasActiveSession")
                .and_then(Value::as_bool)
                .unwrap_or(false)
                || status == "READY"
                || local_sess.is_some();

            if let Some(obj) = res.as_object_mut() {
                obj.insert("accountClaimed".into(), json!(status == "CLAIMED_USER"));
                obj.insert("deviceClaimed".into(), json!(status == "CLAIMED_HWID"));
                obj.insert(
                    "ipLimitReached".into(),
                    json!(matches!(
                        status.as_str(),
                        "CLAIMED_IP" | "CLAIMED_ALT" | "CLAIMED_SUBNET"
                    )),
                );
                obj.insert("activeSession".into(), json!(has_active_sess));
                obj.insert("localSessionId".into(), json!(local_sess));
            }
            Ok(res)
        }
        Err(_) => Ok(json!({ "ok": false, "error": "Ödül sunucusuna ulaşılamadı." })),
    }
}

pub async fn api_claim_reward() -> Result<Value, String> {
    let nick = store::snapshot().active_username.trim().to_string();
    if !USERNAME_RE.is_match(&nick) {
        return Ok(json!({ "ok": false, "error": "Önce geçerli bir kullanıcı adı girin." }));
    }
    let low = nick.to_lowercase();
    let run = running_instances_parsed()
        .into_iter()
        .find(|r| r.username.to_lowercase() == low);
    let Some(sid) = run.and_then(|r| r.session_id) else {
        return Ok(json!({
            "ok": false,
            "error": "Ödülü almak için önce Moonweel Launcher üzerinden bu kullanıcı adıyla oyunu başlatıp SMP sunucusuna girin."
        }));
    };
    let hwid = machine_hwid();
    let board = machine_board_id();
    match api::claim_launcher_reward(&sid, &nick, &hwid, &board).await {
        Ok(v) => Ok(v),
        Err(_) => Ok(json!({
            "ok": false,
            "error": "Ödül sunucusuna bağlanılamadı. İnternetinizi kontrol edip tekrar deneyin."
        })),
    }
}
