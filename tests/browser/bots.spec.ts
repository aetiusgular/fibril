import { expect, test, type Page } from "@playwright/test";

const calls = (page: Page, name: string) => page.evaluate((name) => (window as never as { bots: { calls: [string, Record<string, unknown>][] } }).bots.calls.filter(([command]) => command === name).map(([, args]) => args), name);
const said = (page: Page) => page.evaluate(() => (window as never as { bots: { said: unknown[] } }).bots.said);
const states = (page: Page, value: Record<string, string>) => page.evaluate((value) => (window as never as { setStates: (value: unknown) => void }).setStates(value), value);
async function make(page: Page, line = "") {
  await page.getByRole("button", { name: "New bot" }).click();
  const dialog = page.getByRole("dialog", { name: "New bot" });
  await dialog.getByLabel("Name", { exact: true }).fill("Scout");
  await dialog.getByLabel("What it is for").fill("Watch the shop.");
  if (line) await dialog.getByLabel("On a schedule").fill(line);
  await dialog.getByRole("button", { name: "Create bot" }).click();
  return dialog;
}

test("a bot gets a folder, its job, a task, and asks first", async ({ page }) => {
  await page.goto("/tests/browser/bots.html");
  await make(page, "Every weekday at 8:40, tell me what changed");
  await expect(page.locator('[data-bot-row="Scout"]')).toBeVisible();
  expect(await calls(page, "project_folder_create")).toEqual([{ parent: "/home/ada/Fibril/Bots", name: "scout" }]);
  expect(JSON.stringify(await calls(page, "project_context_save"))).toContain("Watch the shop.");
  const saved = JSON.stringify(await calls(page, "automations_upsert"));
  expect(saved).toContain("/home/ada/Fibril/Bots/scout");
  expect(saved).toContain("supervised");
  expect(await said(page)).toEqual([["done", "Scout"]]);
});

test("its chats stand under Bots, and the one that waits opens first", async ({ page }) => {
  await page.goto("/tests/browser/bots.html");
  await make(page);
  const chats = page.getByRole("region", { name: "Chats", exact: true });
  await expect(chats.getByText("Fix the cart")).toBeVisible();
  await expect(chats.getByText("Morning brief")).toHaveCount(0);
  const row = page.locator('[data-bot-row="Scout"]');
  await row.click();
  await states(page, { c2: "needs", c1: "done" });
  await row.click();
  expect((await said(page)).slice(1)).toEqual([["open", "Scout", undefined], ["open", "Scout", "c2"]].map((entry) => entry.map((value) => value)));
});

test("a schedule it cannot read keeps the window open, and so does a full disk", async ({ page }) => {
  await page.goto("/tests/browser/bots.html?fail=project_folder_create");
  await page.getByRole("button", { name: "New bot" }).click();
  const dialog = page.getByRole("dialog", { name: "New bot" });
  await dialog.getByLabel("Name", { exact: true }).fill("Scout");
  await dialog.getByLabel("On a schedule").fill("tell me things");
  await expect(dialog.getByText("Start with when")).toBeVisible();
  await expect(dialog.getByRole("button", { name: "Create bot" })).toBeDisabled();
  await dialog.getByLabel("On a schedule").fill("");
  await dialog.getByRole("button", { name: "Create bot" }).click();
  await expect(dialog.getByRole("alert")).toContainText("The disk is full");
  await expect(page.locator("[data-bot-row]")).toHaveCount(0);
});

test("a task that was not saved does not make a second bot on the next try", async ({ page }) => {
  await page.goto("/tests/browser/bots.html?fail=automations_upsert");
  const dialog = await make(page, "Every day at 9:00, look around");
  await expect(dialog.getByRole("alert")).toContainText("Scout is there, but its task was not saved");
  await dialog.getByRole("button", { name: "Create bot" }).click();
  await expect(dialog.getByRole("alert")).toBeVisible();
  await expect(page.locator("[data-bot-row]")).toHaveCount(1);
});

test("Never ask says what it means", async ({ page }) => {
  await page.goto("/tests/browser/bots.html");
  await page.getByRole("button", { name: "New bot" }).click();
  await expect(page.getByText("It acts without you")).toHaveCount(0);
  await page.getByRole("radio", { name: "Never ask" }).click();
  await expect(page.getByText("It acts without you")).toBeVisible();
});

test("its name and color can be changed", async ({ page }) => {
  await page.goto("/tests/browser/bots.html");
  await make(page);
  await page.locator('[data-bot-row="Scout"]').click({ button: "right" });
  await page.getByRole("menuitem", { name: "Name and color…" }).click();
  await page.getByRole("dialog").getByLabel("Name", { exact: true }).fill("Rex");
  await page.getByRole("button", { name: "Save" }).click();
  await expect(page.locator('[data-bot-row="Rex"]')).toBeVisible();
});

test("on a machine it gets its folder, its chat and its task there", async ({ page }) => {
  await page.goto("/tests/browser/bots.html?machine");
  await page.getByRole("button", { name: "New bot" }).click();
  await expect(page.getByText("It works while Fibril is open.")).toBeVisible();
  await page.getByRole("radio", { name: "oslo" }).click();
  await expect(page.getByText("It goes on when Fibril is closed and this computer is off, as long as oslo is on.")).toBeVisible();
  const dialog = page.getByRole("dialog", { name: "New bot" });
  await expect(dialog.getByText("Big")).toBeVisible();
  await page.keyboard.press("Escape");
  await page.evaluate(() => localStorage.setItem("fibril.runsOn", "oslo"));
  await make(page, "Every day at 9:00, look around");
  await expect(page.locator('[data-bot-row="Scout"]')).toBeVisible();
  await expect(page.locator('[data-bot-row="Scout"]').getByRole("img", { name: /^On oslo/ })).toBeVisible();
  const asked = (await calls(page, "remote_request")) as { method: string; params: Record<string, unknown> }[];
  const chat = asked.find(({ method }) => method === "commands.dispatch")!.params;
  expect(chat).toMatchObject({ type: "create", harness: "pi", model: "pi:big", runtimeMode: "supervised" });
  expect(asked.find(({ method }) => method === "tasks.save")!.params).toMatchObject({ sessionId: chat.sessionId, projectId: "p1" });
  expect(await calls(page, "project_folder_create")).toEqual([]);
  expect(await calls(page, "automations_upsert")).toEqual([]);
});

test("a machine with an older program says what to do", async ({ page }) => {
  await page.goto("/tests/browser/bots.html?machine&old");
  await page.evaluate(() => localStorage.setItem("fibril.runsOn", "oslo"));
  const dialog = await make(page);
  await expect(dialog.getByRole("alert")).toContainText("Update it under Settings, Machines");
  await expect(page.locator("[data-bot-row]")).toHaveCount(0);
  await page.keyboard.press("Escape");
  await expect(dialog).toHaveCount(0);
});
