import { expect, it } from "vitest";
import { deckPanes, dropDeckTab, focusedPane, newDeck, selectDeckTab, showAgentPage, syncDeck } from "./deck";

const panes = (deck: ReturnType<typeof newDeck>) => deckPanes(deck.root).map((pane) => `${pane.tabIds.map((id) => (id === pane.activeId ? `[${id}]` : id)).join(" ")}${pane.id === deck.focusedId ? "*" : ""}`);

it("opens beside the chat on screen, and you stay where you are", () => {
  const deck = showAgentPage(newDeck(["chat", "notes"], "chat"), "page", "chat");
  expect(panes(deck)).toEqual(["[chat] notes*", "[page]"]);
  // The app's own list of tabs agrees with it.
  expect(panes(syncDeck(deck, ["chat", "page", "notes"], "chat"))).toEqual(["[chat] notes*", "[page]"]);
});

it("takes the next pane when there is one", () => {
  const two = dropDeckTab(newDeck(["chat", "file"], "chat"), "file", focusedPane(newDeck(["x"])).id, "right");
  const split = dropDeckTab(two, "file", focusedPane(two).id, "right");
  const deck = showAgentPage(selectDeckTab(split, "chat"), "page", "chat");
  expect(panes(deck)).toEqual(["[chat]*", "file [page]"]);
});

it("waits behind a chat that is not on screen", () => {
  const deck = showAgentPage(newDeck(["chat", "other"], "other"), "page", "chat");
  expect(panes(deck)).toEqual(["chat page [other]*"]);
});

it("moves nothing for a chat without a tab here", () => {
  const deck = newDeck(["other"], "other");
  expect(showAgentPage(deck, "page", "gone")).toBe(deck);
});

it("does not cover the tab you use, when the chat runs in another pane", () => {
  const split = dropDeckTab(newDeck(["chat", "mine", "more"], "mine"), "mine", focusedPane(newDeck(["y"])).id, "right");
  const at = focusedPane(split).id;
  const two = dropDeckTab(split, "mine", at, "right");
  // The chat is on the left, and you type on the right.
  const deck = showAgentPage(selectDeckTab(selectDeckTab(two, "chat"), "mine"), "page", "chat");
  expect(panes(deck)).toEqual(["[chat] more", "[mine] page*"]);
});
