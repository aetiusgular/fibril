import { expect, test } from "@playwright/test";

test.use({ viewport: { width: 1180, height: 800 } });

test("a task is made with the button and the form alone, and stands under the project", async ({ page }) => {
  await page.goto("/tests/browser/task-form.html");
  await page.getByRole("button", { name: "New task" }).click();
  const form = page.getByRole("dialog", { name: "New scheduled task" });
  await expect(form.getByLabel("Name", { exact: true })).toBeFocused();
  await form.getByLabel("Instructions").fill("Check that main is green.\nTell me what broke.");
  await form.getByLabel("How often").selectOption("weekly");
  await form.getByLabel("Day", { exact: true }).selectOption("5");
  await form.getByLabel("Time", { exact: true }).fill("08:40");
  await form.getByRole("radio", { name: "oslo" }).click();
  await expect(form.getByLabel("Folder on oslo")).toHaveValue("/home/ada/shop");
  await form.getByRole("button", { name: "Advanced settings" }).click();
  await form.getByRole("switch", { name: "Go on by itself" }).click();
  // The button stays in sight however long the form is, and nothing sticks out at the side.
  await expect(form.getByRole("button", { name: "Create" })).toBeInViewport({ ratio: 1 });
  expect(await form.evaluate((node) => [...node.querySelectorAll("*")].every((one) => one.getBoundingClientRect().right <= node.getBoundingClientRect().right + 1))).toBe(true);
  await form.getByRole("button", { name: "Create" }).click();
  await expect(form).toBeHidden();
  await expect(page.locator("[data-scheduled-task]")).toContainText("Check that main is green");
  await expect(page.locator("[data-scheduled-task]")).toContainText("on oslo");
  const saved = await page.evaluate(() => (window as unknown as { played: [string, object][] }).played.find(([method]) => method === "tasks.save")![1]);
  expect(saved).toMatchObject({ projectId: "p1", model: "pi:big", byItself: { limit: true, restart: true }, trigger: { scheduleKind: "weekly", dayOfWeek: 5, time: "08:40" } });
});

test("Escape closes an open menu first and then the form", async ({ page }) => {
  await page.goto("/tests/browser/task-form.html");
  await page.getByRole("button", { name: "New task" }).click();
  const form = page.getByRole("dialog", { name: "New scheduled task" });
  await form.locator("[data-harness-menu]").click();
  await page.keyboard.press("Escape");
  await expect(form).toBeVisible();
  await form.getByLabel("Instructions").focus();
  await page.keyboard.press("Escape");
  await expect(form).toBeHidden();
});

test("without any project there is still a task to make", async ({ page }) => {
  await page.goto("/tests/browser/task-form.html?all");
  await page.getByRole("button", { name: "New task" }).click();
  const form = page.getByRole("dialog", { name: "New scheduled task" });
  await expect(form.getByLabel("Project")).toHaveValue("");
  await form.getByLabel("Instructions").fill("Read the news");
  await form.getByRole("button", { name: "Create" }).click();
  await expect(form).toBeHidden();
  const saved = await page.evaluate(() => (window as unknown as { played: [string, { automation: object }][] }).played.find(([method]) => method === "automations_upsert")![1]);
  expect(JSON.stringify(saved)).toContain("/app/chats/");
});
