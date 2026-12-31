use crate::ssh_askpass::Askpass;
use base64::Engine as _;
use serde::{Deserialize, Serialize};
use std::collections::{HashMap, HashSet};
use std::io::{Read, Write};
use std::net::{TcpListener, TcpStream};
use std::process::{Child, Command, Stdio};
use std::sync::{
    atomic::{AtomicBool, Ordering},
    Arc, Mutex, PoisonError,
};
use std::time::{Duration, Instant};

#[derive(Clone, Debug, Deserialize, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct SshTarget {
    pub target: String,
    pub port: Option<u16>,
    pub remote_port: u16,
    /// What the machine turned out to be when it was set up.
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub platform: Option<HostPlatform>,
}

pub fn validate_target(target: &str, port: Option<u16>) -> Result<String, String> {
    let target = target.trim();
    if target.is_empty()
        || target.len() > 255
        || target.starts_with('-')
        || port == Some(0)
        || !target
            .bytes()
            .all(|b| b.is_ascii_alphanumeric() || b"._-@:[ ]".contains(&b) && b != b' ')
        || target.matches('@').count() > 1
        || target.starts_with('@')
        || target.ends_with('@')
    {
        return Err(
            "Enter an SSH hostname or alias, such as user@my-mac-mini, and a valid port.".into(),
        );
    }
    Ok(target.into())
}

#[derive(Clone, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct Prompt {
    pub id: String,
    pub message: String,
    pub confirm: bool,
}
#[derive(Clone, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct JobView {
    pub id: String,
    pub message: String,
    pub prompt: Option<Prompt>,
    /// The server's own words while SSH waits, when they name a page to open.
    pub page: Option<String>,
    pub done: bool,
    pub error: Option<String>,
    pub machine: Option<crate::remote::Machine>,
}
struct JobData {
    view: JobView,
    answer: Option<String>,
    /// The questions answered with a password or passphrase, and the answers.
    /// A machine behind another one asks for two.
    given: HashMap<String, String>,
    /// The one a connection let us in with. Setting up a machine takes several
    /// connections, and nobody should type it for each. Gone with the setup.
    accepted: HashMap<String, String>,
    /// It was used for the connection being made, so it is not tried twice.
    reused: HashSet<String>,
    /// The machine has let us in once.
    through: bool,
}
pub struct Job {
    inner: Mutex<JobData>,
    pub cancelled: AtomicBool,
}
impl Job {
    pub fn new() -> Arc<Self> {
        Arc::new(Self {
            inner: Mutex::new(JobData {
                view: JobView {
                    id: uuid::Uuid::new_v4().to_string(),
                    message: "Connecting to SSH and setting up the host program…".into(),
                    prompt: None,
                    page: None,
                    done: false,
                    error: None,
                    machine: None,
                },
                answer: None,
                given: HashMap::new(),
                accepted: HashMap::new(),
                reused: HashSet::new(),
                through: false,
            }),
            cancelled: AtomicBool::new(false),
        })
    }
    pub fn view(&self) -> JobView {
        self.inner.lock().unwrap().view.clone()
    }
    pub fn message(&self, text: &str) {
        self.inner.lock().unwrap().view.message = text.into();
    }
    pub fn complete(&self, action: impl FnOnce() -> Result<crate::remote::Machine, String>) {
        let mut inner = self.inner.lock().unwrap();
        let result = if self.cancelled.load(Ordering::Relaxed) {
            Err("Connection cancelled".into())
        } else {
            action()
        };
        inner.view.done = true;
        inner.view.prompt = None;
        inner.view.page = None;
        inner.answer = None;
        inner.given.clear();
        inner.accepted.clear();
        match result {
            Ok(machine) => {
                inner.view.message = "Connected".into();
                inner.view.machine = Some(machine);
            }
            Err(error) => inner.view.error = Some(error),
        }
    }
    pub fn cancel(&self) {
        let inner = self.inner.lock().unwrap();
        if !inner.view.done {
            self.cancelled.store(true, Ordering::Relaxed);
        }
    }
    pub fn answer(&self, id: &str, answer: String) -> Result<(), String> {
        let mut inner = self.inner.lock().map_err(|_| "SSH prompt is unavailable")?;
        let prompt = inner
            .view
            .prompt
            .as_ref()
            .filter(|p| p.id == id)
            .ok_or("This SSH prompt has expired")?;
        if answer.len() > 8192
            || answer.contains(['\n', '\r', '\0'])
            || (prompt.confirm && answer != "yes" && answer != "no")
        {
            return Err("Invalid SSH prompt response".into());
        }
        inner.answer = Some(answer);
        Ok(())
    }
    /// The machine let us in, so what was typed for it is right.
    fn signed_in(&self) {
        let mut inner = self.inner.lock().unwrap();
        let given = std::mem::take(&mut inner.given);
        inner.accepted.extend(given);
        inner.reused.clear();
        inner.through = true;
        inner.view.page = None;
    }
    /// All that SSH has written about the connection so far.
    fn heard(&self, said: &str) {
        let mut inner = self.inner.lock().unwrap();
        if !inner.through && !inner.view.done {
            inner.view.page = page_in(said);
        }
    }
    fn prompt(&self, message: String, confirm: bool) -> Option<String> {
        let deadline = Instant::now() + Duration::from_secs(120);
        let question = message.clone();
        {
            let mut inner = self.inner.lock().unwrap();
            if !confirm && !inner.reused.contains(&message) {
                if let Some(answer) = inner.accepted.get(&message).cloned() {
                    inner.reused.insert(message);
                    return Some(answer);
                }
            }
            inner.answer = None;
            inner.view.prompt = Some(Prompt {
                id: uuid::Uuid::new_v4().to_string(),
                message,
                confirm,
            });
        }
        loop {
            let mut inner = self.inner.lock().unwrap();
            if self.cancelled.load(Ordering::Relaxed)
                || Instant::now() >= deadline
                || inner.view.done
            {
                inner.view.prompt = None;
                inner.answer = None;
                return None;
            }
            if let Some(answer) = inner.answer.take() {
                inner.view.prompt = None;
                if !confirm {
                    inner.given.insert(question, answer.clone());
                }
                return Some(answer);
            }
            drop(inner);
            std::thread::sleep(Duration::from_millis(50));
        }
    }
    pub fn askpass(self: &Arc<Self>) -> Result<Askpass, String> {
        let job = self.clone();
        Askpass::start(move |message, confirm| job.prompt(message, confirm))
    }
}

/// What a server says before it lets someone in, when that names a page to
/// open. Tailscale's check does this, and SSH waits until it was done.
fn page_in(said: &str) -> Option<String> {
    let lines: Vec<String> = said
        .lines()
        .map(|line| line.chars().filter(|c| !c.is_control()).collect::<String>())
        .map(|line| line.trim().trim_start_matches('#').trim().to_string())
        .filter(|line| !line.is_empty())
        .collect();
    let text = lines.join("\n");
    (text.contains("https://") && !text.contains("Authentication checked"))
        .then(|| text.chars().take(1000).collect())
}

/// SSH reached the machine, and nothing there answered at the program's port.
fn nobody_there(said: &str) -> bool {
    said.contains("open failed")
}

/// The port here that was meant for this connection went to another program.
fn lost_port(said: &str, port: u16) -> bool {
    let lost = format!("cannot listen to port: {port}");
    said.lines().any(|line| line.trim_end().ends_with(&lost))
}

/// How long SSH may take to reach a machine. On the way through another one,
/// that is also the time a person has to look at the key of the one in between
/// and to type its password, up to two minutes for each.
fn connect_seconds(interactive: bool, config: &str) -> u32 {
    let through = config
        .lines()
        .filter_map(|line| line.split_once(' '))
        .any(|(word, value)| matches!(word, "proxyjump" | "proxycommand") && value != "none");
    if interactive && through {
        300
    } else {
        15
    }
}

fn ssh() -> Command {
    #[allow(unused_mut)]
    let mut command = Command::new("ssh");
    #[cfg(windows)]
    {
        use std::os::windows::process::CommandExt;
        command.creation_flags(0x08000000);
    }
    command
}

/// What the person's SSH config says for this machine. Connects to nothing.
fn config_of(target: &SshTarget) -> String {
    let mut command = ssh();
    command.arg("-G");
    if let Some(port) = target.port {
        command.args(["-p", &port.to_string()]);
    }
    command
        .args(["--", &target.target])
        .stdin(Stdio::null())
        .stderr(Stdio::null())
        .output()
        .map(|output| String::from_utf8_lossy(&output.stdout).into_owned())
        .unwrap_or_default()
}

fn command(target: &SshTarget, interactive: bool) -> Command {
    let mut command = ssh();
    let config = if interactive {
        config_of(target)
    } else {
        String::new()
    };
    let timeout = format!("ConnectTimeout={}", connect_seconds(interactive, &config));
    command.args(["-T", "-o", &timeout]);
    command.args([
        "-o",
        "ConnectionAttempts=1",
        "-o",
        "ServerAliveInterval=15",
        "-o",
        "ServerAliveCountMax=3",
        "-o",
        "ForwardAgent=no",
        "-o",
        "ForwardX11=no",
        "-o",
        "ControlMaster=no",
        "-o",
        "ControlPath=none",
        "-o",
        "PermitLocalCommand=no",
        // Someone's config may start tmux on this machine, for instance.
        "-o",
        "RemoteCommand=none",
        "-o",
        "StrictHostKeyChecking=ask",
        "-o",
        "NumberOfPasswordPrompts=3",
        "-o",
        "ForkAfterAuthentication=no",
    ]);
    command.args([
        "-o",
        if interactive {
            "BatchMode=no"
        } else {
            "BatchMode=yes"
        },
    ]);
    if let Some(port) = target.port {
        command.args(["-p", &port.to_string()]);
    }
    command
        .env("LC_ALL", "C")
        .stdin(Stdio::piped())
        .stdout(Stdio::piped())
        .stderr(Stdio::piped());
    command
}

/// A person's own shell in a folder there. SSH asks for a password in the
/// terminal itself, and their SSH config applies as in any other terminal.
pub fn shell_args(target: &SshTarget, folder: &str) -> Vec<String> {
    let on_windows = folder.as_bytes().get(1) == Some(&b':');
    let start = if on_windows {
        format!("cmd.exe /k cd /d \"{}\"", folder.replace('/', "\\"))
    } else {
        // Login shells differ in how they read a command, and `sh` is on each machine.
        let inside = format!(
            "cd {} ; exec \"${{SHELL:-/bin/sh}}\" -l",
            shell_quote(folder)
        );
        format!("exec /bin/sh -c {}", shell_quote(&inside))
    };
    let mut args: Vec<String> = [
        "-t",
        "-o",
        "ServerAliveInterval=15",
        "-o",
        "ServerAliveCountMax=3",
        "-o",
        "ClearAllForwardings=yes",
        "-o",
        "RemoteCommand=none",
    ]
    .map(String::from)
    .to_vec();
    if let Some(port) = target.port {
        args.extend(["-p".into(), port.to_string()]);
    }
    args.extend(["--".into(), target.target.clone(), start]);
    args
}

fn capture(
    mut reader: impl Read + Send + 'static,
    heard: impl Fn(&str) + Send + 'static,
) -> std::thread::JoinHandle<Vec<u8>> {
    std::thread::spawn(move || {
        let mut output = Vec::new();
        let mut buffer = [0; 4096];
        while let Ok(count) = reader.read(&mut buffer) {
            if count == 0 {
                break;
            }
            let remaining = (64 * 1024usize).saturating_sub(output.len());
            output.extend_from_slice(&buffer[..count.min(remaining)]);
            heard(&String::from_utf8_lossy(&output));
        }
        output
    })
}

#[derive(Clone, Copy, Debug, Deserialize, PartialEq, Eq, Serialize)]
#[serde(rename_all = "lowercase")]
pub enum HostPlatform {
    Unix,
    Windows,
}

const PLATFORM_PROBE: &[&str] = &["echo", "FIBRIL_PLATFORM", "$env:OS", "%OS%", "$OS"];

fn parse_platform(output: &str) -> Result<HostPlatform, String> {
    let marker = output
        .rsplit_once("FIBRIL_PLATFORM")
        .ok_or("Could not identify the remote shell. Use cmd.exe, PowerShell, or a Unix shell.")?
        .1;
    Ok(
        if marker
            .split_whitespace()
            .any(|word| word.eq_ignore_ascii_case("Windows_NT"))
        {
            HostPlatform::Windows
        } else {
            HostPlatform::Unix
        },
    )
}

pub fn detect_platform(
    target: &SshTarget,
    job: &Arc<Job>,
    askpass: &Askpass,
) -> Result<HostPlatform, String> {
    job.message("Checking the remote machine…");
    let output = run_remote_command(
        target,
        String::new(),
        job,
        askpass,
        command(target, true),
        PLATFORM_PROBE,
    )?;
    parse_platform(&output)
}

fn powershell_encoded(script: &str) -> String {
    let bytes: Vec<u8> = script.encode_utf16().flat_map(u16::to_le_bytes).collect();
    base64::engine::general_purpose::STANDARD.encode(bytes)
}

/// Keep the remote command below cmd.exe's length limit. The actual script is
/// read from UTF-8 stdin as a single block, rather than evaluated line by line.
fn powershell_reader() -> String {
    // Prefer this shell's built-in modules if the SSH environment inherited
    // PowerShell 7 module paths through an intermediate process.
    powershell_encoded("$env:PSModulePath = $PSHOME + '\\Modules;' + $env:PSModulePath; $ErrorActionPreference = 'Stop'; [Console]::InputEncoding = [Text.UTF8Encoding]::new($false); [Console]::OutputEncoding = [Text.UTF8Encoding]::new($false); try { & ([ScriptBlock]::Create([Console]::In.ReadToEnd())) } catch { [Console]::Error.WriteLine($_.Exception.Message); exit 1 }")
}

pub fn run_script(
    target: &SshTarget,
    platform: HostPlatform,
    script: String,
    job: &Arc<Job>,
    askpass: &Askpass,
) -> Result<String, String> {
    if platform == HostPlatform::Windows {
        let encoded = powershell_reader();
        run_remote_command(
            target,
            script,
            job,
            askpass,
            command(target, true),
            &[
                "powershell.exe",
                "-NoLogo",
                "-NoProfile",
                "-NonInteractive",
                "-EncodedCommand",
                &encoded,
            ],
        )
    } else {
        run_script_with_command(target, script, job, askpass, command(target, true))
    }
}

fn run_script_with_command(
    target: &SshTarget,
    script: String,
    job: &Arc<Job>,
    askpass: &Askpass,
    command: Command,
) -> Result<String, String> {
    run_remote_command(target, script, job, askpass, command, &["sh", "-l", "-s"])
}

fn run_remote_command(
    target: &SshTarget,
    script: String,
    job: &Arc<Job>,
    askpass: &Askpass,
    mut command: Command,
    remote: &[&str],
) -> Result<String, String> {
    if job.cancelled.load(Ordering::Relaxed) {
        return Err("Connection cancelled".into());
    }
    askpass.configure(&mut command)?;
    // The forwards in the person's own config are not for this connection.
    // One that is taken already would end it.
    command.args(["-o", "ClearAllForwardings=yes"]);
    command.args(["--", &target.target]).args(remote);
    let mut child = command
        .spawn()
        .map_err(|e| format!("Could not start OpenSSH: {e}"))?;
    let stdout = capture(child.stdout.take().unwrap(), |_| ());
    let waiting = job.clone();
    let stderr = capture(child.stderr.take().unwrap(), move |said| {
        waiting.heard(said)
    });
    let mut stdin = child.stdin.take().unwrap();
    let writer = std::thread::spawn(move || stdin.write_all(script.as_bytes()));
    let deadline = Instant::now() + Duration::from_secs(300);
    let result = loop {
        if job.cancelled.load(Ordering::Relaxed) || Instant::now() >= deadline {
            let _ = child.kill();
            let _ = child.wait();
            break Err(if job.cancelled.load(Ordering::Relaxed) {
                "Connection cancelled"
            } else {
                "SSH setup timed out. Check the host's network connection and try again."
            }
            .to_string());
        }
        match child.try_wait() {
            Ok(Some(status)) => break Ok(status.success()),
            Ok(None) => std::thread::sleep(Duration::from_millis(50)),
            Err(error) => {
                let _ = child.kill();
                let _ = child.wait();
                break Err(error.to_string());
            }
        }
    };
    let _ = writer.join();
    let output = String::from_utf8_lossy(&stdout.join().unwrap_or_default()).to_string();
    let errors = String::from_utf8_lossy(&stderr.join().unwrap_or_default()).to_string();
    if !result? {
        return Err(format!(
            "SSH setup failed: {}",
            errors.trim().chars().take(4000).collect::<String>()
        ));
    }
    job.signed_in();
    Ok(output)
}

pub fn shell_quote(value: &str) -> String {
    format!("'{}'", value.replace('\'', "'\\''"))
}
fn powershell_quote(value: &str) -> String {
    format!("'{}'", value.replace('\'', "''"))
}

/// The host program as `host/build.mjs` packed it, and its name for itself.
/// `build.rs` puts both in; a build made without them says so when asked.
const HOST_ARCHIVE: &[u8] = include_bytes!(concat!(env!("OUT_DIR"), "/fibril-host.tar.gz"));
pub const HOST_PROGRAM: &str = env!("FIBRIL_HOST_PROGRAM");
/// Where the host listens, on the machine's own loopback address. The same
/// number as in `host/program.ts`.
pub const HOST_PORT: u16 = 17374;

#[derive(Deserialize)]
struct NodeRuntime {
    version: String,
    sha256: std::collections::BTreeMap<String, String>,
}

/// The Node the host runs on: which one, and what its downloads must hash to.
fn node_runtime() -> NodeRuntime {
    serde_json::from_str(include_str!("../../host/node-runtime.json"))
        .expect("host/node-runtime.json is part of the source")
}

pub fn bootstrap_script(platform: HostPlatform) -> Result<String, String> {
    if HOST_ARCHIVE.is_empty() {
        return Err("This build of Fibril was made without the program for other machines. Run `npm run host:build`, then build the app again.".into());
    }
    Ok(fill_bootstrap(
        platform,
        match platform {
            HostPlatform::Unix => include_str!("remote_bootstrap.sh"),
            HostPlatform::Windows => include_str!("remote_bootstrap.ps1"),
        },
        HOST_PROGRAM,
        HOST_ARCHIVE,
    ))
}

fn fill_bootstrap(platform: HostPlatform, template: &str, program: &str, archive: &[u8]) -> String {
    let node = node_runtime();
    let port = HOST_PORT.to_string();
    let archive = base64::engine::general_purpose::STANDARD.encode(archive);
    match platform {
        HostPlatform::Unix => {
            let sums: Vec<String> = node
                .sha256
                .iter()
                .filter(|(target, _)| !target.starts_with("win-"))
                .map(|(target, sum)| format!("    {target}) NODE_SHA256={sum} ;;"))
                .collect();
            // Short lines: some shells read a very long one slowly.
            let lines: Vec<&str> = archive
                .as_bytes()
                .chunks(76)
                .map(|line| std::str::from_utf8(line).unwrap_or_default())
                .collect();
            template
                // include_str! preserves checkout line endings, including Windows CRLF.
                .replace("\r\n", "\n")
                .replace("@@PROGRAM@@", &shell_quote(program))
                .replace("@@NODE@@", &shell_quote(&node.version))
                .replace("@@PORT@@", &port)
                .replace("@@NODE_SHA256@@", &sums.join("\n"))
                .replace("@@ARCHIVE@@", &lines.join("\n"))
        }
        HostPlatform::Windows => {
            let sum =
                |target: &str| powershell_quote(node.sha256.get(target).map_or("", String::as_str));
            template
                .replace("@@PROGRAM@@", &powershell_quote(program))
                .replace("@@NODE@@", &powershell_quote(&node.version))
                .replace("@@PORT@@", &port)
                .replace("@@NODE_X64@@", &sum("win-x64"))
                .replace("@@NODE_ARM64@@", &sum("win-arm64"))
                .replace("@@ACL@@", include_str!("remote_acl.ps1"))
                .replace("@@ARCHIVE@@", &powershell_quote(&archive))
        }
    }
}

/// Puts this app's host program in place of the one that is there. Stops it
/// first, with whatever chats it is running.
pub fn update_script(platform: HostPlatform, port: u16) -> Result<String, String> {
    let script = bootstrap_script(platform)?;
    Ok(match platform {
        HostPlatform::Unix => format!("FIBRIL_HOST_UPDATE=1\nFIBRIL_HOST_PORT={port}\n{script}"),
        HostPlatform::Windows => {
            format!("$env:FIBRIL_HOST_UPDATE = '1'\n$env:FIBRIL_HOST_PORT = '{port}'\n{script}")
        }
    })
}

pub fn pairing_script(platform: HostPlatform, name: &str) -> String {
    match platform {
        HostPlatform::Unix => format!("set -eu\n\"$HOME/.fibril-host/bin/fibril-host\" pair --name {} --json\n", shell_quote(name)),
        HostPlatform::Windows => format!("$ErrorActionPreference = 'Stop'\n$base = Join-Path ([Environment]::GetFolderPath('UserProfile')) '.fibril-host'\n$runtime = [IO.File]::ReadAllText((Join-Path $base 'runtime-path')).Trim()\n& (Join-Path $runtime 'node.exe') (Join-Path $runtime 'host.mjs') pair --name {} --json\nif ($LASTEXITCODE -ne 0) {{ throw 'Host pairing failed.' }}\n", powershell_quote(name)),
    }
}

/// What SSH has written about a connection.
#[derive(Default)]
struct Said {
    text: String,
    /// When it last reached the machine and found nothing at the port there.
    nobody: Option<Instant>,
}

fn tunnel_args(target: &SshTarget, port: u16) -> Vec<String> {
    let forward = format!("127.0.0.1:{port}:127.0.0.1:{}", target.remote_port);
    // Those in the person's own config are opened too, as in any connection.
    // One that is taken already is no reason to give up.
    let mut args = vec!["-o".to_string(), "ExitOnForwardFailure=no".into()];
    // `cat` there reads from this app. When the app is gone, however that came
    // about, there is nothing left to read, and the connection ends with it.
    let held = target.platform == Some(HostPlatform::Unix);
    if !held {
        args.push("-N".into());
    }
    args.extend(["-L".into(), forward, "--".into(), target.target.clone()]);
    if held {
        args.push("cat".into());
    }
    args
}

pub struct Tunnel {
    child: Child,
    pub port: u16,
    said: Arc<Mutex<Said>>,
}
impl Drop for Tunnel {
    fn drop(&mut self) {
        let _ = self.child.kill();
        let _ = self.child.wait();
    }
}
impl Tunnel {
    fn alive(&mut self) -> bool {
        matches!(self.child.try_wait(), Ok(None))
    }
    pub fn start(
        target: &SshTarget,
        job: Option<&Arc<Job>>,
        askpass: Option<&Askpass>,
    ) -> Result<Self, String> {
        Self::start_with_command(target, job, askpass, command(target, askpass.is_some()))
    }

    fn start_with_command(
        target: &SshTarget,
        job: Option<&Arc<Job>>,
        askpass: Option<&Askpass>,
        mut command: Command,
    ) -> Result<Self, String> {
        let listener = TcpListener::bind("127.0.0.1:0").map_err(|e| e.to_string())?;
        let port = listener.local_addr().map_err(|e| e.to_string())?.port();
        if let Some(askpass) = askpass {
            askpass.configure(&mut command)?;
        }
        command.args(tunnel_args(target, port));
        // Held by `child` for as long as the tunnel is.
        command.stdin(Stdio::piped()).stdout(Stdio::null());
        drop(listener);
        let mut child = command
            .spawn()
            .map_err(|e| format!("Could not start OpenSSH: {e}"))?;
        let mut reader = child.stderr.take().unwrap();
        let said = Arc::new(Mutex::new(Said::default()));
        let heard = said.clone();
        let waiting = job.cloned();
        std::thread::spawn(move || {
            let mut buffer = [0; 2048];
            while let Ok(count) = reader.read(&mut buffer) {
                if count == 0 {
                    break;
                }
                let part = String::from_utf8_lossy(&buffer[..count]);
                let mut said = heard.lock().unwrap();
                if nobody_there(&part) {
                    said.nobody = Some(Instant::now());
                }
                if said.text.len() < 8192 {
                    said.text.push_str(&part);
                }
                if let Some(job) = &waiting {
                    job.heard(&said.text);
                }
            }
        });
        let mut tunnel = Self { child, port, said };
        let deadline = Instant::now() + Duration::from_secs(if job.is_some() { 150 } else { 20 });
        loop {
            if job.is_some_and(|j| j.cancelled.load(Ordering::Relaxed)) {
                return Err("Connection cancelled".into());
            }
            if !tunnel.alive() {
                return Err(format!(
                    "SSH connection failed: {}. Open Settings, Machines and press Reconnect.",
                    tunnel.said.lock().unwrap().text.trim()
                ));
            }
            if lost_port(&tunnel.said.lock().unwrap().text, port) {
                return Err(
                    "The connection could not be opened on this computer. Try again.".into(),
                );
            }
            if TcpStream::connect_timeout(
                &([127, 0, 0, 1], port).into(),
                Duration::from_millis(100),
            )
            .is_ok()
            {
                if let Some(job) = job {
                    job.signed_in();
                }
                return Ok(tunnel);
            }
            if Instant::now() >= deadline {
                let waits = page_in(&tunnel.said.lock().unwrap().text).is_some();
                return Err(format!(
                    "{}. Open Settings, Machines and press Reconnect.",
                    if waits {
                        "SSH waits until you open a page"
                    } else {
                        "SSH did not answer in time"
                    }
                ));
            }
            std::thread::sleep(Duration::from_millis(100));
        }
    }
}

#[derive(Default)]
struct Slot {
    tunnel: Option<Tunnel>,
    failure: Option<(Instant, String)>,
    generation: u64,
}

pub struct TunnelLease {
    pub endpoint: String,
    slot: Arc<Mutex<Slot>>,
    generation: u64,
}

/// Each machine has its own lock: restarting one machine's tunnel (up to
/// 20 seconds) must not block requests to other machines.
#[derive(Default)]
pub struct Tunnels {
    slots: Mutex<HashMap<String, Arc<Mutex<Slot>>>>,
}
impl Tunnels {
    fn slots(&self) -> std::sync::MutexGuard<'_, HashMap<String, Arc<Mutex<Slot>>>> {
        self.slots.lock().unwrap_or_else(PoisonError::into_inner)
    }
    pub fn insert(&self, id: String, tunnel: Tunnel) {
        // A fresh slot never waits for a reconnect in progress; that attempt's
        // tunnel is dropped with the replaced slot.
        let slot = Slot {
            tunnel: Some(tunnel),
            failure: None,
            generation: 1,
        };
        let old = self.slots().insert(id, Arc::new(Mutex::new(slot)));
        drop(old);
    }
    pub fn remove(&self, id: &str) {
        let old = self.slots().remove(id);
        drop(old);
    }
    pub fn endpoint(&self, id: &str, target: &SshTarget) -> Result<TunnelLease, String> {
        let slot = self.slots().entry(id.into()).or_default().clone();
        let mut current = slot.lock().unwrap_or_else(PoisonError::into_inner);
        if let Some(tunnel) = current.tunnel.as_mut() {
            if tunnel.alive() {
                return Ok(TunnelLease {
                    endpoint: format!("http://127.0.0.1:{}", tunnel.port),
                    slot: slot.clone(),
                    generation: current.generation,
                });
            }
        }
        current.tunnel = None;
        if let Some((when, error)) = &current.failure {
            if when.elapsed() < Duration::from_secs(10) {
                return Err(error.clone());
            }
        }
        match Tunnel::start(target, None, None) {
            Ok(tunnel) => {
                let endpoint = format!("http://127.0.0.1:{}", tunnel.port);
                current.failure = None;
                current.generation = current.generation.wrapping_add(1);
                current.tunnel = Some(tunnel);
                Ok(TunnelLease {
                    endpoint,
                    slot: slot.clone(),
                    generation: current.generation,
                })
            }
            Err(error) => {
                current.failure = Some((Instant::now(), error.clone()));
                Err(error)
            }
        }
    }
    pub fn invalidate(&self, id: &str, lease: &TunnelLease) {
        let Some(slot) = self.slots().get(id).cloned() else {
            return;
        };
        if !Arc::ptr_eq(&slot, &lease.slot) {
            return;
        }
        let mut current = slot.lock().unwrap_or_else(PoisonError::into_inner);
        if current.generation == lease.generation {
            current.tunnel = None;
            current.failure = None;
        }
    }
    /// Whether a request made at `asked` got no answer because nothing listens
    /// at the program's port there. SSH writes that down a moment later.
    pub fn nobody_since(&self, lease: &TunnelLease, asked: Instant) -> bool {
        let deadline = Instant::now() + Duration::from_millis(300);
        loop {
            {
                let current = lease.slot.lock().unwrap_or_else(PoisonError::into_inner);
                let Some(tunnel) = current
                    .tunnel
                    .as_ref()
                    .filter(|_| current.generation == lease.generation)
                else {
                    return false;
                };
                if tunnel
                    .said
                    .lock()
                    .unwrap()
                    .nobody
                    .is_some_and(|at| at >= asked)
                {
                    return true;
                }
            }
            if Instant::now() >= deadline {
                return false;
            }
            std::thread::sleep(Duration::from_millis(20));
        }
    }
    pub fn clear(&self) {
        let old = std::mem::take(&mut *self.slots());
        drop(old);
    }
}

/// The machines named in an SSH config, in its order. Patterns such as `*` or
/// `*.work` are rules for many and name none.
fn hosts_in(config: &str) -> Vec<String> {
    let mut hosts = Vec::new();
    for line in config.lines() {
        let line = line.trim();
        let Some((word, names)) = line.split_once([' ', '\t', '=']) else {
            continue;
        };
        if !word.eq_ignore_ascii_case("host") {
            continue;
        }
        for name in names.split_whitespace() {
            let name = name.trim_matches(['"', '=']);
            if !name.contains(['*', '?', '!'])
                && validate_target(name, None).is_ok()
                && !hosts.iter().any(|known| known == name)
            {
                hosts.push(name.to_string());
            }
        }
    }
    hosts
}

/// Suggestions for a new machine, from the person's own SSH config.
#[tauri::command(async)]
pub fn remote_ssh_hosts() -> Vec<String> {
    let path = crate::fs::expand_home("~/.ssh/config");
    std::fs::read_to_string(path).map_or_else(|_| Vec::new(), |text| hosts_in(&text))
}

/// What to call a machine nobody named: its SSH alias or the first part of its
/// host name. An address says nothing, so then the machine's own name is used.
pub fn name_of(target: &str) -> Option<String> {
    let host = target.rsplit('@').next()?.trim_matches(['[', ']']);
    if host == "localhost" || host.parse::<std::net::IpAddr>().is_ok() {
        return None;
    }
    let name = host.split('.').next()?;
    (!name.is_empty()).then(|| name.to_string())
}

/// How this desktop appears in the host's device list.
pub fn device_name() -> String {
    #[cfg(not(windows))]
    let run = |program: &str, args: &[&str]| {
        Command::new(program)
            .args(args)
            .stdin(Stdio::null())
            .stderr(Stdio::null())
            .output()
            .ok()
            .filter(|output| output.status.success())
            .map(|output| String::from_utf8_lossy(&output.stdout).into_owned())
    };
    #[cfg(target_os = "macos")]
    let name = run("scutil", &["--get", "ComputerName"]).or_else(|| run("hostname", &[]));
    #[cfg(windows)]
    let name = std::env::var("COMPUTERNAME").ok();
    #[cfg(not(any(target_os = "macos", windows)))]
    let name = std::fs::read_to_string("/etc/hostname")
        .ok()
        .or_else(|| run("hostname", &[]));
    let name: String = name
        .unwrap_or_default()
        .trim()
        .chars()
        .filter(|c| !c.is_control())
        .take(80)
        .collect();
    if name.is_empty() {
        "Fibril desktop".into()
    } else {
        format!("Fibril on {name}")
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn a_password_is_asked_for_once_per_setup_and_again_when_it_was_wrong() {
        let job = Job::new();
        let ask = |question: &str| {
            let (job, question) = (job.clone(), question.to_string());
            std::thread::spawn(move || job.prompt(question, false))
        };
        let answer = |text: &str| loop {
            if let Some(prompt) = job.view().prompt {
                job.answer(&prompt.id, text.into()).unwrap();
                break;
            }
            std::thread::sleep(Duration::from_millis(5));
        };
        // The first connection refuses the first try and takes the second.
        let first = ask("ada@box's password:");
        answer("wrong");
        assert_eq!(first.join().unwrap().as_deref(), Some("wrong"));
        let second = ask("ada@box's password:");
        answer("right");
        assert_eq!(second.join().unwrap().as_deref(), Some("right"));
        job.signed_in();
        // The next connections get it without a question, each once.
        for _ in 0..2 {
            assert_eq!(
                job.prompt("ada@box's password:".into(), false).as_deref(),
                Some("right")
            );
            job.signed_in();
        }
        assert_eq!(
            job.prompt("ada@box's password:".into(), false).as_deref(),
            Some("right")
        );
        let refused = ask("ada@box's password:");
        answer("newer");
        assert_eq!(refused.join().unwrap().as_deref(), Some("newer"));
        // Another question is another secret.
        let key = ask("Enter passphrase for key '/home/ada/.ssh/id':");
        answer("phrase");
        assert_eq!(key.join().unwrap().as_deref(), Some("phrase"));
        job.complete(|| Err("done".into()));
        let inner = job.inner.lock().unwrap();
        assert!(inner.given.is_empty() && inner.accepted.is_empty() && inner.answer.is_none());
    }

    #[test]
    fn a_machine_behind_another_asks_for_both_passwords_once() {
        let job = Job::new();
        let questions = ["ada@jump's password:", "ada@vm's password:"];
        for question in questions {
            let (asked, text) = (job.clone(), question.to_string());
            let asking = std::thread::spawn(move || asked.prompt(text, false));
            let prompt = loop {
                match job.view().prompt {
                    Some(prompt) => break prompt,
                    None => std::thread::sleep(Duration::from_millis(5)),
                }
            };
            job.answer(&prompt.id, question.to_uppercase()).unwrap();
            asking.join().unwrap();
        }
        job.signed_in();
        for _ in 0..2 {
            for question in questions {
                assert_eq!(
                    job.prompt(question.into(), false),
                    Some(question.to_uppercase())
                );
            }
            job.signed_in();
        }
    }

    /// SSH counts the time that a person takes to answer for the machine in
    /// between as time in which the machine behind it did not answer.
    #[test]
    fn a_person_has_time_to_answer_for_the_machine_in_between() {
        assert_eq!(connect_seconds(false, "proxyjump jump\n"), 15);
        assert_eq!(connect_seconds(true, "hostname vm\nport 22\n"), 15);
        assert_eq!(connect_seconds(true, ""), 15);
        assert_eq!(connect_seconds(true, "hostname vm\nproxyjump jump\n"), 300);
        assert_eq!(connect_seconds(true, "proxycommand nc -X 5 box 22\n"), 300);
        let direct = "nohostauthenticationforproxycommand no\nproxyusefdpass no\nproxycommand none\nproxyjump none\n";
        assert_eq!(connect_seconds(true, direct), 15);
    }

    #[test]
    fn an_ssh_config_names_the_machines_to_suggest() {
        let config = "# mine\nHost rig tower\n  HostName 100.64.0.3\nHost *\n  ServerAliveInterval 5\nhost=\"vps\"\nHost *.work !bad.work\nMatch host x\nHost rig\nHostname other\n";
        assert_eq!(hosts_in(config), ["rig", "tower", "vps"]);
        assert!(hosts_in("").is_empty());
    }

    #[test]
    fn a_machine_is_called_what_its_address_says() {
        for (target, name) in [
            ("buildbox", Some("buildbox")),
            ("ada@tower.tail1a2b.ts.net", Some("tower")),
            ("ada@my-mac-mini.local", Some("my-mac-mini")),
            ("ada@192.168.1.20", None),
            ("ada@[::1]", None),
            ("localhost", None),
        ] {
            assert_eq!(name_of(target).as_deref(), name, "{target}");
        }
    }

    #[test]
    fn stale_requests_cannot_invalidate_a_newer_tunnel() {
        let tunnels = Tunnels::default();
        let slot = |generation| {
            Arc::new(Mutex::new(Slot {
                tunnel: None,
                failure: Some((Instant::now(), "keep".into())),
                generation,
            }))
        };
        let old = slot(1);
        tunnels.slots().insert("host".into(), old.clone());
        let old_lease = TunnelLease {
            endpoint: String::new(),
            slot: old,
            generation: 1,
        };
        let newer = slot(2);
        tunnels.slots().insert("host".into(), newer.clone());
        tunnels.invalidate("host", &old_lease);
        assert!(newer.lock().unwrap().failure.is_some());
        let stale_lease = TunnelLease {
            endpoint: String::new(),
            slot: newer.clone(),
            generation: 1,
        };
        tunnels.invalidate("host", &stale_lease);
        assert!(newer.lock().unwrap().failure.is_some());
        tunnels.invalidate(
            "host",
            &TunnelLease {
                generation: 2,
                ..stale_lease
            },
        );
        assert!(newer.lock().unwrap().failure.is_none());
    }
    // scripts/test-remote-ssh.py creates an isolated sshd, host and keypair.
    // This test uses the production tunnel lifecycle and shell transport.
    #[test]
    #[ignore = "requires the isolated loopback SSH fixture"]
    fn loopback_transport_preserves_host_and_reconnects() {
        let required = |key| std::env::var(key).expect("Run scripts/test-remote-ssh.py");
        let target = SshTarget {
            target: required("FIBRIL_TEST_SSH_TARGET"),
            port: Some(required("FIBRIL_TEST_SSH_PORT").parse().unwrap()),
            remote_port: required("FIBRIL_TEST_HOST_PORT").parse().unwrap(),
            platform: Some(HostPlatform::Unix),
        };
        let make_command = || {
            let mut command = command(&target, false);
            command.args([
                "-F",
                "/dev/null",
                "-i",
                &required("FIBRIL_TEST_SSH_KEY"),
                "-o",
                "IdentitiesOnly=yes",
                "-o",
                &format!("UserKnownHostsFile={}", required("FIBRIL_TEST_KNOWN_HOSTS")),
            ]);
            command
        };
        let job = Job::new();
        let askpass = job.askpass().unwrap();
        let detected = run_remote_command(
            &target,
            String::new(),
            &job,
            &askpass,
            make_command(),
            PLATFORM_PROBE,
        )
        .unwrap();
        assert_eq!(parse_platform(&detected).unwrap(), HostPlatform::Unix);
        let output = run_script_with_command(
            &target,
            "printf 'remote-script-ok\\n'\n".into(),
            &job,
            &askpass,
            make_command(),
        )
        .unwrap();
        assert_eq!(output.trim(), "remote-script-ok");
        let environment = required("FIBRIL_TEST_ENVIRONMENT");
        for _ in 0..2 {
            let tunnel = Tunnel::start_with_command(&target, None, None, make_command()).unwrap();
            let response = ureq::post(&format!("http://127.0.0.1:{}/rpc", tunnel.port))
                .set(
                    "Authorization",
                    &format!("Bearer {}", required("FIBRIL_TEST_TOKEN")),
                )
                .send_string(r#"{"version":1,"method":"environment.describe"}"#)
                .unwrap();
            let value: serde_json::Value = serde_json::from_reader(response.into_reader()).unwrap();
            assert_eq!(value["result"]["environmentId"], environment);
            drop(tunnel);
            // A client disappearing must not kill the independently owned host.
            assert!(TcpStream::connect(("127.0.0.1", target.remote_port)).is_ok());
        }

        // An app that was killed closes nothing itself. SSH has to notice.
        let mut left = Tunnel::start_with_command(&target, None, None, make_command()).unwrap();
        drop(left.child.stdin.take());
        let ended = (0..50).any(|_| {
            std::thread::sleep(Duration::from_millis(100));
            !left.alive()
        });
        assert!(ended, "SSH went on without the app");

        // A forward in the person's own config, held by another connection.
        let taken = TcpListener::bind("127.0.0.1:0").unwrap();
        let own = format!(
            "LocalForward={} 127.0.0.1:1",
            taken.local_addr().unwrap().port()
        );
        let with_forward = || {
            let mut command = make_command();
            command.args(["-o", &own]);
            command
        };
        let output = run_script_with_command(
            &target,
            "printf 'still-ok\\n'\n".into(),
            &job,
            &askpass,
            with_forward(),
        )
        .unwrap();
        assert_eq!(output.trim(), "still-ok");
        drop(Tunnel::start_with_command(&target, None, None, with_forward()).unwrap());

        // The machine is there, and nothing listens at the program's port.
        let closed = TcpListener::bind("127.0.0.1:0").unwrap();
        let nothing = SshTarget {
            remote_port: closed.local_addr().unwrap().port(),
            ..target.clone()
        };
        drop(closed);
        for (target, missing) in [(&nothing, true), (&target, false)] {
            let tunnels = Tunnels::default();
            let tunnel = Tunnel::start_with_command(target, None, None, make_command()).unwrap();
            tunnels.insert("machine".into(), tunnel);
            let lease = tunnels.endpoint("machine", target).unwrap();
            let asked = Instant::now();
            let answer = ureq::post(&format!("{}/rpc", lease.endpoint)).send_string("{}");
            assert_eq!(matches!(answer, Err(ureq::Error::Transport(_))), missing);
            assert_eq!(tunnels.nobody_since(&lease, asked), missing);
        }
    }
    #[test]
    fn the_connection_ends_with_the_app_where_the_machine_can_tell() {
        let target = |platform| SshTarget {
            target: "ada@rig".into(),
            port: None,
            remote_port: 17374,
            platform,
        };
        let held = tunnel_args(&target(Some(HostPlatform::Unix)), 40000);
        assert!(!held.contains(&"-N".to_string()), "{held:?}");
        assert_eq!(held[held.len() - 3..], ["--", "ada@rig", "cat"]);
        assert!(held.contains(&"127.0.0.1:40000:127.0.0.1:17374".to_string()));
        // `cat` is not there on Windows, and one set up earlier did not say.
        for platform in [Some(HostPlatform::Windows), None] {
            let plain = tunnel_args(&target(platform), 40000);
            assert!(plain.contains(&"-N".to_string()), "{plain:?}");
            assert_eq!(plain[plain.len() - 2..], ["--", "ada@rig"]);
        }
    }
    #[test]
    fn a_target_kept_before_the_platform_was_still_reads() {
        let old = r#"{"target":"rig","port":null,"remotePort":17374}"#;
        let target: SshTarget = serde_json::from_str(old).unwrap();
        assert_eq!(target.platform, None);
        assert_eq!(serde_json::to_string(&target).unwrap(), old);
        let known = SshTarget {
            platform: Some(HostPlatform::Unix),
            ..target
        };
        assert!(serde_json::to_string(&known)
            .unwrap()
            .ends_with(r#""platform":"unix"}"#));
    }
    #[test]
    fn a_page_the_server_wants_opened_is_passed_on() {
        let check = "# Tailscale SSH requires an additional check.\r\n# To authenticate, visit: https://login.tailscale.com/a/1234567\r\n";
        assert_eq!(
            page_in(check).as_deref(),
            Some("Tailscale SSH requires an additional check.\nTo authenticate, visit: https://login.tailscale.com/a/1234567")
        );
        let through = format!("{check}# Authentication checked with Tailscale SSH.\n");
        assert_eq!(page_in(&through), None);
        assert_eq!(page_in("Welcome to rig\n"), None);
        assert_eq!(
            page_in("\u{1b}[31mSee https://example.com\u{7}").as_deref(),
            Some("[31mSee https://example.com")
        );

        let job = Job::new();
        job.heard(check);
        assert!(job
            .view()
            .page
            .unwrap()
            .contains("https://login.tailscale.com/a/1234567"));
        job.signed_in();
        assert_eq!(job.view().page, None);
        // A greeting with a link in it is no question once the machine let us in.
        job.heard("Rules: https://example.com/rules");
        assert_eq!(job.view().page, None);
    }
    #[test]
    fn ssh_says_when_nothing_listens_there_or_the_port_here_is_taken() {
        assert!(nobody_there(
            "channel 1: open failed: connect failed: Connection refused\r\n"
        ));
        assert!(!nobody_there(
            "Warning: Permanently added 'rig' (ED25519) to the list of known hosts."
        ));
        let said = "bind [127.0.0.1]:8080: Address already in use\r\nchannel_setup_fwd_listener_tcpip: cannot listen to port: 8080\r\nCould not request local forwarding.\r\n";
        assert!(lost_port(said, 8080));
        // A forward of the person's own is no reason to give up.
        assert!(!lost_port(said, 808));
        assert!(!lost_port(said, 40000));
    }
    #[test]
    fn a_terminal_opens_in_the_folder_whatever_its_name() {
        let target = SshTarget {
            target: "ada@box".into(),
            port: Some(2222),
            remote_port: 1,
            platform: None,
        };
        let args = shell_args(&target, "/home/ada/it's; here");
        assert_eq!(
            args[args.len() - 5..args.len() - 1],
            ["-p", "2222", "--", "ada@box"]
        );
        // Run as the machine's login shell would run it.
        #[cfg(unix)]
        {
            use std::os::unix::fs::PermissionsExt;
            let folder = std::env::temp_dir().join(format!("it's; {}", uuid::Uuid::new_v4()));
            std::fs::create_dir(&folder).unwrap();
            // Stands in for the person's shell, and says how it was started.
            let shell = folder.join("shell");
            std::fs::write(&shell, "#!/bin/sh\necho \"$1 in $(pwd -P)\"\n").unwrap();
            std::fs::set_permissions(&shell, std::fs::Permissions::from_mode(0o755)).unwrap();
            let args = shell_args(&target, folder.to_str().unwrap());
            let output = Command::new("/bin/sh")
                .args(["-c", args.last().unwrap()])
                .env("SHELL", &shell)
                .output()
                .unwrap();
            let real = std::fs::canonicalize(&folder).unwrap();
            std::fs::remove_dir_all(&folder).unwrap();
            assert_eq!(
                String::from_utf8_lossy(&output.stdout),
                format!("-l in {}\n", real.display())
            );
        }
        let windows = shell_args(&target, "C:/Users/T/my kit");
        assert_eq!(
            windows.last().unwrap(),
            "cmd.exe /k cd /d \"C:\\Users\\T\\my kit\""
        );
    }

    #[test]
    fn ssh_targets_cannot_inject_options_or_shell_commands() {
        for target in [
            "home",
            "me@mac-mini.local",
            "user@192.168.1.4",
            "user@[::1]",
        ] {
            assert!(validate_target(target, None).is_ok());
        }
        for target in [
            "",
            "-oProxyCommand=bad",
            "host;touch /tmp/x",
            "host\nname",
            "$(whoami)",
            "user@host command",
            "host/../../x",
            "ssh://user@host",
            "a@b@c",
        ] {
            assert!(validate_target(target, None).is_err(), "{target}");
        }
        assert!(validate_target("host", Some(0)).is_err());
        assert_eq!(shell_quote("a'b"), "'a'\\''b'");
    }
    #[test]
    fn unix_bootstrap_accepts_windows_checkout_line_endings() {
        let lf_template = include_str!("remote_bootstrap.sh").replace("\r\n", "\n");
        let crlf_template = lf_template.replace('\n', "\r\n");
        let fill = |template: &str| fill_bootstrap(HostPlatform::Unix, template, "1", b"x");
        let script = fill(&crlf_template);
        assert!(script.starts_with("set -eu\n"));
        assert!(!script.contains('\r'));
        assert_eq!(script, fill(&lf_template));
    }
    #[test]
    fn the_setup_carries_the_program_and_takes_only_node_from_the_web() {
        let script = fill_bootstrap(
            HostPlatform::Unix,
            include_str!("remote_bootstrap.sh"),
            "0.1.0-abc",
            &[7; 200],
        );
        assert!(!script.contains("@@"));
        assert!(script.contains("PROGRAM='0.1.0-abc'"));
        let packed = base64::engine::general_purpose::STANDARD.encode([7; 200]);
        assert!(script.replace('\n', "").contains(&packed));
        let node = node_runtime();
        assert!(script.contains(&format!(
            "linux-x64) NODE_SHA256={} ;;",
            node.sha256["linux-x64"]
        )));
        // "darwin-x64" ends the same way.
        assert!(!script.contains(" win-x64"));
        let addresses: Vec<&str> = script
            .split("https://")
            .skip(1)
            .map(|rest| rest.split('/').next().unwrap())
            .collect();
        assert_eq!(addresses, ["nodejs.org"]);
        assert!(script.contains("--proto '=https'"));
        assert!(script.contains("does not match its checksum"));

        let script = fill_bootstrap(
            HostPlatform::Windows,
            include_str!("remote_bootstrap.ps1"),
            "0.1.0-abc",
            &[7; 200],
        );
        assert!(!script.contains("@@"));
        assert!(script.contains(&packed));
        assert!(script.contains(&node.sha256["win-x64"].to_string()));
        assert!(script.contains("does not match its checksum"));
        assert!(script.contains("Protect-FibrilDirectory"));
    }
    #[test]
    fn every_node_download_has_a_checksum() {
        let node = node_runtime();
        let targets: Vec<&String> = node.sha256.keys().collect();
        assert_eq!(
            targets,
            [
                "darwin-arm64",
                "darwin-x64",
                "linux-arm64",
                "linux-x64",
                "win-arm64",
                "win-x64"
            ]
        );
        assert!(node
            .sha256
            .values()
            .all(|sum| sum.len() == 64 && sum.bytes().all(|b| b.is_ascii_hexdigit())));
    }
    #[test]
    fn the_program_goes_with_the_app_or_the_setup_says_it_is_missing() {
        match bootstrap_script(HostPlatform::Unix) {
            Ok(script) => {
                assert!(!HOST_PROGRAM.is_empty());
                assert!(script.contains(&format!("PROGRAM='{HOST_PROGRAM}'")));
                assert!(update_script(HostPlatform::Unix, 5)
                    .unwrap()
                    .starts_with("FIBRIL_HOST_UPDATE=1\nFIBRIL_HOST_PORT=5\nset -eu\n"));
                assert!(update_script(HostPlatform::Windows, 5)
                    .unwrap()
                    .starts_with("$env:FIBRIL_HOST_UPDATE = '1'"));
            }
            Err(error) => assert!(error.contains("npm run host:build")),
        }
    }
    #[test]
    fn remote_platform_probe_handles_cmd_powershell_and_unix() {
        assert_eq!(
            parse_platform("FIBRIL_PLATFORM $env:OS Windows_NT $OS\r\n").unwrap(),
            HostPlatform::Windows
        );
        assert_eq!(
            parse_platform("FIBRIL_PLATFORM\r\nWindows_NT\r\n%OS%\r\n").unwrap(),
            HostPlatform::Windows
        );
        assert_eq!(
            parse_platform("FIBRIL_PLATFORM :OS %OS%\n").unwrap(),
            HostPlatform::Unix
        );
        assert!(parse_platform("unrecognized shell").is_err());
        assert!(powershell_reader().len() < 4096);
        assert!(pairing_script(HostPlatform::Windows, "Nick's $PC").contains("'Nick''s $PC'"));
    }
    #[cfg(windows)]
    #[test]
    fn windows_shells_detect_the_platform_and_accept_utf8_scripts() {
        for (program, args) in [
            ("cmd.exe", vec!["/D", "/C"]),
            (
                "powershell.exe",
                vec!["-NoProfile", "-NonInteractive", "-Command"],
            ),
        ] {
            let output = Command::new(program)
                .env_remove("PSModulePath")
                .args(args)
                .arg(PLATFORM_PROBE.join(" "))
                .output()
                .unwrap();
            assert!(output.status.success());
            assert_eq!(
                parse_platform(&String::from_utf8_lossy(&output.stdout)).unwrap(),
                HostPlatform::Windows
            );
        }
        let mut child = Command::new("powershell.exe")
            .args([
                "-NoProfile",
                "-NonInteractive",
                "-EncodedCommand",
                &powershell_reader(),
            ])
            .stdin(Stdio::piped())
            .stdout(Stdio::piped())
            .stderr(Stdio::piped())
            .spawn()
            .unwrap();
        child
            .stdin
            .take()
            .unwrap()
            .write_all("Write-Output '日本語 🖥'\n".as_bytes())
            .unwrap();
        let output = child.wait_with_output().unwrap();
        assert!(
            output.status.success(),
            "{}",
            String::from_utf8_lossy(&output.stderr)
        );
        assert_eq!(String::from_utf8(output.stdout).unwrap().trim(), "日本語 🖥");
    }
    #[test]
    fn device_names_are_bounded_single_lines() {
        let name = device_name();
        assert!(name.starts_with("Fibril"));
        assert!(name.chars().count() <= 100);
        assert!(!name.chars().any(char::is_control));
    }
    #[test]
    fn answers_must_match_the_current_prompt() {
        let job = Job::new();
        assert!(job.answer("old", "yes".into()).is_err());
        let waiter = job.clone();
        let thread = std::thread::spawn(move || waiter.prompt("Trust this host?".into(), true));
        while job.view().prompt.is_none() {
            std::thread::sleep(Duration::from_millis(5));
        }
        let prompt = job.view().prompt.unwrap();
        assert!(job.answer(&prompt.id, "arbitrary".into()).is_err());
        job.answer(&prompt.id, "yes".into()).unwrap();
        assert_eq!(thread.join().unwrap(), Some("yes".into()));
        assert!(job.answer(&prompt.id, "yes".into()).is_err());
    }
}
