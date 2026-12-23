#[path = "src/app_identity.rs"]
mod app_identity;

fn main() {
    // generate_context! embeds icons; cargo ignores them unless we watch here.
    println!("cargo:rerun-if-changed=icons");
    // GNU ld exports every symbol from the Tauri cdylib and blows past the
    // 65535 PE ordinal limit. Hide them; the desktop exe links the rlib.
    if std::env::var("CARGO_CFG_TARGET_OS").as_deref() == Ok("windows")
        && std::env::var("CARGO_CFG_TARGET_ENV").as_deref() == Ok("gnu")
    {
        println!("cargo::rustc-link-arg-cdylib=-Wl,--exclude-libs=ALL,--exclude-all-symbols");
    }
    export_identity();
    embed_host();
    tauri_build::build()
}

/// Puts the program for other machines (`npm run host:build`) into the app.
/// Without it the app builds all the same, and says so when a machine is added.
fn embed_host() {
    let archive = std::path::Path::new("../build/host/fibril-host.tar.gz");
    println!("cargo:rerun-if-changed={}", archive.display());
    let packed = std::fs::read(archive).unwrap_or_default();
    let program = std::fs::read_to_string("../build/host/program.json")
        .ok()
        .and_then(|text| serde_json::from_str::<serde_json::Value>(&text).ok())
        .and_then(|value| Some(value.get("program")?.as_str()?.to_string()))
        .unwrap_or_default();
    let out = std::env::var("OUT_DIR").expect("cargo sets OUT_DIR");
    std::fs::write(
        std::path::Path::new(&out).join("fibril-host.tar.gz"),
        if program.is_empty() {
            Vec::new()
        } else {
            packed
        },
    )
    .expect("write the host program");
    println!("cargo:rustc-env=FIBRIL_HOST_PROGRAM={program}");
}

/// The identifier and name `tauri dev --config src-tauri/tauri.dev.conf.json`
/// gives the build, for code that runs before Tauri's builder (the macOS dev
/// `.app` wrapper). `tauri_build::build()` already watches `TAURI_CONFIG`.
fn export_identity() {
    println!("cargo:rerun-if-changed=tauri.conf.json");
    println!("cargo:rerun-if-env-changed=TAURI_CONFIG");
    let base = std::fs::read_to_string("tauri.conf.json").expect("read tauri.conf.json");
    let base: serde_json::Value = serde_json::from_str(&base).expect("parse tauri.conf.json");
    let patch = std::env::var("TAURI_CONFIG").ok();
    let identity = app_identity::merged(&base, patch.as_deref())
        .unwrap_or_else(|error| panic!("app identity: {error}"));
    println!(
        "cargo:rustc-env=FIBRIL_APP_IDENTIFIER={}",
        identity.identifier
    );
    println!(
        "cargo:rustc-env=FIBRIL_PRODUCT_NAME={}",
        identity.product_name
    );
}
