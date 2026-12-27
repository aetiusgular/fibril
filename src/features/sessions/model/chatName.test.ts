import { describe, expect, it } from "vitest";
import {
  awaitsTitle,
  formatSessionTitle,
  newSession,
  removeSessionDraft,
  retargetSessionToProject,
  titleForHarness,
  titleFromPrompt,
  type Block,
  type Session,
} from "./session";
import { shouldGenerateSessionTitle } from "./sessionTitle";

const TEXT = "why does the report come out empty";
const draft = { id: "d1", role: "user", text: TEXT, draft: true } as Block;

/** A new chat with a saved draft, titled as saving one titles it. */
const withDraft = (title = titleFromPrompt(TEXT, "codex")): Session => ({
  ...newSession("codex", "/repo/a"),
  title,
  blocks: [draft],
});
/** What the first message is sent from: the chat without the draft that goes out. */
const sending = (session: Session): Session => ({ ...session, blocks: [] });
const NAMED = formatSessionTitle("codex", "Empty report");

describe("the name the person gave a chat before its first message", () => {
  it("stays when its saved draft is sent, and no title is asked for", () => {
    const placeholder = awaitsTitle(sending(withDraft(NAMED)), draft);
    expect(placeholder).toBe(false);
    expect(shouldGenerateSessionTitle(true, placeholder)).toBe(false);
  });

  it("stays when another agent is picked", () => {
    const left = removeSessionDraft(withDraft(NAMED), draft.id)!;
    expect(left.blocks).toEqual([]);
    expect(titleForHarness(left, "claude")).toBe("claude · Empty report");
    expect(titleForHarness(left, "codex")).toBe(NAMED);
  });

  it("stays when the chat moves to a project", () => {
    const left = removeSessionDraft(withDraft(NAMED), draft.id)!;
    expect(retargetSessionToProject(left, "/repo/b").title).toBe(NAMED);
  });
});

describe("a chat that nobody named", () => {
  it("gets a title with its first message, also when that was a draft", () => {
    expect(awaitsTitle(newSession("codex", "/repo/a"))).toBe(true);
    expect(awaitsTitle(sending(withDraft()), draft)).toBe(true);
  });

  it("gets one too when another agent was picked after the draft was saved", () => {
    const saved = withDraft();
    const moved = { ...saved, harness: "claude" as const, title: titleForHarness(saved, "claude") };
    expect(moved.title).toBe(titleFromPrompt(TEXT, "claude"));
    expect(awaitsTitle(sending(moved), draft)).toBe(true);
  });

  it("has the plain name of the agent it is given to", () => {
    const blank = newSession("codex", "/repo/a");
    expect(titleForHarness(blank, "claude")).toBe("claude");
    expect(retargetSessionToProject(blank, "/repo/b").title).toBe("codex");
    // A line of the app's own is no message.
    const told = { ...blank, blocks: [{ id: "s1", role: "system", text: "not connected" } as Block] };
    expect(retargetSessionToProject(told, "/repo/b").title).toBe("codex");
  });
});
