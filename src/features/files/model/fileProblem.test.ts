import { expect, it } from "vitest";
import { fileProblem } from "./fileProblem";

it("says in words why a file cannot be shown", () => {
  expect(fileProblem("/kit/docs/areas.md", "/kit/docs/areas.md: No such file or directory (os error 2)")).toEqual({ title: "areas.md is no longer there", text: "It was moved, renamed or deleted.", gone: true });
  expect(fileProblem("/kit/secret", "/kit/secret: Permission denied (os error 13)")).toMatchObject({ title: "Couldn’t open secret", text: "The system does not let Fibril read it." });
  expect(fileProblem("/kit/big.log", "The file is larger than 10 MB")).toMatchObject({ title: "Couldn’t open big.log", text: "The file is larger than 10 MB", gone: false });
});
