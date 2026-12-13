use once_cell::sync::OnceCell;
use std::path::PathBuf;

static RESOURCES: OnceCell<PathBuf> = OnceCell::new();

/// `%APPDATA%\MoonweelLauncher` — identical to the Electron build so profiles, instances,
/// skins and caches carry over without migration.
pub fn data_root() -> PathBuf {
    dirs::config_dir()
        .unwrap_or_else(|| PathBuf::from(std::env::var("APPDATA").unwrap_or_else(|_| ".".into())))
        .join("MoonweelLauncher")
}

/// Electron's own userData dir (`%APPDATA%\moonweel-launcher`) — only used to migrate
/// safeStorage-encrypted Microsoft tokens and legacy updater markers.
pub fn legacy_electron_user_data() -> PathBuf {
    dirs::config_dir().unwrap_or_default().join("moonweel-launcher")
}

pub fn instances_root() -> PathBuf {
    data_root().join("instances")
}

pub fn instance_dir(profile_id: &str) -> PathBuf {
    let safe: String = profile_id
        .chars()
        .filter(|c| c.is_ascii_alphanumeric() || *c == '_' || *c == '-')
        .collect();
    instances_root().join(if safe.is_empty() { "moonweel-smp".to_string() } else { safe })
}

pub fn shared_assets_dir() -> PathBuf {
    data_root().join("assets")
}
pub fn shared_libraries_dir() -> PathBuf {
    data_root().join("libraries")
}
pub fn shared_versions_dir() -> PathBuf {
    data_root().join("versions")
}
pub fn runtime_dir() -> PathBuf {
    data_root().join("runtime")
}
pub fn config_path() -> PathBuf {
    data_root().join("config.json")
}

/// Bundled resources folder (bridge jar, moonweel-media.exe, moonweel-updater.exe, icons).
/// Installed by the app at startup; falls back to `<exe dir>` and `<exe dir>/resources`.
pub fn set_resources_dir(p: PathBuf) {
    let _ = RESOURCES.set(p);
}

pub fn resources_dir() -> PathBuf {
    if let Some(p) = RESOURCES.get() {
        return p.clone();
    }
    std::env::current_exe()
        .ok()
        .and_then(|e| e.parent().map(|p| p.to_path_buf()))
        .unwrap_or_else(|| PathBuf::from("."))
}

/// Resolve a bundled resource file, searching the resources dir, `<exe>/resources`, and dev `build/`.
pub fn resource(name: &str) -> Option<PathBuf> {
    let mut cands = vec![resources_dir().join(name), resources_dir().join("resources").join(name)];
    if let Ok(exe) = std::env::current_exe() {
        if let Some(d) = exe.parent() {
            cands.push(d.join(name));
            cands.push(d.join("resources").join(name));
            // dev: src-tauri/target/debug/ -> repo/build/
            cands.push(d.join("../../../build").join(name));
        }
    }
    cands.into_iter().find(|p| p.is_file())
}
