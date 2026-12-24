//! A small client over the driver's stdio: MCP, or the line protocol of Cua's
//! private worker, behind the same three requests.

use std::io::{BufReader, Read, Write};
use std::path::{Path, PathBuf};
use std::sync::atomic::{AtomicBool, Ordering};
use std::sync::mpsc::{self, Receiver, RecvTimeoutError};
use std::sync::Arc;
use std::thread;
use std::time::{Duration, Instant};

use serde_json::{json, Value};

use crate::driver::HELPER_BUNDLE_ID;
use crate::lines::read_line_capped;

/// The largest line taken from the driver: a window screenshot, base64.
pub const MAX_LINE: usize = 64 * 1024 * 1024;
pub const PROTOCOL_VERSION: &str = "2025-06-18";
/// How often a waiting request looks at its cancel flag.
const CANCEL_CHECK: Duration = Duration::from_millis(25);
/// `PRIVATE_WORKER_PROTOCOL_VERSION` in Cua 0.84.1 (`cua-driver-sdk/src/worker.rs:27`).
const WORKER_VERSION: u64 = 1;
/// As in Fibril's manifest: eight hours, and half an hour without a call.
const SESSION_SECONDS: u64 = 8 * 60 * 60;
const IDLE_SECONDS: u64 = 30 * 60;

/// What a private worker needs for each message.
struct Worker {
    generation: String,
    manifest: PathBuf,
    /// The session the calls belong to. Cua gives it its cursor.
    session: Option<String>,
}

pub struct McpClient {
    writer: Box<dyn Write + Send>,
    incoming: Receiver<Value>,
    next_id: u64,
    /// Set by Stop. A request waiting on the driver returns at once, since
    /// its answer may never come: anything Cua started can hold its stdout
    /// open, so no EOF ends the wait either (security review X9).
    cancel: Arc<AtomicBool>,
    worker: Option<Worker>,
}

impl McpClient {
    pub fn new(reader: impl Read + Send + 'static, writer: impl Write + Send + 'static) -> Self {
        let (tx, incoming) = mpsc::channel();
        thread::spawn(move || {
            let mut reader = BufReader::new(reader);
            loop {
                match read_line_capped(&mut reader, MAX_LINE) {
                    Ok(Some(line)) => {
                        if let Ok(value) = serde_json::from_slice::<Value>(&line) {
                            if tx.send(value).is_err() {
                                break;
                            }
                        }
                    }
                    Ok(None) => break,
                    // A line too long is dropped; its request times out.
                    Err(error) if error.kind() == std::io::ErrorKind::InvalidData => continue,
                    Err(_) => break,
                }
            }
        });
        Self {
            writer: Box::new(writer),
            incoming,
            next_id: 1,
            cancel: Arc::new(AtomicBool::new(false)),
            worker: None,
        }
    }

    /// The same over a private worker, bounded by the manifest at `manifest`.
    pub fn worker(
        reader: impl Read + Send + 'static,
        writer: impl Write + Send + 'static,
        generation: &str,
        manifest: &Path,
    ) -> Self {
        let mut client = Self::new(reader, writer);
        client.worker = Some(Worker {
            generation: generation.into(),
            manifest: manifest.to_path_buf(),
            session: None,
        });
        client
    }

    fn send(&mut self, message: &Value) -> Result<(), String> {
        let mut line = serde_json::to_vec(message).map_err(|e| e.to_string())?;
        line.push(b'\n');
        self.writer
            .write_all(&line)
            .and_then(|_| self.writer.flush())
            .map_err(|e| format!("The computer-use runtime closed: {e}"))
    }

    /// Closes the driver's stdin. Cua's direct loop then ends this
    /// transport's sessions and the process (`cua-driver/src/proxy.rs:66-84`).
    pub fn close(&mut self) {
        self.writer = Box::new(std::io::sink());
    }

    /// The flag that cancels this client's requests, for Stop to set
    /// without the lock a call holds.
    pub fn canceller(&self) -> Arc<AtomicBool> {
        self.cancel.clone()
    }

    pub fn notify(&mut self, method: &str, params: Value) -> Result<(), String> {
        self.send(&json!({"jsonrpc": "2.0", "method": method, "params": params}))
    }

    /// One request; the `result` of its response. Requests from the driver
    /// in between are refused, notifications are dropped.
    pub fn request(
        &mut self,
        method: &str,
        params: Value,
        timeout: Duration,
    ) -> Result<Value, String> {
        if self.cancel.load(Ordering::SeqCst) {
            return Err("The computer-use runtime was stopped.".into());
        }
        if self.worker.is_some() {
            return match method {
                "tools/list" => self.ask_worker("list", None, None, timeout),
                "tools/call" => {
                    let name = params.get("name").cloned();
                    let arguments = params.get("arguments").cloned();
                    self.ask_worker("call", name, arguments, timeout)
                }
                _ => Err(format!("The computer-use runtime has no {method}.")),
            };
        }
        let id = self.next_id;
        self.next_id += 1;
        self.send(&json!({"jsonrpc": "2.0", "id": id, "method": method, "params": params}))?;
        let deadline = Instant::now() + timeout;
        loop {
            let message = self.next_message(method, deadline)?;
            let has_method = message.get("method").is_some();
            match (message.get("id"), has_method) {
                (Some(their), true) => {
                    let their = their.clone();
                    self.send(&json!({"jsonrpc":"2.0","id":their,"error":{"code":-32601,"message":"Not supported"}}))?;
                }
                (Some(their), false) if their.as_u64() == Some(id) => {
                    if let Some(error) = message.get("error") {
                        let text = error
                            .get("message")
                            .and_then(Value::as_str)
                            .unwrap_or("error");
                        return Err(format!(
                            "The runtime refused {method}: {}",
                            text.chars().take(300).collect::<String>()
                        ));
                    }
                    return Ok(message.get("result").cloned().unwrap_or(Value::Null));
                }
                _ => {}
            }
        }
    }

    /// The next message, unless Stop or the deadline comes first.
    fn next_message(&mut self, what: &str, deadline: Instant) -> Result<Value, String> {
        loop {
            if self.cancel.load(Ordering::SeqCst) {
                return Err("The computer-use runtime was stopped.".into());
            }
            let left = deadline.saturating_duration_since(Instant::now());
            return match self.incoming.recv_timeout(left.min(CANCEL_CHECK)) {
                Ok(message) => Ok(message),
                Err(RecvTimeoutError::Timeout) if left > CANCEL_CHECK => continue,
                Err(RecvTimeoutError::Timeout) => Err(format!(
                    "The computer-use runtime did not answer {what} in time."
                )),
                Err(RecvTimeoutError::Disconnected) => {
                    Err("The computer-use runtime ended.".into())
                }
            };
        }
    }

    /// One request to the private worker; the `result` of its response.
    fn ask_worker(
        &mut self,
        operation: &str,
        name: Option<Value>,
        arguments: Option<Value>,
        timeout: Duration,
    ) -> Result<Value, String> {
        let worker = self.worker.as_ref().ok_or("Not a private worker")?;
        // The first message is number 0, and only that one may be.
        let id = if operation == "initialize" {
            0
        } else {
            self.next_id
        };
        let mut message = json!({
            "protocol_version": WORKER_VERSION,
            "request_id": id,
            "generation": worker.generation,
            "operation": operation,
        });
        if let Some(name) = name {
            message["name"] = name;
        }
        if let Some(arguments) = arguments {
            message["arguments"] = arguments;
        }
        if operation == "call" {
            let session = worker.session.as_ref().ok_or("No session yet")?;
            message["session_handle"] = json!(session);
        }
        if id != 0 {
            self.next_id += 1;
        }
        self.send(&message)?;
        let deadline = Instant::now() + timeout;
        loop {
            let reply = self.next_message(operation, deadline)?;
            if reply.get("request_id").and_then(Value::as_u64) != Some(id) {
                continue;
            }
            if reply.get("protocol_version").and_then(Value::as_u64) != Some(WORKER_VERSION) {
                return Err("The computer-use runtime speaks another version.".into());
            }
            if reply.get("ok") == Some(&Value::Bool(true)) {
                return Ok(reply.get("result").cloned().unwrap_or(Value::Null));
            }
            let text = reply
                .get("error")
                .and_then(Value::as_str)
                .unwrap_or("error");
            return Err(format!(
                "The runtime refused {operation}: {}",
                text.chars().take(300).collect::<String>()
            ));
        }
    }

    /// Hands the worker its bounds, then opens the one session all calls use.
    /// Cua reads the manifest here, once for each.
    fn initialize_worker(&mut self, timeout: Duration) -> Result<Value, String> {
        let manifest = match &self.worker {
            Some(worker) => worker.manifest.to_string_lossy().into_owned(),
            None => return Err("Not a private worker".into()),
        };
        let ready = self.ask_worker(
            "initialize",
            None,
            Some(json!({
                "host_bundle_id": HELPER_BUNDLE_ID,
                "configured_driver": {"authorization": {
                    "allowed_modes": ["bounded"],
                    "compatibility_mode": "bounded",
                    "compatibility_capability_manifest_path": manifest,
                    "unrestricted_acknowledged": false,
                    "max_session_ttl_seconds": SESSION_SECONDS,
                    "max_idle_ttl_seconds": IDLE_SECONDS,
                }},
            })),
            timeout,
        )?;
        let bound = self.ask_worker(
            "bind_session",
            None,
            Some(json!({
                "public_session": "fibril",
                "mode": "bounded",
                "ttl_seconds": SESSION_SECONDS,
                "idle_ttl_seconds": IDLE_SECONDS,
                "capability_manifest_path": manifest,
            })),
            timeout,
        )?;
        let session = bound
            .get("session_handle")
            .and_then(Value::as_str)
            .ok_or("The runtime gave no session.")?;
        if let Some(worker) = &mut self.worker {
            worker.session = Some(session.to_string());
        }
        Ok(ready)
    }

    pub fn initialize(&mut self, timeout: Duration) -> Result<Value, String> {
        if self.worker.is_some() {
            return self.initialize_worker(timeout);
        }
        let result = self.request(
            "initialize",
            json!({
                "protocolVersion": PROTOCOL_VERSION,
                "capabilities": {},
                "clientInfo": {"name": "fibril-computer-use-helper", "version": env!("CARGO_PKG_VERSION")}
            }),
            timeout,
        )?;
        self.notify("notifications/initialized", json!({}))?;
        Ok(result)
    }
}

#[cfg(test)]
mod tests {
    use super::*;
    use std::os::unix::net::UnixStream;

    /// A fake MCP server on the other end of a socket pair.
    fn fake(script: impl Fn(&Value) -> Vec<Value> + Send + 'static) -> McpClient {
        let (ours, theirs) = UnixStream::pair().unwrap();
        let reader = theirs.try_clone().unwrap();
        thread::spawn(move || {
            let mut reader = BufReader::new(reader);
            let mut writer = theirs;
            while let Ok(Some(line)) = read_line_capped(&mut reader, MAX_LINE) {
                let message: Value = serde_json::from_slice(&line).unwrap();
                for reply in script(&message) {
                    writeln!(writer, "{reply}").unwrap();
                }
            }
        });
        McpClient::new(ours.try_clone().unwrap(), ours)
    }

    #[test]
    fn initializes_and_matches_replies_by_id() {
        let mut client = fake(|message| {
            let Some(id) = message.get("id").cloned() else {
                return vec![];
            };
            vec![
                json!({"jsonrpc":"2.0","method":"notifications/message","params":{}}),
                json!({"jsonrpc":"2.0","id":"server-ask","method":"sampling/createMessage"}),
                json!({"jsonrpc":"2.0","id":999,"result":{"stray":true}}),
                json!({"jsonrpc":"2.0","id":id,"result":{"method":message["method"]}}),
            ]
        });
        client.initialize(Duration::from_secs(2)).unwrap();
        let result = client
            .request("tools/list", json!({}), Duration::from_secs(2))
            .unwrap();
        assert_eq!(result["method"], "tools/list");
    }

    /// The worker's side: its first message carries the bounds, a session is
    /// bound next, and every call names that session.
    #[test]
    fn a_private_worker_gets_its_bounds_and_one_session() {
        let (ours, theirs) = UnixStream::pair().unwrap();
        let seen = Arc::new(std::sync::Mutex::new(Vec::<Value>::new()));
        let log = seen.clone();
        thread::spawn(move || {
            let mut reader = BufReader::new(theirs.try_clone().unwrap());
            let mut writer = theirs;
            while let Ok(Some(line)) = read_line_capped(&mut reader, MAX_LINE) {
                let message: Value = serde_json::from_slice(&line).unwrap();
                let mut reply = json!({"protocol_version": 1, "request_id": message["request_id"], "generation": "g1", "ok": true, "completion": "completed"});
                match message["operation"].as_str().unwrap() {
                    "initialize" => reply["result"] = json!({"ready": true}),
                    "bind_session" => reply["result"] = json!({"session_handle": "h1"}),
                    "list" => reply["result"] = json!({"tools": [{"name": "click"}]}),
                    _ if message["name"] == "drag" => {
                        reply["ok"] = json!(false);
                        reply["error"] = json!("outside the manifest");
                    }
                    _ => reply["result"] = json!({"content": [{"type": "text", "text": "ok"}]}),
                }
                log.lock().unwrap().push(message);
                writeln!(writer, "{reply}").unwrap();
            }
        });
        let wait = Duration::from_secs(2);
        let mut client = McpClient::worker(
            ours.try_clone().unwrap(),
            ours,
            "g1",
            Path::new("/t/m.yaml"),
        );
        client.initialize(wait).unwrap();
        assert_eq!(
            client.request("tools/list", json!({}), wait).unwrap()["tools"][0]["name"],
            "click"
        );
        let call = |name: &str| json!({"name": name, "arguments": {"x": 1}});
        assert_eq!(
            client.request("tools/call", call("click"), wait).unwrap()["content"][0]["text"],
            "ok"
        );
        assert!(client
            .request("tools/call", call("drag"), wait)
            .unwrap_err()
            .contains("outside the manifest"));
        let seen = seen.lock().unwrap();
        assert_eq!(seen[0]["request_id"], 0);
        let bounds = &seen[0]["arguments"]["configured_driver"]["authorization"];
        assert_eq!(bounds["allowed_modes"], json!(["bounded"]));
        assert_eq!(
            bounds["compatibility_capability_manifest_path"],
            "/t/m.yaml"
        );
        assert_eq!(bounds["unrestricted_acknowledged"], false);
        assert_eq!(seen[1]["arguments"]["mode"], "bounded");
        assert_eq!(
            seen[1]["arguments"]["capability_manifest_path"],
            "/t/m.yaml"
        );
        assert_eq!(seen[3]["session_handle"], "h1");
        assert_eq!(seen[3]["arguments"], json!({"x": 1}));
        assert!(seen.iter().all(|m| m["generation"] == "g1"));
    }

    #[test]
    fn errors_and_timeouts_are_plain_messages() {
        let mut client = fake(|message| match message.get("id") {
            Some(id) if message["method"] == "tools/call" => {
                vec![
                    json!({"jsonrpc":"2.0","id":id,"error":{"code":-32001,"message":"permission_denied"}}),
                ]
            }
            _ => vec![],
        });
        let error = client
            .request("tools/call", json!({}), Duration::from_secs(2))
            .unwrap_err();
        assert!(error.contains("permission_denied"));
        let error = client
            .request("tools/list", json!({}), Duration::from_millis(150))
            .unwrap_err();
        assert!(error.contains("in time"));
    }

    #[test]
    fn a_cancelled_request_returns_at_once() {
        let mut client = fake(|_| vec![]);
        let cancel = client.canceller();
        let setter = thread::spawn(move || {
            thread::sleep(Duration::from_millis(100));
            cancel.store(true, Ordering::SeqCst);
        });
        let started = Instant::now();
        let error = client
            .request("tools/call", json!({}), Duration::from_secs(30))
            .unwrap_err();
        assert!(error.contains("stopped"), "{error}");
        assert!(started.elapsed() < Duration::from_secs(1));
        setter.join().unwrap();
        assert!(client
            .request("tools/list", json!({}), Duration::from_secs(30))
            .unwrap_err()
            .contains("stopped"));
    }
}
