import { expect, test, type Page } from "@playwright/test";

type Look = "mac" | "windows" | "ubuntu";
type Fixture = { calls: { command: string; args: Record<string, unknown> }[]; done: unknown[]; behind: string[]; noTrash: { on: boolean }; filesTook: (name: string) => boolean };
const read = <T,>(page: Page, run: (files: Fixture) => T) => page.evaluate(`(${run.toString()})(window.__files)`) as Promise<T>;

async function show(page: Page, ask: string, look: Look, more = "") {
  await page.goto(`/tests/browser/files-window.html?look=${look}${more}`);
  await page.getByRole("button", { name: ask, exact: true }).click();
  const files = page.getByRole("dialog");
  await expect(files).toBeVisible();
  return files;
}
const row = (page: Page, name: string) => page.locator(`[data-file-row="${name}"]`);
const names = (page: Page) => page.locator("[data-file-row]").evaluateAll((rows) => rows.map((one) => (one as HTMLElement).dataset.fileRow));
const main = (page: Page) => page.locator("[data-files-main]");
const note = (page: Page) => page.locator("[data-files-note]");

test("a folder is chosen by its place, a click, or the folder that is open", async ({ page }) => {
  const files = await show(page, "folder", "mac");
  await expect(files).toHaveAccessibleName("Choose a folder");
  await expect(note(page)).toHaveText("Takes Projects itself. No git here, so chats have no branch menu.");
  await row(page, "unit-kit").click();
  await expect(note(page)).toHaveText("A git repo on main.");
  await main(page).click();
  await expect(files).toBeHidden();
  expect(await read(page, (all) => all.done)).toEqual(["/home/ada/Projects/unit-kit"]);

  await page.getByRole("button", { name: "folder", exact: true }).click();
  await main(page).click();
  expect(await read(page, (all) => all.done.at(-1))).toBe("/home/ada/Projects");
});

test("each look has its own words, columns, order and buttons", async ({ page }) => {
  await show(page, "here", "windows");
  await expect(page.locator('button[aria-label^="Sort by"]')).toHaveText(["Name", "Date modified", "Type", "Size"]);
  expect(await names(page)).toEqual(["src", "chart.png", "README.md", "units9.csv", "units10.csv"]);
  await expect(page.locator("footer button").first()).toHaveText("Open");
  await expect(page.locator('[data-place="This PC"]')).toBeVisible();

  await show(page, "here", "mac");
  await expect(page.locator('button[aria-label^="Sort by"]')).toHaveText(["Name", "Date Modified", "Size", "Kind"]);
  expect(await names(page)).toEqual(["chart.png", "README.md", "src", "units9.csv", "units10.csv"]);
  await expect(page.locator('[data-place="Recents"]')).toBeVisible();

  await show(page, "here", "ubuntu");
  await expect(page.locator('button[aria-label^="Sort by"]')).toHaveText(["Name", "Size", "Modified"]);
  await expect(row(page, "src")).toContainText("2 items");
});

test("the look changes from the window's menu and stays", async ({ page }) => {
  const files = await show(page, "here", "mac");
  await page.getByRole("button", { name: "More" }).click();
  await page.getByRole("menuitemcheckbox", { name: "Looks like Windows" }).click();
  await expect(files).toHaveAttribute("data-look", "windows");
  expect(await page.evaluate(() => localStorage.getItem("fibril.filesLook"))).toBe("windows");
});

test("the window brings no color of its own", async ({ page }) => {
  await show(page, "save", "mac");
  await row(page, "plan.md").click();
  await expect(note(page)).toHaveText("plan.md is already here. Saving replaces it.");
  const shades = await page.getByRole("dialog").evaluate((panel) => {
    const seen = new Set<string>();
    for (const part of [panel, ...panel.querySelectorAll("*")]) {
      const style = getComputedStyle(part);
      for (const color of [style.color, style.backgroundColor, style.borderTopColor, style.outlineColor]) seen.add(color);
    }
    const paint = document.createElement("canvas").getContext("2d", { willReadFrequently: true })!;
    return [...seen].flatMap((color) => {
      paint.clearRect(0, 0, 1, 1);
      paint.fillStyle = color;
      paint.fillRect(0, 0, 1, 1);
      const [r, g, b, a] = paint.getImageData(0, 0, 1, 1).data;
      return a > 20 && Math.max(r, g, b) - Math.min(r, g, b) > 14 ? [`${color} ${r},${g},${b}`] : [];
    });
  });
  expect(shades).toEqual([]);
});

test("files are chosen with the keys, and unwanted kinds cannot be", async ({ page }) => {
  await show(page, "files", "ubuntu");
  await page.keyboard.press("ArrowDown");
  await page.keyboard.press("ArrowDown");
  await page.keyboard.press("Shift+ArrowDown");
  await expect(note(page)).toHaveText("2 files, 48.2 kB");
  await expect(main(page)).toHaveText("Attach 2 Files");
  await page.keyboard.press("Enter");
  expect(await read(page, (all) => all.done)).toEqual([["/home/ada/Projects/unit-kit/chart.png", "/home/ada/Projects/unit-kit/README.md"]]);

  await show(page, "picture", "mac");
  await expect(row(page, "README.md")).toHaveAttribute("aria-disabled", "true");
  await row(page, "README.md").click({ force: true });
  await expect(main(page)).toBeDisabled();
  await row(page, "chart.png").dblclick();
  expect(await read(page, (all) => all.done)).toEqual(["/home/ada/Projects/unit-kit/chart.png"]);
  await show(page, "picture", "windows");
  expect(await names(page)).toEqual(["src", "chart.png"]);
});

test("letters go to a name, and folders open, close and come back", async ({ page }) => {
  await show(page, "here", "windows");
  await page.keyboard.type("units10");
  await expect(row(page, "units10.csv")).toHaveAttribute("aria-selected", "true");
  await page.keyboard.press("Home");
  await page.keyboard.press("Enter");
  await expect(row(page, "units.py")).toBeVisible();
  await page.keyboard.press("Alt+ArrowUp");
  await expect(row(page, "src")).toHaveAttribute("aria-selected", "true");
  await page.keyboard.press("Alt+ArrowLeft");
  await expect(row(page, "main.py")).toBeVisible();
  await page.getByRole("button", { name: "Forward" }).click();
  await expect(row(page, "src")).toBeVisible();
});

test("a path can be typed, finished with Tab, and a missing folder made", async ({ page }) => {
  await show(page, "browse", "ubuntu");
  await expect(row(page, "Projects")).toBeVisible();
  await page.keyboard.press("Control+l");
  const path = page.getByRole("textbox", { name: "Path" });
  await expect(path).toHaveValue("/home/ada/");
  // A name alone counts from the folder that is open.
  await page.keyboard.type("Pro");
  await expect(path).toHaveValue("Pro");
  await expect.poll(() => names(page)).toEqual(["Projects"]);
  await page.keyboard.press("Tab");
  await expect(path).toHaveValue("Projects/");
  await expect(row(page, "notes")).toBeVisible();
  // Typed faster than the list follows.
  await path.fill("~/Projects/unit-kit/src/units.py");
  await page.keyboard.press("Enter");
  await expect(row(page, "units.py")).toHaveAttribute("aria-selected", "true");
  await page.keyboard.press("Control+l");
  await page.keyboard.type("/home/ada/Projects/brand-new");
  await page.keyboard.press("Enter");
  await page.getByRole("button", { name: "Make this folder" }).click();
  await expect(page.locator("[data-files-empty]")).toHaveText("This folder is empty.");
  await expect(page.locator('[data-crumb="brand-new"]')).toBeVisible();
  // Escape goes back to where the typing began.
  await page.keyboard.press("Control+l");
  await page.keyboard.type("/nowhere/");
  await expect(page.getByRole("alert")).toContainText("There is no folder called nowhere here.");
  await page.keyboard.press("Escape");
  await expect(page.locator('[data-crumb="brand-new"]')).toBeVisible();
  await expect(page.locator("[data-files-empty]")).toBeVisible();
});

test("folders and files are added, renamed and moved to the Trash", async ({ page }) => {
  await show(page, "here", "ubuntu");
  await page.keyboard.press("Control+Shift+n");
  const field = page.locator("[data-files-naming]");
  await field.fill("src");
  await page.keyboard.press("Enter");
  await expect(note(page)).toHaveText("src is already here.");
  await field.fill("drafts");
  await page.keyboard.press("Enter");
  await expect(row(page, "drafts")).toHaveAttribute("aria-selected", "true");
  await page.keyboard.press("F2");
  await field.fill("sketches");
  await page.keyboard.press("Enter");
  await expect(row(page, "sketches")).toHaveAttribute("aria-selected", "true");
  await expect(row(page, "drafts")).toHaveCount(0);
  await page.keyboard.press("Delete");
  await expect(row(page, "sketches")).toHaveCount(0);
  await expect(note(page)).toHaveText("sketches went to the Trash.");
  expect(await read(page, (all) => all.calls.some((call) => call.command === "delete_path"))).toBe(false);

  await page.getByRole("button", { name: "More" }).click();
  await page.getByRole("menuitem", { name: "New File" }).click();
  await field.fill("ideas.md");
  await page.keyboard.press("Escape");
  await expect(field).toHaveCount(0);
  await expect(page.getByRole("dialog")).toBeVisible();
});

test("a disk without a Trash asks before deleting for good", async ({ page }) => {
  await show(page, "here", "windows");
  await read(page, (all) => { all.noTrash.on = true; });
  await row(page, "units9.csv").click();
  await page.keyboard.press("Delete");
  const question = page.getByRole("alertdialog");
  await expect(question).toContainText("units9.csv could not go to the Trash. Delete it for good?");
  await page.keyboard.press("Enter");
  await expect(question).toBeHidden();
  await expect(row(page, "units9.csv")).toBeVisible();
  await page.keyboard.press("Delete");
  await question.getByRole("button", { name: "Delete" }).click();
  await expect(row(page, "units9.csv")).toHaveCount(0);
  await expect(note(page)).toHaveText("units9.csv deleted.");
});

test("a name is typed, gets its ending, and says when it replaces something", async ({ page }) => {
  const files = await show(page, "save", "windows");
  const name = page.locator("[data-files-name]");
  await expect(name).toBeFocused();
  await page.keyboard.type("March");
  await expect(name).toHaveValue("March.md");
  await name.fill("plan");
  await expect(main(page)).toHaveText("Replace");
  await name.fill("a/b");
  await expect(main(page)).toBeDisabled();
  await name.fill("April notes");
  await page.keyboard.press("Enter");
  await expect(files).toBeHidden();
  expect(await read(page, (all) => all.done)).toEqual(["/home/ada/Projects/notes/April notes.md"]);
});

test("search shows what is in the folder at once, then what is below it", async ({ page }) => {
  await show(page, "browse", "mac");
  await expect(row(page, "Projects")).toBeVisible();
  await page.keyboard.press("Control+f");
  await page.keyboard.type("units");
  await expect.poll(() => names(page)).toEqual(["units.py", "units9.csv", "units10.csv"]);
  await expect(row(page, "units.py")).toContainText("Projects/unit-kit/src");
  await page.keyboard.press("Enter");
  await expect(row(page, "units.py")).toHaveAttribute("aria-selected", "true");
  await page.keyboard.press("Escape");
  await expect(row(page, "todo.txt")).toBeVisible();
  await page.keyboard.press("Escape");
  await expect(page.getByRole("dialog")).toBeHidden();
});

test("the changed files say which chat changed them, and show their lines", async ({ page }) => {
  await show(page, "changed", "mac");
  const list = page.getByRole("listbox", { name: "Changed files" });
  await expect(list.getByRole("option")).toHaveCount(2);
  await expect(list.getByRole("option").first()).toContainText("Precise feet");
  await expect(list.getByRole("option").nth(1)).toContainText("Not from a chat");
  await expect(page.locator('[data-changed-lines] [data-kind="add"]').first()).toContainText("# meters to feet");
  await list.focus();
  await page.keyboard.press("ArrowDown");
  await expect(page.locator("[data-changed-lines]")).toContainText("Turns meters into feet.");
  await expect(note(page)).toHaveText("2 files changed on main, +5 -1");
  await main(page).click();
  expect(await read(page, (all) => all.done)).toEqual([{ openChange: "/home/ada/Projects/unit-kit/README.md", root: "/home/ada/Projects/unit-kit" }]);
});

test("no key and no menu command reaches the app behind", async ({ page }) => {
  await show(page, "here", "mac");
  await expect(row(page, "src")).toBeVisible();
  await page.keyboard.press("Control+t");
  await page.keyboard.press("ArrowDown");
  expect(await read(page, (all) => all.behind)).toEqual([]);
  // The focus is taken away, as by a chat that ends behind it.
  await page.getByLabel("Behind").evaluate((box: HTMLElement) => box.focus());
  await page.keyboard.type("u");
  await expect(page.getByLabel("Behind")).toHaveValue("");
  await expect(row(page, "units9.csv")).toHaveAttribute("aria-selected", "true");
  expect(await read(page, (all) => [all.filesTook("split-right"), all.filesTook("reload"), all.filesTook("new_folder")])).toEqual([true, false, true]);
  await expect(page.locator("[data-files-naming]")).toBeVisible();
  await page.keyboard.press("Escape");
  await read(page, (all) => all.filesTook("close"));
  await expect(page.getByRole("dialog")).toBeHidden();
  expect(await read(page, (all) => all.filesTook("split-right"))).toBe(false);
});

test("the system's own window answers when it is preferred, or for once", async ({ page }) => {
  await page.goto("/tests/browser/files-window.html?look=mac&system=1");
  await page.getByRole("button", { name: "files", exact: true }).click();
  await expect.poll(() => read(page, (all) => all.done)).toEqual([["/from/the/system"]]);
  const asked = await read(page, (all) => all.calls.find((call) => call.command === "plugin:dialog|open")?.args.options as Record<string, unknown>);
  expect(asked).not.toHaveProperty("action");

  await page.evaluate(() => localStorage.clear());
  await show(page, "save", "ubuntu");
  await page.getByRole("button", { name: "More" }).click();
  await page.getByRole("menuitem", { name: "Use the system's own window" }).click();
  await expect.poll(() => read(page, (all) => all.done)).toEqual(["/from/the/system.md"]);
});

test("a narrow window keeps the list and the buttons", async ({ page }) => {
  await page.setViewportSize({ width: 560, height: 420 });
  await show(page, "here", "windows");
  await row(page, "README.md").click();
  await expect(page.getByRole("navigation", { name: "Places" })).toBeHidden();
  await expect(main(page)).toBeInViewport();
  const panel = (await page.getByRole("dialog").boundingBox())!;
  const button = (await page.locator("[data-files-other]").boundingBox())!;
  expect(button.x + button.width).toBeLessThanOrEqual(panel.x + panel.width);
});

test("a folder of no project can become one, and one of a project cannot", async ({ page }) => {
  await show(page, "browse", "mac");
  await expect(row(page, "Projects")).toBeVisible();
  // The home folder and everything around a project stay as they are.
  await expect(main(page)).toHaveText("Open");
  await expect(main(page)).toBeDisabled();
  await row(page, "Projects").click();
  await expect(page.locator("[data-files-other]")).toContainText("Show in");
  await main(page).click();
  await row(page, "notes").click();
  await expect(main(page)).toHaveText("Open notes");
  await expect(page.locator("[data-files-other]")).toHaveText("Open as Project");
  await row(page, "unit-kit").click();
  await expect(page.locator("[data-files-other]")).toContainText("Show in");
  await row(page, "notes").dblclick();
  await expect(main(page)).toHaveText("Open as Project");
  await main(page).click();
  expect(await read(page, (all) => all.done)).toEqual([{ openProject: "/home/ada/Projects/notes" }]);
});

test("the list has the keys after a click on Changed, and files go to the chat", async ({ page }) => {
  await show(page, "here", "ubuntu");
  await page.getByRole("radio", { name: /Changed/ }).click();
  await page.keyboard.press("ArrowDown");
  await expect(page.getByRole("option", { name: /README\.md/ })).toHaveAttribute("aria-selected", "true");
  await page.getByRole("radio", { name: "All" }).click();
  await page.keyboard.press("End");
  await page.keyboard.press("Shift+ArrowUp");
  await expect(note(page)).toHaveText("2 of 5 items chosen");
  await page.locator("[data-files-other]").click();
  expect(await read(page, (all) => all.done)).toEqual([{ addToChat: ["/home/ada/Projects/unit-kit/units9.csv", "/home/ada/Projects/unit-kit/units10.csv"] }]);
});

test("a picture being saved is there to look at, whatever is chosen in the list", async ({ page }) => {
  await page.setViewportSize({ width: 1200, height: 800 });
  await show(page, "savePicture", "mac");
  const beside = page.locator("[data-look-inside]");
  await expect(beside).toContainText("What you are saving");
  await expect(beside.locator("img")).toBeVisible();
  await expect(beside).toContainText("PNG Image, 1 x 1");
  await expect(beside).not.toContainText("Changed");
  await row(page, "plan.md").click({ force: true });
  await expect(beside).toContainText("What you are saving");
  // The note lends its name, not its ending: a picture never lands on it.
  await expect(page.locator("[data-files-name]")).toHaveValue("plan.png");
  await expect(main(page)).toHaveText("Save");
  await main(page).click();
  expect(await read(page, (all) => all.done)).toEqual(["/home/ada/Projects/notes/plan.png"]);
});
