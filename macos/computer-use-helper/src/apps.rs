//! Finding an app the agent named, so the card shows what is really granted.
//!
//! On Linux an app is its program's own file, which is what Cua checks a
//! window's process against. A desktop entry leads to it.

use serde_json::{json, Value};

#[derive(Clone, Debug, PartialEq, Eq)]
pub struct App {
    pub bundle_id: String,
    pub name: Option<String>,
    pub path: String,
    /// Other names it answers to: a desktop entry's id, a program's name.
    pub also: Vec<String>,
    /// The apps in it that show its windows: Docker.app only starts
    /// "Docker Desktop.app", which lies inside it and has an id of its own.
    pub inside: Vec<String>,
}

impl App {
    pub fn to_json(&self) -> Value {
        json!({"bundleId": self.bundle_id, "name": self.name, "path": self.path, "inside": self.inside})
    }
}

/// The app a query names: a bundle id first, then an exact name, both
/// without case. Nothing for a name two apps share.
pub fn find<'a>(query: &str, apps: &'a [App]) -> Option<&'a App> {
    let query = query.trim();
    if query.is_empty() || query.len() > 255 {
        return None;
    }
    if let Some(app) = apps
        .iter()
        .find(|app| app.bundle_id.eq_ignore_ascii_case(query))
    {
        return Some(app);
    }
    let named: Vec<&App> = apps
        .iter()
        .filter(|app| {
            app.also.iter().any(|also| also.eq_ignore_ascii_case(query))
                || app
                    .name
                    .as_deref()
                    .is_some_and(|name| name.eq_ignore_ascii_case(query))
                || app
                    .path
                    .rsplit('/')
                    .next()
                    .and_then(|file| file.strip_suffix(".app"))
                    .is_some_and(|file| file.eq_ignore_ascii_case(query))
        })
        .collect();
    (named.len() == 1).then(|| named[0])
}

/// The apps in the usual folders, read once. macOS only.
#[cfg(target_os = "macos")]
pub fn installed(home: &std::path::Path) -> Vec<App> {
    let mut folders = vec![
        std::path::PathBuf::from("/Applications"),
        std::path::PathBuf::from("/Applications/Utilities"),
        std::path::PathBuf::from("/System/Applications"),
        std::path::PathBuf::from("/System/Applications/Utilities"),
        std::path::PathBuf::from("/System/Library/CoreServices"),
    ];
    folders.push(home.join("Applications"));
    let mut apps = Vec::new();
    for folder in folders {
        let Ok(entries) = std::fs::read_dir(&folder) else {
            continue;
        };
        for entry in entries.filter_map(Result::ok).take(2000) {
            let path = entry.path();
            if path.extension().and_then(|e| e.to_str()) != Some("app") {
                continue;
            }
            let Some(info) = info(&path) else {
                continue;
            };
            let Some(bundle_id) = info.get("CFBundleIdentifier").and_then(Value::as_str) else {
                continue;
            };
            let name = info
                .get("CFBundleDisplayName")
                .or_else(|| info.get("CFBundleName"))
                .and_then(Value::as_str)
                .map(|n| n.chars().filter(|c| !c.is_control()).take(80).collect());
            apps.push(App {
                bundle_id: bundle_id.chars().take(255).collect(),
                name,
                inside: windowed(&path),
                path: path.to_string_lossy().into_owned(),
                also: Vec::new(),
            });
        }
    }
    apps
}

/// An app's Info.plist. plutil reads binary and XML plists; an argument list,
/// no shell.
#[cfg(target_os = "macos")]
fn info(app: &std::path::Path) -> Option<Value> {
    use std::process::{Command, Stdio};
    let output = Command::new("/usr/bin/plutil")
        .args(["-convert", "json", "-o", "-", "--"])
        .arg(app.join("Contents").join("Info.plist"))
        .env_clear()
        .stdin(Stdio::null())
        .stderr(Stdio::null())
        .output()
        .ok()?;
    serde_json::from_slice(&output.stdout).ok()
}

/// The apps beside an app's own program that a person sees. The helpers in
/// other folders, and those that run unseen, stay out.
#[cfg(target_os = "macos")]
fn windowed(app: &std::path::Path) -> Vec<String> {
    let Ok(entries) = std::fs::read_dir(app.join("Contents").join("MacOS")) else {
        return Vec::new();
    };
    entries
        .filter_map(Result::ok)
        .take(200)
        .map(|entry| entry.path())
        .filter(|path| path.extension().and_then(|e| e.to_str()) == Some("app"))
        // A link could name an app that lies somewhere else.
        .filter(|path| path.symlink_metadata().is_ok_and(|meta| meta.is_dir()))
        .filter_map(|path| seen_app(&info(&path)?))
        .take(4)
        .collect()
}

/// The bundle id of an app that shows itself in the Dock.
#[cfg(any(target_os = "macos", test))]
fn seen_app(info: &Value) -> Option<String> {
    let yes = |key: &str| match info.get(key) {
        Some(Value::Bool(on)) => *on,
        Some(Value::Number(n)) => n.as_i64() != Some(0),
        Some(Value::String(text)) => text != "0" && !text.eq_ignore_ascii_case("no"),
        _ => false,
    };
    if yes("LSUIElement") || yes("LSBackgroundOnly") {
        return None;
    }
    let id = info.get("CFBundleIdentifier")?.as_str()?;
    Some(id.chars().take(255).collect())
}

/// The apps with a desktop entry, read once.
#[cfg(not(target_os = "macos"))]
pub fn installed(home: &std::path::Path) -> Vec<App> {
    let data = std::env::var("XDG_DATA_DIRS").unwrap_or_default();
    let mut folders = vec![home.join(".local/share/applications")];
    folders.extend(
        data.split(':')
            .chain(["/usr/local/share", "/usr/share"])
            .filter(|dir| dir.starts_with('/'))
            .map(|dir| std::path::Path::new(dir).join("applications")),
    );
    let mut apps: Vec<App> = Vec::new();
    for folder in folders {
        let Ok(entries) = std::fs::read_dir(&folder) else {
            continue;
        };
        for entry in entries.filter_map(Result::ok).take(4000) {
            let path = entry.path();
            let Some(id) = path
                .file_name()
                .and_then(|name| name.to_str())
                .and_then(|name| name.strip_suffix(".desktop"))
            else {
                continue;
            };
            let Ok(text) = std::fs::read_to_string(&path) else {
                continue;
            };
            if let Some(app) = from_entry(id, &text, &program) {
                // The person's own entry comes first and hides the system's.
                if !apps.iter().any(|known| known.also[0] == app.also[0]) {
                    apps.push(app);
                }
            }
        }
    }
    apps
}

/// One desktop entry as an app, or None for one that is hidden or runs nothing.
#[cfg(any(not(target_os = "macos"), test))]
fn from_entry(id: &str, text: &str, program: &dyn Fn(&str) -> Option<String>) -> Option<App> {
    let main = text
        .split("\n[")
        .find(|part| part.trim_start_matches('[').starts_with("Desktop Entry]"))?;
    let value = |key: &str| {
        main.lines()
            .filter_map(|line| line.split_once('='))
            .find(|(name, _)| name.trim() == key)
            .map(|(_, value)| value.trim().to_string())
    };
    let yes = |key: &str| value(key).is_some_and(|v| v.eq_ignore_ascii_case("true"));
    if yes("Hidden") || yes("NoDisplay") || value("Type").is_some_and(|t| t != "Application") {
        return None;
    }
    let exec = value("Exec")?;
    // `env A=b app %U`: what is run is the first word that is no setting.
    let word = exec
        .split_whitespace()
        .map(|word| word.trim_matches('"'))
        .find(|word| *word != "env" && !word.ends_with("/env") && !word.contains('='))?;
    let path = program(word)?;
    let file = path.rsplit('/').next().unwrap_or(&path).to_string();
    Some(App {
        bundle_id: path.clone(),
        name: value("Name").map(|n| n.chars().filter(|c| !c.is_control()).take(80).collect()),
        path,
        also: vec![id.to_string(), file, word.to_string()],
        inside: Vec::new(),
    })
}

/// The real file a command starts. Many are a small script whose last line
/// hands over to the program; that program is the one with the window.
#[cfg(not(target_os = "macos"))]
fn program(word: &str) -> Option<String> {
    let found = if word.starts_with('/') {
        std::path::PathBuf::from(word)
    } else {
        ["/usr/local/bin", "/usr/bin", "/bin", "/snap/bin"]
            .iter()
            .map(|dir| std::path::Path::new(dir).join(word))
            .find(|path| path.is_file())?
    };
    let mut path = found.canonicalize().ok()?;
    for _ in 0..3 {
        let Some(next) = hands_over(&path) else { break };
        path = next;
    }
    path.to_str().map(str::to_string)
}

#[cfg(not(target_os = "macos"))]
fn hands_over(path: &std::path::Path) -> Option<std::path::PathBuf> {
    use std::io::Read;
    let mut text = Vec::new();
    std::fs::File::open(path)
        .ok()?
        .take(64 * 1024)
        .read_to_end(&mut text)
        .ok()?;
    if !text.starts_with(b"#!") {
        return None;
    }
    let text = String::from_utf8_lossy(&text);
    text.lines()
        .rev()
        .filter_map(|line| line.trim().strip_prefix("exec "))
        .filter_map(|rest| rest.split_whitespace().next())
        .map(|word| word.trim_matches('"'))
        .filter(|word| word.starts_with('/'))
        .find_map(|word| std::path::Path::new(word).canonicalize().ok())
        .filter(|next| next.is_file())
}

#[cfg(test)]
mod tests {
    use super::*;

    fn app(id: &str, name: &str, path: &str) -> App {
        App {
            bundle_id: id.into(),
            name: Some(name.into()),
            path: path.into(),
            also: Vec::new(),
            inside: Vec::new(),
        }
    }

    #[test]
    fn only_an_app_with_a_face_counts_as_the_window() {
        let id = |info: Value| seen_app(&info);
        assert_eq!(
            id(json!({"CFBundleIdentifier": "com.electron.dockerdesktop"})).as_deref(),
            Some("com.electron.dockerdesktop")
        );
        for unseen in [
            json!({"CFBundleIdentifier": "x.y", "LSUIElement": true}),
            json!({"CFBundleIdentifier": "x.y", "LSUIElement": "1"}),
            json!({"CFBundleIdentifier": "x.y", "LSBackgroundOnly": 1}),
            json!({}),
        ] {
            assert_eq!(id(unseen), None);
        }
    }

    #[test]
    fn a_desktop_entry_names_the_program_behind_it() {
        let program = |word: &str| Some(format!("/usr/lib/{word}/{word}"));
        let text = "[Desktop Entry]\nType=Application\nName=Text Editor\nName[de]=Editor\nExec=env GTK_A=1 editor %U\n\n[Desktop Action new]\nName=New\nExec=other\n";
        let app = from_entry("org.example.Editor", text, &program).unwrap();
        assert_eq!(app.bundle_id, "/usr/lib/editor/editor");
        assert_eq!(app.name.as_deref(), Some("Text Editor"));
        let apps = [app];
        for query in [
            "text editor",
            "org.example.editor",
            "editor",
            "/usr/lib/editor/editor",
        ] {
            assert!(find(query, &apps).is_some(), "{query}");
        }
        for hidden in ["NoDisplay=true", "Hidden=true", "Type=Link"] {
            let text = format!("[Desktop Entry]\n{hidden}\nName=A\nExec=a\n");
            assert!(from_entry("a", &text, &program).is_none(), "{hidden}");
        }
    }

    #[test]
    fn finds_by_bundle_id_then_by_exact_name() {
        let apps = vec![
            app(
                "com.apple.calculator",
                "Calculator",
                "/System/Applications/Calculator.app",
            ),
            app(
                "com.apple.TextEdit",
                "TextEdit",
                "/System/Applications/TextEdit.app",
            ),
            app("com.a.notes", "Notes", "/Applications/Notes.app"),
            app("com.b.notes", "Notes", "/Applications/Notes 2.app"),
        ];
        assert_eq!(
            find("COM.APPLE.CALCULATOR", &apps).unwrap().name.as_deref(),
            Some("Calculator")
        );
        assert_eq!(
            find(" textedit ", &apps).unwrap().bundle_id,
            "com.apple.TextEdit"
        );
        assert!(find("Notes", &apps).is_none(), "two apps share the name");
        assert!(find("Calc", &apps).is_none(), "no partial names");
        assert!(find("", &apps).is_none());
    }
}
