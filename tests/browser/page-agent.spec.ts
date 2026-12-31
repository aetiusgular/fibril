import { readFileSync } from "node:fs";
import { expect, test, type Page } from "@playwright/test";

const SCRIPT = readFileSync(new URL("../../src/features/page-agent/page/pageScript.js", import.meta.url), "utf8");
type Told = { said?: string; refused?: string; lines?: string[]; mark: string; taken: boolean; has?: boolean; area?: { left: number; top: number; width: number; height: number }; quiet?: number; url: string };
const ask = (page: Page, request: Record<string, unknown>) =>
  page.evaluate(([script, one]) => {
    const all = globalThis as unknown as { __agent?: (ask: unknown) => unknown };
    all.__agent ??= (0, eval)(script as string)();
    return JSON.parse(JSON.stringify(all.__agent!(one)));
  }, [SCRIPT, request] as const) as Promise<Told>;
const seen = (page: Page) => page.evaluate(() => window.seen);
const text = async (page: Page) => (await ask(page, { do: "read" })).lines!.join("\n");
/** The ref the page's text gives the line with these words. */
async function ref(page: Page, words: string) {
  const line = (await ask(page, { do: "read" })).lines!.find((one) => one.includes(words) && one.includes("[ref="));
  if (!line) throw new Error(`no line with ${words}`);
  return /\[ref=(e\d+)\]/.exec(line)![1];
}

test.beforeEach(async ({ page }) => {
  await page.goto("/tests/browser/page-agent.html");
  await expect(page.getByRole("heading", { name: "Your orders" })).toBeVisible();
});

test("a page reads as its words and controls, without what nobody sees", async ({ page }) => {
  const lines = (await ask(page, { do: "read" })).lines!;
  const all = lines.join("\n");
  expect(all).toContain('- navigation "Site"');
  expect(all).toMatch(/- link "Second page" \[ref=e\d+\] \(\/tests\/browser\/page-agent\.html\?page=two\)/);
  expect(all).toMatch(/- link "Elsewhere" \[ref=e\d+\] \(https:\/\/example\.com\/a\)/);
  expect(all).toContain('- heading "Your orders" [level=1]');
  expect(all).toMatch(/- text: Two open orders, see\n\s+- link "the help"/);
  expect(all).toMatch(/- textbox "Name" \[required\] \[ref=e\d+\]/);
  // Never what a password is.
  expect(all).toMatch(/- textbox "Password" \[ref=e\d+\]: \(filled in\)/);
  expect(all).not.toContain("hunter2");
  expect(all).toMatch(/- combobox "Size" \[ref=e\d+\]: Medium \(options: Small, Medium, Large\)/);
  expect(all).toMatch(/- checkbox "As a gift" \[ref=e\d+\]/);
  expect(all).toMatch(/- button "Order" \[disabled\] \[ref=e\d+\]/);
  expect(all).toMatch(/- clickable "More rows" \[ref=e\d+\]/);
  expect(all).toMatch(/- table "Open orders" \[ref=e\d+\]:\n\s+- row: Item \| State\n\s+- row: Kettle 1 \| On its way/);
  expect(all).toMatch(/- button "Inside a component" \[ref=e\d+\]/);
  expect(all).toContain("given from outside");
  expect(all).toMatch(/- iframe "Frame" \[ref=e\d+\]:\n\s+- button "In a frame"/);
  // The words beside a field are its name, and are not said twice.
  expect(all).not.toMatch(/- text: (Name|Size|Password|As a gift|Open orders)/);
  for (const unseen of ["Never shown", "Only for show", "Not seen"]) expect(all).not.toContain(unseen);
  // The same element keeps its name, so an older reading still helps.
  expect((await ask(page, { do: "read" })).lines).toEqual(lines);
  expect(lines.length).toBeLessThan(45);
});

test("a form is filled in the way its own code expects", async ({ page }) => {
  expect(await ask(page, { do: "type", target: await ref(page, 'textbox "Name"'), text: "Ada" })).toMatchObject({ said: 'Typed in textbox "Name".' });
  expect(await text(page)).toMatch(/- textbox "Name" \[required\] \[active\] \[ref=e\d+\]: Ada/);
  expect((await ask(page, { do: "select", target: await ref(page, "combobox"), values: ["large"] })).said).toBe('Chose "Large" in combobox "Size".');
  // The box itself is drawn by the page. Its label takes the click.
  expect((await ask(page, { do: "click", target: await ref(page, "checkbox") })).said).toBe('Clicked checkbox "As a gift".');
  expect(await text(page)).toContain("[checked]");
  expect((await ask(page, { do: "click", target: await ref(page, 'button "Order"') })).said).toBe('Clicked button "Order".');
  expect(await text(page)).toContain("- status: Ordered: Ada, l, gift");
});

test("Enter in a field sends its form", async ({ page }) => {
  await ask(page, { do: "type", target: await ref(page, 'textbox "Name"'), text: "Grace", submit: true });
  expect(await text(page)).toContain("- status: Ordered: Grace, m, no gift");
  await ask(page, { do: "type", target: await ref(page, 'textbox "Name"'), text: "" });
  expect(await text(page)).toMatch(/- button "Order" \[disabled\]/);
});

test("text goes into areas, dates and letters too", async ({ page }) => {
  await ask(page, { do: "type", target: await ref(page, '"Note"'), text: "one\ntwo" });
  await ask(page, { do: "type", target: await ref(page, '"Day"'), text: "2026-12-24" });
  await ask(page, { do: "type", target: await ref(page, '"Letter"'), text: "Hello there" });
  expect(await seen(page)).toEqual(expect.arrayContaining(["note one\ntwo", "day 2026-12-24", "letter Hello there"]));
  const wrong = await ask(page, { do: "type", target: await ref(page, '"Day"'), text: "tomorrow" });
  expect(wrong.refused).toContain("such as 2026-12-24");
});

test("a click goes where a person's would, or says why not", async ({ page }) => {
  await ask(page, { do: "click", target: await ref(page, "More rows") });
  await ask(page, { do: "click", target: await ref(page, "Try both"), twice: true });
  await ask(page, { do: "click", target: await ref(page, "Try both"), right: true });
  await ask(page, { do: "click", target: await ref(page, "Inside a component") });
  await ask(page, { do: "click", target: await ref(page, "In a frame") });
  await ask(page, { do: "hover", target: await ref(page, "Far below") });
  await ask(page, { do: "click", target: await ref(page, "Far below") });
  expect(await seen(page)).toEqual(["chip", "twice", "menu", "inner button", "framed", "over", "far false"]);
  // It was out of sight, and is on screen now.
  expect(await page.evaluate(() => scrollY)).toBeGreaterThan(1000);

  expect((await ask(page, { do: "click", target: await ref(page, 'button "Order"') })).refused).toBe('button "Order" is disabled.');
  expect((await ask(page, { do: "click", target: await ref(page, "combobox") })).refused).toContain("browser_select_option");
  expect((await ask(page, { do: "click", target: await ref(page, "Receipt") })).refused).toContain("only the person can choose");
  expect((await ask(page, { do: "select", target: await ref(page, "combobox"), values: ["Huge"] })).refused).toContain("Small, Medium, Large");
  expect((await ask(page, { do: "click", target: "e999" })).refused).toContain("browser_snapshot");
  expect((await ask(page, { do: "click", target: "the button" })).refused).toContain("such as e12");
});

test("what lies on top takes the click, and is named", async ({ page }) => {
  const under = await ref(page, "More rows");
  await ask(page, { do: "click", target: await ref(page, "Cover everything") });
  expect((await ask(page, { do: "click", target: under })).refused).toBe('clickable "More rows" is covered by something else: alertdialog "Cookies". Close that first, or read the page again.'.replace("clickable ", ""));
  await ask(page, { do: "click", target: await ref(page, "Accept") });
  expect((await ask(page, { do: "click", target: under })).said).toBe('Clicked "More rows".');
});

test("a dialog opens, and Escape closes it", async ({ page }) => {
  await ask(page, { do: "click", target: await ref(page, "Open the dialog") });
  expect(await text(page)).toMatch(/- dialog "Sure\?" \[ref=e\d+\]:\n\s+- paragraph: Really\?\n\s+- button "Yes, really"/);
  await ask(page, { do: "key", key: "Escape" });
  expect(await text(page)).not.toContain("Really?");
});

test("keys do what a browser does with them", async ({ page }) => {
  await ask(page, { do: "key", key: "PageDown" });
  expect(await page.evaluate(() => scrollY)).toBeGreaterThan(300);
  await ask(page, { do: "key", key: "End" });
  await ask(page, { do: "key", key: "Home" });
  expect(await page.evaluate(() => scrollY)).toBe(0);
  await ask(page, { do: "type", target: await ref(page, 'textbox "Name"'), text: "Al" });
  for (const key of ["a", "n", "Shift+X", "Backspace"]) await ask(page, { do: "key", key });
  expect(await text(page)).toMatch(/- textbox "Name" .*: Alan/);
  await ask(page, { do: "key", key: "Tab" });
  expect(await text(page)).toMatch(/- textbox "Password" \[active\]/);
  expect((await ask(page, { do: "key", key: "Banana" })).refused).toContain("is not a key");
});

test("a reading of another page is not acted on", async ({ page }) => {
  const { mark } = await ask(page, { do: "look" });
  const target = await ref(page, "More rows");
  expect((await ask(page, { do: "click", target, mark })).refused).toBeUndefined();
  await page.reload();
  await expect(page.getByRole("heading", { name: "Your orders" })).toBeVisible();
  await text(page);
  expect((await ask(page, { do: "click", target, mark })).refused).toContain("another one than you read last");
  expect(await seen(page)).toEqual([]);
});

test("the person's own click takes the page, and the agent's does not", async ({ page }) => {
  const target = await ref(page, "More rows");
  await ask(page, { do: "hand", name: "Pi", color: { on: "#36c", ink: "#fff" }, watch: true });
  expect((await ask(page, { do: "click", target })).taken).toBe(false);
  await page.getByText("Try both").click();
  const after = await ask(page, { do: "click", target });
  expect(after.taken).toBe(true);
  // It did not go through.
  expect(after.said).toBeUndefined();
  expect(await seen(page)).toEqual(["chip"]);
  await ask(page, { do: "hand", name: "Pi", color: { on: "#36c", ink: "#fff" }, watch: true });
  expect((await ask(page, { do: "click", target })).said).toBeDefined();
});

test("the agent's pointer is drawn over the page and is not part of it", async ({ page }) => {
  const before = await text(page);
  await ask(page, { do: "hand", name: "Claude Code", color: { on: "#3366cc", ink: "#ffffff" } });
  const target = await ref(page, "More rows");
  await ask(page, { do: "hover", target });
  expect(await text(page)).toBe(before);
  const at = await page.evaluate(() => {
    const hand = document.documentElement.lastElementChild as HTMLElement;
    return { transform: hand.style.transform, pointer: hand.style.pointerEvents, inBody: document.body.contains(hand) };
  });
  const box = (await page.getByText("More rows").boundingBox())!;
  const [x, y] = /translate\((.+)px, (.+)px\)/.exec(at.transform)!.slice(1).map(Number);
  expect(x).toBeCloseTo(box.x + box.width / 2, 1);
  expect(y).toBeCloseTo(box.y + box.height / 2, 1);
  expect(at).toMatchObject({ pointer: "none", inBody: false });
  await ask(page, { do: "hand" });
  expect(await page.evaluate(() => document.documentElement.lastElementChild!.localName)).toBe("body");
});

test("words are waited for, and a page is quiet when nothing changes", async ({ page }) => {
  expect((await ask(page, { do: "has", text: "kettle 2" })).has).toBe(true);
  expect((await ask(page, { do: "has", text: "kettle 3" })).has).toBe(false);
  await ask(page, { do: "click", target: await ref(page, "More rows") });
  expect((await ask(page, { do: "quiet" })).quiet).toBeLessThan(200);
  await page.waitForTimeout(350);
  expect((await ask(page, { do: "quiet" })).quiet).toBeGreaterThan(300);
  const { area } = await ask(page, { do: "area", target: await ref(page, "Open orders") });
  expect(area!.width).toBeGreaterThan(50);
});

test("a person points at something, and the page itself takes no click", async ({ page }) => {
  const before = await text(page);
  await page.locator("#secret").evaluate((field) => field.setAttribute("value", "hunter2"));
  await ask(page, { do: "hand", name: "Pi", color: { on: "#36c", ink: "#fff" }, watch: true });
  await ask(page, { do: "pick" });
  expect(await ask(page, { do: "picked" })).not.toHaveProperty("stopped");
  await page.getByText("More rows").hover();
  const box = (await page.getByText("More rows").boundingBox())!;
  const frame = await page.evaluate(() => { const { left, top, width, height } = document.documentElement.lastElementChild!.getBoundingClientRect(); return { x: left, y: top, width, height }; });
  for (const side of ["x", "y", "width", "height"] as const) expect(frame[side]).toBeCloseTo(box[side], 0);
  // An agent at work in the page is not held up, and does not pick.
  expect((await ask(page, { do: "click", target: await ref(page, "Try both") })).said).toBeDefined();
  expect(await seen(page)).toEqual([]);
  await page.getByText("More rows").click();
  expect(await seen(page)).toEqual([]);
  const told = (await ask(page, { do: "picked" })) as Told & { picked: { what: string; path: string; code: string; look: string } };
  expect(told.taken).toBe(false);
  expect(told.picked).toMatchObject({ what: '"More rows"', code: '<div class="chip">More rows</div>' });
  expect(await page.locator(told.picked.path).textContent()).toBe("More rows");
  expect(told.picked.look).toMatch(/^\d+ by \d+, color rgb/);
  // It is over: the frame is gone and the page takes clicks again.
  await ask(page, { do: "hand" });
  expect(await text(page)).toBe(before);
  await page.getByText("More rows").click();
  expect(await seen(page)).toEqual(["chip"]);
  expect(await ask(page, { do: "picked" })).toMatchObject({ stopped: true });
});

test("what was typed into a field is not in what a person points at, and Escape lets it be", async ({ page }) => {
  await page.locator("#secret").evaluate((field) => field.setAttribute("value", "hunter2"));
  await ask(page, { do: "pick" });
  await page.locator("form").click({ position: { x: 2, y: 2 } });
  const told = (await ask(page, { do: "picked" })) as Told & { picked: { code: string } };
  expect(told.picked.code).toContain("<form");
  expect(JSON.stringify(told)).not.toContain("hunter2");
  await ask(page, { do: "pick" });
  await page.keyboard.press("Escape");
  expect(await ask(page, { do: "picked" })).toMatchObject({ stopped: true });
});
