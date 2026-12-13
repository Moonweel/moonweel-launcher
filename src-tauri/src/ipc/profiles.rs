//! IPC handlers: Profiles, Content management, Modrinth, and Minecraft runner/versions.
use crate::bridges::screenshot_thumbnail_data_url;
use crate::ipc::{
    arg_bool, arg_opt_str, arg_str, arg_str_vec, arg_val, file_mtime_ms, pick_multiple_files,
    resolve_within_data_root,
};
use crate::state::{
    emit_log, emit_progress, emit_state, get_cached_mod_meta, machine_hwid,
    running_instances_parsed, HEX_COLOR_RE, MC_VER_RE,
};
use base64::engine::general_purpose::STANDARD as B64;
use base64::Engine;
use mw_core::api;
use mw_core::now_ms;
use mw_core::paths::instance_dir;
use mw_core::store::{self, ensure_instance_structure, sanitize_config_for_renderer, Profile};
use mw_core::util::{
    http, open_path, resolve_inside, reveal_in_explorer, safe_file_name, sha1_hex,
    write_file_atomic,
};
use mw_mc::cheat_scanner::{check_single_mod, parse_mod_jar_meta, scan_mods_folder};
use mw_mc::launcher::{
    apply_ultra_fps_options, fetch_loader_versions, fetch_minecraft_versions, get_profile_logs,
    launch_profile, stop_instance, LaunchCallbacks,
};
use mw_mc::modrinth::{
    check_folder_updates, check_folder_updates_typed, folder_for_content_type,
    install_modrinth_project, search_modrinth,
};
use serde_json::{json, Map, Value};
use std::fs;
use std::path::{Path, PathBuf};
use std::sync::Arc;
use std::time::Duration;
use tauri::{AppHandle, Manager};

const ALLOWED_FOLDERS: &[&str] = &["mods", "resourcepacks", "shaderpacks"];
const ALLOWED_LOADERS: &[&str] = &["fabric", "quilt", "neoforge", "forge", "vanilla"];

fn strip_ext_ci(name: &str) -> String {
    let low = name.to_ascii_lowercase();
    if low.ends_with(".jar") || low.ends_with(".zip") {
        name[..name.len() - 4].to_string()
    } else {
        name.to_string()
    }
}

fn slugify(name: &str) -> String {
    let mut out = String::new();
    let mut prev_dash = true;
    for ch in name.to_lowercase().chars() {
        if ch.is_ascii_alphanumeric() {
            out.push(ch);
            prev_dash = false;
        } else if !prev_dash {
            out.push('-');
            prev_dash = true;
        }
    }
    let trimmed = out.trim_matches('-').to_string();
    if trimmed.is_empty() {
        "profil".to_string()
    } else {
        trimmed
    }
}

// -----------------------------------------------------------------------------
// Profiles
// -----------------------------------------------------------------------------

pub fn profile_create(args: &[Value]) -> Result<Value, String> {
    let payload = arg_val(args, 0);
    let raw_name = payload
        .get("name")
        .and_then(Value::as_str)
        .unwrap_or("")
        .trim();
    let name: String = raw_name.chars().take(32).collect();
    if name.chars().count() < 2 {
        return Ok(json!({ "ok": false, "error": "Profil adı en az 2 karakter olmalıdır." }));
    }

    let raw_ver = payload
        .get("mcVersion")
        .and_then(Value::as_str)
        .unwrap_or("1.21.11")
        .trim();
    let mc_version = if MC_VER_RE.is_match(raw_ver) {
        raw_ver.to_string()
    } else {
        "1.21.11".to_string()
    };

    let raw_loader = payload
        .get("loader")
        .and_then(Value::as_str)
        .unwrap_or("fabric");
    let loader = if ALLOWED_LOADERS.contains(&raw_loader) {
        raw_loader.to_string()
    } else {
        "fabric".to_string()
    };

    let raw_lver = payload
        .get("loaderVersion")
        .and_then(Value::as_str)
        .unwrap_or("")
        .trim();
    let loader_version = if !raw_lver.is_empty() && MC_VER_RE.is_match(raw_lver) {
        raw_lver.to_string()
    } else {
        String::new()
    };

    let raw_color = payload
        .get("iconColor")
        .and_then(Value::as_str)
        .unwrap_or("");
    let icon_color = if HEX_COLOR_RE.is_match(raw_color) {
        raw_color.to_string()
    } else {
        "#38bdf8".to_string()
    };

    let auto_connect = payload
        .get("autoConnect")
        .and_then(Value::as_bool)
        .unwrap_or(true);

    let rand_hex = hex::encode(&uuid::Uuid::new_v4().as_bytes()[..2]);
    let id = format!("{}-{}", slugify(&name), rand_hex);

    let profile = Profile {
        id: id.clone(),
        name,
        mc_version,
        loader,
        loader_version,
        icon_color,
        is_official: false,
        playtime_seconds: 0,
        last_played: None,
        created_at: now_ms(),
        auto_connect,
        extra: Map::new(),
    };

    ensure_instance_structure(&id);
    let cfg = store::update_now(|c| {
        c.profiles.push(profile.clone());
        c.active_profile_id = id.clone();
        c.clone()
    });
    emit_state();
    Ok(json!({
        "ok": true,
        "profile": profile,
        "config": sanitize_config_for_renderer(&cfg)
    }))
}

pub fn profile_delete(args: &[Value]) -> Result<Value, String> {
    let profile_id = arg_str(args, 0);
    let snap = store::snapshot();
    let Some(p) = snap.profile(&profile_id) else {
        return Ok(json!({ "ok": false, "error": "Profil bulunamadı." }));
    };
    if p.is_official {
        return Ok(json!({ "ok": false, "error": "Resmi Moonweel SMP profili silinemez." }));
    }
    if running_instances_parsed()
        .iter()
        .any(|r| r.profile_id == profile_id)
    {
        return Ok(json!({
            "ok": false,
            "error": "Çalışan bir profili silmeden önce oyunu durdurun."
        }));
    }

    let cfg = store::update_now(|c| {
        c.profiles.retain(|x| x.id != profile_id);
        if c.active_profile_id == profile_id {
            if let Some(first) = c.profiles.first() {
                c.active_profile_id = first.id.clone();
            }
        }
        c.clone()
    });
    let _ = fs::remove_dir_all(instance_dir(&profile_id));
    emit_state();
    Ok(json!({ "ok": true, "config": sanitize_config_for_renderer(&cfg) }))
}

pub fn profile_update(args: &[Value]) -> Result<Value, String> {
    let profile_id = arg_str(args, 0);
    let partial_val = arg_val(args, 1);
    let empty_map = Map::new();
    let partial = partial_val.as_object().unwrap_or(&empty_map);

    let updated = store::update(|c| {
        let Some(p) = c.profile_mut(&profile_id) else {
            return None;
        };
        if let Some(n) = partial.get("name").and_then(Value::as_str) {
            if !p.is_official {
                let clean: String = n.trim().chars().take(32).collect();
                if clean.chars().count() >= 2 {
                    p.name = clean;
                }
            }
        }
        let mut reset_loader_ver = false;
        if let Some(v) = partial.get("mcVersion").and_then(Value::as_str) {
            let trimmed = v.trim();
            if MC_VER_RE.is_match(trimmed) && trimmed != p.mc_version {
                p.mc_version = trimmed.to_string();
                reset_loader_ver = true;
            }
        }
        if let Some(l) = partial.get("loader").and_then(Value::as_str) {
            if ALLOWED_LOADERS.contains(&l) && l != p.loader {
                p.loader = l.to_string();
                reset_loader_ver = true;
            }
        }
        if let Some(lv) = partial.get("loaderVersion").and_then(Value::as_str) {
            let trimmed = lv.trim();
            p.loader_version = if !trimmed.is_empty() && MC_VER_RE.is_match(trimmed) {
                trimmed.to_string()
            } else {
                String::new()
            };
        } else if reset_loader_ver {
            p.loader_version.clear();
        }
        if let Some(b) = partial.get("autoConnect").and_then(Value::as_bool) {
            p.auto_connect = b;
        }
        if let Some(col) = partial.get("iconColor").and_then(Value::as_str) {
            if HEX_COLOR_RE.is_match(col) {
                p.icon_color = col.to_string();
            }
        }
        Some(c.clone())
    });

    match updated {
        Some(cfg) => {
            mw_mc::launcher::invalidate_launch_plan(Some(&profile_id));
            mw_mc::launcher::warm_launch_environment();
            emit_state();
            Ok(json!({ "ok": true, "config": sanitize_config_for_renderer(&cfg) }))
        }
        None => Ok(json!({ "ok": false, "error": "Profil bulunamadı." })),
    }
}

pub fn profile_select(args: &[Value]) -> Result<Value, String> {
    let profile_id = arg_str(args, 0);
    let (changed, active_id) = store::update_now(|c| {
        if c.profiles.iter().any(|p| p.id == profile_id) {
            c.active_profile_id = profile_id.clone();
            (true, c.active_profile_id.clone())
        } else {
            (false, c.active_profile_id.clone())
        }
    });
    if changed {
        mw_mc::launcher::warm_launch_environment();
        emit_state();
    }
    Ok(json!({ "ok": true, "activeProfileId": active_id }))
}

pub fn profile_open_folder(args: &[Value]) -> Result<Value, String> {
    let profile_id = arg_str(args, 0);
    let sub = arg_opt_str(args, 1).unwrap_or_default();
    let base = ensure_instance_structure(&profile_id);
    let target = if sub.is_empty() {
        base
    } else {
        match resolve_inside(&base, &sub) {
            Ok(p) => p,
            Err(_) => return Ok(Value::String(String::new())),
        }
    };
    if target.exists() && !target.is_dir() {
        let _ = reveal_in_explorer(&target);
        return Ok(Value::String(String::new()));
    }
    let _ = fs::create_dir_all(&target);
    let _ = open_path(&target);
    Ok(Value::String(String::new()))
}

// -----------------------------------------------------------------------------
// Content management
// -----------------------------------------------------------------------------

pub async fn profile_list_content(args: &[Value]) -> Result<Value, String> {
    let profile_id = arg_str(args, 0);
    let base = ensure_instance_structure(&profile_id);
    let bl = api::fetch_blacklist(false).await;
    let mut items: Vec<Value> = Vec::new();

    let specs: &[(&str, &str, &[&str])] = &[
        ("mods", "mod", &[".jar", ".jar.disabled"]),
        ("resourcepacks", "resourcepack", &[".zip", ".zip.disabled"]),
        ("shaderpacks", "shader", &[".zip", ".zip.disabled"]),
    ];

    for (folder, content_type, exts) in specs {
        let dir = base.join(folder);
        let Ok(rd) = fs::read_dir(&dir) else { continue };
        for entry in rd.flatten() {
            let Ok(fname) = entry.file_name().into_string() else {
                continue;
            };
            let low = fname.to_ascii_lowercase();
            if !exts.iter().any(|e| low.ends_with(e)) {
                continue;
            }
            let full = entry.path();
            let Ok(st) = fs::metadata(&full) else { continue };
            if !st.is_file() {
                continue;
            }
            let size = st.len();
            let mtime_ms = file_mtime_ms(&st);
            let enabled = !low.ends_with(".disabled");
            let clean_name = if enabled {
                fname.clone()
            } else {
                fname[..fname.len() - ".disabled".len()].to_string()
            };
            let meta = if *content_type == "mod" {
                get_cached_mod_meta(&full, size, mtime_ms)
            } else {
                None
            };
            let blocked_hit = if *content_type == "mod" {
                check_single_mod(&clean_name, meta.as_ref(), &bl)
            } else {
                None
            };

            let display_name = meta
                .as_ref()
                .map(|m| m.name.as_str())
                .filter(|s| !s.is_empty())
                .map(|s| s.to_string())
                .unwrap_or_else(|| strip_ext_ci(&clean_name));
            let mod_id = meta.as_ref().map(|m| m.mod_id.clone()).unwrap_or_default();
            let version = meta
                .as_ref()
                .map(|m| m.version.as_str())
                .filter(|s| !s.is_empty())
                .unwrap_or(if *content_type == "mod" { "-" } else { "Paket" });
            let author = meta
                .as_ref()
                .map(|m| m.author.as_str())
                .filter(|s| !s.is_empty())
                .unwrap_or(match *content_type {
                    "resourcepack" => "Doku Paketi",
                    "shader" => "Gölgelendirici",
                    _ => "Yerel Mod",
                });
            let icon_data_url = meta.as_ref().and_then(|m| m.icon_data_url.clone());
            let blocked_reason = blocked_hit
                .as_ref()
                .and_then(|h| h.get("reason"))
                .and_then(Value::as_str)
                .map(|s| s.to_string());

            items.push(json!({
                "id": format!("{}/{}", folder, fname),
                "folder": folder,
                "type": content_type,
                "filename": fname,
                "displayName": display_name,
                "modId": mod_id,
                "version": version,
                "author": author,
                "iconDataUrl": icon_data_url,
                "size": size,
                "mtimeMs": mtime_ms,
                "enabled": enabled,
                "blocked": blocked_hit.is_some(),
                "blockedReason": blocked_reason
            }));
        }
    }

    Ok(json!({ "ok": true, "items": items }))
}

pub fn profile_toggle_content(args: &[Value]) -> Result<Value, String> {
    let profile_id = arg_str(args, 0);
    let folder = arg_str(args, 1);
    let filename = arg_str(args, 2);
    if !ALLOWED_FOLDERS.contains(&folder.as_str()) {
        return Ok(json!({ "ok": false, "error": "Geçersiz klasör." }));
    }
    let safe = safe_file_name(&filename).map_err(|e| e.to_string())?;
    let dir = ensure_instance_structure(&profile_id).join(&folder);
    let src = dir.join(&safe);
    if !src.exists() {
        return Ok(json!({ "ok": false, "error": "Dosya bulunamadı." }));
    }
    let is_disabled = safe.to_ascii_lowercase().ends_with(".disabled");
    let next_name = if is_disabled {
        safe[..safe.len() - ".disabled".len()].to_string()
    } else {
        format!("{}.disabled", safe)
    };
    let dst = dir.join(&next_name);
    if dst.exists() {
        let _ = fs::remove_file(&dst);
    }
    fs::rename(&src, &dst).map_err(|e| e.to_string())?;
    Ok(json!({ "ok": true, "filename": next_name, "enabled": is_disabled }))
}

pub fn profile_delete_content(args: &[Value]) -> Result<Value, String> {
    let profile_id = arg_str(args, 0);
    let folder = arg_str(args, 1);
    let filename = arg_str(args, 2);
    if !ALLOWED_FOLDERS.contains(&folder.as_str()) {
        return Ok(json!({ "ok": false, "error": "Geçersiz klasör." }));
    }
    let safe = safe_file_name(&filename).map_err(|e| e.to_string())?;
    let full = ensure_instance_structure(&profile_id).join(&folder).join(&safe);
    if full.exists() {
        let _ = fs::remove_file(&full);
    }
    Ok(json!({ "ok": true }))
}

pub async fn profile_upload_content(app: &AppHandle, args: &[Value]) -> Result<Value, String> {
    let profile_id = arg_str(args, 0);
    let folder = arg_str(args, 1);
    let base = ensure_instance_structure(&profile_id);

    let incoming: Vec<PathBuf> = arg_str_vec(args, 2)
        .into_iter()
        .filter(|s| !s.is_empty())
        .map(PathBuf::from)
        .collect();

    let paths = if incoming.is_empty() {
        let picked = pick_multiple_files(
            app,
            "Mod (.jar), Doku Paketi veya Shader (.zip) Ekle",
            &[
                ("Minecraft İçerikleri", &["jar", "zip"]),
                ("Tüm Dosyalar", &["*"]),
            ],
        )
        .await;
        if picked.is_empty() {
            return Ok(json!({ "ok": true, "added": [], "blocked": [] }));
        }
        picked
    } else {
        incoming
    };

    let bl = api::fetch_blacklist(false).await;
    let mut added: Vec<String> = Vec::new();
    let mut blocked: Vec<Value> = Vec::new();

    for src in paths {
        if !src.exists() {
            continue;
        }
        let Some(name) = src.file_name().and_then(|s| s.to_str()).map(|s| s.to_string()) else {
            continue;
        };
        let low = name.to_ascii_lowercase();
        let mut dest_folder = if ALLOWED_FOLDERS.contains(&folder.as_str()) {
            folder.as_str()
        } else {
            "mods"
        };
        if low.ends_with(".jar") {
            dest_folder = "mods";
        } else if low.ends_with(".zip") && dest_folder == "mods" {
            dest_folder = "resourcepacks";
        } else if !low.ends_with(".jar") && !low.ends_with(".zip") {
            continue;
        }

        if dest_folder == "mods" {
            let meta = parse_mod_jar_meta(&src);
            if let Some(hit) = check_single_mod(&name, meta.as_ref(), &bl) {
                blocked.push(json!({
                    "filename": name,
                    "reason": hit.get("reason").and_then(Value::as_str).unwrap_or("")
                }));
                continue;
            }
        }
        let dst = base.join(dest_folder).join(&name);
        if fs::copy(&src, &dst).is_ok() {
            added.push(name);
        }
    }

    Ok(json!({ "ok": true, "added": added, "blocked": blocked }))
}

pub fn profile_list_files(args: &[Value]) -> Result<Value, String> {
    let profile_id = arg_str(args, 0);
    let rel_dir = arg_str(args, 1);
    let base = ensure_instance_structure(&profile_id);
    let target = resolve_inside(&base, &rel_dir).map_err(|e| e.to_string())?;
    if !target.exists() {
        return Ok(json!({ "ok": true, "relDir": "", "entries": [] }));
    }
    let mut entries: Vec<(bool, String, Value)> = Vec::new();
    if let Ok(rd) = fs::read_dir(&target) {
        for e in rd.flatten() {
            let Ok(name) = e.file_name().into_string() else {
                continue;
            };
            let full = e.path();
            let (size, mtime_ms, is_dir) = match fs::metadata(&full) {
                Ok(st) => (st.len(), file_mtime_ms(&st), st.is_dir()),
                Err(_) => (0, 0, e.file_type().map(|t| t.is_dir()).unwrap_or(false)),
            };
            let rel_path = if rel_dir.is_empty() {
                name.clone()
            } else {
                format!("{}/{}", rel_dir, name)
            };
            entries.push((
                is_dir,
                name.to_lowercase(),
                json!({
                    "name": name,
                    "relPath": rel_path,
                    "fullPath": full.to_string_lossy(),
                    "isDir": is_dir,
                    "size": size,
                    "mtimeMs": mtime_ms
                }),
            ));
        }
    }
    entries.sort_by(|a, b| b.0.cmp(&a.0).then_with(|| a.1.cmp(&b.1)));
    let sorted: Vec<Value> = entries.into_iter().map(|(_, _, v)| v).collect();
    Ok(json!({ "ok": true, "relDir": rel_dir, "entries": sorted }))
}

pub fn profile_list_worlds(args: &[Value]) -> Result<Value, String> {
    let profile_id = arg_str(args, 0);
    let saves_dir = ensure_instance_structure(&profile_id).join("saves");
    if !saves_dir.exists() {
        return Ok(json!({ "ok": true, "worlds": [] }));
    }
    let mut worlds: Vec<(i64, Value)> = Vec::new();
    if let Ok(rd) = fs::read_dir(&saves_dir) {
        for e in rd.flatten() {
            if !e.file_type().map(|t| t.is_dir()).unwrap_or(false) {
                continue;
            }
            let Ok(name) = e.file_name().into_string() else {
                continue;
            };
            let full = e.path();
            let mtime_ms = fs::metadata(&full)
                .map(|st| file_mtime_ms(&st))
                .unwrap_or(0);
            let icon_path = full.join("icon.png");
            let icon_data_url = if icon_path.is_file() {
                fs::read(&icon_path)
                    .ok()
                    .map(|b| format!("data:image/png;base64,{}", B64.encode(&b)))
            } else {
                None
            };
            worlds.push((
                mtime_ms,
                json!({
                    "name": name,
                    "fullPath": full.to_string_lossy(),
                    "mtimeMs": mtime_ms,
                    "iconDataUrl": icon_data_url
                }),
            ));
        }
    }
    worlds.sort_by(|a, b| b.0.cmp(&a.0));
    let out: Vec<Value> = worlds.into_iter().map(|(_, v)| v).collect();
    Ok(json!({ "ok": true, "worlds": out }))
}

pub fn profile_delete_world(args: &[Value]) -> Result<Value, String> {
    let profile_id = arg_str(args, 0);
    let folder_name = arg_str(args, 1);
    let safe = safe_file_name(&folder_name).map_err(|e| e.to_string())?;
    let target = ensure_instance_structure(&profile_id)
        .join("saves")
        .join(&safe);
    if target.exists() {
        let _ = fs::remove_dir_all(&target);
    }
    Ok(json!({ "ok": true }))
}

pub fn profile_list_screenshots(args: &[Value]) -> Result<Value, String> {
    let filter_pid = arg_opt_str(args, 0).filter(|s| !s.is_empty());
    let cfg = store::snapshot();
    let profiles: Vec<Profile> = match filter_pid {
        Some(ref pid) => cfg
            .profiles
            .into_iter()
            .filter(|p| &p.id == pid)
            .collect(),
        None => cfg.profiles,
    };

    struct ShotItem {
        profile_id: String,
        profile_name: String,
        filename: String,
        full_path: PathBuf,
        mtime_ms: i64,
        size: u64,
    }

    let mut found: Vec<ShotItem> = Vec::new();
    for p in profiles {
        let dir = ensure_instance_structure(&p.id).join("screenshots");
        let Ok(rd) = fs::read_dir(&dir) else { continue };
        for e in rd.flatten() {
            let Ok(fname) = e.file_name().into_string() else {
                continue;
            };
            if !fname.to_ascii_lowercase().ends_with(".png") {
                continue;
            }
            let full = e.path();
            let Ok(st) = fs::metadata(&full) else { continue };
            if !st.is_file() || st.len() > 12 * 1024 * 1024 {
                continue;
            }
            found.push(ShotItem {
                profile_id: p.id.clone(),
                profile_name: p.name.clone(),
                filename: fname,
                full_path: full,
                mtime_ms: file_mtime_ms(&st),
                size: st.len(),
            });
        }
    }

    found.sort_by(|a, b| b.mtime_ms.cmp(&a.mtime_ms));
    let sliced: Vec<Value> = found
        .into_iter()
        .take(24)
        .map(|item| {
            let data_url = screenshot_thumbnail_data_url(&item.full_path).unwrap_or_default();
            json!({
                "profileId": item.profile_id,
                "profileName": item.profile_name,
                "filename": item.filename,
                "fullPath": item.full_path.to_string_lossy(),
                "mtimeMs": item.mtime_ms,
                "size": item.size,
                "dataUrl": data_url
            })
        })
        .collect();

    Ok(json!({ "ok": true, "screenshots": sliced }))
}

pub fn profile_read_screenshot_full(args: &[Value]) -> Result<Value, String> {
    let full_path = arg_str(args, 0);
    let Some(resolved) = resolve_within_data_root(&full_path, false) else {
        return Ok(json!({ "ok": false, "error": "Geçersiz dosya yolu." }));
    };
    if !resolved
        .to_string_lossy()
        .to_ascii_lowercase()
        .ends_with(".png")
    {
        return Ok(json!({ "ok": false, "error": "Geçersiz dosya yolu." }));
    }
    let Ok(st) = fs::metadata(&resolved) else {
        return Ok(json!({ "ok": false, "error": "Ekran görüntüsü açılamadı." }));
    };
    if !st.is_file() || st.len() > 20 * 1024 * 1024 {
        return Ok(json!({ "ok": false, "error": "Ekran görüntüsü okunamadı." }));
    }
    match fs::read(&resolved) {
        Ok(bytes) => Ok(json!({
            "ok": true,
            "dataUrl": format!("data:image/png;base64,{}", B64.encode(&bytes))
        })),
        Err(_) => Ok(json!({ "ok": false, "error": "Ekran görüntüsü açılamadı." })),
    }
}

pub fn profile_read_latest_log(args: &[Value]) -> Result<Value, String> {
    let profile_id = arg_str(args, 0);
    let log_path = ensure_instance_structure(&profile_id)
        .join("logs")
        .join("latest.log");
    if !log_path.exists() {
        return Ok(json!({ "ok": true, "content": "", "exists": false }));
    }
    match fs::read(&log_path) {
        Ok(bytes) => {
            let raw = String::from_utf8_lossy(&bytes);
            let lines: Vec<&str> = raw.lines().collect();
            let start = lines.len().saturating_sub(600);
            let content = lines[start..].join("\n");
            Ok(json!({ "ok": true, "content": content, "exists": true }))
        }
        Err(e) => Ok(json!({
            "ok": false,
            "error": e.to_string(),
            "content": "",
            "exists": false
        })),
    }
}

pub async fn profile_check_updates(args: &[Value]) -> Result<Value, String> {
    let profile_id = arg_str(args, 0);
    let Some(p) = store::snapshot().profile(&profile_id).cloned() else {
        return Ok(json!({ "ok": false, "updates": [] }));
    };
    let dir = ensure_instance_structure(&p.id);
    match check_folder_updates(&dir, &p.mc_version, &p.loader).await {
        Ok(updates) => Ok(json!({ "ok": true, "updates": updates })),
        Err(e) => Ok(json!({ "ok": false, "error": e.to_string(), "updates": [] })),
    }
}

pub async fn profile_update_all(args: &[Value]) -> Result<Value, String> {
    let profile_id = arg_str(args, 0);
    let Some(p) = store::snapshot().profile(&profile_id).cloned() else {
        return Ok(json!({ "ok": false, "error": "Profil bulunamadı." }));
    };

    emit_progress(json!({
        "profileId": profile_id,
        "stage": "Güncellemeler kontrol ediliyor...",
        "percent": 10,
        "active": true
    }));

    let dir = ensure_instance_structure(&p.id);
    let updates = match check_folder_updates_typed(&dir, &p.mc_version, &p.loader).await {
        Ok(u) => u,
        Err(e) => {
            emit_progress(json!({ "profileId": profile_id, "stage": "", "percent": 0, "active": false }));
            return Ok(json!({ "ok": false, "error": e.to_string() }));
        }
    };

    if updates.is_empty() {
        emit_progress(json!({ "profileId": profile_id, "stage": "", "percent": 0, "active": false }));
        return Ok(json!({ "ok": true, "updated": 0 }));
    }

    let bl = api::fetch_blacklist(false).await;
    let total = updates.len();
    let mods_dir = dir.join("mods");
    let mut updated = 0usize;

    for (idx, u) in updates.into_iter().enumerate() {
        let step = idx + 1;
        let pct = 15 + ((step as f64 / total as f64) * 80.0).round() as i64;
        emit_progress(json!({
            "profileId": profile_id,
            "stage": format!("Modlar güncelleniyor ({}/{})", step, total),
            "percent": pct,
            "detail": u.new_filename,
            "active": true
        }));

        let Ok(safe_old) = safe_file_name(&u.filename) else {
            continue;
        };
        let Ok(safe_new) = safe_file_name(&u.new_filename) else {
            continue;
        };

        let resp = http()
            .get(&u.download_url)
            .timeout(Duration::from_secs(30))
            .send()
            .await;
        let Ok(res) = resp else { continue };
        if !res.status().is_success() {
            continue;
        }
        let Ok(bytes) = res.bytes().await else { continue };

        // Security: verify SHA-1 digest if provided by Modrinth
        if let Some(ref expected) = u.expected_sha1 {
            if !expected.is_empty() && sha1_hex(&bytes).to_lowercase() != expected.to_lowercase() {
                continue;
            }
        }

        // Security: stage to temp file and verify against cheat blacklist before activating
        let tmp_verify = mods_dir.join(format!(".{}.verify-{}.tmp", safe_new, std::process::id()));
        if fs::write(&tmp_verify, &bytes).is_err() {
            continue;
        }
        let meta = parse_mod_jar_meta(&tmp_verify);
        let hit = check_single_mod(&safe_new, meta.as_ref(), &bl);
        let _ = fs::remove_file(&tmp_verify);
        if hit.is_some() {
            continue;
        }

        let was_disabled = safe_old.to_ascii_lowercase().ends_with(".disabled");
        let target_name = if was_disabled {
            format!("{}.disabled", safe_new)
        } else {
            safe_new
        };
        let old_path = mods_dir.join(&safe_old);
        let new_path = mods_dir.join(&target_name);
        if write_file_atomic(&new_path, &bytes, false).is_err() {
            continue;
        }
        if old_path != new_path && old_path.exists() {
            let _ = fs::remove_file(&old_path);
        }
        updated += 1;
    }

    emit_progress(json!({ "profileId": profile_id, "stage": "", "percent": 0, "active": false }));
    Ok(json!({ "ok": true, "updated": updated }))
}

pub fn profile_apply_fps_options(args: &[Value]) -> Result<Value, String> {
    let profile_id = arg_str(args, 0);
    let dir = ensure_instance_structure(&profile_id);
    Ok(apply_ultra_fps_options(&dir))
}

pub async fn profile_install_recommended(args: &[Value]) -> Result<Value, String> {
    let profile_id = arg_str(args, 0);
    let mode = arg_opt_str(args, 1).unwrap_or_else(|| "full".to_string());
    let Some(p) = store::snapshot().profile(&profile_id).cloned() else {
        return Ok(json!({ "ok": false, "error": "Profil bulunamadı." }));
    };
    if p.loader != "fabric" {
        return Ok(json!({ "ok": false, "error": "Önerilen FPS paketi Fabric profilleri içindir." }));
    }

    emit_progress(json!({
        "profileId": profile_id,
        "stage": "Önerilen paket listesi alınıyor...",
        "percent": 5,
        "active": true
    }));

    let pack = match api::fetch_modpack().await {
        Ok(v) => v,
        Err(e) => {
            emit_progress(json!({ "profileId": profile_id, "stage": "", "percent": 0, "active": false }));
            return Ok(json!({ "ok": false, "error": e.to_string() }));
        }
    };

    let all_mods = pack
        .get("mods")
        .and_then(Value::as_array)
        .cloned()
        .unwrap_or_default();
    let mods: Vec<Value> = if mode == "lite" {
        all_mods
            .into_iter()
            .filter(|m| {
                m.get("lite").and_then(Value::as_bool).unwrap_or(false)
                    || m.get("category").and_then(Value::as_str) == Some("Optimizasyon")
                    || m.get("slug").and_then(Value::as_str) == Some("fabric-api")
            })
            .collect()
    } else {
        all_mods
    };

    if mods.is_empty() {
        emit_progress(json!({ "profileId": profile_id, "stage": "", "percent": 0, "active": false }));
        return Ok(json!({ "ok": false, "error": "Önerilen mod listesi boş." }));
    }

    let bl = api::fetch_blacklist(false).await;
    let inst_dir = ensure_instance_structure(&p.id);
    let inst_dir_str = inst_dir.to_string_lossy().to_string();
    let mut installed: Vec<String> = Vec::new();
    let mut skipped: Vec<String> = Vec::new();
    let total = mods.len();

    for (i, m) in mods.iter().enumerate() {
        let slug = m.get("slug").and_then(Value::as_str).unwrap_or("");
        let name = m
            .get("name")
            .and_then(Value::as_str)
            .filter(|s| !s.is_empty())
            .unwrap_or(slug);
        let pct = (((i as f64 + 0.5) / total as f64) * 95.0).round() as i64;
        emit_progress(json!({
            "profileId": profile_id,
            "stage": format!("Önerilen modlar kuruluyor ({}/{})", i + 1, total),
            "percent": pct,
            "detail": name,
            "active": true
        }));

        let params = json!({
            "projectIdOrSlug": slug,
            "projectType": "mod",
            "instanceDir": inst_dir_str,
            "mcVersion": p.mc_version,
            "loader": p.loader,
            "crossMinor": false
        });
        match install_modrinth_project(&params, &bl).await {
            Ok(r) => {
                if let Some(arr) = r.get("installed").and_then(Value::as_array) {
                    for item in arr {
                        if let Some(s) = item.as_str() {
                            installed.push(s.to_string());
                        }
                    }
                }
                if let Some(sk) = r.get("skipped").and_then(Value::as_str) {
                    if !sk.is_empty() {
                        skipped.push(sk.to_string());
                    }
                }
            }
            Err(e) => {
                skipped.push(format!("{}: {}", name, e));
            }
        }
    }

    emit_progress(json!({ "profileId": profile_id, "stage": "", "percent": 0, "active": false }));
    Ok(json!({
        "ok": true,
        "installedCount": installed.len(),
        "skipped": skipped
    }))
}

pub async fn profile_scan_cheats(args: &[Value]) -> Result<Value, String> {
    let profile_id = arg_str(args, 0);
    let bl = api::fetch_blacklist(true).await;
    let dir = ensure_instance_structure(&profile_id);
    Ok(scan_mods_folder(&dir, &bl))
}

// -----------------------------------------------------------------------------
// Modrinth
// -----------------------------------------------------------------------------

pub async fn modrinth_search(args: &[Value]) -> Result<Value, String> {
    let params = arg_val(args, 0);
    let bl = api::fetch_blacklist(false).await;
    let clean = json!({
        "query": params.get("query").and_then(Value::as_str).unwrap_or(""),
        "projectType": params.get("projectType").and_then(Value::as_str).unwrap_or("mod"),
        "mcVersion": params.get("mcVersion").and_then(Value::as_str).unwrap_or("1.21.11"),
        "loader": params.get("loader").and_then(Value::as_str).unwrap_or("fabric"),
        "category": params.get("category").and_then(Value::as_str),
        "index": params.get("index").and_then(Value::as_str).unwrap_or("downloads"),
        "limit": params.get("limit").and_then(Value::as_u64).unwrap_or(30),
        "offset": params.get("offset").and_then(Value::as_u64).unwrap_or(0),
        "crossMinor": params.get("crossMinor").and_then(Value::as_bool).unwrap_or(false)
    });
    match search_modrinth(&clean, &bl).await {
        Ok(mut res) => {
            if let Some(obj) = res.as_object_mut() {
                obj.insert("ok".into(), Value::Bool(true));
            }
            Ok(res)
        }
        Err(e) => Ok(json!({
            "ok": false,
            "error": e.to_string(),
            "hits": [],
            "total_hits": 0
        })),
    }
}

pub async fn modrinth_install(args: &[Value]) -> Result<Value, String> {
    let params = arg_val(args, 0);
    let profile_id = params
        .get("profileId")
        .and_then(Value::as_str)
        .unwrap_or("");
    let slug = params
        .get("projectIdOrSlug")
        .and_then(Value::as_str)
        .unwrap_or("");
    let ptype = params
        .get("projectType")
        .and_then(Value::as_str)
        .unwrap_or("mod");

    let cfg = store::snapshot();
    let Some(p) = cfg.profile(profile_id).cloned() else {
        return Ok(json!({ "ok": false, "error": "Profil bulunamadı." }));
    };

    let bl = api::fetch_blacklist(false).await;
    let inst_dir = ensure_instance_structure(&p.id);
    let cross_minor =
        params.get("crossMinor").and_then(Value::as_bool) != Some(false)
            && cfg.settings.allow_cross_minor_packs;

    let req = json!({
        "projectIdOrSlug": slug,
        "projectType": ptype,
        "instanceDir": inst_dir.to_string_lossy(),
        "mcVersion": p.mc_version,
        "loader": p.loader,
        "crossMinor": cross_minor
    });

    match install_modrinth_project(&req, &bl).await {
        Ok(res) => {
            let installed: Vec<String> = res
                .get("installed")
                .and_then(Value::as_array)
                .map(|a| {
                    a.iter()
                        .filter_map(|v| v.as_str().map(|s| s.to_string()))
                        .collect()
                })
                .unwrap_or_default();
            let skipped = res
                .get("skipped")
                .and_then(Value::as_str)
                .filter(|s| !s.is_empty());
            if let Some(sk) = skipped {
                if installed.is_empty() {
                    return Ok(json!({ "ok": false, "error": sk }));
                }
            }

            // Post-install verify against blacklist JAR metadata
            if ptype == "mod" {
                let folder = instance_dir(&p.id).join(folder_for_content_type("mod"));
                for fn_name in &installed {
                    let full = folder.join(Path::new(fn_name).file_name().unwrap_or_default());
                    let meta = parse_mod_jar_meta(&full);
                    if let Some(hit) = check_single_mod(fn_name, meta.as_ref(), &bl) {
                        let _ = fs::remove_file(&full);
                        let reason = hit.get("reason").and_then(Value::as_str).unwrap_or("");
                        return Ok(json!({
                            "ok": false,
                            "error": format!("Güvenlik engeli: {}", reason)
                        }));
                    }
                }
            }

            Ok(json!({ "ok": true, "installed": installed }))
        }
        Err(e) => Ok(json!({ "ok": false, "error": e.to_string() })),
    }
}

// -----------------------------------------------------------------------------
// Minecraft runner & version catalog
// -----------------------------------------------------------------------------

pub async fn mc_list_versions(args: &[Value]) -> Result<Value, String> {
    let include_snapshots = arg_bool(args, 0, false);
    let versions = fetch_minecraft_versions(include_snapshots)
        .await
        .map_err(|e| e.to_string())?;
    Ok(json!({ "ok": true, "versions": versions }))
}

pub async fn mc_list_loader_versions(args: &[Value]) -> Result<Value, String> {
    let raw_loader = arg_str(args, 0);
    let safe_loader = if ALLOWED_LOADERS.contains(&raw_loader.as_str()) {
        raw_loader.as_str()
    } else {
        "fabric"
    };
    let mc_ver = arg_opt_str(args, 1)
        .filter(|s| !s.is_empty())
        .unwrap_or_else(|| "1.21.11".to_string());
    let versions = fetch_loader_versions(safe_loader, &mc_ver)
        .await
        .map_err(|e| e.to_string())?;
    Ok(json!({ "ok": true, "versions": versions }))
}

pub async fn mc_launch(app: &AppHandle, args: &[Value]) -> Result<Value, String> {
    let profile_id = arg_str(args, 0);
    let quick_connect = arg_bool(args, 1, false);
    let hwid = machine_hwid();

    let cb = LaunchCallbacks {
        on_progress: Arc::new(|p| emit_progress(p)),
        on_log: Arc::new(|e| emit_log(e)),
        on_state_change: Arc::new(|| emit_state()),
    };

    let app_hide = app.clone();
    let on_hide: Arc<dyn Fn() + Send + Sync> = Arc::new(move || {
        if let Some(w) = app_hide.get_webview_window("main") {
            let _ = w.hide();
        }
    });

    let app_show = app.clone();
    let on_show: Arc<dyn Fn() + Send + Sync> = Arc::new(move || {
        if let Some(w) = app_show.get_webview_window("main") {
            let _ = w.show();
            let _ = w.set_focus();
        }
    });

    let res = launch_profile(
        &profile_id,
        &hwid,
        cb,
        on_hide,
        on_show,
        quick_connect,
    )
    .await;
    Ok(res)
}

pub fn mc_stop(args: &[Value]) -> Result<Value, String> {
    let profile_id = arg_str(args, 0);
    Ok(json!({ "ok": stop_instance(&profile_id) }))
}

pub fn mc_get_logs(args: &[Value]) -> Result<Value, String> {
    let profile_id = arg_str(args, 0);
    Ok(json!({ "ok": true, "logs": get_profile_logs(&profile_id) }))
}
