//! What a speech engine has to do, and the engines there are.

use std::path::Path;
use std::sync::atomic::AtomicBool;
use std::sync::Arc;

/// Which program runs a model.
#[derive(Debug, Clone, Copy, PartialEq, Eq)]
pub enum EngineKind {
    /// https://github.com/handy-computer/transcribe.cpp
    TranscribeCpp,
}

/// A model in memory, ready to turn speech into text.
pub trait SpeechEngine: Send {
    /// `pcm` is 16 kHz mono, -1 to 1. `words` are terms the speaker uses; an
    /// engine or model that has no use for them leaves them out.
    fn transcribe(&mut self, pcm: &[f32], words: &[String]) -> Result<String, String>;
}

/// Whether this build has an engine at all.
pub const AVAILABLE: bool = cfg!(feature = "engine");

/// Loads `model`. A run stops early once `stop` is true.
#[cfg_attr(not(feature = "engine"), allow(unused_variables))]
pub fn open(
    kind: EngineKind,
    model: &Path,
    stop: Arc<AtomicBool>,
) -> Result<Box<dyn SpeechEngine>, String> {
    match kind {
        #[cfg(feature = "engine")]
        EngineKind::TranscribeCpp => {
            Ok(Box::new(transcribe_cpp_engine::Engine::open(model, stop)?))
        }
        #[cfg(not(feature = "engine"))]
        EngineKind::TranscribeCpp => Err("This build of Fibril has no voice input.".into()),
    }
}

#[cfg(feature = "engine")]
mod transcribe_cpp_engine {
    use super::*;
    use std::sync::atomic::Ordering;
    use std::sync::Once;
    use transcribe_cpp::{CancelToken, Feature, Model, RunOptions, Session};

    pub struct Engine {
        session: Session,
        takes_words: bool,
        cancel: CancelToken,
        stop: Arc<AtomicBool>,
    }

    impl Engine {
        pub fn open(path: &Path, stop: Arc<AtomicBool>) -> Result<Self, String> {
            check_processor()?;
            // Otherwise the library writes its details to stderr.
            static QUIET: Once = Once::new();
            QUIET.call_once(transcribe_cpp::disable_logging);
            let model = Model::load(path).map_err(|e| e.to_string())?;
            let takes_words = model.supports(Feature::Vocabulary);
            let mut session = model.session().map_err(|e| e.to_string())?;
            let cancel = CancelToken::new();
            session.set_cancel_token(&cancel);
            Ok(Self {
                session,
                takes_words,
                cancel,
                stop,
            })
        }
    }

    /// The engine is built for x86-64 with AVX2 (`.cargo/config.toml`), and would
    /// end the whole app on a processor without it.
    fn check_processor() -> Result<(), String> {
        #[cfg(all(target_arch = "x86_64", not(target_os = "macos")))]
        if !(std::arch::is_x86_feature_detected!("avx2")
            && std::arch::is_x86_feature_detected!("fma")
            && std::arch::is_x86_feature_detected!("f16c")
            && std::arch::is_x86_feature_detected!("bmi2"))
        {
            return Err("Voice input needs a processor with AVX2.".into());
        }
        Ok(())
    }

    impl SpeechEngine for Engine {
        fn transcribe(&mut self, pcm: &[f32], words: &[String]) -> Result<String, String> {
            let options = RunOptions {
                vocabulary: if self.takes_words {
                    words.to_vec()
                } else {
                    Vec::new()
                },
                ..Default::default()
            };
            // The library looks at its own flag, so pass ours on while it runs.
            let done = Arc::new(AtomicBool::new(false));
            let watcher = {
                let (done, stop, cancel) = (done.clone(), self.stop.clone(), self.cancel.clone());
                std::thread::spawn(move || {
                    while !done.load(Ordering::SeqCst) {
                        if stop.load(Ordering::SeqCst) {
                            cancel.cancel();
                            return;
                        }
                        std::thread::park_timeout(std::time::Duration::from_millis(50));
                    }
                })
            };
            let result = self.session.run(pcm, &options);
            done.store(true, Ordering::SeqCst);
            watcher.thread().unpark();
            let _ = watcher.join();
            result
                .map(|transcript| transcript.text)
                .map_err(|e| e.to_string())
        }
    }
}
