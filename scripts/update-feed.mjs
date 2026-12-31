#!/usr/bin/env node
// Writes `latest.json`, which installed apps read to find a new version, from
// the files of a release and the `.sig` beside each. docs/building.md says
// when to run it.
import { createHash, createPublicKey, verify } from "node:crypto";
import { readdirSync, readFileSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { pathToFileURL } from "node:url";

const DOWNLOADS = "https://github.com/aetiusgular/fibril/releases/download";
const FILES = {
  "darwin-aarch64": { end: ".app.tar.gz", name: (version) => `Fibril-${version}-mac-aarch64.app.tar.gz` },
  "linux-x86_64": { end: ".AppImage", name: (version) => `Fibril-${version}-linux-x86_64.AppImage` },
};
const read = (path) => readFileSync(new URL(`../${path}`, import.meta.url), "utf8");

/** Throws when an app could not use the feed, or would load something else. */
export function checkFeed(feed, version) {
  if (feed.version !== version) throw new Error(`the feed is for version ${feed.version}, not ${version}`);
  const at = `${DOWNLOADS}/v${version}/`;
  for (const [platform, { url, signature }] of Object.entries(feed.platforms)) {
    if (!url.startsWith(at) || !/^[\w-][\w.-]*$/.test(url.slice(at.length)))
      throw new Error(`${platform}: the address ${url || "(none)"} is not a file under ${at}`);
    if (!signature) throw new Error(`${platform}: the signature of ${url} is missing or empty`);
  }
}

function readText(path) {
  try {
    return readFileSync(path, "utf8").trim();
  } catch {
    return "";
  }
}

/** Empty when it is not base64: Node skips what it does not know, and the app does not. */
function unbase64(text = "") {
  const bytes = Buffer.from(text, "base64");
  return bytes.toString("base64") === text ? bytes : Buffer.alloc(0);
}
/** The lines of a minisign file, which Tauri writes as base64. */
const linesOf = (text) => unbase64(text).toString("utf8").split(/\r?\n/);

/** "Ed", the key's number (8 bytes) and the key (32). */
function readKey(text) {
  const bytes = unbase64(linesOf(text)[1]);
  if (bytes.length !== 42 || bytes.toString("latin1", 0, 2) !== "Ed")
    throw new Error("src-tauri/update-key.pub is missing, empty or not a public key: put the owner's there, as docs/building.md says");
  // What DER has before an Ed25519 key.
  const der = Buffer.concat([Buffer.from("302a300506032b6570032100", "hex"), bytes.subarray(10)]);
  return { id: bytes.subarray(2, 10), key: createPublicKey({ key: der, format: "der", type: "spki" }) };
}

/** Throws unless the app would install this file. */
function checkSignature(folder, file, signature, { id, key }) {
  const data = readFileSync(join(folder, file));
  if (!data.length) throw new Error(`${file} is empty: copy it here again, then sign it`);
  const again = "sign it again with the owner's key";
  const [, first, comment = "", last] = linesOf(signature);
  // "ED" or "Ed", the key's number (8 bytes) and the signature (64).
  const bytes = unbase64(first);
  const whole = unbase64(last);
  const kind = bytes.toString("latin1", 0, 2);
  const said = "trusted comment: ";
  if (bytes.length !== 74 || !["ED", "Ed"].includes(kind) || whole.length !== 64 || !comment.startsWith(said))
    throw new Error(`the signature ${file}.sig is missing or broken: ${again}`);
  if (!bytes.subarray(2, 10).equals(id))
    throw new Error(`${file} is signed with another key than src-tauri/update-key.pub: ${again}`);
  const signed = bytes.subarray(10);
  if (!verify(null, kind === "ED" ? createHash("blake2b512").update(data).digest() : data, key, signed))
    throw new Error(`${file} was changed after it was signed: ${again}`);
  if (!verify(null, Buffer.concat([signed, Buffer.from(comment.slice(said.length))]), key, whole))
    throw new Error(`${file}.sig was changed after ${file} was signed: ${again}`);
}

export function buildFeed(folder, version, changelog, key) {
  const platforms = {};
  for (const [platform, { end, name }] of Object.entries(FILES)) {
    const found = readdirSync(folder).filter((file) => file.endsWith(end));
    if (found.length !== 1) throw new Error(`${folder} has ${found.length} files that end with ${end}, and there has to be one`);
    if (found[0] !== name(version)) throw new Error(`${found[0]} should be ${name(version)}`);
    const signature = readText(join(folder, `${found[0]}.sig`));
    checkSignature(folder, found[0], signature, key);
    platforms[platform] = { url: `${DOWNLOADS}/v${version}/${found[0]}`, signature };
  }
  const section = changelog.split(/^## /m).find((part) => part.startsWith(`[${version}]`)) ?? "";
  const feed = {
    version,
    notes: section.slice(section.indexOf("\n") + 1).trim(),
    pub_date: new Date().toISOString(),
    platforms,
  };
  checkFeed(feed, version);
  return feed;
}

function main([folder, version]) {
  if (!folder || !/^\d+\.\d+\.\d+$/.test(version ?? "")) throw new Error("usage: npm run update-feed -- <folder> 0.1.1");
  const ours = JSON.parse(read("src-tauri/tauri.conf.json")).version;
  if (version !== ours) throw new Error(`this is version ${ours}, not ${version}`);
  const key = readKey(readText(new URL("../src-tauri/update-key.pub", import.meta.url)));
  const feed = buildFeed(folder, version, read("CHANGELOG.md"), key);
  if (!feed.notes) console.error(`update-feed: CHANGELOG.md says nothing about ${version}, so "What's new" will be empty`);
  writeFileSync(join(folder, "latest.json"), `${JSON.stringify(feed, null, 2)}\n`);
  console.log(`${join(folder, "latest.json")}: ${version} for ${Object.keys(feed.platforms).join(" and ")}`);
}

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) {
  try {
    main(process.argv.slice(2));
  } catch (error) {
    console.error(`update-feed: ${error.message}`);
    process.exit(1);
  }
}
