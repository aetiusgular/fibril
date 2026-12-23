// @vitest-environment happy-dom
import { act, createElement } from "react";
import { createRoot, type Root } from "react-dom/client";
import { afterEach, beforeEach, expect, it, vi } from "vitest";
import { invoke } from "@tauri-apps/api/core";
import { MachinesSettings } from "./MachinesSettings";
import { loadRunsOn, saveRunsOn } from "../model/runsOn";
import {
  REMOTE_PROVIDERS,
  type HostDescriptor,
  type RemoteMachine,
  type SshSetup,
} from "../model/protocol";

vi.mock("@tauri-apps/api/core", () => ({ invoke: vi.fn() }));
let container: HTMLDivElement;
let root: Root;
let state: SshSetup;
let machines: RemoteMachine[];
let about: Partial<HostDescriptor> | null;
let running: number;
const machine: RemoteMachine = {
  id: "machine",
  name: "Home Mac",
  environmentId: "env",
  endpoint: "ssh://me@home",
  ssh: { target: "me@home", remotePort: 17374 },
};
const chat = (id: string) => ({
  id,
  projectId: "p",
  title: id,
  harness: "codex",
  status: "running",
  updatedAt: 1,
  revision: 1,
});
beforeEach(() => {
  vi.stubGlobal("IS_REACT_ACT_ENVIRONMENT", true);
  vi.useFakeTimers();
  localStorage.clear();
  machines = [];
  running = 0;
  about = { environmentId: "env", providers: ["codex", "pi"], program: "1-a" };
  state = { id: "setup", message: "Setting it up…", done: false };
  vi.mocked(invoke).mockReset();
  vi.mocked(invoke).mockImplementation(async (command, params) => {
    if (command === "remote_machines") return [...machines];
    if (command === "remote_program") return "1-a";
    if (command === "remote_ssh_hosts") return ["rig", "home", "vps"];
    if (command === "remote_ssh_begin" || command === "remote_ssh_reconnect")
      return "setup";
    if (command === "remote_ssh_poll") return { ...state };
    if (command === "remote_request") {
      if (!about) throw "Machine is unreachable";
      return (params as { method: string }).method === "sessions.overview"
        ? {
            tag: String(running),
            projects: [{ id: "p", cwd: "/p", name: "p" }],
            sessions: Array.from({ length: running }, (_, i) => chat(`c${i}`)),
          }
        : about;
    }
    if (command === "remote_rename") {
      const { name } = params as { name: string };
      machines = machines.map((entry) => ({ ...entry, name }));
      return machines[0];
    }
    if (command === "remote_disconnect") {
      machines = [];
      return;
    }
    if (command === "remote_ssh_cancel" || command === "remote_ssh_answer")
      return;
    throw new Error(`Unexpected command ${command}`);
  });
  container = document.createElement("div");
  document.body.append(container);
  root = createRoot(container);
});
afterEach(() => {
  act(() => root.unmount());
  container.remove();
  document.body.innerHTML = "";
  vi.useRealTimers();
  vi.unstubAllGlobals();
});
const button = (name: string) =>
  [...document.querySelectorAll("button")].find(
    (entry) =>
      entry.textContent?.trim() === name ||
      entry.getAttribute("aria-label") === name,
  )!;
const press = (name: string) => act(async () => button(name).click());
/** The menu behind the dots. */
const choose = async (label: string) => {
  await press("Actions for Home Mac");
  await act(async () =>
    [...document.querySelectorAll<HTMLElement>('[role="menuitem"]')]
      .find((entry) => entry.textContent?.trim() === label)!
      .click(),
  );
};
const settle = () => act(async () => void (await vi.advanceTimersByTimeAsync(1)));
async function render() {
  await act(async () => root.render(createElement(MachinesSettings)));
  await settle();
}
async function fill(selector: string, value: string) {
  const input = container.querySelector<HTMLInputElement>(selector)!;
  await act(async () => {
    Object.getOwnPropertyDescriptor(
      HTMLInputElement.prototype,
      "value",
    )!.set!.call(input, value);
    input.dispatchEvent(new Event("input", { bubbles: true }));
  });
}
const ADDRESS = 'input[placeholder^="user@host"]';
async function start() {
  await render();
  await press("Add a machine");
  await fill(ADDRESS, "me@home");
  await press("Connect");
}
const poll = () =>
  act(async () => void (await vi.advanceTimersByTimeAsync(400)));

it("sets a machine up over SSH and lists it once it is paired", async () => {
  await start();
  expect(invoke).toHaveBeenCalledWith("remote_ssh_begin", {
    target: "me@home",
    name: "",
    port: null,
  });
  expect(container.textContent).toContain("Setting it up…");
  machines = [machine];
  state = { ...state, done: true, machine };
  await poll();
  await settle();
  expect(container.textContent).toContain("Home Mac is connected");
  expect(container.textContent).toContain("me@home");
  expect(container.textContent).toContain("Connected, with Codex and Pi");
  expect(container.querySelector(ADDRESS)).toBeNull();
});

it("suggests the machines of the SSH config that are not there yet", async () => {
  machines = [{ ...machine, ssh: { target: "home", remotePort: 17374 } }];
  await render();
  await press("Add a machine");
  await settle();
  expect(button("rig")).toBeTruthy();
  expect(button("home")).toBeUndefined();
  await press("vps");
  expect(container.querySelector<HTMLInputElement>(ADDRESS)!.value).toBe("vps");
});

it("trusts a new machine only when the person says so, and hands secrets to SSH alone", async () => {
  state.prompt = {
    id: "trust",
    message: "Host fingerprint: SHA256:example",
    confirm: true,
  };
  await start();
  expect(invoke).not.toHaveBeenCalledWith(
    "remote_ssh_answer",
    expect.anything(),
  );
  await press("Trust it and go on");
  expect(invoke).toHaveBeenCalledWith("remote_ssh_answer", {
    jobId: "setup",
    promptId: "trust",
    answer: "yes",
  });
  state = {
    ...state,
    prompt: { id: "password", message: "Password:", confirm: false },
  };
  await poll();
  const secret = 'input[aria-label="SSH password or passphrase"]';
  await fill(secret, "secret-for-this-prompt");
  await press("Go on");
  expect(invoke).toHaveBeenCalledWith("remote_ssh_answer", {
    jobId: "setup",
    promptId: "password",
    answer: "secret-for-this-prompt",
  });
  expect(container.querySelector<HTMLInputElement>(secret)!.value).toBe("");
  expect(JSON.stringify(localStorage)).not.toContain("secret-for-this-prompt");
});

it("does not go on with a machine the person does not trust", async () => {
  state.prompt = { id: "trust", message: "Fingerprint", confirm: true };
  await start();
  await press("Do not trust it");
  expect(invoke).toHaveBeenCalledWith("remote_ssh_answer", {
    jobId: "setup",
    promptId: "trust",
    answer: "no",
  });
});

it("keeps the address after a failure and stops a setup when Settings closes", async () => {
  state = { ...state, done: true, error: "Node does not run there" };
  await start();
  expect(container.textContent).toContain("Node does not run there");
  expect(container.querySelector<HTMLInputElement>(ADDRESS)!.value).toBe(
    "me@home",
  );
  state = { id: "setup", message: "Connecting…", done: false };
  await press("Connect");
  await act(async () => root.unmount());
  root = createRoot(container);
  expect(invoke).toHaveBeenCalledWith("remote_ssh_cancel", { jobId: "setup" });
});

it("offers the newer program, and says what an update would stop", async () => {
  machines = [machine];
  about = { ...about, program: "0-old" };
  await render();
  await press("Update");
  expect(invoke).toHaveBeenCalledWith("remote_ssh_reconnect", {
    machineId: machine.id,
    upgrade: true,
  });
  await act(async () => root.unmount());
  root = createRoot(container);
  vi.mocked(invoke).mockClear();
  running = 2;
  await render();
  await act(async () => void (await vi.advanceTimersByTimeAsync(6_000)));
  await press("Update");
  expect(container.textContent).toContain("2 chats are at work on Home Mac");
  expect(invoke).not.toHaveBeenCalledWith(
    "remote_ssh_reconnect",
    expect.anything(),
  );
  await press("Stop and update");
  expect(invoke).toHaveBeenCalledWith("remote_ssh_reconnect", {
    machineId: machine.id,
    upgrade: true,
  });
});

it("offers no update for the program this app brings", async () => {
  machines = [machine];
  await render();
  expect(button("Update")).toBeUndefined();
});

it("says when a machine cannot be reached and reconnects without an update", async () => {
  machines = [machine];
  about = null;
  await render();
  expect(container.textContent).toContain("Can’t be reached");
  await press("Reconnect");
  expect(invoke).toHaveBeenCalledWith("remote_ssh_reconnect", {
    machineId: machine.id,
  });
});

it("asks a machine about every agent this app knows", async () => {
  machines = [machine];
  await render();
  expect(invoke).toHaveBeenCalledWith("remote_request", {
    machineId: machine.id,
    method: "environment.describe",
    params: { supportedProviders: REMOTE_PROVIDERS },
  });
});

it("keeps where new projects and chats run, until that machine is removed", async () => {
  machines = [machine];
  await render();
  await press("New projects and chats run on, now This computer");
  await act(async () =>
    [...document.querySelectorAll<HTMLElement>('[role^="menuitem"]')]
      .find((entry) => entry.textContent?.includes("Home Mac"))!
      .click(),
  );
  expect(loadRunsOn()).toBe("env");
  await choose("Remove");
  await press("Only remove");
  await settle();
  expect(loadRunsOn()).toBe("");
});

it("renames a machine", async () => {
  machines = [machine];
  await render();
  await choose("Rename");
  await fill('input[aria-label="Name"]', "Studio");
  await act(async () =>
    container
      .querySelector<HTMLInputElement>('input[aria-label="Name"]')!
      .dispatchEvent(new FocusEvent("focusout", { bubbles: true })),
  );
  await settle();
  expect(invoke).toHaveBeenCalledWith("remote_rename", {
    machineId: "machine",
    name: "Studio",
  });
  expect(container.textContent).toContain("Studio");
});

const requested = (method: string) =>
  vi
    .mocked(invoke)
    .mock.calls.some(
      ([command, params]) =>
        command === "remote_request" &&
        (params as { method: string }).method === method,
    );

it("explains removal, and removes without stopping anything or signing out", async () => {
  machines = [machine];
  await render();
  await choose("Remove");
  expect(invoke).not.toHaveBeenCalledWith("remote_disconnect", {
    machineId: "machine",
  });
  expect(container.textContent).toContain("Its chats and projects stay there and go on");
  expect(container.textContent).toContain(
    "~/.fibril-host/bin/fibril-host service uninstall",
  );
  expect(button("Only remove").title).toContain("still accept this computer");
  await press("Only remove");
  expect(invoke).toHaveBeenCalledWith("remote_disconnect", {
    machineId: "machine",
  });
  expect(requested("devices.revokeSelf")).toBe(false);
  expect(
    vi
      .mocked(invoke)
      .mock.calls.some(([, params]) =>
        JSON.stringify(params ?? {}).includes('"stop"'),
      ),
  ).toBe(false);
});

it("signs this computer out before it removes the machine", async () => {
  machines = [machine];
  await render();
  await choose("Remove");
  await press("Remove and sign out");
  const calls = vi
    .mocked(invoke)
    .mock.calls.map(([command, params]) =>
      command === "remote_request"
        ? (params as { method: string }).method
        : command,
    );
  expect(calls.indexOf("devices.revokeSelf")).toBeGreaterThanOrEqual(0);
  expect(calls.indexOf("remote_disconnect")).toBeGreaterThan(
    calls.indexOf("devices.revokeSelf"),
  );
  expect(container.textContent).toContain("signed out of it");
});

it("keeps the machine when it cannot sign this computer out", async () => {
  machines = [machine];
  const fallback = vi.mocked(invoke).getMockImplementation()!;
  vi.mocked(invoke).mockImplementation(async (command, params) => {
    if (
      command === "remote_request" &&
      (params as { method: string }).method === "devices.revokeSelf"
    )
      throw "Machine is unreachable";
    return fallback(command, params);
  });
  await render();
  await choose("Remove");
  await press("Remove and sign out");
  expect(invoke).not.toHaveBeenCalledWith("remote_disconnect", {
    machineId: "machine",
  });
  expect(container.textContent).toContain("Could not sign out of Home Mac");
  expect(button("Only remove")).toBeTruthy();
});

it("says what the setup changes on the machine", async () => {
  await render();
  await press("Add a machine");
  expect(container.textContent).toContain("loginctl enable-linger");
  expect(container.textContent).toContain("Without systemd");
  expect(container.textContent).toContain("~/.fibril-host");
});
