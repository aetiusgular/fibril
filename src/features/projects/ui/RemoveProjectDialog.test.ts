// @vitest-environment happy-dom
import { act, createElement } from "react";
import { createRoot, type Root } from "react-dom/client";
import { afterEach, beforeEach, expect, it, vi } from "vitest";

vi.mock("../model/projectData", () => ({ projectSessionCount: async () => 2 }));
vi.mock("../../connections/model/runsOn", () => ({ machineName: () => "tower" }));
const { RemoveProjectDialog } = await import("./RemoveProjectDialog");

let box: HTMLDivElement;
let root: Root;
beforeEach(() => {
  vi.stubGlobal("IS_REACT_ACT_ENVIRONMENT", true);
  box = document.body.appendChild(document.createElement("div"));
  root = createRoot(box);
});
afterEach(() => { act(() => root.unmount()); box.remove(); vi.unstubAllGlobals(); });
const show = async (path: string, onConfirm: () => void | Promise<void>, onCancel = vi.fn()) => {
  await act(async () => root.render(createElement(RemoveProjectDialog, { name: "kit", path, onConfirm, onCancel })));
  return onCancel;
};
const text = () => document.querySelector("[role=dialog]")!.textContent!;
const button = (name: string) => [...document.querySelectorAll<HTMLButtonElement>("[role=dialog] button")].find((entry) => entry.textContent === name)!;

it("says what goes: the chats and the scheduled tasks, not the folder", async () => {
  await show("/code/kit", () => undefined);
  expect(text()).toContain("scheduled tasks");
  expect(text()).toContain("The folder on disk stays");
  expect(text()).toContain("2 saved conversations");
  expect(text()).not.toContain("tower");
});

it("names the machine a project lives on", async () => {
  await show("remote://env/home/ada/kit", () => undefined);
  expect(text()).toContain("deleted from tower");
  expect(text()).toContain("The folder on tower stays");
});

it("waits for the machine, and stays open with its reason when that fails", async () => {
  let fail!: (reason: Error) => void;
  const confirm = vi.fn(() => new Promise<void>((_done, no) => { fail = no; }));
  const cancel = await show("remote://env/home/ada/kit", confirm);
  await act(async () => button("Delete").click());
  expect(button("Deleting…").disabled).toBe(true);
  await act(async () => button("Deleting…").click());
  expect(confirm).toHaveBeenCalledOnce();
  await act(async () => fail(new Error("tower is not connected.")));
  expect(document.querySelector("[role=alert]")!.textContent).toBe("tower is not connected.");
  expect(button("Delete").disabled).toBe(false);
  expect(cancel).not.toHaveBeenCalled();
});
