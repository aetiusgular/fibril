// @vitest-environment happy-dom
import { act, createElement } from "react";
import { createRoot, type Root } from "react-dom/client";
import { afterEach, beforeEach, expect, it, vi } from "vitest";
import type { ProjectSearchResult } from "../../search/model/search";
import { ProjectSearch } from "./ProjectSearch";

vi.mock("@tauri-apps/api/core", () => ({ invoke: vi.fn(async () => null) }));

let box: HTMLDivElement;
let root: Root;
const answers: ((result: ProjectSearchResult) => void)[] = [];
const search = vi.fn(() => new Promise<ProjectSearchResult>((done) => answers.push(done)));

beforeEach(async () => {
  vi.stubGlobal("IS_REACT_ACT_ENVIRONMENT", true);
  vi.useFakeTimers();
  box = document.createElement("div");
  document.body.append(box);
  root = createRoot(box);
  await act(async () => root.render(createElement(ProjectSearch, { cwd: "/kit", onClose: () => undefined, onOpenFile: () => undefined, search } as never)));
});
afterEach(() => {
  act(() => root.unmount());
  box.remove();
  vi.useRealTimers();
  vi.unstubAllGlobals();
});

const type = (text: string) => act(async () => {
  const input = box.querySelector<HTMLInputElement>('[aria-label="Search"]')!;
  Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, "value")!.set!.call(input, text);
  input.dispatchEvent(new Event("input", { bubbles: true }));
});

it("says it found nothing only after it looked for what is typed", async () => {
  await type("feet");
  expect(box.textContent).toContain("Searching…");
  expect(box.textContent).not.toContain("No results");
  await act(async () => vi.advanceTimersByTime(250));
  await act(async () => answers.pop()!({ matches: [], truncated: false } as unknown as ProjectSearchResult));
  expect(box.textContent).toContain("No results");
  // One more letter is a new question.
  await type("feets");
  expect(box.textContent).toContain("Searching…");
  await type("");
  expect(box.textContent).toContain("Type to search across the project");
});
