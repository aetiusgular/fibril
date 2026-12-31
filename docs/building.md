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

A build of your own does not look for updates, and is never replaced by a release. Install a newer build over the old one; your chats stay.

## Updates

The released Mac app and AppImage ask `https://github.com/aetiusgular/fibril/releases/latest/download/latest.json` for a newer version, at launch and every six hours. They install only what was signed with the owner's key. The `.deb` and `.rpm` do not update themselves.

The key stays on the owner's Mac. No workflow has it, and nobody else needs it.

### Once: make the key

1. In a terminal of your own, in this folder:

   ```sh
   npx tauri signer generate -w ~/.tauri/fibril.key
   ```

   It asks for a password. It makes `fibril.key`, which is secret, and `fibril.key.pub`, which is not.
2. Keep `fibril.key` and its password in a safe place, in two copies. Without them no installed app can ever be updated again: everyone would have to download Fibril anew.
3. `cp ~/.tauri/fibril.key.pub src-tauri/update-key.pub`, and commit that file.

Fibril 0.1.3 and older have no key and must be replaced by hand once.

### Each release

1. `npm run set-version -- 0.1.4`, and put what changed in `CHANGELOG.md` under `## [0.1.4] - 2027-01-31`. The app shows this section as "What's new". Commit and push.
2. Run the workflow "linux app" on that commit and download `Fibril-linux`.
3. Build the Mac app from that commit. Run `npm run with-updates` before the build, and undo its change to `tauri.conf.json` after it. Sign, notarize and staple the app with your Developer ID, and make the `.dmg` from it.
4. Make a folder, here `release/`, with the AppImage and the Mac app that is stapled already:

   ```sh
   COPYFILE_DISABLE=1 tar -czf release/Fibril-0.1.4-mac-aarch64.app.tar.gz -C path/to Fibril.app
   cp path/to/Fibril-0.1.4-linux-x86_64.AppImage release/
   ```
5. Sign both. This asks for the password, and writes a `.sig` beside each:

   ```sh
   npx tauri signer sign -f ~/.tauri/fibril.key release/Fibril-0.1.4-mac-aarch64.app.tar.gz
   npx tauri signer sign -f ~/.tauri/fibril.key release/Fibril-0.1.4-linux-x86_64.AppImage
   ```

   Do not change a file after this: its signature would no longer fit.
6. `npm run update-feed -- release 0.1.4` checks both signatures against `src-tauri/update-key.pub`, as the app will, and writes `release/latest.json`. If it says what is wrong instead, do that and run it again; do not publish before.
7. Make a draft release on GitHub with the tag `v0.1.4` on that commit. Add the four files, `latest.json`, the `.dmg`, the `.deb` and the `.rpm`.
8. Publish it as the latest release. A pre-release is not found by installed apps. From then on they offer it.
9. Open an installed older version, press "Update" and then "Restart", and see that it comes back as the new one.

To take a release back, mark an older one as the latest. Apps that have the newer version keep it. One that has only downloaded it looks again when "Restart" is pressed, and drops it.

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
