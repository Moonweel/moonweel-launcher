//! Single IPC command dispatcher routing all 89 channels from `src/tauriBridge.ts`.
pub mod client;
pub mod core;
pub mod profiles;

use mw_core::paths::data_root;
use serde_json::Value;
use std::path::{Component, Path, PathBuf};
use std::time::UNIX_EPOCH;
use tauri::{AppHandle, Manager};
use tauri_plugin_dialog::DialogExt;

// -----------------------------------------------------------------------------
// Lenient argument extractors (undefined arrives from JS as JSON null or omitted)
// -----------------------------------------------------------------------------

pub fn arg(args: &[Value], idx: usize) -> Option<&Value> {
    args.get(idx).filter(|v| !v.is_null())
}

pub fn arg_str(args: &[Value], idx: usize) -> String {
    match arg(args, idx) {
        Some(Value::String(s)) => s.clone(),
        Some(Value::Number(n)) => n.to_string(),
        Some(Value::Bool(b)) => b.to_string(),
        _ => String::new(),
    }
}

pub fn arg_opt_str(args: &[Value], idx: usize) -> Option<String> {
    match arg(args, idx) {
        Some(Value::String(s)) => Some(s.clone()),
        Some(Value::Number(n)) => Some(n.to_string()),
        Some(Value::Bool(b)) => Some(b.to_string()),
        _ => None,
    }
}

pub fn arg_bool(args: &[Value], idx: usize, default: bool) -> bool {
    match arg(args, idx) {
        Some(Value::Bool(b)) => *b,
        Some(Value::Number(n)) => n.as_f64().map(|f| f != 0.0).unwrap_or(default),
        Some(Value::String(s)) => !s.is_empty() && s != "false" && s != "0",
        _ => default,
    }
}

pub fn arg_val(args: &[Value], idx: usize) -> Value {
    arg(args, idx).cloned().unwrap_or(Value::Null)
}

pub fn arg_str_vec(args: &[Value], idx: usize) -> Vec<String> {
    match arg(args, idx) {
        Some(Value::Array(arr)) => arr
            .iter()
            .filter_map(|v| v.as_str().map(|s| s.to_string()))
            .collect(),
        _ => Vec::new(),
    }
}

pub fn file_mtime_ms(meta: &std::fs::Metadata) -> i64 {
    meta.modified()
        .ok()
        .and_then(|t| t.duration_since(UNIX_EPOCH).ok())
        .map(|d| d.as_millis() as i64)
        .unwrap_or(0)
}

/// Normalize path lexically (resolving `.` and `..`) without hitting disk.
pub fn normalize_lexical(path: &Path) -> PathBuf {
    let mut out = PathBuf::new();
    for c in path.components() {
        match c {
            Component::Prefix(p) => out.push(p.as_os_str()),
            Component::RootDir => out.push(c.as_os_str()),
            Component::CurDir => {}
            Component::ParentDir => {
                out.pop();
            }
            Component::Normal(s) => out.push(s),
        }
    }
    out
}

/// Verify `target` stays within `data_root()` (handling symlinks if target exists).
pub fn resolve_within_data_root(raw_target: &str, allow_root_itself: bool) -> Option<PathBuf> {
    let root = data_root();
    let candidate = if raw_target.trim().is_empty() {
        root.clone()
    } else {
        let p = PathBuf::from(raw_target);
        if p.is_absolute() {
            p
        } else {
            root.join(p)
        }
    };

    if let (Ok(c_root), Ok(c_target)) = (std::fs::canonicalize(&root), std::fs::canonicalize(&candidate)) {
        let ok = if allow_root_itself {
            c_target == c_root || c_target.starts_with(&c_root)
        } else {
            c_target != c_root && c_target.starts_with(&c_root)
        };
        if ok {
            return Some(candidate);
        }
        return None;
    }

    let n_root = normalize_lexical(&root);
    let n_target = normalize_lexical(&candidate);
    let ok = if allow_root_itself {
        n_target == n_root || n_target.starts_with(&n_root)
    } else {
        n_target != n_root && n_target.starts_with(&n_root)
    };
    ok.then_some(n_target)
}

pub async fn pick_single_file(
    app: &AppHandle,
    title: &str,
    filters: &[(&str, &[&str])],
) -> Option<PathBuf> {
    let (tx, rx) = tokio::sync::oneshot::channel();
    let mut dlg = app.dialog().file().set_title(title);
    for (name, exts) in filters {
        dlg = dlg.add_filter(*name, exts);
    }
    if let Some(win) = app.get_webview_window("main") {
        dlg = dlg.set_parent(&win);
    }
    dlg.pick_file(move |fp| {
        let _ = tx.send(fp.and_then(|p| p.into_path().ok()));
    });
    rx.await.ok().flatten()
}

pub async fn pick_multiple_files(
    app: &AppHandle,
    title: &str,
    filters: &[(&str, &[&str])],
) -> Vec<PathBuf> {
    let (tx, rx) = tokio::sync::oneshot::channel();
    let mut dlg = app.dialog().file().set_title(title);
    for (name, exts) in filters {
        dlg = dlg.add_filter(*name, exts);
    }
    if let Some(win) = app.get_webview_window("main") {
        dlg = dlg.set_parent(&win);
    }
    dlg.pick_files(move |fps| {
        let paths = fps
            .unwrap_or_default()
            .into_iter()
            .filter_map(|p| p.into_path().ok())
            .collect();
        let _ = tx.send(paths);
    });
    rx.await.unwrap_or_default()
}

pub async fn dispatch(
    app: AppHandle,
    channel: String,
    args: Vec<Value>,
) -> Result<Value, String> {
    match channel.as_str() {
        // App & Window (8)
        "app:init" => core::app_init(&app),
        "window:minimize" => core::window_minimize(&app),
        "window:maximize" => core::window_maximize(&app),
        "window:close" => core::window_close(&app),
        "window:isMaximized" => core::window_is_maximized(&app),
        "window:openExternal" => core::window_open_external(&args),
        "window:openPath" => core::window_open_path(&args),
        "window:copyText" => core::window_copy_text(&app, &args),

        // Account (7)
        "account:set" => core::account_set(&args),
        "account:remove" => core::account_remove(&args),
        "account:msStatus" => core::account_ms_status().await,
        "account:msLogin" => core::account_ms_login().await,
        "account:msCancel" => core::account_ms_cancel(),
        "account:msSelect" => core::account_ms_select(&args),
        "account:msRemove" => core::account_ms_remove(&args),

        // Settings & System (6)
        "settings:update" => core::settings_update(&args),
        "settings:optimizeRam" => core::settings_optimize_ram(),
        "settings:systemInfo" => core::settings_system_info().await,
        "settings:detectJava" => core::settings_detect_java().await,
        "settings:browseJava" => core::settings_browse_java(&app).await,
        "settings:installJava" => core::settings_install_java().await,

        // Auto-updater (5)
        "updater:getState" => core::updater_get_state(),
        "updater:check" => core::updater_check(&args).await,
        "updater:download" => core::updater_download().await,
        "updater:openFolder" => core::updater_open_folder(),
        "updater:install" => core::updater_install(&app).await,

        // Moonweel API (4)
        "api:status" => core::api_status().await,
        "api:modpack" => core::api_modpack().await,
        "api:rewardStatus" => core::api_reward_status().await,
        "api:claimReward" => core::api_claim_reward().await,

        // Profiles (5)
        "profile:create" => profiles::profile_create(&args),
        "profile:delete" => profiles::profile_delete(&args),
        "profile:update" => profiles::profile_update(&args),
        "profile:select" => profiles::profile_select(&args),
        "profile:openFolder" => profiles::profile_open_folder(&args),

        // Content management (15)
        "profile:listContent" => profiles::profile_list_content(&args).await,
        "profile:toggleContent" => profiles::profile_toggle_content(&args),
        "profile:deleteContent" => profiles::profile_delete_content(&args),
        "profile:uploadContent" => profiles::profile_upload_content(&app, &args).await,
        "profile:listFiles" => profiles::profile_list_files(&args),
        "profile:listWorlds" => profiles::profile_list_worlds(&args),
        "profile:deleteWorld" => profiles::profile_delete_world(&args),
        "profile:listScreenshots" => profiles::profile_list_screenshots(&args),
        "profile:readScreenshotFull" => profiles::profile_read_screenshot_full(&args),
        "profile:readLatestLog" => profiles::profile_read_latest_log(&args),
        "profile:checkUpdates" => profiles::profile_check_updates(&args).await,
        "profile:updateAll" => profiles::profile_update_all(&args).await,
        "profile:installRecommended" => profiles::profile_install_recommended(&args).await,
        "profile:applyFpsOptions" => profiles::profile_apply_fps_options(&args),
        "profile:scanCheats" => profiles::profile_scan_cheats(&args).await,

        // Modrinth (2)
        "modrinth:search" => profiles::modrinth_search(&args).await,
        "modrinth:install" => profiles::modrinth_install(&args).await,

        // Minecraft runner & version catalog (5)
        "mc:listVersions" => profiles::mc_list_versions(&args).await,
        "mc:listLoaderVersions" => profiles::mc_list_loader_versions(&args).await,
        "mc:launch" => profiles::mc_launch(&app, &args).await,
        "mc:stop" => profiles::mc_stop(&args),
        "mc:getLogs" => profiles::mc_get_logs(&args),

        // Skins (12)
        "skins:list" => client::skins_list(),
        "skins:listDefaults" => client::skins_list_defaults(),
        "skins:addDataUrl" => client::skins_add_data_url(&args).await,
        "skins:pickFiles" => client::skins_pick_files(&app).await,
        "skins:addFiles" => client::skins_add_files(&args).await,
        "skins:addByName" => client::skins_add_by_name(&args).await,
        "skins:catalog" => client::skins_catalog(&args).await,
        "skins:addFromCatalog" => client::skins_add_from_catalog(&args).await,
        "skins:select" => client::skins_select(&args),
        "skins:update" => client::skins_update(&args),
        "skins:delete" => client::skins_delete(&args),
        "skins:apply" => client::skins_apply(&args).await,

        // Overlay, Tweaks, HUD, Discord, Media, Lyrics, Social (20)
        "overlay:toggle" => client::overlay_toggle(&app),
        "overlay:hide" => client::overlay_hide(&app),
        "overlay:openMain" => client::overlay_open_main(&app, &args),
        "overlay:getHotkeyStatus" => client::overlay_get_hotkey_status(),
        "tweaks:get" => client::tweaks_get(&args),
        "tweaks:update" => client::tweaks_update(&args),
        "tweaks:preset" => client::tweaks_preset(&args),
        "tweaks:enableBorderless" => client::tweaks_enable_borderless(&args).await,
        "tweaks:skyCatalog" => client::tweaks_sky_catalog(&args).await,
        "tweaks:applySky" => client::tweaks_apply_sky(&args).await,
        "hud:read" => client::hud_read(&args),
        "hud:save" => client::hud_save(&args),
        "discord:status" => client::discord_status(),
        "discord:test" => client::discord_test(),
        "media:state" => client::media_state().await,
        "media:command" => client::media_command(&args).await,
        "media:openSpotify" => client::media_open_spotify(&args),
        "lyrics:get" => client::lyrics_get(&args).await,
        "social:get" => client::social_get().await,
        "social:send" => client::social_send(&args).await,

        other => Err(format!("Bilinmeyen IPC kanalı: {}", other)),
    }
}
