import { expect, test } from "@playwright/test";

/** Buttons whose words do not fit in them, or that stick out of the card. */
const broken = () => {
  const card = document.querySelector("[data-ask-card]")!;
  const edge = card.getBoundingClientRect();
  return [...card.querySelectorAll("button")].filter((button) => {
    const box = button.getBoundingClientRect();
    return button.scrollHeight > button.clientHeight + 1 || button.scrollWidth > button.clientWidth + 1 || box.right > edge.right || box.left < edge.left;
  }).map((button) => button.textContent || button.getAttribute("aria-label"));
};

for (const width of [260, 300, 345, 420, 700])
  test(`every answer on the approval card can be read in a pane of ${width} px`, async ({ page }) => {
    await page.goto(`/tests/browser/ask-card.html?width=${width}`);
    await expect(page.getByRole("button", { name: "Allow once" })).toBeVisible();
    await expect(page.getByRole("button", { name: /^Allow all commands( in this chat)?$/ })).toBeVisible();
    expect(await page.evaluate(broken)).toEqual([]);
  });

test("all lines of a new file can be shown, also with a list that scrolls sideways", async ({ page }) => {
  await page.goto("/tests/browser/ask-card.html?lines=26");
  const button = page.getByRole("button", { name: "Show all 26 lines" });
  await expect(button).toBeVisible();
  expect(await page.locator("[data-diff-lines]").evaluate((list) => list.scrollWidth > list.clientWidth)).toBe(true);
  // Inside the list the scrollbar would lie over it.
  expect(await button.evaluate((element) => element.closest("[data-diff-lines]"))).toBeNull();
  await button.click();
  await expect(page.getByText("line 26")).toBeVisible();
});

for (const { width, key } of [260, 345, 480, 560, 580, 620, 670, 680, 900].flatMap((width) => [{ width, key: "bash" }, { width, key: "other" }]))
  test(`the ${key} card of ${width} px has its answers beside the title, or below the command`, async ({ page }) => {
    await page.goto(`/tests/browser/ask-card.html?width=${width}&key=${key}`);
    // Until its own font is there, the text is wider and wraps earlier.
    await page.getByRole("button", { name: "Allow once" }).waitFor();
    await page.evaluate(() => document.fonts.ready);
    const box = async (text: string | RegExp) => (await page.locator("[data-ask-card]").getByText(text).first().boundingBox())!;
    const [title, command, allow] = [await box(/wants to/), await box("python3 tests/test_gate.py"), await box("Allow once")];
    const beside = Math.abs(allow.y + allow.height / 2 - (title.y + title.height / 2)) < 6;
    if (!beside) expect(allow.y).toBeGreaterThan(command.y + command.height - 1);
    // The chat has 16 px on each side of the card.
    expect(beside).toBe(width - 32 >= 540);
    // The answers end at the right edge either way.
    const card = (await page.locator("[data-ask-card]").boundingBox())!;
    expect(card.x + card.width - (allow.x + allow.width)).toBeLessThan(16);
  });

test("the answers are never between the title and the command, whatever they say", async ({ page }) => {
  for (const width of [560, 580, 600, 640, 700, 780]) {
    // Spaced letters stand in for a wider font and for longer answers.
    await page.goto(`/tests/browser/ask-card.html?width=${width}&key=bash&space=1.5`);
    await page.getByRole("button", { name: "Allow once" }).waitFor();
    await page.evaluate(() => document.fonts.ready);
    const box = async (text: string | RegExp) => (await page.locator("[data-ask-card]").getByText(text).first().boundingBox())!;
    const [title, command, allow] = [await box(/wants to/), await box("python3 tests/test_gate.py"), await box("Allow once")];
    const below = allow.y >= command.y + command.height - 1;
    const beside = allow.x > title.x + title.width && allow.y < command.y;
    expect({ width, fits: below || beside }).toEqual({ width, fits: true });
    expect(title.width).toBeGreaterThanOrEqual(180);
    expect(await page.evaluate(broken)).toEqual([]);
  }
});

test("the diff colors chosen in the settings reach the chat's cards", async ({ page }) => {
  await page.goto("/tests/browser/ask-card.html");
  const colors = () => page.evaluate(() => {
    const line = document.body.appendChild(document.createElement("i"));
    line.className = "text-cs-add";
    line.style.background = "var(--cs-add-wash)";
    const { color, backgroundColor } = getComputedStyle(line);
    line.remove();
    return [color, backgroundColor];
  });
  const usual = await colors();
  await page.evaluate(() => document.documentElement.classList.add("diff-palette-colorblind"));
  const blue = await colors();
  expect(blue[0]).toBe("rgb(121, 192, 255)");
  expect(blue[1]).not.toBe(usual[1]);
});
