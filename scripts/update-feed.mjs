#!/usr/bin/env node
// Writes `latest.json`, which installed apps read to find a new version, from
// the files of a release and the `.sig` beside each. docs/building.md says
// when to run it.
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

function signatureOf(path) {
  try {
    return readFileSync(`${path}.sig`, "utf8").trim();
  } catch {
    return "";
  }
}

export function buildFeed(folder, version, changelog) {
  const platforms = {};
  for (const [platform, { end, name }] of Object.entries(FILES)) {
    const found = readdirSync(folder).filter((file) => file.endsWith(end));
    if (found.length !== 1) throw new Error(`${folder} has ${found.length} files that end with ${end}, and there has to be one`);
    if (found[0] !== name(version)) throw new Error(`${found[0]} should be ${name(version)}`);
    platforms[platform] = { url: `${DOWNLOADS}/v${version}/${found[0]}`, signature: signatureOf(join(folder, found[0])) };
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
  const feed = buildFeed(folder, version, read("CHANGELOG.md"));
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
