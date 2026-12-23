// @vitest-environment happy-dom
import { beforeEach, describe, expect, it } from "vitest";
import { capabilityRefusal, isQuiet, loadShellSettings, mayAlert, parseShellSettings, saveShellSettings, setCapability, SHELL_DEFAULTS } from "./shellSettings";
import { shortCount, startOfDay, usageBy, usageByDay, type UsageTurn } from "./usage";

const at = (hour: number, minute = 0) => new Date(2026, 11, 22, hour, minute);
beforeEach(() => localStorage.clear());

describe("saved settings", () => {
  it("starts from the defaults and survives junk, one field at a time", () => {
    expect(loadShellSettings()).toEqual(SHELL_DEFAULTS);
    expect(parseShellSettings("not json")).toEqual(SHELL_DEFAULTS);
    expect(parseShellSettings('{"access":"auto","wide":true,"quiet":{"from":-1,"to":5},"alerts":{"needs":"loud","usage":"off"},"phone":{"on":true,"topic":"a b"}}')).toEqual({
      ...SHELL_DEFAULTS, wide: true, alerts: { ...SHELL_DEFAULTS.alerts, usage: "off" }, phone: { on: false, topic: "a b" },
    });
  });

  it("refuses an agent's command while its capability is off, and only that one", () => {
    expect(capabilityRefusal("artifacts.write")).toBeNull();
    setCapability("artifacts", false);
    setCapability("pastChats", false);
    expect(capabilityRefusal("artifacts.write")).toContain("Artifacts");
    expect(capabilityRefusal("sessions.read")).toContain("past chats");
    expect(capabilityRefusal("sessions.start")).toBeNull();
    expect(capabilityRefusal("memory.add")).toBeNull();
    setCapability("artifacts", true);
    expect(capabilityRefusal("artifacts.write")).toBeNull();
  });
});

describe("when an alert may interrupt", () => {
  it("holds quiet hours that run past midnight", () => {
    const night = { from: 23 * 60, to: 8 * 60 };
    expect([at(23), at(2), at(7, 59)].every((time) => isQuiet(night, time))).toBe(true);
    expect([at(8), at(12), at(22, 59)].some((time) => isQuiet(night, time))).toBe(false);
    expect(isQuiet({ from: 60, to: 60 }, at(1))).toBe(false);
  });
  it("follows the level, then the hour", () => {
    expect(mayAlert("needs", at(12))).toBe(true);
    expect(mayAlert("finished", at(12))).toBe(false);
    saveShellSettings({ quiet: { from: 60, to: 480 } });
    expect(mayAlert("needs", at(3))).toBe(false);
  });
});

describe("tokens over the week", () => {
  const now = at(15).getTime();
  const turn = (over: Partial<UsageTurn>): UsageTurn => ({ cwd: "/a", harness: "pi", model: "m", at: now, tokens: 100, ...over });
  const local = (entry: UsageTurn) => entry.harness === "pi";
  it("puts each turn on its own day and side, and drops older ones", () => {
    const days = usageByDay([turn({}), turn({ harness: "claude", tokens: 40 }), turn({ at: startOfDay(now, 6) }), turn({ at: startOfDay(now, 7) })], now, 7, local);
    expect(days).toHaveLength(7);
    expect(days[6]).toMatchObject({ local: 100, hosted: 40 });
    expect(days[0]).toMatchObject({ local: 100 });
    expect(days.reduce((sum, day) => sum + day.local + day.hosted, 0)).toBe(240);
  });
  it("ranks projects by all their tokens", () => {
    expect(usageBy([turn({ cwd: "/a" }), turn({ cwd: "/b", tokens: 500 })], (entry) => entry.cwd, local).map((row) => row.key)).toEqual(["/b", "/a"]);
  });
  it("writes counts short", () => {
    expect([0, 950, 1900, 95_000, 640_000, 999_999, 6_200_000].map(shortCount)).toEqual(["0", "950", "1.9k", "95k", "640k", "1M", "6.2M"]);
  });
});
