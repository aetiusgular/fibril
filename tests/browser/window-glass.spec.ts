import { expect, test, type Page } from "@playwright/test";

/** What a see-through window looks like, or a solid one. */
async function open(page: Page, opacity: number) {
  await page.goto("/tests/browser/workspace-performance.html");
  await page.waitForSelector("[data-deck]");
  await dress(page, opacity);
}
const dress = (page: Page, opacity: number) => page.evaluate((opacity) => {
  const root = document.documentElement;
  root.classList.add("layout-chat", "layout-inset");
  root.classList.toggle("has-native-glass", opacity < 1);
  root.style.setProperty("--sidebar-opacity", String(opacity));
}, opacity);

/** How much of the desktop each point of the window hides, going by the backgrounds on it. */
const cover = (page: Page) => page.evaluate(() => {
  const paint = document.createElement("canvas").getContext("2d", { willReadFrequently: true })!;
  const alphaOf = (color: string) => { paint.clearRect(0, 0, 1, 1); paint.fillStyle = color; paint.fillRect(0, 0, 1, 1); return paint.getImageData(0, 0, 1, 1).data[3] / 255; };
  const points: { hides: number; by: string }[] = [];
  for (let x = 6; x < innerWidth; x += 24) for (let y = 6; y < innerHeight; y += 24) {
    let through = 1;
    let by = "";
    for (const element of document.elementsFromPoint(x, y)) {
      const alpha = alphaOf(getComputedStyle(element).backgroundColor);
      through *= 1 - alpha;
      if (alpha > 0.3 && !by) by = `${element.tagName.toLowerCase()}.${element.getAttribute("class") ?? ""}`.slice(0, 120);
    }
    points.push({ hides: 1 - through, by });
  }
  return points;
});

/** Buttons and marks may be solid; no pane, page or bar may. */
async function expectSeeThrough(page: Page, name: string) {
  await expect.poll(async () => {
    const points = await cover(page);
    const solid = points.filter((point) => point.hides > 0.86);
    return solid.length / points.length < 0.01 ? "see-through" : `solid: ${[...new Set(solid.map((point) => point.by))].slice(0, 4).join(" | ")}`;
  }, { message: name }).toBe("see-through");
}

const fromPicker = async (page: Page, name: string) => {
  await page.keyboard.press("Control+p");
  await page.getByRole("textbox", { name: "Go to File", exact: true }).fill(`>${name}`);
  await page.getByRole("option", { name: new RegExp(name) }).first().click();
};
const pages: Record<string, (page: Page) => Promise<void>> = {
  Agents: (page) => page.locator("[data-chat-sidebar]").getByRole("button", { name: /^Agents/ }).click(),
  Artifacts: (page) => page.locator("[data-chat-sidebar]").getByRole("button", { name: /^Artifacts/ }).click(),
  Scheduled: (page) => page.locator("[data-chat-sidebar]").getByRole("button", { name: /^Scheduled/ }).click(),
  Search: (page) => page.locator("[data-chat-sidebar]").getByRole("button", { name: /^Search/ }).click(),
  "a project": (page) => page.locator("[data-chat-sidebar]").getByRole("button", { name: "project", exact: true }).click(),
  Inbox: (page) => fromPicker(page, "Inbox"),
  Notes: (page) => fromPicker(page, "Notes"),
};

test("a lowered opacity covers the chat, the right panel and the terminal alike", async ({ page }) => {
  await open(page, 0.3);
  await page.getByRole("button", { name: "Show side panel" }).first().click();
  await page.getByRole("button", { name: "Toggle terminal panel" }).first().click();
  await expectSeeThrough(page, "chat with both panels");
  const shares = (await cover(page)).map((point) => point.hides).sort((a, b) => a - b);
  // One tint for all of it: what lies on the page adds only a light wash (12% of what still shows).
  expect(shares[Math.floor(shares.length * 0.98)] - shares[0]).toBeLessThan(0.12);
});

for (const [name, go] of Object.entries(pages)) {
  test(`a lowered opacity covers ${name}`, async ({ page }) => {
    await open(page, 0.3);
    await go(page);
    await expectSeeThrough(page, name);
  });
}

test("the slider's number is what the window hides, on light colors too", async ({ page }) => {
  for (const light of [false, true]) {
    await open(page, 0.15);
    await page.evaluate((light) => document.documentElement.classList.toggle("theme-light", light), light);
    const least = async () => Math.min(...(await cover(page)).map((point) => point.hides));
    await expect.poll(least).toBeLessThan(0.2);
    expect(await least()).toBeGreaterThan(0.13);
  }
});

test("menus and Settings stay solid over it", async ({ page }) => {
  await open(page, 0.3);
  await page.getByRole("button", { name: /^New tab/ }).first().click();
  const solidAt = (selector: string) => page.evaluate((selector) => {
    const box = document.querySelector(selector)!.getBoundingClientRect();
    const element = document.elementFromPoint(box.left + box.width / 2, box.top + 6)!;
    let node: Element | null = element;
    while (node) {
      const color = getComputedStyle(node).backgroundColor;
      if (/^rgb\(/.test(color)) return true;
      if (node.matches(selector)) return false;
      node = node.parentElement;
    }
    return false;
  }, selector);
  await expect(page.locator("[data-plus-menu]")).toBeVisible();
  expect(await solidAt("[data-plus-menu]")).toBe(true);
  await page.keyboard.press("Escape");
  await page.locator("[data-chat-sidebar]").getByRole("button", { name: /^Settings/ }).click();
  await expect(page.getByRole("dialog", { name: "Settings" })).toBeVisible();
  expect(await solidAt('[role="dialog"][aria-label="Settings"]')).toBe(true);
});

test("at full opacity nothing shows through", async ({ page }) => {
  await open(page, 1);
  await page.getByRole("button", { name: "Show side panel" }).first().click();
  await expect.poll(async () => (await cover(page)).filter((point) => point.hides < 0.999).length).toBe(0);
});

test("quiet text gets lighter as more shows through", async ({ page }) => {
  await open(page, 1);
  const label = page.locator("[data-chat-sidebar]").getByRole("heading", { name: "Projects" });
  const lightness = () => label.evaluate((element) => {
    const paint = document.createElement("canvas").getContext("2d")!;
    paint.fillStyle = getComputedStyle(element).color;
    paint.fillRect(0, 0, 1, 1);
    const [red, green, blue] = paint.getImageData(0, 0, 1, 1).data;
    return (red + green + blue) / 3;
  });
  const solid = await lightness();
  await dress(page, 0.2);
  expect(await lightness()).toBeGreaterThan(solid + 20);
});

test("the open inbox source keeps its name inside its tab", async ({ page }) => {
  await open(page, 1);
  await pages.Inbox(page);
  const tab = page.getByRole("tablist", { name: "Inbox source" }).getByRole("tab", { selected: true });
  await expect(tab).toBeVisible();
  expect(await tab.evaluate((element) => {
    const text = element.querySelector("span > span")!.getBoundingClientRect();
    const box = element.getBoundingClientRect();
    return text.right <= box.right && text.left >= box.left;
  })).toBe(true);
});
