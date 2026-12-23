use crate::jsonc::strip_jsonc_comments;
use std::path::PathBuf;
use std::time::Duration;

use serde::Serialize;
use serde_json::Value;
#[cfg(target_os = "macos")]
use sha2::{Digest, Sha256};
use tauri::{AppHandle, State};
#[cfg(target_os = "macos")]
use unicode_normalization::UnicodeNormalization;

use crate::dirs_home;
use crate::harness::{
    apply_provider_account, exec_output_configured, resolve_mcp_binary, HarnessAccount, HarnessHost,
};

const HTTP_TIMEOUT: Duration = Duration::from_secs(10);

#[cfg(target_os = "macos")]
const KEYCHAIN_TIMEOUT: Duration = Duration::from_secs(5);
#[cfg(target_os = "macos")]
const LEGACY_KEYCHAIN_SERVICE: &str = "Claude Code-credentials";

#[derive(Serialize)]
#[serde(rename_all = "camelCase")]
pub struct ClaudeUsageFetch {
    pub status: String,
    pub body: Option<String>,
    pub error: Option<String>,
}

#[derive(Serialize)]
#[serde(rename_all = "camelCase")]
pub struct OpencodeGoUsageFetch {
    pub status: String,
    pub http_status: Option<u16>,
    pub body: Option<String>,
    pub error: Option<String>,
}

const OPENCODE_GO_USAGE_URL: &str = "https://opencode.ai/zen/go/v1/usage";

/// Fetch OpenCode Go 5h / weekly / monthly usage via the local Go API key.
/// Runs in the host process so the webview CORS policy does not apply.
/// The key never leaves the host process.
#[tauri::command]
pub async fn fetch_opencode_go_usage() -> Result<OpencodeGoUsageFetch, String> {
    tauri::async_runtime::spawn_blocking(fetch_opencode_go_usage_sync)
        .await
        .map_err(|e| e.to_string())?
}

fn opencode_go_result(
    status: &str,
    http_status: Option<u16>,
    body: Option<String>,
    error: Option<String>,
) -> OpencodeGoUsageFetch {
    OpencodeGoUsageFetch {
        status: status.into(),
        http_status,
        body,
        error,
    }
}

fn fetch_opencode_go_usage_sync() -> Result<OpencodeGoUsageFetch, String> {
    let Some(api_key) = read_opencode_go_api_key() else {
        return Ok(opencode_go_result(
            "unavailable",
            None,
            None,
            Some("OpenCode Go not connected".into()),
        ));
    };
    let agent = ureq::AgentBuilder::new().timeout(HTTP_TIMEOUT).build();
    let result = agent
        .get(OPENCODE_GO_USAGE_URL)
        .set("Authorization", &format!("Bearer {api_key}"))
        .call();
    match result {
        Ok(response) => {
            let http_status = response.status();
            let body = response.into_string().unwrap_or_default();
            if (200..300).contains(&http_status) {
                Ok(opencode_go_result(
                    "ok",
                    Some(http_status),
                    Some(body),
                    None,
                ))
            } else {
                Ok(opencode_go_error(http_status))
            }
        }
        Err(ureq::Error::Status(status, response)) => {
            let _ = response.into_string();
            Ok(opencode_go_error(status))
        }
        Err(error) => Ok(opencode_go_result(
            "error",
            None,
            None,
            Some(format!("OpenCode Go usage request failed: {error}")),
        )),
    }
}

fn opencode_go_error(status: u16) -> OpencodeGoUsageFetch {
    // 403 means a valid key without a Go subscription — not a failure,
    // so the footer can hide the chip instead of showing an error.
    if status == 403 {
        return opencode_go_result(
            "unavailable",
            Some(status),
            None,
            Some("No OpenCode Go subscription".into()),
        );
    }
    let message = if status == 401 {
        "OpenCode Go sign-in expired".into()
    } else {
        format!("OpenCode Go usage request failed ({status})")
    };
    opencode_go_result("error", Some(status), None, Some(message))
}

/// Resolve the OpenCode data directory the same way OpenCode does:
/// `OPENCODE_DATA_DIR`, then `$XDG_DATA_HOME/<app>`, then the default
/// `~/.local/share/<app>`, where `<app>` is `OPENCODE_APPNAME` or "opencode".
fn opencode_data_dir() -> Option<PathBuf> {
    if let Some(dir) = env_var("OPENCODE_DATA_DIR") {
        return Some(PathBuf::from(dir));
    }
    let app = env_var("OPENCODE_APPNAME").unwrap_or_else(|| "opencode".into());
    if let Some(xdg) = env_var("XDG_DATA_HOME") {
        return Some(PathBuf::from(xdg).join(app));
    }
    let home = dirs_home().or_else(|| {
        std::env::var_os("USERPROFILE").map(|value| value.to_string_lossy().into_owned())
    })?;
    Some(PathBuf::from(home).join(".local/share").join(app))
}

fn env_var(name: &str) -> Option<String> {
    std::env::var(name)
        .ok()
        .map(|v| v.trim().to_string())
        .filter(|v| !v.is_empty())
}

/// The Go key lives at `auth.json -> "opencode-go" -> "key"` inside the
/// OpenCode data directory. Resolution mirrors OpenCode's own precedence:
/// the `OPENCODE_AUTH_CONTENT` blob, then an explicit provider key in
/// opencode config, then stored credentials on disk.
fn read_opencode_go_api_key() -> Option<String> {
    // Env-injected auth blob is authoritative when it parses: a valid blob
    // without opencode-go means "no key", not "look elsewhere".
    if let Some(blob) = env_var("OPENCODE_AUTH_CONTENT") {
        if let Ok(value) = serde_json::from_str::<Value>(&blob) {
            if value.is_object() {
                return extract_opencode_go_key(&value);
            }
        }
    }
    if let Some(key) = read_opencode_config_api_key() {
        return Some(key);
    }
    let primary = opencode_data_dir()?.join("auth.json");
    let raw = std::fs::read_to_string(&primary)
        .or_else(|_| {
            // Legacy macOS location.
            dirs_home()
                .or_else(|| {
                    std::env::var_os("USERPROFILE")
                        .map(|value| value.to_string_lossy().into_owned())
                })
                .ok_or_else(|| {
                    std::io::Error::new(std::io::ErrorKind::NotFound, "no home directory")
                })
                .and_then(|home| {
                    std::fs::read_to_string(
                        PathBuf::from(home).join("Library/Application Support/opencode/auth.json"),
                    )
                })
        })
        .ok()?;
    extract_opencode_go_api_key(&raw)
}

/// Explicit `provider.options.apiKey` for the Go provider in opencode
/// config: `OPENCODE_CONFIG_CONTENT`, then `OPENCODE_CONFIG`, then the
/// global `opencode.json`. Only the Go provider IDs are considered so keys
/// for unrelated providers are never picked up.
fn read_opencode_config_api_key() -> Option<String> {
    if let Some(content) = env_var("OPENCODE_CONFIG_CONTENT") {
        if let Some(value) = parse_opencode_config(&content) {
            if let Some(key) = config_go_api_key(&value) {
                return Some(key);
            }
        }
    }
    opencode_config_paths()
        .iter()
        .filter_map(|path| std::fs::read_to_string(path).ok())
        .filter_map(|raw| parse_opencode_config(&raw))
        .find_map(|value| config_go_api_key(&value))
}

fn opencode_config_paths() -> Vec<PathBuf> {
    let mut paths = Vec::new();
    if let Some(custom) = env_var("OPENCODE_CONFIG") {
        paths.push(PathBuf::from(custom));
    }
    if let Some(xdg) = env_var("XDG_CONFIG_HOME") {
        let root = PathBuf::from(xdg).join("opencode");
        paths.push(root.join("opencode.jsonc"));
        paths.push(root.join("opencode.json"));
    }
    if let Some(home) = dirs_home().or_else(|| {
        std::env::var_os("USERPROFILE").map(|value| value.to_string_lossy().into_owned())
    }) {
        let root = PathBuf::from(home).join(".config/opencode");
        paths.push(root.join("opencode.jsonc"));
        paths.push(root.join("opencode.json"));
    }
    paths
}

/// Parse OpenCode configuration using JSONC semantics: comments and trailing
/// commas are accepted, while ordinary JSON stays on serde_json's fast path.
fn parse_opencode_config(raw: &str) -> Option<Value> {
    serde_json::from_str(raw.trim()).ok().or_else(|| {
        let without_comments = strip_jsonc_comments(raw)?;
        let normalized = strip_jsonc_trailing_commas(&without_comments);
        serde_json::from_str(&normalized).ok()
    })
}

fn strip_jsonc_trailing_commas(raw: &str) -> String {
    let mut out = String::with_capacity(raw.len());
    let mut chars = raw.chars().peekable();
    let mut in_string = false;
    let mut escaped = false;

    while let Some(ch) = chars.next() {
        if in_string {
            out.push(ch);
            if escaped {
                escaped = false;
            } else if ch == '\\' {
                escaped = true;
            } else if ch == '"' {
                in_string = false;
            }
            continue;
        }

        match ch {
            '"' => {
                in_string = true;
                out.push(ch);
            }
            ',' if matches!(
                chars.clone().find(|next| !next.is_whitespace()),
                Some('}' | ']')
            ) => {}
            _ => out.push(ch),
        }
    }
    out
}

fn config_go_api_key(value: &Value) -> Option<String> {
    let providers = value.get("provider")?.as_object()?;
    for id in ["opencode-go", "opencode"] {
        let Some(api_key) = providers
            .get(id)
            .and_then(|entry| entry.get("options"))
            .and_then(|options| options.get("apiKey"))
            .and_then(Value::as_str)
            .map(str::trim)
            .filter(|key| !key.is_empty())
        else {
            continue;
        };
        if let Some(var) = api_key
            .strip_prefix("{env:")
            .and_then(|rest| rest.strip_suffix('}'))
        {
            if let Some(resolved) = env_var(var) {
                return Some(resolved);
            }
            continue;
        }
        return Some(api_key.to_string());
    }
    None
}

fn extract_opencode_go_key(value: &Value) -> Option<String> {
    let key = value.get("opencode-go")?.get("key")?.as_str()?.trim();
    if key.is_empty() {
        None
    } else {
        Some(key.to_string())
    }
}

pub(crate) fn extract_opencode_go_api_key(raw: &str) -> Option<String> {
    let value: Value = serde_json::from_str(raw.trim()).ok()?;
    let key = value.get("opencode-go")?.get("key")?.as_str()?.trim();
    if key.is_empty() {
        None
    } else {
        Some(key.to_string())
    }
}

/// `claude -p "/usage"`: what Claude Code itself says about the plan. It is
/// answered on this computer, starts no chat, spends nothing and, with these
/// options, saves no session and runs no hook or connector of the person's.
const CLAUDE_USAGE_ARGS: [&str; 8] = [
    "-p",
    "/usage",
    "--output-format",
    "json",
    "--no-session-persistence",
    "--strict-mcp-config",
    "--settings",
    r#"{"disableAllHooks":true}"#,
];
const CLAUDE_USAGE_TIMEOUT: Duration = Duration::from_secs(30);

/// The plan's 5-hour and weekly use, asked of Claude Code. Its sign-in is for
/// Claude Code alone, so the app neither reads nor sends it
/// (https://code.claude.com/docs/en/legal-and-compliance#authentication-and-credential-use).
#[tauri::command]
pub async fn fetch_claude_usage(
    app: AppHandle,
    host: State<'_, HarnessHost>,
    account_id: Option<String>,
) -> Result<ClaudeUsageFetch, String> {
    let account = account_id.map(|id| HarnessAccount {
        provider: "claude".into(),
        id,
    });
    let binary_path = host.runtime_binary_path("claude");
    tauri::async_runtime::spawn_blocking(move || {
        let Ok(binary) = resolve_mcp_binary("claude", binary_path.as_deref()) else {
            return claude_usage("unavailable", None, Some("Claude Code not found"));
        };
        let command = binary.to_string_lossy().into_owned();
        // The home folder: a project's own settings have no say here.
        let home = dirs_home();
        let run = |args: &[&str]| {
            let args: Vec<String> = args.iter().map(|arg| arg.to_string()).collect();
            exec_output_configured(
                &command,
                &args,
                home.as_deref(),
                CLAUDE_USAGE_TIMEOUT,
                None,
                |cmd| {
                    // Reset times are printed for the clock of this zone.
                    cmd.env("TZ", "UTC");
                    apply_provider_account(&app, cmd, account.as_ref())
                },
            )
        };
        match run(&CLAUDE_USAGE_ARGS) {
            Err(error) => claude_usage("error", None, Some(&error)),
            Ok(output) => match claude_usage_text(&String::from_utf8_lossy(&output.stdout)) {
                Some(text) if text.contains("% used") => claude_usage("ok", Some(text), None),
                // No limits: an API key, or nobody signed in. Only its own
                // status command tells which.
                Some(_) => match run(&["auth", "status", "--json"]) {
                    Ok(status) if claude_signed_out(&String::from_utf8_lossy(&status.stdout)) => {
                        claude_usage("unavailable", None, Some("Claude not signed in"))
                    }
                    _ => claude_usage(
                        "unavailable",
                        None,
                        Some("Claude Code reports no plan limits"),
                    ),
                },
                None => claude_usage("error", None, Some("Claude usage response was unexpected")),
            },
        }
    })
    .await
    .map_err(|e| e.to_string())
}

fn claude_usage(status: &str, body: Option<String>, error: Option<&str>) -> ClaudeUsageFetch {
    ClaudeUsageFetch {
        status: status.into(),
        body,
        error: error.map(str::to_string),
    }
}

/// What the command printed, from the result Claude Code wraps it in.
fn claude_usage_text(stdout: &str) -> Option<String> {
    let result: Value = serde_json::from_str(stdout.trim()).ok()?;
    if result["is_error"].as_bool() == Some(true) {
        return None;
    }
    result["result"].as_str().map(str::to_string)
}

fn claude_signed_out(stdout: &str) -> bool {
    serde_json::from_str::<Value>(stdout.trim())
        .is_ok_and(|status| status["loggedIn"].as_bool() == Some(false))
}

#[cfg(target_os = "macos")]
fn claude_keychain_service(config_dir: Option<&std::path::Path>) -> String {
    let Some(config_dir) = config_dir else {
        return LEGACY_KEYCHAIN_SERVICE.into();
    };
    // Claude Code hashes the exact, NFC-normalized selector string and uses
    // the first eight lowercase hex characters as its Keychain service suffix.
    let selector: String = config_dir.to_string_lossy().nfc().collect();
    let digest = Sha256::digest(selector.as_bytes());
    let suffix = format!("{digest:x}");
    format!("{LEGACY_KEYCHAIN_SERVICE}-{}", &suffix[..8])
}

#[cfg(target_os = "macos")]
pub(crate) fn delete_claude_keychain_credentials(
    config_dir: &std::path::Path,
) -> Result<(), String> {
    let service = claude_keychain_service(Some(config_dir));
    let args = vec![
        "delete-generic-password".into(),
        "-s".into(),
        service.clone(),
    ];
    security_delete(&args).map_err(|error| {
        format!("Could not remove the Claude credentials from Keychain ({service}): {error}")
    })
}

#[cfg(target_os = "macos")]
fn security_delete(args: &[String]) -> Result<(), String> {
    use std::io::Read;
    use std::process::{Command, Stdio};
    use std::time::Instant;

    let mut child = Command::new("security")
        .args(args)
        .stdin(Stdio::null())
        .stdout(Stdio::null())
        .stderr(Stdio::piped())
        .spawn()
        .map_err(|error| error.to_string())?;
    let started = Instant::now();
    loop {
        match child.try_wait() {
            Ok(Some(status)) => {
                let mut error = String::new();
                if let Some(mut stderr) = child.stderr.take() {
                    let _ = stderr.read_to_string(&mut error);
                }
                if status.success()
                    || error.contains("could not be found")
                    || error.contains("specified item could not be found")
                {
                    return Ok(());
                }
                let detail = error.trim();
                return Err(if detail.is_empty() {
                    format!("security exited with {status}")
                } else {
                    detail.to_string()
                });
            }
            Ok(None) if started.elapsed() < KEYCHAIN_TIMEOUT => {
                std::thread::sleep(Duration::from_millis(25));
            }
            Ok(None) => {
                let _ = child.kill();
                let _ = child.wait();
                return Err("security timed out".into());
            }
            Err(error) => return Err(error.to_string()),
        }
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    // As 2.1.356 printed them, with everything but the answer left out.
    #[test]
    fn claude_usage_is_the_text_claude_code_prints() {
        let printed = r#"{"is_error":false,"result":"Current week (all models): 27% used · resets Dec 29, 4am (UTC)","local_command":"usage","type":"result"}"#;
        assert!(claude_usage_text(printed)
            .unwrap()
            .starts_with("Current week"));
        assert_eq!(
            claude_usage_text(r#"{"is_error":true,"result":"Invalid API key"}"#),
            None
        );
        assert_eq!(claude_usage_text("Unknown option"), None);
    }

    #[test]
    fn only_claude_codes_own_status_says_signed_out() {
        assert!(claude_signed_out(
            r#"{"loggedIn":false,"authMethod":"none"}"#
        ));
        assert!(!claude_signed_out(
            r#"{"loggedIn":true,"authMethod":"claude.ai"}"#
        ));
        assert!(!claude_signed_out(""));
    }

    /// The app must not use Claude Code's sign-in or its name.
    #[test]
    fn the_app_asks_claude_code_and_never_its_server() {
        for file in [include_str!("rate_limits.rs"), include_str!("pi_usage.rs")] {
            let code = file.split("#[cfg(test)]\nmod tests").next().unwrap();
            for word in [
                "api.anthropic.com",
                "claude-code/",
                "accessToken",
                "find-generic-password",
            ] {
                assert!(!code.contains(word), "{word}");
            }
        }
    }

    #[test]
    fn extract_opencode_go_api_key_from_auth_json() {
        let raw = r#"{"openai":{"type":"oauth"},"opencode-go":{"type":"api","key":"sk-go-abc"}}"#;
        assert_eq!(
            extract_opencode_go_api_key(raw).as_deref(),
            Some("sk-go-abc")
        );
    }

    #[test]
    fn opencode_go_forbidden_maps_to_unavailable() {
        // A valid key without a Go subscription hides the chip
        // instead of rendering an error.
        let fetch = opencode_go_error(403);
        assert_eq!(fetch.status, "unavailable");
        assert_eq!(fetch.http_status, Some(403));

        let fetch = opencode_go_error(500);
        assert_eq!(fetch.status, "error");
    }

    #[test]
    fn extract_opencode_go_api_key_rejects_missing_or_empty() {
        assert_eq!(
            extract_opencode_go_api_key(r#"{"openai":{"type":"oauth"}}"#),
            None
        );
        assert_eq!(
            extract_opencode_go_api_key(r#"{"opencode-go":{"key":"  "}}"#),
            None
        );
        assert_eq!(extract_opencode_go_api_key("not json"), None);
    }

    #[test]
    fn opencode_data_dir_prefers_explicit_override() {
        std::env::set_var("OPENCODE_DATA_DIR", "/tmp/custom-data");
        assert_eq!(opencode_data_dir(), Some(PathBuf::from("/tmp/custom-data")));
        std::env::remove_var("OPENCODE_DATA_DIR");
    }

    #[test]
    fn parse_opencode_config_accepts_jsonc() {
        let value = parse_opencode_config(
            r#"{
              // URLs inside strings must not be treated as comments.
              "provider": {
                /* OpenCode Go credentials */
                "opencode-go": {
                  "options": {
                    "apiKey": "sk-go-jsonc",
                    "baseURL": "https://opencode.ai/v1",
                  },
                },
              },
            }"#,
        )
        .unwrap();
        assert_eq!(config_go_api_key(&value).as_deref(), Some("sk-go-jsonc"));
    }

    #[test]
    fn config_go_api_key_reads_provider_options() {
        let value: Value = serde_json::from_str(
            r#"{"provider":{"anthropic":{"options":{"apiKey":"sk-ant-x"}},"opencode-go":{"options":{"apiKey":"sk-go-cfg"}}}}"#,
        )
        .unwrap();
        assert_eq!(config_go_api_key(&value).as_deref(), Some("sk-go-cfg"));
    }

    #[test]
    fn config_go_api_key_falls_through_to_opencode_provider() {
        let value: Value = serde_json::from_str(
            r#"{"provider":{"opencode":{"options":{"apiKey":"sk-go-opencode"}}}}"#,
        )
        .unwrap();
        assert_eq!(config_go_api_key(&value).as_deref(), Some("sk-go-opencode"));
    }

    #[test]
    fn config_go_api_key_ignores_other_providers_and_supports_env() {
        let value: Value =
            serde_json::from_str(r#"{"provider":{"anthropic":{"options":{"apiKey":"sk-ant-x"}}}}"#)
                .unwrap();
        assert_eq!(config_go_api_key(&value), None);

        std::env::set_var("FIBRIL_TEST_GO_KEY", "sk-go-env");
        let value: Value = serde_json::from_str(
            r#"{"provider":{"opencode-go":{"options":{"apiKey":"{env:FIBRIL_TEST_GO_KEY}"}}}}"#,
        )
        .unwrap();
        assert_eq!(config_go_api_key(&value).as_deref(), Some("sk-go-env"));
        std::env::remove_var("FIBRIL_TEST_GO_KEY");
    }

    #[test]
    fn auth_content_blob_without_key_stays_authoritative() {
        // A valid blob without opencode-go means "no key", even when disk
        // credentials exist: no fallback to auth.json.
        std::env::set_var(
            "OPENCODE_AUTH_CONTENT",
            r#"{"openai":{"type":"api","key":"sk-openai-x"}}"#,
        );
        assert_eq!(read_opencode_go_api_key(), None);
        std::env::remove_var("OPENCODE_AUTH_CONTENT");
    }

    #[cfg(target_os = "macos")]
    #[test]
    fn custom_config_dir_selects_claudes_hashed_keychain_service() {
        assert_eq!(
            claude_keychain_service(Some(std::path::Path::new("/tmp/profile"))),
            "Claude Code-credentials-902e721c"
        );
        assert_eq!(claude_keychain_service(None), "Claude Code-credentials");
    }
}
