# Changelog

What changed in Fibril, newest first.

The format is based on [Keep a Changelog](https://keepachangelog.com/en/1.1.0/),
and this project adheres to [Semantic Versioning](https://semver.org/spec/v2.0.0.html).

## [Unreleased]

### Added

- `fibril-host chat send <chat>` on a machine, with the text on stdin, so that a script there can write to a chat. It shows as an automatic message, waits in line while the chat is busy, and answers no question and no approval.
- The Scheduled page shows first which tasks need you: one whose chat waits for your answer, or whose last run failed. A click on that line opens the chat. Then come the active and the paused ones.
- Tasks that a machine runs are in "Examples and events" too, with the same form as the others.

### Fixed

- Changing a task that runs on a machine keeps its machine, folder, agent, model, access and chat. Before, a task whose folder was not the open project could move to the first project in the list. If its folder is not among your projects, Fibril says so and changes nothing.

## [0.1.3] - 2026-12-29

### Added

- While subagents are at work, the line under a chat says how many: "working for 21s · 3 agents".
- Send now, on a message that waits. Claude Code answers it at once while its running command goes on in the background. Any other agent is stopped for it, then reads it.
- A plugin for Pi, if you want it, under Settings, Plugins: [pi-mid-task](https://github.com/aetiusgular/pi-mid-task). With it Pi answers a message sent in the middle of a task and then finishes the task, and Send now leaves a running command going. Without it Pi gets just your words.
- A Pi chat goes on until its subagents and its commands in the background are done, with the plugins [pi-subagents](https://www.npmjs.com/package/pi-subagents) and [pi-background](https://www.npmjs.com/package/pi-background). Pi reads each report by itself, you can write meanwhile, and Stop ends the subagents and commands too. A command that Pi watches for a line, such as a server, holds the chat until that line. Before, the turn ended with Pi's first answer and a report waited until you wrote again.
- A scheduled task that goes on in one lasting chat can skip a run while that chat is busy, whoever keeps it busy. Until now it always started another chat, and that is still the default.
- A chat can go on by itself, under By itself in the plus menu, off until you switch it on. After a usage limit it continues once the limit has reset, on your computer and on a machine. After a restart, a chat on a machine is told what happened, looks at what was done and continues. After three times in a row without a finished turn it stops and says so.
- A machine tells your phone itself while Fibril is not connected: a chat is done, failed, needs you or met a usage limit. It follows the alerts and quiet hours you chose in Settings.
- `fibril-host task list` and `fibril-host task run <name>` on a machine, so that a timer or a script there can start a scheduled task.
- A scheduled task can have several days and times: "every tuesday and friday at 13:42", "every day at 5:40, 11:40, 17:40 and 23:40", also on a machine. A line that can't be read to the end is refused with the reason, and no part of it ends up in the task.
- "May check back by itself", a switch for each chat, off at first: the agent can ask to look again in its own chat, once, in 5 minutes to 24 hours. You see when, and can cancel it. On a machine it works with Fibril closed.
- A usage limit in a chat on a machine has its buttons now: resume, resume at reset and dismiss did nothing there. The time of the reset is read from the agent's own words where it comes with no other sign.

### Changed

- A chat you look at is saved once a minute while its agent works, not only at the end.
- A message you send while the agent works waits in the chat, under what the agent is doing, until the agent has read it. Until then you can change it, copy it or discard it. Up in an empty message box goes to it.
- An agent that takes no messages while it works now gets yours when it is done.

### Fixed

- Send now works also when you press it right after sending. Before, the message could wait for the running command after all.
- Send now also works on a Claude Code command that began less than three seconds ago. Before, the message waited for the command.
- Stop no longer lets an agent go on with a message it had not read yet.
- A Pi chat stays open when a plugin has Pi go on after its answer. Before, the turn ended there and the next message failed.

## [0.1.2] - 2026-12-28

### Added

- Bots: an agent with a name and a job, one lasting chat, a memory file and a schedule. A bot runs with your own agent, so a subscription, a company's key and a local model all work. It asks first unless you say otherwise, and stays quiet when a scheduled task finds nothing.
- Pick where a bot runs: on this computer, while Fibril is open, or on one of your machines, where it goes on when Fibril is closed. Update that machine first, under Settings, Machines.

## [0.1.1] - 2026-12-28

### Added

- Install Claude Code, Codex, Pi, OpenCode and others from inside Fibril, with their own official installers and without a terminal.
- Sign in from the first screen, the model menu or Settings. If your browser does not open, the link is there to open or copy, and Claude Code's code can be pasted. Pi and OpenCode ask their questions in a small window.
- The first screen says when an agent is not installed or not signed in.
- Your own Chrome: let a Claude Code or Pi chat, or a scheduled task, work in the Chrome you are signed in to. Off until you turn it on in the plus menu.
- Changing the agent hands over the chat itself, not only a recap, and the next agent can look up earlier steps. You can plug in a handoff program of your own.
- Fold any project in the tab bar into a stack, the one on screen too.
- A project in the sidebar shows its chats under it.

### Changed

- The plus menu is smaller and the same for every agent.
- Older messages load by themselves when you scroll up.
- The opacity slider does what its number says, with light colors too.

### Fixed

- New models show after a sign-in, an install or an update, without a restart. An older built-in list no longer takes the place of a newer one.
- Adding a second account can be cancelled while it waits for the browser.
- An agent you picked but had not written to yet is kept over a restart.

## [0.1.0] - 2026-12-22

The first version.

### Added

- All chats of all projects in one list, by date or by project, with whatever waits for you on top.
- Tabs and panes that can hold chats, terminals, browser pages, Markdown, files and phones, from more than one project at once.
- Changing the agent in the middle of a chat, with a written handoff that you can read.
- The whole command or the whole change on every approval. Pi asks before it acts, which it does not do by itself.
- Agents added by their command, through the Agent Client Protocol.
- Pages for what every agent is doing, for the files your agents made, and for scheduled tasks.
- Settings in a window over your work, with a background color by hex code and an opacity slider.
- Plan usage of Claude Code, as Claude Code itself reports it.
- Access for each chat: ask first, edit without asking, or never ask.
