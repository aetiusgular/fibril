#!/usr/bin/env node
// Before a release build: puts the owner's public update key into
// `tauri.conf.json`, so that the build looks for new versions. All other
// builds have none, and are never replaced by a release. docs/building.md
// says how it is used.
import { existsSync, readFileSync, writeFileSync } from "node:fs";

const at = (path) => new URL(`../src-tauri/${path}`, import.meta.url);
const key = existsSync(at("update-key.pub")) ? readFileSync(at("update-key.pub"), "utf8").trim() : "";
if (!key) {
  console.log("with-updates: there is no src-tauri/update-key.pub, so this build does not look for updates");
} else if (!Buffer.from(key, "base64").toString("utf8").startsWith("untrusted comment: minisign public key")) {
  console.error("with-updates: src-tauri/update-key.pub is not the public key that `tauri signer generate` made");
  process.exit(1);
} else {
  const config = readFileSync(at("tauri.conf.json"), "utf8").replace(/"pubkey": "[^"]*"/, `"pubkey": "${key}"`);
  if (JSON.parse(config).plugins.updater.pubkey !== key) throw new Error("tauri.conf.json has no place for the key");
  writeFileSync(at("tauri.conf.json"), config);
  console.log("with-updates: this build looks for updates");
}
