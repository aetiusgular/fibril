# Agent setup

Fibril needs at least one agent. It can install Claude Code, Codex, Pi, OpenCode, Grok Build, omp, fx and Devin for you, from the first screen, the model menu or Settings. The commands below do the same in a terminal. Fibril runs the programs you installed and uses their sign-ins as they are. It never asks for your password.

Follow each agent's own guide for what it needs. The sign-in commands are below.

- [Claude Code](https://claude.com/product/claude-code) - `claude auth login`
- [Codex](https://developers.openai.com/codex/cli) - `codex login`
- [Cursor CLI](https://cursor.com/cli) - `agent login`
- [Grok Build](https://docs.x.ai/build/overview) - `curl -fsSL https://x.ai/cli/install.sh | bash` then `grok login`
- [OpenCode](https://opencode.ai) - `opencode auth login`
- [Antigravity](https://antigravity.google/docs/cli-install) (macOS/Linux) - `curl -fsSL https://antigravity.google/cli/install.sh | bash`, then run `agy` once to sign in
- [Pi](https://pi.dev/) - `npm install -g @earendil-works/pi-coding-agent`
- [omp](https://omp.sh) - `curl -fsSL https://omp.sh/install | sh`
- [fx](https://fx.sh) - `curl -fsSL https://fx.sh/setup.sh | bash` then `fx login`
- [Hermes Agent](https://github.com/NousResearch/hermes-agent) - macOS/Linux: `curl -fsSL https://hermes-agent.nousresearch.com/install.sh | bash`; Windows PowerShell: `iex (irm https://hermes-agent.nousresearch.com/install.ps1)`; then run `hermes model`
- [Devin CLI](https://docs.devin.ai/cli) - macOS/Linux: `curl -fsSL https://cli.devin.ai/install.sh | bash` (or `brew install --cask devin-cli`); Windows PowerShell: `irm https://static.devin.ai/cli/setup.ps1 | iex`; then run `devin auth login` (Fibril reuses that login)

One is enough. Fibril looks for each at startup and hides the ones it can't find.

Tested in Fibril: Claude Code, Codex, OpenCode and Pi. The others have not been tried in Fibril yet.

## Any other agent

An agent that speaks the [Agent Client Protocol](https://agentclientprotocol.com) can be added by its command, in Settings, Harnesses, "Add a harness through ACP". Fibril shows what the agent asks permission for. The protocol lets an agent act without asking, so for these the agent's own settings decide.

## Local models

Point Pi or OpenCode at your own server: llama.cpp, llama-swap, Ollama, LM Studio, vLLM or anything else with an OpenAI-style address. Fibril lists the models they report and marks which ones run on your computer or your network.
