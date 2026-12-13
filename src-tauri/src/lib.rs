//! Moonweel Launcher v4 — Tauri v2 application shell (1:1 port of `electron/main.ts`).
pub mod bridges;
pub mod hotkeys;
pub mod ipc;
pub mod state;
pub mod windows;

use mw_accounts::ms_auth;
use mw_core::hwid::{machine_hwid, secondary_board_id};
use mw_core::store;
use mw_mc::java::detect_best_java;
use mw_mc::launcher::{get_running_instances, shutdown_all_sessions, warm_launch_environment};
use mw_services::discord_rpc;
use mw_services::media::shutdown_media_controller;
use mw_services::updater;
use serde_json::Value;
use std::sync::atomic::Ordering;
use std::time::Duration;
use tauri::{Emitter, Manager, RunEvent};

#[tauri::command]
async fn ipc(
    app: tauri::AppHandle,
    channel: String,
    args: Vec<Value>,
) -> Result<Value, String> {
    ipc::dispatch(app, channel, args).await
}

pub fn run() {
    let mut builder = tauri::Builder::default();

    if !state::is_capture_mode() {
        builder = builder.plugin(tauri_plugin_single_instance::init(|app, _args, _cwd| {
            if let Some(w) = app.get_webview_window("main") {
                if w.is_minimized().unwrap_or(false) {
                    let _ = w.unminimize();
                }
                let _ = w.show();
                let _ = w.set_focus();
            }
        }));
    }

    let app = builder
        .plugin(tauri_plugin_dialog::init())
        .plugin(tauri_plugin_clipboard_manager::init())
        .plugin(tauri_plugin_global_shortcut::Builder::new().build())
        .setup(|app| {
            let handle = app.handle().clone();
            let _ = state::APP_HANDLE.set(handle.clone());
            let _ = *state::LAUNCHER_STARTED_AT;

            if let Ok(res_dir) = app.path().resource_dir() {
                mw_core::paths::set_resources_dir(res_dir);
            }

            let emit_handle = handle.clone();
            mw_core::events::set_emitter(move |channel, payload| {
                let _ = emit_handle.emit_to("main", channel, payload);
            });

            let cfg = store::load_config();
            // Seamless migration of legacy Electron safeStorage Microsoft tokens -> Windows DPAPI
            let _ = ms_auth::migrate_legacy_microsoft_tokens();

            {
                let mut st = state::STATE.lock();
                st.machine_hwid = machine_hwid(&cfg.install_id);
                st.machine_board_id = secondary_board_id();
            }

            updater::set_update_listener(|st| {
                state::emit_to_main("launcher:update", st);
            });

            windows::create_main_window(&handle)?;

            if !state::is_capture_mode() {
                updater::start_update_scheduler(|| store::snapshot().settings.auto_update);
                hotkeys::register_overlay_hotkey();
                windows::sync_music_hud_window();

                tauri::async_runtime::spawn(async {
                    tokio::time::sleep(Duration::from_millis(900)).await;
                    warm_launch_environment();
                });

                tauri::async_runtime::spawn(async {
                    tokio::time::sleep(Duration::from_millis(1200)).await;
                    let jp = store::snapshot().settings.java_path;
                    let jp_opt = if jp.is_empty() { None } else { Some(jp.as_str()) };
                    let _ = detect_best_java(21, jp_opt, false).await;
                    state::sync_discord_rpc();
                });

                tauri::async_runtime::spawn(async {
                    tokio::time::sleep(Duration::from_millis(1500)).await;
                    bridges::sync_social_bridge_pump();
                });
            }

            Ok(())
        })
        .invoke_handler(tauri::generate_handler![ipc])
        .build(tauri::generate_context!())
        .expect("Moonweel Launcher başlatılamadı");

    app.run(|app_handle, event| match event {
        RunEvent::ExitRequested { api, .. } => {
            if state::QUITTING_NOW.swap(true, Ordering::SeqCst) {
                return;
            }
            api.prevent_exit();

            hotkeys::unregister_all_hotkeys();
            discord_rpc::shutdown();
            windows::destroy_aux_windows(app_handle);
            windows::stop_hud_focus_watcher_tasks();
            bridges::stop_social_bridge_pump();
            state::stop_pending_skin_sync();
            state::stop_auto_reward_claim();
            shutdown_media_controller();
            store::flush_pending_config();
            ms_auth::cancel_microsoft_login();

            let running_empty = get_running_instances().is_empty();
            let auto_update = store::snapshot().settings.auto_update;
            let upd = updater::get_update_state();
            let phase = upd
                .get("phase")
                .and_then(Value::as_str)
                .unwrap_or("")
                .to_string();
            let latest = upd
                .get("latestVersion")
                .and_then(Value::as_str)
                .unwrap_or("")
                .to_string();

            let should_install = !updater::is_update_handed_off()
                && !cfg!(debug_assertions)
                && auto_update
                && running_empty
                && phase == "ready"
                && !updater::recently_failed_to_install(&latest);

            let hwid = state::machine_hwid();
            let app_exit = app_handle.clone();

            tauri::async_runtime::spawn(async move {
                let teardown = async {
                    let s1 = shutdown_all_sessions(&hwid);
                    let s2 = async {
                        if should_install {
                            let _ = updater::install_downloaded_update(false, None).await;
                        }
                    };
                    tokio::join!(s1, s2);
                };
                let _ = tokio::time::timeout(Duration::from_millis(7500), teardown).await;
                app_exit.exit(0);
            });
        }
        RunEvent::Exit => {
            store::flush_pending_config();
            shutdown_media_controller();
        }
        _ => {}
    });
}
