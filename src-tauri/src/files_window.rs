//! What the files window needs from the disk: a folder's entries with their
//! sizes and dates, the usual places, names found below a folder, and moving
//! things to the Trash.
//!
//! macOS asks the person before an app may look inside Desktop, Documents,
//! Downloads, cloud drives and other volumes, or inside another app's data.
//! Nothing here looks inside one of those before the person opened it. Its
//! parent lists it by name alone: no search for `.git`, no count of what is in
//! it (research note CT).

use serde::Serialize;
use std::collections::VecDeque;
use std::fs::Metadata;
use std::path::{Component, Path, PathBuf};
use std::time::{Duration, Instant, UNIX_EPOCH};
use tauri::{AppHandle, Manager};

use crate::fs::{expand_home, path_to_js};

/// A folder with more than this is cut, and says so.
const MOST_ENTRIES: usize = 20_000;
/// Counting stops here, so a folder full of large folders still opens at once.
const COUNT_TIME: Duration = Duration::from_millis(400);
const MOST_COUNTED: usize = 10_000;
const SEARCH_TIME: Duration = Duration::from_millis(1_500);
const MOST_FOUND: usize = 300;

#[derive(Clone, Debug, Serialize, PartialEq, Eq)]
#[serde(rename_all = "camelCase")]
pub struct Entry {
    name: String,
    path: String,
    is_dir: bool,
    /// A folder the system shows as one file, such as an app.
    package: bool,
    hidden: bool,
    size: Option<u64>,
    modified: Option<u64>,
    /// Its inside was left alone, so what follows is not known.
    closed: bool,
    /// Holds a git repo.
    repo: bool,
    /// How many things are in a folder, when asked for.
    items: Option<usize>,
}

#[derive(Debug, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct Folder {
    path: String,
    parent: Option<String>,
    entries: Vec<Entry>,
    cut: bool,
}

/// Why a folder could not be listed. The window has its own words for each.
#[derive(Debug, Serialize, PartialEq, Eq)]
#[serde(rename_all = "camelCase", tag = "kind", content = "path")]
pub enum FolderError {
    Denied(String),
    Missing(String),
    NotAFolder(String),
    Other(String),
}

fn error_for(path: &Path, error: &std::io::Error) -> FolderError {
    let shown = path_to_js(path);
    match error.kind() {
        std::io::ErrorKind::PermissionDenied => FolderError::Denied(shown),
        std::io::ErrorKind::NotFound => FolderError::Missing(shown),
        std::io::ErrorKind::NotADirectory => FolderError::NotAFolder(shown),
        _ => FolderError::Other(format!("{shown}: {error}")),
    }
}

/// `~` becomes the home folder, and `.` and `..` are worked out by name alone.
/// A relative path counts from the home folder.
fn typed_path(path: &str) -> PathBuf {
    let path = expand_home(path.trim());
    let path = if path.is_absolute() {
        path
    } else {
        expand_home("~").join(path)
    };
    let mut out = PathBuf::new();
    for part in path.components() {
        match part {
            Component::CurDir => {}
            Component::ParentDir => {
                if out.parent().is_some() {
                    out.pop();
                }
            }
            other => out.push(other),
        }
    }
    out
}

/// Which protected area a path lies in, if any.
fn protected_area(path: &Path, home: &Path) -> Option<PathBuf> {
    for name in [
        "Desktop",
        "Documents",
        "Downloads",
        // Other apps' data and the cloud drives are in here.
        "Library",
    ] {
        let area = home.join(name);
        if path.starts_with(&area) {
            return Some(area);
        }
    }
    let volumes = Path::new("/Volumes");
    let disk = path.strip_prefix(volumes).ok()?.components().next()?;
    Some(volumes.join(disk))
}

/// Whether looking inside `child` could make macOS ask, while listing `dir`.
/// Someone who opened a protected folder has said yes to what is in it, except
/// in Library, where each app's data is asked about on its own.
fn leave_closed(child: &Path, dir: &Path, home: &Path) -> bool {
    match protected_area(child, home) {
        None => false,
        Some(area) => area.ends_with("Library") || !dir.starts_with(&area),
    }
}

/// Folders Finder shows as one thing. Photo and music libraries ask, too.
fn is_package(name: &str) -> bool {
    const ENDINGS: [&str; 17] = [
        "app",
        "bundle",
        "photoslibrary",
        "musiclibrary",
        "tvlibrary",
        "aplibrary",
        "pkg",
        "mpkg",
        "plugin",
        "kext",
        "prefpane",
        "rtfd",
        "xcodeproj",
        "xcworkspace",
        "playground",
        "logicx",
        "band",
    ];
    name.rsplit_once('.').is_some_and(|(stem, end)| {
        !stem.is_empty() && ENDINGS.contains(&end.to_lowercase().as_str())
    })
}

#[cfg(target_os = "macos")]
fn marked_hidden(meta: &Metadata) -> bool {
    use std::os::macos::fs::MetadataExt;
    const UF_HIDDEN: u32 = 0x8000;
    meta.st_flags() & UF_HIDDEN != 0
}
#[cfg(windows)]
fn marked_hidden(meta: &Metadata) -> bool {
    use std::os::windows::fs::MetadataExt;
    const HIDDEN: u32 = 0x2;
    meta.file_attributes() & HIDDEN != 0
}
#[cfg(not(any(target_os = "macos", windows)))]
fn marked_hidden(_: &Metadata) -> bool {
    false
}

fn millis(meta: &Metadata) -> Option<u64> {
    let since = meta.modified().ok()?.duration_since(UNIX_EPOCH).ok()?;
    Some(since.as_millis() as u64)
}

/// `closed` leaves a folder's inside alone. `count` counts what is in it.
fn entry_for(path: &Path, closed: bool, count: bool) -> Option<Entry> {
    let name = path.file_name()?.to_str()?.to_string();
    let own = std::fs::symlink_metadata(path).ok()?;
    // Following a link can lead into a protected folder, so a closed one stays
    // a plain file here.
    let meta = if own.is_symlink() && !closed {
        std::fs::metadata(path).unwrap_or_else(|_| own.clone())
    } else {
        own.clone()
    };
    let is_dir = meta.is_dir();
    let package = is_dir && cfg!(target_os = "macos") && is_package(&name);
    let open = is_dir && !closed && !package;
    Some(Entry {
        hidden: name.starts_with('.') || marked_hidden(&own),
        path: path_to_js(path),
        is_dir,
        package,
        closed: is_dir && closed,
        size: (!is_dir).then_some(meta.len()),
        modified: millis(&meta),
        repo: open && std::fs::symlink_metadata(path.join(".git")).is_ok(),
        items: (open && count).then(|| items_in(path)).flatten(),
        name,
    })
}

fn items_in(path: &Path) -> Option<usize> {
    let reader = std::fs::read_dir(path).ok()?;
    let shown = reader
        .take(MOST_COUNTED)
        .flatten()
        .filter(|entry| !entry.file_name().to_string_lossy().starts_with('.'))
        .count();
    Some(shown)
}

/// Written by the system, never of interest.
fn is_litter(name: &str) -> bool {
    matches!(
        name,
        ".DS_Store" | ".localized" | "desktop.ini" | "Thumbs.db"
    )
}

fn list(dir: &Path, home: &Path, count: bool, protect: bool) -> Result<Folder, FolderError> {
    let reader = std::fs::read_dir(dir).map_err(|error| error_for(dir, &error))?;
    let started = Instant::now();
    let mut entries = Vec::new();
    let mut cut = false;
    for item in reader.flatten() {
        if item.file_name().to_str().is_none_or(is_litter) {
            continue;
        }
        if entries.len() == MOST_ENTRIES {
            cut = true;
            break;
        }
        let path = item.path();
        let closed = protect && leave_closed(&path, dir, home);
        let count = count && started.elapsed() < COUNT_TIME;
        entries.extend(entry_for(&path, closed, count));
    }
    Ok(Folder {
        path: path_to_js(dir),
        parent: dir.parent().map(path_to_js),
        entries,
        cut,
    })
}

/// A folder with what is in it. The window sorts and filters.
#[tauri::command(async)]
pub fn browse_folder(path: String, count: bool) -> Result<Folder, FolderError> {
    list(
        &typed_path(&path),
        &expand_home("~"),
        count,
        cfg!(target_os = "macos"),
    )
}

/// The same facts for paths picked elsewhere, such as recent ones. What is
/// gone is left out.
#[tauri::command(async)]
pub fn file_entries(paths: Vec<String>) -> Vec<Entry> {
    let home = expand_home("~");
    paths
        .iter()
        .take(500)
        .filter_map(|path| {
            let path = typed_path(path);
            let closed = cfg!(target_os = "macos")
                && path
                    .parent()
                    .is_some_and(|parent| leave_closed(&path, parent, &home));
            entry_for(&path, closed, false)
        })
        .collect()
}

#[derive(Debug, Serialize, PartialEq, Eq)]
#[serde(rename_all = "camelCase")]
pub struct Place {
    /// `home`, `desktop`, `documents`, `downloads`, `pictures`, `music`,
    /// `videos` or `volume`.
    id: &'static str,
    name: String,
    path: String,
}

/// The person's usual folders and the disks, without looking inside any.
#[tauri::command(async)]
pub fn file_places(app: AppHandle) -> Vec<Place> {
    let paths = app.path();
    let mut out: Vec<Place> = [
        ("home", paths.home_dir()),
        ("desktop", paths.desktop_dir()),
        ("documents", paths.document_dir()),
        ("downloads", paths.download_dir()),
        ("pictures", paths.picture_dir()),
        ("music", paths.audio_dir()),
        ("videos", paths.video_dir()),
    ]
    .into_iter()
    .filter_map(|(id, path)| {
        let path = path.ok()?;
        // A place the system names but never made is no place to go.
        path.is_dir().then(|| Place {
            id,
            name: path.file_name().map_or_else(
                || path.to_string_lossy().into_owned(),
                |name| name.to_string_lossy().into_owned(),
            ),
            path: path_to_js(&path),
        })
    })
    .collect();
    out.extend(volumes());
    out
}

/// Finder leaves out disks that ask for it, such as the one for recovery.
#[cfg(target_os = "macos")]
fn shown_in_finder(disk: &Path) -> bool {
    use std::os::unix::ffi::OsStrExt;
    let Ok(path) = std::ffi::CString::new(disk.as_os_str().as_bytes()) else {
        return false;
    };
    let mut about = std::mem::MaybeUninit::<libc::statfs>::uninit();
    // SAFETY: `path` ends with a zero, and `about` is read only when it was filled.
    unsafe {
        libc::statfs(path.as_ptr(), about.as_mut_ptr()) == 0
            && about.assume_init().f_flags & libc::MNT_DONTBROWSE as u32 == 0
    }
}

#[cfg(target_os = "macos")]
fn volumes() -> Vec<Place> {
    let mut out: Vec<Place> = Vec::new();
    for item in std::fs::read_dir("/Volumes")
        .into_iter()
        .flatten()
        .flatten()
    {
        let path = item.path();
        let name = item.file_name().to_string_lossy().into_owned();
        // The disk the Mac started from is a link to `/`.
        let start = std::fs::read_link(&path).is_ok_and(|to| to == Path::new("/"));
        if name.starts_with('.') || !shown_in_finder(&path) {
            continue;
        }
        let place = Place {
            id: "volume",
            name,
            path: if start { "/".into() } else { path_to_js(&path) },
        };
        if start {
            out.insert(0, place);
        } else {
            out.push(place);
        }
    }
    if out.first().is_none_or(|first| first.path != "/") {
        out.insert(
            0,
            Place {
                id: "volume",
                name: "Macintosh HD".into(),
                path: "/".into(),
            },
        );
    }
    out
}

#[cfg(windows)]
fn volumes() -> Vec<Place> {
    ('C'..='Z')
        .filter(|letter| Path::new(&format!("{letter}:\\")).is_dir())
        .map(|letter| Place {
            id: "volume",
            name: format!("Disk ({letter}:)"),
            path: format!("{letter}:/"),
        })
        .collect()
}

#[cfg(not(any(target_os = "macos", windows)))]
fn volumes() -> Vec<Place> {
    let mut out = vec![Place {
        id: "volume",
        name: "Computer".into(),
        path: "/".into(),
    }];
    let user = std::env::var("USER").unwrap_or_default();
    for root in [format!("/media/{user}"), format!("/run/media/{user}")] {
        for item in std::fs::read_dir(root).into_iter().flatten().flatten() {
            out.push(Place {
                id: "volume",
                name: item.file_name().to_string_lossy().into_owned(),
                path: path_to_js(&item.path()),
            });
        }
    }
    out
}

/// Folders that hold thousands of files nobody looks for by name.
fn is_heap(name: &str) -> bool {
    matches!(
        name,
        "node_modules" | ".git" | "target" | "__pycache__" | ".venv" | "DerivedData"
    )
}

fn find(root: &Path, home: &Path, query: &str, hidden: bool, protect: bool) -> (Vec<Entry>, bool) {
    let query = query.to_lowercase();
    let started = Instant::now();
    let mut out = Vec::new();
    // Nearest folders first, so what comes back before the time is up is near.
    let mut folders = VecDeque::from([root.to_path_buf()]);
    while let Some(dir) = folders.pop_front() {
        for item in std::fs::read_dir(&dir).into_iter().flatten().flatten() {
            if out.len() == MOST_FOUND || started.elapsed() > SEARCH_TIME {
                return (out, true);
            }
            let name = item.file_name().to_string_lossy().into_owned();
            if is_litter(&name) || (!hidden && name.starts_with('.')) {
                continue;
            }
            let path = item.path();
            let closed = protect && leave_closed(&path, root, home);
            let folder = item.file_type().is_ok_and(|kind| kind.is_dir());
            if name.to_lowercase().contains(&query) {
                out.extend(entry_for(&path, closed, false));
            }
            let package = cfg!(target_os = "macos") && is_package(&name);
            if folder && !closed && !package && !is_heap(&name) {
                folders.push_back(path);
            }
        }
    }
    (out, false)
}

#[derive(Debug, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct Found {
    entries: Vec<Entry>,
    /// Stopped early: too many, or it took too long.
    cut: bool,
}

/// Files and folders below `path` whose name holds `query`.
#[tauri::command(async)]
pub fn find_names(path: String, query: String, hidden: bool) -> Found {
    if query.trim().is_empty() {
        return Found {
            entries: Vec::new(),
            cut: false,
        };
    }
    let (entries, cut) = find(
        &typed_path(&path),
        &expand_home("~"),
        query.trim(),
        hidden,
        cfg!(target_os = "macos"),
    );
    Found { entries, cut }
}

/// The start of a text file, to look at before it is chosen. `None` when it is
/// not text.
#[tauri::command(async)]
pub fn file_head(path: String) -> Result<Option<String>, String> {
    use std::io::Read;
    const MOST: u64 = 16 * 1024;
    let path = expand_home(&path);
    let file = std::fs::File::open(&path).map_err(|error| error.to_string())?;
    if !file.metadata().is_ok_and(|meta| meta.is_file()) {
        return Ok(None);
    }
    let mut bytes = Vec::new();
    file.take(MOST)
        .read_to_end(&mut bytes)
        .map_err(|error| error.to_string())?;
    Ok(text_of(&bytes))
}

/// The cut may fall inside a letter, which is then left off.
fn text_of(bytes: &[u8]) -> Option<String> {
    if bytes.contains(&0) {
        return None;
    }
    match std::str::from_utf8(bytes) {
        Ok(text) => Some(text.into()),
        Err(error) if error.error_len().is_none() => {
            Some(String::from_utf8_lossy(&bytes[..error.valid_up_to()]).into_owned())
        }
        Err(_) => None,
    }
}

/// Moves files and folders to the Trash or Recycle Bin, where they can be
/// taken back from. Stops at the first that cannot go, and says which.
#[tauri::command(async)]
pub fn trash_paths(paths: Vec<String>) -> Result<(), String> {
    for path in paths {
        let path = expand_home(&path);
        if std::fs::symlink_metadata(&path).is_err() {
            return Err(format!("{} is no longer there.", path.display()));
        }
        trash(&path).map_err(|error| format!("{}: {error}", path.display()))?;
    }
    Ok(())
}

#[cfg(target_os = "macos")]
fn trash(path: &Path) -> Result<(), String> {
    use objc2_foundation::{NSFileManager, NSString, NSURL};
    let text = NSString::from_str(&path.to_string_lossy());
    let url = NSURL::fileURLWithPath(&text);
    NSFileManager::defaultManager()
        .trashItemAtURL_resultingItemURL_error(&url, None)
        .map_err(|error| error.localizedDescription().to_string())
}

#[cfg(target_os = "linux")]
fn trash(path: &Path) -> Result<(), String> {
    use gio::prelude::FileExt;
    gio::File::for_path(path)
        .trash(gio::Cancellable::NONE)
        .map_err(|error| error.message().to_string())
}

#[cfg(windows)]
fn trash(path: &Path) -> Result<(), String> {
    use std::os::windows::ffi::OsStrExt;
    use windows_sys::Win32::UI::Shell::{
        SHFileOperationW, FOF_ALLOWUNDO, FOF_NOCONFIRMATION, FOF_NOERRORUI, FOF_SILENT, FO_DELETE,
        SHFILEOPSTRUCTW,
    };
    // A list of paths, each ended by a zero and the list by one more. The Shell
    // only takes backslashes.
    let from: Vec<u16> = std::ffi::OsString::from(path.to_string_lossy().replace('/', "\\"))
        .encode_wide()
        .chain([0, 0])
        .collect();
    // SAFETY: every field may be zero, and `from` lives past the call.
    let code = unsafe {
        let mut operation: SHFILEOPSTRUCTW = std::mem::zeroed();
        operation.wFunc = FO_DELETE;
        operation.pFrom = from.as_ptr();
        operation.fFlags = (FOF_ALLOWUNDO | FOF_NOCONFIRMATION | FOF_NOERRORUI | FOF_SILENT) as u16;
        SHFileOperationW(&mut operation)
    };
    if code == 0 {
        Ok(())
    } else {
        Err(format!(
            "Windows could not move it to the Recycle Bin ({code:#x})."
        ))
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    struct Tmp(PathBuf);
    impl Drop for Tmp {
        fn drop(&mut self) {
            let _ = std::fs::remove_dir_all(&self.0);
        }
    }
    fn tmp(label: &str) -> Tmp {
        let dir = std::env::temp_dir().join(format!(
            "fibril-files-{label}-{}",
            uuid::Uuid::new_v4().simple()
        ));
        std::fs::create_dir_all(&dir).unwrap();
        Tmp(dir)
    }
    fn named<'a>(folder: &'a Folder, name: &str) -> &'a Entry {
        folder
            .entries
            .iter()
            .find(|entry| entry.name == name)
            .unwrap_or_else(|| panic!("no {name}"))
    }

    #[test]
    fn lists_sizes_repos_counts_and_hidden_names() {
        let dir = tmp("list");
        std::fs::create_dir_all(dir.0.join("repo/.git")).unwrap();
        std::fs::write(dir.0.join("repo/a.txt"), "a").unwrap();
        std::fs::write(dir.0.join("repo/b.txt"), "b").unwrap();
        std::fs::write(dir.0.join("notes.md"), "hello").unwrap();
        std::fs::write(dir.0.join(".env"), "x").unwrap();
        std::fs::write(dir.0.join(".DS_Store"), "x").unwrap();

        let folder = list(&dir.0, Path::new("/nobody"), true, true).unwrap();
        assert_eq!(folder.entries.len(), 3, "the system's own file stays out");
        assert!(!folder.cut);
        assert_eq!(folder.parent, dir.0.parent().map(path_to_js));

        let repo = named(&folder, "repo");
        assert!(repo.is_dir && repo.repo && !repo.hidden);
        assert_eq!((repo.size, repo.items), (None, Some(2)));
        let notes = named(&folder, "notes.md");
        assert_eq!((notes.is_dir, notes.size), (false, Some(5)));
        assert!(notes.modified.is_some());
        assert!(named(&folder, ".env").hidden);
        let plain = list(&dir.0, Path::new("/nobody"), false, true).unwrap();
        assert_eq!(named(&plain, "repo").items, None);
    }

    #[test]
    fn a_protected_folder_is_not_looked_into_before_it_is_opened() {
        let home = tmp("home");
        for name in ["Documents", "Projects"] {
            std::fs::create_dir_all(home.0.join(name).join("inner/.git")).unwrap();
            std::fs::create_dir_all(home.0.join(name).join(".git")).unwrap();
        }
        let folder = list(&home.0, &home.0, true, true).unwrap();
        let documents = named(&folder, "Documents");
        assert!(documents.is_dir);
        assert_eq!((documents.repo, documents.items), (false, None));
        assert!(documents.closed);
        let projects = named(&folder, "Projects");
        assert_eq!((projects.repo, projects.items), (true, Some(1)));

        // Opened by the person, so what is in it is shown in full.
        let opened = list(&home.0.join("Documents"), &home.0, true, true).unwrap();
        assert!(named(&opened, "inner").repo);
        // Other apps' data stays closed even then.
        std::fs::create_dir_all(home.0.join("Library/Containers/.git")).unwrap();
        let library = list(&home.0.join("Library"), &home.0, true, true).unwrap();
        assert!(!named(&library, "Containers").repo);
    }

    #[test]
    fn protected_areas_follow_apples_list() {
        let home = Path::new("/Users/me");
        let area = |path: &str| protected_area(Path::new(path), home);
        assert_eq!(area("/Users/me/Documents/a"), Some(home.join("Documents")));
        assert_eq!(area("/Users/me/Documents-old"), None);
        assert_eq!(area("/Volumes/Disk/a"), Some("/Volumes/Disk".into()));
        assert_eq!(area("/Volumes"), None);
        assert_eq!(area("/Users/me/Projects"), None);
        let closed = |child: &str, dir: &str| leave_closed(Path::new(child), Path::new(dir), home);
        assert!(closed("/Volumes/Disk", "/Volumes"));
        assert!(!closed("/Volumes/Disk/a", "/Volumes/Disk"));
    }

    #[test]
    fn says_why_a_folder_does_not_open() {
        let dir = tmp("why");
        std::fs::write(dir.0.join("file"), "x").unwrap();
        let home = Path::new("/nobody");
        let gone = dir.0.join("gone");
        assert_eq!(
            list(&gone, home, false, true).unwrap_err(),
            FolderError::Missing(path_to_js(&gone))
        );
        let file = dir.0.join("file");
        assert_eq!(
            list(&file, home, false, true).unwrap_err(),
            FolderError::NotAFolder(path_to_js(&file))
        );
    }

    #[test]
    fn a_typed_path_may_use_the_home_folder_and_dots() {
        let home = expand_home("~");
        assert_eq!(typed_path("~"), home);
        assert_eq!(typed_path(" ~/a/../b/./c "), home.join("b/c"));
        assert_eq!(typed_path("a"), home.join("a"));
        #[cfg(unix)]
        assert_eq!(typed_path("/../../etc/"), PathBuf::from("/etc"));
    }

    #[test]
    fn finds_names_below_a_folder_but_not_in_heaps() {
        let dir = tmp("find");
        for path in [
            "a/b/Report.md",
            "node_modules/x/report.js",
            ".hidden/report.txt",
            "report",
        ] {
            let path = dir.0.join(path);
            std::fs::create_dir_all(path.parent().unwrap()).unwrap();
            std::fs::write(path, "x").unwrap();
        }
        let names = |hidden| {
            let (found, cut) = find(&dir.0, Path::new("/nobody"), "REPORT", hidden, true);
            assert!(!cut);
            let mut names: Vec<_> = found.into_iter().map(|entry| entry.name).collect();
            names.sort();
            names
        };
        assert_eq!(names(false), ["Report.md", "report"]);
        assert_eq!(names(true), ["Report.md", "report", "report.txt"]);
    }

    #[test]
    fn packages_are_told_by_their_ending() {
        assert!(is_package("Fibril.app") && is_package("Photos Library.photoslibrary"));
        assert!(!is_package("app") && !is_package(".app") && !is_package("site.old"));
    }

    #[test]
    fn only_text_is_shown_and_a_cut_letter_is_left_off() {
        assert_eq!(text_of(b"plain"), Some("plain".into()));
        let word = "caf\u{e9}".as_bytes();
        assert_eq!(text_of(&word[..word.len() - 1]), Some("caf".into()));
        assert_eq!(text_of(b"a\0b"), None);
        assert_eq!(text_of(&[0xff, 0xfe, b'a', b'b']), None);
    }

    #[test]
    fn what_is_gone_cannot_go_to_the_trash() {
        let dir = tmp("trash");
        let gone = dir.0.join("gone").to_string_lossy().into_owned();
        assert!(trash_paths(vec![gone])
            .unwrap_err()
            .contains("no longer there"));
    }
}
