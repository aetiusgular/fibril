import { expect, it } from "vitest";
import { mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { tmpdir } from "node:os";
import { acquireHostOwner } from "./owner";

it("rejects simultaneous owners and recovers a stale modern PID lock", async () => {
  const directory = mkdtempSync(join(tmpdir(), "fibril-owner-"));
  let release: (() => void) | undefined;
  try {
    release = await acquireHostOwner(directory);
    await expect(acquireHostOwner(directory)).rejects.toThrow("already owns");
    release();
    release = undefined;
    writeFileSync(
      join(directory, "owner.lock"),
      JSON.stringify({ version: 2, pid: process.pid }),
    );
    release = await acquireHostOwner(directory);
  } finally {
    release?.();
    rmSync(directory, { recursive: true, force: true });
  }
});

it("waits for one that is on its way out, and for no other", async () => {
  const directory = mkdtempSync(join(tmpdir(), "fibril-owner-"));
  const running = join(directory, "running.json");
  let release = await acquireHostOwner(directory);
  try {
    // An update starts the new program as soon as the old one has taken this away.
    const next = acquireHostOwner(directory, 5_000);
    setTimeout(release, 400);
    release = await next;
    writeFileSync(running, "{}");
    const at = Date.now();
    await expect(acquireHostOwner(directory, 5_000)).rejects.toThrow("already owns");
    expect(Date.now() - at).toBeLessThan(1_000);
  } finally {
    release();
    rmSync(directory, { recursive: true, force: true });
  }
});
