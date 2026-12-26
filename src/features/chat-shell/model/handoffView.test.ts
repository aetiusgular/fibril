import { afterEach, describe, expect, it } from "vitest";
import { newSession, type Block, type Session } from "../../sessions/model/session";
import { resetHarnessModelOverlays, setHarnessModels, type AgentModel } from "../../sessions/model/models";
import { handoffNotice, handoffSides, recapRows } from "./handoffView";

const model = (id: string, name: string, place: AgentModel["place"]) => ({ id, name, harness: "pi", place }) as AgentModel;
const asked = (text: string, harness: "pi" | "claude", id: string, name: string): Block => ({ id: text, role: "user", text, turnModel: { harness, id, name } });
const chat = (blocks: Block[], over: Partial<Session>): Session => ({ ...newSession("pi", "/repo", "pi:rig/qwen"), blocks, ...over });

describe("before a message goes to somebody new", () => {
  afterEach(() => resetHarnessModelOverlays());
  const catalog = () => setHarnessModels("pi", [model("pi:rig/qwen", "Qwen4 35B", "network"), model("pi:rig/nano", "Mistral 5 Nano", "network"), model("pi:cloud/big", "Big", "hosted")]);

  it("warns when a local chat is about to reach a company, and says what goes", () => {
    catalog();
    const edit: Block = { id: "e", role: "tool", text: "Edit a.py", tool: { callId: "1", kind: "edit", title: "Edit a.py", status: "completed", preview: { kind: "write", path: "/repo/a.py" } } };
    const going = (recapOnly?: boolean) => handoffNotice(chat([asked("Fix it", "pi", "pi:rig/qwen", "Qwen4 35B"), edit], {
      harness: "claude", model: "claude:opus-5", pendingSwitch: { from: "pi", fromModel: "pi:rig/qwen", fromSettings: {}, recapOnly },
    }));
    expect(going()).toMatchObject({
      title: "Your next message goes to Claude Code", leaves: true, goes: "history",
      detail: "This chat has been local so far. Its messages and steps go to Anthropic. It can read all of the chat.",
    });
    expect(going()?.recap).toContain("#1 Person: Fix it");
    // The person's choice for a chat that should not leave their machines whole.
    const notice = going(true);
    expect(notice).toMatchObject({
      goes: "recap",
      title: "Your next message goes to Claude Code", leaves: true, back: { harness: "pi", model: "pi:rig/qwen" },
      detail: "This chat has been local so far. A recap and 1 file name go to Anthropic.",
    });
    expect(notice?.recap).toContain("a.py");
  });

  it("warns for a hosted model inside the same harness, where everything goes", () => {
    catalog();
    const notice = handoffNotice(chat([asked("Hi", "pi", "pi:rig/qwen", "Qwen4 35B")], { model: "pi:cloud/big" }));
    expect(notice).toMatchObject({ title: "Your next message goes to Big", leaves: true, back: { harness: "pi", model: "pi:rig/qwen" } });
    expect(notice?.detail).toContain("All of it");
  });

  it("says nothing between two local models, in a new chat, or once a chat is hosted", () => {
    catalog();
    expect(handoffNotice(chat([asked("Hi", "pi", "pi:rig/qwen", "Qwen4 35B")], { model: "pi:rig/nano" }))).toBeNull();
    expect(handoffNotice(chat([], { model: "pi:cloud/big" }))).toBeNull();
    expect(handoffNotice(chat([asked("Hi", "pi", "pi:cloud/big", "Big")], { model: "pi:cloud/big" }))).toBeNull();
  });
});

describe("a handoff in the chat", () => {
  it("names the models on both sides", () => {
    const divider: Block = { id: "h", role: "handoff", text: "x", handoff: { from: "pi", to: "claude", status: "ready" } };
    const blocks = [asked("One", "pi", "pi:rig/qwen", "Qwen4 35B"), divider, asked("Two", "claude", "claude:opus-5", "Opus 5")];
    expect(handoffSides(blocks, divider)).toMatchObject({ from: "Pi, Qwen4 35B", to: "Claude Code, Opus 5", toPlace: "hosted" });
  });

  it("names one side when the same agent starts over from a recap", () => {
    setHarnessModels("pi", [model("pi:rig/qwen", "Qwen4 35B", "network")]);
    const divider: Block = { id: "f", role: "handoff", text: "x", handoff: { from: "pi", to: "pi", status: "ready" } };
    const before = [asked("One", "pi", "pi:rig/qwen", "Qwen4 35B"), divider];
    expect(handoffSides(before, divider)).toMatchObject({ same: true, to: "Pi, Qwen4 35B", toPlace: "network" });
    // The model it is answered with counts, once it has been asked something.
    const later = [...before, asked("Two", "pi", "pi:cloud/big", "Big")];
    expect(handoffSides(later, divider)).toMatchObject({ same: true, to: "Pi, Big" });
    resetHarnessModelOverlays();
  });

  it("reads the recap's headings as rows", () => {
    expect(recapRows("## Session so far\nUser: hi\n\n## Files edited in this session\n- a.py\n- b.py")).toEqual([
      { label: "So far", text: "User: hi" },
      { label: "Files", text: "- a.py\n- b.py" },
    ]);
    expect(recapRows("Just words")).toEqual([{ label: "Recap", text: "Just words" }]);
  });
});
