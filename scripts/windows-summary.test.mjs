import assert from "node:assert/strict";
import { test } from "node:test";
import { summary } from "./windows-summary.mjs";

const logs = {
  types: "src/a.ts(3,4): error TS2322: Type 'x'.\r\n",
  units: "\u001b[31m FAIL \u001b[39m src/a.test.ts > works\n FAIL  src/a.test.ts > works\n FAIL  src/b.test.ts > also\n",
  rust: "test git::paths ... FAILED\ntest git::fine ... ok\nerror: test failed, to rerun pass `-p fibril`\n",
  build: "",
};

test("the part with the most faults comes first, and each fault once", () => {
  const text = summary([["types", "failure"], ["units", "failure"], ["rust", "failure"], ["build", "success"]], (part) => logs[part]);
  assert.match(text, /\| units \| failure \| 2 \|\n\| types \| failure \| 1 \|\n\| rust \| failure \| 1 \|\n\| build \| success \| 0 \|/);
  assert.match(text, /- `src\/b\.test\.ts > also`/);
  assert.match(text, /- `git::paths`/);
  assert.doesNotMatch(text, /git::fine|to rerun/);
});
