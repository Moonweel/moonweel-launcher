//! Windows SMTC media controller & foreground window helper sidecar (port of `electron/mediaController.ts`).

use futures_util::future::{BoxFuture, FutureExt, Shared};
use mw_core::paths::resource;
use mw_core::util::hidden_tokio_command;
use once_cell::sync::Lazy;
use parking_lot::Mutex;
use regex::Regex;
use serde_json::{json, Map, Value};
use std::collections::HashMap;
use std::process::Stdio;
use std::time::Duration;
use tokio::io::{AsyncBufReadExt, AsyncWriteExt, BufReader};
use tokio::sync::{mpsc, oneshot};

const HELPER_EXE_NAME: &str = "moonweel-media.exe";
const IDLE_SHUTDOWN_MS: u64 = 30_000;
const REQUEST_TIMEOUT_MS: u64 = 2_800;
const BOOT_TIMEOUT_MS: u64 = 4_500;

const ALLOWED_CMDS: &[&str] = &[
    "state", "toggle", "play", "pause", "next", "prev", "seek", "shuffle", "repeat", "volume", "mute", "select",
];

static HEX_COLOR_RE: Lazy<Regex> = Lazy::new(|| Regex::new(r"(?i)^#[0-9a-f]{6}$").unwrap());

struct HelperHandle {
    gen: u64,
    stdin_tx: mpsc::UnboundedSender<String>,
    kill_tx: Option<oneshot::Sender<()>>,
    ready: Shared<BoxFuture<'static, bool>>,
}

struct MediaController {
    helper: Option<HelperHandle>,
    next_gen: u64,
    req_seq: u64,
    pending: HashMap<u64, oneshot::Sender<Value>>,
    idle_timer: Option<tokio::task::JoinHandle<()>>,
    cached_art_key: String,
    cached_art_data_url: String,
    cached_accent: String,
    inflight_state: Option<(u64, bool, Shared<BoxFuture<'static, Value>>)>,
    state_seq: u64,
    inflight_fg: Option<Shared<BoxFuture<'static, Option<Value>>>>,
}

static STATE: Lazy<Mutex<MediaController>> = Lazy::new(|| {
    Mutex::new(MediaController {
        helper: None,
        next_gen: 0,
        req_seq: 1,
        pending: HashMap::new(),
        idle_timer: None,
        cached_art_key: String::new(),
        cached_art_data_url: String::new(),
        cached_accent: "#38bdf8".to_string(),
        inflight_state: None,
        state_seq: 0,
        inflight_fg: None,
    })
});

fn empty_snapshot(available: bool, error: Option<&str>) -> Value {
    let err = error.filter(|s| !s.is_empty());
    let mut m = Map::new();
    m.insert("ok".into(), json!(err.is_none()));
    m.insert("available".into(), json!(available));
    m.insert("hasSession".into(), json!(false));
    m.insert("spotifyRunning".into(), json!(false));
    m.insert("sessions".into(), json!([]));
    m.insert("nowMs".into(), json!(mw_core::now_ms()));
    if let Some(e) = err {
        m.insert("error".into(), json!(e));
    }
    Value::Object(m)
}

fn drain_and_fail_pending(reason: &str) {
    let waiters: Vec<oneshot::Sender<Value>> = {
        let mut st = STATE.lock();
        st.pending.drain().map(|(_, tx)| tx).collect()
    };
    for tx in waiters {
        let _ = tx.send(json!({ "ok": false, "error": reason }));
    }
}

fn bump_idle_timer() {
    let mut st = STATE.lock();
    if let Some(prev) = st.idle_timer.take() {
        prev.abort();
    }
    st.idle_timer = Some(crate::spawn(async {
        tokio::time::sleep(Duration::from_millis(IDLE_SHUTDOWN_MS)).await;
        shutdown_media_controller();
    }));
}

async fn ensure_helper() -> bool {
    if !cfg!(windows) {
        return false;
    }

    // Fast path: reuse an active helper (either booting or ready).
    let existing_ready = STATE.lock().helper.as_ref().map(|h| h.ready.clone());
    if let Some(ready) = existing_ready {
        return ready.await;
    }

    let Some(exe) = resource(HELPER_EXE_NAME) else {
        return false;
    };

    // Spawn outside the lock, then race-check under the lock so concurrent callers never spawn two helpers.
    let mut cmd = hidden_tokio_command(&exe);
    cmd.stdin(Stdio::piped())
        .stdout(Stdio::piped())
        .stderr(Stdio::null());

    let mut child = match cmd.spawn() {
        Ok(c) => c,
        Err(_) => return false,
    };

    let Some(mut child_stdin) = child.stdin.take() else {
        let _ = child.kill().await;
        return false;
    };
    let Some(child_stdout) = child.stdout.take() else {
        let _ = child.kill().await;
        return false;
    };

    let (ready_tx, ready_rx) = oneshot::channel::<bool>();
    let (stdin_tx, mut stdin_rx) = mpsc::unbounded_channel::<String>();
    let (kill_tx, mut kill_rx) = oneshot::channel::<()>();
    let ready_fut: Shared<BoxFuture<'static, bool>> = async move { ready_rx.await.unwrap_or(false) }
        .boxed()
        .shared();

    let (gen, existing_ready) = {
        let mut st = STATE.lock();
        if let Some(existing) = st.helper.as_ref() {
            (0u64, Some(existing.ready.clone()))
        } else {
            st.next_gen += 1;
            let g = st.next_gen;
            st.helper = Some(HelperHandle {
                gen: g,
                stdin_tx,
                kill_tx: Some(kill_tx),
                ready: ready_fut.clone(),
            });
            (g, None)
        }
    };

    if let Some(existing) = existing_ready {
        // Another caller won the spawn race; terminate our duplicate immediately.
        let _ = child.kill().await;
        let _ = child.wait().await;
        return existing.await;
    }

    // Stdin writer + graceful shutdown supervisor task.
    crate::spawn(async move {
        loop {
            tokio::select! {
                biased;
                _ = &mut kill_rx => {
                    let _ = child_stdin.write_all(b"{\"id\":0,\"cmd\":\"quit\"}\n").await;
                    let _ = child_stdin.flush().await;
                    drop(child_stdin);
                    if tokio::time::timeout(Duration::from_millis(300), child.wait()).await.is_err() {
                        let _ = child.kill().await;
                        let _ = child.wait().await;
                    }
                    return;
                }
                maybe_line = stdin_rx.recv() => {
                    match maybe_line {
                        Some(line) => {
                            if child_stdin.write_all(line.as_bytes()).await.is_err()
                                || child_stdin.flush().await.is_err()
                            {
                                break;
                            }
                        }
                        None => break,
                    }
                }
            }
        }
        drop(child_stdin);
        if tokio::time::timeout(Duration::from_millis(300), child.wait()).await.is_err() {
            let _ = child.kill().await;
            let _ = child.wait().await;
        }
    });

    // Stdout newline-delimited JSON reader + boot timeout task.
    crate::spawn(async move {
        let mut reader = BufReader::new(child_stdout);
        let mut buf: Vec<u8> = Vec::with_capacity(4096);
        let mut ready_tx = Some(ready_tx);
        let boot_sleep = tokio::time::sleep(Duration::from_millis(BOOT_TIMEOUT_MS));
        tokio::pin!(boot_sleep);

        loop {
            buf.clear();
            let read_res = if ready_tx.is_some() {
                tokio::select! {
                    r = reader.read_until(b'\n', &mut buf) => Some(r),
                    _ = &mut boot_sleep => None,
                }
            } else {
                Some(reader.read_until(b'\n', &mut buf).await)
            };

            let Some(io_res) = read_res else {
                // Boot handshake timed out: tear down this helper so future calls can recover.
                let mut kill_trigger = None;
                {
                    let mut st = STATE.lock();
                    if st.helper.as_ref().map(|h| h.gen) == Some(gen) {
                        if let Some(mut h) = st.helper.take() {
                            kill_trigger = h.kill_tx.take();
                        }
                    }
                }
                if let Some(tx) = kill_trigger {
                    let _ = tx.send(());
                }
                if let Some(tx) = ready_tx.take() {
                    let _ = tx.send(false);
                }
                return;
            };

            match io_res {
                Ok(0) | Err(_) => break,
                Ok(_) => {
                    let line = String::from_utf8_lossy(&buf);
                    let trimmed = line.trim();
                    if trimmed.is_empty() {
                        continue;
                    }
                    let Ok(msg) = serde_json::from_str::<Value>(trimmed) else {
                        continue;
                    };
                    if ready_tx.is_some() {
                        if let Some(ok) = msg.get("ready").and_then(|v| v.as_bool()) {
                            if !ok {
                                let mut kill_trigger = None;
                                {
                                    let mut st = STATE.lock();
                                    if st.helper.as_ref().map(|h| h.gen) == Some(gen) {
                                        if let Some(mut h) = st.helper.take() {
                                            kill_trigger = h.kill_tx.take();
                                        }
                                    }
                                }
                                if let Some(tx) = kill_trigger {
                                    let _ = tx.send(());
                                }
                                if let Some(tx) = ready_tx.take() {
                                    let _ = tx.send(false);
                                }
                                return;
                            }
                            if let Some(tx) = ready_tx.take() {
                                let _ = tx.send(true);
                            }
                            continue;
                        }
                    }

                    let id_f = crate::js_num(msg.get("id"));
                    let id = if id_f.is_finite() && id_f > 0.0 { id_f as u64 } else { 0 };
                    if id > 0 {
                        let waiter = STATE.lock().pending.remove(&id);
                        if let Some(tx) = waiter {
                            let _ = tx.send(msg);
                        }
                    }
                }
            }
        }

        // Helper exited or stdout closed.
        let is_current = {
            let mut st = STATE.lock();
            if st.helper.as_ref().map(|h| h.gen) == Some(gen) {
                st.helper = None;
                true
            } else {
                false
            }
        };
        if is_current {
            drain_and_fail_pending("Medya köprüsü kapandı.");
        }
        if let Some(tx) = ready_tx.take() {
            let _ = tx.send(false);
        }
    });

    ready_fut.await
}

async fn send_raw(mut payload: Map<String, Value>) -> Value {
    let (id, stdin_tx, rx) = {
        let mut st = STATE.lock();
        let Some(helper) = st.helper.as_ref() else {
            return json!({ "ok": false, "error": "Medya köprüsü hazır değil." });
        };
        let tx_line = helper.stdin_tx.clone();
        let id = st.req_seq;
        st.req_seq = st.req_seq.wrapping_add(1).max(1);
        payload.insert("id".into(), json!(id));
        payload.insert("lastArtKey".into(), json!(st.cached_art_key));
        let (resp_tx, resp_rx) = oneshot::channel::<Value>();
        st.pending.insert(id, resp_tx);
        (id, tx_line, resp_rx)
    };

    let Ok(mut serialized) = serde_json::to_string(&Value::Object(payload)) else {
        STATE.lock().pending.remove(&id);
        return json!({ "ok": false, "error": "Medya komutu gönderilemedi." });
    };
    serialized.push('\n');

    if stdin_tx.send(serialized).is_err() {
        STATE.lock().pending.remove(&id);
        return json!({ "ok": false, "error": "Medya komutu gönderilemedi." });
    }

    match tokio::time::timeout(Duration::from_millis(REQUEST_TIMEOUT_MS), rx).await {
        Ok(Ok(val)) => val,
        Ok(Err(_)) => json!({ "ok": false, "error": "Medya köprüsü kapandı." }),
        Err(_) => {
            STATE.lock().pending.remove(&id);
            json!({ "ok": false, "error": "Medya yanıt zaman aşımı." })
        }
    }
}

fn hydrate_snapshot(raw: &Value) -> Value {
    if !raw.is_object() || raw.get("ok").and_then(|v| v.as_bool()) == Some(false) {
        let err = raw.get("error").map(|v| crate::js_str_or(Some(v), ""));
        return empty_snapshot(true, err.as_deref());
    }

    let has_session = crate::truthy(raw.get("hasSession"));
    let spotify_running = crate::truthy(raw.get("spotifyRunning"));
    let sessions = match raw.get("sessions") {
        Some(Value::Array(arr)) => Value::Array(arr.clone()),
        _ => Value::Array(Vec::new()),
    };
    let now_ms_f = crate::js_num(raw.get("nowMs"));
    let now_ms = if now_ms_f.is_finite() && now_ms_f != 0.0 {
        now_ms_f as i64
    } else {
        mw_core::now_ms()
    };

    let mut snap = Map::new();
    snap.insert("ok".into(), json!(true));
    snap.insert("available".into(), json!(true));
    snap.insert("hasSession".into(), json!(has_session));
    snap.insert("spotifyRunning".into(), json!(spotify_running));
    snap.insert("sessions".into(), sessions);
    snap.insert("nowMs".into(), json!(now_ms));

    if has_session {
        let art_key = crate::js_str_or(raw.get("artKey"), "");
        let is_spotify = crate::truthy(raw.get("isSpotify"));
        let art_unchanged = crate::truthy(raw.get("artUnchanged"));

        let (art_data_url, accent_color) = {
            let mut st = STATE.lock();
            if art_unchanged && !art_key.is_empty() && art_key == st.cached_art_key {
                (st.cached_art_data_url.clone(), st.cached_accent.clone())
            } else {
                st.cached_art_key = art_key.clone();
                st.cached_art_data_url = raw
                    .get("artDataUrl")
                    .and_then(|v| v.as_str())
                    .unwrap_or("")
                    .to_string();
                st.cached_accent = match raw.get("accentColor").and_then(|v| v.as_str()) {
                    Some(c) if HEX_COLOR_RE.is_match(c) => c.to_string(),
                    _ => {
                        if is_spotify {
                            "#1db954".to_string()
                        } else {
                            "#38bdf8".to_string()
                        }
                    }
                };
                (st.cached_art_data_url.clone(), st.cached_accent.clone())
            }
        };

        let pos_f = crate::js_num(raw.get("positionMs"));
        let dur_f = crate::js_num(raw.get("durationMs"));
        let last_upd_f = crate::js_num(raw.get("lastUpdatedMs"));
        let rate_val = match raw.get("playbackRate").and_then(|v| v.as_f64()) {
            Some(r) if r.is_finite() && r > 0.1 => crate::num_value(r),
            _ => json!(1),
        };
        let repeat = match raw.get("repeat").and_then(|v| v.as_str()) {
            Some("list") => "list",
            Some("track") => "track",
            _ => "none",
        };
        let volume = match raw.get("volume").and_then(|v| v.as_f64()) {
            Some(v) if v.is_finite() => crate::js_round(v).clamp(0.0, 100.0) as i64,
            _ => 100,
        };

        snap.insert("artDataUrl".into(), json!(art_data_url));
        snap.insert("accentColor".into(), json!(accent_color));
        snap.insert("appId".into(), json!(crate::js_str_or(raw.get("appId"), "")));
        snap.insert("appLabel".into(), json!(crate::js_str_or(raw.get("appLabel"), "Medya")));
        snap.insert("isSpotify".into(), json!(is_spotify));
        snap.insert("status".into(), json!(crate::js_str_or(raw.get("status"), "paused")));
        snap.insert("title".into(), json!(crate::js_str_or(raw.get("title"), "")));
        snap.insert("artist".into(), json!(crate::js_str_or(raw.get("artist"), "")));
        snap.insert("album".into(), json!(crate::js_str_or(raw.get("album"), "")));
        snap.insert(
            "positionMs".into(),
            crate::num_value(if pos_f.is_finite() { pos_f } else { 0.0 }),
        );
        snap.insert(
            "durationMs".into(),
            crate::num_value(if dur_f.is_finite() { dur_f } else { 0.0 }),
        );
        snap.insert(
            "lastUpdatedMs".into(),
            if last_upd_f.is_finite() && last_upd_f != 0.0 {
                crate::num_value(last_upd_f)
            } else {
                json!(now_ms)
            },
        );
        snap.insert("playbackRate".into(), rate_val);
        snap.insert("shuffle".into(), json!(crate::truthy(raw.get("shuffle"))));
        snap.insert("repeat".into(), json!(repeat));
        snap.insert("canToggle".into(), json!(crate::truthy(raw.get("canToggle"))));
        snap.insert("canPrevious".into(), json!(crate::truthy(raw.get("canPrevious"))));
        snap.insert("canNext".into(), json!(crate::truthy(raw.get("canNext"))));
        snap.insert("canSeek".into(), json!(crate::truthy(raw.get("canSeek"))));
        snap.insert("canShuffle".into(), json!(crate::truthy(raw.get("canShuffle"))));
        snap.insert("canRepeat".into(), json!(crate::truthy(raw.get("canRepeat"))));
        snap.insert("artKey".into(), json!(art_key));
        snap.insert("hasVolume".into(), json!(crate::truthy(raw.get("hasVolume"))));
        snap.insert("volume".into(), json!(volume));
        snap.insert("muted".into(), json!(crate::truthy(raw.get("muted"))));
    }

    Value::Object(snap)
}

pub async fn get_media_state(spotify_only: bool) -> Value {
    let fut = {
        let mut st = STATE.lock();
        if let Some((_, so, existing)) = &st.inflight_state {
            if *so == spotify_only {
                existing.clone()
            } else {
                st.state_seq = st.state_seq.wrapping_add(1);
                let seq = st.state_seq;
                let f = spawn_state_fut(seq, spotify_only);
                st.inflight_state = Some((seq, spotify_only, f.clone()));
                f
            }
        } else {
            st.state_seq = st.state_seq.wrapping_add(1);
            let seq = st.state_seq;
            let f = spawn_state_fut(seq, spotify_only);
            st.inflight_state = Some((seq, spotify_only, f.clone()));
            f
        }
    };
    fut.await
}

fn spawn_state_fut(seq: u64, spotify_only: bool) -> Shared<BoxFuture<'static, Value>> {
    async move {
        struct Clear(u64);
        impl Drop for Clear {
            fn drop(&mut self) {
                let mut st = STATE.lock();
                if matches!(&st.inflight_state, Some((s, _, _)) if *s == self.0) {
                    st.inflight_state = None;
                }
            }
        }
        let _clear = Clear(seq);
        let res = run_media_command("state", &json!({}), spotify_only).await;
        {
            let mut st = STATE.lock();
            if matches!(&st.inflight_state, Some((s, _, _)) if *s == seq) {
                st.inflight_state = None;
            }
        }
        res
    }
    .boxed()
    .shared()
}

pub async fn run_media_command(cmd: &str, args: &Value, spotify_only: bool) -> Value {
    if !ALLOWED_CMDS.contains(&cmd) {
        return empty_snapshot(true, Some("Geçersiz medya komutu."));
    }
    if !ensure_helper().await {
        return empty_snapshot(false, Some("Windows medya denetleyicisi başlatılamadı."));
    }
    bump_idle_timer();

    let mut clean = Map::new();
    clean.insert("cmd".into(), json!(cmd));
    clean.insert("spotifyOnly".into(), json!(spotify_only));

    match cmd {
        "seek" => {
            if let Some(pos) = args.get("positionMs").and_then(|v| v.as_f64()) {
                if pos.is_finite() {
                    clean.insert("positionMs".into(), json!(crate::js_round(pos).max(0.0) as i64));
                }
            }
        }
        "shuffle" => {
            if let Some(enabled) = args.get("enabled").and_then(|v| v.as_bool()) {
                clean.insert("enabled".into(), json!(enabled));
            }
        }
        "repeat" => {
            if let Some(mode @ ("none" | "list" | "track")) = args.get("mode").and_then(|v| v.as_str()) {
                clean.insert("mode".into(), json!(mode));
            }
        }
        "volume" => {
            if let Some(level) = args.get("level").and_then(|v| v.as_f64()) {
                if level.is_finite() {
                    clean.insert("level".into(), json!(crate::js_round(level).clamp(0.0, 100.0) as i64));
                }
            }
        }
        "mute" => {
            if let Some(muted) = args.get("muted").and_then(|v| v.as_bool()) {
                clean.insert("muted".into(), json!(muted));
            }
        }
        "select" => {
            if let Some(app_id) = args.get("appId").and_then(|v| v.as_str()) {
                let clipped: String = app_id.chars().take(220).collect();
                clean.insert("appId".into(), json!(clipped));
            }
        }
        _ => {}
    }

    let raw = send_raw(clean).await;
    hydrate_snapshot(&raw)
}

pub async fn get_foreground_window_info() -> Option<Value> {
    let fut = {
        let mut st = STATE.lock();
        if let Some(existing) = st.inflight_fg.clone() {
            existing
        } else {
            let f: Shared<BoxFuture<'static, Option<Value>>> = async move {
                struct Clear;
                impl Drop for Clear {
                    fn drop(&mut self) {
                        STATE.lock().inflight_fg = None;
                    }
                }
                let _clear = Clear;
                if !ensure_helper().await {
                    STATE.lock().inflight_fg = None;
                    return None;
                }
                bump_idle_timer();
                let mut req = Map::new();
                req.insert("cmd".into(), json!("fg"));
                let raw = send_raw(req).await;
                let res = if !raw.is_object() || raw.get("ok").and_then(|v| v.as_bool()) == Some(false) {
                    None
                } else {
                    let pid_f = crate::js_num(raw.get("fgPid"));
                    let fg_pid = if pid_f.is_finite() { pid_f as i64 } else { 0 };
                    let fg_rect = match raw.get("fgRect") {
                        Some(Value::Object(r)) => {
                            let w = r.get("width").and_then(|v| v.as_f64());
                            let h = r.get("height").and_then(|v| v.as_f64());
                            match (w, h) {
                                (Some(w), Some(h)) if w >= 200.0 && h >= 120.0 => {
                                    let x = crate::js_num(r.get("x"));
                                    let y = crate::js_num(r.get("y"));
                                    json!({
                                        "x": crate::js_round(x) as i64,
                                        "y": crate::js_round(y) as i64,
                                        "width": crate::js_round(w) as i64,
                                        "height": crate::js_round(h) as i64
                                    })
                                }
                                _ => Value::Null,
                            }
                        }
                        _ => Value::Null,
                    };
                    Some(json!({ "fgPid": fg_pid, "fgRect": fg_rect }))
                };
                STATE.lock().inflight_fg = None;
                res
            }
            .boxed()
            .shared();
            st.inflight_fg = Some(f.clone());
            f
        }
    };
    fut.await
}

pub fn shutdown_media_controller() {
    let (helper, waiters) = {
        let mut st = STATE.lock();
        if let Some(t) = st.idle_timer.take() {
            t.abort();
        }
        let h = st.helper.take();
        let w: Vec<oneshot::Sender<Value>> = st.pending.drain().map(|(_, tx)| tx).collect();
        (h, w)
    };

    if let Some(mut h) = helper {
        if let Some(tx) = h.kill_tx.take() {
            let _ = tx.send(());
        }
    }

    for tx in waiters {
        let _ = tx.send(json!({ "ok": false, "error": "Kapatıldı." }));
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn hydrate_caches_artwork_and_defaults() {
        let raw1 = json!({
            "ok": true,
            "hasSession": true,
            "spotifyRunning": true,
            "sessions": [],
            "nowMs": 1000,
            "appId": "Spotify.exe",
            "appLabel": "Spotify",
            "isSpotify": true,
            "status": "playing",
            "title": "Song",
            "artist": "Artist",
            "album": "Album",
            "positionMs": 5000,
            "durationMs": 180000,
            "lastUpdatedMs": 900,
            "playbackRate": 1.0,
            "artKey": "Spotify.exe|Song|Artist|Album",
            "artUnchanged": false,
            "artDataUrl": "data:image/jpeg;base64,abc",
            "accentColor": "#1db954",
            "volume": 82.6,
            "muted": false
        });
        let s1 = hydrate_snapshot(&raw1);
        assert_eq!(s1["ok"], true);
        assert_eq!(s1["artDataUrl"], "data:image/jpeg;base64,abc");
        assert_eq!(s1["accentColor"], "#1db954");
        assert_eq!(s1["volume"], 83);
        assert_eq!(s1["repeat"], "none");

        let raw2 = json!({
            "ok": true,
            "hasSession": true,
            "spotifyRunning": true,
            "sessions": [],
            "nowMs": 2000,
            "isSpotify": true,
            "artKey": "Spotify.exe|Song|Artist|Album",
            "artUnchanged": true
        });
        let s2 = hydrate_snapshot(&raw2);
        assert_eq!(s2["artDataUrl"], "data:image/jpeg;base64,abc");
        assert_eq!(s2["accentColor"], "#1db954");
        assert_eq!(s2["status"], "paused");
    }

    #[test]
    fn rejects_invalid_command() {
        let rt = tokio::runtime::Builder::new_current_thread().enable_all().build().unwrap();
        let res = rt.block_on(run_media_command("evil", &json!({}), false));
        assert_eq!(res["ok"], false);
        assert_eq!(res["error"], "Geçersiz medya komutu.");
    }
}

