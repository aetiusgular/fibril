//! What the user chose: the model, and their own words.

use std::path::Path;

use serde::{Deserialize, Serialize};

use crate::catalog::{find, DEFAULT_MODEL};

pub const MAX_WORDS: usize = 200;
pub const MAX_WORD_CHARS: usize = 60;
const FILE: &str = "settings.json";

#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize)]
#[serde(default)]
pub struct VoiceChoice {
    pub model: String,
    pub words: Vec<String>,
}

impl Default for VoiceChoice {
    fn default() -> Self {
        Self {
            model: DEFAULT_MODEL.into(),
            words: Vec::new(),
        }
    }
}

/// The saved choice. The defaults when there is none, or it cannot be read, and
/// the default model when the saved one is no longer in the list.
pub fn load(dir: &Path) -> VoiceChoice {
    let mut choice: VoiceChoice = std::fs::read(dir.join(FILE))
        .ok()
        .and_then(|bytes| serde_json::from_slice(&bytes).ok())
        .unwrap_or_default();
    if find(&choice.model).is_none() {
        choice.model = DEFAULT_MODEL.into();
    }
    choice.words = tidy(&choice.words);
    choice
}

pub fn save(dir: &Path, choice: &VoiceChoice) -> Result<(), String> {
    std::fs::create_dir_all(dir).map_err(|e| e.to_string())?;
    let bytes = serde_json::to_vec_pretty(choice).map_err(|e| e.to_string())?;
    let next = dir.join("settings.json.new");
    std::fs::write(&next, bytes).map_err(|e| e.to_string())?;
    std::fs::rename(&next, dir.join(FILE)).map_err(|e| e.to_string())
}

/// One term each, no blanks, no repeats, in the order given.
pub fn tidy(words: &[String]) -> Vec<String> {
    let mut out: Vec<String> = Vec::new();
    for word in words {
        let word = word.split_whitespace().collect::<Vec<_>>().join(" ");
        if word.is_empty() || word.chars().count() > MAX_WORD_CHARS || out.contains(&word) {
            continue;
        }
        out.push(word);
        if out.len() == MAX_WORDS {
            break;
        }
    }
    out
}

#[cfg(test)]
mod tests {
    use super::*;
    use crate::download::tests::scratch;

    #[test]
    fn remembers_the_choice() {
        let dir = scratch("settings");
        assert_eq!(load(&dir), VoiceChoice::default());
        let choice = VoiceChoice {
            model: "parakeet-v2-en".into(),
            words: vec!["Fibril".into()],
        };
        save(&dir.join("new"), &choice).unwrap();
        assert_eq!(load(&dir.join("new")), choice);
        std::fs::remove_dir_all(dir).unwrap();
    }

    #[test]
    fn falls_back_when_the_file_is_broken_or_the_model_is_gone() {
        let dir = scratch("broken");
        std::fs::write(dir.join(FILE), b"{").unwrap();
        assert_eq!(load(&dir), VoiceChoice::default());
        std::fs::write(dir.join(FILE), br#"{"model":"old","words":["a"]}"#).unwrap();
        let choice = load(&dir);
        assert_eq!(choice.model, DEFAULT_MODEL);
        assert_eq!(choice.words, ["a"]);
        std::fs::remove_dir_all(dir).unwrap();
    }

    #[test]
    fn tidies_words() {
        let words = |list: &[&str]| list.iter().map(|w| w.to_string()).collect::<Vec<_>>();
        assert_eq!(
            tidy(&words(&[
                " llama-swap ",
                "",
                "Fibril",
                "Fibril",
                "Claude\n Code"
            ])),
            ["llama-swap", "Fibril", "Claude Code"]
        );
        assert!(tidy(&["a".repeat(MAX_WORD_CHARS + 1)]).is_empty());
        let many: Vec<_> = (0..500).map(|n| n.to_string()).collect();
        assert_eq!(tidy(&many).len(), MAX_WORDS);
    }
}
