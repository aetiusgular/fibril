import { expect, test, type Page } from "@playwright/test";

const PAGE = "/tests/browser/harness-setup.html";
type Setup = { calls: [string, Record<string, unknown>][]; says(line: string): void; installed(error?: string): void; prints(line: string): void; signsIn(id: string): void; out(id: string): void };
const on = <T,>(page: Page, act: (setup: Setup) => T) => page.evaluate(`(${act.toString()})(window.setup)`) as Promise<T>;
const card = (page: Page, id = "claude") => page.locator(`[data-harness-setup="${id}"]`).first();
/** The program says its link once it runs. */
const link = async (page: Page) => {
  await expect.poll(() => on(page, (setup) => setup.calls.some(([name, args]) => name === "harness_spawn" && String(args.sessionId).startsWith("fibril-provider-login-")))).toBe(true);
  await on(page, (setup) => setup.prints("https://claude.ai/oauth/authorize?code=true&state=abc"));
};
const LINK = "https://claude.ai/oauth/authorize?code=true&state=abc";

test("installs a program, signs in with the page's code and then has its models, without a terminal", async ({ page }) => {
  await page.goto(PAGE);
  await expect(card(page)).toContainText("Claude Code isn't installed on this computer.");
  await expect(card(page)).toContainText("curl -fsSL https://claude.ai/install.sh | bash");
  await card(page).getByRole("button", { name: "Install Claude Code" }).click();
  await expect(card(page)).toContainText("Installing Claude Code…");
  await on(page, (setup) => setup.says("Downloading 40%"));
  await expect(card(page)).toContainText("Downloading 40%");
  await on(page, (setup) => setup.installed());

  await expect(card(page)).toContainText("Claude Code is not signed in.");
  await card(page).getByRole("button", { name: "Sign in" }).click();
  await expect(card(page)).toContainText("Finish signing in to Claude Code in your browser.");
  await link(page);
  await card(page).getByRole("button", { name: "Open page" }).click();
  await card(page).getByLabel("Code from the page").fill(" one#two ");
  await card(page).getByRole("button", { name: "Use the code" }).click();
  await expect.poll(() => on(page, (setup) => setup.calls.filter(([name]) => name === "harness_write").map(([, args]) => args.line).filter((line) => !String(line).startsWith("{")))).toEqual(["one#two"]);
  expect(await on(page, (setup) => setup.calls.find(([name]) => name === "plugin:opener|open_url")?.[1].url)).toBe(LINK);

  await on(page, (setup) => setup.signsIn("claude"));
  await expect(card(page)).toHaveCount(0);
  await page.locator("[data-harness-menu]").click();
  await expect(page.locator("[data-model-row]")).toHaveText([/Haiku 5\.5/, /Opus 5\.6/, /Fable 5\.2/]);
});

test("the models of a plan come into an open menu when the sign-in is done", async ({ page }) => {
  await page.goto(`${PAGE}?has=claude`);
  await page.locator("[data-harness-menu]").click();
  await expect(page.locator("[data-model-row]")).toHaveText([/Haiku 5\.5/]);
  const menu = page.getByRole("dialog", { name: "Harness and model" });
  await expect(menu.locator('[data-menu-column="harnesses"]')).toContainText("Claude Codesign in");
  await menu.getByRole("button", { name: "Sign in", exact: true }).click();
  await link(page);
  await expect(menu.getByText("No page?")).toBeVisible();
  await on(page, (setup) => setup.signsIn("claude"));
  await expect(page.locator("[data-model-row]")).toHaveText([/Haiku 5\.5/, /Opus 5\.6/, /Fable 5\.2/]);
});

test("says why an install failed, and one that is stopped leaves no complaint", async ({ page }) => {
  await page.goto(`${PAGE}?harness=codex`);
  const codex = card(page, "codex");
  await codex.getByRole("button", { name: "Install Codex" }).click();
  await on(page, (setup) => setup.installed("curl: (6) Could not resolve host: chatgpt.com"));
  await expect(codex.getByRole("alert")).toHaveText("curl: (6) Could not resolve host: chatgpt.com");
  await codex.getByRole("button", { name: "Try again" }).click();
  await codex.getByRole("button", { name: "Cancel" }).click();
  await expect(codex.getByRole("button", { name: "Install Codex" })).toBeVisible();
  await expect(codex.getByRole("alert")).toHaveCount(0);
});

test("settings offer the same for every program that is missing", async ({ page }) => {
  await page.goto(`${PAGE}?settings&has=claude,codex&in=codex`);
  const claude = page.locator('[data-harness-row="claude"]');
  await expect(claude).toContainText("Not signed in");
  await claude.getByRole("button", { name: "Sign in to Claude Code" }).click();
  await link(page);
  await expect(claude.getByLabel("Code from the page")).toBeVisible();
  const more = page.getByRole("region", { name: "Install a harness" });
  await expect(more.getByRole("button", { name: "Install Pi" })).toBeVisible();
  await expect(more.getByRole("button", { name: "Install OpenCode" })).toBeVisible();
  expect(await page.evaluate(() => document.documentElement.scrollWidth <= document.documentElement.clientWidth)).toBe(true);
});

test("a computer without any agent offers the others too, and Pi's window outlives the menu", async ({ page }) => {
  await page.goto(`${PAGE}?harness=pi`);
  await card(page, "pi").getByRole("button", { name: "Codex" }).click();
  await expect(card(page, "codex")).toContainText("Codex isn't installed on this computer.");
  await page.goto(`${PAGE}?has=pi`);
  await expect(card(page)).toContainText("Claude Code isn't installed");
  await expect(card(page).getByText("Or start with")).toHaveCount(0);
  await on(page, (setup) => setup.out("pi"));
  await page.locator("[data-harness-menu]").click();
  await page.locator('[data-menu-column="harnesses"]').getByRole("button", { name: /^Pi/ }).click();
  await page.getByRole("dialog", { name: "Harness and model" }).getByRole("button", { name: "Sign in", exact: true }).click();
  const dialog = page.getByRole("dialog", { name: "Sign in to a provider for Pi" });
  await dialog.getByRole("button", { name: "ChatGPT" }).click();
  await expect(dialog.locator("[data-connect-program] .xterm")).toBeVisible();
  await expect.poll(() => on(page, (setup) => setup.calls.find(([name]) => name === "pty_spawn")?.[1].args)).toEqual(["auth", "login", "openai-codex"]);
});
