# Contributing

Fibril is early and has one maintainer. Bug reports and small, focused fixes are the most useful. For anything larger, open an issue first so we agree on the shape before you write it.

## Get it running

You need Node.js 22 or newer, a stable Rust toolchain, and at least one agent that is installed and signed in ([agent setup](docs/providers.md)). [Building](docs/building.md) has what each system needs.

```sh
npm install
npm run tauri dev
```

The page reloads as you edit. That also restarts the chats in it, so use `npm run tauri:stable` when you work on Fibril from inside Fibril.

## Where things live

- `src/app/`: how the app is put together, startup, windows
- `src/features/`: one folder per feature, with its interface, logic and tests
- `src/features/chat-shell/`: the chat layout: the list, panes and tabs, pages, settings window
- `src/integrations/harness/`: the shared agent core, and one folder per agent under `providers/`
- `src/platform/tauri/`: files, terminals, clipboard
- `src-tauri/src/`: the Rust side: processes, files, git, the chat database, windows, browser tabs, phones
- `macos/`: two programs that only run on a Mac, for computer use and the activity log
- `tests/browser/`: tests that run in a real browser

## Before you push

```sh
npm run check          # unit tests, types, and the Rust format, lint and tests
npx playwright install chromium
npx playwright test --project=chromium
```

GitHub runs the same on Linux and macOS.

## Pull requests

One thing per pull request. Say what changed and why. If it changes what people see, add a picture from before and after. A bug fix needs a test that fails without it.

Be kind: [CODE_OF_CONDUCT.md](CODE_OF_CONDUCT.md). Security problems go to [SECURITY.md](SECURITY.md), not to an issue.
