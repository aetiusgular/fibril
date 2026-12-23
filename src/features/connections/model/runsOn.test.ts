// @vitest-environment happy-dom
import { act, createElement } from "react";
import { createRoot } from "react-dom/client";
import { beforeEach, describe, expect, it, vi } from "vitest";

const remoteRequest = vi.hoisted(() => vi.fn());
vi.mock("./connections", () => ({
  knownRemoteMachine: (environmentId: string) => (environmentId === "rig" ? { id: "m1", environmentId, name: "The rig", endpoint: "" } : undefined),
  remoteMachineFor: async (environmentId: string) => (environmentId === "rig" ? { id: "m1", environmentId, name: "The rig", endpoint: "" } : undefined),
  remoteRequest,
}));

import { remoteProjectFor } from "./remoteProjects";
import { loadRunsOn, machineName, newMachineChatHome, projectOn, saveRunsOn, useRunsOn } from "./runsOn";

beforeEach(() => {
  localStorage.clear();
  remoteRequest.mockReset();
});

describe("where chats run", () => {
  it("is this computer until a machine is chosen, and every open window hears of it", async () => {
    vi.stubGlobal("IS_REACT_ACT_ENVIRONMENT", true);
    const host = document.createElement("div");
    const root = createRoot(host);
    const Shown = () => createElement("i", null, useRunsOn() || "here");
    await act(async () => root.render(createElement(Shown)));
    expect(host.textContent).toBe("here");
    await act(async () => saveRunsOn("rig"));
    expect(host.textContent).toBe("rig");
    expect(loadRunsOn()).toBe("rig");
    await act(async () => saveRunsOn(""));
    expect(host.textContent).toBe("here");
    act(() => root.unmount());
    vi.unstubAllGlobals();
  });

  it("names a machine, also one that is gone", () => {
    expect([machineName("rig"), machineName("sold")]).toEqual(["The rig", "the machine"]);
  });
});

describe("a project on a machine", () => {
  const folder = { id: "p", cwd: "/home/node/kit", name: "kit", repo: true };

  it("is opened, cloned or made there, and known here by its machine and folder", async () => {
    remoteRequest.mockResolvedValue(folder);
    expect(await projectOn("rig", { folder: "/home/node/kit" })).toBe("remote://rig/home/node/kit");
    await projectOn("rig", { url: "https://example.com/kit.git", parent: "/home/node" });
    await projectOn("rig", { name: "kit", parent: "/home/node" });
    expect(remoteRequest.mock.calls).toEqual([
      ["m1", "projects.open", { cwd: "/home/node/kit" }],
      ["m1", "projects.clone", { url: "https://example.com/kit.git", parent: "/home/node" }],
      ["m1", "projects.create", { name: "kit", parent: "/home/node" }],
    ]);
    expect(remoteProjectFor("remote://rig/home/node/kit")).toMatchObject({ environmentId: "rig", projectId: "p", repo: true });
  });

  it("gives a chat without a project a folder of its own there", async () => {
    remoteRequest.mockResolvedValue({ id: "c", cwd: "/home/node/.fibril-host/chats/c1", name: "c1", chat: true });
    expect(await newMachineChatHome("rig")).toBe("remote://rig/home/node/.fibril-host/chats/c1");
    expect(remoteRequest).toHaveBeenCalledWith("m1", "projects.chat");
  });

  it("says in the machine's own words why it could not", async () => {
    remoteRequest.mockRejectedValue("Host rejected request: This folder does not exist.");
    await expect(projectOn("rig", { folder: "/nowhere" })).rejects.toThrow(/^This folder does not exist\.$/);
    await expect(projectOn("sold", { folder: "/home" })).rejects.toThrow("This machine is not connected any more.");
  });
});
