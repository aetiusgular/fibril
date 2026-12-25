import { expect, test } from "@playwright/test";

test("a Claude chat can be given your Chrome from the plus menu, and keeps it", async ({ page }) => {
  await page.goto("/tests/browser/session-pane.html");
  const plus = page.getByRole("button", { name: "Add files or choose a mode" });
  const item = page.getByRole("button", { name: /Use my Chrome/ });
  await plus.click();
  await expect(item).toHaveAttribute("aria-pressed", "false");
  await item.click();
  await expect(item).toHaveAttribute("aria-pressed", "true");
  await page.reload();
  await plus.click();
  await expect(item).toHaveAttribute("aria-pressed", "true");
  await item.click();
  await expect(item).toHaveAttribute("aria-pressed", "false");
});
