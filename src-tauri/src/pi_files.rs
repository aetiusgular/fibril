//! What Pi keeps in its own files, for the plus menu: its connections, its
//! packages and the sessions of a folder. Read only.
//!
//! A connection's entry can hold keys and passwords, so only its name, its
//! program and the host of its address leave this file. Places and formats:
//! Pi's docs `mcp.md`, `settings.md`, `session-format.md`, and the README of
//! `pi-mcp-adapter`, which reads the same servers from more places.

use std::collections::{BTreeMap, HashMap};
use std::fs;
use std::io::{BufRead, BufReader, Read};
use std::path::{Path, PathBuf};
use std::time::UNIX_EPOCH;

use serde::Serialize;
use serde_json::Value;

const MAX_CONFIG_BYTES: u64 = 2 * 1024 * 1024;
const MAX_NAMES: usize = 200;
const MAX_FILES: usize = 200;
const MAX_ROWS: usize = 100;
/// Read from the head of a session to find its title.
const HEAD_BYTES: u64 = 512 * 1024;
/// A session file can hold screenshots. More than this is not shown.
const MAX_SESSION_BYTES: u64 = 256 * 1024 * 1024;
const MAX_TITLE_CHARS: usize = 200;
const MAX_TEXT_CHARS: usize = 24_000;

#[derive(Debug, Serialize, PartialEq, Eq)]
pub struct PiConnector {
    pub name: String,
    pub enabled: bool,
    #[serde(skip_serializing_if = "Option::is_none")]
    pub command: Option<String>,
    #[serde(skip_serializing_if = "Option::is_none")]
    pub url: Option<String>,
}

#[derive(Debug, Serialize, PartialEq, Eq)]
#[serde(rename_all = "camelCase")]
pub struct PiSessionRow {
    pub id: String,
    pub title: String,
    pub updated_at: u64,
}

#[derive(Debug, Default, Serialize, PartialEq, Eq)]
pub struct PiTurn {
    pub user: String,
    pub assistant: String,
}

fn read_json(path: &Path) -> Option<Value> {
    let file = fs::File::open(path).ok()?;
    let mut text = String::new();
    file.take(MAX_CONFIG_BYTES).read_to_string(&mut text).ok()?;
    serde_json::from_str(&text).ok()
}

/// `https://host`, without the path and the question mark, which can carry a key.
fn host_only(url: &str) -> Option<String> {
    let (scheme, rest) = url.split_once("://")?;
    let place = rest.split(['/', '?', '#']).next()?;
    let host = place.rsplit('@').next()?;
    (!host.is_empty() && matches!(scheme, "http" | "https")).then(|| format!("{scheme}://{host}"))
}

/// The connections Pi has in `cwd`. Later files win, like in the adapter: the
/// shared ones first, then Pi's own, then the project's.
pub fn connectors(agent: &Path, home: &Path, cwd: &Path) -> Vec<PiConnector> {
    let mut found: BTreeMap<String, PiConnector> = BTreeMap::new();
    for path in [
        home.join(".config/mcp/mcp.json"),
        agent.join("mcp.json"),
        agent.join("mcp-adapter.json"),
        cwd.join(".mcp.json"),
        cwd.join(".pi/mcp.json"),
        cwd.join(".pi/mcp-adapter.json"),
    ] {
        let Some(config) = read_json(&path) else {
            continue;
        };
        let Some(servers) = config.get("mcpServers").and_then(Value::as_object) else {
            continue;
        };
        for (name, entry) in servers {
            if found.len() >= MAX_NAMES || name.is_empty() || name.len() > 200 || !entry.is_object()
            {
                continue;
            }
            let text = |key: &str| entry.get(key).and_then(Value::as_str);
            let command = text("command")
                .and_then(|command| Path::new(command).file_name()?.to_str())
                .map(str::to_string);
            let url = text("url").and_then(host_only);
            let on = entry.get("disabled").and_then(Value::as_bool) != Some(true)
                && entry.get("enabled").and_then(Value::as_bool) != Some(false);
            // `{"disabled": true}` in a project switches off a server set up elsewhere.
            let before = found.remove(name);
            let (command, url) = if command.is_none() && url.is_none() {
                before.map_or((None, None), |server| (server.command, server.url))
            } else {
                (command, url)
            };
            found.insert(
                name.clone(),
                PiConnector {
                    name: name.clone(),
                    enabled: on,
                    command,
                    url,
                },
            );
        }
    }
    found.into_values().collect()
}

/// The packages in Pi's settings, as they are written there, without a password in an address.
pub fn packages(agent: &Path, cwd: &Path) -> Vec<String> {
    let mut names: Vec<String> = Vec::new();
    for path in [agent.join("settings.json"), cwd.join(".pi/settings.json")] {
        let Some(settings) = read_json(&path) else {
            continue;
        };
        for entry in settings
            .get("packages")
            .and_then(Value::as_array)
            .into_iter()
            .flatten()
        {
            let Some(source) = entry.as_str().or_else(|| entry.get("source")?.as_str()) else {
                continue;
            };
            let name = match source.split_once("://") {
                Some((scheme, rest)) => {
                    let place = rest.split(['?', '#']).next().unwrap_or(rest);
                    let host_end = place.find('/').unwrap_or(place.len());
                    let start = place[..host_end].rfind('@').map_or(0, |at| at + 1);
                    format!("{scheme}://{}", &place[start..])
                }
                None => source.to_string(),
            };
            if names.len() < MAX_NAMES && !name.is_empty() && !names.contains(&name) {
                names.push(name);
            }
        }
    }
    names
}

/// Pi's folder for the sessions of `cwd`.
fn folder_name(cwd: &str) -> String {
    let trimmed = cwd.trim_end_matches(['/', '\\']);
    let bare = trimmed.strip_prefix(['/', '\\']).unwrap_or(trimmed);
    format!("--{}--", bare.replace(['/', '\\', ':'], "-"))
}

fn is_id(id: &str) -> bool {
    !id.is_empty()
        && id.len() <= 128
        && id.as_bytes()[0].is_ascii_alphanumeric()
        && id
            .bytes()
            .all(|b| b.is_ascii_alphanumeric() || b == b'-' || b == b'_')
}

/// The session files of a folder, newest first: time of the last change, id, path.
fn session_files(agent: &Path, cwd: &str) -> Vec<(u64, String, PathBuf)> {
    let dir = agent.join("sessions").join(folder_name(cwd));
    if !fs::symlink_metadata(&dir).is_ok_and(|meta| meta.is_dir()) {
        return Vec::new();
    }
    let mut files = Vec::new();
    for entry in fs::read_dir(&dir)
        .into_iter()
        .flatten()
        .flatten()
        .take(5_000)
    {
        let name = entry.file_name();
        // `<time>_<id>.jsonl`, and the time has no underscore.
        let Some(id) = name
            .to_str()
            .and_then(|name| name.strip_suffix(".jsonl"))
            .and_then(|name| name.split_once('_'))
            .map(|(_, id)| id)
        else {
            continue;
        };
        let Ok(meta) = fs::symlink_metadata(entry.path()) else {
            continue;
        };
        if !is_id(id) || !meta.is_file() {
            continue;
        }
        let modified = meta
            .modified()
            .ok()
            .and_then(|time| time.duration_since(UNIX_EPOCH).ok())
            .map_or(0, |time| time.as_millis() as u64);
        files.push((modified, id.to_string(), entry.path()));
    }
    files.sort_by(|a, b| b.0.cmp(&a.0).then_with(|| a.1.cmp(&b.1)));
    files
}

fn text_of(content: Option<&Value>) -> String {
    match content {
        Some(Value::String(text)) => text.clone(),
        Some(Value::Array(parts)) => parts
            .iter()
            .filter(|part| part.get("type").and_then(Value::as_str) == Some("text"))
            .filter_map(|part| part.get("text").and_then(Value::as_str))
            .collect::<Vec<_>>()
            .join("\n"),
        _ => String::new(),
    }
}

fn capped(text: &str, max: usize) -> String {
    text.trim().chars().take(max).collect()
}

/// A person's words in an entry.
fn user_text(entry: &Value) -> Option<String> {
    let message = entry.get("message")?;
    if message.get("role")?.as_str()? != "user" {
        return None;
    }
    let text = text_of(message.get("content"));
    (!text.trim().is_empty()).then_some(text)
}

/// A session is for this folder only if its first line says so: two folders can share a name.
fn is_for(header: &str, cwd: &str) -> bool {
    serde_json::from_str::<Value>(header).is_ok_and(|entry| {
        entry.get("type").and_then(Value::as_str) == Some("session")
            && entry
                .get("cwd")
                .and_then(Value::as_str)
                .map(|at| at.trim_end_matches('/'))
                == Some(cwd.trim_end_matches('/'))
    })
}

pub fn sessions(agent: &Path, cwd: &str) -> Vec<PiSessionRow> {
    let mut rows = Vec::new();
    for (updated_at, id, path) in session_files(agent, cwd).into_iter().take(MAX_FILES) {
        let Ok(file) = fs::File::open(&path) else {
            continue;
        };
        let mut lines = BufReader::new(file.take(HEAD_BYTES))
            .lines()
            .map_while(Result::ok);
        if !lines.next().is_some_and(|header| is_for(&header, cwd)) {
            continue;
        }
        let mut title = None;
        for line in lines {
            let Ok(entry) = serde_json::from_str::<Value>(&line) else {
                continue;
            };
            if entry.get("type").and_then(Value::as_str) == Some("session_info") {
                title = entry
                    .get("name")
                    .and_then(Value::as_str)
                    .map(str::to_string)
                    .or(title);
            }
            if title.is_none() {
                title = user_text(&entry);
            }
            if title.is_some() {
                break;
            }
        }
        // A session nobody wrote in is a probe.
        let Some(title) = title else { continue };
        rows.push(PiSessionRow {
            id,
            title: capped(&title, MAX_TITLE_CHARS),
            updated_at,
        });
        if rows.len() >= MAX_ROWS {
            break;
        }
    }
    rows
}

/// The turns of one session, along the branch it ended on.
pub fn turns(agent: &Path, cwd: &str, id: &str) -> Result<Vec<PiTurn>, String> {
    let path = session_files(agent, cwd)
        .into_iter()
        .find(|(_, found, _)| found == id)
        .map(|(_, _, path)| path)
        .ok_or("Pi has no such session for this folder")?;
    let file = fs::File::open(&path).map_err(|error| error.to_string())?;
    if file.metadata().map_err(|error| error.to_string())?.len() > MAX_SESSION_BYTES {
        return Err("The session is too long to show".into());
    }
    let mut lines = BufReader::new(file).lines().map_while(Result::ok);
    if !lines.next().is_some_and(|header| is_for(&header, cwd)) {
        return Err("The session belongs to another folder".into());
    }
    // Entry id to its parent and what was said in it: (is it the person's, text).
    type Said = Option<(bool, String)>;
    let mut entries: HashMap<String, (Option<String>, Said)> = HashMap::new();
    let mut last = None;
    for line in lines {
        let Ok(entry) = serde_json::from_str::<Value>(&line) else {
            continue;
        };
        let Some(own) = entry.get("id").and_then(Value::as_str) else {
            continue;
        };
        let parent = entry
            .get("parentId")
            .and_then(Value::as_str)
            .map(str::to_string);
        let said = user_text(&entry).map(|text| (true, text)).or_else(|| {
            let message = entry.get("message")?;
            let text = text_of(message.get("content"));
            (message.get("role")?.as_str()? == "assistant" && !text.trim().is_empty())
                .then_some((false, text))
        });
        let said = said.map(|(person, text)| (person, capped(&text, MAX_TEXT_CHARS)));
        entries.insert(own.to_string(), (parent, said));
        last = Some(own.to_string());
    }
    let mut said = Vec::new();
    // Taken out as it goes, so a loop in a broken file ends.
    while let Some((parent, words)) = last.take().and_then(|own| entries.remove(&own)) {
        said.extend(words);
        last = parent;
    }
    let mut turns: Vec<PiTurn> = Vec::new();
    for (person, text) in said.into_iter().rev() {
        match turns.last_mut() {
            _ if person => turns.push(PiTurn {
                user: text,
                assistant: String::new(),
            }),
            Some(turn) => {
                if !turn.assistant.is_empty() {
                    turn.assistant.push_str("\n\n");
                }
                turn.assistant.push_str(&text);
            }
            None => {}
        }
    }
    Ok(turns)
}

/// Pi's folder, the home folder and the chat's folder.
fn places(cwd: &str) -> Result<(PathBuf, PathBuf, PathBuf), String> {
    let cwd = PathBuf::from(cwd);
    if !cwd.is_absolute() {
        return Err("The folder must be an absolute path".into());
    }
    let home = crate::dirs_home().ok_or("Home directory is unavailable")?;
    let agent =
        crate::pi_usage::agent_dir(std::env::var_os("PI_CODING_AGENT_DIR"), Some(home.clone()))
            .ok_or("Pi's folder is unavailable")?;
    Ok((agent, home.into(), cwd))
}

#[tauri::command(async)]
pub fn pi_connectors(cwd: String) -> Result<Vec<PiConnector>, String> {
    let (agent, home, cwd) = places(&cwd)?;
    Ok(connectors(&agent, &home, &cwd))
}

#[tauri::command(async)]
pub fn pi_packages(cwd: String) -> Result<Vec<String>, String> {
    let (agent, _, cwd) = places(&cwd)?;
    Ok(packages(&agent, &cwd))
}

#[tauri::command(async)]
pub fn pi_sessions_list(cwd: String) -> Result<Vec<PiSessionRow>, String> {
    let (agent, ..) = places(&cwd)?;
    Ok(sessions(&agent, &cwd))
}

#[tauri::command(async)]
pub fn pi_session_turns(cwd: String, id: String) -> Result<Vec<PiTurn>, String> {
    let (agent, ..) = places(&cwd)?;
    turns(&agent, &cwd, &id)
}

#[cfg(test)]
mod tests {
    use super::*;

    fn place(name: &str) -> PathBuf {
        let dir =
            std::env::temp_dir().join(format!("fibril-pi-files-{name}-{}", std::process::id()));
        let _ = fs::remove_dir_all(&dir);
        fs::create_dir_all(&dir).unwrap();
        dir
    }
    fn write(path: PathBuf, text: &str) {
        fs::create_dir_all(path.parent().unwrap()).unwrap();
        fs::write(path, text).unwrap();
    }

    #[test]
    fn connections_come_without_their_secrets() {
        let home = place("connections");
        let (agent, cwd) = (home.join("agent"), home.join("work"));
        write(
            agent.join("mcp-adapter.json"),
            r#"{"mcpServers":{
            "exa":{"url":"https://me:pw@mcp.exa.ai/mcp?key=SECRET","headers":{"Authorization":"SECRET"}},
            "notes":{"command":"/opt/bin/node","args":["--token","SECRET"],"env":{"K":"SECRET"}},
            "old":{"command":"x","enabled":false}}}"#,
        );
        write(
            cwd.join(".pi/mcp-adapter.json"),
            r#"{"mcpServers":{"exa":{"disabled":true}}}"#,
        );
        write(home.join(".config/mcp/mcp.json"), "not json");
        let found = connectors(&agent, &home, &cwd);
        let shown = serde_json::to_string(&found).unwrap();
        assert!(
            !shown.contains("SECRET") && !shown.contains("pw"),
            "{shown}"
        );
        assert_eq!(
            found
                .iter()
                .map(|s| (s.name.as_str(), s.enabled))
                .collect::<Vec<_>>(),
            [("exa", false), ("notes", true), ("old", false)]
        );
        assert_eq!(found[0].url.as_deref(), Some("https://mcp.exa.ai"));
        assert_eq!(found[1].command.as_deref(), Some("node"));
        fs::remove_dir_all(home).unwrap();
    }

    #[test]
    fn packages_are_named_as_in_the_settings() {
        let home = place("packages");
        write(
            home.join("settings.json"),
            r#"{"packages":["npm:pi-plan",{"source":"git:github.com/a/b"},"https://u:pw@example.com/a@v1?x=1",3]}"#,
        );
        assert_eq!(
            packages(&home, &home),
            [
                "npm:pi-plan",
                "git:github.com/a/b",
                "https://example.com/a@v1"
            ]
        );
        fs::remove_dir_all(home).unwrap();
    }

    #[test]
    fn a_session_shows_the_branch_it_ended_on() {
        let agent = place("sessions");
        let dir = agent.join("sessions/--work-kit--");
        let say = |id: &str, parent: &str, role: &str, text: &str| {
            format!(
                r#"{{"type":"message","id":"{id}","parentId":"{parent}","message":{{"role":"{role}","content":[{{"type":"text","text":"{text}"}}]}}}}"#
            )
        };
        let header =
            |cwd: &str| format!(r#"{{"type":"session","version":3,"id":"x","cwd":"{cwd}"}}"#);
        write(
            dir.join("2026-01-01T00-00-00-000Z_one-1.jsonl"),
            &[
                header("/work/kit"),
                say("a", "", "user", "First"),
                say("b", "a", "assistant", "Yes"),
                say("c", "b", "user", "Dropped"),
                say("d", "c", "assistant", "No"),
                say("e", "b", "user", "Second"),
                say("f", "e", "toolResult", "Out"),
                say("g", "f", "assistant", "Done"),
                say("h", "g", "assistant", "Also"),
            ]
            .join("\n"),
        );
        write(
            dir.join("2026-01-02T00-00-00-000Z_two.jsonl"),
            &[header("/work-kit"), say("a", "", "user", "Elsewhere")].join("\n"),
        );
        write(
            dir.join("2026-01-03T00-00-00-000Z_three.jsonl"),
            &header("/work/kit"),
        );
        let rows = sessions(&agent, "/work/kit/");
        assert_eq!(
            rows.iter()
                .map(|row| (row.id.as_str(), row.title.as_str()))
                .collect::<Vec<_>>(),
            [("one-1", "First")]
        );
        let turn = |user: &str, assistant: &str| PiTurn {
            user: user.into(),
            assistant: assistant.into(),
        };
        assert_eq!(
            turns(&agent, "/work/kit", "one-1").unwrap(),
            [turn("First", "Yes"), turn("Second", "Done\n\nAlso")]
        );
        assert!(turns(&agent, "/work/kit", "../one-1").is_err());
        assert!(turns(&agent, "/work/kit", "two").is_err());
        fs::remove_dir_all(agent).unwrap();
    }
}
