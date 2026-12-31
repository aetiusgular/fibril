//! Keys and passwords the person gives an agent without putting them into the
//! chat. Each stands in a file of its own that only this user can read, and is
//! gone after a day. The agent gets the path and reads it inside a command.

use std::io::Write;
use std::path::{Path, PathBuf};
use std::time::{Duration, SystemTime};

use tauri::{AppHandle, Manager};

const KEPT: Duration = Duration::from_secs(24 * 60 * 60);
const MOST_BYTES: usize = 64 * 1024;

fn folder(app: &AppHandle) -> Result<PathBuf, String> {
    let dir = app.path().app_data_dir().map_err(|e| e.to_string())?;
    Ok(dir.join("private-keys"))
}

fn is_ours(name: &str) -> bool {
    name.len() == 32 && name.bytes().all(|b| b.is_ascii_hexdigit())
}

/// Deletes the files older than a day. Whatever else lies there is left alone.
fn drop_old(dir: &Path, now: SystemTime) {
    for entry in std::fs::read_dir(dir).into_iter().flatten().flatten() {
        let ours = entry.file_name().to_str().is_some_and(is_ours);
        let old = entry
            .metadata()
            .and_then(|meta| meta.modified())
            // A time in the future is no reason to keep it for longer.
            .is_ok_and(|at| now.duration_since(at).map_or(true, |age| age >= KEPT));
        if ours && old {
            let _ = std::fs::remove_file(entry.path());
        }
    }
}

fn save(dir: &Path, value: &str) -> Result<PathBuf, String> {
    let value = value.trim();
    if value.is_empty() {
        return Err("There is nothing to save.".into());
    }
    if value.len() > MOST_BYTES || value.contains('\0') {
        return Err("This is too long for a key.".into());
    }
    std::fs::create_dir_all(dir).map_err(|e| e.to_string())?;
    let path = dir.join(uuid::Uuid::new_v4().simple().to_string());
    let mut options = std::fs::OpenOptions::new();
    options.write(true).create_new(true);
    #[cfg(unix)]
    {
        use std::os::unix::fs::{OpenOptionsExt, PermissionsExt};
        std::fs::set_permissions(dir, std::fs::Permissions::from_mode(0o700))
            .map_err(|e| e.to_string())?;
        options.mode(0o600);
    }
    let written = options
        .open(&path)
        .and_then(|mut file| file.write_all(value.as_bytes()));
    if let Err(error) = written {
        let _ = std::fs::remove_file(&path);
        return Err(format!("The key could not be saved: {error}"));
    }
    Ok(path)
}

/// Saves a key and gives the path of its file.
#[tauri::command(async)]
pub fn private_key_save(app: AppHandle, value: String) -> Result<String, String> {
    let dir = folder(&app)?;
    drop_old(&dir, SystemTime::now());
    Ok(save(&dir, &value)?.to_string_lossy().into_owned())
}

/// Called at start and every hour while the app runs.
#[tauri::command(async)]
pub fn private_keys_drop_old(app: AppHandle) -> Result<(), String> {
    drop_old(&folder(&app)?, SystemTime::now());
    Ok(())
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn a_key_stands_in_a_file_of_its_own_for_a_day() {
        let dir = std::env::temp_dir().join(format!("fibril-keys-{}", uuid::Uuid::new_v4()));
        let one = save(&dir, " sk-one\n").unwrap();
        let two = save(&dir, "sk-two").unwrap();
        assert_ne!(one, two);
        assert_eq!(std::fs::read_to_string(&one).unwrap(), "sk-one");
        #[cfg(unix)]
        {
            use std::os::unix::fs::PermissionsExt;
            let mode = |path: &Path| std::fs::metadata(path).unwrap().permissions().mode() & 0o777;
            assert_eq!((mode(&one), mode(&dir)), (0o600, 0o700));
        }
        for wrong in ["", " \n", "a\0b", &"x".repeat(MOST_BYTES + 1)] {
            assert!(save(&dir, wrong).is_err());
        }
        std::fs::write(dir.join("notes.txt"), "mine").unwrap();
        drop_old(&dir, SystemTime::now());
        assert!(one.exists());
        drop_old(&dir, SystemTime::now() + KEPT + Duration::from_secs(5));
        assert!(!one.exists() && !two.exists());
        assert!(dir.join("notes.txt").exists());
        std::fs::remove_dir_all(&dir).unwrap();
    }
}
