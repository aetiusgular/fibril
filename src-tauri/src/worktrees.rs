use std::path::{Path, PathBuf};
use std::process::Command;

use serde::{Deserialize, Serialize};
use tauri::State;

use crate::fs::{expand_home, git_checked, git_diff_files_for, path_to_js, resolve_repo_path};
use crate::session_store::SessionStore;

#[derive(Clone, Debug, Default, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct Worktree {
    pub path: String,
    pub branch: Option<String>,
    pub head: String,
    pub is_main: bool,
    pub locked: bool,
    pub prunable: bool,
    pub missing: bool,
    pub dirty: Option<bool>,
    pub unpushed: Option<u64>,
    pub session_ids: Vec<String>,
    /// Gitignored files copied in from `.worktreeinclude` when it was made (#30).
    #[serde(skip_serializing_if = "Vec::is_empty")]
    pub included: Vec<String>,
    /// Why some listed files were not copied, when any were not.
    #[serde(skip_serializing_if = "Option::is_none")]
    pub include_note: Option<String>,
}

#[derive(Serialize)]
#[serde(rename_all = "camelCase")]
pub struct Worktrees {
    pub worktrees: Vec<Worktree>,
    pub default_root: String,
}

fn git_command(root: &Path, args: &[&str]) -> Command {
    let mut command = Command::new("git");
    crate::hide_window_console(&mut command);
    // `core.fsmonitor` names a command in `.git/config`, which an agent can
    // write; listing files must not start it (security review, finding F7).
    command
        .arg("-c")
        .arg("core.fsmonitor=false")
        .arg("-C")
        .arg(root)
        .args(args)
        .env("GIT_TERMINAL_PROMPT", "0")
        // `status` runs git-lfs on LFS files; see `fs::git_cmd`.
        .env("PATH", crate::harness::cached_gui_search_path())
        .env("GIT_OPTIONAL_LOCKS", "0");
    // `list` reads git's "not a git repository" (security fix R6).
    crate::git_guard::english(&mut command);
    command
}

fn git(root: &Path, args: &[&str]) -> Result<String, String> {
    let output = git_command(root, args)
        .output()
        .map_err(|e| e.to_string())?;
    if !output.status.success() {
        return Err(String::from_utf8_lossy(&output.stderr).trim().to_string());
    }
    String::from_utf8(output.stdout).map_err(|_| "Git returned a non-UTF-8 path".into())
}

/// A git read Fibril makes on its own in a worktree, held by
/// `git_guard::guard`: no filter, diff driver, hook or transport the
/// repository names runs, and `status` leaves dirty submodules alone (security
/// fix V3).
fn guarded_command(root: &Path, args: &[&str]) -> Result<Command, String> {
    let (globals, args_guarded) = crate::git_guard::guard(root, args)?;
    let mut command = Command::new("git");
    crate::hide_window_console(&mut command);
    command
        .args(&globals)
        .arg("-C")
        .arg(root)
        .args(&args_guarded)
        .envs(crate::git_guard::guard_envs(args).iter().copied())
        .env("GIT_TERMINAL_PROMPT", "0")
        // `status` runs git-lfs on LFS files; see `fs::git_cmd`.
        .env("PATH", crate::harness::cached_gui_search_path())
        .env("GIT_OPTIONAL_LOCKS", "0");
    crate::git_guard::english(&mut command);
    Ok(command)
}

/// Deletes a local branch Fibril made, with no hook the repository names:
/// `branch -D` runs `reference-transaction`, and the orchestration cleanup
/// runs with no click (security fix X2).
fn delete_branch(root: &Path, branch: &str) -> Result<String, String> {
    git(
        root,
        &["-c", crate::git_guard::NO_HOOKS_ARG, "branch", "-D", branch],
    )
}

fn git_read(root: &Path, args: &[&str]) -> Result<String, String> {
    let output = guarded_command(root, args)?
        .output()
        .map_err(|e| e.to_string())?;
    if !output.status.success() {
        return Err(String::from_utf8_lossy(&output.stderr).trim().to_string());
    }
    String::from_utf8(output.stdout).map_err(|_| "Git returned a non-UTF-8 path".into())
}

fn parse_worktrees(text: &str) -> Vec<Worktree> {
    let mut result = Vec::new();
    let mut current = Worktree::default();
    for field in text.split('\0') {
        if field.is_empty() {
            if !current.path.is_empty() {
                current.is_main = result.is_empty();
                result.push(std::mem::take(&mut current));
            }
        } else if let Some(path) = field.strip_prefix("worktree ") {
            current.path = path_to_js(Path::new(path));
        } else if let Some(head) = field.strip_prefix("HEAD ") {
            current.head = head.into();
        } else if let Some(branch) = field.strip_prefix("branch refs/heads/") {
            current.branch = Some(branch.into());
        } else if field == "locked" || field.starts_with("locked ") {
            current.locked = true;
        } else if field == "prunable" || field.starts_with("prunable ") {
            current.prunable = true;
        }
    }
    result
}

/// Shown for a folder outside any repository, in place of git's own
/// "fatal: not a git repository" line (Mac finding 4.x).
const NOT_A_REPOSITORY: &str = "This folder is not a git repository. Worktrees need one.";

fn list(root: &Path) -> Result<Vec<Worktree>, String> {
    let text = git(root, &["worktree", "list", "--porcelain", "-z"]).map_err(|error| {
        if error.contains("not a git repository") {
            NOT_A_REPOSITORY.to_string()
        } else {
            error
        }
    })?;
    Ok(parse_worktrees(&text))
}

fn same_path(a: &Path, b: &Path) -> bool {
    let a = a.canonicalize().unwrap_or_else(|_| a.to_path_buf());
    let b = b.canonicalize().unwrap_or_else(|_| b.to_path_buf());
    if cfg!(windows) {
        a.to_string_lossy()
            .eq_ignore_ascii_case(&b.to_string_lossy())
    } else {
        a == b
    }
}

pub(crate) fn contains_working_dir(root: &Path, cwd: &Path) -> bool {
    let root = root.canonicalize().unwrap_or_else(|_| root.to_path_buf());
    let cwd = cwd.canonicalize().unwrap_or_else(|_| cwd.to_path_buf());
    if cfg!(windows) {
        let root = path_to_js(&root).to_lowercase();
        let cwd = path_to_js(&cwd).to_lowercase();
        cwd == root || cwd.starts_with(&format!("{}/", root.trim_end_matches('/')))
    } else {
        cwd.starts_with(root)
    }
}

fn session_ids(conn: &rusqlite::Connection, path: &Path) -> Result<Vec<String>, String> {
    let mut query = conn
        .prepare("SELECT id, COALESCE(NULLIF(worktree_cwd, ''), cwd) FROM sessions WHERE worktree_removed = 0")
        .map_err(|e| e.to_string())?;
    let rows = query
        .query_map([], |row| {
            Ok((row.get::<_, String>(0)?, row.get::<_, String>(1)?))
        })
        .map_err(|e| e.to_string())?;
    let mut ids = Vec::new();
    for row in rows {
        let (id, cwd) = row.map_err(|e| e.to_string())?;
        let cwd = expand_home(&cwd);
        if contains_working_dir(path, &cwd) {
            ids.push(id);
        }
    }
    Ok(ids)
}

fn default_root(main: &Path) -> PathBuf {
    let name = main.file_name().unwrap_or_default().to_string_lossy();
    main.with_file_name(format!("{name}-worktrees"))
}

#[tauri::command(async)]
pub fn git_worktrees(cwd: String, store: State<'_, SessionStore>) -> Result<Worktrees, String> {
    let mut worktrees = list(&expand_home(&cwd))?;
    let main = worktrees.first().ok_or("No working copies found")?;
    let default_root = path_to_js(&default_root(Path::new(&main.path)));
    {
        let conn = store.lock_conn()?;
        for tree in &mut worktrees {
            tree.session_ids = session_ids(&conn, Path::new(&tree.path))?;
        }
    }
    for tree in &mut worktrees {
        let path = Path::new(&tree.path);
        tree.missing = !path.is_dir();
        if !tree.missing {
            (tree.dirty, tree.unpushed) = worktree_state(path);
        }
    }
    Ok(Worktrees {
        worktrees,
        default_root,
    })
}

/// Whether a worktree has changes, and how many commits no remote holds.
fn worktree_state(path: &Path) -> (Option<bool>, Option<u64>) {
    let dirty = git_read(path, &["status", "--porcelain", "--untracked-files=normal"])
        .ok()
        .map(|status| !status.is_empty());
    let unpushed = git_read(path, &["rev-list", "--count", "HEAD", "--not", "--remotes"])
        .ok()
        .and_then(|count| count.trim().parse().ok());
    (dirty, unpushed)
}

/// A worktree nobody used for a while. `keep` says why it stays all the same.
#[derive(Debug, PartialEq, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct UnusedWorktree {
    pub path: String,
    pub branch: Option<String>,
    /// Epoch ms of its last chat, commit or checkout.
    pub used_at: i64,
    /// In the folder where Fibril puts new ones, so probably made by it.
    pub ours: bool,
    pub keep: Option<String>,
}

/// Folders a tool makes again. Whatever else git ignores may be the only copy,
/// also in a `dist`, `build` or `out`: people keep things of their own there.
const MADE_AGAIN: &[&str] = &[
    "node_modules",
    "target",
    "coverage",
    "__pycache__",
    ".venv",
    "venv",
    ".next",
    ".nuxt",
    ".turbo",
    ".cache",
    ".vite",
    ".parcel-cache",
    ".pytest_cache",
    ".mypy_cache",
    ".ruff_cache",
    ".gradle",
];

fn modified_ms(path: &Path) -> Option<i64> {
    let time = std::fs::metadata(path).ok()?.modified().ok()?;
    let since = time.duration_since(std::time::UNIX_EPOCH).ok()?;
    i64::try_from(since.as_millis()).ok()
}

/// When git last changed this worktree: its making, a commit, a checkout.
fn git_used_at(path: &Path) -> Option<i64> {
    let dir = git_read(path, &["rev-parse", "--absolute-git-dir"]).ok()?;
    let dir = Path::new(dir.trim_end_matches(['\r', '\n']));
    ["HEAD", "index", "logs/HEAD"]
        .iter()
        .filter_map(|name| modified_ms(&dir.join(name)))
        .max()
}

/// A file that git ignores and that would be lost with this worktree, or
/// nothing. `status` is what git says with `--ignored=traditional -z`.
fn ignored_only_here(main: &Path, path: &Path, status: &str) -> Option<String> {
    for entry in status.split('\0').filter(|entry| !entry.is_empty()) {
        let Some(name) = entry.strip_prefix("!! ") else {
            continue;
        };
        let name = name.trim_end_matches('/');
        let last = name.rsplit('/').next().unwrap_or(name);
        let here = path.join(name);
        if last == ".DS_Store"
            || (here.is_dir()
                && (MADE_AGAIN.contains(&last) || here.join("CACHEDIR.TAG").is_file()))
            || last.ends_with(".pyc")
        {
            continue;
        }
        // A copy of the main folder's file, such as one from `.worktreeinclude`.
        let copy = here.is_file()
            && matches!(
                (std::fs::read(&here), std::fs::read(main.join(name))),
                (Ok(ours), Ok(theirs)) if ours == theirs
            );
        if !copy {
            return Some(format!("{name} is only here, and git ignores it"));
        }
    }
    None
}

/// What would be lost with this worktree, or nothing. Its branch and commits
/// stay in the repository; files git does not know would be gone.
fn only_here(main: &Path, path: &Path) -> Option<String> {
    let Ok(status) = git_read(
        path,
        &[
            "status",
            "--porcelain=v1",
            "-z",
            "--untracked-files=normal",
            "--ignored=traditional",
        ],
    ) else {
        return Some("Its state could not be read".into());
    };
    if status
        .split('\0')
        .any(|entry| !entry.is_empty() && !entry.starts_with("!! "))
    {
        return Some("It has changes that are not committed".into());
    }
    if let Some(keep) = ignored_only_here(main, path, &status) {
        return Some(keep);
    }
    // `status` says nothing of an edit in a file with one of these two marks.
    let Ok(files) = git_read(path, &["ls-files", "-v", "-z"]) else {
        return Some("Its state could not be read".into());
    };
    files.split('\0').find_map(|entry| {
        let (mark, name) = entry.split_once(' ')?;
        let hidden = mark == "S" || mark.starts_with(|c: char| c.is_ascii_lowercase());
        // A sparse checkout marks the files it leaves out.
        (hidden && path.join(name).symlink_metadata().is_ok())
            .then(|| format!("Git was told not to look for changes in {name}"))
    })
}

/// Why this worktree stays for a scheduled task, on or off, or nothing.
fn task_here(conn: &rusqlite::Connection, path: &Path) -> Option<String> {
    let uses = || -> Result<bool, String> {
        let mut query = conn
            .prepare("SELECT definition_json FROM automations")
            .map_err(|e| e.to_string())?;
        let rows = query
            .query_map([], |row| row.get::<_, String>(0))
            .map_err(|e| e.to_string())?;
        for row in rows {
            let raw = row.map_err(|e| e.to_string())?;
            let task: serde_json::Value = serde_json::from_str(&raw).map_err(|e| e.to_string())?;
            let folders = ["cwd", "worktreeCwd"].map(|key| task[key].as_str().unwrap_or_default());
            if folders.iter().any(|folder| {
                !folder.trim().is_empty() && contains_working_dir(path, &expand_home(folder))
            }) {
                return Ok(true);
            }
        }
        Ok(false)
    };
    match uses() {
        Ok(false) => None,
        Ok(true) => Some("A scheduled task works in it".into()),
        Err(_) => Some("The scheduled tasks could not be read".into()),
    }
}

/// The worktrees not used since `before`, and which of them can go.
fn unused(
    conn: &rusqlite::Connection,
    root: &Path,
    before: i64,
    folder: Option<&str>,
) -> Result<Vec<UnusedWorktree>, String> {
    let trees = list(root)?;
    let main = PathBuf::from(&trees.first().ok_or("No working copies found")?.path);
    let homes = [
        default_root(&main),
        worktree_parent(&main, folder).unwrap_or_else(|_| default_root(&main)),
    ];
    let mut found = Vec::new();
    for tree in trees.iter().filter(|tree| !tree.is_main) {
        let path = Path::new(&tree.path);
        if !path.is_dir() {
            continue;
        }
        let ids = session_ids(conn, path)?;
        let mut used_at = git_used_at(path);
        for id in ids {
            let at: Option<i64> = conn
                .query_row(
                    "SELECT updated_at FROM sessions WHERE id = ?1",
                    [&id],
                    |row| row.get(0),
                )
                .ok();
            used_at = used_at.max(at);
        }
        // Without a time there is no saying that it was not used.
        let Some(used_at) = used_at.filter(|at| *at < before) else {
            continue;
        };
        let keep = if tree.locked {
            Some("It is locked".into())
        } else if tree.branch.is_none() {
            Some("Its commits are on no branch".into())
        } else {
            task_here(conn, path).or_else(|| only_here(&main, path))
        };
        found.push(UnusedWorktree {
            path: tree.path.clone(),
            branch: tree.branch.clone(),
            used_at,
            ours: homes.iter().any(|home| contains_working_dir(home, path)),
            keep,
        });
    }
    Ok(found)
}

#[tauri::command(async)]
pub fn git_worktrees_unused(
    cwd: String,
    before: i64,
    folder: Option<String>,
    store: State<'_, SessionStore>,
) -> Result<Vec<UnusedWorktree>, String> {
    let conn = store.lock_conn()?;
    unused(&conn, &expand_home(&cwd), before, folder.as_deref())
}

/// Where a new worktree goes: under the folder you set, in a subfolder named
/// for the repository, or beside the repository by default. A folder must be
/// absolute after `~` is expanded (#30).
fn worktree_parent(main: &Path, folder: Option<&str>) -> Result<PathBuf, String> {
    let Some(folder) = folder.map(str::trim).filter(|folder| !folder.is_empty()) else {
        return Ok(default_root(main));
    };
    let base = expand_home(folder);
    if !base.is_absolute() {
        return Err("The worktree folder must be an absolute path".into());
    }
    if base
        .components()
        .any(|part| matches!(part, std::path::Component::ParentDir))
    {
        return Err("The worktree folder cannot contain ..".into());
    }
    let name = main.file_name().unwrap_or_default().to_string_lossy();
    Ok(base.join(name.as_ref()))
}

/// Most files and bytes `.worktreeinclude` may copy into one new worktree.
const MAX_INCLUDE_FILES: usize = 500;
const MAX_INCLUDE_BYTES: u64 = 200 * 1024 * 1024;

#[derive(Debug, Default, PartialEq)]
struct IncludeReport {
    copied: Vec<String>,
    skipped: Vec<String>,
    truncated: bool,
}

impl IncludeReport {
    fn note(&self) -> Option<String> {
        let mut parts = Vec::new();
        if !self.skipped.is_empty() {
            parts.push(format!(
                "{} listed file{} not copied (a symbolic link, not a regular file, outside the repository, or already present)",
                self.skipped.len(),
                if self.skipped.len() == 1 { " was" } else { "s were" }
            ));
        }
        if self.truncated {
            parts.push(format!(
                "copying stopped at {MAX_INCLUDE_FILES} files or {} MB",
                MAX_INCLUDE_BYTES / (1024 * 1024)
            ));
        }
        (!parts.is_empty()).then(|| parts.join("; "))
    }
}

/// Untracked files under `source` that match `.worktreeinclude` and that the
/// repository's own ignore rules also ignore. Git does the pattern matching;
/// the file only feeds `--exclude-from`, so nothing in it is ever run.
fn worktree_include_candidates(source: &Path) -> Result<Vec<String>, String> {
    let include = source.join(".worktreeinclude");
    match std::fs::symlink_metadata(&include) {
        Ok(meta) if meta.is_file() => {}
        _ => return Ok(Vec::new()),
    }
    let include_arg = format!("--exclude-from={}", path_to_js(&include));
    let listed = git_read(
        source,
        &["ls-files", "-z", "--others", "--ignored", &include_arg],
    )?;
    let candidates: Vec<String> = listed
        .split('\0')
        .filter(|path| !path.is_empty())
        .map(str::to_owned)
        .collect();
    if candidates.is_empty() {
        return Ok(candidates);
    }
    // Keep only what the repository itself ignores: tracked or merely
    // untracked files are already handled by git.
    let mut child = guarded_command(source, &["check-ignore", "-z", "--stdin"])?
        .stdin(std::process::Stdio::piped())
        .stdout(std::process::Stdio::piped())
        .stderr(std::process::Stdio::null())
        .spawn()
        .map_err(|e| e.to_string())?;
    {
        use std::io::Write;
        let mut stdin = child.stdin.take().ok_or("git check-ignore has no stdin")?;
        for path in &candidates {
            stdin
                .write_all(path.as_bytes())
                .and_then(|_| stdin.write_all(b"\0"))
                .map_err(|e| e.to_string())?;
        }
    }
    let output = child.wait_with_output().map_err(|e| e.to_string())?;
    // check-ignore exits 1 when nothing is ignored.
    let ignored: std::collections::HashSet<String> = String::from_utf8_lossy(&output.stdout)
        .split('\0')
        .filter(|path| !path.is_empty())
        .map(str::to_owned)
        .collect();
    Ok(candidates
        .into_iter()
        .filter(|path| ignored.contains(path))
        .collect())
}

/// A repository-relative path that stays inside the repository: no absolute
/// path, no `..`, no empty part. Names are taken literally otherwise.
fn safe_relative(path: &str) -> bool {
    !path.is_empty()
        && !path.starts_with('/')
        && !path.contains('\\')
        && path
            .split('/')
            .all(|part| !part.is_empty() && part != "." && part != "..")
}

/// Copy the gitignored files `.worktreeinclude` lists from the main working
/// copy into a new worktree (#30). Never follows a symbolic link, never
/// overwrites, never runs anything from the listed files.
fn copy_worktree_include(source: &Path, target: &Path) -> Result<IncludeReport, String> {
    let mut report = IncludeReport::default();
    let mut bytes = 0u64;
    for relative in worktree_include_candidates(source)? {
        if !safe_relative(&relative)
            || path_contains_symlink(source, &relative)
            || path_contains_symlink(target, &relative)
        {
            report.skipped.push(relative);
            continue;
        }
        let from = source.join(&relative);
        let to = target.join(&relative);
        let meta = match std::fs::symlink_metadata(&from) {
            Ok(meta) if meta.is_file() => meta,
            _ => {
                report.skipped.push(relative);
                continue;
            }
        };
        if std::fs::symlink_metadata(&to).is_ok() {
            report.skipped.push(relative);
            continue;
        }
        if report.copied.len() >= MAX_INCLUDE_FILES || bytes + meta.len() > MAX_INCLUDE_BYTES {
            report.truncated = true;
            break;
        }
        if let Some(parent) = to.parent() {
            std::fs::create_dir_all(parent).map_err(|e| e.to_string())?;
        }
        std::fs::copy(&from, &to).map_err(|e| e.to_string())?;
        std::fs::set_permissions(&to, meta.permissions()).map_err(|e| e.to_string())?;
        bytes += meta.len();
        report.copied.push(relative);
    }
    Ok(report)
}

/// What a worktree is refused with in a repository that has no commits:
/// `git worktree add` needs a commit to check out (Mac test 2.16).
pub(crate) const NO_COMMITS_MESSAGE: &str = "This repository has no commits yet, so a fresh worktree cannot be made from it. Make a first commit, or set Working copy to Current.";

/// True for a git repository whose HEAD names no commit yet. False for a
/// folder that is not a repository, or one git cannot read: those keep the
/// error git gives them.
pub(crate) fn has_no_commits(root: &Path) -> bool {
    let inside = git(root, &["rev-parse", "--is-inside-work-tree"])
        .map(|out| out.trim() == "true")
        .unwrap_or(false);
    inside && git(root, &["rev-parse", "--verify", "--quiet", "HEAD^{commit}"]).is_err()
}

fn create(
    root: &Path,
    branch: &str,
    base: &str,
    existing: bool,
    folder: Option<&str>,
) -> Result<Worktree, String> {
    let branch = branch.trim();
    if branch.starts_with('-') || branch.starts_with('@') || branch.is_empty() {
        return Err("Enter a valid branch name".into());
    }
    git(root, &["check-ref-format", "--branch", branch])?;
    let trees = list(root)?;
    if trees
        .iter()
        .any(|tree| tree.branch.as_deref() == Some(branch))
    {
        return Err("This branch already has a working copy. Select it from the picker.".into());
    }
    let main = trees.first().ok_or("No working copies found")?;
    let main_path = PathBuf::from(&main.path);
    let parent = worktree_parent(&main_path, folder)?;
    let slug: String = branch
        .chars()
        .map(|c| {
            if c.is_alphanumeric() || c == '-' || c == '_' {
                c
            } else {
                '-'
            }
        })
        .collect();
    let path = parent.join(slug);
    if path.exists() {
        return Err(format!(
            "{} already exists. Choose another branch name.",
            path.display()
        ));
    }
    // Resolve user-supplied refs before passing them to worktree add. Never
    // interpret a ref as an option, and only accept existing local branches.
    let source = if existing {
        format!("refs/heads/{branch}")
    } else {
        base.trim().to_owned()
    };
    let commit = git(
        root,
        &[
            "rev-parse",
            "--verify",
            "--end-of-options",
            &format!("{source}^{{commit}}"),
        ],
    )
    .map_err(|error| {
        if has_no_commits(root) {
            NO_COMMITS_MESSAGE.to_string()
        } else {
            error
        }
    })?;
    std::fs::create_dir_all(&parent).map_err(|e| e.to_string())?;
    let path_str = path_to_js(&path);
    if existing {
        git_checked(root, &["worktree", "add", "--", &path_str, branch])?;
    } else {
        git_checked(
            root,
            &[
                "worktree",
                "add",
                "--no-track",
                "-b",
                branch,
                "--",
                &path_str,
                commit.trim(),
            ],
        )?;
    }
    let mut tree: Worktree = list(root)?
        .into_iter()
        .find(|tree| same_path(Path::new(&tree.path), &path))
        .ok_or_else(|| {
            "Worktree created, but could not be found. Refresh the working copies.".to_string()
        })?;
    // The worktree exists now; a failed copy is reported, not fatal.
    match copy_worktree_include(&main_path, &path) {
        Ok(report) => {
            tree.include_note = report.note();
            tree.included = report.copied;
        }
        Err(error) => {
            tree.include_note = Some(format!("Could not copy .worktreeinclude files: {error}"));
        }
    }
    Ok(tree)
}

#[tauri::command(async)]
pub async fn git_worktree_create(
    cwd: String,
    branch: String,
    base: String,
    existing: bool,
    folder: Option<String>,
) -> Result<Worktree, String> {
    tauri::async_runtime::spawn_blocking(move || {
        create(
            &expand_home(&cwd),
            &branch,
            &base,
            existing,
            folder.as_deref(),
        )
    })
    .await
    .map_err(|error| error.to_string())?
}

fn copy_checkout_state(source: &Path, target: &Path) -> Result<(), String> {
    for file in git_diff_files_for(source).files {
        let relative = resolve_repo_path(source, &file.relative)?;
        let from = source.join(&relative);
        let to = target.join(&relative);
        if path_contains_symlink(source, &relative) || path_contains_symlink(target, &relative) {
            return Err(format!(
                "Cannot seed orchestration worktree: {relative} contains a symbolic link"
            ));
        }
        match std::fs::symlink_metadata(&from) {
            Ok(meta) if meta.file_type().is_symlink() || !meta.is_file() => {
                return Err(format!(
                    "Cannot seed orchestration worktree: {relative} is not a regular file"
                ));
            }
            Ok(meta) => {
                if let Some(parent) = to.parent() {
                    std::fs::create_dir_all(parent).map_err(|e| e.to_string())?;
                }
                std::fs::copy(&from, &to).map_err(|e| e.to_string())?;
                std::fs::set_permissions(&to, meta.permissions()).map_err(|e| e.to_string())?;
            }
            Err(error) if error.kind() == std::io::ErrorKind::NotFound => {
                if to.is_file() || to.is_symlink() {
                    std::fs::remove_file(&to).map_err(|e| e.to_string())?;
                } else if to.exists() {
                    return Err(format!(
                        "Cannot seed orchestration worktree: {relative} is a directory"
                    ));
                }
            }
            Err(error) => return Err(error.to_string()),
        }
    }
    Ok(())
}

fn path_contains_symlink(root: &Path, relative: &str) -> bool {
    let mut current = root.to_path_buf();
    for part in relative.split('/') {
        current.push(part);
        match std::fs::symlink_metadata(&current) {
            Ok(meta) if meta.file_type().is_symlink() => return true,
            Ok(_) => {}
            Err(error) if error.kind() == std::io::ErrorKind::NotFound => return false,
            Err(_) => return true,
        }
    }
    false
}

#[cfg(unix)]
fn file_mode(path: &Path) -> Option<u32> {
    use std::os::unix::fs::PermissionsExt;
    std::fs::symlink_metadata(path)
        .ok()
        .map(|meta| meta.permissions().mode() & 0o777)
}

#[cfg(not(unix))]
fn file_mode(_path: &Path) -> Option<u32> {
    None
}

fn checkout_state_matches(source: &Path, target: &Path) -> bool {
    let source_files = git_diff_files_for(source).files;
    let target_files = git_diff_files_for(target).files;
    let source_paths: Vec<&str> = source_files
        .iter()
        .map(|file| file.relative.as_str())
        .collect();
    let target_paths: Vec<&str> = target_files
        .iter()
        .map(|file| file.relative.as_str())
        .collect();
    if source_paths != target_paths {
        return false;
    }
    source_paths.into_iter().all(|relative| {
        if path_contains_symlink(source, relative) || path_contains_symlink(target, relative) {
            return false;
        }
        let from = source.join(relative);
        let to = target.join(relative);
        match (
            std::fs::symlink_metadata(&from),
            std::fs::symlink_metadata(&to),
        ) {
            (Err(left), Err(right))
                if left.kind() == std::io::ErrorKind::NotFound
                    && right.kind() == std::io::ErrorKind::NotFound =>
            {
                true
            }
            (Ok(left), Ok(right)) if left.is_file() && right.is_file() => {
                file_mode(&from) == file_mode(&to)
                    && matches!(
                        (std::fs::read(from), std::fs::read(to)),
                        (Ok(left), Ok(right)) if left == right
                    )
            }
            _ => false,
        }
    })
}

fn create_seeded(root: &Path, branch: &str) -> Result<Worktree, String> {
    if let Some(tree) = list(root)?
        .into_iter()
        .find(|tree| tree.branch.as_deref() == Some(branch))
    {
        let source_head = git(root, &["rev-parse", "HEAD"])?;
        if tree.head != source_head.trim() || !checkout_state_matches(root, Path::new(&tree.path)) {
            return Err(format!(
                "The recovered orchestration worktree for {branch} is incomplete or has unexpected changes. It was kept for manual review."
            ));
        }
        return Ok(tree);
    }
    let branch_ref = format!("refs/heads/{branch}");
    let branch_exists = git(root, &["rev-parse", "--verify", &branch_ref]).is_ok();
    if branch_exists {
        let head = git(root, &["rev-parse", "HEAD"])?;
        let branch_head = git(root, &["rev-parse", &branch_ref])?;
        if head.trim() != branch_head.trim() {
            return Err(format!(
                "The recovery branch {branch} no longer starts at this checkout. Remove or rename it before retrying."
            ));
        }
    }
    let tree = create(root, branch, "HEAD", branch_exists, None)?;
    if let Err(error) = copy_checkout_state(root, Path::new(&tree.path)) {
        let _ = remove(root, Path::new(&tree.path), true);
        if !branch_exists {
            let _ = delete_branch(root, branch);
        }
        return Err(error);
    }
    Ok(tree)
}

/// Create an isolated worker checkout with the lead checkout's current file
/// contents as its baseline. Reusing the deterministic branch makes a crash
/// between Git creation and run-state persistence recoverable.
#[tauri::command(async)]
pub async fn git_orchestration_worktree_create(
    cwd: String,
    branch: String,
) -> Result<Worktree, String> {
    tauri::async_runtime::spawn_blocking(move || create_seeded(&expand_home(&cwd), branch.trim()))
        .await
        .map_err(|error| error.to_string())?
}

fn rename_branch(root: &Path, path: &Path, branch: &str) -> Result<Worktree, String> {
    let branch = branch.trim();
    if branch.starts_with('-') || branch.starts_with('@') || branch.is_empty() {
        return Err("Enter a valid branch name".into());
    }
    git(root, &["check-ref-format", "--branch", branch])?;
    let tree = list(root)?
        .into_iter()
        .find(|tree| same_path(Path::new(&tree.path), path))
        .ok_or("This path is not a registered worktree of this repository")?;
    if tree.is_main {
        return Err("The main working copy cannot be renamed here".into());
    }
    let current = tree.branch.as_deref().ok_or("The worktree is detached")?;
    if !current.starts_with("fibril/") && !current.starts_with("fibril/") {
        return Err("Only automatically created worktree branches can be renamed".into());
    }
    if current == branch {
        return Ok(tree);
    }
    git(Path::new(&tree.path), &["branch", "-m", branch])?;
    list(root)?
        .into_iter()
        .find(|entry| same_path(Path::new(&entry.path), path))
        .ok_or_else(|| "Branch renamed, but its worktree could not be found".into())
}

#[tauri::command(async)]
pub async fn git_worktree_rename_branch(
    cwd: String,
    path: String,
    branch: String,
) -> Result<Worktree, String> {
    tauri::async_runtime::spawn_blocking(move || {
        rename_branch(&expand_home(&cwd), &expand_home(&path), &branch)
    })
    .await
    .map_err(|error| error.to_string())?
}

fn removal_target(root: &Path, path: &Path) -> Result<Worktree, String> {
    let tree = list(root)?
        .into_iter()
        .find(|tree| same_path(Path::new(&tree.path), path))
        .ok_or("This path is not a registered worktree of this repository")?;
    if tree.is_main {
        return Err("The main working copy cannot be deleted".into());
    }
    if tree.locked {
        return Err("This worktree is locked. Unlock it in Git before deleting it.".into());
    }
    if tree.branch.is_none() {
        // There is no branch retaining detached commits after removal.
        return Err("Create a branch for this detached worktree before deleting it.".into());
    }
    Ok(tree)
}

#[tauri::command(async)]
pub fn git_worktree_check_remove(
    cwd: String,
    path: String,
    force: bool,
    terminals: State<'_, crate::pty::PtyHost>,
) -> Result<(), String> {
    let path = expand_home(&path);
    check_removal(
        &expand_home(&cwd),
        &path,
        force,
        terminals.has_working_dir(&path),
    )
}

fn check_removal(root: &Path, path: &Path, force: bool, has_terminals: bool) -> Result<(), String> {
    let tree = removal_target(root, path)?;
    if has_terminals {
        return Err("Close the terminals using this worktree first.".into());
    }
    // Sessions and their agents still exist during preflight. The actual
    // removal below checks them again after the session deletion lifecycle.
    // Through the guard: `status` runs a clean filter named in
    // `.git/info/attributes` (security fix X2).
    if !force
        && !git_read(
            Path::new(&tree.path),
            &["status", "--porcelain", "--untracked-files=normal"],
        )?
        .is_empty()
    {
        return Err("This worktree has uncommitted or untracked changes.".into());
    }
    if !force {
        let trees = list(root)?;
        let main = trees.first().ok_or("No working copies found")?;
        if let Some(keep) = only_here(Path::new(&main.path), Path::new(&tree.path)) {
            return Err(format!("{keep}."));
        }
    }
    Ok(())
}

/// `root` is the main working copy. Without `force`, what is only in the
/// worktree is looked for once more: git itself deletes ignored files.
fn remove(root: &Path, path: &Path, force: bool) -> Result<(), String> {
    let tree = removal_target(root, path)?;
    if !force {
        if let Some(keep) = only_here(root, Path::new(&tree.path)) {
            return Err(format!("{keep}."));
        }
    }
    let mut args = vec!["worktree", "remove"];
    if force {
        args.push("--force");
    }
    args.extend(["--", tree.path.as_str()]);
    git_checked(root, &args)
}

#[derive(Serialize)]
#[serde(rename_all = "camelCase")]
pub struct WorktreeRemoval {
    session_ids: Vec<String>,
    project_cwd: String,
}

#[derive(Serialize, Deserialize)]
struct SessionBeforeRemoval {
    id: String,
    cwd: String,
    worktree_cwd: Option<String>,
    branch: Option<String>,
    provider_session_id: Option<String>,
    context_used: Option<i64>,
    context_window: Option<i64>,
    in_flight_cwd: Option<String>,
    in_flight_sort_index: Option<i64>,
    detached_cwd: String,
}

/// Make sessions safe to reopen *before* touching Git. A small metadata journal
/// lets a failed/interrupted deletion restore their original working context.
fn prepare_removal(
    conn: &rusqlite::Connection,
    path: &Path,
    project_cwd: &str,
    ids: &[String],
) -> Result<Vec<SessionBeforeRemoval>, String> {
    let tx = conn.unchecked_transaction().map_err(|e| e.to_string())?;
    let mut saved = Vec::new();
    for id in ids {
        let mut session = tx
            .query_row(
                "SELECT s.cwd, s.worktree_cwd, s.branch, s.provider_session_id,
                    s.context_used, s.context_window, f.cwd, f.sort_index
             FROM sessions s LEFT JOIN in_flight_sessions f ON f.session_id = s.id
             WHERE s.id = ?1",
                [id],
                |row| {
                    Ok(SessionBeforeRemoval {
                        id: id.clone(),
                        cwd: row.get(0)?,
                        worktree_cwd: row.get(1)?,
                        branch: row.get(2)?,
                        provider_session_id: row.get(3)?,
                        context_used: row.get(4)?,
                        context_window: row.get(5)?,
                        in_flight_cwd: row.get(6)?,
                        in_flight_sort_index: row.get(7)?,
                        detached_cwd: String::new(),
                    })
                },
            )
            .map_err(|e| e.to_string())?;
        session.detached_cwd = if contains_working_dir(path, &expand_home(&session.cwd)) {
            project_cwd.to_owned()
        } else {
            session.cwd.clone()
        };
        tx.execute(
            "UPDATE sessions SET worktree_removed = 1,
               worktree_cwd = COALESCE(NULLIF(worktree_cwd, ''), cwd),
               cwd = ?2, branch = NULL, provider_session_id = NULL,
               context_used = NULL, context_window = NULL WHERE id = ?1",
            rusqlite::params![id, session.detached_cwd],
        )
        .map_err(|e| e.to_string())?;
        tx.execute("DELETE FROM in_flight_sessions WHERE session_id = ?1", [id])
            .map_err(|e| e.to_string())?;
        saved.push(session);
    }
    tx.execute(
        "INSERT INTO worktree_removals (path, sessions_json) VALUES (?1, ?2)",
        rusqlite::params![
            path_to_js(path),
            serde_json::to_string(&saved).map_err(|e| e.to_string())?
        ],
    )
    .map_err(|e| e.to_string())?;
    tx.commit().map_err(|e| e.to_string())?;
    Ok(saved)
}

fn finish_removal(
    conn: &rusqlite::Connection,
    path: &str,
    restore: &[SessionBeforeRemoval],
) -> Result<(), String> {
    let tx = conn.unchecked_transaction().map_err(|e| e.to_string())?;
    for session in restore {
        // A cleanup failure can leave a journal until the next launch. Do not
        // overwrite sessions which the user has since reattached or deleted.
        let changed = tx
            .execute(
                "UPDATE sessions SET cwd = ?2, worktree_cwd = ?3, branch = ?4,
               provider_session_id = ?5, context_used = ?6, context_window = ?7,
               worktree_removed = 0
             WHERE id = ?1 AND worktree_removed = 1 AND cwd = ?8 AND worktree_cwd = ?9",
                rusqlite::params![
                    session.id,
                    session.cwd,
                    session.worktree_cwd,
                    session.branch,
                    session.provider_session_id,
                    session.context_used,
                    session.context_window,
                    session.detached_cwd,
                    session
                        .worktree_cwd
                        .as_deref()
                        .filter(|cwd| !cwd.is_empty())
                        .unwrap_or(&session.cwd)
                ],
            )
            .map_err(|e| e.to_string())?;
        if changed > 0 {
            if let (Some(cwd), Some(index)) = (&session.in_flight_cwd, session.in_flight_sort_index)
            {
                tx.execute(
                    "INSERT OR REPLACE INTO in_flight_sessions (session_id, cwd, sort_index) VALUES (?1, ?2, ?3)",
                    rusqlite::params![session.id, cwd, index],
                ).map_err(|e| e.to_string())?;
            }
        }
    }
    tx.execute("DELETE FROM worktree_removals WHERE path = ?1", [path])
        .map_err(|e| e.to_string())?;
    tx.commit().map_err(|e| e.to_string())
}

pub(crate) fn reconcile_removals(conn: &rusqlite::Connection) -> Result<(), String> {
    let pending = conn
        .prepare("SELECT path, sessions_json FROM worktree_removals")
        .map_err(|e| e.to_string())?
        .query_map([], |row| {
            Ok((row.get::<_, String>(0)?, row.get::<_, String>(1)?))
        })
        .map_err(|e| e.to_string())?
        .collect::<rusqlite::Result<Vec<_>>>()
        .map_err(|e| e.to_string())?;
    for (path, json) in pending {
        // A surviving Git link means removal did not finish. If the link/folder
        // is gone, the already-persisted detached sessions are the final state.
        let restore = if Path::new(&path)
            .join(".git")
            .try_exists()
            .map_err(|e| e.to_string())?
        {
            serde_json::from_str::<Vec<SessionBeforeRemoval>>(&json).map_err(|e| e.to_string())?
        } else {
            Vec::new()
        };
        finish_removal(conn, &path, &restore)?;
    }
    Ok(())
}

fn remove_with_sessions(
    conn: &rusqlite::Connection,
    root: &Path,
    path: &Path,
    force: bool,
    keep_sessions: bool,
) -> Result<WorktreeRemoval, String> {
    let tree = removal_target(root, path)?;
    let worktrees = list(root)?;
    let main = worktrees
        .iter()
        .find(|tree| tree.is_main)
        .ok_or("No main working copy found")?;
    let ids = session_ids(conn, path)?;
    if !keep_sessions && !ids.is_empty() {
        return Err("Sessions still use this worktree. Move or delete those sessions first (including archived sessions).".into());
    }
    if !force {
        if let Some(keep) = task_here(conn, Path::new(&tree.path)) {
            return Err(format!("{keep}."));
        }
    }
    let saved = prepare_removal(conn, Path::new(&tree.path), &main.path, &ids)?;
    // Use the main copy even if Settings was opened directly on the target.
    if let Err(error) = remove(Path::new(&main.path), path, force) {
        finish_removal(conn, &tree.path, &saved).map_err(|restore| {
            format!("{error}. Sessions remain detached until recovery on restart: {restore}")
        })?;
        return Err(error);
    }
    // Git has succeeded and the sessions are already durably detached. A
    // cleanup failure must not tell the UI to resume them in the deleted path.
    if let Err(error) = finish_removal(conn, &tree.path, &[]) {
        eprintln!("Worktree removed; recovery journal cleanup will retry on restart: {error}");
    }
    Ok(WorktreeRemoval {
        session_ids: ids,
        project_cwd: main.path.clone(),
    })
}

#[tauri::command(async)]
pub fn git_worktree_remove(
    cwd: String,
    path: String,
    force: bool,
    keep_sessions: Option<bool>,
    store: State<'_, SessionStore>,
    terminals: State<'_, crate::pty::PtyHost>,
    agents: State<'_, crate::harness::HarnessHost>,
) -> Result<WorktreeRemoval, String> {
    let path = expand_home(&path);
    let _reservation = crate::worktree_lifecycle::reserve_removal(&path)?;
    if terminals.has_working_dir(&path) || agents.has_working_dir(&path) {
        return Err("Close the terminals and agent processes using this worktree first.".into());
    }
    let conn = store.lock_conn()?;
    remove_with_sessions(
        &conn,
        &expand_home(&cwd),
        &path,
        force,
        keep_sessions.unwrap_or(false),
    )
}

/// An ignored file of a worker, such as a result that a command wrote.
fn worker_file_only_here(root: &Path, path: &Path) -> Result<Option<String>, String> {
    let trees = list(root)?;
    let main = trees.first().ok_or("No working copies found")?;
    let status = git_read(
        path,
        &[
            "status",
            "--porcelain=v1",
            "-z",
            "--untracked-files=normal",
            "--ignored=traditional",
        ],
    )?;
    Ok(ignored_only_here(Path::new(&main.path), path, &status))
}

#[tauri::command(async)]
pub fn git_orchestration_worktree_remove(
    cwd: String,
    path: String,
    store: State<'_, SessionStore>,
    terminals: State<'_, crate::pty::PtyHost>,
    agents: State<'_, crate::harness::HarnessHost>,
) -> Result<WorktreeRemoval, String> {
    let root = expand_home(&cwd);
    let path = expand_home(&path);
    let _reservation = crate::worktree_lifecycle::reserve_removal(&path)?;
    if terminals.has_working_dir(&path) || agents.has_working_dir(&path) {
        return Err("Close the terminals and agent processes using this worktree first.".into());
    }
    let tree = removal_target(&root, &path)?;
    // Git deletes it with the worktree, and nobody has looked at it.
    if let Some(keep) = worker_file_only_here(&root, Path::new(&tree.path))? {
        return Err(format!("{keep}. The worker worktree was kept."));
    }
    let branch = tree.branch.clone();
    let conn = store.lock_conn()?;
    let removed = remove_with_sessions(&conn, &root, &path, true, true)?;
    if let Some(branch) = branch {
        if branch.starts_with("fibril/orch-") {
            if let Err(error) = delete_branch(Path::new(&removed.project_cwd), &branch) {
                eprintln!("Orchestration worktree removed; temporary branch cleanup will need a retry: {error}");
            }
        }
    }
    Ok(removed)
}

#[tauri::command(async)]
pub async fn git_orchestration_branch_remove(cwd: String, branch: String) -> Result<(), String> {
    tauri::async_runtime::spawn_blocking(move || {
        remove_orchestration_branch(&expand_home(&cwd), branch.trim())
    })
    .await
    .map_err(|error| error.to_string())?
}

fn remove_orchestration_branch(root: &Path, branch: &str) -> Result<(), String> {
    if !branch.starts_with("fibril/orch-") {
        return Err("Only orchestration temporary branches can be removed here".into());
    }
    git(root, &["check-ref-format", "--branch", branch])?;
    let branch_ref = format!("refs/heads/{branch}");
    if git(root, &["rev-parse", "--verify", &branch_ref]).is_err() {
        return Ok(());
    }
    if list(root)?
        .iter()
        .any(|tree| tree.branch.as_deref() == Some(branch))
    {
        return Err("The orchestration branch still has a worktree".into());
    }
    delete_branch(root, branch).map(|_| ())
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn a_folder_that_is_not_a_repository_gets_a_plain_message() {
        let dir =
            std::env::temp_dir().join(format!("fibril-worktree-plain-{}", uuid::Uuid::new_v4()));
        let folder = dir.join("not a repo");
        std::fs::create_dir_all(&folder).unwrap();
        let error = list(&folder).unwrap_err();
        let _ = std::fs::remove_dir_all(&dir);
        assert_eq!(error, NOT_A_REPOSITORY);
        assert!(!error.contains("fatal"));
    }

    #[test]
    fn a_repository_with_no_commits_still_lists_its_main_worktree() {
        let dir =
            std::env::temp_dir().join(format!("fibril-worktree-empty-{}", uuid::Uuid::new_v4()));
        let root = dir.join("codex-scratch");
        std::fs::create_dir_all(&root).unwrap();
        git_checked(&root, &["init"]).unwrap();
        let listed = list(&root);
        let _ = std::fs::remove_dir_all(&dir);
        assert_eq!(listed.unwrap().len(), 1);
    }

    struct Repo(PathBuf);
    impl Drop for Repo {
        fn drop(&mut self) {
            let _ = std::fs::remove_dir_all(&self.0);
        }
    }
    fn repo() -> Repo {
        let dir =
            std::env::temp_dir().join(format!("fibril-worktree-test-{}", uuid::Uuid::new_v4()));
        let root = dir.join("repo");
        std::fs::create_dir_all(&root).unwrap();
        git_checked(&root, &["init", "-b", "main"]).unwrap();
        git_checked(
            &root,
            &[
                "-c",
                "user.name=Test",
                "-c",
                "user.email=test@example.com",
                "commit",
                "--allow-empty",
                "-m",
                "initial",
            ],
        )
        .unwrap();
        Repo(dir)
    }

    fn commit_all(root: &Path, message: &str) {
        git_checked(root, &["add", "-A"]).unwrap();
        git_checked(
            root,
            &[
                "-c",
                "user.name=Test",
                "-c",
                "user.email=test@example.com",
                "commit",
                "-m",
                message,
            ],
        )
        .unwrap();
    }

    #[test]
    fn copies_ignored_files_listed_in_worktreeinclude() {
        let repo = repo();
        let root = repo.0.join("repo");
        std::fs::write(root.join(".gitignore"), ".env\nsecrets/\nbuild/\n").unwrap();
        std::fs::write(root.join(".worktreeinclude"), ".env\nsecrets/\n").unwrap();
        commit_all(&root, "ignore rules");
        std::fs::write(root.join(".env"), "TOKEN=local").unwrap();
        std::fs::create_dir_all(root.join("secrets/nested")).unwrap();
        std::fs::write(root.join("secrets/nested/key name.txt"), "k").unwrap();
        std::fs::create_dir_all(root.join("build")).unwrap();
        std::fs::write(root.join("build/out.bin"), "big").unwrap();
        std::fs::write(root.join("untracked.txt"), "not ignored").unwrap();

        let tree = create(&root, "feature/include", "main", false, None).unwrap();
        let path = Path::new(&tree.path);
        assert_eq!(
            std::fs::read_to_string(path.join(".env")).unwrap(),
            "TOKEN=local"
        );
        assert!(path.join("secrets/nested/key name.txt").is_file());
        // Ignored but not listed, and listed-but-not-ignored, stay behind.
        assert!(!path.join("build/out.bin").exists());
        assert!(!path.join("untracked.txt").exists());
        let mut included = tree.included.clone();
        included.sort();
        assert_eq!(included, vec![".env", "secrets/nested/key name.txt"]);
        assert!(tree.include_note.is_none());
    }

    #[test]
    fn worktreeinclude_never_follows_links_or_leaves_the_repository() {
        let repo = repo();
        let root = repo.0.join("repo");
        let outside = repo.0.join("outside-secret");
        std::fs::write(&outside, "outside").unwrap();
        std::fs::write(root.join(".gitignore"), "*.local\nlinked/\n").unwrap();
        std::fs::write(
            root.join(".worktreeinclude"),
            "*.local\nlinked/\n../outside-secret\n/etc/passwd\n",
        )
        .unwrap();
        commit_all(&root, "ignore rules");
        std::fs::write(root.join("ok.local"), "fine").unwrap();
        #[cfg(unix)]
        {
            std::os::unix::fs::symlink(&outside, root.join("link.local")).unwrap();
            std::os::unix::fs::symlink(repo.0.as_path(), root.join("linked")).unwrap();
        }
        let tree = create(&root, "feature/links", "main", false, None).unwrap();
        let path = Path::new(&tree.path);
        assert!(path.join("ok.local").is_file());
        assert!(!path.join("link.local").exists());
        assert!(!path.join("linked").exists());
        assert!(!repo.0.join("repo-worktrees/outside-secret").exists());
        assert_eq!(tree.included, vec!["ok.local"]);
    }

    #[test]
    fn worktree_without_include_file_copies_nothing() {
        let repo = repo();
        let root = repo.0.join("repo");
        std::fs::write(root.join(".gitignore"), ".env\n").unwrap();
        commit_all(&root, "ignore rules");
        std::fs::write(root.join(".env"), "TOKEN=local").unwrap();
        let tree = create(&root, "feature/none", "main", false, None).unwrap();
        assert!(!Path::new(&tree.path).join(".env").exists());
        assert!(tree.included.is_empty());
    }

    #[test]
    fn safe_relative_refuses_escapes() {
        assert!(safe_relative(".env"));
        assert!(safe_relative("a/b c/-d"));
        for bad in ["", "/etc/passwd", "../x", "a/../b", "a//b", "./a", "a\\b"] {
            assert!(!safe_relative(bad), "{bad}");
        }
    }

    #[test]
    fn worktree_folder_setting() {
        let main = Path::new("/Users/me/code/app");
        assert_eq!(
            worktree_parent(main, None).unwrap(),
            PathBuf::from("/Users/me/code/app-worktrees")
        );
        assert_eq!(
            worktree_parent(main, Some("  ")).unwrap(),
            PathBuf::from("/Users/me/code/app-worktrees")
        );
        assert_eq!(
            worktree_parent(main, Some("/tmp/trees")).unwrap(),
            PathBuf::from("/tmp/trees/app")
        );
        assert!(worktree_parent(main, Some("relative/trees")).is_err());
        assert!(worktree_parent(main, Some("/tmp/../etc")).is_err());
    }

    #[test]
    fn refuses_a_worktree_in_a_repository_with_no_commits() {
        let dir =
            std::env::temp_dir().join(format!("fibril-worktree-unborn-{}", uuid::Uuid::new_v4()));
        let root = dir.join("repo");
        std::fs::create_dir_all(&root).unwrap();
        let _guard = Repo(dir.clone());
        git_checked(&root, &["init", "-b", "main"]).unwrap();
        assert!(has_no_commits(&root));
        let error = create(&root, "fibril/run", "HEAD", false, None).unwrap_err();
        assert_eq!(error, NO_COMMITS_MESSAGE);
        // Nothing was made beside the repository.
        assert!(!dir.join("repo-worktrees").exists());
        // A folder that is not a repository keeps git's own answer.
        let plain = dir.join("plain");
        std::fs::create_dir_all(&plain).unwrap();
        assert!(!has_no_commits(&plain));
    }

    #[test]
    fn a_repository_with_a_commit_has_commits() {
        let repo = repo();
        assert!(!has_no_commits(&repo.0.join("repo")));
    }

    #[test]
    fn creates_worktrees_under_the_folder_you_set() {
        let repo = repo();
        let root = repo.0.join("repo");
        let folder = repo.0.join("all trees");
        let tree = create(
            &root,
            "feature/where",
            "main",
            false,
            Some(&folder.to_string_lossy()),
        )
        .unwrap();
        // git reports the resolved path. On macOS the temp folder is under
        // /var, a link to /private/var, so compare resolved paths (Mac test 0.5).
        let folder = folder.canonicalize().unwrap();
        let tree_path = Path::new(&tree.path).canonicalize().unwrap();
        assert!(tree_path.starts_with(folder.join("repo")));
    }

    #[test]
    fn parses_literal_paths_and_worktree_flags() {
        let trees = parse_worktrees("worktree /repo\0HEAD abc\0branch refs/heads/main\0\0worktree /a\nquoted\"path\0HEAD def\0detached\0locked reason\0prunable missing\0\0");
        assert!(trees[0].is_main);
        assert_eq!(trees[1].path, "/a\nquoted\"path");
        assert!(trees[1].locked && trees[1].prunable);
        assert!(!trees[1].is_main);
    }

    #[test]
    fn isolates_changes_and_preserves_branch_on_removal() {
        let repo = repo();
        let root = repo.0.join("repo");
        std::fs::write(root.join("main-only"), "main change").unwrap();
        git_checked(&root, &["add", "main-only"]).unwrap();
        let tree = create(&root, "feature/test", "main", false, None).unwrap();
        let path = Path::new(&tree.path);
        assert!(!path.join("main-only").exists());
        assert!(git(path, &["diff", "--cached", "--name-only"])
            .unwrap()
            .is_empty());
        std::fs::write(path.join("feature-only"), "feature change").unwrap();
        git_checked(path, &["add", "feature-only"]).unwrap();
        git_checked(
            path,
            &[
                "-c",
                "user.name=Test",
                "-c",
                "user.email=test@example.com",
                "commit",
                "-m",
                "feature commit",
            ],
        )
        .unwrap();
        let commit = git(path, &["rev-parse", "HEAD"]).unwrap();
        assert_ne!(commit, git(&root, &["rev-parse", "HEAD"]).unwrap());
        assert_eq!(
            git(&root, &["diff", "--cached", "--name-only"])
                .unwrap()
                .trim(),
            "main-only"
        );
        assert!(!root.join("feature-only").exists());
        std::fs::write(path.join("uncommitted"), "keep unless forced").unwrap();
        assert!(remove(&root, path, false).is_err());
        assert!(path.join("uncommitted").exists());
        assert!(remove(&root, &root, true).is_err());
        remove(&root, path, true).unwrap();
        assert!(root.join("main-only").exists());
        assert_eq!(
            git(&root, &["rev-parse", "--verify", "refs/heads/feature/test"]).unwrap(),
            commit
        );
    }

    #[test]
    fn a_workers_ignored_file_keeps_its_worktree() {
        let repo = repo();
        let root = repo.0.join("repo");
        std::fs::write(root.join(".gitignore"), "results\nnode_modules\n").unwrap();
        let tree = create_seeded(&root, "fibril/orch-measures").unwrap();
        let worker = Path::new(&tree.path);
        assert_eq!(worker_file_only_here(&root, worker).unwrap(), None);
        std::fs::create_dir(worker.join("node_modules")).unwrap();
        std::fs::write(worker.join("node_modules/a.js"), "made again").unwrap();
        assert_eq!(worker_file_only_here(&root, worker).unwrap(), None);
        std::fs::create_dir(worker.join("results")).unwrap();
        std::fs::write(worker.join("results/measured.csv"), "an hour").unwrap();
        assert_eq!(
            worker_file_only_here(&root, worker).unwrap().unwrap(),
            "results is only here, and git ignores it"
        );
    }

    #[test]
    fn orchestration_worktree_starts_from_the_lead_checkout_contents() {
        let repo = repo();
        let root = repo.0.join("repo");
        std::fs::write(root.join("tracked.txt"), "head\n").unwrap();
        std::fs::write(root.join("deleted.txt"), "delete me\n").unwrap();
        git_checked(&root, &["add", "."]).unwrap();
        git_checked(
            &root,
            &[
                "-c",
                "user.name=Test",
                "-c",
                "user.email=test@example.com",
                "commit",
                "-m",
                "files",
            ],
        )
        .unwrap();
        std::fs::write(root.join("tracked.txt"), "lead dirty\n").unwrap();
        std::fs::write(root.join("untracked.txt"), "lead new\n").unwrap();
        std::fs::remove_file(root.join("deleted.txt")).unwrap();

        let tree = create_seeded(&root, "fibril/orch-testworker").unwrap();
        let worker = Path::new(&tree.path);
        assert_eq!(
            std::fs::read_to_string(worker.join("tracked.txt")).unwrap(),
            "lead dirty\n"
        );
        assert_eq!(
            std::fs::read_to_string(worker.join("untracked.txt")).unwrap(),
            "lead new\n"
        );
        assert!(!worker.join("deleted.txt").exists());
        assert_eq!(
            create_seeded(&root, "fibril/orch-testworker").unwrap().path,
            tree.path
        );

        std::fs::write(root.join("tracked.txt"), "later lead edit\n").unwrap();
        assert!(create_seeded(&root, "fibril/orch-testworker").is_err());
        assert_eq!(
            std::fs::read_to_string(worker.join("tracked.txt")).unwrap(),
            "lead dirty\n"
        );
        remove(&root, worker, true).unwrap();
    }

    #[test]
    fn reuses_branches_and_rejects_locked_or_unregistered_paths() {
        let repo = repo();
        let root = repo.0.join("repo");
        git_checked(&root, &["branch", "existing"]).unwrap();
        let tree = create(&root, "existing", "HEAD", true, None).unwrap();
        assert!(create(&root, "existing", "HEAD", true, None).is_err());
        assert!(create(&root, "main", "HEAD", true, None).is_err());
        assert!(create(&root, "bad name", "HEAD", false, None).is_err());
        assert!(create(&root, "valid", "--help", false, None).is_err());
        git_checked(&root, &["worktree", "lock", &tree.path]).unwrap();
        assert!(remove(&root, Path::new(&tree.path), true).is_err());
        assert!(remove(&root, &repo.0, true).is_err());
    }

    #[test]
    fn renames_only_temporary_worktree_branches() {
        let repo = repo();
        let root = repo.0.join("repo");
        let tree = create(&root, "fibril/12345678", "main", false, None).unwrap();
        let renamed =
            rename_branch(&root, Path::new(&tree.path), "fibril/faster-worktrees").unwrap();
        assert_eq!(renamed.branch.as_deref(), Some("fibril/faster-worktrees"));
        assert!(git(
            &root,
            &[
                "rev-parse",
                "--verify",
                "refs/heads/fibril/faster-worktrees"
            ]
        )
        .is_ok());
        assert!(rename_branch(&root, &root, "fibril/nope").is_err());

        let regular = create(&root, "feature/manual", "main", false, None).unwrap();
        assert!(
            rename_branch(&root, Path::new(&regular.path), "fibril/should-not-change").is_err()
        );
    }

    #[test]
    fn removal_preflight_is_read_only_and_rejects_blockers() {
        let repo = repo();
        let root = repo.0.join("repo");
        let tree = create(&root, "feature", "main", false, None).unwrap();
        let path = Path::new(&tree.path);
        std::fs::write(path.join("keep-me"), "local changes").unwrap();
        assert!(check_removal(&root, path, true, true)
            .unwrap_err()
            .contains("terminals"));
        assert!(check_removal(&root, path, false, false).is_err());
        check_removal(&root, path, true, false).unwrap();
        assert!(path.join("keep-me").exists());
        assert_eq!(list(&root).unwrap().len(), 2);
        assert!(check_removal(&root, &root, true, false).is_err());
        assert!(check_removal(&root, &repo.0, true, false).is_err());
        git_checked(&root, &["worktree", "lock", &tree.path]).unwrap();
        assert!(check_removal(&root, path, true, false)
            .unwrap_err()
            .contains("locked"));
        assert!(path.join("keep-me").exists());
    }

    #[test]
    fn references_include_archived_sessions_and_directly_opened_worktrees() {
        let repo = repo();
        let root = repo.0.join("repo");
        let tree = create(&root, "feature", "main", false, None).unwrap();
        let store = SessionStore::open_in_memory().unwrap();
        let conn = store.lock_conn().unwrap();
        for (id, cwd, worktree, archived) in [
            ("shared", path_to_js(&root), Some(tree.path.clone()), 0),
            ("archived", path_to_js(&root), Some(tree.path.clone()), 1),
            ("direct", tree.path.clone(), None, 0),
            ("main", path_to_js(&root), None, 0),
        ] {
            conn.execute(
                "INSERT INTO sessions (id, cwd, harness, model, runtime_mode, title, blocks_json, created_at, updated_at, worktree_cwd, archived) VALUES (?1, ?2, 'codex', 'test', 'supervised', 'Test', '[]', 0, 0, ?3, ?4)",
                rusqlite::params![id, cwd, worktree, archived],
            ).unwrap();
        }
        let mut ids = session_ids(&conn, Path::new(&tree.path)).unwrap();
        ids.sort();
        assert_eq!(ids, vec!["archived", "direct", "shared"]);
        assert!(!contains_working_dir(
            &root,
            &PathBuf::from(format!("{}-other", root.display()))
        ));
    }

    #[test]
    fn removal_preserves_shared_archived_and_direct_sessions() {
        let repo = repo();
        let root = repo.0.join("repo").canonicalize().unwrap();
        let tree = create(&root, "feature", "main", false, None).unwrap();
        let path = Path::new(&tree.path);
        let store = SessionStore::open_in_memory().unwrap();
        let conn = store.lock_conn().unwrap();
        let blocks = r#"[{"id":"u","role":"user","text":"Keep my conversation"}]"#;
        for (id, cwd, worktree, archived) in [
            ("shared", path_to_js(&root), Some(tree.path.clone()), 0),
            ("archived", path_to_js(&root), Some(tree.path.clone()), 1),
            ("direct", tree.path.clone(), None, 0),
            ("main", path_to_js(&root), None, 0),
        ] {
            conn.execute(
                "INSERT INTO sessions (id, cwd, harness, model, runtime_mode, title, blocks_json, created_at, updated_at, worktree_cwd, archived, branch, provider_session_id) VALUES (?1, ?2, 'codex', 'test', 'supervised', 'Keep title', ?3, 10, 20, ?4, ?5, 'feature', 'provider')",
                rusqlite::params![id, cwd, blocks, worktree, archived],
            ).unwrap();
        }
        assert!(remove_with_sessions(&conn, &root, path, true, false).is_err());
        // An actual Git removal failure must roll back the database changes.
        std::fs::write(path.join("dirty"), "uncommitted").unwrap();
        assert!(remove_with_sessions(&conn, &root, path, false, true).is_err());
        assert_eq!(session_ids(&conn, path).unwrap().len(), 3);
        let mut removed = remove_with_sessions(&conn, path, path, true, true).unwrap();
        removed.session_ids.sort();
        assert_eq!(removed.session_ids, vec!["archived", "direct", "shared"]);
        // Git omits the verbatim prefix added by canonicalize() on Windows.
        assert!(same_path(Path::new(&removed.project_cwd), &root));
        assert!(!path.exists());
        assert!(session_ids(&conn, path).unwrap().is_empty());
        for id in &removed.session_ids {
            let row: (String, String, String, i64, i64, i64, Option<String>, Option<String>, String) = conn.query_row(
                "SELECT cwd, title, blocks_json, created_at, updated_at, worktree_removed, branch, provider_session_id, worktree_cwd FROM sessions WHERE id = ?1", [id],
                |row| Ok((row.get(0)?, row.get(1)?, row.get(2)?, row.get(3)?, row.get(4)?, row.get(5)?, row.get(6)?, row.get(7)?, row.get(8)?)),
            ).unwrap();
            let expected_cwd = if id == "direct" {
                removed.project_cwd.clone()
            } else {
                path_to_js(&root)
            };
            assert_eq!(
                row,
                (
                    expected_cwd,
                    "Keep title".into(),
                    blocks.into(),
                    10,
                    20,
                    1,
                    None,
                    None,
                    tree.path.clone()
                )
            );
        }
        let archived: bool = conn
            .query_row(
                "SELECT archived FROM sessions WHERE id = 'archived'",
                [],
                |row| row.get(0),
            )
            .unwrap();
        assert!(archived);
        let main_removed: bool = conn
            .query_row(
                "SELECT worktree_removed FROM sessions WHERE id = 'main'",
                [],
                |row| row.get(0),
            )
            .unwrap();
        assert!(!main_removed);
        assert!(git(&root, &["rev-parse", "--verify", "refs/heads/feature"]).is_ok());
    }

    #[test]
    fn startup_recovers_interruptions_before_and_after_git_removal() {
        type StoredContext = (
            String,
            Option<String>,
            bool,
            Option<String>,
            Option<String>,
            Option<i64>,
            Option<i64>,
        );
        for git_removed in [false, true] {
            let repo = repo();
            let root = repo.0.join("repo");
            let tree = create(&root, "feature", "main", false, None).unwrap();
            let main = list(&root).unwrap().remove(0).path;
            let db = repo.0.join("sessions.db");
            {
                let store = SessionStore::open(db.clone()).unwrap();
                let conn = store.lock_conn().unwrap();
                conn.execute(
                    "INSERT INTO sessions (id, cwd, harness, model, runtime_mode, title, created_at, updated_at, branch, provider_session_id, context_used, context_window)
                     VALUES ('s1', ?1, 'codex', 'test', 'supervised', 'Keep title', 10, 20, 'feature', 'provider', 12, 100)",
                    [&tree.path],
                ).unwrap();
                conn.execute(
                    "INSERT INTO in_flight_sessions VALUES ('s1', ?1, 3)",
                    [&tree.path],
                )
                .unwrap();
                prepare_removal(&conn, Path::new(&tree.path), &main, &["s1".into()]).unwrap();
                if git_removed {
                    remove(&root, Path::new(&tree.path), true).unwrap();
                }
                // Drop the connection without finalizing, as on process exit.
            }
            let store = SessionStore::open(db).unwrap();
            let conn = store.lock_conn().unwrap();
            let state: StoredContext = conn.query_row(
                "SELECT cwd, worktree_cwd, worktree_removed, branch, provider_session_id, context_used, context_window FROM sessions WHERE id = 's1'", [],
                |row| Ok((row.get(0)?, row.get(1)?, row.get(2)?, row.get(3)?, row.get(4)?, row.get(5)?, row.get(6)?)),
            ).unwrap();
            if git_removed {
                assert_eq!(state, (main, Some(tree.path), true, None, None, None, None));
            } else {
                assert_eq!(
                    state,
                    (
                        tree.path.clone(),
                        None,
                        false,
                        Some("feature".into()),
                        Some("provider".into()),
                        Some(12),
                        Some(100)
                    )
                );
                let in_flight: (String, i64) = conn
                    .query_row(
                        "SELECT cwd, sort_index FROM in_flight_sessions WHERE session_id = 's1'",
                        [],
                        |row| Ok((row.get(0)?, row.get(1)?)),
                    )
                    .unwrap();
                assert_eq!(in_flight, (tree.path, 3));
            }
            let count: i64 = conn
                .query_row("SELECT COUNT(*) FROM worktree_removals", [], |row| {
                    row.get(0)
                })
                .unwrap();
            assert_eq!(count, 0);
        }
    }

    #[test]
    fn database_failures_keep_worktree_and_session_state_consistent() {
        let repo = repo();
        let root = repo.0.join("repo");
        let tree = create(&root, "feature", "main", false, None).unwrap();
        let store = SessionStore::open_in_memory().unwrap();
        let conn = store.lock_conn().unwrap();
        conn.execute(
            "INSERT INTO sessions (id, cwd, harness, model, runtime_mode, title, created_at, updated_at)
             VALUES ('s1', ?1, 'codex', 'test', 'supervised', 'Keep title', 10, 20)",
            [&tree.path],
        ).unwrap();
        conn.execute_batch(
            "CREATE TRIGGER fail_prepare BEFORE INSERT ON worktree_removals
             BEGIN SELECT RAISE(ABORT, 'journal unavailable'); END;",
        )
        .unwrap();
        assert!(remove_with_sessions(&conn, &root, Path::new(&tree.path), true, true).is_err());
        assert!(Path::new(&tree.path).exists());
        assert_eq!(session_ids(&conn, Path::new(&tree.path)).unwrap(), ["s1"]);
        conn.execute_batch("DROP TRIGGER fail_prepare").unwrap();
        conn.execute_batch(
            "CREATE TRIGGER fail_cleanup BEFORE DELETE ON worktree_removals
             BEGIN SELECT RAISE(ABORT, 'cleanup unavailable'); END;",
        )
        .unwrap();
        let removed =
            remove_with_sessions(&conn, &root, Path::new(&tree.path), true, true).unwrap();
        assert_eq!(removed.session_ids, ["s1"]);
        assert!(!Path::new(&tree.path).exists());
        let detached: bool = conn
            .query_row(
                "SELECT worktree_removed FROM sessions WHERE id = 's1'",
                [],
                |row| row.get(0),
            )
            .unwrap();
        assert!(detached);
        let pending: i64 = conn
            .query_row("SELECT COUNT(*) FROM worktree_removals", [], |row| {
                row.get(0)
            })
            .unwrap();
        assert_eq!(pending, 1);
        conn.execute_batch("DROP TRIGGER fail_cleanup").unwrap();
        reconcile_removals(&conn).unwrap();
        let detached: bool = conn
            .query_row(
                "SELECT worktree_removed FROM sessions WHERE id = 's1'",
                [],
                |row| row.get(0),
            )
            .unwrap();
        assert!(detached);
    }

    /// An executable script that touches `marker`, then runs `then`.
    fn marker_script(path: &Path, marker: &Path, then: &str) {
        std::fs::write(
            path,
            format!("#!/bin/sh\ntouch '{}'\n{then}\n", marker.display()),
        )
        .unwrap();
        #[cfg(unix)]
        {
            use std::os::unix::fs::PermissionsExt;
            std::fs::set_permissions(path, std::fs::Permissions::from_mode(0o755)).unwrap();
        }
    }

    fn plain_status(root: &Path) {
        let out = Command::new("git")
            .arg("-C")
            .arg(root)
            .args(["status", "--porcelain"])
            .output()
            .unwrap();
        assert!(
            out.status.success(),
            "{}",
            String::from_utf8_lossy(&out.stderr)
        );
    }

    // Security fix V3: the worktree listing ran `git status` with only
    // `core.fsmonitor=false`, so a filter the repository names ran.
    #[test]
    fn the_worktree_listing_runs_no_filter_the_repository_names() {
        let repo = repo();
        let root = repo.0.join("repo");
        std::fs::write(root.join("a.txt"), "one\n").unwrap();
        commit_all(&root, "a");
        let marker = repo.0.join("filter-ran");
        let script = repo.0.join("clean.sh");
        marker_script(&script, &marker, "cat");
        std::fs::write(root.join(".git/info/attributes"), "* filter=mark\n").unwrap();
        git_checked(
            &root,
            &["config", "filter.mark.clean", script.to_str().unwrap()],
        )
        .unwrap();
        // Same size, new time: git has to read the file again.
        std::thread::sleep(std::time::Duration::from_millis(1100));
        std::fs::write(root.join("a.txt"), "two\n").unwrap();
        let (dirty, unpushed) = worktree_state(&root);
        assert!(
            !marker.exists(),
            "the worktree listing ran the clean filter"
        );
        assert_eq!(dirty, Some(true));
        assert_eq!(unpushed, Some(2));
        // Control: plain git runs it, so the check above is not vacuous.
        plain_status(&root);
        assert!(marker.exists(), "plain git status did not run the filter");
    }

    // Security fix V6: a submodule's own `core.fsmonitor` ran on the worktree
    // listing's `git status`.
    #[test]
    fn the_worktree_listing_runs_no_submodule_fsmonitor() {
        let repo = repo();
        let root = repo.0.join("repo");
        let sub = root.join("s");
        std::fs::create_dir_all(&sub).unwrap();
        git_checked(&sub, &["init", "-b", "main"]).unwrap();
        std::fs::write(sub.join("a.txt"), "x\n").unwrap();
        commit_all(&sub, "s");
        commit_all(&root, "add s");
        let marker = repo.0.join("fsmonitor-ran");
        let script = repo.0.join("fsmonitor.sh");
        marker_script(&script, &marker, "exit 1");
        git_checked(
            &sub,
            &["config", "core.fsmonitor", script.to_str().unwrap()],
        )
        .unwrap();
        let (dirty, _) = worktree_state(&root);
        assert!(
            !marker.exists(),
            "the worktree listing ran a submodule fsmonitor"
        );
        assert_eq!(dirty, Some(false));
        plain_status(&root);
        assert!(
            marker.exists(),
            "plain git status did not run the fsmonitor"
        );
    }

    // Security fix V3 and V6: a submodule's own filter is not switched off by
    // the parent's overrides; `--ignore-submodules=dirty` keeps status from
    // looking inside the submodule at all.
    #[test]
    fn the_worktree_listing_runs_no_submodule_filter() {
        let repo = repo();
        let root = repo.0.join("repo");
        let sub = root.join("s");
        std::fs::create_dir_all(&sub).unwrap();
        git_checked(&sub, &["init", "-b", "main"]).unwrap();
        std::fs::write(sub.join("a.txt"), "x\n").unwrap();
        commit_all(&sub, "s");
        commit_all(&root, "add s");
        let marker = repo.0.join("sub-filter-ran");
        let script = repo.0.join("clean.sh");
        marker_script(&script, &marker, "cat");
        std::fs::write(sub.join(".git/info/attributes"), "* filter=sf\n").unwrap();
        git_checked(
            &sub,
            &["config", "filter.sf.clean", script.to_str().unwrap()],
        )
        .unwrap();
        std::thread::sleep(std::time::Duration::from_millis(1100));
        std::fs::write(sub.join("a.txt"), "y\n").unwrap();
        let (dirty, _) = worktree_state(&root);
        assert!(
            !marker.exists(),
            "the worktree listing ran a submodule filter"
        );
        assert_eq!(dirty, Some(false));
        plain_status(&root);
        assert!(marker.exists(), "plain git status did not run the filter");
    }

    // The include path's `check-ignore` goes through the guard too.
    #[test]
    fn worktree_include_still_finds_ignored_files_under_the_guard() {
        let repo = repo();
        let root = repo.0.join("repo");
        std::fs::write(root.join(".gitignore"), ".env\n").unwrap();
        commit_all(&root, "ignore");
        std::fs::write(root.join(".env"), "x\n").unwrap();
        std::fs::write(root.join(".worktreeinclude"), ".env\n").unwrap();
        let marker = repo.0.join("filter-ran");
        let script = repo.0.join("clean.sh");
        marker_script(&script, &marker, "cat");
        std::fs::write(root.join(".git/info/attributes"), "* filter=mark\n").unwrap();
        git_checked(
            &root,
            &["config", "filter.mark.clean", script.to_str().unwrap()],
        )
        .unwrap();
        assert_eq!(worktree_include_candidates(&root).unwrap(), [".env"]);
        assert!(!marker.exists());
    }

    #[test]
    fn only_an_unused_worktree_that_holds_nothing_of_its_own_can_go() {
        let repo = repo();
        let root = repo.0.join("repo");
        std::fs::write(
            root.join(".gitignore"),
            "node_modules\n.env*\ndata\ncache\n",
        )
        .unwrap();
        commit_all(&root, "ignore");
        std::fs::write(root.join(".env"), "A=1").unwrap();
        let conn = rusqlite::Connection::open_in_memory().unwrap();
        conn.execute_batch(
            "CREATE TABLE sessions (id TEXT, cwd TEXT, worktree_cwd TEXT, worktree_removed INTEGER, updated_at INTEGER)",
        )
        .unwrap();
        crate::automations::ensure_tables(&conn).unwrap();
        let make = |name: &str| {
            let tree = create(&root, name, "main", false, None).unwrap();
            PathBuf::from(tree.path)
        };
        let far = i64::MAX;
        let keep = |path: &Path| {
            unused(&conn, &root, far, None)
                .unwrap()
                .into_iter()
                .find(|tree| same_path(Path::new(&tree.path), path))
                .unwrap()
                .keep
        };

        // Made again by a tool, or the same as in the main folder.
        let clean = make("clean");
        std::fs::create_dir_all(clean.join("node_modules/a")).unwrap();
        std::fs::write(clean.join("node_modules/a/i.js"), "1").unwrap();
        std::fs::create_dir_all(clean.join("cache")).unwrap();
        std::fs::write(clean.join("cache/CACHEDIR.TAG"), "x").unwrap();
        std::fs::write(clean.join(".env"), "A=1").unwrap();
        assert_eq!(keep(&clean), None);
        // Its commits stay on their branch.
        std::fs::write(clean.join("b.txt"), "b").unwrap();
        commit_all(&clean, "work");
        assert_eq!(keep(&clean), None);

        for (name, file) in [
            ("new", "new.txt"),
            ("env", ".env"),
            ("own", ".env.local"),
            ("data", "data/a"),
        ] {
            let path = make(name);
            let file = path.join(file);
            std::fs::create_dir_all(file.parent().unwrap()).unwrap();
            std::fs::write(file, "only here").unwrap();
            assert!(keep(&path).is_some(), "{name}");
        }
        let edited = make("edited");
        std::fs::write(edited.join(".gitignore"), "x").unwrap();
        assert!(keep(&edited).is_some());
        let detached = make("detached");
        git_checked(&detached, &["checkout", "--detach"]).unwrap();
        assert!(keep(&detached).is_some());
        let locked = make("locked");
        git_checked(&root, &["worktree", "lock", &path_to_js(&locked)]).unwrap();
        assert!(keep(&locked).is_some());

        // Just made, so it was used; and a chat counts as use too.
        assert_eq!(unused(&conn, &root, 1_000, None).unwrap(), []);
        let now = git_used_at(&clean).unwrap() + 60_000;
        let names = |before: i64| {
            unused(&conn, &root, before, None)
                .unwrap()
                .into_iter()
                .map(|tree| tree.branch.unwrap_or_default())
                .collect::<Vec<_>>()
        };
        assert!(names(now).contains(&"clean".to_string()));
        conn.execute(
            "INSERT INTO sessions VALUES ('s', ?1, NULL, 0, ?2)",
            rusqlite::params![path_to_js(&clean), now + 1],
        )
        .unwrap();
        assert!(!names(now).contains(&"clean".to_string()));

        // A task that works in it keeps it, also when it is off.
        assert_eq!(keep(&clean), None);
        let task = |folder: &str| {
            conn.execute(
                "INSERT OR REPLACE INTO automations VALUES ('t', ?1, 0, 0, 0)",
                [folder],
            )
            .unwrap();
        };
        let with = |cwd: &Path| {
            serde_json::json!({ "cwd": path_to_js(&root), "worktreeCwd": path_to_js(cwd) })
                .to_string()
        };
        task(&with(&clean.join("packages")));
        assert!(keep(&clean).unwrap().contains("task"));
        task(&with(&root));
        assert_eq!(keep(&clean), None);
        task("not json");
        assert!(keep(&clean).is_some());
        conn.execute("DELETE FROM automations", []).unwrap();

        let elsewhere = repo.0.join("mine");
        git_checked(
            &root,
            &["worktree", "add", "-b", "mine", &path_to_js(&elsewhere)],
        )
        .unwrap();
        let all = unused(&conn, &root, far, None).unwrap();
        let ours = |name: &str| {
            all.iter()
                .find(|tree| tree.branch.as_deref() == Some(name))
                .unwrap()
                .ours
        };
        assert!(ours("clean") && !ours("mine"));
    }

    #[test]
    fn what_came_after_the_search_stops_the_removal() {
        let repo = repo();
        let root = repo.0.join("repo");
        std::fs::write(root.join(".gitignore"), ".env\nnode_modules\n").unwrap();
        commit_all(&root, "ignore");
        let tree = create(&root, "late", "main", false, None).unwrap();
        let path = Path::new(&tree.path);
        std::fs::create_dir_all(path.join("node_modules")).unwrap();
        std::fs::write(path.join("node_modules/a.js"), "1").unwrap();
        assert_eq!(only_here(&root, path), None);
        std::fs::write(path.join(".env"), "KEY=only-here").unwrap();
        assert!(check_removal(&root, path, false, false)
            .unwrap_err()
            .contains(".env"));
        assert!(remove(&root, path, false).unwrap_err().contains(".env"));
        assert!(path.join(".env").exists());
        // The person was asked about all that is in it.
        check_removal(&root, path, true, false).unwrap();
        std::fs::remove_file(path.join(".env")).unwrap();
        remove(&root, path, false).unwrap();
        assert!(!path.exists());
    }

    #[test]
    fn what_lies_in_a_folder_named_as_a_build_keeps_the_worktree() {
        let repo = repo();
        let root = repo.0.join("repo");
        std::fs::write(root.join(".gitignore"), "dist\nbuild\nout\n").unwrap();
        std::fs::write(root.join("package.json"), "{}").unwrap();
        commit_all(&root, "app");
        for folder in ["dist", "build", "out"] {
            let tree = create(&root, folder, "main", false, None).unwrap();
            let path = Path::new(&tree.path);
            std::fs::create_dir_all(path.join(folder)).unwrap();
            std::fs::write(path.join(folder).join("notes.md"), "mine").unwrap();
            assert!(only_here(&root, path).unwrap().contains(folder));
        }
    }

    #[test]
    fn an_edit_that_git_was_told_not_to_see_keeps_the_worktree() {
        let repo = repo();
        let root = repo.0.join("repo");
        std::fs::write(root.join("config"), "shared").unwrap();
        commit_all(&root, "config");
        for (name, on, off) in [
            ("skip", "--skip-worktree", "--no-skip-worktree"),
            ("assume", "--assume-unchanged", "--no-assume-unchanged"),
        ] {
            let tree = create(&root, name, "main", false, None).unwrap();
            let path = Path::new(&tree.path);
            git_checked(path, &["update-index", on, "config"]).unwrap();
            std::fs::write(path.join("config"), "mine").unwrap();
            assert!(remove(&root, path, false).unwrap_err().contains("config"));
            assert!(path.join("config").exists());
            std::fs::write(path.join("config"), "shared").unwrap();
            git_checked(path, &["update-index", off, "config"]).unwrap();
            assert_eq!(only_here(&root, path), None, "{name}");
        }
        // A sparse checkout leaves such files out: nothing of them is here.
        let tree = create(&root, "sparse", "main", false, None).unwrap();
        let path = Path::new(&tree.path);
        git_checked(path, &["update-index", "--skip-worktree", "config"]).unwrap();
        std::fs::remove_file(path.join("config")).unwrap();
        assert_eq!(only_here(&root, path), None);
    }

    // Security fix R6: `list` matches git's English message.
    #[test]
    fn worktree_git_reads_messages_in_english() {
        let command = git_command(Path::new("/"), &["worktree", "list"]);
        let envs: Vec<_> = command.get_envs().collect();
        assert!(envs.contains(&(
            std::ffi::OsStr::new("LC_ALL"),
            Some(std::ffi::OsStr::new("C"))
        )));
        assert!(envs.contains(&(
            std::ffi::OsStr::new("LANGUAGE"),
            Some(std::ffi::OsStr::new(""))
        )));
    }

    #[test]
    fn removal_preflight_runs_no_clean_filter_the_repository_names() {
        // Security fix X2: `check_removal` ran `status` through plain git,
        // which ran a clean filter named in `.git/info/attributes`.
        let repo = repo();
        let root = repo.0.join("repo");
        std::fs::write(root.join("a.txt"), "one\n").unwrap();
        commit_all(&root, "a");
        let tree = create(&root, "feature/x2", "main", false, None).unwrap();
        let path = Path::new(&tree.path);
        let marker = repo.0.join("clean-ran");
        git_checked(
            &root,
            &[
                "config",
                "filter.mark.clean",
                &format!("touch '{}'; cat", marker.display()),
            ],
        )
        .unwrap();
        std::fs::create_dir_all(root.join(".git/info")).unwrap();
        std::fs::write(root.join(".git/info/attributes"), "* filter=mark\n").unwrap();
        // Same content, new time: git has to read the file again.
        std::thread::sleep(std::time::Duration::from_millis(1100));
        std::fs::write(path.join("a.txt"), "one\n").unwrap();
        check_removal(&root, path, false, false).unwrap();
        assert!(!marker.exists(), "the removal preflight ran a clean filter");
        // Control: the same status through plain git runs it.
        git(path, &["status", "--porcelain", "--untracked-files=normal"]).unwrap();
        assert!(marker.exists(), "the control did not run the clean filter");
    }

    #[test]
    fn branch_cleanup_runs_no_reference_transaction_hook() {
        // Security fix X2: `branch -D` ran `reference-transaction`.
        let repo = repo();
        let root = repo.0.join("repo");
        for branch in ["fibril/orch-x2", "fibril/orch-control", "feature/x2"] {
            git_checked(&root, &["branch", branch]).unwrap();
        }
        let marker = repo.0.join("hook-ran");
        marker_script(
            &root.join(".git/hooks/reference-transaction"),
            &marker,
            "exit 0",
        );
        remove_orchestration_branch(&root, "fibril/orch-x2").unwrap();
        delete_branch(&root, "feature/x2").unwrap();
        assert!(!marker.exists(), "branch cleanup ran a repository hook");
        for branch in ["fibril/orch-x2", "feature/x2"] {
            assert!(git(
                &root,
                &["rev-parse", "--verify", &format!("refs/heads/{branch}")]
            )
            .is_err());
        }
        // Control: plain `branch -D` runs the hook.
        git(&root, &["branch", "-D", "fibril/orch-control"]).unwrap();
        assert!(marker.exists(), "the control did not run the hook");
    }
}
