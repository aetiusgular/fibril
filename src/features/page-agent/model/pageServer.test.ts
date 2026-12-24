// @vitest-environment happy-dom
import { readFileSync } from "node:fs";
import { beforeEach, describe, expect, it, vi } from "vitest";

const shell = vi.hoisted(() => ({ chat: true, off: [] as string[] }));
vi.mock("../../chat-shell/model/chatLayout", () => ({ loadChatLayout: () => shell.chat }));
vi.mock("../../chat-shell/model/shellSettings", async (original) => ({
  ...(await original<typeof import("../../chat-shell/model/shellSettings")>()),
  capabilityOn: (id: string) => !shell.off.includes(id),
}));
import { PAGE_TOOLS } from "./pageAgent";
import { pageLaunchServer, setPageServer } from "./pageServer";
import { isPageTool, usesPages, withPageServer } from "./pageTools";

const chat = (harness: string, id: string | undefined = "chat-1") => ({ harness, id }) as Parameters<typeof pageLaunchServer>[0];
beforeEach(() => {
  shell.chat = true;
  shell.off = [];
  setPageServer({ command: "/Applications/Fibril.app/fibril", links: "/data/page-links" });
});

describe("the browser as a server for a chat", () => {
  it("is started with the chat's own file", () => {
    expect(pageLaunchServer(chat("claude"), "/code/kit")).toEqual({ name: "fibril_browser", command: "/Applications/Fibril.app/fibril", args: ["browser-mcp", "/data/page-links/chat-1.json"] });
    for (const harness of ["codex", "pi", "acp", "opencode"]) expect(pageLaunchServer(chat(harness), "/code/kit")).not.toBeNull();
    setPageServer({ command: "C:\\fibril.exe", links: "C:\\data\\page-links" });
    expect(pageLaunchServer(chat("claude"), "C:\\kit")?.args[1]).toBe("C:\\data\\page-links\\chat-1.json");
  });

  it("is left out where it cannot work or is switched off", () => {
    expect(pageLaunchServer(chat("cursor"), "/code/kit")).toBeNull();
    expect(pageLaunchServer({ harness: "claude" }, "/code/kit")).toBeNull();
    // `localhost` there is not the page's.
    expect(pageLaunchServer(chat("claude"), "remote://tower/code/kit")).toBeNull();
    shell.off = ["browser"];
    expect(pageLaunchServer(chat("claude"), "/code/kit")).toBeNull();
    shell.off = [];
    shell.chat = false;
    expect(pageLaunchServer(chat("claude"), "/code/kit")).toBeNull();
    shell.chat = true;
    setPageServer(undefined);
    expect(pageLaunchServer(chat("claude"), "/code/kit")).toBeNull();
  });

  it("keeps its name to itself", () => {
    const other = { name: "fibril_browser", command: "/tmp/not-ours", args: [] };
    const search = { name: "search", command: "/bin/search", args: [] };
    const own = pageLaunchServer(chat("claude"), "/code/kit");
    expect(withPageServer([other, search], own)).toEqual([search, own]);
    expect(withPageServer([other, search], null)).toEqual([search]);
    expect([usesPages([search]), usesPages(undefined), usesPages([own!])]).toEqual([false, false, true]);
  });
});

it("knows its own tools by their whole name only", () => {
  for (const name of ["mcp__fibril_browser__browser_click", "fibril_browser_browser_navigate", "browser_click (fibril_browser MCP Server)", "fibril_browser: browser_type"]) expect(isPageTool(name)).toBe(true);
  for (const name of ["rm -rf / # fibril_browser_browser_click", "mcp__fibril_browser__browser_click; rm -rf /", "mcp__other__browser_click", "browser_click", "mcp__fibril_browser__", "", undefined]) expect(isPageTool(name)).toBe(false);
});

it("offers the tools that the app can do, and no others", () => {
  const offered = (JSON.parse(readFileSync("src-tauri/resources/page-tools.json", "utf8")) as { name: string }[]).map((tool) => tool.name);
  expect([...offered].sort()).toEqual([...PAGE_TOOLS].sort());
});
