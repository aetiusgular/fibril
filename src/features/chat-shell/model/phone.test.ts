import { beforeEach, expect, it, vi } from "vitest";

const invoke = vi.hoisted(() => vi.fn(async () => undefined));
vi.mock("@tauri-apps/api/core", () => ({ invoke }));
import { announceApp } from "./phone";
import { saveShellSettings, SHELL_DEFAULTS } from "./shellSettings";

const store = new Map<string, string>();
beforeEach(() => {
  store.clear();
  invoke.mockClear();
  vi.stubGlobal("localStorage", { getItem: (key: string) => store.get(key) ?? null, setItem: (key: string, value: string) => void store.set(key, value) });
  saveShellSettings({ ...SHELL_DEFAULTS, phone: { on: true, topic: "a-hard-topic" } });
});

it("sends the phone the name of what failed and nothing from inside it", async () => {
  store.set("fibril.notificationsEnabled", "1");
  announceApp("scheduled", "Morning check failed", "cannot read /home/sam/secret.txt", "s1");
  await vi.waitFor(() => expect(invoke).toHaveBeenCalledWith("ntfy_send", { topic: "a-hard-topic", line: "Morning check failed" }));
  expect(JSON.stringify(invoke.mock.calls.filter(([name]: unknown[]) => name === "ntfy_send"))).not.toContain("secret");
});
