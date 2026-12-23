import { existsSync, mkdirSync, rmSync, writeFileSync } from "node:fs";
import { dirname, join } from "node:path";
import type { HostStore } from "./store";

/** The text an agent reads at launch for one chat, kept for its later turns. */
const pathOf = (store: HostStore, id: string) =>
  join(store.directory, "preambles", `${id}.md`);

export function keepPreamble(store: HostStore, id: string, text: string): void {
  const path = pathOf(store, id);
  mkdirSync(dirname(path), { recursive: true, mode: 0o700 });
  writeFileSync(path, text, { mode: 0o600 });
}

export function preambleFile(store: HostStore, id: string): string | undefined {
  const path = pathOf(store, id);
  return existsSync(path) ? path : undefined;
}

export function forgetPreamble(store: HostStore, id: string): void {
  rmSync(pathOf(store, id), { force: true });
}
