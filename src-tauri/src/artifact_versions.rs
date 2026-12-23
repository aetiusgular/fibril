//! Earlier versions of the pages, notes, sheets, images and PDFs that chats
//! make. A copy is kept in the app's own data folder each time a chat finishes
//! writing one, so an older version can be looked at or brought back.

use serde::Serialize;
use sha2::{Digest, Sha256};
use std::path::{Path, PathBuf};
use std::time::{SystemTime, UNIX_EPOCH};
use tauri::{AppHandle, Manager};

const MAX_BYTES: u64 = 25 * 1024 * 1024;
const MAX_VERSIONS: usize = 40;

#[derive(Debug, Clone, PartialEq, Serialize)]
pub struct Version {
    n: u32,
    /// Epoch ms when it was kept.
    at: u64,
    path: String,
}

fn root(app: &AppHandle) -> Result<PathBuf, String> {
    Ok(app
        .path()
        .app_data_dir()
        .map_err(|e| e.to_string())?
        .join("artifact-versions"))
}

/// One folder per file, named by the file's path so nothing about it leaks
/// into the name.
fn folder(root: &Path, path: &Path) -> PathBuf {
    let digest = Sha256::digest(path.to_string_lossy().as_bytes());
    root.join(
        digest
            .iter()
            .take(16)
            .map(|b| format!("{b:02x}"))
            .collect::<String>(),
    )
}

/// `0003-1797944027211.html`, oldest first.
fn list(dir: &Path) -> Vec<Version> {
    let mut out: Vec<Version> = std::fs::read_dir(dir)
        .into_iter()
        .flatten()
        .flatten()
        .filter_map(|entry| {
            let path = entry.path();
            let (n, at) = path.file_stem()?.to_str()?.split_once('-')?;
            Some(Version {
                n: n.parse().ok()?,
                at: at.parse().ok()?,
                path: path.to_string_lossy().into_owned(),
            })
        })
        .collect();
    out.sort_by_key(|version| version.n);
    out
}

fn keep(root: &Path, path: &Path, now: u64) -> Result<Vec<Version>, String> {
    let dir = folder(root, path);
    let mut versions = list(&dir);
    let meta = std::fs::metadata(path).map_err(|e| e.to_string())?;
    if !meta.is_file() || meta.len() == 0 || meta.len() > MAX_BYTES {
        return Ok(versions);
    }
    let bytes = std::fs::read(path).map_err(|e| e.to_string())?;
    if let Some(last) = versions.last() {
        if std::fs::read(&last.path).is_ok_and(|kept| kept == bytes) {
            return Ok(versions);
        }
    }
    std::fs::create_dir_all(&dir).map_err(|e| e.to_string())?;
    let n = versions.last().map_or(1, |version| version.n + 1);
    let extension = path
        .extension()
        .and_then(|e| e.to_str())
        .filter(|e| e.bytes().all(|b| b.is_ascii_alphanumeric()))
        .unwrap_or("bin");
    let target = dir.join(format!("{n:04}-{now}.{extension}"));
    let draft = dir.join(format!("draft-{n}"));
    std::fs::write(&draft, &bytes).map_err(|e| e.to_string())?;
    std::fs::rename(&draft, &target).map_err(|e| e.to_string())?;
    versions.push(Version {
        n,
        at: now,
        path: target.to_string_lossy().into_owned(),
    });
    while versions.len() > MAX_VERSIONS {
        let _ = std::fs::remove_file(versions.remove(0).path);
    }
    Ok(versions)
}

fn restore(root: &Path, path: &Path, n: u32, now: u64) -> Result<Vec<Version>, String> {
    // What is there now becomes a version first, so nothing is lost.
    if path.exists() {
        keep(root, path, now)?;
    }
    let old = list(&folder(root, path))
        .into_iter()
        .find(|version| version.n == n)
        .ok_or("That version is no longer kept.")?;
    let bytes = std::fs::read(&old.path).map_err(|e| e.to_string())?;
    std::fs::write(path, bytes).map_err(|e| e.to_string())?;
    keep(root, path, now + 1)
}

fn now_ms() -> u64 {
    SystemTime::now()
        .duration_since(UNIX_EPOCH)
        .map_or(0, |d| d.as_millis() as u64)
}

fn file(path: &str) -> Result<PathBuf, String> {
    let path = crate::fs::expand_home(path);
    path.is_absolute()
        .then_some(path)
        .ok_or_else(|| "Not a full path.".into())
}

/// Keeps the file as it is now, unless that is already the newest version.
#[tauri::command(async)]
pub fn artifact_version_keep(app: AppHandle, path: String) -> Result<Vec<Version>, String> {
    keep(&root(&app)?, &file(&path)?, now_ms())
}

#[tauri::command(async)]
pub fn artifact_versions(app: AppHandle, path: String) -> Result<Vec<Version>, String> {
    Ok(list(&folder(&root(&app)?, &file(&path)?)))
}

#[tauri::command(async)]
pub fn artifact_version_restore(
    app: AppHandle,
    path: String,
    n: u32,
) -> Result<Vec<Version>, String> {
    restore(&root(&app)?, &file(&path)?, n, now_ms())
}

/// A page or document an agent saved in the app, as a file the viewers can
/// open. Written again each time, so it is always the latest.
#[tauri::command(async)]
pub fn artifact_saved_file(
    app: AppHandle,
    id: String,
    title: String,
    html: bool,
    body: String,
) -> Result<String, String> {
    if id.is_empty()
        || id.len() > 80
        || !id
            .bytes()
            .all(|b| b.is_ascii_alphanumeric() || b == b'-' || b == b'_')
    {
        return Err("Not an artifact.".into());
    }
    let dir = app
        .path()
        .app_data_dir()
        .map_err(|e| e.to_string())?
        .join("artifacts")
        .join(id);
    write_saved(&dir, &title, html, &body)
}

fn write_saved(dir: &Path, title: &str, html: bool, body: &str) -> Result<String, String> {
    let name: String = title
        .chars()
        .map(|c| {
            if c.is_alphanumeric() {
                c.to_ascii_lowercase()
            } else {
                '-'
            }
        })
        .collect::<String>()
        .split('-')
        .filter(|part| !part.is_empty())
        .collect::<Vec<_>>()
        .join("-")
        .chars()
        .take(60)
        .collect();
    let name = if name.is_empty() {
        "artifact".into()
    } else {
        name
    };
    std::fs::create_dir_all(dir).map_err(|e| e.to_string())?;
    let path = dir.join(format!("{name}.{}", if html { "html" } else { "md" }));
    if std::fs::read_to_string(&path).ok().as_deref() != Some(body) {
        std::fs::write(&path, body).map_err(|e| e.to_string())?;
    }
    Ok(path.to_string_lossy().into_owned())
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn keeps_each_change_once_and_brings_one_back() {
        let dir = std::env::temp_dir().join(format!("artifact-versions-{}", std::process::id()));
        let _ = std::fs::remove_dir_all(&dir);
        std::fs::create_dir_all(&dir).unwrap();
        let (root, page) = (dir.join("kept"), dir.join("report.html"));
        std::fs::write(&page, "one").unwrap();
        assert_eq!(keep(&root, &page, 10).unwrap().len(), 1);
        assert_eq!(
            keep(&root, &page, 20).unwrap().len(),
            1,
            "the same content is not a version"
        );
        std::fs::write(&page, "two").unwrap();
        let versions = keep(&root, &page, 30).unwrap();
        assert_eq!(
            versions.iter().map(|v| (v.n, v.at)).collect::<Vec<_>>(),
            [(1, 10), (2, 30)]
        );
        assert!(versions[1].path.ends_with(".html"));
        std::fs::write(&page, "three, not kept yet").unwrap();
        let after = restore(&root, &page, 1, 40).unwrap();
        assert_eq!(std::fs::read_to_string(&page).unwrap(), "one");
        assert_eq!(
            after.len(),
            4,
            "what was there is kept, then the old one is the newest"
        );
        assert!(restore(&root, &page, 99, 50).is_err());
        assert!(list(&folder(&root, &dir.join("other.html"))).is_empty());
        std::fs::remove_dir_all(dir).unwrap();
    }

    #[test]
    fn a_saved_page_gets_a_plain_file_name() {
        let dir = std::env::temp_dir().join(format!("artifact-saved-{}", std::process::id()));
        let path = write_saved(&dir, "../Gate report: v2!", true, "<p>").unwrap();
        assert!(path.ends_with("gate-report-v2.html"), "{path}");
        assert!(write_saved(&dir, "///", false, "x")
            .unwrap()
            .ends_with("artifact.md"));
        std::fs::remove_dir_all(dir).unwrap();
    }
}
