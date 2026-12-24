// @vitest-environment happy-dom
import { act, createElement } from "react";
import { createRoot } from "react-dom/client";
import { afterEach, expect, it, vi } from "vitest";
import { LiveApp } from "./LiveApp";
import { watchApp } from "../model/client";

const invoke = vi.hoisted(() => vi.fn());
vi.mock("@tauri-apps/api/core", () => ({ invoke, isTauri: () => true }));

afterEach(() => { document.body.innerHTML = ""; });

it("takes the cursor's place with the picture, and nothing that is no place", async () => {
  invoke.mockResolvedValueOnce({ app: "Calculator", image: "aGk=", mime: "image/jpeg", cursor: [0.25, 0.5] });
  expect(await watchApp("c1")).toMatchObject({ app: "Calculator", cursor: { x: 0.25, y: 0.5 } });
  for (const cursor of [undefined, null, [2, 0.5], ["1", 0], {}]) {
    invoke.mockResolvedValueOnce({ app: "Calculator", image: "aGk=", cursor });
    expect(await watchApp("c1")).not.toHaveProperty("cursor");
  }
});

it("draws the agent's cursor where it is in the picture", () => {
  vi.stubGlobal("IS_REACT_ACT_ENVIRONMENT", true);
  const host = document.body.appendChild(document.createElement("div"));
  const root = createRoot(host);
  const show = (cursor?: { x: number; y: number }) => act(() => root.render(createElement(LiveApp, { chatId: "c1", frame: { app: "Calculator", src: "data:image/png;base64,aGk=", cursor } })));
  show({ x: 0.25, y: 0.5 });
  const image = host.querySelector("img")!;
  Object.defineProperties(image, { naturalWidth: { value: 400 }, naturalHeight: { value: 800 } });
  act(() => { image.dispatchEvent(new Event("load")); });
  const drawn = host.querySelector("[data-live-cursor]")!;
  expect(drawn.getAttribute("viewBox")).toBe("0 0 400 800");
  expect(drawn.querySelector("g")!.style.transform).toContain("translate(100px, 400px)");
  show();
  expect(host.querySelector("[data-live-cursor]")).toBeNull();
  act(() => root.unmount());
});
