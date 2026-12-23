// Builds the program Fibril puts on another machine: `build/host/`, and the same
// as one archive that `src-tauri/build.rs` puts into the app. The app sends the
// archive over SSH; the machine fetches Node from nodejs.org itself
// (`node-runtime.json`).
import { execFileSync } from "node:child_process";
import { createHash } from "node:crypto";
import { copyFile, mkdir, readFile, rm, writeFile } from "node:fs/promises";
import { build } from "esbuild";

const out = "build/host";
const ARCHIVE = "fibril-host.tar.gz";
await rm(out, { recursive: true, force: true });
await mkdir(out, { recursive: true });
await build({
  entryPoints: ["host/cli.ts"],
  outfile: `${out}/host.mjs`,
  bundle: true,
  platform: "node",
  format: "esm",
  target: "node24",
  loader: { ".ps1": "text" },
  define: { "import.meta.hot": "undefined" },
  // What code shared with the desktop app asks of the app, the host answers.
  alias: { "@tauri-apps/api/core": "./host/tauri-core.ts" },
});
await copyFile("host/provider-guard.mjs", `${out}/provider-guard.mjs`);
// Makes Pi ask before it acts. The app writes its own copy for local chats.
await copyFile("src-tauri/resources/pi/ask-first.ts", `${out}/ask-first.ts`);

// The program's name for itself: the app's version and what is in it, so that
// the app can tell whether a machine runs the same one.
const hash = createHash("sha256");
for (const file of ["host.mjs", "provider-guard.mjs", "ask-first.ts"]) hash.update(await readFile(`${out}/${file}`));
const { version } = JSON.parse(await readFile("package.json", "utf8"));
const program = `${version}-${hash.digest("hex").slice(0, 12)}`;
await writeFile(`${out}/program.json`, JSON.stringify({ program }));
await copyFile("LICENSE", `${out}/LICENSE`);
await copyFile("NOTICE", `${out}/NOTICE`);
execFileSync("tar", ["-czf", ARCHIVE, "host.mjs", "provider-guard.mjs", "ask-first.ts", "program.json", "LICENSE", "NOTICE"], { cwd: out });
console.log(`${out}/${ARCHIVE} (${program})`);
