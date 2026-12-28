import { expect, test, type Page } from "@playwright/test";

const open = (page: Page, query: string) => page.goto(`/tests/browser/deck-fold.html?${query}`);
const stack = (page: Page, key: string) => page.locator(`[data-project-stack="${key}"]`);
const fold = async (page: Page, tab: string) => {
  await page.locator(`[data-strip-tab="${tab}"]`).click({ button: "right" });
  await page.getByRole("menuitem", { name: "Fold this project" }).click();
};

test("the only project in the bar folds, and its chat stays on screen", async ({ page }) => {
  await open(page, "tabs=aaa&active=1");
  await fold(page, "t1");
  await expect(stack(page, "a")).toContainText("Chat 1");
  await expect(stack(page, "a").locator("[data-stack-count]")).toHaveText("3");
  await expect(stack(page, "a")).toHaveAttribute("aria-current", "true");
  await expect(page.locator("[data-strip-tab]")).toHaveCount(0);
  await expect(page.getByText("On screen: t1")).toBeVisible();
  await stack(page, "a").click();
  await expect(page.locator("[data-strip-tab]")).toHaveCount(3);
  await expect(page.getByText("On screen: t1")).toBeVisible();
});

test("the project on screen folds beside another one, without leaving its chat", async ({ page }) => {
  await open(page, "tabs=aab&active=0");
  await fold(page, "t0");
  await expect(stack(page, "a")).toContainText("Chat 0");
  await expect(page.getByText("On screen: t0")).toBeVisible();
  await expect(page.locator('[data-strip-tab="t2"]')).toBeVisible();
  // The menu of the stack opens it again.
  await stack(page, "a").click({ button: "right" });
  await page.getByRole("menuitem", { name: "Unfold this project" }).click();
  await expect(page.locator("[data-strip-tab]")).toHaveCount(3);
});

test("Alt and a click fold a project too", async ({ page }) => {
  await open(page, "tabs=aab&active=0");
  await page.locator('[data-strip-tab="t1"]').click({ modifiers: ["Alt"] });
  await expect(stack(page, "a")).toBeVisible();
  await expect(page.getByText("On screen: t0")).toBeVisible();
});

test("going to a chat of a folded project opens the project", async ({ page }) => {
  await open(page, "tabs=aab&active=2&folded=a");
  await expect(stack(page, "a")).toBeVisible();
  await page.getByRole("button", { name: "Sidebar t0" }).click();
  await expect(page.locator('[data-strip-tab="t0"]')).toBeVisible();
  await expect(page.getByText("On screen: t0")).toBeVisible();
});

test("a project that was folded at the start stays so with its chat on screen", async ({ page }) => {
  await open(page, "tabs=aab&active=0&folded=a");
  await expect(stack(page, "a")).toContainText("Chat 0");
});

test("a dot after the count says that another chat in the stack finished", async ({ page }) => {
  await open(page, "tabs=aaab&active=3&folded=a&states=working,done,idle,idle");
  await expect(stack(page, "a")).toContainText("Chat 0");
  await expect(stack(page, "a").locator("[data-stack-done]")).toBeVisible();
  await open(page, "tabs=aaab&active=3&folded=a&states=idle,done,idle,idle");
  await expect(stack(page, "a")).toContainText("Chat 1");
  await expect(stack(page, "a").locator("[data-stack-done]")).toHaveCount(0);
});
