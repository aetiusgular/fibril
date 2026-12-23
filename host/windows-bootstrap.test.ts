import { afterAll, beforeAll, expect, it } from "vitest";
import {
  copyFileSync,
  existsSync,
  mkdirSync,
  mkdtempSync,
  readFileSync,
  rmSync,
  writeFileSync,
} from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { execFile, execFileSync } from "node:child_process";
import { promisify } from "node:util";
import { createHash } from "node:crypto";
import {
  powershell,
  powershellArgs,
  powershellEnvironment,
  psQuote,
} from "./windows";

/** The real setup script for Windows with a small Node download and program. */
const exec = promisify(execFile);
const windows = process.platform === "win32";
const shell = windows ? powershell() : process.env.FIBRIL_TEST_PWSH;
const NODE = "1.2.3";
let directory: string;
let download: string;
const run = (script: string, env = {}) =>
  exec(shell!, powershellArgs(script), {
    env: powershellEnvironment({ ...process.env, ...env }),
    windowsHide: true,
    timeout: 90_000,
    maxBuffer: 128 * 1024,
  });

const packed = (program: string): string => {
  const folder = mkdtempSync(join(directory, "program-"));
  writeFileSync(
    join(folder, "host.mjs"),
    `import { appendFileSync } from 'node:fs';
const [, , action, what] = process.argv;
if (action === 'program') console.log(${JSON.stringify(program)});
else if (action === 'idle') process.exit(process.env.FIBRIL_TEST_BUSY === '1' ? 1 : 0);
else if (action === 'service') appendFileSync(process.env.FIBRIL_TEST_EVENTS, ${JSON.stringify(program)} + ' ' + what + '\\n');
else if (action === 'connection-info') console.log(JSON.stringify({ port: 17374, pid: 123 }));
else process.exit(1);
`,
  );
  const archive = `${folder}.tar.gz`;
  execFileSync("tar", ["-czf", archive, "-C", folder, "host.mjs"]);
  return readFileSync(archive).toString("base64");
};

beforeAll(async () => {
  if (!shell) return;
  directory = mkdtempSync(join(tmpdir(), "fibril-windows-bootstrap-"));
  const source = join(directory, `node-v${NODE}-win-x64`);
  mkdirSync(source);
  copyFileSync(process.execPath, join(source, "node.exe"));
  writeFileSync(join(source, "LICENSE"), "Node's license");
  download = join(directory, "node.zip");
  await run(
    `$ErrorActionPreference = 'Stop'; Compress-Archive -Path ${psQuote(source)} -DestinationPath ${psQuote(download)} -CompressionLevel Fastest`,
  );
}, 90_000);
afterAll(() => {
  if (directory) rmSync(directory, { recursive: true, force: true });
});

function machine() {
  const folder = mkdtempSync(join(directory, "install-"));
  const base = join(folder, "host with spaces ' $ 日本語");
  const events = join(folder, "events");
  const downloads = join(folder, "downloads");
  const overrides = `
function Download-Fibril([string] $Url, [string] $Destination) {
  Copy-Item -LiteralPath ${psQuote(download)} -Destination $Destination
  Add-Content -LiteralPath ${psQuote(downloads)} -Value $Url
}
${
  windows
    ? ""
    : `function Protect-FibrilDirectory([string] $Path) { }
function Expand-Archive([string] $LiteralPath, [string] $DestinationPath) {
  Microsoft.PowerShell.Archive\\Expand-Archive -LiteralPath $LiteralPath -DestinationPath $DestinationPath
  & chmod +x (Join-Path (Join-Path $DestinationPath 'node-v${NODE}-win-x64') 'node.exe')
}`
}
`;
  const lines = (path: string) => (existsSync(path) ? readFileSync(path, "utf8").trim().split(/\r?\n/) : []);
  return {
    base,
    pointer: () => readFileSync(join(base, "runtime-path"), "utf8"),
    events: () => lines(events),
    downloads: () => lines(downloads),
    setUp: (program: string, { busy = false, update = false, checksum = createHash("sha256").update(readFileSync(download)).digest("hex") } = {}) => {
      const script = readFileSync("src-tauri/src/remote_bootstrap.ps1", "utf8")
        .replace(
          "$base = Join-Path ([Environment]::GetFolderPath('UserProfile')) '.fibril-host'",
          () => `$base = ${psQuote(base)}`,
        )
        .replace("@@PROGRAM@@", () => psQuote(program))
        .replace("@@NODE@@", () => psQuote(NODE))
        .replace("@@PORT@@", () => "17374")
        .replace("@@NODE_X64@@", () => psQuote(checksum))
        .replace("@@NODE_ARM64@@", () => psQuote(checksum))
        .replace("@@ARCHIVE@@", () => psQuote(packed(program)))
        .replace("@@ACL@@", () => readFileSync("host/windows-acl.ps1", "utf8"))
        .replace(
          "New-Item -ItemType Directory -Force -Path $base | Out-Null",
          (line) => `${overrides}\n${line}`,
        );
      expect(script).not.toMatch(/@@[A-Z_0-9]+@@/);
      const file = join(folder, `setup-${program}.ps1`);
      writeFileSync(file, script);
      return run(
        `try { & ([ScriptBlock]::Create([IO.File]::ReadAllText(${psQuote(file)}))) } catch { [Console]::Error.WriteLine($_.Exception.Message); exit 1 }`,
        {
          PROCESSOR_ARCHITECTURE: "AMD64",
          FIBRIL_TEST_EVENTS: events,
          FIBRIL_TEST_BUSY: busy ? "1" : "0",
          FIBRIL_HOST_UPDATE: update ? "1" : "0",
        },
      );
    },
  };
}

it.skipIf(!shell)(
  "sets a Windows machine up once and uses what is there the next time",
  async () => {
    const pc = machine();
    const first = await pc.setUp("one");
    expect(JSON.parse(first.stdout)).toEqual({ port: 17374, pid: 123 });
    const runtime = pc.pointer();
    expect(existsSync(join(runtime, "LICENSE-NODE"))).toBe(true);
    expect(existsSync(join(pc.base, "bin", "fibril-host.cmd"))).toBe(true);
    expect(pc.downloads()).toEqual([
      `https://nodejs.org/dist/v${NODE}/node-v${NODE}-win-x64.zip`,
    ]);
    expect(JSON.parse((await pc.setUp("one")).stdout).port).toBe(17374);
    expect(pc.pointer()).toBe(runtime);
    expect(pc.downloads()).toHaveLength(1);
    expect(pc.events()).toEqual(["one install", "one install"]);
    if (windows) {
      const launcher = join(pc.base, "bin", "fibril-host.cmd");
      const answer = await run(
        `& ${psQuote(launcher)} program; if ($LASTEXITCODE -ne 0) { exit 1 }`,
      );
      expect(answer.stdout.trim()).toBe("one");
    }
  },
  90_000,
);

it.skipIf(!shell)(
  "puts a newer program in place when no chat runs, and otherwise only when asked",
  async () => {
    const pc = machine();
    await pc.setUp("one");
    const runtime = pc.pointer();
    await pc.setUp("two", { busy: true });
    expect(pc.pointer()).toBe(runtime);
    await pc.setUp("two");
    expect(pc.pointer()).not.toBe(runtime);
    await pc.setUp("three", { busy: true, update: true });
    expect(pc.events()).toEqual([
      "one install",
      "one install",
      "one uninstall",
      "two install",
      "two uninstall",
      "three install",
    ]);
  },
  90_000,
);

it.skipIf(!shell)(
  "runs nothing from a Node download with another checksum",
  async () => {
    const pc = machine();
    await expect(
      pc.setUp("one", { checksum: "0".repeat(64) }),
    ).rejects.toThrow("does not match its checksum");
    expect(existsSync(join(pc.base, "runtime-path"))).toBe(false);
    expect(pc.events()).toEqual([]);
  },
  90_000,
);
