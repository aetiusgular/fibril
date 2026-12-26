import { expect, test } from "@playwright/test";

test("the plus menu opens its groups beside it, and Escape closes one at a time", async ({ page }) => {
  await page.setViewportSize({ width: 1400, height: 800 });
  await page.goto("/tests/browser/workspace-performance.html");
  await expect(page.locator("[data-deck]")).toBeVisible({ timeout: 30_000 });
  await page.getByRole("button", { name: "Add files or choose a mode" }).first().click();
  const menu = page.locator("[data-plus-menu]");
  const tools = page.getByRole("group", { name: "Tools" });
  const connectors = page.getByRole("dialog", { name: "Connectors" });
  await menu.locator("[data-plus-group=tools]").hover();
  await expect(tools).toBeVisible();
  await tools.getByRole("button", { name: "Connectors" }).click();
  await expect(connectors).toBeVisible();
  const [one, two, three] = await Promise.all([menu, tools, connectors].map((part) => part.boundingBox()));
  expect(two!.x).toBeGreaterThanOrEqual(one!.x + one!.width);
  expect(three!.x).toBeGreaterThanOrEqual(two!.x + two!.width);
  await page.keyboard.press("Escape");
  await expect(connectors).toHaveCount(0);
  await expect(tools).toBeVisible();
  await page.keyboard.press("Escape");
  await expect(tools).toHaveCount(0);
  await expect(menu).toBeVisible();
  await page.keyboard.press("Escape");
  await expect(menu).toHaveCount(0);
});

test("in a low window the plus menu scrolls to its last row", async ({ page }) => {
  await page.setViewportSize({ width: 700, height: 300 });
  await page.goto("/tests/browser/workspace-performance.html");
  await expect(page.locator("[data-deck]")).toBeVisible({ timeout: 30_000 });
  await page.getByRole("button", { name: "Add files or choose a mode" }).first().click();
  const last = page.locator("[data-plus-menu] [data-plus-group=more]");
  await expect(last).not.toBeInViewport();
  await page.locator("[data-plus-menu]").hover();
  await page.mouse.wheel(0, 600);
  await expect(last).toBeInViewport({ ratio: 1 });
});

for (const harness of ["pi", "opencode"]) test(`the plus menu is the same with ${harness}`, async ({ page }) => {
  await page.setViewportSize({ width: 1400, height: 800 });
  const look = async (agent: string) => {
    await page.goto(`/tests/browser/workspace-performance.html?harness=${agent}`);
    await expect(page.locator("[data-deck]")).toBeVisible({ timeout: 30_000 });
    await page.getByRole("button", { name: "Add files or choose a mode" }).first().click();
    const menu = page.locator("[data-plus-menu]");
    await menu.locator("[data-plus-group=tools]").hover();
    const tools = page.getByRole("group", { name: "Tools" });
    await expect(tools).toBeVisible();
    // Where they come to rest, not where they are while they open.
    for (const part of [menu, tools]) await part.evaluate((element) => Promise.all(element.getAnimations().map((animation) => animation.finished)));
    const places = async (part: typeof menu) => part.getByRole("button").evaluateAll((rows) => rows.map((row) => {
      const box = row.getBoundingClientRect();
      return [row.querySelector(".truncate")?.textContent, Math.round(box.x), Math.round(box.height)];
    }));
    return [...await places(menu), ...await places(tools)];
  };
  expect(await look(harness)).toEqual(await look("claude"));
});

test("a side menu that fills in late moves up instead of leaving the window", async ({ page }) => {
  await page.setViewportSize({ width: 1400, height: 640 });
  await page.goto("/tests/browser/workspace-performance.html?harness=pi");
  await expect(page.locator("[data-deck]")).toBeVisible({ timeout: 30_000 });
  await page.getByRole("button", { name: "Add files or choose a mode" }).first().click();
  await page.locator("[data-plus-group=tools]").hover();
  await page.getByRole("group", { name: "Tools" }).getByRole("button", { name: "Plugins" }).click();
  await expect(page.getByText("npm:pi-mcp-adapter")).toBeVisible();
  await expect(page.getByText("Run pi config in a terminal")).toBeInViewport({ ratio: 1 });
});
