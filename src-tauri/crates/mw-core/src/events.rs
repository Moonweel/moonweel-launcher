use once_cell::sync::OnceCell;
use serde::Serialize;
use serde_json::Value;

type Emitter = Box<dyn Fn(&str, Value) + Send + Sync + 'static>;

static EMITTER: OnceCell<Emitter> = OnceCell::new();

/// Installed once by the Tauri app at startup.
pub fn set_emitter(f: impl Fn(&str, Value) + Send + Sync + 'static) {
    let _ = EMITTER.set(Box::new(f));
}

/// Broadcast an event to the renderer windows (same channel names as the Electron build,
/// e.g. `launcher:progress`, `launcher:log`, `launcher:state`, `launcher:toast`).
pub fn emit<T: Serialize>(channel: &str, payload: T) {
    if let Some(f) = EMITTER.get() {
        let v = serde_json::to_value(payload).unwrap_or(Value::Null);
        f(channel, v);
    }
}

pub fn toast(kind: &str, text: impl Into<String>) {
    emit("launcher:toast", serde_json::json!({ "kind": kind, "text": text.into() }));
}
