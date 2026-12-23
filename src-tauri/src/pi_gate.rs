//! Puts the "ask first" Pi extension where Pi can load it.

use tauri::{AppHandle, Manager};

const ASK_FIRST: &str = include_str!("../resources/pi/ask-first.ts");

/// Writes the extension next to the app's data and returns its path. Written
/// on every start of a chat, so an edited or older copy never runs.
#[tauri::command(async)]
pub fn pi_ask_first_path(app: AppHandle) -> Result<String, String> {
    let dir = app
        .path()
        .app_data_dir()
        .map_err(|e| e.to_string())?
        .join("pi");
    write_extension(&dir)
}

/// Sends one line to a topic on ntfy.sh, for alerts on a phone. The host is
/// fixed and the topic is letters, digits, `_` and `-` only, so nothing else
/// can be reached through it.
#[tauri::command(async)]
pub fn ntfy_send(topic: String, line: String) -> Result<(), String> {
    let url = ntfy_url(&topic).ok_or("Not an ntfy topic.")?;
    let line: String = line.chars().take(200).collect();
    ureq::AgentBuilder::new()
        .timeout(std::time::Duration::from_secs(10))
        .redirects(0)
        .build()
        .post(&url)
        .send_string(&line)
        .map(|_| ())
        .map_err(|error| match error {
            ureq::Error::Status(code, _) => format!("ntfy answered {code}"),
            other => other.to_string(),
        })
}

fn ntfy_url(topic: &str) -> Option<String> {
    let plain = (1..=64).contains(&topic.len())
        && topic
            .bytes()
            .all(|b| b.is_ascii_alphanumeric() || b == b'_' || b == b'-');
    plain.then(|| format!("https://ntfy.sh/{topic}"))
}

fn write_extension(dir: &std::path::Path) -> Result<String, String> {
    std::fs::create_dir_all(dir).map_err(|e| e.to_string())?;
    let path = dir.join("ask-first.ts");
    if std::fs::read_to_string(&path).ok().as_deref() != Some(ASK_FIRST) {
        // Written beside it and moved over, so a chat starting at the same
        // moment never reads half a file.
        let draft = dir.join(format!("ask-first.{}.tmp", std::process::id()));
        std::fs::write(&draft, ASK_FIRST).map_err(|e| e.to_string())?;
        std::fs::rename(&draft, &path).map_err(|e| e.to_string())?;
    }
    Ok(path.to_string_lossy().into_owned())
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn only_a_plain_topic_becomes_an_address() {
        assert_eq!(
            ntfy_url("my-chats_7").as_deref(),
            Some("https://ntfy.sh/my-chats_7")
        );
        for bad in ["", "a/b", "a?x=1", "../v1", "a b", "é", &"a".repeat(65)] {
            assert!(ntfy_url(bad).is_none(), "{bad}");
        }
    }

    #[test]
    fn an_edited_copy_is_put_back() {
        let dir = std::env::temp_dir().join(format!("pi-gate-{}", std::process::id()));
        let path = write_extension(&dir).unwrap();
        std::fs::write(&path, "export default () => {}").unwrap();
        assert_eq!(write_extension(&dir).unwrap(), path);
        assert_eq!(std::fs::read_to_string(&path).unwrap(), ASK_FIRST);
        std::fs::remove_dir_all(&dir).unwrap();
    }
}
