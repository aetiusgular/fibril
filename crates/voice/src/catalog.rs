//! The models the user can choose from.

use std::path::{Path, PathBuf};

use crate::engine::EngineKind;

/// One downloadable model. The address names a commit, so the file behind it
/// cannot change, and the size and SHA-256 are those of that file.
#[derive(Debug, Clone, Copy, PartialEq, Eq)]
pub struct VoiceModel {
    pub id: &'static str,
    pub name: &'static str,
    pub about: &'static str,
    pub languages: &'static str,
    pub license: &'static str,
    pub license_url: &'static str,
    pub engine: EngineKind,
    pub file: &'static str,
    pub url: &'static str,
    pub sha256: &'static str,
    pub bytes: u64,
}

pub const DEFAULT_MODEL: &str = "parakeet-unified-en";

pub const MODELS: &[VoiceModel] = &[
    VoiceModel {
        id: DEFAULT_MODEL,
        name: "Parakeet Unified",
        about: "The most accurate of these in published tests. Shows words while you speak.",
        languages: "English",
        license: "NVIDIA Open Model License",
        license_url: "https://www.nvidia.com/en-us/agreements/enterprise-software/nvidia-open-model-license/",
        engine: EngineKind::TranscribeCpp,
        file: "parakeet-unified-en-0.6b-Q8_0.gguf",
        url: "https://huggingface.co/handy-computer/parakeet-unified-en-0.6b-gguf/resolve/843b1b175ace04f5a89d379c79e2518c0d065b25/parakeet-unified-en-0.6b-Q8_0.gguf",
        sha256: "4b50b6dd862bf6e346929aaf4f5eaacec003bfa3f56462d6c874b41ef2f38795",
        bytes: 731_357_568,
    },
    VoiceModel {
        id: "parakeet-v2-en",
        name: "Parakeet v2",
        about: "Nearly as accurate, under a standard open license.",
        languages: "English",
        license: "CC BY 4.0, NVIDIA",
        license_url: "https://creativecommons.org/licenses/by/4.0/",
        engine: EngineKind::TranscribeCpp,
        file: "parakeet-tdt-0.6b-v2-Q8_0.gguf",
        url: "https://huggingface.co/handy-computer/parakeet-tdt-0.6b-v2-gguf/resolve/58239cf6d0ecb0af921e7936c1e5e0a8dba91dbb/parakeet-tdt-0.6b-v2-Q8_0.gguf",
        sha256: "f0d0e99cebb6d3b83f1f7069b82b5d3c2e39a54545b0da039cb4bafd9c4e5caa",
        bytes: 729_574_912,
    },
    VoiceModel {
        id: "whisper-large-v3-turbo",
        name: "Whisper large-v3-turbo",
        about: "For languages other than English. Slower.",
        languages: "About 100 languages",
        license: "MIT, OpenAI",
        license_url: "https://github.com/openai/whisper/blob/main/LICENSE",
        engine: EngineKind::TranscribeCpp,
        file: "whisper-large-v3-turbo-Q8_0.gguf",
        url: "https://huggingface.co/handy-computer/whisper-large-v3-turbo-gguf/resolve/18ada752005f5fddef499256f9a458d0b37a203a/whisper-large-v3-turbo-Q8_0.gguf",
        sha256: "257aa7ec9121c22c167d5e2c49e3e76b4ba0e6e27ebc13074eba0a80f8190220",
        bytes: 886_381_728,
    },
];

pub fn find(id: &str) -> Option<&'static VoiceModel> {
    MODELS.iter().find(|model| model.id == id)
}

impl VoiceModel {
    pub fn path(&self, dir: &Path) -> PathBuf {
        dir.join(self.file)
    }

    /// Size of the file on disk, or None when there is none.
    pub fn size_on_disk(&self, dir: &Path) -> Option<u64> {
        std::fs::metadata(self.path(dir))
            .ok()
            .filter(|meta| meta.is_file())
            .map(|meta| meta.len())
    }

    pub fn ready(&self, dir: &Path) -> bool {
        self.size_on_disk(dir) == Some(self.bytes)
    }
}

#[cfg(test)]
mod tests {
    use super::*;
    use std::collections::HashSet;

    #[test]
    fn every_entry_is_complete_and_its_own() {
        let ids: HashSet<_> = MODELS.iter().map(|model| model.id).collect();
        let files: HashSet<_> = MODELS.iter().map(|model| model.file).collect();
        assert_eq!(ids.len(), MODELS.len());
        assert_eq!(files.len(), MODELS.len());
        for model in MODELS {
            assert_eq!(model.sha256.len(), 64, "{}", model.id);
            assert!(model.sha256.bytes().all(|b| b.is_ascii_hexdigit()));
            assert!(model.bytes > 0);
            assert!(!model.file.contains('/'));
            assert!(model.url.ends_with(model.file), "{}", model.id);
            assert!(model.license_url.starts_with("https://"));
            // A commit, never a branch that can move.
            let commit = model
                .url
                .split("/resolve/")
                .nth(1)
                .and_then(|rest| rest.split('/').next())
                .unwrap();
            assert_eq!(commit.len(), 40, "{}", model.id);
        }
    }

    #[test]
    fn the_default_is_in_the_list() {
        assert!(find(DEFAULT_MODEL).is_some());
        assert!(find("nothing").is_none());
    }
}
