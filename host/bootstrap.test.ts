import { execFileSync, spawn } from "node:child_process";
import { createHash } from "node:crypto";
import { existsSync, mkdirSync, mkdtempSync, readdirSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterEach, describe, expect, it } from "vitest";

// Runs the real setup script with a stand-in for `curl` and for Node. Never
// touches the test runner's home folder or its services.

const NODE = "9.9.9";
const target = `${process.platform}-${process.arch}`;
const directories: string[] = [];
afterEach(() => {
  for (const dir of directories.splice(0)) rmSync(dir, { recursive: true, force: true });
});
const quote = (value: string) => `'${value.replaceAll("'", "'\\''")}'`;

/** The files the app packs, with a program that only writes down what it is asked. */
function pack(dir: string, program: string): Buffer {
  const files = join(dir, `files-${program}`);
  mkdirSync(files);
  writeFileSync(
    join(files, "host.mjs"),
    `import { appendFileSync, existsSync } from "node:fs";
const [command, action] = process.argv.slice(2);
if (command === "program") console.log(${JSON.stringify(program)});
else if (command === "idle") process.exit(existsSync(process.env.FIBRIL_TEST_BUSY) ? 1 : 0);
else if (command === "service") {
  appendFileSync(process.env.FIBRIL_TEST_EVENTS, ${JSON.stringify(program)} + " " + action + "\\n");
  appendFileSync(process.env.FIBRIL_TEST_EVENTS + ".args", process.argv.slice(4).join(" ") + "\\n");
}
else if (command === "connection-info") console.log(JSON.stringify({ port: 17374, pid: 123 }));
else process.exit(1);
`,
  );
  const archive = join(dir, `${program}.tar.gz`);
  execFileSync("tar", ["-czf", archive, "-C", files, "host.mjs"]);
  return readFileSync(archive);
}

function machine({ badChecksum = false, nodeRuns = true } = {}) {
  const dir = mkdtempSync(join(tmpdir(), "fibril-bootstrap-"));
  directories.push(dir);
  const home = join(dir, "home with spaces ' and $data");
  const name = `node-v${NODE}-${target}`;
  mkdirSync(join(dir, "node", name, "bin"), { recursive: true });
  mkdirSync(home);
  writeFileSync(join(dir, "node", name, "LICENSE"), "Node's license");
  writeFileSync(
    join(dir, "node", name, "bin/node"),
    nodeRuns ? `#!/bin/sh\n[ "$1" = --version ] && { echo v${NODE}; exit; }\nexec ${quote(process.execPath)} "$@"\n` : "#!/bin/sh\nexit 127\n",
    { mode: 0o755 },
  );
  const download = join(dir, "node.tar.gz");
  execFileSync("tar", ["-czf", download, "-C", join(dir, "node"), name]);
  const sum = badChecksum ? "0".repeat(64) : createHash("sha256").update(readFileSync(download)).digest("hex");
  const bin = join(dir, "tools");
  mkdirSync(bin);
  writeFileSync(
    join(bin, "curl"),
    `#!/bin/sh\nfor arg do case "$arg" in https://*) printf '%s\\n' "$arg" >> "$FIBRIL_TEST_DOWNLOADS" ;; esac; last="$arg"; done\ncp ${quote(download)} "$last"\n`,
    { mode: 0o755 },
  );
  const path = (file: string) => join(dir, file);
  const lines = (file: string) => (existsSync(path(file)) ? readFileSync(path(file), "utf8").trim().split("\n") : []);
  return {
    base: join(home, ".fibril-host"),
    events: () => lines("events"),
    asked: () => lines("events.args"),
    downloads: () => lines("downloads"),
    chatRuns: () => writeFileSync(path("busy"), ""),
    connect: (program: string, update = false) => {
      const archive = pack(mkdtempSync(join(dir, "app-")), program).toString("base64").replace(/(.{76})/g, "$1\n");
      const script = readFileSync("src-tauri/src/remote_bootstrap.sh", "utf8")
        .replace("@@PROGRAM@@", quote(program))
        .replace("@@NODE@@", quote(NODE))
        .replace("@@PORT@@", "17374")
        .replace("@@NODE_SHA256@@", `    ${target}) NODE_SHA256=${sum} ;;`)
        .replace("@@ARCHIVE@@", () => archive);
      expect(script).not.toContain("@@");
      return new Promise<{ code: number | null; out: string; error: string }>((resolve, reject) => {
        const child = spawn("sh", ["-c", "umask 0027; exec sh -s"], {
          env: {
            PATH: `${bin}:/usr/bin:/bin`,
            HOME: home,
            FIBRIL_TEST_EVENTS: path("events"),
            FIBRIL_TEST_DOWNLOADS: path("downloads"),
            FIBRIL_TEST_BUSY: path("busy"),
            FIBRIL_HOST_UPDATE: update ? "1" : "0",
          },
          signal: AbortSignal.timeout(20_000),
        });
        let out = "";
        let error = "";
        child.stdout.on("data", (data) => (out += data));
        child.stderr.on("data", (data) => (error += data));
        child.on("error", reject);
        child.on("close", (code) => resolve({ code, out, error }));
        child.stdin.end(script);
      });
    },
  };
}

describe.skipIf(process.platform === "win32")("setting up a machine", () => {
  it("fetches Node once, unpacks the program that came with it, and starts it", async () => {
    const rig = machine();
    const first = await rig.connect("one");
    expect(first.error).toBe("");
    expect(first.code).toBe(0);
    expect(JSON.parse(first.out).port).toBe(17374);
    expect(rig.downloads()).toEqual([`https://nodejs.org/dist/v${NODE}/node-v${NODE}-${target}.tar.gz`]);
    expect(readdirSync(join(rig.base, "node", `node-v${NODE}-${target}`)).sort()).toEqual(["LICENSE", "bin"]);
    expect(execFileSync(join(rig.base, "bin/fibril-host"), ["program"], { encoding: "utf8" }).trim()).toBe("one");

    expect((await rig.connect("one")).code).toBe(0);
    expect(rig.downloads()).toHaveLength(1);
    expect(rig.events()).toEqual(["one install", "one install"]);
    // The setup's own files are private. What chats make there is not up to it.
    expect(rig.asked()[0]).toBe("--port 17374 --umask 0027");
    expect(readdirSync(rig.base).filter((name) => name.startsWith(".install"))).toEqual([]);
  });

  it("puts a newer program in place when no chat runs there, and keeps Node", async () => {
    const rig = machine();
    await rig.connect("one");
    expect((await rig.connect("two")).code).toBe(0);
    expect(rig.events()).toEqual(["one install", "one uninstall", "two install"]);
    expect(rig.downloads()).toHaveLength(1);
    expect(readdirSync(join(rig.base, "program"))).toEqual(["two"]);
  });

  it("leaves the program alone while a chat runs, unless an update is asked for", async () => {
    const rig = machine();
    await rig.connect("one");
    rig.chatRuns();
    expect((await rig.connect("two")).code).toBe(0);
    expect(rig.events()).toEqual(["one install", "one install"]);
    expect((await rig.connect("two", true)).code).toBe(0);
    expect(rig.events().slice(2)).toEqual(["one uninstall", "two install"]);
  });

  it("uses nothing from a download that does not match its checksum", async () => {
    const rig = machine({ badChecksum: true });
    const result = await rig.connect("one");
    expect(result.code).not.toBe(0);
    expect(result.error).toContain("does not match its checksum");
    expect(existsSync(join(rig.base, "bin/fibril-host"))).toBe(false);
    expect(readdirSync(join(rig.base, "node"))).toEqual([]);
    expect(rig.events()).toEqual([]);
  });

  it("says so when Node does not run on the machine", async () => {
    const result = await machine({ nodeRuns: false }).connect("one");
    expect(result.code).not.toBe(0);
    expect(result.error).toContain(`Node ${NODE} does not run on this machine`);
  });
});
