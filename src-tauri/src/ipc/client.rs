//! IPC handlers: Skins, Overlay, Game Tweaks, HUD, Discord RPC, Media, Lyrics, and Social.
use crate::bridges::{
    append_social_messages, broadcast_media_update, broadcast_social_update, poll_social_state,
    read_current_mc_server, read_hud_config_file, save_hud_config_file, write_social_bridge_files,
};
use crate::ipc::{arg_bool, arg_opt_str, arg_str, arg_str_vec, arg_val, pick_multiple_files};
use crate::state::{
    emit_state, machine_hwid, running_instances_parsed, sync_discord_rpc, try_apply_or_queue_skin,
    STATE, USERNAME_RE,
};
use crate::windows::{show_main_and_navigate, toggle_overlay_window};
use mw_accounts::skins;
use mw_core::api;
use mw_core::store::{self, ensure_instance_structure};
use mw_core::util::open_external;
use mw_core::{now_ms, APP_VERSION};
use mw_mc::launcher::apply_ultra_fps_options;
use mw_mc::modrinth::install_modrinth_project;
use mw_services::discord_rpc;
use mw_services::lyrics::fetch_synced_lyrics;
use mw_services::media::{get_media_state, run_media_command};
use mw_tweaks::game_tweaks::{
    apply_custom_sky_pack, enable_borderless_fullscreen, fetch_sky_catalog_json, is_cwb_installed,
    is_skyboxify_installed, list_downloaded_sky_filenames, read_game_tweaks, tweak_preset,
    update_game_tweaks,
};
use serde_json::{json, Value};
use std::fs;
use std::path::Path;
use tauri::AppHandle;

// -----------------------------------------------------------------------------
// Skins
// -----------------------------------------------------------------------------

pub fn skins_list() -> Result<Value, String> {
    let mut v = skins::list_saved_skins();
    if let Some(obj) = v.as_object_mut() {
        obj.insert("ok".into(), Value::Bool(true));
    }
    Ok(v)
}

pub fn skins_list_defaults() -> Result<Value, String> {
    Ok(json!({ "ok": true, "skins": skins::list_official_default_skins() }))
}

pub async fn skins_add_data_url(args: &[Value]) -> Result<Value, String> {
    let data_url = arg_str(args, 0);
    let name = arg_str(args, 1);
    let variant = arg_opt_str(args, 2).unwrap_or_else(|| "classic".to_string());
    match skins::add_skin_from_data_url(&data_url, &name, &variant).await {
        Ok(skin) => {
            let sid = skin.get("id").and_then(Value::as_str).unwrap_or("");
            let apply = try_apply_or_queue_skin(sid).await;
            emit_state();
            Ok(json!({ "ok": true, "skin": skin, "apply": apply }))
        }
        Err(e) => Ok(json!({ "ok": false, "error": e.to_string() })),
    }
}

pub async fn skins_pick_files(app: &AppHandle) -> Result<Value, String> {
    let picked = pick_multiple_files(
        app,
        "Minecraft Skin (PNG / WebP / JPG — 64×64, 64×32 veya HD) Seç",
        &[("Skin Görseli", &["png", "webp", "jpg", "jpeg"])],
    )
    .await;
    if picked.is_empty() {
        return Ok(json!({ "ok": true, "added": 0, "errors": [] }));
    }
    let mut added = 0usize;
    let mut last_skin_id = String::new();
    let mut errors: Vec<String> = Vec::new();
    for fp in picked {
        match skins::add_skin_from_file(&fp, "classic") {
            Ok(s) => {
                if let Some(id) = s.get("id").and_then(Value::as_str) {
                    last_skin_id = id.to_string();
                }
                added += 1;
            }
            Err(e) => {
                let base = fp
                    .file_name()
                    .and_then(|s| s.to_str())
                    .unwrap_or("dosya");
                errors.push(format!("{}: {}", base, e));
            }
        }
    }
    let apply = if !last_skin_id.is_empty() {
        Some(try_apply_or_queue_skin(&last_skin_id).await)
    } else {
        None
    };
    if added > 0 {
        emit_state();
    }
    Ok(json!({ "ok": true, "added": added, "errors": errors, "apply": apply }))
}

pub async fn skins_add_files(args: &[Value]) -> Result<Value, String> {
    let paths = arg_str_vec(args, 0);
    let mut added = 0usize;
    let mut last_skin_id = String::new();
    let mut errors: Vec<String> = Vec::new();
    for fp in paths {
        let p = Path::new(&fp);
        match skins::add_skin_from_file(p, "classic") {
            Ok(s) => {
                if let Some(id) = s.get("id").and_then(Value::as_str) {
                    last_skin_id = id.to_string();
                }
                added += 1;
            }
            Err(e) => {
                let base = p.file_name().and_then(|s| s.to_str()).unwrap_or(&fp);
                errors.push(format!("{}: {}", base, e));
            }
        }
    }
    let apply = if !last_skin_id.is_empty() {
        Some(try_apply_or_queue_skin(&last_skin_id).await)
    } else {
        None
    };
    if added > 0 {
        emit_state();
    }
    Ok(json!({ "ok": true, "added": added, "errors": errors, "apply": apply }))
}

pub async fn skins_add_by_name(args: &[Value]) -> Result<Value, String> {
    let nick = arg_str(args, 0);
    let variant = arg_opt_str(args, 1).unwrap_or_else(|| "classic".to_string());
    let display_name = arg_opt_str(args, 2);
    match skins::add_skin_from_username(&nick, &variant, display_name).await {
        Ok(skin) => {
            let sid = skin.get("id").and_then(Value::as_str).unwrap_or("");
            let apply = try_apply_or_queue_skin(sid).await;
            emit_state();
            Ok(json!({ "ok": true, "skin": skin, "apply": apply }))
        }
        Err(e) => {
            let msg = e.to_string();
            Ok(json!({
                "ok": false,
                "error": if msg.is_empty() { "Skin alınamadı.".to_string() } else { msg }
            }))
        }
    }
}

pub async fn skins_catalog(args: &[Value]) -> Result<Value, String> {
    let force = arg_bool(args, 0, false);
    match skins::fetch_skin_catalog(force).await {
        Ok(data) => Ok(json!({
            "ok": true,
            "categories": data.get("categories").cloned().unwrap_or(json!([])),
            "skins": data.get("skins").cloned().unwrap_or(json!([]))
        })),
        Err(e) => {
            let msg = e.to_string();
            Ok(json!({
                "ok": false,
                "categories": [],
                "skins": [],
                "error": if msg.is_empty() { "Skin kütüphanesi yüklenemedi.".to_string() } else { msg }
            }))
        }
    }
}

pub async fn skins_add_from_catalog(args: &[Value]) -> Result<Value, String> {
    let cat_id = arg_str(args, 0);
    match skins::add_skin_from_catalog(&cat_id).await {
        Ok(skin) => {
            let sid = skin.get("id").and_then(Value::as_str).unwrap_or("");
            let apply = try_apply_or_queue_skin(sid).await;
            emit_state();
            Ok(json!({ "ok": true, "skin": skin, "apply": apply }))
        }
        Err(e) => {
            let msg = e.to_string();
            Ok(json!({
                "ok": false,
                "error": if msg.is_empty() { "Skin eklenemedi.".to_string() } else { msg }
            }))
        }
    }
}

pub fn skins_select(args: &[Value]) -> Result<Value, String> {
    let skin_id = arg_str(args, 0);
    let ok = skins::select_saved_skin(&skin_id);
    if ok {
        emit_state();
    }
    Ok(json!({ "ok": ok }))
}

pub fn skins_update(args: &[Value]) -> Result<Value, String> {
    let skin_id = arg_str(args, 0);
    let patch = arg_val(args, 1);
    let name = patch
        .get("name")
        .and_then(Value::as_str)
        .map(|s| s.to_string());
    let variant = patch
        .get("variant")
        .and_then(Value::as_str)
        .map(|s| s.to_string());
    let ok = skins::update_saved_skin(&skin_id, name, variant)
        .ok()
        .and_then(|v| v.as_bool())
        .unwrap_or(false);
    if ok {
        emit_state();
    }
    Ok(json!({ "ok": ok }))
}

pub fn skins_delete(args: &[Value]) -> Result<Value, String> {
    let skin_id = arg_str(args, 0);
    store::update(|c| {
        if c.pending_skin_id.as_deref() == Some(skin_id.as_str()) {
            c.pending_skin_id = Some(String::new());
        }
    });
    let ok = skins::delete_saved_skin(&skin_id);
    if ok {
        emit_state();
    }
    Ok(json!({ "ok": ok }))
}

pub async fn skins_apply(args: &[Value]) -> Result<Value, String> {
    let skin_id = arg_str(args, 0);
    let res = try_apply_or_queue_skin(&skin_id).await;
    emit_state();
    Ok(res)
}

// -----------------------------------------------------------------------------
// Overlay, Game Tweaks & HUD
// -----------------------------------------------------------------------------

pub fn overlay_toggle(app: &AppHandle) -> Result<Value, String> {
    toggle_overlay_window(app, Some(false));
    show_main_and_navigate(app, Some("panel"), None);
    Ok(json!({ "ok": true, "visible": true }))
}

pub fn overlay_hide(app: &AppHandle) -> Result<Value, String> {
    let vis = toggle_overlay_window(app, Some(false));
    Ok(json!({ "ok": true, "visible": vis }))
}

pub fn overlay_open_main(app: &AppHandle, args: &[Value]) -> Result<Value, String> {
    let page = arg_opt_str(args, 0).filter(|s| !s.is_empty());
    let discover_type = arg_opt_str(args, 1).filter(|s| !s.is_empty());
    toggle_overlay_window(app, Some(false));
    show_main_and_navigate(app, page.as_deref(), discover_type.as_deref());
    Ok(json!({ "ok": true }))
}

pub fn overlay_get_hotkey_status() -> Result<Value, String> {
    let hk = store::snapshot().settings.overlay_hotkey;
    let hotkey = if hk.is_empty() { "F9".to_string() } else { hk };
    let registered = STATE.lock().overlay_hotkey_registered;
    Ok(json!({ "hotkey": hotkey, "registered": registered }))
}

pub fn tweaks_get(args: &[Value]) -> Result<Value, String> {
    let profile_id = arg_str(args, 0);
    let dir = ensure_instance_structure(&profile_id);
    Ok(json!({ "ok": true, "tweaks": read_game_tweaks(&dir) }))
}

pub fn tweaks_update(args: &[Value]) -> Result<Value, String> {
    let profile_id = arg_str(args, 0);
    let partial = arg_val(args, 1);
    let dir = ensure_instance_structure(&profile_id);
    let p_obj = if partial.is_object() {
        partial
    } else {
        json!({})
    };
    Ok(json!({ "ok": true, "tweaks": update_game_tweaks(&dir, &p_obj) }))
}

pub fn tweaks_preset(args: &[Value]) -> Result<Value, String> {
    let profile_id = arg_str(args, 0);
    let preset_id = arg_str(args, 1);
    let Some(mut preset) = tweak_preset(&preset_id) else {
        return Ok(json!({ "ok": false, "error": "Geçersiz hazır ayar." }));
    };
    let pid = if profile_id.is_empty() {
        store::snapshot().active_profile_id
    } else {
        profile_id
    };
    let dir = ensure_instance_structure(&pid);
    if preset_id == "ultra-fps" || preset_id == "turbo-fps" {
        let _ = apply_ultra_fps_options(&dir);
    }
    let (hud_file, mut hud) = read_hud_config_file(&pid);
    hud["fpsPreset"] = json!(preset_id);
    if let Some(parent) = hud_file.parent() {
        let _ = fs::create_dir_all(parent);
    }
    if let Ok(pretty) = serde_json::to_string_pretty(&hud) {
        let _ = fs::write(&hud_file, format!("{}\n", pretty));
    }
    if let Some(obj) = preset.as_object_mut() {
        obj.insert("fpsPreset".into(), json!(preset_id));
    }
    Ok(json!({ "ok": true, "tweaks": update_game_tweaks(&dir, &preset) }))
}

pub async fn tweaks_enable_borderless(args: &[Value]) -> Result<Value, String> {
    let profile_id = arg_str(args, 0);
    let Some(p) = store::snapshot().profile(&profile_id).cloned() else {
        return Ok(json!({ "ok": false, "error": "Profil bulunamadı." }));
    };
    let dir = ensure_instance_structure(&p.id);
    let mut installed_mod = false;
    if !is_cwb_installed(&dir)
        && matches!(p.loader.as_str(), "fabric" | "quilt" | "neoforge" | "forge")
    {
        let bl = api::fetch_blacklist(false).await;
        let req = json!({
            "projectIdOrSlug": "cubes-without-borders",
            "projectType": "mod",
            "instanceDir": dir.to_string_lossy(),
            "mcVersion": p.mc_version,
            "loader": p.loader,
            "crossMinor": false
        });
        if let Ok(r) = install_modrinth_project(&req, &bl).await {
            installed_mod = r
                .get("installed")
                .and_then(Value::as_array)
                .map(|a| !a.is_empty())
                .unwrap_or(false);
        }
    }
    let tweaks = enable_borderless_fullscreen(&dir);
    Ok(json!({ "ok": true, "tweaks": tweaks, "installedMod": installed_mod }))
}

pub async fn tweaks_sky_catalog(args: &[Value]) -> Result<Value, String> {
    let profile_id = arg_opt_str(args, 0).filter(|s| !s.is_empty());
    let force = arg_bool(args, 1, false);
    match fetch_sky_catalog_json(APP_VERSION, force).await {
        Ok(skies) => {
            let downloaded = profile_id
                .map(|pid| list_downloaded_sky_filenames(&ensure_instance_structure(&pid)))
                .unwrap_or_default();
            Ok(json!({ "ok": true, "skies": skies, "downloaded": downloaded }))
        }
        Err(e) => {
            let msg = e.to_string();
            Ok(json!({
                "ok": false,
                "skies": [],
                "downloaded": [],
                "error": if msg.is_empty() { "Gökyüzü kataloğu alınamadı.".to_string() } else { msg }
            }))
        }
    }
}

pub async fn tweaks_apply_sky(args: &[Value]) -> Result<Value, String> {
    let profile_id = arg_str(args, 0);
    let sky_id = arg_opt_str(args, 1).filter(|s| !s.is_empty());
    let Some(p) = store::snapshot().profile(&profile_id).cloned() else {
        return Ok(json!({ "ok": false, "error": "Profil bulunamadı." }));
    };
    let dir = ensure_instance_structure(&p.id);
    match apply_custom_sky_pack(&dir, sky_id.as_deref(), APP_VERSION).await {
        Ok(mut res) => {
            let mut skyboxify_auto_installed = false;
            let already_sb = res
                .get("skyboxifyInstalled")
                .and_then(Value::as_bool)
                .unwrap_or(false);
            if sky_id.is_some()
                && !already_sb
                && matches!(p.loader.as_str(), "fabric" | "quilt")
            {
                let bl = api::fetch_blacklist(false).await;
                let req = json!({
                    "projectIdOrSlug": "skyboxify",
                    "projectType": "mod",
                    "instanceDir": dir.to_string_lossy(),
                    "mcVersion": p.mc_version,
                    "loader": p.loader,
                    "crossMinor": false
                });
                if let Ok(inst) = install_modrinth_project(&req, &bl).await {
                    let count = inst
                        .get("installed")
                        .and_then(Value::as_array)
                        .map(|a| a.len())
                        .unwrap_or(0);
                    if count > 0 && is_skyboxify_installed(&dir) {
                        skyboxify_auto_installed = true;
                        if let Some(obj) = res.as_object_mut() {
                            obj.insert("skyboxifyInstalled".into(), Value::Bool(true));
                            obj.insert("tweaks".into(), read_game_tweaks(&dir));
                        }
                    }
                }
            }
            if let Some(obj) = res.as_object_mut() {
                obj.insert("ok".into(), Value::Bool(true));
                obj.insert(
                    "skyboxifyAutoInstalled".into(),
                    Value::Bool(skyboxify_auto_installed),
                );
            }
            Ok(res)
        }
        Err(e) => {
            let msg = e.to_string();
            Ok(json!({
                "ok": false,
                "error": if msg.is_empty() { "Gökyüzü uygulanamadı.".to_string() } else { msg }
            }))
        }
    }
}

pub fn hud_read(args: &[Value]) -> Result<Value, String> {
    let raw_pid = arg_str(args, 0);
    let pid = if raw_pid.is_empty() {
        store::snapshot().active_profile_id
    } else {
        raw_pid
    };
    let (_, hud) = read_hud_config_file(&pid);
    Ok(json!({ "ok": true, "hud": hud }))
}

pub fn hud_save(args: &[Value]) -> Result<Value, String> {
    let raw_pid = arg_str(args, 0);
    let pid = if raw_pid.is_empty() {
        store::snapshot().active_profile_id
    } else {
        raw_pid
    };
    let patch = arg_val(args, 1);
    let hud = save_hud_config_file(&pid, &patch);
    Ok(json!({ "ok": true, "hud": hud }))
}

// -----------------------------------------------------------------------------
// Discord RPC
// -----------------------------------------------------------------------------

pub fn discord_status() -> Result<Value, String> {
    Ok(discord_rpc::get_status())
}

pub fn discord_test() -> Result<Value, String> {
    sync_discord_rpc();
    Ok(discord_rpc::get_status())
}

// -----------------------------------------------------------------------------
// Media & Lyrics
// -----------------------------------------------------------------------------

pub async fn media_state() -> Result<Value, String> {
    let want_spot = store::snapshot().settings.music_spotify_only;
    let snap = get_media_state(want_spot).await;
    let now = now_ms();
    if snap.get("hasSession").and_then(Value::as_bool).unwrap_or(false) {
        let mut st = STATE.lock();
        st.last_native_snap = Some(snap.clone());
        st.last_native_snap_spotify_only = want_spot;
        st.last_native_snap_at = now;
        return Ok(snap);
    }
    let cached = {
        let st = STATE.lock();
        if st.last_native_snap_spotify_only == want_spot && now - st.last_native_snap_at < 6500 {
            st.last_native_snap
                .as_ref()
                .filter(|s| s.get("hasSession").and_then(Value::as_bool).unwrap_or(false))
                .cloned()
        } else {
            None
        }
    };
    Ok(cached.unwrap_or(snap))
}

pub async fn media_command(args: &[Value]) -> Result<Value, String> {
    let raw_cmd = arg_str(args, 0);
    let cmd = if raw_cmd.is_empty() { "state" } else { raw_cmd.as_str() };
    let cmd_args = arg_val(args, 1);
    let args_obj = if cmd_args.is_object() {
        cmd_args
    } else {
        json!({})
    };
    let want_spot = store::snapshot().settings.music_spotify_only;
    let snap = run_media_command(cmd, &args_obj, want_spot).await;
    broadcast_media_update(snap.clone());
    Ok(snap)
}

pub fn media_open_spotify(args: &[Value]) -> Result<Value, String> {
    let web_fallback = arg_bool(args, 0, false);
    if web_fallback {
        let _ = open_external("https://open.spotify.com");
        return Ok(json!({ "ok": true, "target": "web" }));
    }
    if open_external("spotify:") {
        Ok(json!({ "ok": true, "target": "app" }))
    } else {
        let _ = open_external("https://open.spotify.com");
        Ok(json!({ "ok": true, "target": "web" }))
    }
}

pub async fn lyrics_get(args: &[Value]) -> Result<Value, String> {
    let params = arg_val(args, 0);
    let mut clean = json!({
        "title": params.get("title").and_then(Value::as_str).unwrap_or(""),
        "artist": params.get("artist").and_then(Value::as_str).unwrap_or(""),
        "album": params.get("album").and_then(Value::as_str).unwrap_or("")
    });
    if let Some(dur) = params.get("durationSec").and_then(Value::as_f64) {
        clean["durationSec"] = json!(dur);
    }
    Ok(fetch_synced_lyrics(&clean).await)
}

// -----------------------------------------------------------------------------
// Social (TAB badge & global chat)
// -----------------------------------------------------------------------------

pub async fn social_get() -> Result<Value, String> {
    let last_poll = STATE.lock().last_social_poll_at;
    if now_ms() - last_poll > 3000 {
        poll_social_state(false).await;
    } else {
        let srv = read_current_mc_server();
        STATE.lock().social_current_server = srv;
    }
    let cfg = store::snapshot();
    let st = STATE.lock();
    Ok(json!({
        "ok": true,
        "activeLaunchers": st.social_active_count,
        "users": st.social_online_users,
        "messages": st.social_messages,
        "currentServer": st.social_current_server,
        "tabBadge": cfg.settings.social_tab_badge,
        "selfNametag": cfg.settings.social_self_nametag,
        "chatEcho": cfg.settings.social_chat_echo,
        "winterSnow": cfg.settings.winter_snow_in_game
    }))
}

pub async fn social_send(args: &[Value]) -> Result<Value, String> {
    let raw_text = arg_str(args, 0);
    let cleaned: String = raw_text
        .chars()
        .map(|c| if (c as u32) < 0x20 || (c as u32) == 0x7f { ' ' } else { c })
        .collect::<String>()
        .trim()
        .chars()
        .take(320)
        .collect();
    if cleaned.is_empty() {
        return Ok(json!({ "ok": false, "error": "Mesaj boş olamaz." }));
    }

    let running = running_instances_parsed();
    let run = running
        .iter()
        .find(|r| r.session_id.is_some())
        .or_else(|| running.first());
    let cfg = store::snapshot();
    let nick = run
        .map(|r| r.username.as_str())
        .filter(|s| !s.trim().is_empty())
        .unwrap_or(&cfg.active_username)
        .trim()
        .to_string();
    if !USERNAME_RE.is_match(&nick) {
        return Ok(json!({ "ok": false, "error": "Önce geçerli bir kullanıcı adı belirle." }));
    }

    let server = read_current_mc_server();
    STATE.lock().social_current_server = server.clone();
    let hwid = machine_hwid();
    let sid = run.and_then(|r| r.session_id.as_deref());

    match api::send_launcher_chat(&nick, &hwid, sid, &server, &cleaned).await {
        Ok(res) => {
            if res.get("ok").and_then(Value::as_bool).unwrap_or(false) {
                if let Some(msg) = res.get("message") {
                    append_social_messages(std::slice::from_ref(msg));
                    if let Some(al) = res.get("activeLaunchers").and_then(Value::as_f64) {
                        if al.is_finite() {
                            STATE.lock().social_active_count = (al.floor() as i64).max(0);
                        }
                    }
                    write_social_bridge_files(true);
                    broadcast_social_update(0, true);
                    let active_count = STATE.lock().social_active_count;
                    return Ok(json!({
                        "ok": true,
                        "message": msg,
                        "activeLaunchers": active_count
                    }));
                }
            }
            let code = res
                .get("code")
                .and_then(Value::as_str)
                .unwrap_or("")
                .to_uppercase();
            let err = res
                .get("error")
                .and_then(Value::as_str)
                .filter(|s| !s.is_empty())
                .unwrap_or(if code == "RATE_LIMIT" {
                    "Çok hızlı mesaj gönderiyorsun, biraz bekle."
                } else {
                    "Mesaj gönderilemedi."
                });
            Ok(json!({ "ok": false, "code": code, "error": err }))
        }
        Err(_) => Ok(json!({ "ok": false, "error": "Sohbet sunucusuna bağlanılamadı." })),
    }
}
