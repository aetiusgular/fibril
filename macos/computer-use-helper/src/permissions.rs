//! The two things macOS has to allow this helper: Accessibility, to read and
//! press what is in a window, and Screen Recording, to take its picture.
//!
//! macOS keeps the Screen Recording answer per process (a process that was
//! refused goes on hearing "no" after the person allowed it), so the check
//! runs in a fresh child of this app. The child asks as part of the helper:
//! macOS credits it to the app that started it.

use serde_json::{json, Value};

/// The argument that makes this program print what macOS allows and end.
pub const CHECK_ARG: &str = "permissions";

pub const ACCESSIBILITY: &str = "accessibility";
pub const SCREEN_RECORDING: &str = "screenRecording";

#[derive(Clone, Copy, Debug, PartialEq, Eq)]
pub struct Allowed {
    pub accessibility: bool,
    pub screen_recording: bool,
}

impl Allowed {
    pub fn to_json(self) -> Value {
        json!({ACCESSIBILITY: self.accessibility, SCREEN_RECORDING: self.screen_recording})
    }

    /// What the child printed. None for anything else.
    #[cfg(any(target_os = "macos", test))]
    pub fn parse(line: &str) -> Option<Self> {
        let value: Value = serde_json::from_str(line.trim()).ok()?;
        Some(Self {
            accessibility: value.get(ACCESSIBILITY)?.as_bool()?,
            screen_recording: value.get(SCREEN_RECORDING)?.as_bool()?,
        })
    }
}

/// What this very process may do.
#[cfg(target_os = "macos")]
pub fn own() -> Allowed {
    Allowed {
        accessibility: crate::macos::accessibility_allowed(false),
        screen_recording: crate::macos::screen_recording_allowed(false),
    }
}

/// Linux has no such switches: the driver works with what the desktop gives.
#[cfg(not(target_os = "macos"))]
pub fn own() -> Allowed {
    Allowed {
        accessibility: true,
        screen_recording: true,
    }
}

/// Has macOS ask the person, which also puts the helper on the list in System
/// Settings. macOS shows its question once; after that only the list helps.
pub fn ask(which: &str) {
    #[cfg(target_os = "macos")]
    match which {
        ACCESSIBILITY => {
            crate::macos::accessibility_allowed(true);
        }
        SCREEN_RECORDING => {
            crate::macos::screen_recording_allowed(true);
        }
        _ => {}
    }
    #[cfg(not(target_os = "macos"))]
    let _ = which;
}

/// What macOS allows now, from a fresh process.
#[cfg(target_os = "macos")]
pub fn now() -> Allowed {
    use std::process::{Command, Stdio};
    std::env::current_exe()
        .ok()
        .and_then(|exe| {
            Command::new(exe)
                .arg(CHECK_ARG)
                .env_clear()
                .stdin(Stdio::null())
                .stderr(Stdio::null())
                .output()
                .ok()
        })
        .and_then(|output| Allowed::parse(&String::from_utf8_lossy(&output.stdout)))
        .unwrap_or_else(own)
}

#[cfg(not(target_os = "macos"))]
pub fn now() -> Allowed {
    own()
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn reads_back_what_the_child_prints() {
        for (accessibility, screen_recording) in [(true, false), (false, true), (true, true)] {
            let allowed = Allowed {
                accessibility,
                screen_recording,
            };
            assert_eq!(
                Allowed::parse(&format!("{}\n", allowed.to_json())),
                Some(allowed)
            );
        }
        assert_eq!(Allowed::parse(""), None);
        assert_eq!(Allowed::parse(r#"{"accessibility":true}"#), None);
    }
}
