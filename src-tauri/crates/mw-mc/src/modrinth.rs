//! Modrinth v2 search, compatible version resolver, atomic installer & update checker
//! — 1:1 port of `electron/mc/modrinth.ts` with SHA-1 integrity verification + atomic write.
use anyhow::{anyhow, bail, Result};
use mw_core::api::BlacklistPayload;
use mw_core::util::{http, sha1_file, sha1_hex, write_file_atomic};
use serde::{Deserialize, Serialize};
use serde_json::{json, Value};
use std::collections::{HashMap, HashSet};
use std::fs;
use std::future::Future;
use std::path::{Path, PathBuf};
use std::pin::Pin;
use std::time::Duration;

const MODRINTH_API: &str = "https://api.modrinth.com/v2";
const MODRINTH_UA: &str = "MoonweelNetwork/MoonweelLauncher/4.0.0 (moonweel.net)";

const MINOR_COMPAT_121: &[&str] = &[
    "1.21.11", "1.21.10", "1.21.9", "1.21.8", "1.21.7", "1.21.6",
    "1.21.5", "1.21.4", "1.21.3", "1.21.2", "1.21.1", "1.21",
];

pub fn folder_for_content_type(t: &str) -> &'static str {
    match t {
        "resourcepack" => "resourcepacks",
        "shader" => "shaderpacks",
        _ => "mods",
    }
}

fn expand_pack_versions(mc_version: &str, project_type: &str, cross_minor: bool) -> Vec<String> {
    if mc_version.is_empty() {
        return Vec::new();
    }
    if cross_minor && project_type != "mod" && mc_version.starts_with("1.21") {
        let mut out = vec![mc_version.to_string()];
        for v in MINOR_COMPAT_121 {
            if *v != mc_version {
                out.push((*v).to_string());
            }
        }
        return out;
    }
    vec![mc_version.to_string()]
}

#[derive(Debug, Clone, Serialize, Deserialize)]
pub struct ModrinthSearchHit {
    pub project_id: String,
    pub slug: String,
    pub title: String,
    pub description: String,
    pub author: String,
    pub downloads: i64,
    pub icon_url: String,
    pub categories: Vec<String>,
    pub project_type: String,
    pub blocked: bool,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct UpdateAvailable {
    pub filename: String,
    pub folder: String,
    pub current_sha1: String,
    pub new_filename: String,
    pub new_version: String,
    pub download_url: String,
    #[serde(skip_serializing_if = "Option::is_none")]
    pub expected_sha1: Option<String>,
}

pub async fn search_modrinth_typed(
    query: &str,
    project_type: &str,
    mc_version: &str,
    loader: &str,
    category: Option<&str>,
    index: Option<&str>,
    limit: Option<usize>,
    offset: Option<usize>,
    cross_minor: bool,
    blacklist: &BlacklistPayload,
) -> Result<Value> {
    let mut facets: Vec<Vec<String>> = vec![vec![format!("project_type:{}", project_type)]];
    let versions = expand_pack_versions(mc_version, project_type, cross_minor);
    if !versions.is_empty() {
        facets.push(versions.iter().map(|v| format!("versions:{}", v)).collect());
    }
    if project_type == "mod" && !loader.is_empty() && loader != "vanilla" {
        facets.push(vec![format!("categories:{}", loader)]);
    }
    if let Some(cat) = category.filter(|c| !c.is_empty()) {
        facets.push(vec![format!("categories:{}", cat)]);
    }
    let lim = limit.unwrap_or(30).clamp(1, 50);
    let off = offset.unwrap_or(0);

    let mut url = url::Url::parse(&format!("{}/search", MODRINTH_API))?;
    {
        let mut q = url.query_pairs_mut();
        q.append_pair("query", query);
        q.append_pair("facets", &serde_json::to_string(&facets)?);
        q.append_pair("index", index.filter(|s| !s.is_empty()).unwrap_or("downloads"));
        q.append_pair("limit", &lim.to_string());
        q.append_pair("offset", &off.to_string());
    }

    let res = http()
        .get(url)
        .header("User-Agent", MODRINTH_UA)
        .timeout(Duration::from_secs(15))
        .send()
        .await?;
    if !res.status().is_success() {
        bail!("Modrinth arama hatası (HTTP {})", res.status().as_u16());
    }
    let data: Value = res.json().await?;
    let id_set: HashSet<String> = blacklist.mod_ids.iter().map(|s| s.to_lowercase()).collect();
    let tokens_lower: Vec<String> = blacklist.filename_tokens.iter().map(|t| t.to_lowercase()).collect();

    let mut hits = Vec::new();
    if let Some(arr) = data.get("hits").and_then(|v| v.as_array()) {
        for h in arr {
            let slug = h.get("slug").and_then(|v| v.as_str()).unwrap_or("");
            let title = h.get("title").and_then(|v| v.as_str()).unwrap_or("");
            let slug_l = slug.to_lowercase();
            let title_l = title.to_lowercase();
            let blocked = project_type == "mod"
                && (id_set.contains(&slug_l)
                    || tokens_lower.iter().any(|t| !t.is_empty() && (slug_l.contains(t) || title_l == *t)));
            let categories: Vec<String> = h
                .get("categories")
                .and_then(|v| v.as_array())
                .map(|a| a.iter().filter_map(|x| x.as_str().map(|s| s.to_string())).collect())
                .unwrap_or_default();
            hits.push(ModrinthSearchHit {
                project_id: h.get("project_id").and_then(|v| v.as_str()).unwrap_or("").to_string(),
                slug: slug.to_string(),
                title: title.to_string(),
                description: h.get("description").and_then(|v| v.as_str()).unwrap_or("").to_string(),
                author: h.get("author").and_then(|v| v.as_str()).unwrap_or("").to_string(),
                downloads: h.get("downloads").and_then(|v| v.as_i64()).unwrap_or(0),
                icon_url: h.get("icon_url").and_then(|v| v.as_str()).unwrap_or("").to_string(),
                categories,
                project_type: h
                    .get("project_type")
                    .and_then(|v| v.as_str())
                    .unwrap_or(project_type)
                    .to_string(),
                blocked,
            });
        }
    }
    let total_hits = data.get("total_hits").and_then(|v| v.as_i64()).unwrap_or(0);
    Ok(json!({ "hits": hits, "total_hits": total_hits }))
}

pub async fn search_modrinth(params: &Value, blacklist: &BlacklistPayload) -> Result<Value> {
    let query = params.get("query").and_then(|v| v.as_str()).unwrap_or("");
    let project_type = params.get("projectType").and_then(|v| v.as_str()).unwrap_or("mod");
    let mc_version = params.get("mcVersion").and_then(|v| v.as_str()).unwrap_or("");
    let loader = params.get("loader").and_then(|v| v.as_str()).unwrap_or("fabric");
    let category = params.get("category").and_then(|v| v.as_str());
    let index = params.get("index").and_then(|v| v.as_str());
    let limit = params.get("limit").and_then(|v| v.as_u64()).map(|n| n as usize);
    let offset = params.get("offset").and_then(|v| v.as_u64()).map(|n| n as usize);
    let cross_minor = params.get("crossMinor").and_then(|v| v.as_bool()).unwrap_or(false);
    search_modrinth_typed(query, project_type, mc_version, loader, category, index, limit, offset, cross_minor, blacklist).await
}

pub async fn get_compatible_version(
    project_id_or_slug: &str,
    mc_version: &str,
    loader: &str,
    project_type: &str,
    cross_minor: bool,
) -> Option<Value> {
    let try_versions = expand_pack_versions(mc_version, project_type, cross_minor);
    let encoded: String = url::form_urlencoded::byte_serialize(project_id_or_slug.as_bytes()).collect();

    let mut u1 = url::Url::parse(&format!("{}/project/{}/version", MODRINTH_API, encoded)).ok()?;
    {
        let mut q = u1.query_pairs_mut();
        q.append_pair("game_versions", &serde_json::to_string(&[mc_version]).ok()?);
        if project_type == "mod" && !loader.is_empty() && loader != "vanilla" {
            q.append_pair("loaders", &serde_json::to_string(&[loader]).ok()?);
        } else if project_type == "shader" {
            q.append_pair("loaders", r#"["iris","optifine"]"#);
        }
    }
    if let Ok(res) = http()
        .get(u1)
        .header("User-Agent", MODRINTH_UA)
        .timeout(Duration::from_secs(15))
        .send()
        .await
    {
        if res.status().is_success() {
            if let Ok(list) = res.json::<Vec<Value>>().await {
                if !list.is_empty() {
                    return list
                        .iter()
                        .find(|v| v.get("version_type").and_then(|x| x.as_str()) == Some("release"))
                        .cloned()
                        .or_else(|| list.into_iter().next());
                }
            }
        }
    }

    if try_versions.len() > 1 {
        let mut u2 = url::Url::parse(&format!("{}/project/{}/version", MODRINTH_API, encoded)).ok()?;
        {
            let mut q = u2.query_pairs_mut();
            q.append_pair("game_versions", &serde_json::to_string(&try_versions).ok()?);
            if project_type == "shader" {
                q.append_pair("loaders", r#"["iris","optifine"]"#);
            }
        }
        if let Ok(res) = http()
            .get(u2)
            .header("User-Agent", MODRINTH_UA)
            .timeout(Duration::from_secs(15))
            .send()
            .await
        {
            if res.status().is_success() {
                if let Ok(list) = res.json::<Vec<Value>>().await {
                    if !list.is_empty() {
                        return list
                            .iter()
                            .find(|v| v.get("version_type").and_then(|x| x.as_str()) == Some("release"))
                            .cloned()
                            .or_else(|| list.into_iter().next());
                    }
                }
            }
        }
    }
    None
}

#[derive(Debug, Clone, Serialize, Deserialize)]
pub struct InstallResult {
    pub installed: Vec<String>,
    #[serde(skip_serializing_if = "Option::is_none")]
    pub skipped: Option<String>,
}

fn install_inner<'a>(
    project_id_or_slug: &'a str,
    project_type: &'a str,
    instance_dir: &'a Path,
    mc_version: &'a str,
    loader: &'a str,
    cross_minor: bool,
    blacklist: &'a BlacklistPayload,
    visited: &'a mut HashSet<String>,
) -> Pin<Box<dyn Future<Output = Result<InstallResult>> + Send + 'a>> {
    Box::pin(async move {
        let key = project_id_or_slug.to_lowercase();
        if visited.contains(&key) {
            return Ok(InstallResult { installed: Vec::new(), skipped: None });
        }
        visited.insert(key.clone());

        if project_type == "mod" && blacklist.mod_ids.iter().any(|b| b.to_lowercase() == key) {
            bail!("'{}' Moonweel güvenlik kuralları gereği yasaklıdır.", project_id_or_slug);
        }

        let ver = match get_compatible_version(project_id_or_slug, mc_version, loader, project_type, cross_minor).await {
            Some(v) => v,
            None => {
                return Ok(InstallResult {
                    installed: Vec::new(),
                    skipped: Some(format!("{} ({} uyumlu sürüm yok)", project_id_or_slug, mc_version)),
                });
            }
        };

        let files = ver.get("files").and_then(|v| v.as_array());
        let file_obj = files.and_then(|arr| {
            arr.iter()
                .find(|f| f.get("primary").and_then(|p| p.as_bool()).unwrap_or(false))
                .or_else(|| arr.first())
        });

        let (dl_url, raw_filename, expected_sha1) = match file_obj {
            Some(f) => {
                let u = f.get("url").and_then(|v| v.as_str()).unwrap_or("");
                let name = f.get("filename").and_then(|v| v.as_str()).unwrap_or("");
                let sha1 = f.get("hashes").and_then(|h| h.get("sha1")).and_then(|v| v.as_str());
                if u.is_empty() || name.is_empty() {
                    return Ok(InstallResult {
                        installed: Vec::new(),
                        skipped: Some(format!("{} (dosya bulunamadı)", project_id_or_slug)),
                    });
                }
                (u.to_string(), name.to_string(), sha1.map(|s| s.to_lowercase()))
            }
            None => {
                return Ok(InstallResult {
                    installed: Vec::new(),
                    skipped: Some(format!("{} (dosya bulunamadı)", project_id_or_slug)),
                });
            }
        };

        let target_dir = instance_dir.join(folder_for_content_type(project_type));
        fs::create_dir_all(&target_dir)?;
        let safe_name = Path::new(&raw_filename)
            .file_name()
            .and_then(|s| s.to_str())
            .ok_or_else(|| anyhow!("Geçersiz dosya adı: {}", raw_filename))?
            .to_string();
        let dest = target_dir.join(&safe_name);
        let mut installed = Vec::new();

        if !dest.exists() {
            let dl = http()
                .get(&dl_url)
                .header("User-Agent", MODRINTH_UA)
                .timeout(Duration::from_secs(90))
                .send()
                .await?;
            if !dl.status().is_success() {
                bail!("{} indirilemedi (HTTP {})", safe_name, dl.status().as_u16());
            }
            let bytes = dl.bytes().await?;
            if let Some(exp) = &expected_sha1 {
                let got = sha1_hex(&bytes);
                if &got != exp {
                    bail!("{} bütünlük doğrulaması başarısız (SHA-1 uyuşmuyor).", safe_name);
                }
            }
            write_file_atomic(&dest, &bytes, false)?;
            installed.push(safe_name);
        }

        if project_type == "mod" {
            if let Some(deps) = ver.get("dependencies").and_then(|v| v.as_array()) {
                for dep in deps {
                    if dep.get("dependency_type").and_then(|v| v.as_str()) == Some("required") {
                        if let Some(pid) = dep.get("project_id").and_then(|v| v.as_str()) {
                            if let Ok(sub) = install_inner(
                                pid,
                                "mod",
                                instance_dir,
                                mc_version,
                                loader,
                                false,
                                blacklist,
                                visited,
                            )
                            .await
                            {
                                installed.extend(sub.installed);
                            }
                        }
                    }
                }
            }
        }

        Ok(InstallResult { installed, skipped: None })
    })
}

pub async fn install_modrinth_project_typed(
    project_id_or_slug: &str,
    project_type: &str,
    instance_dir: &Path,
    mc_version: &str,
    loader: &str,
    cross_minor: bool,
    blacklist: &BlacklistPayload,
) -> Result<InstallResult> {
    let mut visited = HashSet::new();
    install_inner(
        project_id_or_slug,
        project_type,
        instance_dir,
        mc_version,
        loader,
        cross_minor,
        blacklist,
        &mut visited,
    )
    .await
}

pub async fn install_modrinth_project(params: &Value, blacklist: &BlacklistPayload) -> Result<Value> {
    let slug = params
        .get("projectIdOrSlug")
        .and_then(|v| v.as_str())
        .ok_or_else(|| anyhow!("projectIdOrSlug gerekli."))?;
    let ptype = params.get("projectType").and_then(|v| v.as_str()).unwrap_or("mod");
    let inst = params
        .get("instanceDir")
        .and_then(|v| v.as_str())
        .map(PathBuf::from)
        .ok_or_else(|| anyhow!("instanceDir gerekli."))?;
    let mc_ver = params.get("mcVersion").and_then(|v| v.as_str()).unwrap_or("");
    let loader = params.get("loader").and_then(|v| v.as_str()).unwrap_or("fabric");
    let cross_minor = params.get("crossMinor").and_then(|v| v.as_bool()).unwrap_or(false);
    let r = install_modrinth_project_typed(slug, ptype, &inst, mc_ver, loader, cross_minor, blacklist).await?;
    Ok(serde_json::to_value(r)?)
}

pub async fn check_folder_updates_typed(
    instance_dir: &Path,
    mc_version: &str,
    loader: &str,
) -> Result<Vec<UpdateAvailable>> {
    let mods_dir = instance_dir.join("mods");
    if !mods_dir.exists() {
        return Ok(Vec::new());
    }
    let entries: Vec<String> = fs::read_dir(&mods_dir)?
        .filter_map(|e| e.ok())
        .filter_map(|e| e.file_name().into_string().ok())
        .filter(|f| f.ends_with(".jar") || f.ends_with(".jar.disabled"))
        .collect();
    if entries.is_empty() {
        return Ok(Vec::new());
    }

    let mut hash_to_file: HashMap<String, String> = HashMap::new();
    for f in &entries {
        if let Ok(h) = sha1_file(&mods_dir.join(f)) {
            hash_to_file.insert(h, f.clone());
        }
    }
    if hash_to_file.is_empty() {
        return Ok(Vec::new());
    }

    let hashes: Vec<String> = hash_to_file.keys().cloned().collect();
    let loader_arr = if loader.is_empty() || loader == "vanilla" {
        vec!["vanilla"]
    } else {
        vec![loader]
    };
    let res = http()
        .post(format!("{}/version_files/update", MODRINTH_API))
        .header("User-Agent", MODRINTH_UA)
        .header("Content-Type", "application/json")
        .timeout(Duration::from_secs(20))
        .json(&json!({
            "hashes": hashes,
            "algorithm": "sha1",
            "loaders": loader_arr,
            "game_versions": [mc_version]
        }))
        .send()
        .await?;
    if !res.status().is_success() {
        return Ok(Vec::new());
    }
    let map: HashMap<String, Value> = res.json().await.unwrap_or_default();
    let mut updates = Vec::new();
    for (old_hash, ver) in map {
        let files = ver.get("files").and_then(|v| v.as_array());
        let file = files.and_then(|arr| {
            arr.iter()
                .find(|f| f.get("primary").and_then(|p| p.as_bool()).unwrap_or(false))
                .or_else(|| arr.first())
        });
        let Some(file) = file else { continue };
        let new_sha1 = file.get("hashes").and_then(|h| h.get("sha1")).and_then(|v| v.as_str()).unwrap_or("");
        if new_sha1 == old_hash {
            continue;
        }
        let Some(orig) = hash_to_file.get(&old_hash) else { continue };
        let Some(raw_fn) = file.get("filename").and_then(|v| v.as_str()) else { continue };
        let Some(dl_url) = file.get("url").and_then(|v| v.as_str()) else { continue };
        let safe_new = Path::new(raw_fn)
            .file_name()
            .and_then(|s| s.to_str())
            .unwrap_or(raw_fn)
            .to_string();
        updates.push(UpdateAvailable {
            filename: orig.clone(),
            folder: "mods".to_string(),
            current_sha1: old_hash,
            new_filename: safe_new,
            new_version: ver
                .get("version_number")
                .and_then(|v| v.as_str())
                .unwrap_or("yeni")
                .to_string(),
            download_url: dl_url.to_string(),
            expected_sha1: (!new_sha1.is_empty()).then(|| new_sha1.to_lowercase()),
        });
    }
    Ok(updates)
}

pub async fn check_folder_updates(instance_dir: &Path, mc_version: &str, loader: &str) -> Result<Vec<Value>> {
    let list = check_folder_updates_typed(instance_dir, mc_version, loader).await?;
    Ok(list.into_iter().filter_map(|u| serde_json::to_value(u).ok()).collect())
}
