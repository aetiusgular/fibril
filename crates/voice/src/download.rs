//! Fetching a model. The file is used only after its size and SHA-256 match.

use std::io::{Read, Write};
use std::path::{Path, PathBuf};
use std::sync::atomic::{AtomicBool, Ordering};
use std::time::{Duration, Instant};

use serde::Serialize;
use sha2::{Digest, Sha256};

use crate::catalog::VoiceModel;

const CONNECT_TIMEOUT: Duration = Duration::from_secs(15);
const READ_TIMEOUT: Duration = Duration::from_secs(60);
const PROGRESS_INTERVAL: Duration = Duration::from_millis(200);

#[derive(Debug, Clone, Copy, PartialEq, Eq, Serialize)]
pub struct Progress {
    pub received: u64,
    pub total: u64,
}

pub fn download(
    model: &VoiceModel,
    dir: &Path,
    cancel: &AtomicBool,
    progress: impl Fn(Progress),
) -> Result<(), String> {
    std::fs::create_dir_all(dir).map_err(|e| e.to_string())?;
    let agent = ureq::AgentBuilder::new()
        .timeout_connect(CONNECT_TIMEOUT)
        .timeout_read(READ_TIMEOUT)
        .build();
    let response = agent
        .get(model.url)
        .call()
        .map_err(|e| format!("Download failed: {e}"))?;
    let part = PartFile::new(dir.join(format!("{}.part", model.file)));
    let mut file = std::fs::File::create(&part.path).map_err(|e| e.to_string())?;
    let mut reader = response.into_reader().take(model.bytes + 1);
    let (received, hash) = copy_hashed(&mut reader, &mut file, model.bytes, cancel, &progress)?;
    file.sync_all().map_err(|e| e.to_string())?;
    drop(file);
    verify(model, received, &hash)?;
    std::fs::rename(&part.path, model.path(dir)).map_err(|e| e.to_string())?;
    part.keep();
    Ok(())
}

fn copy_hashed(
    reader: &mut impl Read,
    writer: &mut impl Write,
    total: u64,
    cancel: &AtomicBool,
    progress: &impl Fn(Progress),
) -> Result<(u64, String), String> {
    let mut hasher = Sha256::new();
    let mut buffer = vec![0u8; 256 * 1024];
    let mut received = 0u64;
    let mut reported: Option<Instant> = None;
    loop {
        if cancel.load(Ordering::SeqCst) {
            return Err("Download canceled.".into());
        }
        let read = reader.read(&mut buffer).map_err(|e| e.to_string())?;
        if read == 0 {
            break;
        }
        hasher.update(&buffer[..read]);
        writer
            .write_all(&buffer[..read])
            .map_err(|e| e.to_string())?;
        received += read as u64;
        if received > total {
            return Err("Download is larger than the expected model.".into());
        }
        if reported.is_none_or(|at| at.elapsed() >= PROGRESS_INTERVAL) {
            reported = Some(Instant::now());
            progress(Progress { received, total });
        }
    }
    progress(Progress { received, total });
    let hash = hasher
        .finalize()
        .iter()
        .map(|b| format!("{b:02x}"))
        .collect();
    Ok((received, hash))
}

fn verify(model: &VoiceModel, size: u64, sha256: &str) -> Result<(), String> {
    if size != model.bytes {
        return Err(format!(
            "Download stopped early ({size} of {} bytes).",
            model.bytes
        ));
    }
    if sha256 != model.sha256 {
        return Err("Downloaded model does not match its published SHA-256.".into());
    }
    Ok(())
}

/// The download's temp file. Removed on drop unless it was renamed into place.
struct PartFile {
    path: PathBuf,
    keep: bool,
}

impl PartFile {
    fn new(path: PathBuf) -> Self {
        Self { path, keep: false }
    }

    fn keep(mut self) {
        self.keep = true;
    }
}

impl Drop for PartFile {
    fn drop(&mut self) {
        if !self.keep {
            let _ = std::fs::remove_file(&self.path);
        }
    }
}

#[cfg(test)]
pub(crate) mod tests {
    use super::*;
    use crate::catalog::MODELS;
    use std::cell::RefCell;

    pub(crate) fn scratch(name: &str) -> PathBuf {
        use std::sync::atomic::AtomicU32;
        static NEXT: AtomicU32 = AtomicU32::new(0);
        let dir = std::env::temp_dir().join(format!(
            "fibril-voice-tests-{}-{name}-{}",
            std::process::id(),
            NEXT.fetch_add(1, Ordering::SeqCst)
        ));
        std::fs::create_dir_all(&dir).unwrap();
        dir
    }

    #[test]
    fn hashes_while_copying_and_reports_progress() {
        let calls = RefCell::new(Vec::new());
        let mut out = Vec::new();
        let (size, hash) = copy_hashed(
            &mut &b"abc"[..],
            &mut out,
            3,
            &AtomicBool::new(false),
            &|p: Progress| calls.borrow_mut().push(p.received),
        )
        .unwrap();
        assert_eq!((size, out.as_slice()), (3, &b"abc"[..]));
        // SHA-256("abc"), FIPS 180-2 test vector.
        assert_eq!(
            hash,
            "ba7816bf8f01cfea414140de5dae2223b00361a396177a9cb410ff61f20015ad"
        );
        assert_eq!(calls.borrow().last(), Some(&3));
    }

    #[test]
    fn stops_when_canceled_or_too_large() {
        let mut out = Vec::new();
        let canceled = copy_hashed(
            &mut &b"abc"[..],
            &mut out,
            3,
            &AtomicBool::new(true),
            &|_| {},
        );
        assert_eq!(canceled.unwrap_err(), "Download canceled.");
        assert!(out.is_empty());
        let large = copy_hashed(
            &mut &b"abc"[..],
            &mut out,
            2,
            &AtomicBool::new(false),
            &|_| {},
        );
        assert!(large.unwrap_err().contains("larger"));
    }

    #[test]
    fn verifies_size_and_pinned_hash() {
        let model = &MODELS[0];
        assert!(verify(model, model.bytes, model.sha256).is_ok());
        assert!(verify(model, model.bytes - 1, model.sha256).is_err());
        assert!(verify(model, model.bytes, &"0".repeat(64)).is_err());
    }

    #[test]
    fn part_file_is_removed_unless_kept() {
        let dir = scratch("part");
        let dropped = dir.join("a.part");
        std::fs::write(&dropped, b"x").unwrap();
        drop(PartFile::new(dropped.clone()));
        assert!(!dropped.exists());
        let kept = dir.join("b.part");
        std::fs::write(&kept, b"x").unwrap();
        PartFile::new(kept.clone()).keep();
        assert!(kept.exists());
        std::fs::remove_dir_all(dir).unwrap();
    }
}
