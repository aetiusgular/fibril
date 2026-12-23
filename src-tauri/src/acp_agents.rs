//! Agents a person adds by the command that starts them (Agent Client
//! Protocol), and the public registry they can be picked from.

use serde::Serialize;
use serde_json::Value;
use std::path::{Path, PathBuf};

const REGISTRY: &str = "https://cdn.agentclientprotocol.com/registry/v1/latest/registry.json";

/// The program a command names: an absolute path to a file that can run, or a
/// plain name found on the login shell's PATH. Never a relative path, which
/// would depend on where the app happens to be.
pub(crate) fn resolve_program(program: &str) -> Option<PathBuf> {
    let path = crate::fs::expand_home(program);
    if path.is_absolute() {
        return runnable(&path).then_some(path);
    }
    let plain =
        !program.is_empty() && !program.contains(['/', '\\']) && program != "." && program != "..";
    plain
        .then(|| crate::harness::which_via_login_shell(program))
        .flatten()
}

#[cfg(unix)]
fn runnable(path: &Path) -> bool {
    use std::os::unix::fs::PermissionsExt;
    path.metadata()
        .is_ok_and(|meta| meta.is_file() && meta.permissions().mode() & 0o111 != 0)
}
#[cfg(not(unix))]
fn runnable(path: &Path) -> bool {
    path.is_file()
}

#[tauri::command(async)]
pub fn acp_resolve(program: String) -> Result<String, String> {
    resolve_program(&program)
        .map(|path| path.to_string_lossy().into_owned())
        .ok_or_else(|| format!("{program} was not found on this computer."))
}

#[derive(Debug, Serialize, PartialEq)]
pub struct RegistryAgent {
    id: String,
    name: String,
    version: String,
    description: String,
    /// How to start it, when it ships as an npm or Python package. None for
    /// one that is only a download, which its own site explains.
    command: Option<Vec<String>>,
}

/// The public ACP registry. Read only when the person opens it.
#[tauri::command(async)]
pub fn acp_registry() -> Result<Vec<RegistryAgent>, String> {
    let body = ureq::AgentBuilder::new()
        .timeout(std::time::Duration::from_secs(15))
        .build()
        .get(REGISTRY)
        .call()
        .map_err(|e| format!("The registry could not be read: {e}"))?
        .into_string()
        .map_err(|e| e.to_string())?;
    parse_registry(&body)
}

fn parse_registry(body: &str) -> Result<Vec<RegistryAgent>, String> {
    let root: Value = serde_json::from_str(body).map_err(|e| e.to_string())?;
    let agents = root["agents"]
        .as_array()
        .ok_or("The registry has no agents.")?;
    let text = |value: &Value| value.as_str().unwrap_or_default().trim().to_string();
    let mut out: Vec<RegistryAgent> = agents
        .iter()
        .filter(|agent| !text(&agent["id"]).is_empty() && !text(&agent["name"]).is_empty())
        .map(|agent| RegistryAgent {
            id: text(&agent["id"]),
            name: text(&agent["name"]),
            version: text(&agent["version"]),
            description: text(&agent["description"]),
            command: ["npx", "uvx"]
                .iter()
                .find_map(|runner| package_command(runner, &agent["distribution"][runner])),
        })
        .collect();
    out.sort_by_key(|agent| agent.name.to_lowercase());
    Ok(out)
}

fn package_command(runner: &str, spec: &Value) -> Option<Vec<String>> {
    let package = spec["package"].as_str()?.trim();
    // A package name, not an option for the runner.
    if package.is_empty() || package.starts_with('-') {
        return None;
    }
    let mut command = vec![runner.to_string()];
    if runner == "npx" {
        command.push("-y".into());
    }
    command.push(package.to_string());
    command.extend(
        spec["args"]
            .as_array()
            .into_iter()
            .flatten()
            .filter_map(|arg| arg.as_str().map(str::to_string)),
    );
    Some(command)
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn registry_entries_become_commands() {
        let agents = parse_registry(
            r#"{"agents":[
              {"id":"cline","name":"Cline","version":"3.0.77","distribution":{"npx":{"package":"cline@3.0.77","args":["--acp"]}}},
              {"id":"bin","name":"Binary","distribution":{"binary":{"darwin-aarch64":{"cmd":"x"}}}},
              {"id":"bad","name":"Bad","distribution":{"npx":{"package":"--eval=1"}}},
              {"id":"py","name":"a python one","distribution":{"uvx":{"package":"mini@1","args":["acp"]}}},
              {"name":"no id"}
            ]}"#,
        )
        .unwrap();
        let commands: Vec<_> = agents
            .iter()
            .map(|a| (a.id.as_str(), a.command.as_ref().map(|c| c.join(" "))))
            .collect();
        assert_eq!(
            commands,
            [
                ("py", Some("uvx mini@1 acp".to_string())),
                ("bad", None),
                ("bin", None),
                ("cline", Some("npx -y cline@3.0.77 --acp".to_string())),
            ]
        );
        assert!(parse_registry("{}").is_err());
    }

    #[test]
    #[cfg(unix)]
    fn a_program_is_an_absolute_file_that_runs_or_a_plain_name() {
        assert!(resolve_program("/bin/sh").is_some());
        for bad in [
            "",
            ".",
            "..",
            "./sh",
            "bin/sh",
            "/etc/hosts",
            "/no/such/thing",
        ] {
            assert!(resolve_program(bad).is_none(), "{bad}");
        }
    }
}
