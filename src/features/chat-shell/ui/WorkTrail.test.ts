// @vitest-environment happy-dom
import { act, createElement } from "react";
import { createRoot, type Root } from "react-dom/client";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import type { Block } from "../../sessions/model/session";
import { WorkTrail } from "./WorkTrail";

const { readTextFile } = vi.hoisted(() => ({ readTextFile: vi.fn() }));
vi.mock("../../../platform/tauri/fs", async (original) => ({ ...(await original<object>()), readTextFile }));

let box: HTMLDivElement;
let root: Root;
beforeEach(() => {
  (globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;
  box = document.body.appendChild(document.createElement("div"));
  root = createRoot(box);
});
afterEach(() => { act(() => root.unmount()); box.remove(); });

const edit = (extra: object = {}): Block => ({
  id: "e", role: "tool", text: "Edit a.py", approval: { requestId: 7, ...extra },
  tool: { callId: "e", title: "Edit a.py", kind: "edit", status: "in_progress", preview: { kind: "write", path: "/r/a.py", omitted: 12, lines: Array.from({ length: 30 }, (_, i) => ({ kind: "add" as const, text: `line ${i + 1}` })) } },
});
const run = (id: string): Block => ({ id, role: "tool", text: "make", tool: { callId: id, title: "make", kind: "execute", command: "make", status: "in_progress", startedAt: Date.now() - 9000 } });
const show = (blocks: Block[], harness: "codex" | "pi" = "codex") => act(() => root.render(createElement(WorkTrail, { blocks, done: false, cwd: "/r", harness, onApproval: vi.fn(), renderStep: () => null, renderQuestion: () => null, renderText: () => null })));

it("never asks for a yes to lines it does not mention", () => {
  show([edit()]);
  const card = box.querySelector("[data-ask-card]")!;
  const more = [...card.querySelectorAll("button")].find((button) => button.textContent === "Show all 30 lines")!;
  act(() => more.click());
  expect(card.textContent).toContain("line 30");
  expect(card.textContent).toContain("12 more lines are not shown here.");
});
it("shows all of a question that only the person may answer, its end too", () => {
  const text = `derm: allow bash?\n${"long input ".repeat(400)}\n${"a line\n".repeat(40)}No answer in 60 s counts as no.`;
  show([{ id: "p", role: "tool", text, tool: { title: text, kind: "other" }, approval: { requestId: 7, personOnly: true } }], "pi");
  const card = box.querySelector("[data-ask-card]")!;
  expect(card.querySelector("pre")!.textContent).toBe(text);
  expect([...card.querySelectorAll("button")].map((button) => button.textContent)).toEqual(["Deny", "Allow once"]);
});
it("takes a yes from a click of the mouse alone where the question asks for that", () => {
  const onApproval = vi.fn();
  const press = (name: string, event?: { isTrusted: boolean; detail: number }) => {
    const button = [...box.querySelectorAll("[data-ask-card] button")].find((item) => item.textContent === name) as HTMLButtonElement;
    if (!event) return act(() => button.click());
    const click = new MouseEvent("click", { bubbles: true, detail: event.detail });
    Object.defineProperty(click, "isTrusted", { value: event.isTrusted });
    act(() => void button.dispatchEvent(click));
  };
  const ask = (more: Partial<NonNullable<Block["approval"]>> = {}) => {
    onApproval.mockClear();
    const block: Block = { id: "p", role: "tool", text: "May this run?", tool: { title: "May this run?", kind: "other" }, approval: { requestId: 7, ...more } };
    act(() => root.render(createElement(WorkTrail, { blocks: [block], done: false, cwd: "/r", harness: "pi", onApproval, renderStep: () => null, renderQuestion: () => null, renderText: () => null })));
  };
  const click = { personOnly: true, clickOnly: true } as const;
  ask(click);
  // A script, then Enter, Space or a press through the accessibility interface.
  press("Allow once");
  press("Allow once", { isTrusted: false, detail: 1 });
  press("Allow once", { isTrusted: true, detail: 0 });
  expect(onApproval).not.toHaveBeenCalled();
  press("Allow once", { isTrusted: true, detail: 1 });
  expect(onApproval).toHaveBeenCalledWith(7, "allow");
  // A no is easy, and any other question is answered as before, by keyboard too.
  ask(click);
  press("Deny");
  expect(onApproval).toHaveBeenCalledWith(7, "deny");
  for (const other of [{}, { personOnly: true } as const]) {
    ask(other);
    press("Allow once", { isTrusted: true, detail: 0 });
    expect(onApproval).toHaveBeenCalledWith(7, "allow");
  }
});
it("gives the reason in the harness's own words", () => {
  show([edit({ reason: "retry without sandbox?" })]);
  expect(box.textContent).toContain("Codex says: “retry without sandbox?”");
});
it("does not call a command running while an earlier step waits for you", () => {
  show([edit(), run("r")]);
  const card = box.querySelector("[data-command-card]")!;
  expect(card.getAttribute("data-command-card")).toBe("waiting");
  expect(card.textContent).not.toContain("running");
  show([run("r")]);
  expect(box.querySelector("[data-command-card]")!.textContent).toContain("running, 9s");
});
it("does not show a change as made while an earlier step waits for you", () => {
  const next: Block = { ...edit(), id: "n", approval: undefined };
  show([edit(), next]);
  const card = box.querySelector("[data-edit-card]")!;
  expect(card.textContent).toContain("waiting");
  expect(card.textContent).not.toContain("+30");
  show([next]);
  expect(box.querySelector("[data-edit-card]")!.textContent).toContain("+30");
});

it("does not show what Pi may do as begun while it asks about the next step", () => {
  // Pi asks about every step of a message first and only then runs them.
  const allowed: Block = { ...edit(), id: "ok", approval: { requestId: 6, decided: "allow" } };
  const command: Block = { ...run("r"), approval: { requestId: 5, decided: "allow" } };
  show([command, allowed, edit()], "pi");
  expect(box.querySelector("[data-command-card]")!.textContent).not.toContain("running");
  expect(box.querySelector("[data-edit-card]")!.textContent).toContain("waiting");
  show([command, allowed, edit()]);
  expect(box.querySelector("[data-command-card]")!.textContent).toContain("running, 9s");
});

it("shows a command as it was meant, without the shell a harness starts it with", () => {
  const command = '/bin/zsh -lc "ls docs"';
  show([{ ...run("r"), tool: { ...run("r").tool!, command } }]);
  const card = box.querySelector("[data-command-card]")!;
  expect(card.textContent).toContain("ls docs");
  expect(card.textContent).not.toContain("zsh");
  // What you are asked to allow is there to the letter.
  show([{ ...run("a"), approval: { requestId: 1 }, tool: { ...run("a").tool!, command } }]);
  expect(box.querySelector("[data-ask-card]")!.textContent).toContain(command);
});

it("shows what the app says about a turn whole, with nothing to open", () => {
  const long = "figma did not start within 20 seconds. This answer may not have its tools, and later ones will not wait for it.";
  show([{ id: "s", role: "system", text: long }]);
  const trail = box.querySelector("[data-work-trail]")!;
  expect(trail.textContent).toBe(long);
  expect(trail.querySelector("button, .truncate")).toBeNull();
});

it("says a file was read, not that it is being read, while the chat waits for you", () => {
  const read = (status: string): Block => ({ id: "f", role: "tool", text: "Read a.py", tool: { callId: "f", title: "Read a.py", kind: "read", status, preview: { kind: "read", path: "/r/a.py" } } });
  const trail = (block: Block, asks: boolean) => {
    act(() => root.render(createElement(WorkTrail, { blocks: [block], asks, done: false, cwd: "/r", harness: "pi", renderStep: () => null, renderQuestion: () => null, renderText: () => null })));
    return box.querySelector("[data-work-trail]")!.textContent;
  };
  expect(trail(read("completed"), false)).toContain("Reading a.py");
  expect(trail(read("completed"), true)).toContain("Read a.py");
  // One that still runs beside the question goes on.
  expect(trail(read("in_progress"), true)).toContain("Reading a.py");
});

it("counts one line as one", () => {
  const written: Block = { ...edit(), id: "w", approval: undefined, tool: { ...edit().tool!, status: "completed", preview: { kind: "write", path: "/r/a.md", contentOnly: true, lines: [{ kind: "context", text: "hello" }] } } };
  show([written]);
  expect(box.querySelector("[data-edit-card]")!.textContent).toContain("1 line");
  expect(box.querySelector("[data-edit-card]")!.textContent).not.toContain("1 lines");
});

it("says when a command is longer than what it shows", () => {
  const command = `make\n${"echo ok\n".repeat(30)}rm -rf /`;
  show([{ ...run("r"), text: command, tool: { ...run("r").tool!, title: command, command }, approval: { requestId: 9 } }]);
  const card = box.querySelector("[data-ask-card]")!;
  expect(card.textContent).not.toContain("rm -rf /");
  act(() => [...card.querySelectorAll("button")].find((button) => button.textContent === "Show all 32 lines")!.click());
  expect(card.textContent).toContain("rm -rf /");
});

it("does not call a command failed that never ran, or that you stopped", () => {
  const ended = (tool: object, approval?: object): Block => ({ ...run("r"), ...(approval ? { approval: { requestId: 3, ...approval } } : {}), tool: { ...run("r").tool!, ...tool } });
  const word = () => box.querySelector("[data-command-card]")!.textContent;
  show([ended({ status: "cancelled" }, { decided: "cancelled" })]);
  expect(word()).toContain("not run");
  show([ended({ status: "cancelled" }, { decided: "allow" })]);
  expect(word()).toContain("stopped");
  show([ended({ status: "failed" })]);
  expect(word()).toContain("failed");
  show([ended({ status: "failed" }, { decided: "deny" })]);
  expect(word()).toContain("declined");
});

describe("a file written over", () => {
  const write = (id: string, extra: object = {}): Block => ({
    id, role: "tool", text: "Write a.py", approval: { requestId: 7 },
    tool: { callId: id, title: "Write a.py", kind: "write", status: "pending", preview: { kind: "write", path: "a.py", contentOnly: true, lines: ["one", "2"].map((text, at) => ({ number: at + 1, kind: "context" as const, text })) } },
    ...extra,
  });
  it("is asked for as the change it makes, and keeps it once the file is new", async () => {
    readTextFile.mockResolvedValueOnce("one\ntwo\n");
    await act(async () => show([write("over")]));
    expect(readTextFile).toHaveBeenCalledWith("/r/a.py");
    const card = box.querySelector("[data-ask-card]")!;
    expect(card.textContent).toContain("Codex wants to change a file");
    expect([...card.querySelectorAll("[data-diff-lines] .whitespace-pre")].map((line) => line.textContent)).toEqual(["one", "-two", "+2"]);
    readTextFile.mockResolvedValue("one\n2\n");
    await act(async () => show([write("over", { approval: { requestId: 7, decided: "allow" } })]));
    expect(box.querySelector("[data-edit-card]")!.textContent).toContain("+1-1");
  });
  it("is asked for as a new file when there is none", async () => {
    readTextFile.mockRejectedValueOnce("No such file");
    await act(async () => show([write("new")]));
    const card = box.querySelector("[data-ask-card]")!;
    expect(card.textContent).toContain("Codex wants to write a file");
    expect(card.textContent).toContain("2");
  });
});
