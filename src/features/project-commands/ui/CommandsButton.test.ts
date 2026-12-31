// @vitest-environment happy-dom
import { act, createElement } from "react";
import { createRoot, type Root } from "react-dom/client";
import { afterEach, beforeEach, expect, it, vi } from "vitest";

let file: string | null;
vi.mock("../../../platform/tauri/fs", () => ({
  readTextFile: async (path: string) => { if (file === null || !path.endsWith("fibril.json")) throw new Error("no file"); return file; },
  writeTextFile: async (_path: string, text: string) => { file = text; },
}));
const answers = vi.hoisted(() => vi.fn(async () => true));
vi.mock("../model/runCommands", () => ({ answersSoon: answers }));
import { ShellContext, type ShellContextValue } from "../../chat-shell/ui/ShellContext";
import { CommandsButton } from "./CommandsButton";

const shell = { signInThere: vi.fn(), openPage: vi.fn() };
let host: HTMLDivElement;
let root: Root;
beforeEach(async () => {
  vi.stubGlobal("IS_REACT_ACT_ENVIRONMENT", true);
  localStorage.clear();
  vi.clearAllMocks();
  host = document.createElement("div");
  document.body.append(host);
  root = createRoot(host);
  await act(async () => root.render(createElement(ShellContext.Provider, { value: shell as unknown as ShellContextValue }, createElement(CommandsButton, { project: "/p", workCwd: "/tree", className: "" }))));
});
afterEach(() => { act(() => root.unmount()); host.remove(); vi.unstubAllGlobals(); });
const button = (words: string) => [...document.querySelectorAll("button")].find((one) => (one.getAttribute("aria-label") ?? one.textContent)?.includes(words))!;
const press = (words: string) => act(async () => button(words).click());
const write = (label: string, text: string) => act(async () => {
  const field = document.querySelector<HTMLInputElement>(`input[aria-label="${label}"]`)!;
  Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, "value")!.set!.call(field, text);
  field.dispatchEvent(new Event("input", { bubbles: true }));
});

it("shows what a command from the file runs before its first run, and not again", async () => {
  file = JSON.stringify({ commands: [{ name: "Dev", run: "npm run dev", url: "http://localhost:3000" }] });
  await press("Commands");
  await press("Dev");
  expect(shell.signInThere).not.toHaveBeenCalled();
  expect(document.querySelector("code")!.textContent).toBe("npm run dev");
  await act(async () => [...document.querySelectorAll("button")].find((one) => one.textContent === "Run")!.click());
  expect(shell.signInThere).toHaveBeenCalledWith("/tree", "npm run dev");
  expect(shell.openPage).toHaveBeenCalledWith("http://localhost:3000");
  await press("Commands");
  await press("Dev");
  expect(shell.signInThere).toHaveBeenCalledTimes(2);
});

it("writes a new command into the project's file, and refuses a wrong one", async () => {
  file = null;
  await press("Commands");
  await press("Add a command");
  await write("Name", "Test");
  await press("Save");
  expect(document.querySelector("[role=alert]")!.textContent).toContain("what it runs");
  expect(file).toBeNull();
  await write("What it runs", "npm test");
  await press("Save");
  expect(JSON.parse(file!)).toEqual({ commands: [{ name: "Test", run: "npm test" }] });
  // Written here, so it is known already.
  await press("Test");
  expect(shell.signInThere).toHaveBeenCalledWith("/tree", "npm test");
});
