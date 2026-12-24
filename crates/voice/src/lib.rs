//! Speech to text on this machine.
//!
//! Three parts that can change on their own: `catalog` lists the models,
//! `download` fetches one and checks it, and `engine` is the small interface a
//! speech engine fills in. A new model is one entry in the list. A new engine is
//! one more `EngineKind` and its `SpeechEngine`.

pub mod catalog;
pub mod download;
pub mod engine;
pub mod settings;
pub mod speech;
pub mod wav;

pub use catalog::{find, VoiceModel, DEFAULT_MODEL, MODELS};
pub use speech::Speech;
