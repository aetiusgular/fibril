# Separate programs

Two programs, each its own Cargo workspace with its own `Cargo.lock`, kept out
of the app's workspace:

- `activity-collector/`: a root launchd daemon that runs `/usr/bin/eslogger`
  and records what the processes Fibril starts did. macOS only. Detection only.
- `computer-use-helper/`: embeds Cua Driver for computer use, on macOS and on
  Linux with X11. On macOS it is an app of its own, which holds Accessibility
  and Screen Recording. [Building](../docs/building.md#computer-use) says how to
  make it.

Neither installs or runs itself. The app asks before either is installed.
