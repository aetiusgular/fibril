//! The engine with a real model and real speech. Needs both on disk:
//! `FIBRIL_VOICE_DIR` holds the model files, `FIBRIL_VOICE_WAV` is a recording,
//! `FIBRIL_VOICE_EXPECT` a part of what it says.
//! cargo test -p fibril-voice --features engine --release -- --ignored --nocapture
#![cfg(feature = "engine")]

use std::path::PathBuf;
use std::time::Instant;

use fibril_voice::{find, wav, Speech, DEFAULT_MODEL};

#[test]
#[ignore = "needs a downloaded model"]
fn hears_a_real_recording() {
    let var = |name: &str| std::env::var(name).unwrap_or_else(|_| panic!("set {name}"));
    let dir = PathBuf::from(var("FIBRIL_VOICE_DIR"));
    let id = std::env::var("FIBRIL_VOICE_MODEL").unwrap_or(DEFAULT_MODEL.into());
    let words: Vec<String> = std::env::var("FIBRIL_VOICE_WORDS")
        .map(|list| list.split(',').map(str::to_string).collect())
        .unwrap_or_default();
    let model = find(&id).unwrap();
    let pcm = wav::samples(&std::fs::read(var("FIBRIL_VOICE_WAV")).unwrap()).unwrap();
    let speech = Speech::default();
    let start = Instant::now();
    speech.prepare(model, &dir).unwrap();
    println!("loaded in {:?}", start.elapsed());
    for _ in 0..2 {
        let start = Instant::now();
        let text = speech.transcribe(model, &dir, &pcm, &words).unwrap();
        println!(
            "{:.1} s of audio in {:?}: {text}",
            pcm.len() as f32 / 16_000.0,
            start.elapsed()
        );
        assert!(text.contains(&var("FIBRIL_VOICE_EXPECT")));
    }
    speech.close();
}
