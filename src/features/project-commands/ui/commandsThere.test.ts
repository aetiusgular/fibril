// @vitest-environment happy-dom
import { act, createElement } from "react";
import { createRoot, type Root } from "react-dom/client";
import { afterEach, beforeEach, expect, it, vi } from "vitest";

const invoke = vi.hoisted(() => vi.fn());
vi.mock("@tauri-apps/api/core", async (original) => ({ ...(await original<typeof import("@tauri-apps/api/core")>()), invoke }));
import { ShellContext, type ShellContextValue } from "../../chat-shell/ui/ShellContext";
import { rememberRemoteProject } from "../../connections/model/remoteProjects";
import "../../connections/model/remoteCommands";
import { CommandsButton } from "./CommandsButton";

const HERE = "remote://oslo/srv/kit";
const shell = { signInThere: vi.fn(), openPage: vi.fn() };
let can: string[];
let file: string;
let ssh: object | undefined;
const allowed: unknown[] = [];
let host: HTMLDivElement;
let root: Root;
beforeEach(async () => {
  vi.stubGlobal("IS_REACT_ACT_ENVIRONMENT", true);
  localStorage.clear();
  vi.clearAllMocks();
  can = ["worktrees.setup"];
  allowed.length = 0;
  rememberRemoteProject("oslo", { id: "p1", cwd: "/srv/kit", name: "kit" });
  invoke.mockReset().mockImplementation(async (command: string, args?: { method: string; params: { command?: string; args?: { path: string } } }) => {
    if (command === "remote_machines") return [{ id: "m1", name: "Oslo", environmentId: "oslo", endpoint: "x", ssh }];
    if (args?.method === "environment.describe") return { capabilities: can };
    if (args?.method === "commands.allow") { allowed.push(args.params); return {}; }
    if (args?.method === "workspace.run" && args.params.args!.path === "/srv/kit/fibril.json") return file;
    throw new Error("Host rejected request: ENOENT: no such file");
  });
  host = document.createElement("div");
  document.body.append(host);
  root = createRoot(host);
  await act(async () => root.render(createElement(ShellContext.Provider, { value: shell as unknown as ShellContextValue }, createElement(CommandsButton, { project: HERE, workCwd: HERE, className: "" }))));
});
afterEach(() => { act(() => root.unmount()); host.remove(); vi.unstubAllGlobals(); });
const press = (words: string) => act(async () => [...document.querySelectorAll("button")].find((one) => (one.getAttribute("aria-label") ?? one.textContent)?.startsWith(words))!.click());

it("runs a command in a terminal there, and says how its page is reached", async () => {
  ssh = { target: "ada@oslo", port: 2222, remotePort: 1 };
  file = JSON.stringify({ commands: [{ name: "Dev", run: "npm run dev", url: "http://localhost:3000/app" }] });
  await press("Commands");
  await press("Dev");
  expect(shell.signInThere).not.toHaveBeenCalled();
  expect(document.body.textContent).not.toContain("Then it opens");
  await press("Run");
  expect(shell.signInThere).toHaveBeenCalledWith(HERE, "npm run dev");
  expect(shell.openPage).not.toHaveBeenCalled();
  expect(document.body.textContent).toContain("Its page is on Oslo");
  expect([...document.querySelectorAll("code")].map((one) => one.textContent)).toContain("ssh -N -L 3000:localhost:3000 -p 2222 ada@oslo");
});

it("takes a yes for a setup command to the machine, which runs it in new worktrees itself", async () => {
  file = JSON.stringify({ commands: [{ name: "Deps", run: "npm ci", setup: true, wait: true }] });
  await press("Commands");
  await press("Deps");
  await press("Run");
  expect(allowed).toEqual([{ projectId: "p1", command: { name: "Deps", run: "npm ci", setup: true, wait: true } }]);
  expect(shell.signInThere).toHaveBeenCalledTimes(1);
});

it("says when the machine did not take the yes, and runs the command all the same", async () => {
  file = JSON.stringify({ commands: [{ name: "Deps", run: "npm ci", setup: true }] });
  const kept = invoke.getMockImplementation()!;
  invoke.mockImplementation(async (command: string, args: { method: string }) => { if (args?.method === "commands.allow") throw new Error("Host rejected request: Unsupported host method"); return kept(command, args); });
  await press("Commands");
  await press("Deps");
  await press("Run");
  expect(shell.signInThere).toHaveBeenCalledTimes(1);
  expect(document.querySelector("[role=alert]")!.textContent).toContain("Update it under Settings, Machines.");
});
