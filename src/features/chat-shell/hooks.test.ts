// @vitest-environment happy-dom
import { act, createElement } from "react";
import { createRoot, type Root } from "react-dom/client";
import { afterEach, beforeEach, expect, it, vi } from "vitest";

const machines = vi.hoisted(() => ({ list: null as unknown[] | null }));
const invoke = vi.hoisted(() => vi.fn(async (name: string) => {
  if (name !== "remote_machines") return name === "git_branches" ? { current: null, branches: [], detached: false } : undefined;
  if (!machines.list) throw new Error("not yet");
  return machines.list;
}));
vi.mock("@tauri-apps/api/core", async (original) => ({ ...(await original<typeof import("@tauri-apps/api/core")>()), invoke }));

import { useShellProjects } from "./hooks";
import { disconnectMachine, refreshRemoteMachines } from "../connections/model/connections";
import { rememberRemoteProject } from "../connections/model/remoteProjects";

let box: HTMLDivElement;
let root: Root;
beforeEach(() => {
  vi.stubGlobal("IS_REACT_ACT_ENVIRONMENT", true);
  box = document.body.appendChild(document.createElement("div"));
  root = createRoot(box);
});
afterEach(() => { act(() => root.unmount()); box.remove(); vi.unstubAllGlobals(); });

it("leaves out the projects of a machine that was removed, and only those", async () => {
  const { key } = rememberRemoteProject("rig", { id: "p", cwd: "/home/node/build-kit", name: "build-kit" });
  const recents = [{ path: "/code/gate-kit", openedAt: 1 }, { path: key, openedAt: 2 }] as never;
  const Names = () => createElement("p", null, useShellProjects(recents).projects.map((project) => project.name).sort().join());
  const show = () => act(async () => root.render(createElement(Names)));

  // The list of machines cannot be read yet: nothing says the machine is gone.
  await show();
  expect(box.textContent).toBe("build-kit,gate-kit");

  machines.list = [{ id: "m1", name: "rig", endpoint: "", environmentId: "rig" }];
  await act(async () => refreshRemoteMachines());
  expect(box.textContent).toBe("build-kit,gate-kit");

  machines.list = [];
  await act(async () => disconnectMachine("m1"));
  expect(box.textContent).toBe("gate-kit");
});
