import { describe, expect, it } from "vitest";
import { BACKGROUND_SWATCHES, hexToHsv, hsvToHex } from "./chatTheme";

describe("the color picker's numbers", () => {
  it("gives every swatch and corner color back", () => {
    for (const hex of [...BACKGROUND_SWATCHES, "#ff0000", "#00ff00", "#0000ff", "#ffffff", "#000000", "#14261f", "#ff00ff", "#123456"]) expect(hsvToHex(hexToHsv(hex))).toBe(hex);
  });
  it("wraps a full turn of hue back to red", () => expect(hsvToHex([360, 1, 1])).toBe("#ff0000"));
});
