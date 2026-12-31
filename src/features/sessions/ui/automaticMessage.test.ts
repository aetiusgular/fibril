// @vitest-environment happy-dom
import { act, createElement, type ReactElement } from "react";
import { createRoot, type Root } from "react-dom/client";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { conversationRecap } from "../../conversation-export/model/exportMarkdown";
import type { Block } from "../model/session";
import { AgentTranscript } from "./AgentTranscript";
import { WaitingBubbles } from "./WaitingBubbles";

let container: HTMLDivElement;
let root: Root;
beforeEach(() => {
  vi.stubGlobal("IS_REACT_ACT_ENVIRONMENT", true);
  container = document.body.appendChild(document.createElement("div"));
  root = createRoot(container);
});
afterEach(() => {
  act(() => root.unmount());
  container.remove();
  vi.unstubAllGlobals();
});
const show = (element: ReactElement) => act(() => root.render(element));

const blocks: Block[] = [
  { id: "mine", role: "user", text: "Work on it" },
  { id: "a", role: "assistant", text: "Done." },
  { id: "news", role: "user", text: "Lane 2 is done", automatic: true },
];

describe("a message that a program sent", () => {
  it("stands in the chat as automatic, and the person's own does not", () => {
    show(createElement(AgentTranscript, { blocks, busy: false }));
    const row = (id: string) => container.querySelector(`[data-prompt-anchor="${id}"]`)!;
    expect(row("news").textContent).toContain("Automatic message");
    expect(row("news").querySelector("[data-automatic]")).not.toBeNull();
    expect(row("mine").textContent).not.toContain("Automatic message");
  });

  it("is named so while it waits", () => {
    const nothing = () => {};
    show(createElement(WaitingBubbles, {
      messages: [{ id: "1", text: "Lane 2 is done", attachments: [], automatic: true }, { id: "2", text: "Mine", attachments: [] }],
      onDelete: nothing, onEdit: nothing, onEditingChange: nothing, onSendNow: nothing, onResume: nothing, onLeave: nothing,
    }));
    const [automatic, mine] = container.querySelectorAll("[data-waiting-message]");
    expect(automatic.textContent).toContain("Automatic message");
    expect(mine.textContent).not.toContain("Automatic message");
  });

  it("says that it waits for a plan, and the person's own does not", () => {
    const nothing = () => {};
    show(createElement(WaitingBubbles, {
      messages: [{ id: "1", text: "Lane 2 is done", attachments: [], automatic: true }, { id: "2", text: "Mine", attachments: [] }], planWaits: true,
      onDelete: nothing, onEdit: nothing, onEditingChange: nothing, onSendNow: nothing, onResume: nothing, onLeave: nothing,
    }));
    const [automatic, mine] = container.querySelectorAll("[data-waiting-message]");
    expect(automatic.textContent).toContain("Waits until you decide on the plan");
    expect(mine.textContent).not.toContain("plan");
  });

  it("is not said to be the person's to an agent that lost the conversation", () => {
    const recap = conversationRecap({ harness: "codex", blocks });
    expect(recap).toMatch(/## You\n\nWork on it/);
    expect(recap).toMatch(/## Automatic message\n\nLane 2 is done/);
  });
});
