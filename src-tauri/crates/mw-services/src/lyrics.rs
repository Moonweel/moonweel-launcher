//! Synced lyrics via LRCLIB (port of `electron/lyrics.ts`).

use crate::{js_num, js_round, js_str_or};
use futures_util::future::{BoxFuture, FutureExt, Shared};
use once_cell::sync::Lazy;
use parking_lot::Mutex;
use regex::Regex;
use serde_json::{json, Map, Value};
use std::collections::HashMap;
use std::time::Duration;

#[derive(Clone, Debug)]
struct LyricWord {
    time_ms: f64,
    text: String,
}

#[derive(Clone, Debug)]
struct LyricLine {
    time_ms: f64,
    text: String,
    words: Option<Vec<LyricWord>>,
}

impl LyricLine {
    fn to_value(&self) -> Value {
        let mut m = Map::new();
        m.insert("timeMs".into(), crate::num_value(self.time_ms));
        m.insert("text".into(), Value::String(self.text.clone()));
        if let Some(words) = &self.words {
            m.insert(
                "words".into(),
                Value::Array(
                    words
                        .iter()
                        .map(|w| json!({ "timeMs": crate::num_value(w.time_ms), "text": w.text }))
                        .collect(),
                ),
            );
        }
        Value::Object(m)
    }
}

struct CacheEntry {
    expires_at: i64,
    value: Value,
}

const CACHE_MAX: usize = 80;
const HIT_TTL_MS: i64 = 60 * 60 * 1000;
const MISS_TTL_MS: i64 = 10 * 60 * 1000;

/// Insertion-ordered cache (JS `Map` semantics: re-setting a key keeps its position).
static CACHE: Lazy<Mutex<Vec<(String, CacheEntry)>>> = Lazy::new(|| Mutex::new(Vec::new()));
static INFLIGHT: Lazy<Mutex<HashMap<String, Shared<BoxFuture<'static, Value>>>>> =
    Lazy::new(|| Mutex::new(HashMap::new()));

static TIME_TAG_RE: Lazy<Regex> = Lazy::new(|| Regex::new(r"\[(\d{1,2}):(\d{2})(?:[.:](\d{1,3}))?\]").unwrap());
static WORD_TAG_RE: Lazy<Regex> = Lazy::new(|| Regex::new(r"<(\d{1,2}):(\d{2})(?:[.:](\d{1,3}))?>").unwrap());
static SPEED_EDIT_RE: Lazy<Regex> = Lazy::new(|| {
    Regex::new(r"(?i)\b(slowed|sped\s*up|speed\s*up|nightcore|hardtekk|chipmunk|ultra\s*slowed|super\s*slowed)\b").unwrap()
});
static SLOWED_HINT_RE: Lazy<Regex> =
    Lazy::new(|| Regex::new(r"(?i)\b(slowed|ultra\s*slowed|super\s*slowed|chopped)\b").unwrap());
static FAST_HINT_RE: Lazy<Regex> =
    Lazy::new(|| Regex::new(r"(?i)\b(sped\s*up|speed\s*up|nightcore|hardtekk|chipmunk)\b").unwrap());
static WS_RE: Lazy<Regex> = Lazy::new(|| Regex::new(r"\s+").unwrap());
static LINE_SPLIT_RE: Lazy<Regex> = Lazy::new(|| Regex::new(r"\r?\n").unwrap());
static TAG_SPEED_RE: Lazy<Regex> = Lazy::new(|| {
    Regex::new(r"(?i)\s*[\(\[][^\)\]]*(official|video|audio|lyric|söz|klip|remaster|live|canlı|hd|4k|visualizer|mv|sped\s*up|speed\s*up|slowed|reverb|tiktok|nightcore)[^\)\]]*[\)\]]").unwrap()
});
static TAG_PLAIN_RE: Lazy<Regex> = Lazy::new(|| {
    Regex::new(r"(?i)\s*[\(\[][^\)\]]*(official|video|audio|lyric|söz|klip|remaster|live|canlı|hd|4k|visualizer|mv|tiktok)[^\)\]]*[\)\]]").unwrap()
});
static FEAT_RE: Lazy<Regex> = Lazy::new(|| Regex::new(r"(?i)\s+(feat\.?|ft\.?|featuring)\s+.+$").unwrap());
static SOURCE_SUFFIX_RE: Lazy<Regex> =
    Lazy::new(|| Regex::new(r"(?i)\s+[-|]\s+(youtube|spotify|soundcloud|tiktok|music).*$").unwrap());
static TOPIC_RE: Lazy<Regex> = Lazy::new(|| Regex::new(r"(?i)\s*-\s*topic$").unwrap());

fn js_parse_int(s: &str) -> f64 {
    s.parse::<i64>().map(|v| v as f64).unwrap_or(0.0)
}

fn to_ms(min_str: &str, sec_str: &str, frac_raw: Option<&str>) -> f64 {
    let min = js_parse_int(min_str);
    let sec = js_parse_int(sec_str);
    let f = frac_raw.filter(|s| !s.is_empty()).unwrap_or("0");
    let ms = match f.len() {
        1 => js_parse_int(f) * 100.0,
        2 => js_parse_int(f) * 10.0,
        _ => js_parse_int(&f[..f.len().min(3)]),
    };
    min * 60_000.0 + sec * 1000.0 + ms
}

fn parse_lines(raw: &str) -> Vec<LyricLine> {
    let mut out: Vec<LyricLine> = Vec::new();
    for raw_line in LINE_SPLIT_RE.split(raw) {
        let stamps: Vec<f64> = TIME_TAG_RE
            .captures_iter(raw_line)
            .map(|c| to_ms(&c[1], &c[2], c.get(3).map(|m| m.as_str())))
            .collect();
        if stamps.is_empty() {
            continue;
        }
        let body = TIME_TAG_RE.replace_all(raw_line, "").to_string();

        // Enhanced LRC inline word timestamps (<mm:ss.xx>word)
        struct M {
            idx: usize,
            end: usize,
            ms: f64,
        }
        let matches: Vec<M> = WORD_TAG_RE
            .captures_iter(&body)
            .map(|c| {
                let whole = c.get(0).unwrap();
                M { idx: whole.start(), end: whole.end(), ms: to_ms(&c[1], &c[2], c.get(3).map(|m| m.as_str())) }
            })
            .collect();

        let mut parsed_words: Option<Vec<LyricWord>> = None;
        if matches.len() >= 2 {
            let mut list: Vec<LyricWord> = Vec::new();
            for i in 0..matches.len() {
                let cur = &matches[i];
                let next_idx = if i + 1 < matches.len() { matches[i + 1].idx } else { body.len() };
                let seg_raw = &body[cur.end..next_idx];
                let seg = WS_RE.replace_all(seg_raw, " ").trim().to_string();
                if seg.is_empty() {
                    continue;
                }
                let toks: Vec<&str> = seg.split(' ').filter(|s| !s.is_empty()).collect();
                if toks.len() == 1 {
                    list.push(LyricWord { time_ms: cur.ms, text: toks[0].to_string() });
                } else {
                    let next_ms = if i + 1 < matches.len() {
                        (cur.ms + 120.0).max(matches[i + 1].ms)
                    } else {
                        cur.ms + toks.len() as f64 * 210.0
                    };
                    let step = (next_ms - cur.ms) / toks.len() as f64;
                    for (k, t) in toks.iter().enumerate() {
                        list.push(LyricWord { time_ms: js_round(cur.ms + k as f64 * step), text: t.to_string() });
                    }
                }
            }
            if list.len() >= 2 {
                parsed_words = Some(list);
            }
        }

        let text = WS_RE.replace_all(&WORD_TAG_RE.replace_all(&body, " "), " ").trim().to_string();
        for &time_ms in &stamps {
            if parsed_words.is_some() && stamps.len() == 1 {
                out.push(LyricLine { time_ms, text: text.clone(), words: parsed_words.clone() });
            } else {
                out.push(LyricLine { time_ms, text: text.clone(), words: None });
            }
        }
    }
    out.sort_by(|a, b| a.time_ms.partial_cmp(&b.time_ms).unwrap_or(std::cmp::Ordering::Equal));
    out
}

/// `parseSyncedLrc` — returns `[{timeMs, text, words?: [{timeMs, text}]}]` sorted by time.
pub fn parse_synced_lrc(raw: &str) -> Vec<Value> {
    parse_lines(raw).iter().map(|l| l.to_value()).collect()
}

fn scale_lines(lines: Vec<LyricLine>, ratio: f64) -> Vec<LyricLine> {
    if !ratio.is_finite() || (ratio - 1.0).abs() < 0.015 {
        return lines;
    }
    lines
        .into_iter()
        .map(|l| LyricLine {
            time_ms: js_round(l.time_ms * ratio).max(0.0),
            text: l.text,
            words: l.words.map(|ws| {
                ws.into_iter()
                    .map(|w| LyricWord { time_ms: js_round(w.time_ms * ratio).max(0.0), text: w.text })
                    .collect()
            }),
        })
        .collect()
}

fn clean_track_string(s: &str, strip_speed_modifiers: bool) -> String {
    let re = if strip_speed_modifiers { &*TAG_SPEED_RE } else { &*TAG_PLAIN_RE };
    let s = re.replace_all(s, "");
    let s = FEAT_RE.replace(&s, "");
    let s = SOURCE_SUFFIX_RE.replace(&s, "");
    WS_RE.replace_all(&s, " ").trim().to_string()
}

struct Variant {
    title: String,
    artist: String,
}

fn split_artist_title(raw_title: &str, raw_artist: &str, strip_speed_modifiers: bool) -> Variant {
    let clean_t = clean_track_string(raw_title, strip_speed_modifiers);
    let low_a = raw_artist.trim().to_lowercase();
    let generic_source = low_a.is_empty()
        || ["chrome", "opera", "edge", "firefox", "brave", "vivaldi", "youtube", "youtube music", "medya", "media"]
            .contains(&low_a.as_str());
    if generic_source {
        if let Some(idx) = clean_t.find(" - ") {
            let left = clean_t[..idx].trim();
            let right = clean_t[idx + 3..].trim();
            if left.chars().count() >= 2 && right.chars().count() >= 2 {
                return Variant { artist: left.to_string(), title: right.to_string() };
            }
        }
    }
    let artist = if generic_source {
        String::new()
    } else {
        TOPIC_RE.replace(&clean_track_string(raw_artist, true), "").trim().to_string()
    };
    Variant { title: clean_t, artist }
}

async fn fetch_json_safe(url: &str) -> Option<Value> {
    let res = mw_core::util::http()
        .get(url)
        .header("User-Agent", format!("MoonweelLauncher/{} (https://moonweel.net)", mw_core::APP_VERSION))
        .timeout(Duration::from_millis(6000))
        .send()
        .await
        .ok()?;
    if !res.status().is_success() {
        return None;
    }
    res.json::<Value>().await.ok()
}

fn set_cached(key: &str, value: &Value) {
    let found = value.get("found").and_then(|v| v.as_bool()).unwrap_or(false);
    let entry = CacheEntry {
        expires_at: mw_core::now_ms() + if found { HIT_TTL_MS } else { MISS_TTL_MS },
        value: value.clone(),
    };
    let mut cache = CACHE.lock();
    if cache.len() >= CACHE_MAX && !cache.is_empty() {
        cache.remove(0);
    }
    if let Some(slot) = cache.iter_mut().find(|(k, _)| k == key) {
        slot.1 = entry;
    } else {
        cache.push((key.to_string(), entry));
    }
}

fn has_synced(it: &Value) -> bool {
    it.get("syncedLyrics").and_then(|v| v.as_str()).map(|s| s.trim().chars().count() > 10).unwrap_or(false)
}

fn pick_best_search_match(items: Option<&Value>, duration_sec: Option<f64>, raw_hint: &str) -> Option<Value> {
    let arr = items?.as_array()?;
    if arr.is_empty() {
        return None;
    }
    let mut with_synced: Vec<Value> = arr.iter().filter(|it| has_synced(it)).cloned().collect();
    if with_synced.is_empty() {
        return None;
    }
    if let Some(ds) = duration_sec.filter(|d| *d > 10.0) {
        let wants_slowed = SLOWED_HINT_RE.is_match(raw_hint);
        let wants_fast = FAST_HINT_RE.is_match(raw_hint);
        let score = |it: &Value| -> f64 {
            let dur = js_num(it.get("duration"));
            let dur = if dur.is_nan() { 0.0 } else { dur };
            let d = if dur > 10.0 { (dur - ds).abs() } else { 9999.0 };
            let pen = if (wants_slowed && dur > ds + 4.0) || (wants_fast && dur < ds - 4.0) { 25.0 } else { 0.0 };
            d + pen
        };
        with_synced.sort_by(|a, b| score(a).partial_cmp(&score(b)).unwrap_or(std::cmp::Ordering::Equal));
    }
    with_synced.into_iter().next()
}

fn build_result(
    item: Option<&Value>,
    fallback_title: &str,
    fallback_artist: &str,
    duration_sec: Option<f64>,
    allow_tempo_scale: bool,
) -> Option<Value> {
    let item = item?;
    let synced = item.get("syncedLyrics").and_then(|v| v.as_str())?;
    if synced.trim().is_empty() {
        return None;
    }
    let mut lines = parse_lines(synced);
    if !lines.iter().any(|l| !l.text.is_empty()) {
        return None;
    }
    let lrc_dur = js_num(item.get("duration"));
    if let Some(ds) = duration_sec {
        if allow_tempo_scale && ds > 20.0 && lrc_dur > 20.0 {
            let diff = (ds - lrc_dur).abs();
            let ratio = ds / lrc_dur;
            if diff >= 2.5 && (0.65..=1.5).contains(&ratio) {
                lines = scale_lines(lines, ratio);
            }
        }
    }
    Some(json!({
        "ok": true,
        "found": true,
        "synced": true,
        "trackName": js_str_or(item.get("trackName"), fallback_title),
        "artistName": js_str_or(item.get("artistName"), fallback_artist),
        "lines": lines.iter().map(|l| l.to_value()).collect::<Vec<_>>(),
    }))
}

fn qs(pairs: &[(&str, &str)]) -> String {
    let mut s = url::form_urlencoded::Serializer::new(String::new());
    for (k, v) in pairs {
        s.append_pair(k, v);
    }
    s.finish()
}

/// `fetchSyncedLyrics({title, artist?, album?, durationSec?})` →
/// `{ok, found, synced, trackName, artistName, lines}`.
pub async fn fetch_synced_lyrics(params: &Value) -> Value {
    let raw_title = params.get("title").and_then(|v| v.as_str()).unwrap_or("").to_string();
    let raw_artist = params.get("artist").and_then(|v| v.as_str()).unwrap_or("").to_string();
    let album = params.get("album").and_then(|v| v.as_str()).unwrap_or("").to_string();
    let dur: Option<f64> = params.get("durationSec").and_then(|v| v.as_f64());

    let has_speed_hint = SPEED_EDIT_RE.is_match(&raw_title);
    let exact = split_artist_title(&raw_title, &raw_artist, false);
    let base = if has_speed_hint {
        split_artist_title(&raw_title, &raw_artist, true)
    } else {
        Variant { title: exact.title.clone(), artist: exact.artist.clone() }
    };
    let empty = json!({
        "ok": true, "found": false, "synced": false,
        "trackName": exact.title, "artistName": exact.artist, "lines": []
    });
    if exact.title.chars().count() < 2 && base.title.chars().count() < 2 {
        return empty;
    }

    let dur_bucket = match dur {
        Some(d) if d > 10.0 => js_round(d / 2.0) as i64,
        _ => 0,
    };
    let key = format!("{}|{}|{}", exact.title.to_lowercase(), exact.artist.to_lowercase(), dur_bucket);
    {
        let cache = CACHE.lock();
        if let Some((_, hit)) = cache.iter().find(|(k, _)| *k == key) {
            if hit.expires_at > mw_core::now_ms() {
                return hit.value.clone();
            }
        }
    }

    let fut = {
        let mut inflight = INFLIGHT.lock();
        if let Some(existing) = inflight.get(&key) {
            existing.clone()
        } else {
            let key2 = key.clone();
            let work = async move {
                let result = lookup(&key2, raw_title, exact, base, album, dur, has_speed_hint, empty).await;
                INFLIGHT.lock().remove(&key2);
                result
            }
            .boxed()
            .shared();
            inflight.insert(key.clone(), work.clone());
            work
        }
    };
    fut.await
}

#[allow(clippy::too_many_arguments)]
async fn lookup(
    key: &str,
    raw_title: String,
    exact: Variant,
    base: Variant,
    album: String,
    dur: Option<f64>,
    has_speed_hint: bool,
    empty: Value,
) -> Value {
    // 1. Exact lookup preserving speed modifiers
    if !exact.artist.is_empty() && exact.title.chars().count() >= 2 {
        let mut pairs: Vec<(String, String)> = vec![
            ("track_name".into(), exact.title.clone()),
            ("artist_name".into(), exact.artist.clone()),
        ];
        if album.trim().chars().count() > 1 {
            pairs.push(("album_name".into(), album.trim().to_string()));
        }
        if let Some(d) = dur.filter(|d| *d > 10.0) {
            pairs.push(("duration".into(), format!("{}", js_round(d) as i64)));
        }
        let pr: Vec<(&str, &str)> = pairs.iter().map(|(a, b)| (a.as_str(), b.as_str())).collect();
        let got = fetch_json_safe(&format!("https://lrclib.net/api/get?{}", qs(&pr))).await;
        if let Some(res) = build_result(got.as_ref(), &exact.title, &exact.artist, dur, has_speed_hint) {
            set_cached(key, &res);
            return res;
        }
    }

    // 2. Search preserving speed modifiers
    let q_exact = if !exact.artist.is_empty() { format!("{} {}", exact.artist, exact.title) } else { exact.title.clone() };
    let list_exact = fetch_json_safe(&format!("https://lrclib.net/api/search?{}", qs(&[("q", &q_exact)]))).await;
    let best_exact = pick_best_search_match(list_exact.as_ref(), dur, &raw_title);
    if let Some(be) = &best_exact {
        let exact_dur = js_num(be.get("duration"));
        let exact_close = match dur {
            Some(d) if d > 10.0 && exact_dur > 10.0 => (exact_dur - d).abs() <= 4.5,
            _ => true,
        };
        if exact_close || !has_speed_hint || base.title == exact.title {
            if let Some(res) = build_result(Some(be), &exact.title, &exact.artist, dur, has_speed_hint) {
                set_cached(key, &res);
                return res;
            }
        }
    }

    // 3. Speed-edit fallback: base track lyrics rescaled to the playing duration
    if has_speed_hint && base.title.chars().count() >= 2 && base.title.to_lowercase() != exact.title.to_lowercase() {
        let q_base = if !base.artist.is_empty() { format!("{} {}", base.artist, base.title) } else { base.title.clone() };
        let list_base = fetch_json_safe(&format!("https://lrclib.net/api/search?{}", qs(&[("q", &q_base)]))).await;
        let best_base = pick_best_search_match(list_base.as_ref(), dur, &raw_title);
        if let Some(res) = build_result(best_base.as_ref(), &base.title, &base.artist, dur, true) {
            set_cached(key, &res);
            return res;
        }
    }

    if let Some(be) = &best_exact {
        if let Some(res) = build_result(Some(be), &exact.title, &exact.artist, dur, has_speed_hint) {
            set_cached(key, &res);
            return res;
        }
    }

    set_cached(key, &empty);
    empty
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn parses_basic_and_word_timing() {
        let raw = "[00:01.50]Hello world\n[00:03.00][00:05.25]Twice\n[00:07.00]<00:07.00>one <00:07.50>two three <00:08.40>four\nno tag";
        let v = parse_synced_lrc(raw);
        assert_eq!(v.len(), 4);
        assert_eq!(v[0]["timeMs"], 1500);
        assert_eq!(v[1]["text"], "Twice");
        assert_eq!(v[2]["timeMs"], 5250);
        let w = v[3]["words"].as_array().unwrap();
        assert_eq!(v[3]["text"], "one two three four");
        assert_eq!(w.len(), 4);
        assert_eq!(w[1]["timeMs"], 7500);
        assert_eq!(w[2]["timeMs"], 7950);
        assert_eq!(w[3]["timeMs"], 8400);
    }
}
