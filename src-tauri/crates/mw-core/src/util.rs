use anyhow::{anyhow, bail, Context, Result};
use futures_util::StreamExt;
use once_cell::sync::Lazy;
use sha2::Digest;
use std::io::Write;
use std::path::{Component, Path, PathBuf};
use std::time::{Duration, SystemTime, UNIX_EPOCH};

pub fn now_ms() -> i64 {
    SystemTime::now().duration_since(UNIX_EPOCH).map(|d| d.as_millis() as i64).unwrap_or(0)
}

pub fn now_secs() -> i64 {
    now_ms() / 1000
}

static HTTP: Lazy<reqwest::Client> = Lazy::new(|| {
    reqwest::Client::builder()
        .user_agent(crate::user_agent())
        .connect_timeout(Duration::from_secs(10))
        .pool_idle_timeout(Duration::from_secs(60))
        .gzip(true)
        .brotli(true)
        .build()
        .expect("http client")
});

/// Shared pooled HTTP client (keep-alive, gzip/brotli, `MoonweelLauncher/<ver>` UA).
/// Always set a per-request `.timeout(..)`.
pub fn http() -> &'static reqwest::Client {
    &HTTP
}

/// GET JSON with timeout (mirrors the Electron `getJson`).
pub async fn get_json(url: &str, timeout_ms: u64) -> Result<serde_json::Value> {
    let res = http()
        .get(url)
        .timeout(Duration::from_millis(timeout_ms))
        .send()
        .await?;
    Ok(res.json::<serde_json::Value>().await?)
}

/// Crash-safe write: temp file + rename (atomic on NTFS), optionally keeping `<file>.bak`.
pub fn write_file_atomic(target: &Path, data: &[u8], keep_backup: bool) -> Result<()> {
    if let Some(parent) = target.parent() {
        std::fs::create_dir_all(parent).ok();
    }
    let tmp = PathBuf::from(format!("{}.tmp-{}", target.display(), std::process::id()));
    {
        let mut f = std::fs::File::create(&tmp).with_context(|| format!("write {}", tmp.display()))?;
        f.write_all(data)?;
        f.sync_all().ok();
    }
    if keep_backup && target.exists() {
        let _ = std::fs::copy(target, format!("{}.bak", target.display()));
    }
    if std::fs::rename(&tmp, target).is_err() {
        // Target briefly locked (antivirus/indexer): fall back to direct write
        std::fs::write(target, data)?;
        let _ = std::fs::remove_file(&tmp);
    }
    Ok(())
}

/// Resolve `rel` inside `base`, refusing traversal outside of it.
pub fn resolve_inside(base: &Path, rel: &str) -> Result<PathBuf> {
    let rel = if rel.is_empty() { "." } else { rel };
    let rel_path = Path::new(rel);
    if rel_path.is_absolute() {
        bail!("Geçersiz dosya yolu.");
    }
    let mut out = base.to_path_buf();
    for c in rel_path.components() {
        match c {
            Component::Normal(p) => out.push(p),
            Component::CurDir => {}
            _ => bail!("Geçersiz dosya yolu."),
        }
    }
    Ok(out)
}

/// basename-only file name, rejecting `.`/`..`/empty.
pub fn safe_file_name(name: &str) -> Result<String> {
    let base = Path::new(name)
        .file_name()
        .and_then(|s| s.to_str())
        .unwrap_or("")
        .to_string();
    if base.is_empty() || base == "." || base == ".." {
        bail!("Geçersiz dosya adı.");
    }
    Ok(base)
}

pub fn sha256_hex(data: &[u8]) -> String {
    hex::encode(sha2::Sha256::digest(data))
}

pub fn sha256_file(path: &Path) -> Result<String> {
    let mut f = std::fs::File::open(path)?;
    let mut h = sha2::Sha256::new();
    std::io::copy(&mut f, &mut h)?;
    Ok(hex::encode(h.finalize()))
}

/// Streaming SHA-1 of a file (Mojang/Modrinth integrity checks).
pub fn sha1_file(path: &Path) -> Result<String> {
    use sha1::Digest as _;
    let mut f = std::fs::File::open(path)?;
    let mut h = sha1::Sha1::new();
    std::io::copy(&mut f, &mut h)?;
    Ok(hex::encode(h.finalize()))
}

pub fn sha1_hex(data: &[u8]) -> String {
    use sha1::Digest as _;
    hex::encode(sha1::Sha1::digest(data))
}

/// Streaming download to `dest` via `<dest>.part` + rename. Resets an idle timer on every chunk
/// (`idle_ms`, default 30s) and enforces an overall cap (`total_ms`). Calls `on_progress(done, total)`.
pub async fn download_file(
    url: &str,
    dest: &Path,
    idle_ms: u64,
    total_ms: u64,
    mut on_progress: impl FnMut(u64, u64) + Send,
) -> Result<u64> {
    if let Some(parent) = dest.parent() {
        tokio::fs::create_dir_all(parent).await.ok();
    }
    let part = PathBuf::from(format!("{}.part", dest.display()));
    let fut = async {
        let res = http().get(url).send().await?;
        if !res.status().is_success() {
            bail!("HTTP {} ({})", res.status().as_u16(), url);
        }
        let total = res.content_length().unwrap_or(0);
        let mut file = tokio::fs::File::create(&part).await?;
        let mut stream = res.bytes_stream();
        let mut done: u64 = 0;
        loop {
            let next = tokio::time::timeout(Duration::from_millis(idle_ms.max(1000)), stream.next())
                .await
                .map_err(|_| anyhow!("İndirme zaman aşımına uğradı (bağlantı durdu)."))?;
            match next {
                Some(chunk) => {
                    let chunk = chunk?;
                    tokio::io::AsyncWriteExt::write_all(&mut file, &chunk).await?;
                    done += chunk.len() as u64;
                    on_progress(done, total);
                }
                None => break,
            }
        }
        tokio::io::AsyncWriteExt::flush(&mut file).await?;
        drop(file);
        if total > 0 && done != total {
            bail!("Eksik indirme ({} / {} bayt).", done, total);
        }
        Ok::<u64, anyhow::Error>(done)
    };
    let result = tokio::time::timeout(Duration::from_millis(total_ms.max(5000)), fut)
        .await
        .map_err(|_| anyhow!("İndirme çok uzun sürdü."));
    match result {
        Ok(Ok(n)) => {
            if tokio::fs::rename(&part, dest).await.is_err() {
                tokio::fs::copy(&part, dest).await?;
                let _ = tokio::fs::remove_file(&part).await;
            }
            Ok(n)
        }
        Ok(Err(e)) | Err(e) => {
            let _ = tokio::fs::remove_file(&part).await;
            Err(e)
        }
    }
}

/// `CREATE_NO_WINDOW` flag for hidden child processes (reg.exe, java -version, helpers...).
pub const CREATE_NO_WINDOW: u32 = 0x0800_0000;

/// std Command with no console window.
pub fn hidden_command(program: impl AsRef<std::ffi::OsStr>) -> std::process::Command {
    use std::os::windows::process::CommandExt;
    let mut c = std::process::Command::new(program);
    c.creation_flags(CREATE_NO_WINDOW);
    c
}

/// tokio Command with no console window.
pub fn hidden_tokio_command(program: impl AsRef<std::ffi::OsStr>) -> tokio::process::Command {
    let mut c = tokio::process::Command::new(program);
    c.creation_flags(CREATE_NO_WINDOW);
    c
}

fn shell_execute(verb: &str, target: &str, params: Option<&str>) -> bool {
    use windows::core::HSTRING;
    use windows::Win32::UI::Shell::ShellExecuteW;
    use windows::Win32::UI::WindowsAndMessaging::SW_SHOWNORMAL;
    let verb = HSTRING::from(verb);
    let file = HSTRING::from(target);
    let params_h = params.map(HSTRING::from);
    unsafe {
        let r = ShellExecuteW(
            None,
            &verb,
            &file,
            params_h.as_ref().map(|p| windows::core::PCWSTR(p.as_ptr())).unwrap_or(windows::core::PCWSTR::null()),
            windows::core::PCWSTR::null(),
            SW_SHOWNORMAL,
        );
        r.0 as isize > 32
    }
}

/// Open an http(s)/mailto/discord/spotify URL in the default handler. Refuses file:// and other schemes.
pub fn open_external(url: &str) -> bool {
    let lower = url.trim().to_ascii_lowercase();
    let allowed = ["https://", "http://", "mailto:", "discord:", "spotify:", "ms-settings:"];
    if !allowed.iter().any(|p| lower.starts_with(p)) {
        return false;
    }
    shell_execute("open", url.trim(), None)
}

/// Open a folder in Explorer; for files, select the file in Explorer (never executes it).
pub fn open_path(p: &Path) -> bool {
    if p.is_dir() {
        shell_execute("open", &p.to_string_lossy(), None)
    } else if p.exists() {
        reveal_in_explorer(p)
    } else {
        false
    }
}

pub fn reveal_in_explorer(p: &Path) -> bool {
    hidden_command("explorer.exe")
        .arg(format!("/select,{}", p.display()))
        .spawn()
        .is_ok()
}
