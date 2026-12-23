import { afterEach, expect, it, vi } from "vitest";

afterEach(() => vi.unstubAllGlobals());

it.each([
  ["MacIntel", "mac"],
  ["Win32", "windows"],
  ["Linux x86_64", "linux"],
  // What a test page on a Mac says, which has "win" in it.
  ["X11; Darwin arm64", "none"],
])("knows the system behind %s", async (platform, system) => {
  vi.resetModules();
  vi.stubGlobal("navigator", { platform });
  const { IS_MAC, IS_WIN, IS_LINUX } = await import("./platform");
  expect({ IS_MAC, IS_WIN, IS_LINUX }).toEqual({ IS_MAC: system === "mac", IS_WIN: system === "windows", IS_LINUX: system === "linux" });
});
