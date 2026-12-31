import assert from "node:assert/strict";
import { execFileSync, spawnSync } from "node:child_process";
import { createHash, generateKeyPairSync, randomBytes, sign } from "node:crypto";
import { copyFileSync, existsSync, mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { createRequire } from "node:module";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterEach, beforeEach, test } from "node:test";
import { fileURLToPath } from "node:url";
import { checkFeed } from "./update-feed.mjs";

const repo = (path) => readFileSync(new URL(`../${path}`, import.meta.url), "utf8");
const version = JSON.parse(repo("src-tauri/tauri.conf.json")).version;
const MAC = `Fibril-${version}-mac-aarch64.app.tar.gz`;
const LINUX = `Fibril-${version}-linux-x86_64.AppImage`;
const base64 = (...parts) => Buffer.concat(parts.map((part) => Buffer.from(part))).toString("base64");

/** As minisign makes them. */
function newKey() {
  const { publicKey, privateKey } = generateKeyPairSync("ed25519");
  const id = randomBytes(8);
  const raw = publicKey.export({ format: "der", type: "spki" }).subarray(-32);
  return { id, privateKey, pub: base64(`untrusted comment: minisign public key: ABC\n${base64("Ed", id, raw)}\n`) };
}
function signed({ id, privateKey }, data, { alg = "ED", comment = "timestamp:1\tfile:app", said = comment } = {}) {
  const bytes = Buffer.from(data);
  const signature = sign(null, alg === "ED" ? createHash("blake2b512").update(bytes).digest() : bytes, privateKey);
  const whole = sign(null, Buffer.concat([signature, Buffer.from(comment)]), privateKey);
  return base64(`untrusted comment: signature\n${base64(alg, id, signature)}\ntrusted comment: ${said}\n${base64(whole)}\n`);
}

let root;
let folder;
let owner;
beforeEach(() => {
  root = mkdtempSync(join(tmpdir(), "feed-"));
  folder = join(root, "release");
  for (const name of ["scripts", "src-tauri", "release"]) mkdirSync(join(root, name));
  copyFileSync(fileURLToPath(new URL("./update-feed.mjs", import.meta.url)), join(root, "scripts/update-feed.mjs"));
  for (const path of ["CHANGELOG.md", "src-tauri/tauri.conf.json"]) writeFileSync(join(root, path), repo(path));
  owner = newKey();
  writeFileSync(join(root, "src-tauri/update-key.pub"), `${owner.pub}\n`);
  for (const name of [MAC, LINUX]) put(name, "app", signed(owner, "app"));
});
afterEach(() => rmSync(root, { recursive: true, force: true }));
function put(name, data, signature) {
  writeFileSync(join(folder, name), data);
  writeFileSync(join(folder, `${name}.sig`), `${signature}\n`);
}
const run = (...args) => spawnSync(process.execPath, [join(root, "scripts/update-feed.mjs"), ...args], { encoding: "utf8" });
const refuses = (says, ...args) => {
  const { status, stderr } = run(...(args.length ? args : [folder, version]));
  assert.notEqual(status, 0);
  assert.match(stderr, says);
  assert.equal(existsSync(join(folder, "latest.json")), false);
};

test("writes the feed from the files and their signatures", () => {
  // The older kind signs the file itself.
  put(MAC, "app", signed(owner, "app", { alg: "Ed" }));
  const { status, stderr } = run(folder, version);
  assert.equal(status, 0, stderr);
  const feed = JSON.parse(readFileSync(join(folder, "latest.json"), "utf8"));
  assert.equal(feed.version, version);
  assert.match(feed.pub_date, /^\d{4}-\d\d-\d\dT\d\d:\d\d:\d\d(\.\d+)?Z$/);
  assert.ok(feed.notes.length > 20);
  assert.ok(!feed.notes.includes("## ["));
  const at = `https://github.com/aetiusgular/fibril/releases/download/v${version}`;
  const signature = (name) => readFileSync(join(folder, `${name}.sig`), "utf8").trim();
  assert.deepEqual(feed.platforms, {
    "darwin-aarch64": { url: `${at}/${MAC}`, signature: signature(MAC) },
    "linux-x86_64": { url: `${at}/${LINUX}`, signature: signature(LINUX) },
  });
  // Again, over the one that is there.
  assert.equal(run(folder, version).status, 0);
});

test("takes what the Tauri command line signed", () => {
  const cli = createRequire(import.meta.url).resolve("@tauri-apps/cli/tauri.js");
  const tauri = (...args) => execFileSync(process.execPath, [cli, "signer", ...args], { stdio: "ignore", env: { PATH: process.env.PATH } });
  tauri("generate", "-w", join(root, "key"), "-p", "pw");
  copyFileSync(join(root, "key.pub"), join(root, "src-tauri/update-key.pub"));
  refuses(/another key/);
  for (const name of [MAC, LINUX]) tauri("sign", "-f", join(root, "key"), "-p", "pw", join(folder, name));
  const { status, stderr } = run(folder, version);
  assert.equal(status, 0, stderr);
});

test("refuses a file that changed after it was signed, and one that is empty", () => {
  writeFileSync(join(folder, LINUX), "repacked");
  refuses(/AppImage.*changed after it was signed.*sign it again/);
  put(LINUX, "", signed(owner, ""));
  refuses(/AppImage is empty.*again/);
});

test("refuses a file signed with another key, also under the owner's number", () => {
  put(MAC, "app", signed(newKey(), "app"));
  refuses(/app\.tar\.gz.*another key.*sign it again/);
  put(MAC, "app", signed({ ...newKey(), id: owner.id }, "app"));
  refuses(/app\.tar\.gz/);
});

test("refuses a signature whose comment was changed", () => {
  put(LINUX, "app", signed(owner, "app", { said: "timestamp:2\tfile:app" }));
  refuses(/AppImage\.sig.*changed.*sign/);
});

test("refuses to start without the owner's public key", () => {
  for (const wrong of ["", " \n", "RWQ", base64("untrusted comment: minisign public key: ABC\nRWQ\n"), readFileSync(join(folder, `${MAC}.sig`), "utf8")]) {
    writeFileSync(join(root, "src-tauri/update-key.pub"), wrong);
    refuses(/update-key\.pub.*docs\/building\.md/);
  }
  rmSync(join(root, "src-tauri/update-key.pub"));
  refuses(/update-key\.pub.*docs\/building\.md/);
});

test("refuses a missing, an empty or a broken signature", () => {
  const good = signed(owner, "app");
  for (const wrong of [" ", "nonsense", good.slice(0, -12), base64("untrusted comment: signature\nabc\n"), Buffer.from(good, "base64").toString("utf8"), signed(owner, "app", { alg: "XX" })]) {
    put(LINUX, "app", wrong);
    refuses(/signature.*AppImage|AppImage.*signature/i);
  }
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
  put("Fibril-0.0.1-linux-x86_64.AppImage", "app", signed(owner, "app"));
  for (const end of ["", ".sig"]) rmSync(join(folder, LINUX + end));
  refuses(/0\.0\.1/);
});

test("refuses an address that is not of this repository and version", () => {
  const feed = (url) => ({ version: "1.2.3", platforms: { "linux-x86_64": { url, signature: "signed" } } });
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

test("only a release build gets the key, and no workflow signs", () => {
  assert.equal(JSON.parse(repo("src-tauri/tauri.conf.json")).plugins.updater.pubkey, "");
  const linux = repo(".github/workflows/linux-app.yml");
  assert.ok(linux.indexOf("npm run with-updates") > 0 && linux.indexOf("npm run with-updates") < linux.indexOf("npm run tauri build"));
  for (const text of [linux, repo(".github/workflows/mac-app.yml")]) assert.doesNotMatch(text, /TAURI_SIGNING|signer sign/);
});
