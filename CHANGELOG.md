# Changelog

What changed in Fibril, newest first.

The format is based on [Keep a Changelog](https://keepachangelog.com/en/1.1.0/),
and this project adheres to [Semantic Versioning](https://semver.org/spec/v2.0.0.html).

## [Unreleased]

### Added

- A Projects page in the sidebar: every project, pinned or not, with its folder, its chats and when you last used it. Find one by name or folder, pin it, or put back one you removed from the sidebar. Back from a project you opened there leads to the list again.
- A task that another machine runs can stand under one of your projects: "Show in project" in its menu. It keeps working in its own folder on that machine, also while this computer is off. The chats of its runs stand among that project's chats, in the sidebar too, and carry the name of the task. One that is at work says which step it is on.

- A form for a scheduled task: its name, instructions, agent and model, one or more times, what it may do without asking, and where it runs. For a project on this computer you can pick one of your machines and the folder there; the task is then listed under your project. "New task" opens it. A scheduled task needs no project: without one it has a folder of its own, and each run is a chat without a project. On a machine this needs the new program there. A long task on a machine opens in it too, instead of in one line.

### Fixed

- The Schedule button did nothing until you had typed a whole line, and did not say so. With an empty line it now opens the form.
- The Agents page shows the chats on your machines, with their questions to answer, also when they are open in a tab. The number beside Agents in the sidebar counts them too.
- Another agent or model that you pick for a task on a machine is used from its next run. Before, the choice was saved, but a task with a chat of its own went on in that chat with the old agent. With another agent it now goes on in a new chat, and the old one stays. The machine needs the new program for it, under Settings, Machines.
- The model menu says when a program is not signed in on the machine, and what to run there. Before, it showed an old list without a word.
- The project you had not opened for the longest time fell off the list once you had more than 20. It now keeps 100.

## [0.1.4] - 2026-12-31

Much of this follows [T3 Code](https://github.com/pingdotgg/t3code), which does it well. Its price calculation and its detection of pasted keys are copied (MIT, see NOTICE).

### Added

- `fibril-host chat send <chat>` on a machine, with the text on stdin, so that a script there can write to a chat. It shows as an automatic message, waits in line while the chat is busy, and answers no question and no approval.
- The Scheduled page shows first which tasks need you: one whose chat waits for your answer, or whose last run failed. A click on that line opens the chat. Then come the active and the paused ones.
- Tasks that a machine runs are in "Examples and events" too, with the same form as the others.
- Fibril updates itself: a line in the sidebar says when there is a new version. It is downloaded when you press Update and installed when you press Restart. Fibril says first which chats and commands a restart would cut off, and can wait until they are done. Text you have not sent comes back. Off under Settings, General. The `.deb` and `.rpm` do not, and a build of your own does not look. **From 0.1.3 or older you replace Fibril by hand once more.**
- One model plans, another builds. Name a model with @ in a message, such as "plan it, then @Mistral-5-Nano builds it": the chat's agent does its own part, hands the rest to that model in a chat of its own, gets a message when it is done, and checks the result.
- `/compare @Haiku-4.5 @Mistral-5-Nano fix the login` sends one message to two to five models, each in its own chat and, in a git project, its own worktree. The worktrees start from the last commit, so commit first what they should see.
- Point at something in a browser tab, say what to change, and it goes to the chat with the element's place, code and look. What was typed into the page's fields is left out.
- A likely next message stands grey in the empty message box when an answer is done. Tab takes it, nothing is sent. The chat's own agent writes it. Off under Settings, General.
- Cmd+S (Ctrl+S) puts a message aside with its files and empties the box. The list stands at the box of every chat.
- Commands of a project, such as dev and test, in the chat box's top line. They are kept in `fibril.json`, so everyone on the project has them, and T3 Code's `t3.json` is read when there is none. Each is shown and asked about before its first run, and again when it changed. A command can open a page on this computer once it answers, and can run by itself in every new worktree, with the agent waiting for it.
- Settings, Worktrees finds worktrees that were not used for 14 days, and can delete finished ones by itself, off at first. One stays when it has changes that are not committed, an ignored file that is only there (`node_modules` and other caches do not count, `dist` and `build` do), or a chat open in this window. Branches, commits and chats are kept.
- A scheduled task can run a check first, and starts its agent only when the check ends with 0. So a task can look every hour and cost nothing while there is nothing to do.
- "Tell the agent what happens here" on a pull request: failed and passed checks, comments, reviews, conflicts and the merge come to the chat as a message, and the agent goes on. Comments are named and linked, never passed on as text. Comments by the login that `gh` uses are left out, yours too, since the agent writes with the same one.
- An agent can ask for a key on a private card. What you type goes to a file only your user can read, for a day, and the agent gets its path. A key pasted into a message is held back, and you choose how it goes in.
- Usage shows 7, 30 or 90 days, and tokens by model. "Estimate the cost at API prices" reads a public price list when you press it.
- An archived chat can be brought back for a few seconds with Undo.
- Phone, tablet and laptop sizes for a browser tab.
- Cmd+Enter (Ctrl+Enter) on the first message of a chat starts it and leaves you in the next new one.
- Keep the Mac awake while an agent works, under Settings, General, off at first.
- **All of this works in chats on another machine too**, and goes on there while Fibril is closed: models named with @, `/compare`, Orchestrator, key cards, news of pull requests, project commands, old worktrees, the next message and usage. What does not work there is in `docs/remote-access.md`. With one computer nothing changes, and Fibril says nothing of machines.
- A scheduled task that ran late or was skipped because the computer was asleep says so on the Scheduled page.
- The branch in the Source control panel is a button: change to another branch or worktree there, or type a name for a new one. A chat that has begun keeps its folder, so Fibril asks and opens another chat.
- **Workers ask: Lead or You** on Orchestrator's card. With You, a worker's permission or question stands on the card, Fibril says that it needs you, and that worker waits. It can be changed while the run goes on. Lead is the default, as before.
- On a Mac the first click after using a page in the browser tab counts, a page shown as a phone has no old picture beside it, and Point leaves out what Fibril draws.
- What you write under an assignment card that waits makes a new card, so "use Qwen, not Haiku" works. The Orchestrator pill shows it, and turning it off asks a plain question.
- **Resume** and **Stop** on Orchestrator's card.
- `report: true` for `sessions.start` in the app's command line: the calling chat hears when the other one is done.

### Changed

- A message you write while the agent asks for a permission declines that step, and the agent reads why.
- A pasted text of more than 32 KB goes along as a file. Cmd+Shift+V keeps it as text.

### Fixed

- Changing a task that runs on a machine keeps its machine, folder, agent, model, access and chat. Before, a task whose folder was not the open project could move to the first project in the list. If its folder is not among your projects, Fibril says so and changes nothing.
- A chat no longer says that it needs you when its lead agent answers the worker.
- A click on a scheduled task opens that task. Before, it often opened the examples.
- Orchestrator can bring in the work of a worker again, and keeps a worker's folder when a file that git ignores is only there.
- Pi can write again after a plan. Since Pi 1.3.0 it kept only the tools for reading.
- Usage counted what Codex read from its cache as new input, so its numbers were too high.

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
