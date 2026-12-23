import { expect, it } from "vitest";
import { focusPaneIn, newEditorWorkspaceTab, newFileTab, newTab } from "./layout";

it("takes focus only for a pane the tab holds", () => {
  const chat = newTab("chat-1");
  const page = newEditorWorkspaceTab(newFileTab("/repo/README.md", "/repo"));
  const late = page.editorPanes[0]!.id;
  // The page hides as the chat opens, and its focus event arrives after that.
  expect(focusPaneIn(chat, late)).toBe(chat);
  expect(focusPaneIn({ ...chat, diffFocused: true }, "chat-1")).toMatchObject({ focusedId: "chat-1", diffFocused: false });
  expect(focusPaneIn(page, late)).toBe(page);
});
