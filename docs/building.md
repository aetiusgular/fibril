# Building

Fibril is a [Tauri](https://tauri.app) app: a TypeScript interface and a Rust program around it. You need Node.js 22 or newer and a stable Rust toolchain, plus the packages below. To use it you also need at least one agent ([agent setup](providers.md)).

## What each system needs

- **Ubuntu and Debian:** `npm run setup:linux:deb` installs the build packages. It uses `sudo`.
- **Fedora and Enterprise Linux 10:** `npm run setup:linux:fedora` does the same. On Enterprise Linux it also turns on EPEL and CRB.
- **macOS:** Xcode or its command line tools (`xcode-select --install`), and [CMake](https://cmake.org) (`brew install cmake`) for the speech engine.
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

## Computer use

Agents reach other apps through a small helper around [Cua Driver](https://github.com/trycua/cua). Fibril works without it and then does not offer computer use. Download Cua Driver 0.84.1 from the project's releases, check it, and build the helper with it.

On macOS, sign Fibril and the helper with the same certificate (a free Apple Development one is enough for your own Mac). The helper answers only a Fibril signed like itself:

```sh
CUA_DRIVER_BIN=/path/to/cua-driver \
FIBRIL_HELPER_IDENTITY="Apple Development: You (TEAMID)" \
macos/computer-use-helper/into-app.sh /path/to/Fibril.app
```

The first time an agent uses an app, Fibril shows how to switch on Accessibility and Screen Recording for "Fibril Computer Use".

On Linux:

```sh
CUA_DRIVER_BIN=/path/to/cua-driver macos/computer-use-helper/bundle-linux.sh <prefix>
```

Fibril looks in `lib/fibril/computer-use` beside the folder its program is in. This was tried on X11 only. Without a compositing window manager, covered parts of a window are black in the pictures.

`macos/activity-collector` is a second separate program, for macOS only. [macos/README.md](../macos/README.md) says what it does.

## Configuration

- [src-tauri/tauri.conf.json](../src-tauri/tauri.conf.json): shared
- [src-tauri/tauri.linux.conf.json](../src-tauri/tauri.linux.conf.json) and [src-tauri/tauri.windows.conf.json](../src-tauri/tauri.windows.conf.json): added on those systems
- [src-tauri/tauri.dev.conf.json](../src-tauri/tauri.dev.conf.json): the name and identifier of Fibril Dev
