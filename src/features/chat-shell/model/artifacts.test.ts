import { expect, it } from "vitest";
import { textLines } from "../ui/ArtifactsPage";
import { artifactName, isArtifactPath, kindLabel, parseSheet, versionAt } from "./artifacts";

it("names what a chat made", () => {
  expect(artifactName("/a/gate-report.html")).toBe("Gate report");
  expect(artifactName("/a/query_test_set.csv")).toBe("Query test set");
  expect(kindLabel("/a/x.html")).toBe("Web page");
  expect([isArtifactPath("/a.html"), isArtifactPath("/a.csv"), isArtifactPath("/a.md"), isArtifactPath("/a.rs")]).toEqual([true, true, false, false]);
});
it("reads a sheet with quotes and line ends in cells", () => {
  expect(parseSheet('a,"b, c"\r\n"say ""hi""","two\nlines"\n', ",")).toEqual([["a", "b, c"], ['say "hi"', "two\nlines"]]);
  expect(parseSheet("a\tb\n1\t\n", "\t")).toEqual([["a", "b"], ["1", ""]]);
  expect(parseSheet("", ",")).toEqual([]);
  expect(parseSheet("1\n2\n3", ",", 2)).toHaveLength(2);
});
it("shows the version a turn left behind", () => {
  const versions = [1, 2, 3].map((n) => ({ n, at: n * 100_000, path: "" }));
  expect(versionAt(versions, 205_000)?.n).toBe(2);
  expect(versionAt(versions, undefined)?.n).toBe(3);
  expect(versionAt([], 1)).toBeUndefined();
});
it("finds the words of a page", () => {
  expect(textLines("<head><style>x{}</style></head><h1>What&nbsp;it asks</h1><p>Two <b>calls</b></p><script>1</script>", true)).toEqual(["What it asks", "Two calls"]);
  expect(textLines("---\na: 1\n---\n# Notes\n\n- **one**", false)).toEqual(["Notes", "one"]);
});
