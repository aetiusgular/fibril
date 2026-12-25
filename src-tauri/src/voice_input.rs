//! Voice input for the composer: the webview records 16 kHz mono 16-bit WAV and
//! `fibril-voice` turns it into text on this machine.
//!
//! The audio never leaves the computer. The only network call here is a model
//! download the user starts from Settings, Voice. The page names a model by its
//! id, never by a path or an address.

use std::path::PathBuf;
use std::sync::atomic::{AtomicBool, Ordering};
use std::sync::mpsc::{channel, Sender};
use std::sync::{Arc, Mutex, OnceLock};

use base64::Engine as _;
use fibril_voice::download::{download, Progress};
use fibril_voice::settings::{self, VoiceChoice};
use fibril_voice::speech::IDLE;
use fibril_voice::{engine, find, wav, Speech, VoiceModel, MODELS};
use serde::Serialize;
use tauri::ipc::Channel;
use tauri::{AppHandle, Emitter, Manager};

const PROGRESS_EVENT: &str = "fibril:voice-model-progress";

static DOWNLOADING: AtomicBool = AtomicBool::new(false);
static CANCEL_DOWNLOAD: AtomicBool = AtomicBool::new(false);
/// Reading and writing the choice is one step.
static CHOICE: Mutex<()> = Mutex::new(());

fn speech() -> &'static Speech {
    static SPEECH: OnceLock<Speech> = OnceLock::new();
    SPEECH.get_or_init(Speech::default)
}

#[derive(Serialize)]
#[serde(rename_all = "camelCase")]
pub struct VoiceStatus {
    /// Whether this build can turn speech into text at all.
    available: bool,
    selected: String,
    words: Vec<String>,
    models: Vec<ModelStatus>,
}

#[derive(Serialize)]
#[serde(rename_all = "camelCase")]
struct ModelStatus {
    id: &'static str,
    name: &'static str,
    about: &'static str,
    languages: &'static str,
    license: &'static str,
    license_url: &'static str,
    url: &'static str,
    sha256: &'static str,
    path: String,
    bytes: u64,
    /// Size of the file, or None when it does not exist.
    bytes_on_disk: Option<u64>,
}

/// The models, which one is chosen, and what is on disk.
#[tauri::command]
pub fn voice_status(app: AppHandle) -> Result<VoiceStatus, String> {
    let dir = voice_dir(&app)?;
    let choice = settings::load(&dir);
    Ok(VoiceStatus {
        available: engine::AVAILABLE,
        selected: choice.model,
        words: choice.words,
        models: MODELS
            .iter()
            .map(|model| ModelStatus {
                id: model.id,
                name: model.name,
                about: model.about,
                languages: model.languages,
                license: model.license,
                license_url: model.license_url,
                url: model.url,
                sha256: model.sha256,
                path: model.path(&dir).to_string_lossy().into_owned(),
                bytes: model.bytes,
                bytes_on_disk: model.size_on_disk(&dir),
            })
            .collect(),
    })
}

/// Loads the chosen model while the user is still speaking.
#[tauri::command]
pub async fn voice_prepare(app: AppHandle) -> Result<(), String> {
    blocking(move || {
        let dir = voice_dir(&app)?;
        speech().prepare(chosen(&settings::load(&dir))?, &dir)?;
        unload_when_idle();
        Ok(())
    })
    .await
}

/// The recording that shows its text while it goes on. One at a time.
struct Live {
    id: String,
    sound: Sender<Vec<f32>>,
    ended: Arc<AtomicBool>,
}

static LIVE: Mutex<Option<Live>> = Mutex::new(None);

/// Starts text while the user speaks: everything heard so far goes to `heard`
/// each time it changes. A model that cannot do this sends nothing.
#[tauri::command]
pub fn voice_live_start(app: AppHandle, id: String, heard: Channel<String>) -> Result<(), String> {
    let dir = voice_dir(&app)?;
    let model = chosen(&settings::load(&dir))?;
    let (sound, incoming) = channel();
    let ended = Arc::new(AtomicBool::new(false));
    let live = Live {
        id,
        sound,
        ended: ended.clone(),
    };
    if let Some(old) = lock_live().replace(live) {
        old.ended.store(true, Ordering::SeqCst);
    }
    std::thread::spawn(move || {
        // What goes wrong here shows when the recording is transcribed.
        let _ = speech().live(model, &dir, &incoming, &ended, |text| {
            let _ = heard.send(text);
        });
        unload_when_idle();
    });
    Ok(())
}

/// The next piece of sound: base64 of 16 kHz mono 16-bit samples.
#[tauri::command]
pub fn voice_live_feed(id: String, pcm_base64: String) -> Result<(), String> {
    let samples = wav::from_pcm16(&decode(&pcm_base64)?);
    if let Some(live) = lock_live().as_ref().filter(|live| live.id == id) {
        let _ = live.sound.send(samples);
    }
    Ok(())
}

#[tauri::command]
pub fn voice_live_end(id: String) {
    let mut live = lock_live();
    if live.as_ref().is_some_and(|live| live.id == id) {
        end(&mut live);
    }
}

fn lock_live() -> std::sync::MutexGuard<'static, Option<Live>> {
    LIVE.lock().unwrap_or_else(|e| e.into_inner())
}

/// A live text holds the model, so whatever else needs it ends that first.
fn end(live: &mut Option<Live>) {
    if let Some(live) = live.take() {
        live.ended.store(true, Ordering::SeqCst);
    }
}

/// Transcribe one recording. `wav_base64` is a 16 kHz mono 16-bit PCM WAV.
#[tauri::command]
pub async fn voice_transcribe(app: AppHandle, wav_base64: String) -> Result<String, String> {
    blocking(move || {
        let samples = wav::samples(&decode(&wav_base64)?)?;
        end(&mut lock_live());
        let dir = voice_dir(&app)?;
        let choice = settings::load(&dir);
        let text = speech().transcribe(chosen(&choice)?, &dir, &samples, &choice.words);
        unload_when_idle();
        text
    })
    .await
}

/// Download a model to `<app data>/voice/`, checking its SHA-256 before it is
/// used. Progress arrives as `fibril:voice-model-progress`. The model becomes the
/// chosen one when the chosen one is not there.
#[tauri::command]
pub async fn voice_download_model(app: AppHandle, id: String) -> Result<(), String> {
    let model = known(&id)?;
    let dir = voice_dir(&app)?;
    if DOWNLOADING.swap(true, Ordering::SeqCst) {
        return Err("A voice model is already downloading.".into());
    }
    CANCEL_DOWNLOAD.store(false, Ordering::SeqCst);
    let result = blocking(move || {
        download(model, &dir, &CANCEL_DOWNLOAD, |progress: Progress| {
            let _ = app.emit(PROGRESS_EVENT, progress);
        })?;
        change(&dir, |choice| {
            if !chosen(choice).is_ok_and(|current| current.ready(&dir)) {
                choice.model = model.id.into();
            }
        })
    })
    .await;
    DOWNLOADING.store(false, Ordering::SeqCst);
    result
}

/// Stop a running model download. Its partial file is removed.
#[tauri::command]
pub fn voice_cancel_download() {
    CANCEL_DOWNLOAD.store(true, Ordering::SeqCst);
}

#[tauri::command]
pub fn voice_select_model(app: AppHandle, id: String) -> Result<(), String> {
    let model = known(&id)?;
    change(&voice_dir(&app)?, |choice| choice.model = model.id.into())
}

/// Removes a downloaded model. It can be downloaded again.
#[tauri::command]
pub async fn voice_delete_model(app: AppHandle, id: String) -> Result<(), String> {
    let model = known(&id)?;
    blocking(move || {
        end(&mut lock_live());
        speech().unload();
        match std::fs::remove_file(model.path(&voice_dir(&app)?)) {
            Err(e) if e.kind() != std::io::ErrorKind::NotFound => Err(e.to_string()),
            _ => Ok(()),
        }
    })
    .await
}

/// The user's own words: names and terms the model should prefer.
#[tauri::command]
pub fn voice_set_words(app: AppHandle, words: Vec<String>) -> Result<(), String> {
    change(&voice_dir(&app)?, |choice| {
        choice.words = settings::tidy(&words)
    })
}

/// Lets the model go before the process ends.
pub fn close() {
    speech().close();
}

async fn blocking<T: Send + 'static>(
    work: impl FnOnce() -> Result<T, String> + Send + 'static,
) -> Result<T, String> {
    tauri::async_runtime::spawn_blocking(work)
        .await
        .map_err(|e| e.to_string())?
}

fn unload_when_idle() {
    let mark = speech().mark();
    std::thread::spawn(move || {
        std::thread::sleep(IDLE);
        speech().unload_unused_since(mark);
    });
}

fn known(id: &str) -> Result<&'static VoiceModel, String> {
    find(id).ok_or_else(|| "Fibril does not know this voice model.".into())
}

fn chosen(choice: &VoiceChoice) -> Result<&'static VoiceModel, String> {
    known(&choice.model)
}

fn change(dir: &std::path::Path, edit: impl FnOnce(&mut VoiceChoice)) -> Result<(), String> {
    let _one = CHOICE.lock().unwrap_or_else(|e| e.into_inner());
    let mut choice = settings::load(dir);
    edit(&mut choice);
    settings::save(dir, &choice)
}

fn voice_dir(app: &AppHandle) -> Result<PathBuf, String> {
    Ok(app
        .path()
        .app_data_dir()
        .map_err(|e| e.to_string())?
        .join("voice"))
}

fn decode(wav_base64: &str) -> Result<Vec<u8>, String> {
    // Base64 is 4 characters per 3 bytes. Refuse before decoding.
    if wav_base64.len() > wav::MAX_WAV_BYTES.div_ceil(3) * 4 {
        return Err("Recording is too long.".into());
    }
    base64::engine::general_purpose::STANDARD
        .decode(wav_base64)
        .map_err(|_| "Recording is not valid audio.".to_string())
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn decodes_base64_and_refuses_oversized_input_before_decoding() {
        assert_eq!(decode("AQID").unwrap(), [1, 2, 3]);
        assert!(decode("not base64!").is_err());
        let huge = "A".repeat(wav::MAX_WAV_BYTES.div_ceil(3) * 4 + 4);
        assert_eq!(decode(&huge).unwrap_err(), "Recording is too long.");
    }

    #[test]
    fn takes_only_models_from_the_list() {
        assert!(known("parakeet-unified-en").is_ok());
        assert!(known("../settings.json").is_err());
    }

    #[test]
    fn a_change_keeps_the_rest_of_the_choice() {
        let dir = std::env::temp_dir().join(format!("fibril-voice-{}", uuid::Uuid::new_v4()));
        change(&dir, |choice| choice.words = vec!["Fibril".into()]).unwrap();
        change(&dir, |choice| choice.model = "parakeet-v2-en".into()).unwrap();
        let choice = settings::load(&dir);
        assert_eq!(choice.words, ["Fibril"]);
        assert_eq!(choice.model, "parakeet-v2-en");
        std::fs::remove_dir_all(dir).unwrap();
    }
}
