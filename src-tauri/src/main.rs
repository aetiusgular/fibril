#![cfg_attr(not(debug_assertions), windows_subsystem = "windows")]

fn main() {
    if let Some(code) = fibril_lib::ssh_askpass::maybe_run() {
        std::process::exit(code);
    }
    if std::env::args().nth(1).as_deref() == Some("control") {
        std::process::exit(fibril_lib::control_cli::run(
            std::env::args().skip(2).collect(),
        ));
    }
    // Computer use (wave 3, lane C): the stdio MCP server a harness starts.
    if std::env::args().nth(1).as_deref() == Some("computer-use-mcp") {
        std::process::exit(fibril_lib::computer_use::bridge_cli::run());
    }
    // The browser tab as tools for the chat's agent: another such server.
    if std::env::args().nth(1).as_deref() == Some("browser-mcp") {
        std::process::exit(fibril_lib::page_mcp::run(
            std::env::args().skip(2).collect(),
        ));
    }
    // What happened earlier in a chat, for the agent that took it over.
    if std::env::args().nth(1).as_deref() == Some("history-mcp") {
        std::process::exit(fibril_lib::handoff::run(std::env::args().skip(2).collect()));
    }
    if std::env::args().nth(1).as_deref() == Some("app") {
        std::process::exit(fibril_lib::control_cli::run_app(
            std::env::args().skip(2).collect(),
        ));
    }
    fibril_lib::run()
}
