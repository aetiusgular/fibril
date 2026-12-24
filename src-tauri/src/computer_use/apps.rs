//! Which apps a chat may be granted, and which carry a warning.
//!
//! An app is named by its bundle id. Fibril itself and the helper that holds
//! the macOS grants are never granted: an agent that could drive Fibril
//! could approve its own cards.

/// The longest bundle id taken. macOS has no documented limit; 255 matches a
/// file name and is far past any real one.
const MAX_BUNDLE_ID: usize = 255;

/// Bundle ids, or prefixes ending in `.`, that are never granted.
const NEVER: &[&str] = &[
    // Fibril, its dev build and anything it ships, the helper included.
    "com.fibril.",
    "com.fibril.desktop",
    "com.fibril.desktop.dev",
    "com.fibril.computer-use-helper",
    "com.fibril.computer-use-helper.dev",
    // Cua's own app. Fibril embeds the driver in its helper instead, and
    // the standalone app's grants are what note W warns against.
    "com.trycua.",
    // The screen lock and login window: driving them is driving the session.
    "com.apple.loginwindow",
    "com.apple.ScreenSaver.Engine",
    "com.apple.SecurityAgent",
    // Password stores: one approval would hand over every password.
    "com.apple.keychainaccess",
    "com.apple.Passwords",
    "com.1password.",
    "com.agilebits.",
    "com.bitwarden.",
    "com.lastpass.",
    "com.dashlane.",
];

/// On Linux an app is named by its program's own file. Programs that are never
/// granted there, by file name: what holds passwords or unlocks the session,
/// and Cua's own.
const NEVER_PROGRAMS: &[&str] = &[
    "cua-driver",
    "fibril",
    "fibril-computer-use-helper",
    "gcr-prompter",
    "gcr4-ssh-askpass",
    "gnome-keyring-daemon",
    "gnome-shell",
    "kwalletd5",
    "kwalletd6",
    "polkit-gnome-authentication-agent-1",
    "polkit-kde-authentication-agent-1",
    "polkit-mate-authentication-agent-1",
    "lxpolkit",
    "pkexec",
    "ssh-askpass",
    "seahorse",
    "kwalletmanager5",
    "keepassxc",
    "1password",
    "bitwarden",
    "bitwarden-desktop",
    "enpass",
    "gdm-x-session",
    "swaylock",
    "i3lock",
    "xscreensaver",
];
const TERMINAL_PROGRAMS: &[&str] = &[
    "xterm",
    "uxterm",
    "gnome-terminal-server",
    "kgx",
    "ptyxis",
    "konsole",
    "xfce4-terminal",
    "mate-terminal",
    "lxterminal",
    "terminator",
    "tilix",
    "kitty",
    "alacritty",
    "foot",
    "wezterm-gui",
    "ghostty",
    "urxvt",
    "st",
];
const FILE_PROGRAMS: &[&str] = &[
    "nautilus",
    "dolphin",
    "thunar",
    "nemo",
    "caja",
    "pcmanfm",
    "pcmanfm-qt",
];
const SETTINGS_PROGRAMS: &[&str] = &[
    "gnome-control-center",
    "systemsettings",
    "xfce4-settings-manager",
    "cinnamon-settings",
];
/// Editors that run code, and programs that run other people's: a window whose
/// process is `python3` is any Python program there is.
const CODE_PROGRAMS: &[&str] = &[
    "code",
    "codium",
    "cursor",
    "zed",
    "zed-editor",
    "sublime_text",
    "emacs",
    "gvim",
    "java",
    "node",
    "gjs-console",
    "electron",
    "wine64-preloader",
    "wine-preloader",
];

/// What the approval card warns about for an app (C5).
#[derive(Clone, Copy, Debug, PartialEq, Eq, serde::Serialize)]
#[serde(rename_all = "camelCase")]
pub enum AppWarning {
    /// A terminal: typing into it runs commands as you, outside every sandbox.
    Terminal,
    /// Finder: it can move, rename and delete any file you can.
    Finder,
    /// System Settings: it can change privacy grants, the firewall and users.
    SystemSettings,
    /// An editor or automation tool that can run code it is given.
    RunsCode,
    /// A browser: every site the person is signed in to.
    Browser,
}

const TERMINALS: &[&str] = &[
    "com.apple.terminal",
    "com.googlecode.iterm2",
    "com.mitchellh.ghostty",
    "dev.warp.warp-stable",
    "net.kovidgoyal.kitty",
    "io.alacritty",
    "org.alacritty",
    "com.github.wez.wezterm",
    "co.zeit.hyper",
    "com.microsoft.vscode",
    "com.todesktop.230313mzl4w4u92",
];
const FINDERS: &[&str] = &["com.apple.finder"];
/// Ids, or prefixes ending in `.`, of apps that run code they are given.
const RUNS_CODE: &[&str] = &[
    "com.apple.scripteditor2",
    "com.apple.shortcuts",
    "com.apple.automator",
    "com.apple.dt.xcode",
    "dev.zed.zed",
    "com.jetbrains.",
    "com.sublimetext.",
    "com.panic.nova",
    // Containers run what they are told to, with the folders they are given.
    "com.docker.docker",
    "com.electron.dockerdesktop",
    "dev.kdrag0n.macvirt",
    "io.podman_desktop.podmandesktop",
];
/// Ids, or prefixes ending in `.`, of web browsers.
const BROWSERS: &[&str] = &[
    "com.apple.safari",
    "com.apple.safaritechnologypreview",
    "com.google.chrome",
    "com.google.chrome.",
    "org.chromium.chromium",
    "org.mozilla.",
    "com.microsoft.edgemac",
    "com.microsoft.edgemac.",
    "com.brave.browser",
    "com.brave.browser.",
    "company.thebrowser.",
    "com.operasoftware.",
    "com.vivaldi.vivaldi",
    "app.zen-browser.zen",
    "com.duckduckgo.macos.browser",
    "com.kagi.kagimacos",
];
const BROWSER_PROGRAMS: &[&str] = &[
    "chrome",
    "chromium",
    "chromium-browser",
    "firefox",
    "firefox-bin",
    "firefox-esr",
    "librewolf",
    "zen",
    "zen-bin",
    "msedge",
    "brave",
    "vivaldi-bin",
    "opera",
    "epiphany",
];
const SETTINGS: &[&str] = &[
    "com.apple.systempreferences",
    "com.apple.settings",
    "com.apple.systemsettings",
];

/// Why a bundle id was refused.
#[derive(Clone, Debug, PartialEq, Eq)]
pub enum AppRefusal {
    Invalid,
    Never,
}

impl AppRefusal {
    pub fn message(&self) -> &'static str {
        match self {
            AppRefusal::Invalid if cfg!(target_os = "linux") => {
                "That is not the full path of a program."
            }
            AppRefusal::Invalid => "That is not a bundle id, such as com.apple.calculator.",
            AppRefusal::Never => {
                concat!(
                    env!("FIBRIL_PRODUCT_NAME"),
                    " never grants itself, its helper, Cua's own app or the login window."
                )
            }
        }
    }
}

/// The bundle id as given, if it is a well-formed reverse-DNS id. Names are
/// taken literally: no trimming of inner characters, no case change.
pub fn parse_bundle_id(raw: &str) -> Result<String, AppRefusal> {
    if cfg!(target_os = "linux") && raw.starts_with('/') {
        return parse_program(raw);
    }
    let id = raw.trim_matches(|c: char| c == ' ' || c == '\t');
    if id.is_empty() || id.len() > MAX_BUNDLE_ID {
        return Err(AppRefusal::Invalid);
    }
    if !id
        .chars()
        .all(|c| c.is_ascii_alphanumeric() || c == '.' || c == '-' || c == '_')
    {
        return Err(AppRefusal::Invalid);
    }
    let parts: Vec<&str> = id.split('.').collect();
    if parts.len() < 2 || parts.iter().any(|part| part.is_empty()) {
        return Err(AppRefusal::Invalid);
    }
    if is_never(id) {
        return Err(AppRefusal::Never);
    }
    Ok(id.to_string())
}

/// A program's file as Linux names it: absolute, without a detour, in plain
/// characters. Cua compares it with what the kernel says a process runs.
fn parse_program(path: &str) -> Result<String, AppRefusal> {
    let plain = path.len() <= 1024
        && path.starts_with('/')
        && !path.ends_with('/')
        && !path.contains("//")
        && !path.split('/').any(|part| part == "." || part == "..")
        && !path.chars().any(char::is_control);
    if !plain {
        return Err(AppRefusal::Invalid);
    }
    if is_never(path) {
        return Err(AppRefusal::Never);
    }
    Ok(path.to_string())
}

/// The last part of a program's path, lower case. None for a bundle id.
fn program_name(id: &str) -> Option<String> {
    id.starts_with('/')
        .then(|| id.rsplit('/').next().unwrap_or("").to_ascii_lowercase())
}

/// True for Fibril, its helper and the other ids in `NEVER`. Compared
/// without case, since Launch Services matches bundle ids without case.
pub fn is_never(id: &str) -> bool {
    if let Some(name) = program_name(id) {
        let own = std::env::current_exe().and_then(|exe| exe.canonicalize());
        return NEVER_PROGRAMS.contains(&name.as_str())
            || name.starts_with("pinentry")
            || own.is_ok_and(|own| own == std::path::Path::new(id));
    }
    let lower = id.to_ascii_lowercase();
    // The running app under whatever identifier it was built with, and
    // anything named beneath it, such as its dev build and helpers.
    let own = crate::APP_IDENTIFIER.to_ascii_lowercase();
    // The dev build may not drive the release build either.
    let own = own.strip_suffix(".dev").unwrap_or(&own);
    if lower == own || lower.starts_with(&format!("{own}.")) {
        return true;
    }
    NEVER.iter().any(|never| {
        let never = never.to_ascii_lowercase();
        if never.ends_with('.') {
            lower.starts_with(&never) || lower == never.trim_end_matches('.')
        } else {
            lower == never
        }
    })
}

/// Whether a list names an id, or a prefix of it that ends in `.`.
fn listed(list: &[&str], id: &str) -> bool {
    list.iter().any(|known| {
        if known.ends_with('.') {
            id.starts_with(known)
        } else {
            id == *known
        }
    })
}

/// The warning the card shows for this app, if any.
pub fn warning_for(id: &str) -> Option<AppWarning> {
    if let Some(name) = program_name(id) {
        let name = name.as_str();
        return if TERMINAL_PROGRAMS.contains(&name) {
            Some(AppWarning::Terminal)
        } else if FILE_PROGRAMS.contains(&name) {
            Some(AppWarning::Finder)
        } else if SETTINGS_PROGRAMS.contains(&name) {
            Some(AppWarning::SystemSettings)
        } else if BROWSER_PROGRAMS.contains(&name) {
            Some(AppWarning::Browser)
        } else if CODE_PROGRAMS.contains(&name) || name.starts_with("python") {
            Some(AppWarning::RunsCode)
        } else {
            None
        };
    }
    let lower = id.to_ascii_lowercase();
    if TERMINALS.contains(&lower.as_str()) {
        Some(AppWarning::Terminal)
    } else if FINDERS.contains(&lower.as_str()) {
        Some(AppWarning::Finder)
    } else if SETTINGS.contains(&lower.as_str()) {
        Some(AppWarning::SystemSettings)
    } else if listed(RUNS_CODE, &lower) {
        Some(AppWarning::RunsCode)
    } else if listed(BROWSERS, &lower) {
        Some(AppWarning::Browser)
    } else {
        None
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn takes_an_ordinary_bundle_id_as_given() {
        assert_eq!(
            parse_bundle_id("com.apple.calculator").unwrap(),
            "com.apple.calculator"
        );
        assert_eq!(
            parse_bundle_id("  com.Apple.Calculator ").unwrap(),
            "com.Apple.Calculator"
        );
    }

    #[test]
    fn a_program_is_named_by_its_file() {
        assert_eq!(
            parse_program("/usr/bin/xcalc").as_deref(),
            Ok("/usr/bin/xcalc")
        );
        for bad in [
            "xcalc",
            "/",
            "/usr/bin/",
            "/usr/../bin/x",
            "/a//b",
            "/a/./b",
            "/a\nb",
        ] {
            assert_eq!(parse_program(bad), Err(AppRefusal::Invalid), "{bad:?}");
        }
        let own = std::env::current_exe().unwrap().canonicalize().unwrap();
        for never in [
            "/usr/bin/pinentry-gtk-2",
            "/opt/1Password/1password",
            "/x/cua-driver",
            own.to_str().unwrap(),
        ] {
            assert_eq!(parse_program(never), Err(AppRefusal::Never), "{never}");
        }
        assert_eq!(warning_for("/usr/bin/xterm"), Some(AppWarning::Terminal));
        assert_eq!(
            warning_for("/usr/bin/python3.13"),
            Some(AppWarning::RunsCode)
        );
        assert_eq!(warning_for("/usr/bin/nautilus"), Some(AppWarning::Finder));
        assert_eq!(warning_for("/usr/bin/xcalc"), None);
        // Only Linux takes one from outside.
        assert_eq!(
            parse_bundle_id("/usr/bin/xcalc").is_ok(),
            cfg!(target_os = "linux")
        );
    }

    #[test]
    fn refuses_what_is_not_a_bundle_id() {
        for bad in [
            "",
            "calculator",
            "com..apple",
            ".com.apple",
            "com.apple.",
            "com.apple/calc",
            "com.apple calc",
            "com.apple.calc\u{a0}",
            "-rf.x\n",
            "../etc.passwd",
            &"a.".repeat(200),
        ] {
            assert_eq!(parse_bundle_id(bad), Err(AppRefusal::Invalid), "{bad:?}");
        }
    }

    #[test]
    fn never_grants_fibril_its_helper_or_cua() {
        for never in [
            "com.fibril.desktop",
            "COM.FIBRIL.DESKTOP",
            "com.fibril.computer-use-helper",
            "com.fibril",
            "com.trycua.driver",
            "com.apple.loginwindow",
            "com.apple.keychainaccess",
            "com.apple.Passwords",
            "com.1password.1password",
            "com.agilebits.onepassword7",
            "com.bitwarden.desktop",
        ] {
            assert_eq!(parse_bundle_id(never), Err(AppRefusal::Never), "{never}");
        }
        assert!(parse_bundle_id("com.fibrilx.app").is_ok());
    }

    #[test]
    fn never_grants_the_running_app_whatever_its_identifier() {
        let own = crate::APP_IDENTIFIER;
        let release = own.strip_suffix(".dev").unwrap_or(own);
        for never in [
            own.to_string(),
            own.to_ascii_uppercase(),
            format!("{own}.dev"),
            release.to_string(),
            format!("{release}.dev"),
            format!("{release}.computer-use"),
            format!("{release}.computer-use.dev"),
        ] {
            assert_eq!(parse_bundle_id(&never), Err(AppRefusal::Never), "{never}");
        }
    }

    #[test]
    fn the_dev_builds_are_named_on_the_never_list() {
        // Decision 1: the dev build has its own ids. Named outright, so a
        // narrower prefix later cannot let them through.
        for dev in [
            "com.fibril.desktop.dev",
            "com.fibril.computer-use-helper.dev",
        ] {
            assert!(NEVER.contains(&dev), "{dev} listed");
            assert_eq!(parse_bundle_id(dev), Err(AppRefusal::Never), "{dev}");
            assert_eq!(
                parse_bundle_id(&dev.to_ascii_uppercase()),
                Err(AppRefusal::Never)
            );
        }
    }

    #[test]
    fn warns_for_terminals_finder_and_settings() {
        assert_eq!(
            warning_for("com.apple.Terminal"),
            Some(AppWarning::Terminal)
        );
        assert_eq!(
            warning_for("com.googlecode.iterm2"),
            Some(AppWarning::Terminal)
        );
        assert_eq!(warning_for("com.apple.finder"), Some(AppWarning::Finder));
        assert_eq!(
            warning_for("com.apple.systempreferences"),
            Some(AppWarning::SystemSettings)
        );
        assert_eq!(
            warning_for("com.apple.ScriptEditor2"),
            Some(AppWarning::RunsCode)
        );
        assert_eq!(
            warning_for("com.jetbrains.pycharm"),
            Some(AppWarning::RunsCode)
        );
        assert_eq!(
            warning_for("com.apple.dt.Xcode"),
            Some(AppWarning::RunsCode)
        );
        for browser in [
            "com.google.Chrome",
            "com.google.Chrome.beta",
            "com.apple.Safari",
            "org.mozilla.firefox",
            "/opt/google/chrome/chrome",
            "/usr/lib/firefox/firefox",
        ] {
            assert_eq!(warning_for(browser), Some(AppWarning::Browser), "{browser}");
        }
        assert_eq!(warning_for("com.docker.docker"), Some(AppWarning::RunsCode));
        assert_eq!(warning_for("com.apple.calculator"), None);
    }
}
