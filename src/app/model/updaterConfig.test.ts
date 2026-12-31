import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

const { config, getVersion, getBundleType, check, message, ask, relaunch } = vi.hoisted(() => ({
  config: { plugins: { updater: { pubkey: "key" } } },
  getVersion: vi.fn(),
  getBundleType: vi.fn(),
  check: vi.fn(),
  message: vi.fn(),
  ask: vi.fn(),
  relaunch: vi.fn(),
}));

// The owner's key is not in the repository yet.
vi.mock("../../../src-tauri/tauri.conf.json", () => config);
vi.mock("@tauri-apps/api/app", () => ({
  getVersion,
  getBundleType,
  BundleType: { Nsis: "nsis", Msi: "msi", Deb: "deb", Rpm: "rpm", AppImage: "appimage", App: "app" },
}));
vi.mock("@tauri-apps/plugin-updater", () => ({ check }));
vi.mock("@tauri-apps/plugin-dialog", () => ({ ask, message }));
vi.mock("@tauri-apps/plugin-process", () => ({ relaunch }));
vi.mock("../../features/settings/model/sounds", () => ({ announceUpdateAvailable: vi.fn() }));

import { packageManagerHint, runUpdateFlow } from "./updater";

describe("updater", () => {
  beforeEach(() => {
    getBundleType.mockResolvedValue("appimage");
  });

  afterEach(() => {
    vi.resetAllMocks();
    config.plugins.updater.pubkey = "key";
  });

  it.each(["", "  "])("sends no request without a key (%j)", async (pubkey) => {
    config.plugins.updater.pubkey = pubkey;
    getVersion.mockResolvedValue("0.1.23");
    check.mockResolvedValue(null);

    await expect(runUpdateFlow(false)).resolves.toEqual({ phase: "idle", currentVersion: "0.1.23" });
    expect(message).not.toHaveBeenCalled();
    await expect(runUpdateFlow(true)).resolves.toEqual({ phase: "idle", currentVersion: "0.1.23" });
    expect(message).toHaveBeenCalledWith(expect.stringContaining("doesn't look for updates"), { title: "Fibril" });
    expect(check).not.toHaveBeenCalled();
  });

  it("asks this repository's latest release", async () => {
    const real = await vi.importActual<typeof import("../../../src-tauri/tauri.conf.json")>("../../../src-tauri/tauri.conf.json");
    expect(real.plugins.updater.endpoints).toEqual(["https://github.com/aetiusgular/fibril/releases/latest/download/latest.json"]);
  });

  it("keeps automatic checks quiet when updater endpoints are missing", async () => {
    getVersion.mockResolvedValue("0.1.23");
    check.mockRejectedValue(new Error("Updater does not have any endpoints set"));

    await expect(runUpdateFlow(false)).resolves.toEqual({
      phase: "idle",
      currentVersion: "0.1.23",
    });
    expect(message).not.toHaveBeenCalled();
  });

  it("says how to get a newer build when there is no feed, and never sends anyone to Fibril's", async () => {
    getVersion.mockResolvedValue("0.1.23");
    check.mockRejectedValue(new Error("Updater does not have any endpoints set"));

    await expect(runUpdateFlow(true)).resolves.toEqual({
      phase: "idle",
      currentVersion: "0.1.23",
    });
    expect(message).toHaveBeenCalledWith(
      expect.stringContaining("install it over this one"),
      { title: "Fibril" },
    );
    expect(message).not.toHaveBeenCalledWith(expect.stringContaining("octo-org"), expect.anything());
  });

  it("still reports real updater failures", async () => {
    getVersion.mockResolvedValue("0.1.23");
    check.mockRejectedValue(new Error("network failed"));

    await expect(runUpdateFlow(true)).resolves.toMatchObject({
      phase: "error",
      error: "network failed",
    });
    expect(message).toHaveBeenCalledOnce();
  });

  it.each(["deb", "rpm"] as const)("names one %s installer", (kind) => {
    const hint = packageManagerHint(kind);
    expect(hint).not.toContain("octo-org");
    expect(hint).not.toMatch(/[*<>]/);
    expect(hint).toContain("Replace the file name");
    expect(hint).toContain(kind === "deb" ? "sudo apt install ./Fibril_X.Y.Z_amd64.deb" : "sudo dnf install ./Fibril-X.Y.Z-1.x86_64.rpm");
  });

  it.each([
    ["deb", "sudo apt install"],
    ["rpm", "sudo dnf install"],
  ])("sends %s installs to their package manager without checking the feed", async (kind, hint) => {
    getVersion.mockResolvedValue("0.9.0");
    getBundleType.mockResolvedValue(kind);

    await expect(runUpdateFlow(true)).resolves.toEqual({
      phase: "idle",
      currentVersion: "0.9.0",
      packageManaged: kind,
    });
    expect(check).not.toHaveBeenCalled();
    expect(message).toHaveBeenCalledWith(expect.stringContaining(hint), {
      title: "Fibril",
    });
  });

  it("still checks the feed for AppImage installs", async () => {
    getVersion.mockResolvedValue("0.9.0");
    check.mockResolvedValue(null);

    await expect(runUpdateFlow(false)).resolves.toEqual({
      phase: "current",
      currentVersion: "0.9.0",
    });
    expect(check).toHaveBeenCalledOnce();
  });

  it("treats a feed without this platform as unavailable, not as a failure", async () => {
    getVersion.mockResolvedValue("0.9.0");
    check.mockRejectedValue(
      new Error(
        'None of the fallback platforms `["linux-x86_64-deb", "linux-x86_64"]` were found in the response `platforms` object',
      ),
    );

    await expect(runUpdateFlow(true)).resolves.toEqual({
      phase: "idle",
      currentVersion: "0.9.0",
    });
    expect(message).toHaveBeenCalledWith(
      expect.stringContaining("aren't available for this install yet"),
      { title: "Fibril" },
    );
  });
});
