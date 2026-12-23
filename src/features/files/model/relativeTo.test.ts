import { expect, it } from "vitest";
import { relativeTo } from "./relativeTo";

it("names a file from the document's own folder", () => {
  expect(relativeTo("/repo/docs/guide.md", "/repo/docs/a b.png")).toBe("a%20b.png");
  expect(relativeTo("/repo/docs/guide.md", "/repo/img/a.png")).toBe("../img/a.png");
  expect(relativeTo("/repo/guide.md", "/elsewhere/a.png")).toBe("/elsewhere/a.png");
});
