// @vitest-environment happy-dom
import { act, createElement, type ComponentProps } from "react";
import { createRoot, type Root } from "react-dom/client";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { newSession, type Block } from "../model/session";
import { ApprovalToasts } from "./ApprovalToasts";

type Notice = ComponentProps<typeof ApprovalToasts>["notices"][number];
const onApproval = vi.fn();
const onFocusSession = vi.fn();
let container: HTMLDivElement;
let root: Root;

beforeEach(() => {
  vi.stubGlobal("IS_REACT_ACT_ENVIRONMENT", true);
  localStorage.clear();
  onApproval.mockClear();
  onFocusSession.mockClear();
  container = document.createElement("div");
  document.body.append(container);
  root = createRoot(container);
});
afterEach(() => {
  act(() => root.unmount());
  container.remove();
  vi.unstubAllGlobals();
});

function show(tool: Block["tool"], over: Partial<Notice> = {}, cwd = "/work/gate-kit") {
  const session = { ...newSession("pi", cwd), id: "s1", title: "Second opinion" };
  const block: Block = { id: "b", role: "tool", text: "", tool, approval: { requestId: 7 } };
  const notice: Notice = { sessionId: "s1", requestId: 7, label: "List gate-kit", kind: "approval", block, session, ...over };
  act(() => root.render(createElement(ApprovalToasts, { notices: [notice], onApproval, onFocusSession, chat: true })));
  return document.querySelector<HTMLElement>(".approval-toast");
}
const press = (name: string) =>
  act(() => [...document.querySelectorAll<HTMLButtonElement>(".approval-toast button")].find((button) => button.textContent === name)!.click());

describe("the floating card of the chat layout", () => {
  it("shows the command itself, not a summary of it", () => {
    const card = show({ title: "List gate-kit", kind: "execute", command: "ls -la /work/gate-kit" })!;
    expect(card.textContent).toContain("Pi wants to run a command");
    expect(card.textContent).toContain("ls -la /work/gate-kit");
    expect(card.textContent).not.toContain("List gate-kit");
    press("Allow once");
    expect(onApproval).toHaveBeenCalledWith("s1", 7, "allow");
    press("Second opinion");
    expect(onFocusSession).toHaveBeenCalledWith("s1");
  });
  it("shows what a file will hold before it is written", () => {
    const card = show({ title: "Write", kind: "edit", preview: { kind: "write", path: "/work/gate-kit/a.md", contentOnly: true, lines: [{ kind: "add", text: "one line" }] } })!;
    expect(card.textContent).toContain("Pi wants to write a file");
    expect(card.textContent).toContain("one line");
  });
  it("leads to the chat for a question that only you may answer", () => {
    const block: Block = {
      id: "b",
      role: "tool",
      text: "May this run?",
      tool: { title: "May this run?", kind: "other" },
      approval: { requestId: 7, personOnly: true },
    };
    const card = show(undefined, { block })!;
    expect(card.textContent).toContain("May this run?");
    expect(card.textContent).not.toContain("Allow");
    expect(card.textContent).not.toContain("Deny");
    press("Answer in the chat");
    expect(onFocusSession).toHaveBeenCalledWith("s1");
    expect(onApproval).not.toHaveBeenCalled();
  });
  it("leads to the chat for a question", () => {
    const card = show(undefined, { kind: "question", label: "Which source?", block: undefined })!;
    expect(card.textContent).toContain("Which source?");
    expect(card.textContent).not.toContain("Allow");
    press("Answer");
    expect(onFocusSession).toHaveBeenCalledWith("s1");
  });
  it("can be hidden without an answer, until the chat asks something new", () => {
    const one = { title: "ls", kind: "execute", command: "ls" };
    show(one, { requestId: 70 });
    act(() => document.querySelector<HTMLButtonElement>('.approval-toast [aria-label="Hide"]')!.click());
    expect(document.querySelector(".approval-toast")).toBeNull();
    expect(onApproval).not.toHaveBeenCalled();
    // Going to another chat and back draws the list anew.
    act(() => root.render(createElement(ApprovalToasts, { notices: [], onApproval, onFocusSession, chat: true })));
    expect(show(one, { requestId: 70 })).toBeNull();
    expect(show(one, { requestId: 71 })).not.toBeNull();
  });
  it("shows for a chat without a project too", () => {
    expect(show({ title: "ls", kind: "execute", command: "ls" }, {}, "~")).not.toBeNull();
  });
});
