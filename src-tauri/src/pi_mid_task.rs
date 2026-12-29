//! Adds the plugin pi-mid-task to Pi, or takes it out, with Pi's own commands.
//! It is a plugin of its own, so that nobody gets it without asking.

use std::time::Duration;

/// The only thing this can install, at the version this app was tried with.
const SOURCE: &str = "git:github.com/aetiusgular/pi-mid-task@v0.1.0";
const NAME: &str = "pi-mid-task";
const TIMEOUT: Duration = Duration::from_secs(3 * 60);

/// The calls that make it so. One that was added from elsewhere is taken out
/// by the name it was added under.
fn calls(on: bool, packages: &[String]) -> Vec<[String; 2]> {
    let mut there = packages.iter().filter(|source| source.contains(NAME));
    if on {
        return match there.next() {
            Some(_) => Vec::new(),
            None => vec![["install".into(), SOURCE.into()]],
        };
    }
    there
        .map(|source| ["remove".into(), source.clone()])
        .collect()
}

#[tauri::command(async)]
pub fn pi_mid_task(on: bool) -> Result<(), String> {
    let pi = crate::harness::harness_resolve_pi()?;
    let home = crate::dirs_home().ok_or("Home directory is unavailable")?;
    let packages = crate::pi_files::pi_packages(home.clone())?;
    for call in calls(on, &packages) {
        let done = crate::harness::exec_output(&pi.path, &call, Some(&home), TIMEOUT)?;
        if !done.status.success() {
            let said = String::from_utf8_lossy(&done.stderr);
            let last = said.lines().rev().find(|line| !line.trim().is_empty());
            return Err(last.unwrap_or("Pi did not say why.").trim().to_string());
        }
    }
    Ok(())
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn adds_one_and_takes_out_what_is_there() {
        let others = vec!["npm:pi-subagents".to_string()];
        assert_eq!(calls(true, &others), [["install", SOURCE]]);
        assert!(calls(false, &others).is_empty());
        let own = vec![
            "npm:pi-subagents".to_string(),
            "/tmp/pi-mid-task".to_string(),
        ];
        assert!(calls(true, &own).is_empty());
        assert_eq!(calls(false, &own), [["remove", "/tmp/pi-mid-task"]]);
    }
}
