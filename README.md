<h1 align="center">Fibril</h1>

<p align="center">A desktop app for coding agents, sorted by chat.</p>

<p align="center"><b><a href="https://github.com/aetiusgular/fibril/releases/download/v0.1.4/Fibril-0.1.4-mac.dmg">Download for Mac</a></b> (Apple silicon, macOS 13 or newer)<br /><b>Download for Linux</b> (x86-64): <a href="https://github.com/aetiusgular/fibril/releases/download/v0.1.4/Fibril-0.1.4-linux-x86_64.deb">.deb</a>, <a href="https://github.com/aetiusgular/fibril/releases/download/v0.1.4/Fibril-0.1.4-linux-x86_64.rpm">.rpm</a>, <a href="https://github.com/aetiusgular/fibril/releases/download/v0.1.4/Fibril-0.1.4-linux-x86_64.AppImage">AppImage</a></p>

<p align="center">
  <img width="1280" alt="Fibril with chats from two projects side by side" src="docs/screenshot.png" />
</p>

Fibril runs the coding agents you already have, with your own sign-ins or your own local models. Every chat from every project is in one list. You can switch the agent in the middle of a chat, put chats from different projects next to each other, and read the whole command or the whole change before you allow it.

> [!NOTE]
> Fibril is early, and the downloads are a test version. The Mac app was tried on macOS 27 only. The Linux packages were installed and started on Ubuntu 22.04 and 24.04, Debian 13 and Fedora 45; the features were tested on Debian 13, from source. Computer use has been tried with Claude Code on macOS, and with Codex and Pi with a local model on Linux with X11, with calculators and Docker Desktop; Wayland has not. The iOS simulator tab works with an iPhone 18 Pro on iOS 27.3; the Android tab has only been tried with a stand-in for a phone. Voice input works on macOS; on Linux it has only been tried with a synthetic voice. Agents in the browser tab have been tried with Claude Code, Codex, Pi and OpenCode. The app builds on Windows, but nobody has started it there.

## What it does

- **One list of chats.** All projects together, by date or by project. Whatever waits for you is on top.
- **Any agent, same chat.** Start with Pi on a local model and go on with Claude Code. The next agent gets the chat itself, sized to its model, and can look up the rest. Send only a recap if you like, or [plug in your own handoff engine](docs/handoff-engines.md).
- **Write while it works.** A message waits in the chat until the agent has read it, and you can change it until then. Send now has it read at once. For Pi there is a plugin, [pi-mid-task](https://github.com/aetiusgular/pi-mid-task), that has it finish its task after the answer.
- **Approvals you can read.** The full command or the full change, with every line. Allow it once or for the whole chat, or set the chat to Never ask and let the agent work. Pi has no approvals of its own, so Fibril adds them.
- **Tabs next to the chat.** Terminal, browser, Markdown, files, and an Android phone or iOS simulator. Drag a tab to split. Two projects can share a split.
- **Pictures and videos in an answer.** They show in the chat, and a video that is still being written opens once it is done. On Linux, videos need the GStreamer plugins of your system (on Debian and Ubuntu `gstreamer1.0-plugins-good` and `gstreamer1.0-libav`).
- **Agents in the browser tab.** Claude Code, Codex, Pi and OpenCode can open a page in a tab and click, type and take pictures there while you watch. They ask before each new site, except for servers on this computer. Take the page over, give it back or stop them at any time. Chats on another machine do not have this yet.
- **Your own Chrome.** Let a Claude Code or Pi chat, or a scheduled task, work in the Chrome you are signed in to, through Anthropic's extension. Off until you turn it on in the plus menu.
- **Agents in your other apps.** An agent can click and type in an app you allow for that chat, while the panel shows the app live. Stop it or take the app away at any time. It works with Claude Code, Codex and Pi, also with a local model that cannot read pictures. macOS and Linux with X11. The Mac download has the helper this needs. On Linux, or if you build Fibril yourself, [build it too](docs/building.md#computer-use).
- **Bots.** An agent with a name, a job, one lasting chat, a memory and a schedule. It runs with your own agent on this computer while Fibril is open, or on one of your machines, where it goes on when Fibril is closed. It stays quiet when there is nothing to tell. Tried with Pi and a local model so far.
- **Work that goes on.** Scheduled tasks with several days and times. A chat can go on after a usage limit, after a restart of its machine, or look again later when the agent asks to. Each is a switch for that chat, off at first.
- **Projects.** Each has its chats, instructions, scheduled tasks and files.
- **Your other machines.** Let a chat run on a desktop or a server that stays on, over SSH, with the models and sign-ins that are there. It goes on when you close Fibril ([how it works](docs/remote-access.md)).
- **Artifacts.** The documents, pages and pictures your agents made, with their versions.
- **Agents page.** What each agent is doing right now, in every project.
- **Your look.** Background color by hex code, opacity, or a picture. Text stays readable.

## Agents

| Agent | In Fibril |
| --- | --- |
| Claude Code, Codex, Pi, OpenCode | tested |
| Cursor, Grok Build, Antigravity, omp, fx, Hermes Agent, Devin | built in, not tried yet |
| Anything else that speaks the [Agent Client Protocol](https://agentclientprotocol.com) | add it by its command |

Fibril starts the agents' own programs and does not sell tokens. For local models, point Pi or OpenCode at your server (llama.cpp, llama-swap, Ollama, LM Studio, vLLM).

## Install

Fibril comes without an agent. It can install Claude Code, Codex, Pi, OpenCode and others for you and sign you in ([agent setup](docs/providers.md)), or it finds the ones you have.

**Mac**

1. [Download Fibril](https://github.com/aetiusgular/fibril/releases/download/v0.1.4/Fibril-0.1.4-mac.dmg), open the file and drag Fibril to Applications.
2. Open it. macOS asks once because it came from the internet. Apple has checked this version for malware.

**Linux**

- Ubuntu 22.04 or newer, Debian 13: download the [.deb](https://github.com/aetiusgular/fibril/releases/download/v0.1.4/Fibril-0.1.4-linux-x86_64.deb), then `sudo apt install ./Fibril-0.1.4-linux-x86_64.deb`
- Fedora: download the [.rpm](https://github.com/aetiusgular/fibril/releases/download/v0.1.4/Fibril-0.1.4-linux-x86_64.rpm), then `sudo dnf install ./Fibril-0.1.4-linux-x86_64.rpm`
- Others: download the [AppImage](https://github.com/aetiusgular/fibril/releases/download/v0.1.4/Fibril-0.1.4-linux-x86_64.AppImage), make it executable and run it. It uses your system's WebKitGTK 4.1 and needs glibc 2.35 or newer.

The Mac app and the AppImage say when there is a newer version and install it when you press Update. For the `.deb` and `.rpm`, and for 0.1.3 or older, download the new one and put it over the old one. Your chats stay. Tell us what went wrong in [an issue](https://github.com/aetiusgular/fibril/issues).

## Run it from source

You need Node.js 22 or newer, a stable Rust toolchain, and at least one agent that is installed and signed in ([agent setup](docs/providers.md)). Linux and macOS also need the usual build packages ([building](docs/building.md)).

```sh
git clone https://github.com/aetiusgular/fibril.git
cd fibril
npm install
npm run tauri dev
```

This opens Fibril Dev, which keeps its data apart from an installed Fibril.

## What leaves your computer

Fibril has no account, no server and no telemetry. Your agents talk to their own services, as they do without Fibril.

Fibril itself looks up a few things: titles of links you send, your plan's usage, new versions of your agents and of Fibril, and your GitHub repositories through `gh`. The one for Fibril's own updates is switched off in Settings, under General, the others there under More general settings, Outbound calls. It also reads the public list of agents when you open that list, downloads a speech model if you turn on voice input, and downloads Node from nodejs.org to a machine you add. Words you type into the address field of a browser tab go to the search engine you chose, Google at first.

An agent can edit files and run commands on your computer. The approvals are there to be read. If you turn them off, you trust the agent as much as you would in a terminal.

## Contributing

Bug reports and small fixes are welcome. Read [CONTRIBUTING.md](CONTRIBUTING.md) first.

## License

[MIT](LICENSE). [NOTICE](NOTICE) lists the projects it builds on. Agent names and logos are trademarks of their owners, who have nothing to do with Fibril.
