# Building

Fibril is a [Tauri](https://tauri.app) app: a TypeScript interface and a Rust program around it. You need Node.js 22 or newer and a stable Rust toolchain, plus the packages below. To use it you also need at least one agent ([agent setup](providers.md)).

## What each system needs

- **Ubuntu and Debian:** `npm run setup:linux:deb` installs the build packages. It uses `sudo`.
- **Fedora and Enterprise Linux 10:** `npm run setup:linux:fedora` does the same. On Enterprise Linux it also turns on EPEL and CRB.
- **macOS:** Xcode or its command line tools (`xcode-select --install`).
- **Windows:** the MSVC toolchain (`stable-x86_64-pc-windows-msvc`). Nobody has built Fibril there yet.

## Run it

```sh
npm install
npm run tauri dev
```

This opens Fibril Dev. It has its own data folder and its own name in the system's permission lists, so it never touches an installed Fibril.

`npm run tauri:stable` does the same without live reload. Use it when you work on Fibril from inside Fibril: a live reload restarts the page your chats are in.

## Make an app

```sh
npm run tauri build     # macOS: an app and a disk image
npm run build:linux     # .deb and AppImage
npm run build:fedora    # .rpm
```

The results are under `target/release/bundle/`. On macOS the app is signed for your own computer only. To give it to others you need an Apple Developer ID.

`build:linux` makes the AppImage use the system's WebKitGTK 4.1, so the computer that runs it needs `libwebkit2gtk-4.1-0` (Debian, Ubuntu) or `webkit2gtk4.1` (Fedora).

There is no update feed. A newer build is installed over the old one and keeps your chats.

## The two Mac programs

`macos/computer-use-helper` and `macos/activity-collector` are separate programs with their own workspaces. The app works without them. [macos/README.md](../macos/README.md) says what they do.

## Configuration

- [src-tauri/tauri.conf.json](../src-tauri/tauri.conf.json): shared
- [src-tauri/tauri.linux.conf.json](../src-tauri/tauri.linux.conf.json) and [src-tauri/tauri.windows.conf.json](../src-tauri/tauri.windows.conf.json): added on those systems
- [src-tauri/tauri.dev.conf.json](../src-tauri/tauri.dev.conf.json): the name and identifier of Fibril Dev
