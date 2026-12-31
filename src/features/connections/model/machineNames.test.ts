// @vitest-environment happy-dom
import { expect, it } from "vitest";
import { typedNames } from "../../model-handoff/model/modelMentions";
import { machineNames, storeCatalog } from "./machineModels";
import type { HostModelCatalog } from "./protocol";
import { rememberRemoteProject } from "./remoteProjects";

it("knows the names of a machine's own models, for the quick window", () => {
  const { key } = rememberRemoteProject("env", { id: "project", name: "repo", cwd: "/home/me/repo" });
  expect(machineNames(key)).toEqual([]);
  storeCatalog("env", { models: { claude: [{ id: "claude:three", harness: "claude", name: "Only There", nativeId: "three", settings: [] }] }, errors: {} } as HostModelCatalog);
  expect(typedNames("@Only-There builds it", machineNames(key))).toEqual(["Only-There"]);
  expect(machineNames("/code/here")).toBeUndefined();
});
