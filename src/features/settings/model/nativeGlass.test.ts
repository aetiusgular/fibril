// @vitest-environment happy-dom
import { beforeEach, describe, expect, it, vi } from "vitest";
import { syncNativeGlass } from "./appearance";

const platform = vi.hoisted(() => ({ isLinux: false, isMac: false }));
vi.mock("../../../platform/tauri/platform", async (importOriginal) => ({
  ...(await importOriginal<
    typeof import("../../../platform/tauri/platform")
  >()),
  get IS_LINUX() {
    return platform.isLinux;
  },
  get IS_MAC() {
    return platform.isMac;
  },
}));

const invoke = vi.hoisted(() => vi.fn());
vi.mock("@tauri-apps/api/core", async (importOriginal) => ({
  ...(await importOriginal<typeof import("@tauri-apps/api/core")>()),
  invoke,
}));

const BODY_GLASS_KEY = "fibril.bodyGlass";

function hasGlass() {
  return document.documentElement.classList.contains("has-native-glass");
}

beforeEach(() => {
  invoke.mockReset();
  invoke.mockResolvedValue(undefined);
  platform.isLinux = false;
  platform.isMac = false;
  localStorage.clear();
  document.documentElement.className = "";
  document.documentElement.style.cssText = "";
  // The real token, so the tests below exercise the deferred window call rather
  // than an unparseable duration that would collapse it to zero.
  document.documentElement.style.setProperty(
    "--motion-feedback-duration",
    "120ms",
  );
  // These cover windows without the shell, such as a floating one. The main
  // window's own share is under "the opacity slider".
  slide(0.6);
});

/** Where the opacity slider stands: a window is glass anywhere below 1. */
function slide(value: number) {
  document.documentElement.style.setProperty("--sidebar-opacity", String(value));
}

describe("macOS native tint", () => {
  beforeEach(() => {
    vi.resetModules();
    platform.isMac = true;
    document.documentElement.classList.add("is-mac");
    invoke.mockResolvedValue(true);
  });

  const hasNativeTint = () =>
    document.documentElement.classList.contains("has-native-glass-tint");

  it.each([false, true])(
    "preserves an opaque window across theme changes (inset shell mounted: %s)",
    async (mounted) => {
      const {
        activateWindowAppearance,
        applyWorkspaceTheme,
        applyThemePreference,
        loadInsetGlass,
      } = await import("./appearance");
      localStorage.setItem("fibril.insetGlass", "0");
      localStorage.setItem("fibril.sidebarOpacity", "1");
      slide(1);
      document.documentElement.classList.toggle("layout-inset", mounted);
      activateWindowAppearance();

      for (const theme of ["moss", "ember", "default"] as const) {
        invoke.mockClear();
        applyWorkspaceTheme(theme);
        await vi.waitFor(() =>
          expect(invoke).toHaveBeenLastCalledWith(
            "set_window_glass_enabled",
            expect.objectContaining({ enabled: false }),
          ),
        );
        expect(hasGlass()).toBe(false);
        expect(hasNativeTint()).toBe(false);
        expect(loadInsetGlass()).toBe(false);
      }
      invoke.mockClear();
      applyThemePreference("light");
      applyThemePreference("dark");
      await vi.waitFor(() =>
        expect(invoke).toHaveBeenLastCalledWith(
          "set_window_glass_enabled",
          expect.objectContaining({ enabled: false }),
        ),
      );
      expect(hasGlass()).toBe(false);
    },
  );

  it("hands the current tint and opacity to AppKit before clearing the CSS tint", async () => {
    const { applySidebarOpacity, applyThemeTint, syncNativeGlass } =
      await import("./appearance");
    applyThemeTint(0, 100);
    applySidebarOpacity(0.6);
    let settle = (_value: boolean) => {};
    invoke.mockReturnValue(
      new Promise<boolean>((resolve) => {
        settle = resolve;
      }),
    );

    syncNativeGlass("dark");
    expect(invoke).toHaveBeenCalledWith("set_window_glass_enabled", {
      enabled: true,
      background: { r: 46, g: 0, b: 0 },
      opacity: 0.76,
    });
    expect(hasNativeTint()).toBe(false);
    settle(true);
    await vi.waitFor(() => expect(hasNativeTint()).toBe(true));
    expect(hasGlass()).toBe(true);
  });

  it.each([undefined, false])(
    "keeps CSS tint when the host does not acknowledge native tint (%s)",
    async (result) => {
      const { syncNativeGlass } = await import("./appearance");
      invoke.mockResolvedValue(result);
      syncNativeGlass("dark");
      await vi.waitFor(() => expect(hasGlass()).toBe(true));
      expect(hasNativeTint()).toBe(false);
    },
  );

  it.each([
    { base: "0.2", opacity: 0.68 },
    { base: "0", opacity: 0.6 },
  ])(
    "composes the shell's $base tint into the native opacity",
    async ({ base, opacity }) => {
      const { applySidebarOpacity, syncNativeGlass } =
        await import("./appearance");
      document.documentElement.style.setProperty(
        "--window-background-opacity",
        base,
      );
      applySidebarOpacity(0.6);
      syncNativeGlass("dark");
      expect(invoke).toHaveBeenCalledWith("set_window_glass_enabled", {
        enabled: true,
        background: { r: 23, g: 23, b: 23 },
        opacity: expect.closeTo(opacity, 6),
      });
      await vi.waitFor(() => expect(hasNativeTint()).toBe(true));
    },
  );

  it("keeps CSS tint when the native call fails", async () => {
    const { syncNativeGlass } = await import("./appearance");
    invoke.mockRejectedValue(new Error("no native host"));
    syncNativeGlass("dark");
    await vi.waitFor(() => expect(hasGlass()).toBe(true));
    expect(hasNativeTint()).toBe(false);
  });

  it("updates the native tint when appearance settings change after launch", async () => {
    const {
      activateWindowAppearance,
      applySidebarOpacity,
      applyThemeTint,
      applyThemeDarkLightness,
    } = await import("./appearance");
    document.documentElement.style.setProperty(
      "--background-lightness",
      "var(--theme-dark-lightness)",
    );
    applyThemeTint(0, 100);
    applyThemeDarkLightness(10);
    applySidebarOpacity(0.6);
    expect(invoke).not.toHaveBeenCalled();

    activateWindowAppearance();
    await vi.waitFor(() => expect(hasNativeTint()).toBe(true));
    invoke.mockClear();
    applySidebarOpacity(0.4);
    expect(invoke).toHaveBeenLastCalledWith("set_window_glass_enabled", {
      enabled: true,
      background: { r: 51, g: 0, b: 0 },
      opacity: 0.64,
    });
    applyThemeTint(120, 100);
    expect(invoke).toHaveBeenLastCalledWith("set_window_glass_enabled", {
      enabled: true,
      background: { r: 0, g: 51, b: 0 },
      opacity: 0.64,
    });
    applyThemeDarkLightness(20);
    expect(invoke).toHaveBeenLastCalledWith("set_window_glass_enabled", {
      enabled: true,
      background: { r: 0, g: 102, b: 0 },
      opacity: 0.64,
    });
    await vi.waitFor(() => expect(hasNativeTint()).toBe(true));
  });

  it("retains an existing native tint if a later update fails", async () => {
    const { syncNativeGlass } = await import("./appearance");
    syncNativeGlass("dark");
    await vi.waitFor(() => expect(hasNativeTint()).toBe(true));
    invoke.mockRejectedValue(new Error("update failed"));
    syncNativeGlass("dark");
    await Promise.resolve();
    await Promise.resolve();
    expect(hasNativeTint()).toBe(true);
  });

  it("restores opaque CSS before disabling native glass", async () => {
    const { syncNativeGlass } = await import("./appearance");
    syncNativeGlass("dark");
    await vi.waitFor(() => expect(hasNativeTint()).toBe(true));
    invoke.mockClear();
    syncNativeGlass("light");
    expect(hasNativeTint()).toBe(false);
    expect(hasGlass()).toBe(false);
    expect(invoke).not.toHaveBeenCalled();
    await vi.waitFor(() =>
      expect(invoke).toHaveBeenCalledWith(
        "set_window_glass_enabled",
        expect.objectContaining({ enabled: false }),
      ),
    );
  });

  it("ignores a native-tint acknowledgement overtaken by light mode", async () => {
    const { syncNativeGlass } = await import("./appearance");
    let settle = (_value: boolean) => {};
    invoke.mockReturnValue(
      new Promise<boolean>((resolve) => {
        settle = resolve;
      }),
    );
    syncNativeGlass("dark");
    syncNativeGlass("light");
    settle(true);
    await new Promise((resolve) => setTimeout(resolve, 250));
    expect(hasNativeTint()).toBe(false);
    expect(hasGlass()).toBe(false);
  });
});

describe("native glass", () => {
  it("turns glass on and marks the page translucent in dark mode", async () => {
    syncNativeGlass("dark");
    await vi.waitFor(() => expect(hasGlass()).toBe(true));
    expect(invoke).toHaveBeenCalledWith(
      "set_window_glass_enabled",
      expect.objectContaining({ enabled: true }),
    );
  });

  it("turns glass off and paints the page opaque in light mode", async () => {
    syncNativeGlass("light");
    expect(hasGlass()).toBe(false);
    await vi.waitFor(() =>
      expect(invoke).toHaveBeenCalledWith("set_window_glass_enabled", {
        enabled: false,
        background: expect.any(Object),
      }),
    );
  });

  it("fills an opaque window with the themed colour, not a fixed light one", async () => {
    document.documentElement.style.setProperty("--background-lightness", "20%");
    syncNativeGlass("light");
    await vi.waitFor(() =>
      expect(invoke).toHaveBeenCalledWith("set_window_glass_enabled", {
        enabled: false,
        background: { r: 51, g: 51, b: 51 },
      }),
    );
  });

  it("keeps the dark theme opaque on Linux with the slider at the top", async () => {
    platform.isLinux = true;
    slide(1);
    syncNativeGlass("dark");
    expect(hasGlass()).toBe(false);
    await vi.waitFor(() =>
      expect(invoke).toHaveBeenCalledWith("set_window_glass_enabled", {
        enabled: false,
        background: { r: 23, g: 23, b: 23 },
      }),
    );
  });

  it("enables glass on Linux below the top of the slider", async () => {
    platform.isLinux = true;
    slide(0.6);
    syncNativeGlass("dark");
    await vi.waitFor(() => expect(hasGlass()).toBe(true));
    expect(invoke).toHaveBeenCalledWith(
      "set_window_glass_enabled",
      expect.objectContaining({ enabled: true }),
    );
  });

  it("waits for the window to settle before the page changes", async () => {
    let settle = () => {};
    invoke.mockReturnValue(
      new Promise<void>((resolve) => {
        settle = resolve;
      }),
    );
    syncNativeGlass("dark");
    await Promise.resolve();
    expect(hasGlass()).toBe(false);
    settle();
    await vi.waitFor(() => expect(hasGlass()).toBe(true));
  });

  it("fades the page opaque before the window stops being transparent", async () => {
    platform.isLinux = true;
    slide(0.6);
    syncNativeGlass("dark");
    await vi.waitFor(() => expect(hasGlass()).toBe(true));

    invoke.mockClear();
    slide(1);
    syncNativeGlass("dark");
    expect(hasGlass()).toBe(false);
    expect(invoke).not.toHaveBeenCalled();
    await vi.waitFor(() =>
      expect(invoke).toHaveBeenCalledWith("set_window_glass_enabled", {
        enabled: false,
        background: { r: 23, g: 23, b: 23 },
      }),
    );
  });

  it("drops a fade still owed to glass that is back on", async () => {
    platform.isLinux = true;
    slide(0.6);
    syncNativeGlass("dark");
    await vi.waitFor(() => expect(hasGlass()).toBe(true));

    invoke.mockClear();
    slide(1);
    syncNativeGlass("dark");
    slide(0.6);
    syncNativeGlass("dark");
    await vi.waitFor(() => expect(hasGlass()).toBe(true));
    await new Promise((resolve) => setTimeout(resolve, 250));
    expect(invoke).toHaveBeenCalledTimes(1);
    expect(invoke).toHaveBeenCalledWith(
      "set_window_glass_enabled",
      expect.objectContaining({ enabled: true }),
    );
  });

  it("ignores an enable that a newer disable has overtaken", async () => {
    let settle = () => {};
    invoke.mockReturnValue(
      new Promise<void>((resolve) => {
        settle = resolve;
      }),
    );

    platform.isLinux = true;
    slide(0.6);
    syncNativeGlass("dark");
    slide(1);
    syncNativeGlass("dark");
    expect(hasGlass()).toBe(false);

    settle();
    await new Promise((resolve) => setTimeout(resolve, 250));
    expect(hasGlass()).toBe(false);
    expect(invoke).toHaveBeenLastCalledWith(
      "set_window_glass_enabled",
      expect.objectContaining({ enabled: false }),
    );
  });

  it("still flips the page when the window call fails", async () => {
    invoke.mockRejectedValue(new Error("no window"));
    syncNativeGlass("light");
    await vi.waitFor(() => expect(hasGlass()).toBe(false));
    invoke.mockRejectedValue(new Error("no window"));
    syncNativeGlass("dark");
    await vi.waitFor(() => expect(hasGlass()).toBe(true));
  });
});

describe("the opacity slider", () => {
  const sent = () => invoke.mock.calls.filter(([name]) => name === "set_window_glass_enabled").map(([, args]) => args);
  const blurs = () => invoke.mock.calls.filter(([name]) => name === "set_window_background_blur").map(([, args]) => args.radius);
  beforeEach(() => {
    vi.resetModules();
    document.documentElement.classList.add("layout-chat", "layout-inset");
    invoke.mockResolvedValue(true);
  });

  it.each(["mac", "linux", "windows"])("keeps the window solid at the top and see-through below it (%s)", async (system) => {
    platform.isMac = system === "mac";
    platform.isLinux = system === "linux";
    const { applySidebarOpacity, syncNativeGlass } = await import("./appearance");
    applySidebarOpacity(1);
    syncNativeGlass("dark");
    await vi.waitFor(() => expect(sent().at(-1)).toMatchObject({ enabled: false }));
    expect(hasGlass()).toBe(false);
    applySidebarOpacity(0.5);
    syncNativeGlass("dark");
    await vi.waitFor(() => expect(hasGlass()).toBe(true));
    expect(sent().at(-1)).toMatchObject({ enabled: true });
    // Light colors as well.
    syncNativeGlass("light");
    await vi.waitFor(() => expect(sent().at(-1)).toMatchObject({ enabled: true }));
    expect(hasGlass()).toBe(true);
  });

  it("hands a Mac the whole window's tint", async () => {
    platform.isMac = true;
    const { applySidebarOpacity, syncNativeGlass } = await import("./appearance");
    document.documentElement.style.setProperty("--window-background-opacity", "0.4");
    applySidebarOpacity(0.5);
    syncNativeGlass("dark");
    // What the slider says is what the window hides.
    expect(sent().at(-1).opacity).toBeCloseTo(0.5, 6);
    applySidebarOpacity(0);
    syncNativeGlass("dark");
    expect(sent().at(-1).opacity).toBeCloseTo(0.15, 6);
    await vi.waitFor(() => expect(document.documentElement.classList.contains("has-native-glass-tint")).toBe(true));
  });

  it("turns the blur off without making the window solid", async () => {
    platform.isMac = true;
    const { applySidebarBlur, applySidebarOpacity, loadSidebarBlur, saveInsetGlass, syncNativeGlass } = await import("./appearance");
    applySidebarOpacity(0.5);
    saveInsetGlass(false);
    applySidebarBlur(loadSidebarBlur());
    expect(blurs().at(-1)).toBe(1);
    syncNativeGlass("dark");
    await vi.waitFor(() => expect(hasGlass()).toBe(true));
    saveInsetGlass(true);
    applySidebarBlur(loadSidebarBlur());
    expect(blurs().at(-1)).toBe(60);
  });

  it("follows a change made in another window", async () => {
    const { activateWindowAppearance, initAppearance } = await import("./appearance");
    initAppearance();
    activateWindowAppearance();
    await vi.waitFor(() => expect(sent().at(-1)).toMatchObject({ enabled: false }));
    localStorage.setItem("fibril.sidebarOpacity", "0.4");
    window.dispatchEvent(new StorageEvent("storage", { key: "fibril.sidebarOpacity" }));
    expect(document.documentElement.style.getPropertyValue("--sidebar-opacity")).toBe("0.4");
    await vi.waitFor(() => expect(hasGlass()).toBe(true));
    localStorage.setItem("fibril.background", "#102030");
    window.dispatchEvent(new StorageEvent("storage", { key: "fibril.background" }));
    expect(document.documentElement.style.getPropertyValue("--color-cs-canvas").toLowerCase()).toBe("#102030");
  });
});
