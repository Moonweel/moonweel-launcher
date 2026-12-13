//! Java runtime detection + Eclipse Temurin installer — 1:1 port of `electron/mc/javaManager.ts`.
//!
//! * Probe: reads `<javaHome>/release` (no process spawn); falls back to `java.exe -version` (4s timeout).
//!   Results are cached per exe path + mtime.
//! * Scan: well-known roots (launcher runtime dir, Modrinth, Prism, Mojang, TLauncher, MS Store
//!   Minecraft, Program Files vendors, JAVA_HOME) — cached for 5 minutes, concurrent scans coalesced.
//! * Install: `runtime/java-<major>` via download → staged extract → `javaw.exe` validation → swap.
//!   One install per major at a time.
use anyhow::{anyhow, bail, Result};
use futures_util::StreamExt;
use once_cell::sync::Lazy;
use parking_lot::Mutex;
use regex::Regex;
use serde::{Deserialize, Serialize};
use serde_json::{json, Value};
use std::collections::HashMap;
use std::path::{Path, PathBuf};
use std::sync::Arc;
use std::time::{Duration, Instant, SystemTime};

/// `JavaInfo` — JSON keys identical to the TS interface (`path`, `major`, `versionText`).
#[derive(Debug, Clone, Serialize, Deserialize, PartialEq)]
#[serde(rename_all = "camelCase")]
pub struct JavaInfo {
    pub path: String,
    pub major: u32,
    pub version_text: String,
}

impl JavaInfo {
    pub fn to_value(&self) -> Value {
        serde_json::to_value(self).unwrap_or(Value::Null)
    }
}

struct ProbeEntry {
    mtime: Option<SystemTime>,
    info: Option<JavaInfo>,
}

static PROBE_CACHE: Lazy<Mutex<HashMap<String, ProbeEntry>>> = Lazy::new(|| Mutex::new(HashMap::new()));
static SCAN_CACHE: Lazy<Mutex<Option<(Instant, Vec<JavaInfo>)>>> = Lazy::new(|| Mutex::new(None));
static SCAN_LOCK: Lazy<tokio::sync::Mutex<()>> = Lazy::new(|| tokio::sync::Mutex::new(()));
const SCAN_TTL: Duration = Duration::from_secs(5 * 60);
static MS_JAVA_DIR_RE: Lazy<Regex> =
    Lazy::new(|| Regex::new(r"(?i)(jdk|jre|java|openjdk|temurin|zulu|corretto|bellsoft|microsoft-jdk)").unwrap());

/// JS `parseInt(s, 10)` (leading integer prefix, NaN => None).
fn js_parse_int(s: &str) -> Option<i64> {
    let t = s.trim_start();
    let (neg, rest) = match t.as_bytes().first() {
        Some(b'-') => (true, &t[1..]),
        Some(b'+') => (false, &t[1..]),
        _ => (false, t),
    };
    let digits: String = rest.chars().take_while(|c| c.is_ascii_digit()).collect();
    if digits.is_empty() {
        return None;
    }
    let v: i64 = digits.parse().ok()?;
    Some(if neg { -v } else { v })
}

fn parse_version_string(exe_path: &str, ver: &str) -> Option<JavaInfo> {
    let cleaned = ver.trim();
    if cleaned.is_empty() {
        return None;
    }
    let parts: Vec<&str> = cleaned.split(|c| matches!(c, '.' | '_' | '+' | '-')).collect();
    let mut major = js_parse_int(parts[0]);
    if major == Some(1) && parts.len() > 1 && !parts[1].is_empty() {
        major = js_parse_int(parts[1]);
    }
    let major = major?;
    if !(7..=99).contains(&major) {
        return None;
    }
    let lower = exe_path.to_ascii_lowercase();
    let prefer_javaw = if lower.ends_with("java.exe") {
        let cand = format!("{}javaw.exe", &exe_path[..exe_path.len() - 8]);
        if Path::new(&cand).exists() {
            cand
        } else {
            exe_path.to_string()
        }
    } else {
        exe_path.to_string()
    };
    Some(JavaInfo { path: prefer_javaw, major: major as u32, version_text: cleaned.to_string() })
}

static RELEASE_RE_1: Lazy<Regex> = Lazy::new(|| Regex::new(r#"(?m)^JAVA_VERSION="([^"]+)""#).unwrap());
static RELEASE_RE_2: Lazy<Regex> = Lazy::new(|| Regex::new(r#"(?m)^JAVA_RUNTIME_VERSION="([^"]+)""#).unwrap());
static VERSION_OUT_RE: Lazy<Regex> = Lazy::new(|| Regex::new(r#"version "([^"]+)""#).unwrap());

/// Fast probe: `<javaHome>/release` without spawning java.exe.
async fn read_release_file(exe_path: &str) -> Option<JavaInfo> {
    let java_home = Path::new(exe_path).parent()?.parent()?;
    let txt = tokio::fs::read_to_string(java_home.join("release")).await.ok()?;
    let m = RELEASE_RE_1.captures(&txt).or_else(|| RELEASE_RE_2.captures(&txt))?;
    parse_version_string(exe_path, m.get(1)?.as_str())
}

/// Typed probe (`probeJavaAsync`).
pub async fn probe_java_info(exe: &Path) -> Option<JavaInfo> {
    let exe_path = exe.to_string_lossy().to_string();
    if exe_path.is_empty() {
        return None;
    }
    let meta = tokio::fs::metadata(exe).await.ok()?;
    if !meta.is_file() {
        return None;
    }
    let mtime = meta.modified().ok();
    let key = exe_path.to_lowercase();
    if let Some(c) = PROBE_CACHE.lock().get(&key) {
        if c.mtime == mtime {
            return c.info.clone();
        }
    }

    let mut info = read_release_file(&exe_path).await;
    if info.is_none() {
        let lower = exe_path.to_ascii_lowercase();
        let check_exe = if lower.ends_with("javaw.exe") {
            format!("{}java.exe", &exe_path[..exe_path.len() - 9])
        } else {
            exe_path.clone()
        };
        let target = if Path::new(&check_exe).exists() { check_exe } else { exe_path.clone() };
        let mut cmd = mw_core::util::hidden_tokio_command(&target);
        cmd.arg("-version")
            .stdin(std::process::Stdio::null())
            .stdout(std::process::Stdio::piped())
            .stderr(std::process::Stdio::piped())
            .kill_on_drop(true);
        if let Ok(Ok(out)) = tokio::time::timeout(Duration::from_millis(4000), cmd.output()).await {
            let combined = format!(
                "{}\n{}",
                String::from_utf8_lossy(&out.stdout),
                String::from_utf8_lossy(&out.stderr)
            );
            if let Some(m) = VERSION_OUT_RE.captures(&combined) {
                info = parse_version_string(&exe_path, &m[1]);
            }
        }
    }
    PROBE_CACHE.lock().insert(key, ProbeEntry { mtime, info: info.clone() });
    info
}

/// `probeJavaAsync` → JavaInfo JSON (`{path, major, versionText}`) or None.
pub async fn probe_java(exe: &Path) -> Option<Value> {
    probe_java_info(exe).await.map(|j| j.to_value())
}

/// Breadth of `findBinInDirAsync`: every `<dir>/<sub>/bin/javaw.exe` up to `max_depth` levels deep.
fn find_bin_in_dir(base_dir: &Path, max_depth: u32, filter_top_level: bool) -> Vec<PathBuf> {
    fn walk(dir: &Path, depth: u32, max_depth: u32, filter_top: bool, found: &mut Vec<PathBuf>) {
        if depth > max_depth {
            return;
        }
        let Ok(rd) = std::fs::read_dir(dir) else { return };
        for e in rd.flatten() {
            let is_dir = e.file_type().map(|t| t.is_dir()).unwrap_or(false);
            if !is_dir {
                continue;
            }
            let name = e.file_name().to_string_lossy().to_string();
            if filter_top && depth == 0 && !MS_JAVA_DIR_RE.is_match(&name) {
                continue;
            }
            let full = e.path();
            let direct = full.join("bin").join("javaw.exe");
            if direct.exists() {
                found.push(direct);
            } else {
                walk(&full, depth + 1, max_depth, filter_top, found);
            }
        }
    }
    let mut found = Vec::new();
    if base_dir.as_os_str().is_empty() {
        return found;
    }
    walk(base_dir, 0, max_depth, filter_top_level, &mut found);
    found
}

async fn find_bin_in_dir_async(base: PathBuf, max_depth: u32, filter_top: bool) -> Vec<PathBuf> {
    tokio::task::spawn_blocking(move || find_bin_in_dir(&base, max_depth, filter_top))
        .await
        .unwrap_or_default()
}

fn scan_cache_fresh() -> Option<Vec<JavaInfo>> {
    let c = SCAN_CACHE.lock();
    match &*c {
        Some((ts, list)) if ts.elapsed() < SCAN_TTL => Some(list.clone()),
        _ => None,
    }
}

async fn scan_all_javas(force_refresh: bool) -> Vec<JavaInfo> {
    if !force_refresh {
        if let Some(l) = scan_cache_fresh() {
            return l;
        }
    }
    // Coalesce concurrent scans (TS `scanInFlight`).
    let _g = SCAN_LOCK.lock().await;
    if !force_refresh {
        if let Some(l) = scan_cache_fresh() {
            return l;
        }
    }
    let env = |k: &str| std::env::var(k).unwrap_or_default();
    let app_data = PathBuf::from(env("APPDATA"));
    let local_app_data = PathBuf::from(env("LOCALAPPDATA"));
    let program_files = PathBuf::from(std::env::var("ProgramFiles").unwrap_or_else(|_| "C:\\Program Files".into()));
    let roots: Vec<(PathBuf, u32, bool)> = vec![
        (mw_core::paths::runtime_dir(), 3, false),
        (app_data.join("ModrinthApp").join("meta").join("java_versions"), 2, false),
        (app_data.join("PrismLauncher").join("java"), 2, false),
        (app_data.join(".minecraft").join("runtime"), 4, false),
        (app_data.join(".tlauncher").join("jvms"), 3, false),
        (
            local_app_data
                .join("Packages")
                .join("Microsoft.4297127D64EC6_8wekyb3d8bbwe")
                .join("LocalCache")
                .join("Local")
                .join("runtime"),
            4,
            false,
        ),
        (program_files.join("Eclipse Adoptium"), 2, false),
        (program_files.join("Java"), 2, false),
        (program_files.join("Microsoft"), 2, true),
        (program_files.join("Zulu"), 2, false),
        (program_files.join("BellSoft"), 2, false),
        (program_files.join("Amazon Corretto"), 2, false),
    ];
    let per_root = futures_util::future::join_all(
        roots
            .into_iter()
            .filter(|(d, _, _)| !d.as_os_str().is_empty() && d.is_absolute())
            .map(|(d, depth, filter)| find_bin_in_dir_async(d, depth, filter)),
    )
    .await;
    // Insertion-ordered unique set (JS Set semantics)
    let mut unique: Vec<PathBuf> = Vec::new();
    let mut seen = std::collections::HashSet::new();
    let mut push = |p: PathBuf| {
        let k = p.to_string_lossy().to_string();
        if seen.insert(k) {
            unique.push(p);
        }
    };
    for list in per_root {
        for p in list {
            push(p);
        }
    }
    if let Ok(jh) = std::env::var("JAVA_HOME") {
        if !jh.is_empty() {
            push(PathBuf::from(jh).join("bin").join("javaw.exe"));
        }
    }
    let probed = futures_util::future::join_all(unique.iter().map(|p| probe_java_info(p))).await;
    let list: Vec<JavaInfo> = probed.into_iter().flatten().collect();
    *SCAN_CACHE.lock() = Some((Instant::now(), list.clone()));
    list
}

/// Typed `detectBestJavaAsync(minMajor = 21, customPath?, forceRefresh = false)`.
pub async fn detect_best_java_info(min_major: u32, custom_path: Option<&str>, force_refresh: bool) -> Option<JavaInfo> {
    if let Some(cp) = custom_path.filter(|s| !s.is_empty()) {
        if let Some(p) = probe_java_info(Path::new(cp)).await {
            if p.major >= min_major {
                return Some(p);
            }
        }
    }
    let all = scan_all_javas(force_refresh).await;
    let mut candidates: Vec<JavaInfo> = all.into_iter().filter(|j| j.major >= min_major).collect();
    // Stable sort, same comparator as TS: exact major first, then closest.
    candidates.sort_by(|a, b| {
        use std::cmp::Ordering;
        if a.major == min_major && b.major != min_major {
            return Ordering::Less;
        }
        if b.major == min_major && a.major != min_major {
            return Ordering::Greater;
        }
        let da = (a.major as i64 - min_major as i64).abs();
        let db = (b.major as i64 - min_major as i64).abs();
        da.cmp(&db)
    });
    candidates.into_iter().next()
}

/// `detectBestJavaAsync` → JavaInfo JSON.
pub async fn detect_best_java(min_major: u32, custom_path: Option<&str>, force_refresh: bool) -> Option<Value> {
    detect_best_java_info(min_major, custom_path, force_refresh).await.map(|j| j.to_value())
}

/// Typed `detectExactOrCompatibleJavaAsync(requiredMajor, customPath?)`.
pub async fn detect_exact_or_compatible_java_info(required_major: u32, custom_path: Option<&str>) -> Option<JavaInfo> {
    if required_major <= 8 {
        let all = scan_all_javas(false).await;
        return all.into_iter().find(|j| j.major == 8);
    }
    detect_best_java_info(required_major, custom_path, false).await
}

/// `detectExactOrCompatibleJavaAsync` → JavaInfo JSON.
pub async fn detect_exact_or_compatible_java(required_major: u32, custom_path: Option<&str>) -> Option<Value> {
    detect_exact_or_compatible_java_info(required_major, custom_path).await.map(|j| j.to_value())
}

pub fn invalidate_java_cache() {
    *SCAN_CACHE.lock() = None;
}

// ---------------------------------------------------------------------------------------------
// Temurin installer
// ---------------------------------------------------------------------------------------------

static INSTALL_LOCKS: Lazy<Mutex<HashMap<u32, Arc<tokio::sync::Mutex<()>>>>> = Lazy::new(|| Mutex::new(HashMap::new()));

fn target_major_for(major: u32) -> u32 {
    if major <= 8 {
        8
    } else if major <= 17 {
        17
    } else if major <= 21 {
        21
    } else {
        25
    }
}

async fn find_valid_in(dir: &Path, target_major: u32) -> Option<JavaInfo> {
    let exes = find_bin_in_dir_async(dir.to_path_buf(), 3, false).await;
    for exe in exes {
        if let Some(info) = probe_java_info(&exe).await {
            if info.major >= target_major {
                return Some(info);
            }
        }
    }
    None
}

/// Typed `installTemurinJava(major, onProgress(stage, percent))`.
pub async fn install_temurin_java_typed(
    major: u32,
    on_progress: &(dyn Fn(&str, f64) + Send + Sync),
) -> Result<JavaInfo> {
    let target_major = target_major_for(major);
    let lock = INSTALL_LOCKS
        .lock()
        .entry(target_major)
        .or_insert_with(|| Arc::new(tokio::sync::Mutex::new(())))
        .clone();
    let guard = match lock.clone().try_lock_owned() {
        Ok(g) => g,
        Err(_) => {
            on_progress(&format!("Java {} kurulumu zaten devam ediyor...", target_major), 40.0);
            let g = lock.lock_owned().await;
            // The concurrent install finished first: reuse its result when it produced a valid runtime.
            let target_dir = mw_core::paths::runtime_dir().join(format!("java-{}", target_major));
            if let Some(info) = find_valid_in(&target_dir, target_major).await {
                on_progress(&format!("Java {} hazır!", target_major), 100.0);
                return Ok(info);
            }
            g
        }
    };
    let res = run_temurin_install(target_major, on_progress).await;
    drop(guard);
    res
}

/// `installTemurinJava` → JavaInfo JSON. `on_progress` receives `{ "stage": String, "percent": number }`.
pub async fn install_temurin_java(major: u32, on_progress: impl Fn(Value) + Send + Sync) -> Result<Value> {
    let cb = move |stage: &str, pct: f64| on_progress(json!({ "stage": stage, "percent": pct }));
    install_temurin_java_typed(major, &cb).await.map(|j| j.to_value())
}

/// `installTemurinJava21`.
pub async fn install_temurin_java21(on_progress: impl Fn(Value) + Send + Sync) -> Result<Value> {
    install_temurin_java(21, on_progress).await
}

fn round_pct(received: u64, total: u64) -> f64 {
    let pct = ((received as f64 / total as f64) * 73.0).round() + 5.0;
    pct.min(78.0)
}

async fn run_temurin_install(target_major: u32, on_progress: &(dyn Fn(&str, f64) + Send + Sync)) -> Result<JavaInfo> {
    let runtime_dir = mw_core::paths::runtime_dir();
    let target_dir = runtime_dir.join(format!("java-{}", target_major));
    tokio::fs::create_dir_all(&runtime_dir).await?;
    let pid = std::process::id();
    let zip_path = runtime_dir.join(format!("temurin-jre-{}.{}.zip.part", target_major, pid));
    let staging_dir = runtime_dir.join(format!("java-{}.staging-{}", target_major, pid));

    on_progress(&format!("Java {} (Temurin) indiriliyor...", target_major), 5.0);
    let url = format!(
        "https://api.adoptium.net/v3/binary/latest/{}/ga/windows/x64/jre/hotspot/normal/eclipse?project=jdk",
        target_major
    );

    // Idle timeout resets on every chunk (30s) + overall 15m cap.
    const IDLE: Duration = Duration::from_secs(30);
    let timed_out_msg = format!(
        "Java {} indirmesi zaman aşımına uğradı (bağlantı durdu). Tekrar dene.",
        target_major
    );
    let download = async {
        let res = tokio::time::timeout(IDLE, mw_core::util::http().get(&url).send())
            .await
            .map_err(|_| anyhow!(timed_out_msg.clone()))??;
        if !res.status().is_success() {
            bail!("Java {} indirilemedi (HTTP {}).", target_major, res.status().as_u16());
        }
        let total = res.content_length().unwrap_or(0);
        let file = tokio::fs::File::create(&zip_path).await?;
        let mut out = tokio::io::BufWriter::with_capacity(1 << 20, file);
        let mut stream = res.bytes_stream();
        let mut received: u64 = 0;
        let mut last_emit = Instant::now() - Duration::from_secs(1);
        loop {
            let next = tokio::time::timeout(IDLE, stream.next())
                .await
                .map_err(|_| anyhow!(timed_out_msg.clone()))?;
            let Some(chunk) = next else { break };
            let chunk = chunk?;
            tokio::io::AsyncWriteExt::write_all(&mut out, &chunk).await?;
            received += chunk.len() as u64;
            if total > 0 && last_emit.elapsed() >= Duration::from_millis(180) {
                last_emit = Instant::now();
                let mb = received as f64 / (1024.0 * 1024.0);
                let tot_mb = total as f64 / (1024.0 * 1024.0);
                on_progress(
                    &format!("Java {} indiriliyor... ({:.1} / {:.1} MB)", target_major, mb, tot_mb),
                    round_pct(received, total),
                );
            }
        }
        tokio::io::AsyncWriteExt::flush(&mut out).await?;
        drop(out);
        if total > 0 {
            let sz = tokio::fs::metadata(&zip_path).await.map(|m| m.len()).unwrap_or(0);
            if sz != total {
                bail!("Java {} indirmesi eksik tamamlandı.", target_major);
            }
        }
        Ok::<(), anyhow::Error>(())
    };
    let dl_result = match tokio::time::timeout(Duration::from_secs(15 * 60), download).await {
        Ok(r) => r,
        Err(_) => Err(anyhow!(timed_out_msg.clone())),
    };
    if let Err(e) = dl_result {
        let _ = tokio::fs::remove_file(&zip_path).await;
        return Err(e);
    }

    // Extract into a staging dir first so an existing working Java is never wiped by a failed extract.
    let extract_msg = format!("Java {} dosyaları çıkarılıyor...", target_major);
    on_progress(&extract_msg, 82.0);
    if staging_dir.exists() {
        let _ = tokio::fs::remove_dir_all(&staging_dir).await;
    }
    tokio::fs::create_dir_all(&staging_dir).await?;
    let extract_res = {
        let zp = zip_path.clone();
        let sd = staging_dir.clone();
        let job = tokio::task::spawn_blocking(move || extract_archive(&zp, &sd));
        tokio::pin!(job);
        let mut fake_pct = 82.0;
        let mut tick = tokio::time::interval(Duration::from_millis(900));
        tick.tick().await;
        let r = loop {
            tokio::select! {
                r = &mut job => break r.map_err(|e| anyhow!(e.to_string())).and_then(|x| x),
                _ = tick.tick() => {
                    fake_pct = f64::min(93.0, fake_pct + 1.0);
                    on_progress(&extract_msg, fake_pct);
                }
            }
        };
        r
    };
    let _ = tokio::fs::remove_file(&zip_path).await;
    if let Err(e) = extract_res {
        let _ = tokio::fs::remove_dir_all(&staging_dir).await;
        return Err(e);
    }

    on_progress(&format!("Java {} doğrulanıyor...", target_major), 95.0);
    if find_valid_in(&staging_dir, target_major).await.is_none() {
        let _ = tokio::fs::remove_dir_all(&staging_dir).await;
        bail!("Java {} çıkarıldı ancak geçerli javaw.exe bulunamadı.", target_major);
    }

    if target_dir.exists() {
        tokio::fs::remove_dir_all(&target_dir).await?;
    }
    tokio::fs::rename(&staging_dir, &target_dir).await?;

    invalidate_java_cache();
    if let Some(info) = find_valid_in(&target_dir, target_major).await {
        on_progress(&format!("Java {} hazır!", target_major), 100.0);
        return Ok(info);
    }
    bail!("Java {} kuruldu ancak javaw.exe bulunamadı.", target_major)
}

/// Native zip extraction (no external process); falls back to `tar.exe`, then PowerShell
/// `Expand-Archive`, exactly the tools the Electron build used.
fn extract_archive(zip_path: &Path, dest: &Path) -> Result<()> {
    if extract_zip_native(zip_path, dest).is_ok() {
        return Ok(());
    }
    let _ = std::fs::remove_dir_all(dest);
    std::fs::create_dir_all(dest)?;
    let sys_root = std::env::var("SystemRoot").unwrap_or_else(|_| "C:\\Windows".into());
    let tar_exe = PathBuf::from(sys_root).join("System32").join("tar.exe");
    if tar_exe.exists() {
        let ok = run_with_timeout(
            mw_core::util::hidden_command(&tar_exe).arg("-xf").arg(zip_path).arg("-C").arg(dest),
            Duration::from_secs(180),
        );
        if ok {
            return Ok(());
        }
    }
    let q = |p: &Path| p.to_string_lossy().replace('\'', "''");
    let script = format!(
        "Expand-Archive -LiteralPath '{}' -DestinationPath '{}' -Force",
        q(zip_path),
        q(dest)
    );
    if run_with_timeout(
        mw_core::util::hidden_command("powershell.exe").args(["-NoProfile", "-Command", &script]),
        Duration::from_secs(180),
    ) {
        Ok(())
    } else {
        bail!("Java arşivi çıkarılamadı.")
    }
}

fn run_with_timeout(cmd: &mut std::process::Command, timeout: Duration) -> bool {
    let Ok(mut child) = cmd
        .stdin(std::process::Stdio::null())
        .stdout(std::process::Stdio::null())
        .stderr(std::process::Stdio::null())
        .spawn()
    else {
        return false;
    };
    let start = Instant::now();
    loop {
        match child.try_wait() {
            Ok(Some(st)) => return st.success(),
            Ok(None) => {
                if start.elapsed() > timeout {
                    let _ = child.kill();
                    return false;
                }
                std::thread::sleep(Duration::from_millis(100));
            }
            Err(_) => return false,
        }
    }
}

fn extract_zip_native(zip_path: &Path, dest: &Path) -> Result<()> {
    let f = std::fs::File::open(zip_path)?;
    let mut archive = zip::ZipArchive::new(std::io::BufReader::new(f))?;
    for i in 0..archive.len() {
        let mut entry = archive.by_index(i)?;
        let Some(rel) = entry.enclosed_name() else { continue };
        let out = dest.join(rel);
        if entry.is_dir() {
            std::fs::create_dir_all(&out)?;
            continue;
        }
        if let Some(parent) = out.parent() {
            std::fs::create_dir_all(parent)?;
        }
        let mut w = std::io::BufWriter::new(std::fs::File::create(&out)?);
        std::io::copy(&mut entry, &mut w)?;
    }
    Ok(())
}
