//! Native Minecraft bridge file pumps (media, lyrics, album art, sky catalog/thumbs,
//! social TAB/chat, client actions drain, chat outbox drain), HUD config JSON, and image helpers.
use crate::state::{
    app_handle, emit_state, emit_to_main, emit_to_window, is_capture_mode, machine_hwid,
    running_instances_parsed, SocialMode, STATE, USERNAME_RE,
};
use base64::engine::general_purpose::STANDARD as B64;
use base64::Engine;
use image::imageops::FilterType;
use image::ImageEncoder;
use mw_core::api::{self, LauncherChatMessage};
use mw_core::paths::instance_dir;
use mw_core::store::{self, ensure_instance_structure};
use mw_core::util::{http, open_path, write_file_atomic};
use mw_core::{now_ms, now_secs, APP_VERSION};
use mw_mc::modrinth::install_modrinth_project;
use mw_services::lyrics::fetch_synced_lyrics;
use mw_services::media::{get_media_state, run_media_command, shutdown_media_controller};
use mw_tweaks::game_tweaks::{
    apply_custom_sky_pack_opts, has_native_bridge_overlay, has_native_client_menu, is_bridge_live,
    is_skyboxify_installed, read_game_tweaks, try_fetch_sky_catalog,
};
use serde_json::{json, Map, Value};
use std::collections::HashSet;
use std::fs;
use std::path::{Path, PathBuf};
use std::time::Duration;
use tauri::Manager;

// -----------------------------------------------------------------------------
// Image decoding / resizing helpers (album art, sky thumbnails, screenshots)
// -----------------------------------------------------------------------------

pub fn decode_data_url_bytes(data_url: &str) -> Option<Vec<u8>> {
    let comma = data_url.find(',')?;
    let header = &data_url[..comma];
    if !header.to_ascii_lowercase().contains(";base64") {
        return None;
    }
    let cleaned: String = data_url[comma + 1..]
        .chars()
        .filter(|c| !c.is_whitespace())
        .collect();
    B64.decode(cleaned.as_bytes()).ok()
}

pub fn resize_bytes_to_png(raw: &[u8], w: u32, h: u32) -> Option<Vec<u8>> {
    let img = image::load_from_memory(raw).ok()?;
    let resized = img.resize_exact(w, h, FilterType::Triangle).to_rgba8();
    let mut out = Vec::new();
    image::codecs::png::PngEncoder::new(&mut out)
        .write_image(resized.as_raw(), w, h, image::ExtendedColorType::Rgba8)
        .ok()?;
    Some(out)
}

pub fn screenshot_thumbnail_data_url(path: &Path) -> Option<String> {
    let bytes = fs::read(path).ok()?;
    let img = image::load_from_memory(&bytes).ok()?;
    let thumb = if img.width() > 420 {
        let new_h = ((img.height() as u64 * 420) / img.width().max(1) as u64).max(1) as u32;
        img.resize(420, new_h, FilterType::Triangle)
    } else {
        img
    };
    let rgb = thumb.to_rgb8();
    let mut out = Vec::new();
    let mut enc = image::codecs::jpeg::JpegEncoder::new_with_quality(&mut out, 78);
    if enc
        .encode(
            rgb.as_raw(),
            rgb.width(),
            rgb.height(),
            image::ExtendedColorType::Rgb8,
        )
        .is_ok()
    {
        return Some(format!("data:image/jpeg;base64,{}", B64.encode(&out)));
    }
    None
}

fn write_atomic_safe(target: &Path, data: &[u8]) {
    let _ = write_file_atomic(target, data, false);
}

// -----------------------------------------------------------------------------
// Native bridge detection
// -----------------------------------------------------------------------------

pub fn get_native_bridge_instance_dirs() -> Vec<PathBuf> {
    let mut dirs: Vec<PathBuf> = Vec::new();
    for r in running_instances_parsed() {
        let dir = instance_dir(&r.profile_id);
        if has_native_bridge_overlay(&dir, r.pid) && !dirs.contains(&dir) {
            dirs.push(dir);
        }
    }
    dirs
}

pub fn is_native_bridge_handling_overlays() -> bool {
    let live = running_instances_parsed();
    if live.is_empty() {
        return false;
    }
    live.iter()
        .all(|r| has_native_bridge_overlay(&instance_dir(&r.profile_id), r.pid))
}

pub fn is_native_client_menu_running() -> bool {
    let live = running_instances_parsed();
    if live.is_empty() {
        return false;
    }
    live.iter()
        .any(|r| has_native_client_menu(&instance_dir(&r.profile_id), r.pid))
}

// -----------------------------------------------------------------------------
// Native media + lyrics + album art bridge
// -----------------------------------------------------------------------------

pub fn push_native_media_snapshot(snap: Option<Value>, force: bool) {
    let dirs = get_native_bridge_instance_dirs();
    if dirs.is_empty() {
        return;
    }
    let s = {
        let mut st = STATE.lock();
        if let Some(ref incoming) = snap {
            st.last_native_snap = Some(incoming.clone());
        }
        snap.or_else(|| st.last_native_snap.clone())
    };
    let cfg = store::snapshot();
    let now = now_ms();

    let hud_enabled = cfg.settings.music_hud_enabled;
    let hud_corner = if cfg.settings.music_hud_corner.is_empty() {
        "top-right".to_string()
    } else {
        cfg.settings.music_hud_corner.clone()
    };
    let lyrics_enabled = cfg.settings.music_lyrics_enabled;
    let lyrics_mode = if cfg.settings.music_lyrics_mode == "2d" {
        "2d"
    } else {
        "3d"
    };
    let raw_lp = if cfg.settings.music_lyrics_position.is_empty() {
        "side"
    } else {
        cfg.settings.music_lyrics_position.as_str()
    };
    let lyrics_pos = match raw_lp {
        "front" | "bottom" => "front",
        "sky" | "top" => "sky",
        _ => "side",
    };
    let lyrics_offset_ms = cfg.settings.music_lyrics_offset_ms.clamp(-3000, 3000);
    let overlay_hotkey = {
        let t = cfg.settings.overlay_hotkey.trim();
        if t.is_empty() { "F9".to_string() } else { t.to_string() }
    };

    let s_ref = s.as_ref();
    let title = s_ref
        .and_then(|v| v.get("title"))
        .and_then(Value::as_str)
        .unwrap_or("")
        .trim()
        .to_string();
    let artist = s_ref
        .and_then(|v| v.get("artist"))
        .and_then(Value::as_str)
        .unwrap_or("")
        .trim()
        .to_string();
    let album = s_ref
        .and_then(|v| v.get("album"))
        .and_then(Value::as_str)
        .unwrap_or("")
        .trim()
        .to_string();
    let has_session = s_ref
        .and_then(|v| v.get("hasSession"))
        .and_then(Value::as_bool)
        .unwrap_or(false);
    let has_track = has_session && (!title.is_empty() || !artist.is_empty());
    let status = s_ref
        .and_then(|v| v.get("status"))
        .and_then(Value::as_str)
        .unwrap_or("");
    let playing = has_track && status == "playing";
    let duration_ms = s_ref
        .and_then(|v| v.get("durationMs"))
        .and_then(Value::as_f64)
        .unwrap_or(0.0)
        .max(0.0) as i64;
    let position_ms = s_ref
        .and_then(|v| v.get("positionMs"))
        .and_then(Value::as_f64)
        .unwrap_or(0.0)
        .max(0.0) as i64;
    let rate = s_ref
        .and_then(|v| v.get("playbackRate"))
        .and_then(Value::as_f64)
        .filter(|r| *r > 0.1 && *r <= 4.0)
        .unwrap_or(1.0);
    let max_drift = if duration_ms > 0 { duration_ms } else { 6 * 3_600_000 };
    let s_now_ms = s_ref
        .and_then(|v| v.get("nowMs"))
        .and_then(Value::as_f64)
        .unwrap_or(now as f64);
    let s_last_upd = s_ref
        .and_then(|v| v.get("lastUpdatedMs"))
        .and_then(Value::as_f64)
        .unwrap_or(now as f64);
    let raw_drift = s_now_ms - s_last_upd;
    let sync_drift = if playing && raw_drift.is_finite() {
        (raw_drift.round() as i64).clamp(0, max_drift)
    } else {
        0
    };
    let anchor_ms = now - sync_drift;
    let effective_origin = if playing {
        anchor_ms - ((position_ms as f64 / rate).round() as i64)
    } else {
        position_ms
    };

    // Fetch synced lyrics once per track/duration bucket change
    let dur_bucket = if duration_ms > 10_000 {
        ((duration_ms as f64) / 2000.0).round() as i64
    } else {
        0
    };
    let lyrics_key = if lyrics_enabled && has_track && !title.is_empty() {
        format!("{}|{}|{}", title.to_lowercase(), artist.to_lowercase(), dur_bucket)
    } else {
        String::new()
    };

    let fetch_lyrics_req: Option<String> = {
        let mut st = STATE.lock();
        if lyrics_key != st.last_native_lyrics_key {
            st.last_native_lyrics_key = lyrics_key.clone();
            st.last_native_lyrics_lines.clear();
            if !lyrics_key.is_empty() {
                Some(lyrics_key.clone())
            } else {
                None
            }
        } else {
            None
        }
    };

    if let Some(req_key) = fetch_lyrics_req {
        let t_clone = title.clone();
        let a_clone = artist.clone();
        let al_clone = album.clone();
        let dur_sec = (duration_ms > 0).then(|| duration_ms as f64 / 1000.0);
        tauri::async_runtime::spawn(async move {
            let mut params = json!({
                "title": t_clone,
                "artist": a_clone,
                "album": al_clone
            });
            if let Some(d) = dur_sec {
                params["durationSec"] = json!(d);
            }
            let res = fetch_synced_lyrics(&params).await;
            let mapped: Vec<Value> = if res.get("found").and_then(Value::as_bool).unwrap_or(false) {
                res.get("lines")
                    .and_then(Value::as_array)
                    .map(|arr| {
                        arr.iter()
                            .map(|l| {
                                let t = l
                                    .get("timeMs")
                                    .and_then(Value::as_f64)
                                    .unwrap_or(0.0)
                                    .round()
                                    .max(0.0) as i64;
                                let s_txt = l.get("text").and_then(Value::as_str).unwrap_or("");
                                let mut obj = json!({ "t": t, "s": s_txt });
                                if let Some(words) = l.get("words").and_then(Value::as_array) {
                                    if words.len() >= 2 {
                                        let w_mapped: Vec<Value> = words
                                            .iter()
                                            .map(|wd| {
                                                let wt = wd
                                                    .get("timeMs")
                                                    .and_then(Value::as_f64)
                                                    .unwrap_or(0.0)
                                                    .round()
                                                    .max(0.0)
                                                    as i64;
                                                let ws = wd
                                                    .get("text")
                                                    .and_then(Value::as_str)
                                                    .unwrap_or("");
                                                json!({ "t": wt, "s": ws })
                                            })
                                            .collect();
                                        obj["w"] = Value::Array(w_mapped);
                                    }
                                }
                                obj
                            })
                            .collect()
                    })
                    .unwrap_or_default()
            } else {
                Vec::new()
            };
            let should_push = {
                let mut st = STATE.lock();
                if st.last_native_lyrics_key == req_key {
                    st.last_native_lyrics_lines = mapped;
                    true
                } else {
                    false
                }
            };
            if should_push {
                push_native_media_snapshot(None, true);
            }
        });
    }

    // Decode album art to 64x64 PNG only when artwork key changes
    let art_data_url = s_ref
        .and_then(|v| v.get("artDataUrl"))
        .and_then(Value::as_str)
        .unwrap_or("");
    let art_key = if has_track && !art_data_url.is_empty() {
        s_ref
            .and_then(|v| v.get("artKey"))
            .and_then(Value::as_str)
            .filter(|k| !k.is_empty())
            .map(|k| k.to_string())
            .unwrap_or_else(|| art_data_url.chars().take(64).collect())
    } else {
        String::new()
    };

    let need_art_decode = {
        let st = STATE.lock();
        art_key != st.last_native_art_key
    };

    let mut art_changed = false;
    if need_art_decode {
        let decoded = if art_key.is_empty() {
            None
        } else {
            decode_data_url_bytes(art_data_url).and_then(|raw| resize_bytes_to_png(&raw, 64, 64))
        };
        let mut st = STATE.lock();
        st.last_native_art_key = art_key.clone();
        if art_key.is_empty() {
            st.last_native_art_png = None;
            st.native_art_seq = 0;
        } else if let Some(png) = decoded {
            st.last_native_art_png = Some(png);
            st.native_art_seq += 1;
            art_changed = true;
        }
    }

    let is_spotify = s_ref
        .and_then(|v| v.get("isSpotify"))
        .and_then(Value::as_bool)
        .unwrap_or(false);
    let app_label = s_ref
        .and_then(|v| v.get("appLabel"))
        .and_then(Value::as_str)
        .unwrap_or("");
    let accent_raw = s_ref
        .and_then(|v| v.get("accentColor"))
        .and_then(Value::as_str)
        .unwrap_or("");
    let accent = if !accent_raw.is_empty() {
        accent_raw
    } else if is_spotify {
        "#1db954"
    } else {
        "#38bdf8"
    };

    let (payload, art_seq, art_png) = {
        let mut st = STATE.lock();
        let sig = json!([
            hud_enabled,
            hud_corner,
            lyrics_enabled,
            lyrics_mode,
            lyrics_pos,
            lyrics_offset_ms,
            overlay_hotkey,
            has_track,
            playing,
            is_spotify,
            app_label,
            title,
            artist,
            accent_raw,
            duration_ms,
            rate,
            st.native_art_seq,
            st.last_native_lyrics_key,
            st.last_native_lyrics_lines.len()
        ])
        .to_string();
        let timeline_jumped = (effective_origin - st.last_native_expected_anchor).abs() > 280;
        if !force
            && !art_changed
            && !timeline_jumped
            && sig == st.last_native_sig
            && now - st.last_native_written_at < 10_000
        {
            return;
        }
        st.last_native_sig = sig;
        st.last_native_expected_anchor = effective_origin;
        st.last_native_written_at = now;
        st.native_media_seq += 1;

        let payload = json!({
            "seq": st.native_media_seq,
            "ts": now,
            "hudEnabled": hud_enabled,
            "hudCorner": hud_corner,
            "lyricsEnabled": lyrics_enabled,
            "lyricsMode": lyrics_mode,
            "lyricsPos": lyrics_pos,
            "lyricsOffsetMs": lyrics_offset_ms,
            "hotkey": overlay_hotkey,
            "hasTrack": has_track,
            "playing": playing,
            "isSpotify": is_spotify,
            "appLabel": if app_label.is_empty() { "Spotify" } else { app_label },
            "title": title,
            "artist": artist,
            "accent": accent,
            "positionMs": position_ms,
            "durationMs": duration_ms,
            "anchorMs": anchor_ms,
            "rate": rate,
            "artSeq": st.native_art_seq,
            "lines": if lyrics_enabled { st.last_native_lyrics_lines.clone() } else { Vec::new() }
        })
        .to_string();

        (payload, st.native_art_seq, st.last_native_art_png.clone())
    };

    for dir in dirs {
        let cfg_dir = dir.join("config");
        let _ = fs::create_dir_all(&cfg_dir);
        let art_path = cfg_dir.join("moonweel-album-art.png");
        if art_seq > 0 {
            if let Some(ref png) = art_png {
                if art_changed || !art_path.exists() {
                    write_atomic_safe(&art_path, png);
                }
            }
        }
        write_atomic_safe(&cfg_dir.join("moonweel-media-live.json"), payload.as_bytes());
    }
}

pub fn sync_native_media_pump() {
    let dirs = get_native_bridge_instance_dirs();
    let cfg = store::snapshot();
    let any_hud_on = cfg.settings.music_hud_enabled
        || cfg.settings.music_lyrics_enabled
        || is_native_client_menu_running();

    if dirs.is_empty() {
        let mut st = STATE.lock();
        if let Some(h) = st.native_media_task.take() {
            h.abort();
        }
        return;
    }

    if !any_hud_on {
        {
            let mut st = STATE.lock();
            if let Some(h) = st.native_media_task.take() {
                h.abort();
            }
        }
        push_native_media_snapshot(None, true);
        let ov_vis = app_handle()
            .map(|a| crate::windows::is_overlay_visible(&a))
            .unwrap_or(false);
        if !ov_vis {
            shutdown_media_controller();
        }
        return;
    }

    push_native_media_snapshot(None, true);

    let mut st = STATE.lock();
    if st.native_media_task.is_none() {
        st.native_media_task = Some(tauri::async_runtime::spawn(async {
            let mut first = true;
            let mut iv = tokio::time::interval(Duration::from_millis(1800));
            loop {
                iv.tick().await;
                if !first && !is_native_bridge_handling_overlays() {
                    crate::windows::sync_hud_focus_watcher();
                    crate::windows::sync_music_hud_window();
                    crate::windows::sync_lyrics_hud_window();
                }
                first = false;
                let want_spot = store::snapshot().settings.music_spotify_only;
                let snap = get_media_state(want_spot).await;
                if snap.is_object() {
                    if snap.get("hasSession").and_then(Value::as_bool).unwrap_or(false) {
                        let mut st = STATE.lock();
                        st.last_native_snap = Some(snap.clone());
                        st.last_native_snap_spotify_only = want_spot;
                        st.last_native_snap_at = now_ms();
                    }
                    push_native_media_snapshot(Some(snap.clone()), false);
                    if let Some(app) = app_handle() {
                        if crate::windows::is_overlay_visible(&app) {
                            emit_to_window("overlay", "media:update", snap);
                        }
                    }
                }
            }
        }));
    }
}

pub fn broadcast_media_update(snap: Value) {
    if snap.get("hasSession").and_then(Value::as_bool).unwrap_or(false) {
        let want_spot = store::snapshot().settings.music_spotify_only;
        let mut st = STATE.lock();
        st.last_native_snap = Some(snap.clone());
        st.last_native_snap_spotify_only = want_spot;
        st.last_native_snap_at = now_ms();
    }
    push_native_media_snapshot(Some(snap.clone()), true);
    if let Some(app) = app_handle() {
        for label in ["overlay", "musichud", "lyricshud"] {
            if let Some(w) = app.get_webview_window(label) {
                if w.is_visible().unwrap_or(false) {
                    emit_to_window(label, "media:update", snap.clone());
                }
            }
        }
    }
}

// -----------------------------------------------------------------------------
// Social bridge (TAB badge, nametag, global chat)
// -----------------------------------------------------------------------------

pub fn read_current_mc_server() -> String {
    for r in running_instances_parsed() {
        let p = instance_dir(&r.profile_id)
            .join("config")
            .join("moonweel-server-now.txt");
        if let Ok(raw) = fs::read_to_string(&p) {
            let txt: String = raw.trim().chars().take(36).collect();
            if !txt.is_empty() {
                return txt;
            }
        }
    }
    String::new()
}

pub fn write_social_bridge_files(force: bool) {
    let running = running_instances_parsed();
    if running.is_empty() {
        return;
    }
    let mut dirs: Vec<PathBuf> = running
        .iter()
        .map(|r| instance_dir(&r.profile_id))
        .collect::<HashSet<_>>()
        .into_iter()
        .collect();
    dirs.sort();

    let cfg = store::snapshot();
    let self_name = running
        .first()
        .map(|r| r.username.as_str())
        .filter(|s| !s.is_empty())
        .unwrap_or(&cfg.active_username)
        .trim()
        .to_string();

    let payload = {
        let mut st = STATE.lock();
        let start = st.social_messages.len().saturating_sub(25);
        let inbox: Vec<Value> = st.social_messages[start..]
            .iter()
            .map(|m| json!({ "id": m.id, "u": m.username, "s": m.server, "t": m.text }))
            .collect();
        let payload = json!({
            "self": self_name,
            "showTabBadge": cfg.settings.social_tab_badge,
            "showSelfNametag": cfg.settings.social_self_nametag,
            "echoChat": cfg.settings.social_chat_echo,
            "winterSnow": cfg.settings.winter_snow_in_game,
            "users": st.social_online_users,
            "inbox": inbox
        })
        .to_string();
        let dir_sig: Vec<String> = dirs.iter().map(|d| d.to_string_lossy().to_string()).collect();
        let sig = format!("{}::{}", dir_sig.join("|"), payload);
        if !force && sig == st.last_social_file_sig {
            return;
        }
        st.last_social_file_sig = sig;
        payload
    };

    for dir in dirs {
        let cfg_dir = dir.join("config");
        let _ = fs::create_dir_all(&cfg_dir);
        write_atomic_safe(&cfg_dir.join("moonweel-social.json"), payload.as_bytes());
    }
}

pub fn broadcast_social_update(new_count: usize, notify_main: bool) {
    let cfg = store::snapshot();
    let (active_count, users, messages, current_server) = {
        let st = STATE.lock();
        (
            st.social_active_count,
            st.social_online_users.clone(),
            st.social_messages.clone(),
            st.social_current_server.clone(),
        )
    };

    if let Some(app) = app_handle() {
        if crate::windows::is_overlay_visible(&app) {
            emit_to_window(
                "overlay",
                "social:update",
                json!({
                    "activeLaunchers": active_count,
                    "users": users,
                    "messages": messages,
                    "currentServer": current_server,
                    "tabBadge": cfg.settings.social_tab_badge,
                    "selfNametag": cfg.settings.social_self_nametag,
                    "chatEcho": cfg.settings.social_chat_echo,
                    "winterSnow": cfg.settings.winter_snow_in_game,
                    "newCount": new_count
                }),
            );
        }
    }

    if notify_main {
        emit_to_main(
            "social:update",
            json!({
                "activeLaunchers": active_count,
                "users": users,
                "currentServer": current_server
            }),
        );
    }
}

pub fn append_social_messages(incoming: &[Value]) -> usize {
    if incoming.is_empty() {
        return 0;
    }
    let mut st = STATE.lock();
    let mut seen: HashSet<i64> = st.social_messages.iter().map(|m| m.id).collect();
    let mut added = 0;
    for v in incoming {
        let Some(id) = v.get("id").and_then(Value::as_i64) else {
            continue;
        };
        let username = v
            .get("username")
            .and_then(Value::as_str)
            .unwrap_or("")
            .to_string();
        let text = v.get("text").and_then(Value::as_str).unwrap_or("").to_string();
        if username.is_empty() || text.is_empty() {
            continue;
        }
        if id > st.last_social_chat_id {
            st.last_social_chat_id = id;
        }
        if seen.contains(&id) {
            continue;
        }
        seen.insert(id);
        let server: String = v
            .get("server")
            .and_then(Value::as_str)
            .unwrap_or("")
            .chars()
            .take(36)
            .collect();
        let ts = v
            .get("ts")
            .and_then(Value::as_i64)
            .unwrap_or_else(now_secs);
        st.social_messages.push(LauncherChatMessage {
            id,
            username: username.chars().take(20).collect(),
            server,
            text: text.chars().take(320).collect(),
            ts,
        });
        added += 1;
    }
    if st.social_messages.len() > 80 {
        let drain_n = st.social_messages.len() - 80;
        st.social_messages.drain(..drain_n);
    }
    added
}

pub async fn poll_social_state(force: bool) {
    if is_capture_mode() {
        return;
    }
    let now = now_ms();
    let after_id = {
        let mut st = STATE.lock();
        if st.social_poll_in_flight {
            return;
        }
        if !force && now - st.last_social_poll_at < 2200 {
            return;
        }
        st.social_poll_in_flight = true;
        st.last_social_chat_id
    };

    let srv = read_current_mc_server();
    {
        STATE.lock().social_current_server = srv;
    }
    let limit = if after_id == 0 { 40 } else { 60 };
    let res = api::poll_launcher_chat(after_id, limit).await;
    {
        let mut st = STATE.lock();
        st.last_social_poll_at = now_ms();
        st.social_poll_in_flight = false;
    }

    let Ok(data) = res else { return };
    if !data.get("ok").and_then(Value::as_bool).unwrap_or(false) {
        return;
    }

    let (prev_count, prev_users_key) = {
        let st = STATE.lock();
        (st.social_active_count, st.social_online_users.join(","))
    };

    {
        let mut st = STATE.lock();
        if let Some(n) = data.get("activeLaunchers").and_then(Value::as_f64) {
            if n.is_finite() {
                st.social_active_count = (n.floor() as i64).max(0);
            }
        }
        if let Some(arr) = data.get("users").and_then(Value::as_array) {
            st.social_online_users = arr
                .iter()
                .filter_map(Value::as_str)
                .map(|s| s.trim())
                .filter(|s| !s.is_empty())
                .map(|s| s.chars().take(20).collect())
                .collect();
        }
    }

    let msgs = data
        .get("messages")
        .and_then(Value::as_array)
        .map(|a| a.as_slice())
        .unwrap_or(&[]);
    let added = append_social_messages(msgs);

    let (unread_delta, count_changed, users_changed) = {
        let mut st = STATE.lock();
        let delta = if st.social_seeded { added } else { 0 };
        st.social_seeded = true;
        (
            delta,
            st.social_active_count != prev_count,
            st.social_online_users.join(",") != prev_users_key,
        )
    };

    write_social_bridge_files(false);
    if added > 0 || count_changed || users_changed || force {
        broadcast_social_update(unread_delta, count_changed || force);
    }
}

// -----------------------------------------------------------------------------
// Native sky bridge sync + thumbnail downloader
// -----------------------------------------------------------------------------

pub async fn sync_native_sky_bridge_for_dir(dir: PathBuf, force_catalog: bool) {
    let Ok(catalog) = try_fetch_sky_catalog(APP_VERSION, force_catalog).await else {
        return;
    };
    if catalog.is_empty() {
        return;
    }
    let tw = read_game_tweaks(&dir);
    let cfg_dir = dir.join("config");
    let thumbs_dir = cfg_dir.join("moonweel-sky-thumbs");
    let _ = fs::create_dir_all(&thumbs_dir);

    let skies_json: Vec<Value> = catalog
        .iter()
        .map(|s| {
            json!({
                "id": s.id,
                "name": s.name,
                "tag": s.tag,
                "filename": s.filename,
                "thumb": format!("{}.png", s.id),
                "accent": if s.accent.is_empty() { "#38bdf8" } else { s.accent.as_str() }
            })
        })
        .collect();

    let payload = json!({
        "active": tw.get("activeSkyFilename").and_then(Value::as_str).unwrap_or(""),
        "skyboxifySmooth": tw.get("skyboxifySmooth").and_then(Value::as_bool).unwrap_or(true),
        "skyboxifySunMoon": tw.get("skyboxifySunMoon").and_then(Value::as_bool).unwrap_or(true),
        "skyFog": tw.get("skyFog").and_then(Value::as_bool).unwrap_or(false),
        "skies": skies_json
    })
    .to_string();
    write_atomic_safe(&cfg_dir.join("moonweel-skies.json"), payload.as_bytes());

    for s in catalog {
        let dst = thumbs_dir.join(format!("{}.png", s.id));
        let marker = thumbs_dir.join(format!("{}.url", s.id));
        let cache_key = format!("{}::{}", dst.display(), s.thumb_url);
        if STATE.lock().downloaded_sky_thumb_cache.contains(&cache_key) && dst.exists() {
            continue;
        }
        let prev_url = fs::read_to_string(&marker).unwrap_or_default().trim().to_string();
        if dst.exists() && prev_url == s.thumb_url && !force_catalog {
            STATE.lock().downloaded_sky_thumb_cache.insert(cache_key);
            continue;
        }
        let resp = http()
            .get(&s.thumb_url)
            .timeout(Duration::from_secs(15))
            .send()
            .await;
        let Ok(res) = resp else { continue };
        if !res.status().is_success() {
            continue;
        }
        let Ok(bytes) = res.bytes().await else { continue };
        if bytes.len() < 32 {
            continue;
        }
        let png_out = resize_bytes_to_png(&bytes, 192, 96).unwrap_or_else(|| bytes.to_vec());
        write_atomic_safe(&dst, &png_out);
        write_atomic_safe(&marker, s.thumb_url.as_bytes());
        STATE.lock().downloaded_sky_thumb_cache.insert(cache_key);
    }
}

pub fn sync_native_sky_bridge_all(force_catalog: bool) {
    if is_capture_mode() {
        return;
    }
    let dirs: HashSet<PathBuf> = collect_active_action_profiles()
        .into_iter()
        .map(|(_, d)| d)
        .collect();
    for dir in dirs {
        tauri::async_runtime::spawn(async move {
            sync_native_sky_bridge_for_dir(dir, force_catalog).await;
        });
    }
}

// -----------------------------------------------------------------------------
// Native client actions & chat outbox drain
// -----------------------------------------------------------------------------

fn collect_active_action_profiles() -> Vec<(String, PathBuf)> {
    let mut seen: HashSet<String> = HashSet::new();
    let mut out: Vec<(String, PathBuf)> = Vec::new();
    for r in running_instances_parsed() {
        if seen.insert(r.profile_id.clone()) {
            out.push((r.profile_id.clone(), instance_dir(&r.profile_id)));
        }
    }
    // Also attach to any profile whose Fabric bridge is actively heartbeating (survives launcher restarts!)
    let cfg = store::snapshot();
    for p in &cfg.profiles {
        if seen.contains(&p.id) {
            continue;
        }
        let dir = instance_dir(&p.id);
        if is_bridge_live(&dir) {
            seen.insert(p.id.clone());
            out.push((p.id.clone(), dir));
        }
    }
    out
}

pub async fn drain_native_client_actions() {
    if is_capture_mode() {
        return;
    }
    let targets = collect_active_action_profiles();
    if targets.is_empty() {
        return;
    }
    {
        let mut st = STATE.lock();
        if st.client_action_busy {
            return;
        }
        st.client_action_busy = true;
    }

    for (pid, dir) in targets {
        let act_path = dir.join("config").join("moonweel-client-action.json");
        // Drain up to 4 back-to-back actions so rapid sky clicks are never dropped
        for _ in 0..4 {
            if !act_path.exists() {
                break;
            }
            let raw = match fs::read_to_string(&act_path) {
                Ok(s) => {
                    let _ = fs::remove_file(&act_path);
                    s
                }
                Err(_) => break,
            };
            if raw.trim().is_empty() {
                continue;
            }
            let Ok(act) = serde_json::from_str::<Value>(&raw) else {
                continue;
            };
            let act_type = act.get("type").and_then(Value::as_str).unwrap_or("");
            match act_type {
                "applySky" => {
                    let sky_id = act
                        .get("skyId")
                        .and_then(Value::as_str)
                        .unwrap_or("")
                        .trim()
                        .to_string();
                    let only_sync = act.get("onlySync").and_then(Value::as_bool).unwrap_or(false);
                    let opt = if sky_id.is_empty() { None } else { Some(sky_id.as_str()) };
                    let mut res = apply_custom_sky_pack_opts(&dir, opt, APP_VERSION, !only_sync).await;
                    if res.is_err() && opt.is_some() {
                        let _ = try_fetch_sky_catalog(APP_VERSION, true).await;
                        res = apply_custom_sky_pack_opts(&dir, opt, APP_VERSION, !only_sync).await;
                    }
                    // Auto-install skyboxify if missing on Fabric/Quilt so the sky works on next launch too
                    if opt.is_some() && !is_skyboxify_installed(&dir) {
                        if let Some(p) = store::snapshot().profile(&pid).cloned() {
                            if matches!(p.loader.as_str(), "fabric" | "quilt") {
                                let bl = api::get_blacklist_fast().await;
                                let req = json!({
                                    "projectIdOrSlug": "skyboxify",
                                    "projectType": "mod",
                                    "instanceDir": dir.to_string_lossy(),
                                    "mcVersion": p.mc_version,
                                    "loader": p.loader,
                                    "crossMinor": false
                                });
                                let _ = install_modrinth_project(&req, &bl).await;
                            }
                        }
                    }
                    if res.is_ok() {
                        sync_native_sky_bridge_for_dir(dir.clone(), false).await;
                    }
                }
                "mediaCommand" => {
                    let cmd = act.get("cmd").and_then(Value::as_str).unwrap_or("");
                    if matches!(cmd, "prev" | "playpause" | "next") {
                        let want_spot = store::snapshot().settings.music_spotify_only;
                        let mapped_cmd = if cmd == "playpause" { "toggle" } else { cmd };
                        let _ = run_media_command(mapped_cmd, &json!({}), want_spot).await;
                        tauri::async_runtime::spawn(async move {
                            tokio::time::sleep(Duration::from_millis(220)).await;
                            let ws = store::snapshot().settings.music_spotify_only;
                            let snap = get_media_state(ws).await;
                            broadcast_media_update(snap);
                        });
                    }
                }
                "updateSettings" => {
                    if let Some(s) = act.get("settings").and_then(Value::as_object) {
                        let (touched, media_touched, social_touched) = store::update(|cfg| {
                            let mut touched = false;
                            let mut media_t = false;
                            let mut social_t = false;
                            let cs = &mut cfg.settings;
                            if let Some(b) = s.get("musicHudEnabled").and_then(Value::as_bool) {
                                cs.music_hud_enabled = b;
                                touched = true;
                                media_t = true;
                            }
                            if let Some(c) = s.get("musicHudCorner").and_then(Value::as_str) {
                                if matches!(c, "top-right" | "top-left" | "bottom-left" | "bottom-right")
                                {
                                    cs.music_hud_corner = c.to_string();
                                    touched = true;
                                    media_t = true;
                                }
                            }
                            if let Some(b) = s.get("musicLyricsEnabled").and_then(Value::as_bool) {
                                cs.music_lyrics_enabled = b;
                                touched = true;
                                media_t = true;
                            }
                            if let Some(m) = s.get("musicLyricsMode").and_then(Value::as_str) {
                                if matches!(m, "3d" | "2d") {
                                    cs.music_lyrics_mode = m.to_string();
                                    touched = true;
                                    media_t = true;
                                }
                            }
                            if let Some(p) = s.get("musicLyricsPosition").and_then(Value::as_str) {
                                if matches!(p, "side" | "front" | "sky" | "top" | "mid" | "bottom") {
                                    cs.music_lyrics_position = p.to_string();
                                    touched = true;
                                    media_t = true;
                                }
                            }
                            if let Some(o) = s.get("musicLyricsOffsetMs").and_then(Value::as_f64) {
                                if o.is_finite() {
                                    cs.music_lyrics_offset_ms =
                                        (o.round() as i64).clamp(-3000, 3000);
                                    touched = true;
                                    media_t = true;
                                }
                            }
                            if let Some(b) = s.get("winterSnowInGame").and_then(Value::as_bool) {
                                cs.winter_snow_in_game = b;
                                touched = true;
                                social_t = true;
                            }
                            if let Some(b) = s.get("socialTabBadge").and_then(Value::as_bool) {
                                cs.social_tab_badge = b;
                                touched = true;
                                social_t = true;
                            }
                            if let Some(b) = s.get("socialSelfNametag").and_then(Value::as_bool) {
                                cs.social_self_nametag = b;
                                touched = true;
                                social_t = true;
                            }
                            if let Some(b) = s.get("socialChatEcho").and_then(Value::as_bool) {
                                cs.social_chat_echo = b;
                                touched = true;
                                social_t = true;
                            }
                            (touched, media_t, social_t)
                        });
                        if touched {
                            if media_touched {
                                sync_native_media_pump();
                                push_native_media_snapshot(None, true);
                            }
                            if social_touched {
                                write_social_bridge_files(true);
                            }
                            emit_state();
                        }
                    }
                }
                "openScreenshots" => {
                    let ss_dir = dir.join("screenshots");
                    let _ = fs::create_dir_all(&ss_dir);
                    let _ = open_path(&ss_dir);
                }
                _ => {}
            }
        }
    }

    STATE.lock().client_action_busy = false;
}

pub async fn drain_native_chat_outbox() {
    if is_capture_mode() {
        return;
    }
    let running = running_instances_parsed();
    if running.is_empty() {
        return;
    }
    {
        let mut st = STATE.lock();
        if st.chat_outbox_busy {
            return;
        }
        st.chat_outbox_busy = true;
    }

    let fallback_user = store::snapshot().active_username;
    let fallback_srv = STATE.lock().social_current_server.clone();
    let hwid = machine_hwid();

    for r in running {
        let outbox_path = instance_dir(&r.profile_id)
            .join("config")
            .join("moonweel-chat-outbox.json");
        if !outbox_path.exists() {
            continue;
        }
        let raw = match fs::read_to_string(&outbox_path) {
            Ok(s) => {
                let _ = fs::remove_file(&outbox_path);
                s
            }
            Err(_) => continue,
        };
        if raw.trim().is_empty() {
            continue;
        }
        let Ok(parsed) = serde_json::from_str::<Value>(&raw) else {
            continue;
        };
        let text: String = parsed
            .get("text")
            .and_then(Value::as_str)
            .unwrap_or("")
            .trim()
            .chars()
            .take(320)
            .collect();
        let srv: String = parsed
            .get("server")
            .and_then(Value::as_str)
            .filter(|s| !s.trim().is_empty())
            .unwrap_or(&fallback_srv)
            .trim()
            .chars()
            .take(36)
            .collect();
        let uname = if !r.username.trim().is_empty() {
            r.username.trim().to_string()
        } else {
            fallback_user.trim().to_string()
        };

        if !text.is_empty() && USERNAME_RE.is_match(&uname) {
            if let Ok(sent) =
                api::send_launcher_chat(&uname, &hwid, r.session_id.as_deref(), &srv, &text).await
            {
                if sent.get("ok").and_then(Value::as_bool).unwrap_or(false) {
                    if let Some(msg) = sent.get("message") {
                        append_social_messages(std::slice::from_ref(msg));
                        write_social_bridge_files(true);
                        broadcast_social_update(0, false);
                    }
                }
            }
        }
    }

    STATE.lock().chat_outbox_busy = false;
}

pub fn stop_social_bridge_pump() {
    let mut st = STATE.lock();
    if let Some(h) = st.social_task.take() {
        h.abort();
    }
    if let Some(h) = st.chat_outbox_task.take() {
        h.abort();
    }
    st.social_mode = SocialMode::None;
}

pub fn sync_social_bridge_pump() {
    if is_capture_mode() {
        return;
    }
    let has_running = !mw_mc::launcher::get_running_instances().is_empty()
        || !collect_active_action_profiles().is_empty();
    let app = app_handle();
    let overlay_visible = app
        .as_ref()
        .map(crate::windows::is_overlay_visible)
        .unwrap_or(false);
    let main_alive = app
        .as_ref()
        .and_then(|a| a.get_webview_window("main"))
        .is_some();

    let next_mode = if has_running || overlay_visible {
        SocialMode::Fast
    } else if main_alive {
        SocialMode::Slow
    } else {
        SocialMode::None
    };

    if has_running {
        write_social_bridge_files(false);
        let mut st = STATE.lock();
        if st.chat_outbox_task.is_none() {
            st.chat_outbox_task = Some(spawn_outbox_drain_task());
        }
    } else {
        let mut st = STATE.lock();
        if let Some(h) = st.chat_outbox_task.take() {
            h.abort();
        }
    }

    {
        let st = STATE.lock();
        if st.social_mode == next_mode {
            return;
        }
    }

    stop_social_bridge_pump();
    {
        let mut st = STATE.lock();
        st.social_mode = next_mode;
    }
    if next_mode == SocialMode::None {
        return;
    }

    let period_ms = if next_mode == SocialMode::Fast { 4000 } else { 25_000 };
    let fast_init = next_mode == SocialMode::Fast;

    let social_handle = tauri::async_runtime::spawn(async move {
        poll_social_state(fast_init).await;
        let mut iv = tokio::time::interval(Duration::from_millis(period_ms));
        iv.tick().await;
        loop {
            iv.tick().await;
            if next_mode == SocialMode::Slow {
                let minimized = app_handle()
                    .and_then(|a| a.get_webview_window("main"))
                    .and_then(|w| w.is_minimized().ok())
                    .unwrap_or(false);
                if minimized {
                    continue;
                }
            }
            poll_social_state(false).await;
        }
    });

    let mut st = STATE.lock();
    st.social_task = Some(social_handle);
    if has_running && st.chat_outbox_task.is_none() {
        st.chat_outbox_task = Some(spawn_outbox_drain_task());
    }
}

fn spawn_outbox_drain_task() -> tauri::async_runtime::JoinHandle<()> {
    tauri::async_runtime::spawn(async {
        let mut iv = tokio::time::interval(Duration::from_millis(350));
        loop {
            iv.tick().await;
            drain_native_chat_outbox().await;
            drain_native_client_actions().await;
        }
    })
}

// -----------------------------------------------------------------------------
// Native HUD config file (`config/moonweel-hud.json`)
// -----------------------------------------------------------------------------

pub fn default_hud_config() -> Value {
    json!({
        "toggleSprint": true,
        "hudVersion": 2,
        "fullbright": false,
        "zoomEnabled": true,
        "zoomFactor": 0.24,
        "snapToGrid": true,
        "menuKeyCode": 298,
        "zoomKeyCode": 67,
        "hudEditorKeyCode": 0,
        "clientTime": "server",
        "clientWeather": "server",
        "fpsPreset": "",
        "crosshairEnabled": false,
        "crosshairStyle": 2,
        "crosshairSize": 4,
        "crosshairThickness": 1,
        "crosshairGap": 2,
        "crosshairOutline": true,
        "crosshairDot": false,
        "crosshairTargetRed": true,
        "crosshairColor": 0xffffff,
        "widgets": {
            "fps": { "enabled": true, "relX": 0.012, "relY": 0.018, "scale": 1.0, "style": 0 },
            "cps": { "enabled": true, "relX": 0.012, "relY": 0.068, "scale": 1.0, "style": 0 },
            "sprint": { "enabled": true, "relX": 0.012, "relY": 0.118, "scale": 0.95, "style": 0 },
            "coords": { "enabled": false, "relX": 0.012, "relY": 0.168, "scale": 0.95, "style": 0 },
            "keystrokes": { "enabled": false, "relX": 0.012, "relY": 0.235, "scale": 1.0, "style": 0 },
            "pvp": { "enabled": true, "relX": 0.5, "relY": 0.805, "scale": 1.0, "style": 0 },
            "armor": { "enabled": true, "relX": 0.925, "relY": 0.64, "scale": 1.0, "style": 0 },
            "potions": { "enabled": true, "relX": 0.012, "relY": 0.48, "scale": 0.95, "style": 0 }
        }
    })
}

fn apply_hud_fields(base: &mut Value, src: &Map<String, Value>, strict_keycodes: bool) {
    if !strict_keycodes {
        if let Some(n) = src.get("hudVersion").and_then(Value::as_f64) {
            base["hudVersion"] = json!(n.round() as i64);
        }
    }
    if let Some(b) = src.get("toggleSprint").and_then(Value::as_bool) {
        base["toggleSprint"] = json!(b);
    }
    if let Some(b) = src.get("fullbright").and_then(Value::as_bool) {
        base["fullbright"] = json!(b);
    }
    if let Some(b) = src.get("zoomEnabled").and_then(Value::as_bool) {
        base["zoomEnabled"] = json!(b);
    }
    if let Some(n) = src.get("zoomFactor").and_then(Value::as_f64) {
        base["zoomFactor"] = json!(n.clamp(0.12, 0.6));
    }
    if let Some(b) = src.get("snapToGrid").and_then(Value::as_bool) {
        base["snapToGrid"] = json!(b);
    }
    if let Some(n) = src.get("menuKeyCode").and_then(Value::as_f64) {
        let code = n.round() as i64;
        let ok = if strict_keycodes {
            (32..=346).contains(&code) && code != 343
        } else {
            code > 0
        };
        if ok {
            base["menuKeyCode"] = json!(code);
        }
    }
    if let Some(n) = src.get("zoomKeyCode").and_then(Value::as_f64) {
        let code = n.round() as i64;
        let ok = if strict_keycodes {
            code == 0 || ((32..=346).contains(&code) && code != 343)
        } else {
            code >= 0
        };
        if ok {
            base["zoomKeyCode"] = json!(code);
        }
    }
    if let Some(n) = src.get("hudEditorKeyCode").and_then(Value::as_f64) {
        let code = n.round() as i64;
        let ok = if strict_keycodes {
            code == 0 || ((32..=346).contains(&code) && code != 343)
        } else {
            code >= 0
        };
        if ok {
            base["hudEditorKeyCode"] = json!(code);
        }
    }
    if let Some(s) = src.get("clientTime").and_then(Value::as_str) {
        if !s.is_empty() {
            base["clientTime"] = json!(s);
        }
    }
    if let Some(s) = src.get("clientWeather").and_then(Value::as_str) {
        if !s.is_empty() {
            base["clientWeather"] = json!(s);
        }
    }
    if let Some(s) = src.get("fpsPreset").and_then(Value::as_str) {
        base["fpsPreset"] = json!(s);
    }
    if let Some(b) = src.get("crosshairEnabled").and_then(Value::as_bool) {
        base["crosshairEnabled"] = json!(b);
    }
    if let Some(n) = src.get("crosshairStyle").and_then(Value::as_f64) {
        base["crosshairStyle"] = json!((n.round() as i64).clamp(0, 7));
    }
    if let Some(n) = src.get("crosshairSize").and_then(Value::as_f64) {
        base["crosshairSize"] = json!((n.round() as i64).clamp(2, 10));
    }
    if let Some(n) = src.get("crosshairThickness").and_then(Value::as_f64) {
        base["crosshairThickness"] = json!((n.round() as i64).clamp(1, 3));
    }
    if let Some(n) = src.get("crosshairGap").and_then(Value::as_f64) {
        base["crosshairGap"] = json!((n.round() as i64).clamp(0, 8));
    }
    if let Some(b) = src.get("crosshairOutline").and_then(Value::as_bool) {
        base["crosshairOutline"] = json!(b);
    }
    if let Some(b) = src.get("crosshairDot").and_then(Value::as_bool) {
        base["crosshairDot"] = json!(b);
    }
    if let Some(b) = src.get("crosshairTargetRed").and_then(Value::as_bool) {
        base["crosshairTargetRed"] = json!(b);
    }
    if let Some(n) = src.get("crosshairColor").and_then(Value::as_f64) {
        base["crosshairColor"] = json!((n.round() as i64) & 0xffffff);
    }
    if let Some(pw) = src.get("widgets").and_then(Value::as_object) {
        if let Some(bw) = base.get_mut("widgets").and_then(Value::as_object_mut) {
            for (key, target_w) in bw.iter_mut() {
                if let Some(w) = pw.get(key).and_then(Value::as_object) {
                    if let Some(b) = w.get("enabled").and_then(Value::as_bool) {
                        target_w["enabled"] = json!(b);
                    }
                    if let Some(n) = w.get("relX").and_then(Value::as_f64) {
                        target_w["relX"] = json!(n.clamp(0.0, 0.98));
                    }
                    if let Some(n) = w.get("relY").and_then(Value::as_f64) {
                        target_w["relY"] = json!(n.clamp(0.0, 0.98));
                    }
                    if let Some(n) = w.get("scale").and_then(Value::as_f64) {
                        target_w["scale"] = json!(n.clamp(0.6, 1.75));
                    }
                    if let Some(n) = w.get("style").and_then(Value::as_f64) {
                        target_w["style"] = json!((n.round() as i64).abs() % 4);
                    }
                }
            }
        }
    }
}

pub fn read_hud_config_file(profile_id: &str) -> (PathBuf, Value) {
    let dir = ensure_instance_structure(profile_id);
    let hud_file = dir.join("config").join("moonweel-hud.json");
    let mut base = default_hud_config();
    if let Ok(raw) = fs::read_to_string(&hud_file) {
        if let Ok(Value::Object(parsed)) = serde_json::from_str::<Value>(&raw) {
            apply_hud_fields(&mut base, &parsed, false);
        }
    }
    (hud_file, base)
}

pub fn save_hud_config_file(profile_id: &str, patch: &Value) -> Value {
    let (hud_file, mut hud) = read_hud_config_file(profile_id);
    if let Some(obj) = patch.as_object() {
        apply_hud_fields(&mut hud, obj, true);
    }
    if let Some(parent) = hud_file.parent() {
        let _ = fs::create_dir_all(parent);
    }
    if let Ok(pretty) = serde_json::to_string_pretty(&hud) {
        let _ = fs::write(&hud_file, format!("{}\n", pretty));
    }
    hud
}
