import { expect, test } from "@playwright/test";

for (const tabs of ["a", "aab", "aaaab", "ab", "aabbc"])
  for (const width of [220, 300, 420, 900])
    test(`tabs stay on their project's line: ${tabs} in ${width} px`, async ({ page }) => {
      await page.goto(`/tests/browser/pane-strip.html?tabs=${tabs}&width=${width}`);
      await expect(page.locator("[data-strip-tab]").first()).toBeVisible();
      const off = await page.evaluate(() =>
        [...document.querySelectorAll("[data-strip-run]")].map((run) => {
          const last = [...run.querySelectorAll("[data-strip-tab]")].pop()!;
          return Math.round(last.getBoundingClientRect().right - run.getBoundingClientRect().right);
        }),
      );
      for (const by of off) expect(Math.abs(by)).toBeLessThanOrEqual(1);
      // The tab on screen can be seen whole, and closed.
      const seen = await page.evaluate(() => {
        const tab = document.querySelector('[aria-selected="true"]')!.closest("[data-strip-tab]")!.getBoundingClientRect();
        const strip = document.querySelector('[role="tablist"]')!.getBoundingClientRect();
        return tab.left >= strip.left - 1 && tab.right <= strip.right + 1;
      });
      expect(seen).toBe(true);
    });

test("a tab with unsaved text says so also when another tab is on top", async ({ page }) => {
  await page.goto("/tests/browser/pane-strip.html?tabs=aaa&active=2&dirty=0&width=700");
  const close = page.getByRole("button", { name: /^Close .*number 0, unsaved changes$/ });
  await expect(close).toHaveCSS("opacity", "1");
  await expect(page.getByRole("button", { name: /^Close .*number 1$/ })).toHaveCSS("opacity", "0");
  // Its dot does not lie on the name.
  const [name, dot] = [(await page.getByText("number 0").boundingBox())!, (await close.boundingBox())!];
  expect(name.x + name.width).toBeLessThanOrEqual(dot.x + 1);
});

for (const [phase, words, color] of [["working", "an agent is using this page", "--color-cs-local"], ["yours", "an agent waits for this page", "--color-cs-wait"]] as const)
  test(`a page's tab says from afar that ${words}`, async ({ page }) => {
    await page.goto(`/tests/browser/pane-strip.html?tabs=aaa&active=0&agent=1:${phase}&width=700`);
    const mark = page.getByRole("img", { name: words });
    await expect(mark).toHaveCount(1);
    const wanted = await page.evaluate((name) => {
      const probe = document.body.appendChild(document.createElement("i"));
      probe.style.color = `var(${name})`;
      return getComputedStyle(probe).color;
    }, color);
    await expect(mark).toHaveCSS("color", wanted);
    await expect(page.getByRole("tab").nth(1)).toHaveAttribute("title", new RegExp(words));
  });
