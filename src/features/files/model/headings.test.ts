import { expect, it } from "vitest";
import { headingsOf } from "./headings";

it("finds headings and leaves code alone", () => {
  expect(headingsOf("# One\n\n```sh\n# not one\n```\n## `Two` ##\n#no\n")).toEqual([
    { text: "One", level: 1, line: 1 },
    { text: "Two", level: 2, line: 6 },
  ]);
});
