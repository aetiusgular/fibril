import { expect, it, vi } from "vitest";

vi.mock("../../../platform/tauri/platform", async (importOriginal) => ({
  ...(await importOriginal<
    typeof import("../../../platform/tauri/platform")
  >()),
  IS_MAC: false,
  IS_LINUX: true,
}));

import { microphoneError } from "./recorder";
import { voiceShortcutPressed } from "./shortcut";

const key = {
  key: "M",
  code: "KeyM",
  metaKey: false,
  shiftKey: true,
  ctrlKey: true,
  altKey: false,
};

it("is Ctrl+Shift+M on Linux", () => {
  expect(voiceShortcutPressed(key)).toBe(true);
  expect(voiceShortcutPressed({ ...key, ctrlKey: false, metaKey: true })).toBe(
    false,
  );
  expect(voiceShortcutPressed({ ...key, shiftKey: false })).toBe(false);
});

it("does not name macOS settings on Linux", () => {
  expect(microphoneError({ name: "NotAllowedError" })).toBe(
    "The system refused the microphone.",
  );
});
