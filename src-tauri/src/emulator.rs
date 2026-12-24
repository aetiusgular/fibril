//! Phones on this computer: Apple's simulators through `simctl` and
//! `serve-sim`, Android's emulators through `adb` and `emulator`.
//!
//! The commands and the way input is sent follow Orca's emulator pane
//! (github.com/stablyai/orca, src/main/emulator, MIT). serve-sim is
//! github.com/EvanBacon/serve-sim (Apache-2.0), fetched by npx when used.

use serde::Serialize;
use serde_json::Value;
use std::collections::BTreeMap;
use std::io::{Read, Write};
use std::net::TcpStream;
use std::path::PathBuf;
use std::process::{Command, Stdio};
use std::sync::Mutex;
use std::time::{Duration, Instant};

/// The version Orca ships; a newer one is taken on purpose, not by chance.
const SERVE_SIM: &str = "serve-sim@0.1.50";

#[derive(Debug, Clone, PartialEq, Serialize)]
pub struct Device {
    /// `ios:<udid>`, `android:<serial>`, or `avd:<name>` for one that is off.
    id: String,
    name: String,
    os: String,
    on: bool,
}

#[derive(Debug, Serialize, Default, PartialEq)]
#[serde(rename_all = "camelCase")]
pub struct Live {
    id: String,
    /// Moving pictures, when the device has them. Else ask for one at a time.
    stream_url: Option<String>,
    /// Where touches go, for the same devices. serve-sim refuses a page from
    /// another address, so they go through `emulator_touch`.
    ws_url: Option<String>,
    /// Lies on its side already.
    wide: bool,
}

#[derive(Debug, Clone, serde::Deserialize, Serialize)]
pub struct Touch {
    #[serde(rename = "type")]
    kind: TouchKind,
    /// From 0 to 1, from the top left.
    x: f64,
    y: f64,
    #[serde(skip_serializing_if = "Option::is_none")]
    edge: Option<u8>,
}

#[derive(Debug, Clone, Copy, serde::Deserialize, Serialize)]
#[serde(rename_all = "lowercase")]
enum TouchKind {
    Begin,
    Move,
    End,
}

/// Where each started simulator takes touches, and the open line to it.
static LINES: Mutex<BTreeMap<String, (String, Option<TcpStream>)>> = Mutex::new(BTreeMap::new());

fn lines() -> std::sync::MutexGuard<'static, BTreeMap<String, (String, Option<TcpStream>)>> {
    LINES
        .lock()
        .unwrap_or_else(std::sync::PoisonError::into_inner)
}

/// One WebSocket message with a touch: the byte 3 and then JSON.
fn touch_frame(touch: &Touch, mask: [u8; 4]) -> Result<Vec<u8>, String> {
    let mut payload = vec![3u8];
    let mut touch = touch.clone();
    (touch.x, touch.y) = (touch.x.clamp(0.0, 1.0), touch.y.clamp(0.0, 1.0));
    serde_json::to_writer(&mut payload, &touch).map_err(|e| e.to_string())?;
    let length = u8::try_from(payload.len())
        .ok()
        .filter(|length| *length < 126)
        .ok_or("Not a touch.")?;
    let mut frame = vec![0x82, 0x80 | length];
    frame.extend(mask);
    frame.extend(payload.iter().zip(mask.iter().cycle()).map(|(b, m)| b ^ m));
    Ok(frame)
}

fn open_line(ws_url: &str) -> Result<TcpStream, String> {
    let url = url::Url::parse(ws_url).map_err(|e| e.to_string())?;
    let port = url.port_or_known_default().ok_or("No port.")?;
    let mut line = TcpStream::connect_timeout(
        &std::net::SocketAddr::from(([127, 0, 0, 1], port)),
        Duration::from_secs(3),
    )
    .map_err(|e| format!("The simulator takes no touches: {e}"))?;
    let _ = line.set_nodelay(true);
    let _ = line.set_write_timeout(Some(Duration::from_secs(3)));
    let _ = line.set_read_timeout(Some(Duration::from_secs(3)));
    let key = base64::Engine::encode(
        &base64::engine::general_purpose::STANDARD,
        uuid::Uuid::new_v4().as_bytes(),
    );
    // Whole, not in pieces: a quick answer would cut the rest off.
    let hello = format!(
        "GET {} HTTP/1.1\r\nHost: 127.0.0.1:{port}\r\nUpgrade: websocket\r\nConnection: Upgrade\r\nSec-WebSocket-Key: {key}\r\nSec-WebSocket-Version: 13\r\n\r\n",
        url.path()
    );
    line.write_all(hello.as_bytes())
        .map_err(|e| e.to_string())?;
    let mut head = Vec::new();
    let mut byte = [0u8];
    while !head.ends_with(b"\r\n\r\n") && head.len() < 8192 {
        line.read_exact(&mut byte).map_err(|e| e.to_string())?;
        head.push(byte[0]);
    }
    if !head.starts_with(b"HTTP/1.1 101") {
        return Err("The simulator takes no touches from here.".into());
    }
    // What it says back is not needed, and must not pile up.
    if let Ok(mut back) = line.try_clone() {
        let _ = back.set_read_timeout(None);
        std::thread::spawn(move || {
            let mut rest = [0u8; 4096];
            while matches!(back.read(&mut rest), Ok(n) if n > 0) {}
        });
    }
    Ok(line)
}

/// Whether serve-sim turned this phone earlier. It answers beside the touches.
fn lies_wide(ws_url: &str) -> bool {
    let ask = || {
        let url = url::Url::parse(ws_url).ok()?;
        let port = url.port_or_known_default()?;
        let to = std::net::SocketAddr::from(([127, 0, 0, 1], port));
        let mut line = TcpStream::connect_timeout(&to, Duration::from_secs(2)).ok()?;
        line.set_read_timeout(Some(Duration::from_secs(2))).ok()?;
        let path = url.path().strip_suffix("/ws")?;
        line.write_all(
            format!("GET {path}/config HTTP/1.0\r\nHost: 127.0.0.1:{port}\r\n\r\n").as_bytes(),
        )
        .ok()?;
        let mut answer = String::new();
        line.take(8192).read_to_string(&mut answer).ok()?;
        let json: Value = serde_json::from_str(answer.split_once("\r\n\r\n")?.1).ok()?;
        Some(json["orientation"] == "landscape_left")
    };
    ask().unwrap_or(false)
}

/// Touches for a simulator, in their order.
#[tauri::command(async)]
pub fn emulator_touch(id: String, touches: Vec<Touch>) -> Result<(), String> {
    let mut lines = lines();
    let (ws_url, line) = lines.get_mut(&id).ok_or("This phone is not connected.")?;
    let mask = || {
        let id = uuid::Uuid::new_v4();
        let b = id.as_bytes();
        [b[0], b[1], b[2], b[3]]
    };
    for touch in touches.iter().take(200) {
        let frame = touch_frame(touch, mask())?;
        let sent = match line {
            Some(open) => open.write_all(&frame).is_ok(),
            None => false,
        };
        if !sent {
            let mut fresh = open_line(ws_url)?;
            fresh.write_all(&frame).map_err(|e| e.to_string())?;
            *line = Some(fresh);
        }
    }
    Ok(())
}

enum Phone<'a> {
    Ios(&'a str),
    Android(&'a str),
    Avd(&'a str),
}

fn phone(id: &str) -> Result<Phone<'_>, String> {
    let (kind, name) = id.split_once(':').ok_or("Not a device.")?;
    let plain = !name.is_empty()
        && name.len() <= 100
        && !name.starts_with('-')
        && name
            .bytes()
            .all(|b| b.is_ascii_alphanumeric() || matches!(b, b'-' | b'_' | b'.' | b':'));
    match (kind, plain) {
        ("ios", true) => Ok(Phone::Ios(name)),
        ("android", true) => Ok(Phone::Android(name)),
        ("avd", true) => Ok(Phone::Avd(name)),
        _ => Err("Not a device.".into()),
    }
}

fn sdk(tool: &str) -> Option<PathBuf> {
    let (dir, file) = if tool == "adb" {
        ("platform-tools", "adb")
    } else {
        ("emulator", "emulator")
    };
    let homes = [
        std::env::var_os("ANDROID_HOME").map(PathBuf::from),
        std::env::var_os("ANDROID_SDK_ROOT").map(PathBuf::from),
        Some(crate::fs::expand_home("~/Library/Android/sdk")),
        Some(crate::fs::expand_home("~/Android/Sdk")),
    ];
    homes
        .into_iter()
        .flatten()
        .map(|home| home.join(dir).join(file))
        .find(|path| path.is_file())
        .or_else(|| crate::harness::which_via_login_shell(tool))
}

fn run(program: PathBuf, args: &[&str], seconds: u64) -> Result<Vec<u8>, String> {
    let name = program
        .file_name()
        .map_or_else(String::new, |n| n.to_string_lossy().into_owned());
    let mut child = Command::new(&program)
        .args(args)
        .env("PATH", crate::harness::gui_search_path())
        // serve-sim: no control daemon that would outlive the app.
        .env("SERVE_SIM_CONTROL", "0")
        .stdin(Stdio::null())
        .stdout(Stdio::piped())
        .stderr(Stdio::piped())
        .spawn()
        .map_err(|e| format!("{name} did not start: {e}"))?;
    let (mut out, mut err) = (child.stdout.take(), child.stderr.take());
    let read = |pipe: Option<Box<dyn std::io::Read + Send>>| {
        std::thread::spawn(move || {
            let mut bytes = Vec::new();
            if let Some(mut pipe) = pipe {
                let _ = pipe.read_to_end(&mut bytes);
            }
            bytes
        })
    };
    let out = read(out.take().map(|p| Box::new(p) as _));
    let err = read(err.take().map(|p| Box::new(p) as _));
    let until = Instant::now() + Duration::from_secs(seconds);
    let status = loop {
        if let Some(status) = child.try_wait().map_err(|e| e.to_string())? {
            break status;
        }
        if Instant::now() > until {
            let _ = child.kill();
            let _ = child.wait();
            return Err(format!("{name} did not answer in {seconds} seconds."));
        }
        std::thread::sleep(Duration::from_millis(15));
    };
    let bytes = out.join().unwrap_or_default();
    if status.success() {
        return Ok(bytes);
    }
    let said = String::from_utf8_lossy(&err.join().unwrap_or_default())
        .lines()
        .rev()
        .find(|line| !line.trim().is_empty())
        .unwrap_or("no reason given")
        .trim()
        .chars()
        .take(300)
        .collect::<String>();
    Err(format!("{name}: {said}"))
}

fn adb(args: &[&str], seconds: u64) -> Result<Vec<u8>, String> {
    run(
        sdk("adb").ok_or("Android's adb was not found.")?,
        args,
        seconds,
    )
}
fn simctl(args: &[&str], seconds: u64) -> Result<Vec<u8>, String> {
    if !cfg!(target_os = "macos") {
        return Err("Apple's simulators need a Mac.".into());
    }
    let mut all = vec!["simctl"];
    all.extend(args);
    run("/usr/bin/xcrun".into(), &all, seconds)
}
fn serve_sim(args: &[&str], seconds: u64) -> Result<Vec<u8>, String> {
    let npx = crate::harness::which_via_login_shell("npx")
        .ok_or("Showing a simulator needs Node.js, for npx.")?;
    let mut all = vec!["-y", SERVE_SIM];
    all.extend(args);
    run(npx, &all, seconds)
}

fn parse_simulators(json: &[u8]) -> Vec<Device> {
    let Ok(root) = serde_json::from_slice::<Value>(json) else {
        return Vec::new();
    };
    let mut out = Vec::new();
    for (runtime, devices) in root["devices"].as_object().into_iter().flatten() {
        // com.apple.CoreSimulator.SimRuntime.iOS-26-0
        let os = runtime.rsplit('.').next().unwrap_or(runtime);
        let mut parts = os.splitn(2, '-');
        let os = format!(
            "{} {}",
            parts.next().unwrap_or_default(),
            parts.next().unwrap_or_default().replace('-', ".")
        );
        for device in devices.as_array().into_iter().flatten() {
            let (Some(name), Some(udid)) = (device["name"].as_str(), device["udid"].as_str())
            else {
                continue;
            };
            if device["isAvailable"].as_bool() == Some(false) {
                continue;
            }
            out.push(Device {
                id: format!("ios:{udid}"),
                name: name.into(),
                os: os.trim().into(),
                on: device["state"].as_str() == Some("Booted"),
            });
        }
    }
    out
}

/// `emulator-5554  device product:... model:sdk_gphone64_arm64 device:...`
fn parse_adb(text: &str) -> Vec<Device> {
    text.lines()
        .skip(1)
        .filter_map(|line| {
            let mut words = line.split_whitespace();
            let (serial, state) = (words.next()?, words.next()?);
            let model = words.find_map(|word| word.strip_prefix("model:"));
            (state == "device").then(|| Device {
                id: format!("android:{serial}"),
                name: model.unwrap_or(serial).replace('_', " "),
                os: "Android".into(),
                on: true,
            })
        })
        .collect()
}

#[tauri::command(async)]
pub fn emulator_devices() -> Result<Vec<Device>, String> {
    let mut devices = Vec::new();
    if cfg!(target_os = "macos") {
        if let Ok(json) = simctl(&["list", "devices", "available", "-j"], 30) {
            devices.extend(parse_simulators(&json));
        }
    }
    if sdk("adb").is_some() {
        if let Ok(text) = adb(&["devices", "-l"], 15) {
            devices.extend(parse_adb(&String::from_utf8_lossy(&text)));
        }
    }
    if let Some(emulator) = sdk("emulator") {
        let running: Vec<String> = devices
            .iter()
            .filter_map(|device| device.id.strip_prefix("android:"))
            .filter_map(|serial| adb(&["-s", serial, "emu", "avd", "name"], 5).ok())
            .filter_map(|out| {
                String::from_utf8_lossy(&out)
                    .lines()
                    .next()
                    .map(|line| line.trim().to_string())
            })
            .collect();
        if let Ok(text) = run(emulator, &["-list-avds"], 15) {
            for name in String::from_utf8_lossy(&text).lines().map(str::trim) {
                // It prints notes between the names.
                let listed = phone(&format!("avd:{name}")).is_ok();
                if listed && !running.iter().any(|on| on == name) {
                    devices.push(Device {
                        id: format!("avd:{name}"),
                        name: name.replace('_', " "),
                        os: "Android".into(),
                        on: false,
                    });
                }
            }
        }
    }
    if devices.is_empty() && !cfg!(target_os = "macos") && sdk("adb").is_none() {
        return Err(
            "No phones here. Install Android Studio for Android's; Apple's need a Mac.".into(),
        );
    }
    Ok(devices)
}

fn serials() -> Vec<String> {
    adb(&["devices", "-l"], 15).map_or_else(
        |_| Vec::new(),
        |text| {
            parse_adb(&String::from_utf8_lossy(&text))
                .into_iter()
                .map(|device| device.id)
                .collect()
        },
    )
}

fn parse_stream(raw: &[u8], id: &str) -> Result<Live, String> {
    let text = String::from_utf8_lossy(raw);
    let json: Value = text
        .lines()
        .rev()
        .find_map(|line| serde_json::from_str(line.trim()).ok())
        .or_else(|| serde_json::from_str(text.trim()).ok())
        .ok_or("serve-sim did not say where the picture is.")?;
    // One device may come as a list of one.
    let json = json
        .as_array()
        .and_then(|list| list.first())
        .unwrap_or(&json);
    let local = |key: &str| {
        json[key]
            .as_str()
            .filter(|address| {
                url::Url::parse(address)
                    .is_ok_and(|url| matches!(url.host_str(), Some("localhost" | "127.0.0.1")))
            })
            .map(str::to_string)
    };
    match (local("streamUrl"), local("wsUrl")) {
        (Some(stream), Some(ws)) => Ok(Live {
            id: id.into(),
            stream_url: Some(stream),
            ws_url: Some(ws),
            wide: false,
        }),
        _ => Err("serve-sim did not say where the picture is.".into()),
    }
}

/// Turns the device on when it is off, and says how to see it.
#[tauri::command(async)]
pub fn emulator_start(id: String) -> Result<Live, String> {
    match phone(&id)? {
        Phone::Ios(udid) => {
            // Already on is an error to simctl and fine here.
            if let Err(error) = simctl(&["boot", udid], 120) {
                if !error.contains("current state: Booted") {
                    return Err(error);
                }
            }
            simctl(&["bootstatus", udid], 180)?;
            let mut live = parse_stream(&serve_sim(&["--detach", "-q", udid], 180)?, &id)?;
            if let Some(ws_url) = &live.ws_url {
                live.wide = lies_wide(ws_url);
                lines().insert(id, (ws_url.clone(), None));
            }
            Ok(live)
        }
        Phone::Android(_) => Ok(Live {
            id,
            ..Live::default()
        }),
        Phone::Avd(name) => {
            let before = serials();
            Command::new(sdk("emulator").ok_or("Android's emulator was not found.")?)
                .args(["-avd", name, "-no-window", "-no-audio", "-no-boot-anim"])
                .env("PATH", crate::harness::gui_search_path())
                .stdin(Stdio::null())
                .stdout(Stdio::null())
                .stderr(Stdio::null())
                .spawn()
                .map_err(|e| e.to_string())?;
            let until = Instant::now() + Duration::from_secs(180);
            while Instant::now() < until {
                std::thread::sleep(Duration::from_secs(1));
                let Some(new) = serials().into_iter().find(|id| !before.contains(id)) else {
                    continue;
                };
                let serial = new.trim_start_matches("android:").to_string();
                let booted = adb(
                    &["-s", &serial, "shell", "getprop", "sys.boot_completed"],
                    10,
                )
                .is_ok_and(|out| out.starts_with(b"1"));
                if booted {
                    return Ok(Live {
                        id: new,
                        ..Live::default()
                    });
                }
            }
            Err("The emulator did not finish starting in three minutes.".into())
        }
    }
}

/// One picture of the screen, for a device without a stream.
#[tauri::command(async)]
pub fn emulator_picture(id: String) -> Result<tauri::ipc::Response, String> {
    match phone(&id)? {
        Phone::Android(serial) => adb(&["-s", serial, "exec-out", "screencap", "-p"], 15),
        Phone::Ios(udid) => simctl(&["io", udid, "screenshot", "--type=png", "-"], 20),
        Phone::Avd(_) => Err("This phone is off.".into()),
    }
    .map(tauri::ipc::Response::new)
}

/// `home`, `back`, `rotate:<landscape|portrait>`, `off`, `tap:<x>,<y>`,
/// `swipe:<x1>,<y1>,<x2>,<y2>,<ms>`, `key:<name>` or `text:<words>`.
/// Positions are pixels of the picture.
#[tauri::command(async)]
pub fn emulator_do(id: String, action: String) -> Result<(), String> {
    let phone = phone(&id)?;
    let (verb, rest) = action.split_once(':').unwrap_or((&action, ""));
    let done = match (phone, verb) {
        (Phone::Ios(udid), "off") => {
            lines().remove(&id);
            let _ = serve_sim(&["--kill", udid], 30);
            simctl(&["shutdown", udid], 60)
        }
        (Phone::Ios(udid), "home") => serve_sim(&["button", "home", "-d", udid], 30),
        (Phone::Ios(udid), "rotate") => {
            let way = if rest == "landscape" {
                "landscape_left"
            } else {
                "portrait"
            };
            serve_sim(&["rotate", way, "-d", udid], 30)
        }
        (Phone::Ios(udid), "text") => serve_sim(&["type", "-d", udid, "--", rest], 30),
        (Phone::Android(serial), verb) => {
            let args = android(verb, rest)?;
            let mut all = vec!["-s", serial];
            all.extend(args.iter().map(String::as_str));
            adb(&all, 20)
        }
        _ => return Err("This phone cannot do that.".into()),
    };
    done.map(|_| ())
}

fn android(verb: &str, rest: &str) -> Result<Vec<String>, String> {
    let words = |text: &str| text.split(' ').map(str::to_string).collect::<Vec<_>>();
    let numbers = |count: usize| {
        let list: Vec<u32> = rest.split(',').filter_map(|n| n.parse().ok()).collect();
        (list.len() == count && rest.split(',').count() == count)
            .then_some(list)
            .ok_or_else(|| "Not a place on the screen.".to_string())
    };
    let key = |code: u32| words(&format!("shell input keyevent {code}"));
    Ok(match verb {
        "home" => key(3),
        "back" => key(4),
        "off" => words("emu kill"),
        "rotate" => {
            let way = u8::from(rest == "landscape");
            words(&format!(
                "shell settings put system accelerometer_rotation 0 && settings put system user_rotation {way}"
            ))
        }
        "tap" => {
            let at = numbers(2)?;
            words(&format!("shell input tap {} {}", at[0], at[1]))
        }
        "swipe" => {
            let at = numbers(5)?;
            words(&format!(
                "shell input swipe {} {} {} {} {}",
                at[0],
                at[1],
                at[2],
                at[3],
                at[4].min(5_000)
            ))
        }
        "key" => key(match rest {
            "Enter" => 66,
            "Backspace" => 67,
            "Tab" => 61,
            "ArrowUp" => 19,
            "ArrowDown" => 20,
            "ArrowLeft" => 21,
            "ArrowRight" => 22,
            _ => return Err("Not a key this phone knows.".into()),
        }),
        "text" => {
            // `input text` reads %s as a space and only takes plain characters.
            if rest.is_empty() || !rest.bytes().all(|b| (0x20..0x7f).contains(&b)) {
                return Err("Only plain letters, digits and signs can be typed here.".into());
            }
            // The device's own shell reads this line, so it goes in quotes.
            let safe = rest.replace('\'', "'\\''").replace(' ', "%s");
            vec![
                "shell".into(),
                "input".into(),
                "text".into(),
                format!("'{safe}'"),
            ]
        }
        _ => return Err("This phone cannot do that.".into()),
    })
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn reads_both_device_lists() {
        let json = br#"{"devices":{"com.apple.CoreSimulator.SimRuntime.iOS-26-0":[
            {"name":"iPhone 17 Pro","udid":"AB-1","state":"Booted","isAvailable":true},
            {"name":"Old","udid":"AB-2","state":"Shutdown","isAvailable":false}]}}"#;
        let found = parse_simulators(json);
        assert_eq!(
            found,
            [Device {
                id: "ios:AB-1".into(),
                name: "iPhone 17 Pro".into(),
                os: "iOS 26.0".into(),
                on: true
            }]
        );
        let adb = "List of devices attached\nemulator-5554          device product:sdk model:Pixel_9 device:x\nabc unauthorized\n\n";
        assert_eq!(
            parse_adb(adb),
            [Device {
                id: "android:emulator-5554".into(),
                name: "Pixel 9".into(),
                os: "Android".into(),
                on: true
            }]
        );
    }

    #[test]
    fn a_device_or_action_cannot_carry_another_command() {
        assert!(phone("ios:AB-12").is_ok() && phone("android:10.0.0.2:5555").is_ok());
        for bad in [
            "ios:",
            "ios:-x",
            "ios:a b",
            "android:a;rm",
            "x:1",
            "nothing",
        ] {
            assert!(phone(bad).is_err(), "{bad}");
        }
        assert_eq!(
            android("tap", "10,20").unwrap().join(" "),
            "shell input tap 10 20"
        );
        assert!(android("tap", "10,20;reboot").is_err() && android("swipe", "1,2").is_err());
        assert_eq!(
            android("text", "it's $(a) b").unwrap()[3],
            r"'it'\''s%s$(a)%sb'"
        );
        assert!(android("text", "a\nb").is_err() && android("reboot", "").is_err());
    }

    #[test]
    fn a_phone_that_was_turned_earlier_is_known() {
        for (way, wide) in [("landscape_left", true), ("portrait", false)] {
            let server = std::net::TcpListener::bind(("127.0.0.1", 0)).unwrap();
            let port = server.local_addr().unwrap().port();
            let asked = std::thread::spawn(move || {
                let (mut line, _) = server.accept().unwrap();
                let mut head = [0u8; 512];
                let n = line.read(&mut head).unwrap();
                write!(
                    line,
                    "HTTP/1.1 200 OK\r\n\r\n{{\"width\":1,\"height\":2,\"orientation\":\"{way}\"}}"
                )
                .unwrap();
                String::from_utf8_lossy(&head[..n]).into_owned()
            });
            assert_eq!(
                lies_wide(&format!("ws://127.0.0.1:{port}/helper/T/ws")),
                wide
            );
            assert!(asked.join().unwrap().starts_with("GET /helper/T/config "));
        }
        assert!(!lies_wide("ws://127.0.0.1:1/helper/T/ws"));
    }

    #[test]
    fn touches_arrive_in_order_over_one_line() {
        let server = std::net::TcpListener::bind(("127.0.0.1", 0)).unwrap();
        let port = server.local_addr().unwrap().port();
        let heard = std::thread::spawn(move || {
            let (mut line, _) = server.accept().unwrap();
            let mut head = Vec::new();
            let mut byte = [0u8];
            while !head.ends_with(b"\r\n\r\n") {
                line.read_exact(&mut byte).unwrap();
                head.push(byte[0]);
            }
            line.write_all(b"HTTP/1.1 101 Switching Protocols\r\n\r\n")
                .unwrap();
            let mut said = Vec::new();
            for _ in 0..3 {
                let mut start = [0u8; 6];
                line.read_exact(&mut start).unwrap();
                assert_eq!((start[0], start[1] & 0x80), (0x82, 0x80));
                let mut body = vec![0u8; usize::from(start[1] & 0x7f)];
                line.read_exact(&mut body).unwrap();
                for (n, b) in body.iter_mut().enumerate() {
                    *b ^= start[2 + n % 4];
                }
                assert_eq!(body[0], 3);
                said.push(serde_json::from_slice::<Value>(&body[1..]).unwrap());
            }
            (String::from_utf8(head).unwrap(), said)
        });
        lines().insert(
            "ios:T".into(),
            (format!("ws://127.0.0.1:{port}/helper/T/ws"), None),
        );
        let touch = |kind, x| Touch {
            kind,
            x,
            y: 0.5,
            edge: None,
        };
        emulator_touch("ios:T".into(), vec![touch(TouchKind::Begin, 0.25)]).unwrap();
        emulator_touch(
            "ios:T".into(),
            vec![touch(TouchKind::Move, 0.5), touch(TouchKind::End, 7.0)],
        )
        .unwrap();
        let (head, said) = heard.join().unwrap();
        assert!(head.starts_with("GET /helper/T/ws HTTP/1.1"), "{head}");
        assert!(!head.to_lowercase().contains("origin:"), "{head}");
        assert_eq!(
            said,
            [
                serde_json::json!({"type": "begin", "x": 0.25, "y": 0.5}),
                serde_json::json!({"type": "move", "x": 0.5, "y": 0.5}),
                serde_json::json!({"type": "end", "x": 1.0, "y": 0.5})
            ]
        );
        assert!(emulator_touch("ios:other".into(), vec![]).is_err());
    }

    #[test]
    fn a_stream_must_be_on_this_computer() {
        let good = br#"{"url":"http://localhost:3100","streamUrl":"http://127.0.0.1:3100/stream.mjpeg","wsUrl":"ws://127.0.0.1:3100/ws"}"#;
        assert_eq!(
            parse_stream(good, "ios:1").unwrap().ws_url.as_deref(),
            Some("ws://127.0.0.1:3100/ws")
        );
        let list = br#"[{"streamUrl":"http://localhost:1/s","wsUrl":"ws://localhost:1/w"}]"#;
        assert!(parse_stream(list, "ios:1").is_ok());
        assert!(parse_stream(
            br#"{"streamUrl":"http://evil.example/s","wsUrl":"ws://localhost:1/w"}"#,
            "ios:1"
        )
        .is_err());
        assert!(parse_stream(b"oops", "ios:1").is_err());
    }
}
