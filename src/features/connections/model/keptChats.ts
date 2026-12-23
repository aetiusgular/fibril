import type { HostSession } from "./protocol";

/**
 * The last state of the chats on other machines, kept on this computer, so
 * they can be read while a machine is away. The machine's own copy counts:
 * this one is replaced as soon as it answers.
 */
export type KeptChat = { key: string; at: number; text: string };
export type KeptStore = {
  get(key: string): Promise<KeptChat | undefined>;
  put(entry: KeptChat): Promise<void>;
  remove(keys: string[]): Promise<void>;
  /** Oldest first. */
  keys(): Promise<string[]>;
};

const MOST = 60;
/** Above this the pictures are left out, and above the second it is not kept. */
const LARGE = 8_000_000;
const TOO_LARGE = 24_000_000;
/** A chat at work changes all the time. */
const BUSY_MS = 10_000;
const SOON_MS = 500;

function database(): KeptStore | undefined {
  if (typeof indexedDB === "undefined") return undefined;
  let opening: Promise<IDBDatabase> | undefined;
  const open = () =>
    (opening ??= new Promise<IDBDatabase>((resolve, reject) => {
      const request = indexedDB.open("fibril-machine-chats", 1);
      request.onupgradeneeded = () => request.result.createObjectStore("chats", { keyPath: "key" }).createIndex("at", "at");
      request.onsuccess = () => {
        // Another window may want a newer one.
        request.result.onversionchange = () => { request.result.close(); opening = undefined; };
        resolve(request.result);
      };
      request.onerror = () => { opening = undefined; reject(request.error ?? new Error("The kept chats could not be opened")); };
    }));
  const run = async <T>(mode: IDBTransactionMode, act: (chats: IDBObjectStore) => IDBRequest<T> | void): Promise<T | undefined> => {
    const transaction = (await open()).transaction("chats", mode);
    return new Promise<T | undefined>((resolve, reject) => {
      const request = act(transaction.objectStore("chats"));
      transaction.oncomplete = () => resolve(request ? request.result : undefined);
      transaction.onabort = transaction.onerror = () => reject(transaction.error ?? new Error("The kept chats could not be read"));
    });
  };
  return {
    get: (key) => run<KeptChat | undefined>("readonly", (chats) => chats.get(key) as IDBRequest<KeptChat | undefined>),
    put: async (entry) => void (await run("readwrite", (chats) => chats.put(entry))),
    remove: async (keys) => void (await run("readwrite", (chats) => { for (const key of keys) chats.delete(key); })),
    keys: async () => {
      const keys: string[] = [];
      await run("readonly", (chats) => {
        const cursor = chats.index("at").openKeyCursor();
        cursor.onsuccess = () => {
          if (!cursor.result) return;
          keys.push(String(cursor.result.primaryKey));
          cursor.result.continue();
        };
      });
      return keys;
    },
  };
}

let store = database();
/** For tests. */
export function setKeptStore(next: KeptStore | undefined) {
  store = next;
  for (const { timer } of waiting.values()) clearTimeout(timer);
  waiting.clear();
  written.clear();
}

const waiting = new Map<string, { snapshot: HostSession; timer: ReturnType<typeof setTimeout>; soon: boolean }>();
const written = new Map<string, { revision: number; at: number }>();
const keyOf = (environmentId: string, sessionId: string) => `${environmentId}/${sessionId}`;

function textOf(snapshot: HostSession): string | undefined {
  const text = JSON.stringify(snapshot);
  if (text.length <= LARGE) return text;
  const blocks = snapshot.session.blocks.map((block) =>
    block.attachments ? { ...block, attachments: block.attachments.map(({ data: _, ...file }) => file) } : block,
  );
  const plain = JSON.stringify({ ...snapshot, session: { ...snapshot.session, blocks } });
  return plain.length <= TOO_LARGE ? plain : undefined;
}

async function write(key: string) {
  const entry = waiting.get(key);
  waiting.delete(key);
  if (!entry || !store) return;
  const text = textOf(entry.snapshot);
  if (!text) return;
  written.set(key, { revision: entry.snapshot.revision, at: Date.now() });
  try {
    await store.put({ key, at: Date.now(), text });
    const keys = await store.keys();
    if (keys.length > MOST) await store.remove(keys.slice(0, keys.length - MOST));
  } catch {
    // Without a copy the chat is only read from its machine.
    written.delete(key);
  }
}

/** Takes the latest state of a chat. Written soon, or now and then while it is at work. */
export function keepChat(environmentId: string, sessionId: string, snapshot: HostSession) {
  if (!store) return;
  const key = keyOf(environmentId, sessionId);
  const last = written.get(key);
  const before = waiting.get(key);
  if (!before && last?.revision === snapshot.revision) return;
  const soon = !snapshot.session.busy;
  if (before && (before.soon || !soon)) {
    before.snapshot = snapshot;
    return;
  }
  if (before) clearTimeout(before.timer);
  const wait = soon ? SOON_MS : Math.max(SOON_MS, (last ? last.at + BUSY_MS : 0) - Date.now());
  waiting.set(key, { snapshot, soon, timer: setTimeout(() => void write(key), wait) });
}

export async function recallChat(environmentId: string, sessionId: string): Promise<HostSession | undefined> {
  try {
    const entry = await store?.get(keyOf(environmentId, sessionId));
    const snapshot = entry && (JSON.parse(entry.text) as HostSession);
    return snapshot && Array.isArray(snapshot.session?.blocks) ? snapshot : undefined;
  } catch {
    return undefined;
  }
}

/** The kept chats of a machine that have a text in them. */
export async function keptChatsWith(environmentId: string, text: string): Promise<HostSession[]> {
  const stored = JSON.stringify(text.toLowerCase()).slice(1, -1);
  const found: HostSession[] = [];
  try {
    for (const key of (await store?.keys()) ?? []) {
      if (!key.startsWith(`${environmentId}/`)) continue;
      const entry = await store?.get(key);
      if (entry?.text.toLowerCase().includes(stored)) found.push(JSON.parse(entry.text) as HostSession);
    }
  } catch {
    /* what was found until now */
  }
  return found;
}

function drop(keys: string[]) {
  for (const key of keys) {
    clearTimeout(waiting.get(key)?.timer);
    waiting.delete(key);
    written.delete(key);
  }
}
export function forgetKeptChat(environmentId: string, sessionId: string) {
  const key = keyOf(environmentId, sessionId);
  drop([key]);
  void store?.remove([key]).catch(() => undefined);
}
export function forgetKeptChats(environmentId: string) {
  const own = (key: string) => key.startsWith(`${environmentId}/`);
  drop([...waiting.keys(), ...written.keys()].filter(own));
  const from = store;
  void from?.keys().then((keys) => from.remove(keys.filter(own))).catch(() => undefined);
}
