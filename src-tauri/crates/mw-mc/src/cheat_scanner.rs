//! Mod JAR metadata parser & cheat scanner — 1:1 port of `electron/mc/cheatScanner.ts`.
use base64::engine::general_purpose::STANDARD as B64;
use base64::Engine;
use mw_core::api::BlacklistPayload;
use mw_core::util::sha1_hex;
use once_cell::sync::Lazy;
use regex::Regex;
use serde::{Deserialize, Serialize};
use serde_json::{json, Value};
use sha2::{Digest, Sha256};
use std::collections::HashSet;
use std::fs::{self, File};
use std::io::Read;
use std::path::Path;
use zip::ZipArchive;

#[derive(Debug, Clone, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct BlockedModHit {
    pub filename: String,
    pub mod_id: String,
    pub mod_name: String,
    pub reason: String,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct ModScanResult {
    pub clean: bool,
    pub mod_count: usize,
    pub mods_hash: String,
    pub hits: Vec<BlockedModHit>,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct ParsedModMeta {
    pub mod_id: String,
    pub name: String,
    pub version: String,
    pub author: String,
    pub description: String,
    pub icon_data_url: Option<String>,
    pub entrypoints: Vec<String>,
}

static RE_MOD_ID: Lazy<Regex> = Lazy::new(|| Regex::new(r#"modId\s*=\s*"([^"]+)""#).unwrap());
static RE_DISPLAY_NAME: Lazy<Regex> = Lazy::new(|| Regex::new(r#"displayName\s*=\s*"([^"]+)""#).unwrap());
static RE_VERSION: Lazy<Regex> = Lazy::new(|| Regex::new(r#"version\s*=\s*"([^"]+)""#).unwrap());
static RE_AUTHORS: Lazy<Regex> = Lazy::new(|| Regex::new(r#"authors\s*=\s*"([^"]+)""#).unwrap());

fn read_zip_string(archive: &mut ZipArchive<File>, name: &str) -> Option<String> {
    let mut entry = archive.by_name(name).ok()?;
    if entry.size() > 2 * 1024 * 1024 {
        return None;
    }
    let mut s = String::new();
    entry.read_to_string(&mut s).ok()?;
    Some(s)
}

fn read_zip_bytes(archive: &mut ZipArchive<File>, name: &str, max_bytes: u64) -> Option<Vec<u8>> {
    let mut entry = archive.by_name(name).ok()?;
    if entry.size() > max_bytes {
        return None;
    }
    let mut buf = Vec::with_capacity(entry.size() as usize);
    entry.read_to_end(&mut buf).ok()?;
    Some(buf)
}

pub fn parse_mod_jar_meta(file_path: &Path) -> Option<ParsedModMeta> {
    let file = File::open(file_path).ok()?;
    let mut archive = ZipArchive::new(file).ok()?;
    let fallback_name = file_path
        .file_name()
        .and_then(|s| s.to_str())
        .unwrap_or("")
        .to_string();

    if let Some(txt) = read_zip_string(&mut archive, "fabric.mod.json") {
        if let Ok(json) = serde_json::from_str::<Value>(&txt) {
            let mut entrypoints = Vec::new();
            if let Some(ep_obj) = json.get("entrypoints").and_then(|v| v.as_object()) {
                for list in ep_obj.values() {
                    if let Some(arr) = list.as_array() {
                        for item in arr {
                            if let Some(s) = item.as_str() {
                                entrypoints.push(s.to_string());
                            } else if let Some(s) = item.get("value").and_then(|v| v.as_str()) {
                                entrypoints.push(s.to_string());
                            }
                        }
                    }
                }
            }

            let mut author = String::new();
            if let Some(arr) = json.get("authors").and_then(|v| v.as_array()) {
                if let Some(first) = arr.first() {
                    if let Some(s) = first.as_str() {
                        author = s.to_string();
                    } else if let Some(s) = first.get("name").and_then(|v| v.as_str()) {
                        author = s.to_string();
                    }
                }
            }

            let mut icon_data_url = None;
            if let Some(icon_path) = json.get("icon").and_then(|v| v.as_str()) {
                let rel = icon_path.trim_start_matches('/');
                if let Some(bytes) = read_zip_bytes(&mut archive, rel, 256 * 1024) {
                    icon_data_url = Some(format!("data:image/png;base64,{}", B64.encode(&bytes)));
                }
            }

            let raw_id = json.get("id").and_then(|v| v.as_str()).unwrap_or("");
            let raw_name = json
                .get("name")
                .and_then(|v| v.as_str())
                .filter(|s| !s.is_empty())
                .or_else(|| (!raw_id.is_empty()).then_some(raw_id))
                .unwrap_or(&fallback_name);
            let raw_ver = json
                .get("version")
                .and_then(|v| v.as_str())
                .filter(|s| !s.is_empty())
                .unwrap_or("?");
            let raw_desc = json.get("description").and_then(|v| v.as_str()).unwrap_or("");

            return Some(ParsedModMeta {
                mod_id: raw_id.to_lowercase(),
                name: raw_name.to_string(),
                version: raw_ver.to_string(),
                author,
                description: raw_desc.to_string(),
                icon_data_url,
                entrypoints,
            });
        }
    }

    // Quilt fallback
    if let Some(txt) = read_zip_string(&mut archive, "quilt.mod.json") {
        if let Ok(json) = serde_json::from_str::<Value>(&txt) {
            let ql = json.get("quilt_loader");
            let raw_id = ql
                .and_then(|q| q.get("id"))
                .and_then(|v| v.as_str())
                .unwrap_or("");
            let meta = ql.and_then(|q| q.get("metadata"));
            let raw_name = meta
                .and_then(|m| m.get("name"))
                .and_then(|v| v.as_str())
                .filter(|s| !s.is_empty())
                .or_else(|| (!raw_id.is_empty()).then_some(raw_id))
                .unwrap_or(&fallback_name);
            let raw_ver = ql
                .and_then(|q| q.get("version"))
                .and_then(|v| v.as_str())
                .unwrap_or("?");
            let raw_desc = meta
                .and_then(|m| m.get("description"))
                .and_then(|v| v.as_str())
                .unwrap_or("");
            let mut entrypoints = Vec::new();
            if let Some(ep_obj) = ql.and_then(|q| q.get("entrypoints")).and_then(|v| v.as_object()) {
                for list in ep_obj.values() {
                    if let Some(arr) = list.as_array() {
                        for item in arr {
                            if let Some(s) = item.as_str() {
                                entrypoints.push(s.to_string());
                            } else if let Some(s) = item.get("value").and_then(|v| v.as_str()) {
                                entrypoints.push(s.to_string());
                            }
                        }
                    }
                }
            }
            if !raw_id.is_empty() {
                return Some(ParsedModMeta {
                    mod_id: raw_id.to_lowercase(),
                    name: raw_name.to_string(),
                    version: raw_ver.to_string(),
                    author: String::new(),
                    description: raw_desc.to_string(),
                    icon_data_url: None,
                    entrypoints,
                });
            }
        }
    }

    // NeoForge / Forge mods.toml basic parse
    let toml_txt = read_zip_string(&mut archive, "META-INF/neoforge.mods.toml")
        .or_else(|| read_zip_string(&mut archive, "META-INF/mods.toml"));
    if let Some(txt) = toml_txt {
        let id = RE_MOD_ID.captures(&txt).and_then(|c| c.get(1)).map(|m| m.as_str()).unwrap_or("");
        let name = RE_DISPLAY_NAME
            .captures(&txt)
            .and_then(|c| c.get(1))
            .map(|m| m.as_str())
            .or_else(|| (!id.is_empty()).then_some(id))
            .unwrap_or(&fallback_name);
        let ver = RE_VERSION.captures(&txt).and_then(|c| c.get(1)).map(|m| m.as_str()).unwrap_or("?");
        let author = RE_AUTHORS.captures(&txt).and_then(|c| c.get(1)).map(|m| m.as_str()).unwrap_or("");
        return Some(ParsedModMeta {
            mod_id: id.to_lowercase(),
            name: name.to_string(),
            version: ver.to_string(),
            author: author.to_string(),
            description: String::new(),
            icon_data_url: None,
            entrypoints: Vec::new(),
        });
    }

    None
}

pub fn check_single_mod_typed(
    filename: &str,
    meta: Option<&ParsedModMeta>,
    bl: &BlacklistPayload,
) -> Option<BlockedModHit> {
    let lower_file = filename.to_lowercase();
    let id_set: HashSet<String> = bl.mod_ids.iter().map(|s| s.to_lowercase()).collect();

    if let Some(m) = meta {
        if !m.mod_id.is_empty() && id_set.contains(&m.mod_id) {
            return Some(BlockedModHit {
                filename: filename.to_string(),
                mod_id: m.mod_id.clone(),
                mod_name: if m.name.is_empty() { filename.to_string() } else { m.name.clone() },
                reason: format!("Yasaklı mod kimliği: {}", m.mod_id),
            });
        }
        for ep in &m.entrypoints {
            let lep = ep.to_lowercase();
            for pre in &bl.entrypoint_prefixes {
                if lep.starts_with(&pre.to_lowercase()) {
                    return Some(BlockedModHit {
                        filename: filename.to_string(),
                        mod_id: if m.mod_id.is_empty() { "unknown".to_string() } else { m.mod_id.clone() },
                        mod_name: if m.name.is_empty() { filename.to_string() } else { m.name.clone() },
                        reason: format!("Yasaklı sınıf imzası: {}", pre),
                    });
                }
            }
        }
    }

    for tok in &bl.filename_tokens {
        if !tok.is_empty() && lower_file.contains(&tok.to_lowercase()) {
            let mod_id = meta
                .map(|m| m.mod_id.as_str())
                .filter(|s| !s.is_empty())
                .unwrap_or(tok.as_str())
                .to_string();
            let mod_name = meta
                .map(|m| m.name.as_str())
                .filter(|s| !s.is_empty())
                .unwrap_or(filename)
                .to_string();
            return Some(BlockedModHit {
                filename: filename.to_string(),
                mod_id,
                mod_name,
                reason: format!("Yasaklı dosya adı eşleşmesi: {}", tok),
            });
        }
    }

    None
}

pub fn check_single_mod(filename: &str, meta: Option<&ParsedModMeta>, bl: &BlacklistPayload) -> Option<Value> {
    check_single_mod_typed(filename, meta, bl).and_then(|h| serde_json::to_value(h).ok())
}

pub fn scan_mods_folder_typed(instance_dir: &Path, bl: &BlacklistPayload) -> ModScanResult {
    let mods_dir = instance_dir.join("mods");
    if !mods_dir.exists() {
        return ModScanResult {
            clean: true,
            mod_count: 0,
            mods_hash: "empty".to_string(),
            hits: Vec::new(),
        };
    }

    let mut files: Vec<String> = fs::read_dir(&mods_dir)
        .ok()
        .into_iter()
        .flatten()
        .filter_map(|e| e.ok())
        .filter_map(|e| e.file_name().into_string().ok())
        .filter(|f| f.to_lowercase().ends_with(".jar"))
        .collect();
    files.sort();

    let mut hits = Vec::new();
    let mut digest = Sha256::new();
    for file in &files {
        let full = mods_dir.join(file);
        if let Ok(buf) = fs::read(&full) {
            let fh = sha1_hex(&buf);
            digest.update(format!("{}:{};", file, fh).as_bytes());
            let meta = parse_mod_jar_meta(&full);
            if let Some(hit) = check_single_mod_typed(file, meta.as_ref(), bl) {
                hits.push(hit);
            }
        }
    }

    ModScanResult {
        clean: hits.is_empty(),
        mod_count: files.len(),
        mods_hash: hex::encode(digest.finalize()),
        hits,
    }
}

pub fn scan_mods_folder(instance_dir: &Path, bl: &BlacklistPayload) -> Value {
    let res = scan_mods_folder_typed(instance_dir, bl);
    serde_json::to_value(res).unwrap_or_else(|_| json!({ "clean": true, "modCount": 0, "modsHash": "empty", "hits": [] }))
}
