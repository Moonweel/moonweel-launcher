//! Window creation, positioning, transparent HUDs, and Minecraft foreground focus watcher.
use crate::bridges::{
    broadcast_media_update, is_native_bridge_handling_overlays, poll_social_state,
    sync_social_bridge_pump,
};
use crate::state::{
    app_handle, emit_state, emit_to_main, emit_to_window, is_capture_mode, running_instances_parsed,
    DipRect, STATE,
};
use mw_core::store::{self, sanitize_config_for_renderer};
use mw_core::util::open_external;
use mw_services::media::{get_foreground_window_info, get_media_state, shutdown_media_controller};
use serde_json::{json, Value};
use std::collections::HashSet;
use std::time::Duration;
use tauri::window::Color;
use tauri::{
    AppHandle, LogicalPosition, LogicalSize, Manager, Monitor, Position, Size, WebviewUrl,
    WebviewWindow, WebviewWindowBuilder, WindowEvent,
};

fn is_internal_url(url: &tauri::Url) -> bool {
    match url.scheme() {
        "tauri" | "about" | "data" | "blob" => true,
        "http" | "https" => matches!(
            url.host_str(),
            Some("tauri.localhost" | "localhost" | "127.0.0.1")
        ),
        _ => false,
    }
}

fn cursor_physical_pos() -> Option<(i32, i32)> {
    use windows::Win32::Foundation::POINT;
    use windows::Win32::UI::WindowsAndMessaging::GetCursorPos;
    let mut pt = POINT::default();
    unsafe {
        if GetCursorPos(&mut pt).is_ok() {
            return Some((pt.x, pt.y));
        }
    }
    None
}

fn monitor_work_area_dip(mon: &Monitor) -> DipRect {
    let scale = mon.scale_factor().max(0.5);
    let wa = mon.work_area();
    DipRect {
        x: (wa.position.x as f64 / scale).round() as i32,
        y: (wa.position.y as f64 / scale).round() as i32,
        width: (wa.size.width as f64 / scale).round() as i32,
        height: (wa.size.height as f64 / scale).round() as i32,
    }
}

fn display_nearest_cursor(app: &AppHandle) -> DipRect {
    let monitors = app.available_monitors().unwrap_or_default();
    if let Some((cx, cy)) = cursor_physical_pos() {
        for m in &monitors {
            let pos = m.position();
            let sz = m.size();
            let x1 = pos.x;
            let y1 = pos.y;
            let x2 = x1 + sz.width as i32;
            let y2 = y1 + sz.height as i32;
            if cx >= x1 && cx < x2 && cy >= y1 && cy < y2 {
                return monitor_work_area_dip(m);
            }
        }
    }
    if let Ok(Some(primary)) = app.primary_monitor() {
        return monitor_work_area_dip(&primary);
    }
    if let Some(first) = monitors.first() {
        return monitor_work_area_dip(first);
    }
    DipRect { x: 0, y: 0, width: 1280, height: 720 }
}

fn primary_work_area_dip(app: &AppHandle) -> DipRect {
    if let Ok(Some(primary)) = app.primary_monitor() {
        return monitor_work_area_dip(&primary);
    }
    display_nearest_cursor(app)
}

fn screen_to_dip_rect(app: &AppHandle, phys: DipRect) -> DipRect {
    let cx = phys.x + phys.width / 2;
    let cy = phys.y + phys.height / 2;
    let monitors = app.available_monitors().unwrap_or_default();
    let mut scale = app
        .primary_monitor()
        .ok()
        .flatten()
        .map(|m| m.scale_factor())
        .unwrap_or(1.0);
    for m in &monitors {
        let pos = m.position();
        let sz = m.size();
        if cx >= pos.x
            && cx < pos.x + sz.width as i32
            && cy >= pos.y
            && cy < pos.y + sz.height as i32
        {
            scale = m.scale_factor();
            break;
        }
    }
    let scale = scale.max(0.5);
    DipRect {
        x: (phys.x as f64 / scale).round() as i32,
        y: (phys.y as f64 / scale).round() as i32,
        width: (phys.width as f64 / scale).round() as i32,
        height: (phys.height as f64 / scale).round() as i32,
    }
}

fn bounds_changed_enough(a: DipRect, b: DipRect) -> bool {
    (a.x - b.x).abs() >= 2
        || (a.y - b.y).abs() >= 2
        || (a.width - b.width).abs() >= 2
        || (a.height - b.height).abs() >= 2
}

fn window_dip_bounds(win: &WebviewWindow) -> Option<DipRect> {
    let scale = win.scale_factor().ok().unwrap_or(1.0).max(0.5);
    let pos = win.outer_position().ok()?;
    let sz = win.inner_size().ok()?;
    Some(DipRect {
        x: (pos.x as f64 / scale).round() as i32,
        y: (pos.y as f64 / scale).round() as i32,
        width: (sz.width as f64 / scale).round() as i32,
        height: (sz.height as f64 / scale).round() as i32,
    })
}

fn set_window_dip_bounds(win: &WebviewWindow, rect: DipRect) {
    let _ = win.set_position(Position::Logical(LogicalPosition::new(
        rect.x as f64,
        rect.y as f64,
    )));
    let _ = win.set_size(Size::Logical(LogicalSize::new(
        rect.width.max(1) as f64,
        rect.height.max(1) as f64,
    )));
}

/// Show a HUD window without stealing keyboard/mouse focus, pinned to HWND_TOPMOST.
fn show_inactive_topmost(win: &WebviewWindow) {
    use windows::Win32::Foundation::HWND;
    use windows::Win32::UI::WindowsAndMessaging::{
        SetWindowPos, ShowWindow, HWND_TOPMOST, SWP_NOACTIVATE, SWP_NOMOVE, SWP_NOSIZE,
        SW_SHOWNOACTIVATE,
    };
    let _ = win.set_always_on_top(true);
    if let Ok(raw_hwnd) = win.hwnd() {
        let hwnd = HWND(raw_hwnd.0);
        unsafe {
            let _ = ShowWindow(hwnd, SW_SHOWNOACTIVATE);
            let _ = SetWindowPos(
                hwnd,
                HWND_TOPMOST,
                0,
                0,
                0,
                0,
                SWP_NOACTIVATE | SWP_NOMOVE | SWP_NOSIZE,
            );
        }
    } else {
        let _ = win.show();
    }
}

fn lift_topmost(win: &WebviewWindow) {
    use windows::Win32::Foundation::HWND;
    use windows::Win32::UI::WindowsAndMessaging::{
        SetWindowPos, HWND_TOPMOST, SWP_NOACTIVATE, SWP_NOMOVE, SWP_NOSIZE,
    };
    let _ = win.set_always_on_top(true);
    if let Ok(raw_hwnd) = win.hwnd() {
        let hwnd = HWND(raw_hwnd.0);
        unsafe {
            let _ = SetWindowPos(
                hwnd,
                HWND_TOPMOST,
                0,
                0,
                0,
                0,
                SWP_NOACTIVATE | SWP_NOMOVE | SWP_NOSIZE,
            );
        }
    }
}

pub fn create_main_window(app: &AppHandle) -> tauri::Result<WebviewWindow> {
    let capture = is_capture_mode();
    let win = WebviewWindowBuilder::new(app, "main", WebviewUrl::App("index.html".into()))
        .title("Moonweel Launcher")
        .inner_size(1280.0, 780.0)
        .min_inner_size(1024.0, 660.0)
        .decorations(false)
        .center()
        .background_color(Color(8, 11, 19, 255))
        .visible(!capture)
        .on_navigation(|url| {
            if is_internal_url(url) {
                true
            } else {
                if url.scheme() == "https" || url.scheme() == "http" {
                    open_external(url.as_str());
                }
                false
            }
        })
        .build()?;

    let app_for_ev = app.clone();
    let win_for_ev = win.clone();
    let last_max = std::sync::atomic::AtomicBool::new(false);
    win.on_window_event(move |event| match event {
        WindowEvent::Resized(_) => {
            let cur_max = win_for_ev.is_maximized().unwrap_or(false);
            if last_max.swap(cur_max, std::sync::atomic::Ordering::Relaxed) != cur_max {
                emit_state();
            }
        }
        WindowEvent::Destroyed | WindowEvent::CloseRequested { .. } => {
            destroy_aux_windows(&app_for_ev);
            stop_hud_focus_watcher_tasks();
            crate::bridges::stop_social_bridge_pump();
            shutdown_media_controller();
        }
        _ => {}
    });

    Ok(win)
}

pub fn destroy_aux_windows(app: &AppHandle) {
    for label in ["overlay", "musichud", "lyricshud"] {
        if let Some(w) = app.get_webview_window(label) {
            let _ = w.destroy();
        }
    }
}

pub fn show_main_and_navigate(app: &AppHandle, page: Option<&str>, discover_type: Option<&str>) {
    if let Some(main) = app.get_webview_window("main") {
        if main.is_minimized().unwrap_or(false) {
            let _ = main.unminimize();
        }
        let _ = main.show();
        let _ = main.set_focus();
        if let Some(p) = page {
            emit_to_main(
                "launcher:navigate",
                json!({
                    "page": p,
                    "discoverType": discover_type
                }),
            );
        }
    }
}

pub fn is_overlay_visible(app: &AppHandle) -> bool {
    app.get_webview_window("overlay")
        .and_then(|w| w.is_visible().ok())
        .unwrap_or(false)
}

pub fn toggle_overlay_window(app: &AppHandle, force_show: Option<bool>) -> bool {
    if let Some(ov) = app.get_webview_window("overlay") {
        let visible = ov.is_visible().unwrap_or(false);
        if force_show == Some(false) || (force_show.is_none() && visible) {
            let _ = ov.hide();
            sync_music_hud_window();
            sync_social_bridge_pump();
            let cfg = store::snapshot();
            let no_huds = !cfg.settings.music_hud_enabled && !cfg.settings.music_lyrics_enabled;
            if no_huds || mw_mc::launcher::get_running_instances().is_empty() {
                shutdown_media_controller();
            }
            return false;
        }
        let wa = display_nearest_cursor(app);
        let w = 1020.min(wa.width - 24).max(360);
        let h = 646.min(wa.height - 24).max(300);
        let rect = DipRect {
            x: wa.x + (wa.width - w) / 2,
            y: wa.y + (wa.height - h) / 2,
            width: w,
            height: h,
        };
        set_window_dip_bounds(&ov, rect);
        emit_to_window("overlay", "overlay:refresh", Value::Null);
        let _ = ov.set_always_on_top(true);
        let _ = ov.show();
        let _ = ov.set_focus();
        lift_topmost(&ov);
        send_initial_overlay_media();
        sync_music_hud_window();
        sync_social_bridge_pump();
        tauri::async_runtime::spawn(async {
            poll_social_state(true).await;
        });
        return true;
    }

    if force_show == Some(false) {
        return false;
    }

    let wa = display_nearest_cursor(app);
    let w = 1020.min(wa.width - 24).max(360);
    let h = 646.min(wa.height - 24).max(300);
    let x = (wa.x + (wa.width - w) / 2) as f64;
    let y = (wa.y + (wa.height - h) / 2) as f64;

    if let Ok(ov) =
        WebviewWindowBuilder::new(app, "overlay", WebviewUrl::App("index.html?overlay=1".into()))
            .title("Moonweel Panel")
            .position(x, y)
            .inner_size(w as f64, h as f64)
            .resizable(false)
            .minimizable(false)
            .maximizable(false)
            .decorations(false)
            .background_color(Color(11, 18, 34, 255))
            .always_on_top(true)
            .skip_taskbar(true)
            .visible(true)
            .on_navigation(|url| {
                if is_internal_url(url) {
                    true
                } else {
                    if url.scheme() == "https" || url.scheme() == "http" {
                        open_external(url.as_str());
                    }
                    false
                }
            })
            .build()
    {
        ov.on_window_event(|ev| {
            if matches!(ev, WindowEvent::Destroyed) {
                sync_social_bridge_pump();
            }
        });
        let _ = ov.set_focus();
        lift_topmost(&ov);
        send_initial_overlay_media();
        sync_music_hud_window();
        sync_social_bridge_pump();
        tauri::async_runtime::spawn(async {
            poll_social_state(true).await;
        });
        true
    } else {
        false
    }
}

fn send_initial_overlay_media() {
    let want_spot = store::snapshot().settings.music_spotify_only;
    let cached = {
        let st = STATE.lock();
        if st.last_native_snap_spotify_only == want_spot {
            st.last_native_snap
                .as_ref()
                .filter(|s| s.get("hasSession").and_then(Value::as_bool).unwrap_or(false))
                .cloned()
        } else {
            None
        }
    };
    if let Some(snap) = cached {
        emit_to_window("overlay", "media:update", snap);
    }
    tauri::async_runtime::spawn(async move {
        let snap = get_media_state(want_spot).await;
        broadcast_media_update(snap);
    });
}

fn get_hud_anchor_rect(app: &AppHandle) -> DipRect {
    if let Some(r) = STATE.lock().last_mc_client_rect {
        if r.width >= 360 && r.height >= 200 {
            return r;
        }
    }
    let wa = primary_work_area_dip(app);
    DipRect {
        x: wa.x,
        y: wa.y + 30,
        width: wa.width,
        height: (wa.height - 30).max(200),
    }
}

pub fn compute_lyrics_hud_bounds(app: &AppHandle, pos: &str) -> DipRect {
    let anchor = get_hud_anchor_rect(app);
    let wide = anchor.width >= 1260;
    let w = if wide {
        640.min(anchor.width - 660)
    } else {
        720.min(anchor.width - 48).max(260)
    };
    let h = 84;
    let bx = anchor.x + (anchor.width - w) / 2;
    if pos == "mid" {
        return DipRect { x: bx, y: anchor.y + 148, width: w, height: h };
    }
    if pos == "bottom" {
        return DipRect { x: bx, y: anchor.y + anchor.height - h - 86, width: w, height: h };
    }
    let top_y = if wide { anchor.y + 56 } else { anchor.y + 92 };
    DipRect { x: bx, y: top_y, width: w, height: h }
}

pub fn compute_music_hud_bounds(app: &AppHandle, corner: &str) -> DipRect {
    let anchor = get_hud_anchor_rect(app);
    let w = 308.min((anchor.width - 24).max(240));
    let h = 72;
    let pad = 12;
    match corner {
        "top-left" => DipRect { x: anchor.x + pad, y: anchor.y + pad, width: w, height: h },
        "bottom-left" => DipRect {
            x: anchor.x + pad,
            y: anchor.y + anchor.height - h - pad,
            width: w,
            height: h,
        },
        "bottom-right" => DipRect {
            x: anchor.x + anchor.width - w - pad,
            y: anchor.y + anchor.height - h - pad,
            width: w,
            height: h,
        },
        _ => DipRect {
            x: anchor.x + anchor.width - w - pad,
            y: anchor.y + pad,
            width: w,
            height: h,
        },
    }
}

pub fn stop_hud_focus_watcher_tasks() {
    let mut st = STATE.lock();
    if let Some(h) = st.hud_focus_task.take() {
        h.abort();
    }
    if let Some(h) = st.hud_relift_task.take() {
        h.abort();
    }
    st.mc_foreground_active = false;
    st.last_mc_client_rect = None;
}

pub fn sync_hud_focus_watcher() {
    let running = running_instances_parsed();
    let cfg = store::snapshot();
    let any_hud_on = cfg.settings.music_hud_enabled || cfg.settings.music_lyrics_enabled;
    if running.is_empty() || !any_hud_on || is_native_bridge_handling_overlays() {
        stop_hud_focus_watcher_tasks();
        return;
    }

    let mut st = STATE.lock();
    if st.hud_focus_task.is_some() {
        return;
    }

    let handle = tauri::async_runtime::spawn(async {
        let mut zero_fg_streak: u32 = 0;
        let my_pid = std::process::id();
        let mut iv = tokio::time::interval(Duration::from_millis(350));
        loop {
            iv.tick().await;
            let live = running_instances_parsed();
            if live.is_empty() || is_native_bridge_handling_overlays() {
                stop_hud_focus_watcher_tasks();
                sync_music_hud_window();
                sync_lyrics_hud_window();
                return;
            }
            let Some(info) = get_foreground_window_info().await else {
                continue;
            };
            let fg_pid = info.get("fgPid").and_then(Value::as_u64).unwrap_or(0) as u32;
            if fg_pid == 0 {
                zero_fg_streak += 1;
                if zero_fg_streak < 2 {
                    continue;
                }
            } else {
                zero_fg_streak = 0;
            }
            let mc_pids: HashSet<u32> = live.iter().filter_map(|r| r.pid).collect();
            let is_mc = mc_pids.contains(&fg_pid);
            let overlay_visible = app_handle().map(|a| is_overlay_visible(&a)).unwrap_or(false);

            let mut rect_moved = false;
            if is_mc {
                if let Some(r) = info.get("fgRect").and_then(Value::as_object) {
                    let phys = DipRect {
                        x: r.get("x").and_then(Value::as_i64).unwrap_or(0) as i32,
                        y: r.get("y").and_then(Value::as_i64).unwrap_or(0) as i32,
                        width: r.get("width").and_then(Value::as_i64).unwrap_or(0) as i32,
                        height: r.get("height").and_then(Value::as_i64).unwrap_or(0) as i32,
                    };
                    let dip = app_handle()
                        .map(|a| screen_to_dip_rect(&a, phys))
                        .unwrap_or(phys);
                    if dip.width >= 360 && dip.height >= 200 {
                        let mut st = STATE.lock();
                        rect_moved = st
                            .last_mc_client_rect
                            .map(|prev| bounds_changed_enough(prev, dip))
                            .unwrap_or(true);
                        st.last_mc_client_rect = Some(dip);
                    }
                }
            }

            let next_active = is_mc || (overlay_visible && fg_pid == my_pid);
            let changed = {
                let mut st = STATE.lock();
                if next_active != st.mc_foreground_active || rect_moved {
                    st.mc_foreground_active = next_active;
                    true
                } else {
                    false
                }
            };

            if changed {
                sync_music_hud_window();
                sync_lyrics_hud_window();
                if is_mc && rect_moved {
                    let mut st = STATE.lock();
                    if let Some(prev) = st.hud_relift_task.take() {
                        prev.abort();
                    }
                    st.hud_relift_task = Some(tauri::async_runtime::spawn(async {
                        tokio::time::sleep(Duration::from_millis(450)).await;
                        if !STATE.lock().mc_foreground_active {
                            return;
                        }
                        if let Some(app) = app_handle() {
                            for label in ["lyricshud", "musichud"] {
                                if let Some(w) = app.get_webview_window(label) {
                                    if w.is_visible().unwrap_or(false) {
                                        lift_topmost(&w);
                                    }
                                }
                            }
                        }
                    }));
                }
            }
        }
    });
    st.hud_focus_task = Some(handle);
}

pub fn sync_lyrics_hud_window() {
    if is_capture_mode() {
        return;
    }
    let Some(app) = app_handle() else { return };
    let cfg = store::snapshot();
    let enabled = cfg.settings.music_lyrics_enabled;
    let has_running = !mw_mc::launcher::get_running_instances().is_empty();
    if !enabled || !has_running || is_native_bridge_handling_overlays() {
        if let Some(w) = app.get_webview_window("lyricshud") {
            let _ = w.destroy();
        }
        return;
    }

    let visible_now = STATE.lock().mc_foreground_active;
    let pos = if cfg.settings.music_lyrics_position.is_empty() {
        "top"
    } else {
        cfg.settings.music_lyrics_position.as_str()
    };
    let bounds = compute_lyrics_hud_bounds(&app, pos);

    if let Some(w) = app.get_webview_window("lyricshud") {
        if !visible_now {
            if w.is_visible().unwrap_or(false) {
                let _ = w.hide();
            }
            return;
        }
        if window_dip_bounds(&w)
            .map(|cur| bounds_changed_enough(cur, bounds))
            .unwrap_or(true)
        {
            set_window_dip_bounds(&w, bounds);
        }
        let _ = w.set_ignore_cursor_events(true);
        show_inactive_topmost(&w);
        return;
    }

    if !visible_now {
        return;
    }

    if let Ok(w) = WebviewWindowBuilder::new(
        &app,
        "lyricshud",
        WebviewUrl::App("index.html?lyricshud=1".into()),
    )
    .position(bounds.x as f64, bounds.y as f64)
    .inner_size(bounds.width as f64, bounds.height as f64)
    .decorations(false)
    .transparent(true)
    .shadow(false)
    .background_color(Color(0, 0, 0, 0))
    .resizable(false)
    .minimizable(false)
    .maximizable(false)
    .focusable(false)
    .always_on_top(true)
    .skip_taskbar(true)
    .visible(false)
    .build()
    {
        let _ = w.set_ignore_cursor_events(true);
        if STATE.lock().mc_foreground_active {
            show_inactive_topmost(&w);
        }
    }
}

pub fn sync_music_hud_window() {
    if is_capture_mode() {
        return;
    }
    let Some(app) = app_handle() else { return };
    let cfg = store::snapshot();
    let enabled = cfg.settings.music_hud_enabled;
    let overlay_visible = is_overlay_visible(&app);
    let has_running = !mw_mc::launcher::get_running_instances().is_empty();

    if !enabled || (!has_running && !overlay_visible) || is_native_bridge_handling_overlays() {
        if let Some(w) = app.get_webview_window("musichud") {
            let _ = w.destroy();
        }
        if !overlay_visible && app.get_webview_window("lyricshud").is_none() && !has_running {
            shutdown_media_controller();
        }
        return;
    }

    let visible_now = STATE.lock().mc_foreground_active || overlay_visible;
    let corner = if cfg.settings.music_hud_corner.is_empty() {
        "top-right"
    } else {
        cfg.settings.music_hud_corner.as_str()
    };
    let interactive = cfg.settings.music_hud_interactive;
    let bounds = compute_music_hud_bounds(&app, corner);

    if let Some(w) = app.get_webview_window("musichud") {
        if !visible_now {
            if w.is_visible().unwrap_or(false) {
                let _ = w.hide();
            }
            return;
        }
        if window_dip_bounds(&w)
            .map(|cur| bounds_changed_enough(cur, bounds))
            .unwrap_or(true)
        {
            set_window_dip_bounds(&w, bounds);
        }
        let _ = w.set_ignore_cursor_events(!interactive);
        emit_to_window(
            "musichud",
            "launcher:state",
            json!({ "config": sanitize_config_for_renderer(&cfg) }),
        );
        show_inactive_topmost(&w);
        return;
    }

    if !visible_now {
        return;
    }

    if let Ok(w) = WebviewWindowBuilder::new(
        &app,
        "musichud",
        WebviewUrl::App("index.html?musichud=1".into()),
    )
    .position(bounds.x as f64, bounds.y as f64)
    .inner_size(bounds.width as f64, bounds.height as f64)
    .decorations(false)
    .transparent(true)
    .shadow(false)
    .background_color(Color(0, 0, 0, 0))
    .resizable(false)
    .minimizable(false)
    .maximizable(false)
    .focusable(false)
    .always_on_top(true)
    .skip_taskbar(true)
    .visible(false)
    .build()
    {
        let _ = w.set_ignore_cursor_events(!interactive);
        if STATE.lock().mc_foreground_active || is_overlay_visible(&app) {
            show_inactive_topmost(&w);
        }
    }
}
