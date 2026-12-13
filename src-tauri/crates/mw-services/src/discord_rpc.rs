//! Discord Rich Presence over the local IPC named pipe (port of `electron/discordRpc.ts`).

use once_cell::sync::Lazy;
use parking_lot::Mutex;
use regex::Regex;
use serde_json::{json, Map, Value};
use std::time::Duration;
use tokio::io::{AsyncReadExt, AsyncWriteExt};
use tokio::sync::{mpsc, oneshot};

const OP_HANDSHAKE: i32 = 0;
const OP_FRAME: i32 = 1;
const OP_CLOSE: i32 = 2;
const OP_PING: i32 = 3;
const OP_PONG: i32 = 4;

static DISCORD_ID_RE: Lazy<Regex> = Lazy::new(|| Regex::new(r"^\d{17,22}$").unwrap());

enum Out {
    Data(Vec<u8>),
    Close,
}

struct Client {
    enabled: bool,
    app_id: String,
    last_error: String,
    latest_presence: Option<Value>,
    ready: bool,
    connecting: bool,
    /// Writer channel of the live connection (None = no socket).
    tx: Option<mpsc::UnboundedSender<Out>>,
    /// Connection generation; stale reader/writer tasks ignore state changes.
    conn_gen: u64,
    timer: Option<tokio::task::JoinHandle<()>>,
}

static CLIENT: Lazy<Mutex<Client>> = Lazy::new(|| {
    Mutex::new(Client {
        enabled: true,
        app_id: String::new(),
        last_error: String::new(),
        latest_presence: None,
        ready: false,
        connecting: false,
        tx: None,
        conn_gen: 0,
        timer: None,
    })
});

fn encode_frame(op: i32, payload: &Value) -> Vec<u8> {
    let data = serde_json::to_vec(payload).unwrap_or_else(|_| b"{}".to_vec());
    let mut out = Vec::with_capacity(8 + data.len());
    out.extend_from_slice(&op.to_le_bytes());
    out.extend_from_slice(&(data.len() as i32).to_le_bytes());
    out.extend_from_slice(&data);
    out
}

fn js_slice(s: &str, n: usize) -> String {
    // JS String.prototype.slice works on UTF-16 code units; approximate with chars.
    s.chars().take(n).collect()
}

fn str_field(p: &Value, k: &str) -> String {
    match p.get(k) {
        Some(Value::String(s)) => s.clone(),
        Some(Value::Null) | None => String::new(),
        Some(other) => other.to_string(),
    }
}

fn build_activity(p: &Value) -> Value {
    let mut activity = Map::new();
    activity.insert("type".into(), json!(0));
    activity.insert("details".into(), json!(js_slice(&str_field(p, "details"), 120)));
    activity.insert("state".into(), json!(js_slice(&str_field(p, "state"), 120)));
    activity.insert("instance".into(), json!(false));
    let start = crate::js_num(p.get("startTimestamp"));
    if start.is_finite() && start != 0.0 {
        activity.insert("timestamps".into(), json!({ "start": start.floor() as i64 }));
    }
    let large = str_field(p, "largeImageUrl");
    if !large.is_empty() {
        let large_text = {
            let t = str_field(p, "largeImageText");
            if t.is_empty() { "Moonweel Launcher".to_string() } else { t }
        };
        let mut assets = Map::new();
        assets.insert("large_image".into(), json!(large));
        assets.insert("large_text".into(), json!(js_slice(&large_text, 120)));
        let small = str_field(p, "smallImageUrl");
        if !small.is_empty() {
            assets.insert("small_image".into(), json!(small));
            assets.insert("small_text".into(), json!(js_slice(&str_field(p, "smallImageText"), 120)));
        }
        activity.insert("assets".into(), Value::Object(assets));
    }
    if let Some(buttons) = p.get("buttons").and_then(|b| b.as_array()) {
        if !buttons.is_empty() {
            let list: Vec<Value> = buttons
                .iter()
                .take(2)
                .map(|b| json!({ "label": js_slice(&str_field(b, "label"), 32), "url": str_field(b, "url") }))
                .collect();
            activity.insert("buttons".into(), Value::Array(list));
        }
    }
    Value::Object(activity)
}

fn activity_frame(activity: Value) -> Vec<u8> {
    encode_frame(
        OP_FRAME,
        &json!({
            "cmd": "SET_ACTIVITY",
            "args": { "pid": std::process::id(), "activity": activity },
            "nonce": uuid::Uuid::new_v4().to_string()
        }),
    )
}

/// Must be called with the lock held.
fn send_activity_locked(c: &Client, p: &Value) {
    if !c.ready {
        return;
    }
    if let Some(tx) = &c.tx {
        let _ = tx.send(Out::Data(activity_frame(build_activity(p))));
    }
}

/// Must be called with the lock held.
fn disconnect_locked(c: &mut Client, clear_first: bool) {
    if let Some(tx) = c.tx.take() {
        if clear_first && c.ready {
            let _ = tx.send(Out::Data(activity_frame(Value::Null)));
        }
        let _ = tx.send(Out::Close);
    }
    c.conn_gen = c.conn_gen.wrapping_add(1);
    c.ready = false;
}

/// `{enabled, configured, connected, appId, error}`
pub fn get_status() -> Value {
    let c = CLIENT.lock();
    json!({
        "enabled": c.enabled,
        "configured": DISCORD_ID_RE.is_match(&c.app_id),
        "connected": c.ready && c.tx.as_ref().map(|t| !t.is_closed()).unwrap_or(false),
        "appId": c.app_id,
        "error": c.last_error,
    })
}

pub fn configure(enabled: bool, app_id: &str) {
    let trimmed = app_id.trim();
    let clean_id = if DISCORD_ID_RE.is_match(trimmed) { trimmed.to_string() } else { String::new() };
    let mut c = CLIENT.lock();
    let changed = c.enabled != enabled || c.app_id != clean_id;
    c.enabled = enabled;
    c.app_id = clean_id;
    if !c.enabled || c.app_id.is_empty() {
        disconnect_locked(&mut c, true);
        c.last_error.clear();
        return;
    }
    if changed {
        disconnect_locked(&mut c, false);
    }
    if !c.ready && !c.connecting {
        start_connect_locked(&mut c);
    }
    ensure_timer_locked(&mut c);
}

/// `setPresence(p)`; `None` clears the activity (keeps the connection).
pub fn set_activity(payload: Option<Value>) {
    let mut c = CLIENT.lock();
    match payload {
        Some(p) => {
            c.latest_presence = Some(p.clone());
            if !c.enabled || c.app_id.is_empty() {
                return;
            }
            if c.ready && c.tx.is_some() {
                send_activity_locked(&c, &p);
            } else if !c.connecting {
                start_connect_locked(&mut c);
            }
        }
        None => {
            c.latest_presence = None;
            if c.ready {
                if let Some(tx) = &c.tx {
                    let _ = tx.send(Out::Data(activity_frame(Value::Null)));
                }
            }
        }
    }
}

/// Drop the current pipe and reconnect immediately (e.g. after Discord restarted).
pub fn reconnect() {
    let mut c = CLIENT.lock();
    disconnect_locked(&mut c, false);
    if c.enabled && !c.app_id.is_empty() && !c.connecting {
        start_connect_locked(&mut c);
        ensure_timer_locked(&mut c);
    }
}

/// `discordRpc.shutdown()` — stop the reconnect timer and clear the presence.
pub fn shutdown() {
    let mut c = CLIENT.lock();
    if let Some(t) = c.timer.take() {
        t.abort();
    }
    disconnect_locked(&mut c, true);
}

fn ensure_timer_locked(c: &mut Client) {
    if c.timer.is_some() {
        return;
    }
    c.timer = Some(crate::spawn(async {
        let mut iv = tokio::time::interval(Duration::from_secs(20));
        iv.tick().await; // first tick fires immediately (setInterval does not)
        loop {
            iv.tick().await;
            let mut c = CLIENT.lock();
            if !c.enabled || c.app_id.is_empty() {
                continue;
            }
            if !c.ready && !c.connecting {
                start_connect_locked(&mut c);
            }
        }
    }));
}

fn start_connect_locked(c: &mut Client) {
    if c.connecting || !c.enabled || c.app_id.is_empty() {
        return;
    }
    c.connecting = true;
    let app_id = c.app_id.clone();
    crate::spawn(async move {
        connect(app_id).await;
    });
}

async fn try_pipe(i: u32) -> Option<tokio::net::windows::named_pipe::NamedPipeClient> {
    let path = format!(r"\\.\pipe\discord-ipc-{}", i);
    let fut = async move {
        // ERROR_PIPE_BUSY: retry briefly within the 600 ms budget
        loop {
            match tokio::net::windows::named_pipe::ClientOptions::new().open(&path) {
                Ok(c) => return Some(c),
                Err(e) if e.raw_os_error() == Some(231) => {
                    tokio::time::sleep(Duration::from_millis(50)).await;
                }
                Err(_) => return None,
            }
        }
    };
    tokio::time::timeout(Duration::from_millis(600), fut).await.ok().flatten()
}

async fn connect(app_id: String) {
    let mut found = None;
    for i in 0..10u32 {
        if let Some(p) = try_pipe(i).await {
            found = Some(p);
            break;
        }
    }
    let mut c = CLIENT.lock();
    c.connecting = false;
    let Some(pipe) = found else {
        c.last_error = "Discord masaüstü uygulaması bulunamadı.".into();
        return;
    };
    if !c.enabled || c.app_id != app_id {
        return; // configuration changed while connecting
    }
    attach_locked(&mut c, pipe);
}

fn attach_locked(c: &mut Client, pipe: tokio::net::windows::named_pipe::NamedPipeClient) {
    // replace any previous socket
    if let Some(tx) = c.tx.take() {
        let _ = tx.send(Out::Close);
    }
    c.conn_gen = c.conn_gen.wrapping_add(1);
    let gen = c.conn_gen;
    c.ready = false;
    c.last_error.clear();

    let (tx, mut rx) = mpsc::unbounded_channel::<Out>();
    let (close_tx, mut close_rx) = oneshot::channel::<()>();
    let (mut reader, mut writer) = tokio::io::split(pipe);

    // Handshake first
    let _ = tx.send(Out::Data(encode_frame(OP_HANDSHAKE, &json!({ "v": 1, "client_id": c.app_id }))));
    c.tx = Some(tx.clone());

    // Writer task: owns the write half; on Close/channel drop it ends the connection.
    crate::spawn(async move {
        while let Some(msg) = rx.recv().await {
            match msg {
                Out::Data(buf) => {
                    if writer.write_all(&buf).await.is_err() {
                        break;
                    }
                    let _ = writer.flush().await;
                }
                Out::Close => break,
            }
        }
        let _ = writer.shutdown().await;
        let _ = close_tx.send(());
    });

    // Reader task
    crate::spawn(async move {
        let mut rx_buf: Vec<u8> = Vec::new();
        let mut chunk = vec![0u8; 16 * 1024];
        'outer: loop {
            let n = tokio::select! {
                r = reader.read(&mut chunk) => match r { Ok(0) | Err(_) => break, Ok(n) => n },
                _ = &mut close_rx => break,
            };
            rx_buf.extend_from_slice(&chunk[..n]);
            while rx_buf.len() >= 8 {
                let op = i32::from_le_bytes([rx_buf[0], rx_buf[1], rx_buf[2], rx_buf[3]]);
                let len = i32::from_le_bytes([rx_buf[4], rx_buf[5], rx_buf[6], rx_buf[7]]);
                if !(0..=512 * 1024).contains(&len) {
                    let mut c = CLIENT.lock();
                    if c.conn_gen == gen {
                        disconnect_locked(&mut c, false);
                    }
                    break 'outer;
                }
                let len = len as usize;
                if rx_buf.len() < 8 + len {
                    break;
                }
                let body: Vec<u8> = rx_buf[8..8 + len].to_vec();
                rx_buf.drain(..8 + len);
                let msg: Option<Value> = serde_json::from_slice(&body).ok();

                let mut c = CLIENT.lock();
                if c.conn_gen != gen {
                    break 'outer;
                }
                if op == OP_PING {
                    if let Some(tx) = &c.tx {
                        let _ = tx.send(Out::Data(encode_frame(OP_PONG, msg.as_ref().unwrap_or(&json!({})))));
                    }
                } else if op == OP_CLOSE {
                    c.last_error = msg
                        .as_ref()
                        .and_then(|m| m.get("message"))
                        .filter(|m| crate::truthy(Some(m)))
                        .map(|m| crate::js_str_or(Some(m), ""))
                        .unwrap_or_else(|| "Discord bağlantıyı kapattı.".into());
                    disconnect_locked(&mut c, false);
                    break 'outer;
                } else if op == OP_FRAME {
                    if let Some(m) = &msg {
                        match m.get("evt").and_then(|e| e.as_str()) {
                            Some("READY") => {
                                c.ready = true;
                                c.last_error.clear();
                                if let Some(p) = c.latest_presence.clone() {
                                    send_activity_locked(&c, &p);
                                }
                            }
                            Some("ERROR") => {
                                let em = m.get("data").and_then(|d| d.get("message"));
                                c.last_error = crate::js_str_or(em, "Discord RPC hatası.");
                            }
                            _ => {}
                        }
                    }
                }
            }
        }
        // socket closed
        let mut c = CLIENT.lock();
        if c.conn_gen == gen {
            if let Some(tx) = c.tx.take() {
                let _ = tx.send(Out::Close);
            }
            c.ready = false;
        }
    });
}
