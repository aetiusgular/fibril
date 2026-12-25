//! Keeps one model in memory while it is in use, and lets it go afterwards.

use std::path::Path;
use std::sync::atomic::{AtomicBool, AtomicU64, Ordering};
use std::sync::mpsc::{Receiver, RecvTimeoutError};
use std::sync::{Arc, Mutex, MutexGuard};
use std::time::Duration;

use crate::catalog::VoiceModel;
use crate::engine::{self, EngineKind, SpeechEngine};

const MAX_TEXT_CHARS: usize = 64 * 1024;
/// How long a live text waits for sound before it looks whether it is over.
const LOOK: Duration = Duration::from_millis(100);
pub const IDLE: Duration = Duration::from_secs(5 * 60);

type Open = fn(EngineKind, &Path, Arc<AtomicBool>) -> Result<Box<dyn SpeechEngine>, String>;

struct Loaded {
    id: &'static str,
    engine: Box<dyn SpeechEngine>,
}

pub struct Speech {
    open: Open,
    loaded: Mutex<Option<Loaded>>,
    /// Goes up with every use, so an old timer does not unload a used model.
    uses: AtomicU64,
    /// Set once, when the app quits.
    stop: Arc<AtomicBool>,
}

impl Default for Speech {
    fn default() -> Self {
        Self::with(engine::open)
    }
}

impl Speech {
    fn with(open: Open) -> Self {
        Self {
            open,
            loaded: Mutex::new(None),
            uses: AtomicU64::new(0),
            stop: Arc::new(AtomicBool::new(false)),
        }
    }

    fn lock(&self) -> MutexGuard<'_, Option<Loaded>> {
        self.loaded.lock().unwrap_or_else(|e| e.into_inner())
    }

    fn ensure<'a>(
        &self,
        slot: &'a mut Option<Loaded>,
        model: &'static VoiceModel,
        dir: &Path,
    ) -> Result<&'a mut Loaded, String> {
        self.uses.fetch_add(1, Ordering::SeqCst);
        if self.stop.load(Ordering::SeqCst) {
            return Err("Fibril is closing.".into());
        }
        if slot.as_ref().is_some_and(|loaded| loaded.id != model.id) {
            // Never two models in memory at once.
            *slot = None;
        }
        if slot.is_none() {
            if !model.ready(dir) {
                return Err("Voice model not downloaded. Open Settings, Voice.".into());
            }
            *slot = Some(Loaded {
                id: model.id,
                engine: (self.open)(model.engine, &model.path(dir), self.stop.clone())?,
            });
        }
        slot.as_mut().ok_or_else(|| "No voice model.".into())
    }

    /// Loads the model ahead of the recording's end.
    pub fn prepare(&self, model: &'static VoiceModel, dir: &Path) -> Result<(), String> {
        self.ensure(&mut self.lock(), model, dir).map(|_| ())
    }

    pub fn transcribe(
        &self,
        model: &'static VoiceModel,
        dir: &Path,
        pcm: &[f32],
        words: &[String],
    ) -> Result<String, String> {
        let mut slot = self.lock();
        let text = self
            .ensure(&mut slot, model, dir)?
            .engine
            .transcribe(pcm, words)?;
        Ok(one_line(&text))
    }

    /// Text while the speaker still talks, from sound that arrives on `sound`,
    /// until `ended` is set or the sender is gone. Holds the model that long.
    pub fn live(
        &self,
        model: &'static VoiceModel,
        dir: &Path,
        sound: &Receiver<Vec<f32>>,
        ended: &AtomicBool,
        mut heard: impl FnMut(String),
    ) -> Result<(), String> {
        let mut slot = self.lock();
        let loaded = self.ensure(&mut slot, model, dir)?;
        let mut next = || loop {
            if ended.load(Ordering::SeqCst) || self.stop.load(Ordering::SeqCst) {
                return None;
            }
            match sound.recv_timeout(LOOK) {
                Ok(pcm) => return Some(pcm),
                Err(RecvTimeoutError::Timeout) => {}
                Err(RecvTimeoutError::Disconnected) => return None,
            }
        };
        loaded
            .engine
            .live(&mut next, &mut |text| heard(one_line(text)))
    }

    /// A mark of now, for `unload_unused_since`.
    pub fn mark(&self) -> u64 {
        self.uses.load(Ordering::SeqCst)
    }

    /// Lets the model go, unless something used it after `mark`.
    pub fn unload_unused_since(&self, mark: u64) {
        let mut slot = self.lock();
        if self.mark() == mark {
            *slot = None;
        }
    }

    pub fn unload(&self) {
        *self.lock() = None;
    }

    /// For the end of the app. Metal aborts the process when a model is still
    /// loaded while the library is torn down (`ggml_metal_rsets_free`), so stop
    /// what runs and let the model go first.
    pub fn close(&self) {
        self.stop.store(true, Ordering::SeqCst);
        self.unload();
    }
}

/// One line of plain text. Whisper marks silence as `[BLANK_AUDIO]`.
fn one_line(text: &str) -> String {
    text.replace("[BLANK_AUDIO]", " ")
        .split_whitespace()
        .collect::<Vec<_>>()
        .join(" ")
        .chars()
        .take(MAX_TEXT_CHARS)
        .collect()
}

#[cfg(test)]
mod tests {
    use super::*;
    use crate::catalog::MODELS;
    use crate::download::tests::scratch;

    struct Fake(String);
    impl SpeechEngine for Fake {
        fn transcribe(&mut self, pcm: &[f32], words: &[String]) -> Result<String, String> {
            Ok(format!(" {}\n {} {} ", self.0, pcm.len(), words.join("+")))
        }

        fn live(
            &mut self,
            next: &mut dyn FnMut() -> Option<Vec<f32>>,
            heard: &mut dyn FnMut(&str),
        ) -> Result<(), String> {
            let mut all = 0;
            while let Some(pcm) = next() {
                all += pcm.len();
                heard(&format!("heard\n{all}"));
            }
            Ok(())
        }
    }

    fn fake(
        _: EngineKind,
        path: &Path,
        _: Arc<AtomicBool>,
    ) -> Result<Box<dyn SpeechEngine>, String> {
        let name = path.file_name().unwrap().to_string_lossy().into_owned();
        Ok(Box::new(Fake(name)))
    }

    fn on_disk(name: &str) -> std::path::PathBuf {
        let dir = scratch(name);
        for model in MODELS {
            let file = std::fs::File::create(model.path(&dir)).unwrap();
            file.set_len(model.bytes).unwrap();
        }
        dir
    }

    fn loaded(speech: &Speech) -> Option<&'static str> {
        speech.lock().as_ref().map(|loaded| loaded.id)
    }

    #[test]
    fn swaps_the_model_and_keeps_one() {
        let dir = on_disk("swap");
        let speech = Speech::with(fake);
        let words = ["Fibril".to_string()];
        let first = speech
            .transcribe(&MODELS[0], &dir, &[0.0; 3], &words)
            .unwrap();
        assert_eq!(first, format!("{} 3 Fibril", MODELS[0].file));
        assert_eq!(loaded(&speech), Some(MODELS[0].id));
        let second = speech.transcribe(&MODELS[1], &dir, &[0.0], &[]).unwrap();
        assert_eq!(second, format!("{} 1", MODELS[1].file));
        assert_eq!(loaded(&speech), Some(MODELS[1].id));
        std::fs::remove_dir_all(dir).unwrap();
    }

    #[test]
    fn says_so_without_the_file_or_with_half_of_it() {
        let dir = scratch("missing");
        let speech = Speech::with(fake);
        assert!(speech
            .prepare(&MODELS[0], &dir)
            .unwrap_err()
            .contains("not downloaded"));
        std::fs::write(MODELS[0].path(&dir), b"half").unwrap();
        assert!(speech.prepare(&MODELS[0], &dir).is_err());
        std::fs::remove_dir_all(dir).unwrap();
    }

    #[test]
    fn unloads_only_a_model_nobody_used_since() {
        let dir = on_disk("idle");
        let speech = Speech::with(fake);
        speech.prepare(&MODELS[0], &dir).unwrap();
        let old = speech.mark();
        speech.prepare(&MODELS[0], &dir).unwrap();
        speech.unload_unused_since(old);
        assert!(loaded(&speech).is_some());
        speech.unload_unused_since(speech.mark());
        assert!(loaded(&speech).is_none());
        std::fs::remove_dir_all(dir).unwrap();
    }

    #[test]
    fn loads_nothing_once_the_app_closes() {
        let dir = on_disk("close");
        let speech = Speech::with(fake);
        speech.prepare(&MODELS[0], &dir).unwrap();
        speech.close();
        assert!(loaded(&speech).is_none());
        assert!(speech.prepare(&MODELS[0], &dir).is_err());
        assert!(loaded(&speech).is_none());
        std::fs::remove_dir_all(dir).unwrap();
    }

    #[test]
    fn gives_text_while_sound_arrives_then_frees_the_model() {
        let dir = on_disk("live");
        let speech = Speech::with(fake);
        let (send, sound) = std::sync::mpsc::channel();
        let ended = AtomicBool::new(false);
        send.send(vec![0.0; 2]).unwrap();
        send.send(vec![0.0; 3]).unwrap();
        let mut texts = Vec::new();
        speech
            .live(&MODELS[0], &dir, &sound, &ended, |text| {
                if text == "heard 5" {
                    ended.store(true, Ordering::SeqCst);
                    // Sound that was still waiting is left alone.
                    send.send(vec![0.0; 9]).unwrap();
                }
                texts.push(text);
            })
            .unwrap();
        assert_eq!(texts, ["heard 2", "heard 5"]);
        assert!(speech.transcribe(&MODELS[0], &dir, &[0.0], &[]).is_ok());
        std::fs::remove_dir_all(dir).unwrap();
    }

    #[test]
    fn closing_the_app_ends_a_live_text() {
        let dir = on_disk("live-close");
        let speech = Speech::with(fake);
        let (_send, sound) = std::sync::mpsc::channel();
        let never = AtomicBool::new(false);
        std::thread::scope(|scope| {
            let live = scope.spawn({
                let (speech, dir, never) = (&speech, &dir, &never);
                move || speech.live(&MODELS[0], dir, &sound, never, |_| {})
            });
            while speech.mark() == 0 {
                std::thread::yield_now();
            }
            speech.close();
            // Ok when it was already listening, refused when it was not yet.
            let _ = live.join().unwrap();
        });
        assert!(loaded(&speech).is_none());
        std::fs::remove_dir_all(dir).unwrap();
    }

    #[test]
    fn cleans_text_to_one_line() {
        assert_eq!(
            one_line(" Hello there.\n And again. [BLANK_AUDIO]\n"),
            "Hello there. And again."
        );
        assert_eq!(one_line("[BLANK_AUDIO]\n"), "");
        assert_eq!(
            one_line(&"a".repeat(MAX_TEXT_CHARS + 10)).len(),
            MAX_TEXT_CHARS
        );
    }
}
