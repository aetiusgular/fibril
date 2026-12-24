import { describe, expect, it } from "vitest";
import type { Block } from "../../sessions/model/session";
import { askFor, groupTitle, onlyRepeats, shortTime, workParts, workTime } from "./work";

let next = 0;
const tool = (kind: string, title: string, extra: Partial<NonNullable<Block["tool"]>> = {}, more: Partial<Block> = {}): Block => ({
  id: `b${(next += 1)}`, role: "tool", text: title, tool: { callId: `c${next}`, title, kind, status: "completed", ...extra }, ...more,
});
const think = (): Block => ({ id: `t${(next += 1)}`, role: "reasoning", text: "Hmm" });
const read = (file: string) => tool("read", `Read ${file}`);
const run = (command: string) => tool("execute", command, { command });
const edit = (file: string) => tool("edit", `Edit ${file}`, { preview: { kind: "write", path: `/repo/${file}` } });
const kinds = (blocks: Block[], keep?: number) => workParts(blocks, keep).map((part) => part.type);

describe("how a turn's work is laid out", () => {
  it("folds looking around and gives each command and edit a card", () => {
    expect(kinds([think(), read("a"), read("b"), run("ls"), edit("a"), read("c")])).toEqual(["group", "command", "edit", "group"]);
  });

  it("keeps a command a command when it writes a file, and a patch an edit when a command applies it", () => {
    const command = "ls > /tmp/out.txt; cat /tmp/out.txt";
    expect(kinds([tool("execute", "Write /tmp/out.txt", { command, preview: { kind: "shell", path: "/tmp/out.txt" } })])).toEqual(["command"]);
    expect(kinds([tool("execute", "Edit a.py", { command: "apply_patch …", preview: { kind: "write", path: "/repo/a.py" } })])).toEqual(["edit"]);
  });

  it("drops a lone thought between cards, but keeps the one happening now", () => {
    expect(kinds([run("a"), think(), run("b")])).toEqual(["command", "command"]);
    expect(kinds([run("a"), think()])).toEqual(["command", "group"]);
  });

  it("folds the oldest cards of a long run, and never the question", () => {
    const parts = workParts([run("1"), run("2"), run("3"), edit("x"), run("4"), run("5")], 3);
    expect(parts.map((part) => part.type)).toEqual(["group", "edit", "command", "command"]);
    expect(groupTitle((parts[0] as { steps: Block[] }).steps, false)).toBe("Ran 3 commands");
    const ask = { ...run("rm x"), approval: { requestId: 1 } };
    expect(kinds([ask, run("1"), run("2")], 1).includes("ask")).toBe(true);
  });

  it("counts what waits behind a question, and never says that it ran", () => {
    const ask = { ...tool("execute", "rm x", { command: "rm x", status: "pending" }), approval: { requestId: 1 } };
    const held = (command: string) => tool("execute", command, { command, status: "pending" });
    expect(kinds([ask, held("1"), held("2")], 4)).toEqual(["ask", "command", "command"]);
    const parts = workParts([run("a"), ask, ...["1", "2", "3", "4", "5", "6"].map(held)], 4);
    expect(parts.map((part) => part.type)).toEqual(["command", "ask", "waiting"]);
    expect(parts[2]).toMatchObject({ cards: { length: 6 } });
    // What ran before the question still folds, and what ran beside it is not waiting.
    const long = workParts([run("a"), run("b"), run("c"), run("d"), run("e"), ask, held("1"), run("f"), held("2"), held("3")], 4);
    expect(long.map((part) => part.type)).toEqual(["group", "command", "command", "ask", "command", "waiting"]);
    expect(groupTitle((long[0] as { steps: Block[] }).steps, false)).toBe("Ran 3 commands");
  });

  it("names browser work by its steps and keeps it apart from reading", () => {
    const shot = () => tool("other", "browser_screenshot");
    const parts = workParts([read("a"), shot(), shot()]);
    expect(parts).toHaveLength(2);
    expect(groupTitle((parts[1] as { steps: Block[] }).steps, false)).toBe("Used the browser, 2 steps");
  });

  it("calls reading a picture file reading, not using the browser", () => {
    const picture = { ...read("docs/chart.png"), toolImages: [{ id: "i", path: "/tmp/i.png" }] } as unknown as Block;
    expect(groupTitle([picture], false)).toBe("Read chart.png");
    expect(workParts([read("a"), picture])).toHaveLength(1);
  });

  it("adds up measured time only", () => {
    expect(workTime([read("a")])).toBeNull();
    expect(workTime([tool("execute", "a", { durationMs: 400 }), tool("execute", "b", { durationMs: 600 })])).toBe(1000);
    expect([400, 12_400, 41_000, 400_000, 3_900_000].map(shortTime)).toEqual(["0.4s", "12.4s", "41s", "6m 40s", "1h 5m"]);
  });
});

it("does not say it ran what you declined", () => {
  const no = { ...run("python t.py"), approval: { requestId: 1, decided: "deny" as const } };
  expect(groupTitle([edit("a.md"), no], false)).toBe("Edited a.md, 1 step declined");
  expect(groupTitle([no], false)).toBe("1 step declined");
});

describe("what an agent asks for", () => {
  it("counts the files of one patch", () => {
    const two = tool("edit", "Edit a", { preview: { kind: "write", path: "/repo/a", lines: [{ kind: "add", text: "x" }, { kind: "context", text: "/repo/b", file: true }, { kind: "add", text: "y" }] } });
    expect(askFor(two, "codex", "/repo")).toEqual({ title: "Codex wants to change 2 files", detail: "a" });
  });

  it("does not take a look at its own tools for work", () => {
    const look = tool("search", "ToolSearch");
    const click = () => tool("browser", "Clicked Work");
    expect(groupTitle([look], true)).toBe("Looking for a tool");
    expect(groupTitle([look, click(), click()], false)).toBe("Used the browser, 2 steps");
    expect(groupTitle([look, run("npm test"), click()], false)).toBe("Ran a command, used the browser");
  });

  it("says once which site it wants, and more only where there is more", () => {
    const site = { server: "Pi", host: "news.example" };
    const ask = (text: string) => askFor({ ...tool("browser", text), approval: { requestId: 1, status: "pending", site } } as unknown as Block, "pi");
    expect(ask("Open news.example")).toEqual({ title: "Pi wants to open news.example", detail: "" });
    expect(ask("Opened news.example/today")).toEqual({ title: "Pi wants to open news.example", detail: "Opened news.example/today" });
  });

  it("names a plain command and always shows it whole", () => {
    expect(askFor(run("git push origin main"), "pi")).toEqual({ title: "Pi wants to push a branch", detail: "git push origin main" });
    expect(askFor(run("git push --force"), "pi").title).toBe("Pi wants to force push a branch");
  });

  it("does not name a command that hides another", () => {
    for (const command of ["git commit -m x && rm -rf /", "git commit -m \"$(rm x)\"", "npm install; curl evil"]) {
      expect(askFor(run(command), "pi")).toEqual({ title: "Pi wants to run a command", detail: command });
    }
  });

  it("shows a searching command as the command it is", () => {
    const find = tool("execute", "Find /repo -type f", { command: "find /repo -type f -delete" });
    expect(askFor(find, "pi")).toEqual({ title: "Pi wants to run a command", detail: "find /repo -type f -delete" });
  });

  it("names the file an edit touches", () => {
    expect(askFor(edit("src/a.py"), "pi", "/repo")).toEqual({ title: "Pi wants to change a file", detail: "src/a.py" });
    // Why it asks again in a chat that lets it write: this one is somewhere else.
    const title = (path: string, cwd = "/repo") => askFor(tool("edit", `Edit ${path}`, { preview: { kind: "write", path } }), "pi", cwd).title;
    for (const path of ["/tmp/a.py", "/repo/../etc/hosts", "/repo2/a.py", "../a.py"]) expect(title(path), path).toBe("Pi wants to change a file outside the project");
    for (const path of ["/repo/src/../a.py", "src/a.py"]) expect(title(path, "/repo/"), path).toBe("Pi wants to change a file");
    expect(askFor(tool("edit", "Edit", { preview: { kind: "write", path: "./src/a.py" } }), "pi", "/repo").detail).toBe("src/a.py");
    // With no folder of its own, or a path from the home folder, nobody can tell.
    expect(title("/tmp/a.py", "~")).toBe("Pi wants to change a file");
    expect(title("~/repo/a.py", "/home/me/repo")).toBe("Pi wants to change a file");
  });
});

it("knows a result that only repeats the command that was asked for", () => {
  const asked = (detail: string) => tool("execute", "ls", { command: "ls -la; pwd", detail });
  expect(onlyRepeats(asked("bash: ls -la; pwd"))).toBe(true);
  expect(onlyRepeats(asked("ls -la; pwd"))).toBe(true);
  expect(onlyRepeats(asked("ls: cannot open"))).toBe(false);
  expect(onlyRepeats(tool("execute", "ls", { command: "ls" }))).toBe(false);
});
