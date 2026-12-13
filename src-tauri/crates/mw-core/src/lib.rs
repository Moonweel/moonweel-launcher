//! Moonweel Launcher core: config store, paths, events, HTTP, signed API client, HWID, token protection.
//!
//! Conventions shared by every crate in the workspace:
//! * Global launcher config lives here (`store::snapshot()`, `store::update(|c| ..)`). Never hold the
//!   config lock across an `.await` — clone what you need, release, then write back with `update`.
//! * Renderer events go through `events::emit(channel, payload)` (the Tauri app installs the emitter).
//! * Errors are `anyhow::Result`; user facing messages stay Turkish exactly like the Electron build.

pub mod api;
pub mod events;
pub mod hwid;
pub mod paths;
pub mod secret;
pub mod store;
pub mod util;

/// Launcher version (single source of truth: workspace `Cargo.toml`).
pub const APP_VERSION: &str = env!("CARGO_PKG_VERSION");

pub fn user_agent() -> String {
    format!("MoonweelLauncher/{}", APP_VERSION)
}

pub use util::{http, now_ms, now_secs};
