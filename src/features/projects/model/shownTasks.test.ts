// @vitest-environment happy-dom
import { expect, it } from "vitest";
import { shownFolders } from "./shownTasks";

it("gives the folder of a task to the project that the task is listed under", () => {
  const tasks = [{ id: "rig/a", cwd: "remote://rig/results" }, { id: "rig/b", cwd: "remote://rig/other" }];
  expect([...shownFolders(tasks, { "rig/a": "/work/derm", "rig/gone": "/work/kit" })]).toEqual([["remote://rig/results", "/work/derm"]]);
});
