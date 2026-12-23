import { mkdirSync, mkdtempSync, realpathSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterEach, beforeEach, expect, it } from "vitest";
import { frontmatter, hostSkills } from "./skills";

let home: string;
let project: string;
const put = (path: string, text: string) => {
  mkdirSync(join(path, ".."), { recursive: true });
  writeFileSync(path, text);
};
const skill = (root: string, folder: string, head = "") =>
  put(join(root, folder, "SKILL.md"), `---\n${head}\n---\nBody of ${folder}\n`);
const listed = async () => (await hostSkills(project, home)).map((one) => `${one.name} ${one.scope} ${one.source}: ${one.description}`);

beforeEach(() => {
  home = realpathSync(mkdtempSync(join(tmpdir(), "skills-home-")));
  project = join(home, "work/kit");
  mkdirSync(project, { recursive: true });
});
afterEach(() => rmSync(home, { recursive: true, force: true }));

it("lists the skills of the project and the account, and the first of a name wins", async () => {
  skill(join(project, ".agents/skills"), "tidy", "name: tidy\ndescription: \"From the project\"");
  skill(join(home, ".agents/skills"), "tidy", "description: From the account");
  skill(join(home, ".claude/skills"), "Release Notes", "description: >\n  Writes\n  the notes");
  skill(join(home, ".pi/agent/skills"), "plan", "name: Not A Name\ndescription: Plans");
  put(join(home, ".codex/skills/no-file/readme.md"), "nothing");
  skill(join(home, ".codex/skills"), ".hidden", "description: no");
  expect(await listed()).toEqual([
    "plan user pi: Plans",
    "release-notes user claude: Writes the notes",
    "tidy project agents: From the project",
  ]);
});

it("brings the skills of Claude Code's plugins that are switched on", async () => {
  for (const name of ["on", "off", "elsewhere", "here"]) skill(join(home, `plugins/${name}/skills`), "make", `description: ${name}`);
  put(join(home, ".claude/plugins/installed_plugins.json"), JSON.stringify({
    plugins: {
      "on@shop": [{ installPath: "~/plugins/on", scope: "user" }],
      "off@shop": [{ installPath: "~/plugins/off" }],
      "elsewhere@shop": [{ installPath: "~/plugins/elsewhere", scope: "project", projectPath: join(home, "other") }],
      "here@shop": { installPath: "plugins/here", scope: "local", projectPath: project },
    },
  }));
  put(join(home, ".claude/settings.json"), JSON.stringify({ enabledPlugins: { "off@shop": false, "on@shop": false } }));
  put(join(project, ".claude/settings.json"), JSON.stringify({ enabledPlugins: { "on@shop": true } }));
  expect(await listed()).toEqual(["here:make project claude: here", "on:make user claude: on"]);
});

it("reads a head with Windows line ends, a mark at the start, or none at all", () => {
  expect(frontmatter("\uFEFF---\r\nname: a-b\r\ndescription: |\r\n  one\r\n  two\r\nother: x\r\n---\r\nBody", "f")).toEqual({ name: "a-b", description: "one\ntwo" });
  expect(frontmatter("# Just text", "folder")).toEqual({ name: "folder", description: "" });
});
