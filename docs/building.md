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

A build from this repository without the update key does not look for updates. Install a newer build over the old one; your chats stay.

## Updates

The Mac app and the AppImage ask `https://github.com/aetiusgular/fibril/releases/latest/download/latest.json` for a newer version, at launch and every six hours. They install only what was signed with the owner's key. The `.deb` and `.rpm` do not update themselves.

### Once: make the key

1. On your own computer, outside this folder:

   ```sh
   npx tauri signer generate -w ~/.tauri/fibril.key
   ```

   Give it a password. This makes `fibril.key`, which is secret, and `fibril.key.pub`, which is not.
2. Keep `fibril.key` and its password in a safe place, in two copies. Without them no installed app can ever be updated again: everyone would have to download Fibril anew.
3. Put the whole content of `fibril.key.pub` into `src-tauri/tauri.conf.json`, as `plugins.updater.pubkey`, and commit it. Do this before step 4: a build with the secret and without the public key fails.
4. On GitHub, under Settings, Secrets and variables, Actions, add two repository secrets: `TAURI_SIGNING_PRIVATE_KEY` with the content of `fibril.key`, and `TAURI_SIGNING_PRIVATE_KEY_PASSWORD` with the password.

Fibril 0.1.3 and older have no key and must be replaced by hand once.

### Each release

1. `npm run set-version -- 0.1.4`, and put what changed in `CHANGELOG.md` under `## [0.1.4] - 2027-01-31`. The app shows this section as "What's new". Commit and push.
2. Run the workflows "mac app" and "linux app" on that commit, and download `Fibril-mac` and `Fibril-linux`.
3. Unpack both into one folder, here `release/`. It needs these four files, with these names:

   ```
   Fibril-0.1.4-mac-aarch64.app.tar.gz
   Fibril-0.1.4-mac-aarch64.app.tar.gz.sig
   Fibril-0.1.4-linux-x86_64.AppImage
   Fibril-0.1.4-linux-x86_64.AppImage.sig
   ```

   When the `.sig` files are missing, the workflow had no key. Do not change or repack a file after this: its signature would no longer fit.
4. Make the `.dmg` for new Mac users from the app in `Fibril.zip`, as before.
5. `npm run update-feed -- release 0.1.4` writes `release/latest.json`, or says what is wrong.
6. Make a draft release on GitHub with the tag `v0.1.4` on that commit. Add the four files, `latest.json`, the `.dmg`, the `.deb` and the `.rpm`.
7. Publish it as the latest release, not as a pre-release. From then on installed apps offer it.
8. Open an installed older version, press "Update" and then "Restart", and see that it comes back as the new one.

To take a release back, mark an older one as the latest. Apps that have the newer version keep it.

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
- [src-tauri/tauri.release.conf.json](../src-tauri/tauri.release.conf.json): added by the workflows when they have the update key
