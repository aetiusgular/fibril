import { expect, test, type Page } from "@playwright/test";

type Page_ = { asked: unknown[][]; setSession: (more: object) => void; showInShell: () => void; setReplayBlocks: (blocks: object[], busy: boolean) => void };
const asked = (page: Page) => page.evaluate(() => (window as unknown as Page_).asked.splice(0));
const message = (id: string, text: string, more = {}) => ({ id, text, attachments: [], ...more });

async function working(page: Page, more: object) {
  await page.goto("/tests/browser/session-pane.html");
  await page.waitForFunction(() => "setSession" in window);
  await page.evaluate((more) => {
    const fixture = window as unknown as Page_;
    fixture.setReplayBlocks([
      { id: "u", role: "user", text: "Run four commands", startedAt: Date.now() - 21_000 },
      { id: "t", role: "tool", text: "Sleep", tool: { title: "Sleep", kind: "execute", status: "in_progress" }, streaming: true },
    ], true);
    fixture.showInShell();
    fixture.setSession(more);
  }, more);
}

test("a waiting message stands in the chat, and can be sent now, changed and discarded", async ({ page }) => {
  await working(page, { queuedMessages: [message("a", "What is 2+2?"), message("b", "And 3+3?")], queueStatus: "active" });
  const bubbles = page.locator("[data-waiting-message]");
  await expect(bubbles).toHaveCount(2);
  await expect(page.locator("[data-transcript-content]")).toContainText("What is 2+2?");
  await expect(page.locator("textarea.composer-field")).toHaveAttribute("placeholder", "Reply");
  const step = await page.getByText("Sleep", { exact: false }).first().boundingBox();
  expect((await bubbles.first().boundingBox())!.y).toBeGreaterThan(step!.y);

  await bubbles.first().getByLabel("Send now").click();
  expect(await asked(page)).toEqual([["now", "a"]]);

  await bubbles.first().hover();
  await bubbles.first().getByLabel("Edit waiting message").click();
  await page.getByRole("textbox", { name: "Edit waiting message" }).fill("What is 2+3?");
  await page.keyboard.press("Enter");
  expect(await asked(page)).toEqual([["editing", "a", true], ["edit", "a", "What is 2+3?"]]);
  await expect(page.locator("textarea.composer-field")).toBeFocused();

  await bubbles.last().hover();
  await bubbles.last().getByLabel("Edit waiting message").click();
  await page.keyboard.press("Escape");
  expect(await asked(page)).toEqual([["editing", "b", true], ["editing", "b", false]]);
  await bubbles.last().hover();
  await bubbles.last().getByLabel("Discard waiting message").click();
  expect(await asked(page)).toEqual([["discard", "b"]]);
});

test("the keyboard reaches them from an empty message box", async ({ page }) => {
  await working(page, { queuedMessages: [message("a", "One"), message("b", "Two")], queueStatus: "active" });
  const box = page.locator("textarea.composer-field");
  await box.focus();
  await page.keyboard.press("Control+Enter");
  await page.keyboard.press("ArrowUp");
  await expect(page.locator('[data-waiting-message="b"]')).toBeFocused();
  await page.keyboard.press("ArrowUp");
  await page.keyboard.press("Control+Enter");
  expect(await asked(page)).toEqual([["now", "b"], ["now", "a"]]);
  await expect(box).toBeFocused();
  await box.fill("text");
  await page.keyboard.press("ArrowUp");
  await expect(box).toBeFocused();
});

test("says why one was not sent, and goes on", async ({ page }) => {
  await working(page, { busy: false, queuedMessages: [message("a", "One")], queueStatus: "paused" });
  const waiting = page.locator("[data-waiting-messages]");
  await expect(waiting).toContainText("Not sent, because the agent was stopped");
  await expect(waiting.getByLabel("Send now")).toHaveCount(0);
  await waiting.getByRole("button", { name: "Send", exact: true }).click();
  expect(await asked(page)).toEqual([["resume"]]);
  await page.evaluate((queuedMessages) => (window as unknown as Page_).setSession({ queuedMessages, queueStatus: "paused" }), [message("a", "One", { error: "The disk is full." })]);
  await expect(waiting.getByRole("alert")).toHaveText("The disk is full.");
  await expect(waiting.getByRole("button", { name: "Retry" })).toBeVisible();
});

test("the working line counts the agents at work", async ({ page }) => {
  const agent = (id: string, status = "running") => ({ id, kind: "subagent", title: id, status, stoppable: false, source: "harness" });
  await working(page, { backgroundItems: [agent("1"), agent("2"), agent("3")] });
  const clock = page.locator("[data-turn-clock]");
  await expect(clock).toContainText(/for \d+s · 3 agents/);
  await page.evaluate((backgroundItems) => (window as unknown as Page_).setSession({ backgroundItems }), [agent("1")]);
  await expect(clock).toContainText(/· 1 agent( |$)/);
  await page.evaluate(() => (window as unknown as Page_).setSession({}));
  await expect(clock).toHaveCount(0);
});
