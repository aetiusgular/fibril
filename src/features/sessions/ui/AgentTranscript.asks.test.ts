// @vitest-environment happy-dom
import { act, createElement } from "react";
import { createRoot, type Root } from "react-dom/client";
import { afterEach, beforeEach, expect, it, vi } from "vitest";
import type { Block } from "../model/session";
import { ShellContext, type ShellContextValue } from "../../chat-shell/ui/ShellContext";
import { AgentTranscript, ApprovalControls } from "./AgentTranscript";

let container: HTMLDivElement;
let root: Root;
beforeEach(() => {
  vi.stubGlobal("IS_REACT_ACT_ENVIRONMENT", true);
  vi.stubGlobal("ResizeObserver", class { observe() {} disconnect() {} });
  container = document.body.appendChild(document.createElement("div"));
  root = createRoot(container);
});
afterEach(() => { act(() => root.unmount()); container.remove(); vi.unstubAllGlobals(); });

const user: Block = { id: "u", role: "user", text: "Raise the limit", startedAt: Date.now() - 20_000 };
const asks = { approval: { requestId: 7 } };
const allowed = { approval: { requestId: 6, decided: "allow" as const } };
const edit = (id: string, over: Partial<Block> = {}): Block => ({
  id, role: "tool", text: `Edit ${id}.js`,
  tool: { callId: id, title: `Edit ${id}.js`, kind: "edit", status: "in_progress", preview: { kind: "write", path: `/r/${id}.js`, lines: [{ kind: "del", text: "10" }, { kind: "add", text: "25" }] } },
  ...over,
});
const command = (id: string, over: Partial<Block> = {}): Block => ({
  id, role: "tool", text: "npm test", tool: { callId: id, title: "npm test", kind: "execute", command: "npm test", status: "in_progress", startedAt: Date.now() - 9_000 }, ...over,
});
const read: Block = { id: "read", role: "tool", text: "Read a.js", tool: { callId: "read", title: "Read a.js", kind: "read", status: "completed", preview: { kind: "read", path: "/r/a.js" } } };
const show = (blocks: Block[], harness: "pi" | "claude" = "pi") =>
  act(() => root.render(createElement(ShellContext.Provider, { value: {} as ShellContextValue }, createElement(AgentTranscript, { blocks: [user, ...blocks], cwd: "/r", busy: true, harness, visible: true }))));
const cards = (kind: string) => [...container.querySelectorAll<HTMLElement>(`[data-${kind}-card]`)].map((card) => card.textContent);

for (const [what, question] of [["an edit", edit("a", asks)], ["a command", command("a", asks)]] as const) {
  it(`says that the steps behind ${what} wait for its answer`, () => {
    show([read, question, edit("b"), command("c")]);
    expect(container.querySelector("[data-ask-card]")).not.toBeNull();
    expect(container.textContent).toContain("Read a.js");
    expect(cards("edit")).toEqual([expect.stringContaining("waiting")]);
    expect(cards("command")).toEqual([expect.stringContaining("waiting")]);
  });
  it(`does not count the time of a file to be read behind ${what}`, () => {
    const next: Block = { ...read, id: "next", text: "Read b.js", tool: { ...read.tool!, callId: "next", title: "Read b.js", status: "in_progress", startedAt: Date.now() - 9_000, preview: { kind: "read", path: "/r/b.js" } } };
    show([question, next], "claude");
    const line = [...container.querySelectorAll<HTMLElement>("button[aria-expanded]")].find((button) => button.textContent?.includes("b.js"))!;
    expect(line.textContent).toContain("waiting");
    expect(line.textContent).not.toMatch(/\d+(\.\d)?s/);
    expect(line.querySelector("[data-shimmer]")).toBeNull();
  });
  it(`folds many steps behind ${what} into one line`, () => {
    show([question, edit("b"), edit("c"), command("d")]);
    expect(container.textContent).toContain("3 more steps wait for your answer");
    expect(cards("edit")).toEqual([]);
  });
  it(`does not call what Pi may do before ${what} begun or stopped`, () => {
    show([command("ok", allowed), question, edit("b")]);
    expect(cards("command")).toEqual([expect.stringContaining("waiting")]);
  });
  it(`lets a step that Claude Code runs beside ${what} go on`, () => {
    show([command("ok", allowed), question, edit("b")], "claude");
    expect(cards("command")).toEqual([expect.stringContaining("running")]);
  });
}
it("the older chat view too takes a yes from a click alone where the question asks for that", () => {
  const onApproval = vi.fn();
  const tool = { key: "bash", label: "bash" };
  const names = () => [...container.querySelectorAll("button")].map((button) => button.textContent);
  const ask = (more: Partial<NonNullable<Block["approval"]>>) => {
    onApproval.mockClear();
    const block: Block = { id: "p", role: "tool", text: "May this run?", tool: { title: "May this run?", kind: "other" }, approval: { requestId: 7, ...more } };
    act(() => root.render(createElement(ApprovalControls, { block, onApproval })));
  };
  const press = (name: string, isTrusted: boolean, detail: number) => {
    const button = [...container.querySelectorAll("button")].find((item) => item.textContent === name)!;
    const click = new MouseEvent("click", { bubbles: true, detail });
    Object.defineProperty(click, "isTrusted", { value: isTrusted });
    act(() => void button.dispatchEvent(click));
  };
  const click = { personOnly: true, clickOnly: true, network: { host: "example.test", protocol: "https", amendments: [{ host: "example.test", action: "allow" }] } } as const;
  ask({ ...click, tool } as Partial<NonNullable<Block["approval"]>>);
  expect(names()).toEqual(["Allow", "Deny"]);
  press("Allow", false, 1);
  press("Allow", true, 0);
  expect(onApproval).not.toHaveBeenCalled();
  press("Allow", true, 1);
  expect(onApproval).toHaveBeenCalledWith(7, "allow");
  ask(click as Partial<NonNullable<Block["approval"]>>);
  press("Deny", true, 0);
  expect(onApproval).toHaveBeenCalledWith(7, "deny");
  // Any other question takes a key, as before.
  ask({ personOnly: true });
  press("Allow", true, 0);
  expect(onApproval).toHaveBeenCalledWith(7, "allow");
});
