import assert from "node:assert/strict";
import { execFileSync, spawnSync } from "node:child_process";
import { copyFileSync, mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { createRequire } from "node:module";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterEach, beforeEach, test } from "node:test";
import { fileURLToPath } from "node:url";

const cli = createRequire(import.meta.url).resolve("@tauri-apps/cli/tauri.js");
const tauri = (...args) => execFileSync(process.execPath, [cli, ...args], { stdio: "ignore", env: { PATH: process.env.PATH } });
const FILES = ["Fibril-0.1.4-mac-aarch64.app.tar.gz", "Fibril-0.1.4-linux-x86_64.AppImage"];
let root;
beforeEach(() => {
  root = mkdtempSync(join(tmpdir(), "feed-"));
  for (const folder of ["scripts", "src-tauri", "release"]) mkdirSync(join(root, folder));
  copyFileSync(fileURLToPath(new URL("./update-feed.mjs", import.meta.url)), join(root, "scripts/update-feed.mjs"));
  writeFileSync(join(root, "CHANGELOG.md"), "## [0.1.4] - 2027-01-31\n\nNew things\n");
  for (const name of ["owner", "other"]) tauri("signer", "generate", "-w", join(root, name), "-p", "pw");
  const pubkey = readFileSync(join(root, "owner.pub"), "utf8").trim();
  writeFileSync(join(root, "src-tauri/tauri.conf.json"), JSON.stringify({ version: "0.1.4" }));
  writeFileSync(join(root, "src-tauri/update-key.pub"), pubkey);
  for (const file of FILES) {
    writeFileSync(join(root, "release", file), "app");
    sign("owner", file);
  }
});
afterEach(() => rmSync(root, { recursive: true, force: true }));
const sign = (key, file) => tauri("signer", "sign", "-f", join(root, key), "-p", "pw", join(root, "release", file));
const feed = () => spawnSync(process.execPath, [join(root, "scripts/update-feed.mjs"), join(root, "release"), "0.1.4"]).status;

test("takes files signed with the owner's key", () => assert.equal(feed(), 0));

test("refuses a file that changed after it was signed", () => {
  writeFileSync(join(root, "release", FILES[1]), "repacked");
  assert.notEqual(feed(), 0);
});

test("refuses a file signed with another key", () => {
  sign("other", FILES[0]);
  assert.notEqual(feed(), 0);
});
