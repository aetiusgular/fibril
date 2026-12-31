import assert from "node:assert/strict";
import { execFileSync, spawnSync } from "node:child_process";
import { existsSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterEach, beforeEach, test } from "node:test";
import { fileURLToPath } from "node:url";
import { checkFeed } from "./update-feed.mjs";

const script = fileURLToPath(new URL("./update-feed.mjs", import.meta.url));
const repo = (path) => readFileSync(new URL(`../${path}`, import.meta.url), "utf8");
const version = JSON.parse(repo("src-tauri/tauri.conf.json")).version;
const MAC = `Fibril-${version}-mac-aarch64.app.tar.gz`;
const LINUX = `Fibril-${version}-linux-x86_64.AppImage`;
const SIGNED = Buffer.from("untrusted comment: signature\nabc\n").toString("base64");
let folder;
beforeEach(() => {
  folder = mkdtempSync(join(tmpdir(), "feed-"));
  for (const name of [MAC, LINUX]) {
    writeFileSync(join(folder, name), "app");
    writeFileSync(join(folder, `${name}.sig`), `${SIGNED}\n`);
  }
});
afterEach(() => rmSync(folder, { recursive: true, force: true }));
const run = (...args) => spawnSync(process.execPath, [script, ...args], { encoding: "utf8" });
const refuses = (says, ...args) => {
  const { status, stderr } = run(...(args.length ? args : [folder, version]));
  assert.notEqual(status, 0);
  assert.match(stderr, says);
  assert.equal(existsSync(join(folder, "latest.json")), false);
};

test("writes the feed from the files and their signatures", () => {
  execFileSync(process.execPath, [script, folder, version]);
  const feed = JSON.parse(readFileSync(join(folder, "latest.json"), "utf8"));
  assert.equal(feed.version, version);
  assert.match(feed.pub_date, /^\d{4}-\d\d-\d\dT\d\d:\d\d:\d\d(\.\d+)?Z$/);
  assert.ok(feed.notes.length > 20);
  assert.ok(!feed.notes.includes("## ["));
  const at = `https://github.com/aetiusgular/fibril/releases/download/v${version}`;
  assert.deepEqual(feed.platforms, {
    "darwin-aarch64": { url: `${at}/${MAC}`, signature: SIGNED },
    "linux-x86_64": { url: `${at}/${LINUX}`, signature: SIGNED },
  });
  // Again, over the one that is there.
  assert.equal(run(folder, version).status, 0);
});

test("refuses a missing or an empty signature", () => {
  writeFileSync(join(folder, `${LINUX}.sig`), " \n");
  refuses(/signature.*AppImage|AppImage.*signature/i);
  rmSync(join(folder, `${LINUX}.sig`));
  refuses(/signature.*AppImage|AppImage.*signature/i);
});

test("refuses a missing file, and two for one system", () => {
  writeFileSync(join(folder, "Fibril-other.AppImage"), "app");
  refuses(/AppImage/);
  rmSync(join(folder, "Fibril-other.AppImage"));
  rmSync(join(folder, MAC));
  refuses(/app\.tar\.gz/);
});

test("refuses a version that does not fit", () => {
  for (const wrong of ["", "1.2", `v${version}`, `${version}-beta`, "99.0.0"]) refuses(/version|usage/i, folder, wrong);
  refuses(/usage/i, folder);
  refuses(/./, join(folder, "nowhere"), version);
});

test("refuses a file of another version", () => {
  for (const end of ["", ".sig"]) {
    writeFileSync(join(folder, `Fibril-0.0.1-linux-x86_64.AppImage${end}`), SIGNED);
    rmSync(join(folder, LINUX + end));
  }
  refuses(/0\.0\.1/);
});

test("refuses an address that is not of this repository and version", () => {
  const feed = (url) => ({ version: "1.2.3", platforms: { "linux-x86_64": { url, signature: SIGNED } } });
  const good = "https://github.com/aetiusgular/fibril/releases/download/v1.2.3/Fibril-1.2.3-linux-x86_64.AppImage";
  checkFeed(feed(good), "1.2.3");
  for (const url of [
    good.replace("aetiusgular", "someone"),
    good.replace("https", "http"),
    good.replace("v1.2.3/", "v1.2.2/"),
    good.replace("v1.2.3/", "v1.2.3/../v1.2.2/"),
    good.replace("github.com", "github.com.example.org"),
    "",
  ])
    assert.throws(() => checkFeed(feed(url), "1.2.3"), /address/);
});

test("a build is signed only when the key is there, and the AppImage after it was repacked", () => {
  assert.equal(JSON.parse(repo("src-tauri/tauri.release.conf.json")).bundle.createUpdaterArtifacts, true);
  assert.equal(JSON.parse(repo("src-tauri/tauri.conf.json")).bundle.createUpdaterArtifacts, false);
  for (const name of ["mac-app", "linux-app"]) {
    const text = repo(`.github/workflows/${name}.yml`);
    assert.match(text, /if \[ -n "\$TAURI_SIGNING_PRIVATE_KEY" \]; then\n\s+npm run tauri build -- [^\n]*--config src-tauri\/tauri\.release\.conf\.json\n\s+else\n\s+npm run tauri build -- --bundles [a-z,]+\n/);
    assert.doesNotMatch(text, /echo[^\n]*TAURI_SIGNING|set -x/);
  }
  const linux = repo(".github/workflows/linux-app.yml");
  assert.ok(linux.indexOf("repack-appimage.sh") < linux.indexOf("tauri signer sign"));
  assert.ok(linux.indexOf("tauri signer sign") < linux.indexOf("name: collect"));
});
