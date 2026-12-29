// @vitest-environment happy-dom
import { expect, it, vi } from "vitest";

const remoteRequest = vi.hoisted(() => vi.fn(async () => ({})));
vi.mock("./connections", () => ({ remoteRequest }));
import { saveShellSettings } from "../../chat-shell/model/shellSettings";
import { tellMachineAboutPhone } from "./machinePhone";

it("tells a machine what changed, and again when it did not hear it", async () => {
  const oslo = { id: "m1", environmentId: "oslo", name: "oslo", endpoint: "ada@oslo" } as never;
  saveShellSettings({ phone: { on: true, topic: "adas-chats" }, quiet: { from: 60, to: 120 } });
  await tellMachineAboutPhone(oslo);
  await tellMachineAboutPhone(oslo);
  expect(remoteRequest.mock.calls).toEqual([["m1", "phone.set", expect.objectContaining({ on: true, topic: "adas-chats", quiet: { from: 60, to: 120 }, timeZone: expect.any(String), alerts: expect.any(Object) })]]);
  saveShellSettings({ phone: { on: false, topic: "adas-chats" } });
  remoteRequest.mockRejectedValueOnce(new Error("Machine is unreachable."));
  await tellMachineAboutPhone(oslo);
  await tellMachineAboutPhone(oslo);
  expect(remoteRequest).toHaveBeenCalledTimes(3);
  saveShellSettings({ quiet: null });
  remoteRequest.mockRejectedValueOnce(new Error("Unsupported host method"));
  await tellMachineAboutPhone(oslo);
  await tellMachineAboutPhone(oslo);
  expect(remoteRequest).toHaveBeenCalledTimes(4);
});
