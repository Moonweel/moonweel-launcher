//! Moonweel services: self-updater, Discord RPC, synced lyrics, media controller sidecar.
//!
//! Ports of `electron/updater.ts`, `electron/discordRpc.ts`, `electron/lyrics.ts` and
//! `electron/mediaController.ts`.

pub mod discord_rpc;
pub mod lyrics;
pub mod media;
pub mod updater;

use once_cell::sync::Lazy;
use std::future::Future;

/// Fallback runtime for background work started from sync code outside any tokio context.
static FALLBACK_RT: Lazy<tokio::runtime::Runtime> = Lazy::new(|| {
    tokio::runtime::Builder::new_multi_thread()
        .worker_threads(2)
        .thread_name("mw-services")
        .enable_all()
        .build()
        .expect("mw-services runtime")
});

/// Spawn a background task on the current tokio runtime (Tauri's), or on a private fallback
/// runtime when called from a thread without one.
pub(crate) fn spawn<F>(fut: F) -> tokio::task::JoinHandle<F::Output>
where
    F: Future + Send + 'static,
    F::Output: Send + 'static,
{
    match tokio::runtime::Handle::try_current() {
        Ok(h) => h.spawn(fut),
        Err(_) => FALLBACK_RT.spawn(fut),
    }
}

/// JS `Math.round` (half rounds towards +∞).
pub(crate) fn js_round(x: f64) -> f64 {
    (x + 0.5).floor()
}

/// JS `Number(v || 0)`-style coercion to f64.
pub(crate) fn js_num(v: Option<&serde_json::Value>) -> f64 {
    use serde_json::Value;
    match v {
        Some(Value::Number(n)) => n.as_f64().unwrap_or(0.0),
        Some(Value::String(s)) => {
            let t = s.trim();
            if t.is_empty() {
                0.0
            } else {
                t.parse::<f64>().unwrap_or(f64::NAN)
            }
        }
        Some(Value::Bool(b)) => {
            if *b {
                1.0
            } else {
                0.0
            }
        }
        _ => 0.0,
    }
}

/// f64 -> JSON number, integral values serialised as integers (like JS `JSON.stringify`).
pub(crate) fn num_value(x: f64) -> serde_json::Value {
    if !x.is_finite() {
        return serde_json::Value::Null;
    }
    if x.fract() == 0.0 && x.abs() < 9.007_199_254_740_992e15 {
        serde_json::Value::from(x as i64)
    } else {
        serde_json::Value::from(x)
    }
}

/// JS truthiness of a JSON value.
pub(crate) fn truthy(v: Option<&serde_json::Value>) -> bool {
    use serde_json::Value;
    match v {
        None | Some(Value::Null) => false,
        Some(Value::Bool(b)) => *b,
        Some(Value::Number(n)) => n.as_f64().map(|f| f != 0.0 && !f.is_nan()).unwrap_or(false),
        Some(Value::String(s)) => !s.is_empty(),
        Some(_) => true,
    }
}

/// JS `String(v || fallback)`.
pub(crate) fn js_str_or(v: Option<&serde_json::Value>, fallback: &str) -> String {
    use serde_json::Value;
    if !truthy(v) {
        return fallback.to_string();
    }
    match v {
        Some(Value::String(s)) => s.clone(),
        Some(Value::Number(n)) => {
            let f = n.as_f64().unwrap_or(0.0);
            match num_value(f) {
                Value::Number(n) => n.to_string(),
                _ => f.to_string(),
            }
        }
        Some(Value::Bool(b)) => b.to_string(),
        Some(other) => {
            if other.is_array() {
                // String([a,b]) === "a,b" — never used for real data, keep it simple
                other.as_array().map(|a| a.iter().map(|x| js_str_or(Some(x), "")).collect::<Vec<_>>().join(",")).unwrap_or_default()
            } else {
                "[object Object]".to_string()
            }
        }
        None => fallback.to_string(),
    }
}
