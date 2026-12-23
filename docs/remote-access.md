# Remote machines (experimental)

Fibril can run chats on another computer over SSH. Nobody has tried this in Fibril yet, so expect problems.

## Connect

In **Settings → Advanced → Connections**, add a machine by its SSH address (`user@my-server`) or by an alias from your SSH config. Fibril then

1. installs a small host program there: `monocode-host` 0.16.0, made by another project, downloaded from its GitHub releases and checked against its published checksum,
2. pairs this computer with it, and
3. opens a private SSH tunnel to it.

The host program keeps the chats and runs the agents, so they go on when you close Fibril or lose the connection.

## What the other machine needs

- Linux, macOS or Windows 10/11, on x64 or arm64, reachable over SSH with your normal keys or a password. A password is used for that one sign-in and not saved.
- `curl` or `wget`, `tar`, and `shasum` or `sha256sum`. On Windows: Windows PowerShell 5.1, OpenSSH Server and Task Scheduler.
- The agents you want to use, installed and signed in under the same account.

On Linux with systemd the host program runs as a user service and stays up after you log out. On macOS and Windows that account has to stay signed in.

## What it leaves there

- `~/.monocode-host` (`%USERPROFILE%\.monocode-host` on Windows): the program, the chats, logs and credentials.
- A user service: `monocode-host.service`, the LaunchAgent `com.monocode.host`, or a scheduled task.

**Remove** in Settings only forgets the machine. To take the host program off it, run `~/.monocode-host/bin/monocode-host service uninstall` there and delete the folder.
