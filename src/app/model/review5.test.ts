import { beforeEach, expect, it, vi } from "vitest";

const mocks = vi.hoisted(() => ({
  check: vi.fn(),
  download: vi.fn(),
  install: vi.fn(),
  relaunch: vi.fn(),
  allowed: vi.fn(),
  findWork: vi.fn(),
  save: vi.fn(),
  goOn: vi.fn(),
}));

vi.mock("../../../src-tauri/tauri.conf.json", () => ({ plugins: { updater: { pubkey: "key" } } }));
vi.mock("@tauri-apps/api/app", () => ({
  getVersion: async () => "0.1.22",
  getBundleType: async () => "appimage",
  BundleType: { Deb: "deb", Rpm: "rpm" },
}));
vi.mock("@tauri-apps/plugin-dialog", () => ({ ask: vi.fn(), message: vi.fn() }));
vi.mock("@tauri-apps/plugin-process", () => ({ relaunch: mocks.relaunch }));
vi.mock("@tauri-apps/plugin-updater", () => ({ check: mocks.check }));
vi.mock("../../features/settings/model/sounds", () => ({ announceUpdateAvailable: vi.fn() }));
vi.mock("../../features/settings/model/outboundCalls", () => ({ outboundCallAllowed: mocks.allowed }));
vi.mock("../../features/app-update/openWork", () => ({ findWork: mocks.findWork, saveWindows: mocks.save, letWindowsGoOn: mocks.goOn }));
vi.mock("./updateNotice", () => ({ rememberInstalledUpdate: vi.fn(), consumeInstalledUpdate: vi.fn() }));

beforeEach(() => {
  vi.resetAllMocks();
  vi.resetModules();
  mocks.allowed.mockReturnValue(true);
  mocks.findWork.mockResolvedValue([]);
  mocks.save.mockResolvedValue(true);
  mocks.goOn.mockResolvedValue(undefined);
  mocks.check.mockResolvedValue({ version: "0.1.23", download: mocks.download, install: mocks.install, close: async () => undefined });
});

async function ready() {
  const updater = await import("./updater");
  await updater.lookForUpdate();
  await updater.downloadUpdate();
  return updater;
}

it("does not cut off a turn that began while it installed", async () => {
  const updater = await ready();
  mocks.install.mockImplementation(async () => { mocks.findWork.mockResolvedValue(["The chat “Login”"]); });
  await updater.restartToUpdate();
  expect(mocks.install).toHaveBeenCalledOnce();
  expect(mocks.relaunch).not.toHaveBeenCalled();
});

it("does not restart when the save after the install fails", async () => {
  const updater = await ready();
  mocks.save.mockResolvedValueOnce(true).mockResolvedValueOnce(false);
  await updater.restartToUpdate();
  expect(mocks.save).toHaveBeenCalledTimes(2);
  expect(mocks.relaunch).not.toHaveBeenCalled();
});

it("downloads nothing once the switch is off", async () => {
  const updater = await import("./updater");
  await updater.lookForUpdate();
  mocks.allowed.mockReturnValue(false);
  await updater.downloadUpdate();
  expect(mocks.download).not.toHaveBeenCalled();
});

it("does not install a download that was taken back", async () => {
  const updater = await ready();
  mocks.check.mockResolvedValue(null);
  await updater.lookForUpdate();
  await updater.restartToUpdate();
  expect(mocks.install).not.toHaveBeenCalled();
});
