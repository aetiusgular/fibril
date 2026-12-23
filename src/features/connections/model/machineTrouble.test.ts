import { expect, it } from "vitest";
import { machineTrouble, troubleText } from "./machineTrouble";

const said = (reason: unknown) => {
  const trouble = machineTrouble(reason);
  return [trouble.kind, troubleText("rig", trouble), trouble.said];
};

it("tells a machine that is away from one whose program stopped", () => {
  expect(said("SSH connection failed: ssh: connect to host rig port 22: Connection refused. Open Settings, Machines and press Reconnect.")).toEqual([
    "away",
    "rig can’t be reached right now. This chat catches up when it is back.",
    "ssh: connect to host rig port 22: Connection refused",
  ]);
  expect(said("The program on rig is not running. Open Settings, Machines and press Reconnect.")).toEqual([
    "stopped",
    "Fibril’s program on rig isn’t running, so its chats stand still.",
    "",
  ]);
});

it("says when SSH only waits for a page to be opened", () => {
  expect(said("SSH waits until you open a page. Open Settings, Machines and press Reconnect.").slice(0, 2)).toEqual([
    "page",
    "SSH on rig lets this computer in once you have opened a page.",
  ]);
});

it("keeps the app's own words for a lost answer to itself", () => {
  for (const reason of [
    "SSH did not answer in time. Open Settings, Machines and press Reconnect.",
    "Machine is unreachable. Check the host and SSH tunnel, then reconnect.",
    "The host request did not complete. Retry to confirm its result.",
  ])
    expect(machineTrouble(reason)).toEqual({ kind: "away", said: "" });
});

it("passes on what it does not know", () => {
  expect(said(new Error("Host rejected request: This device was signed out."))).toEqual([
    "other",
    "rig doesn’t answer as it should.",
    "This device was signed out.",
  ]);
});
