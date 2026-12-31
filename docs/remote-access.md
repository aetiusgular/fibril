# Chats on another machine

A chat can run on another computer of yours: a desktop at home, a server or a VPS. It goes on when you close Fibril, lose the connection or turn this computer off, and it uses the agents, the sign-ins and the local models of that machine.

This is new. It has been used by hand from a Mac and from Linux, with Linux as the other machine, with systemd and without. A Mac or a Windows PC as the other machine is built, and nobody has tried it yet.

## Add a machine

Open **Settings → Machines → Add a machine** and pick a name from your SSH config, or type an address such as `user@my-server`. If the machine is new to this computer, you are shown its key first. A password or passphrase is used for that one sign-in and is not saved.

Fibril then puts its own host program on the machine, over that same SSH connection, and starts it for your account. The program comes with the app. Only Node is downloaded, from nodejs.org, and it has to match a checksum that also comes with the app. Together they take about 120 MB in `~/.fibril-host`.

The host program keeps the chats and runs the agents. It listens on `127.0.0.1` of that machine, port 17374, and accepts only computers that were connected this way. Fibril reaches it through an SSH tunnel, which ends when Fibril does. Port forwards in your SSH config for that machine are opened too, as by any other SSH connection. One that is already taken stops nothing.

Files that chats make on the machine get your own file permissions there, as if you had made them in a terminal.

When a newer Fibril brings a newer host program, connecting again replaces it, unless a chat is running there. **Update** in the same place does it at once and asks first, since that stops what runs.

## Choose where chats run

- **For everything new:** Settings → Machines → New projects and chats run on.
- **For one project:** New project → Runs on. You can open a folder there, clone a repository or start an empty one.
- **For one chat:** the chip that says "This computer" in a chat that has not started.

Projects and chats on a machine carry a small sign in the list and otherwise work like the rest, with the same approvals, changed files, terminal tabs and search.

## Scheduled tasks

A task in a project on a machine is started by that machine, also while Fibril is closed or this computer is off. Write it on the project's Scheduled page, or on the page of all tasks after picking that project: "every weekday at 8:40, check that main is green". Several days and times go in one line too: "every tuesday and friday at 13:42, scan", "every day at 5:40, 11:40 and 17:40, drive".

- The times are meant on the clock of the computer you wrote it on, wherever the machine is.
- Each run is a chat in that project. In a git repository it works in a worktree of its own.
- A task that asks first waits until you answer.
- A run the machine missed because it was off is made up for once, up to twelve hours later. After that it is listed as skipped.
- A run is skipped as well when the one before it has not ended.

A program on the machine can start a task too, such as a systemd timer or a script that watches something:

```bash
~/.fibril-host/bin/fibril-host task list
~/.fibril-host/bin/fibril-host task run "Check main"
```

It starts the task as you wrote it and takes no words of its own. It works for your own account on that machine. A task that is paused is not started, and neither is one that runs already or whose chat is busy: then the command ends with the code 75.

## Messages from a program

A program on the machine can write to a chat there, with the text on stdin:

```bash
echo "Lane 2 is done" | ~/.fibril-host/bin/fibril-host chat send "Driver"
```

Name the chat by its whole name or by its ID. The command says `Sent`, or `Waits in line` when the chat is busy or its queue is held.

- The message stands in the chat as "Automatic message", and the agent is told that a program sent it and not you.
- It answers no question and no approval, and does not go past a plan that waits for you. It is read after the turn that asks has ended, unless you press Send now. After a message of yours that failed it waits too, so that you can send yours again.
- If you pressed Stop and nothing was waiting, a later message starts a new turn. What was already waiting stays until you send it.
- It works for your own account on that machine, not for a paired computer or phone. An agent that runs there under your account can use it too.
- At most 20 of them wait in one chat. A text can have 256,000 characters.

Fibril 0.1.3 and older on your computer show such a message like one of yours, so update the app first.

## Several models in one task

What the app offers for chats on this computer works in a chat on a machine too, and goes on there while Fibril is closed:

- **Name a model with @**, such as "plan it, @Haiku-4.5 builds it". The list has the models of that machine. The chat's agent can then start other chats there and give them work. Each stands in the sidebar with the other chats of the machine. When one ends, the agent that started it gets a message with its last answer, also after a restart of the machine. After 12 such messages you have to write to it before there are more.
- **/operator** lets the agent list, read, start and stop chats of its own project, and make worktrees.
- **/compare @Haiku-4.5 @GPT-5 write a poem** sends one message to several models. Each works in a chat and a worktree of its own, so the project has to be a git repository with a commit.

The agent calls `fibril-host app` for this. It can do so only while its turn runs, and only for its own project. Notes, artifacts, memory, session folders and the preview are not there on a machine, and scheduled tasks can be listed and started but not changed. A message that names a model or begins with /operator gets a turn of its own: sent while the agent works, it waits for the end, or stops the work if you press Send now.

If the machine has an earlier host program, Fibril says so. Update it under **Settings → Machines**.

## Going on by itself

Under **By itself** in the plus menu of a chat on a machine, each off until you switch it on:

- **Go on after a usage limit:** the chat continues once the limit has reset. If the agent does not say when that is, it tries after one hour, then two, then three.
- **Go on after a restart:** if the machine or its program starts again in the middle of a turn, the agent is told so, looks at what was already done and continues.

After three times in a row without a finished turn the chat stops and says so.

"May check back by itself", in the same place, lets the agent of that chat ask to be called again: once, in 5 minutes to 24 hours, only in its own chat. The time and the reason show over the message field, with a button to cancel. With it on, Fibril adds a short note to each message that tells the agent how to ask. Everything else that an agent wants to schedule still waits for your click.

## Orchestrator

Pick **Orchestrator** under the plus of a chat on a machine, or start the message with `/orchestrator`. The agent of the chat plans the work and shows a card with the tasks. Change titles, instructions, models and the number of workers there, then press **Confirm & start**. The models on the card are those of the machine.

- The project has to be the top folder of a git repository with at least one commit. Each worker gets its own copy, a worktree beside the project, with your uncommitted changes in it. The worktree and its `fibril/orch-` branch go once the work is brought in.
- The run goes on while Fibril is closed. After a restart of the machine or its host program it is paused: press **Resume** on the card, and the workers go on in their worktrees. **Stop** ends the run.
- A worker that writes outside its files is stopped, and the others go on.
- Work comes into your project only when the lead accepts it, and only where nobody changed the same files meanwhile. Otherwise nothing is written and the worktree stays. The same holds for a file that a command wrote, not the agent's own edit tool. A file that git ignores is not brought in, but it keeps the worktree.
- Approvals and questions of a worker go to the lead, or to you: choose under **Workers ask** on the card, also while the run goes on. With You, that worker waits until you answer. Those of the lead always wait for you.
- Workers are not in the list of chats. The card says how far each one is.

When **Orchestrator** is not offered there, the program on the machine is too old. Update it under Settings, Machines.

## Keys, pull requests, commands and worktrees

These work in a chat on a machine as they do here, and what needs no click goes on there while Fibril is closed:

- **Keys:** an agent that needs a key asks with a card. What you type or paste goes to a file on that machine that only your account there can read, for one day, and not into the chat. A worker's card stands in the chat of its lead.
- **Pull requests:** the agent can follow its pull request and hears of failed checks, comments and conflicts. This uses `gh` on the machine, signed in there.
- **A project's own commands**, and the setup that a new worktree runs. They ask before the first run and run on the machine. A web page that such a command opens there is not reachable from here; Fibril shows the `ssh -L` line for it.
- **Old worktrees:** Settings lists those nobody uses, with the reason why some stay, and can delete the finished ones by itself, on the machine's clock.
- **The next message** in the empty box, and the chats of the machine in Usage.

## Alerts on your phone

If you have switched on phone alerts in Settings, a machine sends them itself while Fibril is not connected, up to a minute and a half later. It follows the same choices and quiet hours. An alert goes through ntfy.sh, a public server, and holds the chat's name and nothing from inside it.

## When the machine is away

The sign turns to the color for waiting, and a line above the message box says why: the machine can't be reached, or it can and the host program is not running. **Reconnect** or **Start it** is right there. Your message stays in the box until the machine is back, and the chat then catches up by itself.

The last state of up to 60 chats is also kept on this computer, so you can read them meanwhile. Deleting a chat or removing the machine deletes that copy too.

If SSH wants you to open a page first, as Tailscale does in check mode, Reconnect shows the address and a button that opens it.

## What the machine needs

- Linux (glibc 2.28 or newer) or macOS, on x64 or arm64, or Windows 10 or 11.
- SSH access. On Windows that is OpenSSH Server, and Windows PowerShell 5.1 and Task Scheduler as well.
- For the setup on Linux and macOS: `curl` or `wget`, `tar`, `base64`, and `shasum` or `sha256sum`.
- The agents you want to use, installed and signed in under the same account.

## Staying up

- **Linux with systemd:** a user service, `fibril-host.service`. Fibril also turns on lingering for your account, so the service goes on after you log out and comes back after a restart. Where that is not allowed, it tells you the command an administrator has to run.
- **Linux without systemd:** the program runs until the machine restarts. Reconnect, under the three dots of the machine in Settings, starts it again.
- **macOS:** a LaunchAgent, `com.opone111.fibril.host`. Stay logged in and keep the Mac awake. A locked screen is fine.
- **Windows:** a scheduled task for your account. Stay signed in and keep the PC awake.

## What does not work there yet

- Scheduled tasks that start on an event, such as a new pull request. Those that start at a time do.
- Connectors added in Fibril, and agents added by their command.
- Editing your last message.
- Models named with @ in scheduled tasks.
- Following a pull request with automatic fixes or a merge. The agent there is told the news.
- Keeping the computer awake while an agent works. A machine that sleeps by itself has to be set up not to.
- Standing rules for git commands and package scripts. Those always ask, unless the chat is set to Never ask.

## Take it off again

**Remove** in Settings → Machines signs this computer out and forgets the machine. The chats there stay, and come back when you add it again.

To take the host program off, run this on the machine:

```sh
~/.fibril-host/bin/fibril-host service uninstall
```

On Windows it is `%USERPROFILE%\.fibril-host\bin\fibril-host.cmd service uninstall`. The chats are in the same folder. Delete it when you do not need them any more.
