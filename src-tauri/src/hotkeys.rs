//! Global overlay shortcut registration with automatic native-client hibernation.
use crate::bridges::is_native_client_menu_running;
use crate::state::{app_handle, is_capture_mode, STATE};
use mw_core::store;
use tauri_plugin_global_shortcut::{Code, GlobalShortcutExt, Modifiers, Shortcut, ShortcutState};

pub const VALID_HOTKEYS: &[&str] = &[
    "F8",
    "F9",
    "Insert",
    "CommandOrControl+Shift+M",
    "Alt+M",
    "off",
];

pub fn is_valid_hotkey(hk: &str) -> bool {
    VALID_HOTKEYS.contains(&hk)
}

fn parse_overlay_shortcut(hk: &str) -> Option<Shortcut> {
    match hk {
        "F8" => Some(Shortcut::new(None, Code::F8)),
        "F9" => Some(Shortcut::new(None, Code::F9)),
        "Insert" => Some(Shortcut::new(None, Code::Insert)),
        "CommandOrControl+Shift+M" => {
            Some(Shortcut::new(Some(Modifiers::CONTROL | Modifiers::SHIFT), Code::KeyM))
        }
        "Alt+M" => Some(Shortcut::new(Some(Modifiers::ALT), Code::KeyM)),
        _ => None,
    }
}

pub fn unregister_all_hotkeys() {
    if let Some(app) = app_handle() {
        let _ = app.global_shortcut().unregister_all();
    }
    STATE.lock().overlay_hotkey_registered = false;
}

pub fn register_overlay_hotkey() {
    unregister_all_hotkeys();
    if is_capture_mode() {
        return;
    }
    // Hibernate global shortcut while native OpenGL bridge client menu is active (true F11 fullscreen)
    if is_native_client_menu_running() {
        return;
    }
    let cfg = store::snapshot();
    let hk = if cfg.settings.overlay_hotkey.is_empty() {
        "F9".to_string()
    } else {
        cfg.settings.overlay_hotkey.clone()
    };
    if hk == "off" || !is_valid_hotkey(&hk) {
        return;
    }
    let Some(shortcut) = parse_overlay_shortcut(&hk) else {
        return;
    };
    let Some(app) = app_handle() else {
        return;
    };
    let registered = app
        .global_shortcut()
        .on_shortcut(shortcut, |app_ref, _sc, event| {
            if event.state == ShortcutState::Pressed {
                crate::windows::toggle_overlay_window(app_ref, None);
            }
        })
        .is_ok();
    STATE.lock().overlay_hotkey_registered = registered;
}
