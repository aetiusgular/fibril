import { BundleType, getBundleType, getVersion } from "@tauri-apps/api/app";
import { getCurrentWebviewWindow } from "@tauri-apps/api/webviewWindow";
import { ask, message } from "@tauri-apps/plugin-dialog";
import { relaunch } from "@tauri-apps/plugin-process";
import { check, type DownloadEvent, type Update } from "@tauri-apps/plugin-updater";
import { useSyncExternalStore } from "react";
import { plugins } from "../../../src-tauri/tauri.conf.json";
import {
  findWork,
  letWindowsGoOn,
  saveWindows,
} from "../../features/app-update/openWork";
import { outboundCallAllowed } from "../../features/settings/model/outboundCalls";
import { announceUpdateAvailable } from "../../features/settings/model/sounds";
import { compareSemver } from "../../integrations/harness/providers/opencode/opencodeProtocol";
import { IS_MAC } from "../../platform/tauri/platform";
import { consumeInstalledUpdate, rememberInstalledUpdate } from "./updateNotice";

export type UpdaterPhase =
  | "idle"
  | "checking"
  | "current"
  | "available"
  | "downloading"
  /** Downloaded, and installed when the person restarts. */
  | "ready"
  /** A restart would cut off `work`. */
  | "asking"
  /** Restarts by itself once `work` is done. */
  | "waiting"
  | "restarting"
  | "error";

export type UpdaterSnapshot = {
  phase: UpdaterPhase;
  currentVersion: string;
  availableVersion?: string;
  notes?: string;
  progress?: number;
  error?: string;
  /** What a restart would cut off, one line each. */
  work?: string[];
  /** The person put this version off. */
  later?: boolean;
  /** Set on Linux .deb/.rpm installs, which update through apt/dnf. */
  packageManaged?: PackageManagedInstall;
};

const LOOK_LIMIT_MS = 30_000;
const LOOK_AGAIN_LIMIT_MS = 10_000;
const DOWNLOAD_LIMIT_MS = 30 * 60_000;
const WORK_EVERY_MS = 3_000;
const RELAUNCH_LIMIT_MS = 20_000;

let pendingUpdate: Update | null = null;
let installed = false;
let putOff: string | null = null;
let looking: Promise<UpdaterSnapshot> | null = null;
/** Raised by every choice about the restart, so an older one stops. */
let choice = 0;
/** Windows that did not say they saved, for the question at the next press. */
let unsaved: string[] = [];

let state: UpdaterSnapshot = { phase: "idle", currentVersion: "…" };
const listeners = new Set<() => void>();

function tell(next: UpdaterSnapshot): UpdaterSnapshot {
  state = next;
  for (const listener of listeners) listener();
  return next;
}
export const updaterState = (): UpdaterSnapshot => state;
export function subscribeUpdater(listener: () => void): () => void {
  listeners.add(listener);
  return () => void listeners.delete(listener);
}
export const useUpdater = () =>
  useSyncExternalStore(subscribeUpdater, updaterState, updaterState);

/** How to get a new build by hand. */
const GET_A_BUILD = "When you have a newer build, install it over this one.";
/** Without the owner's key no download could be checked. */
export const hasUpdateKey = () => plugins.updater.pubkey.trim() !== "";
/** Each window has its own state, so one does it all. */
export function inMainWindow(): boolean {
  try {
    return getCurrentWebviewWindow().label === "main";
  } catch {
    return true;
  }
}
export const UPDATES_ELSEWHERE =
  "Updates are in the main window. If it is closed, quit Fibril and open it again.";
export const NO_UPDATE_FEED = `This build doesn't look for updates by itself. ${GET_A_BUILD}`;
export const LOOKING_OFF =
  "Looking for new versions is off. You can turn it on in Settings, General, New versions of Fibril.";
export const LOOK_FAILED =
  "Couldn't look for a new version: your connection failed or the release is not there, so check the connection or try again later.";

/**
 * Linux `.deb` and `.rpm` installs belong to apt/dnf. The release feed only
 * publishes an AppImage target, so the plugin reports no matching platform
 * for them; surface that as "update through your package manager" instead of
 * a raw error, and never self-install.
 */
export type PackageManagedInstall = "deb" | "rpm";

export async function packageManagedInstall(): Promise<PackageManagedInstall | null> {
  let type: string | null;
  try {
    type = await getBundleType();
  } catch {
    return null;
  }
  if (type === BundleType.Deb) return "deb";
  if (type === BundleType.Rpm) return "rpm";
  return null;
}

export function packageManagerHint(kind: PackageManagedInstall): string {
  const run =
    kind === "deb"
      ? "sudo apt install ./Fibril_X.Y.Z_amd64.deb"
      : "sudo dnf install ./Fibril-X.Y.Z-1.x86_64.rpm";
  return `${GET_A_BUILD}\n\nRun: ${run}\nReplace the file name with the one you have.`;
}

function isTargetMissingError(error: unknown): boolean {
  const text = error instanceof Error ? error.message : String(error);
  // tauri-plugin-updater Error::TargetsNotFound / Error::TargetNotFound.
  return /none of the fallback platforms|the platform `[^`]*` was not found/i.test(text);
}

function isUpdaterNotConfiguredError(error: unknown): boolean {
  const text = error instanceof Error ? error.message : String(error);
  return /updater does not have any endpoints set/i.test(text);
}

export async function readAppVersion(): Promise<string> {
  try {
    return await getVersion();
  } catch {
    return "0.0.0";
  }
}

/** The plugin and the system give English text and OS error numbers. */
function whatToDo(error: unknown, otherwise: string): string {
  const text = error instanceof Error ? error.message : String(error);
  if (/no space left|not enough space|disk full|quota|os error (28|112|122)\b/i.test(text))
    return "The disk is full: free some space, then try again.";
  if (
    /permission denied|not permitted|access is denied|read-only|authentication failed|cross-device|same mount point|move the new app|os error (1|13|18|30)\b/i.test(text)
  )
    return `Fibril can't replace itself where it is now: ${IS_MAC ? "move it to Applications" : "move it to a folder you can change"}, open it there and try again.`;
  if (/signature|minisign|public key|base64/i.test(text))
    return "Nothing shows that this download comes from Fibril, so it was not installed: try again later.";
  return otherwise;
}

const busyWithUpdate = () =>
  ["downloading", "ready", "asking", "waiting", "restarting"].includes(state.phase);

function offer(update: Update, currentVersion: string): UpdaterSnapshot {
  pendingUpdate = update;
  return tell({
    phase: "available",
    currentVersion,
    availableVersion: update.version,
    notes: update.body?.trim(),
    later: putOff === update.version,
  });
}

/** Drops an offer, unless its download has begun. */
function withdraw(currentVersion: string): UpdaterSnapshot {
  if (busyWithUpdate()) return state;
  void pendingUpdate?.close().catch(() => undefined);
  pendingUpdate = null;
  return tell({ phase: "idle", currentVersion });
}

async function lookOnce(manual: boolean): Promise<UpdaterSnapshot> {
  if (busyWithUpdate() || !inMainWindow()) return state;
  const currentVersion = await readAppVersion();
  const packageManaged = await packageManagedInstall();
  if (packageManaged) return tell({ phase: "idle", currentVersion, packageManaged });
  if (!hasUpdateKey() || !outboundCallAllowed("app-update")) return withdraw(currentVersion);

  if (!pendingUpdate) tell({ phase: "checking", currentVersion });
  let update: Update | null;
  try {
    update = await check({ timeout: LOOK_LIMIT_MS });
  } catch (err) {
    if (!outboundCallAllowed("app-update")) return withdraw(currentVersion);
    const error = err instanceof Error ? err.message : String(err);
    const unavailable = isUpdaterNotConfiguredError(err) || isTargetMissingError(err);
    if (!pendingUpdate) tell({ phase: "idle", currentVersion });
    return unavailable
      ? { phase: "idle", currentVersion }
      : { phase: "error", currentVersion, error };
  }
  if (update && compareSemver(update.version, currentVersion) <= 0) {
    void update.close().catch(() => undefined);
    update = null;
  }
  if (busyWithUpdate() || !outboundCallAllowed("app-update")) {
    void update?.close().catch(() => undefined);
    return withdraw(currentVersion);
  }
  void pendingUpdate?.close().catch(() => undefined);
  pendingUpdate = update;
  if (!update) return tell({ phase: "current", currentVersion });
  if (manual) putOff = null;
  if (putOff !== update.version) announceUpdateAvailable(update.version);
  return offer(update, currentVersion);
}

/** One request at a time. A look nobody asked for shows nothing when it fails. */
export async function lookForUpdate(manual = false): Promise<UpdaterSnapshot> {
  if (manual) putOff = null;
  looking ??= lookOnce(manual).finally(() => {
    looking = null;
  });
  const found = await looking;
  if (manual && found.phase === "error" && !pendingUpdate) tell(found);
  return found;
}

/** Hides this version in the sidebar until the next one or the next launch. */
export function later() {
  if (state.phase !== "current") putOff = state.availableVersion ?? null;
  tell({ ...state, later: true });
}

/** From the menu: the answer comes in a dialog, since the person asked. */
export async function runUpdateFlow(manual: boolean): Promise<UpdaterSnapshot> {
  const found = await lookForUpdate(manual);
  if (!manual) return found;
  const say = (text: string) => message(text, { title: "Fibril" });
  if (!inMainWindow()) {
    await say(UPDATES_ELSEWHERE);
    return found;
  }
  if (found.phase === "available") {
    const yes = await ask(
      `Fibril ${found.availableVersion} is here. You have ${found.currentVersion}.`,
      { title: "Fibril", kind: "info", okLabel: "Update", cancelLabel: "Later" },
    );
    return yes ? downloadUpdate() : found;
  }
  if (found.phase === "current") await say("You're on the latest version.");
  else if (found.phase === "error") await say(LOOK_FAILED);
  else if (found.packageManaged) await say(packageManagerHint(found.packageManaged));
  else if (!hasUpdateKey()) await say(NO_UPDATE_FEED);
  else if (!outboundCallAllowed("app-update")) await say(LOOKING_OFF);
  else if (found.phase === "idle")
    await say(`Automatic updates aren't available for this install yet.\n\n${GET_A_BUILD}`);
  else await say(`Fibril ${found.availableVersion} is already on its way. Settings, General shows how far it is.`);
  return found;
}

export async function downloadUpdate(): Promise<UpdaterSnapshot> {
  const update = pendingUpdate;
  if (!update || (state.phase !== "available" && state.phase !== "error")) return state;
  if (!outboundCallAllowed("app-update")) return withdraw(state.currentVersion);
  const base: UpdaterSnapshot = {
    phase: "downloading",
    currentVersion: state.currentVersion,
    availableVersion: update.version,
    notes: update.body?.trim(),
  };
  tell(base);
  let size = 0;
  let got = 0;
  try {
    await update.download(
      (event: DownloadEvent) => {
        if (event.event === "Started") size = event.data.contentLength ?? 0;
        if (event.event !== "Progress" || !size) return;
        got += event.data.chunkLength;
        const progress = Math.min(100, Math.round((got / size) * 100));
        if (state.phase === "downloading" && progress !== state.progress) tell({ ...base, progress });
      },
      { timeout: DOWNLOAD_LIMIT_MS },
    );
    return tell({ ...base, phase: "ready" });
  } catch (err) {
    const error = whatToDo(err, "The download stopped: your connection failed or the file is not there, so check the connection or try again later.");
    return tell({ ...base, phase: "error", error });
  }
}

/** Begins the restart. False when the download was taken back since, or there is a newer one. */
async function lookAgain(): Promise<boolean> {
  const update = pendingUpdate;
  if (!update) return false;
  tell({ ...state, phase: "restarting", work: undefined, error: undefined });
  if (installed || !outboundCallAllowed("app-update")) return true;
  const asked = check({ timeout: LOOK_AGAIN_LIMIT_MS });
  let found: Update | null;
  try {
    found = await Promise.race([asked, new Promise<never>((_, no) => setTimeout(no, LOOK_AGAIN_LIMIT_MS))]);
  } catch {
    // Its signature was checked, so no answer is no reason to stop.
    void asked.then((late) => late?.close()).catch(() => undefined);
    return true;
  }
  const same = found?.version === update.version;
  if (found && (same || compareSemver(found.version, state.currentVersion) <= 0)) {
    void found.close().catch(() => undefined);
    found = null;
  }
  if (same) return true;
  void update.close().catch(() => undefined);
  pendingUpdate = null;
  if (found) offer(found, state.currentVersion);
  else
    tell({
      phase: "current",
      currentVersion: state.currentVersion,
      availableVersion: update.version,
      error: `Fibril ${update.version} was taken back, so it was not installed.`,
    });
  return false;
}

/** Restarts, or says first what that would cut off. */
export async function restartToUpdate(): Promise<void> {
  if (state.phase !== "ready" || !(await lookAgain())) return;
  const work = [...(await findWork()), ...unsaved];
  unsaved = [];
  if (work.length) tell({ ...state, phase: "asking", work });
  else await install([]);
}

export async function restartWhenDone(): Promise<void> {
  if (state.phase !== "asking") return;
  const mine = ++choice;
  tell({ ...state, phase: "waiting" });
  // Between two turns of one chat nothing runs, so one empty look is not enough.
  for (let empty = 0; empty < 2; ) {
    await new Promise((done) => setTimeout(done, WORK_EVERY_MS));
    if (mine !== choice) return;
    const work = await findWork();
    if (mine !== choice) return;
    empty = work.length ? 0 : empty + 1;
    if (work.length) tell({ ...state, work });
  }
  if (await lookAgain()) await install([]);
}

/** Takes the question or the waiting back. The download is kept. */
export function keepRunning() {
  if (state.phase !== "asking" && state.phase !== "waiting") return;
  choice += 1;
  tell({ ...state, phase: "ready", work: undefined });
}

export async function restartNow(): Promise<void> {
  if (state.phase !== "asking" && state.phase !== "waiting") return;
  choice += 1;
  const agreed = state.work ?? [];
  if (await lookAgain()) await install(agreed);
}

/** `agreed` is what the person was told that this cuts off. */
async function install(agreed: string[]): Promise<void> {
  const update = pendingUpdate;
  if (!update) return;
  const base = state;
  const stay = async (phase: UpdaterPhase, more: Pick<UpdaterSnapshot, "error" | "work">) => {
    await letWindowsGoOn().catch(() => undefined);
    tell({ ...base, phase, ...more });
  };
  const saved = async () => {
    let silent: string[] = [];
    const all = await saveWindows((windows) => { silent = windows; }).catch(() => false);
    const lines = silent.map((window) => `${window} did not say that its chats and texts are saved`);
    if (all || (lines.length && lines.every((line) => agreed.includes(line)))) return true;
    unsaved = lines;
    const error = lines.length
      ? `${lines.join(", and ")}, so Fibril did not restart: press Restart again to try, or to go on without that.`
      : "Your chats and texts could not be saved, so Fibril did not restart: free some space on the disk, then try again.";
    await stay("ready", { error });
    return false;
  };
  if (!(await saved())) return;
  if (!installed) {
    // Windows ends the app in install(), so all of this comes before it.
    rememberInstalledUpdate(update.version);
    try {
      await update.install();
      installed = true;
    } catch (err) {
      consumeInstalledUpdate();
      return stay("error", { error: whatToDo(err, "The update could not be installed: try again.") });
    }
    // Installing takes a while, and the chats went on.
    const work = await findWork();
    if (work.length > agreed.length || work.some((line) => !agreed.includes(line))) return stay("asking", { work });
    if (!(await saved())) return;
  }
  const byHand = () => stay("ready", { error: "The update is installed: close Fibril and open it again." });
  const late = setTimeout(() => void byHand(), RELAUNCH_LIMIT_MS);
  try {
    await relaunch();
  } catch {
    clearTimeout(late);
    await byHand();
  }
}
