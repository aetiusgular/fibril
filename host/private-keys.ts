import { randomBytes } from "node:crypto";
import { chmodSync, mkdirSync, readdirSync, rmSync, statSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { type Answer, askIn, type KeyRequest } from "../src/features/private-keys/keyAsk";
import type { HostStore } from "./store";

const DAY_MS = 24 * 3_600_000;
const LONGEST_KEY = 64 * 1024;
const ASKED = "keyRequests";

/**
 * Keys the person gives to agents on this machine, as `private_keys.rs` does on
 * their computer: a file only their user can read, for a day. The value is in
 * that file and nowhere else.
 */
export class HostKeys {
  private readonly folder: string;

  constructor(private readonly store: HostStore) {
    this.folder = join(store.directory, "private-keys");
  }

  save(input: unknown): string {
    const value = typeof input === "string" ? input.trim() : "";
    if (!value) throw new Error("There is nothing to save.");
    if (Buffer.byteLength(value) > LONGEST_KEY || value.includes("\0")) throw new Error("This is too long for a key.");
    this.dropOld();
    mkdirSync(this.folder, { recursive: true, mode: 0o700 });
    // It may be there from before, open to others. On Windows it has the rights of the host's folder.
    if (process.platform !== "win32") chmodSync(this.folder, 0o700);
    const path = join(this.folder, randomBytes(16).toString("hex"));
    writeFileSync(path, value, { mode: 0o600, flag: "wx" });
    return path;
  }

  /** What is a day old goes, and what the clock says comes from the future. */
  dropOld(now = Date.now()): void {
    let names: string[] = [];
    try { names = readdirSync(this.folder); } catch { /* No key was saved yet. */ }
    for (const name of names) {
      if (!/^[0-9a-f]{32}$/.test(name)) continue;
      const path = join(this.folder, name);
      try {
        const age = now - statSync(path).mtimeMs;
        // A file's time is finer than the clock's, so one from just now can look a little younger.
        if (age >= DAY_MS || age < -5_000) rmSync(path, { force: true });
      } catch (reason) {
        console.error("An old key could not be removed:", reason instanceof Error ? reason.message : "unknown error");
      }
    }
  }

  private open(): KeyRequest[] {
    return (JSON.parse(this.store.setting(ASKED) ?? "[]") as KeyRequest[]).filter(({ chat }) => this.store.has(chat));
  }

  private keep(next: readonly KeyRequest[]): void {
    this.store.setSetting(ASKED, JSON.stringify(next));
  }

  /** For an agent here: `fibril-host app keys.ask`. The person fills in the card in the app. */
  ask(chat: string, input: Record<string, unknown>): Answer {
    const { orchestrationLeadId: lead, title } = this.store.session(chat).session;
    const ask = (id: string, what: Record<string, unknown>) => askIn(this.open(), (next) => this.keep(next), id, what);
    if (!lead) return ask(chat, input);
    // Nobody sees a worker's chat. Its lead gets the card, and passes on where the key is.
    const answer = ask(lead, { ...input, reason: typeof input.reason === "string" && input.reason.trim() ? `${input.reason.trim()} (${title})` : "" });
    return answer.isError ? answer : { content: [{ type: "text", text: "The person sees a private card for it in the chat of your lead. The lead gets the path of its file and can pass it on to you. Go on with what you can do without it, or end your turn and say that you wait for this key." }] };
  }

  list(chat: unknown): KeyRequest[] {
    return this.open().filter((one) => one.chat === chat);
  }

  answered(id: unknown): void {
    this.keep(this.open().filter((one) => one.id !== id));
  }
}
