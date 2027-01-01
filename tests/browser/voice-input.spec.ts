import { expect, test, type Page } from "@playwright/test";

const FIXTURE = "/tests/browser/voice-input.html";

type Probe = {
  transcribed: number[];
  opened: number;
  canceled: number;
};

function probe(page: Page): Promise<Probe> {
  return page.evaluate(() => {
    const { transcribed, opened, canceled } = (
      window as unknown as { __voice: Probe }
    ).__voice;
    return { transcribed, opened, canceled };
  });
}

const mic = (page: Page) => page.locator("[data-voice-input] button");
const state = (page: Page) =>
  page.locator("[data-voice-input]").getAttribute("data-voice-input");

test("the mic button records, shows elapsed time, transcribes and inserts at the caret", async ({
  page,
}) => {
  await page.goto(FIXTURE);
  const field = page.getByRole("textbox", { name: "Message" });
  await expect(page.getByRole("button", { name: "Voice input" })).toBeVisible();

  // It sits just left of Send, the same size.
  const micBox = await mic(page).boundingBox();
  const sendBox = await page
    .getByRole("button", { name: "Send" })
    .boundingBox();
  expect(micBox && sendBox).toBeTruthy();
  expect(Math.abs(micBox!.width - sendBox!.width)).toBeLessThan(1);
  expect(micBox!.x + micBox!.width).toBeLessThanOrEqual(sendBox!.x);

  await field.click();
  await field.press("End");
  await page.getByRole("button", { name: "Voice input" }).click();
  await expect(
    page.getByRole("button", { name: "Stop and transcribe" }),
  ).toHaveAttribute("aria-pressed", "true");
  await expect(page.getByRole("timer")).toHaveText("0:01", { timeout: 3000 });
  // The caret stayed in the composer.
  await expect(field).toBeFocused();

  await page.getByRole("button", { name: "Stop and transcribe" }).click();
  await expect(
    page.getByRole("button", { name: "Transcribing" }),
  ).toBeDisabled();
  await expect(page.getByRole("status")).toHaveText("Transcribing…");
  expect(await state(page)).toBe("transcribing");

  const sent = await probe(page);
  // 16 kHz mono 16-bit: 32,000 bytes a second, plus the 44 byte header.
  expect(sent.transcribed).toHaveLength(1);
  expect(sent.transcribed[0]).toBeGreaterThan(44 + 32_000);
  expect((sent.transcribed[0] - 44) % 2).toBe(0);

  await page.evaluate(() =>
    (
      window as unknown as {
        __voice: { finishTranscription: (text: string) => void };
      }
    ).__voice.finishTranscription("the login bug"),
  );
  await expect(page.getByRole("button", { name: "Voice input" })).toBeVisible();
  await expect(field).toHaveValue("Fix the login bug");
  await expect(field).toBeFocused();
});

test("Escape cancels a recording and the shortcut toggles it", async ({
  page,
}) => {
  await page.goto(FIXTURE);
  const field = page.getByRole("textbox", { name: "Message" });
  await field.click();
  await page.keyboard.press("ControlOrMeta+Shift+M");
  await expect(
    page.getByRole("button", { name: "Stop and transcribe" }),
  ).toBeVisible();
  await page.keyboard.press("Escape");
  await expect(page.getByRole("button", { name: "Voice input" })).toBeVisible();
  const after = await probe(page);
  expect(after.canceled).toBe(1);
  expect(after.transcribed).toHaveLength(0);
  await expect(field).toHaveValue("Fix ");

  await page.keyboard.press("ControlOrMeta+Shift+M");
  await expect(page.getByRole("timer")).toHaveText("0:01", { timeout: 3000 });
  await page.keyboard.press("ControlOrMeta+Shift+M");
  await expect(
    page.getByRole("button", { name: "Transcribing" }),
  ).toBeVisible();
});

test("the mic button is hidden until a model is downloaded, where setup is out of reach", async ({
  page,
}) => {
  await page.goto(`${FIXTURE}?setup=missing`);
  await expect(page.getByRole("button", { name: "Send" })).toBeVisible();
  await page.waitForTimeout(200);
  await expect(page.locator("[data-voice-input]")).toHaveCount(0);
});

test("Settings, Voice shows what is missing and downloads the model with progress", async ({
  page,
}) => {
  await page.goto(`${FIXTURE}?page=settings&setup=missing`);
  await expect(
    page.getByText("Download a model to use the mic button."),
  ).toBeVisible();
  await page
    .getByRole("button", { name: "Download", exact: true })
    .first()
    .click();
  await page.evaluate(() =>
    (
      window as unknown as {
        __voice: {
          reportProgress: (p: { received: number; total: number }) => void;
        };
      }
    ).__voice.reportProgress({ received: 182_839_392, total: 731_357_568 }),
  );
  await expect(page.getByRole("progressbar")).toHaveAttribute(
    "aria-valuenow",
    "25",
  );
  await expect(page.getByText("25%")).toBeVisible();
  await page.evaluate(() =>
    (
      window as unknown as { __voice: { finishDownload: () => void } }
    ).__voice.finishDownload(),
  );
  await expect(page.getByRole("button", { name: "Delete" })).toBeVisible();
  await expect(page.getByRole("progressbar")).toHaveCount(0);
  expect(
    await page.evaluate(
      () =>
        document.documentElement.scrollWidth <=
        document.documentElement.clientWidth,
    ),
  ).toBe(true);

  await page.getByRole("button", { name: "Test microphone" }).click();
  await expect(page.getByText("Heard you. Peak level 10%.")).toBeVisible();
});

test("words appear while speaking and leave the user's own typing alone", async ({
  page,
}) => {
  await page.goto(FIXTURE);
  const field = page.getByRole("textbox", { name: "Message" });
  const hear = (text: string) =>
    page.evaluate(
      (value) =>
        (
          window as unknown as { __voice: { hear: (text: string) => void } }
        ).__voice.hear(value),
      text,
    );
  await field.click();
  await page.keyboard.press("End");
  await page.keyboard.press("ControlOrMeta+Shift+M");
  await expect(page.getByRole("timer")).toBeVisible();
  await hear("the log in");
  await expect(field).toHaveValue("Fix the log in");
  await hear("the login bug");
  await expect(field).toHaveValue("Fix the login bug");
  // Typed at the start while the text goes on.
  // Not the Home key: on a Mac it leaves the cursor where it is.
  await field.evaluate((box: HTMLTextAreaElement) => box.setSelectionRange(0, 0));
  await page.keyboard.type("Now: ");
  await hear("the login bug on Linux");
  await expect(field).toHaveValue("Now: Fix the login bug on Linux");
  await page.keyboard.type("please ");
  await expect(field).toHaveValue("Now: please Fix the login bug on Linux");
  // Deleting everything by hand is not sending: the recording goes on.
  await page.keyboard.press("ControlOrMeta+A");
  await page.keyboard.press("Delete");
  await page.waitForTimeout(400);
  await expect(page.getByRole("timer")).toBeVisible();
  await hear("the login bug on Linux today");
  await expect(field).toHaveValue("today");
  await page.keyboard.press("Escape");
  await expect(page.getByRole("button", { name: "Voice input" })).toBeVisible();
  await expect(field).toHaveValue("");
});
