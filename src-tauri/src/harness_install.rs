//! Installs an agent's program the way its own page says to in a terminal,
//! without one: the page's installer is downloaded, run as this user, and
//! what it prints is passed on line by line.

use std::collections::HashMap;
use std::io::Read;
use std::process::{Command, Stdio};
use std::sync::{mpsc, Arc, Mutex};
use std::thread;
use std::time::Duration;

use serde::Serialize;
use tauri::{AppHandle, Emitter};

use crate::harness::{
    forget_login_shell_env, installed_binary, prepare_child, spawn_managed, terminate,
};

const INSTALL_TIMEOUT: Duration = Duration::from_secs(15 * 60);
const EVENT: &str = "harness-install";

/// One program's own installer. Only these can be run: the page names an
/// agent, never an address or a command.
#[derive(Debug, PartialEq)]
struct Installer {
    /// For macOS and Linux, with the shell its page pipes it into.
    unix: (&'static str, &'static str),
    /// For Windows, run by PowerShell.
    windows: Option<&'static str>,
}

fn installer(provider: &str) -> Option<Installer> {
    let (unix, windows) = match provider {
        // code.claude.com/docs/en/setup
        "claude" => (
            ("https://claude.ai/install.sh", "bash"),
            Some("https://claude.ai/install.ps1"),
        ),
        // github.com/openai/codex, "Installing and running Codex CLI"
        "codex" => (
            ("https://chatgpt.com/codex/install.sh", "sh"),
            Some("https://chatgpt.com/codex/install.ps1"),
        ),
        // github.com/earendil-works/pi, docs/quickstart.md
        "pi" => (
            ("https://pi.dev/install.sh", "sh"),
            Some("https://pi.dev/install.ps1"),
        ),
        // github.com/sst/opencode, README
        "opencode" => (("https://opencode.ai/v2/install", "bash"), None),
        "grok" => (("https://x.ai/cli/install.sh", "bash"), None),
        "omp" => (("https://omp.sh/install", "sh"), None),
        "fx" => (("https://fx.sh/setup.sh", "bash"), None),
        "devin" => (
            ("https://cli.devin.ai/install.sh", "bash"),
            Some("https://static.devin.ai/cli/setup.ps1"),
        ),
        _ => return None,
    };
    Some(Installer { unix, windows })
}

/// Downloads all of it before anything runs. Piped, a download that breaks
/// off runs as far as it came, and one that fails ends as a success.
const UNIX_SCRIPT: &str = r#"set -eu
file=$(mktemp "${TMPDIR:-/tmp}/fibril-install.XXXXXX")
trap 'rm -f "$file"' EXIT
curl -fsSL --proto '=https' --proto-redir '=https' -o "$file" "$1"
"$2" "$file"
"#;

fn install_command(installer: &Installer) -> Result<Command, String> {
    let mut cmd;
    if cfg!(windows) {
        let url = installer
            .windows
            .ok_or("There is no installer for Windows. Its own site says how to install it.")?;
        cmd = Command::new("powershell");
        cmd.args([
            "-NoProfile",
            "-ExecutionPolicy",
            "ByPass",
            "-Command",
            &format!("$ErrorActionPreference='Stop'; irm {url} | iex"),
        ]);
    } else {
        cmd = Command::new("/bin/sh");
        cmd.args([
            "-c",
            UNIX_SCRIPT,
            "fibril-install",
            installer.unix.0,
            installer.unix.1,
        ]);
    }
    // Codex's installer asks on the terminal unless it is told not to.
    cmd.env("CODEX_NON_INTERACTIVE", "1");
    cmd.stdin(Stdio::null())
        .stdout(Stdio::piped())
        .stderr(Stdio::piped());
    Ok(cmd)
}

#[derive(Clone, Serialize)]
struct InstallLine {
    provider: String,
    line: String,
}

/// Installs under way, by agent. `None` until its program has started.
static RUNNING: Mutex<Option<HashMap<String, Option<u32>>>> = Mutex::new(None);

fn begin(provider: &str) -> bool {
    let mut running = RUNNING.lock().unwrap_or_else(|e| e.into_inner());
    let running = running.get_or_insert_with(HashMap::new);
    if running.contains_key(provider) {
        return false;
    }
    running.insert(provider.to_string(), None);
    true
}

fn started(provider: &str, pid: u32) {
    let mut running = RUNNING.lock().unwrap_or_else(|e| e.into_inner());
    if let Some(entry) = running.as_mut().and_then(|all| all.get_mut(provider)) {
        *entry = Some(pid);
    }
}

fn ended(provider: &str) {
    let mut running = RUNNING.lock().unwrap_or_else(|e| e.into_inner());
    if let Some(all) = running.as_mut() {
        all.remove(provider);
    }
}

#[tauri::command]
pub async fn harness_install(app: AppHandle, provider: String) -> Result<(), String> {
    let installer = installer(&provider).ok_or_else(|| format!("No installer for: {provider}"))?;
    if !begin(&provider) {
        return Err("It is being installed already.".into());
    }
    let name = provider.clone();
    let done = tauri::async_runtime::spawn_blocking(move || {
        let mut cmd = install_command(&installer)?;
        prepare_child(&mut cmd, "installer");
        run_lines(
            &mut cmd,
            INSTALL_TIMEOUT,
            |pid| started(&name, pid),
            |line| {
                let _ = app.emit(
                    EVENT,
                    InstallLine {
                        provider: name.clone(),
                        line,
                    },
                );
            },
        )?;
        // It may have put a folder on the PATH that was read before.
        forget_login_shell_env();
        match installed_binary(&name) {
            Some(_) => Ok(()),
            None => Err("The installer finished, but the program was not found afterwards.".into()),
        }
    })
    .await
    .map_err(|e| e.to_string());
    ended(&provider);
    done?
}

#[tauri::command]
pub fn harness_install_cancel(provider: String) {
    let running = RUNNING.lock().unwrap_or_else(|e| e.into_inner());
    if let Some(Some(pid)) = running.as_ref().and_then(|all| all.get(&provider)) {
        terminate(*pid);
    }
}

/// Runs `cmd` and hands on each line of either stream as it comes. Fails with
/// the last thing said when the program does: on its error stream, if it used
/// that one. The two streams are read apart, so neither is known to be last.
fn run_lines(
    cmd: &mut Command,
    timeout: Duration,
    on_start: impl FnOnce(u32),
    mut on_line: impl FnMut(String),
) -> Result<(), String> {
    let mut child =
        spawn_managed(cmd).map_err(|e| format!("The installer could not start: {e}"))?;
    let pid = child.id();
    on_start(pid);
    let (tx, rx) = mpsc::channel::<(bool, String)>();
    let streams: [(bool, Option<Box<dyn Read + Send>>); 2] = [
        (false, child.stdout.take().map(|s| Box::new(s) as _)),
        (true, child.stderr.take().map(|s| Box::new(s) as _)),
    ];
    for (is_error, stream) in streams {
        let Some(stream) = stream else { continue };
        let tx = tx.clone();
        thread::spawn(move || read_lines(stream, |line| tx.send((is_error, line)).is_ok()));
    }
    drop(tx);
    let status = Arc::new(Mutex::new(None));
    let waiter = {
        let status = status.clone();
        let (done_tx, done_rx) = mpsc::channel::<()>();
        thread::spawn(move || {
            *status.lock().unwrap_or_else(|e| e.into_inner()) = child.wait().ok();
            let _ = done_tx.send(());
        });
        done_rx
    };
    let end = std::time::Instant::now() + timeout;
    let mut last = String::new();
    let mut last_error = String::new();
    let mut take = |(is_error, line): (bool, String)| {
        if is_error {
            last_error.clone_from(&line);
        } else {
            last.clone_from(&line);
        }
        on_line(line);
    };
    loop {
        while let Ok(line) = rx.try_recv() {
            take(line);
        }
        match waiter.recv_timeout(Duration::from_millis(100)) {
            Err(mpsc::RecvTimeoutError::Timeout) if std::time::Instant::now() < end => {}
            Err(mpsc::RecvTimeoutError::Timeout) => {
                terminate(pid);
                return Err("The installer took too long and was stopped.".into());
            }
            _ => break,
        }
    }
    // What it said last can still be on its way. Something it left running
    // may hold the stream open, so this does not wait for its end.
    while let Ok(line) = rx.recv_timeout(Duration::from_millis(300)) {
        take(line);
    }
    let status = status.lock().unwrap_or_else(|e| e.into_inner()).take();
    if status.is_some_and(|status| status.success()) {
        return Ok(());
    }
    if !last_error.is_empty() {
        return Err(last_error);
    }
    Err(if last.is_empty() {
        "The installer stopped without saying why.".into()
    } else {
        last
    })
}

/// Lines as a person would read them: a progress bar redraws its line with a
/// carriage return. Colours, and lines that are only drawn, are left out.
fn read_lines(mut stream: impl Read, mut keep: impl FnMut(String) -> bool) {
    let mut line: Vec<u8> = Vec::new();
    let mut buffer = [0u8; 4096];
    loop {
        let n = match stream.read(&mut buffer) {
            Ok(0) | Err(_) => break,
            Ok(n) => n,
        };
        for byte in &buffer[..n] {
            if matches!(byte, b'\n' | b'\r') {
                if !hand_on(&mut line, &mut keep) {
                    return;
                }
            } else if line.len() < 4096 {
                line.push(*byte);
            }
        }
    }
    hand_on(&mut line, &mut keep);
}

fn hand_on(line: &mut Vec<u8>, keep: &mut impl FnMut(String) -> bool) -> bool {
    let text = plain(&String::from_utf8_lossy(line));
    line.clear();
    !text.contains(char::is_alphanumeric) || keep(text)
}

fn plain(text: &str) -> String {
    let mut out = String::with_capacity(text.len());
    let mut chars = text.chars().peekable();
    while let Some(c) = chars.next() {
        if c == '\u{1b}' {
            if chars.next_if_eq(&'[').is_some() {
                for c in chars.by_ref() {
                    if ('@'..='~').contains(&c) {
                        break;
                    }
                }
            } else {
                chars.next();
            }
        } else if !c.is_control() {
            out.push(c);
        }
    }
    out.trim().to_string()
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn installs_only_what_it_knows_and_only_over_https() {
        for id in [
            "claude", "codex", "pi", "opencode", "grok", "omp", "fx", "devin",
        ] {
            let one = installer(id).unwrap();
            assert!(one.unix.0.starts_with("https://"), "{id}");
            assert!(matches!(one.unix.1, "sh" | "bash"), "{id}");
            assert!(
                one.windows.is_none_or(|url| url.starts_with("https://")),
                "{id}"
            );
        }
        assert_eq!(installer("https://evil.example/x.sh"), None);
        assert_eq!(installer("acp"), None);
    }

    #[test]
    fn reads_a_progress_bar_and_colours_as_plain_lines() {
        let mut lines = Vec::new();
        read_lines(
            &b"\x1b[32mDownloading\x1b[0m\n 10%\r 60%\r100%\n\xe2\x96\x88 \xe2\x96\x88\ndone"[..],
            |line| {
                lines.push(line);
                true
            },
        );
        assert_eq!(lines, ["Downloading", "10%", "60%", "100%", "done"]);
    }

    #[cfg(unix)]
    fn sh(script: &str) -> (Result<(), String>, Vec<String>) {
        let mut cmd = Command::new("/bin/sh");
        cmd.args(["-c", script])
            .stdin(Stdio::null())
            .stdout(Stdio::piped())
            .stderr(Stdio::piped());
        let mut lines = Vec::new();
        let end = run_lines(
            &mut cmd,
            Duration::from_secs(10),
            |_| (),
            |line| lines.push(line),
        );
        (end, lines)
    }

    #[cfg(unix)]
    #[test]
    fn passes_on_what_is_said_and_fails_with_the_last_of_it() {
        assert_eq!(
            sh("echo one; echo two"),
            (Ok(()), vec!["one".into(), "two".into()])
        );
        assert_eq!(
            sh("echo one; echo no space left >&2; exit 3").0,
            Err("no space left".into())
        );
        assert!(sh("exit 1").0.unwrap_err().contains("without saying why"));
        // Two streams have no order between them.
        assert_eq!(
            sh("echo no space left >&2; sleep 0.3; echo one; exit 3").0,
            Err("no space left".into())
        );
        assert_eq!(sh("echo one; exit 3").0, Err("one".into()));
    }

    #[cfg(unix)]
    #[test]
    fn stops_an_installer_that_takes_too_long() {
        let mut cmd = Command::new("/bin/sh");
        cmd.args(["-c", "sleep 30"])
            .stdout(Stdio::piped())
            .stderr(Stdio::piped());
        let start = std::time::Instant::now();
        let end = run_lines(&mut cmd, Duration::from_millis(200), |_| (), |_| ());
        assert!(end.unwrap_err().contains("too long"));
        assert!(start.elapsed() < Duration::from_secs(5));
    }

    /// Piped into a shell, a refused download would end as a success.
    #[cfg(unix)]
    #[test]
    fn a_download_that_fails_is_a_failure() {
        let mut cmd = Command::new("/bin/sh");
        cmd.args(["-c", UNIX_SCRIPT, "t", "https://127.0.0.1:9/none", "sh"])
            .stdout(Stdio::piped())
            .stderr(Stdio::piped());
        assert!(run_lines(&mut cmd, Duration::from_secs(20), |_| (), |_| ()).is_err());
    }

    #[test]
    fn one_install_of_a_program_at_a_time() {
        assert!(begin("test-one"));
        assert!(!begin("test-one"));
        ended("test-one");
        assert!(begin("test-one"));
        ended("test-one");
    }

    /// The real installers, over the network. Give it an empty home:
    /// `HOME=$(mktemp -d) FIBRIL_INSTALL=claude,codex cargo test real_installers -- --ignored --nocapture`
    #[test]
    #[ignore = "downloads and installs programs"]
    fn real_installers() {
        for id in std::env::var("FIBRIL_INSTALL").unwrap().split(',') {
            let mut cmd = install_command(&installer(id).unwrap()).unwrap();
            prepare_child(&mut cmd, "installer");
            let start = std::time::Instant::now();
            let end = run_lines(
                &mut cmd,
                INSTALL_TIMEOUT,
                |_| (),
                |line| println!("{id}: {line}"),
            );
            forget_login_shell_env();
            println!(
                "{id}: {end:?} {:?} {:?}",
                start.elapsed(),
                installed_binary(id)
            );
            assert!(end.is_ok() && installed_binary(id).is_some(), "{id}");
        }
    }
}
