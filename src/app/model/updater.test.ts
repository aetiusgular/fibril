import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import type { DownloadEvent } from "@tauri-apps/plugin-updater";

const mocks = vi.hoisted(() => ({
  announce: vi.fn(),
  ask: vi.fn(),
  check: vi.fn(),
  download: vi.fn(),
  install: vi.fn(),
  close: vi.fn(),
  getVersion: vi.fn(),
  message: vi.fn(),
  relaunch: vi.fn(),
  remember: vi.fn(),
  forget: vi.fn(),
  allowed: vi.fn(),
  findWork: vi.fn(),
  save: vi.fn(),
  goOn: vi.fn(),
  label: vi.fn(),
}));

vi.mock("../../../src-tauri/tauri.conf.json", () => ({ plugins: { updater: { pubkey: "key" } } }));
vi.mock("@tauri-apps/api/app", () => ({
  getVersion: mocks.getVersion,
  getBundleType: vi.fn().mockResolvedValue("appimage"),
  BundleType: { Nsis: "nsis", Msi: "msi", Deb: "deb", Rpm: "rpm", AppImage: "appimage", App: "app" },
}));
vi.mock("@tauri-apps/api/webviewWindow", () => ({ getCurrentWebviewWindow: () => ({ label: mocks.label() }) }));
vi.mock("@tauri-apps/plugin-dialog", () => ({ ask: mocks.ask, message: mocks.message }));
vi.mock("@tauri-apps/plugin-process", () => ({ relaunch: mocks.relaunch }));
vi.mock("@tauri-apps/plugin-updater", () => ({ check: mocks.check }));
vi.mock("../../features/settings/model/sounds", () => ({ announceUpdateAvailable: mocks.announce }));
vi.mock("../../features/settings/model/outboundCalls", () => ({ outboundCallAllowed: mocks.allowed, OUTBOUND_CALL_OFF_MESSAGE: "Off" }));
vi.mock("../../features/app-update/openWork", () => ({ findWork: mocks.findWork, saveWindows: mocks.save, letWindowsGoOn: mocks.goOn }));
vi.mock("./updateNotice", () => ({ rememberInstalledUpdate: mocks.remember, consumeInstalledUpdate: mocks.forget }));

const release = (version: string) => ({
  version,
  body: "New things",
  download: mocks.download,
  install: mocks.install,
  close: mocks.close,
});

beforeEach(() => {
  vi.resetAllMocks();
  vi.resetModules();
  mocks.getVersion.mockResolvedValue("0.1.22");
  mocks.allowed.mockReturnValue(true);
  mocks.label.mockReturnValue("main");
  mocks.close.mockResolvedValue(undefined);
  mocks.findWork.mockResolvedValue([]);
  mocks.save.mockResolvedValue(true);
  mocks.goOn.mockResolvedValue(undefined);
  mocks.check.mockResolvedValue(release("0.1.23"));
});
afterEach(() => vi.useRealTimers());

async function updaterWithPendingUpdate() {
  const updater = await import("./updater");
  await updater.lookForUpdate();
  return updater;
}
async function updaterReady() {
  const updater = await updaterWithPendingUpdate();
  await updater.downloadUpdate();
  return updater;
}

describe("looking", () => {
  it("offers a newer version without a dialog and downloads nothing", async () => {
    const updater = await updaterWithPendingUpdate();
    expect(updater.updaterState()).toMatchObject({ phase: "available", availableVersion: "0.1.23", notes: "New things" });
    expect(mocks.check).toHaveBeenCalledWith({ timeout: expect.any(Number) });
    expect(mocks.ask).not.toHaveBeenCalled();
    expect(mocks.message).not.toHaveBeenCalled();
    expect(mocks.download).not.toHaveBeenCalled();
  });

  it.each(["0.1.22", "0.1.9", "0.0.99"])("never offers %s to 0.1.22", async (version) => {
    mocks.check.mockResolvedValue(release(version));
    const updater = await updaterWithPendingUpdate();
    expect(updater.updaterState().phase).toBe("current");
    expect(mocks.close).toHaveBeenCalledOnce();
  });

  it("sends no request while the switch is off, not even when asked to", async () => {
    mocks.allowed.mockReturnValue(false);
    const updater = await import("./updater");
    await updater.lookForUpdate();
    await updater.lookForUpdate(true);
    await updater.runUpdateFlow(true);
    expect(mocks.allowed).toHaveBeenCalledWith("app-update");
    expect(mocks.check).not.toHaveBeenCalled();
    expect(updater.updaterState().phase).toBe("idle");
  });

  it("is quiet when a look fails, and keeps what it offered before", async () => {
    mocks.check.mockRejectedValueOnce("error sending request");
    const updater = await updaterWithPendingUpdate();
    expect(updater.updaterState().phase).toBe("idle");
    await updater.lookForUpdate();
    mocks.check.mockRejectedValueOnce("error sending request");
    await updater.lookForUpdate();
    expect(updater.updaterState()).toMatchObject({ phase: "available", availableVersion: "0.1.23" });
    expect(mocks.message).not.toHaveBeenCalled();
  });

  it("asks once when two looks come together", async () => {
    const updater = await import("./updater");
    await Promise.all([updater.lookForUpdate(), updater.lookForUpdate()]);
    expect(mocks.check).toHaveBeenCalledOnce();
  });

  it("stays hidden after Later until there is another version, or someone looks", async () => {
    const updater = await updaterWithPendingUpdate();
    updater.later();
    await updater.lookForUpdate();
    expect(updater.updaterState().later).toBe(true);
    mocks.check.mockResolvedValue(release("0.1.24"));
    await updater.lookForUpdate();
    expect(updater.updaterState()).toMatchObject({ availableVersion: "0.1.24", later: false });
    updater.later();
    await updater.lookForUpdate(true);
    expect(updater.updaterState().later).toBe(false);
  });

  it("does not look while a download runs or waits for the restart", async () => {
    const updater = await updaterReady();
    await updater.lookForUpdate();
    expect(mocks.check).toHaveBeenCalledOnce();
    expect(updater.updaterState().phase).toBe("ready");
  });

  it("keeps a download that began while it looked", async () => {
    const updater = await updaterWithPendingUpdate();
    let answer!: (update: unknown) => void;
    mocks.check.mockReturnValue(new Promise((done) => { answer = done; }));
    const look = updater.lookForUpdate();
    await vi.waitFor(() => expect(mocks.check).toHaveBeenCalledTimes(2));
    await updater.downloadUpdate();
    answer(release("0.1.24"));
    await look;
    expect(updater.updaterState()).toMatchObject({ phase: "ready", availableVersion: "0.1.23" });
  });
});

describe("the switch goes off", () => {
  it("takes an offer back that was not downloaded, also one whose download failed", async () => {
    const updater = await updaterWithPendingUpdate();
    mocks.allowed.mockReturnValue(false);
    await updater.lookForUpdate();
    expect(updater.updaterState()).toEqual({ phase: "idle", currentVersion: "0.1.22" });
    expect(mocks.close).toHaveBeenCalledOnce();

    mocks.allowed.mockReturnValue(true);
    await updater.lookForUpdate();
    mocks.download.mockRejectedValueOnce("operation timed out");
    await updater.downloadUpdate();
    mocks.allowed.mockReturnValue(false);
    await updater.downloadUpdate();
    expect(mocks.download).toHaveBeenCalledOnce();
    expect(updater.updaterState().phase).toBe("idle");
  });

  it.each([release("0.1.24"), null])("offers nothing when it went off in the middle of a look", async (answer) => {
    const updater = await updaterWithPendingUpdate();
    mocks.check.mockImplementationOnce(async () => {
      mocks.allowed.mockReturnValue(false);
      if (!answer) throw new Error("gone");
      return answer;
    });
    await updater.lookForUpdate();
    expect(updater.updaterState()).toEqual({ phase: "idle", currentVersion: "0.1.22" });
  });

  it("keeps what is downloaded, and restarts to it without a request", async () => {
    const updater = await updaterReady();
    mocks.allowed.mockReturnValue(false);
    await updater.lookForUpdate();
    expect(updater.updaterState().phase).toBe("ready");
    await updater.restartToUpdate();
    expect(mocks.check).toHaveBeenCalledOnce();
    expect(mocks.relaunch).toHaveBeenCalledOnce();
  });
});

describe("in another window", () => {
  it("sends no request, and the menu says where updates are", async () => {
    mocks.label.mockReturnValue("moved-2");
    const updater = await updaterWithPendingUpdate();
    await updater.lookForUpdate(true);
    await updater.runUpdateFlow(true);
    expect(mocks.check).not.toHaveBeenCalled();
    expect(updater.updaterState().phase).toBe("idle");
    expect(mocks.message).toHaveBeenCalledExactlyOnceWith(expect.stringContaining("main window"), { title: "Fibril" });
  });
});

describe("from the menu", () => {
  it("does not blame only the connection when the release is not there", async () => {
    const updater = await import("./updater");
    mocks.check.mockRejectedValue("Could not fetch a valid release JSON from the remote");
    await updater.runUpdateFlow(true);
    expect(mocks.message).toHaveBeenCalledWith(expect.stringMatching(/release is not there.*try again later/), { title: "Fibril" });
  });

  it("asks before it downloads, and does not install", async () => {
    const updater = await import("./updater");
    mocks.ask.mockResolvedValueOnce(false).mockResolvedValueOnce(true);
    expect((await updater.runUpdateFlow(true)).phase).toBe("available");
    expect(mocks.download).not.toHaveBeenCalled();
    expect((await updater.runUpdateFlow(true)).phase).toBe("ready");
    expect(mocks.install).not.toHaveBeenCalled();
    // A third time there is nothing to ask.
    await updater.runUpdateFlow(true);
    expect(mocks.ask).toHaveBeenCalledTimes(2);
    expect(mocks.message).toHaveBeenCalledWith(expect.stringContaining("already on its way"), { title: "Fibril" });
  });
});

describe("downloading", () => {
  it("shows how far it is, within a time limit, and then waits for the restart", async () => {
    const seen: (number | undefined)[] = [];
    const updater = await updaterWithPendingUpdate();
    updater.subscribeUpdater(() => { if (updater.updaterState().phase === "downloading") seen.push(updater.updaterState().progress); });
    mocks.download.mockImplementation(async (tell: (event: DownloadEvent) => void) => {
      tell({ event: "Started", data: { contentLength: 200 } });
      tell({ event: "Progress", data: { chunkLength: 50 } });
      tell({ event: "Progress", data: { chunkLength: 150 } });
      tell({ event: "Finished" });
    });
    await updater.downloadUpdate();
    expect(seen).toEqual([undefined, 25, 100]);
    expect(mocks.download).toHaveBeenCalledWith(expect.any(Function), { timeout: expect.any(Number) });
    expect(updater.updaterState().phase).toBe("ready");
    expect(mocks.install).not.toHaveBeenCalled();
    expect(mocks.relaunch).not.toHaveBeenCalled();
  });

  it("does not make up a number when the size is not known", async () => {
    const updater = await updaterWithPendingUpdate();
    mocks.download.mockImplementation(async (tell: (event: DownloadEvent) => void) => {
      tell({ event: "Started", data: {} });
      tell({ event: "Progress", data: { chunkLength: 50 } });
      expect(updater.updaterState().progress).toBeUndefined();
    });
    await updater.downloadUpdate();
    expect(updater.updaterState().phase).toBe("ready");
  });

  it("starts one download when Update is pressed twice", async () => {
    const updater = await updaterWithPendingUpdate();
    await Promise.all([updater.downloadUpdate(), updater.downloadUpdate()]);
    expect(mocks.download).toHaveBeenCalledOnce();
  });

  it.each([
    ["error decoding response body", /connection/],
    ["Download request failed with status: 404 Not Found", /connection.*file is not there.*later/],
    ["operation timed out", /connection/],
    ["certificate verify failed", /connection/],
    ["The signature verification failed", /comes from Fibril/],
    ["No space left on device (os error 28)", /[Ff]ree some space/],
    ["Permission denied (os error 13)", /[Mm]ove it/],
  ])("says in one sentence what to do about %s, and a second try works", async (failure, says) => {
    const updater = await updaterWithPendingUpdate();
    mocks.download.mockRejectedValueOnce(failure);
    await updater.downloadUpdate();
    const { phase, error } = updater.updaterState();
    expect(phase).toBe("error");
    expect(error).toMatch(says);
    expect(error).toMatch(/^[^.]+\.$/);
    await updater.downloadUpdate();
    expect(updater.updaterState().phase).toBe("ready");
    expect(updater.updaterState().error).toBeUndefined();
  });
});

describe("restarting", () => {
  it("records the update and saves the chats before it installs, then relaunches", async () => {
    const updater = await updaterReady();
    await updater.restartToUpdate();
    expect(mocks.remember).toHaveBeenCalledWith("0.1.23");
    expect(mocks.relaunch).toHaveBeenCalledOnce();
    // Windows ends the app in install(), so nothing may be left for after it.
    const at = (mock: { mock: { invocationCallOrder: number[] } }) => mock.mock.invocationCallOrder[0]!;
    expect(at(mocks.save)).toBeLessThan(at(mocks.install));
    expect(at(mocks.remember)).toBeLessThan(at(mocks.install));
    expect(at(mocks.install)).toBeLessThan(at(mocks.relaunch));
  });

  it("leaves no record and does not relaunch after installation fails", async () => {
    const updater = await updaterReady();
    mocks.install.mockRejectedValueOnce("Read-only file system (os error 30)");
    await updater.restartToUpdate();
    expect(updater.updaterState()).toMatchObject({ phase: "error", error: expect.stringMatching(/[Mm]ove it/) });
    expect(mocks.forget).toHaveBeenCalledOnce();
    expect(mocks.goOn).toHaveBeenCalledOnce();
    expect(mocks.relaunch).not.toHaveBeenCalled();
    await updater.downloadUpdate();
    await updater.restartToUpdate();
    expect(mocks.relaunch).toHaveBeenCalledOnce();
  });

  it("does nothing when no update is pending", async () => {
    const updater = await import("./updater");
    await updater.downloadUpdate();
    await updater.restartToUpdate();
    await updater.restartNow();
    expect(updater.updaterState().phase).toBe("idle");
    expect(mocks.remember).not.toHaveBeenCalled();
    expect(mocks.relaunch).not.toHaveBeenCalled();
  });

  it("does not install when the chats could not be saved", async () => {
    const updater = await updaterReady();
    mocks.save.mockResolvedValueOnce(false);
    await updater.restartToUpdate();
    expect(mocks.install).not.toHaveBeenCalled();
    expect(mocks.goOn).toHaveBeenCalledOnce();
    expect(updater.updaterState()).toMatchObject({ phase: "ready", error: expect.stringContaining("saved") });
    await updater.restartToUpdate();
    expect(mocks.relaunch).toHaveBeenCalledOnce();
  });

  it("does not install twice when only the relaunch failed", async () => {
    const updater = await updaterReady();
    mocks.relaunch.mockRejectedValueOnce(new Error("no"));
    await updater.restartToUpdate();
    expect(updater.updaterState()).toMatchObject({ phase: "ready", error: expect.stringContaining("open it again") });
    expect(mocks.forget).not.toHaveBeenCalled();
    await updater.restartToUpdate();
    expect(mocks.install).toHaveBeenCalledOnce();
    expect(mocks.relaunch).toHaveBeenCalledTimes(2);
  });

  it("asks about work that began while it installed, and does not install again", async () => {
    const updater = await updaterReady();
    mocks.install.mockImplementation(async () => { mocks.findWork.mockResolvedValue(["The chat “Login”"]); });
    await updater.restartToUpdate();
    expect(updater.updaterState()).toMatchObject({ phase: "asking", work: ["The chat “Login”"] });
    expect(mocks.goOn).toHaveBeenCalledOnce();
    await updater.restartNow();
    expect(mocks.install).toHaveBeenCalledOnce();
    expect(mocks.save).toHaveBeenCalledTimes(2);
    expect(mocks.relaunch).toHaveBeenCalledOnce();
  });

  it("asks again after the install only when there is more than was agreed to", async () => {
    const updater = await updaterReady();
    mocks.findWork.mockResolvedValue(["a"]);
    await updater.restartToUpdate();
    mocks.install.mockImplementation(async () => { mocks.findWork.mockResolvedValue(["a", "b"]); });
    await updater.restartNow();
    expect(updater.updaterState()).toMatchObject({ phase: "asking", work: ["a", "b"] });
    expect(mocks.relaunch).not.toHaveBeenCalled();
  });

  it("stays when the save after the install fails, and tries again without installing", async () => {
    const updater = await updaterReady();
    mocks.save.mockResolvedValueOnce(true).mockResolvedValueOnce(false);
    await updater.restartToUpdate();
    expect(updater.updaterState()).toMatchObject({ phase: "ready", error: expect.stringContaining("saved") });
    expect(mocks.goOn).toHaveBeenCalledOnce();
    expect(mocks.relaunch).not.toHaveBeenCalled();
    await updater.restartToUpdate();
    expect(mocks.install).toHaveBeenCalledOnce();
    expect(mocks.relaunch).toHaveBeenCalledOnce();
  });

  it("names a window that did not say it saved, and goes on without it only after asking", async () => {
    const updater = await updaterReady();
    mocks.save.mockImplementation(async (tell: (windows: string[]) => void) => { tell(["The window with “kit”"]); return false; });
    await updater.restartToUpdate();
    expect(updater.updaterState()).toMatchObject({ phase: "ready", error: expect.stringContaining("The window with “kit”") });
    expect(mocks.install).not.toHaveBeenCalled();
    await updater.restartToUpdate();
    expect(updater.updaterState()).toMatchObject({ phase: "asking", work: [expect.stringContaining("The window with “kit”")] });
    expect(mocks.install).not.toHaveBeenCalled();
    await updater.restartNow();
    expect(mocks.install).toHaveBeenCalledOnce();
    expect(mocks.relaunch).toHaveBeenCalledOnce();
  });

  it("does not go on after asking when a window says that it could not save", async () => {
    const updater = await updaterReady();
    mocks.save.mockImplementationOnce(async (tell: (windows: string[]) => void) => { tell(["The main window"]); return false; });
    await updater.restartToUpdate();
    await updater.restartToUpdate();
    mocks.save.mockResolvedValue(false);
    await updater.restartNow();
    expect(updater.updaterState()).toMatchObject({ phase: "ready", error: expect.stringContaining("disk") });
    expect(mocks.install).not.toHaveBeenCalled();
  });

  it("looks once more, and offers a newer version instead of the downloaded one", async () => {
    const updater = await updaterReady();
    const newer = { ...release("0.1.24"), download: vi.fn(), install: vi.fn() };
    mocks.check.mockResolvedValue(newer);
    await updater.restartToUpdate();
    expect(updater.updaterState()).toMatchObject({ phase: "available", availableVersion: "0.1.24", later: false });
    expect(mocks.install).not.toHaveBeenCalled();
    expect(mocks.close).toHaveBeenCalledOnce();
    await updater.downloadUpdate();
    await updater.restartToUpdate();
    expect(newer.install).toHaveBeenCalledOnce();
  });

  it.each([null, release("0.1.22")])("says that a version was taken back, and drops it", async (answer) => {
    const updater = await updaterReady();
    mocks.close.mockClear();
    mocks.check.mockResolvedValue(answer);
    await updater.restartToUpdate();
    expect(updater.updaterState().error).toMatch(/0\.1\.23 was taken back/);
    expect(mocks.close).toHaveBeenCalledTimes(answer ? 2 : 1);
    await updater.restartToUpdate();
    await updater.downloadUpdate();
    expect(mocks.install).not.toHaveBeenCalled();
    // It may come back, and is offered then.
    updater.later();
    mocks.check.mockResolvedValue(release("0.1.23"));
    await updater.lookForUpdate();
    expect(updater.updaterState()).toMatchObject({ phase: "available", later: false });
    expect(updater.updaterState().error).toBeUndefined();
  });

  it("goes on when the look fails, or gives no answer in ten seconds", async () => {
    const updater = await updaterReady();
    vi.useFakeTimers();
    mocks.check.mockReturnValue(new Promise(() => undefined));
    mocks.relaunch.mockRejectedValueOnce(new Error("no"));
    mocks.install.mockRejectedValueOnce("busy");
    void updater.restartToUpdate();
    expect(updater.updaterState().phase).toBe("restarting");
    await vi.advanceTimersByTimeAsync(9_000);
    expect(mocks.install).not.toHaveBeenCalled();
    await vi.advanceTimersByTimeAsync(1_000);
    expect(mocks.install).toHaveBeenCalledOnce();
    await updater.downloadUpdate();
    mocks.check.mockRejectedValue("error sending request");
    await updater.restartToUpdate();
    expect(mocks.install).toHaveBeenCalledTimes(2);
  });

  it("looks again when it waited for the work", async () => {
    const updater = await updaterReady();
    vi.useFakeTimers();
    mocks.findWork.mockResolvedValue(["a"]);
    await updater.restartToUpdate();
    void updater.restartWhenDone();
    mocks.check.mockResolvedValue(null);
    mocks.findWork.mockResolvedValue([]);
    await vi.advanceTimersByTimeAsync(60_000);
    expect(mocks.install).not.toHaveBeenCalled();
    expect(updater.updaterState().error).toMatch(/taken back/);
  });

  it("says what to do when the relaunch never answers", async () => {
    const updater = await updaterReady();
    vi.useFakeTimers();
    mocks.relaunch.mockReturnValue(new Promise(() => undefined));
    void updater.restartToUpdate();
    await vi.advanceTimersByTimeAsync(19_000);
    expect(updater.updaterState().phase).toBe("restarting");
    await vi.advanceTimersByTimeAsync(1_000);
    expect(updater.updaterState()).toMatchObject({ phase: "ready", error: expect.stringMatching(/close Fibril and open it again/) });
    expect(mocks.goOn).toHaveBeenCalledOnce();
  });

  it("says what a restart would cut off instead of restarting", async () => {
    const updater = await updaterReady();
    mocks.findWork.mockResolvedValue(["The chat “Login”"]);
    await updater.restartToUpdate();
    expect(updater.updaterState()).toMatchObject({ phase: "asking", work: ["The chat “Login”"] });
    expect(mocks.save).not.toHaveBeenCalled();
    expect(mocks.install).not.toHaveBeenCalled();
    updater.keepRunning();
    expect(updater.updaterState()).toMatchObject({ phase: "ready", work: undefined });
    await updater.restartToUpdate();
    await updater.restartNow();
    expect(mocks.relaunch).toHaveBeenCalledOnce();
  });

  it("waits until the work is done and stays done, then restarts by itself", async () => {
    const updater = await updaterReady();
    vi.useFakeTimers();
    mocks.findWork.mockResolvedValue(["a", "b"]);
    await updater.restartToUpdate();
    void updater.restartWhenDone();
    await vi.advanceTimersByTimeAsync(60_000);
    expect(updater.updaterState()).toMatchObject({ phase: "waiting", work: ["a", "b"] });
    // Between two turns of one chat nothing runs for a moment.
    mocks.findWork.mockResolvedValueOnce([]);
    await vi.advanceTimersByTimeAsync(20_000);
    expect(mocks.install).not.toHaveBeenCalled();
    mocks.findWork.mockResolvedValue([]);
    await vi.advanceTimersByTimeAsync(20_000);
    expect(mocks.relaunch).toHaveBeenCalledOnce();
  });

  it("can be taken back while it waits, also in the middle of a look", async () => {
    const updater = await updaterReady();
    vi.useFakeTimers();
    mocks.findWork.mockResolvedValue(["a"]);
    await updater.restartToUpdate();
    void updater.restartWhenDone();
    await vi.advanceTimersByTimeAsync(10_000);
    let answer!: (work: string[]) => void;
    mocks.findWork.mockReturnValue(new Promise((done) => { answer = done; }));
    await vi.advanceTimersByTimeAsync(10_000);
    updater.keepRunning();
    answer([]);
    mocks.findWork.mockResolvedValue([]);
    await vi.advanceTimersByTimeAsync(60_000);
    expect(updater.updaterState().phase).toBe("ready");
    expect(mocks.install).not.toHaveBeenCalled();
  });

  it("can restart at once while it waits, and only once", async () => {
    const updater = await updaterReady();
    vi.useFakeTimers();
    mocks.findWork.mockResolvedValue(["a"]);
    await updater.restartToUpdate();
    void updater.restartWhenDone();
    await vi.advanceTimersByTimeAsync(10);
    await Promise.all([updater.restartNow(), updater.restartNow()]);
    await vi.advanceTimersByTimeAsync(60_000);
    expect(mocks.install).toHaveBeenCalledOnce();
    expect(mocks.relaunch).toHaveBeenCalledOnce();
  });
});
