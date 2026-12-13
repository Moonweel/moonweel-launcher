//! Self-updater client & native helper handoff (port of `electron/updater.ts`).

use mw_core::api::fetch_server_status;
use mw_core::paths::{data_root, legacy_electron_user_data, resource};
use mw_core::util::{download_file, hidden_command, hidden_tokio_command, sha256_file, write_file_atomic};
use mw_core::APP_VERSION;
use once_cell::sync::Lazy;
use parking_lot::Mutex;
use regex::Regex;
use serde::Serialize;
use serde_json::{json, Value};
use std::io::Write;
use std::os::windows::process::CommandExt;
use std::path::{Path, PathBuf};
use std::process::Stdio;
use std::sync::atomic::{AtomicBool, Ordering};
use std::sync::Arc;
use std::time::Duration;

const ALLOWED_PREFIX: &str = "https://moonweel.net/launcher/download/";
const UPDATER_HELPER_NAME: &str = "moonweel-updater.exe";
const DOWNLOAD_IDLE_MS: u64 = 30_000;
const DOWNLOAD_OVERALL_MS: u64 = 20 * 60_000;
const FAILURE_COOLDOWN_MS: i64 = 6 * 60 * 60 * 1000;
const INITIAL_CHECK_DELAY_MS: u64 = 2_500;
const POLL_INTERVAL_MS: u64 = 5 * 60 * 1000;
const CREATE_NEW_PROCESS_GROUP: u32 = 0x0000_0200;

#[derive(Clone, Debug, Serialize)]
#[serde(rename_all = "camelCase")]
struct UpdateState {
    phase: String,
    current_version: String,
    latest_version: String,
    notes: String,
    download_url: String,
    size_bytes: u64,
    sha256: String,
    percent: u32,
    downloaded_path: String,
    error: String,
    checked_at: Option<i64>,
}

impl Default for UpdateState {
    fn default() -> Self {
        Self {
            phase: "idle".to_string(),
            current_version: APP_VERSION.to_string(),
            latest_version: APP_VERSION.to_string(),
            notes: String::new(),
            download_url: String::new(),
            size_bytes: 0,
            sha256: String::new(),
            percent: 0,
            downloaded_path: String::new(),
            error: String::new(),
            checked_at: None,
        }
    }
}

impl UpdateState {
    fn to_value(&self) -> Value {
        serde_json::to_value(self).unwrap_or(Value::Null)
    }
}

#[derive(Clone, Debug)]
struct UpdateFailureInfo {
    to: String,
    ts: i64,
}

static STATE: Lazy<Mutex<UpdateState>> = Lazy::new(|| Mutex::new(UpdateState::default()));
static LISTENER: Lazy<Mutex<Option<Arc<dyn Fn(Value) + Send + Sync>>>> = Lazy::new(|| Mutex::new(None));
static LAST_FAILURE: Lazy<Mutex<Option<UpdateFailureInfo>>> = Lazy::new(|| Mutex::new(None));
static SCHEDULER_TASK: Lazy<Mutex<Option<tokio::task::JoinHandle<()>>>> = Lazy::new(|| Mutex::new(None));

static DOWNLOAD_IN_FLIGHT: AtomicBool = AtomicBool::new(false);
static INSTALL_IN_FLIGHT: AtomicBool = AtomicBool::new(false);
static UPDATE_HANDED_OFF: AtomicBool = AtomicBool::new(false);

static SHA256_RE: Lazy<Regex> = Lazy::new(|| Regex::new(r"^[a-f0-9]{64}$").unwrap());
static INSTALLER_VER_RE: Lazy<Regex> =
    Lazy::new(|| Regex::new(r"(?i)^MoonweelLauncher-Setup-(\d+\.\d+\.\d+)\.exe$").unwrap());
static NESTED_DIR_RE: Lazy<Regex> =
    Lazy::new(|| Regex::new(r"(?i)([\\/]+Programs)(?:[\\/]+Moonweel)+([\\/]+Moonweel Launcher)$").unwrap());
static STAGED_UPDATER_RE: Lazy<Regex> = Lazy::new(|| Regex::new(r"(?i)^moonweel-updater.*\.exe$").unwrap());
static SAFE_VER_STRIP_RE: Lazy<Regex> = Lazy::new(|| Regex::new(r"[^0-9A-Za-z._-]").unwrap());
static HTTP_STATUS_RE: Lazy<Regex> = Lazy::new(|| Regex::new(r"^HTTP (\d{3})\b").unwrap());

fn notify_state(snap: Value) {
    let cb = LISTENER.lock().clone();
    if let Some(cb) = cb {
        cb(snap);
    }
}

pub fn set_update_listener(cb: impl Fn(Value) + Send + Sync + 'static) {
    *LISTENER.lock() = Some(Arc::new(cb));
}

pub fn get_update_state() -> Value {
    STATE.lock().to_value()
}

fn parse_js_int(s: &str) -> i64 {
    let t = s.trim_start();
    let bytes = t.as_bytes();
    if bytes.is_empty() {
        return 0;
    }
    let mut i = 0;
    if bytes[0] == b'+' || bytes[0] == b'-' {
        i = 1;
    }
    let start_digits = i;
    while i < bytes.len() && bytes[i].is_ascii_digit() {
        i += 1;
    }
    if i == start_digits {
        return 0;
    }
    t[..i].parse::<i64>().unwrap_or(0)
}

pub fn compare_semver(a: &str, b: &str) -> i32 {
    let parse = |raw: &str| -> [i64; 3] {
        let s = if raw.is_empty() { "0.0.0" } else { raw };
        let stripped = s.strip_prefix('v').or_else(|| s.strip_prefix('V')).unwrap_or(s);
        let mut parts = [0i64; 3];
        for (idx, seg) in stripped.split('.').take(3).enumerate() {
            parts[idx] = parse_js_int(seg);
        }
        parts
    };
    let pa = parse(a);
    let pb = parse(b);
    for i in 0..3 {
        if pa[i] > pb[i] {
            return 1;
        }
        if pa[i] < pb[i] {
            return -1;
        }
    }
    0
}

fn extract_installer_version(file_name: &str) -> Option<String> {
    INSTALLER_VER_RE
        .captures(file_name.trim())
        .and_then(|c| c.get(1))
        .map(|m| m.as_str().to_string())
}

fn normalize_nested_install_dir(dir_path: &str) -> String {
    let cleaned = dir_path.trim_end_matches(&['\\', '/'][..]);
    NESTED_DIR_RE.replace(cleaned, "${1}${2}").into_owned()
}

fn url_basename(url: &str) -> String {
    let without_query = url.split(&['?', '#'][..]).next().unwrap_or(url);
    let trimmed = without_query.trim_end_matches(&['/', '\\'][..]);
    let base = trimmed.rsplit(&['/', '\\'][..]).next().unwrap_or("");
    if base.is_empty() || base == "." || base == ".." {
        String::new()
    } else {
        base.to_string()
    }
}

fn get_updates_dir() -> PathBuf {
    let dir = data_root().join("updates");
    let _ = std::fs::create_dir_all(&dir);
    dir
}

struct ReleaseCandidate {
    url: String,
    sha: String,
    size: u64,
}

fn extract_candidate(obj: Option<&Value>) -> ReleaseCandidate {
    let Some(o) = obj else {
        return ReleaseCandidate { url: String::new(), sha: String::new(), size: 0 };
    };
    let url = {
        let u = crate::js_str_or(o.get("url"), "").trim().to_string();
        if !u.is_empty() {
            u
        } else {
            crate::js_str_or(o.get("downloadUrl"), "").trim().to_string()
        }
    };
    let sha = crate::js_str_or(o.get("sha256"), "").trim().to_ascii_lowercase();
    let size = {
        let sb = crate::js_num(o.get("sizeBytes"));
        if sb.is_finite() && sb > 0.0 {
            sb as u64
        } else {
            let s = crate::js_num(o.get("size"));
            if s.is_finite() && s > 0.0 {
                s as u64
            } else {
                0
            }
        }
    };
    ReleaseCandidate { url, sha, size }
}

pub async fn check_for_updates(
    auto_download: bool,
    silent: bool,
    timeout_ms: Option<u64>,
    allow_during_install: bool,
) -> Value {
    if DOWNLOAD_IN_FLIGHT.load(Ordering::SeqCst)
        || (INSTALL_IN_FLIGHT.load(Ordering::SeqCst) && !allow_during_install)
    {
        return get_update_state();
    }

    let before = STATE.lock().clone();
    if !silent {
        let snap = {
            let mut st = STATE.lock();
            st.phase = "checking".to_string();
            st.error.clear();
            st.to_value()
        };
        notify_state(snap);
    }

    let res = fetch_server_status(timeout_ms.unwrap_or(7000)).await;
    if INSTALL_IN_FLIGHT.load(Ordering::SeqCst) && !allow_during_install {
        return get_update_state();
    }

    let ok_false = res.get("ok").and_then(|v| v.as_bool()) == Some(false);
    let rel = res.get("release");
    let rel_offline = rel
        .and_then(|r| r.get("offline"))
        .map(|v| crate::truthy(Some(v)))
        .unwrap_or(false);
    let rel_version_raw = rel
        .and_then(|r| r.get("version"))
        .map(|v| crate::js_str_or(Some(v), ""))
        .unwrap_or_default();

    if !res.is_object() || ok_false || rel_offline || rel_version_raw.trim().is_empty() {
        // Server unreachable: never report "up to date" and never drop an already prepared update.
        let keep_phase = before.phase == "ready" || before.phase == "available";
        if keep_phase
            && (before.phase != "ready"
                || (!before.downloaded_path.is_empty() && Path::new(&before.downloaded_path).exists()))
        {
            let snap = {
                let mut st = STATE.lock();
                *st = before;
                st.to_value()
            };
            notify_state(snap);
        } else if !silent {
            let snap = {
                let mut st = STATE.lock();
                st.phase = "error".to_string();
                st.error = "Güncelleme sunucusuna ulaşılamadı. İnternet bağlantını kontrol et.".to_string();
                st.checked_at = Some(mw_core::now_ms());
                st.to_value()
            };
            notify_state(snap);
        }
        return get_update_state();
    }

    let latest = rel_version_raw.trim().to_string();
    let notes = rel
        .and_then(|r| r.get("notes"))
        .map(|v| crate::js_str_or(Some(v), ""))
        .unwrap_or_default()
        .trim()
        .to_string();

    let win_cand = extract_candidate(rel.and_then(|r| r.get("windows")));
    let root_cand = extract_candidate(rel);

    let is_valid_for_latest = |c: &ReleaseCandidate| -> bool {
        if !c.url.starts_with(ALLOWED_PREFIX) || !SHA256_RE.is_match(&c.sha) {
            return false;
        }
        let base = url_basename(&c.url);
        if base.is_empty() {
            return false;
        }
        match extract_installer_version(&base) {
            Some(fv) => compare_semver(&fv, &latest) == 0,
            None => true,
        }
    };

    let picked = if is_valid_for_latest(&win_cand) {
        win_cand
    } else if is_valid_for_latest(&root_cand) {
        root_cand
    } else {
        ReleaseCandidate { url: String::new(), sha: String::new(), size: 0 }
    };

    if compare_semver(&latest, APP_VERSION) > 0
        && picked.url.starts_with(ALLOWED_PREFIX)
        && SHA256_RE.is_match(&picked.sha)
    {
        let safe_file = url_basename(&picked.url);
        if !safe_file.is_empty() {
            let target_path = get_updates_dir().join(&safe_file);

            // Reuse if already downloaded & size + SHA-256 match
            if target_path.is_file() {
                let tp = target_path.clone();
                let expected_size = picked.size;
                let expected_sha = picked.sha.clone();
                let verified = tokio::task::spawn_blocking(move || -> bool {
                    if expected_size > 0 {
                        match std::fs::metadata(&tp) {
                            Ok(m) if m.len() == expected_size => {}
                            _ => return false,
                        }
                    }
                    match sha256_file(&tp) {
                        Ok(actual) => actual.eq_ignore_ascii_case(&expected_sha),
                        Err(_) => false,
                    }
                })
                .await
                .unwrap_or(false);

                if verified {
                    let snap = {
                        let mut st = STATE.lock();
                        *st = UpdateState {
                            phase: "ready".to_string(),
                            current_version: APP_VERSION.to_string(),
                            latest_version: latest,
                            notes,
                            download_url: picked.url,
                            size_bytes: picked.size,
                            sha256: picked.sha,
                            percent: 100,
                            downloaded_path: target_path.to_string_lossy().into_owned(),
                            error: String::new(),
                            checked_at: Some(mw_core::now_ms()),
                        };
                        st.to_value()
                    };
                    notify_state(snap);
                    return get_update_state();
                } else {
                    let _ = std::fs::remove_file(&target_path);
                }
            }

            let snap = {
                let mut st = STATE.lock();
                *st = UpdateState {
                    phase: "available".to_string(),
                    current_version: APP_VERSION.to_string(),
                    latest_version: latest,
                    notes,
                    download_url: picked.url,
                    size_bytes: picked.size,
                    sha256: picked.sha,
                    percent: 0,
                    downloaded_path: String::new(),
                    error: String::new(),
                    checked_at: Some(mw_core::now_ms()),
                };
                st.to_value()
            };
            notify_state(snap);

            if auto_download {
                return download_update().await;
            }
            return get_update_state();
        }
    }

    let snap = {
        let mut st = STATE.lock();
        st.phase = "up-to-date".to_string();
        st.latest_version = latest;
        st.notes = notes;
        st.error.clear();
        st.checked_at = Some(mw_core::now_ms());
        st.to_value()
    };
    notify_state(snap);
    get_update_state()
}

struct AtomicResetGuard(&'static AtomicBool);
impl Drop for AtomicResetGuard {
    fn drop(&mut self) {
        self.0.store(false, Ordering::SeqCst);
    }
}

fn format_download_error(err: &anyhow::Error) -> String {
    let msg = err.to_string();
    if msg.contains("zaman aşımına uğradı") || msg.contains("çok uzun sürdü") {
        return "Güncelleme indirmesi zaman aşımına uğradı (bağlantı durdu). Tekrar denenecek.".to_string();
    }
    if let Some(caps) = HTTP_STATUS_RE.captures(&msg) {
        if let Some(code) = caps.get(1) {
            return format!("Güncelleme indirilemedi (HTTP {}).", code.as_str());
        }
    }
    if msg.trim().is_empty() {
        "Güncelleme indirilirken hata oluştu.".to_string()
    } else {
        msg
    }
}

pub async fn download_update() -> Value {
    if DOWNLOAD_IN_FLIGHT
        .compare_exchange(false, true, Ordering::SeqCst, Ordering::SeqCst)
        .is_err()
    {
        return get_update_state();
    }
    let _dl_guard = AtomicResetGuard(&DOWNLOAD_IN_FLIGHT);

    let (download_url, expected_sha, expected_size) = {
        let st = STATE.lock();
        if st.download_url.is_empty()
            || !st.download_url.starts_with(ALLOWED_PREFIX)
            || !SHA256_RE.is_match(&st.sha256)
        {
            let mut copy = st.clone();
            copy.phase = "error".to_string();
            copy.error = "Geçerli bir güncelleme paketi bulunamadı.".to_string();
            return copy.to_value();
        }
        (st.download_url.clone(), st.sha256.clone(), st.size_bytes)
    };

    let dir = get_updates_dir();
    let safe_file = url_basename(&download_url);
    if safe_file.is_empty() {
        let mut copy = STATE.lock().clone();
        copy.phase = "error".to_string();
        copy.error = "Geçerli bir güncelleme paketi bulunamadı.".to_string();
        return copy.to_value();
    }
    let final_path = dir.join(&safe_file);
    let part_path = PathBuf::from(format!("{}.part", final_path.display()));

    let snap = {
        let mut st = STATE.lock();
        st.phase = "downloading".to_string();
        st.percent = 1;
        st.error.clear();
        st.to_value()
    };
    notify_state(snap);

    let outcome: Result<(), String> = async {
        // Clean only leftover .part files before downloading; preserve previously verified .exe until verified & renamed.
        if let Ok(entries) = std::fs::read_dir(&dir) {
            for ent in entries.flatten() {
                if let Some(name) = ent.file_name().to_str() {
                    if name.ends_with(".part") {
                        let _ = std::fs::remove_file(ent.path());
                    }
                }
            }
        }

        // Download to `<final_path>.part` so existing verified installer stays untouched until SHA-256 + size pass.
        let mut last_emit: i64 = 0;
        let fallback_total = expected_size;
        download_file(
            &download_url,
            &part_path,
            DOWNLOAD_IDLE_MS,
            DOWNLOAD_OVERALL_MS,
            move |done, total| {
                let tot = if total > 0 { total } else { fallback_total };
                let now = mw_core::now_ms();
                if tot > 0 && now - last_emit >= 200 {
                    last_emit = now;
                    let pct = crate::js_round((done as f64 / tot as f64) * 98.0).clamp(1.0, 98.0) as u32;
                    let snap = {
                        let mut st = STATE.lock();
                        st.percent = pct;
                        st.to_value()
                    };
                    notify_state(snap);
                }
            },
        )
        .await
        .map_err(|e| format_download_error(&e))?;

        if expected_size > 0 {
            let actual_size = std::fs::metadata(&part_path)
                .map(|m| m.len())
                .map_err(|_| "İndirilen dosya boyutu doğrulanamadı.".to_string())?;
            if actual_size != expected_size {
                let _ = std::fs::remove_file(&part_path);
                return Err("İndirilen dosya boyutu doğrulanamadı.".to_string());
            }
        }

        let part_for_hash = part_path.clone();
        let actual_sha = tokio::task::spawn_blocking(move || sha256_file(&part_for_hash))
            .await
            .map_err(|_| "Güncelleme SHA-256 güvenlik doğrulamasından geçemedi.".to_string())?
            .map_err(|_| "Güncelleme SHA-256 güvenlik doğrulamasından geçemedi.".to_string())?;
        if !actual_sha.eq_ignore_ascii_case(&expected_sha) {
            let _ = std::fs::remove_file(&part_path);
            return Err("Güncelleme SHA-256 güvenlik doğrulamasından geçemedi.".to_string());
        }

        if final_path.exists() {
            let _ = std::fs::remove_file(&final_path);
        }
        if std::fs::rename(&part_path, &final_path).is_err() {
            std::fs::copy(&part_path, &final_path)
                .map_err(|e| format!("Güncelleme dosyası kaydedilemedi: {}", e))?;
            let _ = std::fs::remove_file(&part_path);
        }

        // Clean older cached installers only after the newest package is safely verified & in place.
        if let Ok(entries) = std::fs::read_dir(&dir) {
            for ent in entries.flatten() {
                if let Some(name) = ent.file_name().to_str() {
                    if (name.ends_with(".exe") || name.ends_with(".part"))
                        && name != safe_file
                        && !STAGED_UPDATER_RE.is_match(name)
                    {
                        let _ = std::fs::remove_file(ent.path());
                    }
                }
            }
        }

        Ok(())
    }
    .await;

    match outcome {
        Ok(()) => {
            let snap = {
                let mut st = STATE.lock();
                st.phase = "ready".to_string();
                st.percent = 100;
                st.downloaded_path = final_path.to_string_lossy().into_owned();
                st.error.clear();
                st.to_value()
            };
            notify_state(snap);
            get_update_state()
        }
        Err(msg) => {
            let _ = std::fs::remove_file(&part_path);
            let snap = {
                let mut st = STATE.lock();
                st.phase = "error".to_string();
                st.percent = 0;
                st.error = msg;
                st.to_value()
            };
            notify_state(snap);
            get_update_state()
        }
    }
}

pub fn is_update_handed_off() -> bool {
    UPDATE_HANDED_OFF.load(Ordering::SeqCst)
}

fn marker_candidates(filename: &str) -> Vec<PathBuf> {
    let legacy = legacy_electron_user_data();
    let mut list = vec![get_updates_dir().join(filename)];
    if !legacy.as_os_str().is_empty() {
        list.push(legacy.join("updates").join(filename));
        list.push(legacy.join(filename));
    }
    list
}

pub fn consume_just_updated_info() -> Option<Value> {
    for p in marker_candidates("just-updated.json") {
        if !p.is_file() {
            continue;
        }
        let text = match std::fs::read_to_string(&p) {
            Ok(t) => t,
            Err(_) => continue,
        };
        let _ = std::fs::remove_file(&p);
        let raw: Value = match serde_json::from_str(text.trim_start_matches('\u{feff}')) {
            Ok(v) => v,
            Err(_) => continue,
        };
        if let Some(to) = raw.get("to").and_then(|v| v.as_str()) {
            if compare_semver(APP_VERSION, to) >= 0 {
                let from = crate::js_str_or(raw.get("from"), "");
                let ts_f = crate::js_num(raw.get("ts"));
                let ts = if ts_f.is_finite() && ts_f != 0.0 {
                    ts_f as i64
                } else {
                    mw_core::now_ms()
                };
                return Some(json!({ "from": from, "to": to, "ts": ts }));
            }
        }
    }
    None
}

pub fn consume_update_failed_info() -> Option<Value> {
    for p in marker_candidates("update-failed.json") {
        if !p.is_file() {
            continue;
        }
        let text = match std::fs::read_to_string(&p) {
            Ok(t) => t,
            Err(_) => continue,
        };
        let _ = std::fs::remove_file(&p);
        let raw: Value = match serde_json::from_str(text.trim_start_matches('\u{feff}')) {
            Ok(v) => v,
            Err(_) => continue,
        };
        if let Some(to) = raw.get("to").and_then(|v| v.as_str()) {
            let code_f = crate::js_num(raw.get("code"));
            let code = if code_f.is_finite() { code_f as i64 } else { 0 };
            let ts_f = crate::js_num(raw.get("ts"));
            let ts = if ts_f.is_finite() && ts_f != 0.0 {
                ts_f as i64
            } else {
                mw_core::now_ms()
            };
            *LAST_FAILURE.lock() = Some(UpdateFailureInfo { to: to.to_string(), ts });
            return Some(json!({ "to": to, "code": code, "ts": ts }));
        }
    }
    None
}

pub fn recently_failed_to_install(version: &str) -> bool {
    let guard = LAST_FAILURE.lock();
    match &*guard {
        Some(info) => info.to == version && mw_core::now_ms() - info.ts < FAILURE_COOLDOWN_MS,
        None => false,
    }
}

async fn wait_for_file(file_path: &Path, timeout_ms: u64) -> bool {
    let deadline = tokio::time::Instant::now() + Duration::from_millis(timeout_ms);
    while tokio::time::Instant::now() < deadline {
        if file_path.exists() {
            return true;
        }
        tokio::time::sleep(Duration::from_millis(60)).await;
    }
    file_path.exists()
}

async fn is_process_running(image_name: &str) -> bool {
    if !cfg!(windows) || image_name.is_empty() {
        return false;
    }
    let filter = format!("IMAGENAME eq {}", image_name);
    let mut cmd = hidden_tokio_command("tasklist");
    cmd.args(["/FI", &filter, "/NH", "/FO", "CSV"]).kill_on_drop(true);
    match tokio::time::timeout(Duration::from_millis(3000), cmd.output()).await {
        Ok(Ok(out)) => {
            let txt = String::from_utf8_lossy(&out.stdout).to_ascii_lowercase();
            txt.contains(&image_name.to_ascii_lowercase())
        }
        _ => false,
    }
}

fn shell_execute_open(target: &Path, params: Option<&str>) -> bool {
    use windows::core::{HSTRING, PCWSTR};
    use windows::Win32::UI::Shell::ShellExecuteW;
    use windows::Win32::UI::WindowsAndMessaging::SW_SHOWNORMAL;
    let verb = HSTRING::from("open");
    let file = HSTRING::from(target.as_os_str());
    let params_h = params.map(HSTRING::from);
    unsafe {
        let r = ShellExecuteW(
            None,
            &verb,
            &file,
            params_h
                .as_ref()
                .map(|p| PCWSTR(p.as_ptr()))
                .unwrap_or(PCWSTR::null()),
            PCWSTR::null(),
            SW_SHOWNORMAL,
        );
        r.0 as isize > 32
    }
}

fn spawn_silent_installer_fallback(installer: &Path, install_dir: &str) -> bool {
    let trimmed = install_dir.trim_end_matches(&['\\', '/'][..]);
    let mut cmd = hidden_command(installer);
    // NSIS requires /D= to be unquoted and the very last argument.
    cmd.raw_arg(format!("/S /currentuser /D={}", trimmed))
        .creation_flags(mw_core::util::CREATE_NO_WINDOW | CREATE_NEW_PROCESS_GROUP)
        .stdin(Stdio::null())
        .stdout(Stdio::null())
        .stderr(Stdio::null());
    cmd.spawn().is_ok()
}

struct InstallGuard;
impl Drop for InstallGuard {
    fn drop(&mut self) {
        if !UPDATE_HANDED_OFF.load(Ordering::SeqCst) {
            INSTALL_IN_FLIGHT.store(false, Ordering::SeqCst);
        }
    }
}

pub async fn install_downloaded_update(
    relaunch: bool,
    on_before_exit: Option<Box<dyn FnOnce() + Send>>,
) -> Value {
    if INSTALL_IN_FLIGHT.load(Ordering::SeqCst) {
        return json!({ "ok": false, "error": "Güncelleme kurulumu zaten başlatıldı." });
    }
    {
        let st = STATE.lock();
        if st.phase != "ready"
            || st.downloaded_path.is_empty()
            || !Path::new(&st.downloaded_path).exists()
        {
            return json!({ "ok": false, "error": "İndirilmiş hazır güncelleme bulunamadı." });
        }
    }
    if cfg!(debug_assertions) {
        return json!({ "ok": false, "error": "Geliştirme modunda otomatik kurulum çalıştırılamaz." });
    }
    if INSTALL_IN_FLIGHT.swap(true, Ordering::SeqCst) {
        return json!({ "ok": false, "error": "Güncelleme kurulumu zaten başlatıldı." });
    }
    let _install_guard = InstallGuard;

    // Always re-check if an even newer version dropped while the cached package was waiting,
    // so clicking "Güncelle" jumps straight to the latest release in a single step.
    if relaunch {
        let prev_state = STATE.lock().clone();
        let fresh = check_for_updates(false, true, Some(2600), true).await;
        let fresh_latest = fresh.get("latestVersion").and_then(|v| v.as_str()).unwrap_or("");
        let fresh_phase = fresh.get("phase").and_then(|v| v.as_str()).unwrap_or("");
        let fresh_path = fresh.get("downloadedPath").and_then(|v| v.as_str()).unwrap_or("");
        let is_newer = compare_semver(fresh_latest, &prev_state.latest_version) > 0;
        if is_newer && fresh_phase == "available" {
            let dl = download_update().await;
            let dl_phase = dl.get("phase").and_then(|v| v.as_str()).unwrap_or("");
            let dl_path = dl.get("downloadedPath").and_then(|v| v.as_str()).unwrap_or("");
            if dl_phase != "ready" || dl_path.is_empty() || !Path::new(dl_path).exists() {
                let snap = {
                    let mut st = STATE.lock();
                    *st = prev_state;
                    st.to_value()
                };
                notify_state(snap);
            }
        } else if is_newer && fresh_phase == "ready" && !fresh_path.is_empty() && Path::new(fresh_path).exists() {
            // Newer package was already verified on disk by check_for_updates; proceed with it directly.
        } else {
            let cur_ok = {
                let st = STATE.lock();
                st.phase == "ready"
                    && !st.downloaded_path.is_empty()
                    && Path::new(&st.downloaded_path).exists()
            };
            if !cur_ok {
                let snap = {
                    let mut st = STATE.lock();
                    *st = prev_state;
                    st.to_value()
                };
                notify_state(snap);
            }
        }
    }

    let (target_path, target_version, target_sha) = {
        let st = STATE.lock();
        (st.downloaded_path.clone(), st.latest_version.clone(), st.sha256.clone())
    };

    if target_path.is_empty() || !Path::new(&target_path).exists() {
        crate::spawn(async {
            let _ = check_for_updates(true, true, None, true).await;
        });
        return json!({
            "ok": false,
            "error": "Güncelleme paketi yenilendi; en son sürüm indiriliyor, birazdan tekrar dene."
        });
    }

    let file_name = Path::new(&target_path)
        .file_name()
        .and_then(|s| s.to_str())
        .unwrap_or("");
    if let Some(fv) = extract_installer_version(file_name) {
        if compare_semver(&fv, &target_version) != 0 {
            return json!({
                "ok": false,
                "error": format!("Güncelleme paketi sürümü uyuşmuyor (paket v{}, hedef v{}).", fv, target_version)
            });
        }
    }

    let hash_path = PathBuf::from(&target_path);
    let actual_sha = match tokio::task::spawn_blocking(move || sha256_file(&hash_path)).await {
        Ok(Ok(s)) => s,
        _ => String::new(),
    };
    if !actual_sha.eq_ignore_ascii_case(&target_sha) {
        return json!({ "ok": false, "error": "Güncelleme dosyasının SHA-256 imzası uyuşmuyor." });
    }

    let dir = get_updates_dir();
    let current_exe = match std::env::current_exe() {
        Ok(p) => p,
        Err(e) => {
            return json!({ "ok": false, "error": format!("Güncelleme başlatılamadı: {}", e) });
        }
    };
    let exe_name = current_exe
        .file_name()
        .and_then(|s| s.to_str())
        .unwrap_or("Moonweel Launcher.exe")
        .to_string();
    let source_install_dir = current_exe
        .parent()
        .map(|p| p.to_string_lossy().into_owned())
        .unwrap_or_default();
    let install_dir = normalize_nested_install_dir(&source_install_dir);
    let relaunch_exe = PathBuf::from(&install_dir).join(&exe_name);
    let process_name = relaunch_exe
        .file_stem()
        .and_then(|s| s.to_str())
        .unwrap_or("Moonweel Launcher")
        .to_string();

    let Some(bundled_helper) = resource(UPDATER_HELPER_NAME) else {
        // Fallback when bundled helper is missing: run installer directly with /S /currentuser /D=<installDir>.
        if relaunch {
            if let Some(cb) = on_before_exit {
                let _ = std::panic::catch_unwind(std::panic::AssertUnwindSafe(cb));
            }
            tokio::time::sleep(Duration::from_millis(180)).await;
        }
        if spawn_silent_installer_fallback(Path::new(&target_path), &install_dir) {
            UPDATE_HANDED_OFF.store(true, Ordering::SeqCst);
            if relaunch {
                crate::spawn(async {
                    tokio::time::sleep(Duration::from_millis(120)).await;
                    std::process::exit(0);
                });
            }
            return json!({ "ok": true });
        }
        if relaunch {
            let _ = shell_execute_open(Path::new(&target_path), None);
        }
        return json!({
            "ok": false,
            "error": "Yardımcı güncelleyici bulunamadı; kurulum penceresi doğrudan açıldı."
        });
    };

    // Clean stale staged updaters from older versions before staging fresh helper
    let safe_target_ver = {
        let raw = if target_version.is_empty() { "latest" } else { &target_version };
        SAFE_VER_STRIP_RE.replace_all(raw, "").into_owned()
    };
    let staged_updater_name = format!("moonweel-updater-{}.exe", safe_target_ver);
    if let Ok(entries) = std::fs::read_dir(&dir) {
        for ent in entries.flatten() {
            if let Some(name) = ent.file_name().to_str() {
                if STAGED_UPDATER_RE.is_match(name) && !name.eq_ignore_ascii_case(&staged_updater_name) {
                    let _ = std::fs::remove_file(ent.path());
                }
            }
        }
    }

    // Stage native updater outside installDir so it locks zero application files during NSIS replace.
    let staged_updater = dir.join(&staged_updater_name);
    if std::fs::copy(&bundled_helper, &staged_updater).is_err() && !staged_updater.exists() {
        return json!({ "ok": false, "error": "Güncelleyici çalışma klasörüne kopyalanamadı." });
    }

    let job_path = dir.join("update-job.json");
    let log_path = dir.join("updater.log");
    let marker_path = dir.join("just-updated.json");
    let ready_flag_path = dir.join("updater.ready");
    let legacy_ps1 = dir.join("apply-update.ps1");
    let _ = std::fs::remove_file(&ready_flag_path);
    let _ = std::fs::remove_file(&legacy_ps1);

    // Release media helper & shortcuts BEFORE launching updater so bundled helpers are never locked.
    if relaunch {
        if let Some(cb) = on_before_exit {
            let _ = std::panic::catch_unwind(std::panic::AssertUnwindSafe(cb));
        }
        tokio::time::sleep(Duration::from_millis(180)).await;
    }

    let job_payload = json!({
        "installerPath": target_path,
        "installerSha256": target_sha,
        "sourceInstallDir": source_install_dir,
        "installDir": install_dir,
        "relaunchExe": relaunch_exe.to_string_lossy(),
        "fromVersion": APP_VERSION,
        "toVersion": target_version,
        "logPath": log_path.to_string_lossy(),
        "markerPath": marker_path.to_string_lossy(),
        "readyFlagPath": ready_flag_path.to_string_lossy(),
        "processName": process_name,
        "parentPid": std::process::id(),
        "relaunch": relaunch,
        "silentUi": false
    });
    let job_json = match serde_json::to_string_pretty(&job_payload) {
        Ok(s) => s,
        Err(e) => {
            return json!({ "ok": false, "error": format!("Güncelleme başlatılamadı: {}", e) });
        }
    };
    if let Err(e) = write_file_atomic(&job_path, job_json.as_bytes(), false) {
        return json!({ "ok": false, "error": format!("Güncelleme başlatılamadı: {}", e) });
    }

    // Launch strategy 1: explorer.exe (breaks Windows Job Object coupling so updater survives exit)
    let _ = hidden_command("explorer.exe")
        .arg(&staged_updater)
        .stdin(Stdio::null())
        .stdout(Stdio::null())
        .stderr(Stdio::null())
        .spawn();

    let mut booted = wait_for_file(&ready_flag_path, 4200).await;

    // Launch strategy 2: ShellExecuteW (only if the first helper is not merely slow to start)
    if !booted && !is_process_running(&staged_updater_name).await {
        let _ = shell_execute_open(&staged_updater, None);
        booted = wait_for_file(&ready_flag_path, 2600).await;
    }
    if !booted && is_process_running(&staged_updater_name).await {
        booted = wait_for_file(&ready_flag_path, 8000).await;
    }

    // Launch strategy 3: Direct detached spawn (works on Windows systems with custom Explorer policies)
    if !booted && !is_process_running(&staged_updater_name).await {
        let _ = std::process::Command::new(&staged_updater)
            .arg(&job_path)
            .creation_flags(CREATE_NEW_PROCESS_GROUP)
            .stdin(Stdio::null())
            .stdout(Stdio::null())
            .stderr(Stdio::null())
            .spawn();
        booted = wait_for_file(&ready_flag_path, 2600).await;
    }

    if !booted {
        if let Ok(mut f) = std::fs::OpenOptions::new().create(true).append(true).open(&log_path) {
            let ts = chrono::Utc::now().to_rfc3339_opts(chrono::SecondsFormat::Millis, true);
            let _ = write!(f, "[{}] Handshake timeout; opening interactive installer fallback.\r\n", ts);
        }
        if relaunch {
            let _ = shell_execute_open(Path::new(&target_path), None);
        }
        return json!({
            "ok": false,
            "error": "Otomatik güncelleyici başlatılamadığı için kurulum penceresi doğrudan açıldı."
        });
    }

    UPDATE_HANDED_OFF.store(true, Ordering::SeqCst);
    if relaunch {
        crate::spawn(async {
            tokio::time::sleep(Duration::from_millis(120)).await;
            std::process::exit(0);
        });
    }
    json!({ "ok": true })
}

pub fn start_update_scheduler(should_auto_download: impl Fn() -> bool + Send + Sync + 'static) {
    let cb = Arc::new(should_auto_download);
    let mut slot = SCHEDULER_TASK.lock();
    if let Some(prev) = slot.take() {
        prev.abort();
    }
    let handle = crate::spawn(async move {
        tokio::time::sleep(Duration::from_millis(INITIAL_CHECK_DELAY_MS)).await;
        let _ = check_for_updates(cb(), true, None, false).await;

        let mut interval = tokio::time::interval(Duration::from_millis(POLL_INTERVAL_MS));
        interval.set_missed_tick_behavior(tokio::time::MissedTickBehavior::Delay);
        // Consume the immediate first tick so the next poll happens after POLL_INTERVAL_MS.
        interval.tick().await;
        loop {
            interval.tick().await;
            let _ = check_for_updates(cb(), true, None, false).await;
        }
    });
    *slot = Some(handle);
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn semver_comparisons() {
        assert_eq!(compare_semver("4.0.0", "3.0.20"), 1);
        assert_eq!(compare_semver("v4.0.1", "4.0.0"), 1);
        assert_eq!(compare_semver("4.0.0", "4.0.0"), 0);
        assert_eq!(compare_semver("3.0.20", "4.0.0"), -1);
        assert_eq!(compare_semver("4.0.0-beta.1", "4.0.0"), 0);
        assert_eq!(compare_semver("", "0.0.0"), 0);
    }

    #[test]
    fn nested_dir_and_installer_version() {
        assert_eq!(
            normalize_nested_install_dir(r"C:\Users\SC\AppData\Local\Programs\Moonweel\Moonweel\Moonweel Launcher\"),
            r"C:\Users\SC\AppData\Local\Programs\Moonweel Launcher"
        );
        assert_eq!(
            normalize_nested_install_dir(r"C:\Users\SC\AppData\Local\Moonweel Launcher\"),
            r"C:\Users\SC\AppData\Local\Moonweel Launcher"
        );
        assert_eq!(
            extract_installer_version("MoonweelLauncher-Setup-4.0.1.exe").as_deref(),
            Some("4.0.1")
        );
        assert_eq!(extract_installer_version("other.exe"), None);
    }

    #[test]
    fn candidate_extracts_url_or_download_url_and_size() {
        let v = json!({
            "downloadUrl": "https://moonweel.net/launcher/download/MoonweelLauncher-Setup-4.1.0.exe",
            "sha256": "AAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAA",
            "size": 123456
        });
        let c = extract_candidate(Some(&v));
        assert_eq!(c.url, "https://moonweel.net/launcher/download/MoonweelLauncher-Setup-4.1.0.exe");
        assert_eq!(c.sha, "a".repeat(64));
        assert_eq!(c.size, 123456);
    }
}

